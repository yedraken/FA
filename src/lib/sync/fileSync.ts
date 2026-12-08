// Simple zero-OAuth File / Folder Sync Engine for Medical Question Bank (MQB).
// Links a single `.mqb.json` file (or `mqb-sync.mqb.json` inside a cloud-synced folder like
// OneDrive, Google Drive for Desktop, Dropbox, iCloud, or Syncthing).
// Key properties:
//   - Single read + single 3-way merge + single atomic write per sync round (no N-rewrite thrashing).
//   - Deterministic content checksum skips rewriting when nothing changed.
//   - Tombstone tracking propagates deletions across devices while preserving newer edits.
//   - Automatically folds cloud-generated conflicted copies when syncing a folder.

import { deleteMany, type StoreName } from "../db/qbankDb";
import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  collectLocalSnapshot,
  mergeStudySnapshots,
  parseStudySnapshot,
  writeSnapshotToLocalDb,
  type MergeSummary,
  type StudySnapshot,
} from "./backup";

export const MQB_SYNC_FORMAT = "mqb-sync-v1" as const;
export const DEFAULT_SYNC_FILENAME = "mqb-sync.mqb.json";

const DEVICE_ID_KEY = "fa-qbank:device-id";
const BASELINE_IDS_KEY = "fa-qbank:file-sync-baseline";
const TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // prune deletions older than 180 days

export const TOMBSTONE_STORES = [
  "blocks",
  "questions",
  "notes",
  "flashcards",
  "pdfHighlights",
  "media",
  "sources",
  "wardEncounters",
  "ddxSchemas",
  "clinicalChains",
] as const;

export type TombstoneStore = (typeof TOMBSTONE_STORES)[number];
export type SyncTombstones = Partial<Record<TombstoneStore, Record<string, number>>>;
export type SyncedIdBaseline = Partial<Record<TombstoneStore, string[]>>;

export interface MqbSyncFile {
  app: typeof BACKUP_APP_ID;
  format: typeof MQB_SYNC_FORMAT;
  version: number;
  savedAt: number;
  deviceId: string;
  checksum: string;
  snapshot: StudySnapshot;
  tombstones: SyncTombstones;
}

export interface FileSyncRoundSummary extends MergeSummary {
  deletedLocally: number;
  conflictsFolded: number;
  pulledRemote: boolean;
  pushedFile: boolean;
  skippedUnchanged: boolean;
}

export function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "server";
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const rand =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().slice(0, 12)
        : Math.random().toString(36).slice(2, 12);
    const id = `dev_${rand}`;
    window.localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return "dev_local";
  }
}

