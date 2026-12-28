// Cross-platform File / Folder Sync Adapters:
// 1. Electron Desktop (Windows/macOS/Linux): native atomic temp-file + rename, cheap fs.stat polling, conflict folding.
// 2. Web Browser (Chrome/Edge/Brave): File System Access API with handle persisted in IndexedDB + permission re-grant.
// 3. Capacitor Android / Universal fallback: optional native SAF plugin hook + 1-tap file pick/save workflow.

import {
  applyFileSyncResultToLocalDb,
  clearIdBaseline,
  collectForFileSync,
  computeFileSyncMerge,
  computeStreamingSyncChecksum,
  DEFAULT_SYNC_FILENAME,
  detectLocalDeletionsFromIdSets,
  extractIdBaseline,
  formatFileSyncSummary,
  loadIdBaseline,
  mergeTombstones,
  parseSyncFileText,
  saveIdBaseline,
  TOMBSTONE_STORES,
  type FileSyncRoundSummary,
  type MqbSyncFile,
  type SyncProgress,
  type TombstoneStore,
} from "./fileSync";
import { deletionHoldOf, loadRestoredItems, trustedBaselineDeletions } from "./deletionSafety";
import { loadExplicitDeletions } from "./explicitDeletions";
import { collectCoreSnapshot, loadSyncPrefs, saveSyncPrefs, type FileSyncPrefs } from "./backup";
import {
  runAndroidProgressiveSync,
  runChunkedStreamSync,
  type AndroidStreamingPlugin,
  type ProgressiveSyncOutcome,
  type StreamableSyncSource,
} from "./progressiveSync";

import { exchange } from "./journal";
import { revision, syncState, forEachBatchByKeys, getAll, getAllKeys, getOne, listPdfDocs, measureStoreBytes, putOne } from "../db/qbankDb";
import { indexPdf } from "../pdf/pdfLibrary";
import { computePdfFingerprint, loadSyncedPdfManifestCache, matchCanonicalPdfIdentity } from "../pdf/pdfIdentity";
import type { Asset, MediaItem, PdfDoc } from "../types";
import { isLowMemoryDevice } from "../util/device";
import { beginActiveSync, clearHeldSync, endActiveSync, getActiveSync, pauseActiveSync, reportActiveSync } from "./activeSync";

export type FileSyncPlatform = "electron" | "web_fsa" | "capacitor_saf" | "universal_manual";

export interface FolderPdfItem {
  docId: string;
  fileName: string;
  /** "pdfs" = <SyncFolder>/pdfs/, "root" = plain PDF dropped directly into <SyncFolder>/ */
  relativeDir?: "pdfs" | "root";
  name: string;
  size: number;
  pageCount: number;
  pageOffset: number;
  addedAt: number;
  mtimeMs: number;
  fingerprint?: string;
}

export interface SyncedSnapshotCounts {
  blocks: number;
  questions: number;
  notes: number;
  flashcards: number;
  highlights: number;
  media: number;
}

interface NativeFileSyncBridge {
  journalFile?:(request:{targetPath:string;name?:string;text?:string})=>Promise<string[]|string|void>;
  fileSyncPick?: (kind: "file" | "create_file" | "folder") => Promise<{
    mode: "file" | "folder";
    targetPath: string;
    displayName: string;
    filePath: string;
  } | null>;
  fileSyncStat?: (target: { mode: "file" | "folder"; targetPath: string }) => Promise<{
    exists: boolean;
    filePath: string;
    name: string;
    mtimeMs: number;
    size: number;
    conflictFiles: string[];
  }>;
  fileSyncRead?: (target: { mode: "file" | "folder"; targetPath: string }) => Promise<{
    exists: boolean;
    filePath: string;
    name: string;
    mtimeMs: number;
    size: number;
    text: string | null;
    conflicts: { name: string; text: string }[];
  }>;
  fileSyncWrite?: (req: {
    mode: "file" | "folder";
    targetPath: string;
    text: string;
    resolvedConflictNames?: string[];
  }) => Promise<{
    filePath: string;
    name: string;
    mtimeMs: number;
    size: number;
    cleanedConflicts: string[];
  }>;
  fileSyncReadOpen?: (target: { mode: "file" | "folder"; targetPath: string; conflictName?: string }) => Promise<{
    exists: boolean;
    sessionId: string | null;
    filePath: string;
    name: string;
    mtimeMs: number;
    size: number;
    conflictFiles: string[];
  }>;
  fileSyncReadChunk?: (req: { sessionId: string; maxBytes?: number }) => Promise<{
    bytes: Uint8Array;
    bytesRead: number;
    position: number;
    totalSize: number;
    done: boolean;
  }>;
  fileSyncReadClose?: (req: { sessionId: string }) => Promise<{ ok: boolean }>;
  fileSyncWriteOpen?: (target: { mode: "file" | "folder"; targetPath: string }) => Promise<{ sessionId: string }>;
  fileSyncWriteChunk?: (req: { sessionId: string; chunk: string }) => Promise<{ bytesWritten: number }>;
  fileSyncWriteCommit?: (req: { sessionId: string; resolvedConflictNames?: string[] }) => Promise<{
    filePath: string;
    name: string;
    mtimeMs: number;
    size: number;
    cleanedConflicts: string[];
  }>;
  fileSyncWriteAbort?: (req: { sessionId: string }) => Promise<{ ok: boolean }>;
  fileSyncPdfList?: (target: { mode: "file" | "folder"; targetPath: string }) => Promise<FolderPdfItem[]>;
  fileSyncPdfWrite?: (req: {
    mode: "file" | "folder";
    targetPath: string;
    docId: string;
    bytes: Uint8Array;
    meta: { name: string; pageCount: number; pageOffset: number; addedAt: number; fingerprint?: string };
  }) => Promise<FolderPdfItem>;
  fileSyncPdfRead?: (req: {
    mode: "file" | "folder";
    targetPath: string;
    docId: string;
    fileName?: string;
    relativeDir?: "pdfs" | "root";
  }) => Promise<{ docId: string; bytes: Uint8Array; meta?: Partial<FolderPdfItem> }>;
  fileSyncPdfDelete?: (req: {
    mode: "file" | "folder";
    targetPath: string;
    docId: string;
    fileName?: string;
    relativeDir?: "pdfs" | "root";
  }) => Promise<{ ok: boolean }>;
}

interface CapacitorSafPlugin extends Partial<AndroidStreamingPlugin> {
  pickSyncFile?: () => Promise<{ uri: string; name: string } | null>;
  readSyncFile?: (opts: { uri: string }) => Promise<{ text: string; exists: boolean; mtimeMs?: number; size?: number }>;
  writeSyncFile?: (opts: { uri: string; text: string }) => Promise<{ mtimeMs?: number; size?: number }>;
}

// Browser File System Access API minimal structural types (not always present in TS DOM lib)
interface FsaPermissionOpts {
  mode?: "read" | "readwrite";
}
export interface FsaFileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
  createWritable(opts?: { keepExistingData?: boolean }): Promise<{
    write(data: string | Blob | Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort?(reason?: unknown): Promise<void>;
  }>;
  queryPermission?(opts?: FsaPermissionOpts): Promise<"granted" | "denied" | "prompt">;
  requestPermission?(opts?: FsaPermissionOpts): Promise<"granted" | "denied" | "prompt">;
}
interface FsaDirHandle {
  kind: "directory";
  name: string;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FsaFileHandle>;
  getDirectoryHandle?(name: string, opts?: { create?: boolean }): Promise<FsaDirHandle>;
  removeEntry(name: string): Promise<void>;
  entries(): AsyncIterableIterator<[string, FsaFileHandle | FsaDirHandle]>;
  queryPermission?(opts?: FsaPermissionOpts): Promise<"granted" | "denied" | "prompt">;
  requestPermission?(opts?: FsaPermissionOpts): Promise<"granted" | "denied" | "prompt">;
}
type FsaHandle = FsaFileHandle | FsaDirHandle;

interface FsaWindow extends Window {
  showOpenFilePicker?: (opts?: unknown) => Promise<FsaFileHandle[]>;
  showSaveFilePicker?: (opts?: unknown) => Promise<FsaFileHandle>;
  showDirectoryPicker?: (opts?: unknown) => Promise<FsaDirHandle>;
}

function getNativeBridge(): NativeFileSyncBridge | undefined {
  const g = globalThis as { faNative?: NativeFileSyncBridge };
  return g.faNative?.fileSyncPick ? g.faNative : undefined;
}

