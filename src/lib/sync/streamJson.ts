// Constant-memory streaming JSON parser and chunked serializer for MQB sync files & backups.
// Reads 500 MB+ `.mqb.json` / `.json` files in small slices (~1-2 MB) and emits store items
// incrementally so Android WebView and V8 never allocate a monolithic string or hit the 512 MB
// V8 max string length ceiling.

import { BACKUP_APP_ID, BACKUP_VERSION, type PdfManifestEntry, type StudySnapshot } from "./backup";
import type { SyncTombstones } from "./fileSync";

export const SNAPSHOT_ARRAY_KEYS = [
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
] as const;

export type SnapshotArrayKey = (typeof SNAPSHOT_ARRAY_KEYS)[number];

const SNAPSHOT_ARRAY_KEY_SET = new Set<string>(SNAPSHOT_ARRAY_KEYS);

export interface StreamedSyncMetadata {
  app?: string;
  format?: string;
  version?: number;
  savedAt?: number;
  exportedAt?: number;
  deviceId?: string;
  checksum?: string;
  includesMedia?: boolean;
  tombstones?: SyncTombstones;
}

export interface StreamParseHandlers {
  /** Called with each parsed batch of items from a store array (both core and heavy stores). */
  onBatch?: (store: SnapshotArrayKey, items: unknown[], approxBytes: number) => void | Promise<void>;
  /** Optional predicate: return false to skip parsing/storing items in a given store (still validates JSON structure). */
  shouldParseStore?: (store: SnapshotArrayKey) => boolean;
  /** Target byte size per emitted batch before calling onBatch (default ~1.5 MB). */
  batchTargetBytes?: number;
  /** Maximum item count per emitted batch (default 64 for core stores, 12 for assets/media). */
  maxBatchItems?: number;
  /** Progress callback with bytes read so far and total bytes (if known). */
  onProgress?: (bytesRead: number, totalBytes: number) => void;
  /** Optional abort signal to cancel cleanly between chunks. */
  signal?: AbortSignal;
}

interface Frame {
  type: "object" | "array";
  /** For object frames: property name currently being read (between ':' and next ','/'}'). */
  currentKey?: string;
  /** For object frames: expecting key string vs expecting value after ':'. */
  expectKey?: boolean;
  /** True if this array frame is one of the 16 snapshot store arrays. */
  storeKey?: SnapshotArrayKey;
  /** True if this object frame is the nested `snapshot` object inside an `mqb-sync-v1` envelope. */
  isSnapshotObj?: boolean;
}

/**
 * Streams a UTF-8 JSON `Blob` / `File` in slices (`sliceBytes`, default 1 MB) and invokes
 * `handlers.onBatch` for each store array without ever loading the full file into memory.
 * Supports BOTH `mqb-sync-v1` envelopes (`{ format, snapshot: { ... }, tombstones }`) AND
 * legacy plain `StudySnapshot` JSON backups (`{ app, blocks, questions, ... }`).
 */
export async function streamParseSyncBlob(
  blob: Blob,
  handlers: StreamParseHandlers = {},
  opts?: { sliceBytes?: number },
): Promise<StreamedSyncMetadata> {
  const sliceBytes = Math.max(16, opts?.sliceBytes ?? 1024 * 1024);
  const totalBytes = blob.size;
  const decoder = new TextDecoder("utf-8");

  async function* chunkGenerator(): AsyncGenerator<{ text: string; bytesRead: number }> {
    let offset = 0;
    while (offset < totalBytes) {
      if (handlers.signal?.aborted) {
        throw new DOMException("Sync reading paused.", "AbortError");
      }
      const end = Math.min(totalBytes, offset + sliceBytes);
      const buf = await blob.slice(offset, end).arrayBuffer();
      offset = end;
      const text = decoder.decode(buf, { stream: offset < totalBytes });
      yield { text, bytesRead: offset };
    }
    const tail = decoder.decode();
    if (tail) yield { text: tail, bytesRead: totalBytes };
  }

  return streamParseSyncChunks(chunkGenerator(), totalBytes, handlers);
}

/**
 * Core streaming JSON parser operating over any async iterable of UTF-8 text chunks.
 * Captures lightweight envelope scalars + `tombstones` in memory while emitting every element
 * of every snapshot store array in small, bounded-memory batches.
 */
