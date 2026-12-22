// Turns one reply into a running order for the voice: what is said in each breath, how fast and how steadily, and
// where the gasps, groans and gaps fall. No AI and no audio here, so it is quick, testable and the same every time.

import type { WardDelivery } from "../types";
import { seeded, type Persona } from "./casting";
import { splitReply, type Cue } from "./cues";

export type SoundName = Exclude<Cue, "pause">;

export interface Say {
  kind: "say";
  text: string;
  /** 1 = normal pace */
  speed: number;
  /** 1 = normal loudness */
  gain: number;
  /** pitch on top of the speaker's own */
  lift: number;
  /** 0–1 */
  tremor: number;
  /** 0–1: slurred, consonants blunted */
  muffle: number;
  /** 0–1: air in the voice */
  airy: number;
  /** 0–1: fades as the breath runs out */
  fade: number;
}
export type Item = Say | { kind: "sound"; name: SoundName; gain: number; pick: number } | { kind: "pause"; sec: number };

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
export function numberWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${numberWords(n % 100)}` : ""}`;
  return `${numberWords(Math.floor(n / 1000))} thousand${n % 1000 ? `${n % 1000 < 100 ? " and" : ""} ${numberWords(n % 1000)}` : ""}`;
}

/** Numbers and shorthand as a person would say them. */
export function sayable(text: string): string {
  return text
    .replace(/(?<![\d/.])(10|\d)\s*\/\s*10\b(?!\s*\/\s*\d)/g, (_, n: string) => `${numberWords(Number(n))} out of ten`)
    .replace(/\b(\d{1,2}):(\d{2})\s*([ap])\.?m\b\.?/gi, (_, h: string, m: string, p: string) => `${numberWords(Number(h))}${m === "00" ? "" : ` ${m.startsWith("0") ? "oh " : ""}${numberWords(Number(m))}`} ${p.toLowerCase()} m`)
    .replace(/\b(\d{1,2})\s*([ap])\.?m\b\.?/gi, (_, h: string, p: string) => `${numberWords(Number(h))} ${p.toLowerCase()} m`)
    .replace(/\b(19|20)(\d{2})\b(?!\s*(?:mg|ml|units))/g, (m, a: string, b: string) => (a === "20" && Number(b) < 10 ? numberWords(Number(m)) : `${numberWords(Number(a))} ${b === "00" ? "hundred" : `${Number(b) < 10 ? "oh " : ""}${numberWords(Number(b))}`}`))
    .replace(/(\d)\s*(?:mg)\b/gi, "$1 milligrams")
    .replace(/(\d)\s*(?:mcg|µg)\b/gi, "$1 micrograms")
    .replace(/(\d)\s*(?:ml)\b/gi, "$1 mils")
    .replace(/(\d)\s*°\s*C?\b/g, "$1 degrees")
    .replace(/(\d)\s*%/g, "$1 percent")
    .replace(/(?<![\d/])(\d{2,3})\/(\d{2,3})(?![\d/])/g, "$1 over $2")
    .replace(/\//g, " ")
    .replace(/(\d+)\s*[–-]\s*(\d+)/g, "$1 to $2")
    .replace(/\b(\d+)\.(\d+)\b/g, (_, a: string, b: string) => `${numberWords(Number(a.slice(0, 6)))} point ${[...b].map((d) => ONES[Number(d)]).join(" ")}`)
    .replace(/\b(\d{1,6})(?:st|nd|rd|th)\b/g, "$1")
    .replace(/\b(\d{1,3}),(\d{3})\b/g, "$1$2")
    .replace(/\b\d{1,6}\b/g, (m) => numberWords(Number(m)))
    .replace(/\bGP\b/g, "G P")
    .replace(/\bA\s?&\s?E\b/g, "A and E")
    .replace(/\s&\s/g, " and ")
    .replace(/[“”"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Words managed on one breath at each level of breathlessness */
const PER_BREATH = [99, 16, 7, 4];

/** Cuts text into breaths, at punctuation where there is some, otherwise wherever the air runs out. */
export function breaths(text: string, breathless: number): string[] {
  const max = PER_BREATH[clamp(breathless, 0, 3)];
  const out: string[] = [];
  // Sentence ends, and "…" or a dash where the speaker broke off
  for (const s of text.split(/(?<=[.!?…])\s+|\s*—\s*|(?<=\.\.\.)\s*/)) {
    const words = s.trim().split(/\s+/).filter(Boolean);
    let cur: string[] = [];
    words.forEach((w, i) => {
      cur.push(w);
      const left = words.length - i - 1;
      const comma = /[,;:]$/.test(w);
      if (left > 0 && (cur.length >= max ? left > 1 || max < 5 : comma && cur.length >= max * 0.6 && left >= 2)) {
        out.push(cur.join(" "));
        cur = [];
      }
    });
    if (cur.length) out.push(cur.join(" "));
  }
  return out.filter((x) => /[a-z0-9]/i.test(x));
}

/** The running order for one reply. `rate` is the user's speed setting; `key` keeps replays identical. */
export function perform(reply: string, d: WardDelivery | undefined, who: Pick<Persona, "age">, key: string, rate = 1): Item[] {
  const rnd = seeded(key);
  const breathless = d?.breathless ?? 0;
  const pain = d?.pain ?? 0;
  const emotion = d?.emotion ?? "calm";
  const voice = d?.voice ?? "normal";
  const mind = d?.mind ?? "clear";
  const age = who.age;

  let speed = rate * (age >= 85 ? 0.9 : age >= 72 ? 0.95 : 1);
  speed *= [1, 1.02, 1.08, 1.14][breathless] * [1, 1, 0.97, 0.96][pain];
  speed *= { calm: 1, anxious: 1.05, frightened: 1.09, tearful: 0.93, irritable: 1.05, agitated: 1.12, flat: 0.9, embarrassed: 0.96, cheerful: 1.04 }[emotion];
  speed *= { clear: 1, delirium: 0.96, encephalitis: 1, dementia: 0.93, delirium_on_dementia: 0.95, receptive_aphasia: 1.04, expressive_aphasia: 0.82, intoxicated: 0.84, psychosis: 1.03, postictal: 0.82, drowsy: 0.78, unresponsive: 1, preverbal: 1 }[mind];
  const slurred = voice === "slurred" ? 1 : 0;
  if (slurred && mind !== "intoxicated") speed *= 0.88;
  const tremor = clamp((age >= 80 ? 0.3 : 0) + (pain === 3 ? 0.4 : pain === 2 ? 0.15 : 0) + (emotion === "tearful" ? 0.6 : emotion === "frightened" ? 0.35 : 0), 0, 1);
  const gain = (voice === "weak" ? 0.62 : voice === "whisper" ? 0.5 : 1) * (mind === "drowsy" ? 0.7 : 1) * (emotion === "agitated" ? 1.15 : 1);
  const airy = clamp((voice === "whisper" ? 0.9 : voice === "hoarse" ? 0.55 : voice === "weak" ? 0.35 : 0) + breathless * 0.1, 0, 1);
  // How much pace and pitch jump about from one phrase to the next
  const wander = mind === "encephalitis" ? 1 : mind === "delirium" || mind === "delirium_on_dementia" || mind === "intoxicated" ? 0.55 : 0.15;

  const items: Item[] = [];
  const sound = (name: SoundName, g: number) => items.push({ kind: "sound", name, gain: g, pick: rnd() });
  const pause = (sec: number) => {
    const last = items.at(-1);
    if (last?.kind === "pause") last.sec = Math.max(last.sec, sec);
    else items.push({ kind: "pause", sec });
  };
  const airIn = () => sound(breathless === 3 && rnd() < 0.45 ? "gasp" : "breath", [0.12, 0.22, 0.42, 0.62][breathless]);

  const parts = splitReply(reply);
  if (!parts.some((p) => "text" in p)) {
    // Nobody speaks: at most a groan or a sob from the bed.
    return parts.flatMap((p): Item[] => ("cue" in p && p.cue !== "pause" ? [{ kind: "sound", name: p.cue, gain: 0.5, pick: rnd() }] : []));
  }
  const has = (c: Cue) => parts.some((p) => "cue" in p && p.cue === c);
  if (pain === 3 && !has("groan") && rnd() < 0.75) {
    sound("groan", 0.5);
    pause(0.15);
  } else if (breathless >= 2 && !("cue" in parts[0])) airIn();

  parts.forEach((part, pi) => {
    if ("note" in part) return;
    if ("cue" in part) {
      if (part.cue === "pause") pause(0.7);
      else sound(part.cue, { breath: 0.4, gasp: 0.6, sigh: 0.45, groan: 0.55, cough: 0.7, sob: 0.5 }[part.cue]);
      return;
    }
    const chunks = breaths(part.text, breathless);
    chunks.forEach((text, i) => {
      const jump = (rnd() - 0.5) * 2 * wander;
      items.push({
        kind: "say",
        text: sayable(text),
        speed: clamp(speed * (1 + jump * 0.2), 0.62, 1.6),
        gain: gain * (1 + jump * 0.12),
        lift: clamp(1 + (pain === 3 ? 0.04 : pain === 2 ? 0.015 : 0) + (emotion === "frightened" ? 0.03 : 0) + jump * 0.05, 0.9, 1.12),
        tremor,
        muffle: slurred ? 0.7 : mind === "drowsy" || mind === "postictal" ? 0.3 : 0,
        airy,
        fade: breathless === 3 ? 0.55 : breathless === 2 ? 0.3 : 0,
      });
      const last = i === chunks.length - 1;
      if (last && pi === parts.length - 1) return;
      // A sound written in at this point stands in for the breath.
      if (last && "cue" in (parts[pi + 1] ?? {})) return pause(0.08);
      if (breathless >= 1 && (breathless >= 2 || /[.!?…]$/.test(text))) {
        pause(0.05);
        airIn();
        pause(breathless === 3 ? 0.12 : 0.06);
      } else pause(/(?:…|\.\.\.)$/.test(text) ? 0.5 : /[.!?]$/.test(text) ? 0.26 : 0.12);
      if (mind === "expressive_aphasia") pause(0.55 + rnd() * 0.6);
      else if (mind === "drowsy" || mind === "postictal") pause(0.6 + rnd() * 0.7);
      else if (mind === "dementia" || mind === "delirium" || mind === "delirium_on_dementia") pause(0.3 + rnd() * 0.4);
    });
  });
  return items;
}
