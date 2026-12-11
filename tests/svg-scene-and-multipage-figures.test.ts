import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  applySceneOps,
  canvasForAspect,
  fitText,
  measureText,
  normalizeScene,
  parseSceneOps,
  renderSceneSvg,
  safeColor,
  safePathD,
  scalePathD,
  sceneMissingWords,
  toEdgeType,
  toNodeShape,
} from "../src/lib/media/svgScene";
import {
  applySvgEdits,
  CUSTOM_SVG_SYSTEM_PROMPT,
  freeformResult,
  replaceSvgTextRun,
  repairFreeformSvg,
  sanitizeMedicalSvg,
  svgDimensions,
  svgTextRuns,
} from "../src/lib/media/customSvgAi";
import { missingWordsFromTexts } from "../src/lib/media/svgScene";
import { boxCover, boxIou, pageNeedsAiScan, parseAiDiagramBoxes, reconcilePageFigures } from "../src/lib/media/pdfFigures";
import { imagePageBox, type ExtractedPdfImage } from "../src/lib/pdf/pdfProcessor";
import { addCallObserver, callModel, setImageRouter, type CallRecord } from "../src/lib/ai/providers";

const root = path.resolve(import.meta.dirname, "..");

/** Rect / ellipse geometry of the first shape inside <g data-id="id">. */
function shapeOf(svg: string, id: string): { x: number; y: number; w: number; h: number } | null {
  const g = svg.match(new RegExp(`<g data-id="${id}">([\\s\\S]*?)</g>`))?.[1];
  if (!g) return null;
  const r = g.match(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/);
  if (r) return { x: +r[1], y: +r[2], w: +r[3], h: +r[4] };
  const e = g.match(/<ellipse cx="([-\d.]+)" cy="([-\d.]+)" rx="([\d.]+)" ry="([\d.]+)"/);
  if (e) return { x: +e[1] - +e[3], y: +e[2] - +e[4], w: +e[3] * 2, h: +e[4] * 2 };
  return null;
}

const HEME = {
  compartments: [
    { id: "c1", label: "Mitochondria", box: [20, 60, 480, 940], style: "region" },
    { id: "c2", label: "Cytoplasm", box: [500, 60, 980, 940], style: "region" },
  ],
  nodes: [
    { id: "n1", text: "Glycine + Succinyl-CoA", box: [60, 130, 300, 200], shape: "rectangle" },
    { id: "n2", text: "δ-Aminolevulinic acid", box: [60, 330, 300, 400], shape: "rect" },
    { id: "n3", text: "Porphobilinogen", box: [600, 330, 860, 400], shape: "rect" },
    { id: "n8", text: "Heme", box: [60, 860, 300, 920], shape: "rect", fill: "#fee2e2", stroke: "#dc2626" },
    { id: "n9", text: "Lead", box: [330, 430, 430, 480], shape: "text", color: "#dc2626" },
  ],
  edges: [
    { id: "e1", from: "n1", to: "n2", type: "arrow", label: "ALA synthase" },
    { id: "e2", from: "n2", to: "n3", type: "arrow", label: "ALA dehydratase" },
    { id: "e8", from: "n9", to: "e2", type: "inhibition" },
    { id: "e10", from: "Heme", to: "e1", type: "-|", curve: true, via: [[20, 600]] },
  ],
};

