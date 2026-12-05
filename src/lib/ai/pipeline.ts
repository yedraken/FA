// The 4-stage pipeline (extract → blueprint → write → quality gate) for Step 1 and Step 2 CK.
// Runs in the app; the UI drives the per-item fan-out so one failed item never sinks a whole block.

import type { AiConfig, Exam, ExtractedFact, ItemFormat, ItemStyle, MediaItem, Question, QuestionImage } from "../types";
import { examOf } from "../types";
import { defaultBlindedCaption } from "../media/reservoir";
import { uid } from "../util/id";
import { callJson, type ImagePart } from "./providers";
import { EXTRACTOR_SYSTEM, extractorPrompt } from "./prompts/extractor";
import { blueprintPrompt, blueprintSystem, itemWriterPrompt, itemWriterSystem } from "./prompts/itemWriter";
import { criticPrompt, criticSystem } from "./prompts/critic";
import { STEP2_EXTRACTOR_SYSTEM, setWriterSystem, taskLine, topicPlannerPrompt, topicPlannerSystem } from "./prompts/step2Prompts";
import { checkItem, sortAndRelabel, type DraftItem } from "./quality";
import {
  coerceSystem,
  normalizeBlueprint,
  normalizeDraftItem,
  normalizeDraftSet,
  normalizeExtraction,
  slotFact,
  type BlueprintPlan,
  type BlueprintSlot,
  type ExtractionResult,
} from "./schemas";

export async function runExtraction(
  cfg: AiConfig,
  input: { text: string; images: ImagePart[]; chunkLabel?: string },
  exam: Exam = "step1",
): Promise<ExtractionResult> {
  const raw = await callJson<unknown>(cfg, {
    system: exam === "step2ck" ? STEP2_EXTRACTOR_SYSTEM : EXTRACTOR_SYSTEM,
    prompt: extractorPrompt(input.text, input.images.length, input.chunkLabel, exam),
    images: input.images,
    maxTokens: 16000,
  });
  return normalizeExtraction(raw, exam);
}

/** Topic / blueprint-only mode: testable facts from the model's own knowledge (no notes needed). */
export async function runTopicPlan(cfg: AiConfig, topic: string, exam: Exam, discipline?: string): Promise<ExtractionResult> {
  const raw = await callJson<unknown>(cfg, {
    system: topicPlannerSystem(exam),
    prompt: topicPlannerPrompt(topic, discipline),
    maxTokens: 12000,
  });
  const out = normalizeExtraction(raw, exam);
  return { ...out, facts: out.facts.map((f) => ({ ...f, sourceLabel: "Topic mode" })) };
}

const BLUEPRINT_BATCH = 8;

export async function runBlueprint(cfg: AiConfig, slots: BlueprintSlot[], facts: ExtractedFact[], notes?: string): Promise<BlueprintPlan[]> {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const batches: BlueprintSlot[][] = [];
  for (let i = 0; i < slots.length; i += BLUEPRINT_BATCH) batches.push(slots.slice(i, i + BLUEPRINT_BATCH));
  const results = await Promise.all(
    batches.map(async (batch) => {
      const raw = await callJson<unknown>(cfg, {
        system: blueprintSystem(batch[0]?.exam),
        prompt: blueprintPrompt(batch, byId, notes),
        maxTokens: 12000,
      });
      return normalizeBlueprint(raw, batch);
    }),
  );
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
    sourceFact: { title: topicTitle.slice(0, 140), fact: synthetic ? sorted.explanation.educationalObjective : fact.fact },
    qualityFlags: flags,
    exam,
    ...(step2 && plan.task ? { physicianTask: plan.task } : {}),
    ...(step2 && discipline ? { discipline } : {}),
  };
}

async function critique(cfg: AiConfig, draft: DraftItem, plan: BlueprintPlan, hard: string[]): Promise<{ item?: DraftItem; verdict?: string }> {
  try {
    const reviewed = await callJson<{ verdict?: string; item?: unknown }>(cfg, {
      system: criticSystem(plan.exam),
      prompt: criticPrompt(draft, hard, plan.format, plan.style, plan.task, plan.pivot),
      maxTokens: 9000,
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
  } catch {
    return {}; // Critic failure is non-fatal: keep the draft and surface its flags.
  }
}

/** Automated checks → (critic review / repair) for a single draft. */
async function gate(cfg: AiConfig, draft: DraftItem, plan: BlueprintPlan, llmReview: boolean): Promise<{ draft: DraftItem; flags: string[]; repaired: boolean }> {
  const checkOpts = { format: plan.format, style: plan.style, forbidden: plan.forbiddenBuzzwords, exam: plan.exam, task: plan.task };
  let report = checkItem(draft, checkOpts);
  let repaired = false;
  if (report.hard.length || llmReview) {
    const { item, verdict } = await critique(cfg, draft, plan, report.hard);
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
  opts: { llmReview: boolean; attachedMedia?: MediaItem; allowGraphs?: boolean },
): Promise<WrittenItem> {
  if (plan.format === "abstract") return writeSet(cfg, plan, fact, opts);
  const allowGraphs = opts.allowGraphs ?? true;
  const raw = await callJson<unknown>(cfg, {
    system: itemWriterSystem(plan.exam),
    prompt: itemWriterPrompt(plan, fact, { attachedMedia: opts.attachedMedia, allowGraphs }),
    maxTokens: 8000,
  });
  const g = await gate(cfg, normalizeDraftItem(raw, plan.format), plan, opts.llmReview);
  return { questions: [finalize(g.draft, plan, fact, g.flags, opts.attachedMedia, allowGraphs)], repaired: g.repaired };
}

async function writeSet(cfg: AiConfig, plan: BlueprintPlan, fact: ExtractedFact, opts: { llmReview: boolean }): Promise<WrittenItem> {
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
    maxTokens: 12000,
  });
  const set = normalizeDraftSet(raw);
  const setId = uid("set");
  let repaired = false;
  const questions: Omit<Question, "blockId">[] = [];
  for (let i = 0; i < set.items.length; i++) {
    const g = await gate(cfg, set.items[i], plan, opts.llmReview);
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
  opts: { missedChoiceId?: string; llmReview: boolean; count: number; pivot?: string; onItem?: (w: WrittenItem) => void },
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
  const plans = await runBlueprint(cfg, slots, [fact], notes);
  const items: WrittenItem[] = [];
  const errors: string[] = [];
  await Promise.all(
    plans.map(async (plan) => {
      try {
        const w = await writeItem(cfg, plan, slotFact(plan, [fact]) ?? fact, { llmReview: opts.llmReview });
        items.push(w);
        opts.onItem?.(w);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }),
  );
  if (!items.length) throw new Error(errors[0] ?? "No items were generated.");
  return { items, errors };
}
