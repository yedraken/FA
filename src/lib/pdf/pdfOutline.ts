// Real-textbook-grade Hybrid Chapter / Subchapter / Topic Outline Engine.
// Layer 1: Embedded PDF Bookmark / TOC tree via pdf.js `getOutline()` with OCR typo cleanup & hierarchy repair.
// Layer 2: Hybrid page-text enrichment — extracts Chapter Opener Mini-TOCs (e.g. First Aid sidebar TOCs),
//          contiguous running section banners (e.g. BIOCHEMISTRY—MOLECULAR), and per-page Level-3 topic anchors
//          without ever over-indexing a single disease/topic across unrelated pages.
// Layer 3: Optional AI Outline Architect digest + surgical chapter/book merge helpers.

import type { PDFDocumentProxy } from "pdfjs-dist";
import { putOne } from "../db/qbankDb";
import type { PdfDoc, PdfOutlineNode, PdfPageText } from "../types";

export const OUTLINE_VERSION = 2;

export interface RawOutlineEntry {
  title: string;
  level: 1 | 2 | 3;
  startPage: number;
  /** Optional explicit endPage (e.g. from contiguous section banner or AI). */
  explicitEndPage?: number;
  source: "bookmark" | "inferred" | "ai";
}

// Common OCR typos where uppercase 'L' becomes 'I' or '1' in medical discipline banners (e.g. PHARMACOIOGY)
const OCR_LOGY_FIXES: [RegExp, string][] = [
  [/\bPHARMACO[I1]OGY\b/gi, "Pharmacology"],
  [/\bPATHO[I1]OGY\b/gi, "Pathology"],
  [/\bPHYSIO[I1]OGY\b/gi, "Physiology"],
  [/\bEMBRYO[I1]OGY\b/gi, "Embryology"],
  [/\bIMMUNO[I1]OGY\b/gi, "Immunology"],
  [/\bMICROBIO[I1]OGY\b/gi, "Microbiology"],
  [/\bNEURO[I1]OGY\b/gi, "Neurology"],
  [/\bHEMATO[I1]OGY\b/gi, "Hematology"],
  [/\bHAEMATO[I1]OGY\b/gi, "Haematology"],
  [/\bONCO[I1]OGY\b/gi, "Oncology"],
  [/\bENDOCRINO[I1]OGY\b/gi, "Endocrinology"],
  [/\bDERMATO[I1]OGY\b/gi, "Dermatology"],
  [/\bRHEUMATO[I1]OGY\b/gi, "Rheumatology"],
  [/\bOPHTHALMO[I1]OGY\b/gi, "Ophthalmology"],
  [/\bNEPHRO[I1]OGY\b/gi, "Nephrology"],
  [/\bCARDIO[I1]OGY\b/gi, "Cardiology"],
  [/\bPULMONO[I1]OGY\b/gi, "Pulmonology"],
  [/\bGASTROENTERO[I1]OGY\b/gi, "Gastroenterology"],
  [/\bCARD[I1]OVASCU[I1l]AR\b/gi, "Cardiovascular"],
  [/\bMUSCU[I1l]OSKE[I1l]ETA[I1l]\b/gi, "Musculoskeletal"],
  [/\bGASTRO[I1l]NTEST[I1l]NA[I1l]\b/gi, "Gastrointestinal"],
  [/\bREPRODUCT[I1l]VE\b/gi, "Reproductive"],
  [/\bRESP[I1l]RATORY\b/gi, "Respiratory"],
  [/\bB[I1l]OCHEM[I1l]STRY\b/gi, "Biochemistry"],
];

const MINOR_WORDS = new Set(["and", "of", "in", "the", "for", "to", "with", "on", "at", "by", "or", "a", "an", "vs", "vs."]);

