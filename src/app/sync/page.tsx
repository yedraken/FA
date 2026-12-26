"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { btn, card, input } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { downloadBlob } from "@/lib/export/anki";
import { markBackedUp } from "@/lib/storageSafety";
import { clearPdfPageCache } from "@/lib/pdf/pdfLibrary";
import { closePdf } from "@/lib/pdf/pdfProcessor";
import {
  DEFAULT_SYNC_PREFS,
  exportSnapshotToBlob,
  formatBytes,
  importSnapshotFromBlob,
  loadSyncPrefs,
  measureLocalStorage,
  removeLocalPdfKeepMetadata,
  resetLocalAppData,
  saveSyncPrefs,
  type StorageBreakdown,
  type SyncPrefs,
} from "@/lib/sync/backup";
import {
  deleteDriveFile,
  detectOAuthEnvironment,
  downloadCloudPdfToDevice,
  fetchDriveUser,
  inspectDriveSyncState,
  requestDriveAccessToken,
  ensureFreshDriveToken,
  setDriveSession,
  syncStudyCoreWithDrive,driveJournal,testDriveTransfers,
  uploadSelectedPdfToDrive,
  type CloudPdfItem,
  type DriveSyncState,
  type DriveUser,
  type OAuthEnvironment,
} from "@/lib/sync/googleDrive";
import { SimpleFileSyncCard } from "@/components/sync/SimpleFileSyncCard";
import { LargeDeletionPrompt } from "@/components/sync/LargeDeletionPrompt";
import { deletionHoldOf, keepHeldItems, type DeletionHold } from "@/lib/sync/deletionSafety";
import {
  canSyncPdfsToFolder,
  deleteFolderSyncedPdf,
  downloadFolderPdfToDevice,
  listFolderSyncedPdfs,
  uploadSelectedPdfToSyncFolder,
  withSyncPaused,
  type FolderPdfItem,
} from "@/lib/sync/fileSyncAdapter";
import { NOTES_CHANGED_EVENT } from "@/lib/notes";
import { PDF_HIGHLIGHTS_CHANGED_EVENT } from "@/lib/pdf/pdfHighlights";
import { normalizePdfName } from "@/lib/pdf/pdfIdentity";
import { getOne } from "@/lib/db/qbankDb";
import type { PdfDoc } from "@/lib/types";

type DocMeta = Omit<PdfDoc, "blob">;

interface UnifiedPdfRow {
  docId: string;
  name: string;
  size: number;
  pageCount: number;
  local?: DocMeta;
  folder?: FolderPdfItem;
  cloud?: CloudPdfItem;
}

