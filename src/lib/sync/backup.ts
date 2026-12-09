// Local backup, storage accounting, sync preferences, and deterministic bidirectional merge
// for USMLE Studio. Keeps bulky PDF blobs separate from lightweight study data so low-storage
// mobile devices can sync all questions, progress, notes, flashcards, and figures without PDFs.

import { clearStores, deletePdfDoc, getAll, listPdfDocs, PDF_STORES, putMany, putOne, STUDY_STORES, type StoreName } from "../db/qbankDb";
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
  mode: "file" | "folder";
  /** Full filesystem path on Electron desktop, or persistent SAF URI on native Android */
  targetPath?: string;
  /** Human-readable file or folder name shown in UI */
  targetName?: string;
  /** Whether background auto-sync is enabled */
  autoSync: boolean;
  /** Desktop stat-poll interval in seconds (0 = manual / focus only; Android always avoids aggressive polling) */
  pollSeconds: 0 | 15 | 30 | 60;
  /** Auto-sync when app window/tab regains focus */
  syncOnFocus: boolean;
  lastSyncAt?: number;
  lastSavedAt?: number;
  lastChecksum?: string;
  lastMtimeMs?: number;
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
            targetPath: typeof rawFs.targetPath === "string" ? rawFs.targetPath : undefined,
            targetName: typeof rawFs.targetName === "string" ? rawFs.targetName : undefined,
            autoSync: rawFs.autoSync === true,
            pollSeconds: poll === 0 || poll === 15 || poll === 30 || poll === 60 ? poll : 30,
            syncOnFocus: rawFs.syncOnFocus !== false,
            lastSyncAt: typeof rawFs.lastSyncAt === "number" ? rawFs.lastSyncAt : undefined,
            lastSavedAt: typeof rawFs.lastSavedAt === "number" ? rawFs.lastSavedAt : undefined,
            lastChecksum: typeof rawFs.lastChecksum === "string" ? rawFs.lastChecksum : undefined,
            lastMtimeMs: typeof rawFs.lastMtimeMs === "number" ? rawFs.lastMtimeMs : undefined,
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
  if (b.submitted && !a.submitted) return { ...b, flagged: a.flagged || b.flagged };
  if (a.submitted && !b.submitted) return { ...a, flagged: a.flagged || b.flagged };
  if (b.selected && !a.selected) return { ...b, flagged: a.flagged || b.flagged };
  return b.timeSpentMs > a.timeSpentMs ? { ...b, flagged: a.flagged || b.flagged } : { ...a, flagged: a.flagged || b.flagged };
}

function mergeSession(local: Session, remote: Session): Session {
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
  if (!itemChanged && !remoteNewer && local.status === (completed ? "completed" : "in_progress")) {
    return local;
  }
  return {
    ...(remoteNewer ? remote : local),
    status: completed ? "completed" : "in_progress",
    ...(completedAt ? { completedAt } : {}),
    items,
  };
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
    updatedAt: Math.max(ta, tb),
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

export async function collectLocalSnapshot(opts?: { includeMedia?: boolean }): Promise<StudySnapshot> {
  const includeMedia = opts?.includeMedia !== false;
  const [blocks, questions, sessions, sources, cards, reviewLogs, notes, flashcards, pdfHighlights, tutorThreads, assets, media, pdfDocs, wardEncounters, ddxSchemas, clinicalChains] =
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
      getAll("assets"),
      includeMedia ? getAll("media") : Promise.resolve([] as MediaItem[]),
      listPdfDocs(),
      getAll("wardEncounters"),
      getAll("ddxSchemas"),
      getAll("clinicalChains"),
    ]);

  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    includesMedia: includeMedia,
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
    assets,
    media,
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
    })),
  };
}

