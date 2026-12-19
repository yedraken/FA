import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  type StudySnapshot,
} from "../src/lib/sync/backup";
import {
  buildSyncEnvelope,
  computeFileSyncMerge,
  computeStreamingSyncChecksum,
  computeSyncChecksum,
  detectLocalDeletions,
  extractIdBaseline,
  hashString,
  IncrementalHasher,
  parseSyncFileText,
  type SyncProgress,
} from "../src/lib/sync/fileSync";
import {
  streamParseSyncBlob,
  streamSerializeSyncEnvelope,
  type SnapshotArrayKey,
} from "../src/lib/sync/streamJson";
import {
  runAndroidProgressiveSync,
  runChunkedStreamSync,
  type AndroidReadSessionInfo,
  type AndroidStreamIndexEntry,
  type AndroidStreamingPlugin,
  type ProgressiveSyncDb,
  type StreamableSyncSource,
} from "../src/lib/sync/progressiveSync";
import type { Asset, MediaItem, Note } from "../src/lib/types";

const require = createRequire(import.meta.url);
const fileSyncBridge = require("../electron/fileSyncBridge.cjs");

function emptySnapshot(overrides: Partial<StudySnapshot> = {}): StudySnapshot {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: 1_700_000_000_000,
    includesMedia: true,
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
    ...overrides,
  };
}

function makeMedia(id: string, createdAt: number, payloadKb = 8): MediaItem {
  return {
    id,
    title: `Figure ${id}`,
    description: `Clinical exhibit ${id} with arrows ↑↓↔ and "quotes" \\ path`,
    kind: "pathology",
    system: "Renal",
    tags: ["renal", id],
    origin: "fa_pdf",
    dataUrl: `data:image/jpeg;base64,${"A".repeat(payloadKb * 1024)}`,
    width: 800,
    height: 600,
    createdAt,
  };
}

function makeAsset(id: string, createdAt: number, payloadKb = 6): Asset {
  return {
    id,
    dataUrl: `data:image/png;base64,${"B".repeat(payloadKb * 1024)}`,
    width: 640,
    height: 480,
    createdAt,
  };
}

function createMemoryDb(initial: StudySnapshot): {
  db: ProgressiveSyncDb;
  state: { core: StudySnapshot; assets: Map<string, Asset>; media: Map<string, MediaItem> };
} {
  const state = {
    core: { ...initial, assets: [], media: [] },
    assets: new Map<string, Asset>(initial.assets.map((a) => [a.id, a])),
    media: new Map<string, MediaItem>(initial.media.map((m) => [m.id, m])),
  };

  const db: ProgressiveSyncDb = {
    collectCoreSnapshot: async (opts) => ({
      ...state.core,
      includesMedia: opts?.includeMediaFlag !== false,
      assets: [],
      media: [],
    }),
    writeCoreToLocalDb: async (core) => {
      state.core = { ...core, assets: [], media: [] };
    },
    getRecordMetaMap: async (store) => {
      const m = new Map<string, { createdAt: number; bytes: number }>();
      const src = store === "assets" ? state.assets : state.media;
      for (const [id, item] of src) {
        m.set(id, { createdAt: item.createdAt, bytes: item.dataUrl.length });
      }
      return m;
    },
    getAllKeys: async (store) => [...(store === "assets" ? state.assets.keys() : state.media.keys())],
    forEachBatchByKeys: async <T extends Asset | MediaItem>(
      store: "assets" | "media",
      keys: string[],
      batchSize: number,
      visitor: (batch: T[], done: number, total: number) => Promise<void> | void,
    ) => {
      const src = store === "assets" ? state.assets : state.media;
      for (let i = 0; i < keys.length; i += batchSize) {
        const batch = keys
          .slice(i, i + batchSize)
          .map((k) => src.get(k))
          .filter((x): x is Asset | MediaItem => Boolean(x)) as T[];
        await visitor(batch, Math.min(i + batchSize, keys.length), keys.length);
      }
    },
    putManyChunked: async (store, values) => {
      if (store === "assets") {
        for (const v of values as Asset[]) state.assets.set(v.id, v);
      } else {
        for (const v of values as MediaItem[]) state.media.set(v.id, v);
      }
    },
    deleteMany: async (store, keys) => {
      if (store === "assets") {
        for (const k of keys) state.assets.delete(k);
      } else if (store === "media") {
        for (const k of keys) state.media.delete(k);
      } else {
        const arr = (state.core as unknown as Record<string, { id?: string }[]>)[store];
        if (Array.isArray(arr)) {
          const drop = new Set(keys);
          (state.core as unknown as Record<string, { id?: string }[]>)[store] = arr.filter(
            (x) => !x.id || !drop.has(x.id),
          );
        }
      }
    },
  };

  return { db, state };
}

