// Notes, saved tutor insights and flashcards. Flashcards are reviewed in the same FSRS deck as missed questions.

import { deleteOne, getAll, getByIndex, getOne, putOne } from "./db/qbankDb";
import { conceptId } from "./conceptStore";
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

/** Returns notes tied directly to a question PLUS notes from PDFs, Ward, and other items on the same canonical concept. */
export async function notesForConcept(q: Question): Promise<{ direct: Note[]; related: Note[] }> {
  const [direct, all] = await Promise.all([notesForQuestion(q.id), getAll("notes")]);
  const directIds = new Set(direct.map((n) => n.id));
  const targetCid = conceptId(q);
  const related = all
    .filter((n) => !directIds.has(n.id) && conceptId(n) === targetCid)
    .sort((a, b) => Number(b.starred) - Number(a.starred) || b.updatedAt - a.updatedAt);
  return { direct, related };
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

export function quickDraftQuestionFlashcards(q: Question, missedChoiceId?: string, tiers?: FlashcardTier[]): DraftedCard[] {
  const want = new Set<FlashcardTier>(tiers?.length ? tiers : ["big_picture", "key_fact", "discriminator", "detail"]);
  const topic = (q.explanation.faFactTag?.trim() || q.sourceFact.title || q.system).replace(/\s+/g, " ");
  const correctChoice = q.choices.find((c) => c.id === q.correctChoiceId);
  const correctText = (
    q.format === "arrow" && correctChoice?.cells?.length ? correctChoice.cells.join(" / ") : correctChoice?.text ?? q.correctChoiceId
  ).trim();

  const words=(s:string)=>s.trim().split(/\s+/).length
  const sentences=(s="")=>s.replace(/[*_\x60#]/g,"").replace(/\(Choice [A-J]\)\s*/gi,"").replace(/^Correct\s*[:—-]\s*/i,"").split(/(?<=[.!?])\s+|\n+/).map(t=>t.trim()).filter(t=>t && !/\b(this patient|this case|the vignette|the following|choice [a-j])\b/i.test(t))
  const choice=(id?:string)=>q.explanation.choiceBreakdown?.find(b=>b.choiceId===id)?.text
  const wrong=q.choices.find(c=>c.id===missedChoiceId && c.id!==q.correctChoiceId)
  const objective=sentences(q.explanation.educationalObjective)
  const facts=[...objective,...sentences(q.sourceFact.fact),...sentences(choice(q.correctChoiceId)),...sentences(q.explanation.walkthrough)]
  const why=sentences(choice(wrong?.id)).find(x=>words(x)<=32)
  const contrast=wrong?.text && why ? wrong.text+" — "+why:""
  const out:DraftedCard[]=[]
  const seen=new Set<string>()
  function add(tier:FlashcardTier,statement:string,answer:string,whyItMatters:string){
    if(!answer||words(answer)>8||words(statement)>=30||!whyItMatters||seen.has(answer.toLowerCase()))return
    const idx=statement.toLowerCase().indexOf(answer.toLowerCase())
    if(idx<0)return
    const before=statement.slice(0,idx),after=statement.slice(idx+answer.length)
    if(words(before+" "+after)<4 || (before+after).toLowerCase().includes(answer.toLowerCase()))return
    const front=before+"{{c1::"+statement.slice(idx,idx+answer.length)+"}}"+after
    out.push({action:"create",targetCardId:null,cardType:"cloze",front,back:"",tier,mechanismPearl:whyItMatters,distractorContrast:contrast,cognitiveLevel:tier==="discriminator"?"differentiator":"mechanism",context:wrong?"Missed trap · "+wrong.text:topic,tags:[q.system,...(q.tags??[])].slice(0,4)})
    seen.add(answer.toLowerCase())
  }
  const pearl=(s:string)=>facts.find(x=>x!==s && words(x)>=5 && words(x)<=38)??""
  if(want.has("key_fact")||want.has("big_picture")){
    for(const fact of facts){
      const subject=fact.match(/^(.{3,70}?) (?:reduces|causes|presents|increases|inhibits|is characterized|acts|leads|produces|prevents|blocks|binds)\b/i)?.[1]
      const target=correctText && fact.toLowerCase().includes(correctText.toLowerCase())?correctText:subject
      if(target && !/^(it|its|this|a |the patient|they|these)\b/i.test(target))add("key_fact",fact,target,pearl(fact))
      if(out.length)break
    }
  }
  if(want.has("discriminator") && why && wrong?.text && contrast){
    const statement=why.toLowerCase().includes(wrong.text.toLowerCase())?why:wrong.text+" — "+why
    const examples=why.match(/^([^()]+) \([^)]+\)/)?.[1]
    const contrastCue=why.split(/, so |, whereas /)[0]
    if(examples && contrastCue.includes(examples) && words(contrastCue)<30)add("discriminator",contrastCue,examples,pearl(why))
    else add("discriminator",statement,wrong.text,pearl(why))
  }
  if(want.has("detail")){
    for(const fact of facts){
      const effect=fact.match(/\b(?:causes?|leads? to|results? in|inhibits?|presents? with|blocks?|produces?|is associated with) ([^.;,]+)/i)?.[1]
      if(!effect)continue
      const statement=/^(its|it|this drug)\b/i.test(fact)? topic+" — "+fact:fact
      const count=out.length
      add("detail",statement,effect,pearl(fact))
      if(out.length>count)break
    }
  }
  return out
}

/** Saves new flashcards or enriches existing matching cards in-place, scheduling new ones in FSRS. */
export async function addFlashcards(
  cards: DraftedCard[],
  from: {
    note?: Note;
    questionId?: string;
    topic?: string;
    system?: OrganSystem;
    exam?: import("./types").Exam;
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
        // Nudge FSRS due date closer if this enriched card wasn't scheduled for > 2 days so the new contrast is reviewed
        const srs = await getOne("cards", `card_fc_${existing.id}`);
        if (srs && (srs.suspended || srs.due > now + 2 * 86400000)) {
          await putOne("cards", { ...srs, suspended: false, due: now });
        }
        out.push(enriched);
        createdIds.push(existing.id);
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
      exam: from.exam ?? getExam(),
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