export async function streamParseSyncChunks(
  chunks: AsyncIterable<{ text: string; bytesRead?: number }>,
  totalBytes: number,
  handlers: StreamParseHandlers = {},
): Promise<StreamedSyncMetadata> {
  const batchTargetBytes = Math.max(64 * 1024, handlers.batchTargetBytes ?? 1.5 * 1024 * 1024);
  const meta: StreamedSyncMetadata = {};

  const stack: Frame[] = [];
  let inString = false;
  let escaped = false;

  // Reading a JSON object key string (only at depth 1 or inside `snapshot` at depth 2)
  let readingKey = false;
  let keyBuf = "";

  // Capturing raw JSON text for a single store item, a scalar metadata field, or `tombstones`
  let captureKind: "none" | "store_item" | "meta_scalar" | "tombstones" = "none";
  let captureStore: SnapshotArrayKey | null = null;
  let captureMetaKey: string | null = null;
  let captureMetaInSnapshot = false;
  let captureStartDepth = 0;
  let captureParts: string[] = [];
  let captureChars = 0;
  let skipStoreItem = false;

  // Pending batch for the currently active store array
  let pendingStore: SnapshotArrayKey | null = null;
  let pendingItems: unknown[] = [];
  let pendingBytes = 0;

  let sawAnyToken = false;
  let rootClosed = false;

  const flushPending = async () => {
    if (!pendingStore || !pendingItems.length) return;
    const store = pendingStore;
    const items = pendingItems;
    const bytes = pendingBytes;
    pendingItems = [];
    pendingBytes = 0;
    await handlers.onBatch?.(store, items, bytes);
  };

  const resetCapture = () => {
    captureKind = "none";
    captureStore = null;
    captureMetaKey = null;
    captureParts = [];
    captureChars = 0;
    skipStoreItem = false;
  };

  const applyCapturedValue = async (raw: string) => {
    const kind = captureKind;
    const store = captureStore;
    const metaKey = captureMetaKey;
    const metaInSnap = captureMetaInSnapshot;
    const skipped = skipStoreItem;
    resetCapture();

    if (skipped) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (kind === "store_item" && store) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error(`Sync file contains invalid JSON in "${store}".`);
      }
      if (pendingStore && pendingStore !== store) {
        await flushPending();
      }
      pendingStore = store;
      pendingItems.push(parsed);
      pendingBytes += trimmed.length;
      const maxItems =
        handlers.maxBatchItems ?? (store === "media" || store === "assets" ? 12 : 64);
      if (pendingBytes >= batchTargetBytes || pendingItems.length >= maxItems) {
        await flushPending();
      }
    } else if (kind === "tombstones") {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object") {
          meta.tombstones = parsed as SyncTombstones;
        }
      } catch {
        throw new Error("Sync file contains malformed tombstones JSON.");
      }
    } else if (kind === "meta_scalar" && metaKey) {
      try {
        const val = JSON.parse(trimmed);
        if (!metaInSnap) {
          if (metaKey === "app" && typeof val === "string") meta.app = val;
          else if (metaKey === "format" && typeof val === "string") meta.format = val;
          else if (metaKey === "version" && typeof val === "number") meta.version = val;
          else if (metaKey === "savedAt" && typeof val === "number") meta.savedAt = val;
          else if (metaKey === "exportedAt" && typeof val === "number") meta.exportedAt = val;
          else if (metaKey === "deviceId" && typeof val === "string") meta.deviceId = val;
          else if (metaKey === "checksum" && typeof val === "string") meta.checksum = val;
          else if (metaKey === "includesMedia" && typeof val === "boolean") meta.includesMedia = val;
        } else {
          if (metaKey === "app" && typeof val === "string" && !meta.app) meta.app = val;
          else if (metaKey === "version" && typeof val === "number" && meta.version === undefined) meta.version = val;
          else if (metaKey === "exportedAt" && typeof val === "number") meta.exportedAt = val;
          else if (metaKey === "includesMedia" && typeof val === "boolean") meta.includesMedia = val;
        }
      } catch {
        // Ignore non-critical malformed scalar; validated after parse
      }
    }
  };

  const isTopOrSnapshotObject = (frame: Frame | undefined, depth: number): boolean => {
    if (!frame || frame.type !== "object") return false;
    return depth === 1 || (depth === 2 && frame.isSnapshotObj === true);
  };

  const METADATA_KEYS = new Set([
    "app",
    "format",
    "version",
    "savedAt",
    "exportedAt",
    "deviceId",
    "checksum",
    "includesMedia",
  ]);

  let cumulativeBytes = 0;

  for await (const piece of chunks) {
    if (handlers.signal?.aborted) {
      throw new DOMException("Sync reading paused.", "AbortError");
    }
    const text = piece.text;
    cumulativeBytes = piece.bytesRead ?? cumulativeBytes + text.length;
    if (!text) continue;

    let sliceStart = captureKind !== "none" ? 0 : -1;

    const flushCaptureSlice = (endIdx: number) => {
      if (sliceStart >= 0 && endIdx > sliceStart && !skipStoreItem) {
        const seg = text.slice(sliceStart, endIdx);
        captureParts.push(seg);
        captureChars += seg.length;
      }
      sliceStart = -1;
    };

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      if (inString) {
        if (escaped) {
          if (readingKey) keyBuf += "\\" + ch;
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          inString = false;
          if (readingKey) {
            readingKey = false;
            const top = stack[stack.length - 1];
            if (top && top.type === "object") {
              try {
                top.currentKey = JSON.parse(`"${keyBuf}"`);
              } catch {
                top.currentKey = keyBuf;
              }
              top.expectKey = false;
            }
            keyBuf = "";
          } else if (captureKind === "meta_scalar" && stack.length === captureStartDepth) {
            // Scalar string ended (inclusive of closing quote)
            flushCaptureSlice(i + 1);
            await applyCapturedValue(captureParts.join(""));
          } else if (captureKind === "store_item" && stack.length === captureStartDepth) {
            // Primitive string item inside a store array ended
            flushCaptureSlice(i + 1);
            await applyCapturedValue(captureParts.join(""));
          }
          continue;
        }
        if (readingKey) keyBuf += ch;
        continue;
      }

      // Outside string literal
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        // Whitespace terminates unquoted primitive values (number/boolean/null)
        if (
          (captureKind === "meta_scalar" || captureKind === "store_item") &&
          stack.length === captureStartDepth &&
          (captureChars > 0 || (sliceStart >= 0 && i > sliceStart))
        ) {
          flushCaptureSlice(i);
          await applyCapturedValue(captureParts.join(""));
        }
        continue;
      }

      // Skip UTF-8 BOM at the very start of file
      if (!sawAnyToken && ch === "\uFEFF") continue;
      sawAnyToken = true;

      // If we are inside a store array at its direct element level and not yet capturing an element
      const top = stack[stack.length - 1];
      if (captureKind === "none" && top?.type === "array" && top.storeKey && ch !== "," && ch !== "]") {
        captureKind = "store_item";
        captureStore = top.storeKey;
        captureStartDepth = stack.length;
        captureParts = [];
        captureChars = 0;
        skipStoreItem = handlers.shouldParseStore ? !handlers.shouldParseStore(top.storeKey) : false;
        sliceStart = i;
      }

      // If we are at depth 1 or snapshot depth 2, after ':' (expectKey === false, currentKey set)
      if (
        captureKind === "none" &&
        top?.type === "object" &&
        !top.expectKey &&
        top.currentKey &&
        isTopOrSnapshotObject(top, stack.length) &&
        ch !== ":" &&
        ch !== "," &&
        ch !== "}"
      ) {
        const k = top.currentKey;
        if (k === "tombstones" && stack.length === 1 && ch === "{") {
          captureKind = "tombstones";
          captureStartDepth = stack.length;
          captureParts = [];
          captureChars = 0;
          skipStoreItem = false;
          sliceStart = i;
        } else if (METADATA_KEYS.has(k) && ch !== "{" && ch !== "[") {
          captureKind = "meta_scalar";
          captureMetaKey = k;
          captureMetaInSnapshot = top.isSnapshotObj === true;
          captureStartDepth = stack.length;
          captureParts = [];
          captureChars = 0;
          skipStoreItem = false;
          sliceStart = i;
        }
      }

      if (ch === '"') {
        inString = true;
        escaped = false;
        if (captureKind === "none" && top?.type === "object" && top.expectKey && isTopOrSnapshotObject(top, stack.length)) {
          readingKey = true;
          keyBuf = "";
        }
        continue;
      }

      if (ch === "{") {
        const isSnap =
          captureKind === "none" &&
          stack.length === 1 &&
          top?.type === "object" &&
          !top.expectKey &&
          top.currentKey === "snapshot";
        stack.push({ type: "object", expectKey: true, isSnapshotObj: isSnap });
        continue;
      }

      if (ch === "[") {
        let storeKey: SnapshotArrayKey | undefined;
        if (
          captureKind === "none" &&
          top?.type === "object" &&
          !top.expectKey &&
          top.currentKey &&
          isTopOrSnapshotObject(top, stack.length) &&
          SNAPSHOT_ARRAY_KEY_SET.has(top.currentKey)
        ) {
          storeKey = top.currentKey as SnapshotArrayKey;
        }
        stack.push({ type: "array", storeKey });
        continue;
      }

      if (ch === "}" || ch === "]") {
        // Close any unquoted scalar/primitive capture BEFORE popping frame
        if (
          (captureKind === "meta_scalar" || captureKind === "store_item") &&
          stack.length === captureStartDepth
        ) {
          flushCaptureSlice(i);
          await applyCapturedValue(captureParts.join(""));
        }

        const popped = stack.pop();
        if (!popped) {
          throw new Error("Sync file is malformed (unexpected closing bracket).");
        }
        if ((ch === "}" && popped.type !== "object") || (ch === "]" && popped.type !== "array")) {
          throw new Error("Sync file is malformed (mismatched brackets).");
        }

        // If we just closed the compound value we were capturing (object/array element or tombstones)
        if (
          (captureKind === "store_item" || captureKind === "tombstones") &&
          stack.length === captureStartDepth
        ) {
          flushCaptureSlice(i + 1);
          await applyCapturedValue(captureParts.join(""));
        }

        // If we just closed a store array, flush remaining batched items for that store
        if (popped.type === "array" && popped.storeKey) {
          await flushPending();
        }

        // Reset parent object key after its value closed
        const parent = stack[stack.length - 1];
        if (parent?.type === "object" && captureKind === "none") {
          parent.currentKey = undefined;
        }

        if (stack.length === 0) {
          rootClosed = true;
        }
        continue;
      }

      if (ch === ",") {
        if (
          (captureKind === "meta_scalar" || captureKind === "store_item") &&
          stack.length === captureStartDepth
        ) {
          flushCaptureSlice(i);
          await applyCapturedValue(captureParts.join(""));
        }
        const cur = stack[stack.length - 1];
        if (cur?.type === "object" && captureKind === "none") {
          cur.currentKey = undefined;
          cur.expectKey = true;
        }
        continue;
      }

      if (ch === ":") {
        continue;
      }
    }

    // Carry over any in-progress capture tail to the next chunk
    if (captureKind !== "none" && sliceStart >= 0 && sliceStart < text.length && !skipStoreItem) {
      const seg = text.slice(sliceStart);
      captureParts.push(seg);
      captureChars += seg.length;
    }

    handlers.onProgress?.(cumulativeBytes, totalBytes);
  }

  await flushPending();

  if (!sawAnyToken) {
    return meta;
  }
  if (inString || stack.length !== 0 || !rootClosed) {
    throw new Error("Sync file appears truncated or incomplete JSON.");
  }
  if (meta.app !== BACKUP_APP_ID) {
    throw new Error("This file is not a Medical Question Bank (MQB) backup.");
  }
  return meta;
}

