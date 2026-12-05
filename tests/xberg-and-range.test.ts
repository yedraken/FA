import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { formatPageList, parsePageRange } from "../src/lib/pdf/pdfProcessor";
import { parseXbergResponse, sanitizeXbergServerUrl } from "../src/lib/pdf/xbergClient";
import { parseDocument, parseExplanationsText } from "../src/lib/import/parseText";
import {
  dismissBackgroundJob,
  getCreateState,
  getImportState,
  resetCreateSession,
  resetImportSession,
  updateCreateState,
  updateImportState,
  upsertBackgroundJob,
} from "../src/lib/jobs/jobStore";

const require = createRequire(import.meta.url);
const xbergBridge = require("../electron/xbergBridge.cjs") as {
  getStatus: (opts?: Record<string, unknown>, deps?: Record<string, unknown>) => Promise<{
    available: boolean;
    backend: string;
    version?: string;
    detail: string;
  }>;
  extractPdf: (
    req: Record<string, unknown>,
    deps?: Record<string, unknown>,
  ) => Promise<{
    ok: boolean;
    backend?: string;
    text?: string;
    pages?: { page: number; text: string }[];
    images?: { page: number; dataUrl: string; width: number; height: number; signature?: string }[];
    pageCount?: number;
    elapsedMs?: number;
    error?: string;
  }>;
  normalizeXbergResult: (raw: unknown) => {
    text: string;
    pages: { page: number; text: string }[];
    images: { page: number; dataUrl: string; width: number; height: number }[];
    pageCount: number;
  };
};

function buildMinimalPdf(pageTexts: string[]): Uint8Array {
  const objs: string[] = [];
  const addObj = (body: string) => {
    objs.push(body);
    return objs.length;
  };
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds: number[] = [];
  for (const txt of pageTexts) {
    const safe = txt.replace(/[()\\]/g, "\\$&");
    const stream = `BT /F1 12 Tf 50 750 Td (${safe}) Tj ET`;
    const cId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(
      addObj(
        `<< /Type /Page /Parent __PAGES__ 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${cId} 0 R >>`,
      ),
    );
  }
  const pagesId = addObj(`<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  const catId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = "%PDF-1.4\n";
  const offs = [0];
  for (let i = 0; i < objs.length; i++) {
    offs.push(Buffer.byteLength(out, "utf8"));
    out += `${i + 1} 0 obj\n${objs[i].replace("__PAGES__", String(pagesId))}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "utf8");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offs
    .slice(1)
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(out, "utf8"));
}