function getCapacitorSaf(): CapacitorSafPlugin | undefined {
  const g = globalThis as { Capacitor?: { Plugins?: { MqbFileSync?: CapacitorSafPlugin } } };
  return g.Capacitor?.Plugins?.MqbFileSync?.pickSyncFile ? g.Capacitor.Plugins.MqbFileSync : undefined;
}

export function detectFileSyncPlatform(): FileSyncPlatform {
  if (getNativeBridge()) return "electron";
  if (getCapacitorSaf()) return "capacitor_saf";
  if (typeof window !== "undefined") {
    const w = window as FsaWindow;
    if (typeof w.showOpenFilePicker === "function" && typeof w.showSaveFilePicker === "function") {
      return "web_fsa";
    }
  }
  return "universal_manual";
}

// ---------- Tiny IndexedDB Store for Web File System Access Handles ----------

const HANDLE_DB = "mqb-sync-handles";
const HANDLE_STORE = "handles";
const HANDLE_KEY = "active-target";

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open handle store"));
  });
}

async function saveWebHandle(handle: FsaHandle): Promise<void> {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(HANDLE_STORE, "readwrite");
    tx.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadWebHandle(): Promise<FsaHandle | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openHandleDb();
    return await new Promise<FsaHandle | null>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, "readonly");
      const req = tx.objectStore(HANDLE_STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as FsaHandle | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function clearWebHandle(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, "readwrite");
      tx.objectStore(HANDLE_STORE).delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
}

function isWebConflictName(candidate: string, baseName: string): boolean {
  if (!candidate || candidate === baseName || candidate.includes(".tmp.")) return false;
  const lower = candidate.toLowerCase();
  if (!lower.endsWith(".json")) return false;
  const stem = baseName.replace(/(\.mqb)?\.json$/i, "").toLowerCase();
  if (!stem || !lower.startsWith(stem)) return false;
  const rest = lower.slice(stem.length);
  return /sync-conflict|conflicted copy|\s*-\s*copy\b|^\s*\(\d+\)\.?|^-[a-z0-9_-]{2,}(\.mqb)?\.json$/i.test(rest);
}

export async function checkWebHandlePermission(requestIfNeeded = false): Promise<"granted" | "prompt" | "missing"> {
  const handle = await loadWebHandle();
  if (!handle) return "missing";
  const perm = (await handle.queryPermission?.({ mode: "readwrite" })) ?? "granted";
  if (perm === "granted") return "granted";
  if (!requestIfNeeded) return "prompt";
  const requested = (await handle.requestPermission?.({ mode: "readwrite" })) ?? "denied";
  return requested === "granted" ? "granted" : "prompt";
}

const RETRY_DELAYS_MS = [150, 350, 700, 1200];

function waitMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** True when Chromium's File System Access API throws because a cloud agent (OneDrive/Drive/Dropbox/Syncthing) updated the file on disk. */
export function isStaleDiskStateError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  const name = (e.name ?? "").toLowerCase();
  const msg = (e.message ?? "").toLowerCase();
  if (name === "notreadableerror" || name === "invalidstateerror" || name === "nomodificationallowederror") {
    return true;
  }
  return (
    msg.includes("state cached in an interface object") ||
    msg.includes("changed since it was read from disk") ||
    msg.includes("could not be read")
  );
}

/**
 * Safely reads a Web File System Access file with fresh handle re-acquisition & retry.
 * CRITICAL: ONLY returns `{ exists: false }` on `NotFoundError` — NEVER swallows stale-handle or
 * permission errors as "file missing" (which would otherwise overwrite remote data with local-only state).
 */
export async function readWebFileWithRetry(
  getHandle: () => Promise<FsaFileHandle>,
  opts?: { allowNotFound?: boolean; isSingleFileHandle?: boolean; retryDelaysMs?: number[] },
): Promise<{ exists: boolean; text: string | null; lastModified: number }> {
  const delays = opts?.retryDelaysMs ?? RETRY_DELAYS_MS;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const fh = await getHandle();
      const file = await fh.getFile();
      const txt = await file.text();
      return { exists: true, text: txt.trim() ? txt : null, lastModified: file.lastModified };
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name === "NotFoundError" && opts?.allowNotFound) {
        return { exists: false, text: null, lastModified: 0 };
      }
      lastErr = e;
      if (isStaleDiskStateError(e) && attempt < delays.length) {
        await waitMs(delays[attempt]);
        continue;
      }
      break;
    }
  }
  if (isStaleDiskStateError(lastErr)) {
    throw new Error(
      opts?.isSingleFileHandle
        ? "Your cloud app (OneDrive/Drive/Dropbox) updated this file on disk, which invalidated the browser's single-file handle. Link your Sync Folder instead (recommended — handles cloud updates automatically), or click Change File to re-link it."
        : "Your cloud app is currently updating the sync file on disk. Wait 2 seconds and click Sync Now again (nothing was overwritten).",
    );
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "Could not read sync file."));
}

/**
 * Safely writes a Web File System Access file with fresh handle re-acquisition & retry.
 * Always aborts failed writables so no dangling `.crswap` lock blocks OneDrive/Drive.
 */
export async function writeWebFileWithRetry(
  getHandle: () => Promise<FsaFileHandle>,
  data: string | Blob | Uint8Array,
  opts?: { isSingleFileHandle?: boolean; retryDelaysMs?: number[] },
): Promise<{ lastModified: number; size: number }> {
  const delays = opts?.retryDelaysMs ?? RETRY_DELAYS_MS;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    let writable: Awaited<ReturnType<FsaFileHandle["createWritable"]>> | null = null;
    try {
      const fh = await getHandle();
      writable = await fh.createWritable({ keepExistingData: false });
      await writable.write(data);
      await writable.close();
      writable = null;
      const updated = await fh.getFile();
      return { lastModified: updated.lastModified, size: updated.size };
    } catch (e) {
      if (writable) {
        await writable.abort?.().catch(() => {});
      }
      lastErr = e;
      if (isStaleDiskStateError(e) && attempt < delays.length) {
        await waitMs(delays[attempt]);
        continue;
      }
      break;
    }
  }
  if (isStaleDiskStateError(lastErr)) {
    throw new Error(
      opts?.isSingleFileHandle
        ? "Could not save because your cloud app replaced this file on disk. Switch to Link Sync Folder (recommended — handles cloud updates automatically), or click Change File to re-select it."
        : "Your cloud app briefly locked the sync file while saving. Wait 2 seconds and click Sync Now again.",
    );
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "Could not write sync file."));
}

// ---------- Link / Unlink Sync Target ----------

