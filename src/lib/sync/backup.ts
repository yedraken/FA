// Local backup, storage accounting, sync preferences, and deterministic bidirectional merge
// for USMLE Studio. Keeps bulky PDF blobs separate from lightweight study data so low-storage
// mobile devices can sync all questions, progress, notes, flashcards, and figures without PDFs.

import {
  clearStores,mergeLiveRows,
  deletePdfDoc,
  forEachBatchByKeys,
  getAll,
  getAllKeys,
  getOne,
  getRecordMetaMap,
  listPdfDocs,
  measureStoreBytes,
  PDF_STORES,
  putManyChunked,
  putOne,
  STUDY_STORES,
  type StoreName,
} from "../db/qbankDb";
import { isLowMemoryDevice } from "../util/device";
import type { SyndromeDdxSchema, TopicClinicalBridge, WardEncounter } from "../ward/types";
import { saveSyncedPdfManifestCache } from "../pdf/pdfIdentity";
import type {
  Asset,
  Block,
  Flashcard,
  ItemState,
  MediaItem,
  Note,
  PdfCategory,
  PdfHighlight,
  PdfOutlineNode,
  Question,
  ReviewLog,
  Session,
  Source,
  SrsCard,
  TutorThread,
} from "../types";
import { newerReadingStart, unionPages } from "../pdf/readingProgress";

export const BACKUP_APP_ID = "fa-step1-qbank";
export const BACKUP_VERSION = 7;
const SYNC_PREFS_KEY = "fa-qbank:sync-prefs";

export interface PdfManifestEntry {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  pageOffset: number;
  addedAt: number;
  fingerprint?: string;
  lastPage?: number;
  updatedAt?: number;
  category?: PdfCategory;
  outline?: PdfOutlineNode[];
  outlineVersion?: number;
  /** Reading progress: page sets merge by union; readingStart by the newest readingStartAt */
  readPages?: number[];
  quizzedPages?: number[];
  readingStart?: number;
  readingStartAt?: number;
}

export interface StudySnapshot {
  app: typeof BACKUP_APP_ID;
  version: number;
  exportedAt: number;
  includesMedia?: boolean;
  blocks: Block[];
  questions: Question[];
  sessions: Session[];
  sources: Source[];
  cards: SrsCard[];
  reviewLogs: ReviewLog[];
  notes: Note[];
  flashcards: Flashcard[];
  /** Synced PDF highlights (v7) */
  pdfHighlights?: PdfHighlight[];
  tutorThreads: TutorThread[];
  assets: Asset[];
  media: MediaItem[];
  /** Ward clinical reasoning (v6) */
  wardEncounters?: WardEncounter[];
  ddxSchemas?: SyndromeDdxSchema[];
  clinicalChains?: TopicClinicalBridge[];
  /** Metadata only — PDF binary blobs are synced selectively, never bundled automatically. */
  pdfManifest: PdfManifestEntry[];
}

export interface FileSyncPrefs {
  journal?:boolean;
  backgroundLarge?:boolean;
  mode: "file" | "folder";
  /** Full filesystem path on Electron desktop, or persistent SAF URI on native Android */
  targetPath?: string;
  /** Human-readable file or folder name shown in UI */
  targetName?: string;
  /** Whether background auto-sync is enabled */
  autoSync: boolean;
  /** Desktop auto-sync interval in seconds (0 = manual / focus only; Android always avoids aggressive polling) */
  pollSeconds: 0 | 15 | 30 | 60;
  /** Auto-sync when app window/tab regains focus */
  syncOnFocus: boolean;
  lastSyncAt?: number;
  lastSavedAt?: number;
  lastChecksum?: string;
  lastMtimeMs?: number;
  /** Last known sync file byte size (used for Android stat pre-checks & background-safety thresholds) */
  lastFileSize?: number;
  /** True when Stage 1 Study Core finished but Stage 2 heavy figures/media was paused or interrupted */
  partialMediaSync?: boolean;
  lastSummary?: string;
}

export interface SyncPrefs {
  googleClientId: string;
  /** Required by Google for Desktop app OAuth Client IDs (loopback + PKCE flow) */
  googleClientSecret?: string;
  /** Refresh token returned by Google Desktop OAuth for silent reconnection */
  googleRefreshToken?: string;
  /** Sync Media Reservoir images & graphs with study core (default true; can disable on tiny phones) */
  includeMediaInCore: boolean;
  /** Explicit opt-in list of PDF doc IDs allowed to sync to Google Drive (default empty: NO PDFs synced) */
  syncedPdfIds: string[];
  lastSyncAt?: number;
  lastSyncAccount?: string;
  lastSyncSummary?: string;
  /** Simple zero-OAuth File / Folder Sync (OneDrive, Google Drive for Desktop, Dropbox, Syncthing) */
  fileSync?: FileSyncPrefs;
}

export const DEFAULT_SYNC_PREFS: SyncPrefs = {
  googleClientId: typeof process !== "undefined" ? process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "" : "",
  includeMediaInCore: true,
  syncedPdfIds: [],
};

export function loadSyncPrefs(): SyncPrefs {
  try {
    const raw = localStorage.getItem(SYNC_PREFS_KEY);
    if (!raw) return { ...DEFAULT_SYNC_PREFS };
    const parsed = JSON.parse(raw) as Partial<SyncPrefs>;
    const rawFs = parsed.fileSync;
    const poll = rawFs?.pollSeconds;
    const fileSync: FileSyncPrefs | undefined =
      rawFs && (rawFs.mode === "file" || rawFs.mode === "folder")
        ? {
            mode: rawFs.mode,
            journal:rawFs.journal===true,
            backgroundLarge:rawFs.backgroundLarge===true,
            targetPath: typeof rawFs.targetPath === "string" ? rawFs.targetPath : undefined,
            targetName: typeof rawFs.targetName === "string" ? rawFs.targetName : undefined,
            autoSync: rawFs.autoSync === true,
            pollSeconds: poll === 0 || poll === 15 || poll === 30 ? poll : 60,
            syncOnFocus: rawFs.syncOnFocus !== false,
            lastSyncAt: typeof rawFs.lastSyncAt === "number" ? rawFs.lastSyncAt : undefined,
            lastSavedAt: typeof rawFs.lastSavedAt === "number" ? rawFs.lastSavedAt : undefined,
            lastChecksum: typeof rawFs.lastChecksum === "string" ? rawFs.lastChecksum : undefined,
            lastMtimeMs: typeof rawFs.lastMtimeMs === "number" ? rawFs.lastMtimeMs : undefined,
            lastFileSize: typeof rawFs.lastFileSize === "number" ? rawFs.lastFileSize : undefined,
            partialMediaSync: rawFs.partialMediaSync === true ? true : undefined,
            lastSummary: typeof rawFs.lastSummary === "string" ? rawFs.lastSummary : undefined,
          }
        : undefined;
    return {
      googleClientId: typeof parsed.googleClientId === "string" ? parsed.googleClientId : DEFAULT_SYNC_PREFS.googleClientId,
      googleClientSecret: typeof parsed.googleClientSecret === "string" ? parsed.googleClientSecret : undefined,
      googleRefreshToken: typeof parsed.googleRefreshToken === "string" ? parsed.googleRefreshToken : undefined,
      includeMediaInCore: parsed.includeMediaInCore !== false,
      syncedPdfIds: Array.isArray(parsed.syncedPdfIds) ? Array.from(new Set(parsed.syncedPdfIds.map(String))) : [],
      lastSyncAt: typeof parsed.lastSyncAt === "number" ? parsed.lastSyncAt : undefined,
      lastSyncAccount: typeof parsed.lastSyncAccount === "string" ? parsed.lastSyncAccount : undefined,
      lastSyncSummary: typeof parsed.lastSyncSummary === "string" ? parsed.lastSyncSummary : undefined,
      fileSync,
    };
  } catch {
    return { ...DEFAULT_SYNC_PREFS };
  }
}

