// Notes, saved tutor insights and flashcards. Flashcards are reviewed in the same FSRS deck as missed questions.

import { deleteOne, getAll, getByIndex, getOne, putOne } from "./db/qbankDb";
import type { Flashcard, FlashcardDeck, FlashcardTier, Note, OrganSystem, PdfDoc, Question, SourceRef, SrsCard } from "./types";
import { uid } from "./util/id";
import {getExam} from "./exam";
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
  diagram?: string;
  locate?:Flashcard['locate'];
  action?: "create" | "enrich_existing";
  targetCardId?: string | null;
  cardType?: import("./types").FlashcardType;
  front: string;
  back: string;
  mechanismPearl?: string;
  distractorContrast?: string;
  cognitiveLevel?: import("./types").FlashcardCognitiveLevel;
  tags?: string[];
  tier?: FlashcardTier;
  deck?: FlashcardDeck;
  context?: string;
}

export async function allFlashcards(): Promise<Flashcard[]> {
  return (await getAll("flashcards")).sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
}

function compactWords(text: string, maxWords: number): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length <= maxWords) return words.join(" ");
  return `${words.slice(0, maxWords).join(" ")}…`;
}

function stripContextLeakPhrases(text: string): string {
  return text
    .replace(/\b(?:this|the|that)\s+patient(?:'s)?\b/gi, "a patient")
    .replace(/\bwhich\s+of\s+the\s+following\b/gi, "what")
    .replace(/\b(?:this|the)\s+case\b/gi, "this presentation")
    .replace(/\s+/g, " ")
    .trim();
}

/** Deterministic $0-API medical flashcard extractor following single-decision, <30w front, 1-8w back & contrast rules. */
export function quickDraftQuestionFlashcards(q: Question, missedChoiceId?: string, tiers?: FlashcardTier[]): DraftedCard[] {
  const want = new Set<FlashcardTier>(tiers?.length ? tiers : ["big_picture", "key_fact", "discriminator", "detail"]);
  const topic = (q.explanation.faFactTag?.trim() || q.sourceFact.title || q.system).replace(/\s+/g, " ");
  const correctChoice = q.choices.find((c) => c.id === q.correctChoiceId);
  const correctText = (
    q.format === "arrow" && correctChoice?.cells?.length ? correctChoice.cells.join(" / ") : correctChoice?.text ?? q.correctChoiceId
  ).trim();

  const wrongId =
    missedChoiceId && missedChoiceId !== q.correctChoiceId
      ? missedChoiceId
      : q.explanation.choiceBreakdown.find((b) => b.choiceId !== q.correctChoiceId)?.choiceId;
  const wrongChoice = wrongId ? q.choices.find((c) => c.id === wrongId) : undefined;
  const wrongText = (
    q.format === "arrow" && wrongChoice?.cells?.length ? wrongChoice.cells.join(" / ") : wrongChoice?.text ?? ""
  ).trim();
  const whyWrong = wrongId ? q.explanation.choiceBreakdown.find((b) => b.choiceId === wrongId)?.text?.trim() : undefined;

  const obj = q.explanation.educationalObjective?.trim() || q.sourceFact.fact?.trim() || "";
  const mech = q.explanation.walkthrough?.replace(/[*_`#>]/g, "").trim() || obj;
  const contrastLine =
    wrongText && wrongText !== correctText
      ? whyWrong
        ? `Unlike ${wrongText}, ${correctText} fits here because ${whyWrong.replace(/^[A-Z]\.\s*/, "")}`
        : `Distinguish ${correctText} from ${wrongText} using the key clinical/lab discriminator in ${topic}.`
      : `Separate ${correctText} from look-alike ${q.system} mimics by confirming its defining mechanism.`;

  const baseTags = Array.from(new Set([q.system, q.yieldTag, ...(q.tags ?? [])].filter(Boolean))).slice(0, 4);
  const out: DraftedCard[] = [];

  // 1. Primary Q&A clinical decision card (concise <30w front + 1-8w back + pearl + contrast)
  if ((want.has("key_fact") || want.has("big_picture")) && correctText) {
    const cleanLead = stripContextLeakPhrases(q.leadIn || `what is the key finding or management for ${topic}?`);
    const cue = compactWords(stripContextLeakPhrases(q.sourceFact.fact || q.stem), 16);
    const front = compactWords(`${topic} (${cue}): ${cleanLead}`, 28);
    out.push({
      action: "create",
      targetCardId: null,
      cardType: "qa",
      front,
      back: compactWords(correctText, 8),
      mechanismPearl: compactWords(mech || obj || `${correctText} is the defining mechanism/answer for ${topic}.`, 38),
      distractorContrast: compactWords(contrastLine, 32),
      cognitiveLevel: q.exam === "step2ck" || q.exam === "msra_cps" ? "management" : "diagnosis",
      tags: baseTags,
      tier: "key_fact",
      context: compactWords(mech || obj, 28),
    });
  }

  // 2. Forced look-alike discriminator card (Q&A)
  if (want.has("discriminator") && correctText && wrongText && wrongText !== correctText) {
    const front = compactWords(`${topic}: which finding favors ${correctText} over ${wrongText}?`, 24);
    out.push({
      action: "create",
      targetCardId: null,
      cardType: "qa",
      front,
      back: compactWords(correctText, 8),
      mechanismPearl: compactWords(obj || mech || `${correctText} explains the defining clinical cue.`, 36),
      distractorContrast: compactWords(contrastLine, 34),
      cognitiveLevel: "differentiator",
      tags: baseTags,
      tier: "discriminator",
      context:
        missedChoiceId && missedChoiceId !== q.correctChoiceId
          ? `Missed trap (chose ${wrongText})`
          : `Contrast vs ${wrongText}`,
    });
  }

  // 3. Mechanism Cloze card (only if distinct from the Q&A answer)
  if (want.has("detail") && correctText && (q.sourceFact.fact?.trim() || obj)) {
    const factBase = stripContextLeakPhrases(q.sourceFact.fact?.trim() || obj);
    const hasMatch = factBase.toLowerCase().includes(correctText.toLowerCase());
    const clozeFront = hasMatch
      ? compactWords(
          factBase.replace(new RegExp(correctText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), `{{c1::${correctText}}}`),
          28,
        )
      : compactWords(`${topic}: the key mechanism/answer is {{c1::${compactWords(correctText, 6)}}}.`, 28);
    out.push({
      action: "create",
      targetCardId: null,
      cardType: "cloze",
      front: clozeFront,
      back: "",
      mechanismPearl: compactWords(mech || obj, 36),
      distractorContrast: compactWords(contrastLine, 32),
      cognitiveLevel: "mechanism",
      tags: baseTags,
      tier: "detail",
      context: `${q.system}${q.yieldTag ? ` · ${q.yieldTag}` : ""}`,
    });
  }

  return out.slice(0, 3);
}

/** Saves new flashcards or enriches existing matching cards in-place, scheduling new ones in FSRS. */
export async function addFlashcards(
  cards: DraftedCard[],
  from: {
    note?: Note;
    questionId?: string;
    topic?: string;
    system?: OrganSystem;
    sourceRef?: SourceRef;
    sourceType?: import("./types").FlashcardSourceType;
    parentSourceId?: string;
    deck?: FlashcardDeck;
  },
): Promise<Flashcard[]> {
  const now = Date.now();
  const out: Flashcard[] = [];
  const createdIds: string[] = [];

  const resolvedSourceType: import("./types").FlashcardSourceType =
    from.sourceType ??
    (from.note?.source === "tutor"
      ? "tutor"
      : from.note?.source === "pdf"
        ? "pdf"
        : from.note?.source === "ward"
          ? "ward"
          : from.note
            ? "note"
            : from.questionId
              ? "question"
              : from.sourceRef?.docId
                ? "pdf"
                : "note");

  const resolvedParentId =
    from.parentSourceId ?? from.questionId ?? from.note?.id ?? from.sourceRef?.docId ?? undefined;

  for (const c of cards) {
    const cleanFront = c.front.trim();
    const cleanBack = c.back.trim();
    const isCloze = c.cardType === "cloze" || /\{\{c\d+::[^}:]+(?:::[^}]+)?\}\}/.test(cleanFront);
    if (!cleanFront || (!isCloze && !cleanBack)) continue;

    // Enrich existing card in-place to prevent duplicate cards across repeated questions & Tutor Mode
    if (c.action === "enrich_existing" && c.targetCardId) {
      const existing = await getOne("flashcards", c.targetCardId);
      if (existing) {
        const mergedTags = Array.from(
          new Set([...(existing.tags ?? []), ...(c.tags ?? [])].map((t) => t.trim()).filter(Boolean)),
        );
        const nextPearl = c.mechanismPearl?.trim()
          ? existing.mechanismPearl && !existing.mechanismPearl.includes(c.mechanismPearl.trim())
            ? `${existing.mechanismPearl}\n${c.mechanismPearl.trim()}`.slice(0, 600)
            : c.mechanismPearl.trim()
          : existing.mechanismPearl;
        const nextContrast = c.distractorContrast?.trim() || existing.distractorContrast;
        const enriched: Flashcard = {
          ...existing,
          ...(nextPearl ? { mechanismPearl: nextPearl, context: nextPearl } : {}),
          ...(nextContrast ? { distractorContrast: nextContrast } : {}),
          ...(c.cognitiveLevel ? { cognitiveLevel: c.cognitiveLevel } : {}),
          ...(mergedTags.length ? { tags: mergedTags } : {}),
          ...(from.sourceRef && !existing.sourceRef ? { sourceRef: from.sourceRef } : {}),
          updatedAt: now,
        };
        await putOne("flashcards", enriched);
        out.push(enriched);
        continue;
      }
    }

    const deck = c.deck ?? from.deck;
    const cleanTags = c.tags?.map((t) => t.trim()).filter(Boolean);
    const pearl = c.mechanismPearl?.trim() || c.context?.trim();
    const contrast = c.distractorContrast?.trim();
    const fc: Flashcard = {
      id: uid("fc"),
      front: cleanFront,
      exam:getExam(),
      diagram:c.diagram,locate:c.locate,
      back: isCloze ? cleanBack : cleanBack,
      cardType: isCloze ? "cloze" : "qa",
      ...(pearl ? { mechanismPearl: pearl, context: pearl } : {}),
      ...(contrast ? { distractorContrast: contrast } : {}),
      ...(c.cognitiveLevel ? { cognitiveLevel: c.cognitiveLevel } : {}),
      ...(cleanTags?.length ? { tags: Array.from(new Set(cleanTags)) } : {}),
      sourceType: resolvedSourceType,
      ...(resolvedParentId ? { parentSourceId: resolvedParentId } : {}),
      tier: c.tier ?? "key_fact",
      ...(deck ? { deck } : {}),
      ...(from.system ?? from.note?.system ? { system: from.system ?? from.note?.system } : {}),
      ...(from.sourceRef ? { sourceRef: from.sourceRef } : {}),
      noteId: from.note?.id,
      questionId: from.questionId ?? from.note?.questionId,
      topic: from.topic ?? from.note?.topic,
      createdAt: now,
      updatedAt: now,
    };
    await putOne("flashcards", fc);
    const card: SrsCard = { ...newCard(fc.questionId ?? "", "flashcard", now), id: `card_fc_${fc.id}`, flashcardId: fc.id };
    await putOne("cards", card);
    out.push(fc);
    createdIds.push(fc.id);
  }

  if (from.note && createdIds.length) {
    const fresh = await getOne("notes", from.note.id);
    if (fresh) {
      await putOne("notes", {
        ...fresh,
        flashcardIds: Array.from(new Set([...fresh.flashcardIds, ...createdIds])),
        updatedAt: now,
      });
    }
  }
  changed();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("fa-qbank:deck-changed"));
  return out;
}

export async function updateFlashcard(fc: Flashcard, patch: Partial<Flashcard>): Promise<Flashcard> {
  const next = { ...fc, ...patch, updatedAt: Date.now() };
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
