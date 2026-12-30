import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConceptMasteryMap } from "../src/lib/learning/conceptMastery";
import { detectMisconceptions } from "../src/lib/learning/misconceptions";
import { analyzeExplanationGrounding } from "../src/lib/learning/grounding";
import { buildAdaptiveTimetable } from "../src/lib/learning/timetable";
import { buildClinicalReasoningComparison } from "../src/lib/learning/reasoningCompare";
import { buildAttempts } from "../src/lib/stats";
import { emptyItemState, type Question, type ReviewLog, type Session, type SrsCard } from "../src/lib/types";

function makeRenalQ(id: string, overrides: Partial<Question> = {}): Question {
  return {
    id,
    blockId: "b1",
    createdAt: 1_000,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system: "Renal",
    yieldTag: "Physiology",
    stem: "A 45-year-old woman with type 1 diabetes mellitus presents with nausea and deep rapid breathing. Serum pH is 7.18, bicarbonate is 10 mEq/L, sodium is 138 mEq/L, and chloride is 100 mEq/L.",
    leadIn: "Which of the following best describes her acid-base status?",
    choices: [
      { id: "A", text: "High anion gap metabolic acidosis" },
      { id: "B", text: "Normal anion gap metabolic acidosis" },
      { id: "C", text: "Metabolic alkalosis with respiratory compensation" },
      { id: "D", text: "Acute respiratory acidosis" },
      { id: "E", text: "Chronic respiratory alkalosis" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: "Diabetic ketoacidosis produces excess ketoacids that consume bicarbonate and widen the anion gap to 28 mEq/L. Unrelated rare tropical infections can occasionally mimic fever.",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "A", text: "Anion gap is 138 - (100 + 10) = 28 mEq/L, confirming high anion gap metabolic acidosis from ketoacid accumulation." },
        { choiceId: "B", text: "Normal anion gap metabolic acidosis is characterized by hyperchloremia from diarrhea or renal tubular acidosis." },
      ],
      educationalObjective: "Diabetic ketoacidosis causes a high anion gap metabolic acidosis with Kussmaul respiratory compensation.",
      faFactTag: "Acid-Base Disorders",
    },
    sourceFact: {
      title: "Acid-Base Disorders",
      fact: "Diabetic ketoacidosis causes high anion gap metabolic acidosis due to ketoacids consuming bicarbonate.",
      ref: {
        docId: "fa2026",
        docName: "First Aid 2026",
        pdfPage: 582,
        printedPage: 582,
        excerpt: "High anion gap metabolic acidosis (MUDPILES): diabetic ketoacidosis produces ketoacids and lowers bicarbonate.",
      },
    },
    qualityFlags: [],
    exam: "step1",
    ...overrides,
  };
}

test("Concept mastery map tracks recognition, recall, application, and retention distinctly", () => {
  const now = 100 * 86_400_000;
  const q1 = makeRenalQ("q1", { style: "free120" });
  const q2 = makeRenalQ("q2", { style: "uworld" });
  const session: Session = {
    blockId: "b1",
    mode: "tutor",
    status: "completed",
    currentIndex: 0,
    startedAt: now - 10_000,
    completedAt: now - 5_000,
    items: {
      q1: { ...emptyItemState(), selected: "A", submitted: true, answeredAt: now - 8_000, keySnapshot: "A" },
      q2: { ...emptyItemState(), selected: "B", submitted: true, answeredAt: now - 7_000, confidence: "high", keySnapshot: "A" },
    },
  };
  const card: SrsCard = {
    id: "card_q1",
    questionId: "q1",
    createdAt: now - 30 * 86_400_000,
    due: now - 1000,
    stability: 12,
    difficulty: 5,
    state: "review",
    step: 0,
    reps: 3,
    lapses: 1,
    origin: "incorrect",
    suspended: false,
  };
  const logs: ReviewLog[] = [
    { id: "l1", cardId: "card_q1", questionId: "q1", rating: 3, reviewedAt: now - 20 * 86_400_000, elapsedDays: 2, scheduledDays: 7, stateBefore: "learning" },
    { id: "l2", cardId: "card_q1", questionId: "q1", rating: 1, reviewedAt: now - 2 * 86_400_000, elapsedDays: 14, scheduledDays: 1, stateBefore: "review" },
  ];

  const map = buildConceptMasteryMap({
    questions: [q1, q2],
    sessions: [session],
    cards: [card],
    logs,
    flashcards: [],
    ward: [],
    exam: "step1",
    now,
  });

  assert.equal(map.length, 1);
  const entry = map[0];
  assert.equal(entry.recognition, 50);
  assert.equal(entry.application, 0);
  assert.equal(entry.recall, 50);
  assert.equal(entry.retention, 0);
  assert.equal(entry.highConfidenceErrors, 1);
  assert.equal(entry.dueCards, 1);
  assert.equal(entry.stage, "novice");
});

