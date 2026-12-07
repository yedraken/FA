// Automatic Chapter / Subchapter / Topic Outline indexing for PDFs ($0 API cost).
// Layer 1: Embedded PDF Bookmark / TOC tree via pdf.js `getOutline()`.
// Layer 2: Smart heading & topic inference from indexed page text (with running-header filtering)
//          for PDFs that lack embedded bookmarks.

import type { PDFDocumentProxy } from "pdfjs-dist";
import { putOne } from "../db/qbankDb";
import type { PdfDoc, PdfOutlineNode, PdfPageText } from "../types";

interface RawOutlineEntry {
  title: string;
  level: 1 | 2 | 3;
  startPage: number;
  source: "bookmark" | "inferred";
}

function cleanHeading(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\.{3,}\s*\d+$/, "") // strip trailing TOC dots + page numbers
    .trim()
    .slice(0, 110);
}

/** Computes inclusive `endPage` bounds for a flat ordered outline list based on hierarchy levels. */
export function assignOutlineRanges(entries: RawOutlineEntry[], pageCount: number): PdfOutlineNode[] {
  const maxP = Math.max(1, pageCount);
  const valid = entries
    .map((e) => ({
      ...e,
      title: cleanHeading(e.title),
      startPage: Math.max(1, Math.min(maxP, Math.round(e.startPage))),
    }))
    .filter((e) => e.title.length >= 2);

  // Deduplicate exact same (title, startPage)
  const deduped: RawOutlineEntry[] = [];
  const seen = new Set<string>();
  for (const e of valid) {
    const k = `${e.startPage}|${e.title.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(e);
  }

  return deduped.map((e, i) => {
    let endPage = maxP;
    for (let j = i + 1; j < deduped.length; j++) {
      if (deduped[j].level <= e.level) {
        // Section ends on the page before the next peer/parent section starts (or same page if sharing a page)
        endPage = Math.max(e.startPage, deduped[j].startPage > e.startPage ? deduped[j].startPage - 1 : e.startPage);
        break;
      }
    }
    return {
      id: `sec_${i}_${e.startPage}`,
      title: e.title,
      level: e.level,
      startPage: e.startPage,
      endPage,
      source: e.source,
    };
  });
}

type PdfJsOutlineItem = {
  title?: string;
  dest?: string | unknown[] | null;
  items?: PdfJsOutlineItem[];
};

async function resolveDestPage(pdf: PDFDocumentProxy, dest: string | unknown[] | null | undefined): Promise<number | null> {
  if (!dest) return null;
  try {
    const resolved = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || !resolved.length) return null;
    const ref = resolved[0];
    if (typeof ref === "number" && Number.isFinite(ref)) return ref + 1;
    if (ref && typeof ref === "object") {
      const idx = await pdf.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
      return idx + 1;
    }
  } catch {
    /* ignore broken bookmark destinations */
  }
  return null;
}

/** Layer 1: Extracts embedded PDF bookmarks / TOC up to 3 levels deep. */
export async function extractPdfBookmarkOutline(pdf: PDFDocumentProxy): Promise<PdfOutlineNode[]> {
  try {
    const raw = (await pdf.getOutline()) as PdfJsOutlineItem[] | null;
    if (!Array.isArray(raw) || !raw.length) return [];

    const flat: RawOutlineEntry[] = [];
    const walk = async (items: PdfJsOutlineItem[], depth: number) => {
      const level = (Math.min(3, Math.max(1, depth)) as 1 | 2 | 3);
      for (const item of items) {
        if (flat.length >= 600) return;
        const title = cleanHeading(item.title ?? "");
        const p = await resolveDestPage(pdf, item.dest);
        if (title && p && p >= 1 && p <= pdf.numPages) {
          flat.push({ title, level, startPage: p, source: "bookmark" });
        }
        if (Array.isArray(item.items) && item.items.length && depth < 3) {
          await walk(item.items, depth + 1);
        }
      }
    };

    await walk(raw, 1);
    return assignOutlineRanges(flat, pdf.numPages);
  } catch {
    return [];
  }
}

const CHAPTER_PREFIX_RE = /^(?:chapter|section|unit|part|module)\s+[0-9ivxlcdm]+[\s.:–-]/i;
const NUMBERED_SUB_RE = /^\d{1,2}\.\d{1,2}(?:\.\d{1,2})?\s+[A-Z]/;
const NUMBERED_CHAP_RE = /^\d{1,2}[.)]\s+[A-Z][A-Za-z]/;
const NOISE_LINE_RE = /^(?:page\s+\d+|\d+\s*$|table\s+\d+|figure\s+\d+|fig\.\s*\d+|copyright|all rights reserved|www\.|https?:|isbn)/i;
const MEDICAL_CHAPTER_WORDS =
  /\b(cardiovascular|cardiology|respiratory|pulmonary|renal|nephrology|urology|gastrointestinal|gastroenterology|endocrine|endocrinology|neurology|psychiatry|haematology|hematology|oncology|immunology|microbiology|pharmacology|pathology|biochemistry|musculoskeletal|dermatology|reproductive|obstetrics|gynaecology|gynecology|paediatrics|pediatrics|ophthalmology|ent|otolaryngology|infectious|genetics|biostatistics|ethics|emergency)\b/i;

/**
 * Layer 2 (Pure, testable, $0 API): Infers a Chapter → Subchapter/Topic outline from indexed page text
 * for PDFs that lack embedded bookmarks. Filters out repeating running headers/footers automatically.
 */
export function inferOutlineFromPageTexts(pages: readonly PdfPageText[], pageCount: number): PdfOutlineNode[] {
  if (!pages.length) return [];

  // Count how many pages contain each normalized first/second line so repeating running headers are ignored
  const lineFreq = new Map<string, number>();
  const pageTopLines = pages.map((p) => {
    const lines = p.text
      .split("\n")
      .map((l) => l.replace(/^\|\s*|\s*\|$/g, "").trim())
      .filter((l) => l.length >= 3 && l.length <= 105 && !NOISE_LINE_RE.test(l));
    const top = lines.slice(0, 6);
    const seenOnPage = new Set<string>();
    for (const l of top) {
      const k = l.toLowerCase().replace(/\d+/g, "#");
      if (!seenOnPage.has(k)) {
        seenOnPage.add(k);
        lineFreq.set(k, (lineFreq.get(k) ?? 0) + 1);
      }
    }
    return { page: p.page, top };
  });

  const repeatCutoff = Math.max(3, Math.floor(pages.length * 0.18));
  const raw: RawOutlineEntry[] = [];

  for (const { page, top } of pageTopLines) {
    let addedOnPage = 0;
    for (let idx = 0; idx < top.length && addedOnPage < 2; idx++) {
      const line = top[idx];
      if (line.includes("|")) continue; // skip table rows
      const normKey = line.toLowerCase().replace(/\d+/g, "#");
      if ((lineFreq.get(normKey) ?? 0) >= repeatCutoff) continue; // skip running header
      if (/[.;!?]$/.test(line) && !CHAPTER_PREFIX_RE.test(line)) continue; // skip prose sentences
      const words = line.split(/\s+/);
      if (words.length > 12) continue;

      const letters = line.replace(/[^A-Za-z]/g, "");
      const upperRatio = letters.length ? line.replace(/[^A-Z]/g, "").length / letters.length : 0;

      if (CHAPTER_PREFIX_RE.test(line) || (idx <= 1 && upperRatio >= 0.78 && letters.length >= 5 && words.length <= 7)) {
        raw.push({ title: line, level: 1, startPage: page, source: "inferred" });
        addedOnPage++;
      } else if (NUMBERED_SUB_RE.test(line)) {
        raw.push({ title: line, level: 2, startPage: page, source: "inferred" });
        addedOnPage++;
      } else if (NUMBERED_CHAP_RE.test(line) && idx <= 2) {
        raw.push({ title: line, level: 1, startPage: page, source: "inferred" });
        addedOnPage++;
      } else if (idx === 0 && MEDICAL_CHAPTER_WORDS.test(line) && words.length <= 8 && /^[A-Z]/.test(line)) {
        raw.push({ title: line, level: words.length <= 3 ? 1 : 2, startPage: page, source: "inferred" });
        addedOnPage++;
      } else if (idx <= 1 && words.length >= 2 && words.length <= 7 && /^[A-Z][A-Za-z0-9'()/-]+(?:\s+(?:[A-Z][A-Za-z0-9'()/-]*|of|and|in|the|for|to|with|vs\.?|&|-))+$/u.test(line)) {
        // Title-Case standalone topic heading at top of page (e.g. "Nephrotic Syndrome", "Atrial Fibrillation")
        raw.push({ title: line, level: 2, startPage: page, source: "inferred" });
        addedOnPage++;
      }
    }
  }

  return assignOutlineRanges(raw.slice(0, 400), pageCount);
}

/** Finds the active chapter & subchapter breadcrumb for any given 1-based PDF page. */
export function findSectionForPage(
  outline: readonly PdfOutlineNode[] | undefined,
  page: number,
): { chapter?: PdfOutlineNode; subchapter?: PdfOutlineNode; breadcrumb: string } {
  if (!outline?.length) return { breadcrumb: "" };
  let chapter: PdfOutlineNode | undefined;
  let subchapter: PdfOutlineNode | undefined;
  for (const node of outline) {
    if (page >= node.startPage && page <= node.endPage) {
      if (node.level === 1) chapter = node;
      else subchapter = node;
    }
  }
  const parts = [chapter?.title, subchapter && subchapter.title !== chapter?.title ? subchapter.title : undefined].filter(Boolean);
  return { chapter, subchapter, breadcrumb: parts.join(" › ") };
}

/** Ranks chapters, subchapters, and topics matching a user topic query. */
export function searchPdfOutline(outline: readonly PdfOutlineNode[] | undefined, query: string): PdfOutlineNode[] {
  if (!outline?.length) return [];
  const q = query.trim().toLowerCase();
  if (!q) return [...outline];
  const terms = q.split(/\s+/).filter((t) => t.length >= 2);
  if (!terms.length) return [...outline];

  return outline
    .map((node) => {
      const lower = node.title.toLowerCase();
      let score = lower.includes(q) ? 10 : 0;
      let matched = 0;
      for (const t of terms) {
        if (lower.includes(t)) {
          matched++;
          score += 3;
        }
      }
      if (matched < (terms.length <= 2 ? terms.length : Math.ceil(terms.length * 0.6))) return null;
      return { node, score };
    })
    .filter((x): x is { node: PdfOutlineNode; score: number } => !!x)
    .sort((a, b) => b.score - a.score || a.node.startPage - b.node.startPage)
    .map((x) => x.node);
}

/** Ensures a PDF doc has a saved chapter/topic outline (bookmarks first, inferred headings fallback). */
export async function ensurePdfOutline(
  doc: PdfDoc,
  pdf: PDFDocumentProxy,
  pages: readonly PdfPageText[],
): Promise<PdfOutlineNode[]> {
  if (doc.outline && doc.outline.length > 0) return doc.outline;
  let outline = await extractPdfBookmarkOutline(pdf);
  if (!outline.length && pages.length) {
    outline = inferOutlineFromPageTexts(pages, doc.pageCount);
  }
  if (outline.length) {
    try {
      await putOne("pdfDocs", { ...doc, outline });
    } catch {
      /* ignore */
    }
  }
  return outline;
}
