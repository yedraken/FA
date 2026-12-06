// Two-pass Vision for scans and screenshots.
//   Pass 1: the image model copies each page as PLAIN TEXT (one page per call, temperature 0, no thinking, no JSON).
//           Correct options are marked "✓", figures become "[FIGURE: label]" lines.
//   Pass 2: that text goes through the same free local parser as any PDF; questions that fail the sense check are
//           mapped with line pointers (main model), so the question text is always the copied text.
//   Figures: one small JSON call per page that had "[FIGURE]" markers returns crop boxes; the crops are cut from the
//           real page image, never redrawn.

import { activeAiConfig, imageAiConfig, imageParallelism } from "../ai/client";
import { callJson, callModel, isBusyError, ProviderError, type ImagePart } from "../ai/providers";
import { FIGURE_BOX_SYSTEM, figureBoxPrompt, PAGE_OCR_SYSTEM, pageOcrPrompt } from "../ai/prompts/importer";
import { buildVocabulary, cleanExtractedText, deglueText } from "./cleanText";
import { clampBox, cropDataUrl, type BBox } from "./figures";
import type { RunLogger } from "./importLog";
import { assembleWithLinePointers, type PointerQuestion } from "./linePointers";
import { parseDocument, type ParsedFigure, type ParsedQuestion } from "./parseText";
import { auditQuestion, looksLikeQuestionPage } from "./validate";

// ---------------------------------------------------------------------------------------------
// Adaptive pool: start at the provider's safe parallel limit; on "busy"/429 drop to one call at a time, cool down,
// and retry the item instead of failing it.

export async function runAdaptivePool<T>(
  count: number,
  initialLimit: number,
  task: (i: number) => Promise<T>,
  opts: { signal?: AbortSignal; log?: RunLogger; onProgress?: (done: number, limit: number) => void; onWait?: (s: number) => void; maxBusyRetries?: number } = {},
): Promise<{ results: (T | undefined)[]; errors: Map<number, Error> }> {
  const results: (T | undefined)[] = new Array(count);
  const errors = new Map<number, Error>();
  const pending = Array.from({ length: count }, (_, i) => i);
  const tries = new Array(count).fill(0);
  let limit = Math.max(1, Math.min(initialLimit, count));
  let running = 0;
  let coolUntil = 0;
  let done = 0;
  let fatal: Error | null = null;
  const run = async (i: number) => {
    const wait = coolUntil - Date.now();
    if (wait > 0) {
      opts.onWait?.(Math.ceil(wait / 1000));
      await new Promise((r) => setTimeout(r, wait));
    }
    if (opts.signal?.aborted || fatal) return;
    try {
      results[i] = await task(i);
    } catch (e) {
      if (opts.signal?.aborted) return;
      if (isBusyError(e) && tries[i] < (opts.maxBusyRetries ?? 4)) {
        tries[i]++;
        if (limit > 1) opts.log?.warn(`Provider says it's busy — dropping to 1 call at a time and cooling down ${8 * tries[i]}s`);
        limit = 1;
        coolUntil = Math.max(coolUntil, Date.now() + 8000 * tries[i]);
        pending.unshift(i);
        return;
      }
      if (/key|401|403|can't read images/i.test((e as Error).message)) {
        fatal = e as Error;
        return;
      }
      errors.set(i, e as Error);
    }
    done++;
    opts.onProgress?.(done, limit);
  };
  opts.onProgress?.(0, limit);
  await new Promise<void>((resolve) => {
    const pump = () => {
      if (opts.signal?.aborted || fatal) {
        if (running === 0) resolve();
        return;
      }
      while (running < limit && pending.length) {
        const i = pending.shift()!;
        running++;
        void run(i).finally(() => {
          running--;
          pump();
        });
      }
      if (running === 0 && pending.length === 0) resolve();
    };
    pump();
  });
  if (fatal) throw fatal;
  return { results, errors };
}

// ---------------------------------------------------------------------------------------------
// Pass 1: plain-text OCR

const FIGURE_MARK = /^\s*\[\s*FIGURE\s*:?\s*([^\]]*)\]\s*$/i;

export function figureLabels(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.match(FIGURE_MARK)?.[1]?.trim())
    .filter((x): x is string => x != null)
    .map((l) => l || "figure");
}

export function stripFigureMarkers(text: string): string {
  return text
    .split("\n")
    .filter((l) => !FIGURE_MARK.test(l))
    .join("\n");
}

