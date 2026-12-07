// Cross-platform File / Folder Sync Adapters:
// 1. Electron Desktop (Windows/macOS/Linux): native atomic temp-file + rename, cheap fs.stat polling, conflict folding.
// 2. Web Browser (Chrome/Edge/Brave): File System Access API with handle persisted in IndexedDB + permission re-grant.
// 3. Capacitor Android / Universal fallback: optional native SAF plugin hook + 1-tap file pick/save workflow.

import {
  applyFileSyncResultToLocalDb,
  clearIdBaseline,
  collectForFileSync,
  computeFileSyncMerge,
  DEFAULT_SYNC_FILENAME,
  extractIdBaseline,
  formatFileSyncSummary,
  loadIdBaseline,
  parseSyncFileText,
  saveIdBaseline,
  type FileSyncRoundSummary,
  type MqbSyncFile,
} from "./fileSync";
import { loadSyncPrefs, saveSyncPrefs, type FileSyncPrefs } from "./backup";

import { getOne, putOne } from "../db/qbankDb";
import { indexPdf } from "../pdf/pdfLibrary";
import type { PdfDoc } from "../types";

export type FileSyncPlatform = "electron" | "web_fsa" | "capacitor_saf" | "universal_manual";

export interface FolderPdfItem {
  docId: string;
  fileName: string;
  name: string;
  size: number;
  pageCount: number;
  pageOffset: number;
  addedAt: number;
  mtimeMs: number;
}

interface NativeFileSyncBridge {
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
  fileSyncPdfList?: (target: { mode: "file" | "folder"; targetPath: string }) => Promise<FolderPdfItem[]>;
  fileSyncPdfWrite?: (req: {
    mode: "file" | "folder";
    targetPath: string;
    docId: string;
    bytes: Uint8Array;
    meta: { name: string; pageCount: number; pageOffset: number; addedAt: number };
  }) => Promise<FolderPdfItem>;
  fileSyncPdfRead?: (req: {
    mode: "file" | "folder";
    targetPath: string;
    docId: string;
    fileName?: string;
  }) => Promise<{ docId: string; bytes: Uint8Array; meta?: Partial<FolderPdfItem> }>;
  fileSyncPdfDelete?: (req: {
    mode: "file" | "folder";
    targetPath: string;
    docId: string;
    fileName?: string;
  }) => Promise<{ ok: boolean }>;
}

interface CapacitorSafPlugin {
  pickSyncFile?: () => Promise<{ uri: string; name: string } | null>;
  readSyncFile?: (opts: { uri: string }) => Promise<{ text: string; exists: boolean; mtimeMs?: number; size?: number }>;
  writeSyncFile?: (opts: { uri: string; text: string }) => Promise<{ mtimeMs?: number; size?: number }>;
}

// Browser File System Access API minimal structural types (not always present in TS DOM lib)
interface FsaPermissionOpts {
  mode?: "read" | "readwrite";
}
interface FsaFileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string | Blob | Uint8Array): Promise<void>; close(): Promise<void> }>;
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
      pollSeconds: 30,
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
      autoSync: false,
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
      autoSync: false,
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
  const next = { ...prefs };
  delete next.fileSync;
  saveSyncPrefs(next);
}

// ---------- Single-Round Sync Execution ----------

let activeSyncPromise: Promise<{ summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string }> | null = null;

/**
 * Runs ONE complete Pull → Merge → Local Apply → Atomic Push round against the linked file or folder.
 * Coalesces concurrent calls so background focus/poll events never overlap.
 */
export async function runFileSyncRound(opts?: {
  /** If true (background poll), check cheap mtime/size first and skip full read if unchanged */
  backgroundCheckOnlyIfChanged?: boolean;
  /** Request browser permission prompt if needed (set false in background watchers) */
  interactive?: boolean;
  onStatus?: (msg: string) => void;
}): Promise<{ summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string }> {
  if (activeSyncPromise) return activeSyncPromise;
  activeSyncPromise = executeFileSyncRound(opts).finally(() => {
    activeSyncPromise = null;
  });
  return activeSyncPromise;
}

