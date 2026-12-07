// Encounter engine: starting a case, dynamic physiology, branched clock nodes, serial repeat-lab trends,
// two-stage bedside visual exhibits, and home medication reconciliation. Pure functions over WardEncounter so they're testable.

import { getOne } from "../db/qbankDb";
import { examOf, type Exam, type OrganSystem } from "../types";
import { uid } from "../util/id";
import { buildBedsideGraphSpec, defaultBedsideExhibitCaption, detectBedsideExhibitKind } from "./bedsideExhibits";
import { curatedLinksFor, CURATED_LINKS } from "./ddxCatalog";
import { ORDER_CATALOG, findResult, orderDef } from "./orderCatalog";
import { computeMews, computeNews2, parseDiastolicBp, parseSystolicBp, rollModifier } from "./scoring";
import { compileWardEncounter, questionTopic } from "./service";
import { getBridge, loadCatalog, putEncounter } from "./store";
import type {
  CausalLink,
  MedRecDecision,
  VitalsEntry,
  WardClockNode,
  WardEncounter,
  WardModifier,
  WardOrder,
  WardTruthSheet,
  WardTurn,
  WardVitals,
} from "./types";

export interface StartOptions {
  topic?: string;
  questionId?: string;
  ddxId?: string;
  linkId?: string;
  chainId?: string;
  mode: "disclosure" | "trajectory_48h";
  modifier: WardModifier | "realistic";
  exam?: Exam;
  blindSpotFocus?: string;
  signal?: AbortSignal;
}

export function toVitalsEntry(v: WardVitals, atMin: number, note?: string): VitalsEntry {
  const clean: WardVitals = {
    hr: Math.round(v.hr),
    bp: v.bp || "120/80",
    rr: Math.round(v.rr),
    spo2: Math.round(v.spo2),
    temp: Math.round(v.temp * 10) / 10,
    ...(v.gcs != null ? { gcs: Math.round(v.gcs) } : {}),
    ...(v.o2 != null ? { o2: v.o2 } : {}),
  };
  return {
    ...clean,
    atMin,
    ...(note ? { note } : {}),
    news2: computeNews2(clean).score,
    mews: computeMews(clean),
  };
}

