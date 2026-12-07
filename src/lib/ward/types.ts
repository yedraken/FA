// Ward clinical-reasoning engine: syndrome DDx catalog, causal "dominoes", ward encounters and quick drills.

import type { Exam, OrganSystem } from "../types";
import type { GraphSpec } from "../media/graphTypes";

// ---------------------------------------------------------------------------------------------
// Knowledge layer

export interface DdxEntry {
  diagnosis: string;
  /** ⚑ in the catalog */
  mustNotMiss?: boolean;
  classicClue?: string;
  discriminatorTest?: string;
  /** search keys (abbreviations, spelling variants) */
  tags?: string[];
}

export interface DdxGroup {
  /** e.g. "Cardiac – ischaemic", "Mimics (not syncope)" */
  label: string;
  entries: DdxEntry[];
}

/** One presenting complaint / problem with its differential (built-in atlas or your own). */
export interface SyndromeDdxSchema {
  id: string;
  presentingProblem: string;
  /** chapter in the atlas, e.g. "Cardiovascular" */
  section?: string;
  aliases: string[];
  system: OrganSystem;
  groups: DdxGroup[];
  buckets: {
    mustNotMiss: DdxEntry[];
    common: DdxEntry[];
    metabolicOrSystemicMimics: DdxEntry[];
  };
  /** Causal / masking links between items on this DDx */
  causalLinks: CausalLink[];
  keyPivotQuestions: string[];
  origin: "seed" | "user";
  /** a user copy that hides the built-in one with the same id */
  hidden?: boolean;
  updatedAt: number;
}

export interface CausalLink {
  id: string;
  fromTopic: string;
  mechanismHop: string;
  toCondition: string;
  bidirectionalNote?: string;
  labOrExamTrap: string;
  wardActionTrigger: string;
}

/** Cached mechanistic → clinical bridge for a topic, fact or question. */
export interface TopicClinicalBridge {
  id: string;
  topicTitle: string;
  examContext: Exam;
  system: OrganSystem;
  downstreamChains: CausalLink[];
  upstreamTriggers: CausalLink[];
  matchedDdxIds: string[];
  wardPearls: string[];
  updatedAt: number;
}

// ---------------------------------------------------------------------------------------------
// Simulation

export type WardMode = "disclosure" | "synthesis" | "trajectory_48h" | "sct" | "bayesian";
export type WardModifier = "clean" | "causal_domino" | "multimorbid_collision" | "framing_trap";
export type WardPersona = "nurse_2am" | "skeptical_consultant" | "rounds_attending";

export const MODIFIER_LABEL: Record<WardModifier, string> = {
  clean: "Clean case",
  causal_domino: "Causal domino (a secondary complication fires)",
  multimorbid_collision: "Multimorbidity collision (competing comorbidities)",
  framing_trap: "Framing trap (anchoring sign-out + one discordant clue)",
};

export const PERSONA_LABEL: Record<WardPersona, string> = {
  nurse_2am: "📟 2 AM nurse page",
  skeptical_consultant: "🧐 Skeptical consultant",
  rounds_attending: "🩺 Rounds attending",
};

export interface WardVitals {
  hr: number;
  bp: string;
  rr: number;
  spo2: number;
  temp: number;
  gcs?: number;
  o2?: boolean;
}

export interface VitalsEntry extends WardVitals {
  atMin: number;
  note?: string;
  news2: number;
  mews: number;
}

export interface ClockBranch {
  event: string;
  findings: string[];
  vitalsDelta?: Partial<WardVitals>;
  labEffects?: string[];
}

export interface WardClockNode {
  /** minutes from admission */
  atMin: number;
  label: string;
  event: string;
  /** what changes (vitals, symptoms, labs) */
  findings: string[];
  expectedActions: string[];
  /** Optional dynamic branches keyed off stabilization vs missed/dangerous actions */
  ifStabilized?: ClockBranch;
  ifMissed?: ClockBranch;
  vitals?: Partial<WardVitals>;
}

/** The hidden truth of a case. Fixed once compiled — the turn resolver may only reveal from it. */
export interface WardTruthSheet {
  title: string;
  setting: string;
  /** what the nurse / ED says at handover (may be misleading in a framing trap) */
  handoff: string;
  chiefComplaint: string;
  age: number;
  sex: "M" | "F";
  vitals: WardVitals;
  history: { topic: string; answer: string }[];
  pmh: string[];
  meds: string[];
  allergies: string[];
  social: string;
  exam: { system: string; finding: string }[];
  /** result text per order id (or free-text test name) */
  results: { order: string; result: string; abnormal?: boolean }[];
  diagnosis: string;
  secondaryDiagnosis?: string;
  ddx: { likely: string[]; mustNotMiss: string[]; mimics: string[] };
  keyActions: string[];
  dangerousActions: string[];
  clock: WardClockNode[];
  modifier: WardModifier;
  modifierDetail?: string;
  teachingPoints: string[];
  seededDdxId?: string;
  seededCausalLink?: CausalLink;
}

