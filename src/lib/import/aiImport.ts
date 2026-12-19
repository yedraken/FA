// AI side of the importer: vision transcription, tagging, and explanations for imported questions.

import { activeAiConfig, activeVision, imageAiConfig } from "../ai/client";
import { callJson, effectiveMaxOutput, ProviderError, PROVIDERS, type ImagePart } from "../ai/providers";
import {
  explainImportedPrompt,
  explainImportedSystem,
  tagPrompt,
  tagSystem,
  VISION_IMPORT_SYSTEM,
  SCREENSHOT_FRAGMENT_SYSTEM,
  screenshotFragmentPrompt,
  visionImportPrompt,
  XBERG_ASSEMBLE_SYSTEM,
  xbergAssemblePrompt,
} from "../ai/prompts/importer";
import { coerceDiscipline, coerceSystem, coerceYieldTag } from "../ai/schemas";
import type { Exam, Explanation, PhysicianTask, Question } from "../types";
import { LETTERS } from "../util/id";
import { clampBox } from "./figures";
import type { ScreenshotFragment } from "./fragments";
import { applySpacingFixes, isGluedToken } from "./cleanText";
import { applyExplanations, inferKeyFromExplanation, type ParsedExplanation, type ParsedQuestion } from "./parseText";

const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));

export function visionAvailable(): boolean {
  return activeVision();
}

export interface VisionBatchResult {
  questions: (ParsedQuestion & { partial?: boolean })[];
  explanations: ParsedExplanation[];
}

function parseRawFigures(rawFigs: unknown, imageCount: number, imageOffset: number, forcePlacement?: "explanation") {
  return (Array.isArray(rawFigs) ? rawFigs : [])
    .map((f) => {
      const fo = (f ?? {}) as Record<string, unknown>;
      const bb = Array.isArray(fo.bbox) ? (fo.bbox as unknown[]).map(Number) : [];
      if (bb.length !== 4) return null;
      const idx = Math.min(Math.max(0, imageCount - 1), Math.max(0, Number(fo.imageIndex) || 0));
      const pl = str(fo.placement).toLowerCase();
      const placement: "stem" | "explanation" | undefined = forcePlacement ?? (pl.startsWith("exp") ? "explanation" : pl === "stem" || pl === "question" ? "stem" : undefined);
      return { imageIndex: imageOffset + idx, bbox: clampBox(bb as [number, number, number, number]), caption: str(fo.caption) || undefined, ...(placement ? { placement } : {}) };
    })
    .filter((f): f is NonNullable<typeof f> => !!f);
}

/** Transcribes a batch of ≤4 images (plus optional Xberg text hint), capturing both questions AND later-page explanations. */
const LEAN_NOTE =
  "\n\nThis page is too long to transcribe in full within your output limit: transcribe every stem, lead-in, option and answer key completely, but cut each explanation after about 1,200 characters and end it with \" […]\".";

