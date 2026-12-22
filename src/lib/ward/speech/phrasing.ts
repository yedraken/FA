// The voice model is much clearer on a full sentence or two than on scraps ("Can't… get my… breath"), so several
// breaths' worth of words are spoken in one go and the recording is then cut at its own silences, where the gasps,
// groans and gaps go in.

import type { Persona } from "./casting";
import { RATE, shapeSpeech } from "./dsp";
import type { Item, Say } from "./performance";

type Gap = Exclude<Item, Say>;
export interface Unit {
  /** played before the first words */
  lead: Gap[];
  parts: { say: Say; after: Gap[] }[];
}

/** Groups phrases that will be spoken together. The first group is short so the reply starts quickly. */
export function groupPhrases(items: Item[], first: number, rest: number): Unit[] {
  const out: Unit[] = [];
  let lead: Gap[] = [];
  let size = 0;
  for (const it of items) {
    const unit = out.at(-1);
    if (it.kind !== "say") {
      if (unit) unit.parts.at(-1)!.after.push(it);
      else lead.push(it);
      continue;
    }
    if (unit && size + it.text.length <= (out.length === 1 ? first : rest)) unit.parts.push({ say: it, after: [] });
    else {
      out.push({ lead, parts: [{ say: it, after: [] }] });
      lead = [];
      size = 0;
    }
    size += it.text.length + 1;
  }
  // A scrap left over at the end is clearer as part of the group before it.
  const length = (u: Unit) => u.parts.reduce((n, p) => n + p.say.text.length + 1, 0);
  const tail = out.at(-1);
  if (out.length > 1 && tail && length(tail) < 32) out.splice(-2, 2, { lead: out.at(-2)!.lead, parts: [...out.at(-2)!.parts, ...tail.parts] });
  // Nothing spoken at all: only sounds
  if (!out.length && lead.length) out.push({ lead, parts: [] });
  return out;
}

/** One line for the model, with a comma or full stop wherever a gap is wanted so that it leaves a silence there. */
export function unitText(unit: Unit): string {
  return unit.parts
    .map(({ say }, i) => {
      const t = say.text.replace(/(?:\s*(?:…|\.{2,}))+\s*$/, "").replace(/…|\.{2,}/g, ",");
      if (/[.!?,;:]$/.test(t)) return t;
      const next = unit.parts[i + 1]?.say.text;
      return next && /^[a-z]/.test(next) ? `${t},` : `${t}.`;
    })
    .join(" ");
}

/**
 * Where to cut a recording between its phrases: the clearest silence near where each phrase should end, or null when
 * the words ran together (then they stay together, rather than being cut mid-word).
 */
export function findCuts(w: Float32Array, texts: string[], sr = RATE): (number | null)[] {
  const f = Math.round(sr * 0.01);
  const env: number[] = [];
  let peak = 0;
  for (let i = 0; i + f <= w.length; i += f) {
    let s = 0;
    for (let k = 0; k < f; k += 3) s += w[i + k] * w[i + k];
    const e = Math.sqrt((s * 3) / f);
    env.push(e);
    peak = Math.max(peak, e);
  }
  const th = peak * 0.045;
  const start = env.findIndex((e) => e > th);
  const end = env.length - 1 - [...env].reverse().findIndex((e) => e > th);
  const gaps: { mid: number; len: number }[] = [];
  for (let i = Math.max(0, start); i <= end; i++) {
    if (env[i] > th) continue;
    let j = i;
    while (j < end && env[j + 1] <= th) j++;
    if (j - i >= 3) gaps.push({ mid: (i + j + 1) / 2, len: j - i + 1 });
    i = j;
  }
  // Punctuation takes time too, hence the extra weight per phrase.
  const weight = texts.map((t) => t.length + 5);
  const total = weight.reduce((a, b) => a + b, 0);
  let sum = 0;
  let after = start;
  return texts.slice(0, -1).map((_, i) => {
    sum += weight[i];
    const want = start + ((end - start) * sum) / total;
    const reach = Math.max(35, (end - start) * 0.14);
    let best: (typeof gaps)[number] | null = null;
    let bestScore = 0;
    for (const g of gaps) {
      if (g.mid <= after + 8 || Math.abs(g.mid - want) > reach) continue;
      const score = Math.min(g.len, 40) * (1 - (0.75 * Math.abs(g.mid - want)) / reach);
      if (score > bestScore) {
        best = g;
        bestScore = score;
      }
    }
    if (!best) return null;
    after = best.mid;
    return Math.round(best.mid * f);
  });
}

/** How fast the model should speak this group; slower phrases are stretched afterwards. */
export const unitPace = (unit: Unit): number => Math.max(1.04, ...unit.parts.map((p) => p.say.speed));

/** Cuts the group's recording into finished phrases, each followed by its sounds and gaps. */
export function finishUnit(raw: Float32Array, unit: Unit, who: Persona): { speech: Float32Array; after: Gap[] }[] {
  const pace = unitPace(unit);
  const cuts = findCuts(raw, unit.parts.map((p) => p.say.text));
  const out: { speech: Float32Array; after: Gap[] }[] = [];
  let from = 0;
  let first = 0;
  unit.parts.forEach((part, i) => {
    const cut = i === unit.parts.length - 1 ? raw.length : cuts[i];
    if (cut == null) return;
    const speech = shapeSpeech(raw.slice(from, cut), unit.parts[first].say, who, pace / unit.parts[first].say.speed);
    // Where phrases ran together, their gasps and groans still happen, just after them.
    const after = unit.parts.slice(first, i).flatMap((p) => p.after.filter((g) => g.kind === "sound" && g.name !== "breath"));
    out.push({ speech, after: [...after, ...part.after] });
    from = cut;
    first = i + 1;
  });
  return out;
}
