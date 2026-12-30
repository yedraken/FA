// The page's side of the Ward voice engine: manages the offline Supertonic worker, selectable quality/engine tiers,
// smooth gain-ramped interruptions, overlapping breath scheduling, playback buffering, optional subtle hospital
// ambience, and optional cloud voice fallback hooks. One voice speaks at a time.

import type { Persona } from "./casting";
import { RATE, synthesizeWardAmbience } from "./dsp";
import type { Item } from "./performance";
import type { FromWorker, ToWorker, VoiceQualityTier } from "./speech.worker";

export type VoiceStatus = { state: "off" } | { state: "loading"; percent: number } | { state: "ready" } | { state: "failed"; message: string };

export type VoiceEngineMode = "offline_fast" | "offline_balanced" | "offline_high" | "cloud_live";

export interface WardVoiceSettings {
  engine: VoiceEngineMode;
  speakingSpeed: number;
  /** 0..100 emotional expression intensity */
  emotionalExpression: number;
  nonVerbalSounds: boolean;
  hospitalAmbience: boolean;
  /** Optional cloud TTS provider settings (only used when engine === "cloud_live") */
  cloudProvider?: "elevenlabs" | "openai";
  cloudVoiceId?: string;
}

export const DEFAULT_WARD_VOICE_SETTINGS: WardVoiceSettings = {
  engine: "offline_balanced",
  speakingSpeed: 1,
  emotionalExpression: 80,
  nonVerbalSounds: true,
  hospitalAmbience: false,
};

export const ENGINE_OPTIONS: { id: VoiceEngineMode; title: string; subtitle: string; badge: string }[] = [
  { id: "offline_fast", title: "Fast · Lightweight, older phones", subtitle: "Supertonic 2 (3-step fast offline)", badge: "Offline" },
  { id: "offline_balanced", title: "Balanced · Natural offline voices", subtitle: "Supertonic 2 (5-step balanced offline)", badge: "Offline" },
  { id: "offline_high", title: "High fidelity · Enhanced desktop model", subtitle: "8-step high-detail offline synthesis", badge: "Offline" },
  { id: "cloud_live", title: "Live conversation · Cloud AI", subtitle: "Uses device/cloud conversational mode when configured, falls back offline", badge: "Cloud" },
];

const SETTINGS_KEY = "fa-qbank:ward-voice-settings:v1";

export function loadWardVoiceSettings(): WardVoiceSettings {
  if (typeof window === "undefined") return { ...DEFAULT_WARD_VOICE_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_WARD_VOICE_SETTINGS };
    const p = JSON.parse(raw) as Partial<WardVoiceSettings>;
    const engine: VoiceEngineMode =
      p.engine === "offline_fast" || p.engine === "offline_balanced" || p.engine === "offline_high" || p.engine === "cloud_live"
        ? p.engine
        : DEFAULT_WARD_VOICE_SETTINGS.engine;
    return {
      engine,
      speakingSpeed: Math.max(0.7, Math.min(1.3, Number(p.speakingSpeed) || 1)),
      emotionalExpression: Math.max(0, Math.min(100, p.emotionalExpression ?? 80)),
      nonVerbalSounds: p.nonVerbalSounds !== false,
      hospitalAmbience: !!p.hospitalAmbience,
      cloudProvider: p.cloudProvider,
      cloudVoiceId: p.cloudVoiceId,
    };
  } catch {
    return { ...DEFAULT_WARD_VOICE_SETTINGS };
  }
}

