// Persistent client-side store for background jobs and active studio/importer sessions.
// Lives at module scope above Next.js route components so switching tabs never cancels or
// wipes in-progress question generation, PDF imports, or PDF indexing.

import { useSyncExternalStore } from "react";
import type { PastedImage } from "@/components/ingestion/ImageDropzone";
import type { PdfPick } from "@/components/ingestion/PdfRangePicker";
import { newSnippet, type SourceSnippet } from "@/components/ingestion/SourceTray";
import type { BlueprintPlan } from "@/lib/ai/schemas";
import type { DraftQuestion } from "@/lib/import/build";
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

export type JobKind = "create" | "import" | "pdf";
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
  state: "planning" | "media" | "queued" | "writing" | "done" | "error";
  error?: string;
  questionIds?: string[];
  repaired?: boolean;
  mediaTitle?: string;
  statusNote?: string;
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
  err: string | null;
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
      nichePercent: 40,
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
    err: null,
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

export function resetCreateSession(): void {
  createRuntime.abortCtrl?.abort();
  createRuntime.extractAbortCtrl?.abort();
  createRuntime.abortCtrl = null;
  createRuntime.extractAbortCtrl = null;
  createRuntime.slotMedia.clear();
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
