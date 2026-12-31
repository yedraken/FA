// Saving an import outside React: drafts are grouped into blocks (one combined exam or blocks of N), each block is
// built and stored with its figures, then questions are optionally tagged and given explanations. The page passes
// the database and AI functions in and shows progress from the events, so the whole flow is unit-tested.

import type { Asset, Block, BlockSection, Explanation, ImportSourceKind, MediaItem, Question } from "../types";
import type { DraftQuestion, ImportMeta } from "../import/build";
import type { QuestionBlockWrite } from "../db/qbankDb";

export interface ImportGroup {
  title: string;
  drafts: DraftQuestion[];
  /** One timed exam made of several sections */
  multi: boolean;
}

/** Splits saved drafts into blocks: one combined multi-section exam, or blocks of `perSection` questions. */
export function groupDraftsIntoBlocks(drafts: DraftQuestion[], opts: { baseTitle: string; perSection: number; combine: boolean }): ImportGroup[] {
  const per = Math.max(1, Math.floor(opts.perSection) || 1);
  if (!drafts.length) return [];
  if (opts.combine && drafts.length > per) return [{ title: opts.baseTitle, drafts, multi: true }];
  const groups: ImportGroup[] = [];
  for (let i = 0; i < drafts.length; i += per)
    groups.push({ title: drafts.length > per ? `${opts.baseTitle} · Block ${i / per + 1}` : opts.baseTitle, drafts: drafts.slice(i, i + per), multi: false });
  return groups;
}

/** Timed for exam forms and combined exams, tutor for everything else. */
export function importModeFor(group: Pick<ImportGroup, "multi">, source: ImportSourceKind): "timed" | "tutor" {
  return group.multi || source.startsWith("nbme") || source === "free120" ? "timed" : "tutor";
}

export interface ImportSaveDeps {
  newBlockId: () => string;
  build: (drafts: DraftQuestion[], meta: ImportMeta, blockId: string) => { questions: Question[]; assets: Asset[]; mediaItems: MediaItem[] };
  sections: (questionIds: string[], perSection: number, minutes: number, maxSections: number) => BlockSection[];
  block: (meta: ImportMeta, title: string, questions: Question[], sections: BlockSection[] | undefined, blockId: string, breakMinutes?: number) => Block;
  /** Stores all blocks and their figures atomically; a failed save leaves nothing to duplicate on retry. */
  saveBlocks: (groups: QuestionBlockWrite[]) => Promise<unknown>;
  putQuestions: (questions: Question[]) => Promise<unknown>;
  putQuestion: (question: Question) => Promise<unknown>;
  /** Files the source PDF under "QBank" in the library */
  markPdf?: (docId: string) => Promise<unknown>;
  tag?: (questions: Question[], onProgress: (done: number) => void, onBatchFailure: () => void) => Promise<Question[]>;
  explain?: (question: Question) => Promise<{ explanation: Explanation; keyNote?: string }>;
}

export interface ImportSaveOptions {
  meta: ImportMeta;
  baseTitle: string;
  perSection: number;
  minutes: number;
  combine: boolean;
  /** Break between sections of a combined exam */
  breakMinutes?: number;
  pdfDocId?: string | null;
}

export interface ImportSaveEvents {
  /** Progress line for the page and the background job list */
  status: (message: string) => void;
  /** Blocks are stored (tagging and explanations may still follow) */
  saved?: (result: { blocks: { id: string; title: string }[]; reservoirCount: number }) => void;
}

export interface ImportSaveResult {
  blocks: { id: string; title: string }[];
  reservoirCount: number;
  questions: Question[];
  /** Explanations that failed (they can be written later from review) */
  explanationFailures: number;
  /** Some or all optional AI tags could not be generated or saved. */
  taggingIncomplete: boolean;
}

export async function saveImportedDrafts(drafts: DraftQuestion[], opts: ImportSaveOptions, deps: ImportSaveDeps, events: ImportSaveEvents): Promise<ImportSaveResult> {
  const groups = groupDraftsIntoBlocks(drafts, opts);
  const blocks: { id: string; title: string }[] = [];
  let questions: Question[] = [];
  let reservoirCount = 0;
  const writes: QuestionBlockWrite[] = [];
  events.status(`Saving ${drafts.length} question(s)…`);
  for (const g of groups) {
    const blockId = deps.newBlockId();
    const built = deps.build(g.drafts, opts.meta, blockId);
    const sections = deps.sections(
      built.questions.map((q) => q.id),
      opts.perSection,
      opts.minutes,
      g.multi ? Math.max(16, Math.ceil(built.questions.length / Math.max(1, opts.perSection))) : 1,
    );
    const b = deps.block(opts.meta, g.title, built.questions, sections, blockId, g.multi ? (opts.breakMinutes ?? 45) : undefined);
    b.settings = { ...b.settings, mode: importModeFor(g, opts.meta.source) };
    reservoirCount += built.mediaItems.length;
    writes.push({ block: b, ...built });
    blocks.push({ id: blockId, title: g.title });
    questions.push(...built.questions);
  }
  if (writes.length) await deps.saveBlocks(writes);
  if (opts.pdfDocId && deps.markPdf) await deps.markPdf(opts.pdfDocId).catch(() => undefined);
  events.saved?.({ blocks, reservoirCount });

  let taggingIncomplete = false;
  if (deps.tag && questions.length) {
    events.status(`Tagging systems & topics with AI (0/${questions.length})…`);
    try {
      const tagged = await deps.tag(
        questions,
        (n) => events.status(`Tagging systems & topics with AI (${n}/${questions.length})…`),
        () => { taggingIncomplete = true; },
      );
      await deps.putQuestions(tagged);
      questions = tagged;
    } catch {
      taggingIncomplete = true;
    }
  }
  let explanationFailures = 0;
  if (deps.explain) {
    for (let i = 0; i < questions.length; i++) {
      events.status(`Writing UWorld-style explanations (${i + 1}/${questions.length})…`);
      try {
        const { explanation, keyNote } = await deps.explain(questions[i]);
        const next: Question = { ...questions[i], explanation, explanationStatus: "generated", keyNote };
        await deps.putQuestion(next);
        questions[i] = next;
      } catch {
        explanationFailures++;
      }
    }
  }
  return { blocks, reservoirCount, questions, explanationFailures, taggingIncomplete };
}
