// Core domain types shared by the UI, the AI pipeline and the IndexedDB layer.

import type { GraphSpec } from "./media/graphTypes";
export type { GraphSpec };

export type Provider = "gemini" | "openai" | "anthropic" | "deepseek" | "openrouter" | "groq" | "mistral" | "xai" | "ollama" | "custom";

export interface AiConfig {
  provider: Provider;
  model: string;
  apiKey: string;
  /** Override endpoint (Ollama / custom OpenAI-compatible) */
  baseUrl?: string;
}

export type Exam = "step1" | "step2ck" | "msra_cps";
export const EXAM_LABELS: Record<Exam, string> = { step1: "Step 1", step2ck: "Step 2 CK", msra_cps: "MSRA CPS" };

/** The 12 official NHS England MSRA Clinical Problem Solving (CPS) clinical topic areas. */
export const MSRA_TOPIC_AREAS = [
  "Cardiovascular",
  "Dermatology / ENT / Eyes",
  "Endocrinology / Metabolic",
  "Gastroenterology / Nutrition",
  "Infectious disease / Haematology / Immunology / Allergies / Genetics",
  "Musculoskeletal",
  "Paediatrics",
  "Pharmacology and therapeutics",
  "Psychiatry / Neurology",
  "Renal / Urology",
  "Reproductive",
  "Respiratory",
] as const;
export type MsraTopicArea = (typeof MSRA_TOPIC_AREAS)[number];

/** The 5 official NHS England MSRA CPS competency domains. */
export const MSRA_DOMAINS = [
  "Diagnosis",
  "Investigation",
  "Emergency",
  "Prescribing",
  "Management (non-prescribing)",
] as const;
export type MsraDomain = (typeof MSRA_DOMAINS)[number];

export interface MsraQuestionMeta {
  format: "SBA" | "EMQ";
  topicArea: MsraTopicArea;
  domain: MsraDomain;
  /** Neutral SBA header (e.g. "Ear problem") or EMQ Theme Title (e.g. "Side effects of antibiotics") */
  header: string;
  /** Mandatory EMQ instruction ("Select one option only from the list. Each option may be selected once, more than once, or not at all.") */
  instruction?: string;
  /** UK guideline citation (NICE NG/CG/CKS, BNF, FSRH UKMEC, BTS/SIGN, Resus Council UK, DVLA) */
  ukGuidelineRef?: string;
  /** 1-2 sentence clinical discriminator in the stem */
  keyPivot?: string;
  /** Brief clinical hooks for key unused options in EMQs */
  unusedOptionPearls?: string;
  /** Band difficulty target used during generation */
  difficulty?: "band3" | "band4";
}

/** Step 1 facts: big concepts / niche pearls. Step 2 CK facts: the four clinical decision primitives. */
export type FactKind = "big_concept" | "niche_pearl" | "management" | "mimic" | "contraindication" | "threshold";
export const STEP1_KINDS: FactKind[] = ["big_concept", "niche_pearl"];
export const STEP2_KINDS: FactKind[] = ["management", "mimic", "contraindication", "threshold"];

export const FACT_KIND_META: Record<FactKind, { label: string; short: string; hint: string; tone: "blue" | "amber" | "green" | "violet" }> = {
  big_concept: { label: "Big Concepts", short: "Core", hint: "Mechanisms tested through perturbations, compensation and arrow tables", tone: "blue" },
  niche_pearl: { label: "Niche Step 1 Pearls", short: "Niche", hint: "Small First Aid details wrapped in a vignette; the lead-in zooms in on them", tone: "amber" },
  management: { label: "Management Algorithms", short: "Algorithm", hint: "Stable vs unstable branches, initial → confirmatory test, next best step", tone: "blue" },
  mimic: { label: "Differential Mimics", short: "Mimic", hint: "Look-alike presentations and the exact discriminator", tone: "amber" },
  contraindication: { label: "Contraindication Overrides", short: "Override", hint: "When first-line is blocked: pregnancy, CKD, age, allergy, failed therapy", tone: "violet" },
  threshold: { label: "Risk Factors & Screening", short: "Screening", hint: "Risk factors, USPSTF cutoffs, vaccines, prophylaxis windows", tone: "green" },
};

export function examOfKind(kind: FactKind): Exam {
  return STEP2_KINDS.includes(kind) ? "step2ck" : "step1";
}

