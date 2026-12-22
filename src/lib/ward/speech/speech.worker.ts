// Voice worker: loads the model once, then turns running orders into sound, one phrase at a time, so the first words
// play while the rest are still being made. Everything stays on the device.

import type * as Ort from "onnxruntime-web";
import { seeded, type Persona } from "./casting";
import { RATE, shapeSound } from "./dsp";
import { MODEL_FILES, MODEL_VERSION, VoiceModel } from "./model";
import type { Item } from "./performance";
import { finishUnit, groupPhrases, unitPace, unitText } from "./phrasing";
import sounds from "./sounds.json";

export type ToWorker = { type: "load"; base: string; keep: boolean } | { type: "speak"; job: number; items: Item[]; who: Persona; key: string } | { type: "stop" };
export type FromWorker =
  | { type: "progress"; done: number; total: number }
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "audio"; job: number; pcm: Float32Array<ArrayBuffer>; pause: number }
  | { type: "done"; job: number; error?: string };

const scope = self as unknown as { postMessage(m: FromWorker, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };

const SOUND_RATE = 22050;
let model: Promise<VoiceModel> | null = null;
let clips: Int16Array | null = null;
let current = 0;
/** Seconds of work per second of speech, learnt as we go: slow phones get fewer refinement steps. */
let cost = 0;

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

/** The recorded sound that suits this person best: their own speaker's if there is one, else the same sex. */
function soundFor(item: Extract<Item, { kind: "sound" }>, who: Persona): Float32Array<ArrayBuffer> | null {
  if (!clips) return null;
  const all = sounds.filter((s) => s.n === item.name);
  const own = all.filter((s) => "v" in s && who.blend.slice(0, 2).includes(s.v as number));
  const same = all.filter((s) => s.sex === who.sex);
  const from = own.length ? own : same.length ? same : all;
  if (!from.length) return null;
  const c = from[Math.min(from.length - 1, Math.floor(item.pick * from.length))];
  const sexShift = c.sex === who.sex ? 1 : who.sex === "M" ? 0.72 : 1.3;
  return shapeSound(clips.subarray(c.at, c.at + c.len), SOUND_RATE, sexShift * who.pitch * (0.96 + item.pick * 0.08), item.gain, who.phone) as Float32Array<ArrayBuffer>;
}

/** Lets a waiting "stop" or a newer request through between phrases. */
const breathe = () => new Promise<void>((next) => setTimeout(next, 0));

async function speak({ job, items, who, key }: Extract<ToWorker, { type: "speak" }>): Promise<void> {
  if (!model) throw new Error("voice not loaded");
  const m = await model;
  const rnd = seeded(`${key}:noise`);
  let pause = 0;
  const emit = (pcm: Float32Array | null) => {
    if (!pcm?.length) return;
    const out = pcm as Float32Array<ArrayBuffer>;
    scope.postMessage({ type: "audio", job, pcm: out, pause }, [out.buffer]);
    pause = 0;
  };
  const gap = (g: Item) => {
    if (g.kind === "pause") pause += g.sec;
    else if (g.kind === "sound") emit(soundFor(g, who));
  };
  // A slow phone gets shorter groups, so the first words don't take too long to come.
  for (const unit of groupPhrases(items, cost > 0.7 ? 50 : 80, cost > 0.7 ? 90 : 150)) {
    unit.lead.forEach(gap);
    if (!unit.parts.length) continue;
    await breathe();
    if (job !== current) return;
    const t0 = performance.now();
    const steps = cost > 1.05 ? 3 : cost > 0.7 ? 4 : 6;
    // Raising the pitch afterwards also shortens the sound, so the model speaks that much slower to make up for it.
    const raw = await m.speak(unitText(unit), who.blend, unitPace(unit) / who.pitch, steps, rnd);
    const took = (performance.now() - t0) / 1000 / Math.max(0.5, raw.length / RATE);
    // Judge by what the full number of steps would cost, so one slow moment doesn't lower the quality for good.
    const full = took * (1 + (6 - steps) * 0.12);
    cost = cost ? cost * 0.6 + full * 0.4 : full;
    if (job !== current) return;
    for (const { speech, after } of finishUnit(raw, unit, who)) {
      emit(speech);
      after.forEach(gap);
    }
  }
  scope.postMessage({ type: "done", job });
}

scope.onmessage = ({ data }) => {
  if (data.type === "stop") current = 0;
  else if (data.type === "load") {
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
