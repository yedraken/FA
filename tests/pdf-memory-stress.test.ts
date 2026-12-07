import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { parseDocument } from "../src/lib/import/parseText";
import { parsePageRange } from "../src/lib/pdf/pdfProcessor";
import { xbergImagesAffordable } from "../src/lib/pdf/xbergClient";
import { runTwoPassVision } from "../src/lib/import/twoPassVision";

const require = createRequire(import.meta.url);
const xbergBridge = require("../electron/xbergBridge.cjs") as {
  extractPdf: (req: Record<string, unknown>) => Promise<{
    ok: boolean;
    pages?: { page: number; text: string }[];
    images?: { page: number; dataUrl: string }[];
    pageCount?: number;
    error?: string;
  }>;
};

/** Builds a valid, spec-compliant synthetic N-page PDF with real text streams on every page. */
function buildMultiPagePdf(pageCount: number): Buffer {
  const objects: string[] = [];
  const pageObjNums: number[] = [];
  for (let i = 0; i < pageCount; i++) pageObjNums.push(4 + i * 2);

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageCount} >>\nendobj\n`);
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  for (let i = 0; i < pageCount; i++) {
    const pNum = i + 1;
    const pageObj = 4 + i * 2;
    const contentObj = 5 + i * 2;
    const age = 22 + (i % 55);
    const lines = [
      `${pNum}. A ${age}-year-old patient presents on ward day ${pNum} with acute chest pain and dyspnea. Which of the following is the most likely diagnosis?`,
      `A. Acute asthma flare ${pNum}`,
      `B. Pulmonary embolism ${pNum}`,
      `C. COPD exacerbation ${pNum}`,
      `D. Community pneumonia ${pNum}`,
      `E. Acute heart failure ${pNum}`,
    ];
    const stream =
      "BT /F1 11 Tf 50 740 Td 18 TL " +
      lines.map((ln, idx) => `${idx === 0 ? "" : "T* "}(${ln.replace(/[()\\]/g, "")}) Tj`).join(" ") +
      " ET\n";
    objects.push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );
    objects.push(`${contentObj} 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}endstream\nendobj\n`);
  }

  const header = "%PDF-1.4\n";
  const offsets: number[] = [0];
  let cursor = Buffer.byteLength(header, "utf8");
  const chunks: Buffer[] = [Buffer.from(header, "utf8")];
  for (const obj of objects) {
    offsets.push(cursor);
    const buf = Buffer.from(obj, "utf8");
    chunks.push(buf);
    cursor += buf.length;
  }
  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${offsets.length}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join("") + trailer, "utf8"));
  return Buffer.concat(chunks);
}

describe("Large-PDF memory & reliability stress tests", () => {
  it("extracts a real 350-page PDF via Xberg without images (memory-safe) and parses all pages cleanly", async () => {
    const pdfBuf = buildMultiPagePdf(350);
    // Confirm our guard rejects full-doc Xberg image extraction on 350 pages
    assert.equal(xbergImagesAffordable(350, 350), false);
    assert.equal(xbergImagesAffordable(350, 40), false);

    const t0 = performance.now();
    const extracted = await xbergBridge.extractPdf({
      bytes: new Uint8Array(pdfBuf),
      filename: "stress-350p.pdf",
      extractImages: false,
      outputFormat: "plain",
    });
    const elapsed = performance.now() - t0;

    assert.equal(extracted.ok, true, extracted.error);
    const pages = extracted.pages ?? [];
    assert.equal(pages.length, 350);
    assert.equal((extracted.images ?? []).length, 0);
    assert.ok(pages[0].text.includes("ward day 1"));
    assert.ok(pages[349].text.includes("ward day 350"));
    assert.ok(elapsed < 10_000, `350-page Xberg text extraction took too long: ${elapsed.toFixed(0)}ms`);

    // Confirm page range parser handles huge 350-page spans cleanly
    const allPages = parsePageRange("1-350", 350);
    assert.equal(allPages.length, 350);

    // Parse all 350 pages through local importer parser without crashing or slowing down
    const p0 = performance.now();
    const parsed = parseDocument(pages.map((p) => p.text).join("\n\n"));
    const parseMs = performance.now() - p0;
    assert.ok(parsed.questions.length >= 300, `Expected >= 300 parsed questions, got ${parsed.questions.length}`);
    assert.ok(parseMs < 5000, `350-page parseDocument took too long: ${parseMs.toFixed(0)}ms`);
  });

  it("runTwoPassVision with releaseUnused=true releases page pictures across 60 pages and survives a failing page", async () => {
    const g = globalThis as { __faLocalOcr?: unknown };
    const prevBridge = g.__faLocalOcr;
    let maxConcurrentBatch = 0;
    try {
      g.__faLocalOcr = {
        ocrStatus: async () => ({ available: true, lang: "en-US", maxDim: 2000 }),
        ocrImages: async (imgs: { id: string; dataUrl: string }[]) => {
          maxConcurrentBatch = Math.max(maxConcurrentBatch, imgs.length);
          return imgs.map((im) => {
            const idx = Number(im.id);
            const qNum = idx < 29 ? idx + 1 : idx; // continuous numbering 1..59 despite skipped page 30
            return {
              id: im.id,
              width: 1000,
              height: 1400,
              confidence: 95,
              lines: [
                {
                  t: `${qNum}. A 60-year-old man presents with substernal chest pain radiating to the left arm and diaphoresis. Which of the following is the most likely diagnosis?`,
                  x: 40,
                  y: 120,
                  w: 900,
                  h: 30,
                  n: 24,
                },
                { t: "A. Gastroesophageal reflux disease", x: 40, y: 200, w: 600, h: 28, n: 5 },
                { t: "B. Acute myocardial infarction", x: 40, y: 240, w: 600, h: 28, n: 4 },
                { t: "C. Costochondritis", x: 40, y: 280, w: 600, h: 28, n: 2 },
                { t: "D. Pneumothorax", x: 40, y: 320, w: 600, h: 28, n: 2 },
                { t: "E. Pericarditis", x: 40, y: 360, w: 600, h: 28, n: 2 },
                { t: "Explanation: Classic presentation of acute coronary syndrome requiring immediate ECG and troponin.", x: 40, y: 420, w: 900, h: 30, n: 13 },
              ],
            };
          });
        },
      };

      const pages = Array.from({ length: 60 }, (_, idx) => ({
        page: idx + 1,
        label: `page ${idx + 1}`,
        image: async () => {
          // Simulate a corrupted / OOM page right in the middle — must NOT crash the other 59 pages!
          if (idx === 29) throw new Error("Simulated corrupted PDF page 30");
          return `data:image/jpeg;base64,${"A".repeat(2048)}`;
        },
      }));

      const res = await runTwoPassVision(pages, {
        localOcr: true,
        releaseUnused: true,
        keyText: Array.from({ length: 59 }, (_, i) => `${i + 1}. B`).join("\n"),
      });

      // Peak chunk size sent to on-device OCR must stay bounded by memoryBudget().pageChunk (<= 24)
      assert.ok(maxConcurrentBatch > 0 && maxConcurrentBatch <= 24, `Expected chunked OCR <= 24, saw ${maxConcurrentBatch}`);
      // 59 healthy pages were read despite page 30 throwing
      assert.equal(res.ocr.size, 59);
      assert.equal(res.questions.length, 59);
      // With releaseUnused=true and no figures, ALL 60 page pictures were released back to ""
      const retained = res.images.filter((im) => im.dataUrl.length > 0).length;
      assert.equal(retained, 0, `Expected 0 retained page pictures, found ${retained}`);
    } finally {
      if (prevBridge === undefined) delete g.__faLocalOcr;
      else g.__faLocalOcr = prevBridge;
    }
  });
});