export async function transcribeImagesRich(
  images: ImagePart[],
  imageOffset: number,
  firstPage?: number,
  xbergHintText?: string,
  signal?: AbortSignal,
  lean = false,
  callOpts: { busyRetries?: number } = {},
): Promise<VisionBatchResult> {
  const cfg = imageAiConfig();
  if (!cfg) {
    const main = activeAiConfig();
    throw new Error(`${PROVIDERS[main.provider].label} (${main.model}) can't read images. In Settings set an Image reader (e.g. Gemini Flash-Lite or deepseek-flash), or use text import.`);
  }
  let raw: { questions?: unknown[]; explanations?: unknown[] };
  try {
    raw = await callJson<{ questions?: unknown[]; explanations?: unknown[] }>(cfg, {
      system: VISION_IMPORT_SYSTEM,
      prompt: visionImportPrompt(images.length, firstPage, xbergHintText) + (lean ? LEAN_NOTE : ""),
      images,
      maxTokens: 20000,
      ...(callOpts.busyRetries != null ? { busyRetries: callOpts.busyRetries } : {}),
      literal: true,
      thinkingBudget: 0,
      timeoutMs: 150_000,
      signal,
      label: `import:vision-json ${images.length} image(s)`,
    });
  } catch (e) {
    if (images.length > 1 && e instanceof ProviderError && (e.code === "output_limit" || e.code === "timeout")) {
      const mid = Math.ceil(images.length / 2);
      const left = await transcribeImagesRich(images.slice(0, mid), imageOffset, firstPage, xbergHintText, signal, false, callOpts);
      const right = await transcribeImagesRich(
        images.slice(mid),
        imageOffset + mid,
        firstPage != null ? firstPage + mid : undefined,
        xbergHintText,
        signal,
        false,
        callOpts,
      );
      return {
        questions: mergeAcrossBoundary([...left.questions, ...right.questions]),
        explanations: [...left.explanations, ...right.explanations],
      };
    }
    // One page whose transcription is longer than the model can write (long UWorld explanations, small
    // output caps like DeepSeek's 8k): keep the question complete and shorten only the explanations.
    if (images.length === 1 && !lean && e instanceof ProviderError && e.code === "output_limit") {
      return transcribeImagesRich(images, imageOffset, firstPage, xbergHintText, signal, true, callOpts);
    }
    throw e;
  }

  const questions: (ParsedQuestion & { partial?: boolean })[] = [];
  const explanations: ParsedExplanation[] = [];

  for (const r of raw.questions ?? []) {
    const o = (r ?? {}) as Record<string, unknown>;
    const choices = (Array.isArray(o.choices) ? o.choices : [])
      .map((c, i) => {
        const co = (c ?? {}) as Record<string, unknown>;
        const id = str(co.id).trim().toUpperCase().slice(0, 1) || LETTERS[i];
        return { id, text: str(co.text).trim() };
      })
      .filter((c) => LETTERS.includes(c.id));
    const correct = str(o.correct).trim().toUpperCase().slice(0, 1);
    const figures = parseRawFigures(o.figures, images.length, imageOffset);
    const num = Number(o.number) || undefined;
    const externalId = str(o.externalId).trim() || undefined;
    const explanation = str(o.explanation).trim() || undefined;
    const educationalObjective = str(o.educationalObjective).trim() || undefined;
    const stem = str(o.stem).trim();
    const leadIn = str(o.leadIn).trim();

    // If the model returned an explanation-only block inside "questions" (no choices, no stem/leadIn), capture it as an explanation!
    if (!choices.length && !leadIn && explanation && (num != null || externalId)) {
      explanations.push({
        number: num,
        externalId,
        correct: LETTERS.includes(correct) ? correct : undefined,
        explanation,
        educationalObjective,
        figures,
      });
      continue;
    }

    const q: ParsedQuestion & { partial?: boolean } = {
      number: num,
      externalId,
      stem,
      leadIn,
      choices,
      correct: choices.some((c) => c.id === correct) ? correct : undefined,
      explanation,
      educationalObjective,
      figures,
      partial: o.partial === true,
      warnings: [],
    };
    if (!q.stem && !q.leadIn && !choices.length) continue;
    questions.push(q);
  }

  for (const e of raw.explanations ?? []) {
    const o = (e ?? {}) as Record<string, unknown>;
    const num = Number(o.number) || undefined;
    const externalId = str(o.externalId).trim() || undefined;
    const correct = str(o.correct).trim().toUpperCase().slice(0, 1);
    const explanation = str(o.explanation).trim();
    const educationalObjective = str(o.educationalObjective).trim() || undefined;
    const figures = parseRawFigures(o.figures, images.length, imageOffset, "explanation");
    if (!explanation && !LETTERS.includes(correct)) continue;
    explanations.push({
      number: num,
      externalId,
      correct: LETTERS.includes(correct) ? correct : undefined,
      explanation,
      educationalObjective,
      figures,
    });
  }

  return { questions, explanations };
}