/** Fast deterministic 64-bit FNV-1a-style hex checksum (stable across platforms, zero async crypto needed). */
export function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function stableSortById<T extends { id?: string; blockId?: string; questionId?: string }>(arr: T[] | undefined): T[] {
  if (!arr?.length) return [];
  return [...arr].sort((a, b) => {
    const ka = a.id ?? a.blockId ?? a.questionId ?? "";
    const kb = b.id ?? b.blockId ?? b.questionId ?? "";
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

function canonicalTombstones(tombstones: SyncTombstones): SyncTombstones {
  const out: SyncTombstones = {};
  for (const store of TOMBSTONE_STORES) {
    const rec = tombstones[store];
    if (!rec) continue;
    const entries = Object.entries(rec)
      .filter(([, ts]) => typeof ts === "number" && Number.isFinite(ts))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (entries.length) out[store] = Object.fromEntries(entries);
  }
  return out;
}

/** Computes a stable content checksum ignoring volatile `exportedAt`/`savedAt` timestamps. */
export function computeSyncChecksum(snapshot: StudySnapshot, tombstones: SyncTombstones = {}): string {
  const canonical = {
    blocks: stableSortById(snapshot.blocks),
    questions: stableSortById(snapshot.questions),
    sessions: stableSortById(snapshot.sessions),
    sources: stableSortById(snapshot.sources),
    cards: stableSortById(snapshot.cards),
    reviewLogs: stableSortById(snapshot.reviewLogs),
    notes: stableSortById(snapshot.notes),
    flashcards: stableSortById(snapshot.flashcards),
    pdfHighlights: stableSortById(snapshot.pdfHighlights),
    tutorThreads: stableSortById(snapshot.tutorThreads),
    assets: stableSortById(snapshot.assets),
    media: stableSortById(snapshot.media),
    wardEncounters: stableSortById(snapshot.wardEncounters),
    ddxSchemas: stableSortById(snapshot.ddxSchemas),
    clinicalChains: stableSortById(snapshot.clinicalChains),
    pdfManifest: stableSortById(snapshot.pdfManifest),
    tombstones: canonicalTombstones(tombstones),
  };
  return hashString(JSON.stringify(canonical));
}

export function buildSyncEnvelope(
  snapshot: StudySnapshot,
  tombstones: SyncTombstones = {},
  opts?: { deviceId?: string; savedAt?: number },
): MqbSyncFile {
  const cleanTombs = canonicalTombstones(tombstones);
  const savedAt = opts?.savedAt ?? Date.now();
  return {
    app: BACKUP_APP_ID,
    format: MQB_SYNC_FORMAT,
    version: BACKUP_VERSION,
    savedAt,
    deviceId: opts?.deviceId ?? getOrCreateDeviceId(),
    checksum: computeSyncChecksum(snapshot, cleanTombs),
    snapshot: { ...snapshot, exportedAt: savedAt },
    tombstones: cleanTombs,
  };
}

/** Parses either an `mqb-sync-v1` envelope OR a plain MQB offline backup `.json` (`StudySnapshot`). */
export function parseSyncFileText(text: string): MqbSyncFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Sync file is not valid JSON.");
  }
  if (!raw || typeof raw !== "object") {
    throw new Error("Sync file is empty or malformed.");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format === MQB_SYNC_FORMAT && obj.snapshot) {
    const snapshot = parseStudySnapshot(obj.snapshot);
    const rawTombs = (obj.tombstones && typeof obj.tombstones === "object" ? obj.tombstones : {}) as SyncTombstones;
    const tombstones = canonicalTombstones(rawTombs);
    const savedAt = typeof obj.savedAt === "number" ? obj.savedAt : snapshot.exportedAt;
    const checksum =
      typeof obj.checksum === "string" && obj.checksum.length >= 8
        ? obj.checksum
        : computeSyncChecksum(snapshot, tombstones);
    return {
      app: BACKUP_APP_ID,
      format: MQB_SYNC_FORMAT,
      version: typeof obj.version === "number" ? obj.version : BACKUP_VERSION,
      savedAt,
      deviceId: typeof obj.deviceId === "string" ? obj.deviceId : "unknown",
      checksum,
      snapshot,
      tombstones,
    };
  }
  // Fallback: plain MQB StudySnapshot (.json backup)
  const snapshot = parseStudySnapshot(obj);
  return buildSyncEnvelope(snapshot, {}, { savedAt: snapshot.exportedAt, deviceId: "legacy_backup" });
}

export function extractIdBaseline(snapshot: StudySnapshot): SyncedIdBaseline {
  const out: SyncedIdBaseline = {};
  for (const store of TOMBSTONE_STORES) {
    const items = (snapshot[store] ?? []) as { id: string }[];
    out[store] = items.map((x) => x.id);
  }
  return out;
}

export function loadIdBaseline(targetKey: string): SyncedIdBaseline | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${BASELINE_IDS_KEY}:${targetKey}`);
    if (!raw) return null;
    return JSON.parse(raw) as SyncedIdBaseline;
  } catch {
    return null;
  }
}

export function saveIdBaseline(targetKey: string, baseline: SyncedIdBaseline): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${BASELINE_IDS_KEY}:${targetKey}`, JSON.stringify(baseline));
  } catch {
    /* ignore quota */
  }
}

export function clearIdBaseline(targetKey: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(`${BASELINE_IDS_KEY}:${targetKey}`);
  } catch {
    /* ignore */
  }
}

/** Detects items that were present in our previous sync baseline but have since been deleted locally. */
export function detectLocalDeletions(
  local: StudySnapshot,
  baseline: SyncedIdBaseline | null,
  now = Date.now(),
): SyncTombstones {
  if (!baseline) return {};
  const tombs: SyncTombstones = {};
  for (const store of TOMBSTONE_STORES) {
    const prevIds = baseline[store];
    if (!prevIds?.length) continue;
    const currentSet = new Set(((local[store] ?? []) as { id: string }[]).map((x) => x.id));
    for (const id of prevIds) {
      if (!currentSet.has(id)) {
        if (!tombs[store]) tombs[store] = {};
        tombs[store]![id] = now;
      }
    }
  }
  return tombs;
}

