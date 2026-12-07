// Fast local question parser (no AI, no tokens) for selectable-text PDFs and pasted questions.
// Splits numbered questions, A–J options, answers and explanations, and strips page furniture.

import { LETTERS } from "../util/id";
import { buildVocabulary, cleanExtractedText, deglueText } from "./cleanText";

export interface ParsedFigure {
  /** Index of the source image (screenshot / rasterised page) the figure is cropped from */
  imageIndex: number;
  /** Normalised [x0, y0, x1, y1] in 0..1 */
  bbox: [number, number, number, number];
  caption?: string;
  /** Where the figure appears: with the question, or in the answer explanation */
  placement?: "stem" | "explanation";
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
  /** PDF page range where a later-page explanation for this question appears (for attaching explanation images) */
  explanationPage?: number;
  explanationEndPage?: number;
  /** Screenshots (indexes into the import's images) this question was pieced together from */
  sourceImages?: number[];
  /** PDF page holding the last answer option — figures below the options on this page belong to the explanation */
  optionsPage?: number;
  /** Last answer option's text, used to find where the options end on the page */
  lastOptionText?: string;
  /** How the key was found when it wasn't printed as text */
  keySource?: "inferred-from-explanation";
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
const OPTION_LEAD = /^(\s*)(?:[-+*]\s+|[\u25A0-\u25FF\u2610-\u2612\u26AA\u26AB\u2022\u25E6\uF000-\uF8FF]\s*|(?:[0Oo©®@]\.?|\(\)|\[\])\s+)+(?=\(?\**[A-J]\**\s*[.):])/;

function normalizeOptionLine(l: string): string {
  return l
    .replace(OPTION_LEAD, "$1")
    .replace(/^(\s*)\*\*\(?([A-J])\s*([.):])\*\*\s*/, "$1$2$3 ") // **A.** text
    .replace(/^(\s*)\*\*([A-J])\*\*\s*([.):])\s*/, "$1$2$3 ");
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

/** Finds the last run of option lines A, B, C… in sequence (standard A./A)/(A) or AMBOSS bare-badge format). */
function findOptionsWithRe(
  lines: string[],
  re: RegExp,
  minChoices: number,
  linePages?: (number | undefined)[],
): { startLine: number; endLine: number; choices: { id: string; text: string }[]; markedCorrect?: string; dupStart?: number } | null {
  let best: { startLine: number; endLine: number; choices: { id: string; text: string }[]; markedCorrect?: string; dupStart?: number } | null = null;
  const runs: { startLine: number; choices: { id: string; text: string }[] }[] = [];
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
    let markedCorrect: string | undefined = /[✓✔]/.test(m[1] ?? "") || first.markedCorrect ? "A" : undefined;
    const choices: { id: string; text: string }[] = [{ id: "A", text: first.clean }];
    let j = i + 1;
    for (; j < lines.length; j++) {
      if (/^\s*```/.test(lines[j]) || /^\s*\|/.test(lines[j])) break;
      const n = lines[j].match(re);
      const expected = LETTERS[choices.length];
      if (n && n[2] === expected) {
        const parsed = stripChoiceDecorations(n[3] ?? "");
        if (!markedCorrect && (/[✓✔]/.test(n[1] ?? "") || parsed.markedCorrect)) markedCorrect = n[2];
        choices.push({ id: n[2], text: parsed.clean });
        continue;
      }
      if (!lines[j].trim()) {
        // blank line: options may continue after it
        const next = lines.slice(j + 1).find((x) => x.trim());
        const nm = next?.match(re);
        if (nm && nm[2] === LETTERS[choices.length]) continue;
        break;
      }
      if (TERMINATOR.test(lines[j]) || lines[j].startsWith("@@")) break;
      if (n) break; // out-of-order letter
      // An option never runs onto the next page: what follows there is the repeated stem or the explanation.
      if (linePages && linePages[j] != null && linePages[j - 1] != null && linePages[j] !== linePages[j - 1]) break;
      // A long sentence after an option that already has text is explanation, not a wrapped option.
      const lastText = choices[choices.length - 1].text;
      if (lines[j].trim().length > 120 && lastText.split(/\s+/).length >= 2 && /[.?!]\s+[A-Z(]/.test(lines[j])) break;
      // continuation of the previous option (wrapped line or AMBOSS split-line badge where text sits below the letter)
      const cont = stripChoiceDecorations(lines[j].trim());
      if (!markedCorrect && cont.markedCorrect) markedCorrect = choices[choices.length - 1].id;
      if (cont.clean) choices[choices.length - 1].text = `${choices[choices.length - 1].text} ${cont.clean}`.trim();
    }
    if (choices.length >= minChoices && choices.every((c) => c.text.length > 0)) {
      runs.push({ startLine: i, choices });
      if (!best || i > best.startLine) best = { startLine: i, endLine: j, choices, markedCorrect };
    }
    i = j - 1;
  }
  // Exam-screen prints repeat the item on several pages (unanswered → answered with % → explanation). When the
  // same option list appears more than once, the question starts before the FIRST copy; everything between the
  // copies is the repeated stem and is dropped.
  if (best) {
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
    // the last option of the earlier copy may have swallowed the start of the next page ("1/160,000 husband is…")
    const same = (a: string, b: string) => {
      const x = norm(a);
      const y = norm(b);
      return x === y || (x.length > 0 && y.length > 0 && (x.startsWith(y) || y.startsWith(x)));
    };
    const first = runs.find(
      (r) => r.startLine < best!.startLine && r.choices.length === best!.choices.length && r.choices.every((c, i) => same(c.text, best!.choices[i].text)),
    );
    if (first) best.dupStart = first.startLine;
  }
  return best;
}

function findOptions(
  lines: string[],
  linePages?: (number | undefined)[],
): { startLine: number; endLine: number; choices: { id: string; text: string }[]; markedCorrect?: string; dupStart?: number } | null {
  return findOptionsWithRe(lines, OPTION_RE, 2, linePages) ?? findOptionsWithRe(lines, AMBOSS_OPTION_RE, 3, linePages);
}

/** Splits "A) foo B) bar C) baz" written on one line into options. */
function findInlineOptions(lines: string[]): { startLine: number; endLine: number; choices: { id: string; text: string }[]; prefix?: string; markedCorrect?: string } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!/(?:^|\s)\(?A\s*[.)]\s*[A-Z0-9(]/.test(l) || !/\sB\s*[.)]\s*[A-Z0-9(]/.test(l)) continue;
    const all = l.split(/(?:^|\s+)\(?([A-J])\s*[.)]\s*(?=[A-Z0-9(])/);
    const prefix = all[0].trim();
    const parts = all.slice(1);
    const choices: { id: string; text: string }[] = [];
    for (let k = 0; k < parts.length - 1; k += 2) choices.push({ id: parts[k], text: stripChoiceDecorations(parts[k + 1]).clean });
    if (choices.length >= 3 && choices.every((c, idx) => c.id === LETTERS[idx])) return { startLine: i, endLine: i + 1, choices, prefix };
  }
  return null;
}

const ANSWER_RES: RegExp[] = [
  /(?:the\s+)?correct\s+answer\s*(?:is|:|-)?\s*\(?\s*([A-J])\b/i,
  /^\s*answer\s*[:.\-]?\s*\(?\s*([A-J])\b/im,
  /^\s*correct\s*answer\s*\n+\s*([A-J])\s*$/im,
  /\(\s*choice\s+([A-J])\s*\)\s+is\s+correct/i,
  /\bchoice\s+([A-J])\s+is\s+(?:the\s+)?correct\b/i,
];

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
  const leading = joined.match(/^\s*(?:correct\s+answer\s*(?:is|:|-)?\s*)?\(?([A-J])\)?(?:\s*[.):\-–]\s+|\s+is\s+(?:the\s+)?correct\b)/i);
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
    const m = l.match(/^\s*(?:(?:question|item|q)\s*#?\s*|#)?(\d{1,3})\s*(?:[.):\-–]|(?:\s+explanation\s*:?))\s*(.*)$/i);
    if (m) {
      const n = Number(m[1]);
      const rest = (m[2] ?? "").trim();
      // Guard against numbered prose lists inside an explanation (require either answer/explanation cue, fresh start, or sequential number)
      const prevNum = cur?.number ?? 0;
      const looksLikeExpHeader =
        /^(?:(?:the\s+)?correct\s+answer|answer|explanation|choice\s+[a-j]|\(?[A-J]\)\s|(?=[A-J][.):\-–]\s))/i.test(rest) ||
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

/** Stitches parsed later-page explanations (answer key, full rationale, objective, figures, page range) onto matching questions. */
export function applyExplanations(qs: ParsedQuestion[], exps: ParsedExplanation[]): ParsedQuestion[] {
  if (!exps.length) return qs;
  const byExtId = new Map<string, ParsedExplanation>();
  const byNum = new Map<number, ParsedExplanation>();
  for (const e of exps) {
    if (e.externalId) byExtId.set(e.externalId, e);
    if (e.number != null && !byNum.has(e.number)) byNum.set(e.number, e);
  }
  return qs.map((q, i) => {
    const match = (q.externalId ? byExtId.get(q.externalId) : undefined) ?? byNum.get(q.number ?? i + 1);
    if (!match) return q;
    const validLetter = match.correct && q.choices.some((c) => c.id === match.correct) ? match.correct : undefined;
    const nextCorrect = q.correct ?? validLetter;
    const mergedExp =
      match.explanation && (!q.explanation || match.explanation.length > q.explanation.length)
        ? match.explanation
        : q.explanation;
    const mergedFigures = [...(q.figures ?? []), ...(match.figures ?? [])];
    return {
      ...q,
      correct: nextCorrect,
      explanation: mergedExp,
      educationalObjective: q.educationalObjective ?? match.educationalObjective,
      systemHint: q.systemHint ?? match.systemHint,
      topicHint: q.topicHint ?? match.topicHint,
      explanationPage: q.explanationPage ?? match.sourcePage,
      explanationEndPage: q.explanationEndPage ?? match.endPage ?? match.sourcePage,
      ...(mergedFigures.length ? { figures: mergedFigures } : {}),
      warnings: nextCorrect ? q.warnings.filter((w) => !w.startsWith("No answer")) : q.warnings,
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

export function parseQuestionsText(raw: string): ParsedQuestion[] {
  const chunks = splitQuestions(cleanLines(raw));
  const out: ParsedQuestion[] = [];
  const trailingExplanations: ParsedExplanation[] = [];
  for (const c of chunks) {
    const opts: { startLine: number; endLine: number; choices: { id: string; text: string }[]; prefix?: string; markedCorrect?: string; dupStart?: number } | null =
      findOptions(c.lines, c.linePages) ?? findInlineOptions(c.lines);
    const warnings: string[] = [];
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
    const pre = tidy([...c.lines.slice(0, opts.dupStart ?? opts.startLine), opts.prefix ?? ""].join("\n"));
    const post = c.lines.slice(opts.endLine).join("\n");
    const optionsPage = c.linePages?.[opts.endLine - 1] ?? c.linePages?.[opts.startLine];
    const postPages = c.lines
      .map((l, k) => (k >= opts.endLine && l.trim() ? c.linePages?.[k] : undefined))
      .filter((p): p is number => p != null);
    const { stem, leadIn } = splitLeadIn(pre);
    let correct: string | undefined = opts.markedCorrect;
    for (const r of ANSWER_RES) {
      const m = post.match(r);
      if (m && opts.choices.some((ch) => ch.id === m[1].toUpperCase())) {
        correct = m[1].toUpperCase();
        break;
      }
    }
    const systemHint = post.match(/^\s*(?:system|organ\s+system)\s*:\s*([^\n]{2,60})/im)?.[1]?.trim();
    const topicHint = post.match(/^\s*topic\s*:\s*([^\n]{2,100})/im)?.[1]?.trim();
    const objective = post
      .match(/(?:educational\s+objective|learning\s+objective|bottom\s+line)\s*:?\s*\n?([\s\S]{15,500}?)(?:\n\s*\n|\n\s*(?:references?|subject|system|topic|copyright)\s*:|$)/i)?.[1]
      ?.replace(/\s+/g, " ")
      .trim();

    const expStart = post.search(/^\s*explanation\b\s*:?/im);
    const explanation = paragraphise(
      tidy(expStart >= 0 ? post.slice(expStart).replace(/^\s*explanation\b\s*:?/i, "") : post.replace(ANSWER_RES[0], "").replace(ANSWER_RES[1], "")),
    );
    if (opts.choices.length < 4) warnings.push(`Only ${opts.choices.length} options found.`);
    if (!leadIn) warnings.push("No lead-in question found.");
    if (!correct) warnings.push("No answer — add an answer key or pick it in review.");
    out.push({
      number: c.number,
      externalId: c.externalId,
      sourcePage: c.sourcePage,
      endPage: c.endPage,
      stem,
      leadIn,
      choices: opts.choices.map((ch) => ({ id: ch.id, text: ch.text.trim() })),
      correct,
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
  if (q.correct || !q.explanation || q.choices.length < 3) return q;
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
  const re = /(?:^|[\s,;|])(\d{1,3})\s*[.):\-–=]?\s*\(?([A-J])\)?(?=$|[\s,;|])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const n = Number(m[1]);
    if (n > 0 && !key[n]) key[n] = m[2];
  }
  return key;
}

/** Applies a key by question number (or by position when the questions have no numbers). */
export function applyAnswerKey(qs: ParsedQuestion[], key: Record<number, string>): ParsedQuestion[] {
  return qs.map((q, i) => {
    const n = q.number ?? i + 1;
    const letter = key[n];
    if (!letter || !q.choices.some((c) => c.id === letter)) return q;
    return { ...q, correct: letter, warnings: q.warnings.filter((w) => !w.startsWith("No answer")) };
  });
}

const TRAILING_SECTION_RE =
  /(?:^|\n)\s*(?:answers?\s+(?:and|&)\s+explanations?|answer\s+key(?:\s+(?:and|&)\s+explanations?)?|answer\s+explanations?|explanations?\s+and\s+answers?|correct\s+answers?|solutions?\s*(?:&|and)?\s*explanations?|answers?\s*:\s*(?=\n)|key\s*:\s*(?=\n))/i;

/** Finds an answer-key page at the end of a document ("Answer Key" heading followed by n–letter pairs). */
export function extractEmbeddedKey(raw: string): Record<number, string> {
  const i = raw.search(TRAILING_SECTION_RE);
  if (i < 0) return {};
  const key = parseAnswerKey(raw.slice(i));
  return Object.keys(key).length >= 2 ? key : {};
}

/**
 * Whole-document parse: detects any trailing Answer Key / Explanations section on later PDF pages,
 * parses BOTH the compact answer key AND full multi-page explanations from it (instead of dropping them),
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

  const splitIdx = raw.search(TRAILING_SECTION_RE);
  if (splitIdx > 0) {
    const prefix = raw.slice(0, splitIdx);
    const lastPageMatches = [...prefix.matchAll(/\[PDF page (\d+)\]/gi)];
    const activePageTag = lastPageMatches.length ? `[PDF page ${lastPageMatches[lastPageMatches.length - 1][1]}]\n` : "";
    const tail = activePageTag + raw.slice(splitIdx);
    const tailExps = parseExplanationsText(tail);
    const tailKey = parseAnswerKey(tail);
    // Treat as a split Answer/Explanation section only if it genuinely yields explanations or ≥2 keys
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
    const extraExpKeys = parseAnswerKey(extraExplanations);
    if (Object.keys(extraExpKeys).length >= 1) key = { ...key, ...extraExpKeys };
  }
  if (extraKey.trim()) key = { ...key, ...parseAnswerKey(extraKey) };

  let questions = parseQuestionsText(body);
  if (explanations.length) questions = applyExplanations(questions, explanations);
  if (Object.keys(key).length) questions = applyAnswerKey(questions, key);

  const explanationCount = questions.filter((q) => !!(q.explanation && q.explanation.trim().length > 20)).length;
  return { questions, keyCount: Object.keys(key).length, explanationCount, unresolvedGlued };
}