function stripFences(t: string): string {
  return t.replace(/^\s*```[a-z]*\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();
}

/** Joins the OCR of a page's top and bottom halves, dropping the lines repeated in the overlap. */
export function joinHalves(top: string, bottom: string): string {
  const a = top.split("\n");
  const b = bottom.split("\n");
  const norm = (s: string) => s.trim().toLowerCase();
  for (let k = Math.min(8, a.length, b.length); k >= 1; k--) {
    const tail = a.slice(-k).map(norm).join("\n");
    const head = b.slice(0, k).map(norm).join("\n");
    if (tail && tail === head) return [...a, ...b.slice(k)].join("\n");
  }
  return `${top}\n${bottom}`;
}

const dataUrlToPart = (d: string): ImagePart => {
  const m = d.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
};

/** Copies one page image as plain text. A page too long for the model's output is read as two halves. */
export async function ocrPageImage(dataUrl: string, label: string, opts: { signal?: AbortSignal; depth?: number } = {}): Promise<string> {
  const cfg = imageAiConfig();
  if (!cfg) {
    const main = activeAiConfig();
    throw new Error(`${main.provider} (${main.model}) can't read images. In Settings set an Image reader (e.g. Gemini Flash-Lite or deepseek-flash).`);
  }
  try {
    const out = await callModel(cfg, {
      system: PAGE_OCR_SYSTEM,
      prompt: pageOcrPrompt(label),
      images: [dataUrlToPart(dataUrl)],
      maxTokens: 8000,
      literal: true,
      thinkingBudget: 0,
      timeoutMs: 120_000,
      busyRetries: 0,
      signal: opts.signal,
      label: `import:ocr ${label}`,
    });
    return stripFences(out);
  } catch (e) {
    if ((opts.depth ?? 0) < 2 && e instanceof ProviderError && e.code === "output_limit") {
      const top = await cropDataUrl(dataUrl, [0, 0, 1, 0.55]);
      const bottom = await cropDataUrl(dataUrl, [0, 0.45, 1, 1]);
      const a = await ocrPageImage(top.dataUrl, `${label} (top half)`, { ...opts, depth: (opts.depth ?? 0) + 1 });
      const b = await ocrPageImage(bottom.dataUrl, `${label} (bottom half)`, { ...opts, depth: (opts.depth ?? 0) + 1 });
      return joinHalves(a, b);
    }
    throw e;
  }
}

export interface FoundFigure {
  bbox: BBox;
  label: string;
  placement?: "stem" | "explanation";
}

/** Small JSON call: crop boxes for the figures the OCR pass saw on this page. */
export async function findFigureBoxes(dataUrl: string, labels: string[], label: string, signal?: AbortSignal): Promise<FoundFigure[]> {
  const cfg = imageAiConfig();
  if (!cfg || !labels.length) return [];
  const raw = await callJson<{ figures?: unknown[] }>(cfg, {
    system: FIGURE_BOX_SYSTEM,
    prompt: figureBoxPrompt(labels),
    images: [dataUrlToPart(dataUrl)],
    maxTokens: 2000,
    literal: true,
    thinkingBudget: 0,
    timeoutMs: 60_000,
    busyRetries: 0,
    signal,
    label: `import:figures ${label}`,
  });
  return (raw.figures ?? [])
    .map((f) => {
      const o = (f ?? {}) as Record<string, unknown>;
      const bb = Array.isArray(o.bbox) ? (o.bbox as unknown[]).map(Number) : [];
      if (bb.length !== 4 || bb.some((n) => !Number.isFinite(n))) return null;
      const box = clampBox(bb as BBox);
      if (box[2] - box[0] < 0.03 || box[3] - box[1] < 0.03 || (box[2] - box[0]) * (box[3] - box[1]) > 0.92) return null;
      const pl = String(o.placement ?? "").toLowerCase();
      return { bbox: box, label: String(o.label ?? "").trim() || "Figure", placement: pl.startsWith("exp") ? "explanation" : pl ? "stem" : undefined } as FoundFigure;
    })
    .filter((f): f is FoundFigure => !!f);
}

// ---------------------------------------------------------------------------------------------
// Pass 2: local parse, line pointers for whatever doesn't make sense

export type PipelineQuestion = PointerQuestion;

/** Pages whose questions fail the sense check, plus question-looking pages that produced no question. */
export function pagesNeedingRepair(questions: ParsedQuestion[], pageTexts: { page: number; text: string }[]): { bad: number[]; problems: string[] } {
  const wanted = new Set(pageTexts.map((p) => p.page));
  const bad = new Set<number>();
  const problems: string[] = [];
  const inRange = (q: ParsedQuestion, p: number) => q.sourcePage != null && p >= q.sourcePage && p <= (q.endPage ?? q.sourcePage);
  questions.forEach((q, i) => {
    const a = auditQuestion(q);
    if (a.ok) return;
    problems.push(`Q${q.number ?? i + 1} (p.${q.sourcePage ?? "?"}${q.endPage && q.endPage !== q.sourcePage ? `–${q.endPage}` : ""}): ${a.problems.join(" ")}`);
    for (let p = q.sourcePage ?? 0; p <= (q.endPage ?? q.sourcePage ?? 0); p++) if (wanted.has(p)) bad.add(p);
  });
  for (const pt of pageTexts) {
    if (questions.some((q) => inRange(q, pt.page))) continue;
    if (looksLikeQuestionPage(cleanExtractedText(pt.text))) {
      bad.add(pt.page);
      problems.push(`p.${pt.page}: looks like a question page but no question was parsed`);
    }
  }
  if (!questions.length) for (const pt of pageTexts) bad.add(pt.page);
  return { bad: [...bad].sort((a, b) => a - b), problems };
}

