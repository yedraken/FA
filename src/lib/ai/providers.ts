// Bring-your-own-key provider layer. Three wire formats cover every provider:
// Gemini, Anthropic Messages, and OpenAI-compatible Chat Completions (OpenAI, DeepSeek, OpenRouter,
// Groq, Mistral, xAI, Ollama, or any custom OpenAI-compatible endpoint).

import type { AiConfig, Provider } from "../types";
import { postJson } from "./transport";

export interface ProviderSpec {
  id: Provider;
  label: string;
  api: "gemini" | "anthropic" | "openai";
  baseUrl: string;
  keyRequired: boolean;
  keyHint: string;
  models: string[];
  /** Reads images (screenshots / Vision-mode PDF pages) */
  vision: boolean;
  /** Supports response_format: json_object (OpenAI-compatible only) */
  jsonMode: boolean;
  tokenParam: "max_tokens" | "max_completion_tokens";
  /** Upper bound we ask for in one call */
  maxOutput: number;
  /** How many requests may run at the same time before the API starts refusing (rate / concurrency limits) */
  maxParallel?: number;
  baseUrlEditable?: boolean;
  note?: string;
}

export function effectiveMaxOutput(spec: ProviderSpec, model: string): number {
  if (spec.id === "deepseek" && /reasoner/i.test(model)) return 32768;
  return spec.maxOutput;
}

