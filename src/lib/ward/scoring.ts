// Pure scoring maths for the ward drills and encounters (no AI, fully testable).

import type { SctItem, WardEncounter, WardOrder, WardTruthSheet } from "./types";

// ---------------------------------------------------------------------------------------------
// Script concordance (aggregate scoring): your answer earns (panel votes for it) / (votes for the modal answer).

export const SCT_SCALE = [-2, -1, 0, 1, 2] as const;
export const SCT_LABELS = ["Much less likely", "Less likely", "No change", "More likely", "Much more likely"];

export function sctItemCredit(item: Pick<SctItem, "panel">, answerIndex: number | null | undefined): number {
  if (answerIndex == null || answerIndex < 0 || answerIndex > 4) return 0;
  const max = Math.max(...item.panel);
  return max > 0 ? item.panel[answerIndex] / max : 0;
}

/** Mean credit across items, 0–100. */
export function sctScore(items: Pick<SctItem, "panel">[], answers: (number | null)[]): number {
  if (!items.length) return 0;
  const total = items.reduce((s, it, i) => s + sctItemCredit(it, answers[i]), 0);
  return Math.round((total / items.length) * 100);
}

/** Normalises a panel to 10 votes (the model sometimes returns other totals). */
export function normalizePanel(raw: unknown): [number, number, number, number, number] {
  const arr = Array.isArray(raw) ? raw.slice(0, 5).map((n) => Math.max(0, Number(n) || 0)) : [];
  while (arr.length < 5) arr.push(0);
  const sum = arr.reduce((a, b) => a + b, 0);
  if (!sum) return [0, 0, 10, 0, 0];
  const scaled = arr.map((n) => Math.round((n / sum) * 10));
  const diff = 10 - scaled.reduce((a, b) => a + b, 0);
  scaled[scaled.indexOf(Math.max(...scaled))] += diff;
  return scaled as [number, number, number, number, number];
}

// ---------------------------------------------------------------------------------------------
// Bayes

export const toOdds = (p: number) => p / (1 - p);
export const toProb = (o: number) => o / (1 + o);
const clampP = (p: number) => Math.min(0.999, Math.max(0.001, p));

export function posttest(pretest: number, lr: number): number {
  return toProb(toOdds(clampP(pretest)) * Math.max(0, lr));
}

/** Brier score for a probability estimate against the reference (0 = perfect, 1 = worst). */
export function brier(estimate: number, reference: number): number {
  return Math.round((estimate - reference) ** 2 * 1000) / 1000;
}

export function thresholdDecision(p: number, testThreshold: number, treatThreshold: number): "stop" | "test" | "treat" {
  if (p < testThreshold) return "stop";
  if (p >= treatThreshold) return "treat";
  return "test";
}

// ---------------------------------------------------------------------------------------------
// Encounters