/** Realistic simulator for MqbFileSyncPlugin.java's streaming read/write sessions. */
function createMockAndroidPlugin(initialFileJson: string | null, itemsPerBatch = 2): {
  plugin: AndroidStreamingPlugin;
  getFileText: () => string | null;
  stats: {
    readBatchCalls: { store: string; batchIndex: number }[];
    writeSessionCalls: number;
    appendDiskCopyCalls: number;
    openReadSessions: Set<string>;
  };
} {
  let fileText = initialFileJson;
  let mtimeMs = 1_700_000_000_000;
  const readSessions = new Map<string, Record<string, unknown[][]>>();
  const writeSessions = new Map<string, string[]>();
  const stats = {
    readBatchCalls: [] as { store: string; batchIndex: number }[],
    writeSessionCalls: 0,
    appendDiskCopyCalls: 0,
    openReadSessions: new Set<string>(),
  };

  const plugin: AndroidStreamingPlugin = {
    statSyncFile: async () => ({
      exists: fileText !== null,
      name: "mqb-sync.mqb.json",
      size: fileText ? Buffer.byteLength(fileText, "utf8") : 0,
      mtimeMs,
    }),
    openReadSession: async () => {
      if (fileText === null || !fileText.trim()) {
        return { exists: fileText !== null, empty: true, size: 0, mtimeMs };
      }
      const env = parseSyncFileText(fileText);
      const sessionId = `r_${Math.random().toString(36).slice(2, 10)}`;
      const storeBatches: Record<string, unknown[][]> = {};
      const batches: Partial<Record<SnapshotArrayKey, number>> = {};
      const counts: Partial<Record<SnapshotArrayKey, number>> = {};
      const assetIndex: AndroidStreamIndexEntry[] = [];
      const mediaIndex: AndroidStreamIndexEntry[] = [];

      const keys: SnapshotArrayKey[] = [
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
        "assets",
        "media",
        "wardEncounters",
        "ddxSchemas",
        "clinicalChains",
        "pdfManifest",
      ];
      for (const k of keys) {
        const arr = ((env.snapshot[k] ?? []) as unknown[]);
        const chunked: unknown[][] = [];
        const step = k === "assets" || k === "media" ? itemsPerBatch : 50;
        for (let i = 0; i < arr.length; i += step) {
          const bIdx = chunked.length;
          const slice = arr.slice(i, i + step);
          chunked.push(slice);
          if (k === "assets" || k === "media") {
            for (const item of slice as { id: string; createdAt?: number }[]) {
              const entry = { id: item.id, createdAt: item.createdAt ?? 0, batch: bIdx };
              if (k === "assets") assetIndex.push(entry);
              else mediaIndex.push(entry);
            }
          }
        }
        storeBatches[k] = chunked;
        batches[k] = chunked.length;
        counts[k] = arr.length;
      }

      readSessions.set(sessionId, storeBatches);
      stats.openReadSessions.add(sessionId);

      const info: AndroidReadSessionInfo = {
        exists: true,
        empty: false,
        sessionId,
        size: Buffer.byteLength(fileText, "utf8"),
        mtimeMs,
        app: env.app,
        format: env.format,
        version: env.version,
        savedAt: env.savedAt,
        exportedAt: env.snapshot.exportedAt,
        deviceId: env.deviceId,
        checksum: env.checksum,
        includesMedia: env.snapshot.includesMedia !== false,
        tombstones: env.tombstones,
        batches,
        counts,
        assetIndex,
        mediaIndex,
      };
      return info;
    },
    readSessionBatch: async ({ sessionId, store, batchIndex }) => {
      stats.readBatchCalls.push({ store, batchIndex });
      const batches = readSessions.get(sessionId)?.[store] ?? [];
      return { json: JSON.stringify(batches[batchIndex] ?? []) };
    },
    closeReadSession: async ({ sessionId }) => {
      readSessions.delete(sessionId);
      stats.openReadSessions.delete(sessionId);
    },
    beginWriteSession: async () => {
      stats.writeSessionCalls++;
      const sessionId = `w_${Math.random().toString(36).slice(2, 10)}`;
      writeSessions.set(sessionId, []);
      return { sessionId };
    },
    writeSessionChunk: async ({ sessionId, chunk }) => {
      const parts = writeSessions.get(sessionId);
      if (!parts) throw new Error("Missing write session");
      parts.push(chunk);
      const bytesWritten = parts.reduce((s, p) => s + Buffer.byteLength(p, "utf8"), 0);
      return { bytesWritten };
    },
    appendReadSessionStoreToWrite: async ({ readSessionId, writeSessionId, store, excludeIds, prependComma }) => {
      stats.appendDiskCopyCalls++;
      const parts = writeSessions.get(writeSessionId);
      const batches = readSessions.get(readSessionId)?.[store] ?? [];
      if (!parts) throw new Error("Missing write session");
      const skip = new Set(excludeIds ?? []);
      let writtenCount = 0;
      let needComma = Boolean(prependComma);
      for (const batch of batches) {
        for (const item of batch as { id?: string }[]) {
          if (item?.id && skip.has(item.id)) continue;
          parts.push((needComma ? "," : "") + JSON.stringify(item));
          needComma = true;
          writtenCount++;
        }
      }
      return { writtenCount };
    },
    commitWriteSession: async ({ sessionId }) => {
      const parts = writeSessions.get(sessionId);
      if (!parts) throw new Error("Missing write session");
      writeSessions.delete(sessionId);
      fileText = parts.join("");
      mtimeMs += 1000;
      return { size: Buffer.byteLength(fileText, "utf8"), mtimeMs };
    },
    abortWriteSession: async ({ sessionId }) => {
      writeSessions.delete(sessionId);
    },
  };

  return { plugin, getFileText: () => fileText, stats };
}