export function mergeTombstones(list: SyncTombstones[], now = Date.now()): SyncTombstones {
  const merged: SyncTombstones = {};
  const cutoff = now - TOMBSTONE_TTL_MS;
  for (const t of list) {
    for (const store of TOMBSTONE_STORES) {
      const rec = t[store];
      if (!rec) continue;
      for (const [id, ts] of Object.entries(rec)) {
        if (typeof ts !== "number" || !Number.isFinite(ts) || ts < cutoff) continue;
        if (!merged[store]) merged[store] = {};
        if (!merged[store]![id] || ts > merged[store]![id]) {
          merged[store]![id] = ts;
        }
      }
    }
  }
  return canonicalTombstones(merged);
}

function entityTimestamp(item: unknown): number {
  if (!item || typeof item !== "object") return 0;
  const o = item as { updatedAt?: number; createdAt?: number };
  if (typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt)) return o.updatedAt;
  if (typeof o.createdAt === "number" && Number.isFinite(o.createdAt)) return o.createdAt;
  return 0;
}

/**
 * Applies tombstones to a merged snapshot: deletes an entity only if its tombstone timestamp
 * is strictly newer than the entity's updatedAt/createdAt (so newer edits on another device survive).
 */
export function applyTombstonesToSnapshot(
  snapshot: StudySnapshot,
  tombstones: SyncTombstones,
): {
  snapshot: StudySnapshot;
  deletedIdsByStore: Partial<Record<TombstoneStore, string[]>>;
  totalDeleted: number;
} {
  const next: StudySnapshot = { ...snapshot };
  const deletedIdsByStore: Partial<Record<TombstoneStore, string[]>> = {};
  let totalDeleted = 0;

  for (const store of TOMBSTONE_STORES) {
    const rec = tombstones[store];
    const items = (snapshot[store] ?? []) as { id: string }[];
    if (!rec || !items.length) continue;
    const kept: typeof items = [];
    const removed: string[] = [];
    for (const item of items) {
      const deletedAt = rec[item.id];
      if (typeof deletedAt === "number" && deletedAt > entityTimestamp(item)) {
        removed.push(item.id);
      } else {
        kept.push(item);
      }
    }
    if (removed.length) {
      (next as unknown as Record<string, unknown>)[store] = kept;
      deletedIdsByStore[store] = removed;
      totalDeleted += removed.length;
    }
  }

  return { snapshot: next, deletedIdsByStore, totalDeleted };
}

/**
 * Pure 1-round merge: folds local state + primary remote file + any conflicted copies + tombstones
 * into a single unified envelope. Never performs I/O so it is 100% deterministic & unit-testable.
 */
