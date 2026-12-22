// Heart-rate sums for absolute beginners: strips to measure, the right answer, and what a wrong answer usually means.

import { buildNamedCascadeModel, FIRST_QRS_MS, rhythmTrackFor, type CascadeEcgModel, type RhythmTrack } from "../media/cascadeEcg";
import { paper } from "./interpretation";

export type PaperSpeed = 25 | 50;

/** Time of every R peak on a tracing, ms. The R peak comes 44 ms into the QRS. */
export function rPeaks(m: CascadeEcgModel, untilMs: number): number[] {
  const track = rhythmTrackFor(m, untilMs + 1000);
  const starts = track ? track.V.map((v) => v.t) : Array.from({ length: Math.ceil(untilMs / m.rr) + 1 }, (_, k) => FIRST_QRS_MS + k * m.rr);
  return starts.map((t) => t + 44).filter((t) => t < untilMs);
}

export interface RateStrip {
  model: CascadeEcgModel;
  speed: PaperSpeed;
  regular: boolean;
  start: number;
  /** R peaks inside the 6 seconds shown, ms from the start of the strip */
  peaks: number[];
  /** Large boxes between two R peaks (regular rhythms) */
  boxes: number;
  rate: number;
  /** How far off still counts as right */
  slack: number;
}

export const STRIP_MS = 6000;

export function regularStrip(rrMs: number, speed: PaperSpeed): RateStrip {
  const model = buildNamedCascadeModel("normal_sinus", 60000 / rrMs);
  // Start on a large box, two boxes before an R peak, so the boxes are easy to count.
  const large = paper(speed, 10).largeMs;
  const start = rPeaks(model, 4000).find((t) => t > 2 * large + 200)! - 2 * large;
  const peaks = rPeaks(model, start + STRIP_MS).map((t) => t - start).filter((t) => t >= 0);
  const rate = Math.round(60000 / rrMs);
  return { model, speed, regular: true, start, peaks, boxes: rrMs / large, rate, slack: Math.max(4, Math.round(rate * 0.07)) };
}

/** Atrial fibrillation with plainly uneven gaps. `seed` picks the pattern. */
export function irregularStrip(meanHr: number, speed: PaperSpeed, seed: number): RateStrip {
  let s = (Math.floor(seed) % 2147483646) + 1;
  const random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const mean = 60000 / meanHr;
  const V: RhythmTrack["V"] = [];
  let long = random() < 0.5;
  for (let t = 200; t < 11000; ) {
    V.push({ t, k: "n", a: null });
    // Mostly alternate between shorter and longer than average, so that no stretch looks regular.
    t += Math.max(320, mean * (long ? 1.1 + 0.45 * random() : 0.6 + 0.3 * random()));
    if (random() < 0.8) long = !long;
  }
  const model: CascadeEcgModel = { ...buildNamedCascadeModel("afib", meanHr), customRhythm: { A: [], V, base: "af", info: {} } };
  const all = rPeaks(model, 10800);
  // Slide along until no beat sits on the edge of the strip, where it would be unclear whether to count it.
  let start = 0;
  while (start < 4000 && all.some((t) => Math.abs(t - start) < 110 || Math.abs(t - start - STRIP_MS) < 110)) start += 20;
  const peaks = all.map((t) => t - start).filter((t) => t >= 0 && t < STRIP_MS);
  return { model, speed, regular: false, start, peaks, boxes: NaN, rate: peaks.length * 10, slack: 10 };
}

/** A fresh strip to practise on. `random` returns 0–1. */
export function practiceStrip(random: () => number = Math.random): RateStrip {
  const speed: PaperSpeed = random() < 0.3 ? 50 : 25;
  const pick = <T,>(items: T[]) => items[Math.min(items.length - 1, Math.floor(random() * items.length))];
  if (random() < 0.5) return irregularStrip(pick([60, 75, 90, 110, 130, 150]), speed, Math.round(random() * 1e6));
  return regularStrip(pick([400, 500, 600, 700, 800, 900, 1000, 1200, 1400]), speed);
}

/** Says what probably went wrong, or null when the answer is close enough. */
export function checkRate(strip: RateStrip, answer: number): string | null {
  const { rate, slack, speed, regular, peaks } = strip;
  if (Math.abs(answer - rate) <= slack) return null;
  if (speed === 50 && Math.abs(answer - rate / 2) <= slack / 2 + 1) return "Check the paper speed. This strip runs at 50 mm/s, so every box is worth half as much time and your answer is half the real rate.";
  if (!regular && Math.abs(answer - peaks.length) < 1) return "You counted the beats correctly. That is the number in 6 seconds. Multiply by 10 to get beats per minute.";
  if (!regular) return "The gaps are uneven, so measuring one gap gives a different answer each time. Count every QRS in the 6 seconds, then multiply by 10.";
  return "Measure from one tall R peak to the next, in large boxes, then divide.";
}
