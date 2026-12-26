// 3-Stage Progressive & Staggered Streaming Sync Engine for 500 MB+ study databases.
// Designed so Android WebView, desktop Electron, and mobile browsers NEVER load a full
// 500 MB `.mqb.json` string or all base64 image blobs into RAM at once.
//
// Stages:
//   Stage 1: Lightweight Study Core (blocks, questions, sessions, cards, notes, flashcards,
//            highlights, Ward cases, PDF manifest, tombstones) -> merged & saved first.
//   Stage 2: Heavy Figures (`assets`) & Media Reservoir (`media`) -> pulled in small ~1.2 MB
//            staggered batches, skipping images already on device, with Pause/Resume support.
//   Stage 3: Streaming Atomic Push -> skipped completely on pull-only syncs; when local edits
//            exist, streams JSON in ~1 MB chunks (and copies preserved remote media disk-to-disk
//            in Java when `includeMedia` is OFF on low-storage Android phones).

import {
  deleteMany,
  forEachBatchByKeys,
  getAllKeys,
  getRecordMetaMap,
  putManyChunked,
  type StoreName,
} from "../db/qbankDb";
import type { Asset, MediaItem } from "../types";
import { isLowMemoryDevice } from "../util/device";
import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  collectCoreSnapshot,
  formatBytes,
  mergeStudySnapshots,
  reconcilePdfManifestToLocalDocs,
  writeSnapshotToLocalDb,
  type MergeSummary,
  type StudySnapshot,
} from "./backup";
import {
  applyTombstonesToSnapshot,
  canonicalTombstones,
  computeStreamingSyncChecksum,
  computeSyncChecksum,
  detectLocalDeletionsFromIdSets,
  extractIdBaseline,
  getOrCreateDeviceId,
  IncrementalHasher,
  mergeTombstones,
  TOMBSTONE_STORES,
  type FileSyncRoundSummary,
  type SyncedIdBaseline,
  type SyncProgress,
  type SyncTombstones,
  type TombstoneStore,
} from "./fileSync";
import {
  findLargeDeletion,
  LargeDeletionError,
  mediaDueForDeletion,
  reviveRestoredItems,
  reviveRestoredMedia,
  trustedBaselineDeletions,
} from "./deletionSafety";
import {
  streamParseSyncChunks,
  streamSerializeSyncEnvelope,
  type SnapshotArrayKey,
} from "./streamJson";
import { yieldToEventLoop } from "../util/yield";

export interface AndroidStreamIndexEntry {
  id: string;
  createdAt: number;
  batch: number;
}

export interface AndroidReadSessionInfo {
  exists: boolean;
  empty?: boolean;
  sessionId?: string;
  size?: number;
  mtimeMs?: number;
  app?: string;
  format?: string;
  version?: number;
  savedAt?: number;
  exportedAt?: number;
  deviceId?: string;
  checksum?: string;
  includesMedia?: boolean;
  tombstones?: SyncTombstones;
  batches?: Partial<Record<SnapshotArrayKey, number>>;
  counts?: Partial<Record<SnapshotArrayKey, number>>;
  assetIndex?: AndroidStreamIndexEntry[];
  mediaIndex?: AndroidStreamIndexEntry[];
}

export interface AndroidStreamingPlugin {
  statSyncFile?: (opts: { uri: string }) => Promise<{ exists: boolean; name?: string; size: number; mtimeMs: number }>;
  openReadSession: (opts: { uri: string; batchTargetBytes?: number }) => Promise<AndroidReadSessionInfo>;
  readSessionBatch: (opts: { sessionId: string; store: SnapshotArrayKey; batchIndex: number }) => Promise<{ json: string }>;
  closeReadSession: (opts: { sessionId: string }) => Promise<void>;
  beginWriteSession: () => Promise<{ sessionId: string }>;
  writeSessionChunk: (opts: { sessionId: string; chunk: string }) => Promise<{ bytesWritten: number }>;
  appendReadSessionStoreToWrite?: (opts: {
    readSessionId: string;
    writeSessionId: string;
    store: "assets" | "media";
    excludeIds?: string[];
    prependComma?: boolean;
  }) => Promise<{ writtenCount: number; bytesWritten?: number }>;
  commitWriteSession: (opts: { sessionId: string; uri: string }) => Promise<{ size: number; mtimeMs: number }>;
  abortWriteSession: (opts: { sessionId: string }) => Promise<void>;
}

/** Injectable IndexedDB facade so the entire 3-stage engine is 100% unit-testable without a browser. */
export interface ProgressiveSyncDb {
  collectCoreSnapshot: (opts?: { includeMediaFlag?: boolean }) => Promise<StudySnapshot>;
  writeCoreToLocalDb: (core: StudySnapshot) => Promise<void>;
  getRecordMetaMap: (store: "media" | "assets") => Promise<Map<string, { createdAt: number; bytes: number }>>;
  getAllKeys: (store: "media" | "assets") => Promise<string[]>;
  forEachBatchByKeys: <T extends Asset | MediaItem>(
    store: "assets" | "media",
    keys: string[],
    batchSize: number,
    visitor: (batch: T[], done: number, total: number) => Promise<void> | void,
    yieldMs?: number,
  ) => Promise<void>;
  putManyChunked: (
    store: "assets" | "media",
    values: (Asset | MediaItem)[],
    opts?: { chunkSize?: number; maxChunkBytes?: number; yieldMs?: number },
  ) => Promise<void>;
  deleteMany: (store: StoreName, keys: string[]) => Promise<void>;
}

export const defaultProgressiveSyncDb: ProgressiveSyncDb = {
  collectCoreSnapshot,
  writeCoreToLocalDb: async (core) => {
    await writeSnapshotToLocalDb(core, { skipHeavy: true });
    await reconcilePdfManifestToLocalDocs(core.pdfManifest);
  },
  getRecordMetaMap,
  getAllKeys: (store) => getAllKeys(store),
  forEachBatchByKeys: async <T extends Asset | MediaItem>(
    store: "assets" | "media",
    keys: string[],
    batchSize: number,
    visitor: (batch: T[], done: number, total: number) => Promise<void> | void,
    yieldMs?: number,
  ) => {
    if (store === "assets") {
      await forEachBatchByKeys("assets", keys, batchSize, (b, d, t) => visitor(b as unknown as T[], d, t), yieldMs);
    } else {
      await forEachBatchByKeys("media", keys, batchSize, (b, d, t) => visitor(b as unknown as T[], d, t), yieldMs);
    }
  },
  putManyChunked: async (store, values, opts) => {
    if (store === "assets") {
      await putManyChunked("assets", values as Asset[], opts);
    } else {
      await putManyChunked("media", values as MediaItem[], opts);
    }
  },
  deleteMany,
};