export const PROVIDERS: Record<Provider, ProviderSpec> = {
  gemini: {
    id: "gemini",
    maxParallel: 3,
    label: "Google Gemini",
    api: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyRequired: true,
    keyHint: "aistudio.google.com → Get API key",
    models: ["gemini-3.5-flash", "gemini-3.1-pro-preview", "gemini-3-flash-preview", "gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.1-flash-lite"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 65536,
  },
  openai: {
    id: "openai",
    maxParallel: 3,
    label: "OpenAI",
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    keyRequired: true,
    keyHint: "platform.openai.com → API keys",
    models: ["gpt-5.5", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5", "gpt-5-mini"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_completion_tokens",
    maxOutput: 65536,
  },
  anthropic: {
    id: "anthropic",
    maxParallel: 2,
    label: "Anthropic Claude",
    api: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    keyRequired: true,
    keyHint: "console.anthropic.com → API keys",
    models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-sonnet-4-5"],
    vision: true,
    jsonMode: false,
    tokenParam: "max_tokens",
    maxOutput: 64000,
  },
  deepseek: {
    id: "deepseek",
    maxParallel: 1,
    label: "DeepSeek",
    api: "openai",
    baseUrl: "https://api.deepseek.com",
    keyRequired: true,
    keyHint: "platform.deepseek.com → API keys",
    models: ["deepseek-flash", "deepseek-chat", "deepseek-reasoner"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 8192,
  },
  openrouter: {
    id: "openrouter",
    maxParallel: 2,
    label: "OpenRouter",
    api: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    keyRequired: true,
    keyHint: "openrouter.ai → Keys (one key, hundreds of models)",
    models: ["google/gemini-2.5-pro", "anthropic/claude-sonnet-4.5", "openai/gpt-5", "deepseek/deepseek-chat", "meta-llama/llama-3.3-70b-instruct"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 32000,
    note: "Use the exact model id from openrouter.ai/models. Vision depends on the model.",
  },
  groq: {
    id: "groq",
    maxParallel: 1,
    label: "Groq",
    api: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    keyRequired: true,
    keyHint: "console.groq.com → API keys",
    models: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "moonshotai/kimi-k2-instruct"],
    vision: false,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 8192,
  },
  mistral: {
    id: "mistral",
    maxParallel: 1,
    label: "Mistral",
    api: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    keyRequired: true,
    keyHint: "console.mistral.ai → API keys",
    models: ["mistral-large-latest", "mistral-medium-latest", "pixtral-large-latest"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 16000,
  },
  xai: {
    id: "xai",
    maxParallel: 2,
    label: "xAI Grok",
    api: "openai",
    baseUrl: "https://api.x.ai/v1",
    keyRequired: true,
    keyHint: "console.x.ai → API keys",
    models: ["grok-4", "grok-3-mini"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 16000,
  },
  ollama: {
    id: "ollama",
    maxParallel: 1,
    label: "Ollama (local)",
    api: "openai",
    baseUrl: "http://localhost:11434/v1",
    keyRequired: false,
    keyHint: "No key needed — run `ollama serve` on this computer (or set the URL of another machine)",
    models: ["qwen3", "llama3.3", "gemma3"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 8192,
    baseUrlEditable: true,
  },
  custom: {
    id: "custom",
    maxParallel: 1,
    label: "Custom (OpenAI-compatible)",
    api: "openai",
    baseUrl: "",
    keyRequired: false,
    keyHint: "Any endpoint that speaks the OpenAI Chat Completions API (LM Studio, Together, Fireworks, Azure-compatible proxies…)",
    models: [],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 8192,
    baseUrlEditable: true,
  },
};

export const PROVIDER_ORDER: Provider[] = ["gemini", "openai", "anthropic", "deepseek", "openrouter", "groq", "mistral", "xai", "ollama", "custom"];
export const PROVIDER_LABELS = Object.fromEntries(PROVIDER_ORDER.map((p) => [p, PROVIDERS[p].label])) as Record<Provider, string>;
export const DEFAULT_MODELS = Object.fromEntries(PROVIDER_ORDER.map((p) => [p, PROVIDERS[p].models[0] ?? ""])) as Record<Provider, string>;

export interface ImagePart {
  mimeType: string;
  base64: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

import {meter,reuse} from "./economy";
export interface CallOptions {
  measure?: ReturnType<typeof meter>;
  system: string;
  /** Final user message (ignored when `messages` is given) */
  prompt: string;
  /** Full multi-turn conversation; the last message must be from the user */
  messages?: ChatMessage[];
  /** Attached to the first user message */
  images?: ImagePart[];
  maxTokens?: number;
  json?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  thinkingBudget?: number;
  reasoningEffort?: "low" | "medium" | "high";
  retryDelayMs?: number;
  /** Retries after "busy"/429 inside this call (default 3). Batch schedulers pass 0 and slow the whole pool down instead. */
  busyRetries?: number;
  onStatus?: (msg: string) => void;
  /**
   * Copy-exactly mode for transcription: temperature 0 where the model accepts it, thinking as low as the model allows.
   * Reasoning models that reject temperature (GPT-5 / o-series) just run without it.
   */
  literal?: boolean;
  /** Short name for logs, e.g. "import:ocr p.3" */
  label?: string;
  /**
   * Send images to `cfg` itself instead of the Image reader. For callers that already chose a vision-capable model on
   * purpose (e.g. diagram copying, where a stronger main model beats a cheap bulk-OCR reader).
   */
  keepModel?: boolean;
}

/** One finished AI call, for the import log / diagnostics. */
export interface CallRecord {
  label: string;
  provider: Provider;
  model: string;
  images: number;
  promptChars: number;
  outputChars: number;
  ms: number;
  ok: boolean;
  error?: string;
  literal: boolean;
  /** true when the call was sent to the Image reader instead of the model it was made with */
  routed: boolean;
}
const callObservers = new Set<(r: CallRecord) => void>();
const busyObservers = new Set<(e: { provider: Provider; label: string }) => void>();
/** Told whenever a provider answers "busy / rate limited" (before the call retries). Returns an unsubscribe function. */
export function addBusyObserver(fn: (e: { provider: Provider; label: string }) => void): () => void {
  busyObservers.add(fn);
  return () => busyObservers.delete(fn);
}
/** Watch every AI call (returns an unsubscribe function). */
export function addCallObserver(fn: (r: CallRecord) => void): () => void {
  callObservers.add(fn);
  return () => callObservers.delete(fn);
}

/**
 * DeepSeek thinking for one call: off for copy/format work (literal, or thinking budget 0), "low" for reasoning work
 * (writing, checking, extracting), "high" only when asked for. deepseek-reasoner always thinks.
 */
export function deepseekThinking(model: string, o: Pick<CallOptions, "literal" | "thinkingBudget" | "reasoningEffort">): { enabled: boolean; effort?: "low" | "high" } {
  if (/reasoner|r1/i.test(model)) return { enabled: true, effort: o.reasoningEffort === "high" ? "high" : "low" };
  if (o.literal || o.thinkingBudget === 0) return { enabled: false };
  if (!o.reasoningEffort && o.thinkingBudget == null) return { enabled: false };
  return { enabled: true, effort: o.reasoningEffort === "high" ? "high" : "low" };
}

/** Models that refuse a temperature other than the default. */
function rejectsTemperature(cfg: AiConfig): boolean {
  if (cfg.provider === "openai" && /^(gpt-5|o\d)/i.test(cfg.model)) return true;
  if (cfg.provider === "openrouter" && /openai\/(gpt-5|o\d)/i.test(cfg.model)) return true;
  // Google advises keeping Gemini 3 at its default temperature (lower values can make it loop).
  if (/gemini-3/i.test(cfg.model)) return true;
  if (/reasoner|deepseek-r1/i.test(cfg.model)) return true;
  return false;
}

export type ProviderErrorCode = "output_limit" | "timeout" | "rate_limit" | "network" | "parse" | "http";

export class ProviderError extends Error {
  status: number;
  code: ProviderErrorCode;
  constructor(message: string, status = 502, code: ProviderErrorCode = "http") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function errorMessage(text: string, status: number): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof j.error === "string") return j.error;
    return j.error?.message ?? j.message ?? text.slice(0, 400);
  } catch {
    return text.slice(0, 400) || `HTTP ${status}`;
  }
}

function conversation(o: CallOptions): ChatMessage[] {
  const msgs = o.messages?.length ? o.messages : [{ role: "user" as const, content: o.prompt }];
  if (msgs[msgs.length - 1].role !== "user") throw new ProviderError("Conversation must end with a user message.", 400, "http");
  return msgs;
}

function firstUserIndex(msgs: ChatMessage[]): number {
  return msgs.findIndex((m) => m.role === "user");
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const e = new Error("Aborted");
      e.name = "AbortError";
      return reject(e);
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const e = new Error("Aborted");
      e.name = "AbortError";
      reject(e);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function send(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  label: string,
  signal?: AbortSignal,
  timeoutMs = 120_000,
  measure?: CallOptions["measure"],
): Promise<unknown> {
  let r: { status: number; text: string };
  try {
    r = await postJson(url, headers, body, signal, timeoutMs);
  } catch (e) {
    measure?.();
    if ((e as Error).name === "AbortError") throw e;
    if ((e as Error).name === "TimeoutError" || /timed out/i.test((e as Error).message)) {
      throw new ProviderError((e as Error).message, 504, "timeout");
    }
    throw new ProviderError((e as Error).message, 503, "network");
  }
  if (r.status < 200 || r.status >= 300) {
    measure?.();
    const hint = r.status === 401 || r.status === 403 ? " — check the API key in Settings." : r.status === 404 ? " — check the model id." : r.status === 429 ? " — rate limited; wait a moment or lower concurrency." : "";
    const code: ProviderErrorCode = r.status === 429 ? "rate_limit" : "http";
    throw new ProviderError(`${label} ${r.status}: ${errorMessage(r.text, r.status)}${hint}`, r.status, code);
  }
  try {
    const data=JSON.parse(r.text); measure?.(data); return data;
  } catch {
    throw new ProviderError(`${label} returned a non-JSON response.`, 502, "parse");
  }
}

async function callAnthropic(cfg: AiConfig, spec: ProviderSpec, o: CallOptions): Promise<string> {
  const msgs = conversation(o);
  const fi = firstUserIndex(msgs);
  const messages = msgs.map((m, i) => {
    if (i !== fi || !o.images?.length) return { role: m.role, content: m.content };
    return {
      role: m.role,
      content: [
        ...o.images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mimeType, data: img.base64 } })),
        { type: "text", text: m.content },
      ],
    };
  });
  const maxCap = effectiveMaxOutput(spec, cfg.model);
  const data = (await send(
    `${cfg.baseUrl || spec.baseUrl}/messages`,
    { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    {
      model: cfg.model,
      max_tokens: Math.min(o.maxTokens ?? 16000, maxCap),
      // Long, repeated system prompts (the NBME rules sent with every question) are cached by Anthropic: later calls
      // read them at a fraction of the cost and latency. Short prompts are below the cache minimum, so sent plain.
      system: o.system.length > 4000 ? [{ type: "text", text: o.system, cache_control: { type: "ephemeral" } }] : o.system,
      messages,
      ...(o.literal && !rejectsTemperature(cfg) ? { temperature: 0 } : {}),
    },
    "Anthropic",
    o.signal,
    o.timeoutMs, o.measure,
  )) as { content?: { type: string; text?: string }[]; stop_reason?: string };
  if (data.stop_reason === "max_tokens") throw new ProviderError("The response hit the model's output token limit.", 502, "output_limit");
  return (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
}

async function callOpenAICompatible(cfg: AiConfig, spec: ProviderSpec, o: CallOptions): Promise<string> {
  const base = (cfg.baseUrl || spec.baseUrl).replace(/\/+$/, "");
  if (!base) throw new ProviderError("Set the endpoint URL for the custom provider in Settings.", 400, "http");
  const msgs = conversation(o);
  const fi = firstUserIndex(msgs);
  const messages: unknown[] = [{ role: "system", content: o.system }];
  msgs.forEach((m, i) => {
    if (i === fi && o.images?.length) {
      messages.push({
        role: m.role,
        content: [{ type: "text", text: m.content }, ...o.images.map((img) => ({ type: "image_url", image_url: { url: `data:${img.mimeType};base64,${img.base64}` } }))],
      });
    } else messages.push({ role: m.role, content: m.content });
  });
  const headers: Record<string, string> = {};
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  if (spec.id === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/yedraken/FA";
    headers["X-Title"] = "Medical Question Bank (MQB)";
  }
  const maxCap = effectiveMaxOutput(spec, cfg.model);
  const useEffort = spec.id === "openai" && /^(gpt-5|o[134])(?:\b|[-.])/i.test(cfg.model) && !!o.reasoningEffort;
  const useTemp = !!o.literal && !rejectsTemperature(cfg);
  // DeepSeek V4 models think by default at HIGH effort, and the thinking counts against max_tokens — calls took a
  // minute and ran out of tokens. Copying / formatting jobs switch it off; reasoning jobs use "low" with room for it.
  const ds = spec.id === "deepseek" ? deepseekThinking(cfg.model, o) : null;
  const buildBody = (withEffort: boolean, withTemp: boolean, withThinking = true) => ({
    model: cfg.model,
    [spec.tokenParam]: ds && withThinking && ds.enabled ? Math.min((o.maxTokens ?? 16000) + 16000, 64000) : Math.min(o.maxTokens ?? 16000, maxCap),
    ...(o.json && spec.jsonMode ? { response_format: { type: "json_object" } } : {}),
    ...(withEffort && o.reasoningEffort ? { reasoning_effort: o.reasoningEffort } : {}),
    ...(ds && withThinking ? (ds.enabled ? { thinking: { type: "enabled" }, reasoning_effort: ds.effort } : { thinking: { type: "disabled" } }) : {}),
    ...(withTemp && !(ds && withThinking && ds.enabled) ? { temperature: 0 } : {}),
    messages,
  });

  type OpenAiResp = { choices?: { message?: { content?: string | null; reasoning_content?: string | null }; finish_reason?: string }[] };
  let data: OpenAiResp;
  try {
    data = (await send(`${base}/chat/completions`, headers, buildBody(useEffort, useTemp), spec.label, o.signal, o.timeoutMs,o.measure)) as OpenAiResp;
  } catch (e) {
    if ((useEffort || useTemp || ds) && e instanceof ProviderError && e.status === 400 && /reasoning_effort|temperature|thinking|Unsupported (parameter|value)|Invalid|unknown/i.test(e.message)) {
      const dropThinking = /thinking/i.test(e.message);
      data = (await send(`${base}/chat/completions`, headers, buildBody(false, false, !dropThinking), spec.label, o.signal, o.timeoutMs,o.measure)) as OpenAiResp;
    } else {
      throw e;
    }
  }
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "length") throw new ProviderError("The response hit the model's output token limit.", 502, "output_limit");
  const content = choice?.message?.content ?? "";
  if (!content.trim() && choice?.message?.reasoning_content) {
    throw new ProviderError("The model spent its output budget on reasoning and returned empty content.", 502, "output_limit");
  }
  return content;
}

async function callGemini(cfg: AiConfig, spec: ProviderSpec, o: CallOptions): Promise<string> {
  const msgs = conversation(o);
  const fi = firstUserIndex(msgs);
  const contents = msgs.map((m, i) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [...(i === fi ? (o.images ?? []).map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.base64 } })) : []), { text: m.content }],
  }));
  const maxCap = effectiveMaxOutput(spec, cfg.model);
  const thinkingCfg = (() => {
    if (/^gemini-2\.5-/i.test(cfg.model) && o.thinkingBudget != null) {
      // Flash / Flash-Lite can switch thinking off; Pro has a 128-token minimum.
      if (o.thinkingBudget === 0) return { thinkingBudget: /pro/i.test(cfg.model) ? 128 : 0 };
      return { thinkingBudget: Math.max(512, o.thinkingBudget) };
    }
    if (/^gemini-3/i.test(cfg.model) && o.literal) {
      return { thinkingLevel: /pro/i.test(cfg.model) ? "LOW" : "MINIMAL" };
    }
    if (/^gemini-3/i.test(cfg.model) && o.reasoningEffort) {
      return { thinkingLevel: o.reasoningEffort.toUpperCase() };
    }
    return undefined;
  })();

  const buildBody = (withThinking: boolean) => ({
    systemInstruction: { parts: [{ text: o.system }] },
    contents,
    generationConfig: {
      maxOutputTokens: Math.min(o.maxTokens ?? 16000, maxCap),
      ...(o.json ? { responseMimeType: "application/json" } : {}),
      ...(withThinking && thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
      ...(o.literal && !rejectsTemperature(cfg) ? { temperature: 0 } : {}),
    },
  });

  type GeminiResp = {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  const url = `${cfg.baseUrl || spec.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`;
  const headers = { "x-goog-api-key": cfg.apiKey };
  let data: GeminiResp;
  try {
    data = (await send(url, headers, buildBody(!!thinkingCfg), "Gemini", o.signal, o.timeoutMs,o.measure)) as GeminiResp;
  } catch (e) {
    if (
      thinkingCfg &&
      e instanceof ProviderError &&
      e.status === 400 &&
      /thinkingConfig|thinkingBudget|thinkingLevel|Unknown name|Invalid JSON payload/i.test(e.message)
    ) {
      data = (await send(url, headers, buildBody(false), "Gemini", o.signal, o.timeoutMs,o.measure)) as GeminiResp;
    } else {
      throw e;
    }
  }
  if (data.promptFeedback?.blockReason) throw new ProviderError(`Gemini blocked the request: ${data.promptFeedback.blockReason}`, 400, "http");
  const cand = data.candidates?.[0];
  if (cand?.finishReason === "MAX_TOKENS") throw new ProviderError("The response hit the model's output token limit.", 502, "output_limit");
  return (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
}

/**
 * Image router: when the user has picked a separate "image reader" model (e.g. a cheap, fast vision model next to a
 * text-only DeepSeek), every request that carries images is sent there instead. Registered by ai/client.ts so this
 * module stays free of settings/localStorage.
 */
let imageRouter: ((cfg: AiConfig) => AiConfig | null) | null = null;
export function setImageRouter(fn: ((cfg: AiConfig) => AiConfig | null) | null): void {
  imageRouter = fn;
}

/** The model that would receive an image request made with `cfg` (the image reader, when one is set). */
export function imageRouteFor(cfg: AiConfig): AiConfig {
  return imageRouter?.(cfg) ?? cfg;
}

export async function callModel(cfg: AiConfig, o: CallOptions): Promise<string> {
  let routed = false;
  if (o.images?.length && imageRouter && !(o.keepModel && modelSupportsVision(cfg.provider, cfg.model))) {
    const r = imageRouter(cfg);
    if (r) {
      routed = r.provider !== cfg.provider || r.model !== cfg.model;
      cfg = r;
    }
  }
  o={...o,measure:o.measure ?? meter(cfg,o)};
  if (!callObservers.size) return callModelInner(cfg, o);
  const t0 = Date.now();
  const promptChars = o.system.length + (o.messages ? o.messages.reduce((n, m) => n + m.content.length, 0) : o.prompt.length);
  const base = { label: o.label ?? "ai", provider: cfg.provider, model: cfg.model, images: o.images?.length ?? 0, promptChars, literal: !!o.literal, routed };
  const emit = (r: CallRecord) => callObservers.forEach((fn) => {
    try {
      fn(r);
    } catch {
      /* a broken observer must never break a call */
    }
  });
  try {
    const out = await callModelInner(cfg, o);
    emit({ ...base, outputChars: out.length, ms: Date.now() - t0, ok: true });
    return out;
  } catch (e) {
    emit({ ...base, outputChars: 0, ms: Date.now() - t0, ok: false, error: (e as Error).message?.slice(0, 300) });
    throw e;
  }
}

async function callModelInner(cfg: AiConfig, o: CallOptions): Promise<string> {
  const spec = PROVIDERS[cfg.provider];
  if (!spec) throw new ProviderError(`Unknown provider ${String(cfg.provider)}`, 400, "http");
  if (spec.keyRequired && !cfg.apiKey) throw new ProviderError(`No API key set for ${spec.label}. Open Settings.`, 400, "http");
  if (!cfg.model) throw new ProviderError("No model selected. Open Settings.", 400, "http");
  if (o.images?.length && !modelSupportsVision(cfg.provider, cfg.model)) {
    throw new ProviderError(visionUnsupportedMessage(cfg.provider, cfg.model), 400, "http");
  }

  const maxCap = effectiveMaxOutput(spec, cfg.model);
  let reqMaxTokens = Math.min(o.maxTokens ?? 16000, maxCap);
  let reqThinkingBudget = o.thinkingBudget;
  let reqReasoningEffort = o.reasoningEffort;
  let outputLimitRetried = false;
  let transientAttempt = 0;

  while (true) {
    const reqOpts: CallOptions = {
      ...o,
      maxTokens: reqMaxTokens,
      thinkingBudget: reqThinkingBudget,
      reasoningEffort: reqReasoningEffort,
    };
    try {
      switch (spec.api) {
        case "anthropic":
          return await callAnthropic(cfg, spec, reqOpts);
        case "gemini":
          return await callGemini(cfg, spec, reqOpts);
        default:
          return await callOpenAICompatible(cfg, spec, reqOpts);
      }
    } catch (e) {
      if (o.signal?.aborted || (e as Error)?.name === "AbortError") throw e;
      if (e instanceof ProviderError) {
        if (
          e.code === "output_limit" &&
          !outputLimitRetried &&
          (reqMaxTokens < maxCap ||
            (reqThinkingBudget != null && reqThinkingBudget > 512) ||
            (reqReasoningEffort != null && reqReasoningEffort !== "low"))
        ) {
          outputLimitRetried = true;
          reqMaxTokens = Math.min(maxCap, Math.max(reqMaxTokens * 2, 24000));
          if (reqThinkingBudget != null) reqThinkingBudget = Math.max(512, Math.floor(reqThinkingBudget / 2));
          if (reqReasoningEffort && reqReasoningEffort !== "low") reqReasoningEffort = "low";
          o.onStatus?.(`Response hit output limit — retrying with higher token cap (${reqMaxTokens})…`);
          continue;
        }
        const isTransient = e.code === "timeout" || e.code === "rate_limit" || e.code === "network" || e.status === 502 || e.status === 503 || e.status === 504;
        const busy = e.code === "rate_limit" || e.status === 503 || e.status === 529;
        const maxTries = busy ? (o.busyRetries ?? 3) : 2;
        if (isTransient && e.code !== "output_limit" && transientAttempt < maxTries) {
          // Rate limits / "server busy" need real breathing room (DeepSeek, Groq…); other hiccups retry quickly.
          const delay = busy ? [4000, 10000, 20000][transientAttempt] : (o.retryDelayMs ?? 1200) * (transientAttempt + 1);
          if (busy) busyObservers.forEach((fn) => {
            try {
              fn({ provider: cfg.provider, label: o.label ?? "ai" });
            } catch {
              /* ignore */
            }
          });
          transientAttempt++;
          o.onStatus?.(`${busy ? "The AI provider is busy / rate limiting" : e.code === "timeout" ? "Timed out" : "Temporary error"} — retrying in ${(delay / 1000).toFixed(0)}s (attempt ${transientAttempt}/${busy ? 3 : 2})…`);
          await sleepAbortable(delay, o.signal);
          continue;
        }
      }
      throw e;
    }
  }
}

/** Extracts the first JSON object/array from a model response (tolerates outer code fences, embedded ```flowchart blocks, prose and <think> blocks). */
export function parseJsonLoose<T = unknown>(raw: string): T {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  // Strip ONLY an outermost ```json ... ``` wrapper — never use a non-greedy regex that truncates on inner ```flowchart blocks!
  if (/^```(?:json)?\s*\r?\n/i.test(s)) {
    const stripped = s.replace(/^```(?:json)?\s*\r?\n/i, "").replace(/\r?\n```\s*$/, "").trim();
    if (stripped) s = stripped;
  }
  try {
    return JSON.parse(s) as T;
  } catch {
    const start = s.search(/[[{]/);
    if (start < 0) throw new ProviderError("Model did not return JSON.", 502, "parse");
    const open = s[start];
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(s.slice(start, i + 1)) as T;
          } catch (e) {
            throw new ProviderError(`Model returned malformed JSON: ${(e as Error).message}`, 502, "parse");
          }
        }
      }
    }
    throw new ProviderError("Model returned truncated JSON.", 502, "output_limit");
  }
}

export async function callJson<T>(cfg: AiConfig, o: CallOptions): Promise<T> {
  const target=o.images?.length && !(o.keepModel && modelSupportsVision(cfg.provider,cfg.model)) ? imageRouteFor(cfg):cfg;
  return reuse(target,o,()=>freshJson<T>(cfg,{...o,measure:meter(target,o)}));
}
async function freshJson<T>(cfg:AiConfig,o:CallOptions):Promise<T>{
  const raw = await callModel(cfg, { ...o, json: true });
  try {
    return parseJsonLoose<T>(raw);
  } catch (e) {
    if (e instanceof ProviderError && (e.code === "output_limit" || e.code === "parse") && !o.signal?.aborted) {
      const spec = PROVIDERS[cfg.provider];
      const maxCap = spec ? effectiveMaxOutput(spec, cfg.model) : 32000;
      const baseTokens = o.maxTokens ?? 16000;
      const nextTokens = Math.min(maxCap, Math.max(baseTokens * 2, 8192));
      const recoveryNote =
        e.code === "output_limit"
          ? "\n\nIMPORTANT: Your previous response was truncated before the closing brace. Keep every string concise (1 short sentence) and return ONLY ONE complete, valid JSON object with NO markdown fences."
          : "\n\nIMPORTANT: Your previous response was not valid JSON. Return ONLY ONE complete, valid JSON object with NO surrounding prose or markdown code fences.";
      o.onStatus?.(e.code === "output_limit" ? "Response was truncated — retrying with concise JSON…" : "Response wasn't valid JSON — retrying…");
      const raw2 = await callModel(cfg, {
        ...o,
        prompt: o.messages?.length ? o.prompt : `${o.prompt}${recoveryNote}`,
        ...(o.messages?.length
          ? {
              messages: o.messages.map((m, idx) =>
                idx === o.messages!.length - 1 ? { ...m, content: `${m.content}${recoveryNote}` } : m,
              ),
            }
          : {}),
        json: true,
        maxTokens: nextTokens,
        thinkingBudget: 0,
        reasoningEffort: "low",
      });
      return parseJsonLoose<T>(raw2);
    }
    throw e;
  }
}

/** Strips reasoning-model <think> blocks from plain-text replies. */
export async function callText(cfg: AiConfig, o: CallOptions): Promise<string> {
  const raw = await callModel(cfg, { ...o, json: false });
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

const PARALLEL_KEY = "fa-qbank:ai-parallel";

/** Calls to run at once for batch jobs: your setting in Settings, else the provider's safe default. */
/**
 * Where an adaptive pool (one that drops to 1 call at a time as soon as the provider says it's busy) should start:
 * your Settings override if set, otherwise at least 3 — even for providers whose cautious default is 1.
 */
export function adaptiveStart(provider: Provider): number {
  try {
    const v = Number(localStorage.getItem(PARALLEL_KEY));
    if (v >= 1 && v <= 6) return Math.floor(v);
  } catch {
    /* no storage */
  }
  return Math.min(4, Math.max(3, PROVIDERS[provider]?.maxParallel ?? 1));
}

/**
 * How high an adaptive pool may climb for long batch jobs (hundreds of pages) while the provider keeps up. Your
 * Settings override fixes the number instead. Local models (Ollama) never climb.
 */
const RAMP_CEILING: Partial<Record<Provider, number>> = { gemini: 16, openai: 12, deepseek: 12, anthropic: 8, openrouter: 8, groq: 6, mistral: 6, xai: 8, custom: 6 };
export function adaptiveCeiling(provider: Provider): number {
  const start = adaptiveStart(provider);
  if (getParallelOverride() != null) return start;
  return Math.max(start, RAMP_CEILING[provider] ?? start);
}

export function aiParallelism(provider: Provider): number {
  try {
    const v = Number(localStorage.getItem(PARALLEL_KEY));
    if (v >= 1 && v <= 6) return Math.floor(v);
  } catch {
    /* no storage */
  }
  return PROVIDERS[provider]?.maxParallel ?? 1;
}

export function getParallelOverride(): number | null {
  try {
    const v = Number(localStorage.getItem(PARALLEL_KEY));
    return v >= 1 && v <= 6 ? Math.floor(v) : null;
  } catch {
    return null;
  }
}

export function setParallelOverride(v: number | null): void {
  try {
    if (v == null) localStorage.removeItem(PARALLEL_KEY);
    else localStorage.setItem(PARALLEL_KEY, String(v));
  } catch {
    /* ignore */
  }
}

/** True for errors that mean "slow down" rather than "this request is broken". */
export function isBusyError(e: unknown): boolean {
  return e instanceof ProviderError && (e.code === "rate_limit" || e.status === 503 || e.status === 529 || /busy|overloaded|rate limit|too many requests|concurren/i.test(e.message));
}

/**
 * Whether this provider + model can read images. Some providers only accept images on specific models:
 * DeepSeek only on deepseek-flash (V4.1 Flash) / *-vision-*; deepseek-chat and deepseek-reasoner reject images
 * with 400 "This model does not support image".
 */
export function modelSupportsVision(provider: Provider, model: string | undefined): boolean {
  const spec = PROVIDERS[provider];
  if (!spec?.vision) return false;
  const m = (model ?? "").toLowerCase();
  if (provider === "deepseek") return /flash|vision|vl/.test(m);
  if (provider === "groq") return /vision|llama-4|scout|maverick/.test(m);
  if (provider === "mistral") return /pixtral|mistral-(medium|small)-(2|3)|vision/.test(m) || !m;
  return true;
}

export function visionUnsupportedMessage(provider: Provider, model: string | undefined): string {
  const spec = PROVIDERS[provider];
  if (provider === "deepseek") {
    return `DeepSeek model "${model}" can't read images — only deepseek-flash can. In Settings set an Image reader (e.g. deepseek-flash or Gemini Flash-Lite), or turn Vision mode off.`;
  }
  return `${spec?.label ?? provider}${model ? ` (${model})` : ""} can't read images. In Settings set an Image reader (e.g. Gemini Flash-Lite or deepseek-flash), or turn Vision mode off.`;
}

