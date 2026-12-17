// The mistakes deck: every missed question becomes an FSRS card (browser only).

import { commitRecall,getAll, getOne, getQuestions, putMany, putOne } from "../db/qbankDb";
import type { Flashcard, Question, ReviewLog, SrsCard, SrsRating } from "../types";
import { isCorrect } from "../types";
import { uid } from "../util/id";
import { newCard, review } from "./fsrs";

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
  const out = review(card, rating, now);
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
