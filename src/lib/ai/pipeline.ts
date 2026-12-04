// Server-side orchestration of the 4-stage pipeline. Route handlers call these; the browser drives
// the per-item fan-out so one failed item never sinks a whole block.

import type { AiConfig, ExtractedFact, ItemFormat, ItemStyle, Question } from "../types";
import { uid } from "../util/id";
import { callJson, type ImagePart } from "./providers";
import { EXTRACTOR_SYSTEM, extractorPrompt } from "./prompts/extractor";
import { BLUEPRINT_SYSTEM, ITEM_WRITER_SYSTEM, blueprintPrompt, itemWriterPrompt } from "./prompts/itemWriter";
import { CRITIC_SYSTEM, criticPrompt } from "./prompts/critic";
import { checkItem, sortAndRelabel, type DraftItem } from "./quality";
import {
  normalizeBlueprint,
  normalizeDraftItem,
  normalizeExtraction,
  type BlueprintPlan,
  type BlueprintSlot,
  type ExtractionResult,
} from "./schemas";

export async function runExtraction(
  cfg: AiConfig,
  input: { text: string; images: ImagePart[]; chunkLabel?: string },
): Promise<ExtractionResult> {
  const raw = await callJson<unknown>(cfg, {
    system: EXTRACTOR_SYSTEM,
    prompt: extractorPrompt(input.text, input.images.length, input.chunkLabel),
    images: input.images,
    maxTokens: 16000,
  });
  return normalizeExtraction(raw);
}

const BLUEPRINT_BATCH = 8;

export async function runBlueprint(
  cfg: AiConfig,
  slots: BlueprintSlot[],
  facts: ExtractedFact[],
  notes?: string,
): Promise<BlueprintPlan[]> {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const batches: BlueprintSlot[][] = [];
  for (let i = 0; i < slots.length; i += BLUEPRINT_BATCH) batches.push(slots.slice(i, i + BLUEPRINT_BATCH));
  const results = await Promise.all(
    batches.map(async (batch) => {
      const raw = await callJson<unknown>(cfg, {
        system: BLUEPRINT_SYSTEM,
        prompt: blueprintPrompt(batch, byId, notes),
        maxTokens: 12000,
      });
      return normalizeBlueprint(raw, batch);
    }),
  );
  return results.flat();
}

export interface WrittenItem {
  question: Omit<Question, "blockId">;
  repaired: boolean;
}

function finalize(
  draft: DraftItem,
  plan: Pick<BlueprintPlan, "style" | "format" | "granularity">,
  fact: ExtractedFact,
  flags: string[],
): Omit<Question, "blockId"> {
  const sorted = sortAndRelabel(draft, plan.format);
  return {
    id: uid("q"),
    createdAt: Date.now(),
    style: plan.style as ItemStyle,
    format: plan.format as ItemFormat,
    granularity: plan.granularity,
    system: fact.system,
    yieldTag: fact.yieldTag,
    stem: sorted.stem,
    ...(sorted.ehrTabs ? { ehrTabs: sorted.ehrTabs } : {}),
    ...(sorted.arrowHeaders?.length ? { arrowHeaders: sorted.arrowHeaders } : {}),
    leadIn: sorted.leadIn,
    choices: sorted.choices,
    correctChoiceId: sorted.correctChoiceId,
    explanation: { ...sorted.explanation, faFactTag: sorted.explanation.faFactTag || fact.title },
    sourceFact: { title: fact.title, fact: fact.fact },
    qualityFlags: flags,
  };
}

/** Stage 3 + 4: write, check, (review/repair), sort & relabel. */
export async function writeItem(
  cfg: AiConfig,
  plan: BlueprintPlan,
  fact: ExtractedFact,
  opts: { llmReview: boolean },
): Promise<WrittenItem> {
  const raw = await callJson<unknown>(cfg, {
    system: ITEM_WRITER_SYSTEM,
    prompt: itemWriterPrompt(plan, fact),
    maxTokens: 8000,
  });
  let draft = normalizeDraftItem(raw, plan.format);
  const checkOpts = { format: plan.format, style: plan.style, forbidden: plan.forbiddenBuzzwords };
  let report = checkItem(draft, checkOpts);
  let repaired = false;

  if (report.hard.length || opts.llmReview) {
    try {
      const reviewed = await callJson<{ verdict?: string; problems?: unknown; item?: unknown }>(cfg, {
        system: CRITIC_SYSTEM,
        prompt: criticPrompt(draft, report.hard, plan.format, plan.style),
        maxTokens: 9000,
      });
      if (reviewed.item) {
        const candidate = normalizeDraftItem(reviewed.item, plan.format);
        const candidateReport = checkItem(candidate, checkOpts);
        // Keep the repair only if it did not make things worse.
        if (candidateReport.hard.length <= report.hard.length) {
          repaired = reviewed.verdict !== "pass";
          draft = candidate;
          report = candidateReport;
        }
      }
    } catch {
      // Critic failure is non-fatal: keep the draft and surface its flags.
    }
  }

  const flags = [...report.hard.map((h) => `⚠ ${h}`), ...report.soft];
  return { question: finalize(draft, plan, fact, flags), repaired };
}

/** "Test me again" / "Generate similar": N fresh items on the same First Aid fact, each from a different angle. */
export async function runSimilar(
  cfg: AiConfig,
  q: Question,
  opts: { missedChoiceId?: string; llmReview: boolean; count: number; onItem?: (w: WrittenItem) => void },
): Promise<{ items: WrittenItem[]; errors: string[] }> {
  const count = Math.max(1, Math.min(10, Math.round(opts.count)));
  const fact: ExtractedFact = {
    id: uid("fact"),
    kind: q.granularity,
    title: q.sourceFact.title,
    fact: q.sourceFact.fact,
    yieldTag: q.yieldTag,
    system: q.system,
    selected: true,
    starred: true,
  };
  const baseFormat: ItemFormat = q.format === "ehr" ? "vignette" : q.format;
  const altFormats: ItemFormat[] = [baseFormat, "vignette", "experimental", baseFormat === "arrow" ? "arrow" : "vignette"];
  const slots: BlueprintSlot[] = Array.from({ length: count }, (_, i) => ({
    slot: i + 1,
    factId: fact.id,
    style: count > 1 && i % 2 === 1 ? (q.style === "uworld" ? "free120" : "uworld") : q.style,
    format: altFormats[i % altFormats.length],
    granularity: q.granularity,
  }));
  const missed = q.choices.find((c) => c.id === opts.missedChoiceId);
  const correct = q.choices.find((c) => c.id === q.correctChoiceId);
  const notes = [
    "These are follow-up items on a concept the student just practised. Test the SAME First Aid fact from DIFFERENT clinical angles:",
    "vary the patient (age/sex/setting), the presentation or stage of disease, and the lead-in target",
    "(e.g. mechanism → adverse effect → treatment → embryologic origin → lab pattern). Every slot must differ from every other slot and from the original.",
    `Original stem (do NOT reuse it): ${(q.stem || q.ehrTabs?.map((t) => t.text ?? "").join(" ") || "").slice(0, 600)}`,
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
        const w = await writeItem(cfg, plan, fact, { llmReview: opts.llmReview });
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