/** Cleans page texts with one shared vocabulary (so glued words are split the same way everywhere). */
export function cleanPages(pageTexts: { page: number; text: string }[]): { page: number; text: string }[] {
  const vocab = buildVocabulary(cleanExtractedText(pageTexts.map((p) => p.text).join("\n")));
  return pageTexts.map((p) => ({ page: p.page, text: deglueText(cleanExtractedText(p.text), vocab).text }));
}

export interface PointerRepairResult {
  questions: PipelineQuestion[];
  /** pages that were handed to the line-pointer AI */
  pointerPages: number[];
  /** pages still without a sensible question afterwards (caller may try Vision) */
  unfixedPages: number[];
}

/**
 * Free local parse first; only pages whose questions don't make sense go to the line-pointer AI (main model, text
 * only). Good questions from untouched pages are kept as they are.
 */
export async function parseWithPointerRepair(
  pageTexts: { page: number; text: string }[],
  opts: {
    keyText?: string;
    expText?: string;
    images?: { page: number; width: number; height: number }[];
    useAi: boolean;
    log?: RunLogger;
    onStatus?: (m: string) => void;
    signal?: AbortSignal;
    label?: string;
  },
): Promise<PointerRepairResult> {
  const log = opts.log;
  const raw = pageTexts.map((p) => `[PDF page ${p.page}]\n${p.text}`).join("\n");
  const parsed = parseDocument(raw, opts.keyText ?? "", opts.expText ?? "");
  const questions = parsed.questions as PipelineQuestion[];
  log?.info(
    `Local parser: ${questions.length} question(s), ${parsed.keyCount} key(s), ${parsed.explanationCount} explanation(s)${parsed.unresolvedGlued.length ? `, ${parsed.unresolvedGlued.length} glued word(s) left` : ""}`,
  );
  const { bad, problems } = pagesNeedingRepair(questions, pageTexts);
  if (problems.length) log?.info(`Sense check flagged ${problems.length} problem(s)`, problems.join("\n"));
  if (!bad.length) {
    log?.decision("Every question makes sense — no AI needed");
    return { questions, pointerPages: [], unfixedPages: [] };
  }
  if (!opts.useAi) {
    log?.decision(`Page(s) ${bad.join(", ")} need fixing but AI repair is off / no key — keeping the local result`);
    return { questions, pointerPages: [], unfixedPages: bad };
  }
  log?.decision(`Sending page(s) ${bad.join(", ")} to the line-pointer AI (exact text, the AI only picks line numbers)`);
  const badSet = new Set(bad);
  const r = await assembleWithLinePointers(
    cleanPages(pageTexts.filter((p) => badSet.has(p.page))),
    opts.images ?? [],
    { onStatus: opts.onStatus, signal: opts.signal, log, label: opts.label },
  );
  const inRange = (q: ParsedQuestion, p: number) => q.sourcePage != null && p >= q.sourcePage && p <= (q.endPage ?? q.sourcePage);
  const keep = questions.filter((q) => auditQuestion(q).ok && !bad.some((p) => inRange(q, p)));
  const fixed = r.questions;
  const stillBad = fixed.filter((q) => !auditQuestion(q).ok);
  if (stillBad.length) log?.warn(`${stillBad.length} pointer-mapped question(s) still look odd`, stillBad.map((q) => `Q${q.number ?? "?"}: ${auditQuestion(q).problems.join(" ")}`).join("\n"));
  const combined = [...keep, ...fixed].sort((a, b) => (a.sourcePage ?? 0) - (b.sourcePage ?? 0) || (a.number ?? 0) - (b.number ?? 0));
  const unfixed = bad.filter((p) => !fixed.some((q) => inRange(q, p) && auditQuestion(q).ok));
  log?.info(`Kept ${keep.length} local question(s), ${fixed.length} from line pointers${unfixed.length ? `; page(s) ${unfixed.join(", ")} still unresolved` : ""}`);
  return { questions: combined, pointerPages: bad, unfixedPages: [...new Set([...unfixed, ...r.failedPages])].sort((a, b) => a - b) };
}

// ---------------------------------------------------------------------------------------------
// Whole two-pass run over page images