/** Back-compatible wrapper returning stitched questions from transcribeImagesRich. */
export async function transcribeImages(images: ImagePart[], imageOffset: number, firstPage?: number): Promise<(ParsedQuestion & { partial?: boolean })[]> {
  const { questions, explanations } = await transcribeImagesRich(images, imageOffset, firstPage);
  return applyExplanations(questions, explanations) as (ParsedQuestion & { partial?: boolean })[];
}

export interface AssembledQuestion extends ParsedQuestion {
  matchedImageIndices?: number[];
  /** Subset of matchedImageIndices that appear in the explanation (hidden until answered) */
  explanationImageIndices?: number[];
  imageCaptions?: Record<string, string>;
}

/**
 * Pieces together questions, later-page explanations, answer keys, and extracted PDF images
 * from fast Xberg text using your configured AI model. Works in chunks so long PDFs stay reliable.
 */
export async function smartAssembleFromXberg(
  pages: { page: number; text: string }[],
  images: { page: number; width: number; height: number }[],
  onStatus?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<{ questions: AssembledQuestion[]; explanations: ParsedExplanation[]; failedPages: number[] }> {
  const cfg = activeAiConfig();
  // The model writes back roughly as much as it reads (verbatim stems + explanations, JSON-escaped), so
  // size chunks to the model's output cap: ~8k-token models (DeepSeek, Groq…) get ~13k characters.
  const spec = PROVIDERS[cfg.provider];
  const MAX_CHARS = Math.max(5_000, Math.min(18_000, Math.round((spec ? effectiveMaxOutput(spec, cfg.model) : 16000) * 1.6)));
  const batches: { pages: { page: number; text: string }[]; text: string }[] = [];
  let curPages: { page: number; text: string }[] = [];
  let curLen = 0;
  for (const p of pages) {
    const chunk = `[PDF page ${p.page}]\n${p.text}`;
    if (curPages.length > 0 && curLen + chunk.length > MAX_CHARS) {
      batches.push({ pages: curPages, text: curPages.map((x) => `[PDF page ${x.page}]\n${x.text}`).join("\n\n") });
      curPages = [];
      curLen = 0;
    }
    curPages.push(p);
    curLen += chunk.length;
  }
  if (curPages.length > 0) {
    batches.push({ pages: curPages, text: curPages.map((x) => `[PDF page ${x.page}]\n${x.text}`).join("\n\n") });
  }

  const allQuestions: AssembledQuestion[] = [];
  const allExplanations: ParsedExplanation[] = [];
  const failedPages: number[] = [];
  const laterExpImages: { number?: number; externalId?: string; indices: number[] }[] = [];

  for (let b = 0; b < batches.length; b++) {
    if (signal?.aborted) break;
    const batch = batches[b];
    const pageSet = new Set(batch.pages.map((p) => p.page));
    const batchImgs = images
      .map((im, idx) => ({ idx, ...im }))
      .filter((im) => pageSet.has(im.page));
    onStatus?.(`AI piecing together pages ${batch.pages[0].page}–${batch.pages[batch.pages.length - 1].page} (chunk ${b + 1}/${batches.length})…`);
    // Too much output for one call → split the chunk in half (down to single pages); a single page that still
    // overflows or errors is handed back for the local parser instead of failing the whole import.
    const callChunk = async (chunkPages: { page: number; text: string }[]): Promise<{ questions?: unknown[]; explanations?: unknown[] }> => {
      const set = new Set(chunkPages.map((p) => p.page));
      try {
        return await callJson<{ questions?: unknown[]; explanations?: unknown[] }>(cfg, {
          system: XBERG_ASSEMBLE_SYSTEM,
          prompt: xbergAssemblePrompt(
            chunkPages.map((x) => `[PDF page ${x.page}]\n${x.text}`).join("\n\n"),
            batchImgs.filter((im) => set.has(im.page)),
          ),
          maxTokens: 16000,
          literal: true,
          thinkingBudget: 0,
          timeoutMs: 150_000,
          signal,
          label: "import:assemble-json",
        });
      } catch (e) {
        if (signal?.aborted) throw e;
        const splittable = e instanceof ProviderError && (e.code === "output_limit" || e.code === "timeout" || e.code === "parse");
        if (splittable && chunkPages.length > 1) {
          const mid = Math.ceil(chunkPages.length / 2);
          onStatus?.(`Chunk too long for the model's output limit — splitting pages ${chunkPages[0].page}–${chunkPages[chunkPages.length - 1].page}…`);
          const a = await callChunk(chunkPages.slice(0, mid));
          const c = await callChunk(chunkPages.slice(mid));
          return { questions: [...(a.questions ?? []), ...(c.questions ?? [])], explanations: [...(a.explanations ?? []), ...(c.explanations ?? [])] };
        }
        if (e instanceof ProviderError && e.code !== "http") {
          failedPages.push(...chunkPages.map((p) => p.page));
          return {};
        }
        throw e;
      }
    };
    const raw = await callChunk(batch.pages);
    for (const r of raw.questions ?? []) {
      const o = (r ?? {}) as Record<string, unknown>;
      const choices = (Array.isArray(o.choices) ? o.choices : [])
        .map((c, i) => {
          const co = (c ?? {}) as Record<string, unknown>;
          const id = str(co.id).trim().toUpperCase().slice(0, 1) || LETTERS[i];
          return { id, text: str(co.text).trim() };
        })
        .filter((c) => LETTERS.includes(c.id) && c.text);
      const correct = str(o.correct).trim().toUpperCase().slice(0, 1);
      const matchedImageIndices = Array.isArray(o.matchedImageIndices)
        ? o.matchedImageIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < images.length)
        : [];
      const explanationImageIndices = Array.isArray(o.explanationImageIndices)
        ? o.explanationImageIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < images.length)
        : [];
      for (const n of explanationImageIndices) if (!matchedImageIndices.includes(n)) matchedImageIndices.push(n);
      const imageCaptions: Record<string, string> = {};
      if (o.imageCaptions && typeof o.imageCaptions === "object") {
        for (const [k, v] of Object.entries(o.imageCaptions as Record<string, unknown>)) {
          if (typeof v === "string" && v.trim()) imageCaptions[k] = v.trim();
        }
      }
      const q: AssembledQuestion = {
        number: Number(o.number) || undefined,
        externalId: str(o.externalId).trim() || undefined,
        sourcePage: Number(o.sourcePage) || batch.pages[0].page,
        endPage: Number(o.endPage) || Number(o.sourcePage) || batch.pages[batch.pages.length - 1].page,
        stem: str(o.stem).trim(),
        leadIn: str(o.leadIn).trim(),
        choices,
        correct: choices.some((c) => c.id === correct) ? correct : undefined,
        explanation: str(o.explanation).trim() || undefined,
        educationalObjective: str(o.educationalObjective).trim() || undefined,
        systemHint: str(o.systemHint).trim() || undefined,
        topicHint: str(o.topicHint).trim() || undefined,
        matchedImageIndices,
        explanationImageIndices,
        imageCaptions,
        warnings: [],
      };
      if (q.stem || q.leadIn || choices.length) allQuestions.push(q);
    }
    for (const e of raw.explanations ?? []) {
      const o = (e ?? {}) as Record<string, unknown>;
      const num = Number(o.number) || undefined;
      const externalId = str(o.externalId).trim() || undefined;
      const correct = str(o.correct).trim().toUpperCase().slice(0, 1);
      const explanation = str(o.explanation).trim();
      const educationalObjective = str(o.educationalObjective).trim() || undefined;
      if (!explanation && !LETTERS.includes(correct)) continue;
      const expImgs = Array.isArray(o.matchedImageIndices)
        ? o.matchedImageIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < images.length)
        : [];
      if (expImgs.length) laterExpImages.push({ number: num, externalId, indices: expImgs });
      allExplanations.push({
        number: num,
        externalId,
        correct: LETTERS.includes(correct) ? correct : undefined,
        explanation,
        educationalObjective,
        sourcePage: batch.pages[0].page,
        endPage: batch.pages[batch.pages.length - 1].page,
      });
    }
  }

  const stitched = (applyExplanations(allQuestions, allExplanations) as AssembledQuestion[]).map(
    (q) => inferKeyFromExplanation(q) as AssembledQuestion,
  );
  // Images found on later Answers & Explanations pages belong to their question's explanation.
  for (const e of laterExpImages) {
    const q = stitched.find((x, i) => (e.externalId && x.externalId === e.externalId) || (e.number != null && (x.number ?? i + 1) === e.number));
    if (!q) continue;
    q.matchedImageIndices = [...new Set([...(q.matchedImageIndices ?? []), ...e.indices])];
    q.explanationImageIndices = [...new Set([...(q.explanationImageIndices ?? []), ...e.indices])];
  }
  return { questions: stitched, explanations: allExplanations, failedPages };
}

