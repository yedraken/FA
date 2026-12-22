// The mistakes deck: every missed question becomes an FSRS card (browser only).

import { commitRecall,getAll, getOne, getQuestions, putMany, putOne } from "../db/qbankDb";
import type { Flashcard, Question, ReviewLog, SrsCard, SrsRating } from "../types";
import { isCorrect } from "../types";
import { uid } from "../util/id";
import { DEFAULT_SCHEDULER, FSRS6, newCard, review, type SchedulerOptions } from "./fsrs";

export async function addCard(questionId: string, origin: SrsCard["origin"], missedWith?: string): Promise<SrsCard> {
  const existing = await getOne("cards", `card_${questionId}`);
  if (existing) {
    // Missing it again re-surfaces a suspended card and makes it due now.
    if (origin === "incorrect" && (existing.suspended || existing.due > Date.now())) {
      const revived = { ...existing, suspended: false, due: Date.now(), missedWith: missedWith ?? existing.missedWith };
      await putOne("cards", revived);
      return revived;
    }
    return existing;
  }
  const card = newCard(questionId, origin, Date.now(), missedWith);
  await putOne("cards", card);
  return card;
}

/** Creates cards for any answered-incorrect item that has none (e.g. after a timed block ends). */
export async function syncMistakeCards(): Promise<number> {
  const [sessions, cards] = await Promise.all([getAll("sessions"), getAll("cards")]);
  const have = new Set(cards.filter((c) => !c.flashcardId).map((c) => c.questionId));
  const candidates: { qid: string; selected?: string }[] = [];
  for (const s of sessions) {
    for (const [qid, st] of Object.entries(s.items)) {
      if (!st.answeredAt || have.has(qid)) continue;
      candidates.push({ qid, selected: st.selected });
    }
  }
  if (!candidates.length) return 0;
  const qs = new Map((await getQuestions(candidates.map((c) => c.qid))).map((q) => [q.id, q]));
  const now = Date.now();
  const fresh: SrsCard[] = [];
  for (const c of candidates) {
    const q = qs.get(c.qid);
    if (!q || have.has(c.qid)) continue;
    if (isCorrect(q, { selected: c.selected, struck: [], flagged: false, highlights: {}, submitted: true, timeSpentMs: 0 })) continue;
    have.add(c.qid);
    fresh.push(newCard(c.qid, "incorrect", now, c.selected));
  }
  await putMany("cards", fresh);
  return fresh.length;
}

export async function recordReview(card: SrsCard, rating: SrsRating): Promise<SrsCard> {
  const {out,log}=graded(card,rating);
  await putOne("cards", out.card);
  await putOne("reviewLogs", log);
  return out.card;
}
function graded(card:SrsCard,rating:SrsRating){
  const now = Date.now();
  const out = review(card, rating, now, FSRS6, srsScheduler());
  const log: ReviewLog = {
    id: uid("rev"),
    cardId: card.id,
    questionId: card.questionId,
    rating,
    reviewedAt: now,
    elapsedDays: out.elapsedDays,
    scheduledDays: out.scheduledDays,
    stateBefore: card.state,
    retrievability: out.retrievability,
  };

 return {out,log}
}
export async function gradeRecall(task:import('../micro').Task,rating:SrsRating){
 const draft=task.draft
 if(!task.card&&!draft)throw Error("No recall item")
 const card=task.card??{...newCard(draft!.questionId||'','flashcard',Date.now()),id:'card_fc_'+draft!.id,flashcardId:draft!.id}
 const {out,log}=graded(card,rating)
 await commitRecall(task.card,draft,out.card,log)
 window.dispatchEvent(new Event("fa-qbank:deck-changed"))
}

export async function loadDeck(): Promise<{ cards: SrsCard[]; questions: Map<string, Question>; flashcards: Map<string, Flashcard> }> {
  const [all, fcs] = await Promise.all([getAll("cards"), getAll("flashcards")]);
  const qs = await getQuestions([...new Set(all.map((c) => c.questionId).filter(Boolean))]);
  const questions = new Map(qs.map((q) => [q.id, q]));
  const flashcards = new Map(fcs.map((f) => [f.id, f]));
  // Drop orphans (question or flashcard deleted).
  const cards = all.filter((c) => (c.flashcardId ? flashcards.has(c.flashcardId) : questions.has(c.questionId)));
  return { cards, questions, flashcards };
}

export function dueCards(cards: SrsCard[], now = Date.now()): SrsCard[] {
  return cards.filter((c) => !c.suspended && c.due <= now).sort((a, b) => a.due - b.due);
}

/** Only atomic flashcards that are due (excludes full missed MCQ stems so badge counts stay accurate). */
export function dueAtomicFlashcards(cards: SrsCard[], now = Date.now()): SrsCard[] {
  return cards.filter((c) => !!c.flashcardId && !c.suspended && c.due <= now).sort((a, b) => a.due - b.due);
}

export const LEECH_LAPSE_THRESHOLD = 4;

/** True when a card has been repeatedly lapsed and needs conceptual remediation rather than rote drilling. */
export function isLeech(card?: SrsCard | null): boolean {
  return !!card && (card.lapses ?? 0) >= LEECH_LAPSE_THRESHOLD;
}