export function saveSyncPrefs(prefs: SyncPrefs): void {
  try {
    localStorage.setItem(SYNC_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore quota errors */
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// ---------- Deterministic Bidirectional Merge ----------

function mergeByKey<T>(
  local: T[],
  remote: T[],
  keyFn: (item: T) => string,
  pick: (a: T, b: T) => T,
): { items: T[]; addedFromRemote: number; updatedFromRemote: number } {
  const map = new Map<string, T>();
  for (const item of local) map.set(keyFn(item), item);
  let addedFromRemote = 0;
  let updatedFromRemote = 0;
  for (const r of remote) {
    const k = keyFn(r);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, r);
      addedFromRemote++;
    } else {
      const chosen = pick(existing, r);
      if (chosen !== existing) updatedFromRemote++;
      map.set(k, chosen);
    }
  }
  return { items: [...map.values()], addedFromRemote, updatedFromRemote };
}

function mergeBlock(local: Block, remote: Block): Block {
  const lt = local.updatedAt ?? local.createdAt;
  const rt = remote.updatedAt ?? remote.createdAt;
  if (rt > lt) return remote;
  if (lt > rt) return local;
  // Same timestamp: union questionIds so neither device drops newly added items
  const localIds = Array.isArray(local.questionIds) ? local.questionIds : [];
  const remoteIds = Array.isArray(remote.questionIds) ? remote.questionIds : [];
  const mergedIds = Array.from(new Set([...localIds, ...remoteIds]));
  if (mergedIds.length !== localIds.length) {
    return { ...local, questionIds: mergedIds };
  }
  return local;
}

function mergeNote(local: Note, remote: Note): Note {
  const winner = remote.updatedAt > local.updatedAt ? remote : local;
  const loser = remote.updatedAt > local.updatedAt ? local : remote;
  const localTags = Array.isArray(local.tags) ? local.tags : [];
  const remoteTags = Array.isArray(remote.tags) ? remote.tags : [];
  const mergedTags = Array.from(new Set([...localTags, ...remoteTags]));
  const localCards = Array.isArray(local.flashcardIds) ? local.flashcardIds : [];
  const remoteCards = Array.isArray(remote.flashcardIds) ? remote.flashcardIds : [];
  const mergedCards = Array.from(new Set([...localCards, ...remoteCards]));
  const mergedRef = winner.sourceRef || loser.sourceRef
    ? {
        ...(loser.sourceRef ?? {}),
        ...(winner.sourceRef ?? {}),
        docFingerprint: winner.sourceRef?.docFingerprint ?? loser.sourceRef?.docFingerprint,
      }
    : undefined;
  const changed =
    winner !== local ||
    mergedTags.length !== localTags.length ||
    mergedCards.length !== localCards.length ||
    mergedRef?.docFingerprint !== local.sourceRef?.docFingerprint;
  if (!changed) return local;
  return {
    ...winner,
    ...(mergedTags.length ? { tags: mergedTags } : {}),
    flashcardIds: mergedCards,
    ...(mergedRef ? { sourceRef: mergedRef } : {}),
  };
}

function mergeQuestion(local: Question, remote: Question): Question {
  const localTags = Array.isArray(local.tags) ? local.tags : [];
  const remoteTags = Array.isArray(remote.tags) ? remote.tags : [];
  const mergedTags = Array.from(new Set([...localTags, ...remoteTags]));
  // Merge attached images by id or mediaId without losing figures attached on either device
  const imgMap = new Map<string, NonNullable<Question["images"]>[number]>();
  const lt = local.updatedAt ?? local.createdAt;
  const rt = remote.updatedAt ?? remote.createdAt;
  const localImgs = Array.isArray(local.images) ? local.images : [];
  const remoteImgs = Array.isArray(remote.images) ? remote.images : [];
  const orderedImgs = rt > lt ? [...remoteImgs, ...localImgs] : [...localImgs, ...remoteImgs];
  for (const im of orderedImgs) {
    const k = im.mediaId ? `m:${im.mediaId}` : im.assetId ? `a:${im.assetId}` : im.id;
    if (!imgMap.has(k)) imgMap.set(k, im);
  }
  const mergedImages = [...imgMap.values()];
  // Prefer newer explicit edit/regeneration, or whichever has a generated explanation if the other is missing one
  const base =
    rt !== lt
      ? rt > lt
        ? remote
        : local
      : remote.explanationStatus === "generated" && local.explanationStatus !== "generated"
        ? remote
        : local;
  const changed =
    base !== local ||
    mergedTags.length !== localTags.length ||
    mergedImages.length !== localImgs.length;
  if (!changed) return local;
  return {
    ...base,
    ...(mergedTags.length ? { tags: mergedTags } : {}),
    ...(mergedImages.length ? { images: mergedImages } : {}),
  };
}

function mergeItemState(a: ItemState, b: ItemState): ItemState {
  const aAt = a.answeredAt ?? 0;
  const bAt = b.answeredAt ?? 0;
  if (bAt > aAt) return { ...b, flagged: a.flagged || b.flagged, timeSpentMs: Math.max(a.timeSpentMs, b.timeSpentMs) };
  if (aAt > bAt) return { ...a, flagged: a.flagged || b.flagged, timeSpentMs: Math.max(a.timeSpentMs, b.timeSpentMs) };
  if ((b.feedbackAt ?? 0) !== (a.feedbackAt ?? 0)) return (b.feedbackAt ?? 0) > (a.feedbackAt ?? 0) ? b : a;
  if (b.submitted && !a.submitted) return { ...b, flagged: a.flagged || b.flagged };
  if (a.submitted && !b.submitted) return { ...a, flagged: a.flagged || b.flagged };
  if (b.selected && !a.selected) return { ...b, flagged: a.flagged || b.flagged };
  return b.timeSpentMs > a.timeSpentMs ? { ...b, flagged: a.flagged || b.flagged } : { ...a, flagged: a.flagged || b.flagged };
}

function mergeSession(local: Session, remote: Session): Session {
  const historyMap = new Map<string, NonNullable<Session["attemptHistory"]>[number]>();
  for (const h of local.attemptHistory ?? []) historyMap.set(h.id, h);
  let historyChanged = false;
  for (const h of remote.attemptHistory ?? []) {
    if (!historyMap.has(h.id)) {
      historyMap.set(h.id, h);
      historyChanged = true;
    }
  }
  const localAttempt = local.attemptNumber ?? 1;
  const remoteAttempt = remote.attemptNumber ?? 1;

  if (localAttempt !== remoteAttempt) {
    const newer = remoteAttempt > localAttempt ? remote : local;
    const older = remoteAttempt > localAttempt ? local : remote;
    const olderHasActivity =
      older.status === "completed" || Object.values(older.items).some((st) => !!st.selected || !!st.answeredAt);
    if (olderHasActivity) {
      const synthId = `att_sync_${older.blockId}_${olderAttemptNum(older)}_${older.startedAt}`;
      const alreadyArchived = [...historyMap.values()].some(
        (h) => h.attemptNumber === olderAttemptNum(older) && h.startedAt === older.startedAt,
      );
      if (!alreadyArchived && !historyMap.has(synthId)) {
        historyMap.set(synthId, {
          id: synthId,
          attemptNumber: olderAttemptNum(older),
          mode: older.mode,
          status: older.status,
          startedAt: older.startedAt,
          completedAt: older.completedAt,
          items: older.items,
        });
        historyChanged = true;
      }
    }
    const mergedHistory = [...historyMap.values()].sort((a, b) => a.startedAt - b.startedAt);
    return {
      ...newer,
      ...(mergedHistory.length ? { attemptHistory: mergedHistory } : {}),
    };
  }

  const items: Record<string, ItemState> = { ...local.items };
  let itemChanged = false;
  for (const [qid, rState] of Object.entries(remote.items)) {
    const lState = items[qid];
    if (!lState) {
      items[qid] = rState;
      itemChanged = true;
    } else {
      const m = mergeItemState(lState, rState);
      if (m !== lState) {
        items[qid] = m;
        itemChanged = true;
      }
    }
  }
  const completed = local.status === "completed" || remote.status === "completed";
  const completedAt =
    local.completedAt && remote.completedAt
      ? Math.max(local.completedAt, remote.completedAt)
      : local.completedAt ?? remote.completedAt;
  const remoteNewer = (remote.completedAt ?? remote.startedAt) > (local.completedAt ?? local.startedAt);
  if (!itemChanged && !historyChanged && !remoteNewer && local.status === (completed ? "completed" : "in_progress")) {
    return local;
  }
  const mergedHistory = [...historyMap.values()].sort((a, b) => a.startedAt - b.startedAt);
  return {
    ...(remoteNewer ? remote : local),
    status: completed ? "completed" : "in_progress",
    ...(completedAt ? { completedAt } : {}),
    ...(mergedHistory.length ? { attemptHistory: mergedHistory } : {}),
    items,
  };
}

function olderAttemptNum(s: Session): number {
  return s.attemptNumber ?? 1;
}

function mergeCard(local: SrsCard, remote: SrsCard): SrsCard {
  const lRev = local.lastReview ?? 0;
  const rRev = remote.lastReview ?? 0;
  if (rRev !== lRev) return rRev > lRev ? remote : local;
  if (remote.reps !== local.reps) return remote.reps > local.reps ? remote : local;
  return remote.due > local.due ? remote : local;
}

function mergeTutorThread(local: TutorThread, remote: TutorThread): TutorThread {
  if (remote.messages.length !== local.messages.length) {
    return remote.messages.length > local.messages.length ? remote : local;
  }
  return remote.updatedAt > local.updatedAt ? remote : local;
}

export interface MergeSummary {
  addedQuestions: number;
  addedBlocks: number;
  mergedSessions: number;
  addedCards: number;
  addedNotes: number;
  addedFlashcards: number;
  addedHighlights?: number;
  addedMedia: number;
}

function mergePdfManifestEntry(a: PdfManifestEntry, b: PdfManifestEntry): PdfManifestEntry {
  const ta = a.updatedAt ?? a.addedAt;
  const tb = b.updatedAt ?? b.addedAt;
  const winner = tb > ta ? b : a;
  const loser = tb > ta ? a : b;
  return {
    ...loser,
    ...winner,
    // Keep earliest canonical id when two devices imported the same fingerprinted file independently
    id: a.addedAt <= b.addedAt ? a.id : b.id,
    fingerprint: winner.fingerprint ?? loser.fingerprint,
    outline: winner.outline?.length ? winner.outline : loser.outline,
    outlineVersion: winner.outline?.length ? winner.outlineVersion : loser.outlineVersion,
    lastPage: winner.lastPage ?? loser.lastPage,
    ...mergedReadingProgress(a, b),
    updatedAt: Math.max(ta, tb),
  };
}

/** Reading progress never loses pages: page sets are unioned; "start reading here" goes to the newest. */
function mergedReadingProgress(
  a: Pick<PdfManifestEntry, "readPages" | "quizzedPages" | "readingStart" | "readingStartAt">,
  b: Pick<PdfManifestEntry, "readPages" | "quizzedPages" | "readingStart" | "readingStartAt">,
): Pick<PdfManifestEntry, "readPages" | "quizzedPages" | "readingStart" | "readingStartAt"> {
  const readPages = unionPages(a.readPages, b.readPages);
  const quizzedPages = unionPages(a.quizzedPages, b.quizzedPages);
  return {
    ...(readPages.length ? { readPages } : {}),
    ...(quizzedPages.length ? { quizzedPages } : {}),
    ...newerReadingStart(a, b),
  };
}

function mergeFlashcard(local: Flashcard, remote: Flashcard): Flashcard {
  const lt = local.updatedAt ?? local.createdAt;
  const rt = remote.updatedAt ?? remote.createdAt;
  const winner = rt > lt ? remote : local;
  const loser = rt > lt ? local : remote;
  const localTags = Array.isArray(local.tags) ? local.tags : [];
  const remoteTags = Array.isArray(remote.tags) ? remote.tags : [];
  const mergedTags = Array.from(new Set([...localTags, ...remoteTags]));
  const pearl = winner.mechanismPearl || loser.mechanismPearl;
  const contrast = winner.distractorContrast || loser.distractorContrast;
  const changed =
    winner !== local ||
    mergedTags.length !== localTags.length ||
    pearl !== local.mechanismPearl ||
    contrast !== local.distractorContrast;
  if (!changed) return local;
  return {
    ...winner,
    ...(pearl ? { mechanismPearl: pearl } : {}),
    ...(contrast ? { distractorContrast: contrast } : {}),
    ...(mergedTags.length ? { tags: mergedTags } : {}),
    updatedAt: Math.max(lt, rt),
  };
}

/** Pure, non-destructive merge of two study snapshots (local + remote). */
export function mergeStudySnapshots(
  local: StudySnapshot,
  remote: StudySnapshot,
): { merged: StudySnapshot; summary: MergeSummary } {
  const blocks = mergeByKey(local.blocks, remote.blocks, (x) => x.id, mergeBlock);
  const questions = mergeByKey(local.questions, remote.questions, (x) => x.id, mergeQuestion);
  const sessions = mergeByKey(local.sessions, remote.sessions, (x) => x.blockId, mergeSession);
  const sources = mergeByKey(local.sources, remote.sources, (x) => x.id, (a, b) => (b.createdAt > a.createdAt ? b : a));
  const cards = mergeByKey(local.cards, remote.cards, (x) => x.id, mergeCard);
  const reviewLogs = mergeByKey(local.reviewLogs, remote.reviewLogs, (x) => x.id, (a, b) => (b.reviewedAt > a.reviewedAt ? b : a));
  const notes = mergeByKey(local.notes, remote.notes, (x) => x.id, mergeNote);
  const flashcards = mergeByKey(local.flashcards, remote.flashcards, (x) => x.id, mergeFlashcard);
  const pdfHighlights = mergeByKey(local.pdfHighlights ?? [], remote.pdfHighlights ?? [], (x) => x.id, (a, b) => (b.updatedAt > a.updatedAt ? b : a));
  const tutorThreads = mergeByKey(local.tutorThreads, remote.tutorThreads, (x) => x.questionId, mergeTutorThread);
  const assets = mergeByKey(local.assets, remote.assets, (x) => x.id, (a, b) => (b.createdAt > a.createdAt ? b : a));
  const media = mergeByKey(local.media, remote.media, (x) => x.id, (a, b) => (b.createdAt > a.createdAt ? b : a));
  const pdfManifest = mergeByKey(local.pdfManifest, remote.pdfManifest, (x) => x.fingerprint || x.id, mergePdfManifestEntry);
  const newer = <T extends { updatedAt: number }>(a: T, b: T) => (b.updatedAt > a.updatedAt ? b : a);
  const wardEncounters = mergeByKey(local.wardEncounters ?? [], remote.wardEncounters ?? [], (x) => x.id, newer);
  const ddxSchemas = mergeByKey(local.ddxSchemas ?? [], remote.ddxSchemas ?? [], (x) => x.id, newer);
  const clinicalChains = mergeByKey(local.clinicalChains ?? [], remote.clinicalChains ?? [], (x) => x.id, newer);

  return {
    merged: {
      app: BACKUP_APP_ID,
      version: BACKUP_VERSION,
      exportedAt: Date.now(),
      includesMedia: (local.includesMedia !== false) || (remote.includesMedia !== false),
      blocks: blocks.items,
      questions: questions.items,
      sessions: sessions.items,
      sources: sources.items,
      cards: cards.items,
      reviewLogs: reviewLogs.items,
      notes: notes.items,
      flashcards: flashcards.items,
      pdfHighlights: pdfHighlights.items,
      tutorThreads: tutorThreads.items,
      assets: assets.items,
      media: media.items,
      wardEncounters: wardEncounters.items,
      ddxSchemas: ddxSchemas.items,
      clinicalChains: clinicalChains.items,
      pdfManifest: pdfManifest.items,
    },
    summary: {
      addedQuestions: questions.addedFromRemote,
      addedBlocks: blocks.addedFromRemote,
      mergedSessions: sessions.addedFromRemote + sessions.updatedFromRemote,
      addedCards: cards.addedFromRemote + cards.updatedFromRemote,
      addedNotes: notes.addedFromRemote + notes.updatedFromRemote,
      addedFlashcards: flashcards.addedFromRemote + flashcards.updatedFromRemote,
      addedHighlights: pdfHighlights.addedFromRemote + pdfHighlights.updatedFromRemote,
      addedMedia: media.addedFromRemote,
    },
  };
}

export function parseStudySnapshot(raw: unknown): StudySnapshot {
  if (!raw || typeof raw !== "object") throw new Error("Backup file is not valid JSON.");
  const d = raw as Record<string, unknown>;
  if (d.app !== BACKUP_APP_ID) throw new Error("This file is not a Medical Question Bank (MQB) backup.");
  const arr = <T,>(k: string) => (Array.isArray(d[k]) ? (d[k] as T[]) : []);
  return {
    app: BACKUP_APP_ID,
    version: typeof d.version === "number" ? d.version : 4,
    exportedAt: typeof d.exportedAt === "number" ? d.exportedAt : Date.now(),
    includesMedia: d.includesMedia !== false,
    blocks: arr<Block>("blocks"),
    questions: arr<Question>("questions"),
    sessions: arr<Session>("sessions"),
    sources: arr<Source>("sources"),
    cards: arr<SrsCard>("cards"),
    reviewLogs: arr<ReviewLog>("reviewLogs"),
    notes: arr<Note>("notes"),
    flashcards: arr<Flashcard>("flashcards"),
    pdfHighlights: arr<PdfHighlight>("pdfHighlights"),
    tutorThreads: arr<TutorThread>("tutorThreads"),
    assets: arr<Asset>("assets"),
    media: arr<MediaItem>("media"),
    wardEncounters: arr<WardEncounter>("wardEncounters"),
    ddxSchemas: arr<SyndromeDdxSchema>("ddxSchemas"),
    clinicalChains: arr<TopicClinicalBridge>("clinicalChains"),
    pdfManifest: arr<PdfManifestEntry>("pdfManifest"),
  };
}

// ---------- IndexedDB Snapshot Collection & Storage Accounting ----------

export interface StorageBreakdown {
  coreBytes: number;
  mediaBytes: number;
  pdfBytes: number;
  counts: {
    blocks: number;
    questions: number;
    sessions: number;
    cards: number;
    notes: number;
    flashcards: number;
    media: number;
    pdfs: number;
  };
}

export async function collectCoreSnapshot(opts?: { includeMediaFlag?: boolean }): Promise<StudySnapshot> {
  const [blocks, questions, sessions, sources, cards, reviewLogs, notes, flashcards, pdfHighlights, tutorThreads, pdfDocs, wardEncounters, ddxSchemas, clinicalChains] =
    await Promise.all([
      getAll("blocks"),
      getAll("questions"),
      getAll("sessions"),
      getAll("sources"),
      getAll("cards"),
      getAll("reviewLogs"),
      getAll("notes"),
      getAll("flashcards"),
      getAll("pdfHighlights"),
      getAll("tutorThreads"),
      listPdfDocs(),
      getAll("wardEncounters"),
      getAll("ddxSchemas"),
      getAll("clinicalChains"),
    ]);

  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    includesMedia: opts?.includeMediaFlag !== false,
    blocks,
    questions,
    sessions,
    sources,
    cards,
    reviewLogs,
    notes,
    flashcards,
    pdfHighlights,
    tutorThreads,
    assets: [],
    media: [],
    wardEncounters,
    ddxSchemas,
    clinicalChains,
    pdfManifest: pdfDocs.map((d) => ({
      id: d.id,
      name: d.name,
      size: d.size,
      pageCount: d.pageCount,
      pageOffset: d.pageOffset,
      addedAt: d.addedAt,
      ...(d.fingerprint ? { fingerprint: d.fingerprint } : {}),
      ...(d.lastPage ? { lastPage: d.lastPage } : {}),
      ...(d.updatedAt ? { updatedAt: d.updatedAt } : {}),
      ...(d.category ? { category: d.category } : {}),
      ...(d.outline?.length ? { outline: d.outline, outlineVersion: d.outlineVersion } : {}),
      ...(d.readPages?.length ? { readPages: d.readPages } : {}),
      ...(d.quizzedPages?.length ? { quizzedPages: d.quizzedPages } : {}),
      ...(d.readingStartAt ? { readingStart: d.readingStart ?? 0, readingStartAt: d.readingStartAt } : {}),
    })),
  };
}

