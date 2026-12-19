import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedEmbeddings, cosine, embedTexts, embeddingConfig, embeddingRerank, type EmbeddingConfig } from "../src/lib/media/embeddings";
import type { AiSettings } from "../src/lib/ai/client";
import type { RequestBody } from "./helpers/requestBody";

const settings = (over: Partial<AiSettings>): AiSettings => ({ provider: "anthropic", models: {} as AiSettings["models"], keys: {}, baseUrls: {}, ...over });

test("embedding provider follows the main provider, then any saved key that can embed", () => {
  assert.equal(embeddingConfig(settings({ provider: "anthropic", keys: { anthropic: "k" } })), null);
  assert.equal(embeddingConfig(settings({ provider: "anthropic", keys: { anthropic: "k", openai: "o" } }))?.provider, "openai");
  assert.equal(embeddingConfig(settings({ provider: "mistral", keys: { openai: "o", mistral: "m" } }))?.provider, "mistral");
  const g = embeddingConfig(settings({ provider: "gemini", keys: { gemini: "g" }, baseUrls: { gemini: "https://proxy.example/v1beta/" } }))!;
  assert.equal(g.model, "gemini-embedding-001");
  assert.equal(g.baseUrl, "https://proxy.example/v1beta");
});

test("requests match each provider's wire format and vectors are truncated and normalised", async () => {
  const calls: { url: string; headers: Record<string, string>; body: RequestBody }[] = [];
  const post = async (url: string, headers: Record<string, string>, body: unknown) => {
    const sent = body as RequestBody;
    calls.push({ url, headers, body: sent });
    const n = (url.includes("batchEmbedContents") ? sent.requests : sent.input)?.length ?? 0;
    const vec = (i: number) => Array.from({ length: 512 }, (_, k) => (k === i ? 3 : k === i + 1 ? 4 : 0));
    const text = url.includes("batchEmbedContents")
      ? JSON.stringify({ embeddings: Array.from({ length: n }, (_, i) => ({ values: vec(i) })) })
      : JSON.stringify({ data: Array.from({ length: n }, (_, i) => ({ index: n - 1 - i, embedding: vec(n - 1 - i) })) });
    return { status: 200, text };
  };
  const gemini: EmbeddingConfig = { provider: "gemini", model: "gemini-embedding-001", apiKey: "g", baseUrl: "https://generativelanguage.googleapis.com/v1beta", dims: 256 };
  const [a, b] = await embedTexts(gemini, ["alpha", "beta"], undefined, post);
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents");
  assert.equal(calls[0].headers["x-goog-api-key"], "g");
  assert.deepEqual(calls[0].body.requests?.[1], { model: "models/gemini-embedding-001", content: { parts: [{ text: "beta" }] } });
  assert.equal(a.length, 256);
  assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-3);
  assert.deepEqual([a[0], a[1]], [0.6, 0.8]);
  assert.deepEqual([b[1], b[2]], [0.6, 0.8]);

  const openai: EmbeddingConfig = { provider: "openai", model: "text-embedding-3-small", apiKey: "o", baseUrl: "https://api.openai.com/v1", dims: 256 };
  const out = await embedTexts(openai, ["x", "y", "z"], undefined, post);
  assert.equal(calls[1].url, "https://api.openai.com/v1/embeddings");
  assert.equal(calls[1].headers.authorization, "Bearer o");
  assert.equal(calls[1].body.dimensions, 256);
  assert.deepEqual([out[2][2], out[2][3]], [0.6, 0.8], "replies are put back in input order");

  const mistral: EmbeddingConfig = { provider: "mistral", model: "mistral-embed", apiKey: "m", baseUrl: "https://api.mistral.ai/v1" };
  const [m] = await embedTexts(mistral, ["q"], undefined, post);
  assert.equal(calls[2].body.dimensions, undefined, "Mistral vectors are used whole");
  assert.equal(m.length, 512);

  await assert.rejects(embedTexts(openai, ["x"], undefined, async () => ({ status: 401, text: "{}" })), /401/);
});

test("embeddings are cached per text, so only new figures are sent", async () => {
  let sent: string[] = [];
  const post = async (_url: string, _h: Record<string, string>, body: unknown) => {
    const input = (body as { input: string[] }).input;
    sent.push(...input);
    return { status: 200, text: JSON.stringify({ data: input.map((t, index) => ({ index, embedding: [t.length, 1, 0] })) }) };
  };
  const cfg: EmbeddingConfig = { provider: "openai", model: "text-embedding-3-small", apiKey: "o", baseUrl: "https://api.openai.com/v1", dims: 256 };
  const first = await cachedEmbeddings(cfg, ["cache test one", "cache test two"], undefined, post);
  assert.deepEqual(sent, ["cache test one", "cache test two"]);
  sent = [];
  const again = await cachedEmbeddings(cfg, ["cache test two", "cache test three!"], undefined, post);
  assert.deepEqual(sent, ["cache test three!"]);
  assert.deepEqual(again[0], first[1]);
});

test("re-ranking blends similarity with the lexical order", async () => {
  // The query is closest to the third candidate; it should move to the front, but a strong lexical lead counts.
  const vectors: Record<string, number[]> = {
    query: [1, 0, 0],
    "lexical favourite": [0.2, 1, 0],
    "loosely related": [0, 1, 0.2],
    "semantic match": [1, 0.05, 0],
  };
  const post = async (_url: string, _h: Record<string, string>, body: unknown) => {
    const input = (body as { input: string[] }).input;
    return { status: 200, text: JSON.stringify({ data: input.map((t, index) => ({ index, embedding: vectors[t] })) }) };
  };
  const cfg: EmbeddingConfig = { provider: "openai", model: "rerank-test", apiKey: "o", baseUrl: "https://api.openai.com/v1" };
  const ranked = await embeddingRerank("query", ["lexical favourite", "loosely related", "semantic match"], (t) => t, { cfg, post });
  assert.deepEqual(ranked, ["semantic match", "lexical favourite", "loosely related"]);
  assert.ok(cosine([1, 0], [1, 0]) > 0.99 && Math.abs(cosine([1, 0], [0, 1])) < 1e-9);
  assert.deepEqual(await embeddingRerank("query", ["only one"], (t) => t, { cfg, post }), ["only one"]);
});
