// Simple zero-OAuth File / Folder Sync Engine for Medical Question Bank (MQB).
// Links a single `.mqb.json` file (or `mqb-sync.mqb.json` inside a cloud-synced folder like
// OneDrive, Google Drive for Desktop, Dropbox, iCloud, or Syncthing).
// Key properties:
//   - Single read + single 3-way merge + single atomic write per sync round (no N-rewrite thrashing).
//   - Deterministic content checksum skips rewriting when nothing changed.
//   - Tombstone tracking propagates deletions across devices while preserving newer edits.
//   - Automatically folds cloud-generated conflicted copies when syncing a folder.

import { deleteMany, type StoreName } from "../db/qbankDb";
import { findLargeDeletion, LargeDeletionError, reviveRestoredItems, trustedBaselineDeletions } from "./deletionSafety";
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
  /** True when the user paused progressive Stage 2 media sync mid-way (Stage 1 Study Core & finished batches are safely saved). */
  paused?: boolean;
  /** Number of heavy figure/media batches remaining when paused. */
  remainingMediaBatches?: number;
}

export type SyncProgressStage = "checking" | "core" | "assets" | "media" | "writing" | "done";

export interface SyncProgress {
  stage: SyncProgressStage;
  label: string;
  percent?: number;
  doneBatches?: number;
  totalBatches?: number;
  doneBytes?: number;
  totalBytes?: number;
  canPause?: boolean;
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

/**
 * Streaming 64-bit FNV-1a-style hex hasher that produces the EXACT same digest as `hashString()`
 * without ever concatenating a 500 MB string in memory.
 */
export class IncrementalHasher {
  private h1 = 0x811c9dc5;
  private h2 = 0x01000193;
  private pos = 0;

