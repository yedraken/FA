import {readTakeaways,takeawayInstructions,takeawaySchema} from "./takeaways";
// Client AI facade for the ward engine. The helper (fast) model maps causal chains; the main model compiles truth
// sheets, grades and writes drills; the tutor model resolves encounter turns.

import { activeAiConfig, helperAiConfig, tutorAiConfig } from "../ai/client";
import { callJson } from "../ai/providers";
import {
  BAYES_SYSTEM,
  CAUSAL_BRIDGE_SYSTEM,
  DEBRIEF_EXTRAS_SYSTEM,
  MIMIC_COMPARE_SYSTEM,
  REGISTRAR_HUDDLE_SYSTEM,
  SCT_SYSTEM,
  SYNTHESIS_GRADER_SYSTEM,
  TRUTH_SHEET_SYSTEM,
  TURN_RESOLVER_SYSTEM,
  WARD_GRADER_SYSTEM,
  bayesPrompt,
  causalBridgePrompt,
  debriefExtrasPrompt,
  historyRules,
  mimicComparePrompt,
  registrarHuddlePrompt,
  sctPrompt,
  synthesisPrompt,
  truthSheetPrompt,
  turnPrompt,
  wardGradePrompt,
} from "../ai/prompts/wardPrompts";
import { getGuidelineStyle } from "../guidelines";
import { getLabUnits } from "../units";
import type { Exam, OrganSystem, Question } from "../types";
import { uid } from "../util/id";
import { curatedLinksFor, matchTopicToDdx, parseDdxJson, slug, type DdxMatch } from "./ddxCatalog";
import { ORDER_NAMES } from "./orderCatalog";
import { analyzeClinicianUtterance, bedsideState, cannotSpeak, evolveEmotionalState, mannerFor, readDelivery, readInformant, readPresentation } from "./presentation";
import { normalizePanel } from "./scoring";
import { getBridge, loadCatalog, putBridge } from "./store";
import type {
  BayesianDrill,
  CausalLink,
  ClockBranch,
  HistoryBucketCategory,
  HxFrameworkDomain,
  MedRecEntry,
  PreTestDdx,
  SctItem,
  SyndromeDdxSchema,
  SynthesisRecord,
  TopicClinicalBridge,
  TriageWarmup,
  WardCommit,
  WardDelivery,
  WardEvaluation,
  WardExamItem,
  WardHistoryItem,
  WardHuddleHint,
  WardMimicRow,
  WardModifier,
  WardTruthSheet,
  WardTurn,
  WardTurnSignal,
  WardVitals,
  WhatIfPivot,
} from "./types";

/** Safely converts any AI JSON value (string, number, or structured object like { name, dose, frequency }) into clean clinical text — never "[object Object]". */
export function formatClinicalItem(x: unknown): string {
  if (x == null) return "";
  if (typeof x === "string") return x.trim();
  if (typeof x === "number" || typeof x === "boolean") return String(x).trim();
  if (Array.isArray(x)) return x.map(formatClinicalItem).filter(Boolean).join(", ");
  if (typeof x === "object") {
    const o = x as Record<string, unknown>;
    const pick = (...keys: string[]) => {
      for (const k of keys) {
        const v = o[k];
        if (typeof v === "string" && v.trim()) return v.trim();
        if (typeof v === "number" && Number.isFinite(v)) return String(v);
      }
      return "";
    };
    const primary = pick("name", "drug", "medication", "med", "substance", "allergen", "condition", "diagnosis", "action", "title", "label", "item", "text", "description");
    const dose = pick("dose", "dosage", "strength", "amount");
    const route = pick("route", "via");
    const freq = pick("frequency", "freq", "schedule", "timing", "regimen");
    const extra = pick("indication", "reaction", "reason", "status", "note", "detail", "details");
    const mainParts = [primary, dose, route, freq].filter(Boolean);
    if (mainParts.length > 0) {
      const base = mainParts.join(" ");
      return extra && !base.toLowerCase().includes(extra.toLowerCase()) ? `${base} (${extra})` : base;
    }
    const vals = Object.values(o).map(formatClinicalItem).filter(Boolean);
    return vals.join(" — ");
  }
  return "";
}

const str = (x: unknown) => formatClinicalItem(x);
const strs = (x: unknown) => (Array.isArray(x) ? x.map(formatClinicalItem).filter((s) => Boolean(s) && s !== "[object Object]") : typeof x === "string" && x.trim() ? [x.trim()] : []);
const num = (x: unknown, d = 0) => (Number.isFinite(Number(x)) ? Number(x) : d);

function toLink(raw: unknown, fallbackFrom: string): CausalLink | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const to = str(r.toCondition);
  const hop = str(r.mechanismHop);
  if (!to || !hop) return null;
  return {
    id: uid("link"),
    fromTopic: str(r.fromTopic) || fallbackFrom,
    mechanismHop: hop,
    toCondition: to,
    ...(str(r.bidirectionalNote) ? { bidirectionalNote: str(r.bidirectionalNote) } : {}),
    labOrExamTrap: str(r.labOrExamTrap),
    wardActionTrigger: str(r.wardActionTrigger),
  };
}

