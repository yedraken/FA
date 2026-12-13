import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ANATOMY_STAMP_NAMES, renderAnatomyStamp } from "../src/lib/media/svgAnatomyStamps";
import { auditScene, normalizeScene, renderSceneSvg, toNodeShape } from "../src/lib/media/svgScene";
import { DIAGRAM_ARCHETYPES, layoutMedicalSpec, parseMedicalDiagramSpec } from "../src/lib/media/svgAutoLayout";
import { classifyDiagramArchetype, GOLDEN_EXAMPLES, selectGoldenExample } from "../src/lib/media/svgGoldenExamples";
import { formatVectorGeometry, sanitizeMedicalSvg, sceneResult } from "../src/lib/media/customSvgAi";
import { pageNeedsAiScan } from "../src/lib/media/pdfFigures";
import {
  clusterVectorGraphicBoxes,
  collectVectorGraphicBoxesFromOps,
  extractFigureVectorsFromOps,
} from "../src/lib/pdf/pdfProcessor";
import { buildFirstAidQuery, rulerFrameMetrics } from "../src/lib/media/svgReference";

test("Curated anatomical vector stamp pack: all 16 stamps render cleanly and sanitize", () => {
  assert.equal(ANATOMY_STAMP_NAMES.length, 16);
  assert.equal(toNodeShape("Brachial Plexus"), "brachial_plexus");
  assert.equal(toNodeShape("Spinal Cord"), "spinal_cord");
  assert.equal(toNodeShape("Bowman's capsule"), "glomerulus");
  assert.equal(toNodeShape("Sarcomere"), "sarcomere");
  assert.equal(toNodeShape("Heart Chambers"), "heart_chambers");
  assert.equal(toNodeShape("Epidermis"), "skin_layers");

  const nodes = ANATOMY_STAMP_NAMES.map((shape, i) => ({
    id: `st${i}`,
    text: shape.replace(/_/g, " "),
    shape,
    box: [25 + (i % 4) * 240, 30 + Math.floor(i / 4) * 190, 185 + (i % 4) * 240, 150 + Math.floor(i / 4) * 190],
  }));

  for (const name of ANATOMY_STAMP_NAMES) {
    const inner = renderAnatomyStamp(name, { x: 0, y: 0, w: 120, h: 100 }, "#dbeafe", "#2563eb");
    assert.ok(inner.length > 40, `Stamp ${name} should emit rich vector paths`);
    assert.ok(!/NaN|undefined/.test(inner), `Stamp ${name} must not contain NaN/undefined`);
  }

  const { scene } = normalizeScene({ title: "Anatomy Stamps", nodes }, { grid: { w: 1000, h: 820 }, canvas: { w: 1000, h: 820 } });
  const { svg } = renderSceneSvg(scene);
  assert.ok(!/NaN|undefined/.test(svg));
  const safe = sanitizeMedicalSvg(svg);
  assert.equal((safe.match(/<svg\b/g) ?? []).length, 1);
});

