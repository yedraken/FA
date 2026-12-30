import type { Question, Session, ReviewLog, SrsCard, Flashcard, Note, MediaItem } from "./types";
import type { WardEncounter } from "./ward/types";
import { expandConcepts } from "./media/semantic";

type Resource = Question | Flashcard | Note | MediaItem | WardEncounter;

/** Maps free-text medical topics/synonyms (e.g. "CHF", "HFrEF", "Heart failure") onto a single canonical ID. */
export function canonicalTopicId(rawTopic: string): string {
  const known = topicIds.get(rawTopic);
  if (known !== undefined) return known;
  const id = resolveTopicId(rawTopic);
  // The same few hundred topics are looked up for every question on every page, and each lookup is slow.
  if (topicIds.size >= 5000) topicIds.clear();
  topicIds.set(rawTopic, id);
  return id;
}
const topicIds = new Map<string, string>();
function resolveTopicId(rawTopic: string): string {
  const cleaned = rawTopic.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  const matched = expandConcepts(cleaned);
  if (matched.size === 1) {
    const [only] = matched;
    return "concept:" + only;
  }
  return "topic:" + cleaned.toLowerCase();
}

export function conceptId(r: Resource): string {
  if (r.conceptId) {
    // Heal legacy First Aid reading-quiz IDs ("fa|edition|page|title") so they join the unified concept graph
    if (r.conceptId.startsWith("fa|")) {
      const legacyTitle = r.conceptId.split("|").slice(3).join("|").trim();
      if (legacyTitle) return canonicalTopicId(legacyTitle);
    }
    // Canonicalize legacy exact-match "topic:..." IDs so synonyms unify without requiring DB migration
    if (r.conceptId.startsWith("topic:")) {
      const raw = r.conceptId.slice(6).trim();
      if (raw) return canonicalTopicId(raw);
    }
    return r.conceptId;
  }
  const topic =
    "sourceFact" in r
      ? (r.origin === "imported" && r.explanation.faFactTag) || r.sourceFact.title || r.explanation.faFactTag
      : ("topic" in r && r.topic) || ("title" in r && r.title) || "";
  const canonical = canonicalTopicId(topic || "");
  return canonical || "id:" + r.id;
}
export function linked<T>(store: string, v: T): T {
  if (!["questions", "notes", "wardEncounters", "flashcards", "media"].includes(store)) return v;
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
    ("questionId" in r && r.questionId && ids.get(r.questionId)) || conceptId(r);
  const fc = new Map(fcs.map((f) => [f.id, resolve(f)]));
  const cardIds = new Map(
    cards.map((c) => [c.id, c.flashcardId ? fc.get(c.flashcardId) : ids.get(c.questionId)]),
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
  const tallyItems = (items: Session["items"], forceSubmitted: boolean) => {
    for (const [id, item] of Object.entries(items)) {
      const q = byId.get(id);
      if (q && item.selected && (item.submitted || forceSubmitted)) {
        const m = get(conceptId(q));
        m.answered++;
        const key = item.keySnapshot || q.correctChoiceId;
        if (item.selected !== key) m.misses++;
      }
    }
  };
  for (const s of sessions) {
    for (const hist of s.attemptHistory ?? []) tallyItems(hist.items, hist.status === "completed");
    tallyItems(s.items, s.status === "completed");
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
  const g = e.evaluation,
    t = e.truth;
  if (!g || !t) return [];
  if(Array.isArray(g.takeaways)) return g.takeaways.map(({front,back,mechanismPearl})=>({front,back,mechanismPearl}));
  const cards: { front: string; back: string; mechanismPearl?: string }[] = [];
  const clean = (v: string) =>
    v
      .replace(/[*_\x60#]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const short = (v: string, n: number) => clean(v).split(" ").length <= n && v.length < 260;
  const topic = short(t.chiefComplaint || "", 8) && t.chiefComplaint ? t.chiefComplaint : t.diagnosis;
  function add(front: string, back: string) {
    front = clean(front);
    back = clean(back);
    if (
      !front ||
      !back ||
      !short(front, 26) ||
      !short(back, 24) ||
      cards.some((c) => c.front === front || c.back === back) ||
      front.toLowerCase().includes(back.toLowerCase())
    )
      return;
    cards.push({ front, back });
  }
  if (g.diagnosisCorrect === false && t.diagnosis) {
    const clue = [t.chiefComplaint, t.handoff, e.topic]
      .map((value) => clean(value || "").split(/[.!?]\s/)[0].split(" ").slice(0, 16).join(" "))
      .find((value) => value && !value.toLowerCase().includes(t.diagnosis.toLowerCase()));
    if (clue) add("Ward case — " + clue + " — what was the diagnosis?", t.diagnosis);
  }
  for (const h of g.missedHistory ?? []) {
    const why = clean(h.why || "").replace(/^(excludes?|rules? out)\s+/i, "To assess for ");
    if (why && why !== h.answer) add("In " + topic + ", why ask about " + h.topic + "?", why);
  }
  for (const h of g.missedExam ?? [])
    if (h.why && h.finding) add("In " + topic + ", what is the significance of " + h.finding + "?", h.why);
  for (const node of t.clock ?? [])
    if (node.ifMissed?.event && node.expectedActions?.length === 1)
      add(
        "In " + t.diagnosis + ", what complication could follow a delay in " + node.expectedActions[0] + "?",
        node.ifMissed.event,
      );
  return cards.slice(0, 5);
}
