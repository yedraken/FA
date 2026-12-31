// Fast local question parser (no AI, no tokens) for selectable-text PDFs and pasted questions.
// Splits numbered questions, A–J options, answers and explanations, and strips page furniture.

import { LETTERS } from "../util/id";
import { buildVocabulary, cleanExtractedText, deglueText } from "./cleanText";
import type { KeyEvidence, KeyEvidenceSource } from "./v2/types";

export interface ParsedFigure {
  /** Index of the source image (screenshot / rasterised page) the figure is cropped from */
  imageIndex: number;
  /** Normalised [x0, y0, x1, y1] in 0..1 */
  bbox: [number, number, number, number];
  caption?: string;
  /** Where the figure appears: with the question, or in the answer explanation */
  placement?: "stem" | "explanation";
  /** Optional source PDF page(s) for provenance */
  page?: number;
  sourcePages?: number[];
  /** True when placement is backed by strong layout/section evidence, false when uncertain */
  placementSure?: boolean;
}

export interface ParsedQuestion {
  number?: number;
  stem: string;
  leadIn: string;
  choices: { id: string; text: string }[];
  correct?: string;
  explanation?: string;
  externalId?: string;
  figures?: ParsedFigure[];
  /** PDF page where the question begins/ends when parsed from page-annotated PDF text */
  sourcePage?: number;
  endPage?: number;
  /** Explicit list of all pages contributing to this question (including non-contiguous & exhibit pages) */
  sourcePages?: number[];
  /** Pages that showed enlarged exhibits / teaching visuals for this question */
  exhibitPages?: number[];
  /** PDF page range where a later-page explanation for this question appears (for attaching explanation images) */
  explanationPage?: number;
  explanationEndPage?: number;
  /** Screenshots (indexes into the import's images) this question was pieced together from */
  sourceImages?: number[];
  /** PDF page holding the last answer option — figures below the options on this page belong to the explanation */
  optionsPage?: number;
  /** Last answer option's text, used to find where the options end on the page */
  lastOptionText?: string;
  /** How the key was found / verified */
  keySource?: KeyEvidenceSource;
  /** Structured key evidence collected across pages/captures */
  keyEvidence?: KeyEvidence[];
  /** Conflicting answer letters observed across different captures of the same question */
  keyConflicts?: string[];
  /** AMBOSS Attending tip stored separately from the question stem */
  attendingTip?: string;
  /** Whether the option list is confirmed complete (false when truncated/clipped without end-of-list) */
  optionsComplete?: boolean;
  /** Missing interior or known missing option labels (e.g. ["B"] or ["E"]) */
  missingOptionLabels?: string[];
  /** Fields manually edited/confirmed by the user that must survive retry / AI repair */
  userLockedFields?: string[];
  /** Optional metadata extracted locally from UWorld/AMBOSS headers (0 AI tokens) */
  systemHint?: string;
  topicHint?: string;
  educationalObjective?: string;
  warnings: string[];
}

export interface ParsedExplanation {
  number?: number;
  externalId?: string;
  correct?: string;
  explanation: string;
  educationalObjective?: string;
  systemHint?: string;
  topicHint?: string;
  sourcePage?: number;
  endPage?: number;
  figures?: ParsedFigure[];
}

const FURNITURE: RegExp[] = [
  /^\s*page\s+\d+(\s+of\s+\d+)?\s*$/i,
  /^\s*\d+\s*\/\s*\d+\s*$/,
  /national board of medical examiners/i,
  /^\s*(©|copyright|all rights reserved)/i,
  /\b(nbme\.org|uworld\.com|amboss\.com)\b/i,
  /^\s*(exam section|section)\s+\d+\s*:?\s*$/i,
  /^\s*time (remaining|spent|elapsed)\b/i,
  /^\s*(block|test) time\b/i,
  /^\s*(mark|flag|previous|next|submit|lab values|labs|calculator|notes|feedback|suspend|end block|full screen|tutorial|next question|previous question|show hint|key info|attending tip|answer statistics|hide answer statistics|folder|show answer|question session|amboss|qbank|peer responses?|report an issue|reverse colou?r|text zoom|settings|zoom|tutor|timed|untimed|exit|pause|end|help|feedback|lab|note)\s*$/i,
  /^\s*block time (remaining|elapsed)\b/i,
  // Results bar of answered UWorld screens: "Correct · 59% Answered correctly · 02 mins Time Spent · 02/15/2021 Last Updated"
  /^\s*(correct|incorrect|omitted|unanswered)\s*$/i,
  /^\s*\d{1,3}\s*%\s*$/,
  /^\s*(answered correctly|time spent|last updated)\s*$/i,
  /^\s*\d{1,2}\/\d{1,2}\/\d{2,4}\s*$/,
  /\b(answered correctly|time spent|last updated)\b.*\b(answered correctly|time spent|last updated)\b/i,
  /^\s*(\d+%?\s*)?(answered correctly|peer response|difficulty)\s*$/i,
  /^\s*\d+\s*(secs?|mins?|seconds|minutes)\s*$/i,
  /^\s*version\s*$/i,
  /^\s*[×✕✗✘x?+%©]\s*$/i,
];

const UI_WORDS = /\b(previous|next|mark|lab values|labs|calculator|notes|feedback|suspend|end block|tutorial|full screen|key info|attending tip|answer statistics|folder|show hint|show answer|reverse colou?r|text zoom|settings)\b/gi;

// Leading decorations some extractors/OCR emit before an option letter: radio buttons/check boxes (incl. Wingdings
// private-use glyphs, or Tesseract reading UWorld radio circles as "0 A." / "O B." / "() C."), markdown bullets and bold.
// Preserves any leading ✓ / ✔ checkmark so verified marks are never stripped!
const OPTION_LEAD = /^(\s*(?:[✓✔]\s*)?)(?:[-+*]\s+|[\u25A0-\u25FF\u2610-\u2612\u26AA\u26AB\u2022\u25E6\uF000-\uF8FF]\s*|(?:[0Oo©®@]\.?|\(\)|\[\])\s+)+(?=\(?\**[A-J]\**\s*[.):])/;

const CONTINUATION_BANNER_RE =
  /^\s*(?:continued(?:\s+from\s+(?:the\s+)?previous\s+page)?|(?:question|item)\s+#?\d{1,3}\s*(?:\(?\s*cont(?:inued|\.)?\s*\)?)|\(?\s*cont(?:inued|\.)?\s*\)?)\s*$/i;

function normalizeOptionLine(l: string): string {
  return l
    .replace(OPTION_LEAD, "$1")
    .replace(/^(\s*(?:[✓✔]\s*)?)\*\*\(?([A-J])\s*([.):])\*\*\s*/, "$1$2$3 ") // **A.** text
    .replace(/^(\s*(?:[✓✔]\s*)?)\*\*([A-J])\*\*\s*([.):])\s*/, "$1$2$3 ");
}

const TERMINATOR = /^\s*(the\s+)?(correct answer|answer|explanation|educational objective|bottom line|incorrect answers?|references?|subject|system|topic|copyright|choice [a-j] is|summary|learning objective)\b/i;

/** Normalises Unicode circled Latin letters (option badges) to standard A./A format. */
function normalizeCircledLetter(line: string): string {
  const lead = line.match(/^(\s*[✓✔✗✘✕×•○●□■]?\s*)([\u24B6-\u24BF])(\s+)(.+\S)\s*$/);
  if (lead) {
    const letter = String.fromCharCode(65 + (lead[2].charCodeAt(0) - 0x24b6));
    return `${lead[1]}${letter}. ${lead[4]}`;
  }
  return line.replace(/[\u24B6-\u24BF]/g, (ch) => String.fromCharCode(65 + (ch.charCodeAt(0) - 0x24b6)));
}

