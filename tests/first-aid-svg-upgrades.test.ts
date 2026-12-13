import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  auditScene,
  BIO_SHAPES,
  normalizeScene,
  renderSceneSvg,
  scalePathD,
  toNodeShape,
  wrapText,
} from "../src/lib/media/svgScene";
import {
  CUSTOM_SVG_PRESETS,
  formatPositionedLabels,
  repairFreeformSvg,
  sanitizeMedicalSvg,
  sceneResult,
} from "../src/lib/media/customSvgAi";
import { groupFigureTextSpans } from "../src/lib/pdf/pdfProcessor";

describe("First Aid SVG upgrades: orientation, icons, routing, and layout accuracy", () => {
  it("draws vertical phospholipid membranes, horizontal channels, and rotated GPCRs without ejecting membrane proteins", () => {
    const { scene } = normalizeScene(
      {
        compartments: [
          { id: "c1", label: "Tubular Lumen", box: [20, 60, 260, 740], style: "region" },
          { id: "c2", label: "TAL Cell", box: [280, 60, 700, 740], style: "solid" },
          { id: "c3", label: "Blood", box: [720, 60, 980, 740], style: "region" },
        ],
        nodes: [
          { id: "m1", text: "", shape: "membrane", box: [268, 80, 292, 720] },
          { id: "ch1", text: "NKCC2", shape: "channel", box: [250, 260, 310, 300], pos: "below" },
          { id: "g1", text: "V2R", shape: "gpcr", box: [680, 240, 740, 320], rotate: 270, pos: "right" },
          { id: "dna1", text: "DNA", shape: "dna", box: [450, 420, 490, 580] },
        ],
      },
      { grid: { w: 1000, h: 800 }, canvas: { w: 1000, h: 800 } },
    );

    const { svg, audit } = renderSceneSvg(scene);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);

    // Vertical membrane should emit vertical bead lines (x1 === x2)
    const memG = svg.match(/<g data-id="m1">([\s\S]*?)<\/g>/)?.[1] ?? "";
    const beadLines = [...memG.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)];
    assert.ok(beadLines.length >= 2, "vertical membrane draws two bead columns");
    for (const m of beadLines) assert.equal(m[1], m[3], "vertical membrane bead column has x1 === x2");

    // Channel embedded on vertical membrane stays centered near x=280 (NOT ejected away from m1!)
    const chG = svg.match(/<g data-id="ch1">([\s\S]*?)<\/g>/)?.[1] ?? "";
    const chRects = [...chG.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)];
    assert.equal(chRects.length, 2, "horizontal channel draws top and bottom protein bars");
    const chCenterX = Number(chRects[0][1]) + Number(chRects[0][3]) / 2;
    assert.ok(Math.abs(chCenterX - 280) < 5, `channel should stay on membrane (center x=${chCenterX})`);
    assert.ok(Number(chRects[0][3]) > Number(chRects[0][4]), "horizontal channel bars are wider than tall");

    // Rotated GPCR rotates icon body only, leaving text upright outside the rotated <g>
    const gpcrG = svg.match(/<g data-id="g1">([\s\S]*?)<\/g>/)?.[1] ?? "";
    assert.match(gpcrG, /transform="rotate\(270 /, "GPCR body rotated 270°");
    assert.match(svg, /<text[^>]*><tspan[^>]*>V2R<\/tspan><\/text>/, "GPCR label remains upright");

    // Vertical DNA runs top-to-bottom (polylines span >100px vertically)
    const dnaG = svg.match(/<g data-id="dna1">([\s\S]*?)<\/g>/)?.[1] ?? "";
    assert.match(dnaG, /<polyline points="/, "vertical DNA draws helical strands");

    assert.equal(audit.ok, true, "clean epithelial transport diagram passes audit");
  });

  it("renders all expanded First Aid medical, organ, immune, and structural icons with badges, borders, and bullet alignment", () => {
    const extraShapes = [
      "brace",
      "cross",
      "star",
      "lysosome",
      "ribosome",
      "chromosome",
      "plasmid",
      "mhc",
      "tcr",
      "neutrophil",
      "macrophage",
      "lymphocyte",
      "platelet",
      "synapse",
      "heart",
      "kidney",
      "lung",
      "liver",
      "brain",
      "vessel",
      "alveolus",
      "nephron",
    ] as const;

    assert.equal(toNodeShape("30S"), "ribosome");
    assert.equal(toNodeShape("PMN"), "neutrophil");
    assert.equal(toNodeShape("T-cell"), "lymphocyte");
    assert.equal(toNodeShape("MHC II"), "mhc");
    assert.equal(toNodeShape("Curly Brace"), "brace");
    assert.equal(toNodeShape("Glomerulus"), "glomerulus");
    assert.equal(toNodeShape("Renal tubule"), "nephron");
    assert.ok(BIO_SHAPES.length >= 50);

    const nodes = [
      ...extraShapes.map((shape, i) => ({
        id: `m${i}`,
        text: shape,
        shape,
        box: [30 + (i % 6) * 160, 40 + Math.floor(i / 6) * 180, 130 + (i % 6) * 160, 120 + Math.floor(i / 6) * 180],
      })),
      {
        id: "rls",
        text: "ALA Synthase",
        shape: "ellipse",
        border: "double",
        badge: "RLS",
        box: [40, 780, 220, 840],
      },
      {
        id: "pearls",
        text: "• Hyperammonemia\n• ↑ Orotic acid\n• X-linked recessive",
        shape: "rounded",
        border: "dashed",
        box: [280, 780, 560, 860],
      },
    ];
    const { scene } = normalizeScene({ nodes }, { grid: { w: 1000, h: 900 }, canvas: { w: 1000, h: 900 } });
    const { svg } = renderSceneSvg(scene);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    assert.equal(sanitizeMedicalSvg(svg).length, svg.length, "renderer output stays intact after sanitizer");

    // Rate-limiting enzyme has double ellipse + corner badge pill
    const rlsG = svg.match(/<g data-id="rls">([\s\S]*?)<\/g>/)?.[1] ?? "";
    assert.equal((rlsG.match(/<ellipse /g) ?? []).length, 2, "double border renders outer + inner ellipse");
    assert.match(rlsG, />RLS<\/text>/, "badge text rendered");

    // Multi-line bullet pearl box auto-aligns left (text-anchor="start") and has dashed stroke
    const pearlG = svg.match(/<g data-id="pearls">([\s\S]*?)<\/g>/)?.[1] ?? "";
    assert.match(pearlG, /stroke-dasharray="6 4"/, "dashed border rendered");
    assert.match(pearlG, /text-anchor="start"/, "bullet list auto-aligns left");
  });

  it("spreads multiple drugs/cofactors targeting the same reaction arrow and supports dashed feedback inhibition", () => {
    const { scene } = normalizeScene(
      {
        nodes: [
          { id: "a", text: "Glycine + Succinyl-CoA", box: [360, 80, 620, 130] },
          { id: "b", text: "δ-ALA", box: [410, 420, 570, 470] },
          { id: "d1", text: "Lead", shape: "diamond", box: [80, 160, 200, 220] },
          { id: "d2", text: "Heme", shape: "rounded", box: [80, 320, 200, 370] },
          { id: "c1", text: "Vit B6", shape: "pill", box: [760, 230, 880, 275] },
        ],
        edges: [
          { id: "e1", from: "a", to: "b", type: "arrow", label: "ALA synthase" },
          { id: "e2", from: "d1", to: "e1", type: "inhibit" },
          { id: "e3", from: "d2", to: "e1", type: "--|", sign: "-" },
          { id: "e4", from: "c1", to: "e1", type: "arrow", sign: "+" },
        ],
      },
      { grid: { w: 1000, h: 600 }, canvas: { w: 1000, h: 600 } },
    );

    const e3 = scene.edges.find((e) => e.id === "e3")!;
    assert.equal(e3.type, "inhibit");
    assert.equal(e3.dashed, true, "--| parses as dashed inhibition T-bar");

    const { svg } = renderSceneSvg(scene);
    const tipOf = (id: string) => {
      const d = svg.match(new RegExp(`<path data-id="${id}" d="([^"]+)"`))?.[1] ?? "";
      const nums = d.match(/-?[\d.]+/g)!.map(Number);
      return { x: nums[nums.length - 2], y: nums[nums.length - 1] };
    };
    const t2 = tipOf("e2");
    const t3 = tipOf("e3");
    const t4 = tipOf("e4");
    assert.ok(Math.hypot(t2.x - t3.x, t2.y - t3.y) > 25, "two inhibitors on the same reaction arrow land at separated points");
    assert.ok(Math.hypot(t3.x - t4.x, t3.y - t4.y) > 15, "cofactor and inhibitor land at distinct points along the arrow");
    assert.match(svg, /<path data-id="e3"[^>]*stroke-dasharray="7 5"[^>]*marker-end="url\(#mt_dc2626\)"/, "dashed inhibition T-bar rendered");
    assert.match(svg, /fill="#16a34a">\+<\/text>/, "positive regulatory sign defaults to green");
  });

  it("automatically curves straight arrows around an intermediate blocking box", () => {
    const { scene } = normalizeScene(
      {
        nodes: [
          { id: "a", text: "Step 1", box: [420, 60, 580, 110] },
          { id: "b", text: "Middle Box", box: [420, 260, 580, 320] },
          { id: "c", text: "Step 3", box: [420, 480, 580, 530] },
        ],
        edges: [{ id: "e_skip", from: "a", to: "c", type: "arrow" }],
      },
      { grid: { w: 1000, h: 600 }, canvas: { w: 1000, h: 600 } },
    );

    const { svg, audit } = renderSceneSvg(scene);
    const d = svg.match(/<path data-id="e_skip" d="([^"]+)"/)?.[1] ?? "";
    assert.match(d, /\bQ/, "straight edge hitting an intermediate box auto-curves with a quadratic bezier");
    assert.equal(
      audit.issues.filter((x) => x.kind === "edge_crosses_node").length,
      0,
      "auto-curved arrow avoids crossing the middle box",
    );
  });

  it("wraps long hyphenated/slashed medical terms cleanly, scales compact arc flags, and keeps shapes inside viewBox", () => {
    const wrapped = wrapText("Glucose-6-phosphate", 85, 13);
    assert.ok(wrapped.length >= 2, "long hyphenated medical word splits across lines");
    assert.equal(wrapped.join(""), "Glucose-6-phosphate");

    const ionWrapped = wrapText("Na⁺/K⁺/2Cl⁻", 45, 13);
    assert.ok(ionWrapped.length >= 2, "slashed transporter label splits cleanly");

    // Compact SVG arc flags (01 without space between large-arc and sweep flags)
    assert.equal(scalePathD("M10,20 A5,6 0 0170,80", 2, 0.5), "M 20 10 A 10 3 0 0 1 140 40");

    // Shape extending beyond canvas grows viewBox, and front-layer shapes render after nodes
    const { scene } = normalizeScene(
      {
        nodes: [{ id: "n1", text: "Enzyme", box: [100, 100, 240, 150] }],
        shapes: [
          { id: "s_far", kind: "path", d: "M 950 50 L 1120 120", stroke: "#2563eb" },
          { id: "s_front", kind: "rect", box: [95, 95, 245, 155], stroke: "#dc2626", layer: "front" },
        ],
      },
      { grid: { w: 1000, h: 800 }, canvas: { w: 1000, h: 800 } },
    );
    const { svg, width } = renderSceneSvg(scene);
    assert.ok(width >= 1120, `viewBox expanded to fit path shape (width=${width})`);
    assert.ok(svg.indexOf('data-id="s_front"') > svg.indexOf('data-id="n1"'), "front-layer shape draws above nodes");
  });

  it("audits missing PDF terms and packages audit results in sceneResult", () => {
    const { scene } = normalizeScene(
      {
        nodes: [{ id: "n1", text: "Pyruvate", box: [100, 100, 240, 150] }],
        edges: [],
      },
      { grid: { w: 1000, h: 800 }, canvas: { w: 1000, h: 800 } },
    );
    const audit = auditScene(scene, { vocabulary: "Pyruvate Acetyl-CoA Oxaloacetate" });
    assert.equal(audit.ok, false);
    assert.ok(audit.issues.some((i) => i.kind === "missing_words" && i.message.includes("oxaloacetate")));

    const res = sceneResult(scene, {
      reference: { mimeType: "image/png", base64: "AA", vocabulary: "Pyruvate Oxaloacetate", vocabularyScope: "figure" },
    });
    assert.equal(res.audit?.ok, false);
    assert.deepEqual(res.missingWords, ["oxaloacetate"]);
    assert.ok(CUSTOM_SVG_PRESETS.length >= 10, "expanded Step 1 presets available");
  });
});

