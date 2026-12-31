// Persistent client-side store for background jobs and active studio/importer sessions.
// Lives at module scope above Next.js route components so switching tabs never cancels or
// wipes in-progress question generation, PDF imports, or PDF indexing.

import { useSyncExternalStore } from "react";
import type { PastedImage } from "@/components/ingestion/ImageDropzone";
import type { PdfPick } from "@/components/ingestion/PdfRangePicker";
import { newSnippet, type SourceSnippet } from "@/components/ingestion/SourceTray";
import type { BlueprintPlan } from "@/lib/ai/schemas";
import type { DraftQuestion } from "@/lib/import/build";
import type { ImportManifestDiff, UnassignedMediaItem } from "@/lib/import/v2/types";
import type {
  Block,
  BlockSettings,
  Discipline,
  ExtractedFact,
  ImportSourceKind,
  ItemFormat,
  MediaItem,
  Question,
  SourceRef,
} from "@/lib/types";

export type JobKind = "create" | "import" | "pdf" | "ward" | "media" | "svg" | "review";
export type JobStatus = "running" | "done" | "error";

export interface BackgroundJob {
  id: string;
  kind: JobKind;
  title: string;
  detail: string;
  status: JobStatus;
  href: string;
  done?: number;
  total?: number;
  updatedAt: number;
}

export interface CreateSlotStatus {
  plan: BlueprintPlan;
  state: "planning" | "media" | "queued" | "writing" | "done" | "error" | "cancelled" | "quarantined";
  error?: string;
  questionIds?: string[];
  /** Questions held in quarantine until repaired or approved by the learner */
  quarantinedIds?: string[];
  repaired?: boolean;
  mediaTitle?: string;
  statusNote?: string;
  /** Background explanation-figure lookup for this slot (runs after the question is saved) */
  figure?: "searching" | "attached" | "none";
}

export interface CreateSessionState {
  tab: "text" | "pdf" | "images" | "topic";
  snippets: SourceSnippet[];
  topic: string;
  topicDiscipline: Discipline | "";
  pdfPick: PdfPick;
  images: PastedImage[];
  extracting: { done: number; total: number } | null;
  extractErrors: string[];
  facts: ExtractedFact[];
  sourceTitle: string;
  sourceId: string | null;
  pinnedMedia: MediaItem[];
  settings: BlockSettings;
  blockTitle: string;
  phase: "idle" | "blueprint" | "writing" | "done";
  genError: string | null;
  genStatus: string;
  genLog: { t: string; msg: string }[];
  genStartedAt: number | null;
  bpProgress: { done: number; total: number } | null;
  slots: CreateSlotStatus[];
  generatedMap: Record<string, Question>;
  openSlots: number[];
  revealGenAnswers: boolean;
  block: Block | null;
  /** Verified explanation figures being found in the background after questions are saved */
  figureProgress?: { total: number; done: number; attached: number; checked?: number } | null;
}

export interface ImportSourceImage {
  dataUrl: string;
  label: string;
}

export interface ImportSessionState {
  source: ImportSourceKind;
  form: string;
  tab: "text" | "pdf" | "images";
  text: string;
  pick: PdfPick;
  /** Optional separate page range inside the same PDF for later-page explanations (e.g. "12-25") */
  expPagesText: string;
  /** Optional pasted explanations text */
  expText: string;
  /** Use Xberg + AI Smart Piece-Together (combines fast Rust text/images with AI stitching) */
  useAiAssemble: boolean;
  /** Fast text parse first; only pages whose questions don't make sense are re-read with Vision */
  autoFixPages: boolean;
  shots: PastedImage[];
  keyText: string;
  sources: ImportSourceImage[];
  drafts: DraftQuestion[];
  busy: string | null;
  saving: boolean;
  err: string | null;
  saveError: string | null;
  /** Non-fatal note about the last import (pages that failed and were skipped or parsed locally) */
  importNote?: string | null;
  pdfSourceRef?: SourceRef;
  pdfPageOffset: number;
  extractPdfFigs: boolean;
  saveFigsToReservoir: boolean;
  /** Screenshots may be out of order / one question split over several (web QBanks). null = decide from the source */
  shotsInPieces: boolean | null;
  extractedFigCount: number;
  stitchedExpCount: number;
  presetId: string;
  perSection: number;
  minutes: number;
  combine: boolean;
  title: string;
  doTag: boolean;
  doExplain: boolean;
  saved: { blocks: { id: string; title: string }[]; reservoirCount: number } | null;
  /** Unlinked figures / enlarged diagrams held out of stems for explicit user assignment */
  unassignedFigures: UnassignedMediaItem[];
  /** Side-by-side comparison diff between legacy and Import Bank V2 (when comparison mode is on) */
  comparisonDiff: ImportManifestDiff | null;
}

