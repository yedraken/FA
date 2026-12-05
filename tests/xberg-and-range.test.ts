import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { formatPageList, parsePageRange } from "../src/lib/pdf/pdfProcessor";
import { parseXbergResponse, sanitizeXbergServerUrl } from "../src/lib/pdf/xbergClient";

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
    pageCount?: number;
    elapsedMs?: number;
    error?: string;
  }>;
  normalizeXbergResult: (raw: unknown) => { text: string; pages: { page: number; text: string }[]; pageCount: number };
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