test("Composite embedded graphs: shape 'graph' embeds GraphSpec inside a single root <svg> with scoped IDs", () => {
  const { scene } = normalizeScene(
    {
      title: "Action Potential + O2-Hb Curve Composite",
      nodes: [
        {
          id: "g1",
          text: "Ventricular AP",
          shape: "graph",
          box: [24, 60, 480, 400],
          graph: {
            kind: "action_potential",
            title: "Ventricular Myocyte AP",
            cellType: "ventricular",
            overlay: "class_ia",
            labelPhases: true,
          },
        },
        {
          id: "g2",
          text: "O₂-Hb Dissociation",
          shape: "graph",
          box: [520, 60, 976, 400],
          graph: {
            kind: "xy_curves",
            title: "O₂-Hb Dissociation Curve",
            xLabel: "PO₂ (mm Hg)",
            yLabel: "% O₂ Saturation",
            xRange: [0, 100],
            yRange: [0, 100],
            series: [
              { label: "Normal", fn: "sigmoid", params: { yMax: 100, k50: 27, hill: 2.7, baseline: 0 } },
              { label: "Right Shift (↑2,3-BPG)", fn: "sigmoid", params: { yMax: 100, k50: 36, hill: 2.7, baseline: 0 }, dashed: true },
            ],
          },
        },
        {
          id: "n1",
          text: "Phase 0 Na⁺ Channel",
          shape: "rounded",
          box: [160, 470, 360, 520],
        },
      ],
      edges: [{ id: "e1", from: "n1", to: "g1", type: "arrow" }],
    },
    { grid: { w: 1000, h: 600 }, canvas: { w: 1000, h: 600 } },
  );

  assert.equal(scene.nodes[0].shape, "graph");
  assert.equal(scene.nodes[0].graph?.kind, "action_potential");
  assert.equal(scene.nodes[1].graph?.kind, "xy_curves");

  const res = sceneResult(scene);
  assert.equal((res.svg.match(/<svg\b/g) ?? []).length, 1, "Embedded graphs must not leave nested <svg> tags");
  assert.ok(res.svg.includes('data-embedded-graph="action_potential"'));
  assert.ok(res.svg.includes('data-embedded-graph="xy_curves"'));
  assert.ok(!/NaN|undefined/.test(res.svg));
});

test("Stage 1+2 split planning & deterministic auto-layout: all 6 archetypes & golden examples lay out cleanly", () => {
  assert.equal(DIAGRAM_ARCHETYPES.length, 6);

  for (const arch of DIAGRAM_ARCHETYPES) {
    const golden = GOLDEN_EXAMPLES[arch];
    assert.ok(golden, `Missing golden example for ${arch}`);

    const parsed = parseMedicalDiagramSpec(golden);
    assert.ok(parsed, `Golden example for ${arch} must parse as MedicalDiagramSpec`);
    assert.equal(parsed.archetype, arch);

    const { scene } = layoutMedicalSpec(parsed);
    assert.ok(scene.nodes.length >= 4, `${arch} should produce >= 4 nodes`);

    const rendered = renderSceneSvg(scene);
    const safe = sanitizeMedicalSvg(rendered.svg);
    assert.equal((safe.match(/<svg\b/g) ?? []).length, 1);
    assert.ok(!/NaN|undefined/.test(safe), `${arch} rendered SVG must not contain NaN/undefined`);

    const audit = auditScene(scene, { rendered });
    const highIssues = audit.issues.filter((i) => i.severity === "high");
    assert.equal(
      highIssues.length,
      0,
      `Archetype ${arch} should have 0 high-severity layout issues, got: ${highIssues.map((x) => x.message).join("; ")}`,
    );
  }

  // Epithelial cell auto-layout must synthesize vertical apical & basolateral phospholipid membranes
  const epi = layoutMedicalSpec(GOLDEN_EXAMPLES.epithelial_cell).scene;
  const membranes = epi.nodes.filter((n) => n.shape === "membrane" && n.orient === "vertical");
  assert.equal(membranes.length, 2, "Epithelial cell layout must draw vertical apical & basolateral membranes");

  // Direct DiagramScene with explicit boxes should return null from parseMedicalDiagramSpec (fallback preserved)
  const rawBoxedScene = {
    title: "Explicit Scene",
    nodes: [
      { id: "n1", text: "A", box: [100, 100, 220, 150] },
      { id: "n2", text: "B", box: [100, 260, 220, 310] },
    ],
  };
  assert.equal(parseMedicalDiagramSpec(rawBoxedScene), null);
});