export async function measureLocalStorage(): Promise<StorageBreakdown> {
  const snap = await collectLocalSnapshot({ includeMedia: true });
  const mediaBytes = snap.media.reduce((s, m) => s + (m.dataUrl?.length ?? 0), 0) + snap.assets.reduce((s, a) => s + (a.dataUrl?.length ?? 0), 0);
  const coreOnly = { ...snap, media: [], assets: [] };
  const coreBytes = new TextEncoder().encode(JSON.stringify(coreOnly)).length;
  const pdfBytes = snap.pdfManifest.reduce((s, p) => s + (p.size || 0), 0);
  return {
    coreBytes,
    mediaBytes,
    pdfBytes,
    counts: {
      blocks: snap.blocks.length,
      questions: snap.questions.length,
      sessions: snap.sessions.length,
      cards: snap.cards.length,
      notes: snap.notes.length,
      flashcards: snap.flashcards.length,
      media: snap.media.length,
      pdfs: snap.pdfManifest.length,
    },
  };
}

export async function writeSnapshotToLocalDb(snapshot: StudySnapshot): Promise<void> {
  await Promise.all([
    putMany("blocks", snapshot.blocks),
    putMany("questions", snapshot.questions),
    putMany("sessions", snapshot.sessions),
    putMany("sources", snapshot.sources),
    putMany("cards", snapshot.cards),
    putMany("reviewLogs", snapshot.reviewLogs),
    putMany("notes", snapshot.notes),
    putMany("flashcards", snapshot.flashcards),
    putMany("pdfHighlights", snapshot.pdfHighlights ?? []),
    putMany("tutorThreads", snapshot.tutorThreads),
    putMany("assets", snapshot.assets),
    putMany("media", snapshot.media),
    putMany("wardEncounters", snapshot.wardEncounters ?? []),
    putMany("ddxSchemas", snapshot.ddxSchemas ?? []),
    putMany("clinicalChains", snapshot.clinicalChains ?? []),
  ]);

  // Cache synced PDF manifest so future local imports of the same PDF reuse its canonical docId & metadata
  if (snapshot.pdfManifest?.length) {
    saveSyncedPdfManifestCache(snapshot.pdfManifest);
    // Also reconcile metadata (name, pageOffset, outline, lastPage, category) onto any already-present local PDFs
    try {
      const localDocs = await getAll("pdfDocs");
      for (const localDoc of localDocs) {
        const remoteMeta = snapshot.pdfManifest.find(
          (m) =>
            m.id === localDoc.id ||
            (m.fingerprint && localDoc.fingerprint && m.fingerprint === localDoc.fingerprint) ||
            (m.size === localDoc.size && m.pageCount === localDoc.pageCount),
        );
        if (!remoteMeta) continue;
        const localTs = localDoc.updatedAt ?? localDoc.addedAt;
        const remoteTs = remoteMeta.updatedAt ?? remoteMeta.addedAt;
        const needsMetaSync =
          remoteTs > localTs ||
          (!localDoc.outline?.length && !!remoteMeta.outline?.length) ||
          (!localDoc.lastPage && !!remoteMeta.lastPage);
        if (!needsMetaSync) continue;
        await putOne("pdfDocs", {
          ...localDoc,
          name: remoteTs > localTs && remoteMeta.name ? remoteMeta.name : localDoc.name,
          pageOffset: remoteTs > localTs ? remoteMeta.pageOffset : localDoc.pageOffset,
          category: remoteTs > localTs ? (remoteMeta.category ?? localDoc.category) : localDoc.category,
          lastPage: remoteTs > localTs ? (remoteMeta.lastPage ?? localDoc.lastPage) : (localDoc.lastPage ?? remoteMeta.lastPage),
          outline: remoteTs > localTs && remoteMeta.outline?.length ? remoteMeta.outline : (localDoc.outline?.length ? localDoc.outline : remoteMeta.outline),
          outlineVersion: remoteTs > localTs && remoteMeta.outline?.length ? remoteMeta.outlineVersion : (localDoc.outline?.length ? localDoc.outlineVersion : remoteMeta.outlineVersion),
          fingerprint: localDoc.fingerprint ?? remoteMeta.fingerprint,
          updatedAt: Math.max(localTs, remoteTs),
        });
      }
    } catch {
      /* non-fatal if pdfDocs isn't available in test mocks */
    }
  }
}

export async function importStudySnapshot(
  remote: StudySnapshot,
  mode: "merge" | "replace" = "merge",
): Promise<{ snapshot: StudySnapshot; summary: MergeSummary }> {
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