  update(input: string): this {
    let h1 = this.h1;
    let h2 = this.h2;
    let pos = this.pos;
    for (let i = 0; i < input.length; i++) {
      const c = input.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c ^ (pos & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
      pos++;
    }
    this.h1 = h1;
    this.h2 = h2;
    this.pos = pos;
    return this;
  }

  digest(): string {
    return `${(this.h1 >>> 0).toString(16).padStart(8, "0")}${(this.h2 >>> 0).toString(16).padStart(8, "0")}`;
  }
}

/** Fast deterministic 64-bit FNV-1a-style hex checksum (stable across platforms, zero async crypto needed). */
export function hashString(input: string): string {
  return new IncrementalHasher().update(input).digest();
}

function stableSortById<T extends { id?: string; blockId?: string; questionId?: string }>(arr: T[] | undefined): T[] {
  if (!arr?.length) return [];
  return [...arr].sort((a, b) => {
    const ka = a.id ?? a.blockId ?? a.questionId ?? "";
    const kb = b.id ?? b.blockId ?? b.questionId ?? "";
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

export function canonicalTombstones(tombstones: SyncTombstones): SyncTombstones {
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

function hashCanonicalArray(
  hasher: IncrementalHasher,
  key: string,
  items: { id?: string; blockId?: string; questionId?: string }[] | undefined,
  leadingComma: boolean,
): void {
  if (leadingComma) hasher.update(",");
  hasher.update(`"${key}":[`);
  const sorted = stableSortById(items);
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0) hasher.update(",");
    hasher.update(JSON.stringify(sorted[i]));
  }
  hasher.update("]");
}

/**
 * Computes a stable content checksum ignoring volatile `exportedAt`/`savedAt` timestamps.
 * Uses IncrementalHasher item-by-item so 500 MB+ snapshots never allocate a single giant JSON string.
 */
export function computeSyncChecksum(snapshot: StudySnapshot, tombstones: SyncTombstones = {}): string {
  const h = new IncrementalHasher();
  h.update("{");
  hashCanonicalArray(h, "blocks", snapshot.blocks, false);
  hashCanonicalArray(h, "questions", snapshot.questions, true);
  hashCanonicalArray(h, "sessions", snapshot.sessions, true);
  hashCanonicalArray(h, "sources", snapshot.sources, true);
  hashCanonicalArray(h, "cards", snapshot.cards, true);
  hashCanonicalArray(h, "reviewLogs", snapshot.reviewLogs, true);
  hashCanonicalArray(h, "notes", snapshot.notes, true);
  hashCanonicalArray(h, "flashcards", snapshot.flashcards, true);
  hashCanonicalArray(h, "pdfHighlights", snapshot.pdfHighlights, true);
  hashCanonicalArray(h, "tutorThreads", snapshot.tutorThreads, true);
  hashCanonicalArray(h, "assets", snapshot.assets, true);
  hashCanonicalArray(h, "media", snapshot.media, true);
  hashCanonicalArray(h, "wardEncounters", snapshot.wardEncounters, true);
  hashCanonicalArray(h, "ddxSchemas", snapshot.ddxSchemas, true);
  hashCanonicalArray(h, "clinicalChains", snapshot.clinicalChains, true);
  hashCanonicalArray(h, "pdfManifest", snapshot.pdfManifest, true);
  h.update(',"tombstones":');
  h.update(JSON.stringify(canonicalTombstones(tombstones)));
  h.update("}");
  return h.digest();
}

/**
 * Async streaming checksum that matches `computeSyncChecksum()` bit-for-bit without requiring
 * all `assets` or `media` records in RAM simultaneously (streams them in ID-sorted order).
 */
export async function computeStreamingSyncChecksum(input: {
  core: Omit<StudySnapshot, "assets" | "media">;
  streamSortedAssets: (onItemJson: (json: string) => void) => Promise<void>;
  streamSortedMedia: (onItemJson: (json: string) => void) => Promise<void>;
  tombstones?: SyncTombstones;
}): Promise<string> {
  const h = new IncrementalHasher();
  const c = input.core;
  h.update("{");
  hashCanonicalArray(h, "blocks", c.blocks, false);
  hashCanonicalArray(h, "questions", c.questions, true);
  hashCanonicalArray(h, "sessions", c.sessions, true);
  hashCanonicalArray(h, "sources", c.sources, true);
  hashCanonicalArray(h, "cards", c.cards, true);
  hashCanonicalArray(h, "reviewLogs", c.reviewLogs, true);
  hashCanonicalArray(h, "notes", c.notes, true);
  hashCanonicalArray(h, "flashcards", c.flashcards, true);
  hashCanonicalArray(h, "pdfHighlights", c.pdfHighlights, true);
  hashCanonicalArray(h, "tutorThreads", c.tutorThreads, true);

  h.update(',"assets":[');
  let firstAsset = true;
  await input.streamSortedAssets((itemJson) => {
    if (!firstAsset) h.update(",");
    firstAsset = false;
    h.update(itemJson);
  });
  h.update("]");

  h.update(',"media":[');
  let firstMedia = true;
  await input.streamSortedMedia((itemJson) => {
    if (!firstMedia) h.update(",");
    firstMedia = false;
    h.update(itemJson);
  });
  h.update("]");

  hashCanonicalArray(h, "wardEncounters", c.wardEncounters, true);
  hashCanonicalArray(h, "ddxSchemas", c.ddxSchemas, true);
  hashCanonicalArray(h, "clinicalChains", c.clinicalChains, true);
  hashCanonicalArray(h, "pdfManifest", c.pdfManifest, true);
  h.update(',"tombstones":');
  h.update(JSON.stringify(canonicalTombstones(input.tombstones ?? {})));
  h.update("}");
  return h.digest();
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

/**
 * Forgets what every linked target held last time. Needed whenever local data is wiped rather than deleted item by
 * item: with an old baseline left behind, the next round would read the empty device as "delete everything".
 */
export function clearAllIdBaselines(): void {
  if (typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && (k === BASELINE_IDS_KEY || k.startsWith(`${BASELINE_IDS_KEY}:`))) keys.push(k);
    }
    for (const k of keys) window.localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

/** Detects items that were present in our previous sync baseline but have since been deleted locally. */
export function detectLocalDeletions(
  local: StudySnapshot,
  baseline: SyncedIdBaseline | null,
  now = Date.now(),
  opts?: { includeMedia?: boolean },
): SyncTombstones {
  if (!baseline) return {};
  const includeMedia = opts?.includeMedia ?? local.includesMedia !== false;
  const tombs: SyncTombstones = {};
  for (const store of TOMBSTONE_STORES) {
    if (store === "media" && !includeMedia) continue;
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

/** Lightweight deletion detector using pre-scanned ID sets (avoids loading heavy media dataUrls). */
export function detectLocalDeletionsFromIdSets(
  currentIdsByStore: Partial<Record<TombstoneStore, Set<string>>>,
  baseline: SyncedIdBaseline | null,
  now = Date.now(),
  opts?: { includeMedia?: boolean },
): SyncTombstones {
  if (!baseline) return {};
  const includeMedia = opts?.includeMedia !== false;
  const tombs: SyncTombstones = {};
  for (const store of TOMBSTONE_STORES) {
    if (store === "media" && !includeMedia) continue;
    const prevIds = baseline[store];
    const currentSet = currentIdsByStore[store];
    if (!prevIds?.length || !currentSet) continue;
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
  explicitDeletions?: SyncTombstones;
  /** Items put back from a backup, and when */
  restoredItems?: SyncTombstones;
  /** The learner has agreed to this round's large deletion */
  allowLargeDeletion?: boolean;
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

  // Detect local deletions vs previous sync baseline (never tombstone unpulled media when includeMedia is OFF!)
  // plus explicit user deletions (which DO propagate even without a prior baseline or in lite mode).
  const baselineTombs = trustedBaselineDeletions(
    detectLocalDeletions(input.local, input.baseline, now, { includeMedia: input.includeMedia }),
    input.explicitDeletions ?? {},
    (store) => (input.local[store] ?? []).length,
  );
  const localTombs = mergeTombstones([baselineTombs, input.explicitDeletions ?? {}], now);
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

  if (input.restoredItems) {
    mergedForLocal = reviveRestoredItems(mergedForLocal, allTombs, input.restoredItems);
    mergedForFile = reviveRestoredItems(mergedForFile, allTombs, input.restoredItems);
  }

  // Apply tombstones cleanly
  const localAfterTombs = applyTombstonesToSnapshot(mergedForLocal, allTombs);
  const fileAfterTombs = applyTombstonesToSnapshot(mergedForFile, allTombs);
  if (!input.allowLargeDeletion) {
    const hold = findLargeDeletion({
      local: input.local,
      deletedIdsByStore: localAfterTombs.deletedIdsByStore,
      tombstones: allTombs,
    });
    if (hold) throw new LargeDeletionError(hold);
  }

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
  if (s.skippedUnchanged && !s.paused) return "Already up to date";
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
  if (s.paused) {
    const left = s.remainingMediaBatches ? ` (${s.remainingMediaBatches} media batch${s.remainingMediaBatches === 1 ? "" : "es"} left)` : "";
    parts.push(`Study Core synced · media paused${left}`);
  }
  if (!parts.length) return s.pushedFile ? "Saved local changes to sync file" : "Up to date";
  return parts.join(" · ");
}
