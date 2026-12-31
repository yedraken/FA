// Two-pass Vision for scans and screenshots.
//   Pass 1: the image model copies each page as PLAIN TEXT (one page per call, temperature 0, no thinking, no JSON).
//           Correct options are marked "✓", figures become "[FIGURE: label]" lines.
//   Pass 2: that text goes through the same free local parser as any PDF; questions that fail the sense check are
//           mapped with line pointers (main model), so the question text is always the copied text.
//   Figures: one small JSON call per page that had "[FIGURE]" markers returns crop boxes; the crops are cut from the
//           real page image, never redrawn.

import { activeAiConfig, imageAiConfig } from "../ai/client";
import { adaptiveCeiling, adaptiveStart, callJson, callModel, isBusyError, ProviderError, type ImagePart } from "../ai/providers";
import { runAdaptivePool } from "../util/adaptivePool";
import { FIGURE_BOX_SYSTEM, figureBoxPrompt, PAGE_OCR_SYSTEM, pageOcrPrompt } from "../ai/prompts/importer";
import { buildVocabulary, cleanExtractedText, deglueText } from "./cleanText";
import { clampBox, cropDataUrl, type BBox } from "./figures";
import type { RunLogger } from "./importLog";
import { assembleWithLinePointers, type NeighborQuestionContext, type PointerQuestion } from "./linePointers";
import { applyExplanations, inferKeyFromExplanation, parseDocument, type ParsedFigure, type ParsedQuestion } from "./parseText";
import { mergePair } from "./sameQuestion";
import { auditQuestion, looksLikeQuestionPage } from "./validate";
import { memoryBudget } from "../util/device";
import { chromeMaskFor, findFigureRegions, hasAnswerChoices, localOcrStatus, ocrPageText, placementAtEnd, placementFor, recognizePages, regionFingerprint, type LocalOcrPage } from "./localOcr";
import { uid } from "../util/id";
import type { UnassignedMediaItem } from "./v2/types";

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
 * only). Good questions are NEVER discarded even when they share a boundary page with a broken question,
 * standalone explanations returned by the AI are stitched onto existing questions, and earlier confirmed fields
 * survive timeouts, partial repairs, or invalid references.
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
  const goodLocal = questions.filter((q) => auditQuestion(q).ok);
  const badLocal = questions.filter((q) => !auditQuestion(q).ok);

  const neighborContext: NeighborQuestionContext[] = goodLocal.map((q) => ({
    externalId: q.externalId,
    number: q.number,
    sourcePage: q.sourcePage,
    endPage: q.endPage,
    optionLabels: q.choices.map((c) => c.id),
    hasExplanation: !!(q.explanation && q.explanation.trim().length > 20),
    tailSnippet: (q.explanation || q.leadIn || q.stem).slice(-90),
  }));

  const r = await assembleWithLinePointers(
    cleanPages(pageTexts.filter((p) => badSet.has(p.page))),
    opts.images ?? [],
    { onStatus: opts.onStatus, signal: opts.signal, log, label: opts.label, neighborContext },
  );

  const sameIdentity = (a: ParsedQuestion, b: ParsedQuestion): boolean => {
    if (a.externalId && b.externalId) return a.externalId === b.externalId;
    if (a.externalId || b.externalId) return false;
    if (a.number != null && b.number != null && a.number === b.number) {
      const a0 = a.sourcePage ?? 0;
      const a1 = a.endPage ?? a0;
      const b0 = b.sourcePage ?? 0;
      const b1 = b.endPage ?? b0;
      if (a0 <= b1 + 1 && b0 <= a1 + 1) return true;
    }
    return false;
  };

  // Never drop good local questions even if they share a boundary page with a bad question!
  const keptGood = goodLocal.map((g) => {
    const dup = r.questions.find((fq) => sameIdentity(g, fq));
    return dup ? (mergePair(g, dup) as PipelineQuestion) : g;
  });

  // For each repaired question that wasn't already merged into a good local question, reconcile against any matching
  // bad local draft so earlier confirmed fields (choices, key, stem, figures) are never erased by a partial repair!
  const matchedBadIdx = new Set<number>();
  const repairedOrNew: PipelineQuestion[] = [];
  for (const fq of r.questions) {
    if (goodLocal.some((g) => sameIdentity(g, fq))) continue;
    const bi = badLocal.findIndex((bl, idx) => !matchedBadIdx.has(idx) && (sameIdentity(bl, fq) || (bl.sourcePage != null && fq.sourcePage === bl.sourcePage && !(bl.externalId && fq.externalId && bl.externalId !== fq.externalId))));
    if (bi >= 0) {
      matchedBadIdx.add(bi);
      repairedOrNew.push(mergePair(badLocal[bi], fq) as PipelineQuestion);
    } else {
      repairedOrNew.push(fq);
    }
  }
  // Preserve any un-repaired local drafts (e.g. if the AI timed out or returned invalid references) instead of losing them!
  const survivingLocalBad = badLocal.filter((_, idx) => !matchedBadIdx.has(idx));

  let combined: PipelineQuestion[] = [...keptGood, ...repairedOrNew, ...survivingLocalBad];
  // Consume standalone explanations returned by line pointers (never discard r.explanations!)
  if (r.explanations.length) {
    combined = applyExplanations(combined, r.explanations).map((q) => inferKeyFromExplanation(q) as PipelineQuestion);
  }
  combined = combined.sort((a, b) => (a.sourcePage ?? 0) - (b.sourcePage ?? 0) || (a.number ?? 0) - (b.number ?? 0));

  const inRange = (q: ParsedQuestion, p: number) => q.sourcePage != null && p >= q.sourcePage && p <= (q.endPage ?? q.sourcePage);
  const stillBad = repairedOrNew.filter((q) => !auditQuestion(q).ok);
  if (stillBad.length) log?.warn(`${stillBad.length} pointer-mapped question(s) still look odd`, stillBad.map((q) => `Q${q.number ?? "?"}: ${auditQuestion(q).problems.join(" ")}`).join("\n"));
  const unfixed = bad.filter((p) => !combined.some((q) => inRange(q, p) && auditQuestion(q).ok));
  log?.info(`Kept ${keptGood.length} local question(s), ${repairedOrNew.length} from line pointers${r.explanations.length ? `, ${r.explanations.length} standalone explanation(s) stitched` : ""}${unfixed.length ? `; page(s) ${unfixed.join(", ")} still unresolved` : ""}`);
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
  /** Figures found on pages with no defensible question match (held for review, never force-attached) */
  unassignedFigures?: UnassignedMediaItem[];
}