export async function linkSyncTarget(kind: "file" | "create_file" | "folder"): Promise<FileSyncPrefs | null> {
  const platform = detectFileSyncPlatform();

  if (platform === "electron") {
    const picked = await getNativeBridge()!.fileSyncPick!(kind);
    if (!picked) return null;
    const nextFs: FileSyncPrefs = {
      mode: picked.mode,
      targetPath: picked.targetPath,
      targetName: picked.displayName,
      autoSync: true,
      pollSeconds: 60,
      syncOnFocus: true,
    };
    const prefs = loadSyncPrefs();
    saveSyncPrefs({ ...prefs, fileSync: nextFs });
    return nextFs;
  }

  if (platform === "capacitor_saf") {
    const picked = await getCapacitorSaf()!.pickSyncFile!();
    if (!picked) return null;
    const nextFs: FileSyncPrefs = {
      mode: "file",
      targetPath: picked.uri,
      targetName: picked.name || DEFAULT_SYNC_FILENAME,
      autoSync: true,
      pollSeconds: 0, // Never aggressively poll Android Google Drive SAF!
      syncOnFocus: true,
    };
    const prefs = loadSyncPrefs();
    saveSyncPrefs({ ...prefs, fileSync: nextFs });
    return nextFs;
  }

  if (platform === "web_fsa") {
    const w = window as FsaWindow;
    let handle: FsaHandle | null = null;
    try {
      if (kind === "folder" && typeof w.showDirectoryPicker === "function") {
        handle = await w.showDirectoryPicker({ mode: "readwrite" });
      } else if (kind === "create_file" && typeof w.showSaveFilePicker === "function") {
        handle = await w.showSaveFilePicker({
          suggestedName: DEFAULT_SYNC_FILENAME,
          types: [{ description: "MQB Sync File", accept: { "application/json": [".mqb.json", ".json"] } }],
        });
      } else if (typeof w.showOpenFilePicker === "function") {
        const list = await w.showOpenFilePicker({
          multiple: false,
          types: [{ description: "MQB Sync File", accept: { "application/json": [".mqb.json", ".json"] } }],
        });
        handle = list[0] ?? null;
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return null;
      throw e;
    }
    if (!handle) return null;
    await saveWebHandle(handle);
    const nextFs: FileSyncPrefs = {
      mode: handle.kind === "directory" ? "folder" : "file",
      targetPath: `web:${handle.kind}:${handle.name}`,
      targetName: handle.name,
      autoSync: true,
      pollSeconds: 0,
      syncOnFocus: true,
    };
    const prefs = loadSyncPrefs();
    saveSyncPrefs({ ...prefs, fileSync: nextFs });
    return nextFs;
  }

  throw new Error("This browser does not support persistent file linking — use the 1-Tap Sync File button below.");
}

export async function unlinkSyncTarget(): Promise<void> {
  const prefs = loadSyncPrefs();
  if (prefs.fileSync?.targetPath) {
    clearIdBaseline(prefs.fileSync.targetPath);
  }
  await clearWebHandle();
  clearHeldSync();
  const next = { ...prefs };
  delete next.fileSync;
  saveSyncPrefs(next);
}

// ---------- Single-Round & Progressive Streaming Sync Execution ----------

/** Threshold above which Android/mobile background auto-sync defers to explicit progressive sync. */
export const LARGE_MOBILE_SYNC_BYTES = 20 * 1024 * 1024;
/** File/local byte threshold above which Desktop/Web switches to chunked streaming sync automatically. */
export const STREAMING_SYNC_THRESHOLD_BYTES = 12 * 1024 * 1024;

export interface LinkedFileStat {
  exists: boolean;
  size: number;
  mtimeMs: number;
  conflictCount: number;
}

/**
 * Zero-byte metadata check for the linked sync file on Electron, Android SAF, or Web FSA.
 * Lets background watchers detect changes without reading a 500 MB file into memory.
 */
export async function statLinkedSyncFile(): Promise<LinkedFileStat | null> {
  const fsPrefs = loadSyncPrefs().fileSync;
  if (!fsPrefs?.targetPath) return null;
  const platform = detectFileSyncPlatform();

  if (platform === "electron") {
    const bridge = getNativeBridge();
    if (!bridge?.fileSyncStat) return null;
    const st = await bridge.fileSyncStat({ mode: fsPrefs.mode, targetPath: fsPrefs.targetPath });
    return { exists: st.exists, size: st.size, mtimeMs: st.mtimeMs, conflictCount: st.conflictFiles.length };
  }

  if (platform === "capacitor_saf") {
    const saf = getCapacitorSaf();
    if (!saf?.statSyncFile) return null;
    const st = await saf.statSyncFile({ uri: fsPrefs.targetPath });
    return { exists: st.exists, size: st.size || 0, mtimeMs: st.mtimeMs || 0, conflictCount: 0 };
  }

  if (platform === "web_fsa") {
    const handle = await loadWebHandle();
    if (!handle) return null;
    const perm = await checkWebHandlePermission(false);
    if (perm !== "granted") return null;
    try {
      const fh =
        handle.kind === "directory"
          ? await handle.getFileHandle(DEFAULT_SYNC_FILENAME, { create: false })
          : handle;
      const f = await fh.getFile();
      return { exists: true, size: f.size, mtimeMs: f.lastModified, conflictCount: 0 };
    } catch (e) {
      if ((e as { name?: string })?.name === "NotFoundError") {
        return { exists: false, size: 0, mtimeMs: 0, conflictCount: 0 };
      }
      return null;
    }
  }

  return null;
}

function makeBlobChunkSource(file: File | Blob, mtimeMs: number): StreamableSyncSource {
  return {
    size: file.size,
    mtimeMs,
    openChunks: async function* () {
      const sliceBytes = isLowMemoryDevice() ? 1024 * 1024 : 2 * 1024 * 1024;
      const decoder = new TextDecoder("utf-8");
      let offset = 0;
      while (offset < file.size) {
        const end = Math.min(file.size, offset + sliceBytes);
        const buf = await file.slice(offset, end).arrayBuffer();
        offset = end;
        yield { text: decoder.decode(buf, { stream: offset < file.size }), bytesRead: offset };
      }
      const tail = decoder.decode();
      if (tail) yield { text: tail, bytesRead: file.size };
    },
  };
}

function makeElectronChunkSource(
  bridge: NativeFileSyncBridge,
  target: { mode: "file" | "folder"; targetPath: string; conflictName?: string },
  size: number,
  mtimeMs: number,
): StreamableSyncSource {
  return {
    size,
    mtimeMs,
    openChunks: async function* () {
      const opened = await bridge.fileSyncReadOpen!(target);
      if (!opened.exists || !opened.sessionId) return;
      const sessionId = opened.sessionId;
      const decoder = new TextDecoder("utf-8");
      try {
        while (true) {
          const chunk = await bridge.fileSyncReadChunk!({ sessionId, maxBytes: 2 * 1024 * 1024 });
          if (chunk.bytesRead > 0) {
            yield { text: decoder.decode(chunk.bytes, { stream: !chunk.done }), bytesRead: chunk.position };
          }
          if (chunk.done) break;
        }
        const tail = decoder.decode();
        if (tail) yield { text: tail, bytesRead: opened.size };
      } finally {
        await bridge.fileSyncReadClose!({ sessionId }).catch(() => {});
      }
    },
  };
}

async function computeQuickLocalChecksumStreaming(
  includeMedia: boolean,
  targetKey: string,
): Promise<string> {
  const [core, assetKeys, mediaKeys] = await Promise.all([
    collectCoreSnapshot({ includeMediaFlag: includeMedia }),
    getAllKeys("assets"),
    includeMedia ? getAllKeys("media") : Promise.resolve([] as string[]),
  ]);
  const baseline = loadIdBaseline(targetKey);
  const idSets: Partial<Record<TombstoneStore, Set<string>>> = {};
  for (const store of TOMBSTONE_STORES) {
    if (store === "media") idSets.media = new Set(mediaKeys);
    else idSets[store] = new Set(((core[store] ?? []) as { id: string }[]).map((x) => x.id));
  }
  const explicit = loadExplicitDeletions();
  const baselineTombs = trustedBaselineDeletions(
    detectLocalDeletionsFromIdSets(idSets, baseline, Date.now(), { includeMedia }),
    explicit,
    (store) => idSets[store]?.size ?? 0,
  );
  const localTombs = mergeTombstones([baselineTombs, explicit], Date.now());
  assetKeys.sort();
  mediaKeys.sort();
  return computeStreamingSyncChecksum({
    core,
    tombstones: localTombs,
    streamSortedAssets: async (onJson) => {
      await forEachBatchByKeys("assets", assetKeys, 8, (batch) => {
        for (const item of batch as Asset[]) onJson(JSON.stringify(item));
      });
    },
    streamSortedMedia: async (onJson) => {
      if (!includeMedia) return;
      await forEachBatchByKeys("media", mediaKeys, 8, (batch) => {
        for (const item of batch as MediaItem[]) onJson(JSON.stringify(item));
      });
    },
  });
}

// The user can turn off auto-sync or change the interval while a slow write
// is in flight. Save the result without restoring stale controls or a former link.
function saveRoundPrefs(result: FileSyncPrefs): FileSyncPrefs {
  const prefs = loadSyncPrefs();
  const current = prefs.fileSync;
  if (!current || current.targetPath !== result.targetPath || current.mode !== result.mode ||
      !!current.journal !== !!result.journal) return result;
  const updated = {
    ...result,
    autoSync: current.autoSync,
    pollSeconds: current.pollSeconds,
    syncOnFocus: current.syncOnFocus,
    backgroundLarge: current.backgroundLarge,
  };
  saveSyncPrefs({ ...prefs, fileSync: updated });
  return updated;
}

function finalizeProgressiveResult(
  fsPrefs: FileSyncPrefs,
  targetKey: string,
  outcome: ProgressiveSyncOutcome,
): { summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string } {
  saveIdBaseline(targetKey, outcome.baseline);
  const counts = outcome.counts;
  const baseSummary = formatFileSyncSummary(outcome.summary);
  const summaryText = `${baseSummary} (${counts.blocks} blocks · ${counts.questions} Qs · ${counts.notes} notes${counts.highlights ? ` · ${counts.highlights} highlights` : ""})`;
  const updatedFsPrefs: FileSyncPrefs = {
    ...fsPrefs,
    lastSyncAt: Date.now(),
    lastSavedAt: outcome.savedAt,
    lastChecksum: outcome.summary.paused ? fsPrefs.lastChecksum : outcome.checksum || fsPrefs.lastChecksum,
    lastMtimeMs: outcome.mtimeMs || fsPrefs.lastMtimeMs,
    lastFileSize: outcome.fileSize || fsPrefs.lastFileSize,
    partialMediaSync: outcome.summary.paused ? true : undefined,
    lastSummary: summaryText,
  };

  return { summary: outcome.summary, prefs: saveRoundPrefs(updatedFsPrefs), message: summaryText };
}

function emptySkippedResult(fsPrefs: FileSyncPrefs): { summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string } {
  return {
    summary: {
      addedQuestions: 0,
      addedBlocks: 0,
      mergedSessions: 0,
      addedCards: 0,
      addedNotes: 0,
      addedFlashcards: 0,
      addedMedia: 0,
      deletedLocally: 0,
      conflictsFolded: 0,
      pulledRemote: false,
      pushedFile: false,
      skippedUnchanged: true,
    },
    prefs: fsPrefs,
    message: "Already up to date",
  };
}

let activeSyncPromise: Promise<{ summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string }> | null = null;

let exclusiveWork: Promise<unknown> | null = null;

/**
 * Runs work that replaces local data (reset, restore) with no sync round overlapping it. A running round is
 * paused and waited for, and rounds that start meanwhile wait their turn.
 */
export async function withSyncPaused<T>(work: () => Promise<T>): Promise<T> {
  while (exclusiveWork) await exclusiveWork;
  let release!: () => void;
  exclusiveWork = new Promise<void>((resolve) => (release = resolve));
  try {
    if (activeSyncPromise) {
      pauseActiveSync();
      await activeSyncPromise.catch(() => {});
    }
    const result = await work();
    clearHeldSync();
    return result;
  } finally {
    exclusiveWork = null;
    release();
  }
}

/**
 * Runs ONE complete Pull → Merge → Local Apply → Atomic Push round against the linked file or folder.
 * Automatically uses 3-stage progressive streaming on Android SAF and for large (12 MB+ / 500 MB+)
 * sync files on Desktop and Web so memory stays bounded and Android never crashes.
 * Coalesces concurrent calls so background focus/poll events never overlap.
 */
export async function runFileSyncRound(opts?: {
  /** If true (background poll), check cheap mtime/size first and skip full read if unchanged */
  backgroundCheckOnlyIfChanged?: boolean;
  /** Request browser permission prompt if needed (set false in background watchers) */
  interactive?: boolean;
  onStatus?: (msg: string) => void;
  onProgress?: (p: SyncProgress) => void;
  /** Fires immediately after Stage 1 Study Core saves to IndexedDB (before heavy media finishes) */
  onCoreSynced?: () => void;
  /** AbortSignal to cleanly pause Stage 2 media sync without losing Stage 1 or completed batches */
  signal?: AbortSignal;
  /** Go ahead with a deletion that stopped an earlier round (LargeDeletionError) */
  allowLargeDeletion?: boolean;
}): Promise<{ summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string }> {
  if (activeSyncPromise) return activeSyncPromise;
  // Reset or restore is replacing local data: a round now would see it half done
  while (exclusiveWork) await exclusiveWork;
  if (activeSyncPromise) return activeSyncPromise;
  if (opts?.interactive === false && getActiveSync().held) {
    // Waiting for the learner to choose; don't re-read the file every 30 seconds to ask again
    return emptySkippedResult(loadSyncPrefs().fileSync ?? { mode: "file", autoSync: false, pollSeconds: 0, syncOnFocus: false });
  }
  const report=(message:string)=>window.dispatchEvent(new CustomEvent("fa:background",{detail:message}));
  let ready=false;
  // Tracked outside any screen, so leaving the Sync screen neither stops it nor loses its progress
  const signal = beginActiveSync(opts?.interactive !== false, opts?.signal);
  activeSyncPromise = executeFileSyncRound({...opts,
    signal,
    onStatus:(msg)=>{opts?.onStatus?.(msg);reportActiveSync({status:msg})},
    onCoreSynced:()=>{ready=true;opts?.onCoreSynced?.();report("Study data ready · finishing sync");window.dispatchEvent(new Event("fa:refresh"))},
    onProgress:p=>{opts?.onProgress?.(p);reportActiveSync({progress:p});report((ready?"Study data ready · ":"")+p.label+(p.percent==null?"":" "+p.percent+"%"))}
  }).then(result=>{
    if(!result.summary.skippedUnchanged)report(result.summary.paused?"Media paused":result.message);
    endActiveSync({message:result.message,paused:!!result.summary.paused,pulledRemote:!!result.summary.pulledRemote});
    return result;
  }).catch(e=>{
    const aborted=(e as {name?:string})?.name==="AbortError";
    const held=deletionHoldOf(e);
    report(aborted?"Sync paused":held?`Sync stopped before deleting ${held.total} items · open Sync to choose`:"Sync incomplete · open Sync to retry");
    endActiveSync({message:aborted?"paused":(e as Error)?.message??String(e),paused:aborted,pulledRemote:false,...(aborted?{}:{error:(e as Error)?.message??String(e)})},held);
    throw e;
  }).finally(() => {
    activeSyncPromise = null;
  });
  return activeSyncPromise;
}

async function executeFileSyncRound(opts?: {
  backgroundCheckOnlyIfChanged?: boolean;
  interactive?: boolean;
  onStatus?: (msg: string) => void;
  onProgress?: (p: SyncProgress) => void;
  onCoreSynced?: () => void;
  signal?: AbortSignal;
  allowLargeDeletion?: boolean;
}): Promise<{ summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string }> {
  const prefs = loadSyncPrefs();
  const fsPrefs = prefs.fileSync;
  if (!fsPrefs?.targetPath) {
    throw new Error("No sync file or folder is linked yet.");
  }
  const platform = detectFileSyncPlatform();
  const includeMedia = prefs.includeMediaInCore;
  const targetKey = fsPrefs.targetPath;
  if(fsPrefs.mode==="folder"&&fsPrefs.journal){
    const target=await linkedJournal(targetKey,opts?.interactive!==false);
    const stats=await exchange(target,includeMedia,opts);
    const result=emptySkippedResult(fsPrefs);
    result.summary.skippedUnchanged=!stats.pulled&&!stats.sent;
    result.summary.pulledRemote=!!stats.pulled;
    result.summary.pushedFile=!!stats.sent;
    result.message=stats.pulled+" received · "+stats.sent+" sent · "+stats.bytes+" bytes uploaded · "+stats.elapsed+" ms";
    result.prefs={...fsPrefs,lastSyncAt:Date.now(),lastSummary:result.message};
    if (!result.summary.skippedUnchanged) result.prefs = saveRoundPrefs(result.prefs);
    return result;
  }
  const streamThreshold = isLowMemoryDevice() ? 2 * 1024 * 1024 : STREAMING_SYNC_THRESHOLD_BYTES;

  // ---------- 1. Native Android SAF Streaming Path (ALWAYS progressive, constant memory!) ----------
  if (platform === "capacitor_saf") {
    const saf = getCapacitorSaf()!;
    if (saf.openReadSession && saf.readSessionBatch && saf.closeReadSession && saf.beginWriteSession && saf.writeSessionChunk && saf.commitWriteSession && saf.abortWriteSession) {
      if (opts?.backgroundCheckOnlyIfChanged && !fsPrefs.partialMediaSync && saf.statSyncFile && fsPrefs.lastMtimeMs) {
        const st = await saf.statSyncFile({ uri: fsPrefs.targetPath }).catch(() => null);
        if (st?.exists && st.mtimeMs === fsPrefs.lastMtimeMs && (!fsPrefs.lastFileSize || st.size === fsPrefs.lastFileSize)) {
          if (fsPrefs.lastChecksum) {
            const quickChecksum = await cachedChecksum(fsPrefs,includeMedia,targetKey,st.size);
            if (quickChecksum === fsPrefs.lastChecksum) {
              return emptySkippedResult(fsPrefs);
            }
          }
        }
      }

      const outcome = await runAndroidProgressiveSync({
        plugin: saf as AndroidStreamingPlugin,
        uri: fsPrefs.targetPath,
        includeMedia,
        baseline: loadIdBaseline(targetKey),
        explicitDeletions: loadExplicitDeletions(),
        restoredItems: loadRestoredItems(),
        allowLargeDeletion: opts?.allowLargeDeletion,
        signal: opts?.signal,
        onStatus: opts?.onStatus,
        onProgress: opts?.onProgress,
        onCoreSynced: opts?.onCoreSynced,
      });
      return finalizeProgressiveResult(fsPrefs, targetKey, outcome);
    }
  }

  // ---------- 2. Electron Desktop (auto-switches to streaming IPC for large files > 12 MB) ----------
  if (platform === "electron") {
    const bridge = getNativeBridge()!;
    const st = await bridge.fileSyncStat!({ mode: fsPrefs.mode, targetPath: fsPrefs.targetPath });

    if (
      opts?.backgroundCheckOnlyIfChanged &&
      !fsPrefs.partialMediaSync &&
      fsPrefs.lastMtimeMs &&
      st.exists &&
      st.mtimeMs === fsPrefs.lastMtimeMs &&
      st.size === fsPrefs.lastFileSize && st.conflictFiles.length === 0
    ) {
      if (fsPrefs.lastChecksum) {
        const quickChecksum = await cachedChecksum(fsPrefs,includeMedia,targetKey,st.size);
        if (quickChecksum === fsPrefs.lastChecksum) {
          return emptySkippedResult(fsPrefs);
        }
      }
    }

    const [localMediaStats, localAssetStats] = await Promise.all([
      measureStoreBytes("media"),
      measureStoreBytes("assets"),
    ]);
    const estimatedLocalHeavy = localMediaStats.bytes + localAssetStats.bytes;
    const useStreamingElectron =
      Boolean(bridge.fileSyncReadOpen && bridge.fileSyncReadChunk && bridge.fileSyncReadClose && bridge.fileSyncWriteOpen && bridge.fileSyncWriteChunk && bridge.fileSyncWriteCommit && bridge.fileSyncWriteAbort) &&
      (st.size >= streamThreshold || estimatedLocalHeavy >= streamThreshold);

    if (useStreamingElectron) {
      const target = { mode: fsPrefs.mode, targetPath: fsPrefs.targetPath };
      const primarySource = st.exists ? makeElectronChunkSource(bridge, target, st.size, st.mtimeMs) : null;
      const conflictSources = st.conflictFiles.map((cname) => ({
        name: cname,
        source: makeElectronChunkSource(bridge, { ...target, conflictName: cname }, st.size || 1, st.mtimeMs),
      }));

      let activeWriteSessionId: string | null = null;

      const outcome = await runChunkedStreamSync({
        primary: primarySource,
        conflicts: conflictSources,
        includeMedia,
        baseline: loadIdBaseline(targetKey),
        explicitDeletions: loadExplicitDeletions(),
        restoredItems: loadRestoredItems(),
        allowLargeDeletion: opts?.allowLargeDeletion,
        signal: opts?.signal,
        onStatus: opts?.onStatus,
        onProgress: opts?.onProgress,
        onCoreSynced: opts?.onCoreSynced,
        openSink: async (resolvedNames) => {
          const opened = await bridge.fileSyncWriteOpen!(target);
          activeWriteSessionId = opened.sessionId;
          return {
            writeChunk: async (chunk) => {
              await bridge.fileSyncWriteChunk!({ sessionId: opened.sessionId, chunk });
            },
            commit: async () => {
              const wr = await bridge.fileSyncWriteCommit!({
                sessionId: opened.sessionId,
                resolvedConflictNames: resolvedNames,
              });
              activeWriteSessionId = null;
              return { size: wr.size, mtimeMs: wr.mtimeMs };
            },
            abort: async () => {
              if (activeWriteSessionId) {
                const id = activeWriteSessionId;
                activeWriteSessionId = null;
                await bridge.fileSyncWriteAbort!({ sessionId: id });
              }
            },
          };
        },
      });
      return finalizeProgressiveResult(fsPrefs, targetKey, outcome);
    }
  }

  // ---------- 3. Web File System Access (auto-switches to streaming Blob/Writable for large files) ----------
  let webHandle: FsaHandle | null = null;
  if (platform === "web_fsa") {
    webHandle = await loadWebHandle();
    if (!webHandle) {
      throw new Error("Browser file link was cleared — please re-link your sync file or folder.");
    }
    const perm = await checkWebHandlePermission(opts?.interactive !== false);
    if (perm !== "granted") {
      throw new Error("Browser needs permission to access your sync file — click Grant Permission & Sync.");
    }

    let primaryFile: File | null = null;
    try {
      const fh =
        webHandle.kind === "directory"
          ? await webHandle.getFileHandle(DEFAULT_SYNC_FILENAME, { create: false })
          : webHandle;
      primaryFile = await fh.getFile();
    } catch (e) {
      if ((e as { name?: string })?.name !== "NotFoundError" || webHandle.kind !== "directory") {
        // Fall through to standard retry reader below so stale disk errors get proper retry handling
        primaryFile = null;
      }
    }

    if(opts?.backgroundCheckOnlyIfChanged && !fsPrefs.partialMediaSync && fsPrefs.lastChecksum && primaryFile &&
      primaryFile.size===fsPrefs.lastFileSize && primaryFile.lastModified===fsPrefs.lastMtimeMs){
      let conflict=false;
      if(webHandle.kind==="directory")for await(const [name] of webHandle.entries()){
       if(isWebConflictName(name,DEFAULT_SYNC_FILENAME)){conflict=true;break}
      }
      if(!conflict&&await cachedChecksum(fsPrefs,includeMedia,targetKey,primaryFile.size)===fsPrefs.lastChecksum)return emptySkippedResult(fsPrefs);
    }
    const [localMediaStats, localAssetStats] = await Promise.all([
      measureStoreBytes("media"),
      measureStoreBytes("assets"),
    ]);
    const estimatedLocalHeavy = localMediaStats.bytes + localAssetStats.bytes;

    if ((primaryFile && primaryFile.size >= streamThreshold) || estimatedLocalHeavy >= streamThreshold) {
      const handleRef = webHandle;
      const conflictSources: { name: string; source: StreamableSyncSource }[] = [];
      if (handleRef.kind === "directory") {
        for await (const [name, entry] of handleRef.entries()) {
          if (entry.kind === "file" && isWebConflictName(name, DEFAULT_SYNC_FILENAME)) {
            try {
              const cf = await entry.getFile();
              if (cf.size > 0) {
                conflictSources.push({ name, source: makeBlobChunkSource(cf, cf.lastModified) });
              }
            } catch {
              /* skip unreadable conflict */
            }
          }
        }
      }

      const outcome = await runChunkedStreamSync({
        primary: primaryFile ? makeBlobChunkSource(primaryFile, primaryFile.lastModified) : null,
        conflicts: conflictSources,
        includeMedia,
        baseline: loadIdBaseline(targetKey),
        explicitDeletions: loadExplicitDeletions(),
        restoredItems: loadRestoredItems(),
        allowLargeDeletion: opts?.allowLargeDeletion,
        signal: opts?.signal,
        onStatus: opts?.onStatus,
        onProgress: opts?.onProgress,
        onCoreSynced: opts?.onCoreSynced,
        openSink: async () => {
          let lastErr: unknown = null;
          for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
            try {
              const fh =
                handleRef.kind === "directory"
                  ? await handleRef.getFileHandle(DEFAULT_SYNC_FILENAME, { create: true })
                  : handleRef;
              const writable = await fh.createWritable({ keepExistingData: false });
              return {
                writeChunk: async (chunk) => {
                  await writable.write(chunk);
                },
                commit: async () => {
                  await writable.close();
                  const updated = await fh.getFile();
                  return { size: updated.size, mtimeMs: updated.lastModified };
                },
                abort: async () => {
                  await writable.abort?.().catch(() => {});
                },
              };
            } catch (e) {
              lastErr = e;
              if (isStaleDiskStateError(e) && attempt < RETRY_DELAYS_MS.length) {
                await waitMs(RETRY_DELAYS_MS[attempt]);
                continue;
              }
              break;
            }
          }
          if (isStaleDiskStateError(lastErr)) {
            throw new Error(
              handleRef.kind !== "directory"
                ? "Could not save because your cloud app replaced this file on disk. Switch to Link Sync Folder (recommended), or click Change File to re-select it."
                : "Your cloud app briefly locked the sync file while saving. Wait 2 seconds and click Sync Now again.",
            );
          }
          throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "Could not open sync file for writing."));
        },
      });

      if (outcome.summary.pushedFile && handleRef.kind === "directory") {
        for (const cname of outcome.resolvedConflictNames) {
          await handleRef.removeEntry(cname).catch(() => {});
        }
      }
      return finalizeProgressiveResult(fsPrefs, targetKey, outcome);
    }
  }

  // ---------- 4. Compact Fast Path (small files < 12 MB on Electron/Web, or legacy Android APK) ----------
  let rawText: string | null = null;
  let remoteMtimeMs = 0;
  let remoteFileSize = 0;
  let rawConflicts: { name: string; text: string }[] = [];

  if (platform === "electron") {
    const bridge = getNativeBridge()!;
    opts?.onStatus?.("Reading sync file…");
    const readRes = await bridge.fileSyncRead!({ mode: fsPrefs.mode, targetPath: fsPrefs.targetPath });
    rawText = readRes.exists ? readRes.text : null;
    remoteMtimeMs = readRes.mtimeMs || 0;
    remoteFileSize = readRes.size || 0;
    rawConflicts = readRes.conflicts || [];
  } else if (platform === "capacitor_saf") {
    opts?.onStatus?.("Reading linked Android sync file…");
    const readRes = await getCapacitorSaf()!.readSyncFile!({ uri: fsPrefs.targetPath });
    rawText = readRes.exists && readRes.text?.trim() ? readRes.text : null;
    remoteMtimeMs = readRes.mtimeMs || 0;
    remoteFileSize = readRes.size || 0;
  } else if (platform === "web_fsa" && webHandle) {
    opts?.onStatus?.("Reading linked browser file…");
    if (webHandle.kind === "directory") {
      const dir = webHandle;
      const readRes = await readWebFileWithRetry(
        () => dir.getFileHandle(DEFAULT_SYNC_FILENAME, { create: false }),
        { allowNotFound: true, isSingleFileHandle: false },
      );
      rawText = readRes.text;
      remoteMtimeMs = readRes.lastModified;
      remoteFileSize = rawText ? rawText.length : 0;

      for await (const [name, entry] of dir.entries()) {
        if (entry.kind === "file" && isWebConflictName(name, DEFAULT_SYNC_FILENAME)) {
          try {
            const cRes = await readWebFileWithRetry(
              () => dir.getFileHandle(name, { create: false }),
              { allowNotFound: true, isSingleFileHandle: false },
            );
            if (cRes.text) rawConflicts.push({ name, text: cRes.text });
          } catch {
            /* skip unreadable conflict */
          }
        }
      }
    } else {
      const single = webHandle;
      const readRes = await readWebFileWithRetry(() => Promise.resolve(single), {
        allowNotFound: false,
        isSingleFileHandle: true,
      });
      rawText = readRes.text;
      remoteMtimeMs = readRes.lastModified;
      remoteFileSize = rawText ? rawText.length : 0;
    }
  } else {
    throw new Error("Use the 1-Tap File Sync workflow on this browser.");
  }

  let remoteEnvelope: MqbSyncFile | null = null;
  if (rawText && rawText.trim()) {
    remoteEnvelope = parseSyncFileText(rawText);
  }
  const parsedConflicts: MqbSyncFile[] = [];
  const resolvedConflictNames: string[] = [];
  for (const c of rawConflicts) {
    try {
      parsedConflicts.push(parseSyncFileText(c.text));
      resolvedConflictNames.push(c.name);
    } catch {
      /* ignore non-MQB JSON files */
    }
  }

  opts?.onStatus?.("Merging study data…");
  const local = await collectForFileSync(includeMedia);
  const baseline = loadIdBaseline(targetKey);

  const res = computeFileSyncMerge({
    local,
    remote: remoteEnvelope,
    conflicts: parsedConflicts,
    baseline,
    explicitDeletions: loadExplicitDeletions(),
    restoredItems: loadRestoredItems(),
    allowLargeDeletion: opts?.allowLargeDeletion,
    includeMedia,
  });

  if (res.needsLocalWrite) {
    opts?.onStatus?.("Updating local database…");
    await applyFileSyncResultToLocalDb(res.mergedForLocal, res.deletedIdsByStore);
    opts?.onCoreSynced?.();
  }

  let nextMtimeMs = remoteMtimeMs;
  let nextSize = remoteFileSize;
  if (res.needsFileWrite) {
    opts?.onStatus?.("Writing unified sync file atomically…");
    const payloadText = JSON.stringify(res.envelopeToWrite);
    nextSize = payloadText.length;
    if (platform === "electron") {
      const wr = await getNativeBridge()!.fileSyncWrite!({
        mode: fsPrefs.mode,
        targetPath: fsPrefs.targetPath,
        text: payloadText,
        resolvedConflictNames,
      });
      nextMtimeMs = wr.mtimeMs;
      nextSize = wr.size;
    } else if (platform === "capacitor_saf") {
      const wr = await getCapacitorSaf()!.writeSyncFile!({
        uri: fsPrefs.targetPath,
        text: payloadText,
      });
      nextMtimeMs = wr.mtimeMs || Date.now();
      nextSize = wr.size || nextSize;
    } else if (platform === "web_fsa" && webHandle) {
      const handleRef = webHandle;
      const wr = await writeWebFileWithRetry(
        () =>
          handleRef.kind === "directory"
            ? handleRef.getFileHandle(DEFAULT_SYNC_FILENAME, { create: true })
            : Promise.resolve(handleRef),
        payloadText,
        { isSingleFileHandle: handleRef.kind !== "directory" },
      );
      nextMtimeMs = wr.lastModified;
      nextSize = wr.size;
      if (handleRef.kind === "directory") {
        for (const cname of resolvedConflictNames) {
          await handleRef.removeEntry(cname).catch(() => {});
        }
      }
    }
  }

  const nextBaseline = extractIdBaseline(res.mergedForLocal);
  if (!includeMedia && baseline?.media?.length) {
    nextBaseline.media = baseline.media;
  }
  saveIdBaseline(targetKey, nextBaseline);
  const counts: SyncedSnapshotCounts = {
    blocks: res.mergedForLocal.blocks.length,
    questions: res.mergedForLocal.questions.length,
    notes: res.mergedForLocal.notes.length,
    flashcards: res.mergedForLocal.flashcards.length,
    highlights: res.mergedForLocal.pdfHighlights?.length ?? 0,
    media: res.mergedForLocal.media.length,
  };
  const baseSummary = formatFileSyncSummary(res.summary);
  const summaryText = `${baseSummary} (${counts.blocks} blocks · ${counts.questions} Qs · ${counts.notes} notes${counts.highlights ? ` · ${counts.highlights} highlights` : ""})`;
  const updatedFsPrefs: FileSyncPrefs = {
    ...fsPrefs,
    lastSyncAt: Date.now(),
    lastSavedAt: res.envelopeToWrite.savedAt,
    lastChecksum: res.envelopeToWrite.checksum,
    lastMtimeMs: nextMtimeMs || fsPrefs.lastMtimeMs,
    lastFileSize: nextSize || fsPrefs.lastFileSize,
    partialMediaSync: undefined,
    lastSummary: summaryText,
  };

  return { summary: res.summary, prefs: saveRoundPrefs(updatedFsPrefs), message: summaryText };
}

