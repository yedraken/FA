import type { BlockSettings } from "../types";
import type { DifficultyTier } from "./schemas";

export const tiers = ["foundation", "clinical", "challenge"] as const;
export const tierNames = ["Foundation", "Standard", "Challenge"];

// Largest remainders keep the preview and the writer in agreement for short blocks.
export function difficultyPlan(count: number, settings: Partial<BlockSettings>) {
  const mode = settings.reasoningMode ?? "mixed";
  const foundation = Math.max(0, Math.min(100, settings.foundationShare ?? 30));
  const challenge = Math.max(0, Math.min(100 - foundation, settings.challengeShare ?? 15));
  const weights = mode === "mixed" ? [foundation, 100 - foundation - challenge, challenge]
    : tiers.map(t => t === mode ? 100 : 0);
  const counts = weights.map(w => Math.floor(w * count / 100));
  const remainder = count - counts.reduce((a, b) => a + b, 0);
  const priority = [1, 0, 2].sort((a, b) => (weights[b] * count % 100) - (weights[a] * count % 100));
  for (const i of priority.slice(0, remainder)) counts[i]++;
  const sequence = tiers.flatMap((t, i) => Array<DifficultyTier>(counts[i]).fill(t));
  return { weights, counts, sequence };
}

/**
 * Assigns difficulty tiers to planned slots independently of knowledge depth. Plans are usually ordered
 * core-first (Big Ideas First puts every niche pearl last), so handing the tier sequence out by index would give
 * every niche question the Challenge tier. Instead each slot is ranked by its relative position inside its own
 * granularity group and the exact tier sequence is dealt in that order: every group ramps from easier to harder,
 * every group receives a proportional share of each tier, and the totals still match the preview exactly.
 */
export function assignDifficultyTiers<T extends { granularity?: string }>(
  plans: T[],
  settings: Partial<BlockSettings>,
): (T & { difficultyTier: DifficultyTier })[] {
  const { sequence } = difficultyPlan(plans.length, settings);
  const groups = new Map<string, number[]>();
  plans.forEach((p, i) => {
    const g = p.granularity ?? "any";
    const list = groups.get(g) ?? [];
    list.push(i);
    groups.set(g, list);
  });
  const order: { i: number; pos: number; group: number }[] = [];
  [...groups.values()].forEach((idxs, group) => idxs.forEach((i, k) => order.push({ i, pos: (k + 0.5) / idxs.length, group })));
  order.sort((a, b) => a.pos - b.pos || a.group - b.group);
  const tiers = new Array<DifficultyTier>(plans.length);
  order.forEach((o, rank) => (tiers[o.i] = sequence[rank]));
  return plans.map((p, i) => ({ ...p, difficultyTier: tiers[i] }));
}