const norm = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/ae/g, "e")
    .replace(/oe/g, "e")
    .trim()} `;

/** Loose "is this the same diagnosis" check (spelling, word order and extra words tolerated). */
export function sameDiagnosis(a: string, b: string): boolean {
  const A = norm(a);
  const B = norm(b);
  if (!A.trim() || !B.trim()) return false;
  if (A.includes(B) || B.includes(A)) return true;
  const wa = new Set(A.trim().split(" ").filter((w) => w.length > 3));
  const wb = B.trim().split(" ").filter((w) => w.length > 3);
  if (!wa.size || !wb.length) return false;
  const hit = wb.filter((w) => wa.has(w)).length;
  return hit / Math.max(wa.size, wb.length) >= 0.6;
}

/** Share of the orders that were useful (returned something abnormal or matched a key action). */
export function orderEfficiency(orders: Pick<WardOrder, "label" | "abnormal">[], truth: Pick<WardTruthSheet, "keyActions">): number {
  if (!orders.length) return 0;
  const useful = orders.filter((o) => o.abnormal || truth.keyActions.some((k) => sameDiagnosis(k, o.label) || norm(k).includes(norm(o.label).trim()))).length;
  return Math.round((useful / orders.length) * 100);
}

export function missedMustNotMiss(truth: Pick<WardTruthSheet, "ddx">, listed: string[]): string[] {
  return truth.ddx.mustNotMiss.filter((m) => !listed.some((l) => sameDiagnosis(l, m)));
}

/** Random modifier for "Realistic" encounters: clean 30%, domino 25%, multimorbid 25%, framing trap 20%. */
export function rollModifier(r = Math.random()): WardEncounter["modifier"] {
  if (r < 0.3) return "clean";
  if (r < 0.55) return "causal_domino";
  if (r < 0.8) return "multimorbid_collision";
  return "framing_trap";
}

// ---------------------------------------------------------------------------------------------
// Telemetry

export interface WardStats {
  encounters: number;
  avgScore: number | null;
  diagnosisRate: number | null;
  mustNotMissCatch: number | null;
  secondaryCatch: number | null;
  avgEfficiency: number | null;
  sctDrills: number;
  sctAvg: number | null;
  bayesDrills: number;
  bayesBrier: number | null;
  synthesisDrills: number;
  synthesisAvg: number | null;
  byModifier: { modifier: string; n: number; avg: number }[];
  recent: { id: string; topic: string; score: number; at: number; mode: string }[];
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export function summarizeWardStats(list: WardEncounter[]): WardStats {
  const done = list.filter((e) => e.status === "done");
  const cases = done.filter((e) => (e.mode === "disclosure" || e.mode === "trajectory_48h") && e.evaluation);
  const sct = done.filter((e) => e.drill?.kind === "sct" && typeof (e.drill as { score?: number }).score === "number");
  const bay = done.filter((e) => e.drill?.kind === "bayesian" && typeof (e.drill as { brier?: number }).brier === "number");
  const syn = done.filter((e) => e.drill?.kind === "synthesis" && (e.drill as { grade?: unknown }).grade);
  const mnm = cases.filter((e) => e.truth?.ddx.mustNotMiss.length);
  const sec = cases.filter((e) => e.truth?.secondaryDiagnosis);
  const byMod = new Map<string, number[]>();
  for (const c of cases) byMod.set(c.modifier, [...(byMod.get(c.modifier) ?? []), c.evaluation!.score]);
  return {
    encounters: cases.length,
    avgScore: avg(cases.map((c) => c.evaluation!.score)),
    diagnosisRate: cases.length ? Math.round((cases.filter((c) => c.evaluation!.diagnosisCorrect).length / cases.length) * 100) : null,
    mustNotMissCatch: mnm.length
      ? Math.round(
          (mnm.reduce((s, c) => s + Math.max(0, 1 - c.evaluation!.missedMustNotMiss.length / Math.max(1, c.truth!.ddx.mustNotMiss.length)), 0) / mnm.length) * 100,
        )
      : null,
    secondaryCatch: sec.length ? Math.round((sec.filter((c) => c.evaluation!.caughtSecondary).length / sec.length) * 100) : null,
    avgEfficiency: avg(cases.map((c) => c.evaluation!.efficiency)),
    sctDrills: sct.length,
    sctAvg: avg(sct.map((e) => (e.drill as { score: number }).score)),
    bayesDrills: bay.length,
    bayesBrier: bay.length ? Math.round((bay.reduce((s, e) => s + (e.drill as { brier: number }).brier, 0) / bay.length) * 1000) / 1000 : null,
    synthesisDrills: syn.length,
    synthesisAvg: avg(syn.map((e) => (e.drill as { grade: { score: number } }).grade.score)),
    byModifier: [...byMod.entries()].map(([modifier, s]) => ({ modifier, n: s.length, avg: avg(s) ?? 0 })),
    recent: cases
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8)
      .map((c) => ({ id: c.id, topic: c.truth?.title || c.topic, score: c.evaluation!.score, at: c.updatedAt, mode: c.mode })),
  };
}