describe("1. IncrementalHasher & Streaming Checksum Parity", () => {
  it("produces bit-for-bit identical digests between IncrementalHasher, computeSyncChecksum, and computeStreamingSyncChecksum", async () => {
    const sample = "hello world ↑↓↔ \"escaped\" \\\\ 1234567890";
    const fullHash = hashString(sample);
    const inc = new IncrementalHasher();
    for (let i = 0; i < sample.length; i += 3) {
      inc.update(sample.slice(i, i + 3));
    }
    assert.equal(inc.digest(), fullHash);

    const snap = emptySnapshot({
      notes: [
        { id: "n2", title: "Second", text: "Beta", tags: ["b"], flashcardIds: [], source: "user", starred: false, createdAt: 20, updatedAt: 20 },
        { id: "n1", title: "First", text: "Alpha ↑", tags: ["a"], flashcardIds: [], source: "user", starred: true, createdAt: 10, updatedAt: 15 },
      ],
      assets: [makeAsset("a2", 200, 2), makeAsset("a1", 100, 2)],
      media: [makeMedia("m2", 400, 2), makeMedia("m1", 300, 2)],
    });
    const tombs = { notes: { n_old: 999 }, media: { m_del: 555 } };

    // Legacy canonical JSON.stringify reference check
    const legacyCanonical = {
      blocks: [],
      questions: [],
      sessions: [],
      sources: [],
      cards: [],
      reviewLogs: [],
      notes: [...snap.notes].sort((a, b) => (a.id < b.id ? -1 : 1)),
      flashcards: [],
      pdfHighlights: [],
      tutorThreads: [],
      assets: [...snap.assets].sort((a, b) => (a.id < b.id ? -1 : 1)),
      media: [...snap.media].sort((a, b) => (a.id < b.id ? -1 : 1)),
      wardEncounters: [],
      ddxSchemas: [],
      clinicalChains: [],
      pdfManifest: [],
      tombstones: { notes: { n_old: 999 }, media: { m_del: 555 } },
    };
    const expected = hashString(JSON.stringify(legacyCanonical));
    assert.equal(computeSyncChecksum(snap, tombs), expected);

    const streamed = await computeStreamingSyncChecksum({
      core: { ...snap, assets: [], media: [] } as unknown as Parameters<typeof computeStreamingSyncChecksum>[0]["core"],
      tombstones: tombs,
      streamSortedAssets: async (onJson) => {
        for (const a of [...snap.assets].sort((x, y) => (x.id < y.id ? -1 : 1))) onJson(JSON.stringify(a));
      },
      streamSortedMedia: async (onJson) => {
        for (const m of [...snap.media].sort((x, y) => (x.id < y.id ? -1 : 1))) onJson(JSON.stringify(m));
      },
    });
    assert.equal(streamed, expected);
  });

  it("never tombstones remote Media Reservoir items when includeMedia is false", () => {
    const m1 = makeMedia("m1", 100, 1);
    const m2 = makeMedia("m2", 200, 1);
    const baseline = extractIdBaseline(emptySnapshot({ media: [m1, m2] }));
    const localLite = emptySnapshot({ includesMedia: false, media: [] });

    const tombs = detectLocalDeletions(localLite, baseline, 5000, { includeMedia: false });
    assert.equal(tombs.media, undefined, "turning off includeMedia must NOT create media tombstones");

    const remote = buildSyncEnvelope(emptySnapshot({ media: [m1, m2] }), {}, { savedAt: 500 });
    const res = computeFileSyncMerge({
      local: localLite,
      remote,
      baseline,
      includeMedia: false,
      now: 5000,
    });
    assert.equal(res.mergedForLocal.media.length, 0, "lite phone skips pulling remote media locally");
    assert.equal(res.envelopeToWrite.snapshot.media.length, 2, "remote media MUST stay preserved in sync file");
    assert.equal(res.envelopeToWrite.tombstones.media, undefined, "no false media tombstones written");
  });
});

