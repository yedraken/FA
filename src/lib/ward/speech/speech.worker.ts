// Voice worker: loads the model once, caches synthesized utterances for instant replays,
// prevents repeated non-verbal sounds per patient, supports selectable quality tiers,
// and streams speech one phrase at a time with subtle breath overlap. Everything stays on the device.

import type * as Ort from "onnxruntime-web";
import { seeded, type Persona } from "./casting";
import { RATE, shapeSound } from "./dsp";
import { MODEL_FILES, MODEL_VERSION, VoiceModel } from "./model";
import type { Item, SoundCueItem } from "./performance";
import { finishUnit, groupPhrases, unitPace, unitText } from "./phrasing";
import { SoundAntiRepetitionPool } from "./soundPool";

export type VoiceQualityTier = "auto" | "fast" | "balanced" | "high_fidelity";

export type ToWorker =
  | { type: "load"; base: string; keep: boolean }
  | { type: "speak"; job: number; items: Item[]; who: Persona; key: string; quality?: VoiceQualityTier }
  | { type: "stop" }
  | { type: "clear_cache" };

export type FromWorker =
  | { type: "progress"; done: number; total: number }
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "audio"; job: number; pcm: Float32Array<ArrayBuffer>; pause: number; overlapSec?: number }
  | { type: "done"; job: number; error?: string; cached?: boolean };

const scope = self as unknown as { postMessage(m: FromWorker, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };

const SOUND_RATE = 22050;
const MAX_UTTERANCE_CACHE = 24;

let model: Promise<VoiceModel> | null = null;
let clips: Int16Array | null = null;
let current = 0;
/** Seconds of work per second of speech, learnt as we go: slow phones get fewer refinement steps. */
let cost = 0;

interface CachedChunk {
  pcm: Float32Array;
  pause: number;
  overlapSec?: number;
}
const utteranceCache = new Map<string, CachedChunk[]>();
const soundPool = new SoundAntiRepetitionPool(4);

function cacheKeyFor(key: string, who: Persona, quality: VoiceQualityTier, items: Item[]): string {
  const textSig = items.map((i) => (i.kind === "say" ? i.text : i.kind === "sound" ? `${i.name}:${i.subtype ?? ""}` : `p${i.sec.toFixed(2)}`)).join("|");
  return `${key}|${who.blend.join(",")}|${who.pitch.toFixed(3)}|${who.phone ? 1 : 0}|${quality}|${textSig}`;
}

function storeUtteranceCache(k: string, chunks: CachedChunk[]): void {
  if (utteranceCache.has(k)) utteranceCache.delete(k);
  utteranceCache.set(k, chunks);
  if (utteranceCache.size > MAX_UTTERANCE_CACHE) {
    const oldest = utteranceCache.keys().next().value;
    if (oldest) utteranceCache.delete(oldest);
  }
}

async function readFile(base: string, name: string, bytes: number, keep: boolean, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const url = `${base}/voice/model/${name}`;
  // In a browser the files come over the network, so keep them; the apps already have them on disk.
  const store = keep && "caches" in self ? await caches.open(`ward-voice:${MODEL_VERSION}`).catch(() => null) : null;
  const kept = await store?.match(url).catch(() => undefined);
  const res = kept ?? (await fetch(url));
  if (!res.ok || !res.body) throw new Error(`voice file missing (${name})`);
  const out = new Uint8Array(bytes);
  let at = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes) throw new Error(`voice file is the wrong size (${name})`);
    out.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  if (at !== bytes) throw new Error(`voice file is incomplete (${name})`);
  if (store && !kept) await store.put(url, new Response(out)).catch(() => {});
  return out.buffer;
}

async function load(base: string, keep: boolean): Promise<VoiceModel> {
  const total = MODEL_FILES.reduce((n, f) => n + f.bytes, 0);
  let done = 0;
  let told = 0;
  const ort = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ `${base}/voice/ort/ort.js`)) as typeof Ort;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { mjs: `${base}/voice/ort/engine.js`, wasm: `${base}/voice/ort/engine.wasm` };
  const res = await fetch(`${base}/voice/sounds.bin`);
  if (res.ok) clips = new Int16Array(await res.arrayBuffer());
  const m = await VoiceModel.load(ort, (name) =>
    readFile(base, name, MODEL_FILES.find((f) => f.name === name)!.bytes, keep, (n) => {
      done += n;
      if (done - told > 1_000_000 || done === total) scope.postMessage({ type: "progress", done: (told = done), total });
    }),
  );
  // A few words nobody hears: the engine is slowest the first time, and this shows how fast the device is.
  await m.speak("Hello there, how are you?", [0, 0, 1], 1.1, 1);
  const t0 = performance.now();
  const w = await m.speak("Hello there, how are you?", [0, 0, 1], 1.1, 6);
  cost = (performance.now() - t0) / 1000 / (w.length / RATE);
  return m;
}