export default function SyncPage() {
  const [prefs, setPrefs] = useState<SyncPrefs>(() => ({ ...DEFAULT_SYNC_PREFS }));
  const [storage, setStorage] = useState<StorageBreakdown | null>(null);
  const [localPdfs, setLocalPdfs] = useState<DocMeta[]>([]);
  const [folderPdfs, setFolderPdfs] = useState<FolderPdfItem[]>([]);
  const [originUrl, setOriginUrl] = useState("http://localhost:3000");
  const [oauthEnv, setOauthEnv] = useState<OAuthEnvironment>("web_browser");
  const [showSecret, setShowSecret] = useState(false);

  // Google Drive live session state (access token kept in memory only, never persisted)
  const [token, setToken] = useState<string | null>(null);
  const [driveUser, setDriveUser] = useState<DriveUser | null>(null);
  const [driveState, setDriveState] = useState<DriveSyncState | null>(null);
  const [manualToken, setManualToken] = useState("");
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  // Offline backup/restore options
  const [exportMedia, setExportMedia] = useState(true);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");

  // Activity state
  const [busy, setBusy] = useState<string | null>(null);
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** A Drive sync that stopped before deleting a lot here, waiting for a choice */
  const [driveHold, setDriveHold] = useState<{ hold: DeletionHold; direction: "merge" | "push" | "pull" } | null>(null);

  // Reset Local Data modal state (backup strongly encouraged, never forced)
  const [resetOpen, setResetOpen] = useState(false);
  const [resetStudy, setResetStudy] = useState(true);
  const [resetPdfs, setResetPdfs] = useState(false);
  const [resetSettings, setResetSettings] = useState(false);
  const [resetConfirmed, setResetConfirmed] = useState(false);
  const [resetBackupDone, setResetBackupDone] = useState(false);

  const folderPdfReady = canSyncPdfsToFolder(prefs.fileSync);

  const refreshLocal = useCallback(async () => {
    const [st, docs, fPdfs] = await Promise.all([
      measureLocalStorage(),
      listPdfDocs(),
      listFolderSyncedPdfs(false).catch(() => [] as FolderPdfItem[]),
    ]);
    setStorage(st);
    setLocalPdfs(docs);
    setFolderPdfs(fPdfs);
  }, []);

  useEffect(() => {
    setPrefs(loadSyncPrefs());
    if (typeof window !== "undefined") {
      setOriginUrl(window.location.origin);
      setOauthEnv(detectOAuthEnvironment());
    }
    void refreshLocal();
  }, [refreshLocal]);

  const updatePrefs = (patch: Partial<SyncPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveSyncPrefs(next);
      return next;
    });
  };

  const togglePdfOptIn = (docId: string) => {
    const set = new Set(prefs.syncedPdfIds);
    if (set.has(docId)) set.delete(docId);
    else set.add(docId);
    updatePrefs({ syncedPdfIds: [...set] });
  };

  // Unified local + sync-folder + Google Drive PDF rows (reconciled by id, fingerprint, or size+name)
  const pdfRows = useMemo<UnifiedPdfRow[]>(() => {
    const map = new Map<string, UnifiedPdfRow>();
    for (const d of localPdfs) {
      map.set(d.id, { docId: d.id, name: d.name, size: d.size, pageCount: d.pageCount, local: d });
    }
    for (const f of folderPdfs) {
      let existing = map.get(f.docId);
      if (!existing && f.fingerprint) {
        existing = [...map.values()].find((r) => r.local?.fingerprint && r.local.fingerprint === f.fingerprint);
      }
      if (!existing) {
        const fn = normalizePdfName(f.name);
        existing = [...map.values()].find(
          (r) => r.size === f.size && (fn ? normalizePdfName(r.name) === fn : true),
        );
      }
      if (existing) {
        existing.folder = f;
      } else {
        map.set(f.docId, {
          docId: f.docId,
          name: f.name,
          size: f.size,
          pageCount: f.pageCount,
          folder: f,
        });
      }
    }
    for (const c of driveState?.cloudPdfs ?? []) {
      const existing = map.get(c.docId);
      if (existing) {
        existing.cloud = c;
      } else {
        map.set(c.docId, {
          docId: c.docId,
          name: c.name,
          size: c.size,
          pageCount: c.pageCount,
          cloud: c,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [localPdfs, folderPdfs, driveState]);

  const checkedUploadCandidates = useMemo(
    () => pdfRows.filter((r) => r.local && prefs.syncedPdfIds.includes(r.docId)),
    [pdfRows, prefs.syncedPdfIds],
  );

  // ---------- Google Drive Connect & Sync ----------

  const finishConnect = async (accessToken: string) => {
    setBusy("Connecting to Google Drive…");
    setErr(null);
    setMsg(null);
    try {
      const freshLocal = await listPdfDocs();
      const [user, state] = await Promise.all([
        fetchDriveUser(accessToken),
        inspectDriveSyncState(
          accessToken,
          freshLocal.map((d) => ({
            id: d.id,
            name: d.name,
            size: d.size,
            pageCount: d.pageCount,
            pageOffset: d.pageOffset,
            addedAt: d.addedAt,
          })),
        ),
      ]);
      setLocalPdfs(freshLocal);
      setToken(accessToken);
      setDriveUser(user);
      setDriveState(state);
      updatePrefs({ lastSyncAccount: user.emailAddress || user.displayName });
      setMsg(
        `Connected to Google Drive (${user.emailAddress || user.displayName}). ${
          state.coreFile ? `Found cloud backup (${formatBytes(state.coreFile.size ?? 0)}).` : "Ready for your first sync."
        }`,
      );
    } catch (e) {
      setErr((e as Error).message);
      setToken(null);
      setDriveUser(null);
      setDriveState(null);
    } finally {
      setBusy(null);
    }
  };

  const connectGoogleDrive = async (forceInteractive = false) => {
    setErr(null);
    setMsg(null);
    if (!prefs.googleClientId.trim()) {
      setErr(
        oauthEnv === "electron_desktop"
          ? "Paste your Google OAuth Desktop Client ID (and Client Secret) below — see the 2-minute Desktop setup steps."
          : "Paste your Google OAuth Web Client ID below (see the 2-minute setup steps) to link Google Drive.",
      );
      return;
    }
    setBusy(
      oauthEnv === "electron_desktop"
        ? prefs.googleRefreshToken && !forceInteractive
          ? "Reconnecting to Google Drive…"
          : "Opening Google Sign-In in your system browser…"
        : "Opening Google Sign-In…",
    );
    try {
      const res = await requestDriveAccessToken(prefs.googleClientId.trim(), "select_account", {
        clientSecret: prefs.googleClientSecret?.trim(),
        refreshToken: prefs.googleRefreshToken,
        forceInteractive,
      });
      if (res.refreshToken && res.refreshToken !== prefs.googleRefreshToken) {
        updatePrefs({ googleRefreshToken: res.refreshToken });
      }
      // Lets long syncs renew the ~1 hour token: silently with the desktop refresh token, or (browser) through
      // Google's popup at the start of a sync, while the click still counts as a user gesture.
      let refreshToken = res.refreshToken ?? prefs.googleRefreshToken;
      setDriveSession({
        ...res,
        refresh: () =>
          requestDriveAccessToken(prefs.googleClientId.trim(), "", {
            clientSecret: prefs.googleClientSecret?.trim(),
            refreshToken,
          }),
        onRefresh: (t) => {
          setToken(t.accessToken);
          if (t.refreshToken && t.refreshToken !== refreshToken) {
            refreshToken = t.refreshToken;
            updatePrefs({ googleRefreshToken: t.refreshToken });
          }
        },
      });
      await finishConnect(res.accessToken);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  };

  const disconnectDrive = (forgetRefresh = false) => {
    setDriveSession(null);
    setToken(null);
    setDriveUser(null);
    setDriveState(null);
    if (forgetRefresh) updatePrefs({ googleRefreshToken: undefined });
    setMsg("Disconnected from Google Drive (local data untouched).");
  };

  async function checkDrive(){
    if (!token) return;
    setErr(null);setMsg(null);setBusy("Testing Drive…");
    try{
      await testDriveTransfers(token,setBusy);
      setMsg("Drive passed both transfer checks. Both downloads matched byte for byte and both temporary files were removed.");
    }catch(e){setErr(String(e))}finally{setBusy(null)}
  }

  async function runChanges(){
    if(!token)return;
    setBusy("Checking Drive changes…"); setErr(null);setMsg(null);
    try{
      const live=await ensureFreshDriveToken(token);
      const r=await driveJournal(live,prefs.includeMediaInCore,setBusy);
      await refreshLocal();
      setMsg(r.pulled+" received · "+r.sent+" sent · "+formatBytes(r.bytes)+" uploaded in "+r.elapsed+" ms");
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    }catch(e){setErr(String(e))}finally{setBusy(null)}
  }
  const runDriveSync = async (direction: "merge" | "push" | "pull", allowLargeDeletion = false) => {
    if (!token) return;
    setDriveHold(null);
    setErr(null);
    setMsg(null);
    setBusy(direction === "push" ? "Pushing to Drive…" : direction === "pull" ? "Pulling from Drive…" : "Syncing with Google Drive…");
    try {
      const live = await ensureFreshDriveToken(token);
      const { state, summary } = await syncStudyCoreWithDrive(live, {
        direction,
        includeMedia: prefs.includeMediaInCore,
        allowLargeDeletion,
        onStatus: setBusy,
      });

      // Optionally upload any local PDFs the user explicitly opted into (using fresh IndexedDB list)
      let uploadedPdfs = 0;
      const latestPrefs = loadSyncPrefs();
      if (direction !== "pull" && latestPrefs.syncedPdfIds.length > 0) {
        const freshLocal = await listPdfDocs();
        const cloudById = new Map(state.cloudPdfs.map((c) => [c.docId, c]));
        for (const docId of latestPrefs.syncedPdfIds) {
          const localDoc = freshLocal.find((d) => d.id === docId);
          if (!localDoc) continue;
          const existingCloud = cloudById.get(docId);
          if (existingCloud && existingCloud.size === localDoc.size) continue;
          const uploaded = await uploadSelectedPdfToDrive(live, state.folderId, docId, existingCloud, setBusy);
          cloudById.set(docId, uploaded);
          uploadedPdfs++;
        }
        state.cloudPdfs = [...cloudById.values()];
      }

      setDriveState(state);
      await refreshLocal();
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
      window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
      window.dispatchEvent(new Event(PDF_HIGHLIGHTS_CHANGED_EVENT));

      const detailParts: string[] = [];
      if (summary.addedQuestions) detailParts.push(`+${summary.addedQuestions} Q(s)`);
      if (summary.addedBlocks) detailParts.push(`+${summary.addedBlocks} block(s)`);
      if (summary.mergedSessions) detailParts.push(`${summary.mergedSessions} session(s) updated`);
      if (summary.addedNotes) detailParts.push(`+${summary.addedNotes} note(s)`);
      if (summary.addedHighlights) detailParts.push(`+${summary.addedHighlights} highlight(s)`);
      if (summary.addedFlashcards) detailParts.push(`+${summary.addedFlashcards} flashcard(s)`);
      if (summary.addedMedia) detailParts.push(`+${summary.addedMedia} Reservoir item(s)`);
      if (summary.deletedLocally) detailParts.push(`-${summary.deletedLocally} deleted`);
      if (uploadedPdfs) detailParts.push(`${uploadedPdfs} selected PDF(s) uploaded`);
      const summaryLine = detailParts.length ? detailParts.join(" · ") : "Everything is up to date";
      updatePrefs({ lastSyncAt: Date.now(), lastSyncSummary: summaryLine });
      setMsg(`Google Drive sync complete — ${summaryLine}.`);
    } catch (e) {
      const hold = deletionHoldOf(e);
      if (hold) setDriveHold({ hold, direction });
      else setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const uploadSinglePdf = async (row: UnifiedPdfRow) => {
    if (!token || !driveState || !row.local) return;
    setErr(null);
    setMsg(null);
    setPdfBusyId(row.docId);
    try {
      const live = await ensureFreshDriveToken(token);
      const uploaded = await uploadSelectedPdfToDrive(live, driveState.folderId, row.docId, row.cloud, setBusy);
      setDriveState((prev) =>
        prev
          ? {
              ...prev,
              cloudPdfs: [...prev.cloudPdfs.filter((c) => c.docId !== row.docId), uploaded],
            }
          : prev,
      );
      if (!prefs.syncedPdfIds.includes(row.docId)) {
        updatePrefs({ syncedPdfIds: [...prefs.syncedPdfIds, row.docId] });
      }
      setMsg(`Uploaded “${row.name}” (${formatBytes(row.size)}) to Google Drive.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
      setBusy(null);
    }
  };

  const syncSinglePdfToFolder = async (row: UnifiedPdfRow) => {
    if (!row.local) return;
    setErr(null);
    setMsg(null);
    setPdfBusyId(row.docId);
    try {
      const saved = await uploadSelectedPdfToSyncFolder(row.docId, setBusy);
      setFolderPdfs((prev) => [...prev.filter((f) => f.docId !== row.docId), saved].sort((a, b) => a.name.localeCompare(b.name)));
      if (!prefs.syncedPdfIds.includes(row.docId)) {
        updatePrefs({ syncedPdfIds: [...prefs.syncedPdfIds, row.docId] });
      }
      setMsg(`Saved “${row.name}” (${formatBytes(row.size)}) into your Sync Folder (pdfs/).`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
      setBusy(null);
    }
  };

  const downloadSingleFolderPdf = async (row: UnifiedPdfRow) => {
    if (!row.folder) return;
    setErr(null);
    setMsg(null);
    setPdfBusyId(row.docId);
    try {
      await downloadFolderPdfToDevice(row.folder, setBusy);
      await refreshLocal();
      setMsg(`Imported & indexed “${row.name}” from your Sync Folder.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
      setBusy(null);
    }
  };

  const deleteSingleFolderPdf = async (row: UnifiedPdfRow) => {
    if (!row.folder) return;
    setErr(null);
    setMsg(null);
    setPdfBusyId(row.docId);
    try {
      await deleteFolderSyncedPdf(row.folder);
      setFolderPdfs((prev) => prev.filter((f) => f.docId !== row.docId));
      setMsg(`Removed “${row.name}” from your Sync Folder (local copy untouched).`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
    }
  };

  const exportSinglePdfFile = async (row: UnifiedPdfRow) => {
    if (!row.local) return;
    setErr(null);
    setPdfBusyId(row.docId);
    try {
      const full = await getOne("pdfDocs", row.docId);
      if (!full?.blob) throw new Error("PDF data not found locally.");
      const url = URL.createObjectURL(full.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = full.name.toLowerCase().endsWith(".pdf") ? full.name : `${full.name}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setMsg(`Exported “${a.download}” — drop it into any cloud folder or transfer to another device.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
    }
  };

  const syncAllCheckedPdfs = async () => {
    if (!checkedUploadCandidates.length) return;
    setErr(null);
    setMsg(null);
    let done = 0;
    for (const r of checkedUploadCandidates) {
      if (folderPdfReady) {
        await syncSinglePdfToFolder(r);
        done++;
      }
      if (token && driveState) {
        await uploadSinglePdf(r);
        if (!folderPdfReady) done++;
      }
    }
    if (done > 0) {
      setMsg(`Synced ${checkedUploadCandidates.length} checked PDF(s) cleanly.`);
    }
  };

  const downloadSinglePdf = async (row: UnifiedPdfRow) => {
    if (!token || !row.cloud) return;
    setErr(null);
    setMsg(null);
    setPdfBusyId(row.docId);
    try {
      await downloadCloudPdfToDevice(await ensureFreshDriveToken(token), row.cloud, setBusy);
      await refreshLocal();
      setMsg(`Downloaded & indexed “${row.name}” onto this device.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
      setBusy(null);
    }
  };

  const freeLocalPdf = async (row: UnifiedPdfRow) => {
    if (!row.local) return;
    setErr(null);
    setMsg(null);
    setPdfBusyId(row.docId);
    try {
      closePdf(row.docId);
      await removeLocalPdfKeepMetadata(row.docId);
      await refreshLocal();
      setMsg(
        `Removed local copy of “${row.name}” (freed ${formatBytes(row.size)}). ${
          row.folder || row.cloud ? "It remains safely backed up in your sync target whenever you want it back." : "Questions generated from it remain in your Library."
        }`,
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
    }
  };

  const deleteCloudPdf = async (row: UnifiedPdfRow) => {
    if (!token || !row.cloud) return;
    setErr(null);
    setMsg(null);
    setPdfBusyId(row.docId);
    try {
      await deleteDriveFile(token, row.cloud.pdfFileId);
      if (row.cloud.metaFileId) await deleteDriveFile(token, row.cloud.metaFileId).catch(() => undefined);
      setDriveState((prev) =>
        prev ? { ...prev, cloudPdfs: prev.cloudPdfs.filter((c) => c.docId !== row.docId) } : prev,
      );
      updatePrefs({ syncedPdfIds: prefs.syncedPdfIds.filter((id) => id !== row.docId) });
      setMsg(`Removed “${row.name}” from Google Drive (local copy untouched).`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPdfBusyId(null);
    }
  };

  // ---------- Offline Local File Backup & Restore ----------

  const exportOfflineJson = async () => {
    setErr(null);
    setMsg(null);
    setBusy("Preparing local backup…");
    try {
      const { blob, counts } = await exportSnapshotToBlob({ includeMedia: exportMedia, onStatus: setBusy });
      const stamp = new Date().toISOString().slice(0, 10);
      const name = `usmle-studio-backup-${exportMedia ? "full" : "lite"}-${stamp}.json`;
      if (!(await downloadBlob(name, blob))) {
        setErr("The backup may not have been saved. Check your files, or link a sync file on this page instead.");
        return;
      }
      markBackedUp();
      setMsg(
        `Exported ${counts.questions} question(s), ${counts.blocks} block(s), and ${counts.media} Reservoir figure(s) (${formatBytes(blob.size)}, PDFs excluded).`,
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const restoreOfflineJson = async (file: File) => {
    setErr(null);
    setMsg(null);
    setBusy(`Streaming backup (${formatBytes(file.size)})…`);
    try {
      const { summary, skippedMedia, protectedFromSync } = await withSyncPaused(() =>
        importSnapshotFromBlob(file, restoreMode, {
          includeMedia: prefs.includeMediaInCore,
          onStatus: setBusy,
        }),
      );
      await refreshLocal();
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
      window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
      window.dispatchEvent(new Event(PDF_HIGHLIGHTS_CHANGED_EVENT));
      setMsg(
        `${restoreMode === "merge" ? "Merged" : "Restored"} backup: +${summary.addedQuestions} question(s), +${summary.addedBlocks} block(s), ${summary.mergedSessions} session(s), +${summary.addedNotes} note(s), +${summary.addedFlashcards} flashcard(s), +${summary.addedMedia} Reservoir figure(s).` +
          (skippedMedia
            ? " Reservoir images in this backup were left out because image sync is off. Turn it on and restore again to get them."
            : ""),
      );
      if (!protectedFromSync) {
        setErr("Your data is back, but this device had no room to protect it from sync. Unlink sync before the next one, or older deletions may remove it again.");
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const openResetModal = () => {
    setResetStudy(true);
    setResetPdfs(false);
    setResetSettings(false);
    setResetConfirmed(false);
    setResetBackupDone(false);
    setResetOpen(true);
  };

  const downloadPreResetBackup = async () => {
    setErr(null);
    setBusy("Creating backup before reset…");
    try {
      const { blob } = await exportSnapshotToBlob({ includeMedia: true, onStatus: setBusy });
      const stamp = new Date().toISOString().slice(0, 10);
      if (!(await downloadBlob(`usmle-studio-pre-reset-backup-${stamp}.json`, blob))) {
        setErr("The backup may not have been saved. Check your files before you reset.");
        return;
      }
      markBackedUp();
      setResetBackupDone(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const executeReset = async () => {
    if (!resetStudy && !resetPdfs && !resetSettings) return;
    setErr(null);
    setMsg(null);
    setBusy("Resetting selected local data…");
    try {
      if (resetPdfs) {
        for (const d of localPdfs) closePdf(d.id);
        clearPdfPageCache();
      }
      const res = await withSyncPaused(() =>
        resetLocalAppData({
          studyData: resetStudy,
          pdfs: resetPdfs,
          settings: resetSettings,
        }),
      );
      if (resetSettings) {
        setPrefs({ ...DEFAULT_SYNC_PREFS });
        setDriveSession(null);
        setToken(null);
        setDriveUser(null);
        setDriveState(null);
      }
      setResetOpen(false);
      await refreshLocal();
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
      const parts: string[] = [];
      if (resetStudy) parts.push("study data & Media Reservoir");
      if (resetPdfs) parts.push("stored PDFs & indexes");
      if (resetSettings) parts.push(`local settings (${res.clearedSettingsKeys} key(s))`);
      const stillLinked = resetStudy && !!loadSyncPrefs().fileSync?.targetPath;
      setMsg(
        `Reset complete — cleared ${parts.join(", ")}. Your synced copies were not touched.` +
          (stillLinked ? " This device is still linked, so the next sync brings your study data back. Unlink first to start empty." : ""),
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const totalLocalBytes = (storage?.coreBytes ?? 0) + (storage?.mediaBytes ?? 0) + (storage?.pdfBytes ?? 0);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/settings/" className="text-sm text-app-accent">← Settings</Link><h1 className="text-2xl font-semibold tracking-tight">Backup &amp; Cloud Sync</h1>
          <p className="mt-1 text-sm text-app-muted">
            Keep your questions, progress, flashcards, notes, Ward cases, and Media Reservoir in sync across laptop &amp; phone — using either zero-setup <strong>Simple File / Folder Sync</strong> (OneDrive, Google Drive, Dropbox, Syncthing) or direct <strong>Google Drive API Sync</strong>.
          </p>
        </div>
        <Link href="/library/" prefetch={false} className={btn.secondary}>
          Back to Library
        </Link>
      </header>

      {busy && (
        <div className="flex items-center gap-2 rounded-xl border border-app-accent/40 bg-app-accent-soft px-4 py-2.5 text-sm font-medium text-app-accent">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-app-accent" />
          <span>{busy}</span>
        </div>
      )}
      {msg && <p className="rounded-xl border border-app-good/30 bg-app-good-soft px-4 py-2.5 text-sm text-app-good">✓ {msg}</p>}
      {err && <p className="rounded-xl border border-app-bad/30 bg-red-500/10 px-4 py-2.5 text-sm text-app-bad">{err}</p>}

      {/* 1. Device Storage Overview */}
      <section className={`${card} p-5`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">This Device&apos;s Storage</h2>
          <span className="text-xs text-app-muted">Total local footprint: {formatBytes(totalLocalBytes)}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-app-border bg-app-bg/60 p-3.5">
            <div className="text-xs font-medium uppercase tracking-wide text-app-muted">Study Core (Always Synced)</div>
            <div className="mt-1 text-xl font-bold tabular-nums">{formatBytes(storage?.coreBytes ?? 0)}</div>
            <div className="mt-1 text-xs text-app-muted">
              {storage?.counts.blocks ?? 0} blocks · {storage?.counts.questions ?? 0} questions · {storage?.counts.flashcards ?? 0} flashcards · {storage?.counts.notes ?? 0} notes
            </div>
          </div>
          <div className="rounded-xl border border-app-border bg-app-bg/60 p-3.5">
            <div className="text-xs font-medium uppercase tracking-wide text-app-muted">Media Reservoir &amp; Figures</div>
            <div className="mt-1 text-xl font-bold tabular-nums">{formatBytes(storage?.mediaBytes ?? 0)}</div>
            <div className="mt-1 text-xs text-app-muted">
              {storage?.counts.media ?? 0} reservoir item(s) · {prefs.includeMediaInCore ? "Included in sync" : "Skipped on this device"}
            </div>
          </div>
          <div className="rounded-xl border border-app-border bg-app-bg/60 p-3.5">
            <div className="text-xs font-medium uppercase tracking-wide text-app-muted">Local PDFs (Opt-In Only)</div>
            <div className="mt-1 text-xl font-bold tabular-nums">{formatBytes(storage?.pdfBytes ?? 0)}</div>
            <div className="mt-1 text-xs text-app-muted">
              {storage?.counts.pdfs ?? 0} PDF(s) on device · {prefs.syncedPdfIds.length} opted into Drive sync
            </div>
          </div>
        </div>

        <label className="mt-4 flex items-start gap-2 rounded-lg border border-app-border bg-app-bg/40 px-3 py-2.5 text-sm">
          <input
            type="checkbox"
            checked={prefs.includeMediaInCore}
            onChange={(e) => updatePrefs({ includeMediaInCore: e.target.checked })}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">Include Media Reservoir images in sync</span>
            <span className="mt-0.5 block text-xs text-app-muted">
              Keep this ON to sync cropped diagrams, pathology images, and saved graphs. Turn OFF on ultra-low-storage phones to sync questions, answers, notes, and vector graphs only (remote Reservoir images stay preserved).
            </span>
          </span>
        </label>
      </section>

      {/* 2. Simple File / Folder Sync (Zero OAuth — Recommended) */}
      <SimpleFileSyncCard
        prefs={prefs}
        onPrefsChanged={setPrefs}
        onDataChanged={refreshLocal}
        onBanner={(kind, text) => {
          if (kind === "msg") {
            setErr(null);
            setMsg(text);
          } else {
            setMsg(null);
            setErr(text);
          }
        }}
      />

      {/* 3. Direct Google Drive API Sync (Optional — for selective cloud PDFs) */}
      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">Google Drive API Sync</h2>
              <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-[11px] font-medium text-app-muted">
                {oauthEnv === "electron_desktop"
                  ? "Desktop Loopback + PKCE"
                  : oauthEnv === "android_webview"
                    ? "Use Simple File Sync on Android"
                    : "Browser OAuth (GIS)"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-app-muted">
              Optional direct API sync for selective cloud PDF uploads. Stores <code className="rounded bg-app-bg px-1 py-0.5">usmle-studio-core.json</code> inside your own{" "}
              <strong>USMLE Studio Sync</strong> folder using least-privilege <code className="rounded bg-app-bg px-1 py-0.5">drive.file</code> access.
            </p>
          </div>
          {driveUser ? (
            <span className="inline-flex self-start items-center gap-1.5 rounded-full bg-app-good-soft px-3 py-1 text-xs font-semibold text-app-good sm:shrink-0">
              ● Connected: {driveUser.emailAddress || driveUser.displayName}
            </span>
          ) : (
            <span className="self-start rounded-full bg-app-bg px-3 py-1 text-xs text-app-muted sm:shrink-0">Not connected</span>
          )}
        </div>

        {!token ? (
          <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-4">
            {oauthEnv === "android_webview" && (
              <div className="rounded-lg border border-app-amber/40 bg-app-amber-soft/60 p-3 text-xs leading-relaxed text-app-text">
                <strong>Android note:</strong> Google&apos;s OAuth security policy blocks direct sign-in popups inside Android WebViews (<code>Error 400: invalid_request</code>). Use <strong>Simple File / Folder Sync</strong> above with your Google Drive, OneDrive, or Syncthing app instead — no OAuth needed!
              </div>
            )}

            <div className="space-y-2.5">
              <label className="block text-sm">
                <span className="mb-1 block font-medium">
                  {oauthEnv === "electron_desktop" ? "Google OAuth Desktop Client ID" : "Google OAuth Web Client ID"}
                </span>
                <div className="flex flex-wrap gap-2">
                  <input
                    className={`${input} min-w-0 w-full sm:flex-1 font-mono text-xs`}
                    value={prefs.googleClientId}
                    onChange={(e) => updatePrefs({ googleClientId: e.target.value.trim() })}
                    placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                    spellCheck={false}
                  />
                  {oauthEnv !== "electron_desktop" && (
                    <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void connectGoogleDrive()}>
                      Connect Google Drive
                    </button>
                  )}
                </div>
              </label>

              {oauthEnv === "electron_desktop" && (
                <>
                  <label className="block text-sm">
                    <span className="mb-1 flex items-center justify-between gap-2 font-medium">
                      <span>Desktop Client Secret</span>
                      <button
                        type="button"
                        className="text-xs font-normal text-app-accent hover:underline"
                        onClick={() => setShowSecret((v) => !v)}
                      >
                        {showSecret ? "Hide" : "Show"}
                      </button>
                    </span>
                    <input
                      type={showSecret ? "text" : "password"}
                      className={`${input} min-w-0 w-full font-mono text-xs`}
                      value={prefs.googleClientSecret ?? ""}
                      onChange={(e) => updatePrefs({ googleClientSecret: e.target.value.trim() })}
                      placeholder="GOCSPX-… (required by Google for Desktop app Client IDs)"
                      spellCheck={false}
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={btn.primary}
                      disabled={!!busy}
                      onClick={() => void connectGoogleDrive(false)}
                    >
                      {prefs.googleRefreshToken ? "Reconnect Google Drive" : "Connect Google Drive (Opens System Browser)"}
                    </button>
                    {prefs.googleRefreshToken && (
                      <button
                        type="button"
                        className={btn.secondary}
                        disabled={!!busy}
                        onClick={() => void connectGoogleDrive(true)}
                      >
                        Switch Google Account
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            <details className="text-xs text-app-muted">
              <summary className="cursor-pointer font-medium text-app-text">
                {oauthEnv === "electron_desktop"
                  ? "How to create your free Google OAuth Desktop Client ID (takes ~2 min — no redirect URIs needed!)"
                  : "How to create your free Google OAuth Client ID (Desktop App vs Web Browser)"}
              </summary>
              {oauthEnv === "electron_desktop" ? (
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 leading-relaxed">
                  <li>
                    Open{" "}
                    <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer" className="text-app-accent underline">
                      Google Cloud Console → Google Drive API
                    </a>{" "}
                    and click <strong>Enable</strong>.
                  </li>
                  <li>
                    In <strong>Google Auth Platform / OAuth consent screen → Audience</strong>, choose <em>External</em> and add your own Gmail under <strong>Test users</strong>.
                  </li>
                  <li>
                    In <strong>APIs &amp; Services → Credentials → Create Credentials → OAuth client ID</strong>, choose <strong>Desktop app</strong> (much simpler — no Authorized JavaScript origins or Redirect URIs needed!).
                  </li>
                  <li>
                    Copy both the <strong>Client ID</strong> and <strong>Client Secret</strong> and paste them above. MQB opens your real system browser (Chrome/Edge/Firefox) using a local <code>127.0.0.1</code> loopback + PKCE flow compliant with Google&apos;s security policy.
                  </li>
                </ol>
              ) : (
                <div className="mt-2 space-y-2.5 leading-relaxed">
                  <ol className="list-decimal space-y-1.5 pl-5">
                    <li>
                      Open{" "}
                      <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer" className="text-app-accent underline">
                        Google Cloud Console → Google Drive API
                      </a>{" "}
                      and click <strong>Enable</strong>.
                    </li>
                    <li>
                      In <strong>OAuth consent screen / Audience</strong>, choose <em>External</em> and add your own Gmail under <strong>Test users</strong>.
                    </li>
                    <li>
                      In <strong>Credentials → Create Credentials → OAuth client ID</strong>:
                      <ul className="mt-1 list-disc space-y-1 pl-4">
                        <li>
                          <strong>If using MQB in this Web Browser:</strong> choose <strong>Web application</strong> and add{" "}
                          <code className="break-all rounded bg-app-surface px-1.5 py-0.5 text-app-text">{originUrl}</code>{" "}
                          under <strong>Authorized JavaScript origins</strong>{" "}
                          <button
                            type="button"
                            className="ml-1 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[11px] font-medium text-app-text hover:bg-app-bg"
                            onClick={() => {
                              void navigator.clipboard?.writeText(originUrl);
                              setCopiedOrigin(true);
                              setTimeout(() => setCopiedOrigin(false), 2000);
                            }}
                          >
                            {copiedOrigin ? "Copied!" : "Copy"}
                          </button>
                          .
                        </li>
                        <li>
                          <strong>If using the MQB Desktop App (Windows/Mac):</strong> choose <strong>Desktop app</strong> instead (no origins or redirect URIs needed — MQB uses your system browser + loopback PKCE!).
                        </li>
                      </ul>
                    </li>
                    <li>Paste the generated Client ID above. (Desktop app also asks for the Client Secret shown right below it.)</li>
                  </ol>
                </div>
              )}
            </details>

            <details className="text-xs text-app-muted">
              <summary className="cursor-pointer font-medium">Advanced: connect using an existing OAuth access token</summary>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  type="password"
                  className={`${input} min-w-0 w-full sm:flex-1 font-mono text-xs`}
                  placeholder="Paste ya29.… Drive access token"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value.trim())}
                />
                <button
                  type="button"
                  className={btn.secondary}
                  disabled={!manualToken || !!busy}
                  onClick={() => void finishConnect(manualToken)}
                >
                  Use token
                </button>
              </div>
            </details>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-full space-y-1">
                <button type="button" className={btn.secondary} disabled={!!busy} onClick={()=>void checkDrive()}>Test Drive transfers</button>
                <p className="text-xs">Uploads, checks and removes two temporary files (1 KiB and 5 MiB). Uses about 10 MiB of data. Your study files stay untouched.</p>
              </div>
              <button type="button" className={btn.secondary} disabled={!!busy} onClick={()=>void runChanges()}>Sync changes · preview</button>
              <p className="text-xs">Use Sync changes on both devices after a full merge. Keeps separate batches and image chunks on Drive. Use full merge for legacy devices and selected PDF files.</p>
              <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void runDriveSync("merge")}>
                Sync Study Data Now (Smart Merge)
              </button>
              <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void runDriveSync("push")}>
                Push Local → Drive
              </button>
              <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void runDriveSync("pull")}>
                Pull Drive → Local
              </button>
              <button type="button" className={btn.ghost} disabled={!!busy} onClick={() => disconnectDrive(false)}>
                Disconnect
              </button>
              {oauthEnv === "electron_desktop" && prefs.googleRefreshToken && (
                <button type="button" className={btn.ghost} disabled={!!busy} onClick={() => disconnectDrive(true)}>
                  Sign Out &amp; Forget Token
                </button>
              )}
            </div>

            {driveHold && (
              <LargeDeletionPrompt
                hold={driveHold.hold}
                busy={!!busy}
                onKeep={() => {
                  if (keepHeldItems(driveHold.hold)) void runDriveSync(driveHold.direction);
                  else setErr("This device has no room to save that choice. Free some space, then try again. Nothing was deleted.");
                }}
                onDelete={() => void runDriveSync(driveHold.direction, true)}
              />
            )}

            <div className="flex flex-wrap items-center gap-4 text-xs text-app-muted">
              {driveState?.coreFile ? (
                <span>
                  Cloud core file: <strong>{formatBytes(driveState.coreFile.size ?? 0)}</strong>
                  {driveState.coreFile.modifiedTime ? ` · updated ${new Date(driveState.coreFile.modifiedTime).toLocaleString()}` : ""}
                </span>
              ) : (
                <span>No cloud backup on Drive yet — click Sync Study Data Now to create it.</span>
              )}
              {prefs.lastSyncAt && (
                <span>
                  Last sync: {new Date(prefs.lastSyncAt).toLocaleString()}
                  {prefs.lastSyncSummary ? ` (${prefs.lastSyncSummary})` : ""}
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 3. Selective PDF Sync (Opt-in Only — Works with Sync Folder OR Google Drive) */}
      <section className={`${card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Selective PDF Sync (Opt-In Only)</h2>
            <p className="mt-0.5 text-xs text-app-muted">
              Textbooks &amp; QBank PDFs are <strong>excluded from auto-sync by default</strong> so you don&apos;t burn phone storage. Tick only the PDFs you want synced to your{" "}
              <strong>Sync Folder</strong> (<code className="rounded bg-app-bg px-1">pdfs/</code>) or <strong>Google Drive</strong> (resumable upload for large books up to 400 MB), and download only the ones you need on this device.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {folderPdfReady && (
              <button
                type="button"
                className={btn.ghost}
                disabled={!!busy || !!pdfBusyId}
                onClick={async () => {
                  const fresh = await listFolderSyncedPdfs(true).catch(() => [] as FolderPdfItem[]);
                  setFolderPdfs(fresh);
                  setMsg(`Checked Sync Folder — found ${fresh.length} synced PDF(s) in pdfs/.`);
                }}
              >
                ↻ Refresh Folder
              </button>
            )}
            {(folderPdfReady || token) && checkedUploadCandidates.length > 0 && (
              <button
                type="button"
                className={btn.primary}
                disabled={!!busy || !!pdfBusyId}
                onClick={() => void syncAllCheckedPdfs()}
              >
                {folderPdfReady && token
                  ? `Sync ${checkedUploadCandidates.length} checked PDF(s) (Folder + Drive)`
                  : folderPdfReady
                    ? `Sync ${checkedUploadCandidates.length} checked PDF(s) to Folder`
                    : `Upload ${checkedUploadCandidates.length} checked PDF(s) to Drive`}
              </button>
            )}
          </div>
        </div>

        {/* Active PDF sync destination status */}
        {!folderPdfReady && !token && (
          <div className="rounded-xl border border-app-border bg-app-bg/50 px-3.5 py-2.5 text-xs text-app-muted">
            <strong className="text-app-text">No PDF sync destination connected yet.</strong>{" "}
            {prefs.fileSync?.targetPath && prefs.fileSync.mode === "file"
              ? "You linked a single .mqb.json file (keeps study sync fast & tiny). Link a Sync Folder above (inside OneDrive/Google Drive/Dropbox/Syncthing) or connect Google Drive to sync checked PDFs directly — or use Export .pdf on any row below."
              : "Link a Sync Folder in Simple File / Folder Sync above (zero OAuth) or connect Google Drive to sync checked PDFs across devices — or use Export .pdf below."}
          </div>
        )}

        {pdfRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-app-border p-5 text-center text-sm text-app-muted">
            No PDFs on this device{folderPdfReady ? ", in your Sync Folder" : ""}{token ? ", or in Google Drive" : ""} yet.{" "}
            <Link href="/pdf/" prefetch={false} className="font-medium text-app-accent underline">
              Open PDF library →
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-app-border rounded-xl border border-app-border">
            {pdfRows.map((row) => {
              const optedIn = prefs.syncedPdfIds.includes(row.docId);
              const isRowBusy = pdfBusyId === row.docId;
              const backedUpElsewhere = !!row.folder || !!row.cloud;
              return (
                <div key={row.docId} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <label className="flex items-center gap-2" title="Select this PDF for selective sync">
                    <input
                      type="checkbox"
                      checked={optedIn}
                      disabled={!row.local && !row.folder && !row.cloud}
                      onChange={() => togglePdfOptIn(row.docId)}
                    />
                    <span className="sr-only">Select {row.name} for PDF sync</span>
                  </label>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium">{row.name}</span>
                      {row.local && (
                        <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-app-accent">
                          On device · {formatBytes(row.size)}
                        </span>
                      )}
                      {row.folder && (
                        <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[11px] font-medium text-app-good">
                          In Sync Folder
                        </span>
                      )}
                      {row.cloud && (
                        <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[11px] font-medium text-app-good">
                          In Google Drive
                        </span>
                      )}
                      {!row.local && backedUpElsewhere && (
                        <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">
                          Remote only (0 MB on device)
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-app-muted">
                      {row.pageCount > 0 ? `${row.pageCount} pages · ` : ""}
                      {formatBytes(row.size)} · {optedIn ? "Checked for sync" : "Excluded by default"}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {folderPdfReady && row.local && (
                      <button
                        type="button"
                        className={btn.secondary}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void syncSinglePdfToFolder(row)}
                      >
                        {isRowBusy ? "Working…" : row.folder ? "Update in Folder" : "Sync to Folder"}
                      </button>
                    )}
                    {folderPdfReady && !row.local && row.folder && (
                      <button
                        type="button"
                        className={btn.primary}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void downloadSingleFolderPdf(row)}
                      >
                        {isRowBusy ? "Importing…" : `Load from Folder (${formatBytes(row.size)})`}
                      </button>
                    )}
                    {token && row.local && (
                      <button
                        type="button"
                        className={btn.secondary}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void uploadSinglePdf(row)}
                      >
                        {isRowBusy ? "Uploading…" : row.cloud ? "Re-upload Drive" : "Upload to Drive"}
                      </button>
                    )}
                    {token && !row.local && row.cloud && (
                      <button
                        type="button"
                        className={btn.primary}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void downloadSinglePdf(row)}
                      >
                        {isRowBusy ? "Downloading…" : `Download Drive (${formatBytes(row.size)})`}
                      </button>
                    )}
                    {row.local && !folderPdfReady && !token && (
                      <button
                        type="button"
                        className={btn.secondary}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void exportSinglePdfFile(row)}
                        title="Save this PDF file to copy into OneDrive/Google Drive/another device"
                      >
                        Export .pdf
                      </button>
                    )}
                    {row.local && (
                      <button
                        type="button"
                        className={btn.ghost}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void freeLocalPdf(row)}
                        title={
                          backedUpElsewhere
                            ? "Free storage on this device while keeping the PDF safely in your sync target"
                            : "Remove this PDF from this device (questions generated from it stay in your Library)"
                        }
                      >
                        Free {formatBytes(row.size)}
                      </button>
                    )}
                    {folderPdfReady && row.folder && (
                      <button
                        type="button"
                        className={btn.ghost}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void deleteSingleFolderPdf(row)}
                      >
                        Remove from Folder
                      </button>
                    )}
                    {token && row.cloud && (
                      <button
                        type="button"
                        className={btn.ghost}
                        disabled={!!busy || isRowBusy}
                        onClick={() => void deleteCloudPdf(row)}
                      >
                        Delete from Drive
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Offline Local Backup & Restore (.json) */}
      <section className={`${card} space-y-4 p-5`}>
        <div>
          <h2 className="text-base font-semibold">Offline File Backup &amp; Restore (.json)</h2>
          <p className="mt-0.5 text-xs text-app-muted">
            Export a portable backup file anytime (works offline — transfer via AirDrop, USB, email, or any cloud folder). Bulky PDFs are always excluded so the file stays fast and phone-friendly.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-4">
            <div className="text-sm font-semibold">Export backup</div>
            <label className="flex items-center gap-2 text-xs text-app-muted">
              <input type="checkbox" checked={exportMedia} onChange={(e) => setExportMedia(e.target.checked)} />
              Include Media Reservoir images ({formatBytes(storage?.mediaBytes ?? 0)})
            </label>
            <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void exportOfflineJson()}>
              Download Backup (.json)
            </button>
          </div>

          <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-4">
            <div className="text-sm font-semibold">Restore / merge from file</div>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="restore-mode"
                  checked={restoreMode === "merge"}
                  onChange={() => setRestoreMode("merge")}
                />
                Smart Merge (recommended)
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="restore-mode"
                  checked={restoreMode === "replace"}
                  onChange={() => setRestoreMode("replace")}
                />
                Overwrite matching IDs
              </label>
            </div>
            <label className={`${btn.secondary} inline-block cursor-pointer`}>
              Choose Backup (.json)…
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void restoreOfflineJson(f);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
      </section>

      {/* 5. Reset Local Data (Danger Zone) */}
      <section id="reset" className="rounded-2xl border border-app-bad/30 bg-app-surface p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-app-bad">Reset Local Data</h2>
            <p className="mt-1 text-xs leading-relaxed text-app-muted">
              Start fresh by clearing your local questions, blocks, exam history, flashcards, Media Reservoir, stored PDFs, or API settings on this device. We strongly recommend saving a quick <code className="rounded bg-app-bg px-1 py-0.5">.json</code> backup first (optional — never forced). Any files already saved in Google Drive are never deleted by a local reset.
            </p>
          </div>
          <button type="button" className={btn.danger} disabled={!!busy} onClick={openResetModal}>
            Reset Local Data…
          </button>
        </div>
      </section>

      <Modal open={resetOpen} onClose={() => !busy && setResetOpen(false)} title="Reset local data?" width="max-w-lg">
        <div className="space-y-4 text-sm">
          {/* Encouraged (not forced) backup recommendation */}
          <div className="rounded-xl border border-app-amber/40 bg-app-amber-soft/60 p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-app-amber">Recommended: save a backup first (optional)</div>
                <p className="mt-0.5 text-xs text-app-text/80">
                  Exporting takes 1 second and lets you restore all your questions, scores, notes, and Reservoir figures later. You can still reset without backing up if you want a clean slate.
                </p>
              </div>
              <button
                type="button"
                className={resetBackupDone ? btn.secondary : btn.primary}
                disabled={!!busy}
                onClick={() => void downloadPreResetBackup()}
              >
                {resetBackupDone ? "✓ Backup Saved" : "Download Backup (.json)"}
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">Choose what to wipe on this device:</span>
              <button
                type="button"
                className="text-xs font-medium text-app-accent hover:underline"
                onClick={() => {
                  setResetStudy(true);
                  setResetPdfs(true);
                  setResetSettings(true);
                }}
              >
                Select everything
              </button>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-app-border bg-app-bg/50 p-3">
              <input type="checkbox" className="mt-0.5" checked={resetStudy} onChange={(e) => setResetStudy(e.target.checked)} />
              <span>
                <span className="block font-medium">Study data &amp; Media Reservoir</span>
                <span className="block text-xs text-app-muted">
                  {storage?.counts.blocks ?? 0} blocks · {storage?.counts.questions ?? 0} questions · {storage?.counts.flashcards ?? 0} flashcards · {storage?.counts.notes ?? 0} notes · {storage?.counts.media ?? 0} Reservoir items
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-app-border bg-app-bg/50 p-3">
              <input type="checkbox" className="mt-0.5" checked={resetPdfs} onChange={(e) => setResetPdfs(e.target.checked)} />
              <span>
                <span className="block font-medium">Stored PDFs &amp; search indexes</span>
                <span className="block text-xs text-app-muted">
                  {storage?.counts.pdfs ?? 0} PDF(s) · {formatBytes(storage?.pdfBytes ?? 0)} — untick to keep your imported books ready
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-app-border bg-app-bg/50 p-3">
              <input type="checkbox" className="mt-0.5" checked={resetSettings} onChange={(e) => setResetSettings(e.target.checked)} />
              <span>
                <span className="block font-medium">AI API keys, provider &amp; sync settings</span>
                <span className="block text-xs text-app-muted">
                  Clears saved API keys, model choices, Google OAuth Client ID, Xberg config, and theme preferences
                </span>
              </span>
            </label>
          </div>

          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-app-bad/30 bg-red-500/5 px-3 py-2.5 text-xs">
            <input type="checkbox" className="mt-0.5" checked={resetConfirmed} onChange={(e) => setResetConfirmed(e.target.checked)} />
            <span className="text-app-text">
              I understand this permanently deletes the selected local data from this device{resetBackupDone ? "." : " (even without downloading a backup)."}
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => setResetOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className={btn.danger}
              disabled={!!busy || !resetConfirmed || (!resetStudy && !resetPdfs && !resetSettings)}
              onClick={() => void executeReset()}
            >
              {busy ? "Resetting…" : "Reset Selected Data"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