/**
 * Streaming Universal 1-Tap File Sync for Android WebView / Safari / Firefox:
 * Streams even 500 MB+ `.mqb.json` files via Blob slices and produces a chunked `Blob`
 * without ever calling `file.text()` or `JSON.stringify(500MB)`.
 */
export async function mergeUploadedSyncBlob(
  file: Blob,
  includeMedia: boolean,
  opts?: {
    onStatus?: (msg: string) => void;
    onProgress?: (p: SyncProgress) => void;
    onCoreSynced?: () => void;
    signal?: AbortSignal;
    allowLargeDeletion?: boolean;
  },
): Promise<{ mergedBlob: Blob | null; summary: FileSyncRoundSummary; message: string }> {
  const targetKey = "universal:manual";
  const chunks: string[] = [];
  let totalBytes = 0;

  const outcome = await runChunkedStreamSync({
    primary: file.size > 0 ? makeBlobChunkSource(file, Date.now()) : null,
    includeMedia,
    baseline: loadIdBaseline(targetKey),
    explicitDeletions: loadExplicitDeletions(),
    restoredItems: loadRestoredItems(),
    allowLargeDeletion: opts?.allowLargeDeletion,
    signal: opts?.signal,
    onStatus: opts?.onStatus,
    onProgress: opts?.onProgress,
    onCoreSynced: opts?.onCoreSynced,
    openSink: async () => ({
      writeChunk: async (chunk) => {
        chunks.push(chunk);
        totalBytes += chunk.length;
      },
      commit: async () => ({ size: totalBytes, mtimeMs: Date.now() }),
      abort: async () => {
        chunks.length = 0;
      },
    }),
  });

  saveIdBaseline(targetKey, outcome.baseline);
  return {
    mergedBlob: outcome.summary.pushedFile ? new Blob(chunks, { type: "application/json;charset=utf-8" }) : null,
    summary: outcome.summary,
    message: formatFileSyncSummary(outcome.summary),
  };
}

