import { test } from "node:test";
import assert from "node:assert/strict";
import { assessPageText } from "../src/lib/pdf/pageQuality";

const prose =
  "Nephrotic syndrome presents with massive proteinuria (> 3.5 g/day), hypoalbuminemia, hyperlipidemia and edema. " +
  "Minimal change disease is the most common cause in children and responds to corticosteroids. Membranous nephropathy " +
  "is a common cause in adults and is associated with anti-PLA2R antibodies, solid tumors, SLE and drugs such as NSAIDs. ";

test("clean prose is good", () => {
  const r = assessPageText(prose.repeat(3));
  assert.equal(r.quality, "good");
  assert.deepEqual(r.issues, []);
});

test("empty / image-only pages are poor", () => {
  assert.equal(assessPageText("").quality, "poor");
  assert.equal(assessPageText("Figure 3.2  Renal   p. 612").quality, "poor");
});

test("spaced-out letters and glued words are flagged", () => {
  const spaced = prose.split("").join(" ");
  assert.notEqual(assessPageText(spaced).quality, "good");
  const glued = (prose.replace(/ /g, "") + " ").repeat(3) + prose;
  assert.notEqual(assessPageText(glued).quality, "good");
});

test("table / diagram label soup is flagged for a check", () => {
  const soup = Array.from({ length: 40 }, (_, i) => (i % 3 ? `↑ ${["Na", "K", "Cl", "HCO3"][i % 4]}` : "Loop diuretics act on the thick ascending limb")).join("\n");
  const r = assessPageText(soup);
  assert.notEqual(r.quality, "good");
  assert.ok(r.issues.some((x) => /table|diagram/.test(x)));
});

test("garbled symbol-font characters are flagged", () => {
  const bad = prose.replace(/e/g, "");
  assert.equal(assessPageText(bad.repeat(2)).quality, "poor");
});