export async function collectLocalSnapshot(opts?: { includeMedia?: boolean; includeAssets?: boolean }): Promise<StudySnapshot> {
  const includeMedia = opts?.includeMedia !== false;
  const includeAssets = opts?.includeAssets !== false;
  const core = await collectCoreSnapshot({ includeMediaFlag: includeMedia });
  const [assets, media] = await Promise.all([
    includeAssets ? getAll("assets") : Promise.resolve([] as Asset[]),
    includeMedia ? getAll("media") : Promise.resolve([] as MediaItem[]),
  ]);

  return {
    ...core,
    assets,
    media,
  };
}

/**
 * Measures storage footprint WITHOUT loading all 500 MB of image dataUrls into RAM.
 * Uses IndexedDB cursors for `media` and `assets` so opening /sync on Android stays < 5 MB RAM.
 */
export async function measureLocalStorage(): Promise<StorageBreakdown> {
  const [core, mediaStats, assetStats] = await Promise.all([
    collectCoreSnapshot({ includeMediaFlag: false }),
    measureStoreBytes("media"),
    measureStoreBytes("assets"),
  ]);
  const mediaBytes = mediaStats.bytes + assetStats.bytes;
  const coreBytes = new TextEncoder().encode(JSON.stringify(core)).length;
  const pdfBytes = core.pdfManifest.reduce((s, p) => s + (p.size || 0), 0);
  return {
    coreBytes,
    mediaBytes,
    pdfBytes,
    counts: {
      blocks: core.blocks.length,
      questions: core.questions.length,
      sessions: core.sessions.length,
      cards: core.cards.length,
      notes: core.notes.length,
      flashcards: core.flashcards.length,
      media: mediaStats.count,
      pdfs: core.pdfManifest.length,
    },
  };
}