/** Step 2 CK physician tasks (official USMLE content outline). "ebm" tags drug-ad/abstract sets. */
export type PhysicianTask = "diagnosis" | "management" | "prevention" | "ethics" | "safety" | "ebm";
export const DISCIPLINES = ["Medicine", "Surgery", "Pediatrics", "Obstetrics & Gynecology", "Psychiatry"] as const;
export type Discipline = (typeof DISCIPLINES)[number];

export const YIELD_TAGS = [
  "Embryology",
  "Biochem/Genetics",
  "Micro",
  "Pharm",
  "Pathophys",
  "Physiology",
  "Anatomy",
  "Immunology",
  "Behavioral/Ethics",
] as const;
export type YieldTag = (typeof YIELD_TAGS)[number];

export const ORGAN_SYSTEMS = [
  "Cardiovascular",
  "Renal",
  "Respiratory",
  "Gastrointestinal",
  "Endocrine",
  "Reproductive",
  "Musculoskeletal",
  "Neurology",
  "Psychiatry",
  "Hematology/Oncology",
  "Dermatology",
  "Immunology",
  "Microbiology",
  "Biochemistry",
  "Pharmacology",
  "Public Health/Ethics",
  "Multisystem",
] as const;

/** The 13 USMLE Step 2 CK organ systems. */
export const STEP2_SYSTEMS = [
  "Cardiovascular",
  "Gastrointestinal",
  "Respiratory",
  "Musculoskeletal/Skin",
  "Behavioral Health",
  "Nervous System/Special Senses",
  "Blood/Lymphoreticular",
  "Endocrine",
  "Female Reproductive/Breast",
  "Multisystem",
  "Pregnancy/Childbirth/Puerperium",
  "Renal/Urinary/Male Reproductive",
  "Immune",
] as const;

export type OrganSystem = (typeof ORGAN_SYSTEMS)[number] | (typeof STEP2_SYSTEMS)[number];

export interface SourceRef {
  docId?: string;
  docFingerprint?: string;
  docName?: string;
  pdfPage?: number;
  printedPage?: number;
  sourceId?: string;
  label?: string;
  excerpt?: string;
}

export type FlashcardTier = "big_picture" | "key_fact" | "discriminator" | "causal_chain" | "detail";

export const FLASHCARD_TIERS: { id: FlashcardTier; label: string; short: string; hint: string }[] = [
  { id: "big_picture", label: "Big Picture", short: "Big Picture", hint: "Core mechanism, clinical principle, or management rule" },
  { id: "key_fact", label: "Key Fact", short: "Key Fact", hint: "High-yield atomic takeaway or classic presentation" },
  { id: "discriminator", label: "Discriminator", short: "Vs Mimic", hint: "What separates the answer from the trap you picked" },
  { id: "causal_chain", label: "Causal Chain", short: "Domino", hint: "Mechanism → lab quirk → secondary ward complication → bedside trigger" },
  { id: "detail", label: "Fine Detail", short: "Detail", hint: "Specific enzyme, gene, receptor, stain, cutoff, or toxicity" },
];

/** One testable item mined from First Aid in Stage 1. */
export interface ExtractedFact {
  id: string;
  kind: FactKind;
  title: string;
  fact: string;
  yieldTag: YieldTag;
  system: OrganSystem;
  selected: boolean;
  starred: boolean;
  /** Optional 1-based user priority order (lower number = tested first in the block) */
  priority?: number;
  custom?: boolean;
  /** Step 2 CK: clerkship discipline, when known */
  discipline?: Discipline;
  /** Where it came from (source tray label) */
  sourceLabel?: string;
  /** Structured provenance link back to PDF page or saved source excerpt */
  sourceRef?: SourceRef;
}

export type ItemStyle = "uworld" | "free120";
/** abstract = Step 2 CK drug-ad / trial-abstract linked set; msra_sba / msra_emq = UK MSRA CPS formats */
export type ItemFormat = "vignette" | "ehr" | "arrow" | "experimental" | "abstract" | "msra_sba" | "msra_emq";

export interface Stimulus {
  kind: "drug_ad" | "abstract";
  title: string;
  markdown: string;
}
export type ExamMode = "tutor" | "timed";

export interface Choice {
  id: string; // "A".."J" (MSRA EMQs use up to 10 options A–J)
  text: string; // arrow tables: cells joined with " / " for search & export
  cells?: string[]; // arrow tables only: one symbol (↑ ↓ ↔) per column
}

export interface EhrTab {
  label: string;
  /** Plain-text lines (notes) */
  text?: string;
  /** Optional table (vital signs / lab flowsheet). First row is the header. */
  table?: string[][];
}

