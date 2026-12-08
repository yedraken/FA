// Notes, saved tutor insights and flashcards. Flashcards are reviewed in the same FSRS deck as missed questions.

import { deleteOne, getAll, getByIndex, getOne, putOne } from "./db/qbankDb";
import type { Flashcard, FlashcardDeck, FlashcardTier, Note, OrganSystem, PdfDoc, Question, SourceRef, SrsCard } from "./types";
import { uid } from "./util/id";
import { newCard } from "./srs/fsrs";
import { belongsToPdfDoc } from "./pdf/pdfIdentity";

export const NOTES_CHANGED_EVENT = "fa-qbank:notes-changed";
const changed = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
};

export function titleFrom(text: string, fallback = "Note"): string {
  const first = text.replace(/[*_`#>]/g, "").split(/\n|(?<=[.?!])\s/)[0]?.trim() ?? "";
  if (!first) return fallback;
  return first.length > 80 ? `${first.slice(0, 77)}…` : first;
}

export async function createNote(input: {
  text: string;
  title?: string;
  source: Note["source"];
  q?: Question;
  questionId?: string;
  system?: OrganSystem;
  topic?: string;
  sourceRef?: SourceRef;
  chapterTitle?: string;
  tags?: string[];
  starred?: boolean;
}): Promise<Note> {
  const now = Date.now();
  const cleanTags = input.tags?.map((t) => t.trim().toLowerCase()).filter(Boolean);
  const note: Note = {
    id: uid("note"),
    title: input.title?.trim() || titleFrom(input.text, input.topic ?? input.q?.sourceFact.title ?? "Note"),
    text: input.text.trim(),
    source: input.source,
    starred: input.starred ?? false,
    questionId: input.questionId ?? input.q?.id,
    system: input.system ?? input.q?.system,
    topic: input.topic ?? input.q?.sourceFact.title,
    ...(input.sourceRef ? { sourceRef: input.sourceRef } : {}),
    ...(input.chapterTitle?.trim() ? { chapterTitle: input.chapterTitle.trim() } : {}),
    ...(cleanTags?.length ? { tags: Array.from(new Set(cleanTags)) } : {}),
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

export async function notesForPdfDoc(docOrId: string | Pick<PdfDoc, "id" | "name" | "fingerprint">): Promise<Note[]> {
  const all = await getAll("notes");
  let target: Pick<PdfDoc, "id" | "name" | "fingerprint">;
  if (typeof docOrId === "string") {
    const stored = await getOne("pdfDocs", docOrId).catch(() => undefined);
    target = stored ? { id: stored.id, name: stored.name, fingerprint: stored.fingerprint } : { id: docOrId, name: "" };
  } else {
    target = docOrId;
  }
  return all
    .filter((n) => belongsToPdfDoc(n.sourceRef, target))
    .sort((a, b) => (a.sourceRef?.pdfPage ?? 0) - (b.sourceRef?.pdfPage ?? 0) || b.updatedAt - a.updatedAt);
}

export async function notesForPdfPage(
  docOrId: string | Pick<PdfDoc, "id" | "name" | "fingerprint">,
  pdfPage: number,
): Promise<Note[]> {
  const docNotes = await notesForPdfDoc(docOrId);
  return docNotes.filter((n) => n.sourceRef?.pdfPage === pdfPage);
}

export async function allNotes(): Promise<Note[]> {
  return (await getAll("notes")).sort((a, b) => Number(b.starred) - Number(a.starred) || b.updatedAt - a.updatedAt);
}

export interface DraftedCard {
  front: string;
  back: string;
  tier?: FlashcardTier;
  deck?: FlashcardDeck;
  context?: string;
}

/** Deterministic $0-API flashcard extractor from a question's objective, source fact, and missed distractor. */
export function quickDraftQuestionFlashcards(q: Question, missedChoiceId?: string, tiers?: FlashcardTier[]): DraftedCard[] {
  const want = new Set<FlashcardTier>(tiers?.length ? tiers : ["big_picture", "key_fact", "discriminator", "detail"]);
  const topic = q.explanation.faFactTag?.trim() || q.sourceFact.title || q.system;
  const correctChoice = q.choices.find((c) => c.id === q.correctChoiceId);
  const correctText =
    q.format === "arrow" && correctChoice?.cells?.length ? correctChoice.cells.join(" / ") : correctChoice?.text ?? q.correctChoiceId;

  const out: DraftedCard[] = [];
  const obj = q.explanation.educationalObjective?.trim();

  if (want.has("big_picture") && (obj || q.sourceFact.fact)) {
    out.push({
      tier: "big_picture",
      front: `Core principle — ${topic}: what overarching mechanism or management rule decides this case?`,
      back: obj || q.sourceFact.fact,
      context: `Big picture · ${q.system}`,
    });
  }

  if (want.has("discriminator")) {
    const wrongId =
      missedChoiceId && missedChoiceId !== q.correctChoiceId
        ? missedChoiceId
        : q.explanation.choiceBreakdown.find((b) => b.choiceId !== q.correctChoiceId)?.choiceId;
    const wrongChoice = wrongId ? q.choices.find((c) => c.id === wrongId) : undefined;
    const wrongText =
      q.format === "arrow" && wrongChoice?.cells?.length ? wrongChoice.cells.join(" / ") : wrongChoice?.text;
    const whyWrong = wrongId ? q.explanation.choiceBreakdown.find((b) => b.choiceId === wrongId)?.text : undefined;
    if (correctText && wrongText && wrongText !== correctText) {
      out.push({
        tier: "discriminator",
        front: `${topic}: what discriminates **${correctText}** from **${wrongText}**?`,
        back: whyWrong ? `**${correctText}** applies here. ${whyWrong}` : `Choose **${correctText}** rather than **${wrongText}**${obj ? ` — ${obj}` : "."}`,
        context:
          missedChoiceId && missedChoiceId !== q.correctChoiceId
            ? `Missed trap (you chose ${missedChoiceId})`
            : "Closest differential discriminator",
      });
    }
  }

  if (want.has("key_fact") && q.sourceFact.fact?.trim()) {
    out.push({
      tier: "key_fact",
      front: `Key takeaway (${q.sourceFact.title || topic}): what essential relationship must you recall?`,
      back: q.sourceFact.fact.trim(),
      context: q.explanation.faFactTag ? `Source tag: ${q.explanation.faFactTag}` : undefined,
    });
  }

  if (want.has("detail") && correctText) {
    const firstCompareRow = q.explanation.comparisonTable
      ?.split("\n")
      .map((r) => r.trim())
      .filter((r) => r.startsWith("|") && !/^[\s|:-]+$/.test(r))[2];
    const detailBack = firstCompareRow
      ? `**${correctText}** (${firstCompareRow.replace(/^\|+|\|+$/g, "").replace(/\s*\|\s*/g, " · ")})`
      : obj
        ? `**${correctText}** — ${obj}`
        : `**${correctText}**`;
    out.push({
      tier: "detail",
      front: `Fine detail (${topic}): ${q.leadIn || `what specific finding points to ${correctText}?`}`,
      back: detailBack,
      context: `${q.system}${q.yieldTag ? ` · ${q.yieldTag}` : ""}`,
    });
  }

  return out;
}

/** Saves flashcards and schedules each as a new FSRS card. */
export async function addFlashcards(
  cards: { front: string; back: string; tier?: FlashcardTier; deck?: FlashcardDeck; context?: string }[],
  from: { note?: Note; questionId?: string; topic?: string; system?: OrganSystem; sourceRef?: SourceRef; deck?: FlashcardDeck },
): Promise<Flashcard[]> {
  const now = Date.now();
  const out: Flashcard[] = [];
  for (const c of cards) {
    const deck = c.deck ?? from.deck;
    const fc: Flashcard = {
      id: uid("fc"),
      front: c.front.trim(),
      back: c.back.trim(),
      tier: c.tier ?? "key_fact",
      ...(deck ? { deck } : {}),
      ...(c.context?.trim() ? { context: c.context.trim() } : {}),
      ...(from.system ?? from.note?.system ? { system: from.system ?? from.note?.system } : {}),
      ...(from.sourceRef ? { sourceRef: from.sourceRef } : {}),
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
