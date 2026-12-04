// Notes, saved tutor insights and flashcards. Flashcards are reviewed in the same FSRS deck as missed questions.

import { deleteOne, getAll, getByIndex, getOne, putOne } from "./db/qbankDb";
import type { Flashcard, Note, Question, SrsCard } from "./types";
import { uid } from "./util/id";
import { newCard } from "./srs/fsrs";

export const NOTES_CHANGED_EVENT = "fa-qbank:notes-changed";
const changed = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
};

export function titleFrom(text: string, fallback = "Note"): string {
  const first = text.replace(/[*_`#>]/g, "").split(/\n|(?<=[.?!])\s/)[0]?.trim() ?? "";
  if (!first) return fallback;
  return first.length > 80 ? `${first.slice(0, 77)}…` : first;
}

export async function createNote(input: { text: string; title?: string; source: Note["source"]; q?: Question; starred?: boolean }): Promise<Note> {
  const now = Date.now();
  const note: Note = {
    id: uid("note"),
    title: input.title?.trim() || titleFrom(input.text, input.q?.sourceFact.title ?? "Note"),
    text: input.text.trim(),
    source: input.source,
    starred: input.starred ?? false,
    questionId: input.q?.id,
    system: input.q?.system,
    topic: input.q?.sourceFact.title,
    createdAt: now,
    updatedAt: now,
    flashcardIds: [],
  };
  await putOne("notes", note);
  changed();
  return note;
}

export async function updateNote(note: Note, patch: Partial<Note>): Promise<Note> {
  const next = { ...note, ...patch, updatedAt: Date.now() };
  await putOne("notes", next);
  changed();
  return next;
}

export async function deleteNote(id: string): Promise<void> {
  await deleteOne("notes", id);
  changed();
}

export async function notesForQuestion(questionId: string): Promise<Note[]> {
  return (await getByIndex("notes", "questionId", questionId)).sort((a, b) => b.createdAt - a.createdAt);
}

export async function allNotes(): Promise<Note[]> {
  return (await getAll("notes")).sort((a, b) => Number(b.starred) - Number(a.starred) || b.updatedAt - a.updatedAt);
}

/** Saves flashcards and schedules each as a new FSRS card. */
export async function addFlashcards(cards: { front: string; back: string }[], from: { note?: Note; questionId?: string; topic?: string }): Promise<Flashcard[]> {
  const now = Date.now();
  const out: Flashcard[] = [];
  for (const c of cards) {
    const fc: Flashcard = {
      id: uid("fc"),
      front: c.front.trim(),
      back: c.back.trim(),
      noteId: from.note?.id,
      questionId: from.questionId ?? from.note?.questionId,
      topic: from.topic ?? from.note?.topic,
      createdAt: now,
    };
    await putOne("flashcards", fc);
    const card: SrsCard = { ...newCard(fc.questionId ?? "", "flashcard", now), id: `card_fc_${fc.id}`, flashcardId: fc.id };
    await putOne("cards", card);
    out.push(fc);
  }
  if (from.note) {
    const fresh = await getOne("notes", from.note.id);
    if (fresh) await putOne("notes", { ...fresh, flashcardIds: [...fresh.flashcardIds, ...out.map((f) => f.id)], updatedAt: now });
  }
  changed();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("fa-qbank:deck-changed"));
  return out;
}

export async function updateFlashcard(fc: Flashcard, patch: Partial<Flashcard>): Promise<Flashcard> {
  const next = { ...fc, ...patch };
  await putOne("flashcards", next);
  changed();
  return next;
}

export async function deleteFlashcard(fc: Flashcard): Promise<void> {
  await deleteOne("flashcards", fc.id);
  await deleteOne("cards", `card_fc_${fc.id}`);
  if (fc.noteId) {
    const n = await getOne("notes", fc.noteId);
    if (n) await putOne("notes", { ...n, flashcardIds: n.flashcardIds.filter((x) => x !== fc.id) });
  }
  changed();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("fa-qbank:deck-changed"));
}
