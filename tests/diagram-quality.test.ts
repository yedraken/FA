import test from "node:test";
import assert from "node:assert/strict";
import {
  bestReference,
  quality,
  settings,
  graphFlags,
  verdict,
  defaults,
  feedback,
  rememberDiagram,
} from "../src/lib/media/diagramQuality";
import { parseLiving, renderLiving } from "../src/lib/media/living";
import { drawingMode } from "../src/lib/media/drawingIntent";
import { renderSceneSvg, type DiagramScene } from "../src/lib/media/svgScene";
import type { MediaItem } from "../src/lib/types";
const shape = {
  name: "A & B",
  form: "tube",
  points: [
    [150, 300],
    [300, 350],
  ],
};
const s = parseLiving({
  parts: [
    { ...shape, id: "one" },
    {
      ...shape,
      id: "two",
      name: "Outer structure",
      relation: "inhibits",
      target: "one",
      points: [
        [600, 250],
        [290, 360],
      ],
    },
  ],
});
test("source ranking requires a distinctive topic, excludes unreviewed and generated assets", () => {
  const item = {
    title: "Layered flower anatomy",
    tags: ["flower"],
    origin: "fa_pdf",
    kind: "anatomy",
  } as MediaItem;
  assert.equal(bestReference("flower anatomy", [item]), item);
  for (const text of ["anatomy", "unrelated anatomy"]) assert.equal(bestReference(text, [item]), undefined);
  assert.equal(
    bestReference("flower anatomy", [
      { ...item, needsLabel: true },
      { ...item, origin: "generated_graph" },
    ]),
    undefined,
  );
});
test("flag unsupported inhibition, duplicate geometry and missing endpoints", () => {
  assert.ok(quality(s, "anatomy", []).flags.some((x) => x.includes("inhibition")));
  assert.equal(quality(s, "drug inhibition", []).flags.length, 0);
  const graph = {
    nodes: [{ id: "a" }],
    edges: [{ id: "e", from: "a", to: "missing", type: "inhibit" }],
  } as DiagramScene;
  assert.equal(graphFlags(graph, "anatomy").length, 2);
  assert.ok(quality({ ...s, parts: [s.parts[0], s.parts[0]] }, "", []).flags.length);
});
test("verified relationships need a reason and guided review requires evidence for each ID", () => {
  const report = {
    visual: 90,
    issues: [],
    checks: [{ id: "a", reason: "supported by source", status: "supported" }],
  };
  assert.equal(verdict(report, ["a", "b"], false).flags.length, 1);
  assert.equal(verdict(report, ["a"], true).flags.length, 1);
  assert.throws(() => verdict({}, [], false));
  assert.equal(verdict({ ...report, visual: 3 }, ["a"], false).flags.length, 1);
});
test("mobile legend, hidden annotations, valid presets and escaped labels", () => {
  const mobile = renderLiving({ ...s, options: { ...defaults, canvas: "Mobile" } });
  assert.match(mobile, /1\. /);
  assert.match(mobile, /A &amp; B/);
  assert.doesNotMatch(renderLiving({ ...s, options: { ...defaults, annotations: "None" } }), /<text/);
  assert.equal(settings({ canvas: '"><script>' }).canvas, "Auto");
  assert.equal(drawingMode("draw a labelled flower"), "living");
  assert.equal(drawingMode("draw a graph of volume"), "structured");
});
test("trim oversized chart canvas without changing reference render", () => {
  const scene: DiagramScene = {
    nodes: [{ shape: "rect", id: "a", text: "Heading", box: [400, 400, 600, 600] }],
    edges: [],
    compartments: [],
    shapes: [],
    grid: { w: 1000, h: 1000 },
    canvas: { w: 1000, h: 1000 },
  };
  assert.ok(renderSceneSvg(scene, true).width < 500);
  assert.equal(renderSceneSvg(scene).width, 1000);
});
test("rejecting and later approving the same geometry changes future ranking", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let data = "";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { setItem: (_: string, v: string) => (data = v), getItem: () => data },
  });
  try {
    rememberDiagram("Flower anatomy", "Wrong connection", s);
    assert.equal(feedback("flower anatomy").rank(s), -1);
    assert.equal(feedback("other").rank(s), 0);
    rememberDiagram("Flower anatomy", "Approved", s);
    assert.equal(feedback("flower anatomy").rank(s), 1);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("review modes refuse missing evidence before any generation", async () => {
  const { generateCustomMedicalSvg } = await import("../src/lib/media/customSvgAi");
  await assert.rejects(
    generateCustomMedicalSvg("anatomy", { preferences: { ...defaults, accuracy: "Reference-guided" } }),
    /matching source/,
  );
});
test("crowded mobile keys keep numbered markers and do not expose labels in tests", () => {
  const parts = Array.from({ length: 24 }, (_, i) => ({ ...shape, id: "x" + i, name: "A label " + i }));
  const plan = parseLiving({ parts });
  const svg = renderLiving(plan, { mobile: true });
  assert.equal((svg.match(/<circle /g) ?? []).length, 24);
  assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
  assert.doesNotMatch(renderLiving(plan, { mobile: true, labels: false }), /<text/);
});