/**
 * Legacy string-based Universal 1-Tap File Sync kept for backwards compatibility & small files.
 */
export async function mergeUploadedSyncFile(
  fileText: string,
  includeMedia: boolean,
): Promise<{ mergedJson: string; summary: FileSyncRoundSummary; message: string }> {
  const remote = fileText.trim() ? parseSyncFileText(fileText) : null;
  const local = await collectForFileSync(includeMedia);
  const targetKey = "universal:manual";
  const baseline = loadIdBaseline(targetKey);
  const res = computeFileSyncMerge({
    local,
    remote,
    baseline,
    explicitDeletions: loadExplicitDeletions(),
    restoredItems: loadRestoredItems(),
    includeMedia,
  });
  if (res.needsLocalWrite) {
    await applyFileSyncResultToLocalDb(res.mergedForLocal, res.deletedIdsByStore);
  }
  const nextBaseline = extractIdBaseline(res.mergedForLocal);
  if (!includeMedia && baseline?.media?.length) {
    nextBaseline.media = baseline.media;
  }
  saveIdBaseline(targetKey, nextBaseline);
  return {
    mergedJson: JSON.stringify(res.envelopeToWrite),
    summary: res.summary,
    message: formatFileSyncSummary(res.summary),
  };
}

// ---------- Selective PDF Sync via Linked Sync Folder (Zero OAuth) ----------

