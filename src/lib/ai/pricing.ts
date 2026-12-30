// Built-in provider/model pricing estimates, pre-run cost forecasting, and per-provider token usage rollups.

import type { Provider } from "../types";
import type { usage } from "./economy";

export type UsageRow = ReturnType<typeof usage>[number];

export interface ModelPrice {
  /** USD per 1M input tokens */
  inputPerM: number;
  /** USD per 1M output tokens */
  outputPerM: number;
  /** USD per 1M cached input tokens (defaults to 25% of inputPerM) */
  cachedPerM?: number;
}

/**
 * Representative public API list prices (USD per 1M tokens) used for pre-run estimates
 * and per-provider cost dashboards when the user hasn't entered custom overrides.
 */
const MODEL_PRICE_PATTERNS: { match: RegExp; price: ModelPrice }[] = [
  // Google Gemini
  { match: /gemini-2\.5-pro|gemini-3.*pro/i, price: { inputPerM: 1.25, outputPerM: 10.0, cachedPerM: 0.31 } },
  { match: /gemini-2\.5-flash-lite|gemini-2\.0-flash-lite/i, price: { inputPerM: 0.1, outputPerM: 0.4, cachedPerM: 0.025 } },
  { match: /gemini-2\.5-flash|gemini-2\.0-flash|gemini-3.*flash/i, price: { inputPerM: 0.3, outputPerM: 2.5, cachedPerM: 0.075 } },
  // OpenAI
  { match: /gpt-4o-mini|gpt-4\.1-mini|gpt-5-mini/i, price: { inputPerM: 0.15, outputPerM: 0.6, cachedPerM: 0.075 } },
  { match: /gpt-4\.1-nano|gpt-5-nano/i, price: { inputPerM: 0.1, outputPerM: 0.4, cachedPerM: 0.025 } },
  { match: /gpt-4o|gpt-4\.1|gpt-5/i, price: { inputPerM: 2.5, outputPerM: 10.0, cachedPerM: 1.25 } },
  { match: /\bo3-mini|\bo4-mini/i, price: { inputPerM: 1.1, outputPerM: 4.4, cachedPerM: 0.55 } },
  // Anthropic
  { match: /claude.*opus/i, price: { inputPerM: 15.0, outputPerM: 75.0, cachedPerM: 1.5 } },
  { match: /claude.*haiku/i, price: { inputPerM: 0.8, outputPerM: 4.0, cachedPerM: 0.08 } },
  { match: /claude.*sonnet/i, price: { inputPerM: 3.0, outputPerM: 15.0, cachedPerM: 0.3 } },
  // DeepSeek
  { match: /deepseek-reasoner|deepseek-r1/i, price: { inputPerM: 0.55, outputPerM: 2.19, cachedPerM: 0.14 } },
  { match: /deepseek/i, price: { inputPerM: 0.27, outputPerM: 1.1, cachedPerM: 0.07 } },
  // Groq / Mistral / xAI
  { match: /llama-3\.3|llama-3\.1|mixtral|groq/i, price: { inputPerM: 0.59, outputPerM: 0.79 } },
  { match: /mistral-small/i, price: { inputPerM: 0.1, outputPerM: 0.3 } },
  { match: /mistral-large/i, price: { inputPerM: 2.0, outputPerM: 6.0 } },
  { match: /grok-3-mini|grok-2-mini/i, price: { inputPerM: 0.3, outputPerM: 0.5 } },
  { match: /grok/i, price: { inputPerM: 3.0, outputPerM: 15.0 } },
];

const PROVIDER_FALLBACK_PRICE: Record<Provider, ModelPrice> = {
  gemini: { inputPerM: 0.3, outputPerM: 2.5, cachedPerM: 0.075 },
  openai: { inputPerM: 2.0, outputPerM: 8.0, cachedPerM: 1.0 },
  anthropic: { inputPerM: 3.0, outputPerM: 15.0, cachedPerM: 0.3 },
  deepseek: { inputPerM: 0.27, outputPerM: 1.1, cachedPerM: 0.07 },
  openrouter: { inputPerM: 1.0, outputPerM: 4.0 },
  groq: { inputPerM: 0.59, outputPerM: 0.79 },
  mistral: { inputPerM: 1.0, outputPerM: 3.0 },
  xai: { inputPerM: 2.0, outputPerM: 10.0 },
  ollama: { inputPerM: 0, outputPerM: 0, cachedPerM: 0 },
  custom: { inputPerM: 0.5, outputPerM: 2.0 },
};

export function priceForModel(provider: Provider, model: string): ModelPrice {
  if (provider === "ollama") return { inputPerM: 0, outputPerM: 0, cachedPerM: 0 };
  for (const entry of MODEL_PRICE_PATTERNS) {
    if (entry.match.test(model)) return entry.price;
  }
  return PROVIDER_FALLBACK_PRICE[provider] ?? { inputPerM: 0.5, outputPerM: 2.0 };
}

