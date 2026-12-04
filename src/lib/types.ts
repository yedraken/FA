// Core domain types shared by the client UI, the IndexedDB layer and the API routes.

export type Provider = "gemini" | "openai" | "anthropic" | "deepseek" | "openrouter" | "groq" | "mistral" | "xai" | "ollama" | "custom";

export interface AiConfig {
  provider: Provider;
  model: string;
  apiKey: string;
  /** Override endpoint (Ollama / custom OpenAI-compatible) */
  baseUrl?: string;
}

export type FactKind = "big_concept" | "niche_pearl";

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
export type OrganSystem = (typeof ORGAN_SYSTEMS)[number];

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
  custom?: boolean;
}

export type ItemStyle = "uworld" | "free120";
export type ItemFormat = "vignette" | "ehr" | "arrow" | "experimental";
export type ExamMode = "tutor" | "timed";

export interface Choice {
  id: string; // "A".."F"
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

export interface Question {
  id: string;
  blockId: string;
  createdAt: number;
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
  sourceFact: { title: string; fact: string };
  qualityFlags: string[];
}

export interface BlockSettings {
  count: number;
  uworldPercent: number; // 0 = 100% Free 120, 100 = 100% UWorld
  nichePercent: number; // 0 = all big mechanisms, 100 = all niche traps
  formats: ItemFormat[];
  mode: ExamMode;
  llmReview: boolean;
}

export interface Block {
  id: string;
  title: string;
  createdAt: number;
  questionIds: string[];
  settings: BlockSettings;
  sourceId?: string;
  kind: "generated" | "demo" | "review" | "drill";
}

export interface Highlight {
  start: number;
  end: number;
}

export interface ItemState {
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
}

export interface Session {
  blockId: string;
  mode: ExamMode;
  status: "in_progress" | "completed";
  currentIndex: number;
  startedAt: number;
  completedAt?: number;
  /** Timed mode: remaining block time in seconds */
  remainingSeconds?: number;
  items: Record<string, ItemState>;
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

export interface PdfDoc {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  addedAt: number;
  /** Pages whose text has been extracted & indexed */
  indexedPages: number;
  /** Printed page number = PDF page index + offset (First Aid front matter) */
  pageOffset: number;
  blob: Blob;
}

export interface PdfPageText {
  id: string; // `${docId}:${page}`
  docId: string;
  page: number; // 1-based PDF page index
  text: string;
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
}

export interface TutorThread {
  questionId: string;
  messages: TutorMessage[];
  updatedAt: number;
}

export interface Note {
  id: string;
  title: string;
  text: string; // markdown
  source: "tutor" | "user" | "insight";
  starred: boolean;
  questionId?: string;
  system?: OrganSystem;
  topic?: string; // First Aid fact title of the source question
  createdAt: number;
  updatedAt: number;
  flashcardIds: string[];
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  noteId?: string;
  questionId?: string;
  topic?: string;
  createdAt: number;
}

export function emptyItemState(): ItemState {
  return { struck: [], flagged: false, highlights: {}, submitted: false, timeSpentMs: 0 };
}

export function isCorrect(q: Question, s: ItemState | undefined): boolean {
  return !!s?.selected && s.selected === q.correctChoiceId;
}