export interface SrsDailyCaps {
  /** Maximum total reviews per day (0 = unlimited). */
  maxReviewsPerDay: number;
  /** Maximum new (unreviewed) cards introduced per day (0 = unlimited). */
  maxNewPerDay: number;
}

export const DEFAULT_SRS_DAILY_CAPS: SrsDailyCaps = {
  maxReviewsPerDay: 80,
  maxNewPerDay: 25,
};

const CAPS_KEY = "fa:srs:daily-caps";

export function loadSrsDailyCaps(): SrsDailyCaps {
  if (typeof window === "undefined") return DEFAULT_SRS_DAILY_CAPS;
  try {
    const raw = JSON.parse(window.localStorage.getItem(CAPS_KEY) || "null") as Partial<SrsDailyCaps> | null;
    if (!raw || typeof raw !== "object") return DEFAULT_SRS_DAILY_CAPS;
    const maxReviewsPerDay = Number.isFinite(raw.maxReviewsPerDay) && (raw.maxReviewsPerDay ?? 0) >= 0 ? Math.round(raw.maxReviewsPerDay!) : DEFAULT_SRS_DAILY_CAPS.maxReviewsPerDay;
    const maxNewPerDay = Number.isFinite(raw.maxNewPerDay) && (raw.maxNewPerDay ?? 0) >= 0 ? Math.round(raw.maxNewPerDay!) : DEFAULT_SRS_DAILY_CAPS.maxNewPerDay;
    return { maxReviewsPerDay, maxNewPerDay };
  } catch {
    return DEFAULT_SRS_DAILY_CAPS;
  }
}

export function saveSrsDailyCaps(caps: SrsDailyCaps): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CAPS_KEY, JSON.stringify(caps));
  } catch {
    /* ignore */
  }
}

/** How likely you want to be to remember a card when it comes back. Higher = shorter gaps and more reviews. */
export const RETENTION_CHOICES = [
  { value: 0.8, label: "80% · fewest reviews" },
  { value: 0.85, label: "85% · fewer reviews" },
  { value: 0.9, label: "90% · recommended" },
  { value: 0.93, label: "93% · exam in a few weeks" },
  { value: 0.95, label: "95% · most reviews" },
] as const;
const RETENTION_KEY = "fa:srs:retention";

export function loadRetention(): number {
  if (typeof window === "undefined") return DEFAULT_SCHEDULER.desiredRetention;
  try {
    const n = Number(window.localStorage.getItem(RETENTION_KEY));
    return n >= 0.7 && n <= 0.97 ? n : DEFAULT_SCHEDULER.desiredRetention;
  } catch {
    return DEFAULT_SCHEDULER.desiredRetention;
  }
}

export function saveRetention(value: number): void {
  try {
    window.localStorage.setItem(RETENTION_KEY, String(value));
  } catch {
    /* ignore */
  }
}

export const srsScheduler = (): SchedulerOptions => ({ ...DEFAULT_SCHEDULER, desiredRetention: loadRetention() });

/** Canonical sibling-burying group key for an atomic flashcard (same question or same parent source). */
export function siblingGroupKey(fc?: Flashcard | null): string {
  if (!fc) return "";
  return fc.questionId ? `q:${fc.questionId}` : fc.parentSourceId ? `p:${fc.parentSourceId}` : "";
}

/**
 * Applies shift-friendly FSRS guardrails to a sorted due queue:
 * 1. Sibling burying: holds back extra cards from the same questionId / parentSourceId so they don't cue each other
 *    (including siblings of cards already reviewed earlier today).
 * 2. Daily caps: limits new cards and total reviews per day so backlogs never snowball into burnout.
 */
export function applySrsGuardrails(
  due: SrsCard[],
  flashcards: Map<string, Flashcard>,
  opts: {
    reviewedToday?: number;
    newToday?: number;
    seenSiblingKeysToday?: ReadonlySet<string>;
    caps?: SrsDailyCaps;
    burySiblings?: boolean;
  } = {},
): { queue: SrsCard[]; buriedCount: number; cappedCount: number } {
  const caps = opts.caps ?? DEFAULT_SRS_DAILY_CAPS;
  const bury = opts.burySiblings !== false;
  let remReviews = caps.maxReviewsPerDay > 0 ? Math.max(0, caps.maxReviewsPerDay - (opts.reviewedToday ?? 0)) : Infinity;
  let remNew = caps.maxNewPerDay > 0 ? Math.max(0, caps.maxNewPerDay - (opts.newToday ?? 0)) : Infinity;

  const seenGroups = new Set<string>(opts.seenSiblingKeysToday ?? []);
  const queue: SrsCard[] = [];
  let buriedCount = 0;
  let cappedCount = 0;

  for (const card of due) {
    if (remReviews <= 0) {
      cappedCount++;
      continue;
    }
    const isNew = card.state === "new" || card.reps === 0;
    if (isNew && remNew <= 0) {
      cappedCount++;
      continue;
    }
    if (bury && card.flashcardId) {
      const siblingKey = siblingGroupKey(flashcards.get(card.flashcardId));
      if (siblingKey) {
        if (seenGroups.has(siblingKey)) {
          buriedCount++;
          continue;
        }
        seenGroups.add(siblingKey);
      }
    }
    queue.push(card);
    remReviews--;
    if (isNew) remNew--;
  }

  return { queue, buriedCount, cappedCount };
}