// ---------- Chunked Streaming JSON Serializer ----------

export interface StreamWriteEnvelopeOptions {
  savedAt: number;
  deviceId: string;
  checksum: string;
  includesMedia: boolean;
  tombstones: SyncTombstones;
  /** Lightweight core snapshot (blocks, questions, ..., pdfManifest). Heavy `assets`/`media` come from streams below. */
  coreSnapshot: Omit<StudySnapshot, "assets" | "media">;
  /** Streams `assets` items in small batches (never holds all assets in RAM at once). */
  writeAssets: (emitItemJson: (json: string) => Promise<void>) => Promise<void>;
  /** Streams `media` items in small batches (never holds all media in RAM at once). */
  writeMedia: (emitItemJson: (json: string) => Promise<void>) => Promise<void>;
  /** Output sink that receives ~1 MB string chunks. */
  writeChunk: (chunk: string) => Promise<void>;
  /** Target chunk buffer size before flushing to writeChunk (default 1 MB). */
  chunkTargetBytes?: number;
  /** Optional raw hook for Android disk-to-disk store copy (bypasses JS RAM completely!). */
  onCustomStoreWrite?: (store: "assets" | "media", flushBuffer: () => Promise<void>) => Promise<boolean>;
}

/**
 * Serializes a complete `mqb-sync-v1` envelope into ~1 MB chunks without EVER calling
 * `JSON.stringify()` on the whole 500 MB snapshot (completely avoiding V8's 512 MB string limit).
 */
