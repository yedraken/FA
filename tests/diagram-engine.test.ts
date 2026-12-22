import { test } from "node:test";
import assert from "node:assert/strict";
import { ATLAS_SPECS } from "../src/lib/media/atlasSpecs";
import { clip, fmtTick, logTicks, niceTicks, Panel, smooth, through, timeTicks, type P } from "../src/lib/media/graphKit";
import { renderGraphSvg } from "../src/lib/media/graphEngine";
import { layoutMedicalSpec, parseMedicalDiagramSpec, type MedicalDiagramSpec } from "../src/lib/media/svgAutoLayout";
import { spread } from "../src/lib/media/svgFlowLayout";
import { GOLDEN_EXAMPLES } from "../src/lib/media/svgGoldenExamples";
import { Router, simplify, type Port } from "../src/lib/media/svgRouter";
import { applySceneOps, auditScene, normalizeScene, renderSceneSvg } from "../src/lib/media/svgScene";
import { SPECS } from "./helpers/diagramPlans";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const PLANS: [string, MedicalDiagramSpec][] = [...Object.entries(GOLDEN_EXAMPLES), ...Object.entries(ATLAS_SPECS), ...Object.entries(SPECS)].map(([name, raw]) => [name, parseMedicalDiagramSpec(raw)!]);

/** The outline of every plain box, by node id. */
function boxes(svg: string): Map<string, Box> {
  const found = new Map<string, Box>();
  for (const m of svg.matchAll(/<g data-id="([^"]+)">((?:<rect [^>]*>){1,2})/g)) {
    // The first of two is the shadow
    const n = m[2].match(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"[^>]*>$/);
    if (n) found.set(m[1], { x: +n[1], y: +n[2], w: +n[3], h: +n[4] });
  }
  return found;
}
/** First and last point of every arrow, by edge id. */
function arrows(svg: string): Map<string, [P, P]> {
  const found = new Map<string, [P, P]>();
  for (const m of svg.matchAll(/<path data-id="([^"]+)" d="([^"]+)"/g)) {
    const n = m[2].match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    found.set(m[1], [[n[0], n[1]], [n[n.length - 2], n[n.length - 1]]]);
  }
  return found;
}
/** 0 on the outline; negative inside. */
const away = ([x, y]: P, b: Box) => Math.max(b.x - x, x - b.x - b.w, b.y - y, y - b.y - b.h);

test("every built-in plan is drawn without overlaps, and its arrows touch the boxes they join", () => {
  for (const [name, spec] of PLANS) {
    const { scene } = layoutMedicalSpec(spec);
    const r = renderSceneSvg(scene, true);
    assert.deepEqual(auditScene(scene, { rendered: r }).issues, [], name);
    assert.doesNotMatch(r.svg, /NaN|undefined|Infinity/, name);
    const [box, arrow] = [boxes(r.svg), arrows(r.svg)];
    let checked = 0;
    for (const e of scene.edges) {
      const ends = arrow.get(e.id);
      assert.ok(ends, `${name}: ${e.id} is drawn`);
      [e.from, e.to].forEach((id, i) => {
        const b = box.get(id);
        const node = scene.nodes.find((n) => n.id === id);
        // Icons and enzyme names have no box of their own
        if (!b || !["rect", "rounded", "pill"].includes(node?.shape ?? "") || ["enzyme", "ratelimiting"].includes(node?.role ?? "")) return;
        checked++;
        const gap = away(ends[i], b);
        assert.ok(gap > -1 && gap < 9, `${name}: ${e.id} stops ${gap.toFixed(1)} px from ${id}`);
      });
    }
    assert.ok(checked > 0 || !scene.edges.length, `${name} has arrows to check`);
  }
});