test("Archetype classifier & golden example selector match USMLE First Aid topics accurately", () => {
  assert.equal(classifyDiagramArchetype("Heme synthesis and porphyrias", "Biochemistry"), "pathway");
  assert.equal(classifyDiagramArchetype("Urea cycle and OTC deficiency", "Biochemistry"), "cycle");
  assert.equal(classifyDiagramArchetype("Folate, B12 and homocysteine methylation", "Hematology/Oncology"), "cycle");
  assert.equal(classifyDiagramArchetype("Gastric parietal cell acid secretion with H+/K+-ATPase", "Gastrointestinal"), "epithelial_cell");
  assert.equal(classifyDiagramArchetype("Thick ascending limb NKCC2 transport", "Renal"), "epithelial_cell");
  assert.equal(classifyDiagramArchetype("Gram-positive vs Gram-negative bacterial cell wall", "Microbiology"), "comparison_panels");
  assert.equal(classifyDiagramArchetype("Neuromuscular junction myasthenia gravis vs Lambert-Eaton", "Neurology"), "synapse");
  assert.equal(classifyDiagramArchetype("Ventricular action potential and Class IA antiarrhythmics", "Cardiovascular"), "composite");
  assert.equal(classifyDiagramArchetype("Pressure-volume loop in aortic stenosis", "Cardiovascular"), "composite");

  // Explicit archetype hint overrides heuristic
  const forced = selectGoldenExample("Heme synthesis", "Biochemistry", "cycle");
  assert.equal(forced.archetype, "cycle");
  assert.equal(forced.example.archetype, "cycle");
});

test("Direct PDF vector geometry extraction supports pdfjs v6 DrawOPS & v3/v4 ops, CTM transforms, colors & clipping", () => {
  const OPS = {
    save: 10,
    restore: 11,
    transform: 12,
    moveTo: 13,
    lineTo: 14,
    closePath: 18,
    rectangle: 19,
    stroke: 20,
    fill: 22,
    fillStroke: 24,
    endPath: 28,
    clip: 29,
    setStrokeRGBColor: 58,
    setFillRGBColor: 59,
    constructPath: 91,
  };

  // Page 1000x1000, figure crop = top half [0..1, 0..0.5] -> PDF y in [500..1000]
  const pageView = [0, 0, 1000, 1000];
  const normRect = { x: 0, y: 0, w: 1, h: 0.5 };

  // 1. pdfjs v6 constructPath(fillStroke, [Float32Array(DrawOPS)]) for a colored box inside figure
  //    PDF x: 100..300 (figure x: 100..300), PDF y: 750..900 -> top-down page y: 100..250 -> figure y: 200..500
  const boxBuf = new Float32Array([0, 100, 750, 1, 300, 750, 1, 300, 900, 1, 100, 900, 4]);
  // 2. pdfjs v6 constructPath(stroke, [Float32Array(DrawOPS)]) for a red connector line from (300, 825) to (500, 825)
  const lineBuf = new Float32Array([0, 300, 825, 1, 500, 825]);
  // 3. Clipping path (must be ignored!)
  const clipBuf = new Float32Array([0, 50, 550, 1, 950, 550, 1, 950, 950, 1, 50, 950, 4]);
  // 4. Legacy OPS.rectangle inside a saved translated CTM (+500, +700)
  const fnArray = [
    OPS.setFillRGBColor,
    OPS.setStrokeRGBColor,
    OPS.constructPath,
    OPS.setStrokeRGBColor,
    OPS.constructPath,
    OPS.constructPath,
    OPS.save,
    OPS.transform,
    OPS.setFillRGBColor,
    OPS.rectangle,
    OPS.fill,
    OPS.restore,
  ];
  const argsArray = [
    ["#dbeafe"],
    ["#2563eb"],
    [OPS.fillStroke, [boxBuf], [100, 750, 300, 900]],
    [0.86, 0.15, 0.15], // normalized 0..1 RGB red -> #db2626
    [OPS.stroke, [lineBuf], [300, 825, 500, 825]],
    [OPS.clip, [clipBuf], [50, 550, 950, 950]],
    [],
    [1, 0, 0, 1, 500, 750],
    [254, 243, 199], // 0..255 RGB amber -> #fef3c7
    [0, 0, 200, 100],
    [],
    [],
  ];

  const vg = extractFigureVectorsFromOps(fnArray, argsArray, OPS, pageView, normRect);
  assert.equal(vg.boxes.length, 2, "Should extract 2 visible boxes and skip clipping path");
  assert.deepEqual(vg.boxes[0].box, [100, 200, 300, 500]);
  assert.equal(vg.boxes[0].fill, "#dbeafe");
  assert.equal(vg.boxes[0].stroke, "#2563eb");
  assert.deepEqual(vg.boxes[1].box, [500, 300, 700, 500]);
  assert.equal(vg.boxes[1].fill, "#fef3c7");

  assert.equal(vg.segments.length, 1);
  assert.deepEqual(vg.segments[0].from, [300, 350]);
  assert.deepEqual(vg.segments[0].to, [500, 350]);
  assert.equal(vg.segments[0].stroke, "#db2626");

  const formatted = formatVectorGeometry(vg);
  assert.ok(formatted.includes("@[100,200,300,500]"));
  assert.ok(formatted.includes("fill=#dbeafe"));
  assert.ok(formatted.includes("line [300,350]->[500,350]"));
});

