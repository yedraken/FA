// Encounter engine: starting a case, dynamic physiology, branched clock nodes, serial repeat-lab trends,
// two-stage bedside visual exhibits, and home medication reconciliation. Pure functions over WardEncounter so they're testable.

import { getOne } from "../db/qbankDb";
import { examOf, type Exam, type FlashcardDeck, type FlashcardTier, type OrganSystem } from "../types";
import { uid } from "../util/id";
import { buildBedsideGraphSpec, defaultBedsideExhibitCaption, detectBedsideExhibitKind } from "./bedsideExhibits";
import { curatedLinksFor, CURATED_LINKS } from "./ddxCatalog";
import { ORDER_CATALOG, findResult, orderDef } from "./orderCatalog";
import { computeMews, computeNews2, parseDiastolicBp, parseSystolicBp, rollModifier, sameDiagnosis } from "./scoring";
import { compileWardEncounter, formatClinicalItem, questionTopic } from "./service";
import { getBridge, loadCatalog, putEncounter } from "./store";
import type {
  CausalLink,
  MedRecDecision,
  PreTestDdx,
  SyndromeDdxSchema,
  VitalsEntry,
  WardClockNode,
  WardEncounter,
  WardExamItem,
  WardHistoryItem,
  WardHxStyle,
  WardModifier,
  WardOrder,
  WardTruthSheet,
  WardTurn,
  WardTurnSignal,
  WardVitals,
} from "./types";

