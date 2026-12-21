import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applySrsGuardrails, siblingGroupKey } from "../src/lib/srs/deck";
import { newCard } from "../src/lib/srs/fsrs";
import { computeDailyProgress } from "../src/lib/studyPlan";
import { renderBiochemPathwayElk, type BiochemPathwaySpec } from "../src/lib/media/biochemPathway";
import { isPendingRepeatOrder, missingReport, PENDING_REPEAT_RESULT } from "../src/lib/ward/reports";
import type { Flashcard, SrsCard } from "../src/lib/types";
import type { WardOrder } from "../src/lib/ward/types";

function makeCard(id: string, flashcardId: string, state: SrsCard["state"] = "new", reps = 0): SrsCard {
  const now = Date.now() - 1000;
  return {
    ...newCard("", "flashcard", now),
    id,
    flashcardId,
    state,
    reps,
  };
}

function makeFc(id: string, opts: { questionId?: string; parentSourceId?: string }): Flashcard {
  const now = Date.now();
  return {
    id,
    front: `Front ${id}`,
    back: `Back ${id}`,
    createdAt: now,
    updatedAt: now,
    ...opts,
  };
}

test("applySrsGuardrails keeps siblings buried across consecutive ratings when seenSiblingKeysToday is passed", () => {
  const fcs = new Map<string, Flashcard>([
    ["f1", makeFc("f1", { questionId: "q1" })],
    ["f2", makeFc("f2", { questionId: "q1" })],
    ["f3", makeFc("f3", { questionId: "q1" })],
    ["f4", makeFc("f4", { parentSourceId: "doc1:p5" })],
  ]);
  const c1 = makeCard("card_fc_f1", "f1");
  const c2 = makeCard("card_fc_f2", "f2");
  const c3 = makeCard("card_fc_f3", "f3");
  const c4 = makeCard("card_fc_f4", "f4");

  const first = applySrsGuardrails([c1, c2, c3, c4], fcs);
  assert.deepEqual(first.queue.map((c) => c.id), ["card_fc_f1", "card_fc_f4"]);
  assert.equal(first.buriedCount, 2);

  // After rating c1 ("Good"), c1 leaves the due pool; passing its sibling key keeps c2 and c3 buried today
  const seen = new Set<string>([siblingGroupKey(fcs.get("f1"))]);
  const afterRatingC1 = applySrsGuardrails([c2, c3, c4], fcs, {
    reviewedToday: 1,
    newToday: 1,
    seenSiblingKeysToday: seen,
  });
  assert.deepEqual(afterRatingC1.queue.map((c) => c.id), ["card_fc_f4"]);
  assert.equal(afterRatingC1.buriedCount, 2);
});

test("computeDailyProgress does not credit unread First Aid blocks and uses updatedAt for completed pages", () => {
  const now = new Date("2026-12-21T15:00:00Z").getTime();
  const yesterday = now - 86_400_000;

  const unread = computeDailyProgress([], 20, undefined, now, {
    faBlocks: [{ fa: { start: 100, end: 120, completedPages: [] }, createdAt: now }],
  });
  assert.equal(unread.todayFaPages, 0);
  assert.equal(unread.todayCount, 0);

  const completedToday = computeDailyProgress([], 20, undefined, now, {
    faBlocks: [{ fa: { start: 100, end: 120, completedPages: [100, 101, 102, 103] }, createdAt: yesterday, updatedAt: now }],
  });
  assert.equal(completedToday.todayFaPages, 4);
  assert.equal(completedToday.todayCount, 2);
});

test("biochemPathway expands feedback gutter when 3+ feedback arcs exist so arcs stay left of satellites", async () => {
  const spec: BiochemPathwaySpec = {
    title: "Multi-Feedback Test Pathway",
    layout: "layered",
    metabolites: [
      { id: "m1", name: "Substrate A", role: "substrate" },
      { id: "m2", name: "Intermediate B", role: "intermediate" },
      { id: "m3", name: "Intermediate C", role: "intermediate" },
      { id: "m4", name: "Product D", role: "product" },
    ],
    reactions: [
      {
        id: "r1",
        from: ["m1"],
        to: ["m2"],
        enzyme: "Rate-Limiting Enzyme 1",
        rateLimiting: true,
        inhibitors: ["Drug X"],
        feedbackFrom: ["m2", "m3", "m4"],
        feedbackSign: "-",
      },
      { id: "r2", from: ["m2"], to: ["m3"], enzyme: "Enzyme 2" },
      { id: "r3", from: ["m3"], to: ["m4"], enzyme: "Enzyme 3" },
    ],
  };
  const { svg } = await renderBiochemPathwayElk(spec);
  // Extract the x coordinate of the left satellite rect and verify every feedback gutter x is strictly smaller
  const satMatch = svg.match(/data-regulator="[^"]+">.*?<rect x="([0-9.]+)"/);
  assert.ok(satMatch, "Expected a left regulator satellite");
  const satX = Number(satMatch[1]);
  // 3 feedback arcs at x = 16, 30, 44 -> satX must be strictly > 44
  assert.ok(satX > 50, `Expected satellite x (${satX}) to sit right of all 3 feedback lanes (> 50)`);
});

test("Ward repeat report helpers distinguish pending serial repeats from missing baseline imaging", () => {
  const repeatCxr: WardOrder = {
    id: "o2",
    label: "Chest X-ray",
    orderedAtMin: 30,
    readyAtMin: 75,
    repeatNumber: 2,
    result: "No report supplied for this case.",
    abnormal: false,
  };
  assert.equal(isPendingRepeatOrder(repeatCxr), false);
  assert.equal(missingReport(repeatCxr), true);

  const pendingLactate: WardOrder = {
    id: "o3",
    label: "Lactate",
    orderedAtMin: 30,
    readyAtMin: 50,
    repeatNumber: 2,
    result: PENDING_REPEAT_RESULT,
    abnormal: false,
  };
  assert.equal(isPendingRepeatOrder(pendingLactate), true);
  assert.equal(missingReport(pendingLactate), true);
});

test("UI regression contracts: keyed ExplanationPanel, raw focusDraft input, ReasoningCheck race guard, and Tutor keepModel", () => {
  const examView = readFileSync("src/components/simulator/ExamView.tsx", "utf8");
  assert.match(examView, /<ExplanationPanel\s+key=\{q\.id\}/);

  const svgCreator = readFileSync("src/components/media/CustomSvgCreator.tsx", "utf8");
  assert.match(svgCreator, /value=\{focusDraft\}/);
  assert.match(svgCreator, /lensReqRef\.current/);

  const reasoningCheck = readFileSync("src/components/simulator/ReasoningCheck.tsx", "utf8");
  assert.match(reasoningCheck, /activeQidRef\.current !== targetQid/);

  const service = readFileSync("src/lib/ai/service.ts", "utf8");
  assert.match(service, /keepModel:\s*true/);
});