function toReadableTitleCase(s: string): string {
  return s
    .split(/(\s+|—|–|\/|-|:)/)
    .map((part, idx) => {
      if (!part || /^(\s+|—|–|\/|-|:)$/.test(part)) return part;
      // Keep common medical acronyms & Roman numerals uppercase
      if (/^(?:DNA|RNA|PCR|ECG|EKG|MRI|CT|HIV|AIDS|TB|GI|GU|CNS|PNS|MSK|ENT|OB|GYN|ICU|ED|ABG|VBG|DKA|HHS|SLE|RA|MS|COPD|CHF|CKD|AKI|MI|PE|DVT|AF|SVT|VT|VF|WPW|I|II|III|IV|V|VI|VII|VIII|IX|X|USMLE|MSRA|NICE|BNF)$/i.test(part)) {
        return part.toUpperCase();
      }
      const lower = part.toLowerCase();
      if (idx > 0 && MINOR_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("");
}

/**
 * Normalizes messy PDF bookmark / extracted heading strings:
 * fixes concatenated words (`INPublic Health`, `SECTION IIIHigh-Yield`),
 * OCR casing typos (`CARdIOvASCUlAR—PHARMACOIOGY`), redundant prefixes (`HIGH-YIELD PRINCIPLES IN`),
 * and trailing TOC leader dots. Strictly idempotent.
 */
export function cleanOutlineTitle(raw: string): string {
  let s = raw
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/^[▸▹►•▪■●◆◇▶\-–—\s]+/, "")
    .replace(/\.{3,}\s*\d+$/, "") // strip trailing TOC dots + page numbers
    .replace(/\s{2,}/g, " ")
    .trim();

  // Fix spaced hyphens in HIGH - YIELD
  s = s.replace(/\bHIGH\s*-\s*YIELD\b/gi, "HIGH-YIELD");

  // Fix missing space after SECTION III / PART II / CHAPTER 1 when glued to next word
  s = s.replace(/\b(SECTION|PART|UNIT|CHAPTER)\s+([IVXLCDM]+|\d+)([A-Z][a-z])/g, "$1 $2: $3");

  // Fix missing space after uppercase preposition glued to Title-Case word (e.g. INPublic -> IN Public)
  s = s.replace(/\b(IN|OF|ON|TO|FOR|AND)([A-Z][a-z]{2,})/g, "$1 $2");

  // Strip repetitive textbook prefixes so sidebar stays scannable & never truncates the real chapter name
  s = s.replace(/^HIGH-YIELD\s+(?:PRINCIPLES\s+IN|SYSTEMS|ORGAN\s+SYSTEMS|GENERAL\s+PRINCIPLES)\s*[:–—-]?\s*/i, "");

  // Normalize em-dash/en-dash spacing around SYSTEM—SUBSECTION dividers
  s = s.replace(/\s*[—–]\s*/g, " — ");

  // Fix OCR garbling in ALL-CAPS or mixed-case medical words (e.g. CARdIOvASCUlAR—PHARMACOIOGY)
  for (const [re, rep] of OCR_LOGY_FIXES) {
    s = s.replace(re, (match) => {
      // Preserve clean lowercase usage inside normal prose, otherwise normalize to clean Title Case
      if (match === match.toLowerCase()) return rep.toLowerCase();
      return rep;
    });
  }

  // If the string has shouting ALL-CAPS tokens (e.g. "Cardiovascular — EMBRYOLOGY" or "CHAPTER 1: CARDIOVASCULAR"), normalize cleanly
  const letters = s.replace(/[^A-Za-z]/g, "");
  const upperCount = s.replace(/[^A-Z]/g, "").length;
  if (letters.length >= 6 && (upperCount / letters.length >= 0.72 || /\b[A-Z]{5,}\b/.test(s))) {
    s = toReadableTitleCase(s);
  }

  return s.replace(/\s{2,}/g, " ").trim().slice(0, 110);
}

const MAJOR_CHAPTER_PREFIX_RE = /^(?:chapter|section|unit|part|module)\s+[0-9ivxlcdm]+[\s.:–—-]/i;
const HIGH_YIELD_CHAPTER_RE = /^HIGH\s*-?\s*YIELD\s+(?:PRINCIPLES\s+IN|SYSTEMS|GENERAL\s+PRINCIPLES|ORGAN\s+SYSTEMS)\b/i;
const SYSTEM_SUBSECTION_RE = /^([A-Za-z][A-Za-z\s/&]+?)\s*[—–]\s*([A-Za-z][A-Za-z\s/&,-]{2,})$/;
const NUMBERED_SUB_RE = /^\d{1,2}\.\d{1,2}(?:\.\d{1,2})?\s+[A-Z]/;
const NUMBERED_CHAP_RE = /^\d{1,2}[.)]\s+[A-Z][A-Za-z]/;
const NOISE_LINE_RE =
  /^(?:page\s+\d+|\d+\s*$|table\s+\d+|figure\s+\d+|fig\.\s*\d+|copyright|all rights reserved|www\.|https?:|isbn|index$|abbreviations|acknowledg|dedication|how to use|contributors|preface)/i;
const MEDICAL_CHAPTER_WORDS =
  /^(?:biochemistry|immunology|microbiology|pathology|pharmacology|public health sciences|epidemiology|biostatistics|cardiovascular|cardiology|endocrine|endocrinology|gastrointestinal|gastroenterology|hematology|haematology|oncology|hematology and oncology|musculoskeletal|dermatology|skin|connective tissue|neurology|special senses|psychiatry|renal|nephrology|urology|reproductive|obstetrics|gynaecology|gynecology|respiratory|pulmonary|paediatrics|pediatrics|ophthalmology|otolaryngology|infectious diseases?|genetics|ethics|emergency medicine|surgery|anatomy|embryology|physiology|rapid review)$/i;
const SUBCHAPTER_KEYWORDS =
  /\b(embryology|anatomy|physiology|pathology|pharmacology|molecular|cellular|laboratory techniques|genetics|nutrition|metabolism|basic bacteriology|clinical bacteriology|mycology|parasitology|virology|antimicrobials|systems|lymphoid|cellular components|immune responses|immunodeficiency|hypersensitivity|neoplasia|inflammation|pharmacokinetics|pharmacodynamics|autonomic|toxicology|epidemiology|biostatistics|ethics|healthcare|quality|safety|clinical|management|diagnosis|treatment|therapeutics|microbiology|histology)\b/i;

function normalizeKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Repairs flat or broken PDF bookmark hierarchies (e.g. when a PDF stores
 * `HIGH-YIELD SYSTEMS Cardiovascular`, `CARDIOVASCULAR—EMBRYOLOGY`, and
 * `Wolff-Parkinson-White syndrome` all flat at `level: 1`).
 */
export function normalizeBookmarkHierarchy(rawEntries: RawOutlineEntry[]): RawOutlineEntry[] {
  if (!rawEntries.length) return [];

  let currentChapterPrefix = "";
  let seenLevel2UnderCurrentChapter = false;

  return rawEntries.map((entry) => {
    const rawTrim = entry.title.trim();
    const cleaned = cleanOutlineTitle(rawTrim);
    let level: 1 | 2 | 3 = entry.level;

    const isMajorChapter =
      MAJOR_CHAPTER_PREFIX_RE.test(rawTrim) ||
      HIGH_YIELD_CHAPTER_RE.test(rawTrim) ||
      MEDICAL_CHAPTER_WORDS.test(cleaned);

    const sysSubMatch = SYSTEM_SUBSECTION_RE.exec(cleaned);
    const isSystemSubchapter =
      !!sysSubMatch &&
      (SUBCHAPTER_KEYWORDS.test(sysSubMatch[2]) ||
        (!!currentChapterPrefix &&
          normalizeKey(sysSubMatch[1]).includes(normalizeKey(currentChapterPrefix).split(" ")[0])));

    if (isMajorChapter && !isSystemSubchapter) {
      level = 1;
      currentChapterPrefix = cleaned.replace(/^(?:section|part|chapter|unit)\s+[0-9ivxlcdm]+[\s.:–—-]*/i, "").trim();
      seenLevel2UnderCurrentChapter = false;
    } else if (isSystemSubchapter || NUMBERED_SUB_RE.test(cleaned)) {
      level = 2;
      seenLevel2UnderCurrentChapter = true;
    } else if (entry.level === 1 && currentChapterPrefix) {
      // Flat bookmark inside a chapter: check if it's a subchapter keyword vs a specific disease/drug topic
      if (SUBCHAPTER_KEYWORDS.test(cleaned) && cleaned.split(/\s+/).length <= 4) {
        level = 2;
        seenLevel2UnderCurrentChapter = true;
      } else if (seenLevel2UnderCurrentChapter) {
        // Specific disease/syndrome/drug (e.g. "Wolff-Parkinson-White syndrome", "Infective endocarditis")
        level = 3;
      }
    } else if (entry.level === 2 && seenLevel2UnderCurrentChapter && !SUBCHAPTER_KEYWORDS.test(cleaned)) {
      // Keep genuine level 2 unless clearly a disease/drug nested right after a SYSTEM—SUBSECTION banner
      if (currentChapterPrefix && /^[A-Z][a-z]+(?:[- ][a-zA-Z]+)*$/.test(cleaned) && /[a-z]/.test(cleaned)) {
        // If previous sibling was a SYSTEM—SUBSECTION, sentence-case diseases belong at Level 3
        level = 3;
      }
    }

    return {
      ...entry,
      title: cleaned,
      level,
    };
  });
}

/**
 * Computes inclusive `endPage` bounds for an ordered outline list.
 * - Level 1 & Level 2 sections span continuously up to the next peer/parent section.
 * - Level 3 topic anchors NEVER over-index across huge gaps (max 1-page anchor unless explicitEndPage is set),
 *   and Level 3 entries never prematurely truncate their parent Level 2 subchapter.
 */
export function assignOutlineRanges(entries: RawOutlineEntry[], pageCount: number): PdfOutlineNode[] {
  const maxP = Math.max(1, pageCount);
  const valid = entries
    .map((e) => ({
      ...e,
      title: cleanOutlineTitle(e.title),
      startPage: Math.max(1, Math.min(maxP, Math.round(e.startPage))),
      explicitEndPage:
        e.explicitEndPage != null ? Math.max(1, Math.min(maxP, Math.round(e.explicitEndPage))) : undefined,
    }))
    .filter((e) => e.title.length >= 2);

  // Deduplicate exact same (normalizedTitle, startPage) or near-identical title on same page
  const deduped: typeof valid = [];
  const seen = new Set<string>();
  for (const e of valid) {
    const k = `${e.startPage}|${normalizeKey(e.title)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(e);
  }

  // First pass: compute parent bounds for level 1 and level 2
  const out: PdfOutlineNode[] = deduped.map((e, i) => {
    let endPage = e.explicitEndPage != null ? Math.max(e.startPage, e.explicitEndPage) : maxP;

    if (e.explicitEndPage == null) {
      if (e.level === 3) {
        // Level 3 topics are page anchors by default — never inflate them across 8 unrelated pages!
        let nextStart = maxP + 1;
        for (let j = i + 1; j < deduped.length; j++) {
          if (deduped[j].startPage > e.startPage) {
            nextStart = deduped[j].startPage;
            break;
          }
        }
        const gap = nextStart - e.startPage;
        // If another section starts 2 pages later, allow 2-page span max; otherwise anchor to startPage
        endPage = gap === 2 ? Math.min(maxP, e.startPage + 1) : e.startPage;
      } else {
        for (let j = i + 1; j < deduped.length; j++) {
          if (deduped[j].level <= e.level) {
            endPage = Math.max(e.startPage, deduped[j].startPage > e.startPage ? deduped[j].startPage - 1 : e.startPage);
            break;
          }
        }
      }
    }

    return {
      id: `sec_${i}_${e.startPage}`,
      title: e.title,
      level: e.level,
      startPage: e.startPage,
      endPage: Math.max(e.startPage, Math.min(maxP, endPage)),
      source: e.source,
    };
  });

  // Second pass: clamp Level 2 and Level 3 endPage so a child never overflows its enclosing parent
  let activeL1End = maxP;
  let activeL2End = maxP;
  for (const node of out) {
    if (node.level === 1) {
      activeL1End = node.endPage;
      activeL2End = node.endPage;
    } else if (node.level === 2) {
      node.endPage = Math.max(node.startPage, Math.min(node.endPage, activeL1End));
      activeL2End = node.endPage;
    } else {
      node.endPage = Math.max(node.startPage, Math.min(node.endPage, activeL2End, activeL1End));
    }
  }

  return out;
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

/** Layer 1: Extracts embedded PDF bookmarks / TOC up to 3 levels deep and repairs flat/garbled hierarchies. */
export async function extractPdfBookmarkOutline(pdf: PDFDocumentProxy): Promise<PdfOutlineNode[]> {
  try {
    const raw = (await pdf.getOutline()) as PdfJsOutlineItem[] | null;
    if (!Array.isArray(raw) || !raw.length) return [];

    const flat: RawOutlineEntry[] = [];
    const walk = async (items: PdfJsOutlineItem[], depth: number) => {
      const level = Math.min(3, Math.max(1, depth)) as 1 | 2 | 3;
      for (const item of items) {
        if (flat.length >= 800) return;
        const title = (item.title ?? "").trim();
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
    if (!flat.length) return [];

    const repaired = normalizeBookmarkHierarchy(flat);
    return assignOutlineRanges(repaired, pdf.numPages);
  } catch {
    return [];
  }
}

/**
 * Parses chapter-opener mini-TOCs like First Aid's dark right sidebar:
 *   `▸ Molecular 32`
 *   `▸ Cellular 44`
 *   `▸ Laboratory Techniques 50`
 *   `▸ Genetics 54`
 *   `▸ Nutrition 63`
 *   `▸ Metabolism 71`
 * Auto-resolves printed page numbers to actual PDF pages inside `[chapterStart..chapterEnd]`.
 */
export function extractChapterOpenerToc(
  openerText: string,
  chapterStart: number,
  chapterEnd: number,
  docPageOffset = 0,
): RawOutlineEntry[] {
  if (!openerText || chapterEnd - chapterStart < 3) return [];

  const rawLines = openerText
    .split("\n")
    .map((l) => l.replace(/^\|\s*|\s*\|$/g, "").trim())
    .filter(Boolean);

  // Also handle multi-column pipe lines where right column holds `▸ Molecular 32`
  const candidateLines: string[] = [];
  for (const line of rawLines) {
    if (line.includes("|")) {
      for (const cell of line.split("|")) {
        const c = cell.trim();
        if (c) candidateLines.push(c);
      }
    } else {
      candidateLines.push(line);
    }
  }

  const parsed: { title: string; printedPage: number }[] = [];
  for (let i = 0; i < candidateLines.length; i++) {
    const line = candidateLines[i];
    // Pattern 1: `[▸•] Label ... 44` or `Label   44` (short 1-5 word title ending in a page number)
    const m = /^(?:[▸▹►•▪▶\-]\s*)?([A-Za-z][A-Za-z0-9\s/&,'()-]{2,48}?)\s*(?:\.{2,}\s*|\s+)(\d{1,4})$/.exec(line);
    if (m) {
      let title = m[1].trim();
      const printed = Number(m[2]);
      // Handle wrapped 2-line label like `▸ Laboratory` on previous line + `Techniques 50` on this line
      if (i > 0 && /^[▸▹►•▪▶]\s*[A-Za-z][A-Za-z\s/&'-]{2,24}$/.test(candidateLines[i - 1]) && !/\d+$/.test(candidateLines[i - 1])) {
        const prev = candidateLines[i - 1].replace(/^[▸▹►•▪▶\s]+/, "").trim();
        if (prev.split(/\s+/).length <= 3 && title.split(/\s+/).length <= 3) {
          title = `${prev} ${title}`;
        }
      }
      if (
        printed >= 1 &&
        printed <= 2500 &&
        title.split(/\s+/).length <= 6 &&
        !NOISE_LINE_RE.test(title) &&
        !/^(?:chapter|section|figure|table|page|part|edition)\b/i.test(title) &&
        !/[.,;!?]$/.test(title)
      ) {
        parsed.push({ title, printedPage: printed });
      }
    }
  }

  // Keep the longest strictly increasing run of printed page numbers (true TOC list)
  if (parsed.length < 2) return [];
  let bestRun: typeof parsed = [];
  let curRun: typeof parsed = [parsed[0]];
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].printedPage >= curRun[curRun.length - 1].printedPage && parsed[i].printedPage - curRun[0].printedPage <= chapterEnd - chapterStart + 10) {
      curRun.push(parsed[i]);
    } else {
      if (curRun.length > bestRun.length) bestRun = curRun;
      curRun = [parsed[i]];
    }
  }
  if (curRun.length > bestRun.length) bestRun = curRun;
  if (bestRun.length < 2) return [];

  // Map printed page numbers -> 1-based PDF page numbers
  const candidateDeltas: number[] = [];
  if (docPageOffset !== 0) candidateDeltas.push(-docPageOffset);
  candidateDeltas.push(chapterStart + 1 - bestRun[0].printedPage);
  candidateDeltas.push(chapterStart - bestRun[0].printedPage);
  candidateDeltas.push(0); // already PDF page numbers

  let chosenDelta: number | null = null;
  let bestHits = -1;
  for (const delta of candidateDeltas) {
    let inside = 0;
    for (const item of bestRun) {
      const mapped = item.printedPage + delta;
      if (mapped >= chapterStart && mapped <= chapterEnd) inside++;
    }
    if (inside > bestHits && inside >= Math.ceil(bestRun.length * 0.75)) {
      bestHits = inside;
      chosenDelta = delta;
    }
  }
  if (chosenDelta === null) return [];

  return bestRun
    .map((item) => ({
      title: cleanOutlineTitle(item.title),
      level: 2 as const,
      startPage: Math.max(chapterStart, Math.min(chapterEnd, item.printedPage + chosenDelta!)),
      source: "inferred" as const,
    }))
    .filter((e) => e.title.length >= 2);
}

/**
 * Tracks contiguous running section banners across pages inside a chapter
 * (e.g. `BIOCHEMISTRY—MOLECULAR` on pp. 54–65 -> `BIOCHEMISTRY—CELLULAR` on pp. 66–71).
 * In First Aid & similar textbooks, these running top banners mark exact Level-2 subchapter spans!
 */
export function extractContiguousSectionBanners(
  chapterPages: readonly PdfPageText[],
): RawOutlineEntry[] {
  if (chapterPages.length < 3) return [];

  const sorted = [...chapterPages].sort((a, b) => a.page - b.page);
  const perPageBanner = new Map<number, string>();

  for (const p of sorted) {
    const topLines = p.text
      .split("\n")
      .map((l) => l.replace(/^\|\s*|\s*\|$/g, "").trim())
      .filter((l) => l.length >= 5 && l.length <= 80)
      .slice(0, 4);

    for (const rawLine of topLines) {
      if (rawLine.includes("|")) continue;
      // Strip leading/trailing page numbers (e.g. `32  BIOCHEMISTRY—MOLECULAR` or `BIOCHEMISTRY—MOLECULAR  33`)
      const stripped = rawLine.replace(/^\d{1,4}\s+/, "").replace(/\s+\d{1,4}$/, "").trim();
      const cleaned = cleanOutlineTitle(stripped);
      if (SYSTEM_SUBSECTION_RE.test(cleaned)) {
        perPageBanner.set(p.page, cleaned);
        break;
      }
    }
  }

  if (perPageBanner.size < 2) return [];

  // Group contiguous runs of identical normalized banner
  const runs: { title: string; startPage: number; endPage: number }[] = [];
  for (const p of sorted) {
    const b = perPageBanner.get(p.page);
    if (!b) continue;
    const prev = runs[runs.length - 1];
    if (prev && normalizeKey(prev.title) === normalizeKey(b) && p.page <= prev.endPage + 2) {
      prev.endPage = p.page;
    } else {
      runs.push({ title: b, startPage: p.page, endPage: p.page });
    }
  }

  // Only keep banners that look like genuine multi-page subchapters (or >= 2 distinct banners in the chapter)
  const distinct = new Set(runs.map((r) => normalizeKey(r.title)));
  if (distinct.size < 2 && runs.every((r) => r.endPage - r.startPage < 1)) return [];

  return runs.map((r) => ({
    title: r.title,
    level: 2 as const,
    startPage: r.startPage,
    explicitEndPage: r.endPage,
    source: "inferred" as const,
  }));
}

/**
 * Extracts clean per-page topic anchors (Level 3, `startPage === endPage`) inside a chapter
 * so users can jump to specific diseases/pathways without over-indexing across other pages.
 */
function extractPageTopicsForChapter(
  chapterPages: readonly PdfPageText[],
  chapterStart: number,
  excludeTitles: Set<string>,
  maxTopics = 45,
): RawOutlineEntry[] {
  if (chapterPages.length < 2) return [];

  // Count repeating running headers inside this chapter so they are skipped
  const freq = new Map<string, number>();
  const parsedPages = chapterPages.map((p) => {
    const lines = p.text
      .split("\n")
      .map((l) => l.replace(/^\|\s*|\s*\|$/g, "").trim())
      .filter((l) => l.length >= 4 && l.length <= 72 && !NOISE_LINE_RE.test(l));
    const top = lines.slice(0, 7);
    const seen = new Set<string>();
    for (const l of top) {
      const k = normalizeKey(l.replace(/\d+/g, ""));
      if (k && !seen.has(k)) {
        seen.add(k);
        freq.set(k, (freq.get(k) ?? 0) + 1);
      }
    }
    return { page: p.page, top };
  });

  const repeatCutoff = Math.max(3, Math.floor(chapterPages.length * 0.2));
  const topics: RawOutlineEntry[] = [];

  for (const { page, top } of parsedPages) {
    if (page === chapterStart) continue; // skip chapter title/quote opener page
    if (topics.length >= maxTopics) break;

    let added = 0;
    for (const rawLine of top) {
      if (added >= 2) break;
      if (rawLine.includes("|")) continue;
      if (/^[""'—–-]/.test(rawLine)) continue; // skip epigraphs/quotes
      if (/[.;!?]$/.test(rawLine)) continue; // skip prose sentences
      if (/^\d+\s*$/.test(rawLine)) continue;

      const stripped = rawLine.replace(/^\d{1,4}\s+/, "").replace(/\s+\d{1,4}$/, "").trim();
      const cleaned = cleanOutlineTitle(stripped);
      if (cleaned.length < 4 || cleaned.length > 64) continue;
      if (SYSTEM_SUBSECTION_RE.test(cleaned)) continue; // already handled as Level 2 banner

      const k = normalizeKey(cleaned);
      if (!k || excludeTitles.has(k)) continue;
      if ((freq.get(normalizeKey(stripped.replace(/\d+/g, ""))) ?? 0) >= repeatCutoff) continue;

      const words = cleaned.split(/\s+/);
      if (words.length < 1 || words.length > 7) continue;

      // Require clear heading shape: Title-Case phrase or Sentence-case medical topic with no trailing verb-y prose
      const isTitleCaseHeading =
        words.length >= 2 &&
        /^[A-Z][A-Za-z0-9'()/-]+(?:\s+(?:[A-Z][A-Za-z0-9'()/-]*|of|and|in|the|for|to|with|vs\.?|&|-))+$/.test(cleaned);
      const isNumberedTopic = NUMBERED_SUB_RE.test(cleaned);

      if (isTitleCaseHeading || isNumberedTopic) {
        topics.push({
          title: cleaned,
          level: 3,
          startPage: page,
          explicitEndPage: page, // strictly anchored to this page — ZERO over-indexing!
          source: "inferred",
        });
        excludeTitles.add(k);
        added++;
      }
    }
  }

  return topics;
}

/**
 * Layer 2 (Pure, testable, $0 API): Infers a full Chapter → Subchapter → Topic outline from indexed page text
 * for PDFs that lack embedded bookmarks.
 */
export function inferOutlineFromPageTexts(pages: readonly PdfPageText[], pageCount: number, docPageOffset = 0): PdfOutlineNode[] {
  if (!pages.length) return [];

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
  let lastBannerKey = "";
  let lastBannerEntry: RawOutlineEntry | null = null;

  for (const { page, top } of pageTopLines) {
    let addedOnPage = 0;
    let sawBannerOnPage = false;

    for (let idx = 0; idx < top.length && addedOnPage < 2; idx++) {
      const rawLine = top[idx];
      if (rawLine.includes("|")) continue;
      const normKey = rawLine.toLowerCase().replace(/\d+/g, "#");
      // Strip leading/trailing printed page numbers (e.g. "32 BIOCHEMISTRY—MOLECULAR" -> "BIOCHEMISTRY—MOLECULAR")
      const stripped = rawLine.replace(/^\d{1,4}\s+/, "").replace(/\s+\d{1,4}$/, "").trim();
      const cleaned = cleanOutlineTitle(stripped);
      const isSystemBanner = SYSTEM_SUBSECTION_RE.test(cleaned);

      // Repeating running headers are skipped EXCEPT contiguous SYSTEM—SUBSECTION banners which define Level-2 spans!
      if (!isSystemBanner && (lineFreq.get(normKey) ?? 0) >= repeatCutoff) continue;
      if (/[.;!?]$/.test(stripped) && !MAJOR_CHAPTER_PREFIX_RE.test(stripped)) continue;
      const words = stripped.split(/\s+/);
      if (words.length > 12) continue;

      const letters = stripped.replace(/[^A-Za-z]/g, "");
      const upperRatio = letters.length ? stripped.replace(/[^A-Z]/g, "").length / letters.length : 0;

      if (isSystemBanner) {
        sawBannerOnPage = true;
        const bKey = normalizeKey(cleaned);
        if (lastBannerEntry && lastBannerKey === bKey && page <= (lastBannerEntry.explicitEndPage ?? lastBannerEntry.startPage) + 2) {
          // Extend contiguous subchapter run without creating a duplicate entry
          lastBannerEntry.explicitEndPage = page;
        } else {
          const entry: RawOutlineEntry = {
            title: cleaned,
            level: 2,
            startPage: page,
            explicitEndPage: page,
            source: "inferred",
          };
          raw.push(entry);
          lastBannerEntry = entry;
          lastBannerKey = bKey;
          addedOnPage++;
        }
        continue;
      }

      if (
        MAJOR_CHAPTER_PREFIX_RE.test(stripped) ||
        HIGH_YIELD_CHAPTER_RE.test(stripped) ||
        (idx <= 1 && upperRatio >= 0.78 && letters.length >= 5 && words.length <= 7)
      ) {
        raw.push({ title: stripped, level: 1, startPage: page, source: "inferred" });
        lastBannerEntry = null;
        lastBannerKey = "";
        addedOnPage++;
      } else if (NUMBERED_SUB_RE.test(stripped)) {
        raw.push({ title: stripped, level: 2, startPage: page, source: "inferred" });
        addedOnPage++;
      } else if (NUMBERED_CHAP_RE.test(stripped) && idx <= 2) {
        raw.push({ title: stripped, level: 1, startPage: page, source: "inferred" });
        lastBannerEntry = null;
        lastBannerKey = "";
        addedOnPage++;
      } else if (idx === 0 && MEDICAL_CHAPTER_WORDS.test(cleaned)) {
        raw.push({ title: stripped, level: 1, startPage: page, source: "inferred" });
        lastBannerEntry = null;
        lastBannerKey = "";
        addedOnPage++;
      } else if (
        idx <= 2 &&
        words.length >= 2 &&
        words.length <= 7 &&
        /^[A-Z][A-Za-z0-9'()/-]+(?:\s+(?:[A-Z][A-Za-z0-9'()/-]*|of|and|in|the|for|to|with|vs\.?|&|-))+$/.test(stripped)
      ) {
        // When sitting directly under a SYSTEM—SUBSECTION banner, this is a Level-3 page topic anchor (never over-indexed!)
        raw.push({
          title: stripped,
          level: sawBannerOnPage ? 3 : 2,
          startPage: page,
          ...(sawBannerOnPage ? { explicitEndPage: page } : {}),
          source: "inferred",
        });
        addedOnPage++;
      }
    }
  }

  const base = assignOutlineRanges(raw.slice(0, 400), pageCount);
  return enrichOutlineWithPageText(base, pages, pageCount, docPageOffset);
}

/**
 * Hybrid Enrichment: takes an existing outline (e.g. shallow PDF bookmarks that only list
 * top-level chapters like `Biochemistry pp. 53–114`) and enriches under-indexed chapters
 * using the indexed page text (chapter-opener mini-TOCs, contiguous running section banners,
 * and per-page Level 3 topic anchors).
 */
export function enrichOutlineWithPageText(
  baseOutline: readonly PdfOutlineNode[],
  pages: readonly PdfPageText[],
  pageCount: number,
  docPageOffset = 0,
): PdfOutlineNode[] {
  if (!baseOutline.length || !pages.length) return [...baseOutline];

  const pageMap = new Map<number, PdfPageText>();
  for (const p of pages) pageMap.set(p.page, p);

  const combined: RawOutlineEntry[] = baseOutline.map((n) => ({
    title: n.title,
    level: n.level,
    startPage: n.startPage,
    explicitEndPage: n.level === 3 ? n.endPage : undefined,
    source: n.source,
  }));

  const chapters = baseOutline.filter((n) => n.level === 1 && n.endPage - n.startPage >= 4);

  for (const chap of chapters) {
    const existingChildren = baseOutline.filter(
      (n) => n.level >= 2 && n.startPage >= chap.startPage && n.startPage <= chap.endPage,
    );
    const existingL2 = existingChildren.filter((n) => n.level === 2);
    const existingL3 = existingChildren.filter((n) => n.level === 3);

    const chapPages: PdfPageText[] = [];
    for (let p = chap.startPage; p <= chap.endPage; p++) {
      const rec = pageMap.get(p);
      if (rec) chapPages.push(rec);
    }
    if (chapPages.length < 3) continue;

    const knownKeys = new Set<string>([
      normalizeKey(chap.title),
      ...existingChildren.map((c) => normalizeKey(c.title)),
    ]);

    const addedL2: RawOutlineEntry[] = [];

    // If this chapter has fewer than 2 subchapters, mine its opener mini-TOC & running section banners!
    if (existingL2.length < 2) {
      const opener = pageMap.get(chap.startPage);
      const nextP = pageMap.get(chap.startPage + 1);
      const openerToc = [
        ...(opener ? extractChapterOpenerToc(opener.text, chap.startPage, chap.endPage, docPageOffset) : []),
        ...(nextP && !opener?.text ? extractChapterOpenerToc(nextP.text, chap.startPage, chap.endPage, docPageOffset) : []),
      ];

      const banners = extractContiguousSectionBanners(chapPages);

      // Prefer banners when they have exact contiguous page spans, or opener TOC if banners are absent
      const l2Candidates = banners.length >= openerToc.length ? [...banners, ...openerToc] : [...openerToc, ...banners];
      for (const c of l2Candidates) {
        const k = normalizeKey(c.title);
        // Avoid duplicating an existing L2 on the same or adjacent page with overlapping words
        const overlapsExisting = [...existingL2, ...addedL2].some(
          (e) => Math.abs(e.startPage - c.startPage) <= 1 && (normalizeKey(e.title).includes(k) || k.includes(normalizeKey(e.title))),
        );
        if (overlapsExisting || knownKeys.has(k)) continue;
        knownKeys.add(k);
        addedL2.push(c);
      }
      combined.push(...addedL2);
    }

    // If chapter has few or zero Level 3 topic anchors, add clean per-page topic anchors (capped so it stays tidy)
    if (existingL3.length < 2 && combined.length < 750) {
      const pageTopics = extractPageTopicsForChapter(chapPages, chap.startPage, knownKeys, 30);
      combined.push(...pageTopics);
    }
  }

  // Sort strictly by (startPage asc, level asc) so children always sit right beneath their chapter/subchapter
  combined.sort((a, b) => a.startPage - b.startPage || a.level - b.level);

  return assignOutlineRanges(combined, pageCount);
}

/** Finds the active chapter, subchapter, and topic breadcrumb for any given 1-based PDF page. */
export function findSectionForPage(
  outline: readonly PdfOutlineNode[] | undefined,
  page: number,
): { chapter?: PdfOutlineNode; subchapter?: PdfOutlineNode; topic?: PdfOutlineNode; breadcrumb: string } {
  if (!outline?.length) return { breadcrumb: "" };
  let chapter: PdfOutlineNode | undefined;
  let subchapter: PdfOutlineNode | undefined;
  let topic: PdfOutlineNode | undefined;
  for (const node of outline) {
    if (page >= node.startPage && page <= node.endPage) {
      if (node.level === 1) chapter = node;
      else if (node.level === 2) subchapter = node;
      else topic = node;
    }
  }
  const parts = [
    chapter?.title,
    subchapter && normalizeKey(subchapter.title) !== normalizeKey(chapter?.title ?? "") ? subchapter.title : undefined,
    topic && normalizeKey(topic.title) !== normalizeKey(subchapter?.title ?? "") && normalizeKey(topic.title) !== normalizeKey(chapter?.title ?? "")
      ? topic.title
      : undefined,
  ].filter(Boolean);
  return { chapter, subchapter, topic, breadcrumb: parts.join(" › ") };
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

/** Persists a new or AI-fixed outline onto a PDF document in IndexedDB. */
export async function savePdfOutline(doc: PdfDoc, outline: PdfOutlineNode[]): Promise<PdfOutlineNode[]> {
  try {
    await putOne("pdfDocs", { ...doc, outline, outlineVersion: OUTLINE_VERSION });
  } catch {
    /* ignore */
  }
  return outline;
}

/** Rebuilds the local deterministic hybrid outline from PDF bookmarks + indexed page text. */
export async function rebuildLocalPdfOutline(
  doc: PdfDoc,
  pdf: PDFDocumentProxy,
  pages: readonly PdfPageText[],
): Promise<PdfOutlineNode[]> {
  const bookmarks = await extractPdfBookmarkOutline(pdf);
  let outline: PdfOutlineNode[];
  if (bookmarks.length) {
    outline = enrichOutlineWithPageText(bookmarks, pages, doc.pageCount, doc.pageOffset);
  } else if (pages.length) {
    outline = inferOutlineFromPageTexts(pages, doc.pageCount, doc.pageOffset);
  } else {
    outline = [];
  }
  if (outline.length) {
    await savePdfOutline(doc, outline);
  }
  return outline;
}

/**
 * Ensures a PDF doc has a saved v2 chapter/topic outline:
 * - Preserves any user-applied AI outline (`source === "ai"`).
 * - Automatically upgrades older v1 flat outlines once when the PDF is opened.
 */
export async function ensurePdfOutline(
  doc: PdfDoc,
  pdf: PDFDocumentProxy,
  pages: readonly PdfPageText[],
): Promise<PdfOutlineNode[]> {
  const hasAiOutline = doc.outline?.some((n) => n.source === "ai") ?? false;
  if (hasAiOutline && doc.outline?.length) return doc.outline;
  if (doc.outline && doc.outline.length > 0 && (doc.outlineVersion ?? 1) >= OUTLINE_VERSION) {
    return doc.outline;
  }
  return rebuildLocalPdfOutline(doc, pdf, pages);
}

// ---------- AI Outline Architect helpers (compact digest + surgical merge + diff summary) ----------

/** Builds a compact structural digest of the whole book for AI outline cleanup & gap-filling. */
export function buildBookOutlineDigestForAi(
  docName: string,
  pageCount: number,
  currentOutline: readonly PdfOutlineNode[],
  pages: readonly PdfPageText[],
): string {
  const pageMap = new Map<number, PdfPageText>();
  for (const p of pages) pageMap.set(p.page, p);

  const outlineLines = currentOutline.slice(0, 260).map((n) => {
    const span = n.startPage === n.endPage ? `p.${n.startPage}` : `pp.${n.startPage}-${n.endPage}`;
    return `L${n.level} | ${span} | ${n.title}`;
  });

  // Include concise top-lines of chapter opener pages so AI can spot mini-TOCs & verify chapter names
  const chapters = currentOutline.filter((n) => n.level === 1);
  const openerSnippets: string[] = [];
  for (const ch of chapters.slice(0, 35)) {
    const rec = pageMap.get(ch.startPage);
    if (!rec?.text) continue;
    const snippet = rec.text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 14)
      .join(" / ")
      .slice(0, 260);
    openerSnippets.push(`p.${ch.startPage} (${ch.title}): ${snippet}`);
  }

  // If no outline exists at all, sample evenly across the book
  if (!openerSnippets.length && pages.length) {
    const step = Math.max(1, Math.floor(pages.length / 40));
    for (let i = 0; i < pages.length && openerSnippets.length < 40; i += step) {
      const rec = pages[i];
      const snippet = rec.text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 5)
        .join(" / ")
        .slice(0, 180);
      if (snippet) openerSnippets.push(`p.${rec.page}: ${snippet}`);
    }
  }

  return [
    `Book: ${docName} (${pageCount} pages)`,
    `Current raw outline (${currentOutline.length} entries):`,
    outlineLines.length ? outlineLines.join("\n") : "(none)",
    "",
    "Chapter opener / sample page headers:",
    openerSnippets.length ? openerSnippets.join("\n") : "(no indexed text yet)",
  ].join("\n");
}

/** Builds a compact per-page heading digest for ONE chapter so AI can extract every subchapter & subtopic cleanly. */
export function buildChapterDigestForAi(
  docName: string,
  chapter: PdfOutlineNode,
  currentOutline: readonly PdfOutlineNode[],
  pages: readonly PdfPageText[],
): string {
  const existingInChapter = currentOutline
    .filter((n) => n.startPage >= chapter.startPage && n.startPage <= chapter.endPage)
    .map((n) => `L${n.level} | pp.${n.startPage}-${n.endPage} | ${n.title}`);

  const pageMap = new Map<number, PdfPageText>();
  for (const p of pages) pageMap.set(p.page, p);

  const pageLines: string[] = [];
  const maxPages = Math.min(chapter.endPage, chapter.startPage + 99);
  for (let p = chapter.startPage; p <= maxPages; p++) {
    const rec = pageMap.get(p);
    if (!rec?.text) continue;
    const lines = rec.text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length >= 3 && !NOISE_LINE_RE.test(l));
    // Include more lines on the opener page (for sidebar mini-TOCs), top 6 concise heading-like lines on body pages
    const take = p === chapter.startPage ? lines.slice(0, 18) : lines.filter((l) => l.length <= 85).slice(0, 6);
    const compact = take.join(" | ").slice(0, p === chapter.startPage ? 420 : 200);
    if (compact) pageLines.push(`p.${p}: ${compact}`);
  }

  return [
    `Book: ${docName}`,
    `Target Chapter: "${chapter.title}" (PDF pp. ${chapter.startPage}–${chapter.endPage})`,
    `Current entries in this chapter:`,
    existingInChapter.length ? existingInChapter.join("\n") : "(only chapter header)",
    "",
    `Page-by-page headings inside pp. ${chapter.startPage}–${maxPages}:`,
    pageLines.join("\n"),
  ].join("\n");
}

/** Validates and normalizes AI-suggested outline sections into clean `PdfOutlineNode[]`. */
export function normalizeAiOutlineSections(
  rawSections: ReadonlyArray<{ title?: unknown; level?: unknown; startPage?: unknown; endPage?: unknown }>,
  minPage: number,
  maxPage: number,
): PdfOutlineNode[] {
  const entries: RawOutlineEntry[] = [];
  for (const s of rawSections) {
    const title = cleanOutlineTitle(String(s.title ?? ""));
    const rawLevel = Number(s.level);
    const level: 1 | 2 | 3 = rawLevel === 1 ? 1 : rawLevel === 3 ? 3 : 2;
    const sp = Number(s.startPage);
    if (!title || !Number.isFinite(sp)) continue;
    const startPage = Math.max(minPage, Math.min(maxPage, Math.round(sp)));
    const epRaw = Number(s.endPage);
    const explicitEndPage =
      Number.isFinite(epRaw) && epRaw >= startPage
        ? Math.min(maxPage, Math.round(epRaw))
        : level === 3
          ? startPage
          : undefined;
    entries.push({ title, level, startPage, explicitEndPage, source: "ai" });
  }
  entries.sort((a, b) => a.startPage - b.startPage || a.level - b.level);
  return assignOutlineRanges(entries, maxPage);
}

/** Surgically replaces one chapter's entries with AI-enriched subchapters & topics while keeping the rest of the book intact. */
export function mergeAiChapterOutline(
  fullOutline: readonly PdfOutlineNode[],
  chapter: PdfOutlineNode,
  aiChapterNodes: readonly PdfOutlineNode[],
  pageCount: number,
): PdfOutlineNode[] {
  const outside = fullOutline.filter((n) => n.startPage < chapter.startPage || n.startPage > chapter.endPage);

  // Ensure the parent chapter header itself is present at Level 1
  const hasL1 = aiChapterNodes.some((n) => n.level === 1);
  const patchedChapterNodes: RawOutlineEntry[] = [
    ...(hasL1
      ? []
      : [
          {
            title: chapter.title,
            level: 1 as const,
            startPage: chapter.startPage,
            explicitEndPage: chapter.endPage,
            source: "ai" as const,
          },
        ]),
    ...aiChapterNodes.map((n) => ({
      title: n.title,
      level: n.level,
      startPage: Math.max(chapter.startPage, Math.min(chapter.endPage, n.startPage)),
      explicitEndPage: Math.max(
        chapter.startPage,
        Math.min(chapter.endPage, n.level === 3 ? Math.min(n.endPage, n.startPage + 2) : n.endPage),
      ),
      source: "ai" as const,
    })),
  ];

  const mergedRaw: RawOutlineEntry[] = [
    ...outside.map((n) => ({
      title: n.title,
      level: n.level,
      startPage: n.startPage,
      explicitEndPage: n.endPage,
      source: n.source,
    })),
    ...patchedChapterNodes,
  ].sort((a, b) => a.startPage - b.startPage || a.level - b.level);

  return assignOutlineRanges(mergedRaw, pageCount);
}

/** Computes a quick human-readable summary comparing current vs AI-suggested outline. */
export function summarizeOutlineDiff(
  before: readonly PdfOutlineNode[],
  after: readonly PdfOutlineNode[],
): {
  beforeCount: number;
  afterCount: number;
  chapters: number;
  subchapters: number;
  topics: number;
} {
  return {
    beforeCount: before.length,
    afterCount: after.length,
    chapters: after.filter((n) => n.level === 1).length,
    subchapters: after.filter((n) => n.level === 2).length,
    topics: after.filter((n) => n.level === 3).length,
  };
}

export interface OutlineChapterGroup {
  parent: PdfOutlineNode | null;
  children: PdfOutlineNode[];
}

/** Groups a flat sorted outline into collapsible Level-1 chapters with nested Level-2/3 subchapters & topics. */
export function groupOutlineByChapter(outline: readonly PdfOutlineNode[]): OutlineChapterGroup[] {
  const groups: OutlineChapterGroup[] = [];
  for (const node of outline) {
    if (node.level === 1) {
      groups.push({ parent: node, children: [] });
    } else {
      const last = groups[groups.length - 1];
      if (last) last.children.push(node);
      else groups.push({ parent: null, children: [node] });
    }
  }
  return groups;
}

/** Returns clamped, ascending 1-based page numbers for an outline section. */
export function outlineSectionPages(startPage: number, endPage: number, maxPage: number): number[] {
  if (maxPage < 1) return [];
  const lo = Math.max(1, Math.min(maxPage, Math.floor(Math.min(startPage, endPage))));
  const hi = Math.max(lo, Math.min(maxPage, Math.floor(Math.max(startPage, endPage))));
  const out: number[] = [];
  for (let p = lo; p <= hi; p++) out.push(p);
  return out;
}

/**
 * Updates a sorted page selection from an outline section:
 * - "replace": selects exactly that section's pages
 * - "toggle": removes those pages if all of them are already selected, otherwise unions them in
 */
export function mergePageRangeSelection(
  currentPages: readonly number[],
  startPage: number,
  endPage: number,
  maxPage: number,
  mode: "replace" | "toggle",
): number[] {
  const section = outlineSectionPages(startPage, endPage, maxPage);
  if (!section.length) return [...currentPages].sort((a, b) => a - b);
  if (mode === "replace") return section;

  const set = new Set(currentPages.filter((p) => p >= 1 && p <= maxPage));
  const allSelected = section.every((p) => set.has(p));
  if (allSelected) {
    for (const p of section) set.delete(p);
  } else {
    for (const p of section) set.add(p);
  }
  return [...set].sort((a, b) => a - b);
}

/** Returns whether none, some, or all of an outline section's pages are in `selectedPages`. */
export function sectionSelectionState(
  selectedPages: ReadonlySet<number>,
  startPage: number,
  endPage: number,
  maxPage: number,
): "none" | "partial" | "full" {
  const section = outlineSectionPages(startPage, endPage, maxPage);
  if (!section.length || selectedPages.size === 0) return "none";
  let hits = 0;
  for (const p of section) {
    if (selectedPages.has(p)) hits++;
  }
  if (hits === 0) return "none";
  return hits === section.length ? "full" : "partial";
}

