import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveAndRestartSession, listBlockAttempts, scoreAttemptItems } from "../src/lib/sessionHistory";
import { blockScore, buildAttempts, summarize } from "../src/lib/stats";
import { computeDailyProgress } from "../src/lib/studyPlan";
import { planStudy } from "../src/lib/planner";
import { mergeStudySnapshots } from "../src/lib/sync/backup";
import { loadDashboardSnapshot, invalidateDashboardCache } from "../src/lib/dashboardCache";
import { clearStores, putMany, putOne, STUDY_STORES } from "../src/lib/db/qbankDb";
import { emptyItemState, isCorrect, type Block, type Question, type Session } from "../src/lib/types";

function makeQ(id: string, correctChoiceId = "A", exam: Question["exam"] = "step1", system: Question["system"] = "Renal"): Question {
  return {
    id,
    blockId: "blk_1",
    createdAt: 1_000,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system,
    yieldTag: "Physiology",
    stem: `Clinical vignette for ${id} with acid-base disturbance.`,
    leadIn: "What is the most likely mechanism?",
    choices: [
      { id: "A", text: "Correct mechanism" },
      { id: "B", text: "Distractor 1" },
      { id: "C", text: "Distractor 2" },
      { id: "D", text: "Distractor 3" },
      { id: "E", text: "Distractor 4" },
    ],
    correctChoiceId,
    explanation: {
      walkthrough: "Walkthrough text.",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "A", text: "A fits." },
        { choiceId: "B", text: "B does not." },
      ],
      educationalObjective: "Understand renal acid-base compensation.",
      faFactTag: "Acid-Base",
    },
    sourceFact: { title: "Acid-Base Disorders", fact: "Metabolic acidosis triggers respiratory compensation." },
    qualityFlags: [],
    exam,
  };
}

test("8 correct + 2 omitted reports 80% exam accuracy and 100% attempted accuracy consistently", () => {
  const qs = Array.from({ length: 10 }, (_, i) => makeQ(`q${i + 1}`, "A"));
  const qmap = new Map(qs.map((q) => [q.id, q]));
  const block: Block = {
    id: "blk_1",
    title: "Renal Block",
    createdAt: 1_000,
    questionIds: qs.map((q) => q.id),
    settings: { count: 10, uworldPercent: 100, nichePercent: 0, formats: ["vignette"], mode: "timed", llmReview: false, exam: "step1" },
    kind: "generated",
    exam: "step1",
  };
  const items: Session["items"] = {};
  for (let i = 0; i < 8; i++) {
    items[`q${i + 1}`] = {
      ...emptyItemState(),
      selected: "A",
      submitted: true,
      answeredAt: 2_000 + i * 100,
      keySnapshot: "A",
      questionVersion: 1_000,
    };
  }
  const session: Session = {
    blockId: "blk_1",
    mode: "timed",
    status: "completed",
    currentIndex: 0,
    startedAt: 1_500,
    completedAt: 3_000,
    items,
  };

  const score = blockScore(block, session, qmap);
  assert.equal(score.correct, 8);
  assert.equal(score.answered, 8);
  assert.equal(score.omitted, 2);
  assert.equal(score.examPct, 80);
  assert.equal(score.attemptedPct, 100);

  const attempts = buildAttempts([session], qmap);
  const summary = summarize(attempts, [session], 30, [block]);
  assert.equal(summary.attemptedPct, 100);
  assert.equal(summary.examPct, 80);
  assert.equal(summary.totalOmitted, 2);
  assert.equal(summary.examTotal, 10);

  // Now mutate q1's answer key (simulating regeneration/edit) — historical score MUST remain 80% / 100%, NOT drop to 70%
  qmap.set("q1", { ...qs[0], correctChoiceId: "B", updatedAt: 9_000, version: 2 });

  const afterMutateScore = blockScore(block, session, qmap);
  assert.equal(afterMutateScore.correct, 8);
  assert.equal(afterMutateScore.examPct, 80);
  assert.equal(afterMutateScore.attemptedPct, 100);
  assert.equal(isCorrect(qmap.get("q1")!, session.items.q1), true);

  const afterAttempts = buildAttempts([session], qmap);
  assert.equal(afterAttempts.filter((a) => a.correct).length, 8);
  assert.equal(afterAttempts.find((a) => a.questionId === "q1")?.questionUpdatedSinceAttempt, true);
});