export function computeTokenCostUsd(
  price: ModelPrice,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
): number {
  const billableInput = Math.max(0, inputTokens - cachedTokens);
  const cachedRate = price.cachedPerM ?? price.inputPerM * 0.25;
  return (billableInput * price.inputPerM + cachedTokens * cachedRate + outputTokens * price.outputPerM) / 1_000_000;
}

export interface GenerationCostEstimate {
  provider: Provider;
  model: string;
  questionCount: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedUsd: number;
  isLocalFree: boolean;
  breakdown: { label: string; inputTokens: number; outputTokens: number; usd: number }[];
}

export function estimateGenerationCost(opts: {
  provider: Provider;
  model: string;
  count: number;
  llmReview?: boolean;
  economyMode?: boolean;
  extractPages?: number;
}): GenerationCostEstimate {
  const price = priceForModel(opts.provider, opts.model);
  const n = Math.max(1, opts.count);
  const breakdown: GenerationCostEstimate["breakdown"] = [];

  if (opts.extractPages && opts.extractPages > 0) {
    const inp = opts.extractPages * 1800;
    const out = opts.extractPages * 650;
    breakdown.push({
      label: `Fact extraction (${opts.extractPages} page${opts.extractPages === 1 ? "" : "s"})`,
      inputTokens: inp,
      outputTokens: out,
      usd: computeTokenCostUsd(price, inp, out),
    });
  }

  // Question writing
  const writeIn = n * 2400;
  const writeOut = n * 900;
  breakdown.push({
    label: `Question writing (${n} item${n === 1 ? "" : "s"})`,
    inputTokens: writeIn,
    outputTokens: writeOut,
    usd: computeTokenCostUsd(price, writeIn, writeOut),
  });

  // Independent blind solver + critic review
  if (opts.llmReview || !opts.economyMode) {
    const blindIn = n * 950;
    const blindOut = n * 260;
    const criticShare = opts.llmReview ? 0.65 : 0.25;
    const criticIn = Math.round(n * criticShare * 2200);
    const criticOut = Math.round(n * criticShare * 750);
    breakdown.push({
      label: opts.llmReview ? "Blind solver + full critic" : "Blind solver + repair",
      inputTokens: blindIn + criticIn,
      outputTokens: blindOut + criticOut,
      usd: computeTokenCostUsd(price, blindIn + criticIn, blindOut + criticOut),
    });
  }

  // Background explanations (deferred if economyMode)
  if (!opts.economyMode) {
    const expIn = n * 1600;
    const expOut = n * 950;
    breakdown.push({
      label: "Explanations",
      inputTokens: expIn,
      outputTokens: expOut,
      usd: computeTokenCostUsd(price, expIn, expOut),
    });
  }

  const estimatedInputTokens = breakdown.reduce((s, b) => s + b.inputTokens, 0);
  const estimatedOutputTokens = breakdown.reduce((s, b) => s + b.outputTokens, 0);
  const estimatedUsd = breakdown.reduce((s, b) => s + b.usd, 0);

  return {
    provider: opts.provider,
    model: opts.model,
    questionCount: n,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedUsd,
    isLocalFree: opts.provider === "ollama",
    breakdown,
  };
}

export interface ProviderUsageSummary {
  provider: string;
  models: string[];
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  calls: number;
  cacheHits: number;
  estimatedUsd: number;
}

export function summarizeUsageByProvider(rows: readonly UsageRow[]): ProviderUsageSummary[] {
  const byProv = new Map<string, {
    models: Set<string>;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    calls: number;
    cacheHits: number;
    estimatedUsd: number;
  }>();

  for (const r of rows) {
    const slash = r.model.indexOf("/");
    const prov = slash > 0 ? r.model.slice(0, slash) : "custom";
    const modelName = slash > 0 ? r.model.slice(slash + 1) : r.model;
    const entry = byProv.get(prov) ?? {
      models: new Set<string>(),
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      calls: 0,
      cacheHits: 0,
      estimatedUsd: 0,
    };
    entry.models.add(modelName);
    entry.inputTokens += r.input;
    entry.outputTokens += r.output;
    entry.cachedTokens += r.cached;
    entry.calls += r.attempts;
    entry.cacheHits += r.hits;
    const price = priceForModel(prov as Provider, modelName);
    entry.estimatedUsd += computeTokenCostUsd(price, r.input, r.output, r.cached);
    byProv.set(prov, entry);
  }

  return [...byProv.entries()]
    .map(([provider, e]) => ({
      provider,
      models: [...e.models].sort(),
      inputTokens: e.inputTokens,
      outputTokens: e.outputTokens,
      cachedTokens: e.cachedTokens,
      calls: e.calls,
      cacheHits: e.cacheHits,
      estimatedUsd: e.estimatedUsd,
    }))
    .sort((a, b) => b.estimatedUsd - a.estimatedUsd || b.calls - a.calls);
}

export function formatUsd(usd: number): string {
  if (usd <= 0) return "$0.00";
  if (usd < 0.01) return `<$0.01`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
