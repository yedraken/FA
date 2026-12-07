import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

import { allocateSlots } from "../src/lib/ai/blueprint";
import { blueprintPrompt, difficultyTierLine, itemWriterPrompt } from "../src/lib/ai/prompts/itemWriter";
import { coreWriterPrompt } from "../src/lib/ai/prompts/coreWriter";
import type { BlueprintPlan } from "../src/lib/ai/schemas";
import {
  ONLINE_CATEGORIES,
  ONLINE_SOURCE_LABELS,
  parseWellcomeResponse,
  parseWikimediaResponse,
  rankOnlineHits,
} from "../src/lib/media/onlineSearch";
import type { ExtractedFact } from "../src/lib/types";

const require = createRequire(import.meta.url);
const fileSyncBridge = require("../electron/fileSyncBridge.cjs") as {
  listFolderPdfs: (target: { mode: string; targetPath: string }) => Promise<
    { docId: string; fileName: string; name: string; size: number; pageCount: number; pageOffset: number }[]
  >;
  writeFolderPdf: (req: {
    mode: string;
    targetPath: string;
    docId: string;
    bytes: Uint8Array;
    meta: { name: string; pageCount: number; pageOffset?: number; addedAt?: number };
  }) => Promise<{ docId: string; fileName: string; name: string; size: number }>;
  readFolderPdf: (req: {
    mode: string;
    targetPath: string;
    docId: string;
    fileName?: string;
  }) => Promise<{ docId: string; bytes: Uint8Array; meta: { name?: string; pageCount?: number; pageOffset?: number } }>;
  deleteFolderPdf: (req: { mode: string; targetPath: string; docId: string; fileName?: string }) => Promise<{ ok: boolean }>;
};