export async function reconcilePdfManifestToLocalDocs(pdfManifest: PdfManifestEntry[] | undefined): Promise<void> {
  if (!pdfManifest?.length) return;
  saveSyncedPdfManifestCache(pdfManifest);
  try {
    // Use listPdfDocs() first so we never load bulky PDF binary blobs just to check metadata.
    const localMetaDocs = await listPdfDocs();
    for (const localDoc of localMetaDocs) {
      const remoteMeta = pdfManifest.find(
        (m) =>
          m.id === localDoc.id ||
          (m.fingerprint && localDoc.fingerprint && m.fingerprint === localDoc.fingerprint) ||
          (m.size === localDoc.size && m.pageCount === localDoc.pageCount),
      );
      if (!remoteMeta) continue;
      const localTs = localDoc.updatedAt ?? localDoc.addedAt;
      const remoteTs = remoteMeta.updatedAt ?? remoteMeta.addedAt;
      const progress = mergedReadingProgress(localDoc, remoteMeta);
      const progressChanged =
        (progress.readPages?.length ?? 0) !== (localDoc.readPages?.length ?? 0) ||
        (progress.quizzedPages?.length ?? 0) !== (localDoc.quizzedPages?.length ?? 0) ||
        (progress.readingStartAt ?? 0) !== (localDoc.readingStartAt ?? 0);
      const needsMetaSync =
        remoteTs > localTs ||
        progressChanged ||
        (!localDoc.outline?.length && !!remoteMeta.outline?.length) ||
        (!localDoc.lastPage && !!remoteMeta.lastPage);
      if (!needsMetaSync) continue;
      const fullDoc = await getOne("pdfDocs", localDoc.id);
      if (!fullDoc) continue;
      await putOne("pdfDocs", {
        ...fullDoc,
        ...mergedReadingProgress(fullDoc, remoteMeta),
        name: remoteTs > localTs && remoteMeta.name ? remoteMeta.name : fullDoc.name,
        pageOffset: remoteTs > localTs ? remoteMeta.pageOffset : fullDoc.pageOffset,
        category: remoteTs > localTs ? (remoteMeta.category ?? fullDoc.category) : fullDoc.category,
        lastPage: remoteTs > localTs ? (remoteMeta.lastPage ?? fullDoc.lastPage) : (fullDoc.lastPage ?? remoteMeta.lastPage),
        outline: remoteTs > localTs && remoteMeta.outline?.length ? remoteMeta.outline : (fullDoc.outline?.length ? fullDoc.outline : remoteMeta.outline),
        outlineVersion: remoteTs > localTs && remoteMeta.outline?.length ? remoteMeta.outlineVersion : (fullDoc.outline?.length ? fullDoc.outlineVersion : remoteMeta.outlineVersion),
        fingerprint: fullDoc.fingerprint ?? remoteMeta.fingerprint,
        updatedAt: Math.max(localTs, remoteTs),
      });
    }
  } catch {
    /* non-fatal if pdfDocs isn't available in test mocks */
  }
}

