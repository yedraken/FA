// The 4-stage pipeline (extract → blueprint → write → quality gate) for Step 1 and Step 2 CK.
// Runs in the app; the UI drives the per-item fan-out so one failed item never sinks a whole block.

import type { AiConfig, Exam, ExtractedFact, ItemFormat, ItemStyle, MediaItem, Question, QuestionImage } from "../types";
import { examOf } from "../types";
import { defaultBlindedCaption } from "../media/reservoir";
import { mapLimit } from "../util/async";
import { uid } from "../util/id";
import { aiParallelism, callJson, callModel, imageRouteFor, ProviderError, type ImagePart } from "./providers";
import { IMAGE_READER_SYSTEM, imageReaderPrompt } from "./prompts/imageReader";
import { EXTRACTOR_SYSTEM, extractorPrompt } from "./prompts/extractor";
import { blueprintPrompt, blueprintSystem, itemWriterPrompt, itemWriterSystem } from "./prompts/itemWriter";
import { criticPrompt, criticSystem } from "./prompts/critic";
import { STEP2_EXTRACTOR_SYSTEM, setWriterSystem, taskLine, topicPlannerPrompt, topicPlannerSystem } from "./prompts/step2Prompts";
import { checkItem, sortAndRelabel, type DraftItem } from "./quality";
import {
  coerceSystem,
  mergeFacts,
  normalizeBlueprint,
  normalizeDraftItem,
  normalizeDraftSet,
  normalizeExtraction,
  slotFact,
  type BlueprintPlan,
  type BlueprintSlot,
  type ExtractionResult,
} from "./schemas";

function isRetryableSplitError(e: unknown): boolean {
  return e instanceof ProviderError && (e.code === "output_limit" || e.code === "timeout");
}

function splitTextMidpoint(text: string): [string, string] | null {
  const mid = Math.floor(text.length / 2);
  let cut = text.lastIndexOf("\n\n", mid);
  if (cut < text.length * 0.25) cut = text.indexOf("\n\n", mid);
  if (cut < 0 || cut > text.length * 0.8) cut = text.lastIndexOf("\n", mid);
  if (cut < text.length * 0.2) cut = mid;
  const left = text.slice(0, cut).trim();
  const right = text.slice(cut).trim();
  return left && right ? [left, right] : null;
}

/**
 * Two-model flow, stage 1: the image reader (a cheap vision model) transcribes the page images to text, a couple of
 * pages per call, in parallel up to its provider's limit. Returns null if no separate reader is set up.
 */
export async function transcribeWithImageReader(
  cfg: AiConfig,
  images: ImagePart[],
  label?: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const reader = imageRouteFor(cfg);
  if (!images.length || (reader.provider === cfg.provider && reader.model === cfg.model)) return null;
  const groups: ImagePart[][] = [];
  for (let i = 0; i < images.length; i += 2) groups.push(images.slice(i, i + 2));
  const parts = await mapLimit(groups, Math.max(1, aiParallelism(reader.provider)), (g, gi) =>
    callModel(reader, {
      system: IMAGE_READER_SYSTEM,
      prompt: imageReaderPrompt(g.length, gi * 2 + 1, label),
      images: g,
      maxTokens: 8000,
      thinkingBudget: 0,
      reasoningEffort: "low",
      timeoutMs: 120_000,
      signal,
    }),
  );
  return parts.map((t) => t.trim()).join("\n\n");
}

