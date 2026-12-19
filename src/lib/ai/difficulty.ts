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
