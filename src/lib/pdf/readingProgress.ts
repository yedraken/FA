/**
 * Reading progress for a PDF: which pages you've read and which a page quiz has covered (stored on the document,
 * merged by union across devices), plus the pages behind questions you last got wrong ("pages to revisit").
 */
import type { PdfDoc, Question, Session } from "@/lib/types";

/** A page counts as read after you stay on it this long. */
export const READ_DWELL_MS = 15_000;
/** The page quiz suggests at most this many pages since your last quiz. */
export const MAX_SUGGESTED_QUIZ_PAGES = 12;

/** Sorted, de-duplicated union of page lists. */
export function unionPages(...lists: (readonly number[] | undefined)[]): number[] {
  const set = new Set<number>();
  for (const list of lists) for (const p of list ?? []) if (Number.isInteger(p) && p > 0) set.add(p);
  return [...set].sort((a, b) => a - b);
}

/** start..end inclusive. */
export function pageRange(start: number, end: number): number[] {
  const out: number[] = [];
  for (let p = Math.max(1, start); p <= end; p++) out.push(p);
  return out;
}

export function countInRange(set: ReadonlySet<number>, start: number, end: number): number {
  if (end - start > set.size) {
    let n = 0;
    for (const p of set) if (p >= start && p <= end) n++;
    return n;
  }
  let n = 0;
  for (let p = start; p <= end; p++) if (set.has(p)) n++;
  return n;
}

/**
 * The quiz range to suggest: the run of pages read since the last quiz that ends at the current page
 * (the current page is included even before it counts as read), capped at MAX_SUGGESTED_QUIZ_PAGES.
 */
export function suggestQuizRange(page: number, read: ReadonlySet<number>, quizzed: ReadonlySet<number>): { start: number; end: number } {
  let start = page;
  while (start - 1 >= 1 && read.has(start - 1) && !quizzed.has(start - 1) && page - (start - 1) < MAX_SUGGESTED_QUIZ_PAGES) start--;
  return { start, end: page };
}

/** The newer of two "start reading here" values (by readingStartAt). */
export function newerReadingStart(
  a: Pick<PdfDoc, "readingStart" | "readingStartAt">,
  b: Pick<PdfDoc, "readingStart" | "readingStartAt">,
): Pick<PdfDoc, "readingStart" | "readingStartAt"> {
  const ta = a.readingStartAt ?? 0;
  const tb = b.readingStartAt ?? 0;
  const w = tb > ta ? b : a;
  return w.readingStartAt ? { readingStart: w.readingStart ?? 0, readingStartAt: w.readingStartAt } : {};
}

/** Does a question's source point at this PDF? */
function refersTo(q: Question, doc: Pick<PdfDoc, "id" | "fingerprint" | "name">): boolean {
  const ref = q.sourceFact?.ref;
  if (!ref?.pdfPage) return false;
  return ref.docId === doc.id || (!!doc.fingerprint && ref.docFingerprint === doc.fingerprint) || (!ref.docId && ref.docName === doc.name);
}

/** Pages of this PDF behind questions whose latest answer was wrong, with how many such questions. */
export function weakPagesFor(doc: Pick<PdfDoc, "id" | "fingerprint" | "name">, questions: Question[], sessions: Session[]): Map<number, number> {
  const mine = new Map(questions.filter((q) => refersTo(q, doc)).map((q) => [q.id, q]));
  const latest = new Map<string, { at: number; correct: boolean }>();
  for (const s of sessions) {
    for (const [qid, st] of Object.entries(s.items)) {
      const q = mine.get(qid);
      if (!q || !st.answeredAt || !st.selected) continue;
      const prev = latest.get(qid);
      if (!prev || st.answeredAt > prev.at) latest.set(qid, { at: st.answeredAt, correct: st.selected === q.correctChoiceId });
    }
  }
  const weak = new Map<number, number>();
  for (const [qid, l] of latest) {
    if (l.correct) continue;
    const page = mine.get(qid)!.sourceFact.ref!.pdfPage!;
    weak.set(page, (weak.get(page) ?? 0) + 1);
  }
  return weak;
}

/** Fired after study progress that should sync soon is saved (quizzed pages, reading start, page tutor chat). */
export const STUDY_PROGRESS_CHANGED_EVENT = "fa-qbank:study-progress-changed";

export function notifyStudyProgressChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(STUDY_PROGRESS_CHANGED_EVENT));
}
