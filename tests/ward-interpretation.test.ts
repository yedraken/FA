import test from "node:test";
import assert from "node:assert/strict";
import {
  paper,
  quartets,
  voltage,
  reportReady,
  radiopaedia,
  imagingSteps,
  modality,
} from "../src/lib/ward/interpretation";
test("three quartets and speed-sensitive paper measurements", () => {
  assert.deepEqual(
    quartets.map((g) => g.length),
    [4, 4, 4],
  );
  assert.equal(paper(25, 10).smallMs, 40);
  assert.equal(paper(50, 20).largeMs, 100);
  assert.equal(paper(50, 5).rateFactor / 8, 75);
  assert.equal(voltage(-0.2, 5), "-1 mm");
  assert.equal(voltage(0.2, 20), "+4 mm");
});
test("do not release teaching clues with an early exhibit", () => {
  const order = { id: "1", label: "test", readyAtMin: 5, formalReadyAtMin: 45, orderedAtMin: 0 };
  assert.equal(reportReady(order, 5, false), false);
  assert.equal(reportReady(order, 45, false), true);
  assert.equal(reportReady(order, 5, true), true);
});
test("radiology routes and safe topic encoding", () => {
  for (const label of ["CT head", "CXR", "MRI brain", "ultrasound"])
    assert.ok(imagingSteps(modality(label)).length >= 4);
  assert.equal(new URL(radiopaedia("a & b")).searchParams.get("q"), "a & b");
});