/** Synthesize a patient-consistent, non-repeating non-verbal sound with subtype acoustic shaping. */
function soundFor(item: SoundCueItem, who: Persona): Float32Array<ArrayBuffer> | null {
  if (!clips) return null;
  const spec = soundPool.select(item.name, who, item.pick, item.subtype, item.depth ?? 1);
  if (!spec) return null;
  return shapeSound(
    clips.subarray(spec.clip.at, spec.clip.at + spec.clip.len),
    SOUND_RATE,
    spec.pitchRatio,
    item.gain * spec.gainScale,
    who.phone,
    { lowPassHz: spec.lowPassHz, highPassHz: spec.highPassHz, trimRatio: spec.trimRatio },
  ) as Float32Array<ArrayBuffer>;
}

function stepsForQuality(quality: VoiceQualityTier): number {
  if (quality === "fast") return 3;
  if (quality === "balanced") return 5;
  if (quality === "high_fidelity") return 8;
  return cost > 1.05 ? 3 : cost > 0.7 ? 4 : 6;
}

/** Lets a waiting "stop" or a newer request through between phrases. */
const breathe = () => new Promise<void>((next) => setTimeout(next, 0));

async function speak({ job, items, who, key, quality = "auto" }: Extract<ToWorker, { type: "speak" }>): Promise<void> {
  if (!model) throw new Error("voice not loaded");

  const ck = cacheKeyFor(key, who, quality, items);
  const cached = utteranceCache.get(ck);
  if (cached) {
    for (const chunk of cached) {
      if (job !== current) return;
      const copy = new Float32Array(chunk.pcm);
      scope.postMessage({ type: "audio", job, pcm: copy, pause: chunk.pause, overlapSec: chunk.overlapSec }, [copy.buffer]);
    }
    scope.postMessage({ type: "done", job, cached: true });
    return;
  }

  const m = await model;
  const rnd = seeded(`${key}:noise`);
  let pause = 0;
  let pendingOverlap = 0;
  const recordedChunks: CachedChunk[] = [];

  const emit = (pcm: Float32Array | null, overlapOut = 0) => {
    if (!pcm?.length) return;
    const out = pcm as Float32Array<ArrayBuffer>;
    const usedOverlap = pendingOverlap;
    pendingOverlap = overlapOut;
    recordedChunks.push({ pcm: new Float32Array(out), pause, overlapSec: usedOverlap || undefined });
    scope.postMessage({ type: "audio", job, pcm: out, pause, ...(usedOverlap ? { overlapSec: usedOverlap } : {}) }, [out.buffer]);
    pause = 0;
  };
  const gap = (g: Item) => {
    if (g.kind === "pause") pause += g.sec;
    else if (g.kind === "sound") emit(soundFor(g, who), g.overlapSec ?? 0);
  };

  const fastGroup = quality === "fast" || (quality === "auto" && cost > 0.7);
  for (const unit of groupPhrases(items, fastGroup ? 50 : 80, fastGroup ? 90 : 150)) {
    unit.lead.forEach(gap);
    if (!unit.parts.length) continue;
    await breathe();
    if (job !== current) return;
    const t0 = performance.now();
    const steps = stepsForQuality(quality);
    // Raising the pitch afterwards also shortens the sound, so the model speaks that much slower to make up for it.
    const raw = await m.speak(unitText(unit), who.blend, unitPace(unit) / who.pitch, steps, rnd);
    const took = (performance.now() - t0) / 1000 / Math.max(0.5, raw.length / RATE);
    const full = took * (1 + Math.max(0, 6 - steps) * 0.12);
    cost = cost ? cost * 0.6 + full * 0.4 : full;
    if (job !== current) return;
    for (const { speech, after } of finishUnit(raw, unit, who)) {
      emit(speech, 0);
      after.forEach(gap);
    }
  }
  if (job === current && recordedChunks.length) {
    storeUtteranceCache(ck, recordedChunks);
  }
  scope.postMessage({ type: "done", job });
}

scope.onmessage = ({ data }) => {
  if (data.type === "stop") current = 0;
  else if (data.type === "clear_cache") {
    utteranceCache.clear();
    soundPool.reset();
  } else if (data.type === "load") {
    model ??= load(data.base, data.keep);
    model.then(
      () => scope.postMessage({ type: "ready" }),
      (e: unknown) => {
        model = null;
        scope.postMessage({ type: "failed", message: e instanceof Error ? e.message : String(e) });
      },
    );
  } else {
    current = data.job;
    speak(data).catch((e: unknown) => scope.postMessage({ type: "done", job: data.job, error: e instanceof Error ? e.message : String(e) }));
  }
};
