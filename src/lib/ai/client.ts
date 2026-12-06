// Local key vault (localStorage). Keys never leave the device except in requests to the chosen provider.

import { useSyncExternalStore } from "react";
import type { AiConfig, Provider } from "../types";
import { aiParallelism, DEFAULT_MODELS, modelSupportsVision, PROVIDERS, setImageRouter } from "./providers";

export interface AiSettings {
  provider: Provider;
  models: Record<Provider, string>;
  keys: Partial<Record<Provider, string>>;
  baseUrls: Partial<Record<Provider, string>>;
  /** Optional cheaper/faster model for the Socratic tutor chat (same provider) */
  tutorModel?: string;
  /**
   * Optional separate model that reads every image (screenshots, PDF pages in Vision mode, figure labelling). Can be a
   * different provider from the main one — e.g. Gemini Flash-Lite reads, DeepSeek writes. Uses that provider's saved key.
   */
  imageReader?: { provider: Provider; model?: string };
  /**
   * Optional cheaper/faster model for support work: pulling facts out of First Aid pages and writing explanations
   * in the background. Question writing and the critic always use the main model.
   */
  helper?: { provider: Provider; model?: string };
}

const KEY = "fa-qbank:ai-settings";
const EVENT = "fa-qbank:ai-settings-changed";

const DEFAULTS: AiSettings = { provider: "gemini", models: { ...DEFAULT_MODELS }, keys: {}, baseUrls: {} };

let cache: AiSettings | null = null;
let cacheRaw: string | null | undefined;

export function loadAiSettings(): AiSettings {
  if (typeof window === "undefined") return DEFAULTS;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (cache && raw === cacheRaw) return cache;
  let parsed: Partial<AiSettings> = {};
  try {
    parsed = raw ? (JSON.parse(raw) as Partial<AiSettings>) : {};
  } catch {
    parsed = {};
  }
  cache = {
    provider: parsed.provider && PROVIDERS[parsed.provider] ? parsed.provider : DEFAULTS.provider,
    models: { ...DEFAULTS.models, ...(parsed.models ?? {}) },
    keys: { ...(parsed.keys ?? {}) },
    baseUrls: { ...(parsed.baseUrls ?? {}) },
    tutorModel: parsed.tutorModel || undefined,
    imageReader: parsed.imageReader?.provider && PROVIDERS[parsed.imageReader.provider] ? parsed.imageReader : undefined,
    helper: parsed.helper?.provider && PROVIDERS[parsed.helper.provider] ? parsed.helper : undefined,
  };
  cacheRaw = raw;
  return cache;
}

export function saveAiSettings(s: AiSettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    cache = s;
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useAiSettings(): AiSettings {
  return useSyncExternalStore(subscribe, loadAiSettings, () => DEFAULTS);
}

export function configFor(s: AiSettings, provider: Provider = s.provider, model?: string): AiConfig {
  return {
    provider,
    model: model || s.models[provider],
    apiKey: s.keys[provider] ?? "",
    baseUrl: s.baseUrls[provider] || undefined,
  };
}

export function activeAiConfig(s: AiSettings = loadAiSettings()): AiConfig {
  return configFor(s);
}

export function tutorAiConfig(s: AiSettings = loadAiSettings()): AiConfig {
  return configFor(s, s.provider, s.tutorModel);
}

/** True when the active provider has everything it needs to make a call. */
export function hasKey(s: AiSettings = loadAiSettings()): boolean {
  const spec = PROVIDERS[s.provider];
  if (spec.keyRequired && !s.keys[s.provider]) return false;
  if (spec.id === "custom" && !s.baseUrls.custom) return false;
  return !!s.models[s.provider];
}

/** Why the chosen image reader can't be used (missing key, text-only model…), or null when it is ready / not set. */
export function imageReaderProblem(s: AiSettings = loadAiSettings()): string | null {
  const r = s.imageReader;
  if (!r) return null;
  const spec = PROVIDERS[r.provider];
  const model = r.model || s.models[r.provider];
  if (!spec) return "unknown provider";
  if (spec.keyRequired && !s.keys[r.provider]) return `add a ${spec.label} API key`;
  if (r.provider === "custom" && !s.baseUrls.custom) return "set the custom endpoint URL";
  if (!model) return "pick a model";
  if (!modelSupportsVision(r.provider, model)) return `"${model}" can't read images`;
  return null;
}

/** The separate image-reader model, when one is set up and usable. */
export function imageReaderConfig(s: AiSettings = loadAiSettings()): AiConfig | null {
  const r = s.imageReader;
  if (!r || imageReaderProblem(s)) return null;
  return configFor(s, r.provider, r.model || s.models[r.provider]);
}

/** The model that will actually read images: the image reader if set, else the main model if it can see, else null. */
export function imageAiConfig(s: AiSettings = loadAiSettings()): AiConfig | null {
  const reader = imageReaderConfig(s);
  if (reader) return reader;
  const main = activeAiConfig(s);
  return hasKey(s) && modelSupportsVision(main.provider, main.model) ? main : null;
}

/** True when a separate reader handles images while a different model does the text work. */
export function usesSeparateImageReader(s: AiSettings = loadAiSettings()): boolean {
  const r = imageReaderConfig(s);
  const main = activeAiConfig(s);
  return !!r && (r.provider !== main.provider || r.model !== main.model);
}

/** Parallel calls allowed for image work (the reader's provider limits apply, not the main provider's). */
export function imageParallelism(): number {
  return aiParallelism((imageAiConfig() ?? activeAiConfig()).provider);
}

/** True when something can read images (screenshots, Vision mode, figure labelling, page reading). */
export function activeVision(): boolean {
  return !!imageAiConfig();
}

/** Why the chosen helper model can't be used, or null when it is ready / not set. */
export function helperProblem(s: AiSettings = loadAiSettings()): string | null {
  const h = s.helper;
  if (!h) return null;
  const spec = PROVIDERS[h.provider];
  const model = h.model || s.models[h.provider];
  if (!spec) return "unknown provider";
  if (spec.keyRequired && !s.keys[h.provider]) return `add a ${spec.label} API key`;
  if (h.provider === "custom" && !s.baseUrls.custom) return "set the custom endpoint URL";
  if (!model) return "pick a model";
  return null;
}

/** Model for support work (fact extraction, background explanations): the helper if set and ready, else the main model. */
export function helperAiConfig(s: AiSettings = loadAiSettings()): AiConfig {
  const h = s.helper;
  if (h && !helperProblem(s)) return configFor(s, h.provider, h.model || s.models[h.provider]);
  return activeAiConfig(s);
}

// Every request carrying images goes to the image reader when one is set.
setImageRouter(() => imageReaderConfig());