function cleanLines(raw: string): string[] {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2028\u2029]/g, "\n")
    .split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const rawLine of lines) {
    const trimmedRight = rawLine.replace(/\s+$/g, "");
    if (/^\s*```/.test(trimmedRight)) {
      inFence = !inFence;
      out.push(trimmedRight);
      continue;
    }
    if (inFence) {
      out.push(trimmedRight);
      continue;
    }
    const l = normalizeOptionLine(normalizeCircledLetter(trimmedRight));
    const pg = l.match(/^\s*\[PDF page (\d+)\]\s*$/i);
    if (pg) {
      out.push(`@@PAGE ${pg[1]}@@`);
      continue;
    }
    if (FURNITURE.some((r) => r.test(l))) continue;
    if ((l.match(UI_WORDS)?.length ?? 0) >= 3) {
      // A toolbar row captured from a screenshot/PDF print (NBME/UWorld/AMBOSS). It often carries
      // "Item 1 of 40" and/or "Question Id: 20877" on the same line — keep those markers.
      const it = l.match(/\b(?:item|question)\s+(\d{1,3})\s+of\s+\d{1,3}\b/i);
      if (it) out.push(`@@Q ${it[1]}@@`);
      const id = l.match(/\b(?:question\s*id|qid)\s*[:#]?\s*(\d{3,8})\b/i);
      if (id) out.push(`@@ID ${id[1]}@@`);
      continue;
    }
    // Normalise boundary markers ("Question 1 of 40", "Item 3 of 50", "Question 1", "Question #2:")
    const item = l.match(/^\s*(?:exam section\s*\d+\s*:\s*)?(?:item|question)\s+#?(\d{1,3})(?:\s+of\s+\d{1,3}\b.*|\s*[:.]?\s*)$/i);
    if (item) {
      out.push(`@@Q ${item[1]}@@`);
      continue;
    }
    const qid = l.match(/^\s*(?:question\s*id|qid)\s*[:#]?\s*(\d{3,8})\b/i);
    if (qid) {
      out.push(`@@ID ${qid[1]}@@`);
      continue;
    }
    out.push(l);
  }
  return out;
}

interface Chunk {
  number?: number;
  externalId?: string;
  sourcePage?: number;
  endPage?: number;
  lines: string[];
  /** PDF page of each line (parallel to lines) */
  linePages?: (number | undefined)[];
}

function splitQuestions(lines: string[]): Chunk[] {
  const hasItemMarkers = lines.some((l) => l.startsWith("@@Q "));
  const hasIdMarkers = lines.some((l) => l.startsWith("@@ID "));
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  let lastNum = 0;
  let currentPage: number | undefined;
  const start = (c: Chunk) => {
    if (cur && cur.lines.join("").trim()) chunks.push(cur);
    cur = { ...c, sourcePage: c.sourcePage ?? currentPage, endPage: currentPage, linePages: c.lines.map(() => currentPage) };
  };
  for (const l of lines) {
    const pg = l.match(/^@@PAGE (\d+)@@$/);
    if (pg) {
      currentPage = Number(pg[1]);
      continue;
    }
    const item = l.match(/^@@Q (\d+)@@$/);
    const id = l.match(/^@@ID (\d+)@@$/);
    if (item) {
      // Exam-screen prints repeat "Item 1 of 40" at the top of every page: same number = same question continuing.
      if (cur && (cur as Chunk).number === Number(item[1])) continue;
      start({ number: Number(item[1]), lines: [] });
      lastNum = Number(item[1]);
      continue;
    }
    if (id) {
      // UWorld prints the Question Id at the top of each question (or at the end of the explanation).
      if (hasItemMarkers) {
        // Item numbers restart in every block ("Item 1 of 1", "Item 1 of 40"); the Question Id doesn't. A different
        // Id under the same item number is a different question.
        if (cur && (cur as Chunk).externalId && (cur as Chunk).externalId !== id[1]) start({ number: (cur as Chunk).number, externalId: id[1], lines: [] });
        else if (cur) (cur as Chunk).externalId ??= id[1];
      } else if (cur && (cur as Chunk).externalId === id[1]) {
        /* repeated on the next page of the same question */
      } else if (cur && !(cur as Chunk).lines.join("").trim()) (cur as Chunk).externalId = id[1];
      else start({ externalId: id[1], lines: [] });
      continue;
    }
    if (!hasItemMarkers && !hasIdMarkers) {
      const m = l.match(/^\s*(\d{1,3})\s*[.)]\s+(\S.*)$/);
      if (m) {
        const n = Number(m[1]);
        // Accept next number in sequence, OR a restart at 1 once ≥2 items exist (later-page Explanations section!).
        const isNext = (lastNum === 0 && n <= 200) || n === lastNum + 1;
        const isRestart = n === 1 && lastNum >= 2 && chunks.length >= 1;
        if (isNext || isRestart) {
          start({ number: n, lines: [m[2]] });
          lastNum = n;
          continue;
        }
      }
    }
    if (!cur) cur = { lines: [], sourcePage: currentPage, endPage: currentPage, linePages: [] };
    (cur as Chunk).lines.push(l);
    ((cur as Chunk).linePages ??= []).push(currentPage);
    if (l.trim() && currentPage != null) {
      if ((cur as Chunk).sourcePage == null) (cur as Chunk).sourcePage = currentPage;
      (cur as Chunk).endPage = currentPage;
    }
  }
  if (cur && (cur as Chunk).lines.join("").trim()) chunks.push(cur);
  return chunks;
}

// Handles A. ..., A) ..., (A) ..., ✓ B. ... (54%), ✕ C. ... (12%)
// The text may follow the letter without a space ("A.Benign teratoma" in UWorld/NBME PDF prints).
const OPTION_RE = /^\s*([✓✔✗✘✕×•○●□■]?)\s*\(?([A-J])\s*[.):](?:\s*(\S.*\S|\S))?\s*$/;

// Handles AMBOSS circled-badge PDF/copy exports:
//   "A\tStasis of blood flow ×"  or  "A   Stasis of blood flow"  or standalone "A" on its own line
const AMBOSS_OPTION_RE = /^\s*([✓✔✗✘✕×•○●□■]?)\s*\(?([A-J])\)?(?:(?:\t+|\s{2,})(.+\S)|\s*)$/;

export function stripChoiceDecorations(text: string): { clean: string; markedCorrect: boolean } {
  let s = text.trim();
  let markedCorrect = false;
  // Iteratively strip trailing AMBOSS strikeout icons (× / ✕ / ✗), peer percentages "(42%)" or "42%", and "(Correct)" / "✓" markers in any order
  for (let pass = 0; pass < 4; pass++) {
    const before = s;
    s = s.replace(/\s+[×✕✗✘]\s*$/, "").trim();
    s = s.replace(/\s*\(\s*\d{1,3}\s*%\s*\)\s*$/, "").trim();
    s = s.replace(/\s+\d{1,3}\s*%\s*$/, "").trim();
    if (/\(\s*correct(?:\s+answer)?\s*\)\s*$/i.test(s) || /\[\s*correct\s*\]\s*$/i.test(s) || /[✓✔]\s*$/.test(s)) {
      markedCorrect = true;
      s = s.replace(/\s*(?:\(\s*correct(?:\s+answer)?\s*\)|\[\s*correct\s*\]|[✓✔])\s*$/i, "").trim();
    }
    if (s === before) break;
  }
  return { clean: s, markedCorrect };
}

interface OptionRun {
  startLine: number;
  endLine: number;
  choices: { id: string; text: string }[];
  markedCorrect?: string;
  markedCorrectText?: string;
  keyConflicts?: string[];
  dupStart?: number;
  prefix?: string;
  warnings?: string[];
}

const normChoice = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");

function sameChoiceText(a: string, b: string): boolean {
  const x = normChoice(a);
  const y = normChoice(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x))) return true;
  return false;
}

/** True when two option runs belong to the same question (either same letter-order or shuffled permutation of the same texts). */
function areOptionRunsCompatible(a: { id: string; text: string }[], b: { id: string; text: string }[]): boolean {
  if (!a.length || !b.length) return false;
  // Direct label-to-label match
  const bById = new Map(b.map((c) => [c.id, c.text]));
  let sharedIds = 0;
  let idMatches = 0;
  for (const c of a) {
    const bt = bById.get(c.id);
    if (bt != null) {
      sharedIds++;
      if (sameChoiceText(c.text, bt)) idMatches++;
    }
  }
  if (sharedIds >= 2 && idMatches >= Math.ceil(sharedIds * 0.6)) return true;
  if (sharedIds === 1 && idMatches === 1 && Math.min(a.length, b.length) === 1) return true;

  // Shuffled permutation match (same option texts assigned to different letters)
  const aTexts = a.map((c) => normChoice(c.text)).filter((t) => t.length >= 3);
  const bTexts = b.map((c) => normChoice(c.text)).filter((t) => t.length >= 3);
  if (aTexts.length >= 2 && bTexts.length >= 2) {
    let textHits = 0;
    for (const at of aTexts) {
      if (bTexts.some((bt) => at === bt || (Math.min(at.length, bt.length) >= 5 && (at.startsWith(bt) || bt.startsWith(at))))) textHits++;
    }
    if (textHits >= Math.ceil(Math.min(aTexts.length, bTexts.length) * 0.7)) return true;
  }
  return false;
}

/** Picks the cleaner, unobscured wording between two readings of the same option. */
function preferCleanOptionText(a: string, b: string): { text: string; conflict?: string } {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta) return { text: tb };
  if (!tb) return { text: ta };
  if (ta === tb) return { text: ta };
  const noiseScore = (s: string) => (s.match(/[^\w\s.,:;()\-+/%<>≤≥±↑↓'’]/g)?.length ?? 0) + (/^[0Oo©®@]\s+[A-J][.)]/i.test(s) ? 5 : 0);
  const na = noiseScore(ta);
  const nb = noiseScore(tb);
  // Check for substantive numeric or negation conflict (never silently hide a numerical difference)
  const nums = (s: string) => (s.match(/[+-]?\d+(?:\.\d+)?/g) ?? []).join(",");
  const hasNeg = (s: string) => /\b(?:not|no|never|without|except|neither|nor|absent|negative|decreased|increased)\b/i.test(s);
  const numConflict = nums(ta) !== nums(tb) && nums(ta).length > 0 && nums(tb).length > 0 && !sameChoiceText(ta, tb);
  const negConflict = hasNeg(ta) !== hasNeg(tb) && !sameChoiceText(ta, tb);
  const conflict = numConflict || negConflict ? `Conflicting readings: "${ta}" vs "${tb}"` : undefined;

  if (na !== nb) return { text: na < nb ? ta : tb, conflict };
  // Prefer the longer clean text if one is a prefix truncation of the other (unless the longer one swallowed prose)
  const xa = normChoice(ta);
  const xb = normChoice(tb);
  if (xa.startsWith(xb) && ta.length <= 180) return { text: ta, conflict };
  if (xb.startsWith(xa) && tb.length <= 180) return { text: tb, conflict };
  return { text: ta.length >= tb.length ? ta : tb, conflict };
}

/**
 * Reconciles all compatible option runs within a question chunk so an answered page with a missing/obscured
 * checked option (like ENT p28 A–E followed by p29 A–D) never erases clean options from an earlier run,
 * while preserving verified checkmarks (aligned by text if options were shuffled) and flagging conflicts.
 */
function reconcileCompatibleRuns(runs: OptionRun[]): OptionRun {
  // Primary run for canonical option order: longest run, breaking ties in favour of the earlier clean run
  const primary = [...runs].sort((a, b) => b.choices.length - a.choices.length || a.startLine - b.startLine)[0];
  const mergedById = new Map<string, string>();
  const warnings: string[] = [];

  for (const c of primary.choices) mergedById.set(c.id, c.text);

  // Align each compatible run against primary (detecting shuffled permutations!)
  const resolvedMarks = new Set<string>();
  const collectMark = (run: OptionRun) => {
    if (!run.markedCorrect) return;
    const markedChoice = run.choices.find((c) => c.id === run.markedCorrect);
    if (!markedChoice) return;
    // If the run has the same text at the same letter, keep the letter; otherwise align by text (shuffled options!)
    const primaryAtSame = mergedById.get(run.markedCorrect);
    if (primaryAtSame && sameChoiceText(primaryAtSame, markedChoice.text)) {
      resolvedMarks.add(run.markedCorrect);
      return;
    }
    const textMatches = [...mergedById.entries()].filter(([, t]) => sameChoiceText(t, markedChoice.text));
    if (textMatches.length === 1) {
      resolvedMarks.add(textMatches[0][0]);
      return;
    }
    if (mergedById.has(run.markedCorrect)) resolvedMarks.add(run.markedCorrect);
  };

  for (const run of runs) {
    // Check if run is shuffled relative to primary
    const sameOrderHits = run.choices.filter((c) => {
      const pt = mergedById.get(c.id);
      return pt != null && sameChoiceText(pt, c.text);
    }).length;
    const isShuffled = run !== primary && run.choices.length >= 2 && sameOrderHits < Math.ceil(run.choices.length * 0.5);

    if (!isShuffled) {
      for (const c of run.choices) {
        const prev = mergedById.get(c.id);
        if (prev == null) {
          mergedById.set(c.id, c.text);
        } else {
          const picked = preferCleanOptionText(prev, c.text);
          mergedById.set(c.id, picked.text);
          if (picked.conflict && !warnings.includes(picked.conflict)) warnings.push(picked.conflict);
        }
      }
    }
    collectMark(run);
  }

  const orderedChoices = [...mergedById.entries()]
    .sort((a, b) => LETTERS.indexOf(a[0]) - LETTERS.indexOf(b[0]))
    .map(([id, text]) => ({ id, text }));

  const firstRun = runs[0];
  const lastRun = runs[runs.length - 1];
  const marks = [...resolvedMarks].sort();
  const keyConflicts = marks.length > 1 ? marks : undefined;
  const markedCorrect = marks.length === 1 ? marks[0] : undefined;
  if (keyConflicts) {
    warnings.push(`Conflicting answer marks across captures (${keyConflicts.join(" vs ")}) — confirm in review.`);
  }

  return {
    startLine: lastRun.startLine,
    endLine: lastRun.endLine,
    choices: orderedChoices,
    markedCorrect,
    keyConflicts,
    dupStart: runs.length > 1 ? firstRun.startLine : undefined,
    warnings: warnings.length ? warnings : undefined,
  };
}

/** Finds and reconciles all compatible option runs (A, B, C…) in a chunk, including split-page continuations and diagram letter-only rows. */
function findOptionsWithRe(
  lines: string[],
  re: RegExp,
  minChoices: number,
  linePages?: (number | undefined)[],
): OptionRun | null {
  const runs: OptionRun[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (inFence || /^\s*\|/.test(lines[i])) continue;
    const m = lines[i].match(re);
    if (!m || m[2] !== "A") continue;
    const first = stripChoiceDecorations(m[3] ?? "");
    const markedSet = new Set<string>();
    if (/[✓✔]/.test(m[1] ?? "") || first.markedCorrect) markedSet.add("A");
    const choices: { id: string; text: string }[] = [{ id: "A", text: first.clean }];
    let lastHadPercent = /\(\s*\d{1,3}\s*%\s*\)\s*$/.test(lines[i]);
    let j = i + 1;
    for (; j < lines.length; j++) {
      if (/^\s*```/.test(lines[j]) || /^\s*\|/.test(lines[j])) break;
      const trimmed = lines[j].trim();
      if (CONTINUATION_BANNER_RE.test(trimmed)) {
        // Skip recognized continuation banners ("Continued from previous page", "Question 1 (continued)") between split options
        continue;
      }
      const n = lines[j].match(re);
      const expected = LETTERS[choices.length];
      if (n && n[2] === expected) {
        const parsed = stripChoiceDecorations(n[3] ?? "");
        if (/[✓✔]/.test(n[1] ?? "") || parsed.markedCorrect) markedSet.add(n[2]);
        choices.push({ id: n[2], text: parsed.clean });
        lastHadPercent = /\(\s*\d{1,3}\s*%\s*\)\s*$/.test(lines[j]);
        continue;
      }
      if (!trimmed) {
        // blank line: options may continue after it (skipping any continuation banner)
        const next = lines.slice(j + 1).find((x) => x.trim() && !CONTINUATION_BANNER_RE.test(x.trim()));
        const nm = next?.match(re);
        if (nm && nm[2] === expected) continue;
        // Also allow a blank line inside a page-split wrapped option if the expected next letter appears right after
        const pageJump = linePages && linePages[j + 1] != null && linePages[j - 1] != null && linePages[j + 1] !== linePages[j - 1];
        if (pageJump && expected) {
          const upcoming = lines.slice(j + 1, j + 6).filter((x) => x.trim() && !CONTINUATION_BANNER_RE.test(x.trim()));
          if (upcoming.some((u) => { const um = u.match(re); return um && um[2] === expected; })) continue;
        }
        break;
      }
      if (TERMINATOR.test(lines[j]) || lines[j].startsWith("@@")) break;
      if (n) break; // out-of-order letter (e.g. a new "A." starting a second run)
      // An answered option row ending with a peer percentage like "(9%)" never wraps onto an OCR-corrupted next row
      if (lastHadPercent) break;
      // Leading OCR mark noise (e.g. "%* Vestibular neuritis" where a checkmark obscured "E.") is not a wrap of D
      if (/^(?:[@%#*~^|\\✓✔✗✘]|[^A-Za-z0-9(\["'’\-])/.test(trimmed)) break;
      // Across a page break: only continue if this line is a genuine wrapped continuation of the previous option
      // followed shortly by the next expected option letter (e.g. B cut mid-sentence at bottom of p1, C on p2).
      const pageChanged = linePages && linePages[j] != null && linePages[j - 1] != null && linePages[j] !== linePages[j - 1];
      if (pageChanged) {
        if (!expected) break;
        const lookahead = lines.slice(j + 1, j + 6).filter((x) => x.trim() && !CONTINUATION_BANNER_RE.test(x.trim()));
        const nextExpectedSoon = lookahead.some((u) => {
          const um = u.match(re);
          return um && um[2] === expected;
        });
        const prevText = choices[choices.length - 1].text;
        const looksLikeWrap = !/[.?!]\s*$/.test(prevText) || /^[a-z(,;)\-]/.test(trimmed);
        if (!nextExpectedSoon || !looksLikeWrap) break;
      }
      // A long sentence after an option that already has text is explanation, not a wrapped option.
      const lastText = choices[choices.length - 1].text;
      if (trimmed.length > 120 && lastText.split(/\s+/).length >= 2 && /[.?!]\s+[A-Z(]/.test(lines[j])) break;
      // continuation of the previous option (wrapped line or AMBOSS split-line badge where text sits below the letter)
      const cont = stripChoiceDecorations(trimmed);
      if (cont.markedCorrect) markedSet.add(choices[choices.length - 1].id);
      if (cont.clean) choices[choices.length - 1].text = `${choices[choices.length - 1].text} ${cont.clean}`.trim();
      lastHadPercent = /\(\s*\d{1,3}\s*%\s*\)\s*$/.test(lines[j]);
    }

    // Letter-only diagram choices ("A." / "B." / ... / "F."): accept letter as option text without inventing names.
    const allLetterOnly = choices.length >= 3 && choices.every((c) => c.text === "" || c.text === c.id);
    if (allLetterOnly) {
      for (const c of choices) if (!c.text) c.text = c.id;
    }

    if (choices.length >= minChoices && choices.every((c) => c.text.length > 0)) {
      const marks = [...markedSet].sort();
      runs.push({
        startLine: i,
        endLine: j,
        choices,
        markedCorrect: marks.length === 1 ? marks[0] : undefined,
        keyConflicts: marks.length > 1 ? marks : undefined,
      });
    }
    i = j - 1;
  }

  if (!runs.length) return null;
  if (runs.length === 1) return runs[0];

  // Partition runs into compatible groups; reconcile the compatible group matching the first/primary run
  // (keeps earlier clean options when a later answered screenshot drops an option due to checkmark OCR noise).
  const firstGroup: OptionRun[] = [runs[0]];
  for (let r = 1; r < runs.length; r++) {
    if (firstGroup.some((g) => areOptionRunsCompatible(g.choices, runs[r].choices))) {
      firstGroup.push(runs[r]);
    }
  }
  if (firstGroup.length === runs.length) {
    return reconcileCompatibleRuns(firstGroup);
  }
  // If incompatible runs exist in the same chunk (unusual fallback), pick the compatible group with the most choices
  const groups: OptionRun[][] = [];
  for (const run of runs) {
    const g = groups.find((grp) => grp.some((x) => areOptionRunsCompatible(x.choices, run.choices)));
    if (g) g.push(run);
    else groups.push([run]);
  }
  const bestGroup = groups.sort((a, b) => Math.max(...b.map((r) => r.choices.length)) - Math.max(...a.map((r) => r.choices.length)))[0];
  return reconcileCompatibleRuns(bestGroup);
}

function findOptions(lines: string[], linePages?: (number | undefined)[]): OptionRun | null {
  return findOptionsWithRe(lines, OPTION_RE, 2, linePages) ?? findOptionsWithRe(lines, AMBOSS_OPTION_RE, 3, linePages);
}

/** Splits "A) foo B) bar C) baz" written on one line into options. */
function findInlineOptions(lines: string[]): OptionRun | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!/(?:^|\s)\(?A\s*[.)]\s*[A-Z0-9(]/.test(l) || !/\sB\s*[.)]\s*[A-Z0-9(]/.test(l)) continue;
    const all = l.split(/(?:^|\s+)\(?([A-J])\s*[.)]\s*(?=[A-Z0-9(])/);
    const prefix = all[0].trim();
    const parts = all.slice(1);
    const choices: { id: string; text: string }[] = [];
    let markedCorrect: string | undefined;
    for (let k = 0; k < parts.length - 1; k += 2) {
      const dec = stripChoiceDecorations(parts[k + 1]);
      if (dec.markedCorrect) markedCorrect = parts[k];
      choices.push({ id: parts[k], text: dec.clean });
    }
    if (choices.length >= 3 && choices.every((c, idx) => c.id === LETTERS[idx])) return { startLine: i, endLine: i + 1, choices, prefix, markedCorrect };
  }
  return null;
}

const ANSWER_RES: RegExp[] = [
  /(?:the\s+)?correct\s+answer\s*(?:is|:|-)?\s*\(?\s*([A-J])\b/i,
  /^\s*answer\s*[:.\-]?\s*\(?\s*([A-J])\b/im,
  /^\s*correct\s*answer\s*\n+\s*\(?([A-J])\)?(?:\s*$|\s*[.):\-–—]\s+)/im,
  /\(\s*choice\s+([A-J])\s*\)\s+is\s+correct/i,
  /\bchoice\s+([A-J])\s+is\s+(?:the\s+)?correct\b/i,
];

/**
 * Deduplicates overlapping scrolled lines across page transitions within a single question's stem or explanation
 * (e.g. ENT p26–27 overlapping vignette, or p3 prose linked to p5 across a p4 exhibit) while keeping tables and fences intact.
 */
export function dedupeOverlappingLines(lines: string[], linePages?: (number | undefined)[]): string[] {
  if (!lines.length || !linePages || linePages.length !== lines.length) return lines;
  // Split into per-page segments preserving order
  const segs: { page: number | undefined; lines: string[] }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const p = linePages[i];
    if (!segs.length || segs[segs.length - 1].page !== p) segs.push({ page: p, lines: [lines[i]] });
    else segs[segs.length - 1].lines.push(lines[i]);
  }
  if (segs.length <= 1) return lines;

  const normLine = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const out: string[] = [...segs[0].lines];
  const recentNonEmpty = () => {
    const res: string[] = [];
    for (let i = out.length - 1; i >= 0 && res.length < 10; i--) {
      const n = normLine(out[i]);
      if (n && !/^```/.test(n)) res.unshift(n);
    }
    return res;
  };

  for (let s = 1; s < segs.length; s++) {
    const cur = segs[s].lines;
    // Extract indices of leading non-empty lines of this page
    const nonEmptyIdx: number[] = [];
    for (let i = 0; i < cur.length && nonEmptyIdx.length < 10; i++) {
      if (cur[i].trim()) nonEmptyIdx.push(i);
    }
    const prevTail = recentNonEmpty();
    let dropUpTo = -1;
    // Check for overlap of length k (largest k first) between suffix of previous output and prefix of this page
    const maxK = Math.min(prevTail.length, nonEmptyIdx.length);
    for (let k = maxK; k >= 1; k--) {
      const tailSlice = prevTail.slice(-k);
      const headSlice = nonEmptyIdx.slice(0, k).map((idx) => normLine(cur[idx]));
      // Single-line overlap must be distinctive (>= 28 chars) so short headings/lab units aren't dropped
      if (k === 1 && headSlice[0].length < 28) continue;
      if (tailSlice.every((t, idx) => t === headSlice[idx])) {
        dropUpTo = nonEmptyIdx[k - 1];
        break;
      }
    }
    const slice = dropUpTo >= 0 ? cur.slice(dropUpTo + 1) : cur;
    out.push(...slice);
  }
  return out;
}

export function splitLeadIn(text: string): { stem: string; leadIn: string } {
  const t = text.trim();
  const q = t.lastIndexOf("?");
  if (q < 0) {
    const paras = t.split(/\n\s*\n/);
    const last = paras.pop() ?? "";
    return { stem: paras.join("\n\n").trim(), leadIn: last.trim() };
  }
  // the lead-in is the sentence (or line) that ends with the last "?"
  let s = q - 1;
  while (s > 0) {
    const ch = t[s];
    if (ch === "\n") break;
    if ((ch === "." || ch === "?" || ch === "!") && /\s/.test(t[s + 1] ?? "") && /[A-Z]/.test(t.slice(s + 1).trimStart()[0] ?? "")) break;
    s--;
  }
  const leadIn = t.slice(s === 0 ? 0 : s + 1, q + 1).trim();
  const stem = t.slice(0, s === 0 ? 0 : s + 1).trim();
  return { stem, leadIn };
}

function tidyProseChunk(text: string): string {
  return text
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    // re-join lines wrapped mid-sentence by PDF extraction (also across the blank line some PDFs put between
    // every printed line); real paragraph breaks end with . ? ! : so they're kept
    .replace(/([A-Za-z0-9,;)'’-])\n\n?(?=[a-z(])/g, "$1 ")
    .replace(/([a-z,;])\n(?=[a-z(])/g, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function tidy(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let proseBuf: string[] = [];
  let inFence = false;

  const flushProse = () => {
    if (!proseBuf.length) return;
    const cleaned = tidyProseChunk(proseBuf.join("\n"));
    if (cleaned) out.push(cleaned);
    proseBuf = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (/^\s*```/.test(line)) {
      if (!inFence) {
        flushProse();
        inFence = true;
        out.push(line.trim());
      } else {
        out.push(line.trim());
        inFence = false;
      }
      continue;
    }
    if (inFence) {
      out.push(line.trim());
      continue;
    }
    // Preserve Markdown table rows and explicit branch/arrow lines verbatim without re-joining
    if (/^\s*\|/.test(line) || /^\s*[├└│]/.test(line)) {
      flushProse();
      out.push(line.trim());
      continue;
    }
    proseBuf.push(line);
  }
  flushProse();
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function parseExplanationChunk(c: Chunk): ParsedExplanation | null {
  const joined = c.lines.join("\n");
  if (!joined.trim()) return null;
  let correct: string | undefined;
  // Leading "B. ..." or "(B) ..." or "Correct Answer: B"
  const leading = joined.match(/^\s*(?:correct\s+answer\s*(?:is|:|-)?\s*)?\(?([A-J])\)?(?:\s*[.):\-–—]\s+|\s+is\s+(?:the\s+)?correct\b)/i);
  if (leading) correct = leading[1].toUpperCase();
  if (!correct) {
    for (const r of ANSWER_RES) {
      const m = joined.match(r);
      if (m) {
        correct = m[1].toUpperCase();
        break;
      }
    }
  }
  const systemHint = joined.match(/^\s*(?:system|organ\s+system)\s*:\s*([^\n]{2,60})/im)?.[1]?.trim();
  const topicHint = joined.match(/^\s*topic\s*:\s*([^\n]{2,100})/im)?.[1]?.trim();
  const objective = joined
    .match(/(?:educational\s+objective|learning\s+objective|bottom\s+line)\s*:?\s*\n?([\s\S]{15,500}?)(?:\n\s*\n|\n\s*(?:references?|subject|system|topic|copyright)\s*:|$)/i)?.[1]
    ?.replace(/\s+/g, " ")
    .trim();

  const expStart = joined.search(/^\s*explanation\b\s*:?/im);
  const body = tidy(expStart >= 0 ? joined.slice(expStart).replace(/^\s*explanation\b\s*:?/i, "") : joined);
  if (!correct && body.length < 30) return null;
  return {
    number: c.number,
    externalId: c.externalId,
    correct,
    explanation: body,
    ...(objective ? { educationalObjective: objective } : {}),
    ...(systemHint ? { systemHint } : {}),
    ...(topicHint ? { topicHint } : {}),
    sourcePage: c.sourcePage,
    endPage: c.endPage,
  };
}

/** Parses a standalone Answers & Explanations section (later PDF pages or pasted explanations). */
export function parseExplanationsText(raw: string): ParsedExplanation[] {
  const lines = cleanLines(raw);
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  let currentPage: number | undefined;
  const start = (c: Chunk) => {
    if (cur && cur.lines.join("").trim()) chunks.push(cur);
    cur = { ...c, sourcePage: c.sourcePage ?? currentPage, endPage: currentPage };
  };
  for (const l of lines) {
    const pg = l.match(/^@@PAGE (\d+)@@$/);
    if (pg) {
      currentPage = Number(pg[1]);
      continue;
    }
    const item = l.match(/^@@Q (\d+)@@$/);
    if (item) {
      start({ number: Number(item[1]), lines: [] });
      continue;
    }
    const id = l.match(/^@@ID (\d+)@@$/);
    if (id) {
      if (cur && !(cur as Chunk).lines.join("").trim()) (cur as Chunk).externalId = id[1];
      else start({ externalId: id[1], lines: [] });
      continue;
    }
    // Match "1. Correct Answer: B...", "Q1. B — ...", "#1: ...", "Question 1 Explanation: ...", "Item 1. B..."
    const m = l.match(/^\s*(?:(?:question|item|q)\s*#?\s*|#)?(\d{1,3})\s*(?:[.):\-–—]|(?:\s+explanation\s*:?))\s*(.*)$/i);
    if (m) {
      const n = Number(m[1]);
      const rest = (m[2] ?? "").trim();
      // Guard against numbered prose lists inside an explanation (require either answer/explanation cue, fresh start, or sequential number)
      const prevNum = cur?.number ?? 0;
      const looksLikeExpHeader =
        /^(?:(?:the\s+)?correct\s+answer|answer|explanation|choice\s+[a-j]|\(?[A-J]\)\s|(?=[A-J][.):\-–—]\s))/i.test(rest) ||
        !rest ||
        n === prevNum + 1 ||
        (prevNum === 0 && n <= 200);
      if (n >= 1 && n <= 300 && looksLikeExpHeader) {
        start({ number: n, lines: rest ? [rest] : [] });
        continue;
      }
    }
    if (!cur) cur = { lines: [], sourcePage: currentPage, endPage: currentPage };
    (cur as Chunk).lines.push(l);
    if (l.trim() && currentPage != null) {
      if ((cur as Chunk).sourcePage == null) (cur as Chunk).sourcePage = currentPage;
      (cur as Chunk).endPage = currentPage;
    }
  }
  if (cur && (cur as Chunk).lines.join("").trim()) chunks.push(cur);

  const out: ParsedExplanation[] = [];
  for (const c of chunks) {
    const parsed = parseExplanationChunk(c);
    if (parsed && (parsed.number != null || parsed.externalId)) out.push(parsed);
  }
  return out;
}

/** Stitches parsed later-page explanations onto matching questions with strict externalId and ambiguous-number guards. */
export function applyExplanations(qs: ParsedQuestion[], exps: ParsedExplanation[]): ParsedQuestion[] {
  if (!exps.length) return qs;
  const byExtId = new Map<string, ParsedExplanation>();
  const byNum = new Map<number, ParsedExplanation[]>();
  for (const e of exps) {
    if (e.externalId) byExtId.set(e.externalId, e);
    if (e.number != null) byNum.set(e.number, [...(byNum.get(e.number) ?? []), e]);
  }
  // Count how many questions share each printed number (detects restarted blocks like two "Item 1 of 1" blocks)
  const qNumCounts = new Map<number, number>();
  qs.forEach((q, i) => {
    const n = q.number ?? i + 1;
    qNumCounts.set(n, (qNumCounts.get(n) ?? 0) + 1);
  });

  return qs.map((q, i) => {
    const n = q.number ?? i + 1;
    let match: ParsedExplanation | undefined;
    if (q.externalId && byExtId.has(q.externalId)) {
      match = byExtId.get(q.externalId);
    } else {
      const candidates = (byNum.get(n) ?? []).filter((e) => !(q.externalId && e.externalId && q.externalId !== e.externalId));
      // Only bind by bare number when both the target question and explanation are unambiguous!
      if (candidates.length === 1 && (qNumCounts.get(n) ?? 0) === 1) {
        match = candidates[0];
      }
    }
    if (!match) return q;

    const validLetter = match.correct && q.choices.some((c) => c.id === match.correct) ? match.correct : undefined;
    let nextCorrect = q.correct ?? validLetter;
    let keyConflicts = q.keyConflicts ? [...q.keyConflicts] : undefined;
    let warnings = [...q.warnings];
    if (q.correct && validLetter && q.correct !== validLetter && q.keySource !== "inferred-from-explanation") {
      // Conflicting confirmed keys: do not silently overwrite!
      keyConflicts = [...new Set([...(keyConflicts ?? []), q.correct, validLetter])].sort();
      nextCorrect = undefined;
      warnings = [...warnings.filter((w) => !w.startsWith("No answer")), `Conflicting answer keys (${keyConflicts.join(" vs ")}) between question and explanation — confirm in review.`];
    } else if (nextCorrect) {
      warnings = warnings.filter((w) => !w.startsWith("No answer"));
    }

    const mergedExp =
      match.explanation && (!q.explanation || match.explanation.length > q.explanation.length)
        ? match.explanation
        : q.explanation;
    const mergedFigures = [...(q.figures ?? []), ...(match.figures ?? [])];
    return {
      ...q,
      correct: nextCorrect,
      ...(keyConflicts ? { keyConflicts } : {}),
      explanation: mergedExp,
      educationalObjective: q.educationalObjective ?? match.educationalObjective,
      systemHint: q.systemHint ?? match.systemHint,
      topicHint: q.topicHint ?? match.topicHint,
      explanationPage: q.explanationPage ?? match.sourcePage,
      explanationEndPage: q.explanationEndPage ?? match.endPage ?? match.sourcePage,
      ...(mergedFigures.length ? { figures: mergedFigures } : {}),
      warnings,
    };
  });
}

/** UWorld-style explanations: each "(Choice X) …" note and the educational objective start a new paragraph. */
export function paragraphise(text: string): string {
  return text
    .replace(/\n(?=\s*\(\s*choices?\s+[A-J]\b)/gi, "\n\n")
    .replace(/\n(?=\s*(?:educational objective|learning objective|bottom line)\b)/gi, "\n\n")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * Splits a chunk if a second unrelated question started on the same page without an Item/Id marker
 * (e.g. Q1 explanation ends mid-page and Q2 starts with "2. A 60-year-old man..." or a new stem + A..E).
 */
function splitEmbeddedQuestionsInChunk(c: Chunk): Chunk[] {
  // Check for numbered question start after an existing option run inside the same chunk
  const firstOpts = findOptions(c.lines, c.linePages);
  if (!firstOpts) return [c];
  for (let i = firstOpts.endLine; i < c.lines.length; i++) {
    const l = c.lines[i];
    const m = l.match(/^\s*(\d{1,3})\s*[.)]\s+(\S.*)$/);
    if (!m) continue;
    const rest = c.lines.slice(i);
    const restPages = c.linePages?.slice(i);
    const restOpts = findOptions(rest, restPages);
    if (restOpts && !areOptionRunsCompatible(firstOpts.choices, restOpts.choices)) {
      const n = Number(m[1]);
      const headLines = c.lines.slice(0, i);
      const headPages = c.linePages?.slice(0, i);
      const tailLines = [m[2], ...c.lines.slice(i + 1)];
      const tailPages = c.linePages?.slice(i);
      const headDefinedPages = (headPages ?? []).filter((p): p is number => p != null);
      const tailDefinedPages = (tailPages ?? []).filter((p): p is number => p != null);
      const headChunk: Chunk = {
        ...c,
        lines: headLines,
        linePages: headPages,
        endPage: headDefinedPages[headDefinedPages.length - 1] ?? c.endPage,
      };
      const tailChunk: Chunk = {
        number: n,
        lines: tailLines,
        linePages: tailPages,
        sourcePage: tailDefinedPages[0] ?? c.endPage,
        endPage: tailDefinedPages[tailDefinedPages.length - 1] ?? c.endPage,
      };
      return [headChunk, ...splitEmbeddedQuestionsInChunk(tailChunk)];
    }
  }
  return [c];
}

export function parseQuestionsText(raw: string): ParsedQuestion[] {
  const rawChunks = splitQuestions(cleanLines(raw));
  const chunks = rawChunks.flatMap(splitEmbeddedQuestionsInChunk);
  const out: ParsedQuestion[] = [];
  const trailingExplanations: ParsedExplanation[] = [];
  for (const c of chunks) {
    const opts = findOptions(c.lines, c.linePages) ?? findInlineOptions(c.lines);
    const warnings: string[] = [...(opts?.warnings ?? [])];
    if (!opts) {
      // Option-less numbered chunk after questions have already started: likely a later-page explanation!
      const alreadyHasMatch =
        (c.externalId && out.some((q) => q.externalId === c.externalId)) ||
        (c.number != null && out.some((q, idx) => (q.number ?? idx + 1) === c.number));
      const joined = c.lines.join("\n");
      const looksLikeExplanation =
        alreadyHasMatch ||
        /\b(?:correct\s+answer|explanation|educational\s+objective|choice\s+[a-j]\s+is\s+(?:correct|incorrect))\b/i.test(joined);
      if (looksLikeExplanation && (c.number != null || c.externalId)) {
        const exp = parseExplanationChunk(c);
        if (exp) {
          trailingExplanations.push(exp);
          continue;
        }
      }
      // Not a question (cover page, key page, stray text) unless it looks like one.
      if (c.number && c.lines.join(" ").includes("?")) {
        const { stem, leadIn } = splitLeadIn(tidy(c.lines.join("\n")));
        out.push({
          number: c.number,
          externalId: c.externalId,
          sourcePage: c.sourcePage,
          endPage: c.endPage,
          stem,
          leadIn,
          choices: [],
          warnings: ["No answer options found — add them in review."],
        });
      }
      continue;
    }

    const preEnd = opts.dupStart ?? opts.startLine;
    const preLines = dedupeOverlappingLines(c.lines.slice(0, preEnd), c.linePages?.slice(0, preEnd));
    const pre = tidy([...preLines, opts.prefix ?? ""].join("\n"));

    const rawPostLines = c.lines.slice(opts.endLine);
    const rawPostPages = c.linePages?.slice(opts.endLine);
    const postLines = dedupeOverlappingLines(rawPostLines, rawPostPages);
    const post = postLines.join("\n");

    const optionsPage = c.linePages?.[opts.endLine - 1] ?? c.linePages?.[opts.startLine];
    const postPages = rawPostLines
      .map((l, k) => (l.trim() ? rawPostPages?.[k] : undefined))
      .filter((p): p is number => p != null);
    const sourcePages = [...new Set((c.linePages ?? []).filter((p): p is number => p != null))].sort((a, b) => a - b);

    const { stem, leadIn } = splitLeadIn(pre);
    let correct: string | undefined = opts.markedCorrect;
    let keySource: KeyEvidenceSource | undefined = opts.markedCorrect ? "printed-mark" : undefined;
    let keyConflicts = opts.keyConflicts ? [...opts.keyConflicts] : undefined;

    let explicitKey: string | undefined;
    for (const r of ANSWER_RES) {
      const m = post.match(r);
      if (m && opts.choices.some((ch) => ch.id === m[1].toUpperCase())) {
        explicitKey = m[1].toUpperCase();
        break;
      }
    }
    if (explicitKey) {
      if (correct && correct !== explicitKey) {
        keyConflicts = [...new Set([...(keyConflicts ?? []), correct, explicitKey])].sort();
        correct = undefined;
        keySource = undefined;
        warnings.push(`Conflicting answer keys (${keyConflicts.join(" vs ")}) — confirm in review.`);
      } else if (!keyConflicts?.length) {
        correct = explicitKey;
        keySource = keySource ?? "explicit-key";
      }
    }

    const systemHint = post.match(/^\s*(?:system|organ\s+system)\s*:\s*([^\n]{2,60})/im)?.[1]?.trim();
    const topicHint = post.match(/^\s*topic\s*:\s*([^\n]{2,100})/im)?.[1]?.trim();
    const objective = post
      .match(/(?:educational\s+objective|learning\s+objective|bottom\s+line)\s*:?\s*\n?([\s\S]{15,500}?)(?:\n\s*\n|\n\s*(?:references?|subject|system|topic|copyright)\s*:|$)/i)?.[1]
      ?.replace(/\s+/g, " ")
      .trim();

    // Strip any repeated "Explanation" heading line across continuation pages
    const expStart = post.search(/^\s*explanation\b\s*:?/im);
    const expRaw = expStart >= 0
      ? post.slice(expStart).replace(/^\s*explanation\b\s*:?/i, "").replace(/\n\s*explanation\b\s*:?\s*\n/gi, "\n")
      : post.replace(ANSWER_RES[0], "").replace(ANSWER_RES[1], "").replace(ANSWER_RES[2], "");
    const explanation = paragraphise(tidy(expRaw));

    if (opts.choices.length < 4) warnings.push(`Only ${opts.choices.length} options found.`);
    if (!leadIn) warnings.push("No lead-in question found.");
    if (!correct && !keyConflicts?.length) warnings.push("No answer — add an answer key or pick it in review.");
    out.push({
      number: c.number,
      externalId: c.externalId,
      sourcePage: c.sourcePage,
      endPage: c.endPage,
      ...(sourcePages.length ? { sourcePages } : {}),
      stem,
      leadIn,
      choices: opts.choices.map((ch) => ({ id: ch.id, text: ch.text.trim() })),
      correct,
      ...(keySource && correct ? { keySource } : {}),
      ...(keyConflicts?.length ? { keyConflicts } : {}),
      explanation: explanation.length > 40 ? explanation : undefined,
      ...(optionsPage != null ? { optionsPage } : {}),
      lastOptionText: opts.choices[opts.choices.length - 1]?.text.trim(),
      ...(explanation.length > 40 && postPages.length ? { explanationPage: postPages[0], explanationEndPage: postPages[postPages.length - 1] } : {}),
      ...(systemHint ? { systemHint } : {}),
      ...(topicHint ? { topicHint } : {}),
      ...(objective ? { educationalObjective: objective } : {}),
      warnings,
    });
  }
  return applyExplanations(out, trailingExplanations).map(inferKeyFromExplanation);
}

/**
 * UWorld explanations discuss every wrong option as "(Choice A) …" / "(Choices C and F) …" and never label the
 * correct one. When exactly one option is left undiscussed, that is the key (the ✓ itself is an icon, not text).
 */
export function inferKeyFromExplanation(q: ParsedQuestion): ParsedQuestion {
  if (q.correct || q.keyConflicts?.length || !q.explanation || q.choices.length < 3) return q;
  const mentioned = new Set<string>();
  for (const m of q.explanation.matchAll(/\(\s*choices?\s+([A-J](?:\s*(?:,|and|&|or)\s*[A-J])*)\s*\)/gi)) {
    for (const l of m[1].match(/\b[A-Ja-j]\b/g) ?? []) mentioned.add(l.toUpperCase());
  }
  const left = q.choices.filter((c) => !mentioned.has(c.id));
  if (mentioned.size < 2 || left.length !== 1 || [...mentioned].some((l) => !q.choices.some((c) => c.id === l))) return q;
  return {
    ...q,
    correct: left[0].id,
    keySource: "inferred-from-explanation",
    warnings: [...q.warnings.filter((w) => !w.startsWith("No answer")), `Answer ${left[0].id} inferred from the explanation (the only option not discussed as wrong) — confirm it.`],
  };
}

/** Parses keys like "1:C 2:A", "1. C\n2. A", "1-C, 2-A", or a two-column "1 C 2 A" table. */
export function parseAnswerKey(text: string): Record<number, string> {
  const key: Record<number, string> = {};
  const re = /(?:^|[\s,;|])(\d{1,3})\s*[.):\-–—=]?\s*\(?([A-J])\)?(?=$|[\s,;|])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const n = Number(m[1]);
    if (n > 0 && !key[n]) key[n] = m[2];
  }
  return key;
}

/**
 * Scoped compact answer-key parser for trailing/explanation sections: only reads lines that look like
 * compact key rows ("1. D", "1:C 2:A", "1 C  2 D"), never scraping "1. A 45-year-old..." or "Type 2 B" out of prose!
 */
export function parseScopedAnswerKey(text: string): Record<number, string> {
  const key: Record<number, string> = {};
  const COMPACT_ROW = /^(?:\s*\d{1,3}\s*[.):\-–—=]?\s*\(?[A-J]\)?(?:[\s,;|]+|$))+$/;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || !COMPACT_ROW.test(line)) continue;
    const rowKeys = parseAnswerKey(line);
    for (const [k, v] of Object.entries(rowKeys)) {
      const n = Number(k);
      if (n > 0 && !key[n]) key[n] = v;
    }
  }
  return key;
}

