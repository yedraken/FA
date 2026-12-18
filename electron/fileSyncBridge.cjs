// Native desktop File / Folder Sync bridge for Medical Question Bank (MQB).
// Reads/writes a single `.mqb.json` file (or `mqb-sync.mqb.json` inside a linked folder)
// using atomic temp-file + rename writes, fast mtime/size stat checks, and automatic
// cloud-conflict-copy discovery & cleanup (OneDrive / Google Drive / Dropbox / Syncthing).

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_SYNC_FILENAME = "mqb-sync.mqb.json";

function resolveSyncFilePath(target) {
  if (!target || typeof target.targetPath !== "string" || !target.targetPath.trim()) {
    throw new Error("No sync file or folder path configured.");
  }
  const clean = path.resolve(target.targetPath.trim());
  if (target.mode === "folder") {
    return { dir: clean, filePath: path.join(clean, DEFAULT_SYNC_FILENAME), baseName: DEFAULT_SYNC_FILENAME };
  }
  return { dir: path.dirname(clean), filePath: clean, baseName: path.basename(clean) };
}

/**
 * Detects cloud-sync conflict copies in the same folder for a given sync filename:
 * - Dropbox: `mqb-sync (John's conflicted copy 2026-12-07).mqb.json`
 * - Syncthing: `mqb-sync.sync-conflict-20261207-120000-ABCDEF.mqb.json`
 * - OneDrive / Google Drive / Windows: `mqb-sync (1).mqb.json`, `mqb-sync - Copy.mqb.json`, `mqb-sync-LAPTOP.mqb.json`
 */
function isConflictFilename(candidateName, primaryBaseName) {
  if (!candidateName || candidateName === primaryBaseName) return false;
  if (candidateName.includes(".tmp.")) return false;
  const lower = candidateName.toLowerCase();
  if (!lower.endsWith(".json")) return false;

  // Extract stem before `.mqb.json` or `.json`
  const stem = primaryBaseName.replace(/(\.mqb)?\.json$/i, "").toLowerCase();
  if (!stem || !lower.startsWith(stem)) return false;
  const rest = lower.slice(stem.length);

  // Match common cloud conflict suffixes
  if (/sync-conflict/i.test(rest)) return true;
  if (/conflicted copy/i.test(rest)) return true;
  if (/\s*-\s*copy\b/i.test(rest)) return true;
  if (/^\s*\(\d+\)\.?/i.test(rest)) return true;
  if (/^-[a-z0-9_-]{2,}(\.mqb)?\.json$/i.test(rest)) return true;
  return false;
}

async function listConflictFiles(dir, baseName) {
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && isConflictFilename(e.name, baseName))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

async function statSyncTarget(target) {
  const { dir, filePath, baseName } = resolveSyncFilePath(target);
  const conflictFiles = target.mode === "folder" ? await listConflictFiles(dir, baseName) : [];
  try {
    const st = await fs.promises.stat(filePath);
    return {
      exists: true,
      filePath,
      name: baseName,
      mtimeMs: st.mtimeMs,
      size: st.size,
      conflictFiles,
    };
  } catch (e) {
    if (e && e.code === "ENOENT") {
      return {
        exists: false,
        filePath,
        name: baseName,
        mtimeMs: 0,
        size: 0,
        conflictFiles,
      };
    }
    throw e;
  }
}

async function readSyncTarget(target) {
  const { dir, filePath, baseName } = resolveSyncFilePath(target);
  const conflictNames = target.mode === "folder" ? await listConflictFiles(dir, baseName) : [];
  const conflicts = [];
  for (const cname of conflictNames) {
    try {
      const text = await fs.promises.readFile(path.join(dir, cname), "utf8");
      conflicts.push({ name: cname, text });
    } catch {
      /* skip unreadable conflict copy */
    }
  }

  try {
    const [st, text] = await Promise.all([
      fs.promises.stat(filePath),
      fs.promises.readFile(filePath, "utf8"),
    ]);
    return {
      exists: true,
      filePath,
      name: baseName,
      mtimeMs: st.mtimeMs,
      size: st.size,
      text,
      conflicts,
    };
  } catch (e) {
    if (e && e.code === "ENOENT") {
      return {
        exists: false,
        filePath,
        name: baseName,
        mtimeMs: 0,
        size: 0,
        text: null,
        conflicts,
      };
    }
    throw e;
  }
}

