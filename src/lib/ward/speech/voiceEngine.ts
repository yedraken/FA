// The page's side of the offline voice: starts the worker when a voice is first wanted, and plays what it sends back
// in order, with the gaps the performance asked for. One voice speaks at a time.

import type { Persona } from "./casting";
import { RATE } from "./dsp";
import type { Item } from "./performance";
import type { FromWorker, ToWorker } from "./speech.worker";

export type VoiceStatus = { state: "off" } | { state: "loading"; percent: number } | { state: "ready" } | { state: "failed"; message: string };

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
let job = 0;
let active: { job: number; cursor: number; sources: Set<AudioBufferSourceNode>; made: boolean; finish: (e?: Error) => void } | null = null;

const send = (m: ToWorker) => worker?.postMessage(m);

function settle(): void {
  if (active?.made && !active.sources.size) active.finish();
}

function play(pcm: Float32Array<ArrayBuffer>, pause: number): void {
  if (!ctx || !active) return;
  const buf = ctx.createBuffer(1, pcm.length, RATE);
  buf.copyToChannel(pcm, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  const run = active;
  const at = Math.max(ctx.currentTime + 0.04, run.cursor + pause);
  run.cursor = at + buf.duration;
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
  else if (m.type === "audio") play(m.pcm, m.pause);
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
}

export function stopSpeaking(): void {
  const run = active;
  active = null;
  send({ type: "stop" });
  run?.sources.forEach((s) => {
    s.onended = null;
    try {
      s.stop();
    } catch {
      /* not started yet */
    }
  });
  run?.finish();
}

/** Speaks a running order. Resolves when it has finished or been stopped; rejects if the voice can't be used. */
export async function speakItems(items: Item[], who: Persona, key: string): Promise<void> {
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
    send({ type: "speak", job: mine, items, who, key });
  });
}
/** Stops anything playing or about to play. */
export function silence(): void {
  job++;
  stopSpeaking();
}