const CORE_ARRAY_KEYS: readonly SnapshotArrayKey[] = [
  "blocks",
  "questions",
  "sessions",
  "sources",
  "cards",
  "reviewLogs",
  "notes",
  "flashcards",
  "pdfHighlights",
  "tutorThreads",
  "wardEncounters",
  "ddxSchemas",
  "clinicalChains",
  "pdfManifest",
];

function emptyCoreSnapshot(includeMedia: boolean): StudySnapshot {
  return {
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
}

/** Pause between batches (not throttled while the app is hidden, see yieldToEventLoop). */
function sleep(ms: number): Promise<void> {
  return yieldToEventLoop(ms);
}

function buildCoreIdSets(core: StudySnapshot, localMediaKeys: Iterable<string>): Partial<Record<TombstoneStore, Set<string>>> {
  const out: Partial<Record<TombstoneStore, Set<string>>> = {};
  for (const store of TOMBSTONE_STORES) {
    if (store === "media") {
      out.media = new Set(localMediaKeys);
    } else {
      out[store] = new Set(((core[store] ?? []) as { id: string }[]).map((x) => x.id));
    }
  }
  return out;
}

function buildBaselineFromCoreAndMedia(
  core: StudySnapshot,
  mediaIds: string[],
  includeMedia: boolean,
  prevBaseline: SyncedIdBaseline | null,
): SyncedIdBaseline {
  const base = extractIdBaseline(core);
  if (includeMedia) {
    base.media = mediaIds;
  } else if (prevBaseline?.media?.length) {
    // Keep prior baseline untouched when includeMedia is OFF so toggling it later never causes false deletions.
    base.media = prevBaseline.media;
  }
  return base;
}

function reviveMediaInDb(
  db: ProgressiveSyncDb,
  meta: Map<string, { createdAt: number; bytes: number }>,
  tombstones: SyncTombstones,
  restored: SyncTombstones,
): Promise<number> {
  return reviveRestoredMedia(
    {
      forEachBatch: (keys, visit) => db.forEachBatchByKeys<MediaItem>("media", keys, 6, (batch) => visit(batch), 0),
      put: (items) => db.putManyChunked("media", items as MediaItem[], { chunkSize: 5 }),
    },
    meta,
    tombstones,
    restored,
  );
}

function computeLiteMediaChecksum(
  core: StudySnapshot,
  assetMeta: Map<string, { createdAt: number; bytes: number }>,
  remoteMediaEntries: { id: string; createdAt: number }[],
  localMediaMeta: Map<string, { createdAt: number; bytes: number }>,
  tombstones: SyncTombstones,
): string {
  const h = new IncrementalHasher();
  h.update("lite:");
  h.update(computeSyncChecksum(core, tombstones));
  const assetIds = [...assetMeta.keys()].sort();
  for (const id of assetIds) h.update(`|a:${id}:${assetMeta.get(id)!.createdAt}`);
  const mediaMap = new Map<string, number>();
  for (const e of remoteMediaEntries) mediaMap.set(e.id, e.createdAt);
  for (const [id, m] of localMediaMeta) {
    if (!mediaMap.has(id) || m.createdAt > mediaMap.get(id)!) mediaMap.set(id, m.createdAt);
  }
  for (const id of [...mediaMap.keys()].sort()) h.update(`|m:${id}:${mediaMap.get(id)!}`);
  return h.digest();
}

export interface ProgressiveSyncOutcome {
  summary: FileSyncRoundSummary;
  baseline: SyncedIdBaseline;
  counts: {
    blocks: number;
    questions: number;
    notes: number;
    flashcards: number;
    highlights: number;
    media: number;
  };
  savedAt: number;
  checksum: string;
  mtimeMs: number;
  fileSize: number;
}

/**
 * 3-Stage Progressive Sync tailored for Android Capacitor SAF (`MqbFileSyncPlugin.java`).
 * Keeps both Java heap and WebView JS heap under ~15 MB even on 500 MB - 2 GB sync files.
 */
export async function runAndroidProgressiveSync(input: {
  plugin: AndroidStreamingPlugin;
  uri: string;
  includeMedia: boolean;
  baseline: SyncedIdBaseline | null;
  explicitDeletions?: SyncTombstones;
  /** Items put back from a backup, and when */
  restoredItems?: SyncTombstones;
  /** The learner has agreed to this round's large deletion */
  allowLargeDeletion?: boolean;
  now?: number;
  deviceId?: string;
  yieldMs?: number;
  batchTargetBytes?: number;
  db?: ProgressiveSyncDb;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  onProgress?: (p: SyncProgress) => void;
  onCoreSynced?: () => void;
}): Promise<ProgressiveSyncOutcome> {
  const db = input.db ?? defaultProgressiveSyncDb;
  const now = input.now ?? Date.now();
  const deviceId = input.deviceId ?? getOrCreateDeviceId();
  const yieldMs = input.yieldMs ?? 20;

  const emit = (p: SyncProgress) => {
    input.onProgress?.(p);
    input.onStatus?.(p.label);
  };

  emit({ stage: "checking", label: "Scanning Android sync file…", percent: 5 });
  const readInfo = await input.plugin.openReadSession({
    uri: input.uri,
    batchTargetBytes: input.batchTargetBytes ?? 1_200_000,
  });

  const readSessionId = readInfo.sessionId;
  const hasRemote = Boolean(readInfo.exists && !readInfo.empty && readSessionId);
  let remoteMtimeMs = readInfo.mtimeMs ?? 0;
  let remoteSize = readInfo.size ?? 0;

  try {
    if (hasRemote && readInfo.app && readInfo.app !== BACKUP_APP_ID) {
      throw new Error("This file is not a Medical Question Bank (MQB) backup.");
    }

    // ---------- STAGE 1: Lightweight Study Core ----------
    emit({
      stage: "core",
      label: hasRemote
        ? `Stage 1/3 · Reading Study Core (${formatBytes(remoteSize)} file)…`
        : "Stage 1/3 · Preparing local Study Core…",
      percent: 12,
    });

    const remoteCore = emptyCoreSnapshot(readInfo.includesMedia !== false);
    if (hasRemote && readSessionId) {
      if (readInfo.version) remoteCore.version = readInfo.version;
      if (readInfo.exportedAt) remoteCore.exportedAt = readInfo.exportedAt;
      const batches = readInfo.batches ?? {};
      for (const store of CORE_ARRAY_KEYS) {
        const count = batches[store] ?? 0;
        const targetArr = remoteCore[store] as unknown[];
        for (let b = 0; b < count; b++) {
          const { json } = await input.plugin.readSessionBatch({
            sessionId: readSessionId,
            store,
            batchIndex: b,
          });
          const parsed = JSON.parse(json) as unknown[];
          if (Array.isArray(parsed)) {
            for (const item of parsed) targetArr.push(item);
          }
        }
      }
    }

    const [localCore, localAssetMeta, localMediaMeta] = await Promise.all([
      db.collectCoreSnapshot({ includeMediaFlag: input.includeMedia }),
      db.getRecordMetaMap("assets"),
      db.getRecordMetaMap("media"),
    ]);

    const localIdSets = buildCoreIdSets(localCore, localMediaMeta.keys());
    const baselineTombs = trustedBaselineDeletions(
      detectLocalDeletionsFromIdSets(localIdSets, input.baseline, now, { includeMedia: input.includeMedia }),
      input.explicitDeletions ?? {},
      (store) => localIdSets[store]?.size ?? 0,
    );
    const localTombs = mergeTombstones([baselineTombs, input.explicitDeletions ?? {}], now);
    const remoteTombs = canonicalTombstones(readInfo.tombstones ?? {});
    const allTombs = mergeTombstones([localTombs, remoteTombs], now);

    let mergedCore = localCore;
    let mergeSummary: MergeSummary = {
      addedQuestions: 0,
      addedBlocks: 0,
      mergedSessions: 0,
      addedCards: 0,
      addedNotes: 0,
      addedFlashcards: 0,
      addedHighlights: 0,
      addedMedia: 0,
    };

    if (hasRemote) {
      const mergedRes = mergeStudySnapshots(localCore, remoteCore);
      mergedCore = mergedRes.merged;
      mergeSummary = mergedRes.summary;
    }

    const remoteMediaAt = new Map<string, number>();
    for (const e of hasRemote ? (readInfo.mediaIndex ?? []) : []) {
      if (e?.id) remoteMediaAt.set(e.id, Math.max(e.createdAt, remoteMediaAt.get(e.id) ?? 0));
    }
    const restoredItems = input.restoredItems ?? {};
    const mediaIdsToDeleteLocally = mediaDueForDeletion(localMediaMeta, allTombs, restoredItems, (id) => remoteMediaAt.get(id));
    const coreAfterTombs = applyTombstonesToSnapshot(
      reviveRestoredItems(mergedCore, allTombs, restoredItems),
      allTombs,
    );
    if (!input.allowLargeDeletion) {
      const hold = findLargeDeletion({
        local: localCore,
        deletedIdsByStore: coreAfterTombs.deletedIdsByStore,
        localMediaCount: localMediaMeta.size,
        deletedMediaIds: mediaIdsToDeleteLocally,
        tombstones: allTombs,
      });
      if (hold) throw new LargeDeletionError(hold);
    }
    await reviveMediaInDb(db, localMediaMeta, allTombs, restoredItems);
    const localCoreBeforeChecksum = computeSyncChecksum(localCore, {});
    const localCoreAfterChecksum = computeSyncChecksum(coreAfterTombs.snapshot, {});
    const coreChangedLocally = localCoreAfterChecksum !== localCoreBeforeChecksum || coreAfterTombs.totalDeleted > 0;

    let totalDeletedLocally = coreAfterTombs.totalDeleted;
    if (coreChangedLocally) {
      emit({ stage: "core", label: "Stage 1/3 · Saving Study Core to phone…", percent: 25 });
      await db.writeCoreToLocalDb(coreAfterTombs.snapshot);
      for (const [store, ids] of Object.entries(coreAfterTombs.deletedIdsByStore)) {
        if (ids?.length) {
          await db.deleteMany(store as StoreName, ids);
        }
      }
    }

    // Apply media tombstones to local IndexedDB (only delete items older than tombstone timestamp!)
    const mediaTombMap = allTombs.media ?? {};
    if (mediaIdsToDeleteLocally.length) {
      await db.deleteMany("media", mediaIdsToDeleteLocally);
      for (const id of mediaIdsToDeleteLocally) localMediaMeta.delete(id);
      totalDeletedLocally += mediaIdsToDeleteLocally.length;
    }

    // Notify UI immediately after Stage 1 so blocks/questions/notes/flashcards are live right away!
    if (coreChangedLocally || mediaIdsToDeleteLocally.length > 0) {
      input.onCoreSynced?.();
    }

    // ---------- STAGE 2: Progressive Staggered Pull of Assets & Media ----------
    const remoteAssetIndex = hasRemote ? (readInfo.assetIndex ?? []) : [];
    const remoteMediaIndex = hasRemote ? (readInfo.mediaIndex ?? []) : [];

    // Compute exact batch indices that actually have missing or newer items (skips already-synced batches!)
    const neededAssetBatchSet = new Set<number>();
    const remoteAssetMap = new Map<string, number>();
    for (const entry of remoteAssetIndex) {
      if (!entry?.id) continue;
      const prev = remoteAssetMap.get(entry.id);
      if (prev === undefined || entry.createdAt > prev) remoteAssetMap.set(entry.id, entry.createdAt);
      const localEntry = localAssetMeta.get(entry.id);
      if (!localEntry || entry.createdAt > localEntry.createdAt) {
        neededAssetBatchSet.add(entry.batch);
      }
    }

    const neededMediaBatchSet = new Set<number>();
    const remoteMediaMap = new Map<string, number>();
    const tombstonedRemoteMediaIds = new Set<string>();
    for (const entry of remoteMediaIndex) {
      if (!entry?.id) continue;
      const delTs = mediaTombMap[entry.id];
      if (typeof delTs === "number" && delTs > entry.createdAt) {
        tombstonedRemoteMediaIds.add(entry.id);
        continue;
      }
      const prev = remoteMediaMap.get(entry.id);
      if (prev === undefined || entry.createdAt > prev) remoteMediaMap.set(entry.id, entry.createdAt);
      if (input.includeMedia) {
        const localEntry = localMediaMeta.get(entry.id);
        if (!localEntry || entry.createdAt > localEntry.createdAt) {
          neededMediaBatchSet.add(entry.batch);
        }
      }
    }

    const neededAssetBatches = [...neededAssetBatchSet].sort((a, b) => a - b);
    const neededMediaBatches = [...neededMediaBatchSet].sort((a, b) => a - b);
    const totalNeededBatches = neededAssetBatches.length + neededMediaBatches.length;

    let doneBatches = 0;
    let addedAssetsCount = 0;
    let addedMediaCount = 0;
    let updatedHeavyLocally = false;

    const pullBatches = async (store: "assets" | "media", batchIndices: number[]): Promise<boolean> => {
      if (!readSessionId || !batchIndices.length) return false;
      const labelNoun = store === "assets" ? "question figures" : "Media Reservoir";
      for (const batchIndex of batchIndices) {
        if (input.signal?.aborted) {
          return true; // paused cleanly!
        }
        const pct = 30 + Math.round((doneBatches / Math.max(1, totalNeededBatches)) * 50);
        emit({
          stage: store,
          label: `Stage 2/3 · Pulling ${labelNoun} (${doneBatches + 1}/${totalNeededBatches} batches)…`,
          percent: pct,
          doneBatches,
          totalBatches: totalNeededBatches,
          canPause: true,
        });

        const { json } = await input.plugin.readSessionBatch({
          sessionId: readSessionId,
          store,
          batchIndex,
        });
        const items = JSON.parse(json) as (Asset | MediaItem)[];
        const toWrite: (Asset | MediaItem)[] = [];
        const localMap = store === "assets" ? localAssetMeta : localMediaMeta;

        for (const item of items) {
          if (!item?.id) continue;
          const itemTs = typeof item.createdAt === "number" ? item.createdAt : 0;
          if (store === "media") {
            const delTs = mediaTombMap[item.id];
            if (typeof delTs === "number" && delTs > itemTs) continue;
          }
          const existing = localMap.get(item.id);
          if (!existing || itemTs > existing.createdAt) {
            toWrite.push(item);
            localMap.set(item.id, { createdAt: itemTs, bytes: item.dataUrl?.length ?? 0 });
            if (!existing) {
              if (store === "assets") addedAssetsCount++;
              else addedMediaCount++;
            }
            updatedHeavyLocally = true;
          }
        }

        if (toWrite.length) {
          await db.putManyChunked(store, toWrite, {
            chunkSize: 5,
            maxChunkBytes: 1.5 * 1024 * 1024,
            yieldMs,
          });
        }

        doneBatches++;
        if (yieldMs > 0) await sleep(yieldMs);
      }
      return false;
    };

    const pausedInAssets = await pullBatches("assets", neededAssetBatches);
    const pausedInMedia = !pausedInAssets && (await pullBatches("media", neededMediaBatches));

    if (pausedInAssets || pausedInMedia) {
      if (updatedHeavyLocally) input.onCoreSynced?.();
      const remaining = totalNeededBatches - doneBatches;
      const partialBaseline = buildBaselineFromCoreAndMedia(
        coreAfterTombs.snapshot,
        [...localMediaMeta.keys()],
        input.includeMedia,
        input.baseline,
      );
      return {
        summary: {
          ...mergeSummary,
          addedMedia: addedMediaCount + addedAssetsCount,
          deletedLocally: totalDeletedLocally,
          conflictsFolded: 0,
          pulledRemote: coreChangedLocally || updatedHeavyLocally || totalDeletedLocally > 0,
          pushedFile: false,
          skippedUnchanged: false,
          paused: true,
          remainingMediaBatches: remaining,
        },
        baseline: partialBaseline,
        counts: {
          blocks: coreAfterTombs.snapshot.blocks.length,
          questions: coreAfterTombs.snapshot.questions.length,
          notes: coreAfterTombs.snapshot.notes.length,
          flashcards: coreAfterTombs.snapshot.flashcards.length,
          highlights: coreAfterTombs.snapshot.pdfHighlights?.length ?? 0,
          media: localMediaMeta.size,
        },
        savedAt: readInfo.savedAt ?? now,
        checksum: readInfo.checksum ?? "",
        mtimeMs: remoteMtimeMs,
        fileSize: remoteSize,
      };
    }

    if (updatedHeavyLocally) {
      input.onCoreSynced?.();
    }

    // ---------- STAGE 3: Streaming Checksum & Conditional Atomic Push ----------
    // Determine if the remote file actually differs from the unified merged state.
    let localHasAdditionsForRemote = !hasRemote;
    if (hasRemote) {
      // 1. Compare merged core + tombstones against remote core + remote tombstones
      const remoteCoreAfterTombs = applyTombstonesToSnapshot(remoteCore, remoteTombs).snapshot;
      if (
        computeSyncChecksum(coreAfterTombs.snapshot, allTombs) !==
        computeSyncChecksum(remoteCoreAfterTombs, remoteTombs)
      ) {
        localHasAdditionsForRemote = true;
      }
      // 2. Check if any local asset is missing from or newer than remote
      if (!localHasAdditionsForRemote) {
        for (const [id, meta] of localAssetMeta) {
          const rTs = remoteAssetMap.get(id);
          if (rTs === undefined || meta.createdAt > rTs) {
            localHasAdditionsForRemote = true;
            break;
          }
        }
      }
      // 3. Check if any local media is missing from or newer than remote, OR if tombstones deleted remote media
      if (!localHasAdditionsForRemote) {
        if (tombstonedRemoteMediaIds.size > 0) {
          localHasAdditionsForRemote = true;
        } else {
          for (const [id, meta] of localMediaMeta) {
            const rTs = remoteMediaMap.get(id);
            if (rTs === undefined || meta.createdAt > rTs) {
              localHasAdditionsForRemote = true;
              break;
            }
          }
        }
      }
      // 4. Legacy backup without checksum header should be upgraded once
      if (!localHasAdditionsForRemote && (!readInfo.checksum || readInfo.checksum.length < 8)) {
        localHasAdditionsForRemote = true;
      }
    }

    let finalChecksum = readInfo.checksum ?? "";
    let finalSavedAt = readInfo.savedAt ?? now;
    let pushedFile = false;

    if (localHasAdditionsForRemote) {
      emit({ stage: "writing", label: "Stage 3/3 · Computing streaming checksum…", percent: 82 });

      const sortedAssetKeys = (await db.getAllKeys("assets")).sort();
      const sortedLocalMediaKeys = (await db.getAllKeys("media")).sort();
      const preserveRemoteMediaViaDisk =
        !input.includeMedia && hasRemote && remoteMediaMap.size > 0 && Boolean(input.plugin.appendReadSessionStoreToWrite);

      if (preserveRemoteMediaViaDisk) {
        finalChecksum = computeLiteMediaChecksum(
          coreAfterTombs.snapshot,
          localAssetMeta,
          remoteMediaIndex.filter((e) => !tombstonedRemoteMediaIds.has(e.id)),
          localMediaMeta,
          allTombs,
        );
      } else {
        finalChecksum = await computeStreamingSyncChecksum({
          core: coreAfterTombs.snapshot,
          tombstones: allTombs,
          streamSortedAssets: async (onJson) => {
            await db.forEachBatchByKeys<Asset>(
              "assets",
              sortedAssetKeys,
              6,
              (batch) => {
                for (const item of batch) onJson(JSON.stringify(item));
              },
              0,
            );
          },
          streamSortedMedia: async (onJson) => {
            await db.forEachBatchByKeys<MediaItem>(
              "media",
              sortedLocalMediaKeys,
              6,
              (batch) => {
                for (const item of batch) onJson(JSON.stringify(item));
              },
              0,
            );
          },
        });
      }

      const fileUnchanged = hasRemote && Boolean(readInfo.checksum) && readInfo.checksum === finalChecksum;
      if (!fileUnchanged) {
        finalSavedAt = now;
        const { sessionId: writeSessionId } = await input.plugin.beginWriteSession();
        let bytesWritten = 0;
        try {
          const totalItemsToStream = sortedAssetKeys.length + (preserveRemoteMediaViaDisk ? 0 : sortedLocalMediaKeys.length);
          let streamedItems = 0;

          await streamSerializeSyncEnvelope({
            savedAt: finalSavedAt,
            deviceId,
            checksum: finalChecksum,
            includesMedia: input.includeMedia || remoteMediaMap.size > 0,
            tombstones: allTombs,
            coreSnapshot: coreAfterTombs.snapshot,
            chunkTargetBytes: 1024 * 1024,
            writeChunk: async (chunk) => {
              const wr = await input.plugin.writeSessionChunk({ sessionId: writeSessionId, chunk });
              bytesWritten = wr.bytesWritten;
            },
            writeAssets: async (emitItemJson) => {
              await db.forEachBatchByKeys<Asset>(
                "assets",
                sortedAssetKeys,
                6,
                async (batch) => {
                  for (const item of batch) {
                    await emitItemJson(JSON.stringify(item));
                    streamedItems++;
                  }
                  const pct = 84 + Math.round((streamedItems / Math.max(1, totalItemsToStream)) * 12);
                  emit({
                    stage: "writing",
                    label: `Stage 3/3 · Writing sync file (${formatBytes(bytesWritten)})…`,
                    percent: Math.min(96, pct),
                  });
                },
                yieldMs > 0 ? Math.min(yieldMs, 10) : 0,
              );
            },
            writeMedia: async (emitItemJson) => {
              await db.forEachBatchByKeys<MediaItem>(
                "media",
                sortedLocalMediaKeys,
                6,
                async (batch) => {
                  for (const item of batch) {
                    await emitItemJson(JSON.stringify(item));
                    streamedItems++;
                  }
                  const pct = 84 + Math.round((streamedItems / Math.max(1, totalItemsToStream)) * 12);
                  emit({
                    stage: "writing",
                    label: `Stage 3/3 · Writing sync file (${formatBytes(bytesWritten)})…`,
                    percent: Math.min(96, pct),
                  });
                },
                yieldMs > 0 ? Math.min(yieldMs, 10) : 0,
              );
            },
            onCustomStoreWrite: preserveRemoteMediaViaDisk
              ? async (store, flushBuffer) => {
                  if (store !== "media" || !readSessionId) return false;
                  await flushBuffer();
                  // Only push local media items that are missing from remote or strictly newer than remote
                  const localMediaKeysToPush = sortedLocalMediaKeys.filter((id) => {
                    const lm = localMediaMeta.get(id);
                    const rTs = remoteMediaMap.get(id);
                    return rTs === undefined || (lm !== undefined && lm.createdAt > rTs);
                  });
                  let wroteLocalMedia = false;
                  if (localMediaKeysToPush.length) {
                    await db.forEachBatchByKeys<MediaItem>(
                      "media",
                      localMediaKeysToPush,
                      6,
                      async (batch) => {
                        let part = "";
                        for (const item of batch) {
                          if (wroteLocalMedia) part += ",";
                          part += JSON.stringify(item);
                          wroteLocalMedia = true;
                        }
                        if (part) {
                          const wr = await input.plugin.writeSessionChunk({ sessionId: writeSessionId, chunk: part });
                          bytesWritten = wr.bytesWritten;
                        }
                      },
                      0,
                    );
                  }
                  // Stream remaining remote media straight disk-to-disk in Java (0 bytes cross JS bridge!)
                  emit({
                    stage: "writing",
                    label: "Stage 3/3 · Preserving remote Media Reservoir on disk…",
                    percent: 92,
                  });
                  const excludeIds = Array.from(new Set([...localMediaKeysToPush, ...tombstonedRemoteMediaIds]));
                  await input.plugin.appendReadSessionStoreToWrite!({
                    readSessionId,
                    writeSessionId,
                    store: "media",
                    excludeIds,
                    prependComma: wroteLocalMedia,
                  });
                  return true;
                }
              : undefined,
          });

          emit({ stage: "writing", label: "Stage 3/3 · Committing sync file…", percent: 97 });
          const committed = await input.plugin.commitWriteSession({ sessionId: writeSessionId, uri: input.uri });
          remoteMtimeMs = committed.mtimeMs || Date.now();
          remoteSize = committed.size;
          pushedFile = true;
        } catch (e) {
          await input.plugin.abortWriteSession({ sessionId: writeSessionId }).catch(() => {});
          throw e;
        }
      }
    }

    const pulledRemote = coreChangedLocally || updatedHeavyLocally || totalDeletedLocally > 0;
    const nextBaseline = buildBaselineFromCoreAndMedia(
      coreAfterTombs.snapshot,
      [...localMediaMeta.keys()],
      input.includeMedia,
      input.baseline,
    );

    emit({ stage: "done", label: "Sync complete", percent: 100 });
    return {
      summary: {
        ...mergeSummary,
        addedMedia: addedMediaCount + addedAssetsCount,
        deletedLocally: totalDeletedLocally,
        conflictsFolded: 0,
        pulledRemote,
        pushedFile,
        skippedUnchanged: !pulledRemote && !pushedFile,
      },
      baseline: nextBaseline,
      counts: {
        blocks: coreAfterTombs.snapshot.blocks.length,
        questions: coreAfterTombs.snapshot.questions.length,
        notes: coreAfterTombs.snapshot.notes.length,
        flashcards: coreAfterTombs.snapshot.flashcards.length,
        highlights: coreAfterTombs.snapshot.pdfHighlights?.length ?? 0,
        media: localMediaMeta.size,
      },
      savedAt: finalSavedAt,
      checksum: finalChecksum,
      mtimeMs: remoteMtimeMs,
      fileSize: remoteSize,
    };
  } finally {
    if (readSessionId) {
      await input.plugin.closeReadSession({ sessionId: readSessionId }).catch(() => {});
    }
  }
}

// ---------- Generic Streaming Sync (Electron >16 MB, Web FSA >16 MB, Universal 1-Tap Picker) ----------

export interface StreamableSyncSource {
  size: number;
  mtimeMs: number;
  /** Async iterable of UTF-8 text chunks representing the primary sync file. */
  openChunks: () => AsyncIterable<{ text: string; bytesRead?: number }>;
}

export interface StreamableSyncSink {
  writeChunk: (chunk: string) => Promise<void>;
  commit: () => Promise<{ size: number; mtimeMs: number }>;
  abort: () => Promise<void>;
}

/**
 * Constant-memory streaming sync over any chunked source + chunked sink (Web FSA, Electron, or Blob).
 * Never creates a monolithic 500 MB string in JS heap or calls JSON.parse/JSON.stringify on 500 MB.
 */
export async function runChunkedStreamSync(input: {
  primary: StreamableSyncSource | null;
  conflicts?: { name: string; source: StreamableSyncSource }[];
  openSink: (resolvedConflictNames: string[]) => Promise<StreamableSyncSink>;
  includeMedia: boolean;
  baseline: SyncedIdBaseline | null;
  explicitDeletions?: SyncTombstones;
  /** Items put back from a backup, and when */
  restoredItems?: SyncTombstones;
  /** The learner has agreed to this round's large deletion */
  allowLargeDeletion?: boolean;
  now?: number;
  deviceId?: string;
  db?: ProgressiveSyncDb;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  onProgress?: (p: SyncProgress) => void;
  onCoreSynced?: () => void;
}): Promise<ProgressiveSyncOutcome & { resolvedConflictNames: string[] }> {
  const db = input.db ?? defaultProgressiveSyncDb;
  const now = input.now ?? Date.now();
  const deviceId = input.deviceId ?? getOrCreateDeviceId();
  const lowMem = isLowMemoryDevice();
  const yieldMs = lowMem ? 18 : 2;
  const conflicts = input.conflicts ?? [];

  const emit = (p: SyncProgress) => {
    input.onProgress?.(p);
    input.onStatus?.(p.label);
  };

  const [localCore, localAssetMeta, localMediaMeta] = await Promise.all([
    db.collectCoreSnapshot({ includeMediaFlag: input.includeMedia }),
    db.getRecordMetaMap("assets"),
    db.getRecordMetaMap("media"),
  ]);

  // Snapshot local IDs and compute local deletions BEFORE streaming remote files —
  // otherwise incoming remote media mutates localMediaMeta and masks deleted Reservoir images!
  const initialLocalMediaIds = new Set(localMediaMeta.keys());
  const localIdSets = buildCoreIdSets(localCore, initialLocalMediaIds);
  const baselineTombs = trustedBaselineDeletions(
    detectLocalDeletionsFromIdSets(localIdSets, input.baseline, now, { includeMedia: input.includeMedia }),
    input.explicitDeletions ?? {},
    (store) => localIdSets[store]?.size ?? 0,
  );
  const localTombs = mergeTombstones([baselineTombs, input.explicitDeletions ?? {}], now);
  const localMediaTombMap = localTombs.media ?? {};

  const remoteAssetMap = new Map<string, number>();
  const remoteMediaMap = new Map<string, number>();
  const tombstonedRemoteMediaIds = new Set<string>();
  let addedAssets = 0;
  let addedMedia = 0;
  let updatedHeavy = false;

  const parseOneSource = async (
    src: StreamableSyncSource,
    labelPrefix: string,
  ): Promise<{
    core: StudySnapshot;
    checksum?: string;
    savedAt?: number;
    tombstones: SyncTombstones;
    hasData: boolean;
  }> => {
    const core = emptyCoreSnapshot(true);
    let sawAnyItem = false;
    const meta = await streamParseSyncChunks(src.openChunks(), src.size, {
      signal: input.signal,
      batchTargetBytes: lowMem ? 1024 * 1024 : 2 * 1024 * 1024,
      maxBatchItems: lowMem ? 8 : 24,
      shouldParseStore: (store) => (store === "media" ? input.includeMedia : true),
      onProgress: (done, total) => {
        if (total > 0) {
          const pct = 5 + Math.round((done / total) * 55);
          emit({
            stage: "assets",
            label: `${labelPrefix} (${formatBytes(done)} / ${formatBytes(total)})…`,
            percent: Math.min(60, pct),
            doneBytes: done,
            totalBytes: total,
            canPause: true,
          });
        }
      },
      onBatch: async (store, items) => {
        sawAnyItem = true;
        if (store === "assets") {
          const toWrite: Asset[] = [];
          for (const raw of items as Asset[]) {
            if (!raw?.id) continue;
            const ts = typeof raw.createdAt === "number" ? raw.createdAt : 0;
            const prevR = remoteAssetMap.get(raw.id);
            if (prevR === undefined || ts > prevR) remoteAssetMap.set(raw.id, ts);
            const existing = localAssetMeta.get(raw.id);
            if (!existing || ts > existing.createdAt) {
              toWrite.push(raw);
              localAssetMeta.set(raw.id, { createdAt: ts, bytes: raw.dataUrl?.length ?? 0 });
              if (!existing) addedAssets++;
              updatedHeavy = true;
            }
          }
          if (toWrite.length) {
            await db.putManyChunked("assets", toWrite, { chunkSize: lowMem ? 5 : 14, yieldMs });
          }
          return;
        }
        if (store === "media") {
          const toWrite: MediaItem[] = [];
          for (const raw of items as MediaItem[]) {
            if (!raw?.id) continue;
            const ts = typeof raw.createdAt === "number" ? raw.createdAt : 0;
            const prevR = remoteMediaMap.get(raw.id);
            if (prevR === undefined || ts > prevR) remoteMediaMap.set(raw.id, ts);
            const localDelTs = localMediaTombMap[raw.id];
            if (typeof localDelTs === "number" && localDelTs > ts) {
              tombstonedRemoteMediaIds.add(raw.id);
              continue;
            }
            if (!input.includeMedia) continue;
            const existing = localMediaMeta.get(raw.id);
            if (!existing || ts > existing.createdAt) {
              toWrite.push(raw);
              localMediaMeta.set(raw.id, { createdAt: ts, bytes: raw.dataUrl?.length ?? 0 });
              if (!existing) addedMedia++;
              updatedHeavy = true;
            }
          }
          if (toWrite.length) {
            await db.putManyChunked("media", toWrite, { chunkSize: lowMem ? 5 : 14, yieldMs });
          }
          return;
        }
        const targetArr = core[store] as unknown[];
        if (Array.isArray(targetArr)) {
          for (const it of items) targetArr.push(it);
        }
      },
    });
    if (meta.version) core.version = meta.version;
    if (meta.exportedAt) core.exportedAt = meta.exportedAt;
    const hasData = Boolean(meta.app === BACKUP_APP_ID || sawAnyItem);
    return {
      core,
      checksum: meta.checksum,
      savedAt: meta.savedAt ?? meta.exportedAt,
      tombstones: canonicalTombstones(meta.tombstones ?? {}),
      hasData,
    };
  };

  let primaryParsed: Awaited<ReturnType<typeof parseOneSource>> | null = null;
  let combinedRemoteCore: StudySnapshot | null = null;
  const allRemoteTombs: SyncTombstones[] = [];
  const resolvedConflictNames: string[] = [];

  if (input.primary && input.primary.size > 0) {
    primaryParsed = await parseOneSource(input.primary, "Stage 1/3 · Streaming sync file");
    if (primaryParsed.hasData) {
      combinedRemoteCore = primaryParsed.core;
      allRemoteTombs.push(primaryParsed.tombstones);
    }
  }

  for (const c of conflicts) {
    try {
      const parsed = await parseOneSource(c.source, `Stage 1/3 · Folding conflict ${c.name}`);
      if (parsed.hasData) {
        combinedRemoteCore = combinedRemoteCore
          ? mergeStudySnapshots(combinedRemoteCore, parsed.core).merged
          : parsed.core;
        allRemoteTombs.push(parsed.tombstones);
        resolvedConflictNames.push(c.name);
      }
    } catch {
      /* ignore non-MQB JSON files */
    }
  }

  const allTombs = mergeTombstones([localTombs, ...allRemoteTombs], now);

  let mergedCore = localCore;
  let mergeSummary: MergeSummary = {
    addedQuestions: 0,
    addedBlocks: 0,
    mergedSessions: 0,
    addedCards: 0,
    addedNotes: 0,
    addedFlashcards: 0,
    addedHighlights: 0,
    addedMedia: 0,
  };

  if (combinedRemoteCore) {
    const res = mergeStudySnapshots(localCore, combinedRemoteCore);
    mergedCore = res.merged;
    mergeSummary = res.summary;
  }

  const coreAfterTombs = applyTombstonesToSnapshot(
    reviveRestoredItems(mergedCore, allTombs, input.restoredItems ?? {}),
    allTombs,
  );
  if (!input.allowLargeDeletion) {
    const hold = findLargeDeletion({
      local: localCore,
      deletedIdsByStore: coreAfterTombs.deletedIdsByStore,
      localMediaCount: initialLocalMediaIds.size,
      deletedMediaIds: mediaDueForDeletion(localMediaMeta, allTombs, input.restoredItems ?? {}).filter((id) =>
        initialLocalMediaIds.has(id),
      ),
      tombstones: allTombs,
    });
    if (hold) throw new LargeDeletionError(hold);
  }
  await reviveMediaInDb(db, localMediaMeta, allTombs, input.restoredItems ?? {});
  const localCoreBeforeChecksum = computeSyncChecksum(localCore, {});
  const localCoreAfterChecksum = computeSyncChecksum(coreAfterTombs.snapshot, {});
  const coreChangedLocally = localCoreAfterChecksum !== localCoreBeforeChecksum || coreAfterTombs.totalDeleted > 0;

  let totalDeletedLocally = coreAfterTombs.totalDeleted;
  if (coreChangedLocally) {
    emit({ stage: "core", label: "Stage 2/3 · Saving Study Core…", percent: 65 });
    await db.writeCoreToLocalDb(coreAfterTombs.snapshot);
    for (const [store, ids] of Object.entries(coreAfterTombs.deletedIdsByStore)) {
      if (ids?.length) await db.deleteMany(store as StoreName, ids);
    }
  }

  const mediaTombMap = allTombs.media ?? {};
  for (const [id, rTs] of remoteMediaMap) {
    const delTs = mediaTombMap[id];
    if (typeof delTs === "number" && delTs > rTs) {
      tombstonedRemoteMediaIds.add(id);
    }
  }
  const mediaIdsToDelete: string[] = [];
  for (const [id, meta] of localMediaMeta) {
    const delTs = mediaTombMap[id];
    if (typeof delTs === "number" && delTs > meta.createdAt) {
      mediaIdsToDelete.push(id);
    }
  }
  if (mediaIdsToDelete.length) {
    await db.deleteMany("media", mediaIdsToDelete);
    for (const id of mediaIdsToDelete) localMediaMeta.delete(id);
    totalDeletedLocally += mediaIdsToDelete.length;
  }

  if (coreChangedLocally || updatedHeavy || mediaIdsToDelete.length > 0) {
    input.onCoreSynced?.();
  }

  // Stage 3: Stream-compute checksum and write ONLY if remote file changed or conflicts exist
  emit({ stage: "writing", label: "Stage 3/3 · Verifying sync checksum…", percent: 72 });
  const sortedAssetKeys = (await db.getAllKeys("assets")).sort();
  const sortedMediaKeys = (await db.getAllKeys("media")).sort();

  const finalChecksum = await computeStreamingSyncChecksum({
    core: coreAfterTombs.snapshot,
    tombstones: allTombs,
    streamSortedAssets: async (onJson) => {
      await db.forEachBatchByKeys<Asset>(
        "assets",
        sortedAssetKeys,
        8,
        (batch) => {
          for (const item of batch) onJson(JSON.stringify(item));
        },
        0,
      );
    },
    streamSortedMedia: async (onJson) => {
      await db.forEachBatchByKeys<MediaItem>(
        "media",
        sortedMediaKeys,
        8,
        (batch) => {
          for (const item of batch) onJson(JSON.stringify(item));
        },
        0,
      );
    },
  });

  const hasRemote = Boolean(primaryParsed?.hasData);
  let fileUnchanged = false;
  if (
    hasRemote &&
    Boolean(primaryParsed?.checksum) &&
    resolvedConflictNames.length === 0 &&
    tombstonedRemoteMediaIds.size === 0
  ) {
    if (input.includeMedia) {
      fileUnchanged = primaryParsed!.checksum === finalChecksum;
    } else {
      // When includeMedia is OFF, skip rewriting if core, assets, local media, and tombstones have no new edits
      const remoteCoreAfterTombs = applyTombstonesToSnapshot(primaryParsed!.core, primaryParsed!.tombstones).snapshot;
      const coreSame =
        computeSyncChecksum(coreAfterTombs.snapshot, allTombs) ===
        computeSyncChecksum(remoteCoreAfterTombs, primaryParsed!.tombstones);
      let assetsSame = true;
      for (const [id, meta] of localAssetMeta) {
        const rTs = remoteAssetMap.get(id);
        if (rTs === undefined || meta.createdAt > rTs) {
          assetsSame = false;
          break;
        }
      }
      let localMediaUnchanged = true;
      for (const [id, meta] of localMediaMeta) {
        const rTs = remoteMediaMap.get(id);
        if (rTs === undefined || meta.createdAt > rTs) {
          localMediaUnchanged = false;
          break;
        }
      }
      fileUnchanged = coreSame && assetsSame && localMediaUnchanged;
    }
  }

  let pushedFile = false;
  let finalMtimeMs = input.primary?.mtimeMs ?? 0;
  let finalSize = input.primary?.size ?? 0;
  let finalSavedAt = primaryParsed?.savedAt ?? now;
  const effectiveChecksum = fileUnchanged && primaryParsed?.checksum ? primaryParsed.checksum : finalChecksum;

  if (!fileUnchanged) {
    finalSavedAt = now;
    const sink = await input.openSink(resolvedConflictNames);
    let writtenBytes = 0;
    try {
      await streamSerializeSyncEnvelope({
        savedAt: finalSavedAt,
        deviceId,
        checksum: effectiveChecksum,
        includesMedia: input.includeMedia || sortedMediaKeys.length > 0 || hasRemote,
        tombstones: allTombs,
        coreSnapshot: coreAfterTombs.snapshot,
        chunkTargetBytes: 1024 * 1024,
        writeChunk: async (chunk) => {
          await sink.writeChunk(chunk);
          writtenBytes += chunk.length;
          emit({
            stage: "writing",
            label: `Stage 3/3 · Saving sync file (${formatBytes(writtenBytes)})…`,
            percent: 88,
          });
        },
        writeAssets: async (emitItemJson) => {
          await db.forEachBatchByKeys<Asset>(
            "assets",
            sortedAssetKeys,
            8,
            async (batch) => {
              for (const item of batch) await emitItemJson(JSON.stringify(item));
            },
            lowMem ? 8 : 0,
          );
        },
        writeMedia: async (emitItemJson) => {
          const writtenIds = new Set<string>();
          // When includeMedia is OFF, stream remote media first (picking newer local override if any) so newer remote media wins
          if (!input.includeMedia && input.primary && input.primary.size > 0) {
            await streamParseSyncChunks(input.primary.openChunks(), input.primary.size, {
              shouldParseStore: (store) => store === "media",
              batchTargetBytes: 1024 * 1024,
              maxBatchItems: 8,
              onBatch: async (_store, items) => {
                for (const raw of items as MediaItem[]) {
                  if (!raw?.id || writtenIds.has(raw.id)) continue;
                  const rTs = typeof raw.createdAt === "number" ? raw.createdAt : 0;
                  const delTs = mediaTombMap[raw.id];
                  if (typeof delTs === "number" && delTs > rTs) continue;
                  const localMeta = localMediaMeta.get(raw.id);
                  if (localMeta && localMeta.createdAt > rTs) continue; // local newer copy will be written below
                  writtenIds.add(raw.id);
                  await emitItemJson(JSON.stringify(raw));
                }
              },
            });
          }
          const keysToWrite = sortedMediaKeys.filter((id) => !writtenIds.has(id));
          await db.forEachBatchByKeys<MediaItem>(
            "media",
            keysToWrite,
            8,
            async (batch) => {
              for (const item of batch) {
                if (writtenIds.has(item.id)) continue;
                writtenIds.add(item.id);
                await emitItemJson(JSON.stringify(item));
              }
            },
            lowMem ? 8 : 0,
          );
        },
      });
      const committed = await sink.commit();
      finalMtimeMs = committed.mtimeMs || Date.now();
      finalSize = committed.size;
      pushedFile = true;
    } catch (e) {
      await sink.abort().catch(() => {});
      throw e;
    }
  }

  const pulledRemote = coreChangedLocally || updatedHeavy || totalDeletedLocally > 0;
  const nextBaseline = buildBaselineFromCoreAndMedia(
    coreAfterTombs.snapshot,
    [...localMediaMeta.keys()],
    input.includeMedia,
    input.baseline,
  );

  emit({ stage: "done", label: "Sync complete", percent: 100 });
  return {
    summary: {
      ...mergeSummary,
      addedMedia: addedMedia + addedAssets,
      deletedLocally: totalDeletedLocally,
      conflictsFolded: resolvedConflictNames.length,
      pulledRemote,
      pushedFile,
      skippedUnchanged: !pulledRemote && !pushedFile,
    },
    baseline: nextBaseline,
    counts: {
      blocks: coreAfterTombs.snapshot.blocks.length,
      questions: coreAfterTombs.snapshot.questions.length,
      notes: coreAfterTombs.snapshot.notes.length,
      flashcards: coreAfterTombs.snapshot.flashcards.length,
      highlights: coreAfterTombs.snapshot.pdfHighlights?.length ?? 0,
      media: localMediaMeta.size,
    },
    savedAt: finalSavedAt,
    checksum: effectiveChecksum,
    mtimeMs: finalMtimeMs,
    fileSize: finalSize,
    resolvedConflictNames,
  };
}