async function renameWithRetry(src, dest) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await fs.promises.rename(src, dest);
      return;
    } catch (e) {
      lastErr = e;
      // Windows cloud sync agents (OneDrive/Dropbox) can briefly lock dest; retry shortly
      if (e && (e.code === "EPERM" || e.code === "EBUSY" || e.code === "EACCES")) {
        await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
  // Last-resort fallback: copy over dest then unlink tmp
  await fs.promises.copyFile(src, dest);
  await fs.promises.unlink(src).catch(() => {});
  if (lastErr && !(await fs.promises.stat(dest).catch(() => null))) throw lastErr;
}

async function writeSyncTargetAtomic(req) {
  const { mode, targetPath, text, resolvedConflictNames } = req || {};
  if (typeof text !== "string") throw new Error("Sync payload must be a JSON string.");
  const { dir, filePath, baseName } = resolveSyncFilePath({ mode, targetPath });
  await fs.promises.mkdir(dir, { recursive: true });

  const rand = crypto.randomBytes(6).toString("hex");
  const tmpPath = path.join(dir, `.${baseName}.tmp.${process.pid}.${rand}`);
  try {
    await fs.promises.writeFile(tmpPath, text, "utf8");
    await renameWithRetry(tmpPath, filePath);
  } catch (e) {
    await fs.promises.unlink(tmpPath).catch(() => {});
    throw e;
  }

  // Safely clean up any conflicted copies that were folded into this write
  const cleanedConflicts = [];
  if (mode === "folder" && Array.isArray(resolvedConflictNames)) {
    for (const cname of resolvedConflictNames) {
      if (typeof cname !== "string" || !isConflictFilename(cname, baseName)) continue;
      try {
        await fs.promises.unlink(path.join(dir, cname));
        cleanedConflicts.push(cname);
      } catch {
        /* ignore if cloud app already removed it */
      }
    }
  }

  const st = await fs.promises.stat(filePath);
  return {
    filePath,
    name: baseName,
    mtimeMs: st.mtimeMs,
    size: st.size,
    cleanedConflicts,
  };
}

async function pickSyncTarget(dialog, win, kind) {
  if (kind === "folder") {
    const res = await dialog.showOpenDialog(win || undefined, {
      title: "Choose Sync Folder (OneDrive, Google Drive, Dropbox, Syncthing…)",
      properties: ["openDirectory", "createDirectory"],
    });
    if (res.canceled || !res.filePaths?.length) return null;
    const folder = res.filePaths[0];
    return {
      mode: "folder",
      targetPath: folder,
      displayName: path.basename(folder) || folder,
      filePath: path.join(folder, DEFAULT_SYNC_FILENAME),
    };
  }

  if (kind === "create_file") {
    const res = await dialog.showSaveDialog(win || undefined, {
      title: "Create MQB Sync File",
      defaultPath: DEFAULT_SYNC_FILENAME,
      filters: [
        { name: "MQB Sync File (*.mqb.json)", extensions: ["mqb.json", "json"] },
      ],
    });
    if (res.canceled || !res.filePath) return null;
    let chosen = res.filePath;
    if (!chosen.toLowerCase().endsWith(".json")) chosen += ".mqb.json";
    return {
      mode: "file",
      targetPath: chosen,
      displayName: path.basename(chosen),
      filePath: chosen,
    };
  }

  // Default: link existing file
  const res = await dialog.showOpenDialog(win || undefined, {
    title: "Link Existing MQB Sync File (.mqb.json)",
    properties: ["openFile"],
    filters: [
      { name: "MQB Sync / Backup (*.mqb.json, *.json)", extensions: ["json"] },
    ],
  });
  if (res.canceled || !res.filePaths?.length) return null;
  const chosen = res.filePaths[0];
  return {
    mode: "file",
    targetPath: chosen,
    displayName: path.basename(chosen),
    filePath: chosen,
  };
}

function resolvePdfSubdir(target) {
  const { dir } = resolveSyncFilePath(target);
  return path.join(dir, "pdfs");
}

function sanitizeDocId(docId) {
  const clean = String(docId || "").replace(/[^a-zA-Z0-9._-]/g, "");
  if (!clean) throw new Error("Invalid PDF document ID.");
  return clean;
}

async function listFolderPdfs(target) {
  const { dir } = resolveSyncFilePath(target);
  const pdfDir = resolvePdfSubdir(target);
  const out = [];
  const seen = new Set();

  const scanDir = async (folderPath, relativeDir) => {
    let entries = [];
    try {
      entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
    } catch (e) {
      if (e && e.code === "ENOENT") return;
      throw e;
    }

    for (const e of entries) {
      if (!e.isFile()) continue;
      if (!/\.pdf$/i.test(e.name) || e.name.includes(".tmp.")) continue;
      const managedMatch = e.name.match(/^(?:mqb-pdf-|usmle-studio-pdf-)(.+)\.pdf$/i);
      const docId = managedMatch
        ? managedMatch[1]
        : `folder_${crypto.createHash("sha1").update(`${relativeDir}/${e.name}`).digest("hex").slice(0, 12)}`;
      const pdfPath = path.join(folderPath, e.name);
      const metaPath = path.join(folderPath, e.name.replace(/\.pdf$/i, ".meta.json"));
      try {
        const st = await fs.promises.stat(pdfPath);
        let meta = {};
        try {
          meta = JSON.parse(await fs.promises.readFile(metaPath, "utf8"));
        } catch {
          /* plain PDF without sidecar metadata */
        }
        const key = `${relativeDir}:${e.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          docId,
          fileName: e.name,
          relativeDir,
          name: typeof meta.name === "string" && meta.name.trim() ? meta.name.trim() : e.name,
          size: st.size,
          pageCount: Number(meta.pageCount) || 0,
          pageOffset: typeof meta.pageOffset === "number" ? meta.pageOffset : 0,
          addedAt: Number(meta.addedAt) || st.mtimeMs,
          mtimeMs: st.mtimeMs,
          ...(typeof meta.fingerprint === "string" ? { fingerprint: meta.fingerprint } : {}),
        });
      } catch {
        /* skip unreadable file */
      }
    }
  };

  await scanDir(pdfDir, "pdfs");
  if (target.mode === "folder") {
    await scanDir(dir, "root");
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function writeFolderPdf(req) {
  const { mode, targetPath, docId, bytes, meta } = req || {};
  const safeId = sanitizeDocId(docId);
  const pdfDir = resolvePdfSubdir({ mode, targetPath });
  await fs.promises.mkdir(pdfDir, { recursive: true });

  const fileName = `mqb-pdf-${safeId}.pdf`;
  const pdfPath = path.join(pdfDir, fileName);
  const metaPath = path.join(pdfDir, `mqb-pdf-${safeId}.meta.json`);
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes || []);
  if (!buf.length) throw new Error("PDF data is empty.");

  const rand = crypto.randomBytes(6).toString("hex");
  const tmpPdf = path.join(pdfDir, `.${fileName}.tmp.${process.pid}.${rand}`);
  try {
    await fs.promises.writeFile(tmpPdf, buf);
    await renameWithRetry(tmpPdf, pdfPath);
  } catch (e) {
    await fs.promises.unlink(tmpPdf).catch(() => {});
    throw e;
  }

  const metaJson = JSON.stringify({
    id: safeId,
    name: meta?.name || `${safeId}.pdf`,
    size: buf.length,
    pageCount: Number(meta?.pageCount) || 0,
    pageOffset: typeof meta?.pageOffset === "number" ? meta.pageOffset : 0,
    addedAt: Number(meta?.addedAt) || Date.now(),
    ...(meta?.fingerprint ? { fingerprint: meta.fingerprint } : {}),
  });
  const tmpMeta = path.join(pdfDir, `.${safeId}.meta.tmp.${process.pid}.${rand}`);
  try {
    await fs.promises.writeFile(tmpMeta, metaJson, "utf8");
    await renameWithRetry(tmpMeta, metaPath);
  } catch (e) {
    await fs.promises.unlink(tmpMeta).catch(() => {});
    throw e;
  }

  const st = await fs.promises.stat(pdfPath);
  return {
    docId: safeId,
    fileName,
    relativeDir: "pdfs",
    name: meta?.name || `${safeId}.pdf`,
    size: st.size,
    pageCount: Number(meta?.pageCount) || 0,
    pageOffset: typeof meta?.pageOffset === "number" ? meta.pageOffset : 0,
    addedAt: Number(meta?.addedAt) || st.mtimeMs,
    mtimeMs: st.mtimeMs,
    ...(meta?.fingerprint ? { fingerprint: meta.fingerprint } : {}),
  };
}

async function readFolderPdf(req) {
  const { mode, targetPath, docId, fileName, relativeDir } = req || {};
  const safeId = sanitizeDocId(docId);
  const { dir } = resolveSyncFilePath({ mode, targetPath });
  const baseDir = relativeDir === "root" ? dir : resolvePdfSubdir({ mode, targetPath });
  const preferred = fileName && !fileName.includes("/") && !fileName.includes("\\") ? fileName : `mqb-pdf-${safeId}.pdf`;
  const pdfPath = path.join(baseDir, preferred);
  const metaPath = path.join(baseDir, preferred.replace(/\.pdf$/i, ".meta.json"));

  const buf = await fs.promises.readFile(pdfPath);
  let meta = {};
  try {
    meta = JSON.parse(await fs.promises.readFile(metaPath, "utf8"));
  } catch {
    /* ignore */
  }
  return {
    docId: safeId,
    bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
    meta,
  };
}

async function deleteFolderPdf(req) {
  const { mode, targetPath, docId, fileName, relativeDir } = req || {};
  const safeId = sanitizeDocId(docId);
  const { dir } = resolveSyncFilePath({ mode, targetPath });
  const baseDir = relativeDir === "root" ? dir : resolvePdfSubdir({ mode, targetPath });
  const preferred = fileName && !fileName.includes("/") && !fileName.includes("\\") ? fileName : `mqb-pdf-${safeId}.pdf`;
  await fs.promises.unlink(path.join(baseDir, preferred)).catch(() => {});
  await fs.promises.unlink(path.join(baseDir, preferred.replace(/\.pdf$/i, ".meta.json"))).catch(() => {});
  return { ok: true };
}

// ---------- Streaming Chunked Read / Write Sessions (for 500 MB+ sync files) ----------

const readStreams = new Map();
const writeStreams = new Map();

async function openSyncReadStream(target) {
  const { dir, filePath, baseName } = resolveSyncFilePath(target);
  const conflictFiles = target.mode === "folder" ? await listConflictFiles(dir, baseName) : [];
  const targetFilePath =
    target.conflictName && typeof target.conflictName === "string" && isConflictFilename(target.conflictName, baseName)
      ? path.join(dir, target.conflictName)
      : filePath;

  let st;
  try {
    st = await fs.promises.stat(targetFilePath);
  } catch (e) {
    if (e && e.code === "ENOENT") {
      return {
        exists: false,
        sessionId: null,
        filePath: targetFilePath,
        name: path.basename(targetFilePath),
        mtimeMs: 0,
        size: 0,
        conflictFiles,
      };
    }
    throw e;
  }

  const fh = await fs.promises.open(targetFilePath, "r");
  const sessionId = `er_${crypto.randomBytes(8).toString("hex")}`;
  readStreams.set(sessionId, { fh, position: 0, size: st.size });
  return {
    exists: true,
    sessionId,
    filePath: targetFilePath,
    name: path.basename(targetFilePath),
    mtimeMs: st.mtimeMs,
    size: st.size,
    conflictFiles,
  };
}

async function readSyncStreamChunk(req) {
  const { sessionId, maxBytes } = req || {};
  const entry = readStreams.get(sessionId);
  if (!entry) throw new Error("Read stream session not found.");
  const chunkLen = Math.max(64 * 1024, Math.min(8 * 1024 * 1024, Number(maxBytes) || 2 * 1024 * 1024));
  const buf = Buffer.allocUnsafe(Math.min(chunkLen, Math.max(1, entry.size - entry.position)));
  const { bytesRead } = await entry.fh.read(buf, 0, buf.length, entry.position);
  entry.position += bytesRead;
  const done = bytesRead === 0 || entry.position >= entry.size;
  return {
    bytes: new Uint8Array(buf.buffer, buf.byteOffset, bytesRead),
    bytesRead,
    position: entry.position,
    totalSize: entry.size,
    done,
  };
}

async function closeSyncReadStream(req) {
  const { sessionId } = req || {};
  const entry = readStreams.get(sessionId);
  if (!entry) return { ok: true };
  readStreams.delete(sessionId);
  await entry.fh.close().catch(() => {});
  return { ok: true };
}

async function beginSyncWriteStream(target) {
  const { dir, filePath, baseName } = resolveSyncFilePath(target);
  await fs.promises.mkdir(dir, { recursive: true });
  const rand = crypto.randomBytes(6).toString("hex");
  const tmpPath = path.join(dir, `.${baseName}.tmp.${process.pid}.${rand}`);
  const fh = await fs.promises.open(tmpPath, "w");
  const sessionId = `ew_${crypto.randomBytes(8).toString("hex")}`;
  writeStreams.set(sessionId, {
    fh,
    dir,
    filePath,
    baseName,
    tmpPath,
    mode: target.mode,
    bytesWritten: 0,
  });
  return { sessionId };
}

async function writeSyncStreamChunk(req) {
  const { sessionId, chunk } = req || {};
  const entry = writeStreams.get(sessionId);
  if (!entry) throw new Error("Write stream session not found.");
  if (typeof chunk !== "string") throw new Error("Chunk must be a UTF-8 string.");
  const buf = Buffer.from(chunk, "utf8");
  let offset = 0;
  while (offset < buf.length) {
    const { bytesWritten } = await entry.fh.write(buf, offset, buf.length - offset);
    offset += bytesWritten;
    entry.bytesWritten += bytesWritten;
  }
  return { bytesWritten: entry.bytesWritten };
}

async function commitSyncWriteStream(req) {
  const { sessionId, resolvedConflictNames } = req || {};
  const entry = writeStreams.get(sessionId);
  if (!entry) throw new Error("Write stream session not found.");
  writeStreams.delete(sessionId);
  try {
    await entry.fh.close();
    await renameWithRetry(entry.tmpPath, entry.filePath);
  } catch (e) {
    await entry.fh.close().catch(() => {});
    await fs.promises.unlink(entry.tmpPath).catch(() => {});
    throw e;
  }

  const cleanedConflicts = [];
  if (entry.mode === "folder" && Array.isArray(resolvedConflictNames)) {
    for (const cname of resolvedConflictNames) {
      if (typeof cname !== "string" || !isConflictFilename(cname, entry.baseName)) continue;
      try {
        await fs.promises.unlink(path.join(entry.dir, cname));
        cleanedConflicts.push(cname);
      } catch {
        /* ignore */
      }
    }
  }

  const st = await fs.promises.stat(entry.filePath);
  return {
    filePath: entry.filePath,
    name: entry.baseName,
    mtimeMs: st.mtimeMs,
    size: st.size,
    cleanedConflicts,
  };
}

async function abortSyncWriteStream(req) {
  const { sessionId } = req || {};
  const entry = writeStreams.get(sessionId);
  if (!entry) return { ok: true };
  writeStreams.delete(sessionId);
  await entry.fh.close().catch(() => {});
  await fs.promises.unlink(entry.tmpPath).catch(() => {});
  return { ok: true };
}

module.exports = {
  DEFAULT_SYNC_FILENAME,
  isConflictFilename,
  resolveSyncFilePath,
  statSyncTarget,
  readSyncTarget,
  writeSyncTargetAtomic,
  openSyncReadStream,
  readSyncStreamChunk,
  closeSyncReadStream,
  beginSyncWriteStream,
  writeSyncStreamChunk,
  commitSyncWriteStream,
  abortSyncWriteStream,
  pickSyncTarget,
  listFolderPdfs,
  writeFolderPdf,
  readFolderPdf,
  deleteFolderPdf,
};

// Separate append-only namespace. Only content-addressed journal names are legal.
async function journalFile({targetPath, name, text}) {
  const root = path.resolve(targetPath);
  const allowed = /^fa-(?:part|log-dev_[a-z0-9-]+-\d+)-[0-9a-f]{64}\.json$/;
  if (name === undefined) return (await fs.promises.readdir(root)).filter(n => allowed.test(n));
  if (!allowed.test(name) || path.basename(name) !== name) throw Error("Invalid sync object");
  const file = path.join(root,name);
  if (text === undefined) {
    if (!(await fs.promises.lstat(file)).isFile()) throw Error("Invalid journal entry");
    return fs.promises.readFile(file,"utf8");
  }
  const hash=crypto.createHash("sha256").update(text).digest("hex");
  if (!name.endsWith("-"+hash+".json")) throw Error("Journal checksum mismatch");
  const tmp=file+".tmp."+crypto.randomUUID();
  try {
    await fs.promises.writeFile(tmp,text,{flag:"wx"});
    await renameWithRetry(tmp,file);
  } finally { await fs.promises.unlink(tmp).catch(()=>{}); }
}
module.exports.journalFile=journalFile;