const DEFAULT_CREATE_FORMATS: ItemFormat[] = ["vignette", "ehr", "arrow"];

function initialCreateState(): CreateSessionState {
  return {
    tab: "text",
    snippets: [newSnippet("step1")],
    topic: "",
    topicDiscipline: "",
    pdfPick: { docId: null, pages: [], vision: true },
    images: [],
    extracting: null,
    extractErrors: [],
    facts: [],
    sourceTitle: "",
    sourceId: null,
    pinnedMedia: [],
    settings: {
      count: 10,
      uworldPercent: 50,
      nichePercent: 10,
      progression: "big_first",
      formats: DEFAULT_CREATE_FORMATS,
      mode: "tutor",
      llmReview: false,
      fastMode: false,
      exam: "step1",
      step2: { taskMix: "official", discipline: "all", injectEthicsQI: true },
      useReservoirImages: true,
      autoSearchOnlineImages: false,
      generateGraphs: true,
    },
    blockTitle: "",
    phase: "idle",
    genError: null,
    genStatus: "",
    genLog: [],
    genStartedAt: null,
    bpProgress: null,
    slots: [],
    generatedMap: {},
    openSlots: [],
    revealGenAnswers: false,
    block: null,
  };
}

function initialImportState(): ImportSessionState {
  return {
    source: "nbme_sa",
    form: "",
    tab: "pdf",
    text: "",
    pick: { docId: null, pages: [], vision: false },
    expPagesText: "",
    expText: "",
    useAiAssemble: false,
    autoFixPages: true,
    shots: [],
    keyText: "",
    sources: [],
    drafts: [],
    busy: null,
    saving: false,
    err: null,
    saveError: null,
    importNote: null,
    pdfSourceRef: undefined,
    pdfPageOffset: 0,
    extractPdfFigs: true,
    saveFigsToReservoir: true,
    shotsInPieces: null,
    extractedFigCount: 0,
    stitchedExpCount: 0,
    presetId: "nbme",
    perSection: 50,
    minutes: 75,
    combine: true,
    title: "",
    doTag: false,
    doExplain: false,
    saved: null,
    unassignedFigures: [],
    comparisonDiff: null,
  };
}

// ---------- Module-level reactive singletons ----------

type Listener = () => void;

let jobsState: BackgroundJob[] = [];
const jobListeners = new Set<Listener>();
function emitJobs() {
  jobListeners.forEach((l) => l());
}

export function upsertBackgroundJob(job: Omit<BackgroundJob, "updatedAt">): void {
  const next: BackgroundJob = { ...job, updatedAt: Date.now() };
  const idx = jobsState.findIndex((j) => j.id === job.id);
  if (idx >= 0) {
    jobsState = [...jobsState.slice(0, idx), next, ...jobsState.slice(idx + 1)];
  } else {
    jobsState = [next, ...jobsState];
  }
  emitJobs();
}

export function dismissBackgroundJob(id: string): void {
  jobsState = jobsState.filter((j) => j.id !== id);
  emitJobs();
}

const EMPTY_JOBS: BackgroundJob[] = [];

export function useBackgroundJobs(): BackgroundJob[] {
  return useSyncExternalStore(
    (cb) => {
      jobListeners.add(cb);
      return () => jobListeners.delete(cb);
    },
    () => jobsState,
    () => EMPTY_JOBS,
  );
}

// ---------- Persistent Create Session Store ----------

let createState: CreateSessionState = initialCreateState();
const createListeners = new Set<Listener>();
const createRuntime = {
  abortCtrl: null as AbortController | null,
  extractAbortCtrl: null as AbortController | null,
  slotMedia: new Map<number, MediaItem>(),
  figureContext: null as { pool: MediaItem[]; usedIds: Set<string>; usedRefs: Set<string> } | null,
  avoidBlock: undefined as string | undefined,
};

export function getCreateState(): CreateSessionState {
  return createState;
}

export function getCreateRuntime() {
  return createRuntime;
}

export function updateCreateState(
  updater: Partial<CreateSessionState> | ((prev: CreateSessionState) => CreateSessionState),
): void {
  createState = typeof updater === "function" ? updater(createState) : { ...createState, ...updater };
  createListeners.forEach((l) => l());
}