test("retaking a block preserves every previous attempt and computes score comparison deltas", () => {
  const qs = [makeQ("q1", "A"), makeQ("q2", "A"), makeQ("q3", "A"), makeQ("q4", "A")];
  const qmap = new Map(qs.map((q) => [q.id, q]));
  const block: Block = {
    id: "blk_1",
    title: "Retake Test",
    createdAt: 1_000,
    questionIds: qs.map((q) => q.id),
    settings: { count: 4, uworldPercent: 50, nichePercent: 0, formats: ["vignette"], mode: "tutor", llmReview: false, exam: "step1" },
    kind: "generated",
    exam: "step1",
  };

  // Attempt 1: 2/4 = 50%
  const attempt1: Session = {
    blockId: "blk_1",
    mode: "tutor",
    status: "completed",
    currentIndex: 0,
    startedAt: 10_000,
    completedAt: 12_000,
    items: {
      q1: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: 10_500 },
      q2: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: 10_800 },
      q3: { ...emptyItemState(), selected: "B", submitted: true, answeredAt: 11_100 },
      q4: { ...emptyItemState(), selected: "B", submitted: true, answeredAt: 11_500 },
    },
  };

  const restarted = archiveAndRestartSession(block, attempt1, qmap, "tutor", 20_000);
  assert.equal(restarted.attemptNumber, 2);
  assert.equal(restarted.status, "in_progress");
  assert.equal(Object.keys(restarted.items).length, 0);
  assert.equal(restarted.attemptHistory?.length, 1);
  assert.equal(restarted.attemptHistory![0].items.q1.keySnapshot, "A");
  assert.equal(restarted.attemptHistory![0].scoreSummary?.examPct, 50);

  // Attempt 2: 4/4 = 100%
  const attempt2: Session = {
    ...restarted,
    status: "completed",
    completedAt: 25_000,
    items: {
      q1: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: 21_000, keySnapshot: "A" },
      q2: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: 22_000, keySnapshot: "A" },
      q3: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: 23_000, keySnapshot: "A" },
      q4: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: 24_000, keySnapshot: "A" },
    },
  };

  const list = listBlockAttempts(block, attempt2, qmap);
  assert.equal(list.length, 2);
  assert.equal(list[0].score.examPct, 50);
  assert.equal(list[0].deltaExamPct, null);
  assert.equal(list[1].score.examPct, 100);
  assert.equal(list[1].deltaExamPct, 50);

  // buildAttempts includes BOTH attempts (8 total answers)
  const allAttempts = buildAttempts([attempt2], qmap);
  assert.equal(allAttempts.length, 8);
  assert.equal(allAttempts.filter((a) => a.attemptNumber === 1).length, 4);
  assert.equal(allAttempts.filter((a) => a.attemptNumber === 2).length, 4);

  // Sync merge preserves attempt history across devices when one device has retaken
  const merged = mergeStudySnapshots(
    { app: "fa-step1-qbank", version: 7, exportedAt: 12_000, blocks: [block], questions: qs, sessions: [attempt1], sources: [], cards: [], reviewLogs: [], notes: [], flashcards: [], pdfHighlights: [], tutorThreads: [], assets: [], media: [], pdfManifest: [], wardEncounters: [], ddxSchemas: [], clinicalChains: [] },
    { app: "fa-step1-qbank", version: 7, exportedAt: 25_000, blocks: [block], questions: qs, sessions: [attempt2], sources: [], cards: [], reviewLogs: [], notes: [], flashcards: [], pdfHighlights: [], tutorThreads: [], assets: [], media: [], pdfManifest: [], wardEncounters: [], ddxSchemas: [], clinicalChains: [] },
  );
  assert.equal(merged.merged.sessions[0].attemptNumber, 2);
  assert.equal(merged.merged.sessions[0].attemptHistory?.length, 1);
  assert.equal(scoreAttemptItems(block.questionIds, merged.merged.sessions[0].attemptHistory![0].items, qmap).examPct, 50);
});