export interface ChoiceExplanation {
  choiceId: string;
  text: string;
}

export interface Explanation {
  walkthrough: string; // markdown
  comparisonTable: string; // markdown table
  choiceBreakdown: ChoiceExplanation[];
  educationalObjective: string;
  faFactTag: string;
}

export interface QualityRecord {
  status: "verified" | "needs_review" | "quarantined";
  sourcePassageLocated: boolean;
  answerSupportedBySource: boolean;
  independentSolverAgrees: boolean | null;
  distractorsChecked: boolean;
  noDuplicateDetected: boolean;
  disagreementNote?: string;
  checkedAt: number;
  approvedByUser?: boolean;
}

export interface Question {
  faTier?: string;
  originalId?: string;
  conceptId?: string;
  id: string;
  blockId: string;
  createdAt: number;
  /** Set when edited or regenerated in-place so newer revisions win during cross-device sync */
  updatedAt?: number;
  /** Monotonic revision number incremented on regeneration or manual key/content edits */
  version?: number;
  style: ItemStyle;
  format: ItemFormat;
  granularity: FactKind;
  system: OrganSystem;
  yieldTag: YieldTag;
  /** Narrative stem: paragraphs separated by blank lines. Empty for pure EHR items. */
  stem: string;
  ehrTabs?: EhrTab[];
  arrowHeaders?: string[];
  leadIn: string;
  choices: Choice[];
  correctChoiceId: string;
  explanation: Explanation;
  sourceFact: { factId?:string; title: string; fact: string; ref?: SourceRef };
  qualityFlags: string[];
  /** Structured publishing & verification quality record */
  qualityRecord?: QualityRecord;
  /** Missing on items created before Step 2 CK / MSRA support → treat as Step 1 */
  exam?: Exam;
  physicianTask?: PhysicianTask;
  discipline?: Discipline;
  /** UK MSRA CPS metadata (SBA / EMQ format, 12 topic areas, 5 domains, NICE/BNF ref, key pivot) */
  msra?: MsraQuestionMeta;
  /** Linked sets (drug ad / abstract / MSRA EMQ theme): shared stimulus or linked cases */
  stimulus?: Stimulus;
  setId?: string;
  setIndex?: number;
  setSize?: number;
  /** Imported from an NBME/CMS/UWorld/… PDF, screenshot or text (vs AI-generated) */
  origin?: "generated" | "imported";
  importInfo?: { source: ImportSourceKind; form?: string; number?: number; externalId?: string };
  /** Figures (ECG, imaging, histology…) shown with the stem */
  images?: QuestionImage[];
  /** The source's own explanation, verbatim (e.g. UWorld) */
  sourceExplanation?: string;
  /**
   * none = imported without explanation (AI one can be written on demand);
   * pending = generated question whose explanation is still being written in the background.
   */
  explanationStatus?: "generated" | "official" | "none" | "pending";
  /** What the background explanation writer needs (removed once the explanation is written) */
  explanationBrief?: { testedConcept?: string; hiddenDiagnosis?: string; proof?: string; factTitle?: string; fact?: string; task?: string };
  /** Last error from the background explanation writer */
  explanationError?: string;
  /** Set when the AI explanation writer thinks the imported key may be wrong (key is never changed) */
  keyNote?: string;
  /** User-defined and auto-imported tags for topic filtering and custom block building */
  tags?: string[];
}

export type ImportSourceKind = "nbme_sa" | "nbme_cms" | "free120" | "uworld" | "amboss" | "other";
export const IMPORT_SOURCE_LABELS: Record<ImportSourceKind, string> = {
  nbme_sa: "NBME Self-Assessment",
  nbme_cms: "NBME CMS / Shelf form",
  free120: "USMLE Free 120",
  uworld: "UWorld",
  amboss: "AMBOSS",
  other: "Other question bank",
};

export type MediaKind =
  | "histology"
  | "pathology"
  | "radiology"
  | "dermatology"
  | "ecg"
  | "microbiology"
  | "anatomy"
  | "graph"
  | "diagram"
  | "other";

export type MediaOrigin = "fa_pdf" | "upload" | "wikimedia" | "wellcome" | "openi" | "bioart" | "reactome" | "generated_graph";