const CREATE_CHECKPOINT_KEY = "fa-qbank:create-checkpoint:v1";

export interface CreateCheckpoint {
  block: Block;
  blockTitle: string;
  settings: BlockSettings;
  facts: ExtractedFact[];
  slots: CreateSlotStatus[];
  savedAt: number;
}

export function saveCreateCheckpoint(state: Pick<CreateSessionState, "block" | "blockTitle" | "settings" | "facts" | "slots"> = createState): void {
  if (typeof window === "undefined" || !state.block || !state.slots.length) return;
  const hasUnfinished = state.slots.some((s) => s.state !== "done");
  if (!hasUnfinished) {
    clearCreateCheckpoint();
    return;
  }
  try {
    const payload: CreateCheckpoint = {
      block: state.block,
      blockTitle: state.blockTitle,
      settings: state.settings,
      facts: state.facts,
      slots: state.slots.map((s) =>
        s.state === "writing" || s.state === "media" || s.state === "planning"
          ? { ...s, state: "cancelled", statusNote: "Paused — ready to resume" }
          : s,
      ),
      savedAt: Date.now(),
    };
    window.localStorage.setItem(CREATE_CHECKPOINT_KEY, JSON.stringify(payload));
  } catch {
    /* ignore storage quota */
  }
}

export function loadCreateCheckpoint(): CreateCheckpoint | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CREATE_CHECKPOINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CreateCheckpoint;
    if (!parsed?.block?.id || !Array.isArray(parsed.slots) || !parsed.slots.length) return null;
    // Expire stale checkpoints older than 7 days
    if (Date.now() - (parsed.savedAt ?? 0) > 7 * 86_400_000) {
      clearCreateCheckpoint();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearCreateCheckpoint(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CREATE_CHECKPOINT_KEY);
  } catch {
    /* ignore */
  }
}

export function restoreCreateCheckpoint(cp: CreateCheckpoint, questions: Question[] = []): void {
  const generatedMap: Record<string, Question> = {};
  for (const q of questions) generatedMap[q.id] = q;
  updateCreateState({
    block: cp.block,
    blockTitle: cp.blockTitle,
    settings: cp.settings,
    facts: cp.facts,
    slots: cp.slots,
    generatedMap,
    phase: "done",
    genStatus: "Restored paused generation — click Resume remaining slots to continue.",
  });
}

export function resetCreateSession(): void {
  createRuntime.abortCtrl?.abort();
  createRuntime.extractAbortCtrl?.abort();
  createRuntime.abortCtrl = null;
  createRuntime.extractAbortCtrl = null;
  createRuntime.slotMedia.clear();
  createRuntime.figureContext = null;
  createRuntime.avoidBlock = undefined;
  clearCreateCheckpoint();
  createState = initialCreateState();
  createListeners.forEach((l) => l());
}

const SERVER_CREATE_STATE = initialCreateState();

export function useCreateSession(): CreateSessionState {
  return useSyncExternalStore(
    (cb) => {
      createListeners.add(cb);
      return () => createListeners.delete(cb);
    },
    () => createState,
    () => SERVER_CREATE_STATE,
  );
}

// ---------- Persistent Import Session Store ----------

let importState: ImportSessionState = initialImportState();
const importListeners = new Set<Listener>();
const importRuntime = {
  abortCtrl: null as AbortController | null,
};

export function getImportState(): ImportSessionState {
  return importState;
}

export function getImportRuntime() {
  return importRuntime;
}

export function updateImportState(
  updater: Partial<ImportSessionState> | ((prev: ImportSessionState) => ImportSessionState),
): void {
  importState = typeof updater === "function" ? updater(importState) : { ...importState, ...updater };
  importListeners.forEach((l) => l());
}

export function resetImportSession(): void {
  importRuntime.abortCtrl?.abort();
  importRuntime.abortCtrl = null;
  importState = initialImportState();
  importListeners.forEach((l) => l());
}

const SERVER_IMPORT_STATE = initialImportState();

export function useImportSession(): ImportSessionState {
  return useSyncExternalStore(
    (cb) => {
      importListeners.add(cb);
      return () => importListeners.delete(cb);
    },
    () => importState,
    () => SERVER_IMPORT_STATE,
  );
}

// ---------- Persistent Ward Session Store ----------
// Keeps compiling cases, active case ID, in-flight patient turns / Registrar huddles / debrief grading,
// and unsent scratchpad/commit drafts alive across Next.js route switches.