/** Merges a question cut at a page/screenshot boundary into the previous one. */
export function mergeAcrossBoundary<T extends ParsedQuestion & { partial?: boolean }>(qs: T[]): T[] {
  const out: T[] = [];
  for (const q of qs) {
    const prev = out[out.length - 1];
    if (prev && prev.partial && q.partial && (!prev.choices.length || !prev.leadIn)) {
      out[out.length - 1] = {
        ...prev,
        stem: [prev.stem, !prev.leadIn ? q.stem : ""].filter(Boolean).join("\n\n"),
        leadIn: prev.leadIn || q.leadIn,
        choices: prev.choices.length ? prev.choices : q.choices,
        correct: prev.correct ?? q.correct,
        explanation: prev.explanation ?? q.explanation,
        educationalObjective: prev.educationalObjective ?? q.educationalObjective,
        figures: [...(prev.figures ?? []), ...(q.figures ?? [])],
        partial: false,
      };
      continue;
    }
    out.push(q);
  }
  return out;
}

const TASKS: PhysicianTask[] = ["diagnosis", "management", "prevention", "ethics", "safety", "ebm"];

/** Tags system/topic/yield (and Step 2 task/discipline) in batches of 10. Returns updated copies. */
export async function tagQuestions(qs: Question[], exam: Exam, onProgress?: (done: number) => void, onBatchFailure?: () => void): Promise<Question[]> {
  const cfg = activeAiConfig();
  const out = [...qs];
  for (let i = 0; i < qs.length; i += 10) {
    const batch = qs.slice(i, i + 10);
    try {
      const raw = await callJson<{ tags?: unknown[] }>(cfg, {
        system: tagSystem(exam),
        prompt: tagPrompt(batch),
        maxTokens: 6000,
        thinkingBudget: 512,
        reasoningEffort: "low",
      });
      for (const t of raw.tags ?? []) {
        const o = (t ?? {}) as Record<string, unknown>;
        const k = Number(o.i);
        if (!(k >= 0 && k < batch.length)) continue;
        const q = { ...out[i + k] };
        q.system = coerceSystem(o.system, exam);
        q.yieldTag = coerceYieldTag(o.yieldTag);
        const topic = str(o.topic).trim();
        if (topic) q.sourceFact = { ...q.sourceFact, fact: topic };
        if (exam === "step2ck") {
          const task = str(o.task).toLowerCase() as PhysicianTask;
          if (TASKS.includes(task)) q.physicianTask = task;
          q.discipline = coerceDiscipline(o.discipline) ?? q.discipline;
        }
        out[i + k] = q;
      }
    } catch {
      onBatchFailure?.();
    }
    onProgress?.(Math.min(qs.length, i + 10));
  }
  return out;
}

