"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { FILE_SYNC_UPDATED_EVENT } from "@/components/sync/FileSyncWatcher";
import { LargeDeletionPrompt } from "@/components/sync/LargeDeletionPrompt";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { downloadBlob } from "@/lib/export/anki";
import { NOTES_CHANGED_EVENT } from "@/lib/notes";
import { PDF_HIGHLIGHTS_CHANGED_EVENT } from "@/lib/pdf/pdfHighlights";
import { formatBytes, loadSyncPrefs, saveSyncPrefs, type FileSyncPrefs, type SyncPrefs } from "@/lib/sync/backup";
import { deletionHoldOf, keepHeldItems, type DeletionHold } from "@/lib/sync/deletionSafety";
import { DEFAULT_SYNC_FILENAME, type SyncProgress } from "@/lib/sync/fileSync";
import {
  checkWebHandlePermission,
  detectFileSyncPlatform,
  LARGE_MOBILE_SYNC_BYTES,
  linkSyncTarget,
  mergeUploadedSyncBlob,
  runFileSyncRound,
  unlinkSyncTarget,
  type FileSyncPlatform,
} from "@/lib/sync/fileSyncAdapter";
import { getActiveSync, pauseActiveSync, subscribeActiveSync } from "@/lib/sync/activeSync";
import { isLowMemoryDevice } from "@/lib/util/device";

interface Props {
  prefs: SyncPrefs;
  onPrefsChanged: (next: SyncPrefs) => void;
  onDataChanged: () => Promise<void>;
  onBanner: (kind: "msg" | "err", text: string) => void;
}

const PLATFORM_LABELS: Record<FileSyncPlatform, string> = {
  electron: "Desktop Native (Streaming Atomic Sync)",
  capacitor_saf: "Android Persistent Link (Progressive Streaming)",
  web_fsa: "Browser File System Access (Streaming)",
  universal_manual: "Universal 1-Tap Streaming Picker",
};

function notifyAllStudyStores(): void {
  window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
  window.dispatchEvent(new Event(PDF_HIGHLIGHTS_CHANGED_EVENT));
}