/**
 * Applies a number-indexed answer key safely: refuses to blindly overwrite ambiguous repeated question numbers
 * (e.g. restarted blocks both starting at Item 1) and flags conflicts instead of silently clobbering verified keys.
 */
export function applyAnswerKey(qs: ParsedQuestion[], key: Record<number, string>): ParsedQuestion[] {
  const numCounts = new Map<number, number>();
  qs.forEach((q, i) => {
    const n = q.number ?? i + 1;
    numCounts.set(n, (numCounts.get(n) ?? 0) + 1);
  });
  return qs.map((q, i) => {
    const n = q.number ?? i + 1;
    const letter = key[n];
    if (!letter || !q.choices.some((c) => c.id === letter)) return q;
    if ((numCounts.get(n) ?? 0) > 1) {
      const warn = `Number-only answer key for #${n} is ambiguous across multiple questions — confirm key in review.`;
      return {
        ...q,
        warnings: q.warnings.includes(warn) ? q.warnings : [...q.warnings, warn],
      };
    }
    return {
      ...q,
      correct: letter,
      keySource: "answer-key-section",
      keyConflicts: undefined,
      warnings: q.warnings.filter((w) => !w.startsWith("No answer") && !w.includes("inferred from the explanation")),
    };
  });
}

const TRAILING_SECTION_RE =
  /(?:^|\n)\s*(?:answers?\s+(?:and|&)\s+explanations?|answer\s+key(?:\s+(?:and|&)\s+explanations?)?|answer\s+explanations?|explanations?\s+and\s+answers?|correct\s+answers|solutions?\s*(?:&|and)?\s*explanations?|answers?\s*:\s*(?=\n)|key\s*:\s*(?=\n))/gi;

