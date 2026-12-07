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

module.exports = {
  DEFAULT_SYNC_FILENAME,
  isConflictFilename,
  resolveSyncFilePath,
  statSyncTarget,
  readSyncTarget,
  writeSyncTargetAtomic,
  pickSyncTarget,
};
