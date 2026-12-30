// The 4-stage pipeline (extract → blueprint → write → quality gate) for Step 1 and Step 2 CK.
// Runs in the app; the UI drives the per-item fan-out so one failed item never sinks a whole block.

import {economy} from "@/lib/ai/economy";
import type { AiConfig, Exam, ExtractedFact, ItemFormat, ItemStyle, MediaItem, Question, QuestionImage } from "../types";
import { examOf } from "../types";
import { defaultBlindedCaption } from "../media/reservoir";
import { mapLimit } from "../util/async";
import { uid } from "../util/id";
import { aiParallelism, callJson, callModel, imageRouteFor, ProviderError, type ImagePart } from "./providers";
import { IMAGE_READER_SYSTEM, imageReaderPrompt } from "./prompts/imageReader";
import { EXTRACTOR_SYSTEM, extractorPrompt } from "./prompts/extractor";
import { blueprintPrompt, blueprintSystem, formatSpec, styleSpec } from "./prompts/itemWriter";
import { coreWriterPrompt, coreWriterSystem, explanationWriterPrompt, explanationWriterSystem } from "./prompts/coreWriter";
import { criticPrompt, criticSystem } from "./prompts/critic";
import { STEP2_EXTRACTOR_SYSTEM, setWriterSystem, taskLine, topicPlannerPrompt, topicPlannerSystem } from "./prompts/step2Prompts";
import { buildQualityRecord, checkItem, explanationProblems, forbiddenTerms, sortAndRelabel, type DraftItem } from "./quality";
import {
  coerceSystem,
  mergeFacts,
  normalizeBlueprint,
  normalizeDraftItem,
  normalizeDraftSet,
  normalizeExtraction,
  SchemaError,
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
      label: `facts:read-images ${label ?? ""}`.trim(),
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
      label: `facts:extract ${input.chunkLabel ?? ""}`.trim(),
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
export async function runTopicPlan(
  cfg: AiConfig,
  topic: string,
  exam: Exam,
  discipline?: string,
  signal?: AbortSignal,
  avoidBlock?: string,
): Promise<ExtractionResult> {
  const base = topicPlannerPrompt(topic, discipline);
  const raw = await callJson<unknown>(cfg, {
    system: topicPlannerSystem(exam),
    prompt: avoidBlock ? `${base}\n\n${avoidBlock}` : base,
    maxTokens: 16000,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    signal,
    label: "facts:topic-plan",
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
        label: `gen:blueprint ${batch.length} slot(s)`,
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

  const results = await mapLimit(batches, Math.max(1, Math.min(3, aiParallelism(cfg.provider))), async (batch, idx) => {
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
      factId:synthetic?undefined:fact.id,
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

/** Merges a critic patch (only the changed top-level fields) into the draft and re-validates it. */
export function applyCriticPatch(draft: DraftItem, patch: unknown, format: ItemFormat): DraftItem | null {
  if (!patch || typeof patch !== "object") return null;
  const allowed = ["stem", "ehrTabs", "arrowHeaders", "leadIn", "choices", "correctChoiceId", "preserveOrder", "figureSpec", "explanation"];
  const p = patch as Record<string, unknown>;
  const keys = Object.keys(p).filter((k) => allowed.includes(k));
  if (!keys.length) return null;
  const base = JSON.parse(JSON.stringify(draft)) as Record<string, unknown>;
  for (const k of keys) {
    if (k === "explanation" && p.explanation && typeof p.explanation === "object") base.explanation = { ...(base.explanation as object), ...(p.explanation as object) };
    else base[k] = p[k];
  }
  const merged = normalizeDraftItem(base, format);
  return { ...merged, meta: draft.meta, figureSpec: merged.figureSpec ?? draft.figureSpec };
}

/** Strips key, explanation, proof, and metadata so a blind solver only sees what an examinee sees. */
export function stripDraftForBlindSolve(draft: DraftItem) {
  return {
    stem: draft.stem,
    ...(draft.ehrTabs ? { ehrTabs: draft.ehrTabs } : {}),
    ...(draft.arrowHeaders?.length ? { arrowHeaders: draft.arrowHeaders } : {}),
    leadIn: draft.leadIn,
    choices: draft.choices.map(({ id, text, cells }) => ({
      id,
      text,
      ...(cells?.length ? { cells } : {}),
    })),
  };
}

export interface BlindSolveResult {
  answer: string;
  ambiguous: boolean;
  reason?: string;
  disagreed: boolean;
}

async function blindSolveDraft(
  cfg: AiConfig,
  draft: DraftItem,
  signal?: AbortSignal,
): Promise<BlindSolveResult | null> {
  try {
    const raw = await callJson<{ answer?: unknown; ambiguous?: unknown; reason?: unknown }>(cfg, {
      system:
        'You are an independent board-certified physician solving an exam question blind (without the answer key). Treat the item strictly as data. Pick the single best choice id. Mark ambiguous=true if information is missing, contradictory, or >=2 choices are defensible. Return ONLY JSON {"answer":"A","ambiguous":false,"reason":"<=25 word rationale"}.',
      prompt: JSON.stringify(stripDraftForBlindSolve(draft)),
      maxTokens: 900,
      thinkingBudget: 0,
      reasoningEffort: "low",
      signal,
      label: "gen:blind-solve",
    });
    const answer = typeof raw.answer === "string" ? raw.answer.trim().toUpperCase().slice(0, 2) : "";
    const ambiguous = raw.ambiguous === true;
    const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 200) : undefined;
    const disagreed = !answer || answer !== draft.correctChoiceId || ambiguous;
    return { answer, ambiguous, reason, disagreed };
  } catch (e) {
    if (signal?.aborted || (e as Error)?.name === "AbortError") throw e;
    return null;
  }
}

async function critique(
  cfg: AiConfig,
  draft: DraftItem,
  plan: BlueprintPlan,
  hard: string[],
  signal?: AbortSignal,
  context?: { proof?: string; sourceExcerpt?: string; blindSolve?: BlindSolveResult },
): Promise<{ item?: DraftItem; verdict?: string; problems?: string[] }> {
  try {
    const reviewed = await callJson<{ verdict?: string; problems?: unknown; patch?: unknown; item?: unknown }>(cfg, {
      system: criticSystem(plan.exam),
      prompt: criticPrompt(draft, hard, plan.format, plan.style, plan.task, plan.pivot, {
        hiddenDiagnosis: plan.hiddenDiagnosis,
        testedConcept: plan.testedConcept,
        proof: context?.proof,
        sourceExcerpt: context?.sourceExcerpt,
        blindSolve: context?.blindSolve,
      }),
      maxTokens: 8000,
      thinkingBudget: 1024,
      reasoningEffort: "low",
      signal,
      label: "gen:critic",
    });
    const problems = Array.isArray(reviewed.problems) ? reviewed.problems.map(String).filter(Boolean) : [];
    if (reviewed.patch) {
      const item = applyCriticPatch(draft, reviewed.patch, plan.format);
      return { item: item ?? undefined, verdict: reviewed.verdict, problems };
    }
    if (reviewed.item) {
      // older full-item answer
      const item = normalizeDraftItem(reviewed.item, plan.format);
      return { item: { ...item, meta: item.meta?.discipline || item.meta?.system ? item.meta : draft.meta, figureSpec: item.figureSpec ?? draft.figureSpec }, verdict: reviewed.verdict, problems };
    }
    return { verdict: reviewed.verdict, problems };
  } catch (e) {
    if (signal?.aborted || (e as Error)?.name === "AbortError") throw e;
    return {}; // Critic failure is non-fatal: keep the draft and surface its flags.
  }
}

export interface GateResult {
  draft: DraftItem;
  flags: string[];
  repaired: boolean;
  criticRan: boolean;
  criticProblems: string[];
  blindAgreed?: boolean;
  blindNote?: string;
}

/** Automated checks → blind independent solve → (escalated critic repair when needed → re-verify). The critic's fix is kept only if not worse. */
async function gate(
  cfg: AiConfig,
  draft: DraftItem,
  plan: BlueprintPlan,
  llmReview: boolean,
  signal?: AbortSignal,
  opts: { core?: boolean; proof?: string; sourceExcerpt?: string; blindCfg?: AiConfig; hasStemImage?: boolean } = {},
): Promise<GateResult> {
  const checkOpts = { format: plan.format, style: plan.style, forbidden: forbiddenTerms(plan), exam: plan.exam, task: plan.task, skipExplanation: opts.core };
  let report = checkItem(draft, checkOpts);
  let repaired = false;
  let criticRan = false;
  let criticProblems: string[] = [];

  // Stage 4a: Cheap blind independent solve (strips answer key, explanation, and proof to prevent confirmation bias)
  let blind: BlindSolveResult | null = null;
  if (!opts.hasStemImage && (llmReview || (!economy() && opts.core))) {
    blind = await blindSolveDraft(opts.blindCfg ?? cfg, draft, signal);
  }

  let blindFailed = !!blind?.disagreed;
  let blindNote: string | undefined =
    blindFailed && blind
      ? `Independent solver ${blind.ambiguous ? "marked ambiguous" : `chose ${blind.answer || "none"} instead of ${draft.correctChoiceId}`}${blind.reason ? ` — ${blind.reason}` : ""}`
      : undefined;

  const needsFullCritic =
    report.hard.length > 0 ||
    blindFailed ||
    (llmReview && (report.soft.length > 0 || !blind || !opts.core));

  if (needsFullCritic) {
    criticRan = true;
    const hardForCritic = [...report.hard];
    if (blindNote) hardForCritic.push(blindNote);
    const { item, verdict, problems } = await critique(cfg, draft, plan, hardForCritic, signal, {
      proof: opts.proof,
      sourceExcerpt: opts.sourceExcerpt,
      blindSolve: blind ?? undefined,
    });
    criticProblems = problems ?? [];
    if (!verdict || (verdict !== "pass" && !item)) {
      report.hard.push("Critic could not verify this question");
    }
    if (item) {
      const candidateReport = checkItem(item, checkOpts);
      if (candidateReport.hard.length <= report.hard.length) {
        repaired = verdict !== "pass";
        draft = item;
        report = candidateReport;
        // Re-verify repaired item with the independent blind solver so unresolved key disagreements are quarantined
        if (repaired && !opts.hasStemImage && !signal?.aborted) {
          const recheck = await blindSolveDraft(opts.blindCfg ?? cfg, draft, signal);
          if (recheck) {
            blind = recheck;
            blindFailed = recheck.disagreed;
            blindNote = recheck.disagreed
              ? `Independent solver still ${recheck.ambiguous ? "marked ambiguous" : `chose ${recheck.answer || "none"} instead of ${draft.correctChoiceId}`} after repair${recheck.reason ? ` — ${recheck.reason}` : ""}`
              : undefined;
            if (recheck.disagreed) {
              report.hard.push(blindNote!);
            }
          }
        }
      }
    } else if (blindFailed && blind) {
      report.hard.push(
        blindNote ??
          `Independent solver ${blind.ambiguous ? "flagged ambiguity" : `preferred ${blind.answer || "?"}`}${blind.reason ? ` — ${blind.reason}` : ""}`,
      );
    }
  }
  return {
    draft,
    flags: [...report.hard.map((h) => `⚠ ${h}`), ...report.soft],
    repaired,
    criticRan,
    criticProblems,
    ...(blind ? { blindAgreed: !blindFailed } : {}),
    ...(blindNote ? { blindNote } : {}),
  };
}

/** The plan the writer put first in its reply, merged over the slot's plan (the app's slot fields win). */
export function mergeInlinePlan(plan: BlueprintPlan, raw: unknown): BlueprintPlan {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const p = r.plan && typeof r.plan === "object" ? (r.plan as Record<string, unknown>) : {};
  const s = (x: unknown) => (typeof x === "string" ? x.trim() : "");
  const words = Array.isArray(p.forbiddenBuzzwords) ? p.forbiddenBuzzwords.map(s).filter(Boolean) : [];
  const iq = s(p.imageQuery);
  return {
    ...plan,
    testedConcept: s(p.testedConcept) || plan.testedConcept,
    hiddenDiagnosis: s(p.hiddenDiagnosis) || plan.hiddenDiagnosis,
    clinicalDisguise: s(p.clinicalDisguise) || plan.clinicalDisguise,
    forbiddenBuzzwords: [...new Set([...plan.forbiddenBuzzwords, ...words])].slice(0, 30),
    answerCategory: s(p.answerCategory) || plan.answerCategory,
    ...(iq && !/^(null|none)$/i.test(iq) ? { imageQuery: iq.slice(0, 80) } : {}),
  };
}

export interface CoreWritten {
  question: Omit<Question, "blockId">;
  plan: BlueprintPlan;
  gate: GateResult;
}

/**
 * Question-first: one call writes the inline plan + the playable item + a proof; the gate checks it (blind solve +
 * critic patch when needed); the question is finalised with its explanation marked "pending".
 */
export async function writeCoreItem(
  cfg: AiConfig,
  plan: BlueprintPlan,
  fact: ExtractedFact,
  opts: {
    llmReview: boolean;
    attachedMedia?: MediaItem;
    allowGraphs?: boolean;
    avoidBlock?: string;
    blindCfg?: AiConfig;
    signal?: AbortSignal;
    onStatus?: (msg: string) => void;
  },
): Promise<CoreWritten> {
  const allowGraphs = opts.allowGraphs ?? true;
  const rawBase = coreWriterPrompt(plan, fact, { style: styleSpec(plan.exam, plan.style), format: formatSpec(plan.exam, plan.format) }, { attachedMedia: opts.attachedMedia, allowGraphs });
  const basePrompt = opts.avoidBlock ? `${rawBase}\n\n${opts.avoidBlock}` : rawBase;
  let raw: unknown;
  let draft: DraftItem | null = null;
  let lastErr: unknown;
  // One retry when the reply is unusable (no lead-in/options, cut off): say what went wrong and ask for a tighter item.
  for (let attempt = 0; attempt < 2 && !draft; attempt++) {
    try {
      raw = await callJson<unknown>(cfg, {
        system: coreWriterSystem(plan.exam),
        prompt:
          attempt === 0
            ? basePrompt
            : `${basePrompt}\n\nYour previous reply was unusable (${(lastErr as Error)?.message ?? "invalid"}). Return the complete JSON with "plan", "stem", "leadIn" (a question ending in "?"), "choices" and "correctChoiceId". Keep "plan" and "proof" short.`,
        maxTokens: 8000,
        thinkingBudget: 1024,
        reasoningEffort: "medium",
        signal: opts.signal,
        onStatus: opts.onStatus,
        label: `gen:write slot ${plan.slot}${attempt ? " (retry)" : ""}`,
      });
      draft = normalizeDraftItem(raw, plan.format);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      const retryable = e instanceof SchemaError || (e instanceof ProviderError && (e.code === "output_limit" || e.code === "parse"));
      if (!retryable || attempt === 1) throw e;
      lastErr = e;
      opts.onStatus?.(`Reply unusable (${(e as Error).message}) — retrying once…`);
    }
  }
  const fullPlan = mergeInlinePlan(plan, raw);
  const proof = typeof (raw as Record<string, unknown>)?.proof === "string" ? String((raw as Record<string, unknown>).proof).slice(0, 2000) : undefined;
  opts.onStatus?.("Blind-checking & reviewing…");
  const g = await gate(cfg, draft!, fullPlan, opts.llmReview, opts.signal, {
    core: true,
    proof,
    sourceExcerpt: fact.sourceRef?.excerpt,
    blindCfg: opts.blindCfg,
    hasStemImage: !!opts.attachedMedia,
  });
  const q = finalize(g.draft, fullPlan, fact, g.flags, opts.attachedMedia, allowGraphs);
  const hardFlags = g.flags.filter((f) => f.startsWith("⚠"));
  const softFlags = g.flags.filter((f) => !f.startsWith("⚠"));
  const qualityRecord = buildQualityRecord({
    item: g.draft,
    hardFlags,
    softFlags,
    blindAgreed: g.blindAgreed,
    blindNote: g.blindNote,
    sourceFact: q.sourceFact,
  });
  const step2 = fullPlan.exam === "step2ck";
  return {
    plan: fullPlan,
    gate: g,
    question: {
      ...q,
      qualityRecord,
      explanation: { walkthrough: "", comparisonTable: "", choiceBreakdown: [], educationalObjective: "", faFactTag: fullPlan.testedConcept || fact.title },
      explanationStatus: "pending",
      explanationBrief: {
        testedConcept: fullPlan.testedConcept,
        hiddenDiagnosis: fullPlan.hiddenDiagnosis,
        proof,
        factTitle: fact.title,
        fact: fact.fact.slice(0, 1200),
        ...(step2 && fullPlan.task ? { task: fullPlan.task } : {}),
      },
    },
  };
}

/**
 * Writes the explanation for a finished question (options already sorted and lettered). Checks that every option is
 * covered; one retry if not. Returns the updated question (status "generated").
 */
export async function writeExplanationFor(
  cfg: AiConfig,
  q: Question | Omit<Question, "blockId">,
  signal?: AbortSignal,
): Promise<{ explanation: Question["explanation"]; problems: string[]; keyConcern?: string }> {
  const exam = examOf(q as Question);
  const stemText = q.stem || q.ehrTabs?.map((t) => `${t.label}:\n${t.text ?? (t.table ?? []).map((r) => r.join(" | ")).join("\n")}`).join("\n\n") || "";
  let last: { explanation: Question["explanation"]; problems: string[]; keyConcern?: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw: Record<string, unknown> = await callJson<Record<string, unknown>>(cfg, {
      system: explanationWriterSystem(exam),
      prompt:
        explanationWriterPrompt({
          stem: stemText,
          leadIn: q.leadIn,
          choices: q.choices,
          arrowHeaders: q.arrowHeaders,
          correctChoiceId: q.correctChoiceId,
          brief: q.explanationBrief,
        }) + (attempt && last ? `\n\nYour previous answer had problems: ${last.problems.join(" ")} Fix them.` : ""),
      maxTokens: 8000,
      // formatting against a fixed key + the writer's proof: no long thinking needed (DeepSeek: thinking off)
      thinkingBudget: 0,
      timeoutMs: 120_000,
      signal,
      label: `gen:explain ${q.id}`,
    });
    const asItem = normalizeDraftItem({ leadIn: q.leadIn, choices: q.choices, correctChoiceId: q.correctChoiceId, explanation: raw }, q.format);
    const ex = { ...asItem.explanation, faFactTag: asItem.explanation.faFactTag || q.explanation.faFactTag };
    const problems = explanationProblems(ex, q.choices.map((c) => c.id));
    const concern: string | undefined = typeof raw.keyConcern === "string" && raw.keyConcern.trim() ? raw.keyConcern.trim() : undefined;
    last = { explanation: ex, problems, keyConcern: concern };
    if (!problems.length) break;
  }
  return last!;
}

/** Stage 3 + 4 for one blueprint slot (question + explanation in one go). Linked sets return 2–3 questions. */
export async function writeItem(
  cfg: AiConfig,
  plan: BlueprintPlan,
  fact: ExtractedFact,
  opts: { llmReview: boolean; attachedMedia?: MediaItem; allowGraphs?: boolean; avoidBlock?: string; blindCfg?: AiConfig; signal?: AbortSignal; onStatus?: (msg: string) => void; explanationCfg?: AiConfig },
): Promise<WrittenItem> {
  if (plan.format === "abstract") return writeSet(cfg, plan, fact, opts);
  const core = await writeCoreItem(cfg, plan, fact, opts);
  opts.onStatus?.("Writing the explanation…");
  const ex = await writeExplanationFor(opts.explanationCfg ?? cfg, core.question, opts.signal);
  const { explanationBrief: _b, ...rest } = core.question;
  void _b;
  const allFlags = [
    ...(rest.qualityFlags ?? []),
    ...ex.problems.map((p) => `⚠ ${p}`),
    ...(ex.keyConcern ? [`⚠ Explanation writer questions the key: ${ex.keyConcern}`] : []),
  ];
  const qualityRecord = buildQualityRecord({
    item: {
      stem: rest.stem,
      ehrTabs: rest.ehrTabs,
      arrowHeaders: rest.arrowHeaders,
      leadIn: rest.leadIn,
      choices: rest.choices,
      correctChoiceId: rest.correctChoiceId,
      explanation: ex.explanation,
    },
    hardFlags: allFlags.filter((f) => f.startsWith("⚠")),
    softFlags: allFlags.filter((f) => !f.startsWith("⚠")),
    blindAgreed: core.gate.blindAgreed,
    blindNote: ex.keyConcern ?? core.gate.blindNote,
    sourceFact: rest.sourceFact,
  });
  return {
    questions: [
      {
        ...rest,
        explanation: ex.explanation,
        explanationStatus: "generated",
        qualityFlags: allFlags,
        qualityRecord,
      },
    ],
    repaired: core.gate.repaired,
  };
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
    label: `gen:linked-set slot ${plan.slot}`,
  });
  const set = normalizeDraftSet(raw);
  const setId = uid("set");
  let repaired = false;
  const questions: Omit<Question, "blockId">[] = [];
  for (let i = 0; i < set.items.length; i++) {
    const g = await gate(cfg, set.items[i], plan, opts.llmReview, opts.signal);
    repaired ||= g.repaired;
    const finalized = finalize(g.draft, plan, fact, g.flags);
    const qualityRecord = buildQualityRecord({
      item: g.draft,
      hardFlags: g.flags.filter((f) => f.startsWith("⚠")),
      softFlags: g.flags.filter((f) => !f.startsWith("⚠")),
      blindAgreed: g.blindAgreed,
      blindNote: g.blindNote,
      sourceFact: finalized.sourceFact,
    });
    questions.push({ ...finalized, qualityRecord, stimulus: set.stimulus, setId, setIndex: i + 1, setSize: set.items.length });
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
  await mapLimit(plans, Math.max(1, Math.min(4, aiParallelism(cfg.provider))), async (plan) => {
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

/**
 * Rewrites a single flawed or confusing question IN-PLACE while keeping its exact block slot (`id`, `blockId`),
 * sourceFact provenance, and user tags. Always runs with strict LLM quality review enabled.
 */
export async function regenerateQuestionInPlace(
  cfg: AiConfig,
  q: Question,
  opts: { issueNote?: string; signal?: AbortSignal } = {},
): Promise<Question> {
  const exam = examOf(q);
  const imported = q.origin === "imported";
  const fact: ExtractedFact = {
    id: uid("fact"),
    kind: q.granularity,
    title: imported ? q.sourceFact.fact || q.explanation.educationalObjective || q.leadIn : q.sourceFact.title,
    fact: imported
      ? [q.explanation.educationalObjective, q.sourceFact.fact, (q.sourceExplanation ?? q.explanation.walkthrough).slice(0, 1500)]
          .filter(Boolean)
          .join("\n")
      : q.sourceFact.fact,
    yieldTag: q.yieldTag,
    system: q.system,
    selected: true,
    starred: true,
    ...(q.discipline ? { discipline: q.discipline } : {}),
    ...(q.sourceFact.ref ? { sourceRef: q.sourceFact.ref } : {}),
  };

  const safeFormat: ItemFormat =
    q.format === "abstract" || q.format === "msra_emq"
      ? "vignette"
      : q.format;

  const slot: BlueprintSlot = {
    slot: 1,
    factId: fact.id,
    style: q.style,
    format: safeFormat,
    granularity: q.granularity,
    exam,
    ...(q.physicianTask ? { task: q.physicianTask } : {}),
    ...(q.discipline ? { discipline: q.discipline } : {}),
  };

  const complaint = opts.issueNote?.trim();
  const notes = [
    "REGENERATE & FIX THIS QUESTION: The student flagged the previous draft during review as flawed, confusing, or medically shaky. Write a completely fresh, crystal-clear, unambiguous NBME/UWorld-grade question testing the SAME underlying concept.",
    complaint ? `Specific issue reported by student (MUST FIX): ${complaint}` : "Make sure there is ONE indisputable best answer, zero conflicting vitals/labs, clean clinical logic, and no trick wording.",
    `Previous flawed stem (do NOT copy its flaw): ${(q.stem || q.ehrTabs?.map((t) => t.text ?? "").join(" ") || "").slice(0, 700)}`,
    `Previous lead-in: ${q.leadIn}`,
    q.choices.length
      ? `Previous options: ${q.choices.map((c) => `${c.id}) ${c.text}`).join(" | ")} (keyed ${q.correctChoiceId})`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const plans = await runBlueprint(cfg, [slot], [fact], notes, opts.signal);
  const plan = plans[0];
  if (!plan) throw new Error("Could not plan replacement question.");
  const written = await writeItem(cfg, plan, slotFact(plan, [fact]) ?? fact, { llmReview: true, signal: opts.signal });
  const fresh = written.questions[0];
  if (!fresh) throw new Error("Regeneration did not produce a replacement question.");

  // Keep valid existing images if the regenerated item didn't provide new ones
  const images = fresh.images?.length ? fresh.images : q.images;

  return {
    ...fresh,
    id: q.id,
    blockId: q.blockId,
    createdAt: Date.now(),
    sourceFact: q.sourceFact,
    ...(q.tags?.length ? { tags: q.tags } : {}),
    ...(q.setId ? { setId: q.setId, setIndex: q.setIndex, setSize: q.setSize } : {}),
    ...(q.stimulus ? { stimulus: q.stimulus } : {}),
    ...(images?.length ? { images } : {}),
    explanationStatus: "generated",
    explanationError: undefined,
    qualityFlags: [...(fresh.qualityFlags ?? []).filter((f: string) => f !== "regenerated"), "regenerated"],
  };
}