async function executeFileSyncRound(opts?: {
  backgroundCheckOnlyIfChanged?: boolean;
  interactive?: boolean;
  onStatus?: (msg: string) => void;
}): Promise<{ summary: FileSyncRoundSummary; prefs: FileSyncPrefs; message: string }> {
  const prefs = loadSyncPrefs();
  const fsPrefs = prefs.fileSync;
  if (!fsPrefs?.targetPath) {
    throw new Error("No sync file or folder is linked yet.");
  }
  const platform = detectFileSyncPlatform();
  const includeMedia = prefs.includeMediaInCore;
  const targetKey = fsPrefs.targetPath;

  let rawText: string | null = null;
  let remoteMtimeMs = 0;
  let rawConflicts: { name: string; text: string }[] = [];
  let webHandle: FsaHandle | null = null;

  if (platform === "electron") {
    const bridge = getNativeBridge()!;
    if (opts?.backgroundCheckOnlyIfChanged && fsPrefs.lastMtimeMs) {
      const st = await bridge.fileSyncStat!({ mode: fsPrefs.mode, targetPath: fsPrefs.targetPath });
      if (st.exists && st.mtimeMs === fsPrefs.lastMtimeMs && st.conflictFiles.length === 0) {
        // Remote file hasn't changed on disk — check if local study data changed
        const localQuick = await collectForFileSync(includeMedia);
        const baseline = loadIdBaseline(targetKey);
        const quickMerge = computeFileSyncMerge({
          local: localQuick,
          remote: null,
          baseline,
          includeMedia,
        });
        if (fsPrefs.lastChecksum && quickMerge.envelopeToWrite.checksum === fsPrefs.lastChecksum) {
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
      }
    }
    opts?.onStatus?.("Reading sync file…");
    const readRes = await bridge.fileSyncRead!({ mode: fsPrefs.mode, targetPath: fsPrefs.targetPath });
    rawText = readRes.exists ? readRes.text : null;
    remoteMtimeMs = readRes.mtimeMs || 0;
    rawConflicts = readRes.conflicts || [];
  } else if (platform === "capacitor_saf") {
    opts?.onStatus?.("Reading linked Android sync file…");
    const readRes = await getCapacitorSaf()!.readSyncFile!({ uri: fsPrefs.targetPath });
    rawText = readRes.exists && readRes.text?.trim() ? readRes.text : null;
    remoteMtimeMs = readRes.mtimeMs || 0;
  } else if (platform === "web_fsa") {
    webHandle = await loadWebHandle();
    if (!webHandle) {
      throw new Error("Browser file link was cleared — please re-link your sync file or folder.");
    }
    const perm = await checkWebHandlePermission(opts?.interactive !== false);
    if (perm !== "granted") {
      throw new Error("Browser needs permission to access your sync file — click Grant Permission & Sync.");
    }
    opts?.onStatus?.("Reading linked browser file…");
    if (webHandle.kind === "directory") {
      try {
        const fh = await webHandle.getFileHandle(DEFAULT_SYNC_FILENAME, { create: false });
        const f = await fh.getFile();
        remoteMtimeMs = f.lastModified;
        const txt = await f.text();
        rawText = txt.trim() ? txt : null;
      } catch {
        rawText = null;
      }
      // Scan folder for cloud conflicted copies
      for await (const [name, entry] of webHandle.entries()) {
        if (entry.kind === "file" && isWebConflictName(name, DEFAULT_SYNC_FILENAME)) {
          try {
            const cf = await entry.getFile();
            const txt = await cf.text();
            if (txt.trim()) rawConflicts.push({ name, text: txt });
          } catch {
            /* skip unreadable conflict */
          }
        }
      }
    } else {
      const f = await webHandle.getFile();
      remoteMtimeMs = f.lastModified;
      const txt = await f.text();
      rawText = txt.trim() ? txt : null;
    }
  } else {
    throw new Error("Use the 1-Tap File Sync workflow on this browser.");
  }

  // Parse remote + any conflict copies cleanly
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

  // Fast short-circuit: if remote savedAt & checksum match our last sync AND no conflicts AND local matches checksum, done!
  opts?.onStatus?.("Merging study data…");
  const local = await collectForFileSync(includeMedia);
  const baseline = loadIdBaseline(targetKey);

  const res = computeFileSyncMerge({
    local,
    remote: remoteEnvelope,
    conflicts: parsedConflicts,
    baseline,
    includeMedia,
  });

  if (res.needsLocalWrite) {
    opts?.onStatus?.("Updating local database…");
    await applyFileSyncResultToLocalDb(res.mergedForLocal, res.deletedIdsByStore);
  }

  let nextMtimeMs = remoteMtimeMs;
  if (res.needsFileWrite) {
    opts?.onStatus?.("Writing unified sync file atomically…");
    const payloadText = JSON.stringify(res.envelopeToWrite);
    if (platform === "electron") {
      const wr = await getNativeBridge()!.fileSyncWrite!({
        mode: fsPrefs.mode,
        targetPath: fsPrefs.targetPath,
        text: payloadText,
        resolvedConflictNames,
      });
      nextMtimeMs = wr.mtimeMs;
    } else if (platform === "capacitor_saf") {
      const wr = await getCapacitorSaf()!.writeSyncFile!({
        uri: fsPrefs.targetPath,
        text: payloadText,
      });
      nextMtimeMs = wr.mtimeMs || Date.now();
    } else if (platform === "web_fsa" && webHandle) {
      const targetFh =
        webHandle.kind === "directory"
          ? await webHandle.getFileHandle(DEFAULT_SYNC_FILENAME, { create: true })
          : webHandle;
      const writable = await targetFh.createWritable();
      await writable.write(payloadText);
      await writable.close();
      const updatedFile = await targetFh.getFile();
      nextMtimeMs = updatedFile.lastModified;
      if (webHandle.kind === "directory") {
        for (const cname of resolvedConflictNames) {
          await webHandle.removeEntry(cname).catch(() => {});
        }
      }
    }
  }

  // Update sync baseline & prefs
  saveIdBaseline(targetKey, extractIdBaseline(res.mergedForLocal));
  const summaryText = formatFileSyncSummary(res.summary);
  const updatedFsPrefs: FileSyncPrefs = {
    ...fsPrefs,
    lastSyncAt: Date.now(),
    lastSavedAt: res.envelopeToWrite.savedAt,
    lastChecksum: res.envelopeToWrite.checksum,
    lastMtimeMs: nextMtimeMs || fsPrefs.lastMtimeMs,
    lastSummary: summaryText,
  };
  saveSyncPrefs({ ...loadSyncPrefs(), fileSync: updatedFsPrefs });

  return { summary: res.summary, prefs: updatedFsPrefs, message: summaryText };
}

/**
 * Universal 1-Tap File Sync for Android WebView / Safari / Firefox (browsers without File System Access API):
 * Reads a user-selected `.mqb.json` (e.g. from Android Google Drive / OneDrive / Syncthing document picker),
 * merges it with local IndexedDB, applies tombstones, and returns the unified JSON string ready to save/share back.
 */
export async function mergeUploadedSyncFile(
  fileText: string,
  includeMedia: boolean,
): Promise<{ mergedJson: string; summary: FileSyncRoundSummary; message: string }> {
  const remote = fileText.trim() ? parseSyncFileText(fileText) : null;
  const local = await collectForFileSync(includeMedia);
  const targetKey = "universal:manual";
  const baseline = loadIdBaseline(targetKey);
  const res = computeFileSyncMerge({ local, remote, baseline, includeMedia });
  if (res.needsLocalWrite) {
    await applyFileSyncResultToLocalDb(res.mergedForLocal, res.deletedIdsByStore);
  }
  saveIdBaseline(targetKey, extractIdBaseline(res.mergedForLocal));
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
    let pdfDir: FsaDirHandle;
    try {
      pdfDir = await handle.getDirectoryHandle("pdfs", { create: false });
    } catch {
      return [];
    }
    const metaById = new Map<string, Partial<FolderPdfItem>>();
    const pdfEntries: { docId: string; fileName: string; fh: FsaFileHandle }[] = [];
    for await (const [name, entry] of pdfDir.entries()) {
      if (entry.kind !== "file") continue;
      const mm = name.match(/^(?:mqb-pdf-|usmle-studio-pdf-)(.+)\.meta\.json$/i);
      if (mm) {
        try {
          const f = await entry.getFile();
          metaById.set(mm[1], JSON.parse(await f.text()) as Partial<FolderPdfItem>);
        } catch {
          /* ignore */
        }
        continue;
      }
      const pm = name.match(/^(?:mqb-pdf-|usmle-studio-pdf-)(.+)\.pdf$/i);
      if (pm) pdfEntries.push({ docId: pm[1], fileName: name, fh: entry });
    }
    const out: FolderPdfItem[] = [];
    for (const item of pdfEntries) {
      try {
        const f = await item.fh.getFile();
        const meta = metaById.get(item.docId);
        out.push({
          docId: item.docId,
          fileName: item.fileName,
          name: (typeof meta?.name === "string" && meta.name.trim()) ? meta.name.trim() : `${item.docId}.pdf`,
          size: f.size,
          pageCount: Number(meta?.pageCount) || 0,
          pageOffset: typeof meta?.pageOffset === "number" ? meta.pageOffset : 0,
          addedAt: Number(meta?.addedAt) || f.lastModified,
          mtimeMs: f.lastModified,
        });
      } catch {
        /* skip */
      }
    }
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

    const pdfFh = await pdfDir.getFileHandle(fileName, { create: true });
    const wPdf = await pdfFh.createWritable();
    await wPdf.write(doc.blob);
    await wPdf.close();

    const metaFh = await pdfDir.getFileHandle(metaName, { create: true });
    const wMeta = await metaFh.createWritable();
    await wMeta.write(
      JSON.stringify({
        id: doc.id,
        name: doc.name,
        size: doc.size,
        pageCount: doc.pageCount,
        pageOffset: doc.pageOffset,
        addedAt: doc.addedAt,
      }),
    );
    await wMeta.close();

    const savedFile = await pdfFh.getFile();
    return {
      docId: doc.id,
      fileName,
      name: doc.name,
      size: savedFile.size,
      pageCount: doc.pageCount,
      pageOffset: doc.pageOffset,
      addedAt: doc.addedAt,
      mtimeMs: savedFile.lastModified,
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
    const pdfDir = await handle.getDirectoryHandle("pdfs", { create: false });
    const fh = await pdfDir.getFileHandle(item.fileName, { create: false });
    const f = await fh.getFile();
    blob = new Blob([await f.arrayBuffer()], { type: "application/pdf" });
  } else {
    throw new Error("Sync Folder PDF import requires a linked folder.");
  }

  const { openPdf } = await import("../pdf/pdfProcessor");
  const pdf = await openPdf(item.docId, blob);
  const doc: PdfDoc = {
    id: item.docId,
    name: meta.name || item.name,
    size: blob.size,
    pageCount: pdf.numPages,
    addedAt: meta.addedAt || Date.now(),
    indexedPages: 0,
    pageOffset: typeof meta.pageOffset === "number" ? meta.pageOffset : item.pageOffset,
    blob,
  };
  await putOne("pdfDocs", doc);
  onStatus?.(`Indexing ${doc.name} (0/${doc.pageCount} pages)…`);
  return indexPdf(doc, (done, total) => onStatus?.(`Indexing ${doc.name} (${done}/${total} pages)…`));
}

export async function deleteFolderSyncedPdf(item: Pick<FolderPdfItem, "docId" | "fileName">): Promise<void> {
  const fsPrefs = loadSyncPrefs().fileSync;
  if (!fsPrefs?.targetPath) return;
  const plat = detectFileSyncPlatform();

  if (plat === "electron") {
    await getNativeBridge()?.fileSyncPdfDelete?.({
      mode: fsPrefs.mode,
      targetPath: fsPrefs.targetPath,
      docId: item.docId,
      fileName: item.fileName,
    });
    return;
  }

  if (plat === "web_fsa" && fsPrefs.mode === "folder") {
    const handle = await loadWebHandle();
    if (!handle || handle.kind !== "directory" || !handle.getDirectoryHandle) return;
    const perm = await checkWebHandlePermission(true);
    if (perm !== "granted") return;
    try {
      const pdfDir = await handle.getDirectoryHandle("pdfs", { create: false });
      await pdfDir.removeEntry(item.fileName).catch(() => {});
      await pdfDir.removeEntry(item.fileName.replace(/\.pdf$/i, ".meta.json")).catch(() => {});
    } catch {
      /* ignore */
    }
  }
}