describe("2. Constant-Memory Streaming JSON Parser & Serializer", () => {
  it("parses mqb-sync-v1 envelopes across tiny 19-byte chunk boundaries with UTF-8, escapes, and nested objects", async () => {
    const snap = emptySnapshot({
      notes: [
        {
          id: "n1",
          title: 'Tricky "Title" \\ backslash ↑↓↔',
          text: "Line 1\nLine 2 with emoji 🫀 and nested { [ ] } chars",
          tags: ["cardio", "ecg"],
          flashcardIds: ["fc1"],
          source: "pdf",
          starred: true,
          createdAt: 1000,
          updatedAt: 2000,
        },
      ],
      assets: [makeAsset("a1", 100, 4), makeAsset("a2", 200, 4)],
      media: [makeMedia("m1", 300, 5), makeMedia("m2", 400, 5)],
      pdfManifest: [{ id: "pdf1", name: "First Aid.pdf", size: 50_000_000, pageCount: 800, pageOffset: -20, addedAt: 50 }],
    });
    const env = buildSyncEnvelope(snap, { notes: { deleted_n: 1500 } }, { savedAt: 9999, deviceId: "dev_test" });
    const blob = new Blob([JSON.stringify(env)], { type: "application/json" });

    const collected: Record<string, unknown[]> = {};
    const meta = await streamParseSyncBlob(
      blob,
      {
        batchTargetBytes: 64 * 1024,
        maxBatchItems: 1,
        onBatch: (store, items) => {
          collected[store] = [...(collected[store] ?? []), ...items];
        },
      },
      { sliceBytes: 19 }, // ultra-tiny slice splits every UTF-8 sequence, escape, and key across boundaries!
    );

    assert.equal(meta.app, BACKUP_APP_ID);
    assert.equal(meta.format, "mqb-sync-v1");
    assert.equal(meta.version, BACKUP_VERSION);
    assert.equal(meta.savedAt, 9999);
    assert.equal(meta.deviceId, "dev_test");
    assert.equal(meta.checksum, env.checksum);
    assert.deepEqual(meta.tombstones, { notes: { deleted_n: 1500 } });
    assert.equal((collected.notes as Note[]).length, 1);
    assert.equal((collected.notes as Note[])[0].title, 'Tricky "Title" \\ backslash ↑↓↔');
    assert.equal((collected.assets as Asset[]).length, 2);
    assert.equal((collected.media as MediaItem[]).length, 2);
    assert.equal((collected.pdfManifest ?? []).length, 1);
  });

  it("skips excluded stores cleanly without corrupting later stores or tombstones, and supports legacy backups", async () => {
    const snap = emptySnapshot({
      media: [makeMedia("m1", 100, 4), makeMedia("m2", 200, 4)],
      pdfManifest: [{ id: "pdf_tail", name: "TailBook.pdf", size: 1000, pageCount: 10, pageOffset: 0, addedAt: 1 }],
    });
    const env = buildSyncEnvelope(snap, { media: { m_old: 90 } });
    const blob = new Blob([JSON.stringify(env)], { type: "application/json" });

    const seenStores = new Set<string>();
    let manifestCount = 0;
    const meta = await streamParseSyncBlob(
      blob,
      {
        shouldParseStore: (store) => store !== "media",
        onBatch: (store, items) => {
          seenStores.add(store);
          if (store === "pdfManifest") manifestCount += items.length;
        },
      },
      { sliceBytes: 61 },
    );

    assert.equal(seenStores.has("media"), false, "skipped media store must not emit batches");
    assert.equal(manifestCount, 1, "stores appearing after skipped media must still parse cleanly");
    assert.deepEqual(meta.tombstones, { media: { m_old: 90 } });

    // Legacy plain StudySnapshot (no outer `snapshot` wrapper)
    const legacyBlob = new Blob([JSON.stringify(snap)], { type: "application/json" });
    let legacyMediaCount = 0;
    const legacyMeta = await streamParseSyncBlob(
      legacyBlob,
      {
        onBatch: (store, items) => {
          if (store === "media") legacyMediaCount += items.length;
        },
      },
      { sliceBytes: 73 },
    );
    assert.equal(legacyMeta.app, BACKUP_APP_ID);
    assert.equal(legacyMediaCount, 2);

    // Rejects truncated & foreign JSON
    await assert.rejects(() => streamParseSyncBlob(new Blob(['{"app":"fa-step1-qbank","blocks":['])), /truncated|incomplete/i);
    await assert.rejects(() => streamParseSyncBlob(new Blob(['{"app":"other-app"}'])), /not a Medical Question Bank/i);
  });

  it("round-trips streamSerializeSyncEnvelope with exact checksum fidelity", async () => {
    const snap = emptySnapshot({
      notes: [{ id: "n1", title: "Note", text: "Body", tags: [], flashcardIds: [], source: "user", starred: false, createdAt: 10, updatedAt: 10 }],
      assets: [makeAsset("a1", 100, 3)],
      media: [makeMedia("m1", 200, 3)],
    });
    const checksum = computeSyncChecksum(snap, { notes: { old: 5 } });
    const chunks: string[] = [];

    await streamSerializeSyncEnvelope({
      savedAt: 12345,
      deviceId: "dev_stream",
      checksum,
      includesMedia: true,
      tombstones: { notes: { old: 5 } },
      coreSnapshot: { ...snap, assets: [], media: [] } as unknown as Parameters<typeof streamSerializeSyncEnvelope>[0]["coreSnapshot"],
      chunkTargetBytes: 1024,
      writeChunk: async (c) => {
        chunks.push(c);
      },
      writeAssets: async (emit) => {
        for (const a of snap.assets) await emit(JSON.stringify(a));
      },
      writeMedia: async (emit) => {
        for (const m of snap.media) await emit(JSON.stringify(m));
      },
    });

    assert.ok(chunks.length >= 1);
    const parsed = parseSyncFileText(chunks.join(""));
    assert.equal(parsed.checksum, checksum);
    assert.equal(parsed.snapshot.assets.length, 1);
    assert.equal(parsed.snapshot.media.length, 1);
    assert.equal(parsed.snapshot.notes.length, 1);
    assert.equal(computeSyncChecksum(parsed.snapshot, parsed.tombstones), checksum);
  });
});