export interface WardDraftCommit {
  problemRepresentation: string;
  likelyText: string;
  mnmText: string;
  mimicsText: string;
  plan: string;
  safetyNetting: string;
}

export interface WardSessionState {
  /** Last open ward encounter ID so clicking "Ward" in the sidebar resumes it seamlessly */
  activeEncounterId: string | null;
  /** Non-null while compileWardEncounter() is running in the background */
  starting: { label: string; blinded: boolean; startedAt: number } | null;
  startError: string | null;
  /** Per-encounter in-flight AI operation ("ask" | "treat" | "escalate" | "huddle" | "commit") */
  busyByEncounter: Record<string, string | null>;
  /** Per-encounter last error string */
  errorByEncounter: Record<string, string | null>;
  /** Unsent text / commit drafts preserved across tab switches */
  draftByEncounter: Record<string, { text?: string; commit?: WardDraftCommit }>;
}

function initialWardSessionState(): WardSessionState {
  return {
    activeEncounterId: null,
    starting: null,
    startError: null,
    busyByEncounter: {},
    errorByEncounter: {},
    draftByEncounter: {},
  };
}

let wardState: WardSessionState = initialWardSessionState();
const wardListeners = new Set<Listener>();
const wardRuntime = {
  startAbortCtrl: null as AbortController | null,
  turnAbortByEncounter: new Map<string, AbortController>(),
};

export function getWardSession(): WardSessionState {
  return wardState;
}

export function getWardRuntime() {
  return wardRuntime;
}

export function updateWardSession(
  updater: Partial<WardSessionState> | ((prev: WardSessionState) => WardSessionState),
): void {
  wardState = typeof updater === "function" ? updater(wardState) : { ...wardState, ...updater };
  wardListeners.forEach((l) => l());
}

export function resetWardSession(): void {
  wardRuntime.startAbortCtrl?.abort();
  wardRuntime.startAbortCtrl = null;
  wardRuntime.turnAbortByEncounter.forEach((c) => c.abort());
  wardRuntime.turnAbortByEncounter.clear();
  wardState = initialWardSessionState();
  wardListeners.forEach((l) => l());
}

const SERVER_WARD_STATE = initialWardSessionState();

export function useWardSession(): WardSessionState {
  return useSyncExternalStore(
    (cb) => {
      wardListeners.add(cb);
      return () => wardListeners.delete(cb);
    },
    () => wardState,
    () => SERVER_WARD_STATE,
  );
}

// ---------- Persistent Media PDF Figure-Scan Store ----------

export interface MediaFindSessionState {
  docId: string;
  autoPages: string;
  /** Stored opaque so jobStore avoids runtime coupling to pdfFigures */
  cands: unknown[];
  finding: string | null;
  findMsg: string | null;
}

function initialMediaFindState(): MediaFindSessionState {
  return {
    docId: "",
    autoPages: "",
    cands: [],
    finding: null,
    findMsg: null,
  };
}

let mediaFindState: MediaFindSessionState = initialMediaFindState();
const mediaFindListeners = new Set<Listener>();
const mediaFindRuntime = {
  abortCtrl: null as AbortController | null,
};

export function getMediaFindSession(): MediaFindSessionState {
  return mediaFindState;
}

export function getMediaFindRuntime() {
  return mediaFindRuntime;
}

export function updateMediaFindSession(
  updater: Partial<MediaFindSessionState> | ((prev: MediaFindSessionState) => MediaFindSessionState),
): void {
  mediaFindState = typeof updater === "function" ? updater(mediaFindState) : { ...mediaFindState, ...updater };
  mediaFindListeners.forEach((l) => l());
}

export function resetMediaFindSession(): void {
  mediaFindRuntime.abortCtrl?.abort();
  mediaFindRuntime.abortCtrl = null;
  mediaFindState = initialMediaFindState();
  mediaFindListeners.forEach((l) => l());
}

const SERVER_MEDIA_FIND_STATE = initialMediaFindState();

export function useMediaFindSession(): MediaFindSessionState {
  return useSyncExternalStore(
    (cb) => {
      mediaFindListeners.add(cb);
      return () => mediaFindListeners.delete(cb);
    },
    () => mediaFindState,
    () => SERVER_MEDIA_FIND_STATE,
  );
}

// ---------- Persistent Custom SVG Creator Store ----------