test("a drug that acts on two steps is drawn beside each of them", () => {
  const { scene } = layoutMedicalSpec(
    parseMedicalDiagramSpec({
      title: "Two targets",
      archetype: "pathway",
      nodes: [
        { id: "a", text: "Precursor", role: "substrate" },
        { id: "b", text: "Middle" },
        { id: "c", text: "Product", role: "product" },
        { id: "d", text: "Drug X", role: "drug" },
      ],
      edges: [
        { id: "e1", from: "a", to: "b", type: "arrow" },
        { id: "e2", from: "b", to: "c", type: "arrow" },
        { id: "e3", from: "d", to: "e1", type: "inhibit" },
        { id: "e4", from: "d", to: "e2", type: "inhibit" },
      ],
    })!,
  );
  const drugs = scene.nodes.filter((n) => n.text.includes("Drug X"));
  assert.equal(drugs.length, 2);
  const middle = (id: string) => {
    const b = scene.nodes.find((n) => n.id === id)!.box;
    return (b[1] + b[3]) / 2;
  };
  const [first, second] = drugs.map((n) => middle(n.id)).sort((x, y) => x - y);
  assert.ok(first > middle("a") && first < middle("b"), "beside the first step");
  assert.ok(second > middle("b") && second < middle("c"), "beside the second step");
});

test("a compartment's stated zone decides its side, whatever its label says", () => {
  const { scene } = layoutMedicalSpec(parseMedicalDiagramSpec(SPECS["preset-insulin"])!);
  const at = (text: string) => scene.compartments.find((c) => c.label?.includes(text))!.box[0];
  assert.ok(at("Blood (glucose)") < at("β-cell") && at("β-cell") < at("Blood (insulin)"));
});

test("moving a box in the editor reroutes its arrows", () => {
  const { scene } = layoutMedicalSpec(parseMedicalDiagramSpec(GOLDEN_EXAMPLES.pathway)!);
  const edge = scene.edges.find((e) => scene.nodes.some((n) => n.id === e.from) && scene.nodes.some((n) => n.id === e.to))!;
  const [x0, y0, x1, y1] = scene.nodes.find((n) => n.id === edge.to)!.box;
  const moved = applySceneOps(scene, [{ op: "update", type: "node", id: edge.to, data: { box: [x0 + 60, y0 + 40, x1 + 60, y1 + 40] } }]);
  assert.equal(moved.applied, 1);
  const r = renderSceneSvg(moved.scene, true);
  const box = boxes(r.svg).get(edge.to);
  assert.ok(box, "the moved box is drawn");
  assert.ok(Math.abs(away(arrows(r.svg).get(edge.id)![1], box)) < 9);
});