function readPngDims(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${filePath} should be a valid PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe("Deliverable #1: Distinctive Android / Windows / Web App Icon", () => {
  it("ships crisp PNG icons at exact expected dimensions and matching Android adaptive background", () => {
    const root = path.resolve(process.cwd());
    const androidIcon = readPngDims(path.join(root, "assets/icon-only.png"));
    assert.equal(androidIcon.width, 1024);
    assert.equal(androidIcon.height, 1024);

    const winIcon = readPngDims(path.join(root, "build/icon.png"));
    assert.equal(winIcon.width, 512);
    assert.equal(winIcon.height, 512);

    const pwaIcon = readPngDims(path.join(root, "public/icon-192.png"));
    assert.equal(pwaIcon.width, 192);
    assert.equal(pwaIcon.height, 192);

    const wf = fs.readFileSync(path.join(root, ".github/workflows/build-apps.yml"), "utf8");
    assert.ok(wf.includes("#0B4F4A"), "Android adaptive icon background color should match new emerald-teal palette");
  });
});

describe("Deliverable #2: Selective Folder PDF Sync (Large Binary Stress Test)", () => {
  it("atomically writes, lists, reads (byte-identical >5MB textbook), and deletes PDFs in sync folder", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mqb-pdf-sync-"));
    try {
      const target = { mode: "folder", targetPath: tmpDir };

      // Empty folder lists cleanly
      const initial = await fileSyncBridge.listFolderPdfs(target);
      assert.deepEqual(initial, []);

      // Simulate a >5MB textbook PDF payload (exceeds Drive's old 5MB multipart ceiling!)
      const bigBytes = crypto.randomBytes(5 * 1024 * 1024 + 131_072);
      const expectedHash = crypto.createHash("sha256").update(bigBytes).digest("hex");

      const written = await fileSyncBridge.writeFolderPdf({
        ...target,
        docId: "pdf_first_aid_2026",
        bytes: new Uint8Array(bigBytes),
        meta: { name: "First Aid 2026.pdf", pageCount: 812, pageOffset: 24, addedAt: 1_700_000_000_000 },
      });
      assert.equal(written.docId, "pdf_first_aid_2026");
      assert.equal(written.size, bigBytes.length);

      // No leftover .tmp files in pdfs/
      const pdfEntries = fs.readdirSync(path.join(tmpDir, "pdfs"));
      assert.ok(pdfEntries.every((f) => !f.includes(".tmp.")), "atomic rename should leave zero temp files");

      // List returns metadata accurately
      const listed = await fileSyncBridge.listFolderPdfs(target);
      assert.equal(listed.length, 1);
      assert.equal(listed[0].name, "First Aid 2026.pdf");
      assert.equal(listed[0].pageCount, 812);
      assert.equal(listed[0].pageOffset, 24);
      assert.equal(listed[0].size, bigBytes.length);

      // Read back and verify exact SHA-256 byte fidelity
      const readBack = await fileSyncBridge.readFolderPdf({
        ...target,
        docId: "pdf_first_aid_2026",
        fileName: listed[0].fileName,
      });
      const actualHash = crypto.createHash("sha256").update(Buffer.from(readBack.bytes)).digest("hex");
      assert.equal(actualHash, expectedHash, "folder PDF binary bytes must round-trip bit-for-bit");
      assert.equal(readBack.meta.name, "First Aid 2026.pdf");
      assert.equal(readBack.meta.pageOffset, 24);

      // Delete removes both .pdf and .meta.json
      await fileSyncBridge.deleteFolderPdf({ ...target, docId: "pdf_first_aid_2026", fileName: listed[0].fileName });
      const afterDelete = await fileSyncBridge.listFolderPdfs(target);
      assert.deepEqual(afterDelete, []);
      assert.deepEqual(fs.readdirSync(path.join(tmpDir, "pdfs")), []);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Deliverable #3: Medical Image Search Overhaul (Wellcome + Wikimedia SVG→PNG + No Reactome/BioArt)", () => {
  it("removes Reactome and NIH BioArt categories and exposes Diagrams & Wellcome Medical", () => {
    const ids = ONLINE_CATEGORIES.map((c) => c.id);
    assert.ok(!ids.includes("reactome" as never), "Reactome should be removed");
    assert.ok(!ids.includes("bioart" as never), "Broken NIH BioArt should be removed");
    assert.ok(ids.includes("diagrams"), "Diagrams & Anatomy category should exist");
    assert.ok(ids.includes("wellcome"), "Wellcome Medical category should exist");
    assert.equal(ONLINE_SOURCE_LABELS.wellcome, "Wellcome Collection");
    assert.equal(ONLINE_SOURCE_LABELS.wikimedia, "Wikimedia Commons");
    assert.equal(ONLINE_SOURCE_LABELS.openi, "NIH Open-i");
  });

  it("parses Wellcome Collection IIIF URLs, filters archival caricatures, and ranks clinical images", () => {
    const payload = {
      results: [
        {
          id: "abc123",
          aspectRatio: 1.4,
          source: { id: "w_cardio", title: "Human heart coronary arteries anatomical illustration" },
          locations: [
            {
              url: "https://iiif.wellcomecollection.org/image/L0011223/info.json",
              credit: "Wellcome Collection",
              license: { label: "CC BY 4.0" },
            },
          ],
        },
        {
          id: "bad_portrait",
          source: { id: "w_port", title: "Engraved portrait of Dr. Smith, London" },
          locations: [{ url: "https://iiif.wellcomecollection.org/image/V0000111/info.json" }],
        },
        {
          id: "bad_satire",
          source: { id: "w_sat", title: "Satirical cartoon of a surgeon with lancet" },
          locations: [{ url: "https://iiif.wellcomecollection.org/image/V0000222/info.json" }],
        },
      ],
    };
    const hits = parseWellcomeResponse(payload, "diagrams");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].thumbUrl, "https://iiif.wellcomecollection.org/image/L0011223/full/640,/0/default.jpg");
    assert.equal(hits[0].fullUrl, "https://iiif.wellcomecollection.org/image/L0011223/full/1200,/0/default.jpg");
    assert.equal(hits[0].suggestedKind, "diagram");
  });

  it("accepts Wikimedia SVGs ONLY when a rendered PNG thumburl is available and rejects PDB models", () => {
    const raw = {
      query: {
        pages: {
          "10": {
            pageid: 10,
            title: "File:Sarcomere_contraction_diagram.svg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wikipedia/commons/sarc.svg",
                thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/960px-sarc.svg.png",
                width: 1000,
                height: 600,
                mime: "image/svg+xml",
                extmetadata: { ImageDescription: { value: "OpenStax diagram of sarcomere Z-disc and A-band" }, Artist: { value: "OpenStax" } },
              },
            ],
          },
          "11": {
            pageid: 11,
            title: "File:Broken_No_Thumb.svg",
            imageinfo: [{ url: "https://upload.wikimedia.org/wikipedia/commons/broken.svg", width: 800, height: 600, mime: "image/svg+xml" }],
          },
          "12": {
            pageid: 12,
            title: "File:1A2B_crystal_structure.png",
            imageinfo: [{ url: "https://example.org/1a2b.png", width: 800, height: 800, mime: "image/png", extmetadata: { ImageDescription: { value: "PyMOL 3D ribbon diagram" } } }],
          },
        },
      },
    };
    const hits = parseWikimediaResponse(raw, "diagrams");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, "wm_10");
    assert.equal(hits[0].fullUrl, "https://upload.wikimedia.org/wikipedia/commons/thumb/960px-sarc.svg.png");
    const ranked = rankOnlineHits(hits, "sarcomere diagram", new Set(), "explanation");
    assert.equal(ranked.length, 1);
  });
});

