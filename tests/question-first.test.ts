import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCriticPatch, mergeInlinePlan } from "../src/lib/ai/pipeline";
import { checkItem, explanationProblems, forbiddenTerms, type DraftItem } from "../src/lib/ai/quality";
import { addVariety, mulberry32 } from "../src/lib/ai/blueprint";
import type { BlueprintPlan, BlueprintSlot } from "../src/lib/ai/schemas";

const draft: DraftItem = {
  stem: "A 34-year-old woman has 3 months of fatigue. Her hemoglobin is 9.1 g/dL with microcytosis.",
  leadIn: "Which of the following is the most likely cause?",
  choices: ["Iron deficiency", "Thalassemia minor", "Lead poisoning", "Anemia of inflammation", "Sideroblastic anemia"].map((text, i) => ({ id: "ABCDE"[i], text })),
  correctChoiceId: "A",
  explanation: { walkthrough: "", comparisonTable: "", choiceBreakdown: [], educationalObjective: "", faFactTag: "" },
};

test("critic patch replaces only the fields it names", () => {
  const patched = applyCriticPatch(draft, { leadIn: "Which of the following is the most likely underlying cause?" }, "vignette")!;
  assert.equal(patched.leadIn, "Which of the following is the most likely underlying cause?");
  assert.equal(patched.stem, draft.stem);
  assert.deepEqual(patched.choices, draft.choices);
  assert.equal(applyCriticPatch(draft, null, "vignette"), null);
  assert.equal(applyCriticPatch(draft, { notAField: 1 }, "vignette"), null);
});

test("question-first items skip explanation checks; full items don't", () => {
  const opts = { format: "vignette" as const, style: "free120" as const, forbidden: [] };
  assert.ok(checkItem(draft, opts).hard.some((h) => /breakdown/.test(h)));
  assert.ok(!checkItem(draft, { ...opts, skipExplanation: true }).hard.some((h) => /breakdown|Objective/.test(h)));
  assert.equal(explanationProblems(draft.explanation, ["A", "B"]).length, 2);
});

test("the hidden diagnosis itself counts as a forbidden word (except management-type Step 2 items)", () => {
  assert.deepEqual(forbiddenTerms({ forbiddenBuzzwords: ["spike and dome"], hiddenDiagnosis: "Membranous nephropathy" }), ["spike and dome", "Membranous nephropathy"]);
  assert.deepEqual(forbiddenTerms({ forbiddenBuzzwords: [], hiddenDiagnosis: "Asthma", exam: "step2ck", task: "management" }), []);
  const leaky = { ...draft, stem: "A woman with known membranous nephropathy has edema." };
  const r = checkItem(leaky, { format: "vignette", style: "free120", forbidden: forbiddenTerms({ hiddenDiagnosis: "Membranous nephropathy" }), skipExplanation: true });
  assert.ok(r.hard.some((h) => /membranous nephropathy/i.test(h)));
});

test("inline plan from the writer fills the slot plan and adds forbidden words", () => {
  const base = { slot: 1, factId: "f", style: "uworld", format: "vignette", granularity: "big_concept", testedConcept: "Iron deficiency", hiddenDiagnosis: "", clinicalDisguise: "", forbiddenBuzzwords: ["x"], leadIn: "", correctAnswer: "", answerCategory: "", distractors: [] } as BlueprintPlan;
  const p = mergeInlinePlan(base, { plan: { hiddenDiagnosis: "Iron deficiency anemia", forbiddenBuzzwords: ["koilonychia"], answerCategory: "anemias", imageQuery: "none" } });
  assert.equal(p.hiddenDiagnosis, "Iron deficiency anemia");
  assert.deepEqual(p.forbiddenBuzzwords, ["x", "koilonychia"]);
  assert.equal(p.answerCategory, "anemias");
  assert.equal(p.imageQuery, undefined);
});

test("variety: every slot gets a patient hint; a repeated fact gets different angles", () => {
  const slots: BlueprintSlot[] = [1, 2, 3, 4].map((n) => ({ slot: n, factId: n <= 3 ? "same" : "other", style: "uworld", format: "vignette", granularity: "big_concept" }));
  const out = addVariety(slots, mulberry32(7));
  assert.ok(out.every((s) => s.patientHint));
  const angles = out.filter((s) => s.factId === "same").map((s) => s.angle);
  assert.equal(new Set(angles).size, 3);
  assert.equal(out[3].angle, undefined);
});

test("blind-solve stripping removes answer key, explanation and metadata; critic receives disagreement and source excerpt", async () => {
  const { stripDraftForBlindSolve } = await import("../src/lib/ai/pipeline");
  const { criticPrompt } = await import("../src/lib/ai/prompts/critic");
  const stripped = stripDraftForBlindSolve(draft);
  assert.equal("correctChoiceId" in stripped, false);
  assert.equal("explanation" in stripped, false);
  assert.equal(stripped.choices.length, 5);
  assert.equal(stripped.leadIn, draft.leadIn);

  const prompt = criticPrompt(draft, [], "vignette", "free120", undefined, undefined, {
    hiddenDiagnosis: "Iron deficiency anemia",
    sourceExcerpt: "Iron deficiency causes microcytic hypochromic anemia with low ferritin.",
    blindSolve: { answer: "B", ambiguous: true, reason: "MCV could fit thalassemia trait", disagreed: true },
  });
  assert.match(prompt, /INDEPENDENT BLIND SOLVE DISAGREED/);
  assert.match(prompt, /Ground-truth source excerpt/);
  assert.match(prompt, /verify independently/);
});

test("canonical conceptId unifies medical synonyms and heals legacy First Aid fa|... IDs", async () => {
  const { canonicalTopicId, conceptId } = await import("../src/lib/conceptStore");
  assert.equal(canonicalTopicId("CHF"), canonicalTopicId("Heart failure"));
  assert.equal(canonicalTopicId("HFrEF"), canonicalTopicId("Congestive heart failure"));
  assert.equal(canonicalTopicId("DKA"), canonicalTopicId("Diabetic ketoacidosis"));

  const legacyFaQ = { id: "q1", conceptId: "fa|2025|312|Heart Failure", sourceFact: { title: "Heart Failure" }, explanation: { faFactTag: "" } } as unknown as import("../src/lib/types").Question;
  const noteChf = { id: "n1", topic: "CHF", title: "CHF pearl" } as unknown as import("../src/lib/types").Note;
  const wardHfref = { id: "w1", topic: "HFrEF exacerbation" } as unknown as import("../src/lib/ward/types").WardEncounter;
  assert.equal(conceptId(legacyFaQ), conceptId(noteChf));
  assert.equal(conceptId(noteChf), conceptId(wardHfref));
});