test("boxes that overlap are pushed apart once, with their arrows still attached", () => {
  // The older renderer, used for copies of a reference image
  const { scene } = normalizeScene({
    title: "Copy",
    canvas: { w: 800, h: 600 },
    grid: { w: 1000, h: 1000 },
    nodes: [
      { id: "a", text: "Alpha", shape: "rect", box: [400, 200, 600, 320] },
      { id: "b", text: "Beta", shape: "rect", box: [400, 290, 600, 410] },
      { id: "c", text: "Gamma", shape: "rect", box: [400, 700, 600, 800] },
    ],
    edges: [{ id: "e", from: "b", to: "c", type: "arrow" }],
    compartments: [],
    shapes: [],
  });
  const { svg } = renderSceneSvg(scene);
  const line = svg.match(/data-id="e"[^>]*d="M([-\d.]+),([-\d.]+)/) ?? svg.match(/<path[^>]*d="M([-\d.]+)[ ,]([-\d.]+)[^"]*"[^>]*data-id="e"/);
  const rect = [...svg.matchAll(/<g data-id="b"[^>]*>.*?<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"/g)][0];
  assert.ok(line && rect, "the arrow and the box are both drawn");
  const b = { x: +rect[1], y: +rect[2], w: +rect[3], h: +rect[4] };
  assert.ok(Math.abs(away([+line[1], +line[2]], b)) < 8, "the arrow starts at the moved box");
});

test("routes go round boxes at right angles and count a crossing on a grid line once", () => {
  const down = (x: number, y: number, cost = 0): Port => ({ p: [x, y], dir: [0, 1], cost });
  const wall = { x: 60, y: 80, w: 80, h: 40 };
  const round = new Router([wall]).route({ starts: [down(100, 20)], ends: [down(100, 200)], keys: ["a"] })!;
  for (let i = 1; i < round.length; i++) {
    const [p, q] = [round[i - 1], round[i]];
    assert.ok(Math.abs(p[0] - q[0]) < 0.2 || Math.abs(p[1] - q[1]) < 0.2, "only level and upright stretches");
  }
  assert.equal(clip(round, wall, -1).length, 0, "never through the box");

  // An arrow already runs across. A detour round its end is cheaper than crossing it.
  const router = new Router([]);
  router.commit([[0, 100], [130, 100]], ["other"]);
  const near = router.route({ starts: [down(120, 20)], ends: [down(150, 200)], keys: ["mine"] })!;
  assert.equal(clip(near, { x: 0, y: 99, w: 128, h: 2 }, 0).length, 0);
  assert.deepEqual(simplify([[0, 0], [0, 5], [0, 9], [4, 9]]), [[0, 0], [0, 9], [4, 9]]);
});

test("spreading keeps the gaps and stays as close as it can to what was asked", () => {
  assert.deepEqual(spread([0, 100], [50]), [0, 100]);
  const xs = spread([10, 10, 10], [40, 40]);
  assert.ok(xs[1] - xs[0] >= 39.99 && xs[2] - xs[1] >= 39.99);
  assert.ok(Math.abs(xs[1] - 10) < 0.01, "shares the move between both sides");
});

test("axes use round numbers", () => {
  assert.deepEqual(niceTicks(0, 187.62), [0, 50, 100, 150]);
  assert.deepEqual(niceTicks(0, 110), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceTicks(-2, 4, 6), [-2, -1, 0, 1, 2, 3, 4]);
  assert.deepEqual(timeTicks(48, "Time after randomization (months)"), [0, 6, 12, 18, 24, 30, 36, 42, 48]);
  assert.deepEqual(logTicks(0.01, 1000).map(fmtTick), ["0.01", "0.1", "1", "10", "100", "1000"]);
  assert.equal(fmtTick(1e6), "10⁶");
  assert.equal(fmtTick(-0.5), "−0.5");
});

test("a line that leaves the graph is cut off, not bent along the edge", () => {
  const runs = clip([[0, 0], [10, 20]], { x: 0, y: 0, w: 10, h: 10 }, 0);
  assert.deepEqual(runs, [[[0, 0], [5, 10]]]);
  const svg = renderGraphSvg({
    kind: "xy_curves",
    xLabel: "1/[S]",
    yLabel: "1/V",
    xRange: [-2, 4],
    yRange: [0, 10],
    series: [{ label: "Inhibitor", fn: "lineweaver", params: { vmax: 0.25, km: 0.6 } }],
  });
  const d = svg.match(/<path d="([^"]+)" fill="none"/)![1];
  const ys = d.match(/-?[\d.]+,(-?[\d.]+)/g)!.map((p) => Number(p.split(",")[1]));
  assert.ok(ys.filter((y) => y === Math.min(...ys)).length <= 2, "no flat stretch at the top");
});

test("curves through data stay within it, and data outside the stated range still shows", () => {
  const fn = through([[0, 0], [1, 10], [2, 10], [3, 0]]);
  for (let x = 0; x <= 3; x += 0.05) assert.ok(fn(x) >= -1e-9 && fn(x) <= 10 + 1e-9);
  assert.equal(smooth([[0, 0], [5, 5], [2, 8], [0, 0]]).length, 4, "a loop is left alone");
  const svg = renderGraphSvg({ kind: "xy_curves", xLabel: "x", yLabel: "y", xRange: [0, 10], yRange: [0, 5], series: [{ label: "A", points: [[0, 0], [5, 4], [10, 40]] }] });
  assert.match(svg, />40</, "the axis grows to fit");
});

test("curve names fall back to a key when there is no room beside the lines", () => {
  const g = new Panel({ x: 0, y: 0, w: 300, h: 200 }, [0, 10], [0, 10]);
  const lines = [4.6, 5, 5.4].map((y) => g.curve([[0, y], [10, y]], { color: "#123456" }));
  g.names(lines.map((line, i) => ({ label: `A long curve name ${i}`, line, color: "#123456" })));
  assert.match(g.out.join(""), /<rect [^>]*rx="7"/, "drawn as a boxed key");
  const roomy = new Panel({ x: 0, y: 0, w: 300, h: 200 }, [0, 10], [0, 10]);
  roomy.names([{ label: "Alone", line: roomy.curve([[0, 5], [10, 5]], { color: "#123456" }), color: "#123456" }]);
  assert.doesNotMatch(roomy.out.join(""), /<rect/);
});