export interface SvgCreatorSessionState {
  draft?:boolean;
  living?: import("../media/living").Living;
  reaction?: import("../media/graphTypes").MetabolicCycleSpec;
  pathway?: import("../media/biochemPathway").BiochemPathwaySpec;
  pathwayLens?: import("../media/biochemPathway").PathwayLens;
  system?: import("../types").OrganSystem;
  tags?:string;
  prompt: string;
  title: string;
  busy: boolean;
  status: string | null;
  err: string | null;
  svg: string | null;
  dataUrl: string | null;
  scene: unknown | null;
  resultEngine: "structured" | "freeform" | null;
  issues: string[];
  checkNote: string | null;
  warnings: string[];
  missingWords: string[];
  auditIssues: unknown[];
  groundedOn: string | null;
  usedArchetype: string | null;
  activeRefUrl: string | null;
  savedMsg: string | null;
}

function initialSvgCreatorState(): SvgCreatorSessionState {
  return {
    prompt: "",
    title: "",
    busy: false,
    status: null,
    err: null,
    svg: null,
    dataUrl: null,
    scene: null,
    resultEngine: null,
    issues: [],
    checkNote: null,
    warnings: [],
    missingWords: [],
    auditIssues: [],
    groundedOn: null,
    usedArchetype: null,
    activeRefUrl: null,
    savedMsg: null,
  };
}

let svgCreatorState: SvgCreatorSessionState = initialSvgCreatorState();
const svgCreatorListeners = new Set<Listener>();
const svgCreatorRuntime = {
  abortCtrl: null as AbortController | null,
  activeRef: null as unknown | null,
  activeSourceContext: null as unknown | null,
};

export function getSvgCreatorSession(): SvgCreatorSessionState {
  return svgCreatorState;
}

export function getSvgCreatorRuntime() {
  return svgCreatorRuntime;
}

export function updateSvgCreatorSession(
  updater: Partial<SvgCreatorSessionState> | ((prev: SvgCreatorSessionState) => SvgCreatorSessionState),
): void {
  svgCreatorState = typeof updater === "function" ? updater(svgCreatorState) : { ...svgCreatorState, ...updater };
  svgCreatorListeners.forEach((l) => l());
}

export function resetSvgCreatorSession(): void {
  svgCreatorRuntime.abortCtrl?.abort();
  svgCreatorRuntime.abortCtrl = null;
  svgCreatorRuntime.activeRef = null;
  svgCreatorRuntime.activeSourceContext = null;
  svgCreatorState = initialSvgCreatorState();
  svgCreatorListeners.forEach((l) => l());
}

const SERVER_SVG_CREATOR_STATE = initialSvgCreatorState();

export function useSvgCreatorSession(): SvgCreatorSessionState {
  return useSyncExternalStore(
    (cb) => {
      svgCreatorListeners.add(cb);
      return () => svgCreatorListeners.delete(cb);
    },
    () => svgCreatorState,
    () => SERVER_SVG_CREATOR_STATE,
  );
}

// ---------- Persistent Review Batch Flashcard Store ----------

export interface ReviewBatchSessionState {
  batchState: { done: number; total: number } | null;
  batchMsg: string | null;
  batchErr: string | null;
}

function initialReviewBatchState(): ReviewBatchSessionState {
  return {
    batchState: null,
    batchMsg: null,
    batchErr: null,
  };
}

let reviewBatchState: ReviewBatchSessionState = initialReviewBatchState();
const reviewBatchListeners = new Set<Listener>();
const reviewBatchRuntime = {
  abortCtrl: null as AbortController | null,
};

export function getReviewBatchSession(): ReviewBatchSessionState {
  return reviewBatchState;
}

export function getReviewBatchRuntime() {
  return reviewBatchRuntime;
}

export function updateReviewBatchSession(
  updater: Partial<ReviewBatchSessionState> | ((prev: ReviewBatchSessionState) => ReviewBatchSessionState),
): void {
  reviewBatchState = typeof updater === "function" ? updater(reviewBatchState) : { ...reviewBatchState, ...updater };
  reviewBatchListeners.forEach((l) => l());
}

export function resetReviewBatchSession(): void {
  reviewBatchRuntime.abortCtrl?.abort();
  reviewBatchRuntime.abortCtrl = null;
  reviewBatchState = initialReviewBatchState();
  reviewBatchListeners.forEach((l) => l());
}

const SERVER_REVIEW_BATCH_STATE = initialReviewBatchState();

export function useReviewBatchSession(): ReviewBatchSessionState {
  return useSyncExternalStore(
    (cb) => {
      reviewBatchListeners.add(cb);
      return () => reviewBatchListeners.delete(cb);
    },
    () => reviewBatchState,
    () => SERVER_REVIEW_BATCH_STATE,
  );
}

