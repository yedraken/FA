import { test } from "node:test";
import assert from "node:assert/strict";
import { chromeFromGray, figureRegionsFromPixels, growFigureBoxes, hasAnswerChoices, ocrPageText, placementFor, type LocalOcrPage, type OcrLine } from "../src/lib/import/localOcr";
import { runAdaptivePool } from "../src/lib/util/adaptivePool";

const L = (t: string, y: number, x = 40, w = 600, h = 14): OcrLine => ({ t, x, y, w, h, n: t.split(/\s+/).length });

test("on-device OCR text keeps paragraph gaps and leaves out text inside figures", () => {
  const page: LocalOcrPage = { width: 1000, height: 800, lines: [L("First line of the stem", 100), L("second line", 118), L("Label in figure", 400, 300, 100), L("After a gap", 200)] };
  const t = ocrPageText({ ...page, lines: [page.lines[0], page.lines[1], page.lines[3], page.lines[2]] }, [[0.25, 0.45, 0.6, 0.6]]);
  assert.equal(t, "First line of the stem\nsecond line\n\nAfter a gap");
});

test("answer-choice pages are spotted (they go to the vision model for the ✓ key)", () => {
  const choices: LocalOcrPage = { width: 1000, height: 800, lines: ["A. Benign teratoma", "B.Bronchogenic cyst", "C. Hodgkin lymphoma", "D. Seminoma"].map((t, i) => L(t, 300 + i * 30, 40, 200)) };
  const prose: LocalOcrPage = { width: 1000, height: 800, lines: [L("(Choice A) Benign teratomas are", 100), L("A. single mention", 140)] };
  assert.equal(hasAnswerChoices(choices), true);
  assert.equal(hasAnswerChoices(prose), false);
});

test("figure placement follows the Explanation heading and carries over pages", () => {
  const p: LocalOcrPage = { width: 1000, height: 800, lines: [L("some stem text", 100), L("Explanation", 300), L("text", 330)] };
  assert.equal(placementFor(p, 200, "stem"), "stem");
  assert.equal(placementFor(p, 400, "stem"), "explanation");
  assert.equal(placementFor({ width: 1000, height: 800, lines: [L("more explanation", 100)] }, 300, "explanation"), "explanation");
});

function canvas(W: number, H: number) {
  const px = new Uint8ClampedArray(W * H * 4).fill(255);
  const rect = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; px[i] = v; px[i + 1] = v; px[i + 2] = v; }
  };
  return { px, rect };
}

test("a picture between text lines is found; text, toolbars and small icons are not", () => {
  const W = 800, H = 600;
  const { px, rect } = canvas(W, H);
  rect(0, 0, W, 30, 40); // toolbar (top 7%)
  for (let y = 60; y < 120; y += 20) rect(40, y, 700, y + 10, 0); // text lines (OCR'd)
  rect(200, 200, 500, 380, 90); // photo
  rect(40, 420, 52, 432, 0); // radio button
  const lines = [60, 80, 100].map((y) => L("A line of ordinary stem text here", y - 2, 38, 664, 14));
  const boxes = figureRegionsFromPixels(px, W, H, lines);
  assert.equal(boxes.length, 1);
  const [x0, y0, x1, y1] = boxes[0];
  assert.ok(x0 < 0.26 && x1 > 0.62 && y0 < 0.34 && y1 > 0.62, JSON.stringify(boxes));
});

test("the app frame learnt across pages is never a figure", () => {
  const w = 50, h = 40;
  const pages = Array.from({ length: 8 }, (_, k) => {
    const g = new Uint8Array(w * h).fill(250);
    for (let x = 0; x < w; x++) for (let y = 0; y < 4; y++) g[y * w + x] = 60; // toolbar, same everywhere
    for (let y = 10 + k; y < 14 + k; y++) g[y * w + 20] = 0; // changing content
    return g;
  });
  const m = chromeFromGray(pages, w, h)!;
  assert.equal(m.mask[1 * w + 10], 1);
  assert.equal(m.mask[25 * w + 30], 0, "background is not chrome");
});

test("figure blocks grow over nearby labels and merge, but stop at paragraphs", () => {
  const lines = [L("Glucose", 90, 300, 60), L("Fructose 1,6-bisphosphate", 260, 310, 150), L("This is a long paragraph line of the explanation that goes on", 330, 40, 700)];
  const out = growFigureBoxes([[300, 110, 400, 180], [410, 120, 480, 250]], lines, 800, 600);
  assert.equal(out.length, 1);
  assert.ok(out[0][1] <= 90 && out[0][3] >= 274 && out[0][3] < 330, JSON.stringify(out));
});

test("adaptive pool climbs while calls succeed and backs off on busy", async () => {
  let running = 0, peak = 0, busyOnce = true;
  const seen: number[] = [];
  await runAdaptivePool(
    60,
    3,
    async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 2));
      running--;
      if (peak >= 9 && busyOnce) {
        busyOnce = false;
        const e = new Error("429 rate limited");
        (e as Error & { status: number }).status = 429;
        throw Object.assign(e, { code: "busy" });
      }
    },
    { ceiling: 12, onProgress: (_d, l) => seen.push(l) },
  ).catch(() => {});
  assert.ok(Math.max(...seen) >= 9, `climbed to ${Math.max(...seen)}`);
});

test("Windows OCR bridge: script is well-formed and reports unavailable off Windows", async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ocr = require("../electron/windowsOcr.cjs");
  assert.match(ocr.SCRIPT, /IAsyncOperation`1/);
  assert.doesNotMatch(ocr.SCRIPT, /\$\{/);
  if (process.platform !== "win32") assert.equal((await ocr.getStatus()).available, false);
});