/** Backwards-compatible accessor returning at least the admission vitals row. */
export function getVitalsLog(enc: WardEncounter): VitalsEntry[] {
  if (enc.vitalsLog && enc.vitalsLog.length > 0) return enc.vitalsLog;
  const base = enc.revealedVitals ?? enc.truth?.vitals;
  return base ? [toVitalsEntry(base, 0, "Admission")] : [];
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function applyVitalsDelta(base: WardVitals, delta?: Partial<WardVitals>): WardVitals {
  if (!delta) return base;
  return {
    hr: delta.hr != null && Number.isFinite(delta.hr) ? clamp(Math.round(delta.hr), 30, 220) : base.hr,
    bp: typeof delta.bp === "string" && /\d+\s*\/\s*\d+/.test(delta.bp) ? delta.bp.trim() : base.bp,
    rr: delta.rr != null && Number.isFinite(delta.rr) ? clamp(Math.round(delta.rr), 6, 48) : base.rr,
    spo2: delta.spo2 != null && Number.isFinite(delta.spo2) ? clamp(Math.round(delta.spo2), 60, 100) : base.spo2,
    temp: delta.temp != null && Number.isFinite(delta.temp) ? clamp(Math.round(delta.temp * 10) / 10, 33.0, 42.0) : base.temp,
    ...(delta.gcs != null || base.gcs != null ? { gcs: clamp(Math.round(delta.gcs ?? base.gcs ?? 15), 3, 15) } : {}),
    ...(delta.o2 != null || base.o2 != null ? { o2: delta.o2 ?? base.o2 } : {}),
  };
}

function shiftBp(bp: string, dSys: number, dDia: number): string {
  const sys = clamp(Math.round(parseSystolicBp(bp) + dSys), 55, 240);
  const dia = clamp(Math.round(parseDiastolicBp(bp) + dDia), 30, 140);
  return `${sys}/${Math.min(dia, sys - 15)}`;
}

async function findLink(linkId?: string, chainId?: string, ddxSchemaLinks: CausalLink[] = []): Promise<CausalLink | undefined> {
  if (!linkId) return undefined;
  const cur = CURATED_LINKS.find((l) => l.id === linkId);
  if (cur) {
    const { schemaIds: _s, ...l } = cur;
    return l;
  }
  const fromSchema = ddxSchemaLinks.find((l) => l.id === linkId);
  if (fromSchema) return fromSchema;
  if (chainId) {
    const b = await getBridge(chainId);
    return [...(b?.downstreamChains ?? []), ...(b?.upstreamTriggers ?? [])].find((l) => l.id === linkId);
  }
  return undefined;
}

/** Compiles the hidden truth sheet and saves a new active encounter. */
export async function startEncounter(o: StartOptions): Promise<WardEncounter> {
  const q = o.questionId ? await getOne("questions", o.questionId) : undefined;
  const catalog = await loadCatalog();
  const schema = o.ddxId ? catalog.find((s) => s.id === o.ddxId) : undefined;
  const link = await findLink(o.linkId, o.chainId, schema?.causalLinks);
  const blind = o.modifier === "realistic" && !link;
  const modifier: WardModifier = link ? "causal_domino" : o.modifier === "realistic" ? rollModifier() : o.modifier;
  const qt = q ? questionTopic(q) : undefined;
  const topic = o.topic || qt?.topic || schema?.presentingProblem || link?.fromTopic || "an acute medical admission";
  const domino = modifier === "causal_domino" && !link ? curatedLinksFor(topic)[0] : link;
  const exam = o.exam ?? (q ? examOf(q) : "step1");
  const truth = await compileWardEncounter({
    mode: o.mode,
    modifier,
    topic,
    context: [qt?.context, schema ? `Presenting problem: ${schema.presentingProblem}` : ""].filter(Boolean).join("\n") || undefined,
    exam,
    schema,
    link: domino,
    blindSpotFocus: o.blindSpotFocus,
    signal: o.signal,
  });
  const now = Date.now();
  const enc: WardEncounter = {
    id: uid("ward"),
    mode: o.mode,
    ...(q ? { questionId: q.id } : {}),
    topic,
    system: (q?.system ?? schema?.system ?? "Multisystem") as OrganSystem,
    exam,
    modifier,
    blindModifier: blind,
    ...(o.blindSpotFocus ? { blindSpotFocus: o.blindSpotFocus } : {}),
    status: "active",
    truth,
    clockMin: 0,
    turns: [{ id: uid("t"), atMin: 0, kind: "system", input: "Page", reply: `📟 ${truth.handoff}` }],
    orders: [],
    revealedVitals: truth.vitals,
    vitalsLog: [toVitalsEntry(truth.vitals, 0, "Admission")],
    medRec: [],
    createdAt: now,
    updatedAt: now,
  };
  return putEncounter(enc);
}

// ---------------------------------------------------------------------------------------------
// Stabilization & Dynamic Physiology

const STOP = new Set(["the", "and", "for", "with", "from", "into", "patient", "give", "start", "check", "order", "obtain", "send", "perform", "administer", "initiate", "early", "urgent", "immediate"]);

function actionTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

function actionMatches(studentText: string, target: string): boolean {
  const st = studentText.toLowerCase();
  const toks = actionTokens(target);
  if (!toks.length) return false;
  let hits = 0;
  for (const t of toks) if (st.includes(t)) hits++;
  return hits >= Math.min(2, toks.length) || hits / toks.length >= 0.5;
}

function dangerousActionTriggered(enc: WardEncounter, danger: string, studentBlob: string): boolean {
  const treatTurns = (enc.turns ?? []).filter((t) => t.kind === "treat");
  // Handle conditional safety traps like "Start insulin without potassium replacement" or "Beta-blocker before alpha-blockade"
  const cond = danger.match(/^(.+?)\s+(?:without|before|instead of)\s+(.+)$/i);
  if (cond) {
    const [, riskyAct, requiredGuard] = cond;
    const didRisky = treatTurns.some((t) => actionMatches(t.input, riskyAct));
    const didGuard = actionMatches(studentBlob, requiredGuard);
    return didRisky && !didGuard;
  }
  // Ignore "Hold X" / "Delay X" / "Miss X" omissions when checking positive treat turns unless the student explicitly typed it
  return treatTurns.some((t) => actionMatches(t.input, danger));
}

/**
 * Determines whether the student has meaningfully stabilized the patient before a clock milestone:
 * checks matches against truth.keyActions / node.expectedActions and penalizes safety-flagged dangerous actions.
 */
export function isPatientStabilized(enc: WardEncounter, node?: WardClockNode): boolean {
  const truth = enc.truth;
  if (!truth) return false;
  const actionTurns = (enc.turns ?? []).filter((t) => t.kind === "treat" || t.kind === "escalate" || t.kind === "medrec" || t.kind === "order");
  const studentBlob = [
    ...actionTurns.map((t) => t.input),
    ...(enc.orders ?? []).map((o) => o.label),
    ...(enc.medRec ?? []).map((m) => `${m.decision} ${m.med} ${m.note ?? ""}`),
  ].join(" | ");

  const hadDanger =
    actionTurns.some((t) => !!t.safety) ||
    (truth.dangerousActions ?? []).some((d) => dangerousActionTriggered(enc, d, studentBlob));
  if (hadDanger) return false;

  const targets = [...(node?.expectedActions ?? []), ...(truth.keyActions ?? [])];
  if (!targets.length) return actionTurns.some((t) => t.kind === "treat" || t.kind === "escalate");

  const matched = targets.filter((t) => actionMatches(studentBlob, t)).length;
  const hasTreat = (enc.turns ?? []).some((t) => t.kind === "treat" || t.kind === "escalate" || t.kind === "medrec");
  return hasTreat && matched >= Math.min(2, targets.length);
}

/** Updates live vitals & appends a flowsheet row when a treatment or dangerous action occurs. */
export function applyTreatmentPhysiology(
  enc: WardEncounter,
  inputText: string,
  opts?: { safety?: string; vitalsDelta?: Partial<WardVitals> },
): WardEncounter {
  const cur = enc.revealedVitals ?? enc.truth?.vitals;
  if (!cur) return enc;

  let nextV: WardVitals = { ...cur };
  let changed = false;
  let note = inputText.slice(0, 40);

  if (opts?.vitalsDelta && Object.keys(opts.vitalsDelta).length > 0) {
    nextV = applyVitalsDelta(cur, opts.vitalsDelta);
    changed = true;
  } else {
    const s = inputText.toLowerCase();
    const sbp = parseSystolicBp(cur.bp);
    if (opts?.safety) {
      nextV = {
        ...nextV,
        hr: clamp(cur.hr + 12, 35, 200),
        bp: shiftBp(cur.bp, -10, -6),
      };
      note = `⚠ ${inputText.slice(0, 32)}`;
      changed = true;
    } else {
      if (/fluid|bolus|saline|crystalloid|hartmann|ringer|lactated|plasmalyte|ivf|resuscitat/.test(s)) {
        if (sbp < 115) nextV.bp = shiftBp(nextV.bp, 12, 6);
        if (nextV.hr > 95) nextV.hr = clamp(nextV.hr - 10, 60, 200);
        changed = true;
      }
      if (/oxygen|\bo2\b|nasal cannula|non[- ]rebreather|mask|venturi|hfnc|niv|bipap|cpap/.test(s)) {
        nextV.o2 = true;
        if (nextV.spo2 < 96) nextV.spo2 = clamp(nextV.spo2 + 5, 60, 98);
        if (nextV.rr > 20) nextV.rr = clamp(nextV.rr - 3, 12, 44);
        changed = true;
      }
      if (/paracetamol|acetaminophen|ibuprofen|antipyretic|cooling/.test(s) && nextV.temp >= 37.8) {
        nextV.temp = clamp(Math.round((nextV.temp - 0.7) * 10) / 10, 36.2, 42);
        changed = true;
      }
      if (/beta[- ]?blocker|metoprolol|esmolol|bisoprolol|diltiazem|verapamil|adenosine|amiodarone|digoxin|cardiover/.test(s) && nextV.hr > 105) {
        nextV.hr = clamp(nextV.hr - 22, 55, 200);
        changed = true;
      }
      if (/norepinephrine|noradrenaline|epinephrine|adrenaline|vasopressor|dopamine|phenylephrine/.test(s) && sbp < 100) {
        nextV.bp = shiftBp(nextV.bp, 18, 10);
        changed = true;
      }
      if (/furosemide|frusemide|diuretic|nitroglycerin|gtn|nitrate/.test(s)) {
        if (sbp > 140) nextV.bp = shiftBp(nextV.bp, -14, -8);
        if (nextV.spo2 < 95) nextV.spo2 = clamp(nextV.spo2 + 3, 60, 98);
        changed = true;
      }
      if (/antibiotic|ceftriaxone|piperacillin|tazocin|meropenem|vancomycin|co-amoxiclav|amoxicillin|sepsis/.test(s)) {
        if (nextV.temp > 38.0) nextV.temp = clamp(Math.round((nextV.temp - 0.4) * 10) / 10, 36.5, 42);
        changed = true;
      }
    }
  }

  if (!changed) return enc;
  const log = [...getVitalsLog(enc), toVitalsEntry(nextV, enc.clockMin, note)];
  return { ...enc, revealedVitals: nextV, vitalsLog: log };
}

// ---------------------------------------------------------------------------------------------
// Serial Repeat-Lab Trending (Feature 1)

export function isSerializableOrder(label: string): boolean {
  return /\b(vbg|abg|blood gas|bmp|u&e|chem|electrolyte|potassium|glucose|cbg|capillary|lactate|troponin|fbc|cbc|observations|vitals|ketone)\b/i.test(label);
}

function parseNumNear(text: string, pattern: RegExp): number | null {
  const m = text.match(pattern);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function computeSerialLabTrend(
  enc: WardEncounter,
  label: string,
  baseResult: string,
  baseAbnormal: boolean,
  repeatNumber: number,
): { result: string; abnormal: boolean; trendNote: string } {
  const l = label.toLowerCase();
  const treats = (enc.turns ?? [])
    .filter((t) => t.kind === "treat" || t.kind === "medrec")
    .map((t) => t.input.toLowerCase())
    .join(" | ");
  const diag = `${enc.truth?.diagnosis ?? ""} ${enc.truth?.secondaryDiagnosis ?? ""} ${baseResult}`.toLowerCase();

  const gaveInsulin = /insulin|actrapid|vrrii|friii/.test(treats);
  const gaveK = /potassium|\bkcl\b|k\+|replete k|k replacement|sando-k/.test(treats);
  const gaveFluids = /fluid|bolus|saline|crystalloid|hartmann|ringer|ivf/.test(treats);
  const gaveAbx = /antibiotic|ceftriaxone|pip|tazocin|meropenem|vancomycin|co-amoxiclav|amoxicillin|gentamicin|sepsis/.test(treats);
  const step = Math.max(1, repeatNumber - 1);

  // Repeat observations -> live vitals snapshot
  if (/observations|vitals/.test(l)) {
    const v = enc.revealedVitals ?? enc.truth?.vitals;
    if (v) {
      const n2 = computeNews2(v);
      const mews = computeMews(v);
      return {
        result: `HR ${v.hr}, BP ${v.bp}, RR ${v.rr}, SpO₂ ${v.spo2}%${v.o2 ? " (on O₂)" : " (RA)"}, T ${v.temp}°C${v.gcs != null ? `, GCS ${v.gcs}` : ""} — NEWS2 ${n2.score} (${n2.risk}), MEWS ${mews}`,
        abnormal: n2.score >= 5 || n2.singleRed,
        trendNote: `Repeat #${repeatNumber} bedside vitals`,
      };
    }
  }

  // VBG / ABG / BMP / Potassium / Glucose trending (especially DKA & metabolic derangements)
  if (/vbg|abg|blood gas|bmp|u&e|electrolyte|potassium|glucose|cbg|capillary/.test(l)) {
    const isDkaOrHyperglyc = /dka|ketoacid|hyperglyc|glucose\s*[:=]?\s*(?:[2-9]\d\d|1[5-9]\.\d|[2-4]\d\.\d)/.test(diag);
    const kBase = parseNumNear(baseResult, /\bk\+?\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
    const gluMg = parseNumNear(baseResult, /glucose\s*[:=]?\s*(\d{3}(?:\.\d+)?)\s*mg/i);
    const gluMmol = parseNumNear(baseResult, /glucose\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol/i);
    const phBase = parseNumNear(baseResult, /\bph\s*[:=]?\s*(6\.\d+|7\.\d+)/i);
    const bicarbBase = parseNumNear(baseResult, /(?:hco3|bicarb(?:onate)?)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
    const lacBase = parseNumNear(baseResult, /lactate\s*[:=]?\s*(\d+(?:\.\d+)?)/i);

    if (isDkaOrHyperglyc || gaveInsulin) {
      const notes: string[] = [];
      const parts: string[] = [];
      let abnormal = baseAbnormal;

      if (gluMg != null) {
        const nextGlu = gaveInsulin
          ? Math.max(95, Math.round(gluMg * Math.pow(0.72, step)))
          : gaveFluids
            ? Math.max(180, Math.round(gluMg * Math.pow(0.9, step)))
            : Math.round(gluMg * Math.pow(1.08, step));
        parts.push(`Glucose ${nextGlu} mg/dL (was ${gluMg})`);
        notes.push(gaveInsulin ? "↓ on insulin" : "↑ unaddressed");
      } else if (gluMmol != null) {
        const nextGlu = gaveInsulin
          ? Math.max(5.5, Math.round(gluMmol * Math.pow(0.72, step) * 10) / 10)
          : gaveFluids
            ? Math.max(10.0, Math.round(gluMmol * Math.pow(0.9, step) * 10) / 10)
            : Math.round(gluMmol * Math.pow(1.08, step) * 10) / 10;
        parts.push(`Glucose ${nextGlu} mmol/L (was ${gluMmol})`);
        notes.push(gaveInsulin ? "↓ on insulin" : "↑ unaddressed");
      }

      const effectiveKBase = kBase ?? (gaveInsulin ? 4.1 : null);
      if (effectiveKBase != null) {
        if (gaveInsulin && !gaveK) {
          const nextK = Math.max(2.1, Math.round((effectiveKBase - 0.9 * step) * 10) / 10);
          parts.push(`K⁺ ${nextK.toFixed(1)} (was ${effectiveKBase.toFixed(1)})`);
          if (nextK <= 3.3) {
            parts.push("⚠ CRITICAL HYPOKALEMIA — insulin shifted K⁺ intracellularly without K⁺ replacement (arrhythmia / U-wave risk!)");
            abnormal = true;
            notes.push("K⁺ crashed — no K⁺ repletion!");
          } else {
            notes.push("K⁺ falling on insulin");
          }
        } else if (gaveInsulin && gaveK) {
          const nextK = clamp(Math.round((effectiveKBase - 0.2 * step) * 10) / 10, 3.8, 4.6);
          parts.push(`K⁺ ${nextK.toFixed(1)} (stable with K⁺ replacement)`);
          notes.push("K⁺ protected");
        } else {
          const nextK = Math.min(6.8, Math.round((effectiveKBase + 0.2 * step) * 10) / 10);
          parts.push(`K⁺ ${nextK.toFixed(1)} (was ${effectiveKBase.toFixed(1)})`);
        }
      }

      if (phBase != null) {
        const nextPh = gaveInsulin && gaveFluids ? Math.min(7.38, Math.round((phBase + 0.08 * step) * 100) / 100) : Math.max(6.85, Math.round((phBase - 0.05 * step) * 100) / 100);
        parts.push(`pH ${nextPh.toFixed(2)} (was ${phBase.toFixed(2)})`);
        if (nextPh >= 7.34 && !parts.some((p) => p.includes("CRITICAL"))) abnormal = false;
      }
      if (bicarbBase != null) {
        const nextHco3 = gaveInsulin && gaveFluids ? Math.min(22, Math.round(bicarbBase + 4 * step)) : Math.max(4, Math.round(bicarbBase - 2 * step));
        parts.push(`HCO₃⁻ ${nextHco3} (was ${bicarbBase})`);
      }
      if (lacBase != null) {
        const nextLac = gaveFluids ? Math.max(1.0, Math.round(lacBase * Math.pow(0.75, step) * 10) / 10) : Math.round((lacBase + 0.8 * step) * 10) / 10;
        parts.push(`Lactate ${nextLac} mmol/L`);
      }

      if (parts.length) {
        return {
          result: `[Repeat #${repeatNumber}] ${parts.join(" · ")}`,
          abnormal,
          trendNote: notes.join("; ") || `Repeat #${repeatNumber}`,
        };
      }
    }
  }

  // Lactate trend (sepsis / shock / ischemia)
  if (/lactate/.test(l)) {
    const lacBase = parseNumNear(baseResult, /(\d+(?:\.\d+)?)/) ?? 3.6;
    const improving = gaveFluids && (gaveAbx || isPatientStabilized(enc));
    const nextLac = improving
      ? Math.max(0.9, Math.round(lacBase * Math.pow(0.68, step) * 10) / 10)
      : Math.round((lacBase + 1.1 * step) * 10) / 10;
    return {
      result: `[Repeat #${repeatNumber}] Lactate ${nextLac.toFixed(1)} mmol/L (was ${lacBase.toFixed(1)} mmol/L — ${improving ? "clearing with resuscitation" : "rising; persistent hypoperfusion"})`,
      abnormal: nextLac > 2.0,
      trendNote: improving ? "↓ Lactate clearing" : "↑ Lactate rising",
    };
  }

  // Serial troponin trend
  if (/troponin/.test(l)) {
    const tropBase = parseNumNear(baseResult, /(\d+(?:\.\d+)?)/);
    const isAcs = baseAbnormal || /mi|stemi|nstemi|acs|infarct|myocard/.test(diag);
    if (isAcs && tropBase != null) {
      const nextTrop = Math.round(tropBase * Math.pow(2.4, step));
      return {
        result: `[Repeat #${repeatNumber}] High-sensitivity Troponin ${nextTrop} (rising delta from ${tropBase} — consistent with acute myocardial injury)`,
        abnormal: true,
        trendNote: "↑ Rising delta troponin",
      };
    }
    return {
      result: `[Repeat #${repeatNumber}] ${baseResult} (flat / no significant serial delta)`,
      abnormal: baseAbnormal,
      trendNote: "Flat serial troponin",
    };
  }

  // Generic serial lab trend
  const stabilized = isPatientStabilized(enc);
  return {
    result: `[Repeat #${repeatNumber}] ${baseResult} (${stabilized ? "trending toward stabilization after treatment" : "persistently abnormal / unchanged without definitive treatment"})`,
    abnormal: baseAbnormal && !stabilized,
    trendNote: stabilized ? "Improving on repeat" : "Unchanged / persistent",
  };
}

// ---------------------------------------------------------------------------------------------
// Local turns

export const EXAM_SYSTEMS = ["General appearance", "Cardiovascular", "Respiratory", "Abdomen", "Neurological", "Skin", "Extremities / legs", "Head & neck"];

const n = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();
const SYSTEM_ALIASES: Record<string, string[]> = {
  "General appearance": ["general", "appearance", "overall", "inspection"],
  Cardiovascular: ["cardio", "cvs", "heart", "cardiac"],
  Respiratory: ["resp", "chest", "lung", "pulmonary"],
  Abdomen: ["abdo", "abdomen", "gi", "gastro"],
  Neurological: ["neuro", "cns", "mental"],
  Skin: ["skin", "derm", "integument"],
  "Extremities / legs": ["extrem", "leg", "limb", "peripher", "musculo"],
  "Head & neck": ["head", "neck", "heent", "eyes", "ent", "thyroid"],
};

/** Examination by system straight from the truth sheet (normal if the sheet has nothing there). */
export function examineLocally(truth: WardTruthSheet, system: string): string {
  const keys = [n(system), ...(SYSTEM_ALIASES[system] ?? [])].filter(Boolean);
  const hits = truth.exam.filter((e) => {
    const es = n(e.system);
    return es.length > 0 && keys.some((k) => es.includes(k) || k.includes(es));
  });
  if (hits.length) return hits.map((h) => h.finding).join(" ");
  return system === "General appearance" ? "Appears as described at handover; no additional findings." : "Unremarkable.";
}

/**
 * Places an order:
 * - Visual bedside orders (ECG, CXR, CT, US/POCUS, Blood smear) show an unlabelled bedside exhibit at T+5m
 *   and unlock the formal cardiology/radiology text report at T+45–60m.
 * - Repeat serializable labs (VBG/ABG, BMP/K⁺, CBG, Lactate, Troponin, Obs) dynamically trend based on treatments given.
 */
export function placeOrder(enc: WardEncounter, label: string): WardEncounter {
  const truth = enc.truth!;
  const def = orderDef(label) ?? ORDER_CATALOG.find((o) => o.label === label);
  const canonicalLabel = def?.label ?? label;
  const turnaround = def?.turnaroundMin ?? 60;
  const r = findResult(truth.results, canonicalLabel, def?.aka ?? []);
  const baseResult = r?.result ?? (def?.category === "Imaging" ? "No acute abnormality reported." : "Within normal limits.");
  const baseAbnormal = r?.abnormal ?? false;

  const prevCount = (enc.orders ?? []).filter((o) => o.label.toLowerCase() === canonicalLabel.toLowerCase()).length;
  const repeatNumber = prevCount + 1;

  let result = baseResult;
  let abnormal = baseAbnormal;
  let trendNote: string | undefined;

  if (repeatNumber > 1 && isSerializableOrder(canonicalLabel)) {
    const trended = computeSerialLabTrend(enc, canonicalLabel, baseResult, baseAbnormal, repeatNumber);
    result = trended.result;
    abnormal = trended.abnormal;
    trendNote = trended.trendNote;
  }

  const exhibitKind = detectBedsideExhibitKind(canonicalLabel);
  const twoStageVisual = exhibitKind != null && exhibitKind !== "abg";
  const exhibitReadyAtMin = twoStageVisual ? enc.clockMin + 5 : exhibitKind === "abg" ? enc.clockMin + turnaround : undefined;
  const formalReadyAtMin = twoStageVisual ? enc.clockMin + Math.max(45, turnaround) : undefined;
  const readyAtMin = formalReadyAtMin ?? enc.clockMin + turnaround;

  const builtGraph = exhibitKind ? buildBedsideGraphSpec(exhibitKind, { vitals: enc.revealedVitals ?? truth.vitals, diagnosis: truth.diagnosis }, result) : null;

  const order: WardOrder = {
    id: uid("o"),
    label: canonicalLabel,
    orderedAtMin: enc.clockMin,
    readyAtMin,
    result,
    abnormal,
    ...(repeatNumber > 1 ? { repeatNumber } : {}),
    ...(trendNote ? { trendNote } : {}),
    ...(exhibitKind ? { exhibitKind } : {}),
    ...(exhibitReadyAtMin != null ? { exhibitReadyAtMin } : {}),
    ...(formalReadyAtMin != null ? { formalReadyAtMin } : {}),
    ...(builtGraph ? { exhibitGraphSpec: builtGraph.spec, exhibitCaption: builtGraph.caption } : exhibitKind ? { exhibitCaption: defaultBedsideExhibitCaption(exhibitKind, canonicalLabel) } : {}),
  };

  let reply: string;
  if (twoStageVisual) {
    reply = `Ordered — raw bedside exhibit ready in 5 min (for your 1-line read); formal report due in ${fmtDuration(readyAtMin - enc.clockMin)}.`;
  } else if (turnaround <= 10) {
    reply = repeatNumber > 1 ? `Repeat #${repeatNumber} done.` : "Done.";
  } else {
    reply = `Ordered${repeatNumber > 1 ? ` (repeat #${repeatNumber})` : ""} — expected in about ${fmtDuration(turnaround)}.`;
  }

  const turn: WardTurn = { id: uid("t"), atMin: enc.clockMin, kind: "order", input: repeatNumber > 1 ? `${order.label} (repeat #${repeatNumber})` : order.label, reply };
  let next: WardEncounter = { ...enc, orders: [...(enc.orders ?? []), order], turns: [...(enc.turns ?? []), turn] };

  if (repeatNumber > 1 && /observations|vitals/i.test(canonicalLabel)) {
    const v = enc.revealedVitals ?? truth.vitals;
    next = { ...next, vitalsLog: [...getVitalsLog(next), toVitalsEntry(v, enc.clockMin, `Obs #${repeatNumber}`)] };
  }

  // Instant bedside tests (or 5-min raw visual exhibits) come straight into the chart!
  if (twoStageVisual) return advanceClock(next, 5, true);
  return turnaround <= 10 ? advanceClock(next, turnaround, true) : next;
}

/** Saves the student's 1-line bedside interpretation of an unread visual exhibit (ECG/CXR/CT/POCUS/smear). */
export function saveOrderStudentRead(enc: WardEncounter, orderId: string, read: string): WardEncounter {
  const clean = read.trim();
  if (!clean) return enc;
  const target = (enc.orders ?? []).find((o) => o.id === orderId);
  if (!target) return enc;
  const orders = (enc.orders ?? []).map((o) => (o.id === orderId ? { ...o, studentRead: clean } : o));
  const turn: WardTurn = {
    id: uid("t"),
    atMin: enc.clockMin,
    kind: "note",
    input: `Bedside read (${target.label})`,
    reply: `Recorded your bedside read: "${clean}"`,
    revealed: [`Your bedside read (${target.label}): ${clean}`],
  };
  return { ...enc, orders, turns: [...(enc.turns ?? []), turn] };
}

/** Records a Home Medication Reconciliation decision (Continue / Hold / Dose-Adjust) on the Kardex. */
export function setMedRecDecision(enc: WardEncounter, med: string, decision: MedRecDecision, note?: string): WardEncounter {
  const cleanMed = med.trim();
  if (!cleanMed) return enc;
  const existing = enc.medRec ?? [];
  const nextRec = [
    ...existing.filter((m) => m.med.toLowerCase() !== cleanMed.toLowerCase()),
    { med: cleanMed, decision, ...(note?.trim() ? { note: note.trim() } : {}), updatedAtMin: enc.clockMin },
  ];
  const label = decision === "continue" ? "Continue" : decision === "hold" ? "Hold" : "Dose-adjust";
  const turn: WardTurn = {
    id: uid("t"),
    atMin: enc.clockMin,
    kind: "medrec",
    input: `Med Rec: ${label} ${cleanMed}${note?.trim() ? ` (${note.trim()})` : ""}`,
    reply: `Drug chart updated — ${cleanMed}: ${label.toUpperCase()}${note?.trim() ? ` (${note.trim()})` : ""}.`,
  };
  return { ...enc, medRec: nextRec, turns: [...(enc.turns ?? []), turn] };
}

export function fmtDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function fmtClock(min: number, mode: WardEncounter["mode"]): string {
  if (mode === "trajectory_48h") {
    const start = 18 * 60; // admitted at 18:00 on day 1
    const t = start + min;
    const day = Math.floor(t / 1440) + 1;
    const hh = String(Math.floor((t % 1440) / 60)).padStart(2, "0");
    const mm = String(t % 60).padStart(2, "0");
    return `Day ${day} · ${hh}:${mm}`;
  }
  return `T+${fmtDuration(min)}`;
}

/** Moves the clock: delivers bedside exhibits (T+5m), formal results (T+45-60m), and branched physiological clock nodes. */
export function advanceClock(enc: WardEncounter, minutes: number, silent = false): WardEncounter {
  const truth = enc.truth!;
  const from = enc.clockMin ?? 0;
  const to = from + Math.max(0, minutes);
  const existingTurns = enc.turns ?? [];
  const existingOrders = enc.orders ?? [];
  const turns: WardTurn[] = [];
  let liveVitals: WardVitals = enc.revealedVitals ?? truth.vitals;
  const vitalsLog: VitalsEntry[] = [...getVitalsLog(enc)];

  // 1. Unread bedside visual exhibits ready before formal report
  const exhibitsReady = existingOrders.filter(
    (o) =>
      o.exhibitReadyAtMin != null &&
      o.formalReadyAtMin != null &&
      o.exhibitReadyAtMin <= to &&
      o.formalReadyAtMin > to &&
      !existingTurns.some((t) => t.kind === "system" && t.input === `exhibit:${o.id}`),
  );
  for (const o of exhibitsReady.sort((a, b) => (a.exhibitReadyAtMin ?? 0) - (b.exhibitReadyAtMin ?? 0))) {
    turns.push({
      id: uid("t"),
      atMin: o.exhibitReadyAtMin!,
      kind: "system",
      input: `exhibit:${o.id}`,
      reply: `🖼 ${o.label} raw bedside exhibit is ready in your Chart — inspect it and enter your 1-line read (formal report due ${fmtClock(o.formalReadyAtMin!, enc.mode)}).`,
    });
  }

  // 2. Formal results ready
  const ready = existingOrders.filter((o) => o.readyAtMin <= to && !existingTurns.some((t) => t.kind === "system" && t.input === `result:${o.id}`));
  for (const o of ready.sort((a, b) => a.readyAtMin - b.readyAtMin)) {
    const tag = o.formalReadyAtMin != null ? "📋 Formal report — " : "🧪 ";
    turns.push({
      id: uid("t"),
      atMin: o.readyAtMin,
      kind: "system",
      input: `result:${o.id}`,
      reply: `${tag}${o.label}: ${o.result}`,
      ...(o.abnormal ? { revealed: [`${o.label}: ${o.result}`] } : {}),
    });
  }

  // 3. Branched physiological clock nodes (ifStabilized vs ifMissed, with full legacy fallback)
  (truth.clock ?? []).forEach((node, idx) => {
    const key = `clock:${idx}:${node.atMin}`;
    const legacyKey = `clock:${node.atMin}`;
    if (node.atMin > from && node.atMin <= to && !existingTurns.some((t) => t.input === key || t.input === legacyKey)) {
      const stabilized = isPatientStabilized(enc, node);
      const branch = node.ifStabilized || node.ifMissed ? (stabilized ? node.ifStabilized ?? node.ifMissed : node.ifMissed ?? node.ifStabilized) : undefined;
      const eventText = branch?.event || node.event;
      const findings = branch?.findings ?? node.findings ?? [];
      const delta = branch?.vitalsDelta ?? node.vitals;

      if (delta && Object.keys(delta).length > 0) {
        liveVitals = applyVitalsDelta(liveVitals, delta);
      } else if (node.ifStabilized || node.ifMissed) {
        // Gentle physiological drift reflecting trajectory if explicit vitalsDelta was omitted
        const sbp = parseSystolicBp(liveVitals.bp);
        liveVitals = stabilized
          ? {
              ...liveVitals,
              hr: liveVitals.hr > 95 ? clamp(liveVitals.hr - 10, 65, 200) : liveVitals.hr,
              bp: sbp < 105 ? shiftBp(liveVitals.bp, 12, 6) : liveVitals.bp,
              rr: liveVitals.rr > 20 ? clamp(liveVitals.rr - 3, 14, 44) : liveVitals.rr,
              spo2: liveVitals.spo2 < 95 ? clamp(liveVitals.spo2 + 3, 60, 98) : liveVitals.spo2,
            }
          : {
              ...liveVitals,
              hr: clamp(liveVitals.hr + 12, 40, 210),
              bp: shiftBp(liveVitals.bp, -12, -7),
              rr: clamp(liveVitals.rr + 4, 10, 44),
              spo2: clamp(liveVitals.spo2 - 3, 72, 100),
            };
      }
      vitalsLog.push(toVitalsEntry(liveVitals, node.atMin, node.label || (stabilized ? "Stabilizing" : "Deteriorating")));

      const branchTag = node.ifStabilized || node.ifMissed ? (stabilized ? " [Stabilizing]" : " [⚠ Deteriorating]") : "";
      turns.push({
        id: uid("t"),
        atMin: node.atMin,
        kind: "system",
        input: key,
        reply: `📟 ${node.label ? `${node.label}${branchTag} — ` : ""}${eventText}${findings.length ? `\n${findings.map((f) => `• ${f}`).join("\n")}` : ""}`,
        revealed: findings,
      });
    }
  });

  if (minutes > 0 && !silent) turns.unshift({ id: uid("t"), atMin: from, kind: "advance", input: `Wait ${fmtDuration(minutes)}`, reply: `Time moves on to ${fmtClock(to, enc.mode)}.` });
  turns.sort((a, b) => a.atMin - b.atMin);
  return { ...enc, clockMin: to, turns: [...existingTurns, ...turns], revealedVitals: liveVitals, vitalsLog };
}

/** Minutes until the next timed page, bedside exhibit, or pending result (for "skip to next event"). */
export function minutesToNextEvent(enc: WardEncounter): number | null {
  const t = enc.clockMin ?? 0;
  const next = [
    ...(enc.truth?.clock ?? []).map((c) => c.atMin).filter((m) => m > t),
    ...(enc.orders ?? []).map((o) => o.exhibitReadyAtMin).filter((m): m is number => m != null && m > t),
    ...(enc.orders ?? []).map((o) => o.readyAtMin).filter((m) => m > t),
  ].sort((a, b) => a - b)[0];
  return next == null ? null : next - t;
}

/** Facts the student has uncovered so far (for the chart column). */
export function revealedFacts(enc: WardEncounter): string[] {
  const out: string[] = [];
  for (const t of enc.turns ?? []) for (const r of t.revealed ?? []) if (!out.includes(r)) out.push(r);
  return out;
}