export async function runExtraction(
  cfg: AiConfig,
  input: { text: string; images: ImagePart[]; chunkLabel?: string },
  exam: Exam = "step1",
  signal?: AbortSignal,
  depth = 0,
): Promise<ExtractionResult> {
  // Separate image reader set? It reads the pages; the main model extracts facts from its transcript.
  if (depth === 0 && input.images.length) {
    const transcript = await transcribeWithImageReader(cfg, input.images, input.chunkLabel, signal);
    if (transcript !== null) {
      const original = input.text.trim();
      const text = original
        ? `${transcript}\n\n[Text extracted automatically from the same pages — may be jumbled; trust the transcription above where they differ]\n${original.slice(0, 12000)}`
        : transcript;
      return runExtraction(cfg, { text, images: [], chunkLabel: input.chunkLabel }, exam, signal, depth);
    }
  }
  try {
    const raw = await callJson<unknown>(cfg, {
      system: exam === "step2ck" ? STEP2_EXTRACTOR_SYSTEM : EXTRACTOR_SYSTEM,
      prompt: extractorPrompt(input.text, input.images.length, input.chunkLabel, exam),
      images: input.images,
      maxTokens: 20000,
      thinkingBudget: 1024,
      reasoningEffort: "low",
      timeoutMs: 150_000,
      signal,
    });
    return normalizeExtraction(raw, exam);
  } catch (e) {
    if (!signal?.aborted && depth < 3 && isRetryableSplitError(e)) {
      if (input.images.length > 1) {
        const mid = Math.ceil(input.images.length / 2);
        const a = await runExtraction(cfg, { text: input.text, images: input.images.slice(0, mid), chunkLabel: input.chunkLabel ? `${input.chunkLabel} (a)` : "part 1 of 2" }, exam, signal, depth + 1);
        const b = await runExtraction(cfg, { text: input.text, images: input.images.slice(mid), chunkLabel: input.chunkLabel ? `${input.chunkLabel} (b)` : "part 2 of 2" }, exam, signal, depth + 1);
        return { sourceTitle: a.sourceTitle || b.sourceTitle, system: a.system, facts: mergeFacts([a.facts, b.facts]) };
      }
      if (input.images.length === 0 && input.text.length > 1600) {
        const parts = splitTextMidpoint(input.text);
        if (parts) {
          const a = await runExtraction(cfg, { text: parts[0], images: [], chunkLabel: input.chunkLabel ? `${input.chunkLabel} (a)` : "part 1 of 2" }, exam, signal, depth + 1);
          const b = await runExtraction(cfg, { text: parts[1], images: [], chunkLabel: input.chunkLabel ? `${input.chunkLabel} (b)` : "part 2 of 2" }, exam, signal, depth + 1);
          return { sourceTitle: a.sourceTitle || b.sourceTitle, system: a.system, facts: mergeFacts([a.facts, b.facts]) };
        }
      }
    }
    throw e;
  }
}

/** Topic / blueprint-only mode: testable facts from the model's own knowledge (no notes needed). */
export async function runTopicPlan(cfg: AiConfig, topic: string, exam: Exam, discipline?: string, signal?: AbortSignal): Promise<ExtractionResult> {
  const raw = await callJson<unknown>(cfg, {
    system: topicPlannerSystem(exam),
    prompt: topicPlannerPrompt(topic, discipline),
    maxTokens: 16000,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    signal,
  });
  const out = normalizeExtraction(raw, exam);
  return { ...out, facts: out.facts.map((f) => ({ ...f, sourceLabel: "Topic mode" })) };
}

const BLUEPRINT_BATCH_DEFAULT = 5;

/** Zero-API-call direct plans for Fast 1-pass generation mode. */
export function buildDirectPlans(slots: BlueprintSlot[], facts: ExtractedFact[]): BlueprintPlan[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  return slots.map((slot) => {
    const f = slotFact(slot, byId);
    return {
      ...slot,
      testedConcept: f?.title || "Clinical reasoning",
      hiddenDiagnosis: f?.title || "",
      clinicalDisguise: "",
      forbiddenBuzzwords: [],
      leadIn: "",
      correctAnswer: "",
      answerCategory: "",
      distractors: [],
    };
  });
}

export interface BlueprintRunOptions {
  onBatch?: (plans: BlueprintPlan[], doneBatches: number, totalBatches: number) => void;
  onStatus?: (msg: string) => void;
  batchSize?: number;
}

export async function runBlueprint(
  cfg: AiConfig,
  slots: BlueprintSlot[],
  facts: ExtractedFact[],
  notes?: string,
  signal?: AbortSignal,
  opts?: BlueprintRunOptions,
): Promise<BlueprintPlan[]> {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const batchSize = Math.max(1, opts?.batchSize ?? BLUEPRINT_BATCH_DEFAULT);
  const batches: BlueprintSlot[][] = [];
  for (let i = 0; i < slots.length; i += batchSize) batches.push(slots.slice(i, i + batchSize));
  const totalBatches = batches.length;
  let doneBatches = 0;

  opts?.onStatus?.(`Planning ${slots.length} item${slots.length === 1 ? "" : "s"} in ${totalBatches} blueprint batch${totalBatches === 1 ? "" : "es"}…`);

  const planBatch = async (batch: BlueprintSlot[], batchIdx: number, depth = 0): Promise<BlueprintPlan[]> => {
    try {
      const raw = await callJson<unknown>(cfg, {
        system: blueprintSystem(batch[0]?.exam),
        prompt: blueprintPrompt(batch, byId, notes),
        maxTokens: 16000,
        thinkingBudget: 1024,
        reasoningEffort: "low",
        signal,
        onStatus: (m) => opts?.onStatus?.(`Blueprint ${batchIdx + 1}/${totalBatches}: ${m}`),
      });
      return normalizeBlueprint(raw, batch);
    } catch (e) {
      if (!signal?.aborted && batch.length > 1 && depth < 3 && isRetryableSplitError(e)) {
        opts?.onStatus?.(`Blueprint ${batchIdx + 1}/${totalBatches} hit limit/timeout — splitting ${batch.length} slots in half…`);
        const mid = Math.ceil(batch.length / 2);
        const left = await planBatch(batch.slice(0, mid), batchIdx, depth + 1);
        const right = await planBatch(batch.slice(mid), batchIdx, depth + 1);
        return [...left, ...right];
      }
      throw e;
    }
  };

  const results = await mapLimit(batches, 3, async (batch, idx) => {
    const planned = await planBatch(batch, idx);
    doneBatches += 1;
    opts?.onStatus?.(`Blueprint batch ${doneBatches}/${totalBatches} ready (${planned.length} slot${planned.length === 1 ? "" : "s"})`);
    opts?.onBatch?.(planned, doneBatches, totalBatches);
    return planned;
  });
  return results.flat();
}