/**
 * Finds a genuine trailing Answer Key / Explanations section at the back of the document.
 * Never splits on an inline "Correct answer\nC" inside a question or before subsequent full option lists!
 */
function findTrailingSectionIndex(raw: string): number {
  const matches = [...raw.matchAll(TRAILING_SECTION_RE)];
  for (let idx = matches.length - 1; idx >= 0; idx--) {
    const m = matches[idx];
    const pos = m.index ?? -1;
    if (pos <= 0) continue;
    const tail = raw.slice(pos);
    // If the tail still contains full multi-choice questions (A..B..C option runs), this is NOT a trailing key section!
    const hasEmbeddedQuestion = /(?:^|\n)\s*A\s*[.)]\s+\S[\s\S]{0,600}\n\s*B\s*[.)]\s+\S[\s\S]{0,600}\n\s*C\s*[.)]\s+\S/.test(tail);
    if (hasEmbeddedQuestion) continue;
    return pos;
  }
  return -1;
}

/** Finds an answer-key page at the end of a document ("Answer Key" heading followed by n–letter pairs). */
export function extractEmbeddedKey(raw: string): Record<number, string> {
  const i = findTrailingSectionIndex(raw);
  if (i < 0) return {};
  const key = parseScopedAnswerKey(raw.slice(i));
  return Object.keys(key).length >= 2 ? key : {};
}