export interface MediaItem {
  living?:import("./media/living").Living;
  conceptId?: string;
  id: string;
  title: string;
  /** Blinded NBME exhibit label shown during an exam (never reveals the diagnosis) */
  caption?: string;
  /** Visual findings / summary used for Reservoir matching and AI generation */
  description: string;
  kind: MediaKind;
  system: OrganSystem;
  tags: string[];
  origin: MediaOrigin;
  /** e.g. "First Aid p. 312" or Wikimedia file page URL */
  sourceRef?: string;
  pdfDocId?: string;
  pdfDocName?: string;
  pdfPage?: number;
  pdfPrintedPage?: number;
  /** Where on the PDF page the figure was cut from: normalized [x0, y0, x1, y1] (0..1, top-left origin) */
  pdfBox?: [number, number, number, number];
  /** Author / license credit shown only in Explanations */
  attribution?: string;
  dataUrl: string;
  width: number;
  height: number;
  graphSpec?: GraphSpec;
  createdAt: number;
  /** The AI labeller wasn't confident (or no AI was available) — shown in the "Needs your label" queue */
  needsLabel?: boolean;
  /**
   * "teaching": a diagram/table from an answer explanation (labels, arrows, the answer marked) — fine for review,
   * never auto-attached to a new question's stem. "exhibit" (default): something a question can show.
   */
  usage?: "exhibit" | "teaching";
  /** Why the labeller was unsure, shown next to the figure */
  labelNote?: string;
  /** Fingerprint of an image extracted from a PDF, to avoid adding the same figure twice */
  pdfSignature?: string;
  /** Learner verdicts on this figure; matching never offers it where they say it doesn't belong */
  feedback?: MediaFeedback;
}

/** See lib/media/imageFeedback.ts. Concept keys are sorted specific words of the question's diagnosis/concept. */
export interface MediaFeedback {
  up: number;
  down: number;
  /** Concepts this figure was marked as the wrong topic / mechanism for */
  rejectedFor?: string[];
  /** Concepts where it gave the answer away: allowed after answering, never in a stem */
  stemBlockedFor?: string[];
  /** Concepts it was confirmed as a good figure for (ranked first next time) */
  approvedFor?: string[];
  /** Poor quality or misleading: never offered anywhere */
  blocked?: boolean;
  lastReason?: "good" | "wrong_concept" | "reveals_answer" | "poor_quality" | "misleading";
  updatedAt: number;
}

export interface QuestionImage {
  id: string;
  assetId?: string;
  mediaId?: string;
  graphSpec?: GraphSpec;
  caption?: string;
  attribution?: string;
  sourceRef?: string;
  /** "explanation" figures (tables, diagrams from the answer explanation) are hidden until the question is answered */
  placement?: "stem" | "explanation";
}

/** Binary-ish assets (cropped figures) kept out of the question records */
export interface Asset {
  id: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: number;
}

export function isImported(q: Question): boolean {
  return q.origin === "imported";
}

export function examOf(x: { exam?: Exam } | undefined): Exam {
  return x?.exam ?? "step1";
}

/** How concepts progress across a generated block: build core mental models first before niche traps. */
export type ConceptProgression = "big_first" | "foundations_only" | "balanced" | "niche_drill";

export const CONCEPT_PROGRESSION_OPTIONS: {
  id: ConceptProgression;
  label: string;
  short: string;
  hint: string;
}[] = [
  {
    id: "big_first",
    label: "Big Ideas → Niche",
    short: "Big → Niche",
    hint: "Starts with core mechanisms & first-line management, then escalates to niche details & traps.",
  },
  {
    id: "foundations_only",
    label: "Core Big Ideas Only",
    short: "Foundations",
    hint: "Tests big-picture mechanisms, hallmark diagnoses, and first-line steps — skips obscure trivia.",
  },
  {
    id: "balanced",
    label: "Shuffled Exam Mix",
    short: "Shuffled",
    hint: "Randomly interleaves big concepts and niche details like a real exam block.",
  },
  {
    id: "niche_drill",
    label: "Niche Traps & Overrides",
    short: "Niche Drill",
    hint: "High-difficulty drill on granular details, contraindication overrides, and 3rd-order twists.",
  },
];