test("Misconception detector clusters recurring errors and generates corrective lessons + contrast checks", () => {
  const q1 = makeRenalQ("q1");
  const q2 = makeRenalQ("q2");
  const qmap = new Map([[q1.id, q1], [q2.id, q2]]);
  const session: Session = {
    blockId: "b1",
    mode: "tutor",
    status: "completed",
    currentIndex: 0,
    startedAt: 1000,
    completedAt: 5000,
    items: {
      q1: { ...emptyItemState(), selected: "B", submitted: true, answeredAt: 2000, confidence: "high", missReason: "trap", keySnapshot: "A" },
      q2: { ...emptyItemState(), selected: "B", submitted: true, answeredAt: 3000, confidence: "high", missReason: "trap", keySnapshot: "A" },
    },
  };
  const clusters = detectMisconceptions(buildAttempts([session], qmap));
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].severity, "high");
  assert.equal(clusters[0].errorCount, 2);
  assert.equal(clusters[0].highConfidenceCount, 2);
  assert.equal(clusters[0].dominantReason, "trap");
  assert.match(clusters[0].correctiveLesson, /High anion gap metabolic acidosis|Diabetic ketoacidosis/i);
  assert.ok(clusters[0].contrastChecks.length >= 1);
});

test("Source-grounded explanation links supported claims to PDF passages and flags unsupported AI claims", () => {
  const q = makeRenalQ("q1");
  const res = analyzeExplanationGrounding(q);
  assert.ok(res.groundedCount >= 1);
  assert.ok(res.unverifiedCount >= 1, "unrelated tropical infection claim should be labeled AI-synthesised");
  const supported = res.claims.find((c) => c.grounded);
  const unsupported = res.claims.find((c) => !c.grounded);
  assert.ok(supported?.pdfHref?.includes("doc=fa2026"));
  assert.ok(supported?.pdfHref?.includes("page=582"));
  assert.equal(unsupported?.confidence, "ai_inferred");
});

test("Adaptive timetable builds daily plan and auto-reschedules missed days and overdue reviews", () => {
  const now = new Date("2026-12-30T10:00:00Z").getTime();
  const q = makeRenalQ("q1");
  // Prior study 5 days ago -> missed days in between
  const oldAttempt = {
    questionId: q.id,
    blockId: "b1",
    correct: false,
    timeMs: 60_000,
    at: now - 5 * 86_400_000,
    q,
  };
  const tt = buildAdaptiveTimetable({
    examDateIso: "2027-02-10",
    dailyStudyHours: 3,
    dailyQuestionGoal: 20,
    totalQuestions: 500,
    answeredUniqueQuestions: 100,
    dueCardsCount: 40,
    overdueCardsCount: 18,
    weakTopics: [{ title: "Acid-Base Disorders", system: "Renal", key: "step1|concept:acidbase", exam: "step1", action: "core" }],
    recentAttempts: [oldAttempt],
    now,
  });

  assert.equal(tt.daysRemaining, 42);
  assert.ok(tt.missedDaysLastWeek >= 1);
  assert.ok(tt.rescheduledNotice?.includes("Rescheduled"));
  assert.equal(tt.schedule.length, 7);
  assert.equal(tt.schedule[0].isToday, true);
  assert.equal(tt.schedule[0].isCatchUp, true);
  assert.equal(tt.schedule[0].focusTopic, "Acid-Base Disorders");
});

test("Clinical reasoning comparison pinpoints divergence, overlooked clue, and flip condition", () => {
  const q = makeRenalQ("q1");
  assert.equal(buildClinicalReasoningComparison(q, "A"), null, "returns null when answer is correct");

  const cmp = buildClinicalReasoningComparison(q, "B");
  assert.ok(cmp);
  assert.equal(cmp.selectedChoiceId, "B");
  assert.equal(cmp.correctChoiceId, "A");
  assert.match(cmp.overlookedClue, /7\.18|bicarbonate|100/i);
  assert.match(cmp.whatWouldMakeSelectedCorrect, /hyperchloremia|diarrhea|tubular/i);
});