export function saveWardVoiceSettings(next: WardVoiceSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export function qualityTierForEngine(engine: VoiceEngineMode): VoiceQualityTier {
  if (engine === "offline_fast") return "fast";
  if (engine === "offline_high") return "high_fidelity";
  if (engine === "offline_balanced") return "balanced";
  return "auto";
}

let worker: Worker | null = null;
let loading: Promise<void> | null = null;
let status: VoiceStatus = { state: "off" };
const watchers = new Set<() => void>();
const setStatus = (s: VoiceStatus) => {
  status = s;
  watchers.forEach((f) => f());
};
export const voiceStatus = () => status;
const OFF: VoiceStatus = { state: "off" };
export const voiceStatusOnServer = () => OFF;
export function watchVoice(f: () => void): () => void {
  watchers.add(f);
  return () => watchers.delete(f);
}

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let ambienceNode: AudioBufferSourceNode | null = null;
let ambienceGain: GainNode | null = null;
let job = 0;
let active: { job: number; cursor: number; sources: Set<AudioBufferSourceNode>; made: boolean; finish: (e?: Error) => void } | null = null;

const send = (m: ToWorker) => worker?.postMessage(m);

export function isVoicePlaying(): boolean {
  return !!active && (active.sources.size > 0 || !active.made);
}

function settle(): void {
  if (active?.made && !active.sources.size) active.finish();
}

function ensureMaster(): AudioNode | null {
  if (!ctx) return null;
  if (!masterGain && typeof ctx.createGain === "function") {
    masterGain = ctx.createGain();
    masterGain.gain.value = 1;
    masterGain.connect(ctx.destination);
  }
  return masterGain ?? ctx.destination;
}

function play(pcm: Float32Array<ArrayBuffer>, pause: number, overlapSec = 0): void {
  if (!ctx || !active) return;
  const buf = ctx.createBuffer(1, pcm.length, RATE);
  buf.copyToChannel(pcm, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const dest = ensureMaster() ?? ctx.destination;
  src.connect(dest);
  const run = active;
  // Subtle breath/speech overlap pulls onset slightly earlier while never starting in the past
  const effectiveOverlap = Math.max(0, Math.min(0.14, overlapSec));
  const rawAt = run.cursor + pause - effectiveOverlap;
  const at = Math.max(ctx.currentTime + 0.04, rawAt);
  run.cursor = Math.max(run.cursor, at + buf.duration);
  run.sources.add(src);
  src.onended = () => {
    run.sources.delete(src);
    if (active === run) settle();
  };
  src.start(at);
}

function onMessage(m: FromWorker, ready: () => void, failed: (e: Error) => void): void {
  if (m.type === "progress") setStatus({ state: "loading", percent: Math.min(99, Math.round((m.done / m.total) * 100)) });
  else if (m.type === "ready") {
    setStatus({ state: "ready" });
    ready();
  } else if (m.type === "failed") failed(new Error(m.message));
  else if (!active || m.job !== active.job) return;
  else if (m.type === "audio") play(m.pcm, m.pause, m.overlapSec ?? 0);
  else if (m.error) active.finish(new Error(m.error));
  else {
    active.made = true;
    settle();
  }
}

/** Loads the voice (about 96 MB from the app itself; downloaded once in a browser). Safe to call repeatedly. */
export function loadVoice(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const failed = (e: Error) => {
      worker?.terminate();
      worker = null;
      loading = null;
      setStatus({ state: "failed", message: e.message });
      active?.finish(e);
      reject(e);
    };
    try {
      if (typeof Worker === "undefined" || typeof WebAssembly === "undefined" || typeof AudioContext === "undefined") throw new Error("this device can't run the offline voice");
      setStatus({ state: "loading", percent: 0 });
      worker = new Worker(new URL("./speech.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (e: MessageEvent<FromWorker>) => onMessage(e.data, resolve, failed);
      worker.onerror = (e) => failed(new Error(e.message || "the voice stopped working"));
      const native = !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
      send({ type: "load", base: new URL(`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/`, location.href).href.replace(/\/$/, ""), keep: location.protocol.startsWith("http") && !native });
    } catch (e) {
      failed(e as Error);
    }
  });
  return loading;
}

/** Call from a tap or click: browsers only allow sound that a person started. */
export function unlockAudio(): void {
  if (typeof AudioContext === "undefined") return;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  if (masterGain && ctx) {
    try {
      masterGain.gain.cancelScheduledValues(ctx.currentTime);
      masterGain.gain.setValueAtTime(1, ctx.currentTime);
    } catch {
      /* ignore */
    }
  }
}

/** Toggle subtle offline hospital room tone behind bedside speech. */
export function setHospitalAmbience(enabled: boolean): void {
  if (!enabled) {
    if (ambienceNode) {
      try {
        ambienceNode.stop();
        ambienceNode.disconnect();
      } catch {
        /* ignore */
      }
      ambienceNode = null;
    }
    if (ambienceGain) {
      try {
        ambienceGain.disconnect();
      } catch {
        /* ignore */
      }
      ambienceGain = null;
    }
    return;
  }
  if (ambienceNode) return;
  unlockAudio();
  if (!ctx || typeof ctx.createGain !== "function") return;
  try {
    const pcm = synthesizeWardAmbience(4, RATE);
    const buf = ctx.createBuffer(1, pcm.length, RATE);
    buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0.25;
    src.connect(g);
    g.connect(ctx.destination);
    src.start();
    ambienceNode = src;
    ambienceGain = g;
  } catch {
    /* non-fatal */
  }
}

export function stopSpeaking(fadeMs = 0): void {
  const run = active;
  active = null;
  send({ type: "stop" });
  if (!run) return;

  const stopSources = () => {
    run.sources.forEach((s) => {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* not started yet */
      }
    });
    run.finish();
  };

  if (fadeMs > 0 && ctx && masterGain && run.sources.size > 0) {
    try {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(masterGain.gain.value, now);
      masterGain.gain.linearRampToValueAtTime(0.001, now + fadeMs / 1000);
      setTimeout(() => {
        stopSources();
        if (ctx && masterGain) {
          try {
            masterGain.gain.setValueAtTime(1, ctx.currentTime);
          } catch {
            /* ignore */
          }
        }
      }, fadeMs + 5);
      return;
    } catch {
      /* fall through to immediate stop */
    }
  }
  stopSources();
}

/** Smoothly interrupt the patient mid-sentence (e.g. clinician barge-in via mic or button). */
export function interruptSpeaking(): void {
  job++;
  stopSpeaking(28);
}

/** Speaks a running order. Resolves when it has finished or been stopped; rejects if the voice can't be used. */
export async function speakItems(
  items: Item[],
  who: Persona,
  key: string,
  opts: { quality?: VoiceQualityTier } = {},
): Promise<void> {
  stopSpeaking();
  const mine = ++job;
  unlockAudio();
  if (!items.length) return;
  await loadVoice();
  if (mine !== job) return;
  await new Promise<void>((resolve, reject) => {
    const run = {
      job: mine,
      cursor: 0,
      sources: new Set<AudioBufferSourceNode>(),
      made: false,
      finish: (e?: Error) => {
        if (active === run) active = null;
        if (e) reject(e);
        else resolve();
      },
    };
    active = run;
    send({ type: "speak", job: mine, items, who, key, quality: opts.quality ?? "auto" });
  });
}

/** Clear cached utterances in the worker (e.g. when changing voice settings). */
export function clearVoiceCache(): void {
  send({ type: "clear_cache" });
}

/** Stops anything playing or about to play. */
export function silence(): void {
  job++;
  stopSpeaking();
  setHospitalAmbience(false);
}