export interface BlockSettings {
  reasoningMode?: "mixed" | "foundation" | "clinical" | "challenge";
  foundationShare?: number;
  challengeShare?: number;
  imagePractice?: boolean;
  count: number;
  uworldPercent: number; // 0 = 100% Free 120, 100 = 100% UWorld
  nichePercent: number; // 0 = all big mechanisms, 100 = all niche traps
  /** Controls concept ordering and cognitive difficulty tier progression across the block */
  progression?: ConceptProgression;
  formats: ItemFormat[];
  mode: ExamMode;
  llmReview: boolean;
  /** Skip the separate LLM blueprint call and generate items directly from extracted facts (~2x faster) */
  fastMode?: boolean;
  exam?: Exam;
  step2?: Step2Settings;
  useReservoirImages?: boolean;
  /** Auto-search Wikimedia Commons / Wellcome Collection / NIH Open-i for visual questions and cache matches to Reservoir */
  autoSearchOnlineImages?: boolean;
  /** Add the First Aid figure from the fact's source page to each explanation (default on) */
  faExplanationFigures?: boolean;
  /** Also search Wikimedia / Wellcome / Open-i for an image to add to each explanation */
  onlineExplanationImages?: boolean;
  generateGraphs?: boolean;
}

export type TaskMixPreset = "official" | "nbsim" | "diagnosis" | "screening" | "qi_ethics";

export interface Step2Settings {
  taskMix: TaskMixPreset;
  discipline: Discipline | "all";
  /** Add blueprint-realistic Ethics, Patient Safety/QI and screening items not tied to the notes */
  injectEthicsQI: boolean;
}

export interface BlockSection {
  title: string;
  questionIds: string[];
  minutes: number;
}

export interface Block {
  fa?: import("./firstAid/model").Section;
  focus?: {topics:string[]; mode:string};
  readiness?: BigIdeasBriefData;
  reviewFirst?: boolean;
  id: string;
  title: string;
  createdAt: number;
  /** Set on rename or question list edits so newer edits win during sync */
  updatedAt?: number;
  questionIds: string[];
  /** Questions held out of scored exams due to failed quality checks or blind-solver disagreement until repaired/approved */
  quarantinedQuestionIds?: string[];
  settings: BlockSettings;
  sourceId?: string;
  kind: "generated" | "demo" | "review" | "drill" | "imported" | "assessment" | "remediation";
  exam?: Exam;
  /** Multi-block exams (self-assessments, Free 120): questionIds is the concatenation of the sections */
  sections?: BlockSection[];
  format?: "standard" | "self_assessment";
  /** Suggested break between sections (not enforced) */
  breakMinutes?: number;
}

export interface Highlight {
  start: number;
  end: number;
}

export type MissReason = "knowledge" | "misread" | "trap" | "second_guessed";

export const MISS_REASON_META: Record<MissReason, { label: string; short: string; tip: string }> = {
  knowledge: {
    label: "Knowledge gap",
    short: "Knowledge",
    tip: "Didn't know the fact, mechanism, or guideline cutoff — turn into a 1-click pearl flashcard.",
  },
  misread: {
    label: "Misread stem",
    short: "Misread",
    tip: "Missed a key qualifier (age, pregnancy, timing, lab unit, 'NOT/EXCEPT') — slow down on the last 2 lines.",
  },
  trap: {
    label: "2nd-order trap",
    short: "2nd-order trap",
    tip: "Recognised the diagnosis but fell for a mimic, contraindication, or wrong treatment line.",
  },
  second_guessed: {
    label: "Changed right → wrong",
    short: "Second-guessed",
    tip: "Picked the right answer first then talked yourself out of it — only switch with concrete stem proof.",
  },
};

export interface ItemState {
  explained?: boolean;
  hinted?: boolean;
  tooHard?: boolean;
  tooNiche?: boolean;
  feedbackAt?: number;
  rubric?: number[];
  issue?: string;
  confidence?: "low"|"medium"|"high";
  selected?: string;
  struck: string[];
  flagged: boolean;
  /** keyed by highlightable text unit id */
  highlights: Record<string, Highlight[]>;
  /** tutor mode: answer locked & explanation revealed */
  submitted: boolean;
  timeSpentMs: number;
  /** When the answer was locked in (tutor submit / block end) — drives statistics */
  answeredAt?: number;
  /** Student self-tag explaining why they missed this item */
  missReason?: MissReason;
  /** Original correctChoiceId at the moment the learner answered so later regenerations never rewrite history */
  keySnapshot?: string;
  /** Question version timestamp (updatedAt ?? createdAt) at the moment the learner answered */
  questionVersion?: number;
}

export interface SessionAttemptScore {
  total: number;
  answered: number;
  correct: number;
  omitted: number;
  /** Exam accuracy: correct / total (omitted counts as incorrect) */
  examPct: number;
  /** Attempted accuracy: correct / answered (null if 0 answered) */
  attemptedPct: number | null;
}