export type WardActionKind = "ask" | "examine" | "order" | "treat" | "escalate" | "medrec" | "advance" | "note" | "commit" | "system";

export interface WardTurn {
  id: string;
  atMin: number;
  kind: WardActionKind;
  /** what the student did */
  input: string;
  /** what came back */
  reply: string;
  revealed?: string[];
  safety?: string;
}

export type BedsideExhibitKind = "ecg" | "cxr" | "ct" | "us" | "abg" | "smear";

export interface WardOrder {
  id: string;
  label: string;
  orderedAtMin: number;
  readyAtMin: number;
  result?: string;
  abnormal?: boolean;
  /** For visual bedside orders: unlabelled exhibit unlocks early (T+5m), formal text report unlocks later (T+45-60m) */
  exhibitReadyAtMin?: number;
  formalReadyAtMin?: number;
  exhibitKind?: BedsideExhibitKind;
  exhibitGraphSpec?: GraphSpec;
  exhibitDataUrl?: string;
  exhibitCaption?: string;
  /** Student's 1-line bedside read entered before the formal report arrives */
  studentRead?: string;
  /** Serial repeat tracking (2, 3, ...) and physiology trend note */
  repeatNumber?: number;
  trendNote?: string;
}

export type MedRecDecision = "continue" | "hold" | "adjust";

export interface MedRecEntry {
  med: string;
  decision: MedRecDecision;
  note?: string;
  updatedAtMin: number;
}

export interface WardCommit {
  problemRepresentation: string;
  likely: string[];
  mustNotMiss: string[];
  mimics: string[];
  plan: string;
  /** Optional 1-sentence jargon-free patient/family explanation & discharge red-flag safety-netting */
  safetyNetting?: string;
}

export interface WardEvaluation {
  score: number;
  diagnosisCorrect: boolean;
  caughtSecondary?: boolean;
  missedMustNotMiss: string[];
  efficiency: number;
  safetyIssues: string[];
  biasNotes?: string;
  strengths: string[];
  improvements: string[];
  debrief: string;
}

export interface WardEncounter {
  id: string;
  mode: WardMode;
  questionId?: string;
  topic: string;
  system: OrganSystem;
  exam: Exam;
  modifier: WardModifier;
  /** modifier chosen by the dice (hidden until debrief) */
  blindModifier?: boolean;
  status: "active" | "done";
  truth?: WardTruthSheet;
  clockMin: number;
  turns: WardTurn[];
  orders: WardOrder[];
  revealedVitals?: WardVitals;
  /** Live timestamped Vitals + NEWS2/MEWS flowsheet */
  vitalsLog?: VitalsEntry[];
  /** Home medication reconciliation decisions (Continue / Hold / Dose-Adjust) */
  medRec?: MedRecEntry[];
  /** Hidden error pattern this encounter was engineered to drill */
  blindSpotFocus?: string;
  commit?: WardCommit;
  evaluation?: WardEvaluation;
  /** quick-drill payloads */
  drill?: SctDrillRecord | BayesianDrillRecord | SynthesisRecord;
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------------------------
// Quick drills

export interface SctItem {
  hypothesis: string;
  newInfo: string;
  /** panel votes for -2..+2 (index 0 = -2) — 10 attendings */
  panel: [number, number, number, number, number];
  rationale: string;
}

export interface SctDrillRecord {
  kind: "sct";
  vignette: string;
  items: SctItem[];
  answers: (number | null)[];
  score?: number;
}

export interface BayesianDrill {
  vignette: string;
  condition: string;
  /** reference pre-test probability 0–1 */
  referencePretest: number;
  test: string;
  lrPositive: number;
  lrNegative: number;
  result: "positive" | "negative";
  testThreshold: number;
  treatThreshold: number;
  explanation: string;
}

export interface BayesianDrillRecord {
  kind: "bayesian";
  drill: BayesianDrill;
  studentPretest?: number;
  studentPosttest?: number;
  decision?: "stop" | "test" | "treat";
  brier?: number;
}

export interface SynthesisRecord {
  kind: "synthesis";
  /** before seeing the options (un-cued gate) or after answering */
  stage: "pre" | "post";
  problemRepresentation: string;
  likely: string[];
  mustNotMiss: string[];
  mimics: string[];
  assessmentPlan: string;
  grade?: { score: number; feedback: string; missed: string[]; qualifiers: string[] };
}