export interface WrittenItem {
  /** One question, or 2–3 for a linked drug-ad / abstract set */
  questions: Omit<Question, "blockId">[];
  repaired: boolean;
}

function finalize(
  draft: DraftItem,
  plan: BlueprintPlan,
  fact: ExtractedFact,
  flags: string[],
  attachedMedia?: MediaItem,
  allowGraphs = true,
): Omit<Question, "blockId"> {
  const sorted = sortAndRelabel(draft, plan.format);
  const exam: Exam = plan.exam ?? "step1";
  const step2 = exam === "step2ck";
  const synthetic = fact.id.startsWith("gap_");
  const topicTitle = synthetic ? sorted.explanation.faFactTag || plan.testedConcept || fact.title : fact.title;
  const discipline = draft.meta?.discipline ?? plan.discipline ?? fact.discipline;

  const images: QuestionImage[] = [];
  if (attachedMedia) {
    images.push({
      id: uid("fig"),
      ...(attachedMedia.graphSpec ? { graphSpec: attachedMedia.graphSpec } : { mediaId: attachedMedia.id }),
      caption: attachedMedia.caption || defaultBlindedCaption(attachedMedia.kind),
      attribution: attachedMedia.attribution,
      sourceRef: attachedMedia.sourceRef,
    });
  } else if (allowGraphs && sorted.figureSpec) {
    images.push({
      id: uid("fig"),
      graphSpec: sorted.figureSpec,
      caption: sorted.figureSpec.caption || sorted.figureSpec.title || "Quantitative exhibit",
    });
  }

  return {
    id: uid("q"),
    createdAt: Date.now(),
    style: plan.style as ItemStyle,
    format: plan.format as ItemFormat,
    granularity: plan.granularity,
    system: step2 ? coerceSystem(draft.meta?.system || fact.system, "step2ck") : fact.system,
    yieldTag: fact.yieldTag,
    stem: sorted.stem,
    ...(sorted.ehrTabs ? { ehrTabs: sorted.ehrTabs } : {}),
    ...(sorted.arrowHeaders?.length ? { arrowHeaders: sorted.arrowHeaders } : {}),
    ...(images.length ? { images } : {}),
    leadIn: sorted.leadIn,
    choices: sorted.choices,
    correctChoiceId: sorted.correctChoiceId,
    explanation: { ...sorted.explanation, faFactTag: sorted.explanation.faFactTag || fact.title },
    sourceFact: {
      title: topicTitle.slice(0, 140),
      fact: synthetic ? sorted.explanation.educationalObjective : fact.fact,
      ...(fact.sourceRef ? { ref: fact.sourceRef } : {}),
    },
    qualityFlags: flags,
    exam,
    ...(step2 && plan.task ? { physicianTask: plan.task } : {}),
    ...(step2 && discipline ? { discipline } : {}),
  };
}

async function critique(cfg: AiConfig, draft: DraftItem, plan: BlueprintPlan, hard: string[], signal?: AbortSignal): Promise<{ item?: DraftItem; verdict?: string }> {
  try {
    const reviewed = await callJson<{ verdict?: string; item?: unknown }>(cfg, {
      system: criticSystem(plan.exam),
      prompt: criticPrompt(draft, hard, plan.format, plan.style, plan.task, plan.pivot),
      maxTokens: 16000,
      thinkingBudget: 1024,
      reasoningEffort: "low",
      signal,
    });
    if (!reviewed.item) return {};
    const item = normalizeDraftItem(reviewed.item, plan.format);
    return {
      item: {
        ...item,
        meta: item.meta?.discipline || item.meta?.system ? item.meta : draft.meta,
        figureSpec: item.figureSpec ?? draft.figureSpec,
      },
      verdict: reviewed.verdict,
    };
  } catch (e) {
    if (signal?.aborted || (e as Error)?.name === "AbortError") throw e;
    return {}; // Critic failure is non-fatal: keep the draft and surface its flags.
  }
}

