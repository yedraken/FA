import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateSlots, slotQuestionCount } from "../src/lib/ai/blueprint";
import { apportion } from "../src/lib/data/step2Blueprint";
import { normalizeDraftSet, normalizeExtraction, coerceSystem } from "../src/lib/ai/schemas";
import { checkItem, sortAndRelabel } from "../src/lib/ai/quality";
import { STEP2_DEMO_QUESTIONS } from "../src/lib/data/demoBlocks";
import type { BlockSettings, ExtractedFact } from "../src/lib/types";

const fact = (id: string, kind: ExtractedFact["kind"]): ExtractedFact => ({
  id, kind, title: id, fact: id, yieldTag: "Pathophys", system: "Gastrointestinal", selected: true, starred: false,
});
const base: BlockSettings = {
  count: 20, uworldPercent: 50, nichePercent: 0, formats: ["vignette", "ehr", "abstract"], mode: "tutor", llmReview: false,
  exam: "step2ck", step2: { taskMix: "official", discipline: "all", injectEthicsQI: true },
};

test("apportion uses largest remainders and sums to n", () => {
  const out = apportion(10, { a: 40, b: 32, c: 10, d: 6, e: 6 });
  assert.equal(out.length, 10);
  assert.equal(out.filter((x) => x === "a").length, 4);
});

test("Step 2 allocation: official mix, linked sets, gap-filled ethics/QI", () => {
  const facts = [fact("m1", "management"), fact("m2", "mimic"), fact("t1", "threshold"), fact("c1", "contraindication")];
  const slots = allocateSlots(facts, base, 7);
  const total = slots.reduce((n, s) => n + slotQuestionCount(s), 0);
  assert.equal(total, 20);
  assert.equal(slots.filter((s) => s.format === "abstract").length, 2);
  assert.ok(slots.every((s) => s.exam === "step2ck" && s.task));
  const ethics = slots.filter((s) => s.task === "ethics" || s.task === "safety");
  assert.ok(ethics.length >= 2, "ethics/safety injected");
  assert.ok(ethics.every((s) => s.syntheticFact), "ethics/QI are gap-filled");
  assert.ok(slots.filter((s) => s.task === "diagnosis").every((s) => !s.syntheticFact), "diagnosis uses the notes");
  assert.deepEqual(slots.map((s) => s.slot), slots.map((_, i) => i + 1));
});

test("Step 2 allocation without injection keeps to the notes; shelf filter pins discipline", () => {
  const facts = [fact("m1", "management"), fact("m2", "mimic")];
  const slots = allocateSlots(facts, { ...base, count: 8, formats: ["vignette"], step2: { taskMix: "official", discipline: "Surgery", injectEthicsQI: false } }, 3);
  assert.equal(slots.length, 8);
  assert.ok(slots.every((s) => s.task === "diagnosis" || s.task === "management"));
  assert.ok(slots.every((s) => !s.syntheticFact));
  assert.ok(slots.every((s) => s.discipline === "Surgery"));
});

test("pure blueprint mode: no facts → every slot gap-filled", () => {
  const slots = allocateSlots([], { ...base, count: 6, formats: ["vignette"], step2: { taskMix: "qi_ethics", discipline: "all", injectEthicsQI: true } }, 1);
  assert.equal(slots.length, 6);
  assert.ok(slots.every((s) => s.syntheticFact && (s.task === "ethics" || s.task === "safety")));
});

test("Step 2 extraction maps the four decision primitives", () => {
  const r = normalizeExtraction(
    {
      sourceTitle: "GI",
      system: "GI",
      management: [{ title: "Unstable UGIB", fact: "Resuscitate then EGD", discipline: "medicine", system: "gastrointestinal" }],
      mimics: [{ title: "Colic vs cholecystitis", fact: "Fever, WBC" }],
      contraindications: [{ title: "No fluoroquinolone in pregnancy", fact: "Use alternatives", discipline: "OB/GYN" }],
      thresholds: [{ title: "Colon cancer screening at 45", fact: "USPSTF" }],
    },
    "step2ck",
  );
  assert.deepEqual(r.facts.map((f) => f.kind), ["management", "mimic", "contraindication", "threshold"]);
  assert.equal(r.facts[0].discipline, "Medicine");
  assert.equal(r.facts[2].discipline, "Obstetrics & Gynecology");
  assert.equal(coerceSystem("pregnancy", "step2ck"), "Pregnancy/Childbirth/Puerperium");
  assert.equal(coerceSystem("skin", "step2ck"), "Musculoskeletal/Skin");
});

test("linked set normalizer", () => {
  const item = (n: number) => ({
    stem: "",
    leadIn: `Question ${n}?`,
    choices: ["100", "25", "4", "33", "200"].map((t, i) => ({ id: "ABCDE"[i], text: t })),
    correctChoiceId: "A",
    explanation: { walkthrough: "w", comparisonTable: "", choiceBreakdown: [], educationalObjective: "eo", faFactTag: "" },
  });
  const set = normalizeDraftSet({ stimulus: { kind: "drug_ad", title: "Ad", markdown: "**x**" }, items: [item(1), item(2)] });
  assert.equal(set.items.length, 2);
  const sorted = sortAndRelabel(set.items[0], "abstract");
  assert.deepEqual(sorted.choices.map((c) => c.text), ["4", "25", "33", "100", "200"]);
  assert.equal(sorted.correctChoiceId, "D");
});

test("Step 2 demo items pass the NBME checks", () => {
  for (const q of STEP2_DEMO_QUESTIONS) {
    const r = checkItem(q, { format: q.format, style: q.style, forbidden: [], exam: "step2ck", task: q.physicianTask });
    assert.deepEqual(r.hard, [], `${q.id}: ${r.hard.join(" | ")}`);
  }
});
