// Import Bank V2 shared multi-page evidence reconstructor.
// Keeps an open QuestionRecord per question across any number of pages/captures, accounts for 100% of
// source regions, reconciles option runs & visual checkmarks without losing earlier evidence, handles
// split options/tables/explanations/exhibits/same-page boundaries, and holds unlinked figures in a tray.

import { LETTERS, uid } from "../../util/id";
import { buildVocabulary, cleanExtractedText, deglueText } from "../cleanText";
import type { BBox } from "../figures";
import { hammingDistance } from "../figures";
import {
  applyAnswerKey,
  applyExplanations,
  inferKeyFromExplanation,
  paragraphise,
  parseAnswerKey,
  parseExplanationsText,
  parseQuestionsText,
  parseScopedAnswerKey,
  splitLeadIn,
  stripChoiceDecorations,
  tidy,
  type ParsedExplanation,
} from "../parseText";
import type { VisualMarkAnalysis } from "../visualMarks";
import { buildImportManifest } from "./manifest";
import type {
  CandidateOwner,
  ImportManifest,
  KeyEvidence,
  QuestionRecord,
  ReconstructedQuestion,
  SourceRegion,
  TrackedFigure,
  UnassignedMediaItem,
} from "./types";

export interface ReconstructPageInput {
  page: number;
  text: string;
  imageIndex?: number;
  sourceId?: string;
  visualMarks?: VisualMarkAnalysis | null;
  figures?: TrackedFigure[];
  /** Set when an exact pixel-identical capture was deduplicated into an earlier page (kept as an alias, never silently dropped). */
  duplicateOfPage?: number;
  /** True when the screen is an enlarged exhibit / modal overlay (e.g. UWorld Exhibit Display or AMBOSS fullscreen viewer). */
  isExhibitScreen?: boolean;
  /** Optional background option texts glimpsed behind a modal overlay (used for AMBOSS overlay ownership matching). */
  backgroundOptionTexts?: string[];
  /** Optional perceptual hash (bigint encoded as hex string) for thumbnail-to-enlarged matching. */
  thumbnailHash?: string;
}

export interface ReconstructResult {
  questions: ReconstructedQuestion[];
  records: QuestionRecord[];
  regions: SourceRegion[];
  unassignedFigures: UnassignedMediaItem[];
  manifest: ImportManifest;
}

const normText = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const normCompact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const HEADER_ITEM_RE = /^\s*(?:exam\s+section\s*\d+\s*:\s*)?(?:item|question)\s+#?(\d{1,3})(?:\s+of\s+(\d{1,3})\b.*|\s*[:.]?\s*)$/i;
const HEADER_ID_RE = /^\s*(?:question\s*(?:id|1d|ld|w)|qid)\s*[:#.]?\s*(\d{3,8})\b/i;
const EXHIBIT_SCREEN_RE = /^\s*(?:exhibit\s+display|image\s+viewer|enlarged\s+image|caption\s*:?)\s*$/i;
const CONTINUATION_BANNER_RE =
  /^\s*(?:continued(?:\s+from\s+(?:the\s+)?previous\s+page)?|(?:question|item)\s+#?\d{1,3}\s*(?:\(?\s*cont(?:inued|\.)?\s*\)?)|\(?\s*cont(?:inued|\.)?\s*\)?)\s*$/i;
const ATTENDING_TIP_RE = /^\s*(?:attending\s+tip|teaching\s+point|key\s+takeaway)\s*:?\s*(.*)$/i;
const EXPLANATION_START_RE = /^\s*(?:answer\s*(?:&|and)\s*)?explanations?\s*:?\s*(.*)$/i;
const OBJECTIVE_RE = /^\s*(?:educational\s+objective|learning\s+objective|bottom\s+line)\s*:?\s*(.*)$/i;
const KEY_CUE_ONLY_RE = /^\s*(?:the\s+)?correct\s+answer(?:\s+is)?\s*:?\s*$/i;
const KEY_INLINE_RE = /^\s*(?:(?:the\s+)?correct\s+answer|answer)\s*(?:is|:|-)\s*\(?([A-J])\)?(?:\s*$|\s*[.):\-–—]\s*)/i;
const BARE_KEY_LETTER_RE = /^\s*\(?([A-J])\)?(?:\s*$|\s*[.):\-–—]\s+)/;
const OPTION_ROW_RE = /^\s*([✓✔✗✘✕×•○●□■]?)\s*(?:(?:[0Oo©®@]\.?|\(\)|\[\])\s+)?\(?([A-J])\s*[.):](?:\s*(.*))?$/;
const NUMBERED_Q_RE = /^\s*(\d{1,3})\s*[.)]\s+(\S.*)$/;
const CHROME_LINE_RE =
  /^\s*(?:mark|previous|next|full\s*screen|tutorial|lab\s*values|notes|calculator|reverse\s*colou?r|text\s*zoom|settings|tutor|timed|untimed|feedback|suspend|end\s*block|block\s*time\s*(?:remaining|elapsed).*|time\s*spent.*|\d{1,3}\s*mins?,?\s*\d{1,2}\s*secs?|\d{1,3}\s*%\s*(?:answered\s*correctly)?|answered\s*correctly|last\s*updated.*|copyright\b.*|.*all\s*rights\s*reserved\.?|(?:in)?correct|omitted|page\s+\d+(?:\s+of\s+\d+)?|national\s+board\s+of\s+medical\s+examiners)\s*$/i;

const COMMON_WORDS = new Set([
  "which", "following", "patient", "patients", "likely", "these", "there", "their", "about", "after", "before",
  "other", "figure", "image", "caption", "explanation", "choice", "choices", "shows", "shown", "normal",
  "correct", "incorrect", "answer", "question", "exhibit", "display", "table", "study", "studies",
]);

/** Distinctive tokens including medical acronyms (HIV, DNA, tRNA, ECG, CT, ABG, etc.) and words ≥ 5 chars. */
export function distinctiveTokens(text: string): Set<string> {
  const out = new Set<string>();
  // Preserve uppercase/mixed medical acronyms (e.g. HIV, tRNA, mRNA, DNA, ECG, CT, ABG, Lynch)
  for (const m of text.matchAll(/\b(?:[a-z]?[A-Z]{2,6}\d*|[A-Z][a-z]{3,})\b/g)) {
    const t = m[0].toLowerCase().replace(/s$/, "");
    if (t.length >= 3 && !COMMON_WORDS.has(t)) out.add(t);
  }
  for (const w of normText(text).split(" ")) {
    const stem = w.replace(/s$/, "");
    if (stem.length >= 5 && !COMMON_WORDS.has(stem)) out.add(stem);
  }
  return out;
}

function sameOptionText(a: string, b: string): boolean {
  const x = normCompact(a);
  const y = normCompact(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x))) return true;
  return false;
}

function parseHexHash(hex?: string): bigint | null {
  if (!hex) return null;
  try {
    return BigInt(hex.startsWith("0x") ? hex : `0x${hex}`);
  } catch {
    return null;
  }
}