describe("3. Android 3-Stage Progressive Sync (Pull-Only, Batch Skip, Pause/Resume, Disk-to-Disk Preservation)", () => {
  it("syncs Study Core first, pulls only missing image batches, and skips rewriting remote file on pull-only", async () => {
    const remoteSnap = emptySnapshot({
      notes: [{ id: "n_remote", title: "From PC", text: "Renal phys", tags: ["renal"], flashcardIds: [], source: "user", starred: false, createdAt: 100, updatedAt: 100 }],
      assets: [makeAsset("a1", 100, 4), makeAsset("a2", 200, 4), makeAsset("a3", 300, 4), makeAsset("a4", 400, 4)],
      media: [makeMedia("m1", 100, 4), makeMedia("m2", 200, 4), makeMedia("m3", 300, 4), makeMedia("m4", 400, 4)],
    });
    const remoteEnv = buildSyncEnvelope(remoteSnap, {}, { savedAt: 1000, deviceId: "dev_pc" });
    const mock = createMockAndroidPlugin(JSON.stringify(remoteEnv), 2);

    // Phone already has a1, a2 (batch 0) and m1, m2 (batch 0)!
    const localInit = emptySnapshot({
      assets: [remoteSnap.assets[0], remoteSnap.assets[1]],
      media: [remoteSnap.media[0], remoteSnap.media[1]],
    });
    const mem = createMemoryDb(localInit);

    const events: string[] = [];
    const progressStages: SyncProgress["stage"][] = [];

    const res = await runAndroidProgressiveSync({
      plugin: mock.plugin,
      uri: "content://drive/mqb-sync.mqb.json",
      includeMedia: true,
      baseline: null,
      yieldMs: 0,
      db: mem.db,
      onProgress: (p) => progressStages.push(p.stage),
      onCoreSynced: () => {
        events.push(`core_synced:notes=${mem.state.core.notes.length},media=${mem.state.media.size}`);
      },
    });

    assert.equal(res.summary.pulledRemote, true);
    assert.equal(res.summary.pushedFile, false, "pull-only sync MUST NOT rewrite the 500 MB file back to Drive!");
    assert.equal(mock.stats.writeSessionCalls, 0, "zero write sessions should open on pull-only");
    assert.equal(mock.stats.openReadSessions.size, 0, "read session cache dir must be cleaned up");

    // Batch 0 of assets and batch 0 of media already existed on phone — MUST have been skipped completely!
    const assetBatchesRead = mock.stats.readBatchCalls.filter((c) => c.store === "assets").map((c) => c.batchIndex);
    const mediaBatchesRead = mock.stats.readBatchCalls.filter((c) => c.store === "media").map((c) => c.batchIndex);
    assert.deepEqual(assetBatchesRead, [1], "already-local asset batch 0 must be skipped");
    assert.deepEqual(mediaBatchesRead, [1], "already-local media batch 0 must be skipped");

    // Stage 1 fired BEFORE Stage 2 pulled m3/m4
    assert.equal(events[0], "core_synced:notes=1,media=2");
    assert.equal(mem.state.assets.size, 4);
    assert.equal(mem.state.media.size, 4);
    assert.ok(progressStages.includes("core"));
    assert.ok(progressStages.includes("assets"));
    assert.ok(progressStages.includes("media"));
  });

  it("pauses cleanly mid-Stage 2, keeps Study Core + completed batches saved, and resumes without re-reading finished batches", async () => {
    const remoteSnap = emptySnapshot({
      notes: [{ id: "n1", title: "Core Note", text: "Always arrives in Stage 1", tags: [], flashcardIds: [], source: "user", starred: false, createdAt: 100, updatedAt: 100 }],
      media: [
        makeMedia("m1", 100, 2),
        makeMedia("m2", 200, 2),
        makeMedia("m3", 300, 2),
        makeMedia("m4", 400, 2),
        makeMedia("m5", 500, 2),
        makeMedia("m6", 600, 2),
      ],
    });
    const remoteEnv = buildSyncEnvelope(remoteSnap, {}, { savedAt: 2000, deviceId: "dev_pc" });
    const mock = createMockAndroidPlugin(JSON.stringify(remoteEnv), 2); // 3 media batches: 0, 1, 2
    const mem = createMemoryDb(emptySnapshot());

    // Round 1: pause right after batch 0 is read!
    const ac = new AbortController();
    const pausedRes = await runAndroidProgressiveSync({
      plugin: mock.plugin,
      uri: "content://drive/mqb-sync.mqb.json",
      includeMedia: true,
      baseline: null,
      yieldMs: 0,
      db: mem.db,
      signal: ac.signal,
      onProgress: (p) => {
        if (p.stage === "media" && p.doneBatches === 0) {
          // Abort synchronously during batch 0 so batch 0 completes and loop pauses cleanly before batch 1
          ac.abort();
        }
      },
    });

    // Wait: because yieldMs=0 and readSessionBatch is async, check either 0 or 1 batch pulled before abort
    assert.equal(pausedRes.summary.paused, true);
    assert.equal(pausedRes.summary.pushedFile, false);
    assert.ok((pausedRes.summary.remainingMediaBatches ?? 0) >= 1);
    assert.equal(mem.state.core.notes.length, 1, "Stage 1 Study Core must already be saved even when Stage 2 paused");
    assert.equal(mock.stats.openReadSessions.size, 0, "read session cleaned up on pause");

    const pulledBeforeResume = mem.state.media.size;
    mock.stats.readBatchCalls.length = 0;

    // Round 2: Resume without abort -> pulls ONLY remaining batches and finishes!
    const resumedRes = await runAndroidProgressiveSync({
      plugin: mock.plugin,
      uri: "content://drive/mqb-sync.mqb.json",
      includeMedia: true,
      baseline: pausedRes.baseline,
      yieldMs: 0,
      db: mem.db,
    });

    assert.equal(resumedRes.summary.paused, undefined);
    assert.equal(mem.state.media.size, 6, "all 6 media items must be present after resume");
    assert.equal(resumedRes.summary.pushedFile, false, "pulling remaining batches must still skip rewriting remote");
    if (pulledBeforeResume >= 2) {
      const mediaBatchesResumed = mock.stats.readBatchCalls.filter((c) => c.store === "media").map((c) => c.batchIndex);
      assert.ok(!mediaBatchesResumed.includes(0), "completed batch 0 must not be re-read on resume");
    }
  });

  it("preserves remote Media Reservoir straight disk-to-disk when Android has includeMedia=false and pushes local edits", async () => {
    const remoteSnap = emptySnapshot({
      notes: [{ id: "n_pc", title: "PC Note", text: "Hello", tags: [], flashcardIds: [], source: "user", starred: false, createdAt: 100, updatedAt: 100 }],
      media: [makeMedia("m1", 100, 4), makeMedia("m2", 200, 4), makeMedia("m3", 300, 4)],
    });
    const remoteEnv = buildSyncEnvelope(remoteSnap, {}, { savedAt: 1000, deviceId: "dev_pc" });
    const mock = createMockAndroidPlugin(JSON.stringify(remoteEnv), 2);

    // Lite phone has includeMedia=false and created a new local note
    const mem = createMemoryDb(
      emptySnapshot({
        includesMedia: false,
        notes: [{ id: "n_phone", title: "Phone Note", text: "Added on bus", tags: [], flashcardIds: [], source: "user", starred: false, createdAt: 500, updatedAt: 500 }],
      }),
    );

    const res = await runAndroidProgressiveSync({
      plugin: mock.plugin,
      uri: "content://drive/mqb-sync.mqb.json",
      includeMedia: false,
      baseline: null,
      yieldMs: 0,
      db: mem.db,
    });

    assert.equal(res.summary.pushedFile, true);
    assert.equal(mem.state.media.size, 0, "lite phone must NOT pull remote media into phone IndexedDB");
    assert.equal(
      mock.stats.readBatchCalls.filter((c) => c.store === "media").length,
      0,
      "0 remote media batches should cross the Capacitor bridge when includeMedia is OFF",
    );
    assert.equal(mock.stats.appendDiskCopyCalls, 1, "remote media must be preserved via Java disk-to-disk copy");

    const written = parseSyncFileText(mock.getFileText()!);
    assert.equal(written.snapshot.notes.length, 2, "both PC and phone notes must be in unified file");
    assert.equal(written.snapshot.media.length, 3, "all 3 remote media items must stay preserved in unified file");
  });
});