test("parsePageRange parses 1-11, spaced ranges, en-dashes, 'to', and partial input safely", () => {
  assert.deepEqual(parsePageRange("1-11", 20), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(parsePageRange("1 - 11", 20), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(parsePageRange("1–11", 20), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(parsePageRange("1 to 11", 20), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(parsePageRange("1-3, 5, 8-10", 20), [1, 2, 3, 5, 8, 9, 10]);
  assert.deepEqual(parsePageRange("1-", 20), []);
  assert.equal(formatPageList(parsePageRange("1-11", 20)), "1–11");
});

test("sanitizeXbergServerUrl accepts http(s) and rejects unsafe schemes", () => {
  assert.equal(sanitizeXbergServerUrl("http://127.0.0.1:8000/"), "http://127.0.0.1:8000");
  assert.equal(sanitizeXbergServerUrl("https://xberg.local:8443/api/"), "https://xberg.local:8443/api");
  assert.equal(sanitizeXbergServerUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeXbergServerUrl("not a url"), "");
});

test("parseXbergResponse and normalizeXbergResult handle v1 envelope, snake_case, and page markers", () => {
  const v1 = {
    results: [
      {
        content: "Alpha\n\nBeta",
        counts: { pages: 2 },
        pages: [
          { pageNumber: 1, content: "Alpha" },
          { pageNumber: 2, content: "Beta" },
        ],
      },
    ],
  };
  const r1 = parseXbergResponse(v1);
  assert.equal(r1.pageCount, 2);
  assert.deepEqual(r1.pages, [
    { page: 1, text: "Alpha" },
    { page: 2, text: "Beta" },
  ]);

  const snake = {
    content: "One\nTwo",
    pages: [
      { page_number: 2, content: "Two" },
      { page_number: 1, content: "One" },
    ],
  };
  const r2 = xbergBridge.normalizeXbergResult(snake);
  assert.deepEqual(r2.pages, [
    { page: 1, text: "One" },
    { page: 2, text: "Two" },
  ]);

  const markers = { content: "<!-- PAGE 1 -->First page<!-- PAGE 2 -->Second page" };
  const r3 = parseXbergResponse(markers);
  assert.deepEqual(r3.pages, [
    { page: 1, text: "First page" },
    { page: 2, text: "Second page" },
  ]);
});

test("electron xbergBridge extracts a real multi-page PDF natively via @xberg-io/xberg", async () => {
  const status = await xbergBridge.getStatus();
  assert.equal(status.available, true);
  assert.equal(status.backend, "node");
  assert.ok(status.version && status.version.length > 0);

  const pdfBytes = buildMinimalPdf([
    "Page 1: Aortic stenosis causes pulsus parvus et tardus.",
    "Page 2: Nephritic syndrome shows dysmorphic RBCs and RBC casts.",
    "Page 3: Pheochromocytoma secretes catecholamines.",
    "Page 4: Wilson disease causes Kayser-Fleischer rings.",
    "Page 5: Marfan syndrome involves fibrillin-1 mutation.",
  ]);
  const res = await xbergBridge.extractPdf({ bytes: pdfBytes, filename: "sample.pdf", ocr: false, outputFormat: "plain" });
  assert.equal(res.ok, true);
  assert.equal(res.backend, "node");
  assert.equal(res.pages?.length, 5);
  assert.match(res.pages?.[0]?.text ?? "", /Aortic stenosis/);
  assert.match(res.pages?.[4]?.text ?? "", /Marfan syndrome/);

  const emptyRes = await xbergBridge.extractPdf({ bytes: new Uint8Array(0), filename: "empty.pdf" });
  assert.equal(emptyRes.ok, false);
});

test("electron xbergBridge extracts embedded PDF images natively with page numbers and data URLs", async () => {
  const w = 160;
  const h = 120;
  const rgb = Buffer.alloc(w * h * 3, 180);
  const objs: string[] = [];
  const add = (b: string) => {
    objs.push(b);
    return objs.length;
  };
  const f = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const im = add(
    `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${rgb.length} >>\nstream\n__IMG__\nendstream`,
  );
  const content = "BT /F1 12 Tf 40 740 Td (Question 1. ECG shown.) Tj ET q 160 0 0 120 40 500 cm /Im1 Do Q";
  const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const p = add(
    `<< /Type /Page /Parent __P__ 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${f} 0 R >> /XObject << /Im1 ${im} 0 R >> >> /Contents ${c} 0 R >>`,
  );
  const ps = add(`<< /Type /Pages /Kids [${p} 0 R] /Count 1 >>`);
  const cat = add(`<< /Type /Catalog /Pages ${ps} 0 R >>`);
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  let pos = chunks[0].length;
  const offs = [0];
  for (let i = 0; i < objs.length; i++) {
    offs.push(pos);
    const s = objs[i].replace("__P__", String(ps));
    const b = s.includes("__IMG__")
      ? Buffer.concat([Buffer.from(`${i + 1} 0 obj\n${s.split("__IMG__")[0]}`), rgb, Buffer.from(`${s.split("__IMG__")[1]}\nendobj\n`)])
      : Buffer.from(`${i + 1} 0 obj\n${s}\nendobj\n`);
    chunks.push(b);
    pos += b.length;
  }
  const tail =
    `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
    offs
      .slice(1)
      .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
      .join("") +
    `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${pos}\n%%EOF`;
  chunks.push(Buffer.from(tail));

  const res = await xbergBridge.extractPdf({
    bytes: new Uint8Array(Buffer.concat(chunks)),
    filename: "with-image.pdf",
    extractImages: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.images?.length, 1);
  assert.equal(res.images?.[0]?.page, 1);
  assert.equal(res.images?.[0]?.width, 160);
  assert.equal(res.images?.[0]?.height, 120);
  assert.ok(res.images?.[0]?.dataUrl.startsWith("data:image/png;base64,"));
});

test("parseDocument stitches later-page Answers & Explanations (both headed and restarted numbering) onto questions", () => {
  const headedPdf = `[PDF page 1]
1. A 68-year-old man has exertional syncope and a harsh crescendo-decrescendo systolic murmur at the right upper sternal border. Which of the following is the most likely diagnosis?
A. Aortic regurgitation
B. Aortic stenosis
C. Mitral regurgitation
D. Mitral stenosis

[PDF page 2]
2. A 10-year-old girl develops periorbital edema and cola-colored urine 2 weeks after streptococcal pharyngitis. What is the most likely finding on electron microscopy?
A. Linear IgG deposits
B. Podocyte effacement alone
C. Subepithelial humps
D. Tram-track appearance

[PDF page 3]
Answers and Explanations

1. Correct Answer: B
Explanation: Calcific aortic stenosis presents with the classic triad of angina, syncope, and dyspnea plus a harsh systolic ejection murmur radiating to the carotids.
Educational Objective: Recognize aortic stenosis by its systolic crescendo-decrescendo murmur and pulsus parvus et tardus.

[PDF page 4]
2. Correct Answer: C
Explanation: Post-streptococcal glomerulonephritis is a type III hypersensitivity reaction showing subepithelial immune complex humps on EM.
Educational Objective: Post-streptococcal GN demonstrates subepithelial humps on electron microscopy.`;

  const res = parseDocument(headedPdf);
  assert.equal(res.questions.length, 2);
  assert.equal(res.explanationCount, 2);
  assert.equal(res.questions[0].correct, "B");
  assert.match(res.questions[0].explanation ?? "", /Calcific aortic stenosis/);
  assert.match(res.questions[0].educationalObjective ?? "", /pulsus parvus et tardus/);
  assert.equal(res.questions[0].explanationPage, 3);
  assert.equal(res.questions[1].correct, "C");
  assert.match(res.questions[1].explanation ?? "", /subepithelial immune complex humps/);
  assert.equal(res.questions[1].explanationPage, 4);

  // Also test separate explanations string (e.g. separate page range input 12-25)
  const qOnly = `[PDF page 1]
1. A 35-year-old woman has episodic headaches, diaphoresis, and palpitations. Which test is best?
A. Plasma free metanephrines
B. Serum cortisol
C. Serum gastrin
D. Urine 5-HIAA`;
  const sepExp = `[PDF page 12]
1. Correct Answer: A. Pheochromocytoma secretes catecholamines; plasma free metanephrines is the most sensitive initial test.`;
  const res2 = parseDocument(qOnly, "", sepExp);
  assert.equal(res2.questions[0].correct, "A");
  assert.match(res2.questions[0].explanation ?? "", /Pheochromocytoma/);
  assert.equal(res2.questions[0].explanationPage, 12);
  assert.equal(parseExplanationsText(sepExp).length, 1);
});

test("jobStore persists create/import session state and background jobs across simulated tab switches", () => {
  resetCreateSession();
  resetImportSession();
  updateCreateState({ phase: "writing", genStatus: "Writing 3/10…", blockTitle: "Cardio Drill" });
  assert.equal(getCreateState().phase, "writing");
  assert.equal(getCreateState().blockTitle, "Cardio Drill");

  updateImportState({ busy: "Reading pages 3–4…", expPagesText: "12-25", useAiAssemble: true });
  assert.equal(getImportState().busy, "Reading pages 3–4…");
  assert.equal(getImportState().expPagesText, "12-25");

  upsertBackgroundJob({
    id: "test-job",
    kind: "create",
    title: "Generating Cardio Drill",
    detail: "3/10 Qs ready",
    status: "running",
    href: "/create/",
  });
  dismissBackgroundJob("test-job");
  resetCreateSession();
  resetImportSession();
});