export async function writeSnapshotToLocalDb(
  snapshot: StudySnapshot,
  opts?: { onStatus?: (msg: string) => void; skipHeavy?: boolean },
): Promise<void> {
  const lowMem = isLowMemoryDevice();
  const coreChunk = lowMem ? 35 : 80;
  const heavyChunk = lowMem ? 5 : 15;
  const maxHeavyBytes = lowMem ? 1.5 * 1024 * 1024 : 4 * 1024 * 1024;
  const yieldMs = lowMem ? 12 : 2;

  // Write stores sequentially in small byte-budgeted batches so Android WebView never OOMs
  // from 15 parallel giant IndexedDB transactions.
  await mergeLiveRows("blocks",snapshot.blocks,mergeBlock);
  await putManyChunked("questions", snapshot.questions, { chunkSize: coreChunk, yieldMs });
  await mergeLiveRows("sessions",snapshot.sessions,mergeSession);
  await putManyChunked("sources", snapshot.sources, { chunkSize: lowMem ? 15 : 40, yieldMs });
  await mergeLiveRows("cards",snapshot.cards,mergeCard);
  await putManyChunked("reviewLogs", snapshot.reviewLogs, { chunkSize: coreChunk, yieldMs });
  await putManyChunked("notes", snapshot.notes, { chunkSize: coreChunk, yieldMs });
  await putManyChunked("flashcards", snapshot.flashcards, { chunkSize: coreChunk, yieldMs });
  await putManyChunked("pdfHighlights", snapshot.pdfHighlights ?? [], { chunkSize: coreChunk, yieldMs });
  await putManyChunked("tutorThreads", snapshot.tutorThreads, { chunkSize: coreChunk, yieldMs });
  await putManyChunked("wardEncounters", snapshot.wardEncounters ?? [], { chunkSize: lowMem ? 15 : 40, yieldMs });
  await putManyChunked("ddxSchemas", snapshot.ddxSchemas ?? [], { chunkSize: coreChunk, yieldMs });
  await putManyChunked("clinicalChains", snapshot.clinicalChains ?? [], { chunkSize: coreChunk, yieldMs });

  if (!opts?.skipHeavy) {
    if (snapshot.assets.length) {
      await putManyChunked("assets", snapshot.assets, {
        chunkSize: heavyChunk,
        maxChunkBytes: maxHeavyBytes,
        yieldMs,
        onProgress: (done, total) => opts?.onStatus?.(`Saving question figures (${done}/${total})…`),
      });
    }
    if (snapshot.media.length) {
      await putManyChunked("media", snapshot.media, {
        chunkSize: heavyChunk,
        maxChunkBytes: maxHeavyBytes,
        yieldMs,
        onProgress: (done, total) => opts?.onStatus?.(`Saving Media Reservoir (${done}/${total})…`),
      });
    }
  }

  await reconcilePdfManifestToLocalDocs(snapshot.pdfManifest);
}

