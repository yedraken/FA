// Pure scoring maths for the ward drills and encounters (no AI, fully testable).

import type { BayesianDrillRecord, SctItem, WardEncounter, WardModifier, WardOrder, WardTruthSheet, WardVitals } from "./types";

// ---------------------------------------------------------------------------------------------
// Early Warning Scores (NEWS2 — Royal College of Physicians UK; MEWS — US/international)

export function parseSystolicBp(bp: string | undefined): number {
  const m = String(bp ?? "").match(/(\d{2,3})/);
  return m ? Number(m[1]) : 120;
}

export function parseDiastolicBp(bp: string | undefined): number {
  const m = String(bp ?? "").match(/\d{2,3}\s*\/\s*(\d{2,3})/);
  return m ? Number(m[1]) : 75;
}

export interface News2Result {
  score: number;
  risk: "low" | "low-medium" | "medium" | "high";
  singleRed: boolean;
}

/** Official RCP NEWS2 (Scale 1). */
export function computeNews2(v: WardVitals): News2Result {
  const sbp = parseSystolicBp(v.bp);
  const rrPts = v.rr <= 8 || v.rr >= 25 ? 3 : v.rr >= 21 ? 2 : v.rr <= 11 ? 1 : 0;
  const spo2Pts = v.spo2 <= 91 ? 3 : v.spo2 <= 93 ? 2 : v.spo2 <= 95 ? 1 : 0;
  const o2Pts = v.o2 ? 2 : 0;
  const sbpPts = sbp <= 90 || sbp >= 220 ? 3 : sbp <= 100 ? 2 : sbp <= 110 ? 1 : 0;
  const hrPts = v.hr <= 40 || v.hr >= 131 ? 3 : v.hr >= 111 ? 2 : v.hr <= 50 || v.hr >= 91 ? 1 : 0;
  const gcsPts = v.gcs != null && v.gcs < 15 ? 3 : 0;
  const tempPts = v.temp <= 35.0 ? 3 : v.temp >= 39.1 ? 2 : v.temp <= 36.0 || v.temp >= 38.1 ? 1 : 0;

  const parts = [rrPts, spo2Pts, o2Pts, sbpPts, hrPts, gcsPts, tempPts];
  const score = parts.reduce((a, b) => a + b, 0);
  const singleRed = parts.some((p) => p === 3);
  const risk: News2Result["risk"] = score >= 7 ? "high" : score >= 5 ? "medium" : singleRed ? "low-medium" : "low";
  return { score, risk, singleRed };
}

/** Modified Early Warning Score (MEWS, 0–14). */
export function computeMews(v: WardVitals): number {
  const sbp = parseSystolicBp(v.bp);
  const sbpPts = sbp <= 70 ? 3 : sbp <= 80 || sbp >= 200 ? 2 : sbp <= 100 ? 1 : 0;
  const hrPts = v.hr >= 130 ? 3 : v.hr <= 40 || v.hr >= 111 ? 2 : v.hr <= 50 || v.hr >= 101 ? 1 : 0;
  const rrPts = v.rr >= 30 ? 3 : v.rr < 9 || v.rr >= 21 ? 2 : v.rr >= 15 ? 1 : 0;
  const tempPts = v.temp < 35.0 || v.temp >= 38.5 ? 2 : 0;
  const gcs = v.gcs ?? 15;
  const avpuPts = gcs <= 8 ? 3 : gcs <= 12 ? 2 : gcs < 15 ? 1 : 0;
  return sbpPts + hrPts + rrPts + tempPts + avpuPts;
}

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
// Telemetry & Adaptive Blind-Spot Profile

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
  const cases = done.filter((e) => (e.mode === "disclosure" || e.mode === "trajectory_48h" || e.mode === "speed_hx") && e.evaluation);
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

export interface WardBlindSpotProfile {
  totalCases: number;
  recurringMissedMustNotMiss: { name: string; count: number }[];
  recurringSafetyIssues: { issue: string; count: number }[];
  framingTrapStats: { total: number; anchored: number };
  dominoStats: { total: number; missed: number };
  biasNotes: string[];
  bayesBias: { n: number; meanSignedErrorPct: number; avgBrier: number; direction: "over" | "under" | "calibrated"; summary: string } | null;
  summaryBullets: string[];
  recommendedDrill: {
    topic: string;
    modifier: WardModifier | "realistic";
    focusReason: string;
    label: string;
  } | null;
}