export function SimpleFileSyncCard({ prefs, onPrefsChanged, onDataChanged, onBanner }: Props) {
  const [platform, setPlatform] = useState<FileSyncPlatform>("universal_manual");
  const [webPerm, setWebPerm] = useState<"granted" | "prompt" | "missing">("granted");
  // Local work on this screen (choosing a folder, merging a picked file)…
  const [localBusy, setBusy] = useState<string | null>(null);
  const [localProgress, setProgress] = useState<SyncProgress | null>(null);
  const [localPausing, setPausing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // …and the sync round that's running app-wide (it keeps going when you leave this screen)
  const active = useSyncExternalStore(subscribeActiveSync, getActiveSync, getActiveSync);
  const syncing = active.running && active.visible;
  const busy = localBusy ?? (syncing ? (active.status ?? "Syncing…") : null);
  const progress = localBusy ? localProgress : syncing ? active.progress : null;
  const pausing = localPausing || active.pausing;
  /** The same question for a file merged by hand, which has no linked round to retry */
  const [heldFile, setHeldFile] = useState<{ hold: DeletionHold; file: File } | null>(null);
  /** Linked target name to mention when the first round after linking finishes */
  const linkedNameRef = useRef<string | null>(null);

  const fsPrefs = prefs.fileSync;
  const isMobileLarge =
    (platform === "capacitor_saf" || isLowMemoryDevice()) &&
    (fsPrefs?.lastFileSize ?? 0) >= LARGE_MOBILE_SYNC_BYTES;

  const refreshPermission = useCallback(async (plat: FileSyncPlatform) => {
    if (plat === "web_fsa") {
      setWebPerm(await checkWebHandlePermission(false));
    } else {
      setWebPerm("granted");
    }
  }, []);

  useEffect(() => {
    const plat = detectFileSyncPlatform();
    setPlatform(plat);
    void refreshPermission(plat);

    const onExternalUpdate = () => {
      onPrefsChanged(loadSyncPrefs());
      void onDataChanged();
    };
    window.addEventListener(FILE_SYNC_UPDATED_EVENT, onExternalUpdate);
    return () => window.removeEventListener(FILE_SYNC_UPDATED_EVENT, onExternalUpdate);
  }, [onDataChanged, onPrefsChanged, refreshPermission]);

  const updateFileSyncPrefs = (patch: Partial<FileSyncPrefs>) => {
    if (!fsPrefs) return;
    const nextFs: FileSyncPrefs = { ...fsPrefs, ...patch };
    const nextPrefs: SyncPrefs = { ...loadSyncPrefs(), fileSync: nextFs };
    saveSyncPrefs(nextPrefs);
    onPrefsChanged(nextPrefs);
    window.dispatchEvent(new Event(FILE_SYNC_UPDATED_EVENT));
  };

  const handlePauseMedia = () => {
    if (abortRef.current) {
      setPausing(true);
      abortRef.current.abort();
      return;
    }
    pauseActiveSync();
  };

  // When a sync round finishes (including one started before you came back to this screen), refresh and report it
  const lastSeen = useRef(active.last?.at ?? 0);
  useEffect(() => {
    const last = active.last;
    if (!last || last.at === lastSeen.current) return;
    lastSeen.current = last.at;
    onPrefsChanged(loadSyncPrefs());
    void refreshPermission(platform);
    void onDataChanged();
    if (last.pulledRemote) notifyAllStudyStores();
    if (!last.interactive) return;
    const linked = linkedNameRef.current;
    linkedNameRef.current = null;
    if (last.error) {
      if (!getActiveSync().held) onBanner("err", last.error); // the question on screen says it already
    }
    else if (last.message === "paused") onBanner("msg", "Sync paused cleanly. Study Core changes saved so far are preserved.");
    else if (linked) onBanner("msg", `Linked "${linked}" — ${last.message}.`);
    else
      onBanner(
        "msg",
        last.paused
          ? `Paused cleanly — ${last.message}. Tap Resume Media Sync anytime to pull the remaining figures.`
          : `File sync complete — ${last.message}.`,
      );
  }, [active.last, onBanner, onDataChanged, onPrefsChanged, platform, refreshPermission]);

  /** Starts a round; progress, Pause and the result come through the app-wide sync state above. */
  const startRound = (allowLargeDeletion = false) => {
    void runFileSyncRound({
      interactive: true,
      allowLargeDeletion,
      onCoreSynced: () => {
        notifyAllStudyStores();
        void onDataChanged();
      },
    }).catch(() => {
      /* reported through the sync state */
    });
  };

  const handleLink = async (kind: "folder" | "file" | "create_file") => {
    setBusy(kind === "folder" ? "Choose a sync folder…" : "Choose a .mqb.json sync file…");
    setProgress(null);
    setPausing(false);
    try {
      const linked = await linkSyncTarget(kind);
      if (!linked) return;
      onPrefsChanged(loadSyncPrefs());
      await refreshPermission(platform);
      // Immediately run the initial progressive sync round so Study Core arrives right away
      linkedNameRef.current = linked.targetName ?? "your sync target";
      startRound();
    } catch (e) {
      onBanner("err", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSyncNow = () => startRound();

  /** Returns false when this device couldn't remember the choice, so nothing should run. */
  const keepItems = (hold: DeletionHold): boolean => {
    if (keepHeldItems(hold)) return true;
    onBanner("err", "This device has no room to save that choice. Free some space, then try again. Nothing was deleted.");
    return false;
  };

  const handleUnlink = async () => {
    await unlinkSyncTarget();
    onPrefsChanged(loadSyncPrefs());
    await refreshPermission(platform);
    onBanner("msg", "Unlinked sync file/folder (your local study data and the sync file on disk were kept intact).");
  };

  const handleUniversalPick = async (file: File, allowLargeDeletion = false) => {
    setHeldFile(null);
    setBusy(`Streaming ${file.name} (${formatBytes(file.size)})…`);
    setProgress({ stage: "checking", label: `Streaming ${file.name}…`, percent: 5 });
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await mergeUploadedSyncBlob(file, prefs.includeMediaInCore, {
        signal: ac.signal,
        allowLargeDeletion,
        onStatus: setBusy,
        onProgress: setProgress,
        onCoreSynced: () => {
          notifyAllStudyStores();
          void onDataChanged();
        },
      });
      await onDataChanged();
      if (res.summary.pulledRemote) notifyAllStudyStores();
      if (res.mergedBlob) {
        const outName = file.name.endsWith(".json") ? file.name : DEFAULT_SYNC_FILENAME;
        downloadBlob(outName, res.mergedBlob);
        onBanner(
          "msg",
          `Merged ${file.name} (${res.message}) and saved updated "${outName}" — replace it in your cloud folder if you made local changes.`,
        );
      } else {
        onBanner("msg", `Merged ${file.name} (${res.message}) — remote file already had all changes.`);
      }
    } catch (e) {
      const hold = deletionHoldOf(e);
      if (hold) {
        setHeldFile({ hold, file });
      } else if ((e as { name?: string })?.name === "AbortError") {
        onBanner("msg", "Sync paused cleanly.");
      } else {
        onBanner("err", (e as Error).message);
      }
    } finally {
      abortRef.current = null;
      setPausing(false);
      setProgress(null);
      setBusy(null);
    }
  };

  const canPersistentLink = platform === "electron" || platform === "web_fsa" || platform === "capacitor_saf";

  return (
    <section className={`${card} space-y-4 border-app-accent/35 p-5`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">Simple File / Folder Sync</h2>
            <span className="rounded-full bg-app-good-soft px-2.5 py-0.5 text-[11px] font-semibold text-app-good">
              Recommended · Progressive Streaming
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-app-muted">
            Link one <code className="rounded bg-app-bg px-1 py-0.5">.mqb.json</code> file or a plain folder inside{" "}
            <strong>OneDrive</strong>, <strong>Google Drive for Desktop</strong>, <strong>Dropbox</strong>,{" "}
            <strong>iCloud</strong>, or <strong>Syncthing</strong>. Large libraries (even 500 MB+) stream progressively:
            Study Core syncs first in seconds, then only missing figures &amp; images pull in small memory-safe batches.
          </p>
        </div>
        <span className="self-start rounded-full border border-app-border bg-app-bg px-2.5 py-1 text-[11px] font-medium text-app-muted sm:shrink-0">
          {PLATFORM_LABELS[platform]}
        </span>
      </div>

      {busy && (
        <div className="space-y-2 rounded-xl border border-app-accent/40 bg-app-accent-soft px-3.5 py-2.5 text-xs font-medium text-app-accent">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-app-accent" />
              <span className="truncate">{progress?.label || busy}</span>
            </div>
            {progress?.canPause && (
              <button
                type="button"
                className="shrink-0 rounded-md border border-app-accent/40 bg-app-surface px-2 py-0.5 text-[11px] font-semibold text-app-text hover:bg-app-bg disabled:opacity-60"
                disabled={pausing}
                onClick={handlePauseMedia}
              >
                {pausing ? "Pausing after batch…" : "Pause Media Sync"}
              </button>
            )}
          </div>
          {typeof progress?.percent === "number" && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-app-accent/20">
              <div
                className="h-full rounded-full bg-app-accent transition-all duration-200"
                style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {active.held && (
        <LargeDeletionPrompt
          hold={active.held}
          busy={!!busy}
          onKeep={() => {
            if (active.held && keepItems(active.held)) startRound();
          }}
          onDelete={() => startRound(true)}
        />
      )}
      {heldFile && (
        <LargeDeletionPrompt
          hold={heldFile.hold}
          busy={!!busy}
          onKeep={() => {
            if (keepItems(heldFile.hold)) void handleUniversalPick(heldFile.file);
          }}
          onDelete={() => void handleUniversalPick(heldFile.file, true)}
        />
      )}

      {fsPrefs?.targetPath && canPersistentLink ? (
        <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-app-accent-soft px-2 py-0.5 text-[11px] font-semibold uppercase text-app-accent">
                  {fsPrefs.mode === "folder" ? "Sync Folder" : "Sync File"}
                </span>
                <span className="break-all text-sm font-semibold text-app-text">
                  {fsPrefs.targetName || DEFAULT_SYNC_FILENAME}
                </span>
                {fsPrefs.lastFileSize ? (
                  <span className="rounded bg-app-surface px-2 py-0.5 text-[11px] font-medium text-app-muted">
                    {formatBytes(fsPrefs.lastFileSize)}
                  </span>
                ) : null}
              </div>
              {platform === "electron" && (
                <div className="mt-1 break-all font-mono text-[11px] text-app-muted">
                  {fsPrefs.mode === "folder"
                    ? `${fsPrefs.targetPath} → ${DEFAULT_SYNC_FILENAME} (auto-merges conflict copies)`
                    : fsPrefs.targetPath}
                </div>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-app-muted">
                {fsPrefs.lastSyncAt ? (
                  <span>
                    Last sync: <strong>{new Date(fsPrefs.lastSyncAt).toLocaleString()}</strong>
                    {fsPrefs.lastSummary ? ` · ${fsPrefs.lastSummary}` : ""}
                  </span>
                ) : (
                  <span>Linked — click Sync Now to run your first progressive sync.</span>
                )}
              </div>
            </div>
            <button type="button" className={btn.ghost} disabled={!!busy} onClick={() => void handleUnlink()}>
              Unlink
            </button>
          </div>

          {fsPrefs.partialMediaSync && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-amber/40 bg-app-amber-soft/60 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 text-app-text">
                <strong>Study Core is up to date</strong> — remaining figures &amp; Media Reservoir batches were paused.
                Tap <strong>Resume Media Sync</strong> whenever you&apos;re ready to continue pulling the rest.
              </span>
              <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void handleSyncNow()}>
                Resume Media Sync
              </button>
            </div>
          )}

          {isMobileLarge && !fsPrefs.partialMediaSync && (
            <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/40 px-3 py-2 text-xs text-app-text">
              <strong>Large sync protection active ({formatBytes(fsPrefs.lastFileSize ?? 0)}):</strong> On Android, silent
              background rewrites are automatically paused for files over 20 MB so studying never lags or crashes. Tap{" "}
              <strong>Sync Now</strong> when ready — only missing figures are pulled, and unchanged pulls skip rewriting
              the file.
            </div>
          )}

          {platform === "web_fsa" && webPerm !== "granted" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-amber/40 bg-app-amber-soft/60 px-3 py-2 text-xs">
              <span className="text-app-text">
                {webPerm === "missing"
                  ? "Your browser cleared the saved file handle. Re-link your sync file or folder."
                  : "Your browser needs quick confirmation to access the linked file after restart."}
              </span>
              {webPerm === "prompt" && (
                <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void handleSyncNow()}>
                  Grant Permission &amp; Sync
                </button>
              )}
            </div>
          )}

          {platform === "web_fsa" && fsPrefs.mode === "file" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-accent/30 bg-app-accent-soft/40 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 text-app-text">
                <strong>Tip for OneDrive / Google Drive:</strong> Link your <strong>Sync Folder</strong> instead of a single file — browsers invalidate single-file handles when cloud apps replace the file on disk, and Folder mode also lets you import PDFs directly from your folder.
              </span>
              <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void handleLink("folder")}>
                Switch to Sync Folder
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void handleSyncNow()}>
              {fsPrefs.partialMediaSync ? "Resume Progressive Sync" : "Sync Now (Progressive)"}
            </button>
            <button
              type="button"
              className={btn.secondary}
              disabled={!!busy}
              onClick={() => void handleLink(fsPrefs.mode === "folder" ? "folder" : "file")}
            >
              Change {fsPrefs.mode === "folder" ? "Folder" : "File"}…
            </button>
          </div>

          {fsPrefs.mode==="folder"&&<div className="space-y-1 text-sm">
            <label><input disabled={!!busy} type="checkbox" checked={!!fsPrefs.journal} onChange={e=>updateFileSyncPrefs({journal:e.target.checked})}/> Incremental folder sync · preview</label>
            <p>After a full merge and backup, enable this on each linked computer. The first sync stores images in separate files. Later progress updates reuse unchanged images. Keep all the files in this folder. Single-file clients only see the last full snapshot.</p>
          </div>}
          {platform==="capacitor_saf"&&<label className="block text-sm">
            <input type="checkbox" disabled={!fsPrefs.autoSync||!fsPrefs.syncOnFocus||!!busy} checked={!!fsPrefs.backgroundLarge} onChange={e=>updateFileSyncPrefs({backgroundLarge:e.target.checked})}/> Sync changed large files in the background when I return to the app (uses data and battery)
          </label>}
          {/* Smart Auto-Sync controls */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-app-border/70 pt-3 text-xs">
            <label className="flex items-center gap-1.5 font-medium">
              <input
                type="checkbox"
                checked={fsPrefs.autoSync}
                onChange={(e) => updateFileSyncPrefs({ autoSync: e.target.checked })}
              />
              Auto-sync enabled
            </label>
            <label className="flex items-center gap-1.5 text-app-muted">
              <input
                type="checkbox"
                checked={fsPrefs.syncOnFocus}
                disabled={!fsPrefs.autoSync}
                onChange={(e) => updateFileSyncPrefs({ syncOnFocus: e.target.checked })}
              />
              {isMobileLarge ? "Notify on app focus (0-byte check)" : "Sync on app focus"}
            </label>
            {platform === "electron" ? (
              <label className="flex min-w-0 max-w-full items-center gap-1.5 text-app-muted">
                <span className="shrink-0">Auto-sync interval</span>
                <select
                  className={`${inputBase} min-w-0 max-w-full w-auto py-1 text-xs`}
                  disabled={!fsPrefs.autoSync}
                  value={fsPrefs.pollSeconds}
                  onChange={(e) => updateFileSyncPrefs({ pollSeconds: Number(e.target.value) as 0 | 15 | 30 | 60 })}
                  aria-label="Desktop auto-sync interval"
                >
                  <option value={0}>Focus / manual only</option>
                  <option value={15}>Every 15s</option>
                  <option value={30}>Every 30s</option>
                  <option value={60}>Every 60s (recommended)</option>
                </select>
              </label>
            ) : (
              <span className="text-[11px] text-app-muted">
                Constant-memory streaming — large files never crash Android or poll in the background.
              </span>
            )}
          </div>
          {platform === "electron" && fsPrefs.autoSync && (
            <p className="text-xs text-app-muted">
              {fsPrefs.pollSeconds
                ? "Edits wait for the next check. Switching back to the app respects the same interval."
                : "Edits wait for Sync Now or an enabled focus check."}
              {!fsPrefs.journal && " A progress update can replace the whole sync file, including images."}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-4">
          {canPersistentLink ? (
            <div className="flex flex-wrap gap-2">
              {(platform === "electron" || platform === "web_fsa") && (
                <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void handleLink("folder")}>
                  Link Sync Folder (Recommended)
                </button>
              )}
              <button
                type="button"
                className={platform === "capacitor_saf" ? btn.primary : btn.secondary}
                disabled={!!busy}
                onClick={() => void handleLink("file")}
              >
                {platform === "capacitor_saf" ? "Link .mqb.json via Android Picker" : "Link Existing .mqb.json File"}
              </button>
              {(platform === "electron" || platform === "web_fsa") && (
                <button
                  type="button"
                  className={btn.secondary}
                  disabled={!!busy}
                  onClick={() => void handleLink("create_file")}
                >
                  Create New .mqb.json File
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-xs leading-relaxed text-app-muted">
                On this browser/WebView, pick your <code className="rounded bg-app-surface px-1 py-0.5">.mqb.json</code>{" "}
                file from <strong>Google Drive</strong>, <strong>OneDrive</strong>, <strong>Dropbox</strong>, or{" "}
                <strong>Syncthing</strong>. MQB streams even 500 MB+ files in small chunks, merges both devices&apos;
                changes, and saves the updated <code className="rounded bg-app-surface px-1 py-0.5">.mqb.json</code> back.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className={`${btn.primary} inline-block cursor-pointer`}>
                  1-Tap Sync with .mqb.json…
                  <input
                    type="file"
                    accept="application/json,.json,.mqb.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUniversalPick(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-app-muted">
            Tip: Put your sync folder or <code className="rounded bg-app-surface px-1 py-0.5">mqb-sync.mqb.json</code>{" "}
            inside <strong>OneDrive</strong>, <strong>Google Drive for Desktop</strong>, <strong>Dropbox</strong>, or{" "}
            <strong>Syncthing</strong>. Choosing <strong>Sync Folder</strong> automatically folds in cloud conflicted
            copies if two devices edit offline at the same time.
          </p>
        </div>
      )}

      <details className="text-xs text-app-muted">
        <summary className="cursor-pointer font-medium text-app-text">
          How Progressive Streaming Sync handles 500 MB+ libraries without crashing
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 leading-relaxed">
          <li>
            <strong>Stage 1 — Study Core first:</strong> Blocks, questions, exam answers, FSRS cards, notes,
            flashcards, highlights, and Ward cases merge &amp; save in seconds so you can study immediately.
          </li>
          <li>
            <strong>Stage 2 — Staggered, resumable media batches:</strong> Figures &amp; Media Reservoir items stream
            in ~1.2 MB chunks on a native background I/O thread, skipping images already on your phone and supporting
            Pause / Resume cleanly.
          </li>
          <li>
            <strong>Stage 3 — Zero-churn push:</strong> If you only pulled updates on your phone, MQB skips rewriting
            the 500 MB file completely. If you turned off &ldquo;Include Media Reservoir&rdquo; on a phone, remote
            images are preserved straight disk-to-disk without ever entering WebView memory.
          </li>
          <li>
            <strong>Deletion propagation &amp; conflict folding:</strong> Tombstones propagate deletions safely while
            newer edits win, and Folder mode folds cloud conflicted copies automatically.
          </li>
        </ul>
      </details>
    </section>
  );
}
