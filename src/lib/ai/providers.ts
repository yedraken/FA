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
  baseUrlEditable?: boolean;
  note?: string;
}

export const PROVIDERS: Record<Provider, ProviderSpec> = {
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    api: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyRequired: true,
    keyHint: "aistudio.google.com → Get API key",
    models: ["gemini-3.5-flash", "gemini-3.1-pro-preview", "gemini-3-flash-preview", "gemini-2.5-pro", "gemini-2.5-flash"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 32000,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    keyRequired: true,
    keyHint: "platform.openai.com → API keys",
    models: ["gpt-5.5", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5", "gpt-5-mini"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_completion_tokens",
    maxOutput: 32000,
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    api: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    keyRequired: true,
    keyHint: "console.anthropic.com → API keys",
    models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-sonnet-4-5"],
    vision: true,
    jsonMode: false,
    tokenParam: "max_tokens",
    maxOutput: 32000,
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    api: "openai",
    baseUrl: "https://api.deepseek.com",
    keyRequired: true,
    keyHint: "platform.deepseek.com → API keys",
    models: ["deepseek-flash", "deepseek-chat", "deepseek-reasoner"],
    vision: false,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 8192,
    note: "Text only — screenshots and Vision-mode PDF pages need a vision provider.",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    api: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    keyRequired: true,
    keyHint: "openrouter.ai → Keys (one key, hundreds of models)",
    models: ["google/gemini-2.5-pro", "anthropic/claude-sonnet-4.5", "openai/gpt-5", "deepseek/deepseek-chat", "meta-llama/llama-3.3-70b-instruct"],
    vision: true,
    jsonMode: true,
    tokenParam: "max_tokens",
    maxOutput: 16000,
    note: "Use the exact model id from openrouter.ai/models. Vision depends on the model.",
  },
  groq: {
    id: "groq",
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

export interface CallOptions {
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
}

export class ProviderError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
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
  if (msgs[msgs.length - 1].role !== "user") throw new ProviderError("Conversation must end with a user message.", 400);
  return msgs;
}

function firstUserIndex(msgs: ChatMessage[]): number {
  return msgs.findIndex((m) => m.role === "user");
}

async function send(url: string, headers: Record<string, string>, body: unknown, label: string, signal?: AbortSignal): Promise<unknown> {
  const r = await postJson(url, headers, body, signal);
  if (r.status < 200 || r.status >= 300) {
    const hint = r.status === 401 || r.status === 403 ? " — check the API key in Settings." : r.status === 404 ? " — check the model id." : r.status === 429 ? " — rate limited; wait a moment or lower concurrency." : "";
    throw new ProviderError(`${label} ${r.status}: ${errorMessage(r.text, r.status)}${hint}`, r.status);
  }
  try {
    return JSON.parse(r.text);
  } catch {
    throw new ProviderError(`${label} returned a non-JSON response.`);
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
  const data = (await send(
    `${cfg.baseUrl || spec.baseUrl}/messages`,
    { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    { model: cfg.model, max_tokens: Math.min(o.maxTokens ?? 8000, spec.maxOutput), system: o.system, messages },
    "Anthropic",
    o.signal,
  )) as { content?: { type: string; text?: string }[]; stop_reason?: string };
  if (data.stop_reason === "max_tokens") throw new ProviderError("The response was cut off (output limit). Try fewer questions per request.");
  return (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
}

async function callOpenAICompatible(cfg: AiConfig, spec: ProviderSpec, o: CallOptions): Promise<string> {
  const base = (cfg.baseUrl || spec.baseUrl).replace(/\/+$/, "");
  if (!base) throw new ProviderError("Set the endpoint URL for the custom provider in Settings.", 400);
  const msgs = conversation(o);
  const fi = firstUserIndex(msgs);
  const messages: unknown[] = [{ role: "system", content: o.system }];
  msgs.forEach((m, i) => {
    if (i === fi && o.images?.length) {
      messages.push({
        role: "user",
        content: [{ type: "text", text: m.content }, ...o.images.map((img) => ({ type: "image_url", image_url: { url: `data:${img.mimeType};base64,${img.base64}` } }))],
      });
    } else messages.push({ role: m.role, content: m.content });
  });
  const headers: Record<string, string> = {};
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  if (spec.id === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/fa-step1-qbank";
    headers["X-Title"] = "FA Step 1 QBank";
  }
  const data = (await send(
    `${base}/chat/completions`,
    headers,
    {
      model: cfg.model,
      [spec.tokenParam]: Math.min(o.maxTokens ?? 8000, spec.maxOutput),
      ...(o.json && spec.jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages,
    },
    spec.label,
    o.signal,
  )) as { choices?: { message?: { content?: string | null }; finish_reason?: string }[] };
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "length") throw new ProviderError("The response was cut off (output limit). Try fewer questions per request.");
  return choice?.message?.content ?? "";
}

async function callGemini(cfg: AiConfig, spec: ProviderSpec, o: CallOptions): Promise<string> {
  const msgs = conversation(o);
  const fi = firstUserIndex(msgs);
  const contents = msgs.map((m, i) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [...(i === fi ? (o.images ?? []).map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.base64 } })) : []), { text: m.content }],
  }));
  const data = (await send(
    `${cfg.baseUrl || spec.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`,
    { "x-goog-api-key": cfg.apiKey },
    {
      systemInstruction: { parts: [{ text: o.system }] },
      contents,
      generationConfig: { maxOutputTokens: Math.min(o.maxTokens ?? 8000, spec.maxOutput), ...(o.json ? { responseMimeType: "application/json" } : {}) },
    },
    "Gemini",
    o.signal,
  )) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  if (data.promptFeedback?.blockReason) throw new ProviderError(`Gemini blocked the request: ${data.promptFeedback.blockReason}`);
  const cand = data.candidates?.[0];
  if (cand?.finishReason === "MAX_TOKENS") throw new ProviderError("The response was cut off (output limit). Try fewer questions per request.");
  return (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
}