/**
 * Exports local study data as a JSON `Blob` built from ~1 MB string chunks via IndexedDB cursors.
 * Never calls `JSON.stringify()` on a 500 MB snapshot (avoids V8 512 MB max string length & Android OOM).
 */
export async function exportSnapshotToBlob(opts?: {
  includeMedia?: boolean;
  onStatus?: (msg: string) => void;
  /** Optional hook to append preserved remote media items (used when includeMedia is OFF during Drive merge) */
  appendExtraMedia?: (emitItemJson: (json: string) => void) => Promise<void>;
}): Promise<{ blob: Blob; counts: { questions: number; blocks: number; media: number; assets: number } }> {
  const includeMedia = opts?.includeMedia !== false;
  opts?.onStatus?.("Collecting Study Core…");
  const core = await collectCoreSnapshot({ includeMediaFlag: includeMedia });
  const chunks: string[] = [];
  let buf: string[] = [];
  let bufLen = 0;
  const CHUNK_LIMIT = 1024 * 1024;

  const flush = () => {
    if (!buf.length) return;
    chunks.push(buf.join(""));
    buf = [];
    bufLen = 0;
  };
  const push = (s: string) => {
    buf.push(s);
    bufLen += s.length;
    if (bufLen >= CHUNK_LIMIT) flush();
  };
  const pushArray = (key: string, arr: unknown[] | undefined) => {
    push(`"${key}":[`);
    const list = arr ?? [];
    for (let i = 0; i < list.length; i++) {
      if (i > 0) push(",");
      push(JSON.stringify(list[i]));
    }
    push("]");
  };

  push(
    `{"app":${JSON.stringify(BACKUP_APP_ID)},"version":${BACKUP_VERSION},"exportedAt":${core.exportedAt},"includesMedia":${includeMedia || Boolean(opts?.appendExtraMedia) ? "true" : "false"},`,
  );
  pushArray("blocks", core.blocks);
  push(",");
  pushArray("questions", core.questions);
  push(",");
  pushArray("sessions", core.sessions);
  push(",");
  pushArray("sources", core.sources);
  push(",");
  pushArray("cards", core.cards);
  push(",");
  pushArray("reviewLogs", core.reviewLogs);
  push(",");
  pushArray("notes", core.notes);
  push(",");
  pushArray("flashcards", core.flashcards);
  push(",");
  pushArray("pdfHighlights", core.pdfHighlights);
  push(",");
  pushArray("tutorThreads", core.tutorThreads);
  push(",");

  // Stream assets via key batches
  const assetKeys = (await getAllKeys("assets")).sort();
  push(`"assets":[`);
  let assetFirst = true;
  await forEachBatchByKeys(
    "assets",
    assetKeys,
    isLowMemoryDevice() ? 6 : 16,
    (batch, done, total) => {
      for (const item of batch) {
        if (!assetFirst) push(",");
        assetFirst = false;
        push(JSON.stringify(item));
      }
      if (total > 0) opts?.onStatus?.(`Packaging question figures (${done}/${total})…`);
    },
    isLowMemoryDevice() ? 8 : 0,
  );
  push("],");

  // Stream media via key batches
  const mediaKeys = includeMedia ? (await getAllKeys("media")).sort() : [];
  push(`"media":[`);
  let mediaFirst = true;
  if (includeMedia && mediaKeys.length) {
    await forEachBatchByKeys(
      "media",
      mediaKeys,
      isLowMemoryDevice() ? 6 : 16,
      (batch, done, total) => {
        for (const item of batch) {
          if (!mediaFirst) push(",");
          mediaFirst = false;
          push(JSON.stringify(item));
        }
        if (total > 0) opts?.onStatus?.(`Packaging Media Reservoir (${done}/${total})…`);
      },
      isLowMemoryDevice() ? 8 : 0,
    );
  }
  if (opts?.appendExtraMedia) {
    await opts.appendExtraMedia((itemJson) => {
      if (!mediaFirst) push(",");
      mediaFirst = false;
      push(itemJson);
    });
  }
  push("],");

  pushArray("wardEncounters", core.wardEncounters);
  push(",");
  pushArray("ddxSchemas", core.ddxSchemas);
  push(",");
  pushArray("clinicalChains", core.clinicalChains);
  push(",");
  pushArray("pdfManifest", core.pdfManifest);
  push("}");
  flush();

  return {
    blob: new Blob(chunks, { type: "application/json;charset=utf-8" }),
    counts: {
      questions: core.questions.length,
      blocks: core.blocks.length,
      media: mediaKeys.length,
      assets: assetKeys.length,
    },
  };
}