export async function streamSerializeSyncEnvelope(opts: StreamWriteEnvelopeOptions): Promise<void> {
  const target = Math.max(64 * 1024, opts.chunkTargetBytes ?? 1024 * 1024);
  let buf: string[] = [];
  let bufLen = 0;

  const flush = async () => {
    if (!buf.length) return;
    const out = buf.join("");
    buf = [];
    bufLen = 0;
    await opts.writeChunk(out);
  };

  const push = async (s: string) => {
    if (!s) return;
    buf.push(s);
    bufLen += s.length;
    if (bufLen >= target) {
      await flush();
    }
  };

  const writeArray = async (key: string, items: unknown[] | undefined) => {
    await push(`"${key}":[`);
    const list = items ?? [];
    for (let i = 0; i < list.length; i++) {
      if (i > 0) await push(",");
      await push(JSON.stringify(list[i]));
    }
    await push("]");
  };

  // Outer envelope header
  await push(
    `{"app":${JSON.stringify(BACKUP_APP_ID)},"format":"mqb-sync-v1","version":${BACKUP_VERSION},"savedAt":${opts.savedAt},"deviceId":${JSON.stringify(opts.deviceId)},"checksum":${JSON.stringify(opts.checksum)},"snapshot":{`,
  );
  await push(
    `"app":${JSON.stringify(BACKUP_APP_ID)},"version":${BACKUP_VERSION},"exportedAt":${opts.savedAt},"includesMedia":${opts.includesMedia ? "true" : "false"},`,
  );

  // Core lightweight stores
  const c = opts.coreSnapshot;
  await writeArray("blocks", c.blocks);
  await push(",");
  await writeArray("questions", c.questions);
  await push(",");
  await writeArray("sessions", c.sessions);
  await push(",");
  await writeArray("sources", c.sources);
  await push(",");
  await writeArray("cards", c.cards);
  await push(",");
  await writeArray("reviewLogs", c.reviewLogs);
  await push(",");
  await writeArray("notes", c.notes);
  await push(",");
  await writeArray("flashcards", c.flashcards);
  await push(",");
  await writeArray("pdfHighlights", c.pdfHighlights ?? []);
  await push(",");
  await writeArray("tutorThreads", c.tutorThreads);
  await push(",");

  // Heavy store: assets
  await push(`"assets":[`);
  const handledAssets = opts.onCustomStoreWrite ? await opts.onCustomStoreWrite("assets", flush) : false;
  if (!handledAssets) {
    let first = true;
    await opts.writeAssets(async (itemJson) => {
      if (!first) await push(",");
      first = false;
      await push(itemJson);
    });
  }
  await push("],");

  // Heavy store: media
  await push(`"media":[`);
  const handledMedia = opts.onCustomStoreWrite ? await opts.onCustomStoreWrite("media", flush) : false;
  if (!handledMedia) {
    let first = true;
    await opts.writeMedia(async (itemJson) => {
      if (!first) await push(",");
      first = false;
      await push(itemJson);
    });
  }
  await push("],");

  // Remaining core stores
  await writeArray("wardEncounters", c.wardEncounters ?? []);
  await push(",");
  await writeArray("ddxSchemas", c.ddxSchemas ?? []);
  await push(",");
  await writeArray("clinicalChains", c.clinicalChains ?? []);
  await push(",");
  await writeArray("pdfManifest", c.pdfManifest as PdfManifestEntry[]);

  // Close snapshot + write tombstones + close envelope
  await push(`},"tombstones":${JSON.stringify(opts.tombstones)}}`);
  await flush();
}