function countNormalized(items: string[]): { label: string; count: number }[] {
  const groups: { label: string; count: number }[] = [];
  for (const raw of items) {
    const clean = raw.trim();
    if (!clean) continue;
    const hit = groups.find((g) => sameDiagnosis(g.label, clean) || g.label.toLowerCase() === clean.toLowerCase());
    if (hit) hit.count++;
    else groups.push({ label: clean, count: 1 });
  }
  return groups.sort((a, b) => b.count - a.count);
}

/** Aggregates recurring diagnostic, safety, cognitive-bias, and calibration blind spots across all finished encounters. */
export function analyzeWardBlindSpots(list: WardEncounter[]): WardBlindSpotProfile {
  const done = list.filter((e) => e.status === "done");
  const cases = done.filter((e) => (e.mode === "disclosure" || e.mode === "trajectory_48h" || e.mode === "speed_hx") && e.evaluation);
  const bayesDrills = done
    .map((e) => e.drill)
    .filter((d): d is BayesianDrillRecord => !!d && d.kind === "bayesian" && typeof d.studentPretest === "number" && typeof d.brier === "number");

  const missedRaw: string[] = [];
  const safetyRaw: string[] = [];
  const biasNotes: string[] = [];
  let framingTotal = 0;
  let framingAnchored = 0;
  let dominoTotal = 0;
  let dominoMissed = 0;
  let worstTopic = "";
  let worstScore = 101;

  for (const c of cases) {
    const ev = c.evaluation!;
    for (const m of ev.missedMustNotMiss ?? []) missedRaw.push(m);
    for (const s of ev.safetyIssues ?? []) safetyRaw.push(s);
    if (ev.biasNotes?.trim()) biasNotes.push(ev.biasNotes.trim());
    if (c.modifier === "framing_trap") {
      framingTotal++;
      const bn = (ev.biasNotes ?? "").toLowerCase();
      const anchored = !ev.diagnosisCorrect || /anchor|accept(?:ed)? the (?:handoff|sign-?out)|missed the discordant|fell for/.test(bn);
      if (anchored && !/avoided anchoring|did not anchor|resisted anchoring|caught the discordant/.test(bn)) {
        framingAnchored++;
      }
    }
    if (c.truth?.secondaryDiagnosis || c.modifier === "causal_domino") {
      dominoTotal++;
      if (ev.caughtSecondary === false) dominoMissed++;
    }
    if (ev.score < worstScore) {
      worstScore = ev.score;
      worstTopic = c.truth?.diagnosis || c.topic;
    }
  }

  const recurringMissedMustNotMiss = countNormalized(missedRaw)
    .slice(0, 6)
    .map((x) => ({ name: x.label, count: x.count }));
  const recurringSafetyIssues = countNormalized(safetyRaw)
    .slice(0, 6)
    .map((x) => ({ issue: x.label, count: x.count }));

  let bayesBias: WardBlindSpotProfile["bayesBias"] = null;
  if (bayesDrills.length > 0) {
    const signed = bayesDrills.map((d) => (d.studentPretest! - d.drill.referencePretest) * 100);
    const meanSignedErrorPct = Math.round(signed.reduce((a, b) => a + b, 0) / signed.length);
    const avgBrier = Math.round((bayesDrills.reduce((a, d) => a + (d.brier ?? 0), 0) / bayesDrills.length) * 1000) / 1000;
    const direction: "over" | "under" | "calibrated" = meanSignedErrorPct >= 8 ? "over" : meanSignedErrorPct <= -8 ? "under" : "calibrated";
    const summary =
      direction === "over"
        ? `Over-estimates pre-test probability by +${meanSignedErrorPct}% on average (Brier ${avgBrier})`
        : direction === "under"
          ? `Under-estimates pre-test probability by ${meanSignedErrorPct}% on average (Brier ${avgBrier})`
          : `Pre-test probability is well-calibrated (${meanSignedErrorPct >= 0 ? "+" : ""}${meanSignedErrorPct}%, Brier ${avgBrier})`;
    bayesBias = { n: bayesDrills.length, meanSignedErrorPct, avgBrier, direction, summary };
  }

  const summaryBullets: string[] = [];
  if (framingTotal > 0 && framingAnchored > 0) {
    summaryBullets.push(`Anchored on handover in ${framingAnchored}/${framingTotal} framing-trap case${framingTotal === 1 ? "" : "s"}`);
  }
  if (recurringSafetyIssues.length > 0) {
    const top = recurringSafetyIssues[0];
    summaryBullets.push(`Safety pitfall: ${top.issue}${top.count > 1 ? ` (${top.count}×)` : ""}`);
  }
  if (recurringMissedMustNotMiss.length > 0) {
    const top = recurringMissedMustNotMiss[0];
    summaryBullets.push(`Missed ⚑ must-not-miss: ${top.name}${top.count > 1 ? ` (${top.count}×)` : ""}`);
  }
  if (dominoTotal > 0 && dominoMissed > 0) {
    summaryBullets.push(`Missed secondary causal domino in ${dominoMissed}/${dominoTotal} case${dominoTotal === 1 ? "" : "s"}`);
  }
  if (bayesBias && bayesBias.direction !== "calibrated") {
    summaryBullets.push(bayesBias.summary);
  }

  let recommendedDrill: WardBlindSpotProfile["recommendedDrill"] = null;
  if (cases.length > 0 || bayesDrills.length > 0) {
    if (framingTotal > 0 && framingAnchored > 0) {
      const target = recurringMissedMustNotMiss[0]?.name || worstTopic || "acute medical admission";
      recommendedDrill = {
        topic: target,
        modifier: "framing_trap",
        focusReason: `Student anchored on sign-out framing in ${framingAnchored}/${framingTotal} framing traps. Engineer a realistic framing trap with a subtle discordant clue and do NOT telegraph the twist.`,
        label: `Drill framing-trap resistance (${target})`,
      };
    } else if (recurringSafetyIssues.length > 0) {
      const safety = recurringSafetyIssues[0].issue;
      const target = worstTopic || recurringMissedMustNotMiss[0]?.name || "acute inpatient instability";
      recommendedDrill = {
        topic: target,
        modifier: "multimorbid_collision",
        focusReason: `Student had recurring safety issue: "${safety}". Silently build a case with home meds/comorbidities that tests avoiding this exact safety trap.`,
        label: `Drill safety & med-rec trap (${target})`,
      };
    } else if (recurringMissedMustNotMiss.length > 0) {
      const killer = recurringMissedMustNotMiss[0].name;
      recommendedDrill = {
        topic: killer,
        modifier: "clean",
        focusReason: `Student repeatedly missed "${killer}" on their ⚑ must-not-miss list. Present an undifferentiated complaint where "${killer}" must be actively screened and ruled in/out.`,
        label: `Drill ⚑ killer catch (${killer})`,
      };
    } else if (dominoTotal > 0 && dominoMissed > 0) {
      const target = worstTopic || "DKA or acute sepsis";
      recommendedDrill = {
        topic: target,
        modifier: "causal_domino",
        focusReason: `Student missed secondary complications in ${dominoMissed}/${dominoTotal} domino cases. Build a case where a mechanistically linked secondary complication emerges after initial admission.`,
        label: `Drill causal domino catch (${target})`,
      };
    } else if (worstTopic) {
      recommendedDrill = {
        topic: worstTopic,
        modifier: "realistic",
        focusReason: `Reinforce clinical reasoning on "${worstTopic}" (lowest recent case score ${worstScore}/100).`,
        label: `Re-drill weakest case (${worstTopic})`,
      };
    }
  }

  return {
    totalCases: cases.length,
    recurringMissedMustNotMiss,
    recurringSafetyIssues,
    framingTrapStats: { total: framingTotal, anchored: framingAnchored },
    dominoStats: { total: dominoTotal, missed: dominoMissed },
    biasNotes: biasNotes.slice(-4),
    bayesBias,
    summaryBullets,
    recommendedDrill,
  };
}

