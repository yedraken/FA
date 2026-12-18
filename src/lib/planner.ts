import { conceptId } from "./conceptStore";
import { getAll } from "./db/qbankDb";
import { buildAttempts, type Attempt } from "./stats";
import {
  examOf,
  type Exam,
  type Question,
  type ReviewLog,
  type Session,
  type SrsCard,
  type Flashcard,
} from "./types";
import type { WardEncounter } from "./ward/types";
export async function loadStudy() {
  const [questions, sessions, cards, logs, flash, ward, blocks] =
    await Promise.all([
      getAll("questions"),
      getAll("sessions"),
      getAll("cards"),
      getAll("reviewLogs"),
      getAll("flashcards"),
      getAll("wardEncounters"),
      getAll("blocks"),
    ]);
  return { questions, sessions, cards, logs, flash, ward, blocks };
}
export type Study = {
  questions: Question[];
  sessions: Session[];
  cards: SrsCard[];
  logs: ReviewLog[];
  flash: Flashcard[];
  ward: WardEncounter[];
  blocks?: { id: string; exam?: Exam }[];
};
export const day = 86400000;
export const actions = {
  core: "Review Big Ideas",
  detail: "Drill details",
  ward: "Practise a case",
  recall: "Retrieve from memory",
  timed: "Timed practice",
  read: "Interpret stems",
  apply: "Apply in questions",
  explore: "Test this topic",
  maintain: "Maintenance",
};
export type Action = keyof typeof actions;
export function rate(xs: number[]) {
  return xs.length
    ? Math.round((xs.reduce((a, b) => a + b, 0) * 100) / xs.length)
    : null;
}
const correct = (a: Attempt) => Number(a.correct);
export const topicKey = (q: Question) => examOf(q) + "|" + conceptId(q);
export function planStudy(d: Study, exam: Exam | "all", now = Date.now()) {
  const within = (x: Exam) => exam === "all" || exam === x;
  const all = new Map(d.questions.map((q) => [q.id, q]));
  const questions = d.questions.filter((q) => within(examOf(q)));
  const byId = new Map(questions.map((q) => [q.id, q]));
  const attempts = buildAttempts(d.sessions, byId);
  const ward = d.ward.filter((e) => within(e.exam));
  const fc = new Map(d.flash.map((f) => [f.id, f]));
  const caseExam = new Map(d.ward.map((e) => [e.id, e.exam]));
  const topics = new Map<string, Set<Exam>>();
  for (const q of d.questions) {
    const id = conceptId(q);
    if (!topics.has(id)) topics.set(id, new Set());
    topics.get(id)!.add(examOf(q));
  }
  const cardKeys = new Map<string, string>();
  const cards = d.cards.filter((c) => {
    const f = fc.get(c.flashcardId || "");
    const q = all.get(c.questionId || f?.questionId || "");
    const key = f ? conceptId(f) : "";
    const matching = topics.get(key);
    const owner = q
      ? examOf(q)
      : (caseExam.get(f?.parentSourceId || "") ??
        f?.exam ??
        (matching?.size === 1 ? [...matching][0] : undefined));
    if (owner && (q || f))
      cardKeys.set(c.id, q ? topicKey(q) : owner + "|" + key);
    return exam === "all" || owner === exam;
  });
  const ids = new Set(cards.map((c) => c.id));
  const logs = d.logs
    .filter((l) => ids.has(l.cardId))
    .sort((a, b) => a.reviewedAt - b.reviewedAt);
  const blockIds = new Set(
    d.blocks?.filter((b) => within(examOf(b))).map((b) => b.id),
  );
  const sessions = d.sessions.filter(
    (s) =>
      exam === "all" ||
      blockIds.has(s.blockId) ||
      Object.keys(s.items).some((id) => byId.has(id)),
  );
  type Group = {
    key: string;
    exam: Exam;
    title: string;
    system: string;
    qs: Question[];
    tries: Attempt[];
    reviews: ReviewLog[];
    cases: WardEncounter[];
    due: SrsCard[];
  };
  const groups = new Map<string, Group>();
  function group(key: string, exam: Exam, title: string, system: string) {
    if (!groups.has(key))
      groups.set(key, {
        key,
        exam,
        title,
        system,
        qs: [],
        tries: [],
        reviews: [],
        cases: [],
        due: [],
      });
    return groups.get(key)!;
  }
  for (const q of questions)
    group(
      topicKey(q),
      examOf(q),
      (q.origin === "imported" && q.explanation.faFactTag) ||
        q.sourceFact.title ||
        q.system,
      q.system,
    ).qs.push(q);
  for (const a of attempts) groups.get(topicKey(a.q))!.tries.push(a);
  for (const e of ward)
    if (e.status === "done" && e.evaluation) {
      const q = byId.get(e.questionId || "");
      group(
        q && examOf(q) === e.exam ? topicKey(q) : e.exam + "|" + conceptId(e),
        e.exam,
        e.topic,
        e.system,
      ).cases.push(e);
    }
  for (const c of cards) {
    const key = cardKeys.get(c.id);
    if (!key) continue;
    const f = fc.get(c.flashcardId || "");
    const g = group(
      key,
      key.split("|")[0] as Exam,
      f?.topic || "Flashcard",
      f?.system || "Recall",
    );
    if (!c.suspended && c.due <= now) g.due.push(c);
  }
  for (const l of logs)
    groups.get(cardKeys.get(l.cardId) || "")?.reviews.push(l);
  const first = new Map<string, Attempt>(),
    missed = new Set<string>(),
    recovered = new Set<string>();
  for (const a of attempts) {
    if (!first.has(a.questionId)) first.set(a.questionId, a);
    if (!a.correct) {
      missed.add(a.questionId);
      recovered.delete(a.questionId);
    } else if (missed.has(a.questionId)) recovered.add(a.questionId);
  }
  const week = (xs: Attempt[], n: number) =>
    xs.filter(
      (a) => a.at > now - (n + 1) * 7 * day && a.at <= now - n * 7 * day,
    );
  const rows = [...groups.values()]
    .filter((g) => g.qs.length || g.cases.length || g.due.length)
    .map((g) => {
      const recent = g.tries.slice(-12);
      const detail = (a: Attempt) =>
        ["niche_pearl", "threshold", "mimic", "contraindication"].includes(
          a.q.granularity,
        );
      const core = rate(recent.filter((a) => !detail(a)).map(correct)),
        precision = rate(recent.filter(detail).map(correct));
      const delayed = g.reviews.filter((l) => l.elapsedDays >= 1);
      const recall = rate(delayed.slice(-10).map((l) => Number(l.rating >= 3)));
      const cases = g.cases.sort((a, b) => b.updatedAt - a.updatedAt);
      const application = rate([
        ...recent
          .filter((a) => a.q.physicianTask || a.q.style === "uworld")
          .map(correct),
        ...cases.slice(0, 5).map((e) => e.evaluation!.score / 100),
      ]);
      const accuracy = rate(recent.map(correct));
      const failed = recent.filter((a) => !a.correct);
      const misread = failed.filter((a) => a.missReason === "misread").length;
      const confident = failed.filter((a) => a.confidence === "high").length;
      const slow = recent.filter(
        (a) => a.correct && a.timeMs > (g.exam === "msra_cps" ? 60000 : 90000),
      ).length;
      const fading =
        delayed.length >= 4 &&
        delayed.slice(-4, -1).every((l) => l.rating >= 3) &&
        delayed.at(-1)!.rating < 3;
      const unique = new Set(g.tries.map((a) => a.questionId)).size;
      const sparse = unique < 3;
      let risk = 0,
        total = 0;
      for (const a of recent) {
        const w =
          Math.pow(0.5, Math.max(0, now - a.at) / (30 * day)) *
          (first.get(a.questionId) === a ? 1 : 0.45);
        total += w;
        risk += w * (a.correct ? 0 : detail(a) ? 0.8 : 1);
      }
      const score =
        ((risk + 1) / (total + 3)) * 40 +
        Math.min(10, g.due.length * 2) +
        (recall == null ? 0 : (100 - recall) * 0.2) +
        (application == null ? 0 : (100 - application) * 0.18) +
        Math.min(10, confident * 4) +
        (fading ? 12 : 0) +
        (unique === 0 ? 2 : 0);
      let action: Action = "apply";
      if (!g.qs.length && g.due.length) action = "recall";
      else if (!g.qs.length && cases.length) action = "ward";
      else if (misread >= 2) action = "read";
      else if (
        (fading ||
          (recall != null && recall < 65) ||
          (!unique && g.due.length)) &&
        g.due.length
      )
        action = "recall";
      else if (
        cases.length &&
        cases[0].evaluation!.score < 65 &&
        (accuracy ?? 100) >= 60
      )
        action = "ward";
      else if (core != null && core < 65) action = "core";
      else if (precision != null && precision < 65) action = "detail";
      else if (!unique) action = cases.length ? "ward" : "explore";
      else if (slow >= 2 && (accuracy ?? 0) >= 70) action = "timed";
      else if (
        !sparse &&
        (accuracy ?? 0) >= 80 &&
        (application ?? 100) >= 75 &&
        (recall ?? 100) >= 80
      )
        action = "maintain";
      const latest = week(g.tries, 0),
        previous = week(g.tries, 1);
      const change =
        latest.length >= 3 && previous.length >= 3
          ? rate(latest.map(correct))! - rate(previous.map(correct))!
          : null;
      return {
        ...g,
        change,
        core,
        precision,
        recall,
        application,
        accuracy,
        unique,
        sparse,
        action,
        confident,
        slow,
        misread,
        fading,
        score: action === "maintain" ? score * 0.25 : score,
        failed,
      };
    })
    .sort((a, b) => b.score - a.score);
  const thisWeek = week(attempts, 0),
    lastWeek = week(attempts, 1);
  return {
    exam,
    rows,
    questions,
    sessions,
    attempts,
    cards,
    logs,
    ward,
    fc,
    first: rate([...first.values()].map(correct)),
    firstCount: first.size,
    repeat: rate(
      attempts.filter((a) => first.get(a.questionId) !== a).map(correct),
    ),
    missed: missed.size,
    recovered: recovered.size,
    thisWeek: rate(thisWeek.map(correct)),
    lastWeek: rate(lastWeek.map(correct)),
    weeklyN: [thisWeek.length, lastWeek.length],
    coverage: questions.length
      ? Math.round((first.size / questions.length) * 100)
      : 0,
    confident: attempts.filter((a) => a.confidence === "high" && !a.correct)
      .length,
  };
}
export type Plan = ReturnType<typeof planStudy>;
export type Topic = Plan["rows"][number];
export function focusHref(t: Topic, mode: string = t.action) {
  return (
    "/focus/?exam=" +
    t.exam +
    "&topic=" +
    encodeURIComponent(t.key) +
    "&mode=" +
    mode
  );
}
export function pickQuestions(rows: Topic[], mode: string) {
  const seen = new Map(
    rows.flatMap((t) => t.tries).map((a) => [a.questionId, a]),
  );
  const rank = (q: Question) => {
    const a = seen.get(q.id);
    return (
      (mode === "detail" &&
      ["niche_pearl", "threshold", "mimic", "contraindication"].includes(
        q.granularity,
      )
        ? 5
        : 0) + (a ? (a.correct ? 0 : 1) : 2)
    );
  };
  return rows
    .flatMap((t) => t.qs)
    .filter((q) => !q.stimulus && !q.setId)
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 5);
}