/** Automated checks → (critic review / repair) for a single draft. */
async function gate(cfg: AiConfig, draft: DraftItem, plan: BlueprintPlan, llmReview: boolean, signal?: AbortSignal): Promise<{ draft: DraftItem; flags: string[]; repaired: boolean }> {
  const checkOpts = { format: plan.format, style: plan.style, forbidden: plan.forbiddenBuzzwords, exam: plan.exam, task: plan.task };
  let report = checkItem(draft, checkOpts);
  let repaired = false;
  if (report.hard.length || llmReview) {
    const { item, verdict } = await critique(cfg, draft, plan, report.hard, signal);
    if (item) {
      const candidateReport = checkItem(item, checkOpts);
      // Keep the repair only if it did not make things worse.
      if (candidateReport.hard.length <= report.hard.length) {
        repaired = verdict !== "pass";
        draft = item;
        report = candidateReport;
      }
    }
  }
  return { draft, flags: [...report.hard.map((h) => `⚠ ${h}`), ...report.soft], repaired };
}

/** Stage 3 + 4 for one blueprint slot. Linked sets return 2–3 questions. */
export async function writeItem(
  cfg: AiConfig,
  plan: BlueprintPlan,
  fact: ExtractedFact,
  opts: { llmReview: boolean; attachedMedia?: MediaItem; allowGraphs?: boolean; signal?: AbortSignal; onStatus?: (msg: string) => void },
): Promise<WrittenItem> {
  if (plan.format === "abstract") return writeSet(cfg, plan, fact, opts);
  const allowGraphs = opts.allowGraphs ?? true;
  const raw = await callJson<unknown>(cfg, {
    system: itemWriterSystem(plan.exam),
    prompt: itemWriterPrompt(plan, fact, { attachedMedia: opts.attachedMedia, allowGraphs }),
    maxTokens: 16000,
    thinkingBudget: 2048,
    reasoningEffort: "medium",
    signal: opts.signal,
    onStatus: opts.onStatus,
  });
  const g = await gate(cfg, normalizeDraftItem(raw, plan.format), plan, opts.llmReview, opts.signal);
  return { questions: [finalize(g.draft, plan, fact, g.flags, opts.attachedMedia, allowGraphs)], repaired: g.repaired };
}

async function writeSet(
  cfg: AiConfig,
  plan: BlueprintPlan,
  fact: ExtractedFact,
  opts: { llmReview: boolean; signal?: AbortSignal; onStatus?: (msg: string) => void },
): Promise<WrittenItem> {
  const raw = await callJson<unknown>(cfg, {
    system: setWriterSystem(),
    prompt: [
      taskLine("ebm"),
      plan.discipline ? `Discipline: ${plan.discipline}` : "",
      `Brief: ${fact.title} — ${fact.fact}`,
      plan.testedConcept ? `Planned focus: ${plan.testedConcept}` : "",
      "Write the linked set as JSON.",
    ]
      .filter(Boolean)
      .join("\n\n"),
    maxTokens: 24000,
    thinkingBudget: 2048,
    reasoningEffort: "medium",
    signal: opts.signal,
    onStatus: opts.onStatus,
  });
  const set = normalizeDraftSet(raw);
  const setId = uid("set");
  let repaired = false;
  const questions: Omit<Question, "blockId">[] = [];
  for (let i = 0; i < set.items.length; i++) {
    const g = await gate(cfg, set.items[i], plan, opts.llmReview, opts.signal);
    repaired ||= g.repaired;
    questions.push({ ...finalize(g.draft, plan, fact, g.flags), stimulus: set.stimulus, setId, setIndex: i + 1, setSize: set.items.length });
  }
  return { questions, repaired };
}

/**
 * "Test me again" / "Generate similar" / Step 2 CK "Flip the clinical pivot":
 * N fresh items on the same fact from different angles (or with one variable changed).
 */
