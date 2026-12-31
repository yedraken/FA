// Line-pointer extraction: number every line of the (cleaned) extracted text, ask the AI which lines make up each
// question / option / explanation, and copy those exact lines here. The AI's answer has no text fields, so the
// question text can never be paraphrased, and the reply is tiny (fast, no output-limit errors).

import { activeAiConfig } from "../ai/client";
import { adaptiveCeiling, adaptiveStart, callJson, isBusyError, ProviderError, type CallOptions } from "../ai/providers";
import { LINE_POINTER_SYSTEM, linePointerPrompt } from "../ai/prompts/importer";
import { runAdaptivePool } from "../util/adaptivePool";
import { LETTERS } from "../util/id";
import type { RunLogger } from "./importLog";
import {
  applyExplanations,
  inferKeyFromExplanation,
  paragraphise,
  splitLeadIn,
  stripChoiceDecorations,
  tidy,
  type ParsedExplanation,
  type ParsedQuestion,
} from "./parseText";

export interface NumberedLine {
  n: number;
  page: number;
  text: string;
}

/** Numbers the non-empty lines of each page (1-based, across all pages). */
export function numberLines(pages: { page: number; text: string }[]): NumberedLine[] {
  const out: NumberedLine[] = [];
  for (const p of pages) {
    for (const raw of p.text.split("\n")) {
      const text = raw.replace(/\s+$/, "");
      if (!text.trim() || /^\[PDF page \d+\]$/.test(text.trim())) continue;
      out.push({ n: out.length + 1, page: p.page, text });
    }
  }
  return out;
}

export function renderNumbered(lines: NumberedLine[]): string {
  return lines.map((l) => `[L${l.n} p${l.page}] ${l.text}`).join("\n");
}

/** Output of the line-pointer pass: questions as in every other path, plus explanations for questions elsewhere. */
export interface PointerQuestion extends ParsedQuestion {
  partial?: boolean;
  matchedImageIndices?: number[];
  explanationImageIndices?: number[];
  /** First line number the question starts on (for de-duplication across overlapping chunks) */
  firstLine?: number;
}

type Range = [number, number];
const num = (x: unknown) => (typeof x === "number" ? x : Number(x));
const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));

function toRanges(x: unknown, maxLine: number): Range[] {
  if (!Array.isArray(x)) return [];
  // accept [a,b] as well as [[a,b],…]
  const list = x.length === 2 && x.every((v) => typeof v === "number" || /^\d+$/.test(String(v))) ? [x] : x;
  const out: Range[] = [];
  for (const r of list) {
    if (!Array.isArray(r) || !r.length) continue;
    let a = Math.round(num(r[0]));
    let b = Math.round(num(r[r.length - 1]));
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, a);
    b = Math.min(maxLine, b);
    if (a > b || b - a > 600) continue;
    out.push([a, b]);
  }
  return out;
}

