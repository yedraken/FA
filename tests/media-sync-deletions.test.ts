import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "fake-indexeddb/auto";
import { BACKUP_APP_ID, BACKUP_VERSION, type StudySnapshot } from "../src/lib/sync/backup";
import {
  clearExplicitDeletion,
  clearExplicitDeletions,
  loadExplicitDeletions,
  recordExplicitDeletion,
} from "../src/lib/sync/explicitDeletions";
import {
  buildSyncEnvelope,
  computeFileSyncMerge,
  parseSyncFileText,
} from "../src/lib/sync/fileSync";
import {
  runChunkedStreamSync,
  type ProgressiveSyncDb,
  type StreamableSyncSource,
} from "../src/lib/sync/progressiveSync";
import { exchange } from "../src/lib/sync/journal";
import { clearStores, deleteOne, getOne, putOne } from "../src/lib/db/qbankDb";
import type { Asset, MediaItem } from "../src/lib/types";

function emptySnapshot(overrides: Partial<StudySnapshot> = {}): StudySnapshot {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: 1000,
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

function makeMedia(id: string, createdAt: number): MediaItem {
  return {
    id,
    title: `Figure ${id}`,
    description: `Description for ${id}`,
    kind: "histology",
    system: "Cardiovascular",
    tags: ["test"],
    origin: "upload",
    dataUrl: `data:image/png;base64,${"A".repeat(256)}`,
    width: 320,
    height: 240,
    createdAt,
  };
}

function toSource(txt: string, mtimeMs = 1000): StreamableSyncSource {
  return {
    size: Buffer.byteLength(txt, "utf8"),
    mtimeMs,
    openChunks: async function* () {
      for (let i = 0; i < txt.length; i += 512) {
        yield { text: txt.slice(i, i + 512), bytesRead: Math.min(txt.length, i + 512) };
      }
    },
  };
}

function createMemoryDb(initial: StudySnapshot): {
  db: ProgressiveSyncDb;
  state: { core: StudySnapshot; assets: Map<string, Asset>; media: Map<string, MediaItem> };
} {
  const state = {
    core: emptySnapshot({ ...initial, assets: [], media: [] }),
    assets: new Map<string, Asset>((initial.assets ?? []).map((a) => [a.id, a])),
    media: new Map<string, MediaItem>((initial.media ?? []).map((m) => [m.id, m])),
  };
  const db: ProgressiveSyncDb = {
    collectCoreSnapshot: async (opts) => ({ ...state.core, includesMedia: opts?.includeMediaFlag !== false }),
    writeCoreToLocalDb: async (core) => {
      state.core = { ...core, assets: [], media: [] };
    },
    getRecordMetaMap: async (store) => {
      const m = new Map<string, { createdAt: number; bytes: number }>();
      const src = store === "assets" ? state.assets : state.media;
      for (const [id, item] of src) m.set(id, { createdAt: item.createdAt ?? 0, bytes: item.dataUrl?.length ?? 0 });
      return m;
    },
    getAllKeys: async (store) => [...(store === "assets" ? state.assets.keys() : state.media.keys())],
    forEachBatchByKeys: async (store, keys, batchSize, visitor) => {
      const src = store === "assets" ? state.assets : state.media;
      for (let i = 0; i < keys.length; i += batchSize) {
        const batch = keys
          .slice(i, i + batchSize)
          .map((k) => src.get(k))
          .filter(Boolean);
        await visitor(batch as never[], Math.min(i + batchSize, keys.length), keys.length);
      }
    },
    putManyChunked: async (store, values) => {
      const target = store === "assets" ? state.assets : state.media;
      for (const v of values) target.set(v.id, v as never);
    },
    deleteMany: async (store, keys) => {
      if (store === "media") {
        for (const k of keys) state.media.delete(k);
        return;
      }
      if (store === "assets") {
        for (const k of keys) state.assets.delete(k);
        return;
      }
      const arr = (state.core as unknown as Record<string, { id: string }[]>)[store];
      if (Array.isArray(arr)) {
        const drop = new Set(keys);
        (state.core as unknown as Record<string, unknown>)[store] = arr.filter((x) => !drop.has(x.id));
      }
    },
  };
  return { db, state };
}

describe("Media Reservoir deletions across all sync pipelines", () => {
  it("runChunkedStreamSync removes deleted Media Reservoir images from the sync file and propagates deletions to other devices", async () => {
    const m1 = makeMedia("m_del", 100);
    const m2 = makeMedia("m_keep", 200);
    const devA = createMemoryDb(emptySnapshot({ media: [m1, m2] }));
    const devB = createMemoryDb(emptySnapshot({ media: [m1, m2] }));

    let remoteText = "";
    const captureSink = async () => {
      const chunks: string[] = [];
      return {
        writeChunk: async (c: string) => {
          chunks.push(c);
        },
        commit: async () => {
          remoteText = chunks.join("");
          return { size: Buffer.byteLength(remoteText, "utf8"), mtimeMs: Date.now() };
        },
        abort: async () => {},
      };
    };

    // Initial sync establishes baseline with [m_del, m_keep]
    const initOut = await runChunkedStreamSync({
      primary: null,
      includeMedia: true,
      baseline: null,
      now: 1000,
      db: devA.db,
      openSink: captureSink,
    });
    assert.equal(initOut.summary.pushedFile, true);
    assert.equal(parseSyncFileText(remoteText).snapshot.media.length, 2);

    // User deletes m_del from Media Reservoir on Device A
    devA.state.media.delete("m_del");

    // Next streaming sync MUST NOT resurrect m_del locally and MUST remove it from the sync file
    const afterDel = await runChunkedStreamSync({
      primary: toSource(remoteText, 1000),
      includeMedia: true,
      baseline: initOut.baseline,
      now: 5000,
      db: devA.db,
      openSink: captureSink,
    });
    assert.equal(devA.state.media.has("m_del"), false, "m_del must NOT be resurrected on Device A");
    assert.equal(devA.state.media.has("m_keep"), true);
    assert.equal(afterDel.summary.pushedFile, true, "sync file must be rewritten without m_del");

    const parsedRemote = parseSyncFileText(remoteText);
    assert.deepEqual(parsedRemote.snapshot.media.map((m) => m.id), ["m_keep"]);
    assert.equal(parsedRemote.tombstones.media?.["m_del"], 5000);

    // Follow-up sync on Device A with no further edits must be a clean no-op
    let reopened = false;
    const noopOut = await runChunkedStreamSync({
      primary: toSource(remoteText, 5000),
      includeMedia: true,
      baseline: afterDel.baseline,
      now: 6000,
      db: devA.db,
      openSink: async () => {
        reopened = true;
        return captureSink();
      },
    });
    assert.equal(noopOut.summary.skippedUnchanged, true);
    assert.equal(reopened, false);

    // Device B (which still has both m_del and m_keep) syncs -> deletes m_del locally
    const devBOut = await runChunkedStreamSync({
      primary: toSource(remoteText, 5000),
      includeMedia: true,
      baseline: initOut.baseline,
      now: 7000,
      db: devB.db,
      openSink: captureSink,
    });
    assert.equal(devB.state.media.has("m_del"), false, "Device B must remove tombstoned image");
    assert.equal(devB.state.media.has("m_keep"), true);
    assert.equal(devBOut.summary.deletedLocally, 1);
  });

  it("explicitDeletions removes deleted media even with null baseline (first Drive merge / relinked folder) and in lite mode without touching unpulled remote images", async () => {
    const m1 = makeMedia("m_explicit", 100);
    const m2 = makeMedia("m_unpulled_1", 200);
    const m3 = makeMedia("m_unpulled_2", 300);
    const remoteEnv = buildSyncEnvelope(emptySnapshot({ media: [m1, m2, m3] }), {}, { savedAt: 500 });
    const remoteText = JSON.stringify(remoteEnv);

    // Case A: Full sync with null baseline (e.g. first Drive merge after deleting m_explicit)
    const devFull = createMemoryDb(emptySnapshot({ media: [m2, m3] }));
    const chunksA: string[] = [];
    const outFull = await runChunkedStreamSync({
      primary: toSource(remoteText, 500),
      includeMedia: true,
      baseline: null,
      explicitDeletions: { media: { m_explicit: 5000 } },
      now: 6000,
      db: devFull.db,
      openSink: async () => ({
        writeChunk: async (c) => {
          chunksA.push(c);
        },
        commit: async () => ({ size: chunksA.join("").length, mtimeMs: 6000 }),
        abort: async () => {},
      }),
    });
    assert.equal(devFull.state.media.has("m_explicit"), false);
    assert.equal(outFull.summary.pushedFile, true);
    const parsedA = parseSyncFileText(chunksA.join(""));
    assert.deepEqual(parsedA.snapshot.media.map((m) => m.id).sort(), ["m_unpulled_1", "m_unpulled_2"]);
    assert.equal(parsedA.tombstones.media?.["m_explicit"], 5000);

    // Case B: Lite device (includeMedia: false) explicitly deletes m_explicit — MUST remove ONLY m_explicit while keeping unpulled m2 & m3!
    const devLite = createMemoryDb(emptySnapshot({ includesMedia: false, media: [] }));
    const chunksB: string[] = [];
    const outLite = await runChunkedStreamSync({
      primary: toSource(remoteText, 500),
      includeMedia: false,
      baseline: null,
      explicitDeletions: { media: { m_explicit: 5000 } },
      now: 6000,
      db: devLite.db,
      openSink: async () => ({
        writeChunk: async (c) => {
          chunksB.push(c);
        },
        commit: async () => ({ size: chunksB.join("").length, mtimeMs: 6000 }),
        abort: async () => {},
      }),
    });
    assert.equal(outLite.summary.pushedFile, true);
    const parsedB = parseSyncFileText(chunksB.join(""));
    assert.deepEqual(parsedB.snapshot.media.map((m) => m.id).sort(), ["m_unpulled_1", "m_unpulled_2"]);
    assert.equal(parsedB.tombstones.media?.["m_explicit"], 5000);

    // Pure computeFileSyncMerge also respects explicitDeletions in lite mode without tombstoning unpulled media
    const pureRes = computeFileSyncMerge({
      local: emptySnapshot({ includesMedia: false, media: [] }),
      remote: remoteEnv,
      baseline: null,
      explicitDeletions: { media: { m_explicit: 5000 } },
      includeMedia: false,
      now: 6000,
    });
    assert.deepEqual(pureRes.envelopeToWrite.snapshot.media.map((m) => m.id).sort(), ["m_unpulled_1", "m_unpulled_2"]);
    assert.equal(pureRes.envelopeToWrite.tombstones.media?.["m_explicit"], 5000);
    assert.equal(pureRes.envelopeToWrite.tombstones.media?.["m_unpulled_1"], undefined);
  });

  it("explicitDeletions ledger persists, clears on re-save, and resets cleanly on clearExplicitDeletions", () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    Object.assign(globalThis, {
      window: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
          removeItem: (k: string) => store.delete(k),
        },
      },
    });
    try {
      const now = Date.now();
      recordExplicitDeletion("media", "m1", now - 1000);
      recordExplicitDeletion("notes", "n1", now - 500);
      assert.deepEqual(loadExplicitDeletions(now), { media: { m1: now - 1000 }, notes: { n1: now - 500 } });

      clearExplicitDeletion("media", "m1", now);
      assert.deepEqual(loadExplicitDeletions(now), { notes: { n1: now - 500 } });

      clearExplicitDeletions(["notes"], now);
      assert.deepEqual(loadExplicitDeletions(now), {});
    } finally {
      Object.assign(globalThis, { window: prevWindow });
    }
  });

  it("journal sync deletes Media Reservoir images on another device even if that device pulled the image earlier", async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const { STUDY_STORES } = await import("../src/lib/db/qbankDb");
    const folder = new Map<string, string>();
    const makeTarget = (id: string) => ({
      id,
      names: new Set<string>(folder.keys()),
      read: async (n: string) => folder.get(n)!,
      write: async (n: string, t: string) => {
        folder.set(n, t);
      },
    });

    const setDevice = (devId: string) => {
      const ls = new Map<string, string>([["fa-qbank:device-id", devId]]);
      Object.assign(globalThis, {
        window: {
          localStorage: {
            getItem: (k: string) => ls.get(k) ?? null,
            setItem: (k: string, v: string) => ls.set(k, v),
            removeItem: (k: string) => ls.delete(k),
          },
        },
      });
    };

    try {
      await clearStores(STUDY_STORES);
      setDevice("dev_a");
      const m1 = makeMedia("m_journal_del", 100);
      await putOne("media", m1);
      await exchange(makeTarget("j1"), true);

      // Snapshot folder after batch 1 (before Device A deletes m1)
      const batch1Only = new Map<string, string>(folder);

      // Device A deletes m1 and publishes batch 2 (deletion timestamp is earlier than Device B's later pull!)
      await deleteOne("media", "m_journal_del");
      await exchange(makeTarget("j1"), true);

      // Fresh Device B pulls batch 1 first (records a local pull timestamp newer than Device A's delete timestamp)
      await clearStores(STUDY_STORES);
      setDevice("dev_b");
      await exchange(
        {
          id: "j1",
          names: new Set<string>(batch1Only.keys()),
          read: async (n: string) => batch1Only.get(n)!,
          write: async (n: string, t: string) => {
            batch1Only.set(n, t);
            folder.set(n, t);
          },
        },
        true,
      );
      assert.equal((await getOne("media", "m_journal_del"))?.id, "m_journal_del");

      // Device B now pulls batch 2 from Device A -> m_journal_del MUST be deleted!
      await exchange(makeTarget("j1"), true);
      assert.equal(await getOne("media", "m_journal_del"), undefined, "Journal sync must delete m_journal_del on Device B");
    } finally {
      Object.assign(globalThis, { window: prevWindow });
    }
  });

  it("deleteOne handles clock-skew media timestamps and journal lite mode propagates explicit media deletions without pulling unrequested media", async () => {
    const prevWindow = globalThis.window;
    const { STUDY_STORES } = await import("../src/lib/db/qbankDb");
    const folder = new Map<string, string>();
    const makeTarget = (id: string) => ({
      id,
      names: new Set<string>(folder.keys()),
      read: async (n: string) => folder.get(n)!,
      write: async (n: string, t: string) => {
        folder.set(n, t);
      },
    });
    const setDevice = (devId: string) => {
      const ls = new Map<string, string>([["fa-qbank:device-id", devId]]);
      Object.assign(globalThis, {
        window: {
          localStorage: {
            getItem: (k: string) => ls.get(k) ?? null,
            setItem: (k: string, v: string) => ls.set(k, v),
            removeItem: (k: string) => ls.delete(k),
          },
        },
      });
    };

    try {
      await clearStores(STUDY_STORES);
      setDevice("dev_a");
      // Media with createdAt 10 seconds in the future (clock skew from another device)
      const futureTs = Date.now() + 10_000;
      await putOne("media", makeMedia("m_skew", futureTs));
      await putOne("media", makeMedia("m_keep_remote", 200));
      await exchange(makeTarget("j2"), true);

      // Device B pulls m_skew (includeMedia=true) then switches to lite mode (includeMedia=false)
      // and deletes m_skew locally -> deletion must STILL propagate back to Device A!
      await clearStores(STUDY_STORES);
      setDevice("dev_b");
      await putOne("media", makeMedia("m_skew", futureTs));
      await exchange(makeTarget("j2"), false);
      // Unrequested m_keep_remote should NOT have been pulled in lite mode
      assert.equal(await getOne("media", "m_keep_remote"), undefined);

      await deleteOne("media", "m_skew");
      const explicitAfterDel = loadExplicitDeletions();
      assert.ok(
        (explicitAfterDel.media?.m_skew ?? 0) > futureTs,
        "Explicit deletion timestamp must exceed skewed media createdAt",
      );
      await exchange(makeTarget("j2"), false);

      // Device A syncs again (includeMedia=true): m_skew is deleted, m_keep_remote stays intact!
      await clearStores(STUDY_STORES);
      setDevice("dev_c");
      await exchange(makeTarget("j2"), true);
      assert.equal(await getOne("media", "m_skew"), undefined, "Clock-skewed deleted media must stay deleted across journal sync");
      assert.equal((await getOne("media", "m_keep_remote"))?.id, "m_keep_remote", "Unrelated remote media must be preserved");
    } finally {
      Object.assign(globalThis, { window: prevWindow });
    }
  });
});
