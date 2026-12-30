// Gives every patient, relative and colleague their own persistent voice and personality profile:
// two of the model's ten built-in speakers of the right sex are blended, nudged for age, and paired with
// consistent accent, baseline voice, traits, and emotional baselines for the entire encounter.

import type { Exam } from "../../types";
import type { WardTruthSheet } from "../types";

export interface Persona {
  sex: "M" | "F";
  age: number;
  /** main speaker, second speaker (0–4 women, 5–9 men) and how much of the main one to use */
  blend: [number, number, number];
  /** 1 = as recorded; children higher, older people a little lower */
  pitch: number;
  /** narrow the sound to a telephone line */
  phone?: boolean;
  /** Stable per-patient seed key for consistent non-verbal sound selection & anti-repetition */
  profileId?: string;
}

export interface PatientVoiceProfile {
  profileId: string;
  persona: Persona;
  accent: string;
  region: "UK" | "US";
  personality: string;
  baselineVoice: string;
  /** Individual speech characteristics (0–100) — never stereotyped */
  talkativeness: number;
  anxiety: number;
  breathlessness: number;
  fatigue: number;
  trust: number;
  /** Subtle per-patient natural pacing offset (0.92–1.08) */
  paceBias: number;
  /** Subtle per-patient baseline breathiness/rasp (0–0.35) */
  raspiness: number;
  /** Consistent subset of sound clip indices preferred for this patient */
  soundSeed: number;
}

export const SPEAKERS = [
  { id: "ai:0", label: "Woman 1" },
  { id: "ai:1", label: "Woman 2 (brighter)" },
  { id: "ai:2", label: "Woman 3" },
  { id: "ai:3", label: "Woman 4" },
  { id: "ai:4", label: "Woman 5 (deeper)" },
  { id: "ai:5", label: "Man 1" },
  { id: "ai:6", label: "Man 2 (deeper)" },
  { id: "ai:7", label: "Man 3" },
  { id: "ai:8", label: "Man 4 (brighter)" },
  { id: "ai:9", label: "Man 5 (deeper)" },
];

export const UK_ACCENTS = [
  "Northern English",
  "Southern English",
  "Scottish",
  "Welsh",
  "Midlands",
  "London",
  "West Country",
] as const;

export const US_ACCENTS = [
  "General American",
  "Northeast US",
  "Midwest US",
  "Southern US",
  "Pacific Coast",
] as const;

const PERSONALITY_PROFILES = [
  "Polite, stoic, minimises symptoms",
  "Direct, practical, worried about getting home",
  "Warm, descriptive, shares extra context",
  "Cautious at first, opens up with reassurance",
  "Anxious about serious illness, asks follow-up questions",
  "Quiet, matter-of-fact, answers concisely",
  "Independent, frustrated by feeling unwell",
  "Thoughtful, tries carefully to recall timelines",
] as const;

const BASELINE_VOICES = [
  "Soft, slightly raspy",
  "Warm, steady",
  "Clear, conversational",
  "Quiet, gentle",
  "Deep, measured",
  "Bright, brisk",
  "Low, unhurried",
] as const;

// Speakers in rough order from oldest- to youngest-sounding
const BY_AGE = { F: [4, 2, 0, 3, 1], M: [6, 9, 7, 5, 8] };

/** Small seeded generator, so a replay sounds the same as the first time. */
export function seeded(key: string): () => number {
  let a = 2166136261;
  for (const c of key) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function castVoice(key: string, sex: "M" | "F", age: number, o: { phone?: boolean; speaker?: string; avoid?: Persona } = {}): Persona {
  const rnd = seeded(key);
  const extra = o.phone ? { phone: true } : {};
  const chosen = SPEAKERS.findIndex((s) => s.id === o.speaker);
  if (chosen >= 0) return { sex: chosen < 5 ? "F" : "M", age, blend: [chosen, chosen, 1], pitch: 1, profileId: key, ...extra };
  if (age < 14) {
    // Children: a bright woman's voice, raised. Boys and girls sound alike before the voice breaks.
    const [a, b] = rnd() < 0.5 ? [1, 3] : [3, 1];
    return { sex: "F", age, blend: [a, b, 0.7], pitch: 1.2 - Math.max(3, age) * 0.01, profileId: key, ...extra };
  }
  const order = BY_AGE[sex].filter((s) => s !== o.avoid?.blend[0]);
  const centre = age >= 72 ? 0.6 : age >= 50 ? 1.6 : age >= 30 ? 2.4 : 3.2;
  const at = Math.max(0, Math.min(order.length - 1, Math.round(centre + (rnd() - 0.5) * 2.4)));
  const rest = order.filter((_, i) => i !== at);
  const second = rest[Math.floor(rnd() * rest.length)];
  const aged = age >= 80 ? -0.035 : age >= 65 ? -0.02 : age < 20 ? 0.04 : 0;
  return { sex, age, blend: [order[at], second, 0.62 + rnd() * 0.3], pitch: 1 + aged + (rnd() - 0.5) * 0.05, profileId: key, ...extra };
}

/** Generate a persistent, individualized voice & personality profile when creating or opening a Ward case. */
export function createPatientProfile(
  key: string,
  truth: Pick<WardTruthSheet, "age" | "sex" | "vitals" | "presentation" | "chiefComplaint">,
  exam: Exam = "step2ck",
  opts: { speaker?: string } = {},
): PatientVoiceProfile {
  const persona = castVoice(key, truth.sex, truth.age, { speaker: opts.speaker });
  const rnd = seeded(`${key}:profile`);
  const region: "UK" | "US" = exam === "msra_cps" ? "UK" : "US";
  const accentPool = region === "UK" ? UK_ACCENTS : US_ACCENTS;
  const accent = accentPool[Math.floor(rnd() * accentPool.length)];
  const personality = PERSONALITY_PROFILES[Math.floor(rnd() * PERSONALITY_PROFILES.length)];
  const baselineVoice = BASELINE_VOICES[Math.floor(rnd() * BASELINE_VOICES.length)];

  const rr = truth.vitals?.rr ?? 16;
  const spo2 = truth.vitals?.spo2 ?? 97;
  const hr = truth.vitals?.hr ?? 80;
  const breathlessLevel = truth.presentation?.breathless ?? (rr >= 32 || spo2 < 86 ? 3 : rr >= 26 || spo2 < 91 ? 2 : rr >= 21 || spo2 < 94 ? 1 : 0);
  const painLevel = truth.presentation?.pain ?? 0;

  const talkativeness = Math.round(35 + rnd() * 50);
  const anxiety = Math.min(95, Math.round(25 + rnd() * 30 + breathlessLevel * 12 + painLevel * 10 + (hr > 105 ? 10 : 0)));
  const breathlessness = Math.min(98, Math.round(breathlessLevel * 28 + rnd() * 14));
  const fatigue = Math.min(95, Math.round(20 + rnd() * 35 + (truth.age >= 70 ? 15 : 0) + breathlessLevel * 10));
  const trust = Math.round(42 + rnd() * 26);

  // Individualized pacing & raspiness (not stereotyped by age)
  const paceBias = Number((0.94 + rnd() * 0.12).toFixed(3));
  const raspiness = baselineVoice.includes("raspy") ? Number((0.18 + rnd() * 0.14).toFixed(3)) : Number((rnd() * 0.08).toFixed(3));

  return {
    profileId: key,
    persona,
    accent,
    region,
    personality,
    baselineVoice,
    talkativeness,
    anxiety,
    breathlessness,
    fatigue,
    trust,
    paceBias,
    raspiness,
    soundSeed: Math.floor(rnd() * 10_000),
  };
}
