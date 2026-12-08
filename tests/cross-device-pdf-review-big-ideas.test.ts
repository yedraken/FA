import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  belongsToPdfDoc,
  computePdfFingerprint,
  matchCanonicalPdfIdentity,
  normalizePdfName,
  type SyncedPdfMeta,
} from "../src/lib/pdf/pdfIdentity";
import { buildSourceTextFromHighlights } from "../src/lib/pdf/pdfHighlights";
import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  mergeStudySnapshots,
  parseStudySnapshot,
  type StudySnapshot,
} from "../src/lib/sync/backup";
import {
  buildSyncEnvelope,
  computeFileSyncMerge,
  computeSyncChecksum,
  TOMBSTONE_STORES,
} from "../src/lib/sync/fileSync";
import { applyBigIdeasToFacts } from "../src/components/ingestion/BigIdeasBrief";
import type { BigIdeasBriefData, ExtractedFact, Note, PdfDoc, PdfHighlight } from "../src/lib/types";

function readPngDims(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${filePath} must be valid PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function emptySnap(overrides: Partial<StudySnapshot> = {}): StudySnapshot {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: 1000,
    includesMedia: true,
    blocks: [],
    questions: [],
    sessions: [],
    sources: [],
    cards: [],
    reviewLogs: [],
    notes: [],
    flashcards: [],
    pdfHighlights: [],
    tutorThreads: [],
    assets: [],
    media: [],
    wardEncounters: [],
    ddxSchemas: [],
    clinicalChains: [],
    pdfManifest: [],
    ...overrides,
  };
}

describe("1. Android Adaptive Launcher Icon Fix", () => {
  it("ships 1024x1024 icon-only, icon-foreground, and icon-background PNGs and enforces CI verification", () => {
    const root = process.cwd();
    for (const rel of ["assets/icon-only.png", "assets/icon-foreground.png", "assets/icon-background.png"]) {
      const p = path.join(root, rel);
      assert.ok(fs.existsSync(p), `Missing ${rel}`);
      const dims = readPngDims(p);
      assert.equal(dims.width, 1024, `${rel} width must be 1024`);
      assert.equal(dims.height, 1024, `${rel} height must be 1024`);
    }
    const wf = fs.readFileSync(path.join(root, ".github/workflows/build-apps.yml"), "utf8");
    const iconSection = wf.slice(wf.indexOf("- name: App icon"), wf.indexOf("- name: Build APK"));
    assert.ok(!iconSection.includes("continue-on-error: true"), "App icon CI step must not silently swallow errors");
    assert.ok(iconSection.includes("ic_launcher_foreground.png"), "CI must assert adaptive foreground icon exists");
    assert.ok(iconSection.includes("ic_launcher_background.png"), "CI must assert adaptive background icon exists");
    assert.ok(iconSection.includes("mipmap-anydpi-v26/ic_launcher.xml"), "CI must assert adaptive XML exists");
  });
});

