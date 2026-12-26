import { parseSyncFileText } from "../../src/lib/sync/fileSync";
import type {
  AndroidReadSessionInfo,
  AndroidStreamIndexEntry,
  AndroidStreamingPlugin,
} from "../../src/lib/sync/progressiveSync";
import type { SnapshotArrayKey } from "../../src/lib/sync/streamJson";

/** Realistic simulator for MqbFileSyncPlugin.java's streaming read/write sessions. */
export function createMockAndroidPlugin(
  initialFileJson: string | null,
  itemsPerBatch = 2,
  /** Called with each saved file, so a test can put it where another device reads it */
  onCommit?: (text: string) => void,
): {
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
      onCommit?.(fileText);
      mtimeMs += 1000;
      return { size: Buffer.byteLength(fileText, "utf8"), mtimeMs };
    },
    abortWriteSession: async ({ sessionId }) => {
      writeSessions.delete(sessionId);
    },
  };

  return { plugin, getFileText: () => fileText, stats };
}