export interface TwoPassPage {
  /** PDF page number, or screenshot number */
  page: number;
  label: string;
  /** Renders (or returns) the page image as a data URL */
  image: () => Promise<string>;
  /** Text extracted locally, if any (kept in the log for comparison) */
  extractedText?: string;
}

export interface TwoPassResult {
  questions: PipelineQuestion[];
  /** Page images, indexed by position in `pages` (figures point at these) */
  images: { dataUrl: string; label: string }[];
  ocr: Map<number, string>;
  failedPages: number[];
}

export async function runTwoPassVision(
  pages: TwoPassPage[],
  opts: { keyText?: string; log?: RunLogger; onStatus?: (m: string) => void; signal?: AbortSignal; statusPrefix?: string },
): Promise<TwoPassResult> {
  const log = opts.log;
  const reader = imageAiConfig();
  const main = activeAiConfig();
  log?.info(`Two-pass Vision on ${pages.length} page(s): pass 1 OCR by ${reader?.provider}/${reader?.model}, pass 2 by the local parser + ${main.provider}/${main.model} line pointers`);
  const images: { dataUrl: string; label: string }[] = pages.map((p) => ({ dataUrl: "", label: p.label }));
  const ocr = new Map<number, string>();
  const figs = new Map<number, FoundFigure[]>();
  const prefix = opts.statusPrefix ?? "Reading";
  const { errors } = await runAdaptivePool(
    pages.length,
    imageParallelism(),
    async (i) => {
      const p = pages[i];
      images[i].dataUrl ||= await p.image();
      const text = await ocrPageImage(images[i].dataUrl, p.label, { signal: opts.signal });
      ocr.set(p.page, text);
      const labels = figureLabels(text);
      log?.info(`OCR ${p.label}: ${text.split("\n").length} lines, ${text.length} chars${labels.length ? `, figure(s): ${labels.join("; ")}` : ""}${/^\s*[✓✔]/m.test(text) ? ", ✓ key mark seen" : ""}`, text.slice(0, 1500));
      if (labels.length) {
        try {
          const found = await findFigureBoxes(images[i].dataUrl, labels, p.label, opts.signal);
          figs.set(i, found);
          log?.info(`Figures ${p.label}: ${found.length}/${labels.length} boxed`, found.map((f) => `${f.label} [${f.bbox.map((n) => n.toFixed(2)).join(", ")}] ${f.placement ?? "?"}`).join("\n"));
        } catch (e) {
          if (isBusyError(e)) throw e;
          log?.warn(`Figures ${p.label}: box call failed (${(e as Error).message}) — add them with + Figure in review`);
        }
      }
    },
    {
      signal: opts.signal,
      log,
      onProgress: (done, limit) => opts.onStatus?.(`${prefix} with Vision — ${done}/${pages.length} page(s) copied${limit > 1 ? ` (${limit} at a time)` : ""}…`),
      onWait: (s) => opts.onStatus?.(`The AI provider asked us to slow down — waiting ${s}s, then continuing one call at a time…`),
    },
  );
  const failedPages = [...errors.keys()].map((i) => pages[i].page);
  for (const [i, e] of errors) log?.error(`OCR ${pages[i].label} failed: ${e.message}`);
  if (opts.signal?.aborted) return { questions: [], images, ocr, failedPages };

  const pageTexts = pages.filter((p) => ocr.has(p.page)).map((p) => ({ page: p.page, text: stripFigureMarkers(ocr.get(p.page)!) }));
  opts.onStatus?.("Piecing the copied text into questions…");
  const r = await parseWithPointerRepair(pageTexts, { keyText: opts.keyText, useAi: true, log, onStatus: opts.onStatus, signal: opts.signal, label: "import:pointers(ocr)" });

  // Attach the boxed figures to the question on that page (explanation figures to the question whose explanation is there).
  const questions = r.questions;
  let attached = 0;
  figs.forEach((list, i) => {
    const page = pages[i].page;
    for (const f of list) {
      const inQ = (q: ParsedQuestion) => q.sourcePage != null && page >= q.sourcePage && page <= (q.endPage ?? q.sourcePage);
      const inExp = (q: ParsedQuestion) => q.explanationPage != null && page >= q.explanationPage && page <= (q.explanationEndPage ?? q.explanationPage);
      const target =
        (f.placement === "explanation" ? questions.find(inExp) : undefined) ??
        questions.find(inQ) ??
        questions.find(inExp) ??
        [...questions].reverse().find((q) => (q.sourcePage ?? 0) <= page);
      if (!target) continue;
      const fig: ParsedFigure = { imageIndex: i, bbox: f.bbox, caption: f.label, ...(f.placement ? { placement: f.placement } : {}) };
      target.figures = [...(target.figures ?? []), fig];
      attached++;
    }
  });
  if (figs.size) log?.info(`Attached ${attached} figure crop(s) to questions`);
  return { questions, images, ocr, failedPages };
}