describe("2. Cross-Device PDF Identity, Fingerprinting & Notes Linking", () => {
  it("computes identical deterministic fingerprints across separate Blob copies (small & large >300KB)", async () => {
    const bytes = new Uint8Array(350_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 17) & 0xff;
    const blobDeviceA = new Blob([bytes], { type: "application/pdf" });
    const blobDeviceB = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });

    const fpA = await computePdfFingerprint(blobDeviceA);
    const fpB = await computePdfFingerprint(blobDeviceB);
    assert.ok(fpA.startsWith("fp_"));
    assert.equal(fpA, fpB);

    const modified = new Uint8Array(bytes);
    modified[Math.floor(modified.length / 2)] ^= 0xff;
    const fpDiff = await computePdfFingerprint(new Blob([modified], { type: "application/pdf" }));
    assert.notEqual(fpA, fpDiff);
  });

  it("reuses canonical docId and synced metadata (name, pageOffset, outline, lastPage) when importing on Device B", () => {
    const manifest: SyncedPdfMeta[] = [
      {
        id: "pdf_device_a_canonical",
        name: "First Aid 2025 (Clean)",
        size: 52_000_000,
        pageCount: 812,
        pageOffset: -18,
        addedAt: 1000,
        updatedAt: 5000,
        fingerprint: "fp_abc1234567890def",
        lastPage: 284,
        outline: [{ id: "ch1", title: "Cardiovascular", level: 1, startPage: 270, endPage: 340, source: "ai" }],
      },
    ];

    // Device B imports the exact same PDF file under a different filename
    const matchByFp = matchCanonicalPdfIdentity(
      { name: "FA_2025_download(1).pdf", size: 52_000_000, pageCount: 812, fingerprint: "fp_abc1234567890def" },
      { localDocs: [], manifest },
    );
    assert.equal(matchByFp?.id, "pdf_device_a_canonical");
    assert.equal(matchByFp?.source, "manifest");
    assert.equal(matchByFp?.meta?.pageOffset, -18);
    assert.equal(matchByFp?.meta?.lastPage, 284);
    assert.equal(matchByFp?.meta?.outline?.length, 1);

    // Legacy fallback: matches pre-fingerprint synced notes by normalized filename
    const legacyNotes: Note[] = [
      {
        id: "n1",
        title: "Loop diuretics",
        text: "Inhibit NKCC2 in TAL",
        source: "pdf",
        starred: false,
        sourceRef: { docId: "pdf_legacy_a", docName: "First_Aid_2025.pdf", pdfPage: 612 },
        createdAt: 100,
        updatedAt: 100,
        flashcardIds: [],
      },
    ];
    const matchByLegacyNote = matchCanonicalPdfIdentity(
      { name: "first aid 2025.pdf", size: 999, pageCount: 10, fingerprint: "fp_new" },
      { localDocs: [], manifest: [], notes: legacyNotes },
    );
    assert.equal(matchByLegacyNote?.id, "pdf_legacy_a");
    assert.equal(matchByLegacyNote?.source, "notes");
  });

  it("matches page-linked notes across devices by docId, docFingerprint, or normalized filename", () => {
    const docB: Pick<PdfDoc, "id" | "name" | "fingerprint"> = {
      id: "pdf_b",
      name: "First Aid 2025.pdf",
      fingerprint: "fp_same_book",
    };
    assert.equal(normalizePdfName("First_Aid-2025.pdf"), "first aid 2025");
    assert.ok(belongsToPdfDoc({ docId: "pdf_a", docFingerprint: "fp_same_book", docName: "renamed.pdf" }, docB));
    assert.ok(belongsToPdfDoc({ docId: "pdf_legacy", docName: "First_Aid_2025.pdf" }, docB));
    assert.ok(!belongsToPdfDoc({ docId: "pdf_other", docFingerprint: "fp_other", docName: "Pathoma.pdf" }, docB));
  });
});

describe("3. Synced PDF Highlights, Metadata Sync & Tombstone Propagation", () => {
  const hl1: PdfHighlight = {
    id: "hl_1",
    docId: "pdf_1",
    docFingerprint: "fp_book1",
    docName: "First Aid.pdf",
    page: 284,
    printedPage: 266,
    color: "pink",
    text: "Loop diuretics inhibit NKCC2 and abolish lumen-positive potential.",
    note: "Causes hypocalcemia unlike thiazides",
    rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.04 }],
    createdAt: 1000,
    updatedAt: 1000,
  };
  const hl2: PdfHighlight = {
    id: "hl_2",
    docId: "pdf_1",
    docFingerprint: "fp_book1",
    docName: "First Aid.pdf",
    page: 280,
    color: "yellow",
    text: "Thiazides inhibit NCC in early DCT and increase Ca2+ reabsorption.",
    rects: [{ x: 0.1, y: 0.3, w: 0.5, h: 0.04 }],
    createdAt: 1001,
    updatedAt: 1001,
  };

  it("formats highlights sorted by page and filters by color for Create studio", () => {
    const allTxt = buildSourceTextFromHighlights("First Aid.pdf", [hl1, hl2], "all");
    assert.ok(allTxt.indexOf("Thiazides") < allTxt.indexOf("Loop diuretics"), "Should sort by page ascending");
    assert.ok(allTxt.includes("My note: Causes hypocalcemia"));

    const pinkOnly = buildSourceTextFromHighlights("First Aid.pdf", [hl1, hl2], "pink");
    assert.ok(pinkOnly.includes("Loop diuretics"));
    assert.ok(!pinkOnly.includes("Thiazides"));
  });

  it("merges pdfHighlights and deduplicates fingerprinted pdfManifest entries cleanly", () => {
    const local = emptySnap({
      pdfHighlights: [hl1],
      pdfManifest: [
        { id: "pdf_1", name: "FA.pdf", size: 1000, pageCount: 800, pageOffset: 0, addedAt: 100, updatedAt: 200, fingerprint: "fp_book1", lastPage: 120 },
      ],
    });
    const remote = emptySnap({
      pdfHighlights: [{ ...hl1, note: "Updated on Android", updatedAt: 5000 }, hl2],
      pdfManifest: [
        { id: "pdf_2_alt", name: "First Aid 2025", size: 1000, pageCount: 800, pageOffset: -18, addedAt: 500, updatedAt: 6000, fingerprint: "fp_book1", lastPage: 284 },
      ],
    });

    const parsed = parseStudySnapshot(remote);
    assert.equal(parsed.pdfHighlights?.length, 2);

    const { merged, summary } = mergeStudySnapshots(local, parsed);
    assert.equal(merged.pdfHighlights?.length, 2);
    assert.equal(merged.pdfHighlights?.find((h) => h.id === "hl_1")?.note, "Updated on Android");
    assert.equal(summary.addedHighlights, 2);
    assert.equal(merged.pdfManifest.length, 1, "Same-fingerprint books must collapse to 1 manifest entry");
    assert.equal(merged.pdfManifest[0].id, "pdf_1", "Should preserve earliest canonical docId");
    assert.equal(merged.pdfManifest[0].name, "First Aid 2025", "Newer rename wins");
    assert.equal(merged.pdfManifest[0].pageOffset, -18, "Newer pageOffset wins");
    assert.equal(merged.pdfManifest[0].lastPage, 284, "Newer lastPage wins");
  });

  it("propagates highlight deletions across devices via tombstones in File Sync", () => {
    assert.ok(TOMBSTONE_STORES.includes("pdfHighlights"));
    const c1 = computeSyncChecksum(emptySnap({ pdfHighlights: [hl1] }));
    const c2 = computeSyncChecksum(emptySnap({ pdfHighlights: [hl1, hl2] }));
    assert.notEqual(c1, c2);

    const remoteEnv = buildSyncEnvelope(emptySnap({ pdfHighlights: [hl1, hl2] }), {}, { deviceId: "dev_b", savedAt: 2000 });
    // Device A deleted hl1 locally (hl1 was in baseline, now missing locally)
    const plan = computeFileSyncMerge({
      local: emptySnap({ pdfHighlights: [hl2] }),
      remote: remoteEnv,
      baseline: { pdfHighlights: ["hl_1", "hl_2"] },
      includeMedia: true,
      deviceId: "dev_a",
      now: 5000,
    });
    assert.equal(plan.mergedForLocal.pdfHighlights?.length, 1);
    assert.equal(plan.mergedForLocal.pdfHighlights?.[0].id, "hl_2");
    assert.ok(plan.envelopeToWrite.tombstones.pdfHighlights?.["hl_1"] === 5000);
  });
});