/** A question's "topic" for matching: the diagnosis/answer and the fact it tests. */
export function questionTopic(q: Question): { topic: string; context: string } {
  const answer = q.choices.find((c) => c.id === q.correctChoiceId)?.text ?? "";
  const topic = q.explanation.faFactTag?.trim() || q.sourceFact.title || answer;
  const context = [
    `Fact: ${q.sourceFact.title}${q.sourceFact.fact ? ` — ${q.sourceFact.fact}` : ""}`,
    answer ? `Keyed answer: ${answer}` : "",
    q.explanation.educationalObjective ? `Objective: ${q.explanation.educationalObjective}` : "",
    `Vignette: ${q.stem.slice(0, 900)} ${q.leadIn}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { topic, context };
}

/** Where a topic sits on your DDx lists (+ the presenting complaint of a vignette). */
export async function ddxMatchesFor(topic: string, extra?: string): Promise<DdxMatch[]> {
  const cat = await loadCatalog();
  const byTopic = matchTopicToDdx(topic, cat, 14);
  if (!extra) return byTopic;
  const more = matchTopicToDdx(extra, cat, 6).filter((m) => m.kind === "complaint" && !byTopic.some((b) => b.schema.id === m.schema.id));
  return [...byTopic, ...more];
}

/** Mechanistic → clinical dominoes for a topic (cached on this device; `refresh` asks the AI again). */
export async function buildTopicClinicalBridge(p: { topic: string; context?: string; exam: Exam; system: OrganSystem; refresh?: boolean; signal?: AbortSignal }): Promise<{ bridge: TopicClinicalBridge; matches: DdxMatch[] }> {
  const id = `chain_${slug(p.topic)}`;
  const matches = await ddxMatchesFor(p.topic, p.context);
  const cached = p.refresh ? undefined : await getBridge(id);
  if (cached) return { bridge: cached, matches };
  const topicCurated = curatedLinksFor(p.topic);
  const raw = await callJson<{ downstreamChains?: unknown[]; upstreamTriggers?: unknown[]; wardPearls?: unknown[] }>(helperAiConfig(), {
    system: CAUSAL_BRIDGE_SYSTEM,
    prompt: causalBridgePrompt({
      topic: p.topic,
      context: p.context,
      exam: p.exam,
      ddx: matches.slice(0, 10).map((m) => ({ complaint: m.schema.presentingProblem, entry: m.entry?.diagnosis, mustNotMiss: m.entry?.mustNotMiss })),
      curated: topicCurated,
      guidelineStyle: getGuidelineStyle(),
    }),
    maxTokens: 4096,
    thinkingBudget: 0,
    signal: p.signal,
    label: "ward:causal-bridge",
  });
  const bridge: TopicClinicalBridge = {
    id,
    topicTitle: p.topic,
    examContext: p.exam,
    system: p.system,
    downstreamChains: [...topicCurated, ...(raw.downstreamChains ?? []).map((x) => toLink(x, p.topic)).filter((x): x is CausalLink => !!x)].slice(0, 6),
    upstreamTriggers: (raw.upstreamTriggers ?? []).map((x) => toLink(x, p.topic)).filter((x): x is CausalLink => !!x).slice(0, 4),
    matchedDdxIds: matches.map((m) => m.schema.id),
    wardPearls: strs(raw.wardPearls).slice(0, 4),
    updatedAt: Date.now(),
  };
  await putBridge(bridge);
  return { bridge, matches };
}

// ---------------------------------------------------------------------------------------------
// Drills

export async function gradeBlankPageSynthesis(p: { vignette: string; answer?: string; objective?: string; schema?: SyndromeDdxSchema; attempt: Omit<SynthesisRecord, "kind" | "stage" | "grade"> }): Promise<NonNullable<SynthesisRecord["grade"]>> {
  const raw = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: SYNTHESIS_GRADER_SYSTEM,
    prompt: synthesisPrompt({ ...p, attempt: p.attempt }),
    maxTokens: 3000,
    thinkingBudget: 0,
    label: "ward:synthesis-grade",
  });
  return {
    score: Math.max(0, Math.min(100, Math.round(num(raw.score)))),
    feedback: str(raw.feedback),
    missed: strs(raw.missed),
    qualifiers: [...strs(raw.qualifiers), ...strs(raw.missingQualifiers).map((q) => `missing: ${q}`)],
  };
}

export async function generateSctSet(topic: string, context?: string, exam: Exam = "step1"): Promise<{ vignette: string; items: SctItem[] }> {
  const raw = await callJson<{ vignette?: unknown; items?: unknown[] }>(activeAiConfig(), {
    system: SCT_SYSTEM,
    prompt: sctPrompt(topic, context, exam),
    maxTokens: 3000,
    thinkingBudget: 0,
    label: "ward:sct",
  });
  const items = (raw.items ?? [])
    .map((x) => {
      const r = (x ?? {}) as Record<string, unknown>;
      return { hypothesis: str(r.hypothesis), newInfo: str(r.newInfo), panel: normalizePanel(r.panel), rationale: str(r.rationale) };
    })
    .filter((i) => i.hypothesis && i.newInfo)
    .slice(0, 3);
  if (!items.length) throw new Error("The AI didn't return usable SCT items — try again.");
  return { vignette: str(raw.vignette), items };
}

export async function generateBayesianDrill(topic: string, context?: string): Promise<BayesianDrill> {
  const r = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: BAYES_SYSTEM,
    prompt: bayesPrompt(topic, context),
    maxTokens: 2000,
    thinkingBudget: 0,
    label: "ward:bayes",
  });
  const p = (x: unknown, d: number) => Math.min(0.99, Math.max(0.01, num(x, d)));
  const drill: BayesianDrill = {
    vignette: str(r.vignette),
    condition: str(r.condition) || topic,
    referencePretest: p(r.referencePretest, 0.3),
    test: str(r.test),
    lrPositive: Math.max(1, num(r.lrPositive, 5)),
    lrNegative: Math.min(1, Math.max(0.01, num(r.lrNegative, 0.2))),
    result: r.result === "negative" ? "negative" : "positive",
    testThreshold: p(r.testThreshold, 0.05),
    treatThreshold: p(r.treatThreshold, 0.6),
    explanation: str(r.explanation),
  };
  if (drill.testThreshold >= drill.treatThreshold) drill.treatThreshold = Math.min(0.95, drill.testThreshold + 0.3);
  if (!drill.vignette || !drill.test) throw new Error("The AI didn't return a usable drill — try again.");
  return drill;
}

// ---------------------------------------------------------------------------------------------
// Encounters

function parseFiniteVital(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function parseVitalsDelta(raw: unknown): Partial<WardVitals> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const out: Partial<WardVitals> = {};
  const hr = parseFiniteVital(o.hr);
  if (hr != null) out.hr = Math.round(hr);
  if (typeof o.bp === "string" && /[+-]?\d{1,3}\s*\/\s*[+-]?\d{1,3}/.test(o.bp)) out.bp = o.bp.trim();
  const rr = parseFiniteVital(o.rr);
  if (rr != null) out.rr = Math.round(rr);
  const spo2 = parseFiniteVital(o.spo2);
  if (spo2 != null) out.spo2 = Math.round(spo2);
  const temp = parseFiniteVital(o.temp);
  if (temp != null) out.temp = temp;
  const gcs = parseFiniteVital(o.gcs);
  if (gcs != null) out.gcs = Math.round(gcs);
  if (typeof o.o2 === "boolean") out.o2 = o.o2;
  return Object.keys(out).length ? out : undefined;
}

function parseClockBranch(raw: unknown): ClockBranch | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const event = str(o.event);
  if (!event) return undefined;
  const vd = parseVitalsDelta(o.nextVitals ?? o.vitalsDelta ?? o.vitals);
  const labEffects = strs(o.labEffects);
  return {
    event,
    findings: strs(o.findings),
    ...(vd ? { vitalsDelta: vd } : {}),
    ...(labEffects.length ? { labEffects } : {}),
  };
}

const VALID_HX_CATS = new Set<HistoryBucketCategory>(["risk", "tempo", "positive", "negative", "background"]);
const VALID_TURN_SIGNALS = new Set<WardTurnSignal>(["pivot", "rule_out", "low_yield", "anchoring"]);

export async function compileWardEncounter(p: {
  mode: "disclosure" | "trajectory_48h" | "speed_hx";
  modifier: WardModifier;
  topic: string;
  context?: string;
  exam: Exam;
  level?: string;
  schema?: SyndromeDdxSchema;
  link?: CausalLink;
  blindSpotFocus?: string;
  blindedTopic?: boolean;
  noisyPatient?: boolean;
  signal?: AbortSignal;
}): Promise<WardTruthSheet> {
  const r = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: TRUTH_SHEET_SYSTEM,
    prompt: truthSheetPrompt({ ...p, orderNames: ORDER_NAMES, units: getLabUnits(), guidelineStyle: getGuidelineStyle() }),
    maxTokens: 6000,
    thinkingBudget: 0,
    signal: p.signal,
    label: "ward:truth-sheet",
  });
  const v = (r.vitals ?? {}) as Record<string, unknown>;
  const ddx = (r.ddx ?? {}) as Record<string, unknown>;

  const historyItems = (raw: unknown): WardHistoryItem[] => (Array.isArray(raw) ? raw : [])
    .map((it): WardHistoryItem | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const topic = str(o.topic);
      const answer = str(o.answer);
      if (!topic || !answer) return null;
      const cat = str(o.category) as HistoryBucketCategory;
      const disc = str(o.discriminates);
      return {
        topic,
        answer,
        ...(o.highYield === true ? { highYield: true } : {}),
        ...(disc ? { discriminates: disc } : {}),
        ...(VALID_HX_CATS.has(cat) ? { category: cat } : {}),
      };
    })
    .filter((x): x is WardHistoryItem => !!x);
  const history = historyItems(r.history);
  const collateral = historyItems(r.collateral).slice(0, 8);
  const presentation = readPresentation(r.presentation);
  const informant = readInformant(r.informant);

  const exam: WardExamItem[] = (Array.isArray(r.exam) ? r.exam : [])
    .map((it): WardExamItem | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const system = str(o.system);
      const finding = str(o.finding);
      if (!system || !finding) return null;
      const disc = str(o.discriminates);
      return {
        system,
        finding,
        ...(o.highYield === true ? { highYield: true } : {}),
        ...(disc ? { discriminates: disc } : {}),
      };
    })
    .filter((x): x is WardExamItem => !!x);

  const hxFramework: HxFrameworkDomain[] = (Array.isArray(r.hxFramework) ? r.hxFramework : [])
    .map((it): HxFrameworkDomain | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const domain = str(o.domain);
      const mustAsk = str(o.mustAsk);
      if (!domain || !mustAsk) return null;
      return { domain, mustAsk, whyItMatters: str(o.whyItMatters) };
    })
    .filter((x): x is HxFrameworkDomain => !!x)
    .slice(0, 6);

  const mimicMatrix: WardMimicRow[] = (Array.isArray(r.mimicMatrix) ? r.mimicMatrix : [])
    .map((it): WardMimicRow | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const diagnosis = str(o.diagnosis);
      if (!diagnosis) return null;
      return {
        diagnosis,
        historyPivot: str(o.historyPivot),
        bedsideExam: str(o.bedsideExam),
        firstTest: str(o.firstTest),
        wardTrap: str(o.wardTrap),
      };
    })
    .filter((x): x is WardMimicRow => !!x)
    .slice(0, 5);

  const whatIfPivots: WhatIfPivot[] = (Array.isArray(r.whatIfPivots) ? r.whatIfPivots : [])
    .map((it): WhatIfPivot | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const twist = str(o.twist);
      const newLeading = str(o.newLeading);
      if (!twist || !newLeading) return null;
      return {
        twist,
        newLeading,
        firstAction: str(o.firstAction),
        why: str(o.why),
      };
    })
    .filter((x): x is WhatIfPivot => !!x)
    .slice(0, 4);

  const topThreeQuestions = strs(r.topThreeQuestions).slice(0, 3);

  const truth: WardTruthSheet = {
    title: str(r.title) || p.topic,
    setting: str(r.setting) || "Medical admissions unit",
    handoff: str(r.handoff),
    chiefComplaint: str(r.chiefComplaint),
    age: Math.round(num(r.age, 50)),
    sex: r.sex === "F" ? "F" : "M",
    vitals: { hr: Math.round(num(v.hr, 90)), bp: str(v.bp) || "120/80", rr: Math.round(num(v.rr, 18)), spo2: Math.round(num(v.spo2, 97)), temp: num(v.temp, 37), ...(v.gcs != null ? { gcs: Math.round(num(v.gcs, 15)) } : {}) },
    history,
    ...(presentation ? { presentation } : {}),
    ...(informant ? { informant } : {}),
    ...(collateral.length ? { collateral } : {}),
    pmh: strs(r.pmh),
    meds: strs(r.meds),
    allergies: strs(r.allergies),
    social: str(r.social),
    exam,
    results: (Array.isArray(r.results) ? r.results : [])
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        return { order: str(o.order), result: str(o.result), abnormal: !!o.abnormal };
      })
      .filter((o) => o.order && o.result),
    diagnosis: str(r.diagnosis),
    ...(str(r.secondaryDiagnosis) ? { secondaryDiagnosis: str(r.secondaryDiagnosis) } : {}),
    ddx: { likely: strs(ddx.likely), mustNotMiss: strs(ddx.mustNotMiss), mimics: strs(ddx.mimics) },
    keyActions: strs(r.keyActions),
    dangerousActions: strs(r.dangerousActions),
    clock: (Array.isArray(r.clock) ? r.clock : [])
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const ifStabilized = parseClockBranch(o.ifStabilized);
        const ifMissed = parseClockBranch(o.ifMissed);
        const vitals = parseVitalsDelta(o.vitals);
        return {
          atMin: Math.max(0, Math.round(num(o.atMin))),
          label: str(o.label),
          event: str(o.event) || ifMissed?.event || ifStabilized?.event || "",
          findings: strs(o.findings),
          expectedActions: strs(o.expectedActions),
          ...(ifStabilized ? { ifStabilized } : {}),
          ...(ifMissed ? { ifMissed } : {}),
          ...(vitals ? { vitals } : {}),
        };
      })
      .filter((c) => c.event)
      .sort((a, b) => a.atMin - b.atMin),
    modifier: p.modifier,
    ...(str(r.modifierDetail) ? { modifierDetail: str(r.modifierDetail) } : {}),
    teachingPoints: strs(r.teachingPoints),
    ...(hxFramework.length ? { hxFramework } : {}),
    ...(mimicMatrix.length ? { mimicMatrix } : {}),
    ...(whatIfPivots.length ? { whatIfPivots } : {}),
    ...(topThreeQuestions.length ? { topThreeQuestions } : {}),
    ...(p.schema ? { seededDdxId: p.schema.id } : {}),
    ...(p.link ? { seededCausalLink: p.link } : {}),
  };
  if (!truth.diagnosis || !truth.handoff) throw new Error("The case couldn't be compiled — try again.");
  return truth;
}

export async function resolveWardTurn(
  truth: WardTruthSheet,
  turns: WardTurn[],
  action: { kind: string; input: string; source?: WardTurn["source"] },
  clockMin: number,
  signal?: AbortSignal,
  opts?: { noisyPatient?: boolean; personality?: string; currentVitals?: WardVitals; medRec?: MedRecEntry[]; clockEvents?: string[] },
): Promise<{ reply: string; revealed: string[]; answered?: WardTurn["answered"]; delivery?: WardDelivery; safety?: string; vitalsDelta?: Partial<WardVitals>; stabilized?: boolean }> {
  const ask = action.kind === "ask";
  const collateral = ask && action.source === "collateral";
  const now = bedsideState(truth, opts?.currentVitals ?? truth.vitals);
  const emotional = evolveEmotionalState(truth, opts?.currentVitals ?? truth.vitals, turns);
  const clinicianSignal = ask && !collateral ? analyzeClinicianUtterance(action.input) : null;
  const communicationHint = clinicianSignal
    ? [
        clinicianSignal.empathetic || clinicianSignal.reassuring
          ? "The clinician was reassuring or empathetic — respond with slightly more trust and openness."
          : "",
        clinicianSignal.shouldPatientInterrupt
          ? "The clinician's question was long or heavy with medical jargon — briefly ask them to put it more simply."
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  // The personality, evolving emotional state, and noisy-patient option belong to the patient, not to the relative.
  const manner = collateral
    ? ""
    : ` Maintain a ${mannerFor(opts?.personality, now.mind)} manner. ${emotional.promptSummary}${communicationHint ? ` ${communicationHint}` : ""} Respond to repetition, reassurance and deterioration consistently.`;
  const r = await callJson<Record<string, unknown>>(tutorAiConfig(), {
    system: TURN_RESOLVER_SYSTEM + (ask ? historyRules(action.source) : ""),
    prompt: turnPrompt(truth, turns, action, clockMin, getLabUnits(), collateral ? { ...opts, noisyPatient: false } : opts) + (ask ? manner : ""),
    maxTokens: 1200,
    thinkingBudget: 0,
    signal,
    label: `ward:turn ${action.kind}`,
  });
  const vitalsDelta = parseVitalsDelta(r.nextVitals ?? r.vitalsDelta);
  const stabilized = typeof r.stabilized === "boolean" ? r.stabilized : undefined;
  const answered = !ask
    ? undefined
    : !collateral && cannotSpeak(now.mind)
      ? "none"
      : (["full", "partial", "none"] as const).find((a) => a === r.answered);
  return {
    reply: str(r.reply) || "…",
    revealed: answered === "none" ? [] : strs(r.revealed),
    ...(answered ? { answered } : {}),
    ...(ask ? { delivery: readDelivery(r.delivery, now, action.source) } : {}),
    ...(str(r.safety) ? { safety: str(r.safety) } : {}),
    ...(vitalsDelta ? { vitalsDelta } : {}),
    ...(stabilized !== undefined ? { stabilized } : {}),
  };
}

/** Mid-case Socratic Registrar Huddle (Feature #10) — gives one bedside nudge without ever naming the diagnosis. */
export async function requestRegistrarHuddle(
  truth: WardTruthSheet,
  turns: WardTurn[],
  orders: { label: string; hypothesis?: string }[],
  clockMin: number,
  signal?: AbortSignal,
): Promise<string> {
  const r = await callJson<Record<string, unknown>>(tutorAiConfig(), {
    system: REGISTRAR_HUDDLE_SYSTEM,
    prompt: registrarHuddlePrompt(truth, turns, orders, clockMin),
    maxTokens: 500,
    thinkingBudget: 0,
    signal,
    label: "ward:registrar-huddle",
  });
  return str(r.nudge) || "Step back for ten seconds: check your vitals trend and make sure you've actively ruled out the top must-not-miss causes in your history and bedside exam.";
}

export async function gradeWardEncounter(
  truth: WardTruthSheet,
  turns: WardTurn[],
  orders: { label: string; orderedAtMin: number; studentRead?: string; repeatNumber?: number; hypothesis?: string }[],
  commit: WardCommit,
  medRecOrOpts?:
    | MedRecEntry[]
    | {
        medRec?: MedRecEntry[];
        preTestDdx?: PreTestDdx;
        triageWarmup?: TriageWarmup;
        huddleHints?: WardHuddleHint[];
        signal?: AbortSignal;
      },
): Promise<WardEvaluation> {
  const opts = Array.isArray(medRecOrOpts) ? { medRec: medRecOrOpts } : (medRecOrOpts ?? {});
  const r = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: WARD_GRADER_SYSTEM+" Also include skills as a JSON object of 0-100 scores for observed competencies only: History, Examination, Red flags, ECG, Radiology, Investigations, Differential, Management, Medication reconciliation, Escalation, Deterioration, SBAR, Communication, Avoiding premature closure. Omit unobserved skills. Include faster (one decision to recognise sooner), decisions as [{index,why,alternative,impact}] using zero based turn index for each critical decision. Do not credit senior rescue as independent escalation.",
    prompt: wardGradePrompt(truth, turns, orders, commit, {
      medRec: opts.medRec,
      preTestDdx: opts.preTestDdx,
      triageWarmup: opts.triageWarmup,
      huddleHints: opts.huddleHints,
      guidelineStyle: getGuidelineStyle(),
    }),
    maxTokens: 6000,
    thinkingBudget: 0,
    signal: opts.signal,
    label: "ward:grade",
  });

  const missedHistory = (Array.isArray(r.missedHistory) ? r.missedHistory : [])
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const topic = str(o.topic);
      const answer = str(o.answer);
      return topic && answer ? { topic, answer, why: str(o.why) } : null;
    })
    .filter((x): x is { topic: string; answer: string; why: string } => !!x)
    .slice(0, 6);

  const missedExam = (Array.isArray(r.missedExam) ? r.missedExam : [])
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const system = str(o.system);
      const finding = str(o.finding);
      return system && finding ? { system, finding, why: str(o.why) } : null;
    })
    .filter((x): x is { system: string; finding: string; why: string } => !!x)
    .slice(0, 5);

  const turnSignals = (Array.isArray(r.turnSignals) ? r.turnSignals : [])
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const turnIndex = Math.round(num(o.turnIndex, -1));
      const signal = str(o.signal) as WardTurnSignal;
      if (turnIndex < 0 || !VALID_TURN_SIGNALS.has(signal)) return null;
      const reason = str(o.reason);
      return { turnIndex, signal, ...(reason ? { reason } : {}) };
    })
    .filter((x): x is { turnIndex: number; signal: WardTurnSignal; reason?: string } => !!x);

  return {
    skills:Object.fromEntries(Object.entries(r.skills||{}).filter(([,v])=>typeof v==="number"&&v>=0&&v<=100)),
    faster:str(r.faster),
    decisions:Array.isArray(r.decisions)?r.decisions.filter(d=>d&&Number.isInteger(d.index)&&["why","alternative","impact"].every(k=>typeof d[k]==="string")):[],
    score: Math.max(0, Math.min(100, Math.round(num(r.score)))),
    diagnosisCorrect: !!r.diagnosisCorrect,
    ...(truth.secondaryDiagnosis ? { caughtSecondary: !!r.caughtSecondary } : {}),
    takeaways: readTakeaways(r.takeaways, truth),
    missedMustNotMiss: strs(r.missedMustNotMiss),
    efficiency: Math.max(0, Math.min(100, Math.round(num(r.efficiency)))),
    safetyIssues: strs(r.safetyIssues),
    ...(str(r.biasNotes) ? { biasNotes: str(r.biasNotes) } : {}),
    strengths: strs(r.strengths),
    improvements: strs(r.improvements),
    ...(missedHistory.length ? { missedHistory } : {}),
    ...(missedExam.length ? { missedExam } : {}),
    ...(turnSignals.length ? { turnSignals } : {}),
    ...(str(r.orderJustificationNote) ? { orderJustificationNote: str(r.orderJustificationNote) } : {}),
    debrief: str(r.debrief),
  };
}

// ---------------------------------------------------------------------------------------------
// Mimic Showdown Discriminator Matrix (Feature 4, cached locally)

export interface MimicMatrixRow {
  diagnosis: string;
  historyPivot: string;
  bedsideExam: string;
  firstTest: string;
  wardTrap: string;
}

export interface MimicMatrixResult {
  complaint: string;
  diagnoses: string[];
  rows: MimicMatrixRow[];
  summaryPearl: string;
  createdAt: number;
}

const MIMIC_CACHE_KEY = "fa-qbank:mimic-matrix:v1";

function mimicCacheKey(complaint: string, diagnoses: string[]): string {
  return `${slug(complaint)}::${[...diagnoses].map(slug).sort().join("|")}`;
}

function readMimicCache(): Record<string, MimicMatrixResult> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(MIMIC_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, MimicMatrixResult>) : {};
  } catch {
    return {};
  }
}

function writeMimicCache(key: string, value: MimicMatrixResult): void {
  if (typeof window === "undefined") return;
  try {
    const map = readMimicCache();
    map[key] = value;
    // Keep cache bounded to the latest 40 matrices
    const keys = Object.keys(map);
    if (keys.length > 40) {
      keys
        .sort((a, b) => (map[a].createdAt ?? 0) - (map[b].createdAt ?? 0))
        .slice(0, keys.length - 40)
        .forEach((k) => delete map[k]);
    }
    window.localStorage.setItem(MIMIC_CACHE_KEY, JSON.stringify(map));
  } catch {
    /* ignore quota errors */
  }
}

export async function compareMimicsWithAi(p: {
  complaint: string;
  diagnoses: string[];
  exam?: Exam;
  refresh?: boolean;
  signal?: AbortSignal;
}): Promise<MimicMatrixResult> {
  const cleanDiags = p.diagnoses.map((d) => d.trim()).filter(Boolean).slice(0, 3);
  if (cleanDiags.length < 2) throw new Error("Select 2–3 diagnoses to compare.");
  const key = mimicCacheKey(p.complaint, cleanDiags);
  if (!p.refresh) {
    const cached = readMimicCache()[key];
    if (cached && cached.rows?.length >= 2) return cached;
  }
  const raw = await callJson<{ rows?: unknown[]; summaryPearl?: unknown }>(helperAiConfig(), {
    system: MIMIC_COMPARE_SYSTEM,
    prompt: mimicComparePrompt({
      complaint: p.complaint,
      diagnoses: cleanDiags,
      exam: p.exam ?? "step2ck",
      guidelineStyle: getGuidelineStyle(),
    }),
    maxTokens: 2500,
    thinkingBudget: 0,
    signal: p.signal,
    label: "ward:mimic-compare",
  });
  const rows: MimicMatrixRow[] = (Array.isArray(raw.rows) ? raw.rows : [])
    .map((x, idx) => {
      const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return {
        diagnosis: str(o.diagnosis) || cleanDiags[idx] || "",
        historyPivot: str(o.historyPivot) || "—",
        bedsideExam: str(o.bedsideExam) || "—",
        firstTest: str(o.firstTest) || "—",
        wardTrap: str(o.wardTrap) || "—",
      };
    })
    .filter((r) => r.diagnosis);
  if (rows.length < 2) throw new Error("The AI didn't return a usable comparison matrix — try again.");
  const res: MimicMatrixResult = {
    complaint: p.complaint,
    diagnoses: cleanDiags,
    rows,
    summaryPearl: str(raw.summaryPearl),
    createdAt: Date.now(),
  };
  writeMimicCache(key, res);
  return res;
}

// ---------------------------------------------------------------------------------------------
// DDx import: messy notes → structured complaints

const DDX_STRUCTURE_SYSTEM = `You turn a medical student's messy differential-diagnosis notes into structured presenting complaints.
Keep their content: do not add diagnoses they didn't write (you may fix obvious spelling). Group causes the way they grouped them (by mechanism or organ); if they didn't group, group sensibly. Mark must-not-miss items they flagged (⚑, !, red, "don't miss", caps) — and also the classic must-not-miss killers if clearly present.
Output JSON: { "schemas": [ { "presentingProblem": "", "groups": [ { "label": "", "entries": [ { "diagnosis": "", "mustNotMiss": false } ] } ], "keyPivotQuestions": ["optional high-yield bedside discriminators they wrote"] } ] }
Return ONLY the JSON.`;

export async function structureDdxWithAi(text: string): Promise<SyndromeDdxSchema[]> {
  const raw = await callJson<{ schemas?: unknown[] }>(helperAiConfig(), {
    system: DDX_STRUCTURE_SYSTEM,
    prompt: `Notes:\n${text.slice(0, 30000)}\n\nStructure them as JSON.`,
    maxTokens: 16000,
    thinkingBudget: 0,
    label: "ward:ddx-structure",
  });
  return parseDdxJson(JSON.stringify(raw.schemas ?? []));
}

export interface WardReportContext {
  repeatNumber?: number;
  priorResult?: string;
  treatments?: string[];
  clockMin?: number;
  liveVitals?: WardVitals;
  clockEvents?: string[];
  labEffects?: string[];
}

export function buildWardReportPayload(
  t: WardTruthSheet,
  label: string,
  ctx?: WardReportContext,
): Record<string, unknown> {
  const { age, sex, diagnosis, secondaryDiagnosis, vitals, chiefComplaint, exam, results, dangerousActions, keyActions } = t;
  const gas = /blood gas|\bvbg\b|\babg\b/i.test(label);
  const liveVitals = ctx?.liveVitals ?? vitals;
  const treatments = ctx?.treatments ?? [];
  const clockEvents = ctx?.clockEvents ?? [];
  const labEffects = ctx?.labEffects ?? [];

  if (ctx?.repeatNumber != null) {
    return {
      test: label,
      repeatNumber: ctx.repeatNumber,
      atMin: ctx.clockMin ?? 0,
      units: getLabUnits(),
      format: gas
        ? "pH, PCO2, PO2, HCO3, K+, glucose (if relevant), lactate, oxygen support. Separate fields with semicolons. Include units and respect specimen type."
        : "Concise lab line with requested units and comparison to prior value (under 45 words).",
      priorResult: ctx.priorResult ?? "(not previously resulted)",
      treatmentsGivenSoFar: treatments.length ? treatments : ["(none yet)"],
      liveVitals,
      ...(clockEvents.length ? { clinicalEventsSoFar: clockEvents } : {}),
      ...(labEffects.length ? { expectedLabEffects: labEffects } : {}),
      age,
      sex,
      diagnosis,
      secondaryDiagnosis,
      chiefComplaint,
      keyActions,
      dangerousActions,
      baselineResults: results.map((res) => `${res.order}: ${res.result}`),
    };
  }

  return {
    test: label,
    ...(ctx?.clockMin != null ? { atMin: ctx.clockMin } : {}),
    units: getLabUnits(),
    format: gas
      ? "pH, PCO2, PO2, HCO3, lactate, oxygen support. Separate fields with semicolons. Include units and respect specimen type."
      : "Findings: ... Impression: ... (under 70 words)",
    age,
    sex,
    diagnosis,
    secondaryDiagnosis,
    vitals: liveVitals,
    ...(treatments.length ? { treatmentsGivenSoFar: treatments } : {}),
    ...(clockEvents.length ? { clinicalEventsSoFar: clockEvents } : {}),
    ...(labEffects.length ? { expectedLabEffects: labEffects } : {}),
    chiefComplaint,
    exam: exam.map((e) => e.finding),
    results: results.map((res) => res.order + " " + res.result),
  };
}

export async function requestWardReport(
  t: WardTruthSheet,
  label: string,
  signal: AbortSignal,
  reportContext?: WardReportContext,
): Promise<{ result: string; abnormal: boolean; trendNote?: string }> {
  const gas = /blood gas|\bvbg\b|\babg\b/i.test(label);
  const payload = buildWardReportPayload(t, label, reportContext);
  if (reportContext?.repeatNumber != null) {
    const r = await callJson<{ result?: string; abnormal?: boolean; trendNote?: string }>(tutorAiConfig(), {
      label: "ward:report-repeat",
      signal,
      thinkingBudget: 0,
      maxTokens: 500,
      system:
        'Write a physiologically accurate, case-grounded REPEAT serial lab/blood gas result for a fictional teaching case. Ground every number strictly in the patient diagnosis, comorbidities, baseline/prior result, elapsed time, live vitals, clinical course events, and the exact treatments given or omitted (e.g., if insulin was given in DKA without potassium repletion, potassium falls realistically; if shock/sepsis has not received appropriate resuscitation, lactate persists or worsens; if ACS, troponin shows an appropriate serial delta). Return JSON {"result":"...","abnormal":boolean,"trendNote":"short 4-8 word trend summary"}. No management instructions, answer key, or teaching commentary.',
      prompt: JSON.stringify(payload),
    });
    const result = str(r.result);
    if (!result || typeof r.abnormal !== "boolean" || (gas && !/pH\s*[:=]?\s*\d/i.test(result))) {
      throw Error("Incomplete simulated repeat report");
    }
    const trendNote = str(r.trendNote) || `Repeat #${reportContext.repeatNumber}`;
    return { result, abnormal: r.abnormal, trendNote };
  }

  const r = await callJson<{ result?: string; abnormal?: boolean }>(tutorAiConfig(), {
    label: "ward:report",
    signal,
    thinkingBudget: 0,
    maxTokens: 450,
    system: 'Write a simulated baseline test report for a fictional teaching case. Keep consistent with all supplied observations, live vitals, treatments given, and clinical course events. Return JSON {"result":"...","abnormal":boolean}. No management, answer key or teaching commentary.',
    prompt: JSON.stringify(payload),
  });
  const result = str(r.result);
  if (!result || typeof r.abnormal !== "boolean" || (gas && !/pH\s*[:=]?\s*\d/i.test(result))) {
    throw Error("Incomplete simulated report");
  }
  return { result, abnormal: r.abnormal };
}