export interface SnapshotImportResult {
  summary: MergeSummary;
  /** The file has Reservoir images, but they were left out because image sync is off */
  skippedMedia: boolean;
  /** False when this device had no room to remember the restore, so a later sync could delete the items again */
  protectedFromSync: boolean;
}

/**
 * Streams a `.json` or `.mqb.json` backup `Blob` (even 500 MB+) into IndexedDB in staggered chunks
 * without calling `file.text()` or `JSON.parse()` on the whole file.
 */
export async function importSnapshotFromBlob(
  file: Blob,
  mode: "merge" | "replace" = "merge",
  opts?: {
    includeMedia?: boolean;
    /** Set when the file is a sync copy whose deletions apply here too; leave out when restoring a backup */
    applyTombstones?: boolean;
    /** The learner has agreed to the large deletion the file asks for */
    allowLargeDeletion?: boolean;
    onStatus?: (msg: string) => void;
    signal?: AbortSignal;
  },
): Promise<SnapshotImportResult> {
  const { streamParseSyncBlob } = await import("./streamJson");
  const includeMedia = opts?.includeMedia !== false;

  // Read the whole file once before writing anything, so a cut-off backup can't leave half its images behind
  opts?.onStatus?.(`Checking backup (${formatBytes(file.size)})…`);
  const checked = await streamParseSyncBlob(file, { signal: opts?.signal, shouldParseStore: () => false });
  if (!checked.app) throw new Error("This backup file is empty.");
  const skippedMedia = !includeMedia && checked.includesMedia === true;
  const lowMem = isLowMemoryDevice();
  const yieldMs = lowMem ? 15 : 2;

  const remoteCore: StudySnapshot = {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    includesMedia: includeMedia,
    blocks: [],
    questions: [],
    sessions: [],
    sources: [],
    cards: [],
    reviewLogs: [],
    notes: [],
    flashcards: [],
    pdfHighlights: [],
    tutorThreads: [],
    assets: [],
    media: [],
    wardEncounters: [],
    ddxSchemas: [],
    clinicalChains: [],
    pdfManifest: [],
  };

  // Pre-scan local asset & media timestamps via cursor (zero dataUrls in RAM!) so merge skips duplicates
  const [localAssetMeta, localMediaMeta] =
    mode === "merge"
      ? await Promise.all([getRecordMetaMap("assets"), includeMedia ? getRecordMetaMap("media") : Promise.resolve(new Map())])
      : [new Map<string, { createdAt: number; bytes: number }>(), new Map<string, { createdAt: number; bytes: number }>()];

  let addedAssets = 0;
  let addedMedia = 0;
  const restoredMediaIds: string[] = [];

  opts?.onStatus?.(`Streaming backup (${formatBytes(file.size)})…`);
  const meta = await streamParseSyncBlob(file, {
    signal: opts?.signal,
    shouldParseStore: (store) => (store === "media" ? includeMedia : true),
    batchTargetBytes: lowMem ? 1024 * 1024 : 2 * 1024 * 1024,
    maxBatchItems: lowMem ? 8 : 32,
    onProgress: (done, total) => {
      if (total > 2 * 1024 * 1024) {
        const pct = Math.min(99, Math.round((done / total) * 100));
        opts?.onStatus?.(`Streaming backup… ${pct}% (${formatBytes(done)} / ${formatBytes(total)})`);
      }
    },
    onBatch: async (store, items) => {
      if (store === "assets") {
        const toWrite: Asset[] = [];
        for (const raw of items as Asset[]) {
          if (!raw?.id) continue;
          const existing = localAssetMeta.get(raw.id);
          if (mode === "replace" || !existing || (raw.createdAt ?? 0) > existing.createdAt) {
            toWrite.push(raw);
            localAssetMeta.set(raw.id, { createdAt: raw.createdAt ?? 0, bytes: raw.dataUrl?.length ?? 0 });
            if (!existing) addedAssets++;
          }
        }
        if (toWrite.length) {
          await putManyChunked("assets", toWrite, { chunkSize: lowMem ? 5 : 12, yieldMs });
        }
        return;
      }
      if (store === "media") {
        if (!includeMedia) return;
        const toWrite: MediaItem[] = [];
        for (const raw of items as MediaItem[]) {
          if (!raw?.id) continue;
          restoredMediaIds.push(raw.id);
          const existing = localMediaMeta.get(raw.id);
          if (mode === "replace" || !existing || (raw.createdAt ?? 0) > existing.createdAt) {
            toWrite.push(raw);
            localMediaMeta.set(raw.id, { createdAt: raw.createdAt ?? 0, bytes: raw.dataUrl?.length ?? 0 });
            if (!existing) addedMedia++;
          }
        }
        if (toWrite.length) {
          await putManyChunked("media", toWrite, { chunkSize: lowMem ? 5 : 12, yieldMs });
        }
        return;
      }
      const target = remoteCore[store] as unknown[];
      if (Array.isArray(target)) {
        for (const it of items) target.push(it);
      }
    },
  });

  if (meta.version) remoteCore.version = meta.version;
  if (meta.exportedAt) remoteCore.exportedAt = meta.exportedAt;

  opts?.onStatus?.("Applying Study Core to local database…");
  const {
    findLargeDeletion,
    LargeDeletionError,
    loadRestoredItems,
    markItemsRestored,
    mediaDueForDeletion,
    restorableIds,
    reviveRestoredItems,
    reviveRestoredMedia,
  } = await import("./deletionSafety");
  // A restore is a decision to have these items back: without this, the next sync would delete them again
  const protectedFromSync = opts?.applyTombstones
    ? true
    : markItemsRestored({ ...restorableIds(remoteCore), media: restoredMediaIds });
  if (mode === "replace") {
    await writeSnapshotToLocalDb(remoteCore, { skipHeavy: true, onStatus: opts?.onStatus });
    return {
      skippedMedia,
      protectedFromSync,
      summary: {
        addedQuestions: remoteCore.questions.length,
        addedBlocks: remoteCore.blocks.length,
        mergedSessions: remoteCore.sessions.length,
        addedCards: remoteCore.cards.length,
        addedNotes: remoteCore.notes.length,
        addedFlashcards: remoteCore.flashcards.length,
        addedHighlights: remoteCore.pdfHighlights?.length ?? 0,
        addedMedia: addedMedia + addedAssets,
      },
    };
  }

  const localCore = await collectCoreSnapshot({ includeMediaFlag: includeMedia });
  const { merged, summary } = mergeStudySnapshots(localCore, remoteCore);
  if (opts?.applyTombstones && meta.tombstones && Object.keys(meta.tombstones).length > 0) {
    const { applyTombstonesToSnapshot, canonicalTombstones } = await import("./fileSync");
    const { deleteMany } = await import("../db/qbankDb");
    const cleanTombs = canonicalTombstones(meta.tombstones);
    const restored = loadRestoredItems();
    const coreRes = applyTombstonesToSnapshot(reviveRestoredItems(merged, cleanTombs, restored), cleanTombs);
    const mediaMeta = await getRecordMetaMap("media");
    if (!opts.allowLargeDeletion) {
      const hold = findLargeDeletion({
        local: localCore,
        deletedIdsByStore: coreRes.deletedIdsByStore,
        localMediaCount: mediaMeta.size,
        deletedMediaIds: mediaDueForDeletion(mediaMeta, cleanTombs, restored),
        tombstones: cleanTombs,
      });
      if (hold) throw new LargeDeletionError(hold);
    }
    await reviveRestoredMedia(
      {
        forEachBatch: (keys, visit) => forEachBatchByKeys("media", keys, 6, (batch) => visit(batch)),
        put: (items) => putManyChunked("media", items as MediaItem[], { chunkSize: 5, yieldMs }),
      },
      mediaMeta,
      cleanTombs,
      restored,
    );
    await writeSnapshotToLocalDb(coreRes.snapshot, { skipHeavy: true, onStatus: opts?.onStatus });
    for (const [store, ids] of Object.entries(coreRes.deletedIdsByStore)) {
      if (ids?.length) await deleteMany(store as StoreName, ids);
    }
    const mediaTombMap = cleanTombs.media ?? {};
    if (Object.keys(mediaTombMap).length > 0) {
      const mediaToDel: string[] = [];
      for (const [id, m] of mediaMeta) {
        const delTs = mediaTombMap[id];
        if (typeof delTs === "number" && delTs > m.createdAt) mediaToDel.push(id);
      }
      if (mediaToDel.length) await deleteMany("media", mediaToDel);
    }
  } else {
    await writeSnapshotToLocalDb(merged, { skipHeavy: true, onStatus: opts?.onStatus });
  }
  return {
    summary: {
      ...summary,
      addedMedia: addedMedia,
    },
    skippedMedia,
    protectedFromSync,
  };
}

