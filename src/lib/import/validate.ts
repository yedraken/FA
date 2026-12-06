// Free, local "does this make sense as a question?" check for questions parsed from extracted text.
// Questions that fail are re-read from their page images with Vision; the rest are kept as-is.

import type { ParsedQuestion } from "./parseText";
import { isGluedToken } from "./cleanText";

export interface QuestionAudit {
  ok: boolean;
  problems: string[];
}

const JUNK_CHARS = /[|<>{}\\[\]=*§¥«»©®™~^`]/g;

function junkRatio(t: string): number {
  if (!t) return 0;
  return (t.match(JUNK_CHARS)?.length ?? 0) / t.length;
}

function gluedRatio(t: string): number {
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length < 8) return 0;
  return words.filter(isGluedToken).length / words.length;
}

export function auditQuestion(q: ParsedQuestion): QuestionAudit {
  const problems: string[] = [];
  const stem = q.stem.trim();
  const lead = q.leadIn.trim();
  const all = `${stem} ${lead}`;

  if (stem.length < 40 && !/\?/.test(lead)) problems.push("No real question stem.");
  if (!lead) problems.push("No lead-in question.");
  if (q.choices.length < 3) problems.push(`Only ${q.choices.length} answer option(s).`);
  const longOpt = q.choices.find((c) => c.text.length > 220);
  if (longOpt) problems.push(`Option ${longOpt.id} swallowed other text.`);
  if (q.choices.some((c) => !c.text.trim())) problems.push("An option is empty.");
  // A stem that is really explanation text (OCR of an explanation page with no question on it)
  if (/^\(?choices?\s+[A-J]\)?/i.test(stem) || /educational objective/i.test(stem)) problems.push("Stem looks like explanation text.");
  if (junkRatio(all) > 0.02) problems.push("Garbled characters in the stem.");
  if (gluedRatio(all) > 0.08) problems.push("Many words run together.");
  // The same sentence twice in the stem → a page printed more than once got merged
  const sentences = stem.split(/(?<=[.?!])\s+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length > 40);
  if (new Set(sentences).size < sentences.length) problems.push("Stem repeats itself (duplicate pages merged).");
  if (stem.length > 3500) problems.push("Stem is unusually long (several questions merged?).");
  return { ok: problems.length === 0, problems };
}

/** Pages that look like they hold a question (header or an option list) — used to spot questions the parser missed. */
export function looksLikeQuestionPage(text: string): boolean {
  if (/\bitem\s*\d{1,3}\s*of\s*\d{1,3}\b/i.test(text)) return true;
  const optionLines = text.split("\n").filter((l) => /^\s*\(?[A-F]\s*[.)]\s*\S/.test(l)).length;
  return optionLines >= 3 && /\?/.test(text);
}

/** Word-shingle similarity (0–1) — used to skip near-duplicate pages (the same item screenshotted while scrolling). */
export function pageSimilarity(a: string, b: string): number {
  const sh = (t: string) => {
    const w = t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((x) => x.length > 2);
    const s = new Set<string>();
    for (let i = 0; i + 2 < w.length; i++) s.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
    return s;
  };
  const A = sh(a);
  const B = sh(b);
  if (A.size < 10 || B.size < 10) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / Math.min(A.size, B.size);
}

/**
 * Pages whose text layer is a copy of other pages' text. Some PDF tools stamp ONE OCR text layer onto every page of
 * a screenshot PDF: the pictures differ, the text doesn't, and the text looks perfectly clean. Real question pages
 * never repeat the same ~1,000+ characters on 3 or more pages, so such pages must be read from their images.
 * Spacing is ignored (one engine glues words, the other doesn't).
 */
export function staleTextPages(pageTexts: { page: number; text: string }[], minRepeat = 3): number[] {
  const finger = (t: string) => t.toLowerCase().replace(/[^a-z]/g, "");
  const pages = pageTexts
    .map((p) => ({ page: p.page, fp: finger(p.text) }))
    .filter((p) => p.fp.length >= 300) // too little text to judge
    .map((p) => {
      // 8-letter pieces: insensitive to spacing, line order shifts and the odd misread character
      const grams = new Set<string>();
      for (let i = 0; i + 8 <= p.fp.length; i++) grams.add(p.fp.slice(i, i + 8));
      const sample: string[] = [];
      const step = Math.max(1, Math.floor((p.fp.length - 8) / 60));
      for (let i = 0; i + 8 <= p.fp.length && sample.length < 60; i += step) sample.push(p.fp.slice(i, i + 8));
      return { ...p, grams, sample };
    });
  const alike = (a: (typeof pages)[number], b: (typeof pages)[number]) => {
    if (Math.abs(a.fp.length - b.fp.length) > Math.max(a.fp.length, b.fp.length) * 0.15) return false;
    let hit = 0;
    for (const g of a.sample) if (b.grams.has(g)) hit++;
    return hit >= a.sample.length * 0.9;
  };
  const stale = new Set<number>();
  for (let i = 0; i < pages.length; i++) {
    if (stale.has(pages[i].page)) continue;
    const group = [pages[i]];
    for (let j = i + 1; j < pages.length; j++) if (alike(pages[i], pages[j])) group.push(pages[j]);
    if (group.length >= minRepeat) group.forEach((g) => stale.add(g.page));
  }
  return [...stale].sort((a, b) => a - b);
}
