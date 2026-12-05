// AI side of the importer: vision transcription, tagging, and explanations for imported questions.

import { activeAiConfig } from "../ai/client";
import { callJson, ProviderError, PROVIDERS, type ImagePart } from "../ai/providers";
import { explainImportedPrompt, explainImportedSystem, tagPrompt, tagSystem, VISION_IMPORT_SYSTEM, visionImportPrompt } from "../ai/prompts/importer";
import { coerceDiscipline, coerceSystem, coerceYieldTag } from "../ai/schemas";
import type { Exam, Explanation, PhysicianTask, Question } from "../types";
import { LETTERS } from "../util/id";
import { clampBox } from "./figures";
import type { ParsedQuestion } from "./parseText";

const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));

export function visionAvailable(): boolean {
  return PROVIDERS[activeAiConfig().provider].vision;
}

/** Transcribes a batch of ≤4 images, splitting automatically if output limit or timeout hits. imageOffset maps local indexes back to the caller's image list. */
export async function transcribeImages(images: ImagePart[], imageOffset: number, firstPage?: number): Promise<(ParsedQuestion & { partial?: boolean })[]> {
  const cfg = activeAiConfig();
  if (!PROVIDERS[cfg.provider].vision) throw new Error(`${PROVIDERS[cfg.provider].label} can't read images. Pick a vision model (Gemini, OpenAI, Anthropic…) in Settings, or use text import.`);
  let raw: { questions?: unknown[] };
  try {
    raw = await callJson<{ questions?: unknown[] }>(cfg, {
      system: VISION_IMPORT_SYSTEM,
      prompt: visionImportPrompt(images.length, firstPage),
      images,
      maxTokens: 20000,
      thinkingBudget: 1024,
      reasoningEffort: "low",
      timeoutMs: 150_000,
    });
  } catch (e) {
    if (images.length > 1 && e instanceof ProviderError && (e.code === "output_limit" || e.code === "timeout")) {
      const mid = Math.ceil(images.length / 2);
      const left = await transcribeImages(images.slice(0, mid), imageOffset, firstPage);
      const right = await transcribeImages(images.slice(mid), imageOffset + mid, firstPage != null ? firstPage + mid : undefined);
      return mergeAcrossBoundary([...left, ...right]);
    }
    throw e;
  }
  const out: (ParsedQuestion & { partial?: boolean })[] = [];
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
    const figures = (Array.isArray(o.figures) ? o.figures : [])
      .map((f) => {
        const fo = (f ?? {}) as Record<string, unknown>;
        const bb = Array.isArray(fo.bbox) ? (fo.bbox as unknown[]).map(Number) : [];
        if (bb.length !== 4) return null;
        const idx = Math.min(images.length - 1, Math.max(0, Number(fo.imageIndex) || 0));
        return { imageIndex: imageOffset + idx, bbox: clampBox(bb as [number, number, number, number]), caption: str(fo.caption) || undefined };
      })
      .filter((f): f is NonNullable<typeof f> => !!f);
    const q: ParsedQuestion & { partial?: boolean } = {
      number: Number(o.number) || undefined,
      externalId: str(o.externalId) || undefined,
      stem: str(o.stem).trim(),
      leadIn: str(o.leadIn).trim(),
      choices,
      correct: choices.some((c) => c.id === correct) ? correct : undefined,
      explanation: str(o.explanation).trim() || undefined,
      figures,
      partial: o.partial === true,
      warnings: [],
    };
    if (!q.stem && !q.leadIn && !choices.length) continue;
    out.push(q);
  }
  return out;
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
export async function tagQuestions(qs: Question[], exam: Exam, onProgress?: (done: number) => void): Promise<Question[]> {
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
      /* tagging is optional; keep untagged */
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
