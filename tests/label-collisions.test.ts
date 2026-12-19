import { test } from "node:test";
import assert from "node:assert/strict";
import { pathPolylines, reviewAndRepairSvg } from "../src/lib/media/svgReview";
import { normalizeScene, renderSceneSvg } from "../src/lib/media/svgScene";
import { arrange } from "../src/lib/media/labelLayout";

const doc = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">${body}</svg>`;

test("path data flattens to polylines, relative commands and curves included", () => {
  const [line] = pathPolylines("M10 10 h50 v20 l-10 10 Z");
  assert.deepEqual(line, [
    [10, 10],
    [60, 10],
    [60, 30],
    [50, 40],
    [10, 10],
  ]);
  const [curve] = pathPolylines("M0 0 C0 100 100 100 100 0");
  assert.equal(curve.length, 9);
  assert.deepEqual(curve.at(-1), [100, 0]);
  assert.ok(curve[4][1] > 70, "the curve bulges down");
  const two = pathPolylines("M0 0 L10 0 M20 20 q10 10 20 0 t20 0");
  assert.equal(two.length, 2);
  assert.deepEqual(two[1].at(-1), [60, 20]);
});

test("a connector running through a free label moves the label clear", () => {
  const svg = doc('<line x1="20" y1="100" x2="380" y2="100" stroke="#333" stroke-width="2"/><text x="200" y="105" font-size="14" text-anchor="middle">Pyruvate kinase</text>');
  const r = reviewAndRepairSvg(svg);
  const issue = r.issues.find((i) => i.kind === "label_on_edge");
  assert.ok(issue?.repaired, "reported and fixed");
  const y = Number(r.svg.match(/<text[^>]* y="([\d.]+)"/)![1]);
  assert.ok(Math.abs(y - 105) >= 10, `label moved off the line (y ${y})`);
  // Already clear: a second pass finds nothing.
  assert.equal(reviewAndRepairSvg(r.svg).issues.filter((i) => i.kind === "label_on_edge").length, 0);
});

test("labels inside a box get a halo instead of moving; leaders that end at a label are fine", () => {
  const boxed = doc(
    '<rect x="150" y="80" width="120" height="40" fill="#e0f2fe"/><text x="210" y="105" font-size="14" text-anchor="middle">Hexokinase</text>' +
      '<path d="M210 20 L210 280" fill="none" stroke="#111" stroke-width="2"/>',
  );
  const r = reviewAndRepairSvg(boxed);
  assert.ok(r.issues.some((i) => i.kind === "label_on_edge" && i.repaired && /halo/.test(i.message)));
  assert.match(r.svg, /<text[^>]*paint-order="stroke"/);
  assert.match(r.svg, /<text[^>]* y="105"/, "boxed label stays put");

  const leader = doc('<path d="M110 100 H140 L260 180" fill="none" stroke="#2b3d4f" stroke-width="1.5"/><text x="104" y="106" font-size="17" text-anchor="end">Left atrium</text>');
  assert.equal(reviewAndRepairSvg(leader).issues.filter((i) => i.kind === "label_on_edge").length, 0);

  // Filled outlines and marker definitions are not connectors.
  const shapes = doc(
    '<defs><marker id="m"><path d="M0 0 L10 5" stroke="#000" fill="none"/></marker></defs><path d="M150 60 L270 60 L270 140 L150 140 Z" fill="#fde68a" stroke="#92400e"/><text x="210" y="105" font-size="14" text-anchor="middle">Liver</text>',
  );
  assert.equal(reviewAndRepairSvg(shapes).issues.filter((i) => i.kind === "label_on_edge").length, 0);
});

test("checks can be limited to one kind", () => {
  const svg = doc('<text x="390" y="20" font-size="14">Overflowing caption text</text><line x1="0" y1="200" x2="400" y2="200" stroke="#000"/><text x="200" y="205" font-size="12" text-anchor="middle">Crossed</text>');
  const all = reviewAndRepairSvg(svg);
  assert.ok(all.issues.some((i) => i.kind === "offcanvas"));
  const only = reviewAndRepairSvg(svg, { checks: ["label_on_edge"] });
  assert.ok(only.issues.length > 0 && only.issues.every((i) => i.kind === "label_on_edge"));
  assert.match(only.svg, /viewBox="0 0 400 300"/, "the canvas is left alone");
});

test("scene edge labels avoid sitting on other arrows", () => {
  const { scene } = normalizeScene(
    {
      nodes: [
        { id: "a", text: "Glucose", box: [60, 440, 240, 520] },
        { id: "b", text: "Glucose-6-P", box: [760, 440, 940, 520] },
        { id: "c", text: "Insulin", box: [410, 80, 590, 160] },
        { id: "d", text: "GLUT4", box: [410, 820, 590, 900] },
      ],
      edges: [
        { id: "e1", from: "a", to: "b", type: "arrow", label: "Hexokinase" },
        { id: "e2", from: "c", to: "d", type: "arrow" },
      ],
    },
    { grid: { w: 1000, h: 1000 }, canvas: { w: 1000, h: 1000 } },
  );
  const r = renderSceneSvg(scene);
  // The label's white box must not cover the vertical arrow (x ≈ 500).
  const box = [...r.svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="4" fill="#ffffff"/g)].map((m) => m.slice(1).map(Number));
  assert.equal(box.length, 1);
  const [x, , w] = box[0];
  assert.ok(x > 502 || x + w < 498, `label box ${x.toFixed(0)}–${(x + w).toFixed(0)} is clear of the vertical arrow`);
  assert.ok(!r.audit.issues.some((i) => i.kind === "label_on_edge"));
});

test("anatomy leaders are routed around other labels' text", () => {
  // Five crowded labels near the top: one leader has to cross the first row of label text to reach the second row.
  const labels = [
    { at: [420, 215] as [number, number], name: "Afferent arteriole", id: 0 },
    { at: [480, 212] as [number, number], name: "Glomerular capillaries", id: 1 },
    { at: [540, 214] as [number, number], name: "Efferent arteriole", id: 2 },
    { at: [600, 216] as [number, number], name: "Bowman capsule", id: 3 },
    { at: [500, 218] as [number, number], name: "Mesangial cells", id: 4 },
  ];
  for (const canvas of ["Auto", "Portrait", "Landscape"] as const) {
    const { markup, viewBox } = arrange({ x: 300, y: 200, w: 400, h: 600 }, labels, canvas, (s) => s);
    assert.equal((markup.match(/<path d="M/g) ?? []).length, 5, "one leader per label");
    const reviewed = reviewAndRepairSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${markup}</svg>`, { checks: ["label_on_edge"], repair: false });
    assert.equal(reviewed.issues.length, 0, `${canvas}: ${reviewed.issues.map((i) => i.message).join("; ")}`);
  }
});