export async function importStudySnapshot(
  remote: StudySnapshot,
  mode: "merge" | "replace" = "merge",
): Promise<{ snapshot: StudySnapshot; summary: MergeSummary }> {
  const { markItemsRestored, restorableIds } = await import("./deletionSafety");
  markItemsRestored(restorableIds(remote));
  if (mode === "replace") {
    await writeSnapshotToLocalDb(remote);
    return {
      snapshot: remote,
      summary: {
        addedQuestions: remote.questions.length,
        addedBlocks: remote.blocks.length,
        mergedSessions: remote.sessions.length,
        addedCards: remote.cards.length,
        addedNotes: remote.notes.length,
        addedFlashcards: remote.flashcards.length,
        addedMedia: remote.media.length,
      },
    };
  }
  const local = await collectLocalSnapshot({ includeMedia: true });
  const { merged, summary } = mergeStudySnapshots(local, remote);
  await writeSnapshotToLocalDb(merged);
  return { snapshot: merged, summary };
}

export async function removeLocalPdfKeepMetadata(docId: string): Promise<void> {
  await deletePdfDoc(docId);
}

export interface ResetLocalOptions {
  /** Clear blocks, questions, sessions, FSRS cards, flashcards, notes, tutor threads, and Media Reservoir. */
  studyData: boolean;
  /** Clear stored PDF files and their search indexes. */
  pdfs: boolean;
  /** Clear API keys, provider settings, sync preferences, theme, and Xberg preferences from localStorage. */
  settings: boolean;
}

export interface ResetLocalResult {
  clearedStores: StoreName[];
  clearedSettingsKeys: number;
}

export async function resetLocalAppData(opts: ResetLocalOptions): Promise<ResetLocalResult> {
  const stores: StoreName[] = [];
  if (opts.studyData) stores.push(...STUDY_STORES);
  if (opts.pdfs) stores.push(...PDF_STORES);
  if (opts.studyData) {
    // Before the wipe, so a crash half way can't leave an empty device that still remembers a full one
    const [{ clearAllIdBaselines }, { clearRestoredItems }] = await Promise.all([import("./fileSync"), import("./deletionSafety")]);
    clearAllIdBaselines();
    clearRestoredItems();
  }
  if (stores.length > 0) {
    await clearStores(stores);
  }
  let clearedSettingsKeys = 0;
  if (opts.settings && typeof window !== "undefined") {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith("fa-qbank:")) toRemove.push(k);
      }
      for (const k of toRemove) {
        window.localStorage.removeItem(k);
        clearedSettingsKeys++;
      }
      const sessRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith("fa-qbank:")) sessRemove.push(k);
      }
      for (const k of sessRemove) window.sessionStorage.removeItem(k);
    } catch {
      /* ignore storage errors */
    }
  }
  return { clearedStores: stores, clearedSettingsKeys };
}
