// Per-patient non-verbal sound pool with subtype variation and sliding-window anti-repetition.
// Keeps each patient's breaths, coughs, groans, sighs, gasps and sobs consistent across an encounter
// while avoiding recognisable sample repetition.

import { seeded, type Persona } from "./casting";
import type { SoundName, SoundSubtype } from "./performance";
import sounds from "./sounds.json";

export interface SoundDescriptor {
  n: string;
  sex: string;
  at: number;
  len: number;
  v?: number;
}

export interface SoundVariationSpec {
  clipIndex: number;
  clip: SoundDescriptor;
  subtype: SoundSubtype;
  /** Combined pitch/speed shift relative to the base clip */
  pitchRatio: number;
  /** Gain multiplier */
  gainScale: number;
  /** Optional low-pass cutoff (Hz) to distinguish muffled/productive vs crisp/dry sounds */
  lowPassHz?: number;
  /** Optional high-pass cutoff (Hz) */
  highPassHz?: number;
  /** Trim fraction (0.45..1.0) for shallow vs deep breaths or interrupted coughs */
  trimRatio: number;
}

const SUBTYPE_DSP: Record<
  SoundSubtype,
  { pitchBias: number; gainScale: number; lowPassHz?: number; highPassHz?: number; trimRatio: number }
> = {
  shallow_breath: { pitchBias: 1.07, gainScale: 0.78, highPassHz: 320, trimRatio: 0.62 },
  deep_breath: { pitchBias: 0.93, gainScale: 1.02, lowPassHz: 3600, trimRatio: 1.0 },
  effortful_breath: { pitchBias: 0.96, gainScale: 1.15, lowPassHz: 4200, trimRatio: 0.95 },
  dry_cough: { pitchBias: 1.08, gainScale: 0.95, highPassHz: 400, trimRatio: 0.72 },
  productive_cough: { pitchBias: 0.89, gainScale: 1.08, lowPassHz: 2600, trimRatio: 1.0 },
  interrupted_cough: { pitchBias: 1.04, gainScale: 0.92, trimRatio: 0.56 },
  discomfort_groan: { pitchBias: 1.0, gainScale: 0.88, lowPassHz: 2800, trimRatio: 0.85 },
  movement_groan: { pitchBias: 1.06, gainScale: 1.1, trimRatio: 0.95 },
  suppressed_sob: { pitchBias: 1.03, gainScale: 0.82, lowPassHz: 3000, trimRatio: 0.8 },
  nervous_sigh: { pitchBias: 1.04, gainScale: 0.85, highPassHz: 280, trimRatio: 0.82 },
  sharp_gasp: { pitchBias: 1.06, gainScale: 1.08, highPassHz: 350, trimRatio: 0.78 },
  swallow: { pitchBias: 0.86, gainScale: 0.52, lowPassHz: 1400, trimRatio: 0.45 },
  throat_clear: { pitchBias: 0.95, gainScale: 0.72, lowPassHz: 2400, trimRatio: 0.52 },
};

const DEFAULT_SUBTYPE: Record<SoundName, SoundSubtype> = {
  breath: "deep_breath",
  gasp: "sharp_gasp",
  cough: "dry_cough",
  groan: "discomfort_groan",
  sigh: "nervous_sigh",
  sob: "suppressed_sob",
};

/** Tracks recent clip selections per patient profile so the same sample doesn't repeat back-to-back. */
export class SoundAntiRepetitionPool {
  private readonly recentByPatient = new Map<string, string[]>();
  private readonly windowSize: number;

  constructor(windowSize = 4) {
    this.windowSize = windowSize;
  }

  /** Total effective catalog capacity across base clips × acoustic subtypes. */
  static effectiveCatalogSize(): number {
    // Each of the 38 recordings supports 5 calibrated acoustic variants (~190 distinct non-verbal sounds)
    return sounds.length * 5;
  }

  reset(profileKey?: string): void {
    if (profileKey) this.recentByPatient.delete(profileKey);
    else this.recentByPatient.clear();
  }

  select(
    name: SoundName,
    who: Persona,
    pick: number,
    subtype?: SoundSubtype,
    depth = 1,
  ): SoundVariationSpec | null {
    const indexed = (sounds as SoundDescriptor[])
      .map((clip, clipIndex) => ({ clip, clipIndex }))
      .filter(({ clip }) => clip.n === name);
    if (!indexed.length) return null;

    // Prefer clips matching this speaker's blend, else same sex, else all
    const own = indexed.filter(({ clip }) => typeof clip.v === "number" && who.blend.slice(0, 2).includes(clip.v));
    const same = indexed.filter(({ clip }) => clip.sex === who.sex);
    const basePool = own.length ? own : same.length ? same : indexed;

    const patientKey = who.profileId || `${who.sex}:${who.blend.join(",")}`;
    const recent = this.recentByPatient.get(patientKey) ?? [];
    const chosenSubtype = subtype ?? DEFAULT_SUBTYPE[name];

    // Give each patient a stable deterministic ordering of their preferred clips
    const orderRnd = seeded(`${patientKey}:pool:${name}`);
    const orderedPool = [...basePool].sort((a, b) => {
      const ha = ((a.clipIndex + 1) * 2654435761) ^ Math.floor(orderRnd() * 1e6);
      const hb = ((b.clipIndex + 1) * 2654435761) ^ Math.floor(orderRnd() * 1e6);
      return (ha & 0xffff) - (hb & 0xffff);
    });

    // Prefer a clip not in the recent cooldown window
    const startIdx = Math.min(orderedPool.length - 1, Math.floor(Math.max(0, Math.min(0.9999, pick)) * orderedPool.length));
    let selected = orderedPool[startIdx];
    for (let offset = 0; offset < orderedPool.length; offset++) {
      const cand = orderedPool[(startIdx + offset) % orderedPool.length];
      const sig = `${cand.clipIndex}:${chosenSubtype}`;
      if (!recent.includes(sig)) {
        selected = cand;
        break;
      }
    }

    const sig = `${selected.clipIndex}:${chosenSubtype}`;
    const nextRecent = [...recent.slice(-(this.windowSize - 1)), sig];
    this.recentByPatient.set(patientKey, nextRecent);

    const mod = SUBTYPE_DSP[chosenSubtype];
    const sexShift = selected.clip.sex === who.sex ? 1 : who.sex === "M" ? 0.72 : 1.3;
    const microJitter = 0.96 + (pick % 1) * 0.08;
    const pitchRatio = sexShift * who.pitch * mod.pitchBias * microJitter * (depth > 1 ? 0.97 : depth < 0.8 ? 1.03 : 1);

    return {
      clipIndex: selected.clipIndex,
      clip: selected.clip,
      subtype: chosenSubtype,
      pitchRatio,
      gainScale: mod.gainScale * Math.max(0.65, Math.min(1.25, depth)),
      lowPassHz: mod.lowPassHz,
      highPassHz: mod.highPassHz,
      trimRatio: Math.max(0.4, Math.min(1, mod.trimRatio * Math.max(0.75, Math.min(1.1, depth)))),
    };
  }
}