export async function runTwoPassVision(
  pages: TwoPassPage[],
  opts: {
    keyText?: string;
    log?: RunLogger;
    onStatus?: (m: string) => void;
    signal?: AbortSignal;
    statusPrefix?: string;
    /** Read pages with on-device OCR first (Windows app); the vision model only gets the pages that need it. */
    localOcr?: boolean;
    /**
     * Big PDFs: page pictures are re-made from the PDF on demand, so the result only keeps the pictures that figures
     * are cut from (all others come back as ""). Keeps a 400-page import from holding every page picture in memory.
     */
    releaseUnused?: boolean;
  },
): Promise<TwoPassResult> {
  const log = opts.log;
  const reader = imageAiConfig();
  const main = activeAiConfig();
  const images: { dataUrl: string; label: string }[] = pages.map((p) => ({ dataUrl: "", label: p.label }));
  const ocr = new Map<number, string>();
  const figs = new Map<number, FoundFigure[]>();
  const prefix = opts.statusPrefix ?? "Reading";
  /** Screenshot imports keep every picture (review shows them); big PDFs keep only the ones figures are cut from. */
  const restoreImages = async () => {
    if (opts.releaseUnused) return;
    for (let i = 0; i < pages.length; i++) if (!images[i].dataUrl) images[i].dataUrl = await pages[i].image().catch(() => "");
  };

  // On-device OCR first: every page is read on this PC for free; answer-choice pages and pages it can't read go to
  // the vision model (the ✓ key mark and struck-through choices are only visible in the picture).
  let visionIdx = pages.map((_, i) => i);
  const localIdx = new Set<number>();
  const localPages = new Map<number, LocalOcrPage>();
  if (opts.localOcr) {
    const st = await localOcrStatus();
    if (!st.available) log?.info(`On-device OCR not used (${st.reason ?? "unavailable"}) — the vision model reads every page`);
    else if (st.engine === "tesseract" && pages.length < 8 && reader)
      log?.info(`Only ${pages.length} page(s) — the vision model reads them directly (starting Tesseract would take longer than it saves)`);
    else {
      const t0 = Date.now();
      // the app's frame (toolbars, question list) is the same on every screenshot — learn it from a sample of pages
      const budget = memoryBudget();
      const sampleN = Math.min(24, budget.pageChunk * 2);
      const sampleStep = Math.max(1, Math.floor(pages.length / sampleN));
      const sample: string[] = [];
      for (let i = 0; i < pages.length && sample.length < sampleN; i += sampleStep) sample.push(await pages[i].image().catch(() => ""));
      const chrome = await chromeMaskFor(sample.filter(Boolean)).catch(() => null);
      sample.length = 0;
      // Read in chunks: only ~24 page pictures are in memory at a time; figure regions are found while a page's
      // picture is loaded, and pictures without figures are let go straight away.
      const res = new Map<string, LocalOcrPage | Error>();
      const rawBoxes = new Map<number, { box: BBox; fp: string }[]>();
      const CHUNK = budget.pageChunk;
      for (let s0 = 0; s0 < pages.length && !opts.signal?.aborted; s0 += CHUNK) {
        const ids = pages.slice(s0, s0 + CHUNK).map((_, k) => s0 + k);
        for (const i of ids) {
          if (!images[i].dataUrl) {
            try {
              images[i].dataUrl = await pages[i].image();
            } catch (e) {
              res.set(String(i), e instanceof Error ? e : new Error(String(e)));
              images[i].dataUrl = "";
            }
          }
        }
        const readyIds = ids.filter((i) => !!images[i].dataUrl);
        const part = readyIds.length
          ? await recognizePages(
              readyIds.map((i) => ({ id: String(i), dataUrl: images[i].dataUrl })),
              { signal: opts.signal, onProgress: (d) => opts.onStatus?.(`${prefix} on this device (${st.name}) — ${s0 + d}/${pages.length} page(s)…`) },
            )
          : new Map<string, LocalOcrPage | Error>();
        for (const i of ids) {
          const r = part.get(String(i)) ?? res.get(String(i));
          if (r) res.set(String(i), r);
          const readable = r && !(r instanceof Error) && ocrPageText(r).replace(/\s/g, "").length >= 40;
          const toVision = !readable || (reader && ((r as LocalOcrPage).confidence != null && (r as LocalOcrPage).confidence! < 60 || hasAnswerChoices(r as LocalOcrPage)));
          if (readable && !toVision && images[i].dataUrl) {
            const boxes = await findFigureRegions(images[i].dataUrl, r as LocalOcrPage, chrome).catch(() => [] as BBox[]);
            const withFp: { box: BBox; fp: string }[] = [];
            for (const box of boxes) withFp.push({ box, fp: await regionFingerprint(images[i].dataUrl, box).catch(() => "") });
            rawBoxes.set(i, withFp);
            if (!boxes.length) images[i].dataUrl = "";
          } else images[i].dataUrl = ""; // the vision pass re-makes it when it gets there
        }
      }
      visionIdx = [];
      const choicePages: number[] = [];
      const unreadable: number[] = [];
      const unsure: number[] = [];
      let carried: "stem" | "explanation" | undefined;
      const boxesBy = new Map<number, { box: BBox; fp: string; placement?: "stem" | "explanation" }[]>();
      for (let i = 0; i < pages.length; i++) {
        const r = res.get(String(i));
        if (!r || r instanceof Error || ocrPageText(r).replace(/\s/g, "").length < 40) {
          if (r instanceof Error) log?.warn(`On-device OCR ${pages[i].label}: ${r.message}`);
          unreadable.push(pages[i].page);
          if (reader) visionIdx.push(i);
          continue;
        }
        localPages.set(i, r);
        const start = carried;
        carried = placementAtEnd(r, carried);
        // OCR not sure of what it read (blurry, small or odd text) → the vision model reads it instead
        if (r.confidence != null && r.confidence < 60 && reader) {
          unsure.push(pages[i].page);
          visionIdx.push(i);
          continue;
        }
        if (hasAnswerChoices(r) && reader) {
          choicePages.push(pages[i].page);
          visionIdx.push(i);
          continue;
        }
        boxesBy.set(i, (rawBoxes.get(i) ?? []).map(({ box, fp }) => ({ box, fp, placement: placementFor(r, box[1] * r.height, start) })));
        localIdx.add(i);
      }
      // the same block on many pages is app chrome (toolbars, buttons), not a figure
      const prints = new Map<string, number[]>();
      for (const [i, list] of boxesBy) for (const { fp } of list) if (fp) prints.set(fp, [...(prints.get(fp) ?? []), i]);
      const repeated = new Set([...prints.entries()].filter(([, at]) => at.length >= 3).map(([fp]) => fp));
      let figCount = 0;
      for (const [i, list] of boxesBy) {
        const keep: FoundFigure[] = [];
        for (const f of list) {
          if (f.fp && repeated.has(f.fp)) continue;
          keep.push({ bbox: f.box, label: "Figure", ...(f.placement ? { placement: f.placement } : {}) });
        }
        // text inside a figure (labels, a table drawn as a picture) stays out of the question text
        const r = localPages.get(i)!;
        ocr.set(pages[i].page, ocrPageText(r, keep.map((f) => f.bbox)));
        if (keep.length) {
          figs.set(i, keep);
          figCount += keep.length;
        } else images[i].dataUrl = "";
      }
      log?.decision(
        `On-device OCR (${st.name}${st.lang ? `, ${st.lang}` : ""}) read ${pages.length - unreadable.length}/${pages.length} page(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s — ` +
          (reader
            ? `${localIdx.size} page(s) used as read; ${choicePages.length} page(s) with answer choices${unsure.length ? `, ${unsure.length} it wasn't sure about` : ""}${unreadable.length ? ` and ${unreadable.length} it couldn't read` : ""} go to the vision model (for the ✓ key and struck-through choices)`
            : `no vision model, so every page is used as read (set an Image reader for the answer key marks)`) +
          (figCount ? `; ${figCount} figure(s) found between the text` : "") +
          (chrome ? "; the app's frame (toolbars, side panels) learnt from the pages and ignored" : "") +
          (repeated.size ? `; ignored ${repeated.size} block(s) repeated on many pages` : ""),
        [choicePages.length ? `vision: ${choicePages.join(", ")}` : "", unsure.length ? `low OCR confidence: ${unsure.join(", ")}` : "", unreadable.length ? `unreadable: ${unreadable.join(", ")}` : ""].filter(Boolean).join("\n") || undefined,
      );
      if (!reader) for (const [i, r] of localPages) if (!localIdx.has(i)) ocr.set(pages[i].page, ocrPageText(r));
    }
  }
  if (visionIdx.length)
    log?.info(`Two-pass Vision on ${visionIdx.length} page(s): pass 1 OCR by ${reader?.provider}/${reader?.model}, pass 2 by the local parser + ${main.provider}/${main.model} line pointers`);
  const { errors } = await runAdaptivePool(
    visionIdx.length,
    adaptiveStart((reader ?? main).provider),
    async (vi) => {
      const i = visionIdx[vi];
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
      // keep only the pictures figures are cut from (it's re-made if a later pass needs it)
      if (!figs.get(i)?.length) images[i].dataUrl = "";
    },
    {
      signal: opts.signal,
      log,
      ceiling: adaptiveCeiling((reader ?? main).provider),
      onProgress: (done, limit) => opts.onStatus?.(`${prefix} with Vision — ${done}/${visionIdx.length} page(s) copied${limit > 1 ? ` (${limit} at a time)` : ""}…`),
      onWait: (s) => opts.onStatus?.(`The AI provider asked us to slow down — waiting ${s}s, then continuing one call at a time…`),
    },
  );
  const failedPages = [...errors.keys()].map((vi) => pages[visionIdx[vi]].page);
  for (const [vi, e] of errors) log?.error(`OCR ${pages[visionIdx[vi]].label} failed: ${e.message}`);
  if (opts.signal?.aborted) {
    await restoreImages();
    return { questions: [], images, ocr, failedPages };
  }

  const pageTexts = pages.filter((p) => ocr.has(p.page)).map((p) => ({ page: p.page, text: stripFigureMarkers(ocr.get(p.page)!) }));
  opts.onStatus?.("Piecing the copied text into questions…");
  let r = await parseWithPointerRepair(pageTexts, { keyText: opts.keyText, useAi: true, log, onStatus: opts.onStatus, signal: opts.signal, label: "import:pointers(ocr)" });

  // Pages read on this PC that still don't make sense → the vision model copies them after all, then parse again.
  const retry = [...localIdx].filter((i) => r.unfixedPages.includes(pages[i].page));
  if (retry.length && reader && !opts.signal?.aborted) {
    log?.decision(`On-device text for page(s) ${retry.map((i) => pages[i].page).join(", ")} still doesn't make sense → the vision model copies those`);
    const again = await runAdaptivePool(
      retry.length,
      adaptiveStart(reader.provider),
      async (k) => {
        const i = retry[k];
        images[i].dataUrl ||= await pages[i].image();
        const text = await ocrPageImage(images[i].dataUrl, pages[i].label, { signal: opts.signal });
        ocr.set(pages[i].page, text);
        figs.delete(i);
        const labels = figureLabels(text);
        if (labels.length) {
          try {
            figs.set(i, await findFigureBoxes(images[i].dataUrl, labels, pages[i].label, opts.signal));
          } catch (e) {
            if (isBusyError(e)) throw e;
          }
        }
        if (!figs.get(i)?.length) images[i].dataUrl = "";
      },
      { signal: opts.signal, log, ceiling: adaptiveCeiling(reader.provider) },
    );
    for (const [k, e] of again.errors) log?.warn(`Vision re-read of ${pages[retry[k]].label} failed: ${e.message} — keeping the on-device text`);
    const texts2 = pages.filter((p) => ocr.has(p.page)).map((p) => ({ page: p.page, text: stripFigureMarkers(ocr.get(p.page)!) }));
    r = await parseWithPointerRepair(texts2, { keyText: opts.keyText, useAi: true, log, onStatus: opts.onStatus, signal: opts.signal, label: "import:pointers(ocr)" });
  }

  // Attach the boxed figures ONLY to a verified owner (same externalId from page OCR, question page range, or explanation page range).
  // Never blindly attach an unowned page's figure to the previous question — hold unmatched figures in unassignedFigures for review!
  const questions = r.questions;
  const unassignedFigures: UnassignedMediaItem[] = [];
  let attached = 0;
  figs.forEach((list, i) => {
    const page = pages[i].page;
    const pageOcr = ocr.get(page) ?? "";
    const pageExtId = pageOcr.match(/\b(?:question\s*(?:id|1d|ld|w)|qid)\s*[:#.]?\s*(\d{3,8})\b/i)?.[1];
    for (const f of list) {
      const byExtId = (q: ParsedQuestion) => !!(pageExtId && q.externalId === pageExtId);
      const inPages = (q: ParsedQuestion) => !!(q.sourcePages?.includes(page) || q.exhibitPages?.includes(page));
      const inQ = (q: ParsedQuestion) => q.sourcePage != null && page >= q.sourcePage && page <= (q.endPage ?? q.sourcePage);
      const inExp = (q: ParsedQuestion) => q.explanationPage != null && page >= q.explanationPage && page <= (q.explanationEndPage ?? q.explanationPage);
      const target =
        questions.find(byExtId) ??
        (f.placement === "explanation" ? questions.find(inExp) : undefined) ??
        questions.find(inPages) ??
        questions.find(inQ) ??
        questions.find(inExp);
      if (!target) {
        unassignedFigures.push({
          id: uid("um_"),
          imageIndex: i,
          page,
          bbox: f.bbox,
          caption: f.label,
          placement: "explanation",
          reason: `page ${page} did not match any parsed question's ID or page span`,
          candidateOwners: questions
            .filter((q) => q.sourcePage != null && Math.abs(q.sourcePage - page) <= 5)
            .slice(0, 3)
            .map((q) => ({ recordId: q.externalId ?? `q_${q.number ?? "?"}`, externalId: q.externalId, number: q.number, score: 1, reason: `nearby p.${q.sourcePage}` })),
        });
        continue;
      }
      // Keep uncertain figures out of the stem when they sit on an explanation/exhibit page
      const isAfterOptions = target.optionsPage != null && page > target.optionsPage;
      const resolvedPlacement: "stem" | "explanation" = f.placement ?? (isAfterOptions || inExp(target) ? "explanation" : "stem");
      const fig: ParsedFigure = {
        imageIndex: i,
        bbox: f.bbox,
        caption: f.label,
        page,
        sourcePages: [page],
        placement: resolvedPlacement,
        placementSure: f.placement != null || isAfterOptions || inExp(target),
      };
      target.figures = [...(target.figures ?? []), fig];
      attached++;
    }
  });
  if (figs.size) log?.info(`Attached ${attached} figure crop(s) to questions${unassignedFigures.length ? `; ${unassignedFigures.length} held in unassigned media tray` : ""}`);
  await restoreImages();
  return { questions, images, ocr, failedPages, ...(unassignedFigures.length ? { unassignedFigures } : {}) };
}

export { runAdaptivePool };