/** Header / app-furniture lines that never belong in question or explanation text, even inside a range. */
const FURNITURE_LINE =
  /^\s*(?:item\s*\d{1,3}\s*of\s*\d{1,3}\b.*|question\s*id\s*[:#]?\s*\d+.*|block time remaining\b.*|time spent\b.*|\d{1,3}\s*mins?,?\s*\d{1,2}\s*secs?|\d{1,3}\s*%\s*(?:answered correctly)?|answered correctly|(?:in)?correct|correct answer\s*:?\s*[A-J]?|tutor|timed|(?:mark|previous|next|feedback|suspend|end block|full screen|tutorial|lab values|notes|calculator)(?:\s{2,}\S.*)?|copyright\b.*|.*all rights reserved\.?)\s*$/i;

function linesIn(ranges: Range[], byN: Map<number, NumberedLine>, skip: Set<number>): NumberedLine[] {
  const seen = new Set<number>();
  const out: NumberedLine[] = [];
  for (const [a, b] of ranges) {
    for (let n = a; n <= b; n++) {
      if (seen.has(n) || skip.has(n)) continue;
      const l = byN.get(n);
      if (!l || FURNITURE_LINE.test(l.text)) continue;
      seen.add(n);
      out.push(l);
    }
  }
  return out.sort((x, y) => x.n - y.n);
}

const LETTER_PREFIX = /^\s*([✓✔✗✘✕×•○●□■]\s*)?\(?([A-J])\s*[.):]\s*/;

/** Text of one option from its lines: drop the "A." badge, ✓/✗ icons and peer percentages. */
function choiceText(id: string, lines: NumberedLine[], sharedLine: boolean): { text: string; marked: boolean } {
  let joined = lines.map((l) => l.text.trim()).join(" ");
  let marked = /^[✓✔]/.test(joined.trim());
  if (sharedLine) {
    // several options on one printed line: cut out just this letter's part
    const re = new RegExp(`(?:^|\\s)[✓✔]?\\s*\\(?${id}\\s*[.):]\\s*(.*?)(?=\\s+[✓✔✗✘]?\\s*\\(?[A-J]\\s*[.):]\\s|$)`);
    const m = joined.match(re);
    if (m) {
      marked = marked || new RegExp(`[✓✔]\\s*\\(?${id}\\s*[.):]`).test(joined);
      joined = m[1];
    }
  }
  const prefix = joined.match(LETTER_PREFIX);
  if (prefix) {
    if (prefix[1] && /[✓✔]/.test(prefix[1])) marked = true;
    joined = joined.slice(prefix[0].length);
  }
  const d = stripChoiceDecorations(joined);
  return { text: d.clean.replace(/\s+/g, " ").trim(), marked: marked || d.markedCorrect };
}

const bodyText = (lines: NumberedLine[]) => tidy(lines.map((l) => l.text).join("\n"));
/** Explanation text without a bare "Explanation" heading line at the top. */
const explanationText = (lines: NumberedLine[]) => paragraphise(bodyText(lines).replace(/^\s*(?:answer\s*(?:&|and)\s*)?explanations?\s*:?\s*\n/i, ""));

/**
 * Turns the model's pointer JSON into questions by slicing the numbered lines. Pure — unit tested.
 * Anything that points outside the text, or yields fewer than 2 options, is dropped (and reported in `rejected`).
 */
export function slicePointerResponse(
  raw: { questions?: unknown[]; explanations?: unknown[] },
  lines: NumberedLine[],
  imageCount: number,
): { questions: PointerQuestion[]; explanations: (ParsedExplanation & { images?: number[] })[]; rejected: string[] } {
  const byN = new Map(lines.map((l) => [l.n, l]));
  const maxLine = lines.length ? lines[lines.length - 1].n : 0;
  const imgIdx = (x: unknown) => (Array.isArray(x) ? x.map(num).filter((n) => Number.isInteger(n) && n >= 0 && n < imageCount) : []);
  const questions: PointerQuestion[] = [];
  const explanations: (ParsedExplanation & { images?: number[] })[] = [];
  const rejected: string[] = [];

  for (const r of raw.questions ?? []) {
    const o = (r ?? {}) as Record<string, unknown>;
    const label = `Q${str(o.number) || "?"}${o.externalId ? ` (id ${str(o.externalId)})` : ""}`;
    const skip = new Set((Array.isArray(o.skip) ? o.skip : []).map((n) => Math.round(num(n))));
    const qLines = linesIn(toRanges(o.question ?? o.stem, maxLine), byN, skip);
    const rawChoices = (Array.isArray(o.choices) ? o.choices : []).map((c, i) => {
      const co = (c ?? {}) as Record<string, unknown>;
      const id = (str(co.id).trim().toUpperCase().match(/[A-J]/)?.[0] ?? LETTERS[i]) as string;
      return { id, ranges: toRanges(co.lines, maxLine) };
    });
    // how many options point at each line (several options printed on one line)
    const lineUse = new Map<number, number>();
    for (const c of rawChoices) for (const [a, b] of c.ranges) for (let n = a; n <= b; n++) lineUse.set(n, (lineUse.get(n) ?? 0) + 1);
    let marked: string | undefined;
    const choices: { id: string; text: string }[] = [];
    let lastChoiceLine: NumberedLine | undefined;
    for (const c of rawChoices) {
      if (choices.some((x) => x.id === c.id)) continue;
      const cl = linesIn(c.ranges, byN, skip);
      if (!cl.length) continue;
      const shared = cl.some((l) => (lineUse.get(l.n) ?? 0) > 1);
      const t = choiceText(c.id, cl, shared);
      if (!t.text) continue;
      if (t.marked) marked = c.id;
      choices.push({ id: c.id, text: t.text });
      if (!lastChoiceLine || cl[cl.length - 1].n > lastChoiceLine.n) lastChoiceLine = cl[cl.length - 1];
    }
    if (!qLines.length || choices.length < 2) {
      rejected.push(`${label}: ${!qLines.length ? "no question lines" : `only ${choices.length} option(s)`} after slicing`);
      continue;
    }
    // never let an option's line also count as stem text
    const choiceLineNs = new Set<number>();
    for (const c of rawChoices) for (const [a, b] of c.ranges) for (let n = a; n <= b; n++) choiceLineNs.add(n);
    const stemLines = qLines.filter((l) => !choiceLineNs.has(l.n));
    const { stem, leadIn } = splitLeadIn(bodyText(stemLines));
    const expLines = linesIn(toRanges(o.explanation, maxLine), byN, skip);
    const objLines = linesIn(toRanges(o.objective, maxLine), byN, skip);
    const correctRaw = str(o.correct).trim().toUpperCase().match(/^[A-J]$/)?.[0];
    const correct = [correctRaw, marked].find((x) => x && choices.some((c) => c.id === x));
    const stemImgs = imgIdx(o.stemImages);
    const expImgs = imgIdx(o.explanationImages);
    const pages = [...stemLines, ...linesIn(rawChoices.flatMap((c) => c.ranges), byN, skip)].map((l) => l.page);
    const q: PointerQuestion = {
      number: Number(o.number) || undefined,
      externalId: str(o.externalId).trim() || undefined,
      stem,
      leadIn,
      choices,
      correct,
      explanation: expLines.length ? explanationText(expLines) : undefined,
      educationalObjective: objLines.length ? bodyText(objLines).replace(/^educational objective\s*:?\s*/i, "") : undefined,
      sourcePage: Math.min(...pages),
      endPage: Math.max(...pages),
      ...(expLines.length ? { explanationPage: expLines[0].page, explanationEndPage: expLines[expLines.length - 1].page } : {}),
      optionsPage: lastChoiceLine?.page,
      lastOptionText: choices[choices.length - 1]?.text,
      matchedImageIndices: [...new Set([...stemImgs, ...expImgs])],
      explanationImageIndices: expImgs,
      firstLine: stemLines[0]?.n ?? qLines[0].n,
      warnings: [],
    };
    questions.push(inferKeyFromExplanation(q) as PointerQuestion);
  }

  for (const r of raw.explanations ?? []) {
    const o = (r ?? {}) as Record<string, unknown>;
    const skip = new Set((Array.isArray(o.skip) ? o.skip : []).map((n) => Math.round(num(n))));
    const expLines = linesIn(toRanges(o.explanation, maxLine), byN, skip);
    const objLines = linesIn(toRanges(o.objective, maxLine), byN, skip);
    const correct = str(o.correct).trim().toUpperCase().match(/^[A-J]$/)?.[0];
    if (!expLines.length && !correct) continue;
    explanations.push({
      number: Number(o.number) || undefined,
      externalId: str(o.externalId).trim() || undefined,
      correct,
      explanation: expLines.length ? explanationText(expLines) : "",
      educationalObjective: objLines.length ? bodyText(objLines).replace(/^educational objective\s*:?\s*/i, "") : undefined,
      sourcePage: expLines[0]?.page,
      endPage: expLines[expLines.length - 1]?.page,
      images: imgIdx(o.images),
    });
  }
  return { questions, explanations, rejected };
}

/**
 * Reconciles complementary spans of a question found across overlapping chunks or split retries.
 * Never discards an earlier chunk's options or a later chunk's explanation/key; different verified
 * externalIds can never merge.
 */
export function dedupeQuestions(qs: PointerQuestion[]): PointerQuestion[] {
  const out: PointerQuestion[] = [];

  const isSame = (a: PointerQuestion, b: PointerQuestion): boolean => {
    if (a.externalId && b.externalId) return a.externalId === b.externalId;
    if (a.firstLine != null && b.firstLine != null && a.firstLine === b.firstLine) return true;
    if (a.number != null && b.number != null && a.number === b.number) {
      // Guard against restarted blocks sharing Item 1: require overlapping pages or compatible stem/options
      const aStart = a.sourcePage ?? 0;
      const aEnd = a.endPage ?? aStart;
      const bStart = b.sourcePage ?? 0;
      const bEnd = b.endPage ?? bStart;
      const pagesNear = Math.abs(aStart - bStart) <= 3 || (aStart <= bEnd + 1 && bStart <= aEnd + 1);
      if (pagesNear) return true;
    }
    return false;
  };

  const reconcile = (a: PointerQuestion, b: PointerQuestion): PointerQuestion => {
    // Reconcile options by union, keeping canonical A–J order and cleaner non-empty text
    const choiceMap = new Map<string, string>();
    const [primary, secondary] = a.choices.length >= b.choices.length ? [a, b] : [b, a];
    for (const c of primary.choices) choiceMap.set(c.id, c.text);
    for (const c of secondary.choices) {
      const prev = choiceMap.get(c.id);
      if (!prev || (!prev.trim() && c.text.trim())) choiceMap.set(c.id, c.text);
    }
    const choices = [...choiceMap.entries()]
      .sort((x, y) => LETTERS.indexOf(x[0]) - LETTERS.indexOf(y[0]))
      .map(([id, text]) => ({ id, text }));

    // Reconcile keys: verified key beats inferred; conflicting verified keys are surfaced!
    const aVer = !!a.correct && a.keySource !== "inferred-from-explanation" && choices.some((c) => c.id === a.correct);
    const bVer = !!b.correct && b.keySource !== "inferred-from-explanation" && choices.some((c) => c.id === b.correct);
    let correct: string | undefined;
    let keySource = primary.keySource;
    let keyConflicts = [...new Set([...(a.keyConflicts ?? []), ...(b.keyConflicts ?? [])])].sort();
    const warnings = [...new Set([...a.warnings, ...b.warnings])];
    if (aVer && bVer && a.correct !== b.correct) {
      keyConflicts = [...new Set([...keyConflicts, a.correct!, b.correct!])].sort();
      correct = undefined;
      keySource = undefined;
      warnings.push(`Conflicting answer keys (${keyConflicts.join(" vs ")}) across overlapping chunks — confirm in review.`);
    } else if (aVer) {
      correct = a.correct;
      keySource = a.keySource;
    } else if (bVer) {
      correct = b.correct;
      keySource = b.keySource;
    } else if (a.correct && choices.some((c) => c.id === a.correct)) {
      correct = a.correct;
      keySource = a.keySource;
    } else if (b.correct && choices.some((c) => c.id === b.correct)) {
      correct = b.correct;
      keySource = b.keySource;
    }

    const [earlier, later] = (a.firstLine ?? a.sourcePage ?? 0) <= (b.firstLine ?? b.sourcePage ?? 0) ? [a, b] : [b, a];
    const stem = a.stem.length >= b.stem.length ? a.stem : b.stem;
    const leadIn = a.leadIn.length >= b.leadIn.length ? a.leadIn : b.leadIn;
    let explanation: string | undefined;
    if (earlier.explanation && later.explanation) {
      if (earlier.explanation.includes(later.explanation)) explanation = earlier.explanation;
      else if (later.explanation.includes(earlier.explanation)) explanation = later.explanation;
      else explanation = `${earlier.explanation}\n\n${later.explanation}`;
    } else {
      explanation = earlier.explanation ?? later.explanation;
    }

    const minDef = (...xs: (number | undefined)[]) => {
      const v = xs.filter((x): x is number => x != null);
      return v.length ? Math.min(...v) : undefined;
    };
    const maxDef = (...xs: (number | undefined)[]) => {
      const v = xs.filter((x): x is number => x != null);
      return v.length ? Math.max(...v) : undefined;
    };
    return {
      ...primary,
      number: primary.number ?? secondary.number,
      externalId: primary.externalId ?? secondary.externalId,
      stem,
      leadIn,
      choices,
      correct,
      keySource,
      ...(keyConflicts.length > 1 ? { keyConflicts } : { keyConflicts: undefined }),
      explanation,
      educationalObjective: primary.educationalObjective ?? secondary.educationalObjective,
      sourcePage: minDef(a.sourcePage, b.sourcePage),
      endPage: maxDef(a.endPage, b.endPage, a.sourcePage, b.sourcePage),
      explanationPage: minDef(a.explanationPage, b.explanationPage),
      explanationEndPage: maxDef(a.explanationEndPage, b.explanationEndPage),
      optionsPage: primary.optionsPage ?? secondary.optionsPage,
      lastOptionText: choices[choices.length - 1]?.text,
      matchedImageIndices: [...new Set([...(a.matchedImageIndices ?? []), ...(b.matchedImageIndices ?? [])])],
      explanationImageIndices: [...new Set([...(a.explanationImageIndices ?? []), ...(b.explanationImageIndices ?? [])])],
      firstLine: minDef(a.firstLine, b.firstLine),
      warnings,
    };
  };

  for (const q of qs) {
    const i = out.findIndex((x) => isSame(x, q));
    if (i < 0) out.push(q);
    else out[i] = reconcile(out[i], q);
  }
  return out.sort((a, b) => (a.firstLine ?? 0) - (b.firstLine ?? 0));
}

export interface PointerResult {
  questions: PointerQuestion[];
  explanations: ParsedExplanation[];
  /** Pages the AI couldn't map (errors after splitting down to one page) — the caller falls back for these */
  failedPages: number[];
}

export interface NeighborQuestionContext {
  externalId?: string;
  number?: number;
  sourcePage?: number;
  endPage?: number;
  optionLabels: string[];
  hasExplanation: boolean;
  tailSnippet?: string;
}

/**
 * Line-pointer extraction over page texts. Chunks are page-aligned with a one-page overlap so a question that runs
 * across a chunk boundary is seen whole at least once; complementary spans are reconciled afterwards.
 */
export async function assembleWithLinePointers(
  pages: { page: number; text: string }[],
  images: { page: number; width: number; height: number }[],
  opts: {
    onStatus?: (m: string) => void;
    signal?: AbortSignal;
    log?: RunLogger;
    label?: string;
    callOpts?: Partial<CallOptions>;
    /** Read-only neighbor question summaries carried across retry boundaries so the AI can link continuations/explanations cleanly. */
    neighborContext?: NeighborQuestionContext[];
  } = {},
): Promise<PointerResult> {
  const cfg = activeAiConfig();
  const lines = numberLines(pages);
  const log = opts.log;
  if (!lines.length) return { questions: [], explanations: [], failedPages: [] };
  const MAX_CHARS = 28_000;
  // page-aligned chunks
  const pageLines = new Map<number, NumberedLine[]>();
  for (const l of lines) pageLines.set(l.page, [...(pageLines.get(l.page) ?? []), l]);
  const order = [...pageLines.keys()];
  const chunks: number[][] = [];
  let cur: number[] = [];
  let len = 0;
  for (const p of order) {
    const pl = renderNumbered(pageLines.get(p)!).length;
    if (cur.length && len + pl > MAX_CHARS) {
      chunks.push(cur);
      const overlap = cur[cur.length - 1];
      cur = [overlap];
      len = renderNumbered(pageLines.get(overlap)!).length;
    }
    cur.push(p);
    len += pl;
  }
  if (cur.length) chunks.push(cur);
  log?.info(`Line pointers: ${lines.length} numbered lines on ${order.length} page(s) → ${chunks.length} chunk(s) for ${cfg.provider}/${cfg.model}`);

  const failedPages: number[] = [];
  const allQ: PointerQuestion[] = [];
  const allE: (ParsedExplanation & { images?: number[] })[] = [];
  let done = 0;

  const formatNeighborContext = (chunkPages: number[]): string => {
    if (!opts.neighborContext?.length) return "";
    const minP = Math.min(...chunkPages);
    const maxP = Math.max(...chunkPages);
    const relevant = opts.neighborContext.filter(
      (n) => n.sourcePage == null || (n.sourcePage <= maxP + 2 && (n.endPage ?? n.sourcePage) >= minP - 2),
    );
    if (!relevant.length) return "";
    return (
      "Read-only context of already-parsed neighboring questions (do NOT re-emit locked questions unless returning a standalone explanation entry in `explanations`):\n" +
      relevant
        .map(
          (n) =>
            `- ${n.externalId ? `ID ${n.externalId}` : `Item ${n.number ?? "?"}`} (p.${n.sourcePage ?? "?"}–${n.endPage ?? n.sourcePage ?? "?"}) · options: ${n.optionLabels.join("") || "none"} · explanation: ${n.hasExplanation ? "present" : "open"}${n.tailSnippet ? ` · tail: "${n.tailSnippet.slice(0, 90)}"` : ""}`,
        )
        .join("\n") +
      "\n\n"
    );
  };

  const runChunk = async (chunkPages: number[]): Promise<void> => {
    if (opts.signal?.aborted) return;
    const set = new Set(chunkPages);
    const chunkLines = chunkPages.flatMap((p) => pageLines.get(p) ?? []);
    const imgList = images.map((im, idx) => ({ idx, ...im })).filter((im) => set.has(im.page));
    const label = `${opts.label ?? "import:pointers"} p.${chunkPages[0]}${chunkPages.length > 1 ? `–${chunkPages[chunkPages.length - 1]}` : ""}`;
    const ctxHeader = formatNeighborContext(chunkPages);
    try {
      const raw = await callJson<{ questions?: unknown[]; explanations?: unknown[] }>(cfg, {
        system: LINE_POINTER_SYSTEM,
        prompt: ctxHeader + linePointerPrompt(renderNumbered(chunkLines), imgList),
        maxTokens: 8000,
        literal: true,
        thinkingBudget: 0,
        timeoutMs: 120_000,
        signal: opts.signal,
        label,
        busyRetries: 0, // the pool slows everything down instead
        ...opts.callOpts,
      });
      const r = slicePointerResponse(raw, lines, images.length);
      allQ.push(...r.questions);
      allE.push(...r.explanations);
      log?.info(`${label}: ${r.questions.length} question(s), ${r.explanations.length} separate explanation(s) mapped`, r.rejected.length ? { rejected: r.rejected } : undefined);
    } catch (e) {
      if (opts.signal?.aborted) return;
      if (isBusyError(e)) throw e; // let the pool cool down and retry this chunk
      const splittable = e instanceof ProviderError && (e.code === "output_limit" || e.code === "timeout" || e.code === "parse");
      if (splittable && chunkPages.length > 1) {
        log?.warn(`${label}: ${(e as Error).message} — splitting the chunk with boundary overlap`);
        const mid = Math.ceil(chunkPages.length / 2);
        const left = chunkPages.slice(0, mid);
        // Carry 1-page boundary overlap when chunkPages.length >= 3 so a split question stays whole on at least one side
        const right = chunkPages.length >= 3 ? chunkPages.slice(mid - 1) : chunkPages.slice(mid);
        await runChunk(left);
        await runChunk(right);
        return;
      }
      if (e instanceof ProviderError && e.code !== "http") {
        log?.warn(`${label}: gave up (${(e as Error).message}) — these pages fall back to the local parser`);
        failedPages.push(...chunkPages);
        return;
      }
      throw e;
    }
  };

  const pool = await runAdaptivePool(
    chunks.length,
    adaptiveStart(cfg.provider),
    async (i) => {
      await runChunk(chunks[i]);
      done++;
      opts.onStatus?.(`AI mapping lines to questions — ${done}/${chunks.length} chunk(s)…`);
    },
    { signal: opts.signal, log, ceiling: adaptiveCeiling(cfg.provider) },
  );
  for (const [i, e] of pool.errors) {
    log?.warn(`Line pointers p.${chunks[i][0]}–${chunks[i][chunks[i].length - 1]}: ${e.message} — falling back to the local parser`);
    failedPages.push(...chunks[i]);
  }

  const questions = dedupeQuestions(allQ);
  // explanations that arrived separately (later "Answers & Explanations" pages)
  let stitched = applyExplanations(questions, allE) as PointerQuestion[];
  const numCounts = new Map<number, number>();
  stitched.forEach((x, i) => {
    const n = x.number ?? i + 1;
    numCounts.set(n, (numCounts.get(n) ?? 0) + 1);
  });
  for (const e of allE) {
    if (!e.images?.length) continue;
    const q =
      (e.externalId ? stitched.find((x) => x.externalId === e.externalId) : undefined) ??
      (e.number != null && (numCounts.get(e.number) ?? 0) === 1
        ? stitched.find((x, i) => (x.number ?? i + 1) === e.number && !(e.externalId && x.externalId && e.externalId !== x.externalId))
        : undefined);
    if (!q) continue;
    q.matchedImageIndices = [...new Set([...(q.matchedImageIndices ?? []), ...e.images])];
    q.explanationImageIndices = [...new Set([...(q.explanationImageIndices ?? []), ...e.images])];
  }
  stitched = stitched.map((q) => inferKeyFromExplanation(q) as PointerQuestion);
  const failed = [...new Set(failedPages)].filter((p) => !stitched.some((q) => q.sourcePage != null && p >= q.sourcePage && p <= (q.endPage ?? q.sourcePage)));
  return { questions: stitched, explanations: allE, failedPages: failed };
}