describe("PDF positioned-label extraction and Freehand SVG repair upgrades", () => {
  it("groups adjacent PDF text spans into discrete 0–1000 positioned labels while separating columns", () => {
    const labels = groupFigureTextSpans(
      [
        { str: "δ-", x0: 110, y0: 210, x1: 122, y1: 224, h: 12 },
        { str: "ALA", x0: 123, y0: 210, x1: 148, y1: 224, h: 12 },
        { str: "synthase", x0: 152, y0: 210, x1: 205, y1: 224, h: 12 },
        // Separate column on same row (farther right)
        { str: "Cytosol", x0: 360, y0: 210, x1: 410, y1: 224, h: 12 },
        // Outside figure crop — should be ignored
        { str: "Page footer", x0: 10, y0: 780, x1: 90, y1: 792, h: 10 },
      ],
      { x0: 100, y0: 200, x1: 500, y1: 600 },
    );

    assert.equal(labels.length, 2);
    assert.equal(labels[0].text, "δ-ALA synthase");
    assert.deepEqual(labels[0].box, [25, 25, 263, 60]);
    assert.equal(labels[1].text, "Cytosol");
    assert.deepEqual(labels[1].box, [650, 25, 775, 60]);

    const note = formatPositionedLabels(labels);
    assert.match(note, /"δ-ALA synthase" @\[25,25,263,60\]/);
    assert.match(note, /"Cytosol" @\[650,25,775,60\]/);
  });

  it("repairs Freehand <path> arrows missing fill='none' and backwards marker-start arrowheads", () => {
    const broken = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">',
      '<defs><marker id="bi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#334155"/></marker></defs>',
      '<path d="M100,100 Q200,50 300,100" stroke="#dc2626" marker-end="url(#bi)"/>',
      '<path d="M100,200 L300,200" fill="none" stroke="#334155" marker-start="url(#bi)" marker-end="url(#bi)"/>',
      "</svg>",
    ].join("");
    const { svg, fixes } = repairFreeformSvg(broken);
    assert.match(svg, /<path fill="none" d="M100,100 Q200,50 300,100"/, "adds fill='none' to path arrow missing fill");
    assert.match(svg, /id="bi"[^>]*orient="auto-start-reverse"/, "upgrades bidirectional marker-start to auto-start-reverse");
    assert.equal(fixes.length, 2);
    // Second pass is idempotent
    const second = repairFreeformSvg(svg);
    assert.equal(second.fixes.length, 0);
  });
});
