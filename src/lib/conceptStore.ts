import type {
  Question,
  Session,
  ReviewLog,
  SrsCard,
  Flashcard,
  Note,
  MediaItem,
} from "./types";
import type { WardEncounter } from "./ward/types";
type Resource = Question | Flashcard | Note | MediaItem | WardEncounter;
export function conceptId(r: Resource) {
  const topic =
    "sourceFact" in r
      ? (r.origin==="imported" && r.explanation.faFactTag) || r.sourceFact.title || r.explanation.faFactTag
      : ("topic" in r && r.topic) || ("title" in r && r.title) || "";
  return (
    r.conceptId ||
    (topic.trim()
      ? "topic:" +
        topic.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ")
      : "id:" + r.id)
  );
}
export function linked<T>(store: string, v: T): T {
  if (
    !["questions", "notes", "wardEncounters", "flashcards", "media"].includes(
      store,
    )
  )
    return v;
  const r = v as Resource;
  return { ...v, conceptId: conceptId(r) };
}
export function mastery(
  qs: Question[],
  sessions: Session[],
  ward: WardEncounter[],
  logs: ReviewLog[],
  cards: SrsCard[],
  fcs: Flashcard[],
) {
  const ids = new Map(qs.map((q) => [q.id, conceptId(q)]));
  const resolve = (r: Resource) =>
    ("questionId" in r && r.questionId && ids.get(r.questionId)) ||
    conceptId(r);
  const fc = new Map(fcs.map((f) => [f.id, resolve(f)]));
  const cardIds = new Map(
    cards.map((c) => [
      c.id,
      c.flashcardId ? fc.get(c.flashcardId) : ids.get(c.questionId),
    ]),
  );
  const map = new Map<
    string,
    {
      answered: number;
      misses: number;
      clinical: number;
      cases: number;
      recall: number;
      reviews: number;
    }
  >();
  function get(id: string) {
    if (!map.has(id))
      map.set(id, {
        answered: 0,
        misses: 0,
        clinical: 0,
        cases: 0,
        recall: 0,
        reviews: 0,
      });
    return map.get(id)!;
  }
  const byId = new Map(qs.map((q) => [q.id, q]));
  for (const s of sessions)
    for (const [id, item] of Object.entries(s.items)) {
      const q = byId.get(id);
      if (q && item.selected && (item.submitted || s.status === "completed")) {
        const m = get(conceptId(q));
        m.answered++;
        if (item.selected !== q.correctChoiceId) m.misses++;
      }
    }
  for (const e of ward)
    if (e.evaluation) {
      const m = get(resolve(e));
      m.clinical += e.evaluation.score;
      m.cases++;
    }
  for (const l of logs) {
    const id = cardIds.get(l.cardId);
    if (id) {
      const m = get(id);
      m.reviews++;
      if (l.rating >= 3) m.recall++;
    }
  }
  return {
    map,
    resolve,
    get,
    weakness: (q: Question) => {
      const m = get(resolve(q));
      return (
        m.misses * 2 +
        (m.cases ? 1 - m.clinical / m.cases / 100 : 0) +
        (m.reviews ? 1 - m.recall / m.reviews : 0)
      );
    },
  };
}
export function wardCards(e: WardEncounter) {
  const g = e.evaluation;
  if (!g || !e.truth) return [];
  const prompt = e.truth.handoff || e.truth.chiefComplaint;
  const items = [
    ...(g.missedHistory || []).map((h) => ({
      front: prompt + " — What history about " + h.topic + " was missed?",
      back: h.answer,
      mechanismPearl: h.why,
    })),
    ...(g.missedExam || []).map((h) => ({
      front: prompt + " — Which " + h.system + " finding was missed?",
      back: h.finding,
      mechanismPearl: h.why,
    })),
  ];
  if (
    !g.diagnosisCorrect ||
    g.missedMustNotMiss.length ||
    g.safetyIssues.length
  )
    items.unshift({
      front:
        prompt + " — What diagnosis and safety concerns should you consider?",
      back: [e.truth.diagnosis, ...g.missedMustNotMiss, ...g.safetyIssues].join(
        " · ",
      ),
      mechanismPearl: g.debrief,
    });
  return items.slice(0, 4);
}
