// Client AI facade for the ward engine. The helper (fast) model maps causal chains; the main model compiles truth
// sheets, grades and writes drills; the tutor model resolves encounter turns.

import { activeAiConfig, helperAiConfig, tutorAiConfig } from "../ai/client";
import { callJson } from "../ai/providers";
import {
  BAYES_SYSTEM,
  CAUSAL_BRIDGE_SYSTEM,
  SCT_SYSTEM,
  SYNTHESIS_GRADER_SYSTEM,
  TRUTH_SHEET_SYSTEM,
  TURN_RESOLVER_SYSTEM,
  WARD_GRADER_SYSTEM,
  bayesPrompt,
  causalBridgePrompt,
  sctPrompt,
  synthesisPrompt,
  truthSheetPrompt,
  turnPrompt,
  wardGradePrompt,
} from "../ai/prompts/wardPrompts";
import { getLabUnits } from "../units";
import type { Exam, OrganSystem, Question } from "../types";
import { uid } from "../util/id";
import { curatedLinksFor, matchTopicToDdx, parseDdxJson, slug, type DdxMatch } from "./ddxCatalog";
import { ORDER_NAMES } from "./orderCatalog";
import { normalizePanel } from "./scoring";
import { getBridge, loadCatalog, putBridge } from "./store";
import type { BayesianDrill, CausalLink, SctItem, SyndromeDdxSchema, SynthesisRecord, TopicClinicalBridge, WardCommit, WardEvaluation, WardModifier, WardTruthSheet, WardTurn } from "./types";

const str = (x: unknown) => (typeof x === "string" ? x.trim() : x == null ? "" : String(x).trim());
const strs = (x: unknown) => (Array.isArray(x) ? x.map(str).filter(Boolean) : []);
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

export async function compileWardEncounter(p: {
  mode: "disclosure" | "trajectory_48h";
  modifier: WardModifier;
  topic: string;
  context?: string;
  exam: Exam;
  schema?: SyndromeDdxSchema;
  link?: CausalLink;
  signal?: AbortSignal;
}): Promise<WardTruthSheet> {
  const r = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: TRUTH_SHEET_SYSTEM,
    prompt: truthSheetPrompt({ ...p, orderNames: ORDER_NAMES, units: getLabUnits() }),
    maxTokens: 12000,
    thinkingBudget: 0,
    signal: p.signal,
    label: "ward:truth-sheet",
  });
  const v = (r.vitals ?? {}) as Record<string, unknown>;
  const ddx = (r.ddx ?? {}) as Record<string, unknown>;
  const pairs = <K extends string, L extends string>(x: unknown, a: K, b: L) =>
    (Array.isArray(x) ? x : [])
      .map((it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        return { [a]: str(o[a]), [b]: str(o[b]) } as Record<K | L, string>;
      })
      .filter((o) => o[a] && o[b]);
  const truth: WardTruthSheet = {
    title: str(r.title) || p.topic,
    setting: str(r.setting) || "Medical admissions unit",
    handoff: str(r.handoff),
    chiefComplaint: str(r.chiefComplaint),
    age: Math.round(num(r.age, 50)),
    sex: r.sex === "F" ? "F" : "M",
    vitals: { hr: Math.round(num(v.hr, 90)), bp: str(v.bp) || "120/80", rr: Math.round(num(v.rr, 18)), spo2: Math.round(num(v.spo2, 97)), temp: num(v.temp, 37), ...(v.gcs != null ? { gcs: Math.round(num(v.gcs, 15)) } : {}) },
    history: pairs(r.history, "topic", "answer"),
    pmh: strs(r.pmh),
    meds: strs(r.meds),
    allergies: strs(r.allergies),
    social: str(r.social),
    exam: pairs(r.exam, "system", "finding"),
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
        return { atMin: Math.max(0, Math.round(num(o.atMin))), label: str(o.label), event: str(o.event), findings: strs(o.findings), expectedActions: strs(o.expectedActions) };
      })
      .filter((c) => c.event)
      .sort((a, b) => a.atMin - b.atMin),
    modifier: p.modifier,
    ...(str(r.modifierDetail) ? { modifierDetail: str(r.modifierDetail) } : {}),
    teachingPoints: strs(r.teachingPoints),
    ...(p.schema ? { seededDdxId: p.schema.id } : {}),
    ...(p.link ? { seededCausalLink: p.link } : {}),
  };
  if (!truth.diagnosis || !truth.handoff) throw new Error("The case couldn't be compiled — try again.");
  return truth;
}

export async function resolveWardTurn(truth: WardTruthSheet, turns: WardTurn[], action: { kind: string; input: string }, clockMin: number, signal?: AbortSignal): Promise<{ reply: string; revealed: string[]; safety?: string }> {
  const r = await callJson<Record<string, unknown>>(tutorAiConfig(), {
    system: TURN_RESOLVER_SYSTEM,
    prompt: turnPrompt(truth, turns, action, clockMin, getLabUnits()),
    maxTokens: 1200,
    thinkingBudget: 0,
    signal,
    label: `ward:turn ${action.kind}`,
  });
  return { reply: str(r.reply) || "…", revealed: strs(r.revealed), ...(str(r.safety) ? { safety: str(r.safety) } : {}) };
}

export async function gradeWardEncounter(truth: WardTruthSheet, turns: WardTurn[], orders: { label: string; orderedAtMin: number }[], commit: WardCommit): Promise<WardEvaluation> {
  const r = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: WARD_GRADER_SYSTEM,
    prompt: wardGradePrompt(truth, turns, orders, commit),
    maxTokens: 4000,
    thinkingBudget: 0,
    label: "ward:grade",
  });
  return {
    score: Math.max(0, Math.min(100, Math.round(num(r.score)))),
    diagnosisCorrect: !!r.diagnosisCorrect,
    ...(truth.secondaryDiagnosis ? { caughtSecondary: !!r.caughtSecondary } : {}),
    missedMustNotMiss: strs(r.missedMustNotMiss),
    efficiency: Math.max(0, Math.min(100, Math.round(num(r.efficiency)))),
    safetyIssues: strs(r.safetyIssues),
    ...(str(r.biasNotes) ? { biasNotes: str(r.biasNotes) } : {}),
    strengths: strs(r.strengths),
    improvements: strs(r.improvements),
    debrief: str(r.debrief),
  };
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