export interface StartOptions {
  topic?: string;
  questionId?: string;
  ddxId?: string;
  linkId?: string;
  chainId?: string;
  mode: "disclosure" | "trajectory_48h" | "speed_hx";
  modifier: WardModifier | "realistic";
  exam?: Exam;
  blindSpotFocus?: string;
  /** Hide topic/diagnosis everywhere until debrief (Feature #4) */
  blindedTopic?: boolean;
  /** History interview style: "free_recall" hides guided ROS buttons so the student formulates questions themselves */
  hxStyle?: WardHxStyle;
  /** Realistic noisy patient mode: adds irrelevant tangents & erroneous lay theories during history */
  noisyPatient?: boolean;
  /** Require Pre-Test 3-tier DDx commit before unlocking lab orders (default true unless speed_hx) (Feature #3) */
  reasoningGateEnabled?: boolean;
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
    blindedTopic: o.blindedTopic,
    noisyPatient: o.noisyPatient,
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
    ...(o.blindedTopic ? { blindedTopic: true } : {}),
    ...(o.hxStyle ? { hxStyle: o.hxStyle } : {}),
    ...(o.noisyPatient ? { noisyPatient: true } : {}),
    reasoningGateEnabled: o.reasoningGateEnabled ?? o.mode !== "speed_hx",
    ...(o.blindSpotFocus ? { blindSpotFocus: o.blindSpotFocus } : {}),
    status: "active",
    truth,
    clockMin: 0,
    turns: [{ id: uid("t"), atMin: 0, kind: "system", input: "Page", reply: `${truth.handoff}` }],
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
    const bicarbBase = parseNumNear(baseResult, /(?:hco[3₃][-⁻]?|bicarb(?:onate)?)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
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
export function placeOrder(enc: WardEncounter, label: string, hypothesis?: string): WardEncounter {
  const truth = enc.truth!;
  const def = orderDef(label) ?? ORDER_CATALOG.find((o) => o.label === label);
  const canonicalLabel = def?.label ?? label;
  const cleanHyp = hypothesis?.trim() || undefined;
  const turnaround = def?.turnaroundMin ?? 60;
  const r = findResult(truth.results, canonicalLabel, def?.aka ?? []);
  const missingReport=!r && (def?.category==="Imaging" || def?.id==="abg" || def?.id==="vbg")
  const baseResult = r?.result ?? (missingReport?"No report supplied for this case.":"Within normal limits.");
  const baseAbnormal = r?.abnormal ?? false;

  const prevCount = (enc.orders ?? []).filter((o) => o.label.toLowerCase() === canonicalLabel.toLowerCase()).length;
  const repeatNumber = prevCount + 1;

  let result = baseResult;
  let abnormal = baseAbnormal;
  let trendNote: string | undefined;

  if (!missingReport && repeatNumber > 1 && isSerializableOrder(canonicalLabel)) {
    const trended = computeSerialLabTrend(enc, canonicalLabel, baseResult, baseAbnormal, repeatNumber);
    result = trended.result;
    abnormal = trended.abnormal;
    trendNote = trended.trendNote;
  }

  const exhibitKind = missingReport ? undefined : detectBedsideExhibitKind(canonicalLabel);
  const twoStageVisual = exhibitKind != null && exhibitKind !== "abg";
  const exhibitReadyAtMin = twoStageVisual ? enc.clockMin + 5 : exhibitKind === "abg" ? enc.clockMin + turnaround : undefined;
  const formalReadyAtMin = twoStageVisual ? enc.clockMin + Math.max(45, turnaround) : undefined;
  const readyAtMin = formalReadyAtMin ?? enc.clockMin + turnaround;

  const builtGraph = exhibitKind
    ? buildBedsideGraphSpec(
        exhibitKind,
        { vitals: enc.revealedVitals ?? truth.vitals, diagnosis: truth.diagnosis, age: truth.age, sex: truth.sex },
        result,
        canonicalLabel,
      )
    : null;
  if (!r && builtGraph?.formalReportFallback) {
    result = builtGraph.formalReportFallback;
  }

  const order: WardOrder = {
    id: uid("o"),
    label: canonicalLabel,
    orderedAtMin: enc.clockMin,
    readyAtMin,
    result,
    abnormal,
    ...(cleanHyp ? { hypothesis: cleanHyp } : {}),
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

  const turnInput = `${repeatNumber > 1 ? `${order.label} (repeat #${repeatNumber})` : order.label}${cleanHyp ? ` · ruling in/out: ${cleanHyp}` : ""}`;
  const turn: WardTurn = { id: uid("t"), atMin: enc.clockMin, kind: "order", input: turnInput, reply };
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

/**
 * Normalizes `truth.meds` into clean, unique medication strings so the Kardex NEVER renders
 * `[object Object]` or shares keys across rows (even on encounters saved before the parser fix).
 */
export function normalizeMedList(rawMeds: unknown, history?: WardHistoryItem[]): string[] {
  const arr = Array.isArray(rawMeds) ? rawMeds : typeof rawMeds === "string" && rawMeds.trim() ? [rawMeds] : [];
  const formatted = arr.map((item) => formatClinicalItem(item)).filter(Boolean);

  // Rescue already-saved legacy encounters whose meds were stringified as "[object Object]"
  const brokenCount = formatted.filter((m) => /^\[object\s+object\]$/i.test(m)).length;
  let rescued: string[] = [];
  if (brokenCount > 0 && Array.isArray(history) && history.length > 0) {
    const medHx = history.find((h) => /\b(meds?|medications?|drugs?|prescriptions?|tablets?|pills?)\b/i.test(h.topic));
    if (medHx?.answer) {
      rescued = medHx.answer
        .replace(/^.*?(?:take|taking|on|include[s]?|regularly)\s*:?\s*/i, "")
        .split(/\s*(?:,|;|\band\b|\n)\s*/i)
        .map((s) => s.replace(/[.!?]+$/, "").trim())
        .filter((s) => s.length >= 3 && s.length <= 80 && !/^(no|none|nothing|regular|daily|sometimes|missed)$/i.test(s));
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  let brokenIdx = 0;

  for (const raw of formatted) {
    let label = raw;
    if (/^\[object\s+object\]$/i.test(label)) {
      label = rescued[brokenIdx] || `Home medication #${brokenIdx + 1}`;
      brokenIdx++;
    }
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

/** Records a Home Medication Reconciliation decision (Continue / Hold / Dose-Adjust) on the Kardex. */
export function setMedRecDecision(
  enc: WardEncounter,
  med: string,
  decision: MedRecDecision,
  note?: string,
  adjustedOrder?: string,
): WardEncounter {
  const cleanMed = formatClinicalItem(med);
  if (!cleanMed || /^\[object\s+object\]$/i.test(cleanMed)) return enc;
  const existing = enc.medRec ?? [];
  const prev = existing.find((m) => m.med.toLowerCase() === cleanMed.toLowerCase());
  const cleanNote = note !== undefined ? note.trim() : prev?.note?.trim() ?? "";
  const cleanAdj =
    decision === "adjust"
      ? (adjustedOrder !== undefined ? adjustedOrder.trim() : prev?.adjustedOrder?.trim() ?? "")
      : "";
  const nextRec = [
    ...existing.filter((m) => m.med.toLowerCase() !== cleanMed.toLowerCase()),
    {
      med: cleanMed,
      decision,
      ...(cleanAdj ? { adjustedOrder: cleanAdj } : {}),
      ...(cleanNote ? { note: cleanNote } : {}),
      updatedAtMin: enc.clockMin,
    },
  ];
  const label = decision === "continue" ? "Continue" : decision === "hold" ? "Hold" : "Adjust";
  const adjSuffix = cleanAdj ? ` → ${cleanAdj}` : "";
  const noteSuffix = cleanNote ? ` (${cleanNote})` : "";
  const turn: WardTurn = {
    id: uid("t"),
    atMin: enc.clockMin,
    kind: "medrec",
    input: `Med Rec: ${label} ${cleanMed}${adjSuffix}${noteSuffix}`,
    reply: `Drug chart updated — ${cleanMed}: ${label.toUpperCase()}${adjSuffix}${noteSuffix}.`,
  };
  return { ...enc, medRec: nextRec, turns: [...(enc.turns ?? []), turn] };
}

/** Removes a Kardex medication reconciliation decision so the student can undo/re-choose cleanly. */
export function clearMedRecDecision(enc: WardEncounter, med: string): WardEncounter {
  const cleanMed = formatClinicalItem(med);
  if (!cleanMed) return enc;
  const existing = enc.medRec ?? [];
  const nextRec = existing.filter((m) => m.med.toLowerCase() !== cleanMed.toLowerCase());
  if (nextRec.length === existing.length) return enc;
  return { ...enc, medRec: nextRec };
}

/** Updates the optional clinical rationale note on an already-reconciled Kardex medication without spamming extra turns. */
export function updateMedRecNote(enc: WardEncounter, med: string, note: string): WardEncounter {
  const cleanMed = formatClinicalItem(med);
  if (!cleanMed) return enc;
  const existing = enc.medRec ?? [];
  const idx = existing.findIndex((m) => m.med.toLowerCase() === cleanMed.toLowerCase());
  if (idx < 0) return enc;
  const cleanNote = note.trim();
  if ((existing[idx].note ?? "") === cleanNote) return enc;
  const nextRec = existing.map((m, i) =>
    i === idx ? { ...m, ...(cleanNote ? { note: cleanNote } : { note: undefined }), updatedAtMin: enc.clockMin } : m,
  );
  return { ...enc, medRec: nextRec };
}

/**
 * Pure WardHub navigation/persistence resolver:
 * - Prevents the exit race condition (stale `?id=` during router.replace("/ward/") never snaps you back into the encounter!)
 * - Clicking "Ward" in the sidebar or pressing Back while already inside an encounter exits cleanly to the Ward Hub
 * - Returning to `/ward/` from ANOTHER tab seamlessly resumes an in-progress active encounter (never traps you in a finished debrief)
 */
export function resolveWardHubTarget(params: {
  urlId: string | null;
  prevUrlId: string | null;
  hasStartParam: boolean;
  exitingId: string | null;
  persistedActiveId: string | null;
  isInitialMount: boolean;
}):
  | { action: "open"; encounterId: string }
  | { action: "resume_if_active"; encounterId: string }
  | { action: "exit_to_hub" }
  | { action: "stay_hub" } {
  const { urlId, prevUrlId, hasStartParam, exitingId, persistedActiveId, isInitialMount } = params;
  if (urlId) {
    if (exitingId && urlId === exitingId) return { action: "exit_to_hub" };
    return { action: "open", encounterId: urlId };
  }
  if (hasStartParam) return { action: "stay_hub" };
  if (prevUrlId) return { action: "exit_to_hub" };
  if (isInitialMount && persistedActiveId && persistedActiveId !== exitingId) {
    return { action: "resume_if_active", encounterId: persistedActiveId };
  }
  return { action: "stay_hub" };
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
      reply: `${o.label} raw bedside exhibit is ready in your Chart — inspect it and enter your 1-line read (formal report due ${fmtClock(o.formalReadyAtMin!, enc.mode)}).`,
    });
  }

  // 2. Formal results ready
  const ready = existingOrders.filter((o) => o.readyAtMin <= to && !existingTurns.some((t) => t.kind === "system" && t.input === `result:${o.id}`));
  for (const o of ready.sort((a, b) => a.readyAtMin - b.readyAtMin)) {
    const tag = o.formalReadyAtMin != null ? "Formal report — " : "";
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
        reply: `${node.label ? `${node.label}${branchTag} — ` : ""}${eventText}${findings.length ? `\n${findings.map((f) => `• ${f}`).join("\n")}` : ""}`,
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

// ---------------------------------------------------------------------------------------------
// Feature #12: 2-Minute History-Only Speed Drill quota (5 Hx + 2 Exam, no labs)

export const SPEED_DRILL_MAX_ASK = 5;
export const SPEED_DRILL_MAX_EXAM = 2;

export interface SpeedDrillQuota {
  active: boolean;
  askUsed: number;
  askMax: number;
  askLeft: number;
  examUsed: number;
  examMax: number;
  examLeft: number;
  ordersAllowed: boolean;
  complete: boolean;
}

export function speedDrillQuota(enc: WardEncounter): SpeedDrillQuota {
  const active = enc.mode === "speed_hx";
  const turns = enc.turns ?? [];
  const askUsed = turns.filter((t) => t.kind === "ask").length;
  const examUsed = turns.filter((t) => t.kind === "examine").length;
  const askLeft = Math.max(0, SPEED_DRILL_MAX_ASK - askUsed);
  const examLeft = Math.max(0, SPEED_DRILL_MAX_EXAM - examUsed);
  return {
    active,
    askUsed,
    askMax: SPEED_DRILL_MAX_ASK,
    askLeft,
    examUsed,
    examMax: SPEED_DRILL_MAX_EXAM,
    examLeft,
    ordersAllowed: !active,
    complete: active && askLeft === 0 && examLeft === 0,
  };
}

// ---------------------------------------------------------------------------------------------
// Feature #3: Forced Pre-Test DDx Gate (Reasoning Mode)

export interface PreTestGateStatus {
  gated: boolean;
  unlocked: boolean;
  turnsCompleted: number;
  minTurnsBeforePrompt: number;
}

export function preTestGateStatus(enc: WardEncounter): PreTestGateStatus {
  const turnsCompleted = (enc.turns ?? []).filter((t) => t.kind === "ask" || t.kind === "examine").length;
  const enabled = enc.reasoningGateEnabled !== false && enc.mode !== "speed_hx" && enc.status !== "done";
  if (!enabled) {
    return { gated: false, unlocked: true, turnsCompleted, minTurnsBeforePrompt: 2 };
  }
  const hasPreTest = !!(enc.preTestDdx && (enc.preTestDdx.leading.trim() || enc.preTestDdx.mustNotMiss.trim()));
  return {
    gated: true,
    unlocked: hasPreTest,
    turnsCompleted,
    minTurnsBeforePrompt: 2,
  };
}

export function commitPreTestDdx(
  enc: WardEncounter,
  ddx: { leading: string; mustNotMiss: string; mimic: string },
): WardEncounter {
  const leading = ddx.leading.trim();
  const mustNotMiss = ddx.mustNotMiss.trim();
  const mimic = ddx.mimic.trim();
  if (!leading && !mustNotMiss) return enc;
  const preTestDdx: PreTestDdx = { leading, mustNotMiss, mimic, lockedAtMin: enc.clockMin ?? 0 };
  const summary = [
    leading ? `#1 ${leading}` : "",
    mustNotMiss ? `⚑ ${mustNotMiss}` : "",
    mimic ? `Mimic: ${mimic}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const turn: WardTurn = {
    id: uid("t"),
    atMin: enc.clockMin ?? 0,
    kind: "note",
    input: "Pre-Test DDx committed (Orders unlocked)",
    reply: `Locked pre-test hypothesis before labs: ${summary}`,
  };
  return {
    ...enc,
    preTestDdx,
    turns: [...(enc.turns ?? []), turn],
  };
}

// ---------------------------------------------------------------------------------------------
// Feature #14: 30-Second "First 3 Questions" Triage Warm-Up

export function submitTriageWarmup(enc: WardEncounter, questions: string[]): WardEncounter {
  const clean = questions
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (!clean.length) return enc;
  return {
    ...enc,
    triageWarmup: { questions: clean, submittedAtMin: enc.clockMin ?? 0 },
  };
}

// ---------------------------------------------------------------------------------------------
// Feature #1: Post-Case "Missed Key History & Exam" Audit

const HX_STOP = new Set([
  "the", "and", "for", "with", "from", "have", "has", "had", "any", "been", "this", "that", "your",
  "you", "are", "was", "were", "about", "what", "when", "does", "did", "not", "history", "pain", "symptom",
]);

function keyTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !HX_STOP.has(w));
}

function historyItemAsked(item: WardHistoryItem, askBlob: string): boolean {
  const topicLower = item.topic.toLowerCase().trim();
  if (topicLower.length >= 4 && askBlob.includes(topicLower)) return true;
  const topicToks = keyTokens(item.topic);
  const ansToks = keyTokens(item.answer).slice(0, 6);
  if (topicToks.length > 0) {
    const topicHits = topicToks.filter((t) => askBlob.includes(t)).length;
    if (topicHits >= Math.min(2, topicToks.length) || topicHits / topicToks.length >= 0.5) return true;
  }
  if (ansToks.length >= 2) {
    const ansHits = ansToks.filter((t) => askBlob.includes(t)).length;
    if (ansHits >= 2 || ansHits / ansToks.length >= 0.45) return true;
  }
  return false;
}

function examItemDone(item: WardExamItem, examInputs: string[]): boolean {
  const sysNorm = n(item.system);
  if (!sysNorm) return false;
  return examInputs.some((inp) => {
    const inpNorm = n(inp);
    if (!inpNorm) return false;
    if (inpNorm.includes(sysNorm) || sysNorm.includes(inpNorm)) return true;
    for (const [canonical, aliases] of Object.entries(SYSTEM_ALIASES)) {
      const group = [n(canonical), ...aliases];
      const itemInGroup = group.some((g) => sysNorm.includes(g) || g.includes(sysNorm));
      const inpInGroup = group.some((g) => inpNorm.includes(g) || g.includes(inpNorm));
      if (itemInGroup && inpInGroup) return true;
    }
    return false;
  });
}

export interface CoverageAudit {
  history: { asked: WardHistoryItem[]; missed: WardHistoryItem[] };
  exam: { done: WardExamItem[]; missed: WardExamItem[] };
  highYieldAsked: number;
  highYieldTotal: number;
  highYieldHitRate: number;
}

export function auditHistoryAndExamCoverage(truth: WardTruthSheet, turns: WardTurn[]): CoverageAudit {
  const askTurns = (turns ?? []).filter((t) => t.kind === "ask");
  const askBlob = askTurns
    .map((t) => `${t.input} ${t.reply} ${(t.revealed ?? []).join(" ")}`)
    .join(" ")
    .toLowerCase();
  const examInputs = (turns ?? []).filter((t) => t.kind === "examine").map((t) => t.input);

  const hasExplicitHxHy = (truth.history ?? []).some((h) => h.highYield);
  const hxList = truth.history ?? [];
  const askedHx: WardHistoryItem[] = [];
  const missedHx: WardHistoryItem[] = [];
  hxList.forEach((item, idx) => {
    const effectiveHy = hasExplicitHxHy ? !!item.highYield : idx < 5;
    const enriched = effectiveHy && !item.highYield ? { ...item, highYield: true } : item;
    if (historyItemAsked(enriched, askBlob)) askedHx.push(enriched);
    else missedHx.push(enriched);
  });

  const hasExplicitExamHy = (truth.exam ?? []).some((e) => e.highYield);
  const examList = truth.exam ?? [];
  const doneEx: WardExamItem[] = [];
  const missedEx: WardExamItem[] = [];
  for (const item of examList) {
    const isUnremarkable = /^(?:unremarkable|normal|clear|no abnormality)/i.test(item.finding.trim());
    const effectiveHy = hasExplicitExamHy ? !!item.highYield : !isUnremarkable;
    const enriched = effectiveHy && !item.highYield ? { ...item, highYield: true } : item;
    if (examItemDone(enriched, examInputs)) doneEx.push(enriched);
    else missedEx.push(enriched);
  }

  // Sort high-yield items to the top of both lists
  const byHy = <T extends { highYield?: boolean }>(a: T, b: T) => (b.highYield ? 1 : 0) - (a.highYield ? 1 : 0);
  askedHx.sort(byHy);
  missedHx.sort(byHy);
  doneEx.sort(byHy);
  missedEx.sort(byHy);

  const hyHxTotal = hxList.filter((_, i) => (hasExplicitHxHy ? !!hxList[i].highYield : i < 5)).length;
  const hyExTotal = examList.filter((e) => (hasExplicitExamHy ? !!e.highYield : !/^(?:unremarkable|normal|clear|no abnormality)/i.test(e.finding.trim()))).length;
  const hyHxAsked = askedHx.filter((h) => h.highYield).length;
  const hyExDone = doneEx.filter((e) => e.highYield).length;
  const highYieldTotal = hyHxTotal + hyExTotal;
  const highYieldAsked = hyHxAsked + hyExDone;
  const highYieldHitRate = highYieldTotal > 0 ? Math.round((highYieldAsked / highYieldTotal) * 100) : 100;

  return {
    history: { asked: askedHx, missed: missedHx },
    exam: { done: doneEx, missed: missedEx },
    highYieldAsked,
    highYieldTotal,
    highYieldHitRate,
  };
}

// ---------------------------------------------------------------------------------------------
// Feature #8: Live "Illness Script Builder" Card

export interface IllnessScriptSummary {
  risksAndBackground: string[];
  tempoAndOnset: string[];
  keyPositives: string[];
  pertinentNegatives: string[];
  examAndVitals: string[];
  qualifiers: string[];
}

const QUALIFIER_PATTERNS: [RegExp, string][] = [
  [/\b(?:sudden|abrupt|thunderclap|acute|hours? ago|this morning|tonight|today)\b/i, "Acute"],
  [/\b(?:subacute|days? to weeks?|over (?:several|\d+) days?|past week)\b/i, "Subacute"],
  [/\b(?:chronic|months?|years?|long[- ]standing)\b/i, "Chronic"],
  [/\b(?:progressive|worsening|getting worse|crescendo)\b/i, "Progressive"],
  [/\b(?:recurrent|episodes?|intermittent|comes and goes)\b/i, "Episodic"],
  [/\b(?:pleuritic|worse on (?:deep )?inspiration|worse breathing in)\b/i, "Pleuritic"],
  [/\b(?:exertion|exertional|walking|stairs|activity)\b/i, "Exertional"],
  [/\b(?:tearing|ripping|interscapular|to the back)\b/i, "Tearing / Radiating"],
  [/\b(?:unilateral|one[- ]sided|left[- ]sided|right[- ]sided|asymmetric)\b/i, "Unilateral"],
  [/\b(?:bilateral|both legs|both lungs|bibasal|diffuse)\b/i, "Bilateral"],
  [/\b(?:post[- ]?op|recent surgery|immobili|long[- ]haul|flight|cancer|malignancy)\b/i, "Prothrombotic risk"],
  [/\b(?:warfarin|apixaban|rivaroxaban|dabigatran|anticoag|enoxaparin|heparin)\b/i, "Anticoagulated"],
  [/\b(?:immunocompromis|chemo|steroid|hiv|transplant|neutropen)\b/i, "Immunocompromised"],
  [/\b(?:alcohol|heavy drink|binge|cirrhosis|ivdu|intravenous drug)\b/i, "Substance / Liver risk"],
  [/\b(?:pregnant|pregnancy|postpartum|missed period)\b/i, "Pregnancy-related"],
];

function dedupePush(list: string[], item: string): void {
  const clean = item.trim();
  if (!clean) return;
  const low = clean.toLowerCase();
  if (!list.some((x) => x.toLowerCase() === low)) list.push(clean);
}

export function buildIllnessScript(enc: WardEncounter): IllnessScriptSummary {
  const risksAndBackground: string[] = [];
  const tempoAndOnset: string[] = [];
  const keyPositives: string[] = [];
  const pertinentNegatives: string[] = [];
  const examAndVitals: string[] = [];
  const qualifiers: string[] = [];

  const v = enc.revealedVitals ?? enc.truth?.vitals;
  if (v) {
    const sbp = parseSystolicBp(v.bp);
    if (v.temp >= 38.0) dedupePush(qualifiers, "Febrile");
    else if (v.temp <= 35.5) dedupePush(qualifiers, "Hypothermic");
    if (v.hr >= 105) dedupePush(qualifiers, "Tachycardic");
    else if (v.hr <= 50) dedupePush(qualifiers, "Bradycardic");
    if (sbp <= 95) dedupePush(qualifiers, "Hypotensive");
    else if (sbp >= 180) dedupePush(qualifiers, "Severely hypertensive");
    if (v.spo2 <= 93) dedupePush(qualifiers, "Hypoxic");
    if (v.rr >= 22) dedupePush(qualifiers, "Tachypneic");
    if (v.gcs != null && v.gcs < 15) dedupePush(qualifiers, "Altered mental status");
    const n2 = computeNews2(v);
    if (n2.score >= 5 || n2.singleRed) {
      dedupePush(examAndVitals, `NEWS2 ${n2.score} (${n2.risk}) — HR ${v.hr}, BP ${v.bp}, RR ${v.rr}, SpO₂ ${v.spo2}%, T ${v.temp}°C`);
    }
  }

  for (const t of enc.turns ?? []) {
    if (t.kind === "examine") {
      if (!/^unremarkable\.?$/i.test(t.reply.trim())) {
        dedupePush(examAndVitals, `${t.input}: ${t.reply}`);
      } else {
        dedupePush(pertinentNegatives, `${t.input} exam unremarkable`);
      }
      continue;
    }
    for (const fact of t.revealed ?? []) {
      const f = fact.trim();
      if (!f) continue;
      if (/^(?:no |denies |negative |without |absent |normal |none )/i.test(f) || /\b(?:denies|no history of|no fever|no chest pain|no sob)\b/i.test(f)) {
        dedupePush(pertinentNegatives, f);
      } else if (/\b(?:onset|started|ago|hours?|days?|weeks?|months?|sudden|gradual|progressive|intermittent|worsen)\b/i.test(f)) {
        dedupePush(tempoAndOnset, f);
      } else if (/\b(?:pmh|history of|meds?|takes?|allergy|allergies|smok|alcohol|surgery|travel|family|diabetes|hypertension|ckd|cancer|pregnant)\b/i.test(f)) {
        dedupePush(risksAndBackground, f);
      } else if (t.kind === "system" && t.input.startsWith("result:")) {
        dedupePush(examAndVitals, f);
      } else {
        dedupePush(keyPositives, f);
      }
    }
  }

  const allText = [
    enc.truth?.handoff ?? "",
    ...risksAndBackground,
    ...tempoAndOnset,
    ...keyPositives,
    ...examAndVitals,
  ].join(" ");

  for (const [re, label] of QUALIFIER_PATTERNS) {
    if (re.test(allText)) dedupePush(qualifiers, label);
  }

  return {
    risksAndBackground: risksAndBackground.slice(0, 6),
    tempoAndOnset: tempoAndOnset.slice(0, 5),
    keyPositives: keyPositives.slice(0, 8),
    pertinentNegatives: pertinentNegatives.slice(0, 6),
    examAndVitals: examAndVitals.slice(0, 6),
    qualifiers: qualifiers.slice(0, 8),
  };
}

// ---------------------------------------------------------------------------------------------
// Feature #11: Turn-by-Turn Signal-to-Noise Replay Annotations

export interface TurnSignalInfo {
  signal: WardTurnSignal;
  reason?: string;
}

export function annotateTurnSignals(enc: WardEncounter): Record<string, TurnSignalInfo> {
  const out: Record<string, TurnSignalInfo> = {};
  const turns = enc.turns ?? [];
  const truth = enc.truth;

  // 1. Apply explicit attending grader turnSignals first
  for (const ts of enc.evaluation?.turnSignals ?? []) {
    const target = turns[ts.turnIndex];
    if (target && target.kind !== "system") {
      out[target.id] = { signal: ts.signal, ...(ts.reason ? { reason: ts.reason } : {}) };
    }
  }

  // 2. Deterministic fallback for student turns not explicitly tagged by the grader
  const hyTopics = (truth?.history ?? []).filter((h) => h.highYield);
  const hyExams = (truth?.exam ?? []).filter((e) => e.highYield);
  const seenInputs = new Set<string>();

  for (const t of turns) {
    if (t.kind === "system" || t.kind === "advance" || t.kind === "note") continue;
    const normInp = t.input.toLowerCase().trim();
    const repeated = seenInputs.has(`${t.kind}:${normInp}`);
    seenInputs.add(`${t.kind}:${normInp}`);
    if (out[t.id]) continue;

    if (t.safety) {
      out[t.id] = { signal: "anchoring", reason: t.safety };
      continue;
    }
    if (repeated) {
      out[t.id] = { signal: "low_yield", reason: "Repeated action" };
      continue;
    }
    if (t.kind === "ask") {
      const blob = `${t.input} ${t.reply} ${(t.revealed ?? []).join(" ")}`.toLowerCase();
      const matchedHy = hyTopics.find((h) => historyItemAsked(h, blob));
      if (matchedHy) {
        out[t.id] = { signal: "pivot", reason: matchedHy.discriminates || `High-yield clue: ${matchedHy.topic}` };
      } else if ((t.revealed ?? []).length > 0) {
        const allNeg = (t.revealed ?? []).every((r) => /^(?:no |denies |negative |normal )/i.test(r.trim()));
        out[t.id] = { signal: allNeg ? "rule_out" : "pivot", reason: allNeg ? "Useful pertinent negative" : "Uncovered clinical detail" };
      } else {
        out[t.id] = { signal: "rule_out", reason: "Screened history domain" };
      }
    } else if (t.kind === "examine") {
      const matchedHy = hyExams.find((e) => examItemDone(e, [t.input]));
      if (matchedHy) {
        out[t.id] = { signal: "pivot", reason: matchedHy.discriminates || `Key bedside finding (${matchedHy.system})` };
      } else if (/^unremarkable\.?$/i.test(t.reply.trim())) {
        out[t.id] = { signal: "rule_out", reason: "Normal exam rule-out" };
      } else {
        out[t.id] = { signal: "pivot", reason: "Positive exam sign" };
      }
    } else if (t.kind === "order") {
      const ord = (enc.orders ?? []).find((o) => t.input.toLowerCase().startsWith(o.label.toLowerCase()));
      const isKey = truth?.keyActions.some((k) => sameDiagnosis(k, ord?.label ?? t.input));
      if (ord?.abnormal || isKey) {
        out[t.id] = { signal: "pivot", reason: ord?.abnormal ? "Abnormal diagnostic test" : "Core key work-up" };
      } else {
        out[t.id] = { signal: "low_yield", reason: "Normal / non-discriminating order" };
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------------------------
// Feature #5: High-Yield Gap-Targeted Flashcard Generator

export interface GapFlashcardDraft {
  tier: FlashcardTier;
  deck: FlashcardDeck;
  front: string;
  back: string;
  context: string;
  gapKind: "missed_hx" | "missed_exam" | "missed_mnm" | "mimic_contrast" | "safety_trap" | "causal_chain" | "pearl";
}

export function buildGapFlashcards(enc: WardEncounter, deck: FlashcardDeck = "clinical_pearls"): GapFlashcardDraft[] {
  const truth = enc.truth;
  if (!truth) return [];
  const ev = enc.evaluation;
  const audit = auditHistoryAndExamCoverage(truth, enc.turns ?? []);
  const complaint = truth.chiefComplaint || truth.title;
  const out: GapFlashcardDraft[] = [];
  const seenFronts = new Set<string>();

  const pushUnique = (card: GapFlashcardDraft) => {
    const key = card.front.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seenFronts.has(key)) return;
    seenFronts.add(key);
    out.push(card);
  };

  // 1. Missed high-yield history questions (prioritize AI-identified, then deterministic audit)
  const missedHxSource =
    ev?.missedHistory && ev.missedHistory.length > 0
      ? ev.missedHistory
      : audit.history.missed
          .filter((h) => h.highYield)
          .slice(0, 3)
          .map((h) => ({ topic: h.topic, answer: h.answer, why: h.discriminates || `Helps differentiate ${truth.diagnosis} from mimics.` }));

  for (const mh of missedHxSource.slice(0, 2)) {
    pushUnique({
      tier: "discriminator",
      deck,
      front: `In ${complaint}, why must you ask about "${mh.topic}"?`,
      back: `${mh.why || `Key pivot for ${truth.diagnosis}.`}\n\nCase example: "${mh.answer}"`,
      context: `Missed Hx pivot · ${truth.diagnosis}`,
      gapKind: "missed_hx",
    });
  }

  // 2. Missed high-yield exam finding
  const missedExSource =
    ev?.missedExam && ev.missedExam.length > 0
      ? ev.missedExam
      : audit.exam.missed
          .filter((e) => e.highYield)
          .slice(0, 2)
          .map((e) => ({ system: e.system, finding: e.finding, why: e.discriminates || `Key bedside sign in ${truth.diagnosis}.` }));

  if (missedExSource[0]) {
    const me = missedExSource[0];
    pushUnique({
      tier: "discriminator",
      deck,
      front: `Bedside exam check in ${complaint} (${me.system}): what key sign separates ${truth.diagnosis}?`,
      back: `${me.finding}${me.why ? ` — ${me.why}` : ""}`,
      context: `Missed exam sign · ${truth.diagnosis}`,
      gapKind: "missed_exam",
    });
  }

  // 3. Missed must-not-miss diagnoses
  for (const mnm of (ev?.missedMustNotMiss ?? []).slice(0, 2)) {
    const row = truth.mimicMatrix?.find((r) => sameDiagnosis(r.diagnosis, mnm));
    pushUnique({
      tier: "discriminator",
      deck,
      front: `Must-not-miss in ${complaint}: how do you spot ${mnm} at the bedside?`,
      back: row
        ? `Hx: ${row.historyPivot} · Exam: ${row.bedsideExam} · First test: ${row.firstTest}${row.wardTrap ? ` · Trap: ${row.wardTrap}` : ""}`
        : `Always screen for ${mnm} in ${complaint} before closing on ${truth.diagnosis}.`,
      context: `Missed ⚑ killer · ${complaint}`,
      gapKind: "missed_mnm",
    });
  }

  // 4. Mimic Showdown contrast card (True Dx vs closest mimic)
  if (truth.mimicMatrix && truth.mimicMatrix.length >= 2) {
    const trueRow = truth.mimicMatrix.find((r) => sameDiagnosis(r.diagnosis, truth.diagnosis)) ?? truth.mimicMatrix[0];
    const mimicRow = truth.mimicMatrix.find((r) => r !== trueRow) ?? truth.mimicMatrix[1];
    pushUnique({
      tier: "discriminator",
      deck,
      front: `${complaint}: how do you split ${trueRow.diagnosis} vs ${mimicRow.diagnosis}?`,
      back: `${trueRow.diagnosis}: ${trueRow.historyPivot || trueRow.bedsideExam} (Test: ${trueRow.firstTest}).\n${mimicRow.diagnosis}: ${mimicRow.historyPivot || mimicRow.bedsideExam} (Test: ${mimicRow.firstTest}).`,
      context: `Mimic showdown · ${complaint}`,
      gapKind: "mimic_contrast",
    });
  }

  // 5. Framing trap or safety pitfall card
  if (ev?.safetyIssues?.length) {
    pushUnique({
      tier: "detail",
      deck,
      front: `Ward safety trap in ${truth.diagnosis}: what must you avoid?`,
      back: ev.safetyIssues[0],
      context: `Safety pitfall · ${truth.diagnosis}`,
      gapKind: "safety_trap",
    });
  } else if (truth.modifier === "framing_trap" && truth.modifierDetail) {
    pushUnique({
      tier: "discriminator",
      deck,
      front: `Cognitive bias trap in ${complaint}: what discordant clue breaks the false anchor for ${truth.diagnosis}?`,
      back: truth.modifierDetail,
      context: `Framing trap · ${truth.diagnosis}`,
      gapKind: "safety_trap",
    });
  }

  // 6. Causal domino card
  if (truth.seededCausalLink) {
    const link = truth.seededCausalLink;
    pushUnique({
      tier: "causal_chain",
      deck,
      front: `Why can ${link.fromTopic} lead to ${link.toCondition}, and when do you suspect it at the bedside?`,
      back: `${link.mechanismHop}. Trigger: ${link.wardActionTrigger}`,
      context: `Causal domino · ${truth.diagnosis}`,
      gapKind: "causal_chain",
    });
  }

  // 7. Fallback to concise teaching pearls if student had < 2 gap cards
  if (out.length < 2) {
    for (const t of (truth.teachingPoints ?? []).slice(0, 3)) {
      pushUnique({
        tier: "key_fact",
        deck,
        front: `Ward pearl (${truth.diagnosis}): ${t.split(/[—:–]/)[0].trim()}?`,
        back: t,
        context: `Ward case · ${truth.diagnosis}`,
        gapKind: "pearl",
      });
    }
  }

  return out.slice(0, 6);
}

// ---------------------------------------------------------------------------------------------
// Feature #13: Longitudinal "Chief-Complaint Mastery Tracker"

export interface ComplaintMasteryRow {
  schemaId: string;
  presentingProblem: string;
  system: OrganSystem;
  totalCore: number;
  seenCount: number;
  nailedCount: number;
  mustNotMissTotal: number;
  mustNotMissNailed: number;
  pct: number;
  nailedDiagnoses: string[];
  unseenMustNotMiss: string[];
  /** Next recommended etiology to drill (blinded!) — prioritizes unseen must-not-miss first */
  nextUnseenEtiology: string | null;
}

export function computeComplaintMastery(
  encs: WardEncounter[],
  catalog: SyndromeDdxSchema[],
): ComplaintMasteryRow[] {
  const finished = (encs ?? []).filter(
    (e) =>
      e.status === "done" &&
      e.evaluation &&
      e.truth &&
      (e.mode === "disclosure" || e.mode === "trajectory_48h" || e.mode === "speed_hx"),
  );

  const rows: ComplaintMasteryRow[] = [];

  for (const schema of catalog) {
    const mnm = schema.buckets.mustNotMiss ?? [];
    const common = schema.buckets.common ?? [];
    // Deduplicate core etiologies (must-not-miss + top common)
    const coreEntries: { diagnosis: string; mustNotMiss: boolean }[] = [];
    const pushCore = (diagnosis: string, mustNotMiss: boolean) => {
      if (!diagnosis.trim()) return;
      if (coreEntries.some((c) => sameDiagnosis(c.diagnosis, diagnosis))) return;
      coreEntries.push({ diagnosis, mustNotMiss });
    };
    mnm.slice(0, 6).forEach((e) => pushCore(e.diagnosis, true));
    common.slice(0, 6).forEach((e) => pushCore(e.diagnosis, false));
    if (!coreEntries.length) continue;

    const seenSet = new Set<string>();
    const nailedSet = new Set<string>();

    for (const enc of finished) {
      const diag = enc.truth!.diagnosis;
      const complaintMatches =
        enc.truth!.seededDdxId === schema.id ||
        sameDiagnosis(enc.truth!.chiefComplaint || "", schema.presentingProblem) ||
        schema.aliases.some((a) => sameDiagnosis(enc.truth!.chiefComplaint || "", a));

      for (const entry of coreEntries) {
        if (sameDiagnosis(diag, entry.diagnosis) || (complaintMatches && sameDiagnosis(enc.topic, entry.diagnosis))) {
          seenSet.add(entry.diagnosis);
          if (enc.evaluation!.diagnosisCorrect) nailedSet.add(entry.diagnosis);
        }
      }
    }

    const mustNotMissTotal = coreEntries.filter((c) => c.mustNotMiss).length;
    const mustNotMissNailed = coreEntries.filter((c) => c.mustNotMiss && nailedSet.has(c.diagnosis)).length;
    const unseenMustNotMiss = coreEntries.filter((c) => c.mustNotMiss && !nailedSet.has(c.diagnosis)).map((c) => c.diagnosis);
    const unseenCommon = coreEntries.filter((c) => !c.mustNotMiss && !nailedSet.has(c.diagnosis)).map((c) => c.diagnosis);
    const nextUnseenEtiology = unseenMustNotMiss[0] ?? unseenCommon[0] ?? null;

    rows.push({
      schemaId: schema.id,
      presentingProblem: schema.presentingProblem,
      system: schema.system,
      totalCore: coreEntries.length,
      seenCount: seenSet.size,
      nailedCount: nailedSet.size,
      mustNotMissTotal,
      mustNotMissNailed,
      pct: Math.round((nailedSet.size / coreEntries.length) * 100),
      nailedDiagnoses: [...nailedSet],
      unseenMustNotMiss,
      nextUnseenEtiology,
    });
  }

  return rows.sort((a, b) => b.seenCount - a.seenCount || b.nailedCount - a.nailedCount || a.presentingProblem.localeCompare(b.presentingProblem));
}

