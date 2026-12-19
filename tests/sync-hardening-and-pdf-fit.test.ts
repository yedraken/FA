import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import type { Block, Question } from "../src/lib/types";

import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  mergeStudySnapshots,
  type StudySnapshot,
} from "../src/lib/sync/backup";
import {
  computeFileSyncMerge,
  extractIdBaseline,
} from "../src/lib/sync/fileSync";
import {
  isStaleDiskStateError,
  readWebFileWithRetry,
  writeWebFileWithRetry,
} from "../src/lib/sync/fileSyncAdapter";

/** The PDF library page and the reader components it is built from (components/pdf/reader). */
function pdfReaderSource(root: string): string {
  const dir = path.join(root, "src/components/pdf/reader");
  return [path.join(root, "src/app/pdf/page.tsx"), ...fs.readdirSync(dir).map((f) => path.join(dir, f))].map((f) => fs.readFileSync(f, "utf8")).join("\n");
}

const require = createRequire(import.meta.url);
const fileSyncBridge = require("../electron/fileSyncBridge.cjs");

function emptySnapshot(overrides: Partial<StudySnapshot> = {}): StudySnapshot {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: 1_700_000_000_000,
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

describe("Web File System Access stale-disk-state resilience", () => {
  it("detects Chromium stale cached file handle errors accurately", () => {
    const exactChromeErr = new DOMException(
      "An operation that depends on state cached in an interface object was made, but the state had changed since it was read from disk.",
      "NotReadableError",
    );
    assert.equal(isStaleDiskStateError(exactChromeErr), true);
    assert.equal(isStaleDiskStateError(new Error("state had changed since it was read from disk")), true);
    assert.equal(isStaleDiskStateError(new DOMException("Locked", "NoModificationAllowedError")), true);
    assert.equal(isStaleDiskStateError(new DOMException("Invalid", "InvalidStateError")), true);
    assert.equal(isStaleDiskStateError(new DOMException("Missing", "NotFoundError")), false);
    assert.equal(isStaleDiskStateError(new SyntaxError("Unexpected token")), false);
  });

  it("recovers from transient Chromium stale-disk-state errors by re-acquiring a fresh handle", async () => {
    let handleCalls = 0;
    const staleErr = new DOMException(
      "An operation that depends on state cached in an interface object was made, but the state had changed since it was read from disk.",
      "NotReadableError",
    );
    const res = await readWebFileWithRetry(
      async () => {
        handleCalls++;
        const attempt = handleCalls;
        return {
          kind: "file" as const,
          name: "mqb-sync.mqb.json",
          getFile: async () => {
            if (attempt < 3) throw staleErr;
            return {
              text: async () => '{"ok":true}',
              arrayBuffer: async () => new ArrayBuffer(0),
              lastModified: 1700000123456,
              size: 11,
            } as unknown as File;
          },
          createWritable: async () => {
            throw new Error("not used");
          },
        };
      },
      { allowNotFound: true, isSingleFileHandle: false },
    );

    assert.equal(handleCalls, 3, "must re-invoke getHandle fresh on every retry");
    assert.equal(res.exists, true);
    assert.equal(res.text, '{"ok":true}');
    assert.equal(res.lastModified, 1700000123456);
  });

  it("returns exists=false ONLY on NotFoundError and NEVER swallows persistent stale-disk errors as missing file", async () => {
    const notFoundRes = await readWebFileWithRetry(
      async () => {
        throw new DOMException("No such file", "NotFoundError");
      },
      { allowNotFound: true },
    );
    assert.equal(notFoundRes.exists, false);
    assert.equal(notFoundRes.text, null);

    // Persistent stale-disk-state MUST throw so remote data is NEVER silently overwritten!
    const staleErr = new DOMException(
      "An operation that depends on state cached in an interface object was made, but the state had changed since it was read from disk.",
      "NotReadableError",
    );
    await assert.rejects(
      () =>
        readWebFileWithRetry(
          async () => ({
            kind: "file" as const,
            name: "mqb-sync.mqb.json",
            getFile: async () => {
              throw staleErr;
            },
            createWritable: async () => {
              throw staleErr;
            },
          }),
          { allowNotFound: true, isSingleFileHandle: true },
        ),
      /Sync Folder|updated on disk|re-link/i,
    );
  });

  it("aborts failed writable stream and retries cleanly on writeWebFileWithRetry", async () => {
    let attempts = 0;
    let aborted = 0;
    let written = "";
    const staleErr = new DOMException(
      "An operation that depends on state cached in an interface object was made, but the state had changed since it was read from disk.",
      "NotReadableError",
    );

    const res = await writeWebFileWithRetry(
      async () => {
        attempts++;
        const cur = attempts;
        return {
          kind: "file" as const,
          name: "mqb-sync.mqb.json",
          getFile: async () => ({
            text: async () => written,
            arrayBuffer: async () => new ArrayBuffer(0),
            lastModified: 1700000999000,
            size: written.length,
          }) as unknown as File,
          createWritable: async () => ({
            write: async (data: string | Blob | Uint8Array) => {
              if (cur === 1) throw staleErr;
              written = String(data);
            },
            close: async () => {},
            abort: async () => {
              aborted++;
            },
          }),
        };
      },
      '{"merged":true}',
      { isSingleFileHandle: false },
    );

    assert.equal(attempts, 2);
    assert.equal(aborted, 1, "failed writable must be aborted before retrying");
    assert.equal(written, '{"merged":true}');
    assert.equal(res.lastModified, 1700000999000);
  });
});

describe("Multi-device notes, questions, blocks, and highlights bidirectional merge", () => {
  it("preserves notes, tags, fingerprints, block renames, question edits, and highlights across two devices without loss", () => {
    const baseQ1 = {
      id: "q1",
      blockId: "blk1",
      createdAt: 1000,
      updatedAt: 1000,
      style: "vignette" as const,
      format: "single_best" as const,
      granularity: "big_concept" as const,
      system: "Renal" as const,
      yieldTag: "Pharm" as const,
      stem: "Original stem",
      leadIn: "Which transporter is inhibited?",
      choices: [
        { id: "A", label: "A", text: "NCC" },
        { id: "B", label: "B", text: "NKCC2" },
        { id: "C", label: "C", text: "ENaC" },
        { id: "D", label: "D", text: "SGLT2" },
        { id: "E", label: "E", text: "NHE3" },
      ],
      correctChoiceId: "B",
      explanation: {
        summary: "Furosemide inhibits NKCC2 in the TAL.",
        mechanism: "Blocks Na/K/2Cl reabsorption.",
        perChoice: { A: "Thiazides", B: "Correct", C: "Amiloride", D: "Empagliflozin", E: "PCT" },
        firstAidAnchor: "Renal Pharmacology",
      },
      sourceFact: { title: "Loop Diuretics", fact: "Inhibit NKCC2 in thick ascending limb" },
      qualityFlags: [],
      tags: ["renal", "loop-diuretics"],
    } as unknown as Question;

    const devA = emptySnapshot({
      blocks: [
        {
          id: "blk1",
          title: "Renal High-Yield (Renamed)",
          createdAt: 1000,
          updatedAt: 5000,
          mode: "tutor",
          timed: false,
          secondsPerQ: 90,
          questionIds: ["q1"],
        } as unknown as Block,
      ],
      questions: [
        {
          ...baseQ1,
          stem: "Quick-edited sharper stem on Device A",
          updatedAt: 5000,
        },
      ],
      notes: [
        {
          id: "n1",
          title: "Device A New Note",
          text: "| Drug | Site |\n| --- | --- |\n| Furosemide | TAL |",
          source: "pdf",
          starred: false,
          tags: ["renal"],
          flashcardIds: ["fc1"],
          createdAt: 2000,
          updatedAt: 2000,
        },
        {
          id: "n2",
          title: "Shared Note",
          text: "Updated body from Device A",
          source: "pdf",
          starred: true,
          tags: ["renal", "diuretics"],
          flashcardIds: ["fc2"],
          sourceRef: { docId: "pdf_a", docName: "First Aid.pdf", pdfPage: 42 },
          createdAt: 1000,
          updatedAt: 6000,
        },
      ],
      pdfHighlights: [
        {
          id: "hl1",
          docId: "pdf_a",
          docFingerprint: "fp_abc123",
          page: 42,
          color: "yellow",
          text: "NKCC2 cotransporter",
          rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.04 }],
          createdAt: 3000,
          updatedAt: 3000,
        },
      ],
    });

    const devB = emptySnapshot({
      blocks: [
        {
          id: "blk1",
          title: "Renal Old Name",
          createdAt: 1000,
          updatedAt: 2000,
          mode: "tutor",
          timed: false,
          secondsPerQ: 90,
          questionIds: ["q1"],
        } as unknown as Block,
        {
          id: "blk2",
          title: "Cardio Block from Device B",
          createdAt: 3000,
          updatedAt: 3000,
          mode: "exam",
          timed: true,
          secondsPerQ: 90,
          questionIds: ["q2"],
        } as unknown as Block,
      ],
      questions: [
        baseQ1,
        {
          ...baseQ1,
          id: "q2",
          blockId: "blk2",
          stem: "Device B Cardio Question",
          createdAt: 3000,
          updatedAt: 3000,
        },
      ],
      notes: [
        {
          id: "n2",
          title: "Shared Note",
          text: "Older body from Device B",
          source: "pdf",
          starred: false,
          tags: ["pharmacology"],
          flashcardIds: ["fc3"],
          sourceRef: { docId: "pdf_b", docName: "First Aid.pdf", docFingerprint: "fp_abc123", pdfPage: 42 },
          createdAt: 1000,
          updatedAt: 3000,
        },
        {
          id: "n3",
          title: "Device B New Note",
          text: "Baroreceptor reflex note",
          source: "user",
          starred: false,
          tags: ["cardio"],
          flashcardIds: [],
          createdAt: 4000,
          updatedAt: 4000,
        },
      ],
      pdfHighlights: [
        {
          id: "hl2",
          docId: "pdf_b",
          docFingerprint: "fp_abc123",
          page: 43,
          color: "green",
          text: "Macula densa",
          rects: [{ x: 0.15, y: 0.3, w: 0.25, h: 0.04 }],
          createdAt: 4000,
          updatedAt: 4000,
        },
      ],
    });

    // Direct snapshot merge
    const direct = mergeStudySnapshots(devA, devB);
    assert.equal(direct.merged.notes.length, 3);
    assert.equal(direct.merged.questions.length, 2);
    assert.equal(direct.merged.blocks.length, 2);
    assert.equal(direct.merged.pdfHighlights?.length, 2);

    const mergedN2 = direct.merged.notes.find((n) => n.id === "n2")!;
    assert.equal(mergedN2.text, "Updated body from Device A");
    assert.deepEqual([...(mergedN2.tags ?? [])].sort(), ["diuretics", "pharmacology", "renal"]);
    assert.deepEqual([...mergedN2.flashcardIds].sort(), ["fc2", "fc3"]);
    assert.equal(mergedN2.sourceRef?.docFingerprint, "fp_abc123");

    const mergedBlk1 = direct.merged.blocks.find((b) => b.id === "blk1")!;
    assert.equal(mergedBlk1.title, "Renal High-Yield (Renamed)");

    const mergedQ1 = direct.merged.questions.find((q) => q.id === "q1")!;
    assert.equal(mergedQ1.stem, "Quick-edited sharper stem on Device A");

    // Full 3-round file sync convergence: A -> File -> B -> File -> A
    const r1 = computeFileSyncMerge({
      local: devA,
      remote: null,
      baseline: null,
      includeMedia: true,
      now: 10_000,
      deviceId: "devA",
    });
    const r2 = computeFileSyncMerge({
      local: devB,
      remote: r1.envelopeToWrite,
      baseline: null,
      includeMedia: true,
      now: 11_000,
      deviceId: "devB",
    });
    const r3 = computeFileSyncMerge({
      local: r1.mergedForLocal,
      remote: r2.envelopeToWrite,
      baseline: extractIdBaseline(r1.mergedForLocal),
      includeMedia: true,
      now: 12_000,
      deviceId: "devA",
    });

    assert.equal(r3.mergedForLocal.notes.length, 3);
    assert.equal(r3.mergedForLocal.questions.length, 2);
    assert.equal(r3.mergedForLocal.blocks.length, 2);
    assert.equal(r3.mergedForLocal.pdfHighlights?.length, 2);

    // 4th round with synced state must be a complete no-op
    const r4 = computeFileSyncMerge({
      local: r3.mergedForLocal,
      remote: r3.envelopeToWrite,
      baseline: extractIdBaseline(r3.mergedForLocal),
      includeMedia: true,
      now: 13_000,
      deviceId: "devA",
    });
    assert.equal(r4.summary.skippedUnchanged, true);
    assert.equal(r4.needsLocalWrite, false);
    assert.equal(r4.needsFileWrite, false);
  });
});

