// Local key vault (localStorage). Keys never leave the device except in requests to the chosen provider.

import { useSyncExternalStore } from "react";
import type { AiConfig, Provider } from "../types";
import { DEFAULT_MODELS, modelSupportsVision, PROVIDERS } from "./providers";

export interface AiSettings {
  provider: Provider;
  models: Record<Provider, string>;
  keys: Partial<Record<Provider, string>>;
  baseUrls: Partial<Record<Provider, string>>;
  /** Optional cheaper/faster model for the Socratic tutor chat (same provider) */
  tutorModel?: string;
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

/** True when the active provider AND model can read images (screenshots, Vision mode, figure labelling). */
export function activeVision(): boolean {
  const cfg = activeAiConfig();
  return modelSupportsVision(cfg.provider, cfg.model);
}