describe("Structured SVG scene: parsing, safety and drawing", () => {
  it("maps the shape / arrow words models use and whitelists colours and path data", () => {
    assert.equal(toNodeShape("Oval"), "ellipse");
    assert.equal(toNodeShape("rounded_rect"), "rounded");
    assert.equal(toNodeShape("Endoplasmic reticulum"), "er");
    assert.equal(toNodeShape("G-protein coupled receptor"), "gpcr");
    assert.equal(toNodeShape("something odd"), "rounded");
    assert.equal(toEdgeType("Inhibition"), "inhibit");
    assert.equal(toEdgeType("-|"), "inhibit");
    assert.equal(toEdgeType("⇌"), "reversible");
    assert.equal(toEdgeType("<->"), "both");
    assert.equal(toEdgeType("-->"), "dashed");
    assert.equal(toEdgeType("converts"), "arrow");
    assert.equal(safeColor("#DC2626"), "#dc2626");
    assert.equal(safeColor("rgb(1, 2, 3)"), "rgb(1,2,3)");
    assert.equal(safeColor("crimson"), "crimson");
    assert.equal(safeColor("url(#x)"), undefined);
    assert.equal(safeColor('red" onload="alert(1)'), undefined);
    assert.equal(safePathD("M 0 0 L 10 10 Z"), "M 0 0 L 10 10 Z");
    assert.equal(safePathD("M0 0 L10 10 url(javascript:alert(1))"), undefined);
    assert.equal(safePathD("L0 0"), undefined);
    assert.equal(scalePathD("M10,20 L30,40 H50 V60 A5,6 0 0 1 70,80 Z", 2, 0.5), "M 20 10 L 60 20 H 100 V 30 A 10 3 0 0 1 140 40 Z");
  });

  it("normalizes loose model JSON: unique ids, edges by label text, unresolved arrows dropped with a warning", () => {
    const { scene, warnings } = normalizeScene(
      {
        nodes: [
          { id: "a", text: "ATP", box: [10, 10, 100, 60] },
          { id: "a", label: "ADP", x: 200, y: 10, w: 90, h: 50, shape: "oval" },
          { text: "No position" },
        ],
        edges: [
          { from: "ATP", to: "ADP", type: "arrow" },
          { from: "a", to: "ghost" },
        ],
      },
      { grid: { w: 1000, h: 1000 }, canvas: { w: 1000, h: 800 } },
    );
    assert.equal(scene.nodes.length, 2);
    assert.notEqual(scene.nodes[0].id, scene.nodes[1].id);
    assert.equal(scene.nodes[1].shape, "ellipse");
    assert.equal(scene.edges.length, 1);
    assert.equal(scene.edges[0].from, scene.nodes[0].id);
    assert.equal(scene.edges[0].to, scene.nodes[1].id);
    assert.ok(warnings.some((w) => /no position/i.test(w)));
    assert.ok(warnings.some((w) => /ghost/.test(w)));
  });

  it("scales answers given in 0–1 fractions up to the 0–1000 grid instead of drawing everything in a corner", () => {
    const { scene } = normalizeScene(
      { nodes: [{ id: "a", text: "A", box: [0.1, 0.1, 0.3, 0.2] }, { id: "b", text: "B", box: [0.6, 0.7, 0.9, 0.8] }], edges: [{ from: "a", to: "b", via: [[0.5, 0.5]] }] },
      { grid: { w: 1000, h: 1000 }, canvas: { w: 1000, h: 800 } },
    );
    assert.deepEqual(scene.nodes[0].box.map(Math.round), [100, 100, 300, 200]);
    assert.deepEqual(scene.edges[0].via?.[0].map(Math.round), [500, 500]);
  });

  it("draws a valid, escaped SVG with inhibition T-bars that land on the reaction arrow, not under its label", () => {
    const { scene } = normalizeScene({ ...HEME, nodes: [...HEME.nodes, { id: "x", text: "<script>alert(1)</script>", box: [600, 600, 900, 660] }] }, { grid: { w: 1000, h: 1000 }, canvas: { w: 1000, h: 700 } });
    assert.equal(scene.edges.find((e) => e.id === "e8")?.to, "e2", "drug T-bar targets the reaction arrow");
    assert.equal(scene.edges.find((e) => e.id === "e10")?.from, "n8", "edge endpoints can be given as label text");
    const { svg, width, height } = renderSceneSvg(scene);
    assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"));
    assert.ok(width >= 1000 && height >= 700);
    assert.doesNotMatch(svg, /NaN|undefined|<script/);
    assert.match(svg, /&lt;script&gt;/);
    assert.match(svg, /marker id="mt_dc2626"/, "red T-bar marker defined");
    assert.match(svg, /marker-end="url\(#mt_dc2626\)"/);
    // the sanitizer leaves the renderer's output intact
    const safe = sanitizeMedicalSvg(svg);
    assert.equal(safe.length, svg.length);

    // where does the Lead T-bar end, and where is the "ALA dehydratase" label box?
    const leadPath = svg.match(/<path data-id="e8" d="([^"]+)"/)?.[1] ?? "";
    const nums = leadPath.match(/-?[\d.]+/g)!.map(Number);
    const end = { x: nums[nums.length - 2], y: nums[nums.length - 1] };
    const labelRects = [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="4" fill="#ffffff" fill-opacity="0.92"\/>/g)].map((m) => ({
      x: +m[1],
      y: +m[2],
      w: +m[3],
      h: +m[4],
    }));
    assert.ok(labelRects.length >= 2);
    for (const r of labelRects) {
      const inside = end.x > r.x && end.x < r.x + r.w && end.y > r.y && end.y < r.y + r.h;
      assert.ok(!inside, "an arrow label must never cover the point where a T-bar lands");
    }
  });

  it("fits text: long labels in tiny boxes grow the box instead of spilling out, and words are never cut", () => {
    const text = "Phosphoenolpyruvate carboxykinase";
    const { scene } = normalizeScene({ nodes: [{ id: "k", text, box: [100, 100, 160, 130], shape: "rounded" }] }, { canvas: { w: 1000, h: 800 }, grid: { w: 1000, h: 1000 } });
    const { svg } = renderSceneSvg(scene);
    const r = shapeOf(svg, "k")!;
    assert.ok(r.w > 60, "box widened");
    const fs = Number(svg.match(/<g data-id="k">[\s\S]*?font-size="([\d.]+)"/)![1]);
    const lines = [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
    assert.deepEqual(lines.join(" "), text, "every word kept, in order");
    for (const l of lines) assert.ok(measureText(l, fs) <= r.w, `"${l}" fits inside the box`);
    const fit = fitText("Glucose-6-phosphate dehydrogenase", 120, 60, 16);
    assert.ok(fit.fits && fit.lines.length >= 2 && fit.fs <= 16);
  });

  it("pushes overlapping boxes apart but leaves nested ones (a nucleus inside a cell) in place", () => {
    const { scene } = normalizeScene(
      {
        nodes: [
          { id: "a", text: "Pyruvate", box: [100, 100, 300, 160] },
          { id: "b", text: "Lactate", box: [150, 120, 350, 180] },
          { id: "cell", text: "", box: [500, 300, 900, 700], shape: "cell" },
          { id: "nuc", text: "Nucleus", box: [620, 420, 780, 560], shape: "nucleus" },
        ],
      },
      { canvas: { w: 1000, h: 1000 }, grid: { w: 1000, h: 1000 } },
    );
    const { svg } = renderSceneSvg(scene);
    const a = shapeOf(svg, "a")!;
    const b = shapeOf(svg, "b")!;
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    assert.ok(overlapX <= 0 || overlapY <= 0, "Pyruvate and Lactate no longer overlap");
    const nuc = shapeOf(svg, "nuc")!;
    assert.ok(Math.abs(nuc.x - 620) < 1 && Math.abs(nuc.y - 420) < 1, "nested nucleus untouched");
  });

  it("draws every biology icon and arrow type without broken markup", () => {
    const shapes = ["cell", "nucleus", "mitochondrion", "vesicle", "golgi", "er", "receptor", "gpcr", "channel", "transporter", "pump", "dna", "rna", "antibody", "bacterium", "virus", "rbc", "membrane", "diamond", "hexagon", "pill", "circle"];
    const nodes = shapes.map((s, i) => ({ id: `s${i}`, text: s, shape: s, box: [40 + (i % 6) * 160, 40 + Math.floor(i / 6) * 220, 160 + (i % 6) * 160, 150 + Math.floor(i / 6) * 220] }));
    const types = ["arrow", "inhibit", "both", "reversible", "line", "dashed", "dotted"];
    const edges = types.map((t, i) => ({ from: `s${i}`, to: `s${i + 6}`, type: t, sign: i % 2 ? "+" : "-" }));
    const { scene } = normalizeScene(
      { nodes, edges, compartments: [{ label: "Plasma membrane", box: [10, 10, 990, 990], style: "membrane" }, { label: "Matrix", box: [20, 20, 400, 400], style: "double", shape: "ellipse" }] },
      { grid: { w: 1000, h: 1000 }, canvas: { w: 1000, h: 1000 } },
    );
    const t0 = performance.now();
    const { svg } = renderSceneSvg(scene);
    assert.ok(performance.now() - t0 < 200, "renders fast");
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    for (let i = 0; i < shapes.length; i++) assert.match(svg, new RegExp(`<g data-id="s${i}">`));
    assert.equal((svg.match(/<svg/g) ?? []).length, 1);
    assert.equal((svg.match(/<g\b/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length, "balanced groups");
    assert.equal((svg.match(/<text\b/g) ?? []).length, (svg.match(/<\/text>/g) ?? []).length, "balanced text");
  });

  it("applies checker / user edits: relabel, retype, remove (with its arrows), add by label, odd op spellings", () => {
    const { scene } = normalizeScene(HEME, { grid: { w: 1000, h: 1000 }, canvas: { w: 1000, h: 700 } });
    const ops = parseSceneOps({
      ops: [
        { op: "update_node", id: "n2", data: { text: "δ-Aminolevulinic acid (ALA)" } },
        { op: "set", id: "e2", data: { type: "inhibit" } },
        { action: "delete", id: "n9" },
        { op: "add_edge", data: { from: "Porphobilinogen", to: "Heme", type: "dashed" } },
        { op: "add", type: "node", data: { id: "b6", text: "B6", box: [320, 240, 380, 290], shape: "pill" } },
        { op: "nonsense" },
      ],
    });
    assert.equal(ops.length, 5);
    const { scene: next, applied } = applySceneOps(scene, ops);
    assert.equal(applied, 5);
    assert.equal(next.nodes.find((n) => n.id === "n2")?.text, "δ-Aminolevulinic acid (ALA)");
    assert.equal(next.edges.find((e) => e.id === "e2")?.type, "inhibit");
    assert.ok(!next.nodes.some((n) => n.id === "n9"));
    assert.ok(!next.edges.some((e) => e.id === "e8"), "Lead's T-bar went with Lead");
    assert.ok(next.edges.some((e) => e.from === "n3" && e.to === "n8" && e.type === "dashed"));
    assert.ok(next.nodes.some((n) => n.id === "b6"));
    assert.equal(next.canvas.h, 700);
  });

  it("finds words printed in the PDF figure that the copy is missing (plural/hyphen tolerant)", () => {
    const { scene } = normalizeScene(HEME, {});
    const missing = sceneMissingWords(scene, "ALA synthase dehydratase Porphobilinogens Lead Ferrochelatase Uroporphyrinogen Succinyl-CoA 2 of");
    assert.deepEqual(missing.sort(), ["ferrochelatase", "uroporphyrinogen"]);
  });

  it("keeps reference proportions and reads SVG sizes for the Reservoir", () => {
    assert.deepEqual(canvasForAspect(1600, 800), { w: 1000, h: 500 });
    assert.deepEqual(canvasForAspect(0, 0), { w: 1000, h: 800 });
    assert.deepEqual(svgDimensions('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -4 1016 712" width="1016" height="712"></svg>'), { width: 1016, height: 712 });
    assert.deepEqual(svgDimensions("<svg><rect/></svg>"), { width: 1000, height: 800 });
    assert.ok(CUSTOM_SVG_SYSTEM_PROMPT.includes('viewBox="0 0 1000 800"'));
  });
});

describe("Freehand engine: repairs, label editing and AI edits on SVG source", () => {
  const LEGACY = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 800">',
    "<defs></defs>",
    '<rect x="10" y="10" width="200" height="60" rx="8" fill="#dbeafe" stroke="#2563eb"/>',
    '<text x="110" y="45" text-anchor="middle">Na+/K+ & Ca2+ pump</text>',
    '<text x="500" y="45"><tspan x="500" dy="0">pH < 7.35</tspan><tspan x="500" dy="1.2em">HCO&#8323;&#8315; low</tspan></text>',
    '<line x1="210" y1="40" x2="400" y2="40" stroke="#334155" marker-end="url(#arrowhead)"/>',
    '<line x1="210" y1="90" x2="400" y2="90" stroke="#b91c1c" style="marker-end:url(#inhibitBar)"/>',
    "</svg>",
  ].join("");

  it("repairs the hand-written SVG mistakes that blank the drawing or hide arrow direction", () => {
    const { svg, fixes } = repairFreeformSvg(sanitizeMedicalSvg(LEGACY));
    assert.match(svg, /Na\+\/K\+ &amp; Ca2\+ pump/, "bare & escaped");
    assert.match(svg, /pH &lt; 7\.35/, "bare < escaped");
    assert.match(svg, /HCO&#8323;&#8315; low/, "existing entities untouched");
    assert.match(svg, /<marker id="arrowhead"[^>]*orient="auto-start-reverse"><path d="M0,0\.6 L10,5 L0,9\.4 z" fill="#334155"/);
    assert.match(svg, /<marker id="inhibitBar"[^>]*><path d="M3,1\.5 L3,18\.5" stroke="#b91c1c"/, "T-bar marker in the line's own colour");
    assert.match(svg, /<svg[^>]*width="1000"[^>]*height="800"/);
    assert.equal(fixes.length, 3);
    // already-correct SVG is left alone
    const again = repairFreeformSvg(svg);
    assert.equal(again.svg, svg);
    assert.equal(again.fixes.length, 0);
  });

  it("lists every label (inside <text> and <tspan>) and edits one without touching the rest", () => {
    const svg = repairFreeformSvg(sanitizeMedicalSvg(LEGACY)).svg;
    const runs = svgTextRuns(svg);
    assert.deepEqual(
      runs.map((r) => r.text),
      ["Na+/K+ & Ca2+ pump", "pH < 7.35", "HCO₃⁻ low"],
    );
    const edited = replaceSvgTextRun(svg, runs[1], "pH < 7.30 & falling");
    assert.match(edited, /<tspan x="500" dy="0">pH &lt; 7\.30 &amp; falling<\/tspan>/);
    assert.deepEqual(svgTextRuns(edited).map((r) => r.text), ["Na+/K+ & Ca2+ pump", "pH < 7.30 & falling", "HCO₃⁻ low"]);
    assert.ok(freeformResult(edited).dataUrl.startsWith("data:image/svg+xml;base64,"));
  });

  it("applies the checker's find → replace edits: exact, whitespace/quote tolerant, never ambiguous ones", () => {
    const svg = '<svg viewBox="0 0 10 10"><text x="1">Lead</text><text x="2">Lead</text><line x1="0" y1="0" x2="5" y2="5" stroke="#334155"/></svg>';
    const r = applySvgEdits(svg, [
      { find: ">Lead<", replace: ">Pb<" },
      { find: '<text x="1">Lead</text>', replace: '<text x="1">Lead (Pb)</text>' },
      { find: "<line  x1='0' y1='0'   x2='5'", replace: '<line x1="0" y1="0" x2="9"' },
      { find: "not in the svg", replace: "x" },
    ]);
    assert.equal(r.applied, 2);
    assert.equal(r.skipped, 2);
    assert.match(r.svg, /<text x="1">Lead \(Pb\)<\/text><text x="2">Lead<\/text>/);
    assert.match(r.svg, /x2="9" y2="5"/);
  });

  it("flags PDF words missing from a freehand drawing", () => {
    assert.deepEqual(missingWordsFromTexts(["Na+/K+ ATPase", "Digoxin"], "Na+/K+ ATPase digoxin ouabain"), ["ouabain"]);
    const res = freeformResult('<svg viewBox="0 0 10 10"><text>Digoxin</text></svg>', {
      reference: { mimeType: "image/png", base64: "AA", vocabulary: "Digoxin Ouabain", vocabularyScope: "figure" },
    });
    assert.deepEqual(res.missingWords, ["ouabain"]);
    assert.equal(res.engine, "freeform");
  });

  it("wires the Freehand engine to the same check / fix / label tools as Faithful", () => {
    const ai = fs.readFileSync(path.join(root, "src/lib/media/customSvgAi.ts"), "utf8");
    assert.match(ai, /freeformWithCheck/);
    assert.match(ai, /reviewFreeformSvg\(svg, \{ reference: ref/);
    assert.match(ai, /svgParseError\(svg\)/);
    const ui = fs.readFileSync(path.join(root, "src/components/media/CustomSvgCreator.tsx"), "utf8");
    assert.match(ui, /reviseFreeformSvg\(/);
    assert.match(ui, /reviewFreeformSvg\(/);
    assert.match(ui, /Edit labels \(\{textRuns\.length\}\)/);
    assert.doesNotMatch(ui, /\{engine === "structured" && \(\s*<label/);
  });
});

describe("Image routing for diagram copying", () => {
  it("keepModel sends images to the chosen vision model instead of the Image reader", async () => {
    const records: CallRecord[] = [];
    const off = addCallObserver((r) => records.push(r));
    setImageRouter(() => ({ provider: "gemini", model: "gemini-flash-lite-latest", apiKey: "" }));
    try {
      const cfg = { provider: "openai" as const, model: "gpt-5", apiKey: "" };
      const img = [{ mimeType: "image/png", base64: "AAAA" }];
      await callModel(cfg, { system: "s", prompt: "p", images: img }).catch(() => {});
      await callModel(cfg, { system: "s", prompt: "p", images: img, keepModel: true }).catch(() => {});
      assert.equal(records.length, 2);
      assert.equal(records[0].provider, "gemini");
      assert.equal(records[0].routed, true);
      assert.equal(records[1].provider, "openai");
      assert.equal(records[1].routed, false);
    } finally {
      setImageRouter(null);
      off();
    }
  });
});

const img = (o: Partial<ExtractedPdfImage>): ExtractedPdfImage => ({ page: 1, dataUrl: "data:image/png;base64,AAAA", width: 400, height: 300, ...o });

describe("Multi-page AI figure extraction", () => {
  it("merges AI boxes with local finds without duplicates and without losing either side's figures", () => {
    const raster = img({ sourceKind: "raster", pageBox: [0.1, 0.1, 0.45, 0.4] });
    const vectorFragment = img({ sourceKind: "vector_diagram", bbox: [0.55, 0.12, 0.75, 0.3] });
    const vectorElsewhere = img({ sourceKind: "vector_diagram", bbox: [0.1, 0.7, 0.9, 0.95] });
    const aiSameAsRaster = img({ sourceKind: "ai_diagram", bbox: [0.09, 0.09, 0.46, 0.41], signature: "a1" });
    const aiCartoon = img({ sourceKind: "ai_diagram", bbox: [0.5, 0.1, 0.95, 0.45], signature: "a2" });
    const aiDuplicate = img({ sourceKind: "ai_diagram", bbox: [0.51, 0.11, 0.94, 0.44], signature: "a3" });
    const out = reconcilePageFigures([raster, vectorFragment, vectorElsewhere], [aiSameAsRaster, aiCartoon, aiDuplicate]);
    assert.ok(out.includes(raster), "embedded image kept at native resolution");
    assert.ok(!out.includes(aiSameAsRaster), "AI crop of the same image dropped");
    assert.ok(out.includes(aiCartoon), "AI-boxed cartoon kept");
    assert.ok(!out.includes(aiDuplicate), "duplicate AI box dropped");
    assert.ok(!out.includes(vectorFragment), "vector fragment inside the AI box dropped (labels stay together)");
    assert.ok(out.includes(vectorElsewhere), "vector diagram the AI missed is kept");
    assert.equal(out.length, 3);
    assert.ok(boxIou([0, 0, 1, 1], [0, 0, 0.5, 1]) === 0.5);
    assert.ok(boxCover([0, 0, 1, 1], [0.2, 0.2, 0.4, 0.4]) === 1);
  });

  it("only spends AI calls on pages that have drawings or images", () => {
    assert.equal(pageNeedsAiScan({ graphicBoxes: 0, images: 0 }), false);
    assert.equal(pageNeedsAiScan({ graphicBoxes: 2, images: 0 }), false);
    assert.equal(pageNeedsAiScan({ graphicBoxes: 40, images: 0 }), true);
    assert.equal(pageNeedsAiScan({ graphicBoxes: 0, images: 1 }), true);
    assert.equal(pageNeedsAiScan(undefined), true);
  });

  it("keeps up to 12 figures per page and small 2-column figures, drops specks", () => {
    const figures = Array.from({ length: 15 }, (_, i) => ({ title: `F${i}`, kind: "diagram", box: [0.05, i * 0.065, 0.17, i * 0.065 + 0.055] }));
    figures.push({ title: "speck", kind: "diagram", box: [0.5, 0.5, 0.52, 0.51] });
    const parsed = parseAiDiagramBoxes({ figures });
    assert.equal(parsed.length, 12);
    assert.ok(parsed.every((p) => p.title !== "speck"));
  });

  it("works out where an embedded image sits on the page from its transform", () => {
    // 200×100 pt image drawn at (50, 600) on a 600×800 pt page
    const box = imagePageBox([200, 0, 0, 100, 50, 600], [0, 0, 600, 800])!;
    assert.deepEqual(box.map((n) => +n.toFixed(3)), [0.083, 0.125, 0.417, 0.25]);
  });

  it("no longer caps the AI scan at 12 pages, runs pages in parallel and keeps local results when the AI fails", () => {
    const src = fs.readFileSync(path.join(root, "src/lib/media/pdfFigures.ts"), "utf8");
    assert.doesNotMatch(src, /pages\.length\s*<=\s*12/);
    assert.match(src, /runAdaptivePool\(pages\.length/);
    assert.match(src, /aiFailedPages/);
    assert.match(src, /onPartial/);
    const page = fs.readFileSync(path.join(root, "src/app/media/page.tsx"), "utf8");
    assert.doesNotMatch(page, /up to 12 pages/);
    assert.match(page, /labelCandidates\(/);
    assert.match(page, /Adjust crop/);
    assert.match(page, /pdfBox: cropBox/);
  });
});