export function canSyncPdfsToFolder(fsPrefs?: FileSyncPrefs): boolean {
  if (!fsPrefs?.targetPath) return false;
  const plat = detectFileSyncPlatform();
  if (plat === "electron") return !!getNativeBridge()?.fileSyncPdfList;
  if (plat === "web_fsa") return fsPrefs.mode === "folder";
  return false;
}

export async function listFolderSyncedPdfs(interactive = false): Promise<FolderPdfItem[]> {
  const fsPrefs = loadSyncPrefs().fileSync;
  if (!fsPrefs?.targetPath) return [];
  const plat = detectFileSyncPlatform();

  if (plat === "electron") {
    const bridge = getNativeBridge();
    if (!bridge?.fileSyncPdfList) return [];
    return bridge.fileSyncPdfList({ mode: fsPrefs.mode, targetPath: fsPrefs.targetPath });
  }

  if (plat === "web_fsa" && fsPrefs.mode === "folder") {
    const handle = await loadWebHandle();
    if (!handle || handle.kind !== "directory" || !handle.getDirectoryHandle) return [];
    const perm = await checkWebHandlePermission(interactive);
    if (perm !== "granted") return [];

    const out: FolderPdfItem[] = [];
    const scanWebDir = async (dir: FsaDirHandle, relativeDir: "pdfs" | "root") => {
      const metaByBase = new Map<string, Partial<FolderPdfItem>>();
      const pdfEntries: { docId: string; fileName: string; fh: FsaFileHandle; isManaged: boolean }[] = [];

      for await (const [name, entry] of dir.entries()) {
        if (entry.kind !== "file" || name.includes(".tmp.")) continue;
        if (/\.meta\.json$/i.test(name)) {
          try {
            const f = await entry.getFile();
            const key = name.replace(/\.meta\.json$/i, "").toLowerCase();
            metaByBase.set(key, JSON.parse(await f.text()) as Partial<FolderPdfItem>);
          } catch {
            /* ignore */
          }
          continue;
        }
        if (/\.pdf$/i.test(name)) {
          const pm = name.match(/^(?:mqb-pdf-|usmle-studio-pdf-)(.+)\.pdf$/i);
          const docId = pm ? pm[1] : `folder_${relativeDir}_${name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
          pdfEntries.push({ docId, fileName: name, fh: entry, isManaged: !!pm });
        }
      }

      for (const item of pdfEntries) {
        try {
          const f = await item.fh.getFile();
          const baseKey = item.fileName.replace(/\.pdf$/i, "").toLowerCase();
          const meta = metaByBase.get(baseKey);
          out.push({
            docId: item.docId,
            fileName: item.fileName,
            relativeDir,
            name:
              typeof meta?.name === "string" && meta.name.trim()
                ? meta.name.trim()
                : item.isManaged
                  ? `${item.docId}.pdf`
                  : item.fileName,
            size: f.size,
            pageCount: Number(meta?.pageCount) || 0,
            pageOffset: typeof meta?.pageOffset === "number" ? meta.pageOffset : 0,
            addedAt: Number(meta?.addedAt) || f.lastModified,
            mtimeMs: f.lastModified,
            ...(typeof meta?.fingerprint === "string" ? { fingerprint: meta.fingerprint } : {}),
          });
        } catch {
          /* skip */
        }
      }
    };

    try {
      const pdfDir = await handle.getDirectoryHandle("pdfs", { create: false });
      await scanWebDir(pdfDir, "pdfs");
    } catch {
      /* pdfs/ subfolder may not exist yet */
    }
    await scanWebDir(handle, "root");
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  return [];
}

export async function uploadSelectedPdfToSyncFolder(
  docId: string,
  onStatus?: (msg: string) => void,
): Promise<FolderPdfItem> {
  const fsPrefs = loadSyncPrefs().fileSync;
  if (!fsPrefs?.targetPath) throw new Error("Link a Sync Folder above first.");
  const doc = await getOne("pdfDocs", docId);
  if (!doc) throw new Error("PDF not found locally.");

  const fingerprint = doc.fingerprint ?? (await computePdfFingerprint(doc.blob));
  if (!doc.fingerprint) {
    await putOne("pdfDocs", { ...doc, fingerprint });
  }

  const plat = detectFileSyncPlatform();
  onStatus?.(`Copying ${doc.name} (${(doc.size / 1024 / 1024).toFixed(1)} MB) to sync folder…`);

  if (plat === "electron") {
    const bridge = getNativeBridge();
    if (!bridge?.fileSyncPdfWrite) throw new Error("Update the desktop app to enable native folder PDF sync.");
    const bytes = new Uint8Array(await doc.blob.arrayBuffer());
    return bridge.fileSyncPdfWrite({
      mode: fsPrefs.mode,
      targetPath: fsPrefs.targetPath,
      docId: doc.id,
      bytes,
      meta: {
        name: doc.name,
        pageCount: doc.pageCount,
        pageOffset: doc.pageOffset,
        addedAt: doc.addedAt,
        fingerprint,
      },
    });
  }

  if (plat === "web_fsa" && fsPrefs.mode === "folder") {
    const handle = await loadWebHandle();
    if (!handle || handle.kind !== "directory" || !handle.getDirectoryHandle) {
      throw new Error("Re-link your Sync Folder to grant browser write access.");
    }
    const perm = await checkWebHandlePermission(true);
    if (perm !== "granted") throw new Error("Browser folder permission was not granted.");
    const pdfDir = await handle.getDirectoryHandle("pdfs", { create: true });
    const fileName = `mqb-pdf-${doc.id}.pdf`;
    const metaName = `mqb-pdf-${doc.id}.meta.json`;

    const savedPdf = await writeWebFileWithRetry(
      () => pdfDir.getFileHandle(fileName, { create: true }),
      doc.blob,
      { isSingleFileHandle: false },
    );

    await writeWebFileWithRetry(
      () => pdfDir.getFileHandle(metaName, { create: true }),
      JSON.stringify({
        id: doc.id,
        name: doc.name,
        size: doc.size,
        pageCount: doc.pageCount,
        pageOffset: doc.pageOffset,
        addedAt: doc.addedAt,
        fingerprint,
      }),
      { isSingleFileHandle: false },
    );

    return {
      docId: doc.id,
      fileName,
      relativeDir: "pdfs",
      name: doc.name,
      size: savedPdf.size,
      pageCount: doc.pageCount,
      pageOffset: doc.pageOffset,
      addedAt: doc.addedAt,
      mtimeMs: savedPdf.lastModified,
      fingerprint,
    };
  }

  throw new Error("Link a Sync Folder (not a single file) to sync PDFs without Google Drive.");
}

export async function downloadFolderPdfToDevice(
  item: FolderPdfItem,
  onStatus?: (msg: string) => void,
): Promise<PdfDoc> {
  const fsPrefs = loadSyncPrefs().fileSync;
  if (!fsPrefs?.targetPath) throw new Error("No Sync Folder linked.");
  const plat = detectFileSyncPlatform();
  onStatus?.(`Loading ${item.name} from sync folder…`);

  let blob: Blob;
  let meta: Partial<FolderPdfItem> = item;

  if (plat === "electron") {
    const bridge = getNativeBridge();
    if (!bridge?.fileSyncPdfRead) throw new Error("Native folder PDF read not available.");
    const res = await bridge.fileSyncPdfRead({
      mode: fsPrefs.mode,
      targetPath: fsPrefs.targetPath,
      docId: item.docId,
      fileName: item.fileName,
      relativeDir: item.relativeDir,
    });
    const copy = new Uint8Array(res.bytes.byteLength);
    copy.set(res.bytes);
    blob = new Blob([copy], { type: "application/pdf" });
    if (res.meta) meta = { ...item, ...res.meta };
  } else if (plat === "web_fsa" && fsPrefs.mode === "folder") {
    const handle = await loadWebHandle();
    if (!handle || handle.kind !== "directory" || !handle.getDirectoryHandle) {
      throw new Error("Re-link your Sync Folder to read PDFs.");
    }
    const perm = await checkWebHandlePermission(true);
    if (perm !== "granted") throw new Error("Browser folder permission was not granted.");
    const targetDir =
      item.relativeDir === "root"
        ? handle
        : await handle.getDirectoryHandle("pdfs", { create: false });
    const fh = await targetDir.getFileHandle(item.fileName, { create: false });
    const f = await fh.getFile();
    blob = new Blob([await f.arrayBuffer()], { type: "application/pdf" });
  } else {
    throw new Error("Sync Folder PDF import requires a linked folder.");
  }

  const fingerprint = await computePdfFingerprint(blob);
  const { closePdf, openPdf } = await import("../pdf/pdfProcessor");
  const { extractPdfBookmarkOutline } = await import("../pdf/pdfOutline");
  const probeId = `probe_${Date.now()}`;
  const pdf = await openPdf(probeId, blob);
  const pageCount = pdf.numPages;
  const bookmarkOutline = await extractPdfBookmarkOutline(pdf).catch(() => []);
  closePdf(probeId);

  // Match canonical cross-device identity so notes, highlights, offset, outline & lastPage stay linked!
  const [localDocs, notes, highlights] = await Promise.all([
    listPdfDocs().catch(() => []),
    getAll("notes").catch(() => []),
    getAll("pdfHighlights").catch(() => []),
  ]);
  const manifest = loadSyncedPdfManifestCache();
  const matched = matchCanonicalPdfIdentity(
    { name: meta.name || item.name, size: blob.size, pageCount, fingerprint },
    { localDocs, manifest, notes, highlights },
  );

  if (matched?.source === "local") {
    const existing = await getOne("pdfDocs", matched.id);
    if (existing) {
      const patched: PdfDoc = { ...existing, fingerprint: existing.fingerprint ?? fingerprint };
      if (!existing.fingerprint) await putOne("pdfDocs", patched);
      return patched.indexedPages < patched.pageCount
        ? indexPdf(patched, (done, total) => onStatus?.(`Indexing ${patched.name} (${done}/${total} pages)…`))
        : patched;
    }
  }

  const isManagedId = !item.docId.startsWith("folder_");
  const canonicalId = matched?.id ?? (isManagedId ? item.docId : `pdf_${fingerprint.slice(3, 15)}`);
  const syncedMeta = matched?.meta;
  const now = Date.now();
  const doc: PdfDoc = {
    id: canonicalId,
    name: syncedMeta?.name || meta.name || item.name,
    size: blob.size,
    pageCount,
    addedAt: syncedMeta?.addedAt ?? meta.addedAt ?? now,
    updatedAt: syncedMeta?.updatedAt ?? now,
    fingerprint,
    ...(syncedMeta?.lastPage ? { lastPage: syncedMeta.lastPage } : {}),
    ...(syncedMeta?.category ? { category: syncedMeta.category } : {}),
    indexedPages: 0,
    pageOffset:
      syncedMeta?.pageOffset ??
      (typeof meta.pageOffset === "number" ? meta.pageOffset : item.pageOffset),
    ...(syncedMeta?.outline?.length
      ? { outline: syncedMeta.outline, outlineVersion: syncedMeta.outlineVersion }
      : bookmarkOutline.length
        ? { outline: bookmarkOutline }
        : {}),
    blob,
  };
  await putOne("pdfDocs", doc);
  onStatus?.(`Indexing ${doc.name} (0/${doc.pageCount} pages)…`);
  return indexPdf(doc, (done, total) => onStatus?.(`Indexing ${doc.name} (${done}/${total} pages)…`));
}

export async function deleteFolderSyncedPdf(item: Pick<FolderPdfItem, "docId" | "fileName" | "relativeDir">): Promise<void> {
  const fsPrefs = loadSyncPrefs().fileSync;
  if (!fsPrefs?.targetPath) return;
  const plat = detectFileSyncPlatform();

  if (plat === "electron") {
    await getNativeBridge()?.fileSyncPdfDelete?.({
      mode: fsPrefs.mode,
      targetPath: fsPrefs.targetPath,
      docId: item.docId,
      fileName: item.fileName,
      relativeDir: item.relativeDir,
    });
    return;
  }

  if (plat === "web_fsa" && fsPrefs.mode === "folder") {
    const handle = await loadWebHandle();
    if (!handle || handle.kind !== "directory" || !handle.getDirectoryHandle) return;
    const perm = await checkWebHandlePermission(true);
    if (perm !== "granted") return;
    try {
      const targetDir =
        item.relativeDir === "root"
          ? handle
          : await handle.getDirectoryHandle("pdfs", { create: false });
      await targetDir.removeEntry(item.fileName).catch(() => {});
      await targetDir.removeEntry(item.fileName.replace(/\.pdf$/i, ".meta.json")).catch(() => {});
    } catch {
      /* ignore */
    }
  }
}


async function linkedJournal(targetPath:string,interactive:boolean):Promise<import("./journal").JournalTarget>{
 const native=getNativeBridge()?.journalFile;
 if(native)return {
  id:targetPath,names:new Set(await native({targetPath}) as string[]),
  read:async name=>await native({targetPath,name}) as string,
  write:async(name,text)=>{await native({targetPath,name,text})}
 };
 const dir=await loadWebHandle();
 if(dir?.kind!=="directory"||await checkWebHandlePermission(interactive)!=="granted")throw Error("Grant access to your sync folder or switch back to snapshot sync.");
 const names=new Set<string>();
 for await(const [name] of dir.entries())names.add(name);
 return {id:targetPath,names,
  read:async name=>(await (await dir.getFileHandle(name)).getFile()).text(),
  write:async(name,text)=>{
   const sink=await(await dir.getFileHandle(name,{create:true})).createWritable();
   try{await sink.write(text);await sink.close()}catch(e){await sink.abort?.();throw e}
  }};
}

// Cache only a verified digest taken across a stable database revision.
// Recheck hourly even if the remote provider preserves modification times.
async function cachedChecksum(fs:FileSyncPrefs,media:boolean,key:string,size:number){
 const id=JSON.stringify(["idle",key,media,fs.lastMtimeMs,size,fs.lastChecksum]);
 const before=await revision();
 const saved=await syncState<{revision:number;at:number}>(id);
 if(saved&&saved.revision===before&&Date.now()-saved.at<3600000&&Date.now()>=saved.at)return fs.lastChecksum;
 const sum=await computeQuickLocalChecksumStreaming(media,key);
 if(sum===fs.lastChecksum&&before===await revision())await syncState(id,{revision:before,at:Date.now()});
 return sum;
}