export async function runSimilar(
  cfg: AiConfig,
  q: Question,
  opts: { missedChoiceId?: string; llmReview: boolean; count: number; pivot?: string; onItem?: (w: WrittenItem) => void; signal?: AbortSignal },
): Promise<{ items: WrittenItem[]; errors: string[] }> {
  const exam = examOf(q);
  const count = Math.max(1, Math.min(10, Math.round(opts.count)));
  const imported = q.origin === "imported";
  const fact: ExtractedFact = {
    id: uid("fact"),
    kind: q.granularity,
    // Imported questions carry "NBME Form 30 #12" as the title; the concept is the topic / objective / explanation.
    title: imported ? q.sourceFact.fact || q.explanation.educationalObjective || q.leadIn : q.sourceFact.title,
    fact: imported
      ? [q.explanation.educationalObjective, q.sourceFact.fact, (q.sourceExplanation ?? q.explanation.walkthrough).slice(0, 1500)].filter(Boolean).join("\n")
      : q.sourceFact.fact,
    yieldTag: q.yieldTag,
    system: q.system,
    selected: true,
    starred: true,
    ...(q.discipline ? { discipline: q.discipline } : {}),
    ...(q.sourceFact.ref ? { sourceRef: q.sourceFact.ref } : {}),
  };
  const baseFormat: ItemFormat = q.format === "ehr" ? "vignette" : q.format;
  const altFormats: ItemFormat[] =
    exam === "step2ck"
      ? baseFormat === "abstract"
        ? ["abstract"]
        : [baseFormat, "ehr", "vignette"]
      : [baseFormat, "vignette", "experimental", baseFormat === "arrow" ? "arrow" : "vignette"];
  const slots: BlueprintSlot[] = Array.from({ length: count }, (_, i) => ({
    slot: i + 1,
    factId: fact.id,
    style: count > 1 && i % 2 === 1 ? (q.style === "uworld" ? "free120" : "uworld") : q.style,
    format: altFormats[i % altFormats.length],
    granularity: q.granularity,
    exam,
    ...(q.physicianTask ? { task: q.physicianTask } : {}),
    ...(q.discipline ? { discipline: q.discipline } : {}),
    ...(opts.pivot ? { pivot: opts.pivot } : {}),
  }));
  const missed = q.choices.find((c) => c.id === opts.missedChoiceId);
  const correct = q.choices.find((c) => c.id === q.correctChoiceId);
  const notes = [
    opts.pivot
      ? `FLIP THE CLINICAL PIVOT: write a sister vignette about the SAME condition in which exactly one critical variable changes — "${opts.pivot}". Keep the rest of the picture recognisable. The correct answer must follow the standard of care under the new pivot; include the original correct answer ("${correct?.text ?? ""}") as a distractor when it is now wrong.`
      : exam === "step2ck"
        ? "These are follow-up items on a decision rule the student just practised. Test the SAME rule from DIFFERENT angles: vary the patient, the setting, the stage of disease and the lead-in target (diagnosis → initial test → next step → contraindicated alternative → prevention). Every slot must differ from the others and from the original."
        : "These are follow-up items on a concept the student just practised. Test the SAME First Aid fact from DIFFERENT clinical angles: vary the patient (age/sex/setting), the presentation or stage of disease, and the lead-in target (e.g. mechanism → adverse effect → treatment → embryologic origin → lab pattern). Every slot must differ from every other slot and from the original.",
    imported ? "The original item comes from an official / commercial question bank: test the same concept but never copy its wording, numbers or distractor list." : "",
    `Original stem (do NOT reuse it): ${(q.stem || q.ehrTabs?.map((t) => t.text ?? "").join(" ") || q.stimulus?.title || "").slice(0, 600)}`,
    `Original lead-in: ${q.leadIn}`,
    correct ? `Original correct answer: ${correct.text}` : "",
    missed && missed.id !== q.correctChoiceId
      ? `The student chose "${missed.text}". At least one item must hinge on the discriminator between "${missed.text}" and "${correct?.text ?? "the answer"}", including "${missed.text}" (or its analogue) as a distractor.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const plans = await runBlueprint(cfg, slots, [fact], notes, opts.signal);
  const items: WrittenItem[] = [];
  const errors: string[] = [];
  await mapLimit(plans, 2, async (plan) => {
    try {
      const w = await writeItem(cfg, plan, slotFact(plan, [fact]) ?? fact, { llmReview: opts.llmReview, signal: opts.signal });
      items.push(w);
      opts.onItem?.(w);
    } catch (e) {
      if (!opts.signal?.aborted) errors.push((e as Error).message);
    }
  });
  if (!items.length) throw new Error(errors[0] ?? "No items were generated.");
  return { items, errors };
}