test("daily progress stays strictly isolated per exam track (Step 1 vs Step 2 CK vs MSRA)", () => {
  const now = new Date("2026-12-30T14:00:00Z").getTime();
  const q1 = makeQ("q_s1", "A", "step1");
  const q2 = makeQ("q_s2", "A", "step2ck");
  const study = {
    questions: [q1, q2],
    sessions: [
      { blockId: "b1", mode: "tutor" as const, status: "completed" as const, currentIndex: 0, startedAt: now - 5000, completedAt: now - 1000, items: { q_s1: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: now - 2000, keySnapshot: "A" } } },
    ],
    cards: [
      { id: "card_q_s1", questionId: "q_s1", createdAt: now - 100_000, due: now, stability: 1, difficulty: 5, state: "review" as const, step: 0, reps: 1, lapses: 0, origin: "incorrect" as const, suspended: false },
      { id: "card_q_s2", questionId: "q_s2", createdAt: now - 100_000, due: now, stability: 1, difficulty: 5, state: "review" as const, step: 0, reps: 1, lapses: 0, origin: "incorrect" as const, suspended: false },
    ],
    logs: [
      // 10 Step 2 CK reviews today
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `log_s2_${i}`,
        cardId: "card_q_s2",
        questionId: "q_s2",
        rating: 3 as const,
        reviewedAt: now - 1000 - i,
        elapsedDays: 2,
        scheduledDays: 4,
        stateBefore: "review" as const,
      })),
    ],
    flash: [],
    ward: [
      // 1 completed MSRA ward encounter today
      { id: "w_msra", exam: "msra_cps" as const, mode: "disclosure" as const, modifier: "clean" as const, status: "done" as const, topic: "Chest pain", system: "Cardiovascular" as const, updatedAt: now - 500, createdAt: now - 5000, clockMin: 15, turns: [], orders: [], examsDone: [] },
    ],
    blocks: [],
  };

  const step1Scoped = planStudy(study, "step1", now);
  const step1Daily = computeDailyProgress(step1Scoped.attempts, 20, undefined, now, {
    reviewLogs: step1Scoped.logs,
    wardEncounters: step1Scoped.ward,
  });
  assert.equal(step1Daily.todayQuestions, 1);
  assert.equal(step1Daily.todayReviews, 0, "Step 2 CK reviews must not leak into Step 1 daily progress");
  assert.equal(step1Daily.todayWardCases, 0, "MSRA ward cases must not leak into Step 1 daily progress");
  assert.equal(step1Daily.todayCount, 1);

  const msraScoped = planStudy(study, "msra_cps", now);
  const msraDaily = computeDailyProgress(msraScoped.attempts, 20, undefined, now, {
    reviewLogs: msraScoped.logs,
    wardEncounters: msraScoped.ward,
  });
  assert.equal(msraDaily.todayQuestions, 0);
  assert.equal(msraDaily.todayWardCases, 1);
  assert.equal(msraDaily.todayCount, 3);
});

test("dashboard summary cache serves repeated reads at same DB epoch and invalidates on write", async () => {
  await clearStores(STUDY_STORES);
  invalidateDashboardCache();

  const q1 = makeQ("q_cache_1", "A", "step1");
  const blk: Block = {
    id: "blk_cache",
    title: "Cache Block",
    createdAt: 1000,
    questionIds: [q1.id],
    settings: { count: 1, uworldPercent: 50, nichePercent: 0, formats: ["vignette"], mode: "tutor", llmReview: false, exam: "step1" },
    kind: "generated",
    exam: "step1",
  };
  await putMany("questions", [q1]);
  await putOne("blocks", blk);

  const goal = { examDates: {}, dailyTarget: 20, dailyStudyHours: 2 };
  const first = await loadDashboardSnapshot("step1", goal, 50_000);
  const second = await loadDashboardSnapshot("step1", goal, 50_000);
  assert.equal(first, second, "same DB epoch returns exact cached snapshot");

  // Mutate DB -> epoch increments -> cache refreshes automatically
  await putOne("blocks", { ...blk, id: "blk_cache_2", title: "Second Block", createdAt: 2000 });
  const third = await loadDashboardSnapshot("step1", goal, 50_000);
  assert.notEqual(third, first);
  assert.equal(third.examBlocks.length, 2);
});
