import { test } from "node:test";
import assert from "node:assert/strict";
import { placeFigure } from "../src/lib/import/figurePlacement";
import { imageVerticalSpan } from "../src/lib/pdf/pdfProcessor";

const uw = { sourcePage: 1, endPage: 2, optionsPage: 1, optionsBottomY: 0.62, explanationPage: 1, explanationEndPage: 2 };

test("UWorld print: figure above the options is the stem, below them or on a later page is the explanation", () => {
  assert.deepEqual(placeFigure(1, 0.3, uw), { placement: "stem", sure: true });
  assert.deepEqual(placeFigure(1, 0.75, uw), { placement: "explanation", sure: true });
  assert.deepEqual(placeFigure(2, 0.1, uw), { placement: "explanation", sure: true });
});

test("stem spills onto page 2 with the options; figure on page 1 stays with the stem", () => {
  assert.equal(placeFigure(1, 0.8, { sourcePage: 1, endPage: 3, optionsPage: 2, optionsBottomY: 0.3, explanationPage: 2, explanationEndPage: 3 }).placement, "stem");
});

test("NBME form with a separate Answers & Explanations section", () => {
  const q = { sourcePage: 4, endPage: 4, optionsPage: 4, explanationPage: 31, explanationEndPage: 31 };
  assert.deepEqual(placeFigure(4, undefined, q), { placement: "stem", sure: true });
  assert.deepEqual(placeFigure(31, undefined, q), { placement: "explanation", sure: true });
});

test("same page, unknown position and explanation on that page: guess stem but flag it", () => {
  assert.deepEqual(placeFigure(1, undefined, { ...uw, optionsBottomY: null }), { placement: "stem", sure: false });
});

test("image span from a pdf.js transform", () => {
  // 200x100 image drawn at x=50, y=500 on a 612x792 page
  const s = imageVerticalSpan([200, 0, 0, 100, 50, 500], [0, 0, 612, 792])!;
  assert.ok(Math.abs(s.yTop - (792 - 600) / 792) < 1e-9);
  assert.ok(Math.abs(s.yBottom - (792 - 500) / 792) < 1e-9);
});