export interface SessionAttempt {
  id: string;
  attemptNumber: number;
  mode: ExamMode;
  status: "in_progress" | "completed";
  startedAt: number;
  completedAt?: number;
  items: Record<string, ItemState>;
  scoreSummary?: SessionAttemptScore;
}

export interface Session {
  readinessSeen?:boolean;
  readyIds?:string[];
  blockId: string;
  mode: ExamMode;
  status: "in_progress" | "completed";
  currentIndex: number;
  startedAt: number;
  completedAt?: number;
  /** 1-based attempt number for this block (increments when retaking without deleting history) */
  attemptNumber?: number;
  /** Archived prior attempts on this block for score comparisons and full historical accuracy */
  attemptHistory?: SessionAttempt[];
  /** Timed mode: remaining block time in seconds (single-section blocks created before sections existed) */
  remainingSeconds?: number;
  items: Record<string, ItemState>;
  /** Multi-section exams */
  section?: number;
  sectionRemaining?: number[];
  sectionsDone?: number;
  onBreak?: boolean;
  breakStartedAt?: number;
  breakSecondsUsed?: number;
}

export interface Source {
  id: string;
  title: string;
  createdAt: number;
  text: string;
  imageCount: number;
  facts: ExtractedFact[];
}

// ---------- First Aid PDF library ----------

export interface PdfOutlineNode {
  id: string;
  title: string;
  /** 1 = chapter/section, 2 = subchapter/topic, 3 = subtopic/page anchor */
  level: 1 | 2 | 3;
  /** 1-based PDF page where this section begins */
  startPage: number;
  /** 1-based PDF page where this section ends (inclusive) */
  endPage: number;
  source: "bookmark" | "inferred" | "ai";
}

export type PdfCategory = "reference" | "qbank";

export interface PdfDoc {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  addedAt: number;
  /** Deterministic content hash (size + head/mid/tail bytes) so the same PDF shares identity across devices */
  fingerprint?: string;
  /** Last viewed 1-based PDF page (synced across devices) */
  lastPage?: number;
  /** Last metadata update timestamp (rename, pageOffset, outline, lastPage) */
  updatedAt?: number;
  /** Pages whose text has been extracted & indexed */
  indexedPages: number;
  /** Which engine extracted the stored page text (shown in logs) */
  textEngine?: "xberg" | "pdfjs";
  /** Printed page number = PDF page index + offset (First Aid front matter) */
  pageOffset: number;
  /** Reference textbook/notes vs imported QBank/exam PDF (auto-inferred if omitted) */
  category?: PdfCategory;
  /** User-chosen display order (lower comes first; falls back to addedAt desc when unset) */
  sortOrder?: number;
  /** When true, this PDF floats to the top and loads by default across PDF Reader, Create, Import, and Media */
  isDefault?: boolean;
  /** Extracted chapter / subchapter / topic outline (from PDF bookmarks, inferred headings, or AI cleanup) */
  outline?: PdfOutlineNode[];
  /** Schema/algorithm version of the stored outline so older flat outlines auto-upgrade once */
  outlineVersion?: number;
  /** Pages you have read (stayed on long enough), sorted. Merged by union across devices. */
  readPages?: number[];
  /** Pages covered by a page quiz, sorted. Merged by union across devices. */
  quizzedPages?: number[];
  /** "Start reading here" for the page quiz (0 = cleared); the newest readingStartAt wins across devices. */
  readingStart?: number;
  readingStartAt?: number;
  blob: Blob;
}

export type PdfHighlightColor = "yellow" | "green" | "pink" | "blue";

export const PDF_HIGHLIGHT_COLORS: {
  id: PdfHighlightColor;
  label: string;
  short: string;
  fill: string;
  border: string;
  swatch: string;
}[] = [
  { id: "yellow", label: "High-Yield", short: "High-Yield", fill: "rgba(250, 204, 21, 0.36)", border: "#ca8a04", swatch: "#facc15" },
  { id: "green", label: "Mechanism", short: "Mechanism", fill: "rgba(52, 211, 153, 0.34)", border: "#059669", swatch: "#34d399" },
  { id: "pink", label: "Weak Spot / Trap", short: "Weak Spot", fill: "rgba(251, 113, 133, 0.34)", border: "#e11d48", swatch: "#fb7185" },
  { id: "blue", label: "Drug / Pharm", short: "Drug", fill: "rgba(96, 165, 250, 0.34)", border: "#2563eb", swatch: "#60a5fa" },
];