/** Joins two overlapping prose/table blocks without duplicating repeated boundary lines. */
export function joinOverlappingText(a: string, b: string): string {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta) return tb;
  if (!tb) return ta;
  if (ta.includes(tb)) return ta;
  if (tb.includes(ta)) return tb;

  const linesA = ta.split("\n");
  const linesB = tb.split("\n");
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const nonEmptyA = linesA.map(norm).filter(Boolean);
  const nonEmptyBIdx: number[] = [];
  for (let i = 0; i < linesB.length && nonEmptyBIdx.length < 10; i++) {
    if (linesB[i].trim()) nonEmptyBIdx.push(i);
  }
  const maxK = Math.min(nonEmptyA.length, nonEmptyBIdx.length, 10);
  for (let k = maxK; k >= 1; k--) {
    const tail = nonEmptyA.slice(-k);
    const head = nonEmptyBIdx.slice(0, k).map((idx) => norm(linesB[idx]));
    if (k === 1 && head[0].length < 24) continue;
    if (tail.every((t, i) => t === head[i])) {
      const rest = linesB.slice(nonEmptyBIdx[k - 1] + 1).join("\n").trim();
      return rest ? `${ta}\n${rest}` : ta;
    }
  }
  // If B starts with a Markdown table header row that matches A's table header row (split table across pages), drop repeated header + separator
  if (linesA.some((l) => /^\s*\|/.test(l)) && /^\s*\|/.test(linesB[0] ?? "")) {
    const firstHeaderA = linesA.find((l) => /^\s*\|/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l));
    if (firstHeaderA && norm(firstHeaderA) === norm(linesB[0])) {
      const drop = /^\s*\|[\s:|-]+\|\s*$/.test(linesB[1] ?? "") ? 2 : 1;
      const rest = linesB.slice(drop).join("\n").trim();
      return rest ? `${ta}\n${rest}` : ta;
    }
  }
  return `${ta}\n${tb}`;
}

function addKeyEvidence(rec: QuestionRecord, ev: KeyEvidence) {
  // Align shuffled option letter by optionText when available
  let targetLetter = ev.letter;
  if (ev.optionText && rec.options.size > 0) {
    const curAtLetter = rec.options.get(ev.letter);
    if (!curAtLetter || !sameOptionText(curAtLetter.text, ev.optionText)) {
      const matches = [...rec.options.values()].filter((o) => sameOptionText(o.text, ev.optionText!));
      if (matches.length === 1) targetLetter = matches[0].id;
    }
  }
  const normalizedEv: KeyEvidence = { ...ev, letter: targetLetter };
  const duplicate = rec.keyEvidence.some(
    (k) => k.letter === normalizedEv.letter && k.source === normalizedEv.source && k.page === normalizedEv.page && k.regionId === normalizedEv.regionId,
  );
  if (!duplicate) rec.keyEvidence.push(normalizedEv);

  // Recompute conflicts across all verified sources
  const verifiedLetters = [...new Set(rec.keyEvidence.filter((k) => k.verified).map((k) => k.letter))].sort();
  if (verifiedLetters.length > 1) {
    rec.keyConflicts = verifiedLetters;
  }
}

function mergeOptionIntoRecord(
  rec: QuestionRecord,
  opt: {
    id: string;
    text: string;
    rawText?: string;
    page?: number;
    regionId?: string;
    obscured?: boolean;
    peerPercent?: number;
    isSelectedRadio?: boolean;
    hasRedX?: boolean;
    isStruckThrough?: boolean;
  },
) {
  const existing = rec.options.get(opt.id);
  const cleanText = opt.text.trim();
  if (!existing) {
    rec.options.set(opt.id, {
      id: opt.id,
      text: cleanText,
      rawText: opt.rawText ?? cleanText,
      sourcePages: opt.page != null ? [opt.page] : [],
      regionIds: opt.regionId ? [opt.regionId] : [],
      obscured: opt.obscured,
      peerPercent: opt.peerPercent,
      isSelectedRadio: opt.isSelectedRadio,
      hasRedX: opt.hasRedX,
      isStruckThrough: opt.isStruckThrough,
    });
    return;
  }
  if (opt.page != null && !existing.sourcePages.includes(opt.page)) existing.sourcePages.push(opt.page);
  if (opt.regionId && !existing.regionIds.includes(opt.regionId)) existing.regionIds.push(opt.regionId);
  if (opt.peerPercent != null && existing.peerPercent == null) existing.peerPercent = opt.peerPercent;
  if (opt.isSelectedRadio) existing.isSelectedRadio = true;
  if (opt.hasRedX) existing.hasRedX = true;
  if (opt.isStruckThrough) existing.isStruckThrough = true;

  // Prefer unobscured text over obscured text; never overwrite clean wording with noisy/truncated OCR
  if (cleanText && cleanText !== existing.text) {
    if (existing.obscured && !opt.obscured) {
      existing.text = cleanText;
      existing.obscured = false;
    } else if (!opt.obscured && existing.text.length < cleanText.length && sameOptionText(existing.text, cleanText)) {
      existing.text = cleanText;
    } else if (!opt.obscured && !sameOptionText(existing.text, cleanText)) {
      const nums = (s: string) => (s.match(/[+-]?\d+(?:\.\d+)?/g) ?? []).join(",");
      const hasNeg = (s: string) => /\b(?:not|no|never|without|except|absent|negative|decreased|increased)\b/i.test(s);
      if (nums(existing.text) !== nums(cleanText) || hasNeg(existing.text) !== hasNeg(cleanText)) {
        existing.textConflicts = [...new Set([...(existing.textConflicts ?? []), existing.text, cleanText])];
      }
    }
  }
}

function createRecord(opts: {
  blockScope: number;
  captureOrder: number;
  externalId?: string;
  itemNumber?: number;
  page: number;
  imageIndex?: number;
}): QuestionRecord {
  return {
    recordId: `rec_${opts.captureOrder + 1}${opts.externalId ? `_${opts.externalId}` : opts.itemNumber != null ? `_q${opts.itemNumber}` : ""}`,
    blockScope: opts.blockScope,
    captureOrder: opts.captureOrder,
    externalId: opts.externalId,
    verifiedExternalIds: opts.externalId ? [opts.externalId] : [],
    itemNumber: opts.itemNumber,
    sourcePages: opts.page > 0 ? [opts.page] : [],
    exhibitPages: [],
    sourceImages: opts.imageIndex != null ? [opts.imageIndex] : [],
    regionIds: [],
    stem: "",
    leadIn: "",
    tables: [],
    optionRuns: [],
    options: new Map(),
    keyEvidence: [],
    keyConflicts: [],
    explanationParts: [],
    choiceExplanations: new Map(),
    figures: [],
    clippedEdges: [],
    missingOptionLabels: [],
    warnings: [],
  };
}

function recordOwnsPage(rec: QuestionRecord, page: number, imageIndex?: number) {
  if (page > 0 && !rec.sourcePages.includes(page)) rec.sourcePages.push(page);
  if (imageIndex != null && !rec.sourceImages.includes(imageIndex)) rec.sourceImages.push(imageIndex);
}

/**
 * Reconstructs questions from multi-page inputs (PDF text, OCR'd screenshot PDFs, or screenshot pages)
 * using persistent open QuestionRecords and explicit region provenance.
 */
