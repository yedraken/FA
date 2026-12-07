import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { reconstructPageText, type TextItemLike } from "../src/lib/pdf/pdfProcessor";
import { buildAntiRepetitionBlock } from "../src/lib/ai/antiRepetition";
import { computeDailyProgress } from "../src/lib/studyPlan";
import { buildAttempts, summarize } from "../src/lib/stats";
import type { Question, Session } from "../src/lib/types";

function makeSpan(str: string, x: number, y: number, w = str.length * 5.5, h = 10): TextItemLike {
  return { str, x, y, width: w, height: h, transform: [10, 0, 0, 10, x, y] } as unknown as TextItemLike;
}

function makeQ(id: string, title: string, system: Question["system"], exam: Question["exam"] = "step1", createdAt = 1000): Question {
  return {
    id,
    blockId: "b1",
    createdAt,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system,
    yieldTag: "Pathology",
    stem: "Clinical vignette",
    leadIn: "What is the most likely diagnosis?",
    choices: [
      { id: "A", text: "Option A" },
      { id: "B", text: "Option B" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: "Walkthrough",
      comparisonTable: "",
      choiceBreakdown: [],
      educationalObjective: `Objective for ${title}`,
      faFactTag: title,
    },
    sourceFact: { title, fact: `Fact about ${title}` },
    qualityFlags: [],
    exam,
  };
}

describe("Priority 1: Coordinate-Aware PDF Table Reconstruction", () => {
  it("reconstructs multi-column medical tables into pipe-delimited rows while keeping prose un-piped", () => {
    const items: TextItemLike[] = [
      // Prose paragraph at top (y = 750, 736)
      makeSpan("Nephrotic syndrome causes heavy proteinuria", 50, 750),
      makeSpan("and hypoalbuminaemia with oedema.", 50, 736),
      // 4-row, 3-column table below (y = 690, 675, 660, 645) — intentionally scrambled in stream order
      makeSpan("MCD", 50, 675),
      makeSpan("Podocyte effacement", 310, 675),
      makeSpan("Children", 180, 675),
      makeSpan("Disease", 50, 690),
      makeSpan("Population", 180, 690),
      makeSpan("EM Finding", 310, 690),
      makeSpan("Membranous", 50, 660),
      makeSpan("Adults", 180, 660),
      makeSpan("Subepithelial humps/spikes", 310, 660),
      makeSpan("FSGS", 50, 645),
      makeSpan("HIV / Heroin", 180, 645),
      makeSpan("Segmental sclerosis", 310, 645),
    ];

    const out = reconstructPageText(items);
    assert.ok(out.includes("Nephrotic syndrome causes heavy proteinuria"), "prose preserved");
    assert.ok(!out.includes("| Nephrotic syndrome"), "prose should not be piped");
    assert.ok(out.includes("| Disease | Population | EM Finding |"), "header row piped cleanly");
    assert.ok(out.includes("| MCD | Children | Podocyte effacement |"), "row sorted left-to-right");
    assert.ok(out.includes("| Membranous | Adults | Subepithelial humps/spikes |"));
    assert.ok(out.includes("| FSGS | HIV / Heroin | Segmental sclerosis |"));
  });
});

describe("Priority 2: Anti-Repetition QBank Memory", () => {
  it("prioritizes matching exam & system questions and formats compact anti-repetition instructions", () => {
    const qs: Question[] = [
      makeQ("q1", "Aortic dissection", "Cardiovascular", "step1", 100),
      makeQ("q2", "Minimal change disease", "Renal", "step1", 200),
      makeQ("q3", "Otitis externa drops", "Dermatology", "msra_cps", 300),
      makeQ("q4", "Nephrotic syndrome thrombosis", "Renal", "step1", 400),
    ];

    const block = buildAntiRepetitionBlock(qs, {
      exam: "step1",
      systems: ["Renal"],
      topicKeywords: ["nephrotic"],
    });

    assert.ok(block.includes("ANTI-REPETITION MEMORY"));
    assert.ok(block.includes("Nephrotic syndrome thrombosis"));
    assert.ok(!block.includes("Otitis externa drops"), "filters out other exam tracks");
    assert.ok(block.indexOf("Nephrotic syndrome thrombosis") < block.indexOf("Aortic dissection"), "matching system/topic ranks first");
  });
});

describe("Priority 3: Daily Command Center & Error-Type Analytics", () => {
  it("computes daily progress, multi-day streak, and exam countdown accurately", () => {
    const now = new Date(2026, 11, 7, 15, 0, 0).getTime(); // Dec 7, 2026
    const dayMs = 86_400_000;
    const q = makeQ("q1", "DKA", "Endocrine");
    const attempts = [
      { questionId: "q1", blockId: "b1", correct: true, timeMs: 30_000, at: now - 2 * dayMs, q },
      { questionId: "q1", blockId: "b1", correct: true, timeMs: 30_000, at: now - 1 * dayMs, q },
      { questionId: "q1", blockId: "b1", correct: true, timeMs: 30_000, at: now - 1000, q },
      { questionId: "q1", blockId: "b1", correct: false, timeMs: 30_000, at: now - 500, q },
    ];

    const prog = computeDailyProgress(attempts, 10, "2026-12-27", now);
    assert.equal(prog.todayCount, 2);
    assert.equal(prog.pctOfGoal, 20);
    assert.equal(prog.streakDays, 3);
    assert.equal(prog.daysUntilExam, 20);
  });

  it("aggregates missReason error breakdown on missed items only", () => {
    const q1 = makeQ("q1", "DKA", "Endocrine");
    const q2 = makeQ("q2", "SIADH", "Endocrine");
    const q3 = makeQ("q3", "Hyperkalaemia", "Renal");
    const qmap = new Map([
      [q1.id, q1],
      [q2.id, q2],
      [q3.id, q3],
    ]);

    const sessions: Session[] = [
      {
        blockId: "b1",
        mode: "tutor",
        status: "completed",
        currentIndex: 0,
        startedAt: 1000,
        completedAt: 2000,
        items: {
          q1: { selected: "B", struck: [], flagged: false, highlights: {}, submitted: true, timeSpentMs: 40_000, answeredAt: 1500, missReason: "second_guessed" },
          q2: { selected: "B", struck: [], flagged: false, highlights: {}, submitted: true, timeSpentMs: 40_000, answeredAt: 1600, missReason: "second_guessed" },
          q3: { selected: "B", struck: [], flagged: false, highlights: {}, submitted: true, timeSpentMs: 40_000, answeredAt: 1700, missReason: "trap" },
        },
      },
    ];

    const attempts = buildAttempts(sessions, qmap);
    const sum = summarize(attempts, sessions);
    assert.equal(sum.byMissReason.length, 2);
    assert.equal(sum.byMissReason[0].reason, "second_guessed");
    assert.equal(sum.byMissReason[0].count, 2);
    assert.equal(sum.byMissReason[0].pct, 67);
    assert.equal(sum.byMissReason[1].reason, "trap");
    assert.equal(sum.byMissReason[1].pct, 33);
  });
});
