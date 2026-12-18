import test from "node:test";
import assert from "node:assert/strict";
import {
  geometry,
  parseLiving,
  renderLiving,
  type Living,
} from "../src/lib/media/living";
import {
  affected,
  repairContours,
  patchParts,
  planDiagnostics,
  orderPlan,
} from "../src/lib/media/spatialRepair";
import { renalRequest, renalPlate } from "../src/lib/media/renalIllustration";

const duct = {
  name: "Vessel",
  id: "v",
  form: "tube",
  points: [
    [0, 40],
    [800, 40],
  ],
};
const crossed = {
  name: "Macula densa",
  id: "md",
  form: "contour",
  points: [
    [0, 100],
    [300, 400],
    [300, 100],
    [0, 400],
  ],
};
test("Uncrossing preserves coordinates and leaves all unrelated parts untouched", () => {
  const original = parseLiving({ parts: [duct, crossed] });
  const { scene, repaired } = repairContours(original);
  assert.deepEqual(repaired, ["Macula densa"]);
  assert.deepEqual(geometry(scene).issues, []);
  assert.equal(original.parts[0], scene.parts[0]);
  assert.deepEqual(
    [...scene.parts[1].points].sort(),
    [...original.parts[1].points].sort(),
  );
  assert.deepEqual(repairContours(scene).repaired, []);
  const ids = affected(original, geometry(original).issues);
  const result = patchParts(
    original,
    { ...scene, parts: [scene.parts[1]] },
    ids,
  );
  assert.deepEqual(result, scene);
});
test("Forward target connects to mid-segment, then its dependent resolves", () => {
  const branch = {
    id: "b",
    name: "Branch",
    target: "v",
    form: "tube",
    relation: "branches",
    points: [
      [405, 50],
      [401, 355],
    ],
  };
  const plan = parseLiving({ parts: [branch, duct] });
  assert.deepEqual(geometry(plan).map.get("b")![0], [405, 40]);
});
test("Detail has a dedicated coordinate frame independent of the parent view", () => {
  const inset = {
    ...crossed,
    id: "detail",
    form: "inset",
    relation: "magnifies",
    target: "v",
    points: [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ],
  };
  const membrane = {
    ...duct,
    id: "band",
    parent: "detail",
    form: "fenestrated",
    points: [
      [100, 500],
      [900, 500],
    ],
  };
  const s = parseLiving(
    orderPlan({ parts: [membrane, inset, duct] } as unknown as Living),
  );
  assert.deepEqual(geometry(s).map.get("band"), [
    [1260, 400],
    [1900, 400],
  ]);
  assert.deepEqual(planDiagnostics(s), []);
  assert.ok(planDiagnostics(parseLiving({ parts: [inset, duct] })).length);
});
test("Render 108 combinations of vascular, epithelial and barrier geometry without invalid coordinates", () => {
  for (const form of ["plexus", "fenestrated", "epithelium"])
    for (const width of [8, 20, 48, 120])
      for (const count of [2, 5, 12])
        for (const aspect of [0.5, 1, 1.8]) {
          const s = parseLiving({
            parts: [{ ...duct, form, width, count }],
            aspect,
          });
          assert.doesNotMatch(renderLiving(s), /NaN|undefined|Infinity/);
        }
});
test("Two-view renal plate preserves the inlet, outlet and barrier. Disease requests stay distinct", () => {
  assert.ok(renalRequest("Draw the glomerulus with macula densa"));
  assert.ok(!renalRequest("glomerulus in diabetic kidney disease"));
  const xml = renalPlate();
  assert.equal((xml.match(/id="capillary-/g) || []).length, 4);
  for (const t of [
    "Afferent arteriole",
    "Efferent arteriole",
    "Macula densa",
    "Basement membrane",
    "Fenestrated endothelium",
    "Slit diaphragm",
    "Podocyte foot process",
  ])
    assert.ok(xml.includes(t));
});