export async function callModel(cfg: AiConfig, o: CallOptions): Promise<string> {
  const spec = PROVIDERS[cfg.provider];
  if (!spec) throw new ProviderError(`Unknown provider ${String(cfg.provider)}`, 400);
  if (spec.keyRequired && !cfg.apiKey) throw new ProviderError(`No API key set for ${spec.label}. Open Settings.`, 400);
  if (!cfg.model) throw new ProviderError("No model selected. Open Settings.", 400);
  if (o.images?.length && !spec.vision) {
    throw new ProviderError(`${spec.label} can't read images. Switch to Gemini, OpenAI or Claude for screenshots / Vision mode, or turn Vision mode off.`, 400);
  }
  switch (spec.api) {
    case "anthropic":
      return callAnthropic(cfg, spec, o);
    case "gemini":
      return callGemini(cfg, spec, o);
    default:
      return callOpenAICompatible(cfg, spec, o);
  }
}

/** Extracts the first JSON object/array from a model response (tolerates code fences, prose and <think> blocks). */
export function parseJsonLoose<T = unknown>(raw: string): T {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s) as T;
  } catch {
    const start = s.search(/[[{]/);
    if (start < 0) throw new ProviderError("Model did not return JSON.");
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
            throw new ProviderError(`Model returned malformed JSON: ${(e as Error).message}`);
          }
        }
      }
    }
    throw new ProviderError("Model returned truncated JSON.");
  }
}

export async function callJson<T>(cfg: AiConfig, o: CallOptions): Promise<T> {
  const raw = await callModel(cfg, { ...o, json: true });
  return parseJsonLoose<T>(raw);
}

/** Strips reasoning-model <think> blocks from plain-text replies. */
export async function callText(cfg: AiConfig, o: CallOptions): Promise<string> {
  const raw = await callModel(cfg, { ...o, json: false });
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}