export interface PdfHighlightRect {
  /** Normalized 0..1 coordinates relative to rendered page dimensions */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfHighlight {
  id: string;
  docId: string;
  docFingerprint?: string;
  docName?: string;
  /** 1-based PDF page index */
  page: number;
  printedPage?: number;
  color: PdfHighlightColor;
  /** Extracted text inside the highlighted region (editable for scanned PDFs) */
  text: string;
  /** Optional quick student annotation attached to this highlight */
  note?: string;
  rects: PdfHighlightRect[];
  createdAt: number;
  updatedAt: number;
}

export type BigIdeaConfidence = "priority" | "fuzzy" | "solid";

export interface BigIdeaItem {
  id: string;
  title: string;
  corePrinciple: string;
  /** Explicit causal or cross-system connections to other concepts */
  linksTo: string[];
  highYieldTrap?: string;
  relatedFactIds: string[];
  confidence?: BigIdeaConfidence;
}

export interface ReadinessCheckItem {
  id: string;
  conceptTitle: string;
  question: string;
  quickRefresher: string;
  checked?: boolean;
}

export interface BigIdeasBriefData {
  summary: string;
  bigIdeas: BigIdeaItem[];
  readinessChecks: ReadinessCheckItem[];
  generatedAt: number;
}

export interface PdfPageText {
  id: string; // `${docId}:${page}`
  docId: string;
  page: number; // 1-based PDF page index
  /** The text everything uses (search, Create, import): extracted, AI re-read, or edited by you */
  text: string;
  /** Where `text` came from */
  textSource?: "extracted" | "ai" | "user";
  /** The original extraction, kept whenever the AI or you replace the text */
  originalText?: string;
  /** Local quality check of the extracted text */
  quality?: "good" | "check" | "poor";
  qualityIssues?: string[];
  /** The AI re-read the page but wasn't sure about parts of it — waiting for you */
  needsCheck?: boolean;
  aiConfidence?: number;
  /** What the AI couldn't read for sure */
  aiNotes?: string;
}

/** A page selection handed from the PDF library to the Create studio. */
export interface PdfSelection {
  docId: string;
  pages: number[];
}

// ---------- Spaced repetition (mistakes deck) ----------

export type SrsState = "new" | "learning" | "review" | "relearning";
export type SrsRating = 1 | 2 | 3 | 4; // Again, Hard, Good, Easy

export interface SrsCard {
  id: string; // question cards: `card_${questionId}`; flashcards: `card_fc_${flashcardId}`
  /** Question cards: the missed question. Flashcard cards: the source question if any, else "". */
  questionId: string;
  /** Set for note/insight flashcards */
  flashcardId?: string;
  createdAt: number;
  due: number;
  stability: number;
  difficulty: number;
  state: SrsState;
  step: number;
  reps: number;
  lapses: number;
  lastReview?: number;
  /** Why it entered the deck */
  origin: "incorrect" | "flagged" | "manual" | "flashcard";
  /** The answer the user picked when they missed it */
  missedWith?: string;
  suspended: boolean;
  exportedAt?: number;
}

export interface ReviewLog {
  id: string;
  cardId: string;
  questionId: string;
  rating: SrsRating;
  reviewedAt: number;
  elapsedDays: number;
  scheduledDays: number;
  stateBefore: SrsState;
  retrievability?: number;
}

// ---------- Socratic tutor, notes, flashcards ----------

export interface TutorMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  phase: "pre" | "post";
  /** Kick-off prompts are sent to the model but not shown */
  hidden?: boolean;
  savedNoteId?: string;
  /** PDF page tutor: the reply was saved as a flashcard */
  savedCard?: boolean;
}

export interface TutorThread {
  questionId: string;
  messages: TutorMessage[];
  updatedAt: number;
  mode?: "big_idea" | "details" | "open";
  simplify?: boolean;
  /** ward persona the tutor plays (null = Socratic tutor) */
  persona?: "nurse_2am" | "skeptical_consultant" | "rounds_attending";
}

export interface Note {
  conceptId?: string;
  id: string;
  title: string;
  text: string; // markdown
  source: "tutor" | "user" | "insight" | "ward" | "pdf";
  starred: boolean;
  questionId?: string;
  system?: OrganSystem;
  topic?: string; // First Aid fact title of the source question or PDF topic
  /** Optional anchor back to a specific PDF page (for notes written while reading a PDF) */
  sourceRef?: SourceRef;
  /** Chapter / subchapter breadcrumb when linked to a PDF section */
  chapterTitle?: string;
  /** User-defined tags for organizing imported & study notes */
  tags?: string[];
  createdAt: number;
  updatedAt: number;
  flashcardIds: string[];
}