/** Lazily generates post-case Mimic Matrix, What-If Pivots, and Must-Ask Hx Checklist on demand in debrief. */
export async function enrichWardDebriefExtras(
  truth: WardTruthSheet,
  exam: Exam,
  signal?: AbortSignal,
): Promise<{ hxFramework: HxFrameworkDomain[]; mimicMatrix: WardMimicRow[]; whatIfPivots: WhatIfPivot[] }> {
  const r = await callJson<Record<string, unknown>>(helperAiConfig(), {
    system: DEBRIEF_EXTRAS_SYSTEM,
    prompt: debriefExtrasPrompt(truth, exam, getGuidelineStyle()),
    maxTokens: 3000,
    thinkingBudget: 0,
    signal,
    label: "ward:debrief-extras",
  });
  const hxFramework: HxFrameworkDomain[] = (Array.isArray(r.hxFramework) ? r.hxFramework : [])
    .map((it): HxFrameworkDomain | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const domain = str(o.domain);
      const mustAsk = str(o.mustAsk);
      if (!domain || !mustAsk) return null;
      return { domain, mustAsk, whyItMatters: str(o.whyItMatters) };
    })
    .filter((x): x is HxFrameworkDomain => !!x)
    .slice(0, 6);

  const mimicMatrix: WardMimicRow[] = (Array.isArray(r.mimicMatrix) ? r.mimicMatrix : [])
    .map((it): WardMimicRow | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const diagnosis = str(o.diagnosis);
      if (!diagnosis) return null;
      return {
        diagnosis,
        historyPivot: str(o.historyPivot),
        bedsideExam: str(o.bedsideExam),
        firstTest: str(o.firstTest),
        wardTrap: str(o.wardTrap),
      };
    })
    .filter((x): x is WardMimicRow => !!x)
    .slice(0, 5);

  const whatIfPivots: WhatIfPivot[] = (Array.isArray(r.whatIfPivots) ? r.whatIfPivots : [])
    .map((it): WhatIfPivot | null => {
      const o = (it ?? {}) as Record<string, unknown>;
      const twist = str(o.twist);
      const newLeading = str(o.newLeading);
      if (!twist || !newLeading) return null;
      return { twist, newLeading, firstAction: str(o.firstAction), why: str(o.why) };
    })
    .filter((x): x is WhatIfPivot => !!x)
    .slice(0, 4);

  if (!hxFramework.length && !mimicMatrix.length && !whatIfPivots.length) {
    throw new Error("Could not generate debrief extras — try again.");
  }
  return { hxFramework, mimicMatrix, whatIfPivots };
}

export async function draftWardTakeaways(enc:import("./types").WardEncounter){
 if(!enc.truth||!enc.evaluation||enc.status!=="done")return []
 const {missedHistory,missedExam,missedMustNotMiss,safetyIssues,improvements,debrief}=enc.evaluation
 const r=await callJson<Record<string,unknown>>(activeAiConfig(),{
 system:"You are a clinical educator. Return only JSON. "+takeawayInstructions,
 prompt:"Return {"+takeawaySchema+"}. Quote evidence from facts only. "+JSON.stringify({facts:enc.truth,feedback:{missedHistory,missedExam,missedMustNotMiss,safetyIssues,improvements,debrief}}),
 maxTokens:1800,thinkingBudget:0,label:"ward:takeaways"})
 return readTakeaways(r.takeaways,enc.truth)
}
