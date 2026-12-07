// 1-Click "Drill My Mistakes" Loop: turns missed questions from a Score Report or Stats page
// into a fresh, non-repetitive Tutor remediation block targeting the exact missed concepts & traps.

import { saveBlockWithQuestions } from "../db/qbankDb";
import { examOf, type Block, type Exam, type Question } from "../types";
import { mapLimit } from "../util/async";
import { uid } from "../util/id";
import { activeAiConfig, hasKey, loadAiSettings } from "./client";
import { generateMsraCpsSet } from "./msraService";
import { aiParallelism } from "./providers";
import { similar } from "./service";

export interface MissedSeed {
  q: Question;
  missedChoiceId?: string;
}

/**
 * Generates fresh variant questions targeting a list of missed questions (up to `count` items),
 * saves them as a `remediation` Tutor block, and returns the created Block ready to launch in `/exam/`.
 */
export async function drillMissedQuestions(
  seeds: MissedSeed[],
  opts?: {
    count?: number;
    title?: string;
    onStatus?: (msg: string) => void;
    signal?: AbortSignal;
  },
): Promise<{ block: Block; questions: Question[] }> {
  if (!seeds.length) throw new Error("No missed questions to drill.");
  if (!hasKey(loadAiSettings())) {
    throw new Error("Add an AI API key in Settings first to generate fresh variant questions.");
  }

  const targetCount = Math.max(1, Math.min(8, opts?.count ?? Math.min(5, seeds.length)));
  // Deduplicate by topic/title first so we cover distinct weak concepts
  const uniqueSeeds: MissedSeed[] = [];
  const seen = new Set<string>();
  for (const s of seeds) {
    const k = (s.q.sourceFact?.title || s.q.id).toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      uniqueSeeds.push(s);
    }
    if (uniqueSeeds.length >= targetCount) break;
  }
  // If fewer unique topics than targetCount, pad from remaining seeds
  for (const s of seeds) {
    if (uniqueSeeds.length >= targetCount) break;
    if (!uniqueSeeds.includes(s)) uniqueSeeds.push(s);
  }

  const primaryExam: Exam = examOf(uniqueSeeds[0].q);
  const blockId = uid("blk");
  const title = opts?.title || `Mistake Drill · ${uniqueSeeds.length} Fresh Variant${uniqueSeeds.length === 1 ? "" : "s"}`;

  let freshQuestions: Question[] = [];

  if (primaryExam === "msra_cps") {
    opts?.onStatus?.(`Writing ${uniqueSeeds.length} fresh MSRA CPS variant items from your missed concepts…`);
    const notes = uniqueSeeds
      .map((s, idx) => {
        const picked = s.missedChoiceId ? s.q.choices.find((c) => c.id === s.missedChoiceId)?.text : undefined;
        const right = s.q.choices.find((c) => c.id === s.q.correctChoiceId)?.text;
        return [
          `Missed #${idx + 1}: ${s.q.msra?.header || s.q.sourceFact.title} (${s.q.msra?.topicArea || s.q.system} · ${s.q.msra?.domain || "Clinical"})`,
          `Objective: ${s.q.explanation.educationalObjective}`,
          right ? `Correct answer was: ${right}` : "",
          picked ? `Student wrongly picked: ${picked} — test a fresh vignette contrasting this exact discriminator!` : "",
          s.q.msra?.ukGuidelineRef ? `Guideline: ${s.q.msra.ukGuidelineRef}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n");

    const topics = Array.from(
      new Set(uniqueSeeds.map((s) => s.q.msra?.topicArea).filter((x): x is NonNullable<typeof x> => !!x)),
    );
    freshQuestions = await generateMsraCpsSet(
      {
        sbaCount: uniqueSeeds.length,
        emqSetCount: 0,
        emqCasesPerSet: 2,
        topicAreas: topics,
        domains: [],
        difficulty: "band4",
        sourceNotes: notes,
      },
      {
        blockId,
        criticPass: true,
        onProgress: (m) => opts?.onStatus?.(m),
        signal: opts?.signal,
      },
    );
  } else {
    const cfg = activeAiConfig();
    const concurrency = Math.max(1, Math.min(3, aiParallelism(cfg.provider)));
    let done = 0;
    opts?.onStatus?.(`Generating ${uniqueSeeds.length} fresh variant question${uniqueSeeds.length === 1 ? "" : "s"} (0/${uniqueSeeds.length})…`);
    const batches = await mapLimit(uniqueSeeds, concurrency, async (seed) => {
      const { items } = await similar(seed.q, {
        missedChoiceId: seed.missedChoiceId,
        llmReview: false,
        count: 1,
        signal: opts?.signal,
      });
      done++;
      opts?.onStatus?.(`Generated ${done}/${uniqueSeeds.length} fresh mistake-drill variants…`);
      return items.flatMap((w) => w.questions);
    });
    freshQuestions = batches.flat().map((q) => ({ ...q, blockId }));
  }

  if (!freshQuestions.length) {
    throw new Error("Could not generate fresh drill questions. Please try again.");
  }

  const block: Block = {
    id: blockId,
    title,
    createdAt: Date.now(),
    questionIds: freshQuestions.map((q) => q.id),
    kind: "remediation",
    exam: primaryExam,
    settings: {
      count: freshQuestions.length,
      uworldPercent: 80,
      nichePercent: 50,
      formats: primaryExam === "msra_cps" ? ["msra_sba"] : ["vignette"],
      mode: "tutor",
      llmReview: false,
      exam: primaryExam,
    },
  };

  await saveBlockWithQuestions(block, freshQuestions);
  return { block, questions: freshQuestions };
}