describe("Sync Folder plain + managed PDF discovery (electron/fileSyncBridge.cjs)", () => {
  it("discovers and reads both plain root PDFs and managed pdfs/ subfolder PDFs accurately", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mqb-folder-pdfs-"));
    try {
      const pdfsDir = path.join(tmpDir, "pdfs");
      fs.mkdirSync(pdfsDir, { recursive: true });

      const rootPdfBytes = Buffer.from("%PDF-1.4\n%root-plain-textbook\n%%EOF\n");
      const managedPdfBytes = Buffer.from("%PDF-1.4\n%managed-biochem-pdf\n%%EOF\n");

      fs.writeFileSync(path.join(tmpDir, "First Aid Step 1 2025.pdf"), rootPdfBytes);
      fs.writeFileSync(path.join(tmpDir, "ignore.tmp.pdf"), Buffer.from("temp"));
      fs.writeFileSync(path.join(tmpDir, "notes.txt"), "not a pdf");

      fs.writeFileSync(path.join(pdfsDir, "mqb-pdf-doc_bio.pdf"), managedPdfBytes);
      fs.writeFileSync(
        path.join(pdfsDir, "mqb-pdf-doc_bio.meta.json"),
        JSON.stringify({
          docId: "doc_bio",
          name: "Biochemistry High Yield.pdf",
          pageCount: 120,
          pageOffset: 12,
          fingerprint: "fp_biochem_123",
        }),
      );

      const items = await fileSyncBridge.listFolderPdfs({ mode: "folder", targetPath: tmpDir });
      assert.equal(items.length, 2, "should find 1 plain root PDF and 1 managed pdfs/ PDF");

      const rootItem = items.find((x: { fileName: string }) => x.fileName === "First Aid Step 1 2025.pdf");
      const managedItem = items.find((x: { fileName: string }) => x.fileName === "mqb-pdf-doc_bio.pdf");
      assert.ok(rootItem, "plain root PDF must be listed");
      assert.equal(rootItem.relativeDir, "root");
      assert.equal(rootItem.name, "First Aid Step 1 2025.pdf");
      assert.equal(rootItem.size, rootPdfBytes.length);

      assert.ok(managedItem, "managed pdfs/ PDF must be listed");
      assert.equal(managedItem.relativeDir, "pdfs");
      assert.equal(managedItem.docId, "doc_bio");
      assert.equal(managedItem.name, "Biochemistry High Yield.pdf");
      assert.equal(managedItem.fingerprint, "fp_biochem_123");

      const readRoot = await fileSyncBridge.readFolderPdf({
        mode: "folder",
        targetPath: tmpDir,
        docId: rootItem.docId,
        fileName: rootItem.fileName,
        relativeDir: "root",
      });
      assert.equal(Buffer.from(readRoot.bytes).toString("utf8"), rootPdfBytes.toString("utf8"));

      const readManaged = await fileSyncBridge.readFolderPdf({
        mode: "folder",
        targetPath: tmpDir,
        docId: managedItem.docId,
        fileName: managedItem.fileName,
        relativeDir: "pdfs",
      });
      assert.equal(Buffer.from(readManaged.bytes).toString("utf8"), managedPdfBytes.toString("utf8"));
      assert.equal(readManaged.meta?.fingerprint, "fp_biochem_123");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Dark mode notes, expanded PDF Fit Page / <75% zoom, auto-push & Android SAF CI guards", () => {
  const root = path.resolve(import.meta.dirname, "..");

  it("defines dark --ex-panel tokens and horizontal pre overflow protection in globals.css", () => {
    const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
    const darkBlockMatch = css.match(/\[data-studio-theme="dark"\][\s\S]*?\n\}/);
    assert.ok(darkBlockMatch, "[data-studio-theme=\"dark\"] block must exist");
    assert.match(darkBlockMatch[0], /--ex-panel:/, "dark theme must override --ex-panel so markdown table headers are never white");
    assert.match(darkBlockMatch[0], /--ex-border:/, "dark theme must override --ex-border");
    assert.match(css, /\.md\s+pre\s*\{[\s\S]*?overflow-x:\s*auto/, ".md pre must scroll horizontally instead of overflowing cards");
    assert.match(css, /\.md\s+th\s*\{[\s\S]*?color:\s*var\(--ex-text\)/, ".md th must set readable text color");

    const notesPage = fs.readFileSync(path.join(root, "src/app/notes/page.tsx"), "utf8");
    assert.match(notesPage, /overflow-hidden/, "note cards must prevent wide content from overflowing card bounds");
  });

  it("supports Fit Page / Fit Width and zooming below 75% (down to 25%) + Sync Folder import in /pdf/", () => {
    const pdfPage = pdfReaderSource(root);
    assert.match(pdfPage, /Fit Page/);
    assert.match(pdfPage, /Fit Width/);
    assert.match(pdfPage, /Math\.max\(0\.25/);
    assert.match(pdfPage, /Import from Sync Folder/);
    assert.match(pdfPage, /handleImportFolderPdf/);
  });

  it("triggers debounced auto-sync on local note, highlight, and block changes in FileSyncWatcher", () => {
    const watcher = fs.readFileSync(path.join(root, "src/components/sync/FileSyncWatcher.tsx"), "utf8");
    assert.match(watcher, /NOTES_CHANGED_EVENT,\s*onLocalDataChanged/);
    assert.match(watcher, /PDF_HIGHLIGHTS_CHANGED_EVENT,\s*onLocalDataChanged/);
    assert.match(watcher, /DECK_CHANGED_EVENT,\s*onLocalDataChanged/);
  });

  it("runs setup-android-sync.mjs in Android APK GitHub Actions workflow", () => {
    const wf = fs.readFileSync(path.join(root, ".github/workflows/build-apps.yml"), "utf8");
    assert.match(wf, /node scripts\/setup-android-sync\.mjs/);
    assert.match(wf, /MqbFileSyncPlugin\.java/);
  });
});
