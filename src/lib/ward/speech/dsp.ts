// Shapes raw speech and recorded sounds: speaker size, shake, slur, air, running out of breath, the telephone.
// Plain arithmetic on samples, so it runs in the voice worker on every platform.

import type { Persona } from "./casting";
import type { Say } from "./performance";

export const RATE = 44100;

/** Drops the silence the model leaves at both ends, so short fragments sit close together. */
export function trim(w: Float32Array, sr = RATE): Float32Array {
  let peak = 0;
  for (let i = 0; i < w.length; i++) peak = Math.max(peak, Math.abs(w[i]));
  if (peak < 1e-4) return w.subarray(0, 0);
  const th = peak * 0.02;
  let a = 0;
  let b = w.length - 1;
  while (a < b && Math.abs(w[a]) < th) a++;
  while (b > a && Math.abs(w[b]) < th) b--;
  return w.slice(Math.max(0, a - Math.round(sr * 0.02)), Math.min(w.length, b + Math.round(sr * 0.06)));
}

function rms(w: Float32Array): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < w.length; i++) {
    if (Math.abs(w[i]) <= 0.004) continue;
    s += w[i] * w[i];
    n++;
  }
  return n ? Math.sqrt(s / n) : 0;
}

/** Plays the samples `ratio` times faster (higher and shorter), optionally with a slow shake in the pitch. */
export function respeed(w: Float32Array, ratio: number, shake = 0, sr = RATE): Float32Array {
  if (Math.abs(ratio - 1) < 0.002 && !shake) return w;
  const out = new Float32Array(Math.floor((w.length - 2) / ratio));
  // The shake moves the read position, so it averages out to no change in length.
  const depth = shake * 0.0011 * sr;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const at = Math.max(0, Math.min(w.length - 2, i * ratio + depth * (0.7 * Math.sin(34.5 * t) + 0.3 * Math.sin(56.1 * t + 1))));
    const k = Math.floor(at);
    const f = at - k;
    out[i] = w[k] * (1 - f) + w[k + 1] * f;
  }
  return out;
}

/**
 * Makes speech slower without lowering it or blurring the consonants (overlap-add, matching the waveform at each
 * join). The model itself drops words when it is asked to speak slowly, so it always speaks at a normal pace and slow
 * speech is made here.
 */
export function stretch(w: Float32Array, factor: number, sr = RATE): Float32Array {
  if (factor < 1.03) return w;
  const hop = Math.round(sr * 0.014);
  const win = hop * 2;
  const seek = Math.round(sr * 0.008);
  if (w.length < win + seek * 2) return w;
  const out = new Float32Array(Math.ceil(w.length * factor) + win);
  const fade = Float32Array.from({ length: hop }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / hop));
  out.set(w.subarray(0, win));
  let from = 0;
  let at = hop;
  for (; ; at += hop) {
    const want = Math.round(at / factor);
    if (want + win + seek >= w.length) break;
    // The piece that would naturally follow what was just written; find the closest match near where we want to be.
    const next = from + hop;
    let best = want;
    let bestScore = -Infinity;
    for (let c = Math.max(0, want - seek); c <= want + seek; c += 2) {
      let dot = 0;
      let e = 1e-6;
      for (let i = 0; i < hop; i += 4) {
        const x = w[c + i];
        dot += x * w[next + i];
        e += x * x;
      }
      const score = dot / Math.sqrt(e);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    for (let i = 0; i < hop; i++) out[at + i] = w[next + i] * (1 - fade[i]) + w[best + i] * fade[i];
    out.set(w.subarray(best + hop, best + win), at + hop);
    from = best;
  }
  // The rest of the recording, joined straight on
  const tail = w.subarray(from + hop);
  const n = Math.min(tail.length, out.length - at);
  out.set(tail.subarray(0, n), at);
  return out.slice(0, at + n);
}

type Coef = [number, number, number, number, number];
function biquad(w: Float32Array, [b0, b1, b2, a1, a2]: Coef): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < w.length; i++) {
    const x = w[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    w[i] = y;
  }
}
function filter(type: "low" | "high", hz: number, sr: number): Coef {
  const o = (2 * Math.PI * hz) / sr;
  const c = Math.cos(o);
  const al = Math.sin(o) / (2 * Math.SQRT1_2);
  const a0 = 1 + al;
  const k = type === "low" ? (1 - c) / 2 : (1 + c) / 2;
  return [k / a0, (type === "low" ? 2 : -2) * (k / a0), k / a0, (-2 * c) / a0, (1 - al) / a0];
}

export function telephone(w: Float32Array, sr = RATE): void {
  for (let i = 0; i < 2; i++) {
    biquad(w, filter("high", 320, sr));
    biquad(w, filter("low", 3300, sr));
  }
  for (let i = 0; i < w.length; i++) w[i] = Math.tanh(w[i] * 2.2) * 0.75;
}

function edges(w: Float32Array, sr: number): void {
  const n = Math.min(Math.round(sr * 0.006), w.length >> 1);
  for (let i = 0; i < n; i++) {
    w[i] *= i / n;
    w[w.length - 1 - i] *= i / n;
  }
}

/** Average loudness everyone is brought to, so no patient is much louder than another */
const LOUD = 0.085;

/** Finishes one spoken phrase. `slow` stretches it from the pace it was recorded at to the pace it should have. */
export function shapeSpeech(raw: Float32Array, item: Say, who: Persona, slow = 1, sr = RATE): Float32Array {
  const body = trim(raw, sr);
  if (!body.length) return body;
  const w = Float32Array.from(stretch(respeed(body, who.pitch * item.lift, item.tremor, sr), slow, sr));
  if (item.muffle) biquad(w, filter("low", 5200 - 2600 * item.muffle, sr));
  if (item.airy) {
    // Air follows the loudness of the voice, as it does when someone is hoarse or short of breath.
    let env = 0;
    let prev = 0;
    for (let i = 0; i < w.length; i++) {
      env = Math.max(Math.abs(w[i]), env * 0.9994);
      const n = Math.random() * 2 - 1;
      w[i] = w[i] * (1 - 0.25 * item.airy) + (n - prev) * env * 0.16 * item.airy;
      prev = n;
    }
  }
  const lvl = rms(w);
  const g = lvl ? (LOUD / lvl) * item.gain : 0;
  for (let i = 0; i < w.length; i++) {
    const t = i / sr;
    const p = i / w.length;
    const wobble = 1 - item.tremor * 0.22 * (0.5 + 0.5 * Math.sin(36 * t + 0.6));
    const x = w[i] * g * wobble * (1 - item.fade * Math.max(0, p - 0.35) * 1.2);
    w[i] = Math.abs(x) < 0.7 ? x : Math.sign(x) * (0.7 + 0.29 * Math.tanh((Math.abs(x) - 0.7) / 0.29));
  }
  if (who.phone) telephone(w, sr);
  edges(w, sr);
  return w;
}

/** A recorded breath, cough or groan, raised to the output rate and moved towards the speaker's pitch. */
export function shapeSound(pcm: Int16Array, from: number, ratio: number, gain: number, phone = false): Float32Array {
  const src = new Float32Array(pcm.length + 2);
  for (let i = 0; i < pcm.length; i++) src[i] = pcm[i] / 32768;
  const w = respeed(src, (from / RATE) * ratio);
  for (let i = 0; i < w.length; i++) w[i] *= gain * 0.42;
  if (phone) telephone(w);
  return w;
}