/** Writes a UWorld-style explanation for an imported question. Never changes the key. */
export async function explainImported(q: Question): Promise<{ explanation: Explanation; keyNote?: string }> {
  const raw = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: explainImportedSystem(q.exam ?? "step1"),
    prompt: explainImportedPrompt(q),
    maxTokens: 12000,
    thinkingBudget: 1024,
    reasoningEffort: "low",
  });
  const breakdown = (Array.isArray(raw.choiceBreakdown) ? raw.choiceBreakdown : [])
    .map((c) => {
      const o = (c ?? {}) as Record<string, unknown>;
      return { choiceId: str(o.choiceId).trim().toUpperCase().slice(0, 1), text: str(o.text).trim() };
    })
    .filter((c) => q.choices.some((ch) => ch.id === c.choiceId) && c.text);
  const keyNote = str(raw.keyConcern).trim();
  return {
    explanation: {
      walkthrough: str(raw.walkthrough).trim(),
      comparisonTable: str(raw.comparisonTable).trim(),
      choiceBreakdown: breakdown,
      educationalObjective: str(raw.educationalObjective).trim() || q.explanation.educationalObjective,
      faFactTag: str(raw.faFactTag).trim(),
    },
    keyNote: keyNote || undefined,
  };
}

/**
 * Screenshot sets from web QBanks (AMBOSS, UWorld web…): each screenshot becomes a fragment, then
 * fragments are pieced together into questions regardless of the order the screenshots were taken in.
 */