describe("Deliverable #4: Big Ideas First → Niche Granular Details Concept Progression", () => {
  const step1Facts: ExtractedFact[] = [
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `big_${i + 1}`,
      kind: "big_concept" as const,
      title: `Core Mechanism ${i + 1}`,
      fact: `Primary physiological pathway ${i + 1}`,
      yieldTag: "Physiology" as const,
      system: "Renal" as const,
      selected: true,
      starred: i === 0,
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `niche_${i + 1}`,
      kind: "niche_pearl" as const,
      title: `Niche Detail ${i + 1}`,
      fact: `Granular enzyme/gene trap ${i + 1}`,
      yieldTag: "Biochem/Genetics" as const,
      system: "Renal" as const,
      selected: true,
      starred: false,
    })),
  ];

  const step2Facts: ExtractedFact[] = [
    { id: "m1", kind: "management", title: "DKA First-Line Fluids & Insulin", fact: "IV NS then regular insulin", yieldTag: "Pathophys", system: "Endocrine", selected: true, starred: true },
    { id: "m2", kind: "management", title: "STEMI Reperfusion", fact: "PCI within 90 min", yieldTag: "Pathophys", system: "Cardiovascular", selected: true, starred: false },
    { id: "d1", kind: "mimic", title: "Pericarditis vs MI", fact: "Diffuse ST elevation, PR depression", yieldTag: "Pathophys", system: "Cardiovascular", selected: true, starred: false },
    { id: "t1", kind: "threshold", title: "AAA Screening Cutoff", fact: "Men 65-75 who ever smoked", yieldTag: "Pathophys", system: "Cardiovascular", selected: true, starred: false },
    { id: "c1", kind: "contraindication", title: "Beta-Blocker Override in Cocaine Chest Pain", fact: "Avoid nonselective beta-blockers", yieldTag: "Pharm", system: "Cardiovascular", selected: true, starred: false },
    { id: "c2", kind: "contraindication", title: "ACEi Contraindication in Pregnancy", fact: "Switch to labetalol or nifedipine", yieldTag: "Pharm", system: "Cardiovascular", selected: true, starred: false },
  ];

  it("Step 1 big_first strictly orders ALL big_concept slots before niche_pearl slots with progressive tiers across 20 seeds", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const slots = allocateSlots(
        step1Facts,
        { count: 10, uworldPercent: 50, nichePercent: 40, progression: "big_first", formats: ["vignette", "arrow"], exam: "step1" },
        seed * 7919,
      );
      assert.equal(slots.length, 10);
      // Slots 1..6 must all be big_concept; slots 7..10 must all be niche_pearl
      for (let i = 0; i < 6; i++) {
        assert.equal(slots[i].granularity, "big_concept", `seed ${seed} slot ${i + 1} should be big_concept`);
      }
      for (let i = 6; i < 10; i++) {
        assert.equal(slots[i].granularity, "niche_pearl", `seed ${seed} slot ${i + 1} should be niche_pearl`);
        assert.equal(slots[i].difficultyTier, "niche");
      }
      assert.equal(slots[0].difficultyTier, "foundation");
      assert.equal(slots[5].difficultyTier, "clinical");
    }
  });

  it("Step 1 big_first ramps difficultyTier progressively even when only big_concept facts are selected", () => {
    const onlyBig = step1Facts.filter((f) => f.kind === "big_concept");
    const slots = allocateSlots(
      onlyBig,
      { count: 8, uworldPercent: 50, nichePercent: 40, progression: "big_first", formats: ["vignette"], exam: "step1" },
      42,
    );
    assert.equal(slots[0].difficultyTier, "foundation");
    assert.equal(slots[4].difficultyTier, "clinical");
    assert.equal(slots[7].difficultyTier, "niche");
  });

  it("Step 1 foundations_only forces 0 niche slots and niche_drill focuses on niche traps", () => {
    const found = allocateSlots(
      step1Facts,
      { count: 8, uworldPercent: 50, nichePercent: 80, progression: "foundations_only", formats: ["vignette"], exam: "step1" },
      101,
    );
    assert.ok(found.every((s) => s.granularity === "big_concept" && s.difficultyTier === "foundation"));

    const drill = allocateSlots(
      step1Facts,
      { count: 10, uworldPercent: 50, nichePercent: 20, progression: "niche_drill", formats: ["vignette"], exam: "step1" },
      101,
    );
    const nicheCount = drill.filter((s) => s.granularity === "niche_pearl").length;
    assert.ok(nicheCount >= 7, `expected >= 7 niche slots in niche_drill, got ${nicheCount}`);
    assert.ok(drill.every((s) => s.difficultyTier === "niche"));
  });

  it("Step 2 CK big_first strictly orders core management before mimics/thresholds before contraindications/ethics/EBM", () => {
    const rankOf = (s: { difficultyTier?: string }) => (s.difficultyTier === "foundation" ? 0 : s.difficultyTier === "clinical" ? 1 : 2);
    for (let seed = 1; seed <= 20; seed++) {
      const slots = allocateSlots(
        step2Facts,
        {
          count: 10,
          uworldPercent: 50,
          nichePercent: 40,
          progression: "big_first",
          formats: ["vignette", "ehr", "abstract"],
          exam: "step2ck",
          step2: { taskMix: "official", discipline: "all", injectEthicsQI: true },
        },
        seed * 1009,
      );
      for (let i = 1; i < slots.length; i++) {
        assert.ok(
          rankOf(slots[i - 1]) <= rankOf(slots[i]),
          `seed ${seed}: tier regressed from ${slots[i - 1].difficultyTier} to ${slots[i].difficultyTier} at slot ${i + 1}`,
        );
      }
      // EBM abstract set should be at the tail (niche tier)
      const abstractIdx = slots.findIndex((s) => s.format === "abstract");
      if (abstractIdx >= 0) assert.equal(slots[abstractIdx].difficultyTier, "niche");
    }

    const found2 = allocateSlots(
      step2Facts,
      {
        count: 6,
        uworldPercent: 50,
        nichePercent: 40,
        progression: "foundations_only",
        formats: ["vignette", "abstract"],
        exam: "step2ck",
        step2: { taskMix: "official", discipline: "all", injectEthicsQI: false },
      },
      77,
    );
    assert.ok(found2.every((s) => s.format !== "abstract" && s.difficultyTier === "foundation"));
  });

  it("injects clear cognitive depth instructions into coreWriterPrompt, itemWriterPrompt, and blueprintPrompt", () => {
    const plan: BlueprintPlan = {
      slot: 1,
      factId: "big_1",
      style: "free120",
      format: "vignette",
      granularity: "big_concept",
      difficultyTier: "foundation",
      exam: "step1",
      testedConcept: "Loop diuretic mechanism",
      hiddenDiagnosis: "Furosemide effect",
      clinicalDisguise: "",
      forbiddenBuzzwords: [],
      leadIn: "",
      correctAnswer: "",
      answerCategory: "",
      distractors: [],
    };
    assert.ok(difficultyTierLine("foundation", "step1").includes("FOUNDATION (Big Idea first)"));
    assert.ok(difficultyTierLine("niche", "step2ck").includes("NICHE / HIGH-DIFFICULTY"));

    const coreP = coreWriterPrompt(plan, step1Facts[0], { style: "lean", format: "vignette" });
    assert.ok(coreP.includes("FOUNDATION (Big Idea first)"));

    const itemP = itemWriterPrompt({ ...plan, difficultyTier: "niche" }, step1Facts[5]);
    assert.ok(itemP.includes("NICHE / HIGH-DIFFICULTY"));

    const bpP = blueprintPrompt([plan], new Map([[step1Facts[0].id, step1Facts[0]]]));
    assert.ok(bpP.includes("depth=foundation"));
  });
});
