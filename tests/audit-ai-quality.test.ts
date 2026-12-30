import { test } from "node:test";
import assert from "node:assert/strict";
import { buildQualityRecord, findDuplicateQuestion, isQuarantinedQuestion, verifySourceGrounding, type DraftItem } from "../src/lib/ai/quality";
import { estimateGenerationCost, formatUsd, summarizeUsageByProvider } from "../src/lib/ai/pricing";
import { runCreateSlots, type CreateRun, type CreateRunDeps } from "../src/lib/jobs/createRunner";
import type { BlueprintPlan } from "../src/lib/ai/schemas";
import type { CreateSlotStatus } from "../src/lib/jobs/jobStore";
import type { Block, ExtractedFact, Question } from "../src/lib/types";

function makeDraft(overrides: Partial<DraftItem> = {}): DraftItem {
  return {
    stem: "A 62-year-old man with chronic hypertension presents with sudden tearing chest pain radiating to the interscapular back and unequal radial pulses.",
    leadIn: "Which of the following is the most likely underlying pathophysiologic mechanism?",
    choices: [
      { id: "A", text: "Cystic medial degeneration of the aortic wall" },
      { id: "B", text: "Atherosclerotic plaque rupture in a coronary artery" },
      { id: "C", text: "Immune complex deposition in the pericardium" },
      { id: "D", text: "Thromboembolism from deep lower extremity veins" },
      { id: "E", text: "Calcific narrowing of the aortic valve leaflets" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: "Hypertension induces cystic medial degeneration leading to aortic dissection.",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "A", text: "Cystic medial degeneration weakens the tunica media." },
        { choiceId: "B", text: "Plaque rupture causes acute MI." },
        { choiceId: "C", text: "Immune complexes cause pericarditis." },
        { choiceId: "D", text: "Venous thromboembolism causes PE." },
        { choiceId: "E", text: "Valve calcification causes aortic stenosis." },
      ],
      educationalObjective: "Chronic hypertension causes cystic medial degeneration predisposing to aortic dissection.",
      faFactTag: "Aortic Dissection",
    },
    ...overrides,
  };
}

test("buildQualityRecord verifies grounded non-duplicate items and quarantines blind-solver disagreements or duplicates", () => {
  const draft = makeDraft();
  const sourceFact = {
    title: "Aortic Dissection",
    fact: "Hypertension causes cystic medial degeneration of the aortic tunica media leading to tearing back pain.",
    ref: { docId: "fa2026", pdfPage: 312, excerpt: "Aortic dissection: cystic medial degeneration secondary to chronic hypertension." },
  };

  const clean = buildQualityRecord({
    item: draft,
    hardFlags: [],
    softFlags: [],
    blindAgreed: true,
    sourceFact,
    existingQuestions: [],
  });
  assert.equal(clean.status, "verified");
  assert.equal(clean.sourcePassageLocated, true);
  assert.equal(clean.answerSupportedBySource, true);
  assert.equal(clean.independentSolverAgrees, true);
  assert.equal(clean.distractorsChecked, true);
  assert.equal(clean.noDuplicateDetected, true);
  assert.equal(isQuarantinedQuestion({ qualityFlags: [], qualityRecord: clean }), false);

  // Disagreement -> quarantined
  const disagreed = buildQualityRecord({
    item: draft,
    hardFlags: [],
    softFlags: [],
    blindAgreed: false,
    blindNote: "Solver preferred B",
    sourceFact,
  });
  assert.equal(disagreed.status, "quarantined");
  assert.equal(disagreed.independentSolverAgrees, false);
  assert.equal(isQuarantinedQuestion({ qualityFlags: [], qualityRecord: disagreed }), true);

  // Manual approval releases from quarantine
  assert.equal(isQuarantinedQuestion({ qualityFlags: ["⚠ old"], qualityRecord: { ...disagreed, approvedByUser: true } }), false);

  // Duplicate detection catches near-identical stems
  const existingQ = { id: "q_old", ...draft } as unknown as Question;
  const dup = findDuplicateQuestion(draft, [existingQ]);
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.matchedId, "q_old");

  const dupRecord = buildQualityRecord({
    item: draft,
    hardFlags: [],
    softFlags: [],
    blindAgreed: true,
    sourceFact,
    existingQuestions: [existingQ],
  });
  assert.equal(dupRecord.noDuplicateDetected, false);
  assert.equal(dupRecord.status, "quarantined");

  // Grounding fails when source excerpt has unrelated content
  const ungrounded = verifySourceGrounding(draft, { title: "Glycolysis", fact: "Phosphofructokinase-1 is rate-limiting." });
  assert.equal(ungrounded.answerSupportedBySource, false);
});