export async function transcribeScreenshotFragments(images: ImagePart[], imageOffset: number, signal?: AbortSignal): Promise<ScreenshotFragment[]> {
  const cfg = imageAiConfig();
  if (!cfg) {
    const main = activeAiConfig();
    throw new Error(`${PROVIDERS[main.provider].label} (${main.model}) can't read images. In Settings set an Image reader (e.g. Gemini Flash-Lite or deepseek-flash), or use text import.`);
  }
  let raw: { fragments?: unknown[] };
  try {
    raw = await callJson<{ fragments?: unknown[] }>(cfg, {
      system: SCREENSHOT_FRAGMENT_SYSTEM,
      prompt: screenshotFragmentPrompt(images.length),
      images,
      maxTokens: 16000,
      literal: true,
      thinkingBudget: 0,
      timeoutMs: 150_000,
      signal,
      label: `import:fragments ${images.length} screenshot(s)`,
    });
  } catch (e) {
    if (images.length > 1 && e instanceof ProviderError && (e.code === "output_limit" || e.code === "timeout")) {
      const mid = Math.ceil(images.length / 2);
      return [
        ...(await transcribeScreenshotFragments(images.slice(0, mid), imageOffset, signal)),
        ...(await transcribeScreenshotFragments(images.slice(mid), imageOffset + mid, signal)),
      ];
    }
    throw e;
  }
  const out: ScreenshotFragment[] = [];
  (raw.fragments ?? []).forEach((r, k) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const local = Number.isInteger(Number(o.imageIndex)) ? Math.min(images.length - 1, Math.max(0, Number(o.imageIndex))) : Math.min(k, images.length - 1);
    const choices = (Array.isArray(o.choices) ? o.choices : [])
      .map((c) => {
        const co = (c ?? {}) as Record<string, unknown>;
        const id = str(co.id).trim().toUpperCase().replace(/[^A-J]/g, "").slice(0, 1);
        return {
          id,
          text: str(co.text).replace(/\s*\(?\d{1,3}\s*%\)?\s*$/, "").trim(),
          explanation: str(co.explanation).trim() || undefined,
          correct: co.correct === true || co.correct === "true",
        };
      })
      .filter((c) => LETTERS.includes(c.id));
    const correctLetter = choices.find((c) => c.correct)?.id;
    out.push({
      imageIndex: imageOffset + local,
      number: Number(o.number) > 0 ? Math.trunc(Number(o.number)) : undefined,
      externalId: str(o.externalId).trim() || undefined,
      stem: str(o.stem).trim() || undefined,
      leadIn: str(o.leadIn).trim() || undefined,
      choices,
      correct: correctLetter,
      explanation: str(o.explanation).trim() || undefined,
      tip: str(o.tip).trim() || undefined,
      additionalInfo: str(o.additionalInfo).trim() || undefined,
      educationalObjective: str(o.educationalObjective).trim() || undefined,
      figures: parseRawFigures(o.figures, 1, imageOffset + local),
    });
  });
  return out;
}


