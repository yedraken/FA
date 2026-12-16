import { test } from "node:test";
import assert from "node:assert/strict";
import { planStudy, pickQuestions, day, type Study } from "../src/lib/planner";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
import { newCard } from "../src/lib/srs/fsrs";
import {
  emptyItemState,
  type Question,
  type Session,
  type ReviewLog,
} from "../src/lib/types";
import type { WardEncounter } from "../src/lib/ward/types";
const now = Date.now();
const q: Question = {
  ...DEMO_QUESTIONS[0],
  granularity: "big_concept",
  exam: "step1",
  conceptId: "renal",
};
function session(id: string, ok: boolean, i: number): Session {
  return {
    blockId: "b" + i,
    status: "completed",
    startedAt: now - i * day,
    mode: "tutor",
    currentIndex: 0,
    items: {
      [id]: {
        ...emptyItemState(),
        selected: ok ? q.correctChoiceId : "wrong",
        confidence: "high",
        submitted: true,
        answeredAt: now - i * day,
      },
    },
  };
}
function seed(): Study {
  return {
    questions: [q],
    sessions: [],
    flash: [],
    ward: [],
    logs: [],
    cards: [],
  };
}
test("first, repeat, recovery and relapse use chronological attempts", () => {
  const d = seed();
  d.sessions = [session(q.id, true, 1), session(q.id, false, 8)];
  const p = planStudy(d, "step1", now);
  assert.deepEqual(
    [p.first, p.repeat, p.recovered, p.confident, p.thisWeek, p.lastWeek],
    [0, 100, 1, 1, 100, 0],
  );
  assert.equal(p.rows[0].sparse, true);
  d.sessions.push(session(q.id, false, 0));
  assert.equal(planStudy(d, "step1", now).recovered, 0);
});
test("identical topics in different exams keep separate Ward, cards, sessions and logs", () => {
  const d = seed();
  d.questions.push({ ...q, id: "other", exam: "step2ck" });
  d.ward = [
    {
      exam: "step2ck",
      questionId: "other",
      evaluation: { score: 12 },
      status: "done",
    } as WardEncounter,
  ];
  d.sessions = [session(q.id, true, 1), session("other", false, 2)];
  d.cards = [newCard(q.id, "manual", now), newCard("other", "manual", now)];
  d.logs = d.cards.map(
    (c) =>
      ({
        cardId: c.id,
        rating: 1,
        elapsedDays: 1,
        reviewedAt: now,
      }) as ReviewLog,
  );
  const p = planStudy(d, "step1", now);
  assert.deepEqual(
    [p.ward.length, p.sessions.length, p.cards.length, p.logs.length, p.first],
    [0, 1, 1, 1, 100],
  );
  assert.equal(planStudy(d, "all", now).rows.length, 2);
});
test("delayed recall distinguishes recent lapses from same-day learning", () => {
  const d = seed();
  d.cards = [newCard(q.id, "manual", now)];
  d.logs = [3, 3, 4, 1, 3].map(
    (rating, i) =>
      ({
        cardId: d.cards[0].id,
        rating,
        elapsedDays: i === 4 ? 0 : 1,
        reviewedAt: now - (4 - i) * day,
      }) as ReviewLog,
  );
  const x = planStudy(d, "step1", now).rows[0];
  assert.equal(x.recall, 75);
  assert.equal(x.fading, true);
  assert.equal(x.action, "recall");
});
test("repeated misreading overrides core, and unseen items have no invented score", () => {
  const d = seed();
  assert.equal(planStudy(d, "step1").rows[0].accuracy, null);
  d.sessions = [session(q.id, false, 1), session(q.id, false, 2)];
  for (const s of d.sessions) s.items[q.id].missReason = "misread";
  assert.equal(planStudy(d, "step1").rows[0].action, "read");
});
test("20,000 attempts on 10,000 questions give distinct priority picks and preserve the original sessions", () => {
  const d = seed();
  for (let i = 0; i < 10000; i++) {
    const id = String(i);
    d.questions.push({
      ...q,
      id,
      conceptId: "topic" + (i % 100),
      granularity: i % 2 ? "big_concept" : "niche_pearl",
    });
    d.sessions.push(session(id, false, 2), session(id, true, 1));
  }
  const p = planStudy(d, "step1", now);
  assert.equal(p.recovered, 10000);
  assert.equal(p.firstCount, 10000);
  const picks = pickQuestions(p.rows, "detail");
  assert.equal(new Set(picks.map((x) => x.id)).size, 5);
  assert.ok(picks.every((x) => x.granularity === "niche_pearl"));
  assert.equal(d.sessions.length, 20000);
});

test("weekly topic changes need three answers in each seven-day window", () => {
  const d = seed();
  d.sessions = [1, 2, 3, 7, 8, 14].map((i) => session(q.id, i < 7, i));
  assert.equal(planStudy(d, "step1", now).rows[0].change, null);
  d.sessions.push(session(q.id, false, 9));
  assert.equal(planStudy(d, "step1", now).rows[0].change, 100);
});