test("Outer coordinate ruler frame metrics & local First Aid search query builder", () => {
  const m = rulerFrameMetrics(1200, 800);
  assert.ok(m.pad >= 32 && m.pad <= 48);
  assert.equal(m.outW, 1200 + m.pad * 2);
  assert.equal(m.outH, 800 + m.pad * 2);
  assert.equal(m.xTicks.length, 11);
  assert.equal(m.xTicks[0].px, m.innerX);
  assert.equal(m.xTicks[10].px, m.innerX + m.innerW);
  assert.equal(m.yTicks[0].py, m.innerY);
  assert.equal(m.yTicks[10].py, m.innerY + m.innerH);

  const q1 = buildFirstAidQuery("Draw a side-by-side diagram showing Heme synthesis and porphyrias with red drug blocks", "Biochemistry");
  assert.ok(/heme/i.test(q1));
  assert.ok(/porphyrias/i.test(q1));
  assert.ok(!/\b(draw|diagram|showing|red)\b/i.test(q1));

  const q2 = buildFirstAidQuery("NKCC2", "Renal");
  assert.ok(/NKCC2/.test(q2));
  assert.ok(/Renal/.test(q2));
});

/** Builds a minimal valid multi-page PDF with specified per-page PDF content streams. */
function buildTestPdf(pageStreams: string[]): Uint8Array {
  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pagesPlaceholderIdx = objects.length;
  objects.push(""); // reserved for /Pages
  const pagesId = pagesPlaceholderIdx + 1;

  const pageIds: number[] = [];
  for (const stream of pageStreams) {
    const contentId = addObj(`<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  objects[pagesPlaceholderIdx] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "utf8"));
}

test("Multi-page real pdfjs-dist v6 extraction: detects vector pathways per page and skips text-only pages for AI scan", async () => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Page 1: pure text (no vector drawings)
  const p1 = "BT /F1 12 Tf 72 720 Td (First Aid Renal Physiology text only page) Tj ET\n";
  // Page 2: vector biochemical pathway (3 colored boxes + 2 arrows in top half)
  const p2 = [
    "0.86 0.92 1 rg 0.15 0.39 0.92 RG 1.5 w",
    "80 560 180 50 re B",
    "80 460 180 50 re B",
    "80 360 180 50 re B",
    "0.86 0.15 0.15 RG 2 w",
    "170 560 m 170 510 l S",
    "170 460 m 170 410 l S",
    "280 510 110 40 re B",
    "280 530 m 170 530 l S",
  ].join("\n");
  // Page 3: second vector diagram in lower-right region
  const p3 = [
    "1 0.96 0.88 rg 0.85 0.47 0.02 RG 1.5 w",
    "300 260 220 55 re B",
    "300 170 220 55 re B",
    "300 80 220 55 re B",
    "410 260 m 410 225 l S",
    "410 170 m 410 135 l S",
  ].join("\n");

  const bytes = buildTestPdf([p1, p2, p3]);
  const doc = await pdfjs.getDocument({ data: bytes, disableWorker: true }).promise;
  try {
    assert.equal(doc.numPages, 3);

    // Page 1: text-only
    const page1 = await doc.getPage(1);
    const ops1 = await page1.getOperatorList();
    const res1 = collectVectorGraphicBoxesFromOps(ops1.fnArray, ops1.argsArray, pdfjs.OPS, page1.view);
    assert.equal(res1.graphicBoxes, 0);
    assert.equal(pageNeedsAiScan({ graphicBoxes: res1.graphicBoxes, images: res1.images }), false);
    assert.equal(clusterVectorGraphicBoxes(res1.rawBoxes).length, 0);
    page1.cleanup();

    // Page 2: vector pathway diagram detected + eligible for AI scan + native vectors extractable
    const page2 = await doc.getPage(2);
    const ops2 = await page2.getOperatorList();
    const res2 = collectVectorGraphicBoxesFromOps(ops2.fnArray, ops2.argsArray, pdfjs.OPS, page2.view);
    assert.ok(res2.graphicBoxes >= 5, `Page 2 should detect >= 5 vector graphic ops in pdfjs v6, got ${res2.graphicBoxes}`);
    assert.equal(pageNeedsAiScan({ graphicBoxes: res2.graphicBoxes, images: res2.images }), true);
    const regions2 = clusterVectorGraphicBoxes(res2.rawBoxes);
    assert.equal(regions2.length, 1, "Page 2 pathway should cluster into 1 diagram region");
    const r2 = regions2[0];
    const figVec2 = extractFigureVectorsFromOps(ops2.fnArray, ops2.argsArray, pdfjs.OPS, page2.view, {
      x: r2[0],
      y: r2[1],
      w: r2[2] - r2[0],
      h: r2[3] - r2[1],
    });
    assert.ok(figVec2.boxes.length >= 3, `Should extract >= 3 native vector boxes inside Page 2 figure, got ${figVec2.boxes.length}`);
    assert.ok(figVec2.segments.length >= 2, `Should extract >= 2 native connector segments inside Page 2 figure, got ${figVec2.segments.length}`);
    page2.cleanup();

    // Page 3: independent diagram detected on a separate page
    const page3 = await doc.getPage(3);
    const ops3 = await page3.getOperatorList();
    const res3 = collectVectorGraphicBoxesFromOps(ops3.fnArray, ops3.argsArray, pdfjs.OPS, page3.view);
    assert.ok(res3.graphicBoxes >= 4);
    const regions3 = clusterVectorGraphicBoxes(res3.rawBoxes);
    assert.equal(regions3.length, 1, "Page 3 diagram should cluster into 1 diagram region");
    // Page 3 diagram is in the right half (x1 > 0.4), distinct from Page 2 (x1 < 0.2)
    assert.ok(regions3[0][0] > 0.4 && regions2[0][0] < 0.2);
    page3.cleanup();
  } finally {
    await doc.loadingTask.destroy();
  }
});

test("Multi-page figure extraction & UI regression guards", () => {
  const root = process.cwd();
  const pdfFiguresSrc = fs.readFileSync(path.join(root, "src/lib/media/pdfFigures.ts"), "utf8");
  assert.ok(pdfFiguresSrc.includes("aidiag:p${pageNumber}:"), "AI figure signature must include pageNumber to prevent multi-page title collisions");
  assert.ok(pdfFiguresSrc.includes("locatePageDiagramsWithAi(pdf, p, aiCfg, signal)"), "AI locator must use aiCfg (Image Reader when configured)");
  assert.ok(pdfFiguresSrc.includes("keepModel: true"), "AI locator must keep the chosen vision config");

  const mediaPageSrc = fs.readFileSync(path.join(root, "src/app/media/page.tsx"), "utf8");
  assert.ok(mediaPageSrc.includes("useAiSettings()"), "MediaStudioPage should subscribe to AI settings changes");
  assert.ok(mediaPageSrc.includes("renderSeqRef"), "loadPdfPage should guard against stale page renders");
  assert.ok(mediaPageSrc.includes("runFindFigures(true, false)"), "Without AI scan button should immediately start local scanning");
  assert.ok(mediaPageSrc.includes("switchDoc("), "Switching PDFs should clean up scan/crop state via switchDoc");

  const svgUiSrc = fs.readFileSync(path.join(root, "src/components/media/CustomSvgCreator.tsx"), "utf8");
  assert.ok(svgUiSrc.includes("useAiSettings()"), "CustomSvgCreator should subscribe to AI settings changes");
});

