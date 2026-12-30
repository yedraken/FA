// Turns one reply into a running order for the voice: expands numbers & medical pronunciation before splitting,
// keeps medication doses/times/meaningful phrases intact, uses syllable-duration breathing with varied inhalation
// depth & subtle speech overlap, and models individualized human patient states.

import type { WardDelivery } from "../types";
import { seeded, type PatientVoiceProfile, type Persona } from "./casting";
import { splitReply, type Cue } from "./cues";

export type SoundName = Exclude<Cue, "pause">;

export type SoundSubtype =
  | "shallow_breath"
  | "deep_breath"
  | "effortful_breath"
  | "dry_cough"
  | "productive_cough"
  | "interrupted_cough"
  | "discomfort_groan"
  | "movement_groan"
  | "suppressed_sob"
  | "nervous_sigh"
  | "sharp_gasp"
  | "swallow"
  | "throat_clear";

export type HumanPatientState =
  | "anxious"
  | "severe_pain"
  | "breathless"
  | "exhausted"
  | "confused"
  | "tearful"
  | "angry"
  | "embarrassed"
  | "elderly"
  | "recovering"
  | "baseline";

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

export interface SoundCueItem {
  kind: "sound";
  name: SoundName;
  gain: number;
  pick: number;
  /** Acoustic variation subtype (shallow/deep inhale, dry/productive cough, etc.) */
  subtype?: SoundSubtype;
  /** Inhalation/exhalation depth multiplier (0.5–1.35) */
  depth?: number;
  /** Subtle overlap in seconds with the start of the following spoken phrase (0–0.14s) */
  overlapSec?: number;
}

export type Item = Say | SoundCueItem | { kind: "pause"; sec: number };

export interface PerformOptions {
  /** Emotional expression intensity 0..1 (default 1) */
  expression?: number;
  /** Include non-verbal sounds (breaths, coughs, groans, sighs). Default true. */
  nonVerbalSounds?: boolean;
  /** Persistent individualized patient profile */
  profile?: PatientVoiceProfile;
  /** Recovery progress 0..1 (0 = acute arrival, 1 = settled baseline) */
  recovery?: number;
  /** Explicit human state override */
  humanState?: HumanPatientState;
  /** Realistic clinician-response thinking latency in seconds */
  thinkSec?: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
export function numberWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${numberWords(n % 100)}` : ""}`;
  return `${numberWords(Math.floor(n / 1000))} thousand${n % 1000 ? `${n % 1000 < 100 ? " and" : ""} ${numberWords(n % 1000)}` : ""}`;
}

/** Estimate English syllable count for realistic breath-duration planning. */
export function estimateSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, matches ? matches.length : 1);
}