export function reconstructQuestionsV2(
  pages: ReconstructPageInput[],
  opts: {
    extraKey?: string;
    extraExplanations?: string;
    sourceKind?: "pdf" | "screenshot" | "text";
  } = {},
): ReconstructResult {
  const sourceKind = opts.sourceKind ?? "pdf";
  const allRawText = [
    ...pages.map((p) => p.text),
    opts.extraExplanations ?? "",
  ].join("\n");
  const vocab = buildVocabulary(cleanExtractedText(allRawText));

  const regions: SourceRegion[] = [];
  const records: QuestionRecord[] = [];
  const byExternalId = new Map<string, QuestionRecord>();
  const unassignedFigures: UnassignedMediaItem[] = [];
  const deferredFigures: { fig: TrackedFigure; page: number; imageIndex?: number; pageExternalId?: string; pageText: string; backgroundOptions?: string[]; thumbnailHash?: string; isExhibit?: boolean }[] = [];

  let blockScope = 1;
  let lastItemTotal: number | undefined;
  let active: QuestionRecord | null = null;
  let readingOrder = 0;

  const pushRegion = (r: Omit<SourceRegion, "regionId" | "readingOrder">): SourceRegion => {
    const reg: SourceRegion = {
      ...r,
      regionId: `p${r.page}:r${++readingOrder}`,
      readingOrder,
    };
    regions.push(reg);
    return reg;
  };

  // Detect any trailing Answers & Explanations / Answer Key section across the tail pages
  const combinedAnnotated = pages.map((p) => `[PDF page ${p.page}]\n${deglueText(cleanExtractedText(p.text), vocab).text}`).join("\n");
  const trailingExps: ParsedExplanation[] = [];
  let scopedKeys: Record<number, string> = {};

  if (opts.extraExplanations?.trim()) {
    const cleanedExp = deglueText(cleanExtractedText(opts.extraExplanations), vocab).text;
    trailingExps.push(...parseExplanationsText(cleanedExp));
    scopedKeys = { ...scopedKeys, ...parseScopedAnswerKey(cleanedExp) };
  }
  if (opts.extraKey?.trim()) {
    scopedKeys = { ...scopedKeys, ...parseAnswerKey(opts.extraKey) };
  }

  // Track trailing key-only / explanation-only pages
  const TRAILING_HEADER_RE =
    /^\s*(?:answers?\s+(?:and|&)\s+explanations?|answer\s+key(?:\s+(?:and|&)\s+explanations?)?|answer\s+explanations?|explanations?\s+and\s+answers?|correct\s+answers|solutions?\s*(?:&|and)?\s*explanations?|key\s*:)\s*$/i;
  let trailingSectionStartPage: number | null = null;
  for (let idx = pages.length - 1; idx >= 0; idx--) {
    const p = pages[idx];
    const clean = deglueText(cleanExtractedText(p.text), vocab).text;
    const lines = clean.split("\n");
    if (lines.some((l) => TRAILING_HEADER_RE.test(l))) {
      // Ensure no subsequent page has full multi-choice questions (A..B..C)
      const tailSlice = pages.slice(idx).map((x) => x.text).join("\n");
      const hasFullQ = /(?:^|\n)\s*A\s*[.)]\s+\S[\s\S]{0,600}\n\s*B\s*[.)]\s+\S[\s\S]{0,600}\n\s*C\s*[.)]\s+\S/.test(tailSlice);
      if (!hasFullQ) {
        trailingSectionStartPage = p.page;
        break;
      }
    }
  }

  for (const pageInput of pages) {
    const pageNum = pageInput.page;
    const sourceId = pageInput.sourceId ?? `page-${pageNum}`;

    // Exact duplicate capture: record region as "repeated" alias, never silently drop!
    if (pageInput.duplicateOfPage != null) {
      pushRegion({
        sourceId,
        sourceKind,
        page: pageNum,
        imageIndex: pageInput.imageIndex,
        role: "unknown",
        rawText: pageInput.text.slice(0, 200),
        disposition: "repeated",
        duplicateOfRegionId: `p${pageInput.duplicateOfPage}:r1`,
        ownerRecordId: active?.recordId,
        reason: `identical capture aliased to page ${pageInput.duplicateOfPage}`,
      });
      if (active) recordOwnsPage(active, pageNum, pageInput.imageIndex);
      continue;
    }

    const cleanedText = deglueText(cleanExtractedText(pageInput.text), vocab).text;

    // Trailing Answer Key / Explanations section pages
    if (trailingSectionStartPage != null && pageNum >= trailingSectionStartPage) {
      const reg = pushRegion({
        sourceId,
        sourceKind,
        page: pageNum,
        imageIndex: pageInput.imageIndex,
        role: "key_section",
        rawText: cleanedText,
        disposition: "assigned",
        reason: "trailing answer key / explanations section",
      });
      const exps = parseExplanationsText(`[PDF page ${pageNum}]\n${cleanedText}`);
      trailingExps.push(...exps);
      scopedKeys = { ...scopedKeys, ...parseScopedAnswerKey(cleanedText) };
      if (!exps.length && !Object.keys(parseScopedAnswerKey(cleanedText)).length) {
        reg.disposition = "pending_review";
        reg.reason = "trailing section page yielded no key or explanation";
      }
      for (const f of pageInput.figures ?? []) {
        deferredFigures.push({
          fig: { ...f, page: f.page ?? pageNum, placement: "explanation", placementSure: true },
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          pageText: cleanedText,
          thumbnailHash: f.thumbnailHash ?? pageInput.thumbnailHash,
        });
      }
      continue;
    }

    const rawLines = cleanedText.split("\n");
    let pageExternalId: string | undefined;
    let pageItemNumber: number | undefined;
    let pageItemTotal: number | undefined;
    let pageHasExhibitMarker = !!pageInput.isExhibitScreen;
    const contentLines: string[] = [];

    // First pass over page lines: extract headers, chrome, continuation banners, and exhibit cues
    for (const rawLine of rawLines) {
      const l = rawLine.trim();
      if (!l) {
        contentLines.push("");
        continue;
      }
      const itemM = l.match(HEADER_ITEM_RE);
      if (itemM) {
        pageItemNumber = Number(itemM[1]);
        if (itemM[2]) pageItemTotal = Number(itemM[2]);
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "header",
          rawText: l,
          itemNumber: pageItemNumber,
          disposition: "assigned",
          reason: "item header",
        });
        continue;
      }
      const idM = l.match(HEADER_ID_RE);
      if (idM) {
        pageExternalId = idM[1];
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "header",
          rawText: l,
          externalId: pageExternalId,
          disposition: "assigned",
          reason: "question ID header",
        });
        continue;
      }
      // Toolbar line containing Item X of Y and/or Question Id
      const inlineItem = l.match(/\b(?:item|question)\s+(\d{1,3})\s+of\s+(\d{1,3})\b/i);
      const inlineId = l.match(/\b(?:question\s*(?:id|1d|ld|w)|qid)\s*[:#.]?\s*(\d{3,8})\b/i);
      if ((inlineItem || inlineId) && CHROME_LINE_RE.test(l.replace(/\b(?:item|question)\s+\d+\s+of\s+\d+\b/gi, "").replace(/\b(?:question\s*id|qid)\s*[:#.]?\s*\d+\b/gi, "").trim() || "mark")) {
        if (inlineItem) {
          pageItemNumber = Number(inlineItem[1]);
          pageItemTotal = Number(inlineItem[2]);
        }
        if (inlineId) pageExternalId = inlineId[1];
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "header",
          rawText: l,
          externalId: pageExternalId,
          itemNumber: pageItemNumber,
          disposition: "assigned",
          reason: "toolbar header with ID/item number",
        });
        continue;
      }
      if (EXHIBIT_SCREEN_RE.test(l)) {
        pageHasExhibitMarker = true;
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "exhibit_modal",
          rawText: l,
          externalId: pageExternalId,
          itemNumber: pageItemNumber,
          disposition: "assigned",
          reason: "exhibit modal banner",
        });
        continue;
      }
      if (CONTINUATION_BANNER_RE.test(l)) {
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "continuation_banner",
          rawText: l,
          disposition: "ignored_chrome",
          reason: "recognized continuation banner",
        });
        continue;
      }
      if (CHROME_LINE_RE.test(l)) {
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "chrome",
          rawText: l,
          disposition: "ignored_chrome",
          reason: "app toolbar / results bar / page chrome",
        });
        continue;
      }
      contentLines.push(rawLine);
    }

    // Track block scope changes (e.g. ENT: 1–10 of 33, 33–11 of 33, then 1 of 1 ID 19130, then 1 of 1 ID 21438)
    if (pageItemTotal != null && lastItemTotal != null && pageItemTotal !== lastItemTotal) {
      blockScope++;
    }
    if (pageItemTotal != null) lastItemTotal = pageItemTotal;

    // Route this page to an existing QuestionRecord or open a new one!
    const routeToRecord = (extId?: string, itemNum?: number, forceNew = false): QuestionRecord => {
      if (extId) {
        const existing = byExternalId.get(extId);
        if (existing) {
          if (itemNum != null && existing.itemNumber == null) existing.itemNumber = itemNum;
          recordOwnsPage(existing, pageNum, pageInput.imageIndex);
          return existing;
        }
        // Different verified externalId ALWAYS forbids merging into active!
        if (active && active.externalId && active.externalId !== extId) {
          active.pendingKeyCue = undefined;
          if (itemNum != null && active.itemNumber === itemNum) blockScope++;
        }
        const rec = createRecord({ blockScope, captureOrder: records.length, externalId: extId, itemNumber: itemNum, page: pageNum, imageIndex: pageInput.imageIndex });
        records.push(rec);
        byExternalId.set(extId, rec);
        return rec;
      }
      if (!forceNew && active) {
        if (itemNum == null || active.itemNumber == null || active.itemNumber === itemNum) {
          if (itemNum != null && active.itemNumber == null) active.itemNumber = itemNum;
          recordOwnsPage(active, pageNum, pageInput.imageIndex);
          return active;
        }
      }
      // New item number or forced new record
      if (active) active.pendingKeyCue = undefined;
      const rec = createRecord({ blockScope, captureOrder: records.length, itemNumber: itemNum, page: pageNum, imageIndex: pageInput.imageIndex });
      records.push(rec);
      return rec;
    };

    const nonEmptyContent = contentLines.filter((l) => l.trim());

    // Pure exhibit screen (no substantial prose/options, e.g. UWorld Exhibit Display or AMBOSS enlarged figure)
    const isPureExhibit =
      pageHasExhibitMarker &&
      nonEmptyContent.length <= 4 &&
      !nonEmptyContent.some((l) => OPTION_ROW_RE.test(l) || EXPLANATION_START_RE.test(l));

    if (isPureExhibit) {
      if (pageExternalId) {
        active = routeToRecord(pageExternalId, pageItemNumber);
        if (!active.exhibitPages.includes(pageNum)) active.exhibitPages.push(pageNum);
      } else if (pageItemNumber != null && active && active.itemNumber === pageItemNumber) {
        recordOwnsPage(active, pageNum, pageInput.imageIndex);
        if (!active.exhibitPages.includes(pageNum)) active.exhibitPages.push(pageNum);
      }
      // Never create a fake question from an exhibit screen; defer figures for strict ownership matching!
      const figsToDefer = pageInput.figures?.length
        ? pageInput.figures
        : pageInput.imageIndex != null
          ? [{ imageIndex: pageInput.imageIndex, bbox: [0, 0, 1, 1] as BBox, caption: nonEmptyContent[0] || "Exhibit", page: pageNum, placement: "explanation" as const, placementSure: true }]
          : [];
      for (const f of figsToDefer) {
        deferredFigures.push({
          fig: { ...f, page: f.page ?? pageNum, placement: f.placement ?? "explanation", placementSure: f.placementSure ?? true },
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          pageExternalId,
          pageText: nonEmptyContent.join(" "),
          backgroundOptions: pageInput.backgroundOptionTexts,
          thumbnailHash: f.thumbnailHash ?? pageInput.thumbnailHash,
          isExhibit: true,
        });
      }
      if (!figsToDefer.length && nonEmptyContent.length) {
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "exhibit_modal",
          rawText: nonEmptyContent.join("\n"),
          externalId: pageExternalId,
          disposition: pageExternalId ? "assigned" : "pending_review",
          ownerRecordId: pageExternalId ? byExternalId.get(pageExternalId)?.recordId : undefined,
          reason: pageExternalId ? "exhibit screen owned by externalId" : "exhibit screen awaiting ownership match",
        });
      }
      continue;
    }

    // If page has no text content at all (e.g. bare image screenshot), defer its figures without inventing a question!
    if (!nonEmptyContent.length) {
      if (pageExternalId) {
        active = routeToRecord(pageExternalId, pageItemNumber);
        if (!active.exhibitPages.includes(pageNum)) active.exhibitPages.push(pageNum);
      }
      for (const f of pageInput.figures ?? []) {
        deferredFigures.push({
          fig: { ...f, page: f.page ?? pageNum, placement: f.placement ?? "explanation", placementSure: f.placementSure ?? false },
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          pageExternalId,
          pageText: f.caption ?? "",
          backgroundOptions: pageInput.backgroundOptionTexts,
          thumbnailHash: f.thumbnailHash ?? pageInput.thumbnailHash,
          isExhibit: pageHasExhibitMarker,
        });
      }
      if (!pageInput.figures?.length) {
        pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "unknown",
          rawText: "",
          disposition: "ignored_chrome",
          reason: "empty page",
        });
      }
      continue;
    }

    // Route header identity if present
    if (pageExternalId || pageItemNumber != null) {
      active = routeToRecord(pageExternalId, pageItemNumber);
    }

    // Process content lines sequentially, supporting mid-page question splits (Q1 ends, Q2 begins on the SAME page!)
    let mode: "stem" | "options" | "explanation" =
      active && active.explanationParts.length > 0 && !pageExternalId && pageItemNumber == null
        ? "explanation"
        : active && active.options.size > 0 && !active.optionsComplete && active.explanationParts.length === 0
          ? "options"
          : "stem";
    let lastOptId: string | null = active && active.options.size > 0
      ? [...active.options.keys()].sort((a, b) => LETTERS.indexOf(a) - LETTERS.indexOf(b)).pop() ?? null
      : null;
    let lastOptHadPercent = false;
    let lastOptWasRepeated = false;

    // If this page starts with a new question header (same externalId repeated or new externalId), determine local mode cleanly
    if (active && (pageExternalId || pageItemNumber != null)) {
      if (active.explanationParts.length > 0) mode = "explanation";
      else if (active.options.size > 0 && !active.optionsComplete) mode = "options";
      else mode = "stem";
    }

    let stemBuf: string[] = [];
    let expBuf: string[] = [];
    let inFence = false;
    let currentRunChoices: { id: string; text: string; obscured?: boolean; peerPercent?: number }[] = [];
    let currentRunMarked: string | undefined;

    const flushBuffers = (target: QuestionRecord | null) => {
      if (!target) {
        stemBuf = [];
        expBuf = [];
        return;
      }
      if (stemBuf.length) {
        const text = stemBuf.join("\n").trim();
        if (text) {
          const reg = pushRegion({
            sourceId,
            sourceKind,
            page: pageNum,
            imageIndex: pageInput.imageIndex,
            role: "stem",
            rawText: text,
            externalId: target.externalId,
            itemNumber: target.itemNumber,
            disposition: "assigned",
            ownerRecordId: target.recordId,
          });
          target.regionIds.push(reg.regionId);
          // Reconcile stem + lead-in cleanly
          const combined = joinOverlappingText(target.leadIn ? `${target.stem}\n${target.leadIn}`.trim() : target.stem, text);
          const split = splitLeadIn(tidy(combined));
          target.stem = split.stem;
          target.leadIn = split.leadIn;
        }
        stemBuf = [];
      }
      if (expBuf.length) {
        const text = expBuf.join("\n").trim();
        if (text) {
          const reg = pushRegion({
            sourceId,
            sourceKind,
            page: pageNum,
            imageIndex: pageInput.imageIndex,
            role: "explanation",
            rawText: text,
            externalId: target.externalId,
            itemNumber: target.itemNumber,
            disposition: "assigned",
            ownerRecordId: target.recordId,
          });
          target.regionIds.push(reg.regionId);
          target.explanationParts.push({ page: pageNum, text, regionId: reg.regionId });
          target.explanationPage = target.explanationPage == null ? pageNum : Math.min(target.explanationPage, pageNum);
          target.explanationEndPage = target.explanationEndPage == null ? pageNum : Math.max(target.explanationEndPage, pageNum);
        }
        expBuf = [];
      }
      if (currentRunChoices.length) {
        target.optionRuns.push({
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          choices: currentRunChoices,
          markedCorrect: currentRunMarked,
          endOfListSeen: mode === "explanation",
        });
        target.optionsPage = pageNum;
        if (mode === "explanation") target.optionsComplete = true;
        currentRunChoices = [];
        currentRunMarked = undefined;
      }
    };

    for (let li = 0; li < contentLines.length; li++) {
      const rawLine = contentLines[li];
      const trimmed = rawLine.trim();

      if (/^\s*```/.test(trimmed)) {
        inFence = !inFence;
        if (mode === "explanation") expBuf.push(rawLine);
        else stemBuf.push(rawLine);
        continue;
      }
      if (inFence) {
        if (mode === "explanation") expBuf.push(rawLine);
        else stemBuf.push(rawLine);
        continue;
      }

      if (!trimmed) {
        if (mode === "explanation" && expBuf.length) expBuf.push("");
        else if (mode === "stem" && stemBuf.length) stemBuf.push("");
        continue;
      }

      // Check for a NEW numbered question starting mid-page (e.g. Q1 explanation finishes, "2. A 60-year-old..." begins on page 6!)
      const numQ = trimmed.match(NUMBERED_Q_RE);
      if (numQ && !pageExternalId) {
        const n = Number(numQ[1]);
        const restOfLine = numQ[2].trim();
        const isFirstQuestion = !active;
        const isNextNumber = active != null && (active.itemNumber != null ? n === active.itemNumber + 1 : n === records.length + 1);
        const isRestartAfterComplete = active != null && n === 1 && active.options.size >= 2 && (mode === "explanation" || active.explanationParts.length > 0);
        // Guard against numbered lab lines inside a stem ("1. Serum ferritin 8 ng/mL")
        const looksLikeNewQuestion =
          isFirstQuestion ||
          (isNextNumber && (active!.options.size >= 2 || mode === "explanation" || active!.explanationParts.length > 0)) ||
          isRestartAfterComplete;
        if (looksLikeNewQuestion) {
          flushBuffers(active);
          if (active) active.pendingKeyCue = undefined;
          active = routeToRecord(undefined, n, true);
          mode = "stem";
          lastOptId = null;
          stemBuf.push(restOfLine);
          continue;
        }
      }

      // Ensure an active record exists
      if (!active) {
        active = routeToRecord(pageExternalId, pageItemNumber);
      }

      // Check pending cross-page key cue: page 3 ended with "Correct answer", page 4 starts with "C"!
      if (active.pendingKeyCue) {
        const bareM = trimmed.match(BARE_KEY_LETTER_RE);
        if (bareM) {
          const letter = bareM[1].toUpperCase();
          const cue = active.pendingKeyCue;
          active.pendingKeyCue = undefined;
          const reg = pushRegion({
            sourceId,
            sourceKind,
            page: pageNum,
            imageIndex: pageInput.imageIndex,
            role: "key_cue",
            rawText: trimmed,
            externalId: active.externalId,
            disposition: "assigned",
            ownerRecordId: active.recordId,
            reason: `bound to key cue from page ${cue.page}`,
          });
          active.regionIds.push(reg.regionId);
          addKeyEvidence(active, {
            letter,
            source: "explicit-key",
            verified: true,
            page: pageNum,
            imageIndex: pageInput.imageIndex,
            regionId: reg.regionId,
            reason: `split across pages ${cue.page}→${pageNum}`,
          });
          active.optionsComplete = true;
          mode = "explanation";
          const trailing = trimmed.replace(BARE_KEY_LETTER_RE, "").trim();
          if (trailing) expBuf.push(trailing);
          continue;
        }
        // Any non-key line clears the pending cue so it never binds to a later question!
        active.pendingKeyCue = undefined;
      }

      // Attending tip (AMBOSS) — always stored separately from stem!
      const tipM = trimmed.match(ATTENDING_TIP_RE);
      if (tipM) {
        flushBuffers(active);
        const tipBody = tipM[1].trim();
        const reg = pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "tip",
          rawText: trimmed,
          externalId: active.externalId,
          disposition: "assigned",
          ownerRecordId: active.recordId,
        });
        active.regionIds.push(reg.regionId);
        if (tipBody && (!active.attendingTip || tipBody.length > active.attendingTip.length)) {
          active.attendingTip = tipBody;
        }
        mode = "explanation";
        continue;
      }

      // Key cue alone at end of page ("Correct answer")
      if (KEY_CUE_ONLY_RE.test(trimmed)) {
        flushBuffers(active);
        const reg = pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "key_cue",
          rawText: trimmed,
          externalId: active.externalId,
          disposition: "assigned",
          ownerRecordId: active.recordId,
        });
        active.regionIds.push(reg.regionId);
        active.pendingKeyCue = { page: pageNum, regionId: reg.regionId };
        active.optionsComplete = true;
        mode = "explanation";
        continue;
      }

      // Inline key ("Correct answer: C" or "Answer: B")
      const keyInlineM = trimmed.match(KEY_INLINE_RE);
      if (keyInlineM) {
        flushBuffers(active);
        const letter = keyInlineM[1].toUpperCase();
        const reg = pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "key_cue",
          rawText: trimmed,
          externalId: active.externalId,
          disposition: "assigned",
          ownerRecordId: active.recordId,
        });
        active.regionIds.push(reg.regionId);
        addKeyEvidence(active, {
          letter,
          source: "explicit-key",
          verified: true,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          regionId: reg.regionId,
        });
        active.optionsComplete = true;
        mode = "explanation";
        const afterKey = trimmed.replace(KEY_INLINE_RE, "").trim();
        if (afterKey) expBuf.push(afterKey);
        continue;
      }

      // Educational Objective
      const objM = trimmed.match(OBJECTIVE_RE);
      if (objM) {
        flushBuffers(active);
        mode = "explanation";
        const objBody = objM[1].trim() || (contentLines[li + 1]?.trim() ?? "");
        if (!objM[1].trim() && objBody) li++;
        const reg = pushRegion({
          sourceId,
          sourceKind,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          role: "objective",
          rawText: objBody ? `Educational objective: ${objBody}` : trimmed,
          externalId: active.externalId,
          disposition: "assigned",
          ownerRecordId: active.recordId,
        });
        active.regionIds.push(reg.regionId);
        if (objBody && (!active.educationalObjective || objBody.length > active.educationalObjective.length)) {
          active.educationalObjective = objBody;
        }
        expBuf.push(`Educational objective:\n${objBody}`);
        continue;
      }

      // Explanation heading
      const expM = trimmed.match(EXPLANATION_START_RE);
      if (expM) {
        flushBuffers(active);
        active.optionsComplete = active.options.size >= 2 ? true : active.optionsComplete;
        mode = "explanation";
        if (expM[1].trim()) expBuf.push(expM[1].trim());
        continue;
      }

      // Option row detection (supports A..J, ✓ prefix, radio noise, and split pages starting at C, D, E!)
      const optM = !/^\(\s*choices?\s+[A-J]/i.test(trimmed) ? trimmed.match(OPTION_ROW_RE) : null;
      if (optM) {
        const leadSym = optM[1] ?? "";
        const letter = optM[2];
        const dec = stripChoiceDecorations(optM[3] ?? "");
        const expectedNext = lastOptId ? LETTERS[LETTERS.indexOf(lastOptId) + 1] : "A";
        const isExpectedContinuation = letter === expectedNext;
        const isRepeatStart = letter === "A";
        const isKnownLabel = active.options.has(letter);
        const isValidOptionContext =
          isRepeatStart ||
          isExpectedContinuation ||
          (mode === "options" && LETTERS.indexOf(letter) > (lastOptId ? LETTERS.indexOf(lastOptId) : -1)) ||
          (isKnownLabel && mode !== "explanation");

        if (isValidOptionContext) {
          // Flush stem before starting options
          if (stemBuf.length) flushBuffers(active);
          if (isRepeatStart && currentRunChoices.length) {
            active.optionRuns.push({ page: pageNum, imageIndex: pageInput.imageIndex, choices: currentRunChoices, markedCorrect: currentRunMarked });
            currentRunChoices = [];
            currentRunMarked = undefined;
          }
          mode = "options";
          const cleanOpt = dec.clean || letter; // supports letter-only diagram choices ("A." → "A")
          const reg = pushRegion({
            sourceId,
            sourceKind,
            page: pageNum,
            imageIndex: pageInput.imageIndex,
            role: "option_row",
            rawText: trimmed,
            normalizedText: `${letter}. ${cleanOpt}`,
            externalId: active.externalId,
            disposition: "assigned",
            ownerRecordId: active.recordId,
          });
          active.regionIds.push(reg.regionId);

          const peerM = trimmed.match(/\(?(\d{1,3})\s*%\)?\s*$/);
          const peerPercent = peerM ? Number(peerM[1]) : undefined;
          const prevOpt = active.options.get(letter);
          const alreadyExisted = !!prevOpt && prevOpt.sourcePages.some((pg) => pg < pageNum);
          mergeOptionIntoRecord(active, {
            id: letter,
            text: cleanOpt,
            rawText: trimmed,
            page: pageNum,
            regionId: reg.regionId,
            peerPercent,
          });
          currentRunChoices.push({ id: letter, text: cleanOpt, peerPercent });

          const marked = /[✓✔]/.test(leadSym) || dec.markedCorrect;
          if (marked) {
            currentRunMarked = letter;
            addKeyEvidence(active, {
              letter,
              source: "printed-mark",
              verified: true,
              page: pageNum,
              imageIndex: pageInput.imageIndex,
              regionId: reg.regionId,
              optionText: cleanOpt,
            });
          }
          lastOptId = letter;
          lastOptHadPercent = peerPercent != null;
          lastOptWasRepeated = alreadyExisted;
          continue;
        }
      }

      // Wrapped continuation of an open option (including across a page break when B was cut mid-sentence!)
      if (mode === "options" && lastOptId && active.options.has(lastOptId)) {
        const expectedNext = LETTERS[LETTERS.indexOf(lastOptId) + 1];
        const upcoming = contentLines.slice(li + 1, li + 6).map((x) => x.trim()).filter(Boolean);
        const nextOptionFollows = expectedNext && upcoming.some((u) => {
          const um = u.match(OPTION_ROW_RE);
          return um && um[2] === expectedNext;
        });
        const curOpt = active.options.get(lastOptId)!;
        const knownNextOpt = expectedNext ? active.options.get(expectedNext) : undefined;
        const matchesKnownNext =
          !!knownNextOpt &&
          normCompact(knownNextOpt.text).length >= 5 &&
          normCompact(trimmed).includes(normCompact(knownNextOpt.text));
        const looksLikeGarbledRow = /^(?:[@%#*~^|\\✓✔✗✘]|[^A-Za-z0-9(\["'’\-])/.test(trimmed);
        const canWrap =
          !lastOptHadPercent &&
          !matchesKnownNext &&
          !looksLikeGarbledRow &&
          !(lastOptWasRepeated && !nextOptionFollows);
        const looksLikeWrap =
          canWrap &&
          ((nextOptionFollows && (!/[.?!]\s*$/.test(curOpt.text) || /^[a-z(,;)\-]/.test(trimmed) || trimmed.length < 120)) ||
            (!nextOptionFollows && trimmed.length < 100 && !/^\(\s*choices?\s+[A-J]/i.test(trimmed) && !/[.?!]\s+[A-Z(]/.test(trimmed) && !/[.?!]\s*$/.test(curOpt.text)));

        if (looksLikeWrap) {
          const dec = stripChoiceDecorations(trimmed);
          if (dec.clean && !curOpt.text.endsWith(dec.clean)) {
            curOpt.text = `${curOpt.text} ${dec.clean}`.trim();
          }
          if (dec.markedCorrect) {
            addKeyEvidence(active, {
              letter: lastOptId,
              source: "printed-mark",
              verified: true,
              page: pageNum,
              imageIndex: pageInput.imageIndex,
              optionText: curOpt.text,
            });
          }
          continue;
        }
        // If this is a checkmark-mangled next row matching a known option or OCR noise, record region without corrupting curOpt
        if (matchesKnownNext || looksLikeGarbledRow) {
          const reg = pushRegion({
            sourceId,
            sourceKind,
            page: pageNum,
            imageIndex: pageInput.imageIndex,
            role: "option_row",
            rawText: trimmed,
            externalId: active.externalId,
            disposition: "repeated",
            ownerRecordId: active.recordId,
            reason: matchesKnownNext ? `OCR-obscured repeat of option ${expectedNext}` : "OCR mark noise after option row",
          });
          active.regionIds.push(reg.regionId);
          continue;
        }
        // Otherwise options have ended and explanation (or prose) has started!
        if (/^\(\s*choices?\s+[A-J]/i.test(trimmed) || active.options.size >= 2) {
          active.optionsComplete = true;
          mode = "explanation";
        }
      }

      if (mode === "explanation") {
        // Capture System / Topic metadata lines cleanly
        const sysM = trimmed.match(/^\s*(?:system|organ\s+system)\s*:\s*([^\n]{2,60})/i);
        if (sysM && !active.systemHint) active.systemHint = sysM[1].trim();
        const topM = trimmed.match(/^\s*topic\s*:\s*([^\n]{2,100})/i);
        if (topM && !active.topicHint) active.topicHint = topM[1].trim();
        expBuf.push(rawLine);
      } else {
        // Table lines preserved verbatim in stem
        if (/^\s*\|/.test(trimmed)) active.tables.push(trimmed);
        stemBuf.push(rawLine);
      }
    }

    flushBuffers(active);

    // Apply visual mark evidence from this page (if pixel/OCR mark detector ran)
    if (pageInput.visualMarks && active) {
      const vm = pageInput.visualMarks;
      for (const row of vm.rows) {
        mergeOptionIntoRecord(active, {
          id: row.label,
          text: row.text,
          rawText: row.rawText,
          page: pageNum,
          obscured: row.labelCorruptedByMark,
          peerPercent: row.peerPercent,
          isSelectedRadio: row.isSelectedRadio,
          hasRedX: row.hasRedX,
          isStruckThrough: row.isStruckThrough,
        });
      }
      for (const ev of vm.keyEvidence) {
        addKeyEvidence(active, { ...ev, page: ev.page ?? pageNum, imageIndex: ev.imageIndex ?? pageInput.imageIndex });
      }
      for (const amb of vm.ambiguousMarks) {
        if (!active.warnings.includes(amb)) active.warnings.push(amb);
      }
      if (vm.clippedBottom && !active.clippedEdges.includes("bottom")) active.clippedEdges.push("bottom");
      if (vm.clippedTop && !active.clippedEdges.includes("top")) active.clippedEdges.push("top");
    }

    // Attach figures on this page (with explicit ownership & visibility separation)
    for (const f of pageInput.figures ?? []) {
      const figWithPage: TrackedFigure = {
        ...f,
        page: f.page ?? pageNum,
        sourcePages: f.sourcePages?.length ? f.sourcePages : [pageNum],
      };
      if (active && (pageExternalId || active.sourcePages.includes(pageNum))) {
        // Decide stem vs explanation: after options / on explanation page / exhibit modal → NEVER in stem!
        const inExp =
          pageHasExhibitMarker ||
          (active.explanationPage != null && pageNum >= active.explanationPage) ||
          (active.optionsPage != null && pageNum > active.optionsPage);
        const placement: "stem" | "explanation" =
          figWithPage.placement ?? (inExp ? "explanation" : active.options.size === 0 ? "stem" : "explanation");
        const placementSure = figWithPage.placementSure ?? (figWithPage.placement != null || inExp || active.options.size === 0);
        active.figures.push({ ...figWithPage, placement, placementSure, ownerReason: pageExternalId ? `externalId ${pageExternalId}` : `page ${pageNum}` });
      } else {
        deferredFigures.push({
          fig: figWithPage,
          page: pageNum,
          imageIndex: pageInput.imageIndex,
          pageExternalId,
          pageText: nonEmptyContent.join(" "),
          backgroundOptions: pageInput.backgroundOptionTexts,
          thumbnailHash: figWithPage.thumbnailHash ?? pageInput.thumbnailHash,
          isExhibit: pageHasExhibitMarker,
        });
      }
    }
  }

  // Resolve deferred / orphan exhibit & overlay figures via evidence ONLY (ID, thumbnail hash, background options, IDF-weighted unique caption/thumbnail tokens)
  const recordTextTokens = new Map<string, Set<string>>();
  const recordFigTokens = new Map<string, Set<string>>();
  const tokenDocFreq = new Map<string, number>();
  for (const rec of records) {
    const corpus = [
      rec.stem,
      rec.leadIn,
      rec.attendingTip,
      rec.educationalObjective,
      ...rec.explanationParts.map((e) => e.text),
      ...[...rec.options.values()].map((o) => o.text),
      ...rec.figures.map((f) => f.caption ?? ""),
    ]
      .filter(Boolean)
      .join(" ");
    const toks = distinctiveTokens(corpus);
    recordTextTokens.set(rec.recordId, toks);
    for (const t of toks) tokenDocFreq.set(t, (tokenDocFreq.get(t) ?? 0) + 1);
    const fToks = new Set<string>();
    for (const f of rec.figures) if (f.caption) distinctiveTokens(f.caption).forEach((t) => fToks.add(t));
    recordFigTokens.set(rec.recordId, fToks);
  }

  for (const item of deferredFigures) {
    // 1. Verified externalId match
    if (item.pageExternalId && byExternalId.has(item.pageExternalId)) {
      const owner = byExternalId.get(item.pageExternalId)!;
      owner.figures.push({
        ...item.fig,
        placement: "explanation",
        placementSure: true,
        ownerReason: `verified externalId ${item.pageExternalId}`,
      });
      if (!owner.exhibitPages.includes(item.page)) owner.exhibitPages.push(item.page);
      continue;
    }

    const candidates: CandidateOwner[] = [];
    const itemHash = parseHexHash(item.thumbnailHash);
    const itemTokens = distinctiveTokens(`${item.fig.caption ?? ""} ${item.pageText}`);

    for (const rec of records) {
      let score = 0;
      const reasons: string[] = [];

      // 2. Thumbnail perceptual hash match (e.g. AMBOSS Lynch thumbnail -> enlarged Lynch figure)
      if (itemHash != null) {
        const matchedThumb = rec.figures.some((rf) => {
          const rh = parseHexHash(rf.thumbnailHash);
          return rh != null && hammingDistance(itemHash, rh) <= 10;
        });
        if (matchedThumb) {
          score += 10;
          reasons.push("matching thumbnail hash");
        }
      }

      // 3. Background option text/order match (AMBOSS overlay with partially visible options behind it)
      if (item.backgroundOptions?.length && rec.options.size > 0) {
        const recOpts = [...rec.options.values()].map((o) => o.text);
        let hits = 0;
        for (const bg of item.backgroundOptions) {
          if (recOpts.some((ro) => sameOptionText(bg, ro))) hits++;
        }
        if (hits >= 2 || (hits === 1 && item.backgroundOptions.length === 1 && recOpts.length >= 2)) {
          score += hits * 4;
          reasons.push(`${hits} matching background option(s)`);
        }
      }

      // 4. IDF-weighted distinctive caption / medical acronym / thumbnail-caption overlap
      const recToks = recordTextTokens.get(rec.recordId) ?? new Set();
      const figToks = recordFigTokens.get(rec.recordId) ?? new Set();
      const overlap: string[] = [];
      for (const tok of itemTokens) {
        if (!recToks.has(tok)) continue;
        if ((tokenDocFreq.get(tok) ?? 1) === 1) {
          score += figToks.has(tok) ? 5 : 3;
          overlap.push(tok);
        }
      }
      if (overlap.length > 0) {
        reasons.push(`unique terms: ${overlap.slice(0, 4).join(", ")}`);
      }

      if (score > 0) {
        candidates.push({
          recordId: rec.recordId,
          externalId: rec.externalId,
          number: rec.itemNumber,
          score,
          reason: reasons.join("; "),
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    const second = candidates[1];
    const uniqueClearWinner = best && best.score >= 3 && (!second || best.score >= second.score + 2);

    if (uniqueClearWinner) {
      const owner = records.find((r) => r.recordId === best.recordId)!;
      owner.figures.push({
        ...item.fig,
        placement: "explanation",
        placementSure: true,
        ownerReason: best.reason,
      });
      if (!owner.exhibitPages.includes(item.page)) owner.exhibitPages.push(item.page);
    } else {
      // Hold in Unassigned Media Tray — NEVER force-attach by proximity alone and NEVER leak into stem!
      unassignedFigures.push({
        id: uid("um_"),
        imageIndex: item.imageIndex ?? item.fig.imageIndex,
        page: item.page,
        bbox: item.fig.bbox,
        caption: item.fig.caption,
        placement: "explanation",
        reason: best
          ? `ambiguous owner (${candidates.slice(0, 2).map((c) => `${c.recordId}:${c.score}`).join(" vs ")})`
          : "no verified ID, thumbnail, background option, or caption match",
        candidateOwners: candidates.slice(0, 3),
      });
      pushRegion({
        sourceId: `page-${item.page}`,
        sourceKind,
        page: item.page,
        imageIndex: item.imageIndex,
        role: "figure",
        rawText: item.fig.caption ?? "Unassigned figure",
        disposition: "pending_review",
        reason: "held in unassigned media tray (no defensible owner match)",
      });
    }
  }

  // Convert QuestionRecords to ReconstructedQuestion[]
  let questions: ReconstructedQuestion[] = records.map((rec) => {
    const orderedOpts = [...rec.options.values()].sort((a, b) => LETTERS.indexOf(a.id) - LETTERS.indexOf(b.id));
    const choices = orderedOpts.map((o) => ({ id: o.id, text: o.text }));

    // Check missing interior labels (e.g. A, B, D missing C; or C, D, E missing A, B)
    const missingLabels: string[] = [];
    if (orderedOpts.length > 0) {
      const maxIdx = LETTERS.indexOf(orderedOpts[orderedOpts.length - 1].id);
      const present = new Set(orderedOpts.map((o) => o.id));
      for (let k = 0; k <= maxIdx; k++) {
        if (!present.has(LETTERS[k])) missingLabels.push(LETTERS[k]);
      }
    }
    rec.missingOptionLabels = missingLabels;

    // Determine whether option list is credibly complete (don't assume a fixed count or fabricate missing rows!)
    const hasEndSignal = rec.optionsComplete === true || rec.explanationParts.length > 0 || rec.keyEvidence.some((k) => k.verified);
    const hasConflict = rec.keyConflicts.length > 1;
    const isPartial =
      choices.length < 2 ||
      missingLabels.length > 0 ||
      rec.clippedEdges.includes("bottom") ||
      (choices.length === 3 && !hasEndSignal);

    // Join explanation parts cleanly with overlapping-line deduplication across pages/exhibits!
    let explanation = "";
    for (const part of rec.explanationParts) {
      explanation = joinOverlappingText(explanation, part.text);
    }
    if (rec.attendingTip) {
      const tipBlock = `> **Attending tip:** ${rec.attendingTip}`;
      explanation = explanation ? `${tipBlock}\n\n${explanation}` : tipBlock;
    }
    const cleanExplanation = explanation ? paragraphise(tidy(explanation)) : undefined;

    // Derive answer key strictly from verified keyEvidence
    const verifiedEvidence = rec.keyEvidence.filter((k) => k.verified && choices.some((c) => c.id === k.letter));
    const verifiedLetters = [...new Set(verifiedEvidence.map((k) => k.letter))].sort();
    let correct: string | undefined;
    let keySource: KeyEvidence["source"] | undefined;
    if (verifiedLetters.length === 1 && !hasConflict) {
      correct = verifiedLetters[0];
      // Prefer visual-check > printed-mark > explicit-key > answer-key-section
      const priority: KeyEvidence["source"][] = ["user-confirmed", "visual-check", "printed-mark", "explicit-key", "answer-key-section"];
      keySource = verifiedEvidence.sort((a, b) => priority.indexOf(a.source) - priority.indexOf(b.source))[0].source;
    } else if (verifiedLetters.length > 1) {
      rec.keyConflicts = verifiedLetters;
    }

    const warnings = [...rec.warnings];
    for (const o of orderedOpts) {
      if (o.textConflicts?.length) warnings.push(`Option ${o.id} has conflicting readings: ${o.textConflicts.join(" vs ")}`);
    }
    if (missingLabels.length) warnings.push(`Missing option(s): ${missingLabels.join(", ")} — add or verify in review.`);
    if (choices.length < 2) warnings.push(`Only ${choices.length} option(s) found — incomplete capture.`);
    else if (isPartial && !missingLabels.length) warnings.push(`Only ${choices.length} option(s) visible without end-of-list confirmation — check if options were cut off.`);
    if (rec.keyConflicts.length > 1) warnings.push(`Conflicting answer keys (${rec.keyConflicts.join(" vs ")}) — confirm in review.`);
    if (!correct && !rec.keyConflicts.length) warnings.push("No answer — add an answer key or pick it in review.");
    if (!rec.leadIn) warnings.push("No lead-in question found.");

    const allPages = [...new Set([...rec.sourcePages, ...rec.exhibitPages])].sort((a, b) => a - b);
    return {
      recordId: rec.recordId,
      number: rec.itemNumber,
      externalId: rec.externalId,
      sourcePage: allPages[0],
      endPage: allPages[allPages.length - 1],
      sourcePages: allPages,
      ...(rec.exhibitPages.length ? { exhibitPages: [...new Set(rec.exhibitPages)].sort((a, b) => a - b) } : {}),
      ...(rec.sourceImages.length ? { sourceImages: [...new Set(rec.sourceImages)].sort((a, b) => a - b) } : {}),
      stem: rec.stem,
      leadIn: rec.leadIn,
      choices,
      correct,
      ...(keySource && correct ? { keySource } : {}),
      ...(rec.keyEvidence.length ? { keyEvidence: rec.keyEvidence } : {}),
      ...(rec.keyConflicts.length > 1 ? { keyConflicts: rec.keyConflicts } : {}),
      ...(rec.attendingTip ? { attendingTip: rec.attendingTip } : {}),
      explanation: cleanExplanation && cleanExplanation.length > 20 ? cleanExplanation : undefined,
      ...(rec.educationalObjective ? { educationalObjective: rec.educationalObjective } : {}),
      ...(rec.systemHint ? { systemHint: rec.systemHint } : {}),
      ...(rec.topicHint ? { topicHint: rec.topicHint } : {}),
      ...(rec.optionsPage != null ? { optionsPage: rec.optionsPage } : {}),
      lastOptionText: choices[choices.length - 1]?.text,
      ...(rec.explanationPage != null ? { explanationPage: rec.explanationPage, explanationEndPage: rec.explanationEndPage ?? rec.explanationPage } : {}),
      ...(rec.figures.length ? { figures: rec.figures } : {}),
      optionsComplete: !isPartial,
      ...(missingLabels.length ? { missingOptionLabels: missingLabels } : {}),
      partial: isPartial,
      warnings,
    };
  });

  // Fallback: if V2 structured stream saw a single-line inline-option pasted question (e.g. "1. Stem? A) x B) y C) z"),
  // parseQuestionsText handles inline options cleanly — preserve any questions missed only if records was empty.
  if (!questions.length && combinedAnnotated.trim()) {
    questions = parseQuestionsText(combinedAnnotated) as ReconstructedQuestion[];
  }

  if (trailingExps.length) {
    questions = applyExplanations(questions, trailingExps) as ReconstructedQuestion[];
  }
  if (Object.keys(scopedKeys).length) {
    questions = applyAnswerKey(questions, scopedKeys) as ReconstructedQuestion[];
  }
  questions = questions.map((q) => inferKeyFromExplanation(q) as ReconstructedQuestion);

  const manifest = buildImportManifest(questions, {
    engine: "v2",
    totalPages: pages.length,
    regions,
    unassignedMedia: unassignedFigures,
  });

  return { questions, records, regions, unassignedFigures, manifest };
}

/** Convenience wrapper for raw text (pasted or page-annotated) using V2 reconstruction. */
export function parseDocumentV2(
  rawInput: string,
  extraKey = "",
  extraExplanations = "",
): ReconstructResult {
  const pageBlocks = rawInput.split(/(?=^\s*\[PDF page \d+\]\s*$)/im);
  const pages: ReconstructPageInput[] = [];
  let autoPage = 1;
  for (const blk of pageBlocks) {
    const trimmed = blk.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^\[PDF page (\d+)\]\s*\n?([\s\S]*)$/i);
    if (m) {
      pages.push({ page: Number(m[1]), text: m[2] });
      autoPage = Number(m[1]) + 1;
    } else {
      pages.push({ page: autoPage++, text: trimmed });
    }
  }
  return reconstructQuestionsV2(pages, { extraKey, extraExplanations, sourceKind: "text" });
}
