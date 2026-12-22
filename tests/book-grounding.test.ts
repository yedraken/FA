import test from "node:test";
import assert from "node:assert/strict";
import { pageScorer } from "../src/lib/media/bookGrounding";
import { plateRequest, renderOrganPlate } from "../src/lib/media/organPlates";
import { drawingMode } from "../src/lib/media/drawingIntent";
import { layoutMedicalSpec } from "../src/lib/media/svgAutoLayout";
import { renderSceneSvg } from "../src/lib/media/svgScene";

test("Kidney coronal request resolves to an anatomical plate, not a filtration cascade", () => {
  for (const p of [
    "Kidney · coronal section",
    "Kidney — coronal section",
    "Draw a coronal section of the kidney",
  ]) {
    assert.equal(plateRequest(p)?.plateId, "kidney", p);
    assert.equal(drawingMode(p), "living");
  }
  assert.equal(plateRequest("kidney filtration mechanism"), null);
  assert.match(renderOrganPlate("kidney"), /coronal section/);
  assert.equal(drawingMode("axial CT of chest"), "living");
  assert.equal(drawingMode("renal blood flow"), "structured");
});
test("Reject weak partial topic matches and rank relevant anatomy regardless of textbook", () => {
  const score = pageScorer("Kidney · coronal section");
  assert.equal(
    score("Renal glomerular filtration barrier. GBM kidney physiology."),
    null,
  );
  const plate = score(
    "Coronal section of kidney. Cortex and medulla, hilum and pelvis.",
  );
  assert.ok(plate);
  assert.ok(plate.score > score("Kidney coronal view")!.score);
  assert.equal(pageScorer("show me a diagram")("a diagram"), null);
});
test("Named pathway vessels leave space for arrows and preserve both directed edges", () => {
  const { scene } = layoutMedicalSpec({
    title: "Test",
    archetype: "pathway",
    compartments: [],
    nodes: [
      "Afferent arteriole",
      "Glomerular capillary",
      "Efferent arteriole",
    ].map((text, i) => ({ id: "n" + i, text, shape: "vessel" })),
    edges: [0, 1].map((i) => ({
      id: "e" + i,
      from: "n" + i,
      to: "n" + (i + 1),
      label: "flow",
      type: "arrow",
    })),
  });
  const svg = renderSceneSvg(scene).svg;
  for (const i of [0, 1])
    assert.match(svg, new RegExp('data-id="e' + i + '"[^>]*marker-end'));
  assert.equal(scene.nodes.filter((n) => n.shape === "vessel").length, 0);
});
