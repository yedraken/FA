// Optional embedding re-rank for Reservoir figure matching. The lexical ranker (with the concept lexicon) picks a
// shortlist; when the learner turns this on and has a Gemini, OpenAI or Mistral key, the shortlist is re-ordered by
// cosine similarity between the question's concept and each figure's text. Embeddings are cached per text in the
// disposable cache database, so each figure is embedded once per model.

import { loadAiSettings, type AiSettings } from "../ai/client";
import { postJson, type HttpResult } from "../ai/transport";
import { cacheGet, cacheSet, hashKey } from "../db/cacheDb";

export type EmbeddingProvider = "gemini" | "openai" | "mistral";

export interface EmbeddingConfig {
  provider: EmbeddingProvider;
  model: string;
  apiKey: string;
  baseUrl: string;
  /** Stored dimensions (Gemini and OpenAI vectors are truncated and renormalised: both are Matryoshka-trained) */
  dims?: number;
}

const DEFAULT_BASE: Record<EmbeddingProvider, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openai: "https://api.openai.com/v1",
  mistral: "https://api.mistral.ai/v1",
};

const MODEL: Record<EmbeddingProvider, { model: string; dims?: number }> = {
  gemini: { model: "gemini-embedding-001", dims: 256 },
  openai: { model: "text-embedding-3-small", dims: 256 },
  mistral: { model: "mistral-embed" },
};

const SETTING = "mqb:embedding-rerank";

function store(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function getEmbeddingRerank(): boolean {
  return store()?.getItem(SETTING) === "1";
}

export function setEmbeddingRerank(on: boolean): void {
  store()?.setItem(SETTING, on ? "1" : "0");
}

/** The provider to embed with: the main provider when it can, otherwise any provider with a saved key that can. */
export function embeddingConfig(s: AiSettings = loadAiSettings()): EmbeddingConfig | null {
  const order: EmbeddingProvider[] = ["gemini", "openai", "mistral"];
  const main = order.find((p) => p === s.provider);
  for (const p of main ? [main, ...order.filter((x) => x !== main)] : order) {
    const key = s.keys[p];
    if (!key) continue;
    return { provider: p, model: MODEL[p].model, dims: MODEL[p].dims, apiKey: key, baseUrl: (s.baseUrls[p] || DEFAULT_BASE[p]).replace(/\/+$/, "") };
  }
  return null;
}

export function embeddingLabel(cfg: EmbeddingConfig): string {
  return `${cfg.provider === "gemini" ? "Gemini" : cfg.provider === "openai" ? "OpenAI" : "Mistral"} ${cfg.model}`;
}

function normalise(v: number[], dims?: number): number[] {
  const cut = dims && v.length > dims ? v.slice(0, dims) : v;
  let sq = 0;
  for (const x of cut) sq += x * x;
  const len = Math.sqrt(sq) || 1;
  return cut.map((x) => Math.round((x / len) * 1e5) / 1e5);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

type Post = (url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal, timeoutMs?: number) => Promise<HttpResult>;

/** Embeds texts in batches with one provider call per batch. */
export async function embedTexts(cfg: EmbeddingConfig, texts: string[], signal?: AbortSignal, post: Post = postJson): Promise<number[][]> {
  const out: number[][] = [];
  const batch = cfg.provider === "gemini" ? 100 : 64;
  for (let i = 0; i < texts.length; i += batch) {
    const chunk = texts.slice(i, i + batch).map((t) => t.slice(0, 2000));
    let vectors: number[][];
    if (cfg.provider === "gemini") {
      const r = await post(
        `${cfg.baseUrl}/models/${cfg.model}:batchEmbedContents`,
        { "x-goog-api-key": cfg.apiKey },
        { requests: chunk.map((text) => ({ model: `models/${cfg.model}`, content: { parts: [{ text }] } })) },
        signal,
        60_000,
      );
      if (r.status >= 400) throw new Error(`Embedding request failed (${r.status})`);
      vectors = ((JSON.parse(r.text) as { embeddings?: { values?: number[] }[] }).embeddings ?? []).map((e) => e.values ?? []);
    } else {
      const r = await post(
        `${cfg.baseUrl}/embeddings`,
        { authorization: `Bearer ${cfg.apiKey}` },
        { model: cfg.model, input: chunk, ...(cfg.provider === "openai" && cfg.dims ? { dimensions: cfg.dims } : {}) },
        signal,
        60_000,
      );
      if (r.status >= 400) throw new Error(`Embedding request failed (${r.status})`);
      const data = (JSON.parse(r.text) as { data?: { embedding?: number[]; index?: number }[] }).data ?? [];
      vectors = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding ?? []);
    }
    if (vectors.length !== chunk.length || vectors.some((v) => !v.length)) throw new Error("Embedding reply was incomplete");
    out.push(...vectors.map((v) => normalise(v, cfg.dims)));
  }
  return out;
}

/** Embeddings for texts, from the cache where possible; only the misses are sent, in one batch. */
export async function cachedEmbeddings(cfg: EmbeddingConfig, texts: string[], signal?: AbortSignal, post: Post = postJson): Promise<number[][]> {
  const keys = texts.map((t) => `emb:${cfg.provider}:${cfg.model}:${cfg.dims ?? "full"}:${hashKey(t)}`);
  const found = await Promise.all(keys.map((k) => cacheGet<number[]>(k).catch(() => undefined)));
  const missing = texts.map((t, i) => (found[i] ? -1 : i)).filter((i) => i >= 0);
  if (missing.length) {
    const fresh = await embedTexts(cfg, missing.map((i) => texts[i]), signal, post);
    missing.forEach((idx, k) => {
      found[idx] = fresh[k];
      void cacheSet(keys[idx], fresh[k]).catch(() => undefined);
    });
  }
  return found as number[][];
}

/**
 * Re-orders a lexically ranked shortlist by semantic similarity to the query. The lexical order still counts
 * (40%), so a figure the lexicon is sure about isn't pushed out by a merely similar-sounding one.
 */
export async function embeddingRerank<T>(
  query: string,
  candidates: T[],
  textOf: (c: T) => string,
  opts: { cfg: EmbeddingConfig; signal?: AbortSignal; post?: Post; lexicalWeight?: number },
): Promise<T[]> {
  if (candidates.length < 2 || !query.trim()) return candidates;
  const vecs = await cachedEmbeddings(opts.cfg, [query, ...candidates.map(textOf)], opts.signal, opts.post);
  const [q, ...rest] = vecs;
  const sims = rest.map((v) => cosine(q, v));
  const lo = Math.min(...sims);
  const hi = Math.max(...sims);
  const w = opts.lexicalWeight ?? 0.4;
  const n = candidates.length;
  return candidates
    .map((c, i) => ({ c, score: w * (1 - i / n) + (1 - w) * (hi > lo ? (sims[i] - lo) / (hi - lo) : 0.5) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.c);
}