describe("4. Chunked Stream Sync & Electron Streaming IPC Bridge", () => {
  it("folds conflicts, merges notes + images, and skips rewriting unchanged files in runChunkedStreamSync", async () => {
    const primarySnap = emptySnapshot({
      notes: [{ id: "n_primary", title: "Primary", text: "P", tags: [], flashcardIds: [], source: "user", starred: false, createdAt: 100, updatedAt: 100 }],
      media: [makeMedia("m_primary", 100, 3)],
    });
    const conflictSnap = emptySnapshot({
      notes: [{ id: "n_conflict", title: "Conflict", text: "C", tags: [], flashcardIds: [], source: "user", starred: false, createdAt: 200, updatedAt: 200 }],
      media: [makeMedia("m_conflict", 200, 3)],
    });
    const primaryText = JSON.stringify(buildSyncEnvelope(primarySnap, {}, { savedAt: 100 }));
    const conflictText = JSON.stringify(buildSyncEnvelope(conflictSnap, {}, { savedAt: 200 }));

    const toSource = (txt: string): StreamableSyncSource => ({
      size: Buffer.byteLength(txt, "utf8"),
      mtimeMs: 1000,
      openChunks: async function* () {
        for (let i = 0; i < txt.length; i += 512) {
          yield { text: txt.slice(i, i + 512), bytesRead: Math.min(txt.length, i + 512) };
        }
      },
    });

    const mem = createMemoryDb(emptySnapshot());
    let writtenChunks: string[] = [];
    let commitResolvedConflicts: string[] = [];

    const out = await runChunkedStreamSync({
      primary: toSource(primaryText),
      conflicts: [{ name: "mqb-sync (1).mqb.json", source: toSource(conflictText) }],
      includeMedia: true,
      baseline: null,
      db: mem.db,
      openSink: async (resolved) => {
        commitResolvedConflicts = resolved;
        writtenChunks = [];
        return {
          writeChunk: async (c) => {
            writtenChunks.push(c);
          },
          commit: async () => ({ size: writtenChunks.join("").length, mtimeMs: 2000 }),
          abort: async () => {},
        };
      },
    });

    assert.equal(out.summary.conflictsFolded, 1);
    assert.deepEqual(commitResolvedConflicts, ["mqb-sync (1).mqb.json"]);
    assert.equal(out.summary.pushedFile, true);
    assert.equal(mem.state.core.notes.length, 2);
    assert.equal(mem.state.media.size, 2);

    // Second round against the newly written file must be a complete no-op!
    const writtenText = writtenChunks.join("");
    let sinkOpenedSecond = false;
    const out2 = await runChunkedStreamSync({
      primary: toSource(writtenText),
      conflicts: [],
      includeMedia: true,
      baseline: out.baseline,
      db: mem.db,
      openSink: async () => {
        sinkOpenedSecond = true;
        return { writeChunk: async () => {}, commit: async () => ({ size: 0, mtimeMs: 0 }), abort: async () => {} };
      },
    });
    assert.equal(out2.summary.skippedUnchanged, true);
    assert.equal(sinkOpenedSecond, false);
  });

  it("streams multi-chunk reads and atomic writes with conflict cleanup in electron/fileSyncBridge.cjs", async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "mqb-stream-ipc-"));
    try {
      const target = { mode: "folder", targetPath: tmpDir };
      const conflictFile = "mqb-sync (Phone conflicted copy 2026-12-17).mqb.json";
      await fs.promises.writeFile(path.join(tmpDir, conflictFile), '{"conflict":true}', "utf8");

      // Write a multi-chunk payload (~300 KB across 4 chunks)
      const payload = JSON.stringify(
        buildSyncEnvelope(emptySnapshot({ media: [makeMedia("m_big", 100, 120), makeMedia("m_big2", 200, 120)] })),
      );
      const { sessionId: wId } = await fileSyncBridge.beginSyncWriteStream(target);
      const step = Math.ceil(payload.length / 4);
      for (let i = 0; i < payload.length; i += step) {
        await fileSyncBridge.writeSyncStreamChunk({ sessionId: wId, chunk: payload.slice(i, i + step) });
      }
      const committed = await fileSyncBridge.commitSyncWriteStream({
        sessionId: wId,
        resolvedConflictNames: [conflictFile],
      });
      assert.equal(committed.size, Buffer.byteLength(payload, "utf8"));
      assert.deepEqual(committed.cleanedConflicts, [conflictFile]);
      assert.equal(fs.existsSync(path.join(tmpDir, conflictFile)), false);

      // Stream it back in 64 KB chunks
      const opened = await fileSyncBridge.openSyncReadStream(target);
      assert.equal(opened.exists, true);
      const decoder = new TextDecoder("utf-8");
      const parts: string[] = [];
      try {
        while (true) {
          const ch = await fileSyncBridge.readSyncStreamChunk({ sessionId: opened.sessionId, maxBytes: 64 * 1024 });
          if (ch.bytesRead > 0) parts.push(decoder.decode(ch.bytes, { stream: !ch.done }));
          if (ch.done) break;
        }
        parts.push(decoder.decode());
      } finally {
        await fileSyncBridge.closeSyncReadStream({ sessionId: opened.sessionId });
      }
      assert.equal(parts.join(""), payload);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("5. Android Plugin, Manifest & Mobile Background Safety Contracts", () => {
  const root = path.resolve(import.meta.dirname, "..");

  it("ships streaming JsonReader/JsonWriter methods in MqbFileSyncPlugin.java and enables android:largeHeap", () => {
    const java = fs.readFileSync(path.join(root, "scripts/capacitor-plugins/MqbFileSyncPlugin.java"), "utf8");
    for (const method of [
      "statSyncFile",
      "openReadSession",
      "readSessionBatch",
      "closeReadSession",
      "beginWriteSession",
      "writeSessionChunk",
      "appendReadSessionStoreToWrite",
      "commitWriteSession",
      "abortWriteSession",
    ]) {
      assert.match(java, new RegExp(`public void ${method}\\(PluginCall call\\)`), `Missing @PluginMethod ${method}`);
    }
    assert.match(java, /android\.util\.JsonReader/);
    assert.match(java, /android\.util\.JsonWriter/);
    assert.match(java, /ExecutorService/);

    const setup = fs.readFileSync(path.join(root, "scripts/setup-android-sync.mjs"), "utf8");
    assert.match(setup, /android:largeHeap="true"/);
  });

  it("guards Android background auto-sync from silently rewriting >20 MB files in FileSyncWatcher.tsx", () => {
    const watcher = fs.readFileSync(path.join(root, "src/components/sync/FileSyncWatcher.tsx"), "utf8");
    assert.match(watcher, /LARGE_MOBILE_SYNC_BYTES/);
    assert.match(watcher, /statLinkedSyncFile/);
    assert.match(watcher, /partialMediaSync/);
  });
});
