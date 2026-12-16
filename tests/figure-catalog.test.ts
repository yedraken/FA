import test from "node:test";
import assert from "node:assert/strict";
import {
  catalog,
  findTemplates,
  hideLabels,
} from "../src/lib/media/figureCatalog";
import { examFigures, renderExamFigure } from "../src/lib/media/examFigures";
import { sanitizeMedicalSvg, svgTextRuns } from "../src/lib/media/customSvgAi";
test("all library templates render with finite coordinates, dimensions and editable labels", () => {
  assert.ok(catalog.length > 80);
  for (const t of catalog) {
    const { svg } = t.build(0);
    assert.match(svg, /viewBox=/, t.name);
    assert.doesNotMatch(svg, /NaN|Infinity|undefined/, t.name);
    assert.ok(svgTextRuns(svg).length, t.name);
    assert.ok(sanitizeMedicalSvg(svg));
  }
});
test("each synthetic case is distinct and renders deterministically through 100 rounds", () => {
  for (const f of examFigures) {
    const all = f.variants.map((_, i) => renderExamFigure(f, i));
    assert.equal(new Set(all).size, all.length);
    for (let j = 0; j < 100; j++) {
      const i = j % all.length;
      assert.equal(renderExamFigure(f, i), all[i]);
      assert.doesNotMatch(all[i], /NaN|Infinity|undefined/);
      assert.ok(!all[i].includes(f.variants[i]), f.name);
    }
    assert.equal(renderExamFigure(f, -1), all[0]);
  }
});
test("lookup handles aliases, subscript numbers, topics and filters", () => {
  assert.equal(findTemplates("CTG", "")[0].name, "Fetal monitoring strip");
  assert.ok(findTemplates("O2", "Pulmonary").length);
  assert.equal(findTemplates("CTG", "Atlas").length, 0);
  assert.ok(findTemplates("electrophoresis", "").length >= 2);
});
test("occlusion masks all selected labels without changing other text or attributes", () => {
  const s =
    '<svg><text id="x">A &amp; B</text><text>x</text><text><tspan>A &amp; B</tspan></text><text>xx</text></svg>';
  assert.equal(
    hideLabels(s, new Set(["A & B", "x"])),
    '<svg><text id="x">?</text><text>?</text><text><tspan>?</tspan></text><text>xx</text></svg>',
  );
});
import { parseValues } from "../src/lib/media/examFigures";
test("custom datasets validate size and bounds and recalculate totals", () => {
  for (const f of examFigures) {
    if (!f.input) continue;
    const values = parseValues(f.input, f.input.example)!;
    assert.ok(values);
    assert.equal(parseValues(f.input, "-5 " + f.input.example), null);
    assert.equal(
      parseValues(f.input, Array(f.input.count).fill("Infinity").join(" ")),
      null,
    );
    assert.throws(() => renderExamFigure(f, 1, [NaN]));
    const svg = renderExamFigure(f, 0, values);
    if (f.input.count === 4) assert.match(svg, />1000<\/text>/);
  }
});
test("table cells have unique coordinates and V/Q notes are XML escaped", () => {
  const table = findTemplates("Diagnostic test table", "")[0].build(0).svg;
  const positions = Array.from(
    table.matchAll(/<text x="(\d+)" y="(\d+)"[^>]*font-size="25"/g),
    (m) => m[1] + "-" + m[2],
  );
  assert.equal(new Set(positions).size, 9);
  const vq = findTemplates("V/Q Mismatch", "Atlas")[0].build(0).svg;
  assert.match(vq, /&lt; 15/);
  assert.match(vq, /V &amp; Q/);
});