/**
 * Whole-document parse: detects any trailing Answer Key / Explanations section on later PDF pages,
 * parses BOTH the scoped compact answer key AND full multi-page explanations from it (instead of dropping them),
 * and stitches everything cleanly onto the questions.
 */
export function parseDocument(
  rawInput: string,
  extraKey = "",
  extraExplanationsInput = "",
): { questions: ParsedQuestion[]; keyCount: number; explanationCount: number; unresolvedGlued: string[] } {
  // Clean extractor output first (markdown/HTML, icon junk, watermarks, OCR'd ids) and re-space glued words
  // using the vocabulary of the whole document (questions + explanations).
  const vocab = buildVocabulary(cleanExtractedText(`${rawInput}\n${extraExplanationsInput}`));
  const cleanedQ = deglueText(cleanExtractedText(rawInput), vocab);
  const cleanedE = deglueText(cleanExtractedText(extraExplanationsInput), vocab);
  const raw = cleanedQ.text;
  const extraExplanations = cleanedE.text;
  const unresolvedGlued = [...new Set([...cleanedQ.unresolved, ...cleanedE.unresolved])];
  let body = raw;
  let key: Record<number, string> = {};
  const explanations: ParsedExplanation[] = [];

  const splitIdx = findTrailingSectionIndex(raw);
  if (splitIdx > 0) {
    const prefix = raw.slice(0, splitIdx);
    const lastPageMatches = [...prefix.matchAll(/\[PDF page (\d+)\]/gi)];
    const activePageTag = lastPageMatches.length ? `[PDF page ${lastPageMatches[lastPageMatches.length - 1][1]}]\n` : "";
    const tail = activePageTag + raw.slice(splitIdx);
    const tailExps = parseExplanationsText(tail);
    const tailKey = parseScopedAnswerKey(tail);
    // Treat as a split Answer/Explanation section only if it genuinely yields explanations or ≥2 scoped keys
    // AND the prefix actually contains questions (don't split on an inline "Explanation:" inside Q1!).
    const prefixHasOptions = /\n\s*A\s*[.)]\s+\S/.test(prefix) || /\n\s*A\s{2,}\S/.test(prefix);
    if (prefixHasOptions && (tailExps.length >= 1 || Object.keys(tailKey).length >= 2)) {
      body = prefix;
      explanations.push(...tailExps);
      if (Object.keys(tailKey).length >= 2) key = tailKey;
    }
  }

  if (extraExplanations.trim()) {
    explanations.push(...parseExplanationsText(extraExplanations));
    const extraExpKeys = parseScopedAnswerKey(extraExplanations);
    if (Object.keys(extraExpKeys).length >= 1) key = { ...key, ...extraExpKeys };
  }
  if (extraKey.trim()) key = { ...key, ...parseAnswerKey(extraKey) };

  let questions = parseQuestionsText(body);
  if (explanations.length) questions = applyExplanations(questions, explanations);
  if (Object.keys(key).length) questions = applyAnswerKey(questions, key);

  const explanationCount = questions.filter((q) => !!(q.explanation && q.explanation.trim().length > 20)).length;
  return { questions, keyCount: Object.keys(key).length, explanationCount, unresolvedGlued };
}