test("createRunner quarantines failed items out of block.questionIds into block.quarantinedQuestionIds", async () => {
  const fact: ExtractedFact = {
    id: "f1",
    kind: "big_concept",
    title: "Aortic Dissection",
    fact: "Cystic medial degeneration",
    yieldTag: "Pathophys",
    system: "Cardiovascular",
    selected: true,
    starred: false,
  };
  const plan: BlueprintPlan = {
    slot: 1,
    factId: "f1",
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    testedConcept: "Aortic Dissection",
    hiddenDiagnosis: "Aortic dissection",
    clinicalDisguise: "",
    forbiddenBuzzwords: [],
    leadIn: "",
    correctAnswer: "",
    answerCategory: "",
    distractors: [],
  };
  const slots: CreateSlotStatus[] = [{ plan, state: "queued" }, { plan: { ...plan, slot: 2 }, state: "queued" }];
  let block: Block = {
    id: "blk_q",
    title: "Quarantine Test",
    createdAt: 0,
    questionIds: [],
    settings: {} as Block["settings"],
    kind: "generated",
  };
  const savedQuestions: Question[] = [];

  const deps: CreateRunDeps = {
    writeCore: async (p) => {
      const bad = p.slot === 1;
      return {
        question: {
          id: `q${p.slot}`,
          createdAt: 1,
          style: "uworld",
          format: "vignette",
          granularity: "big_concept",
          system: "Cardiovascular",
          yieldTag: "Pathophys",
          stem: "Stem text",
          leadIn: "What?",
          choices: [{ id: "A", text: "One" }, { id: "B", text: "Two" }],
          correctChoiceId: "A",
          explanation: { walkthrough: "", comparisonTable: "", choiceBreakdown: [], educationalObjective: "", faFactTag: "" },
          sourceFact: { title: fact.title, fact: fact.fact },
          qualityFlags: bad ? ["⚠ Independent solver disagreed"] : [],
          qualityRecord: {
            status: bad ? "quarantined" : "verified",
            sourcePassageLocated: true,
            answerSupportedBySource: true,
            independentSolverAgrees: !bad,
            distractorsChecked: true,
            noDuplicateDetected: true,
            checkedAt: 1,
          },
          explanationStatus: "pending",
        },
        plan: p,
        gate: { repaired: false, criticRan: true, criticProblems: [] },
      };
    },
    writeLinked: async () => ({ questions: [], repaired: false }),
    saveBlock: async (b, qs) => {
      block = b;
      savedQuestions.push(...qs);
    },
  };

  const run: CreateRun = {
    deps,
    events: {
      slot: (i, patch) => {
        slots[i] = { ...slots[i], ...patch };
      },
      activity: () => {},
      questions: () => {},
      figureProgress: () => {},
    },
    getBlock: () => block,
    setBlock: (b) => (block = b),
    getFact: () => fact,
    settings: { llmReview: true, generateGraphs: false, imagePractice: false },
    slotMedia: new Map(),
  };

  const res = await runCreateSlots(run, [plan, { ...plan, slot: 2 }], { maxWriters: 2, signal: new AbortController().signal, figures: false });
  assert.equal(res.ready, 1);
  assert.equal(res.quarantined, 1);
  assert.deepEqual(block.questionIds, ["q2"], "only verified question enters scored block");
  assert.deepEqual(block.quarantinedQuestionIds, ["q1"], "failed question is quarantined out of scored block");
  assert.equal(slots[0].state, "quarantined");
  assert.equal(slots[1].state, "done");
  assert.equal(savedQuestions.length, 2, "quarantined question is still saved in DB for review/repair");
});

test("pricing estimates generation costs per provider and handles local Ollama at $0.00", () => {
  const gem = estimateGenerationCost({ provider: "gemini", model: "gemini-2.5-flash", count: 10, llmReview: true, extractPages: 5 });
  assert.ok(gem.estimatedUsd > 0);
  assert.ok(gem.estimatedInputTokens > 10_000);
  assert.equal(gem.isLocalFree, false);

  const local = estimateGenerationCost({ provider: "ollama", model: "llama3.1", count: 10, llmReview: true });
  assert.equal(local.estimatedUsd, 0);
  assert.equal(local.isLocalFree, true);
  assert.equal(formatUsd(0), "$0.00");

  const rollup = summarizeUsageByProvider([
    { model: "openai/gpt-4o-mini", stage: "gen:write", input: 100_000, output: 20_000, cached: 0, attempts: 5, retries: 0, hits: 0, unknown: 0 },
    { model: "gemini/gemini-2.5-flash", stage: "facts:extract", input: 200_000, output: 40_000, cached: 50_000, attempts: 4, retries: 0, hits: 1, unknown: 0 },
  ]);
  assert.equal(rollup.length, 2);
  assert.ok(rollup.every((r) => r.estimatedUsd > 0));
});