const SPACING_SYSTEM = `You restore missing spaces in words that a PDF extractor glued together (medical question-bank text).
For each input token, return the same characters with spaces inserted between the words — never change, add, remove or reorder letters, digits or punctuation, and keep capitalisation. If a token is already one real word (e.g. "hepatosplenomegaly", "mucopolysaccharidosis"), return it unchanged.
Return ONLY JSON: {"fixed": {"<token>": "<token with spaces>"}}`;

/**
 * Re-spaces glued words the local pass couldn't resolve. Output is small (only the tokens) and every answer is
 * checked to contain exactly the same characters, so the AI can't change the content.
 */
export async function repairSpacingWithAi(tokens: string[], onStatus?: (m: string) => void, signal?: AbortSignal): Promise<Record<string, string>> {
  const cfg = activeAiConfig();
  const fixes: Record<string, string> = {};
  const list = [...new Set(tokens)].filter((t) => t.length <= 200);
  for (let i = 0; i < list.length; i += 80) {
    if (signal?.aborted) break;
    const batch = list.slice(i, i + 80);
    onStatus?.(`Restoring missing spaces in glued words (${Math.min(i + 80, list.length)}/${list.length})…`);
    try {
      const raw = await callJson<{ fixed?: Record<string, unknown> }>(cfg, {
        system: SPACING_SYSTEM,
        prompt: JSON.stringify(batch),
        maxTokens: 6000,
        literal: true,
        thinkingBudget: 0,
        timeoutMs: 90_000,
        signal,
        label: `import:spacing ${batch.length} word(s)`,
      });
      for (const [k, v] of Object.entries(raw.fixed ?? {})) {
        if (typeof v === "string" && batch.includes(k) && v.replace(/\s+/g, "") === k.replace(/\s+/g, "") && v.includes(" ")) fixes[k] = v;
      }
    } catch (e) {
      if (signal?.aborted) break;
      /* spacing is a nicety — keep going without it */
    }
  }
  return fixes;
}

/** Applies spacing fixes to every text field of parsed questions. */
export function applySpacingToQuestions<T extends ParsedQuestion>(qs: T[], fixes: Record<string, string>): T[] {
  if (!Object.keys(fixes).length) return qs;
  const fix = (t?: string) => (t ? applySpacingFixes(t, fixes) : t);
  return qs.map((q) => ({
    ...q,
    stem: fix(q.stem) ?? "",
    leadIn: fix(q.leadIn) ?? "",
    choices: q.choices.map((c) => ({ ...c, text: fix(c.text) ?? "" })),
    explanation: fix(q.explanation),
    educationalObjective: fix(q.educationalObjective),
  }));
}

/** Glued tokens still left in parsed questions (after the local pass). */
export function gluedTokensIn(qs: ParsedQuestion[]): string[] {
  const out = new Set<string>();
  for (const q of qs) {
    for (const t of [q.stem, q.leadIn, q.explanation, q.educationalObjective, ...q.choices.map((c) => c.text)]) {
      for (const tok of (t ?? "").split(/\s+/)) if (isGluedToken(tok)) out.add(tok);
    }
  }
  return [...out];
}