export type FlashcardDeck = "qbank" | "clinical_pearls" | "my_insights" | "ward_dominoes";

export const FLASHCARD_DECKS: { id: FlashcardDeck; label: string; short: string; icon: string; hint: string }[] = [
  { id: "qbank", label: "QBank Key Facts", short: "QBank", icon: "", hint: "Question bank takeaways, traps & fine details" },
  { id: "clinical_pearls", label: "Clinical Pearls", short: "Clinical Pearls", icon: "", hint: "High-yield bedside rules, ward pearls & red flags" },
  { id: "my_insights", label: "My Insights", short: "My Insights", icon: "", hint: "Your own aha moments, notes & mental models" },
  { id: "ward_dominoes", label: "Ward & Dominoes", short: "Ward Dominoes", icon: "", hint: "Causal chains, ward complications & bedside triggers" },
];

export function deckOfFlashcard(fc: Pick<Flashcard, "deck" | "tier" | "context" | "noteId">): FlashcardDeck {
  if (fc.deck) return fc.deck;
  if (fc.tier === "causal_chain") return "ward_dominoes";
  const ctx = (fc.context ?? "").toLowerCase();
  if (ctx.includes("ward") || ctx.includes("pearl") || ctx.includes("drill")) return "clinical_pearls";
  if (fc.noteId) return "my_insights";
  return "qbank";
}

export type FlashcardType = "cloze" | "qa";

export type FlashcardCognitiveLevel =
  | "diagnosis"
  | "mechanism"
  | "investigation"
  | "management"
  | "pharmacology"
  | "differentiator";

export const COGNITIVE_LEVEL_META: Record<FlashcardCognitiveLevel, { label: string; short: string }> = {
  diagnosis: { label: "Diagnosis", short: "Dx" },
  mechanism: { label: "Mechanism", short: "Mech" },
  investigation: { label: "Investigation", short: "Ix" },
  management: { label: "Management", short: "Mgmt" },
  pharmacology: { label: "Pharmacology", short: "Pharm" },
  differentiator: { label: "Differentiator", short: "Diff" },
};

export type FlashcardSourceType = "pdf" | "question" | "tutor" | "note" | "ward";
export type FlashcardExamFocus = "preclinical" | "clinical";

export interface Flashcard {
  exam?: Exam;
  diagram?: string;
  locate?:{scene:import('./media/living').Living;target:string};
  conceptId?: string;
  id: string;
  front: string;
  back: string;
  /** "cloze" uses {{c1::...}} inside front with empty/concise back; "qa" uses decisive front + 1-8 word back */
  cardType?: FlashcardType;
  /** 1-2 sentences on pathophysiology, management rationale, or Tutor Mode analogy/hook */
  mechanismPearl?: string;
  /** 1 sentence explicitly contrasting the answer against its closest clinical look-alike or missed choice */
  distractorContrast?: string;
  cognitiveLevel?: FlashcardCognitiveLevel;
  /** Organ system and specialty tags (e.g. ["Cardiology", "Pharmacology"]) */
  tags?: string[];
  /** Provenance for jumping back to the exact PDF page, question stem, or tutor note */
  sourceType?: FlashcardSourceType;
  parentSourceId?: string;
  tier?: FlashcardTier;
  deck?: FlashcardDeck;
  context?: string;
  system?: OrganSystem;
  sourceRef?: SourceRef;
  noteId?: string;
  questionId?: string;
  topic?: string;
  createdAt: number;
  /** Updated when enriched in-place across repeated questions or Tutor Mode sessions */
  updatedAt?: number;
}

export function emptyItemState(): ItemState {
  return { struck: [], flagged: false, highlights: {}, submitted: false, timeSpentMs: 0 };
}

export function effectiveCorrectKey(q: Pick<Question, "correctChoiceId">, s?: Pick<ItemState, "keySnapshot">): string {
  return s?.keySnapshot || q.correctChoiceId;
}

export function isCorrect(q: Pick<Question, "correctChoiceId">, s: Partial<ItemState> | undefined): boolean {
  return !!s?.selected && s.selected === effectiveCorrectKey(q, s);
}