describe("4. Big Ideas Concept Map -> Fact Priority & Scaffolding", () => {
  it("applies Priority, Fuzzy (scaffolds niche -> big_concept), and Solid ratings onto ExtractedFact[]", () => {
    const facts: ExtractedFact[] = [
      { id: "f1", kind: "big_concept", title: "RAAS", fact: "Ang II constricts efferent arteriole", yieldTag: "Physiology", system: "Renal", selected: true, starred: false },
      { id: "f2", kind: "niche_pearl", title: "Bartter vs Gitelman", fact: "Hypocalciuria in Gitelman", yieldTag: "Pathophys", system: "Renal", selected: true, starred: false },
      { id: "f3", kind: "big_concept", title: "Loop diuretics", fact: "Inhibit NKCC2", yieldTag: "Pharm", system: "Renal", selected: true, starred: false, priority: 1 },
    ];
    const brief: BigIdeasBriefData = {
      summary: "Renal tubular transport & volume regulation",
      generatedAt: Date.now(),
      readinessChecks: [],
      bigIdeas: [
        { id: "bi1", title: "RAAS Volume Axis", corePrinciple: "...", linksTo: ["Renin -> Ang II -> Aldosterone"], relatedFactIds: ["f1"], confidence: "priority" },
        { id: "bi2", title: "Tubular Channelopathies", corePrinciple: "...", linksTo: ["TAL vs DCT Ca2+ handling"], relatedFactIds: ["f2"], confidence: "fuzzy" },
        { id: "bi3", title: "Loop Diuretics", corePrinciple: "...", linksTo: [], relatedFactIds: ["f3"], confidence: "solid" },
      ],
    };

    const next = applyBigIdeasToFacts(facts, brief);
    const f1 = next.find((f) => f.id === "f1")!;
    const f2 = next.find((f) => f.id === "f2")!;
    const f3 = next.find((f) => f.id === "f3")!;

    assert.equal(f1.priority, 1);
    assert.equal(f1.starred, true);
    assert.equal(f2.priority, 2);
    assert.equal(f2.kind, "big_concept", "Fuzzy niche fact should scaffold to big_concept");
    assert.equal(f3.priority, undefined, "Solid fact clears forced priority");
  });
});

describe("5. Zero Cringe Decorative Emojis Audit across UI", () => {
  it("contains zero decorative emojis in src/app and src/components", () => {
    const decorativeRe = /[\u{1F300}-\u{1FAFF}\u2696\u2697\u2702\u270D\u270F\u2728\u2705\u26A1\u26D3\u26F6]/u;
    const offending: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          const content = fs.readFileSync(full, "utf8");
          const m = content.match(decorativeRe);
          if (m) offending.push(`${path.relative(process.cwd(), full)} (${m[0]})`);
        }
      }
    };
    walk(path.join(process.cwd(), "src/app"));
    walk(path.join(process.cwd(), "src/components"));
    assert.deepEqual(offending, [], `Found decorative emojis in UI: ${offending.join(", ")}`);
  });
});