export function computeFileSyncMerge(input: {
  local: StudySnapshot;
  remote: MqbSyncFile | null;
  conflicts?: MqbSyncFile[];
  baseline: SyncedIdBaseline | null;
  includeMedia: boolean;
  now?: number;
  deviceId?: string;
}): {
  mergedForLocal: StudySnapshot;
  envelopeToWrite: MqbSyncFile;
  deletedIdsByStore: Partial<Record<TombstoneStore, string[]>>;
  needsLocalWrite: boolean;
  needsFileWrite: boolean;
  summary: FileSyncRoundSummary;
} {
  const now = input.now ?? Date.now();
  const conflicts = input.conflicts ?? [];

  // Detect local deletions vs previous sync baseline
  const localTombs = detectLocalDeletions(input.local, input.baseline, now);
  const allTombs = mergeTombstones(
    [localTombs, input.remote?.tombstones ?? {}, ...conflicts.map((c) => c.tombstones)],
    now,
  );

  // Merge remote + any conflicted copies into a single combined remote snapshot
  let combinedRemote: StudySnapshot | null = input.remote ? input.remote.snapshot : null;
  for (const c of conflicts) {
    combinedRemote = combinedRemote ? mergeStudySnapshots(combinedRemote, c.snapshot).merged : c.snapshot;
  }

  let mergedForLocal = input.local;
  let mergedForFile = input.local;
  let mergeSummary: MergeSummary = {
    addedQuestions: 0,
    addedBlocks: 0,
    mergedSessions: 0,
    addedCards: 0,
    addedNotes: 0,
    addedFlashcards: 0,
    addedMedia: 0,
  };

  if (combinedRemote) {
    const remoteForLocal = input.includeMedia ? combinedRemote : { ...combinedRemote, media: [] };
    const localMergeRes = mergeStudySnapshots(input.local, remoteForLocal);
    mergedForLocal = localMergeRes.merged;
    mergeSummary = localMergeRes.summary;

    // Preserve remote Media Reservoir inside the sync file even if a low-storage phone skips media locally
    mergedForFile = input.includeMedia ? localMergeRes.merged : mergeStudySnapshots(input.local, combinedRemote).merged;
  }

  // Apply tombstones cleanly
  const localAfterTombs = applyTombstonesToSnapshot(mergedForLocal, allTombs);
  const fileAfterTombs = applyTombstonesToSnapshot(mergedForFile, allTombs);

  const localBeforeChecksum = computeSyncChecksum(input.local, {});
  const localAfterChecksum = computeSyncChecksum(localAfterTombs.snapshot, {});
  const needsLocalWrite = localAfterChecksum !== localBeforeChecksum || localAfterTombs.totalDeleted > 0;

  const envelopeToWrite = buildSyncEnvelope(fileAfterTombs.snapshot, allTombs, {
    savedAt: now,
    deviceId: input.deviceId,
  });

  // Skip rewriting the file if its content checksum already matches remote AND there were no conflicts to clean up
  const fileUnchanged = !!input.remote && input.remote.checksum === envelopeToWrite.checksum && conflicts.length === 0;
  const needsFileWrite = !fileUnchanged;

  return {
    mergedForLocal: localAfterTombs.snapshot,
    envelopeToWrite,
    deletedIdsByStore: localAfterTombs.deletedIdsByStore,
    needsLocalWrite,
    needsFileWrite,
    summary: {
      ...mergeSummary,
      deletedLocally: localAfterTombs.totalDeleted,
      conflictsFolded: conflicts.length,
      pulledRemote: needsLocalWrite,
      pushedFile: needsFileWrite,
      skippedUnchanged: !needsLocalWrite && !needsFileWrite,
    },
  };
}

/** Applies merged snapshot & tombstone deletions to local IndexedDB in parallel batches. */
export async function applyFileSyncResultToLocalDb(
  mergedForLocal: StudySnapshot,
  deletedIdsByStore: Partial<Record<TombstoneStore, string[]>>,
): Promise<void> {
  await writeSnapshotToLocalDb(mergedForLocal);
  const deleteTasks: Promise<void>[] = [];
  for (const [store, ids] of Object.entries(deletedIdsByStore)) {
    if (ids?.length) {
      deleteTasks.push(deleteMany(store as StoreName, ids));
    }
  }
  if (deleteTasks.length) await Promise.all(deleteTasks);
}

/** Collects local IndexedDB snapshot cleanly for a file sync round. */
export async function collectForFileSync(includeMedia: boolean): Promise<StudySnapshot> {
  return collectLocalSnapshot({ includeMedia });
}

export function formatFileSyncSummary(s: FileSyncRoundSummary): string {
  if (s.skippedUnchanged) return "Already up to date";
  const parts: string[] = [];
  if (s.addedQuestions) parts.push(`+${s.addedQuestions} Q(s)`);
  if (s.addedBlocks) parts.push(`+${s.addedBlocks} block(s)`);
  if (s.mergedSessions) parts.push(`${s.mergedSessions} session(s)`);
  if (s.addedFlashcards) parts.push(`+${s.addedFlashcards} flashcard(s)`);
  if (s.addedNotes) parts.push(`+${s.addedNotes} note(s)`);
  if (s.addedHighlights) parts.push(`+${s.addedHighlights} highlight(s)`);
  if (s.addedMedia) parts.push(`+${s.addedMedia} figure(s)`);
  if (s.deletedLocally) parts.push(`-${s.deletedLocally} deleted`);
  if (s.conflictsFolded) parts.push(`${s.conflictsFolded} conflict copy folded`);
  if (!parts.length) return s.pushedFile ? "Saved local changes to sync file" : "Up to date";
  return parts.join(" · ");
}
