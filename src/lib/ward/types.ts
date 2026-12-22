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
  /** Rows with an id starting "film:" hold a radiology practice case for one Reservoir image instead */
  film?: import("./reservoirCases").FilmCase;
}

// ---------------------------------------------------------------------------------------------
// Simulation

export type WardMode = "disclosure" | "synthesis" | "trajectory_48h" | "speed_hx" | "sct" | "bayesian";
export type WardModifier = "clean" | "causal_domino" | "multimorbid_collision" | "framing_trap";
export type WardPersona = "nurse_2am" | "skeptical_consultant" | "rounds_attending";

export const MODIFIER_LABEL: Record<WardModifier, string> = {
  clean: "Clean case",
  causal_domino: "Causal domino (a secondary complication fires)",
  multimorbid_collision: "Multimorbidity collision (competing comorbidities)",
  framing_trap: "Framing trap (anchoring sign-out + one discordant clue)",
};

export const PERSONA_LABEL: Record<WardPersona, string> = {
  nurse_2am: "2 AM nurse page",
  skeptical_consultant: "Skeptical consultant",
  rounds_attending: "Rounds attending",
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

export type HistoryBucketCategory = "risk" | "tempo" | "positive" | "negative" | "background";

export interface WardHistoryItem {
  topic: string;
  answer: string;
  /** Marks a key discriminator history question audited at debrief */
  highYield?: boolean;
  /** Why asking this question splits the differential */
  discriminates?: string;
  /** Illness-script bucket hint */
  category?: HistoryBucketCategory;
}

export interface WardExamItem {
  system: string;
  finding: string;
  /** Marks a key bedside exam maneuver audited at debrief */
  highYield?: boolean;
  /** Why checking this exam domain splits the differential */
  discriminates?: string;
}

export interface HxFrameworkDomain {
  /** e.g. "Chest Pain Quality & Radiation" */
  domain: string;
  /** Specific must-ask questions for this complaint (revealed at debrief) */
  mustAsk: string;
  /** Which killers/mimics this domain separates */
  whyItMatters: string;
}

export interface WardMimicRow {
  diagnosis: string;
  historyPivot: string;
  bedsideExam: string;
  firstTest: string;
  wardTrap: string;
}

export interface WhatIfPivot {
  twist: string;
  newLeading: string;
  firstAction: string;
  why: string;
}

/** How clearly the patient can think and speak (see presentation.ts). Never shown on screen: it would give the case away. */
export type WardMind =
  | "clear"
  | "delirium"
  | "encephalitis"
  | "dementia"
  | "delirium_on_dementia"
  | "receptive_aphasia"
  | "expressive_aphasia"
  | "intoxicated"
  | "psychosis"
  | "postictal"
  | "drowsy"
  | "unresponsive"
  | "preverbal";

type SymptomLevel = 0 | 1 | 2 | 3;

/** How the patient comes across on admission. Levels: 0 none, 1 mild, 2 moderate, 3 severe */
export interface WardPresentation {
  mind?: WardMind;
  /** e.g. "hypoactive, worse at night", "keeps asking for her late husband" */
  mindNote?: string;
  breathless?: SymptomLevel;
  pain?: SymptomLevel;
  voice?: "normal" | "slurred" | "hoarse" | "weak" | "whisper";
}

/** Who can give the collateral history */
export interface WardInformant {
  /** "daughter", "care home nurse", "bystander" */
  relation: string;
  name?: string;
  sex?: "M" | "F";
  by: "bedside" | "phone";
  /** How well placed they are, e.g. "lives with her, found her this morning" */
  knows?: string;
}

/** How one reply is spoken, kept with the turn so a replay sounds the same */
export interface WardDelivery {
  breathless: SymptomLevel;
  pain: SymptomLevel;
  emotion?: "calm" | "anxious" | "frightened" | "tearful" | "irritable" | "agitated" | "flat" | "embarrassed" | "cheerful";
  voice?: WardPresentation["voice"];
  mind?: WardMind;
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
  history: WardHistoryItem[];
  presentation?: WardPresentation;
  informant?: WardInformant;
  /** What the informant can add: usual self, last seen well, what was witnessed, tablets, drink */
  collateral?: WardHistoryItem[];
  pmh: string[];
  meds: string[];
  allergies: string[];
  social: string;
  exam: WardExamItem[];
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
  /** Complaint-specific history domains & must-ask checklist (Feature #6) */
  hxFramework?: HxFrameworkDomain[];
  /** Pre-built debrief Discriminator Matrix comparing true dx vs killers/mimics (Feature #2) */
  mimicMatrix?: WardMimicRow[];
  /** 2–3 instant sensitivity twists for debrief rapid-fire drill (Feature #9) */
  whatIfPivots?: WhatIfPivot[];
  /** Attending's top 3 opening history questions after handover (Feature #14) */
  topThreeQuestions?: string[];
  seededDdxId?: string;
  seededCausalLink?: CausalLink;
}

export type WardActionKind = "ask" | "examine" | "order" | "treat" | "escalate" | "medrec" | "advance" | "note" | "commit" | "system";
export type WardTurnSignal = "pivot" | "rule_out" | "low_yield" | "anchoring";

export interface WardTurn {
  coach?: import("./continuity").Coaching;
  id: string;
  atMin: number;
  kind: WardActionKind;
  /** what the student did */
  input: string;
  /** what came back */
  reply: string;
  revealed?: string[];
  /** Who answered a history question: the patient unless this says otherwise */
  source?: "collateral";
  /** How much usable history came back ("none" for gibberish or silence) */
  answered?: "full" | "partial" | "none";
  delivery?: WardDelivery;
  safety?: string;
  /** Case-grounded stabilization verdict returned by the turn resolver on treat/escalate turns */
  stabilized?: boolean;
  /** Post-case signal-to-noise annotation (Feature #11) */
  signal?: WardTurnSignal;
}

export type BedsideExhibitKind = "ecg" | "cxr" | "ct" | "us" | "abg" | "smear";

export interface WardOrder {
  id: string;
  label: string;
  orderedAtMin: number;
  readyAtMin: number;
  result?: string;
  abnormal?: boolean;
  /** Optional hypothesis the student tagged when ordering ("Ruling in/out: PE") (Feature #7) */
  hypothesis?: string;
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
  /** Modified dose, route, or frequency when decision === "adjust" (e.g. "Hydrocortisone 100 mg IV q6h (stress dose)") */
  adjustedOrder?: string;
  note?: string;
  updatedAtMin: number;
}

export interface PreTestDdx {
  leading: string;
  mustNotMiss: string;
  mimic: string;
  lockedAtMin: number;
}

export interface TriageWarmup {
  questions: string[];
  submittedAtMin: number;
}

export interface WardHuddleHint {
  atMin: number;
  nudge: string;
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
  skills?: Record<string,number>;
  decisions?: import("./continuity").Review[];
  faster?: string;
  takeaways?: import("./takeaways").Takeaway[];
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
  /** High-yield history/exam questions the student missed (Feature #1) */
  missedHistory?: { topic: string; answer: string; why: string }[];
  missedExam?: { system: string; finding: string; why: string }[];
  /** Per-turn signal-to-noise tags from attending grader (Feature #11) */
  turnSignals?: { turnIndex: number; signal: WardTurnSignal; reason?: string }[];
  /** Brief feedback on hypothesis-linked ordering (Feature #7) */
  orderJustificationNote?: string;
}

export type WardHxStyle = "guided" | "free_recall";

export interface WardEncounter {
  level?: string;
  style?: string;
  personality?: string;
  previousId?: string;
  shiftId?: string;
  practice?: {skill:string;answer:string;reference:string;source:string};
  tasks?: {due:number;label:string}[];
  checkpoints?: Record<number,Pick<WardEncounter,"tasks"|"medRec"|"preTestDdx"|"triageWarmup"|"huddleHints"|"clockMin"|"revealedVitals"|"vitalsLog"> & {orders:Pick<WardOrder,"id"|"studentRead"|"result"|"abnormal">[]}>;
  conceptId?: string;
  id: string;
  mode: WardMode;
  questionId?: string;
  topic: string;
  system: OrganSystem;
  exam: Exam;
  modifier: WardModifier;
  /** modifier chosen by the dice (hidden until debrief) */
  blindModifier?: boolean;
  /** When true, hide topic/title everywhere until debrief so the diagnosis isn't spoiled (Feature #4) */
  blindedTopic?: boolean;
  /** History interview style: "free_recall" hides pre-written ROS/Ask chips so the student formulates questions themselves */
  hxStyle?: WardHxStyle;
  /** When true, the patient mixes in realistic irrelevant tangents, vague lay wording, and erroneous home theories */
  noisyPatient?: boolean;
  /** Reasoning Mode: require pre-test 3-tier DDx commit before unlocking lab orders (default true) (Feature #3) */
  reasoningGateEnabled?: boolean;
  /** Student's committed pre-test DDx before unlocking labs (Feature #3) */
  preTestDdx?: PreTestDdx;
  /** Optional 30s "First 3 Questions" triage warm-up answers (Feature #14) */
  triageWarmup?: TriageWarmup;
  /** Logged mid-case Socratic Registrar Huddle nudges (Feature #10) */
  huddleHints?: WardHuddleHint[];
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
