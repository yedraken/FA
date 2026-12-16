import test from "node:test";
import assert from "node:assert/strict";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
import {
  blockPoints,
  guideFacts,
  localOverview,
  overviewSample,
  studyBatches,
  sectionsFor,
} from "../src/lib/readiness";
import { turnPrompt } from "../src/lib/ai/prompts/wardPrompts";
import { findResult } from "../src/lib/ward/orderCatalog";
import { attachReport, missingReport } from "../src/lib/ward/reports";
import { buildBedsideGraphSpec } from "../src/lib/ward/bedsideExhibits";
import type { WardEncounter, WardTruthSheet } from "../src/lib/ward/types";

test("outline groups questions and tests transferable reasoning without answer facts", () => {
  const points = blockPoints(
    Array.from({ length: 100 }, (_, i) => ({
      ...DEMO_QUESTIONS[0],
      sourceFact: { title: "answer " + i, fact: "secret " + i },
    })),
  );
  const b = localOverview(points);
  assert.equal(b.bigIdeas.length, 1);
  assert.equal(b.readinessChecks.length, 1);
  assert.doesNotMatch(JSON.stringify(b.readinessChecks), /secret|answer \d/);
});
test("large mixed PDF selections preserve every source and bound each detailed request", () => {
  const [f] = guideFacts(blockPoints(DEMO_QUESTIONS));
  const xs = Array.from({ length: 5000 }, (_, i) => ({
    ...f,
    id: String(i),
    sourceRef: { docId: "d" + Math.floor(i / 100), pdfPage: (i % 100) + 1 },
  }));
  const batches = studyBatches(xs);
  assert.equal(batches.flat().length, 5000);
  assert.ok(batches.every((b) => sectionsFor(b).length <= 6 && b.length <= 18));
  assert.equal(overviewSample(xs).at(-1)?.id, "4999");
  const skewed = [...Array(120).fill(xs[0]), ...xs.slice(1, 22)];
  assert.equal(sectionsFor(overviewSample(skewed)).length, 22);
});
test("orders do not confuse specimen types or radiology studies", () => {
  const results = [
    { order: "VBG" },
    { order: "CT head" },
    { order: "Chest X-ray" },
  ];
  assert.equal(findResult(results, "Arterial blood gas"), undefined);
  assert.equal(findResult(results, "CT pulmonary angiogram"), undefined);
  assert.equal(findResult(results, "CXR"), results[2]);
  assert.equal(findResult(results, "Venous blood gas"), results[0]);
  const ctx = {
    vitals: { hr: 77, bp: "120/80", temp: 37, spo2: 97, rr: 12 },
    diagnosis: "test",
  };
  assert.equal(buildBedsideGraphSpec("abg", ctx, "pH 7.32"), null);
  assert.ok(buildBedsideGraphSpec("abg", ctx, "pH 7.32; HCO₃⁻ 20"));
});
test("missing reports are generated once and never displayed before release", () => {
  const e = {
    truth: { results: [] },
    orders: [
      {
        id: "a",
        label: "Chest X-ray",
        readyAtMin: 45,
        result: "No report supplied for this case.",
      },
    ],
    turns: [{ kind: "system", input: "result:a" }],
    clockMin: 5,
  } as unknown as WardEncounter;
  const report = {
    result: "Findings: test. Impression: test.",
    abnormal: true,
  };
  assert.equal(attachReport(e, "a", report), e);
  e.clockMin = 45;
  const filled = attachReport(e, "a", report);
  assert.ok(!missingReport(filled.orders[0]));
  assert.equal(filled.truth!.results.length, 1);
  assert.equal(attachReport(filled, "a", report), filled);
  assert.ok(filled.turns[0].reply.includes(report.result));
});
test("bedside prompts skip reports and preserve them for treatment", () => {
  const t = {
    history: [],
    exam: [],
    results: [{ order: "CT head", result: "report".repeat(1000) }],
  } as unknown as WardTruthSheet;
  const prompt = (kind: string) =>
    turnPrompt(t, [], { kind, input: "test" }, 0);
  assert.ok(prompt("ask").length + 5000 < prompt("treat").length);
  assert.ok(prompt("examine").length + 5000 < prompt("escalate").length);
});