/** Numbers and medical shorthand as a person would naturally say them aloud. */
export function sayable(text: string): string {
  return text
    .replace(/(?<![\d/.])(10|\d)\s*\/\s*10\b(?!\s*\/\s*\d)/g, (_, n: string) => `${numberWords(Number(n))} out of ten`)
    .replace(/\b(\d{1,2}):(\d{2})\s*([ap])\.?m\b\.?/gi, (_, h: string, m: string, p: string) => `${numberWords(Number(h))}${m === "00" ? "" : ` ${m.startsWith("0") ? "oh " : ""}${numberWords(Number(m))}`} ${p.toLowerCase()} m`)
    .replace(/\b(\d{1,2})\s*([ap])\.?m\b\.?/gi, (_, h: string, p: string) => `${numberWords(Number(h))} ${p.toLowerCase()} m`)
    .replace(/\b(19|20)(\d{2})\b(?!\s*(?:mg|ml|units))/g, (m, a: string, b: string) => (a === "20" && Number(b) < 10 ? numberWords(Number(m)) : `${numberWords(Number(a))} ${b === "00" ? "hundred" : `${Number(b) < 10 ? "oh " : ""}${numberWords(Number(b))}`}`))
    .replace(/(\d)\s*(?:mg\/dl)\b/gi, "$1 milligrams per decilitre")
    .replace(/(\d)\s*(?:mmol\/l)\b/gi, "$1 millimoles per litre")
    .replace(/(\d)\s*(?:mm\s?hg)\b/gi, "$1 millimetres of mercury")
    .replace(/(\d)\s*(?:bpm)\b/gi, "$1 beats per minute")
    .replace(/(\d)\s*(?:mg)\b/gi, "$1 milligrams")
    .replace(/(\d)\s*(?:mcg|µg)\b/gi, "$1 micrograms")
    .replace(/(\d)\s*(?:ml)\b/gi, "$1 mils")
    .replace(/(\d)\s*(?:kg)\b/gi, "$1 kilograms")
    .replace(/(\d)\s*(?:cm)\b/gi, "$1 centimetres")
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
    .replace(/\bECG\b/g, "E C G")
    .replace(/\bEKG\b/g, "E K G")
    .replace(/\bMRI\b/g, "M R I")
    .replace(/\bCT\b/g, "C T")
    .replace(/\bIV\b/g, "I V")
    .replace(/\bICU\b/g, "I C U")
    .replace(/\bUTI\b/g, "U T I")
    .replace(/\bDVT\b/g, "D V T")
    .replace(/\bCOPD\b/g, "C O P D")
    .replace(/\bSpO2\b/gi, "oxygen level")
    .replace(/\s&\s/g, " and ")
    .replace(/[“”"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Max words and syllable budgets per breath at each level of breathlessness (0–3). */
const PER_BREATH_WORDS = [99, 16, 7, 4];
const PER_BREATH_SYLLABLES = [160, 26, 13, 8];

const NUMBER_WORD_SET = new Set([
  ...ONES,
  ...TENS.filter(Boolean),
  "hundred",
  "thousand",
  "point",
  "half",
  "quarter",
]);

const UNIT_WORD_SET = new Set([
  "milligrams",
  "micrograms",
  "mils",
  "grams",
  "units",
  "degrees",
  "percent",
  "kilograms",
  "centimetres",
  "hours",
  "minutes",
  "days",
  "weeks",
  "months",
  "years",
  "tablets",
  "pills",
  "puffs",
  "mg",
  "mcg",
  "ml",
]);

const PHRASE_GLUE_BEFORE = new Set([
  "a",
  "an",
  "the",
  "my",
  "your",
  "his",
  "her",
  "their",
  "our",
  "this",
  "that",
  "these",
  "those",
  "to",
  "in",
  "on",
  "at",
  "of",
  "for",
  "with",
  "from",
  "very",
  "too",
  "so",
  "just",
  "only",
  "still",
  "can't",
  "cannot",
  "don't",
  "won't",
  "haven't",
]);

const PHRASE_PARTICLE_AFTER = new Set(["down", "up", "out", "in", "off", "over", "away", "back", "on", "m"]);

function bareWord(w: string): string {
  return w.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, "");
}

/** True when splitting between `prev` and `next` would break a medication dose, time, number, or cohesive phrase. */
function isCohesivePair(prev: string, next: string): boolean {
  const a = bareWord(prev);
  const b = bareWord(next);
  if (!a || !b) return false;
  // Never break after punctuation
  if (/[.,;:!?…]$/.test(prev)) return false;
  // Keep numbers and units together ("five milligrams", "five mg", "eight thirty", "p m", "a m")
  if ((NUMBER_WORD_SET.has(a) || /^\d/.test(a)) && (UNIT_WORD_SET.has(b) || NUMBER_WORD_SET.has(b) || b === "and" || b === "point" || b === "out" || b === "over" || b === "to" || b === "p" || b === "a")) {
    return true;
  }
  if ((a === "p" || a === "a") && b === "m") return true;
  if ((a === "out" && b === "of") || (a === "of" && NUMBER_WORD_SET.has(b))) return true;
  // Keep phrasal verbs together ("lie down", "get up", "pass out")
  if (PHRASE_PARTICLE_AFTER.has(b)) return true;
  // Avoid stranding a determiner/preposition at the end of a breath ("my | breath", "this | morning")
  if (PHRASE_GLUE_BEFORE.has(a)) return true;
  return false;
}

/**
 * Cuts text into natural breath-sized chunks using syllable duration, punctuation, and cohesive-phrase
 * protection so medication doses, times, and short clinical phrases are never awkwardly broken.
 * Lossless: `breaths(line, b).join(" ") === line`.
 */
export function breaths(text: string, breathless: number): string[] {
  const lvl = clamp(Math.round(breathless), 0, 3);
  const maxWords = PER_BREATH_WORDS[lvl];
  const maxSyl = PER_BREATH_SYLLABLES[lvl];
  const out: string[] = [];

  for (const s of text.split(/(?<=[.!?…])\s+|\s*—\s*|(?<=\.\.\.)\s*/)) {
    const words = s.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;

    let start = 0;
    while (start < words.length) {
      const remaining = words.length - start;
      if (remaining <= maxWords) {
        let totalSyl = 0;
        for (let k = start; k < words.length; k++) totalSyl += estimateSyllables(words[k]);
        if (lvl === 0 || totalSyl <= maxSyl + 2 || remaining <= 2) {
          out.push(words.slice(start).join(" "));
          break;
        }
      }

      // Walk forward up to maxWords, scoring each candidate split boundary
      const hardEnd = Math.min(words.length - 1, start + maxWords - 1);
      let syl = 0;
      let bestCut = hardEnd;
      let bestScore = -Infinity;

      for (let i = start; i <= hardEnd; i++) {
        const w = words[i];
        syl += estimateSyllables(w);
        const len = i - start + 1;
        const left = words.length - i - 1;
        if (left <= 0) {
          bestCut = i;
          bestScore = 100;
          break;
        }
        // Avoid leaving a 1-word orphan unless maxWords < 5
        if (left === 1 && maxWords >= 5 && i < hardEnd) continue;

        const nextW = words[i + 1];
        const comma = /[,;:]$/.test(w);
        const clauseLead = /^(?:and|but|or|because|when|while|before|after|since|though|although|that|which|it's|it|i|i'm|i've|we|they|doctor)$/i.test(bareWord(nextW));
        const cohesiveBreak = isCohesivePair(w, nextW);

        // Score how natural a breath break right after word `i` is
        let score = 0;
        // Prefer filling 60–100% of the breath budget
        const fill = Math.max(len / maxWords, syl / maxSyl);
        if (fill < 0.4 && !comma) score -= 8;
        else if (fill <= 1.05) score += fill * 6;
        else score -= (fill - 1.05) * 10;

        if (comma) score += 9;
        if (clauseLead && len >= 2) score += 4.5;
        if (cohesiveBreak) score -= 12;
        if (left === 1 && maxWords >= 5) score -= 4;

        if (score >= bestScore) {
          bestScore = score;
          bestCut = i;
        }
        // Once syllable budget is clearly exceeded and we found a decent non-cohesive break, stop looking further
        if (syl >= maxSyl && bestScore > 0 && len >= 2) break;
      }

      out.push(words.slice(start, bestCut + 1).join(" "));
      start = bestCut + 1;
    }
  }
  return out.filter((x) => /[a-z0-9]/i.test(x));
}

/** Infer the dominant human delivery state from delivery metadata, age, and recovery factor. */
export function inferHumanState(d: WardDelivery | undefined, age: number, recovery = 0): HumanPatientState {
  if (recovery >= 0.65) return "recovering";
  const breathless = d?.breathless ?? 0;
  const pain = d?.pain ?? 0;
  const emotion = d?.emotion ?? "calm";
  const mind = d?.mind ?? "clear";
  if (breathless >= 2) return "breathless";
  if (pain >= 3) return "severe_pain";
  if (emotion === "tearful") return "tearful";
  if (emotion === "irritable" || emotion === "agitated") return "angry";
  if (emotion === "embarrassed") return "embarrassed";
  if (mind === "drowsy" || mind === "postictal" || d?.voice === "weak") return "exhausted";
  if (mind !== "clear" && mind !== "psychosis") return "confused";
  if (emotion === "anxious" || emotion === "frightened") return "anxious";
  if (age >= 75) return "elderly";
  return "baseline";
}

/** The running order for one reply. `rate` is the user's speed setting; `key` keeps replays identical. */
export function perform(
  reply: string,
  d: WardDelivery | undefined,
  who: Pick<Persona, "age">,
  key: string,
  rate = 1,
  opts: PerformOptions = {},
): Item[] {
  const rnd = seeded(key);
  const expr = clamp(opts.expression ?? 1, 0, 1);
  const allowSounds = opts.nonVerbalSounds !== false;
  const recovery = clamp(opts.recovery ?? 0, 0, 1);

  // Recovery gradually eases acute symptoms toward the patient's baseline voice
  const rawBreathless = d?.breathless ?? 0;
  const rawPain = d?.pain ?? 0;
  const breathless = recovery >= 0.75 ? Math.max(0, rawBreathless - 1) : rawBreathless;
  const pain = recovery >= 0.75 ? Math.max(0, rawPain - 1) : rawPain;
  const emotion = d?.emotion ?? "calm";
  const voice = d?.voice ?? "normal";
  const mind = d?.mind ?? "clear";
  const age = who.age;
  const state = opts.humanState ?? inferHumanState(d, age, recovery);

  // Scale emotional/symptomatic deviations by expression intensity (0 = neutral, 1 = full human performance)
  const scaleExpr = (v: number, neutral = 1) => neutral + (v - neutral) * expr;

  const basePaceBias = opts.profile?.paceBias ?? 1;
  let speed = rate * basePaceBias * (age >= 85 ? 0.9 : age >= 72 ? 0.95 : 1);
  speed *= scaleExpr([1, 1.02, 1.08, 1.14][breathless]) * scaleExpr([1, 1, 0.97, 0.96][pain]);
  speed *= scaleExpr({ calm: 1, anxious: 1.06, frightened: 1.09, tearful: 0.92, irritable: 1.06, agitated: 1.12, flat: 0.89, embarrassed: 0.95, cheerful: 1.04 }[emotion]);
  speed *= { clear: 1, delirium: 0.96, encephalitis: 1, dementia: 0.93, delirium_on_dementia: 0.95, receptive_aphasia: 1.04, expressive_aphasia: 0.82, intoxicated: 0.84, psychosis: 1.03, postictal: 0.82, drowsy: 0.78, unresponsive: 1, preverbal: 1 }[mind];
  if (state === "exhausted") speed *= scaleExpr(0.9);
  if (state === "recovering") speed *= 1 + (1 - speed) * 0.35;

  const slurred = voice === "slurred" ? 1 : 0;
  if (slurred && mind !== "intoxicated") speed *= 0.88;

  const rawTremor = clamp(
    (age >= 80 ? 0.25 : 0) +
      (pain === 3 ? 0.4 : pain === 2 ? 0.15 : 0) +
      (emotion === "tearful" ? 0.6 : emotion === "frightened" ? 0.35 : emotion === "anxious" ? 0.12 : 0),
    0,
    1,
  );
  const tremor = clamp(rawTremor * (0.25 + 0.75 * expr), 0, 1);

  const baseGain =
    (voice === "weak" ? 0.62 : voice === "whisper" ? 0.5 : 1) *
    (mind === "drowsy" ? 0.7 : 1) *
    (emotion === "agitated" || emotion === "irritable" ? scaleExpr(1.14) : emotion === "embarrassed" ? scaleExpr(0.84) : 1) *
    (state === "exhausted" ? scaleExpr(0.82) : 1);

  const airy = clamp(
    (opts.profile?.raspiness ?? 0) +
      (voice === "whisper" ? 0.9 : voice === "hoarse" ? 0.55 : voice === "weak" ? 0.35 : 0) +
      breathless * 0.1 * expr,
    0,
    1,
  );
  // How much pace and pitch jump about from one phrase to the next
  const wander =
    (mind === "encephalitis"
      ? 1
      : mind === "delirium" || mind === "delirium_on_dementia" || mind === "intoxicated"
        ? 0.55
        : state === "severe_pain" || state === "anxious"
          ? 0.28
          : 0.15) * (0.3 + 0.7 * expr);

  const items: Item[] = [];
  const sound = (name: SoundName, g: number, extra: Partial<SoundCueItem> = {}) => {
    if (!allowSounds) return;
    items.push({ kind: "sound", name, gain: clamp(g * (0.4 + 0.6 * expr), 0.08, 1), pick: rnd(), ...extra });
  };
  const pause = (sec: number) => {
    if (sec <= 0.01) return;
    const last = items.at(-1);
    if (last?.kind === "pause") last.sec = Math.max(last.sec, sec);
    else items.push({ kind: "pause", sec });
  };
  const airIn = (phraseSyllables = 6) => {
    const isGasp = breathless === 3 && rnd() < 0.45;
    // Deeper, slightly longer inhalation before/after heavier effort; subtle overlap into speech onset
    const depth = clamp(0.65 + (breathless * 0.16) + Math.min(0.25, phraseSyllables * 0.018), 0.55, 1.3);
    const subtype: SoundSubtype = isGasp
      ? "sharp_gasp"
      : breathless >= 3
        ? "effortful_breath"
        : phraseSyllables >= 10
          ? "deep_breath"
          : "shallow_breath";
    const overlapSec = breathless >= 2 ? 0.09 : 0.05;
    sound(isGasp ? "gasp" : "breath", [0.12, 0.22, 0.42, 0.62][breathless], { subtype, depth, overlapSec });
  };

  const parts = splitReply(reply);
  if (!parts.some((p) => "text" in p)) {
    // Nobody speaks: at most a groan or a sob from the bed.
    return parts.flatMap((p): Item[] =>
      "cue" in p && p.cue !== "pause" && allowSounds ? [{ kind: "sound", name: p.cue, gain: 0.5, pick: rnd() }] : [],
    );
  }

  // Realistic response thinking latency (exhausted, embarrassed, confused, or explicit thinkSec)
  const thinkLatency =
    opts.thinkSec ??
    (state === "exhausted"
      ? 0.45 + rnd() * 0.35
      : state === "embarrassed"
        ? 0.28 + rnd() * 0.22
        : state === "confused"
          ? 0.32 + rnd() * 0.35
          : 0);
  if (thinkLatency > 0.05) pause(thinkLatency);

  const has = (c: Cue) => parts.some((p) => "cue" in p && p.cue === c);
  if (pain === 3 && !has("groan") && rnd() < 0.75) {
    sound("groan", 0.5, { subtype: "discomfort_groan", depth: 1.05 });
    pause(0.15);
  } else if (breathless >= 2 && !("cue" in parts[0])) {
    airIn(8);
  } else if (state === "tearful" && !has("sob") && rnd() < 0.4) {
    sound("breath", 0.24, { subtype: "swallow", depth: 0.75 });
    pause(0.12);
  }

  let spokenIndex = 0;

  parts.forEach((part, pi) => {
    if ("note" in part) return;
    if ("cue" in part) {
      if (part.cue === "pause") pause(0.7);
      else {
        const subtype: SoundSubtype | undefined =
          part.cue === "cough"
            ? breathless >= 2
              ? "interrupted_cough"
              : rnd() < 0.5
                ? "dry_cough"
                : "productive_cough"
            : part.cue === "groan"
              ? pain >= 3
                ? "movement_groan"
                : "discomfort_groan"
              : part.cue === "sob"
                ? "suppressed_sob"
                : part.cue === "sigh"
                  ? "nervous_sigh"
                  : part.cue === "gasp"
                    ? "sharp_gasp"
                    : "deep_breath";
        sound(part.cue, { breath: 0.4, gasp: 0.6, sigh: 0.45, groan: 0.55, cough: 0.7, sob: 0.5 }[part.cue], {
          subtype,
          overlapSec: part.cue === "breath" || part.cue === "gasp" ? 0.08 : 0,
        });
      }
      return;
    }

    // CRITICAL FIX: Expand numbers & medical abbreviations BEFORE splitting into breaths
    // so "5 mg" -> "five milligrams" stays together as one natural cohesive phrase!
    const expanded = sayable(part.text);
    const chunks = breaths(expanded, breathless);

    chunks.forEach((text, i) => {
      const jump = (rnd() - 0.5) * 2 * wander;
      const sylCount = text.split(/\s+/).reduce((s, w) => s + estimateSyllables(w), 0);
      // Breathless & exhausted patients progressively fade across phrases
      const fatigueDecay =
        state === "breathless" || state === "exhausted"
          ? clamp(1 - spokenIndex * (breathless >= 3 ? 0.07 : 0.035), 0.72, 1)
          : 1;
      const chunkFade = clamp(
        (breathless === 3 ? 0.55 : breathless === 2 ? 0.3 : state === "exhausted" ? 0.25 : 0) +
          (spokenIndex >= 2 && breathless >= 2 ? 0.12 : 0),
        0,
        0.75,
      );

      // Severe pain can produce sudden volume dips/swells; angry has sharp clipped emphasis
      const painSwell = state === "severe_pain" ? (rnd() < 0.35 ? 1.14 : 0.92) : 1;
      const angryClip = state === "angry" ? 1.06 : 1;

      items.push({
        kind: "say",
        text,
        speed: clamp(speed * angryClip * (1 + jump * 0.2), 0.62, 1.6),
        gain: baseGain * fatigueDecay * painSwell * (1 + jump * 0.12),
        lift: clamp(
          1 +
            (pain === 3 ? 0.04 : pain === 2 ? 0.015 : 0) * expr +
            (emotion === "frightened" || emotion === "anxious" ? 0.025 * expr : 0) +
            (state === "angry" ? -0.02 * expr : 0) +
            jump * 0.05,
          0.9,
          1.12,
        ),
        tremor,
        muffle: slurred ? 0.7 : mind === "drowsy" || mind === "postictal" ? 0.3 : 0,
        airy,
        fade: chunkFade,
      });
      spokenIndex++;

      const last = i === chunks.length - 1;
      if (last && pi === parts.length - 1) return;
      // A sound written in at this point stands in for the breath.
      if (last && "cue" in (parts[pi + 1] ?? {})) return pause(0.08);
      if (breathless >= 1 && (breathless >= 2 || /[.!?…]$/.test(text))) {
        pause(0.04);
        airIn(sylCount);
        pause(breathless === 3 ? 0.1 : 0.05);
      } else {
        const baseGap = /(?:…|\.\.\.)$/.test(text) ? 0.5 : /[.!?]$/.test(text) ? 0.26 : 0.12;
        pause(state === "angry" ? baseGap * 0.7 : state === "anxious" ? baseGap * 0.85 : baseGap);
      }
      if (mind === "expressive_aphasia") pause(0.55 + rnd() * 0.6);
      else if (mind === "drowsy" || mind === "postictal") pause(0.6 + rnd() * 0.7);
      else if (mind === "dementia" || mind === "delirium" || mind === "delirium_on_dementia") pause(0.3 + rnd() * 0.4);
      else if (state === "tearful" && rnd() < 0.35) pause(0.25 + rnd() * 0.3);
    });
  });
  return items;
}
