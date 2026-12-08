"use client";

import { useCallback, useEffect, useState } from "react";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { FILE_SYNC_UPDATED_EVENT } from "@/components/sync/FileSyncWatcher";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { downloadText } from "@/lib/export/anki";
import { NOTES_CHANGED_EVENT } from "@/lib/notes";
import { PDF_HIGHLIGHTS_CHANGED_EVENT } from "@/lib/pdf/pdfHighlights";
import { loadSyncPrefs, saveSyncPrefs, type FileSyncPrefs, type SyncPrefs } from "@/lib/sync/backup";
import { DEFAULT_SYNC_FILENAME } from "@/lib/sync/fileSync";
import {
  checkWebHandlePermission,
  detectFileSyncPlatform,
  linkSyncTarget,
  mergeUploadedSyncFile,
  runFileSyncRound,
  unlinkSyncTarget,
  type FileSyncPlatform,
} from "@/lib/sync/fileSyncAdapter";

interface Props {
  prefs: SyncPrefs;
  onPrefsChanged: (next: SyncPrefs) => void;
  onDataChanged: () => Promise<void>;
  onBanner: (kind: "msg" | "err", text: string) => void;
}

const PLATFORM_LABELS: Record<FileSyncPlatform, string> = {
  electron: "Desktop Native (Atomic Write + Fast Stat)",
  capacitor_saf: "Android Persistent File Link (SAF)",
  web_fsa: "Browser File System Access",
  universal_manual: "Universal 1-Tap File Picker",
};

function notifyAllStudyStores(): void {
  window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
  window.dispatchEvent(new Event(PDF_HIGHLIGHTS_CHANGED_EVENT));
}

export function SimpleFileSyncCard({ prefs, onPrefsChanged, onDataChanged, onBanner }: Props) {
  const [platform, setPlatform] = useState<FileSyncPlatform>("universal_manual");
  const [webPerm, setWebPerm] = useState<"granted" | "prompt" | "missing">("granted");
  const [busy, setBusy] = useState<string | null>(null);

  const fsPrefs = prefs.fileSync;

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

  const handleLink = async (kind: "folder" | "file" | "create_file") => {
    setBusy(kind === "folder" ? "Choose a sync folder…" : "Choose a .mqb.json sync file…");
    try {
      const linked = await linkSyncTarget(kind);
      if (!linked) return;
      const latest = loadSyncPrefs();
      onPrefsChanged(latest);
      await refreshPermission(platform);

      // Immediately run the initial sync round so both devices converge right away
      setBusy("Running initial sync round…");
      const res = await runFileSyncRound({ interactive: true, onStatus: setBusy });
      onPrefsChanged(loadSyncPrefs());
      await onDataChanged();
      if (res.summary.pulledRemote) notifyAllStudyStores();
      onBanner("msg", `Linked "${linked.targetName}" — ${res.message}.`);
    } catch (e) {
      onBanner("err", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSyncNow = async () => {
    setBusy("Syncing with linked file…");
    try {
      const res = await runFileSyncRound({ interactive: true, onStatus: setBusy });
      onPrefsChanged(loadSyncPrefs());
      await refreshPermission(platform);
      await onDataChanged();
      if (res.summary.pulledRemote) notifyAllStudyStores();
      onBanner("msg", `File sync complete — ${res.message}.`);
    } catch (e) {
      onBanner("err", (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleUnlink = async () => {
    await unlinkSyncTarget();
    onPrefsChanged(loadSyncPrefs());
    await refreshPermission(platform);
    onBanner("msg", "Unlinked sync file/folder (your local study data and the sync file on disk were kept intact).");
  };

  const handleUniversalPick = async (file: File) => {
    setBusy(`Merging ${file.name}…`);
    try {
      const text = await file.text();
      const res = await mergeUploadedSyncFile(text, prefs.includeMediaInCore);
      await onDataChanged();
      if (res.summary.pulledRemote) notifyAllStudyStores();
      // Save updated merged file back so the user can drop it into Drive/OneDrive/Syncthing
      const outName = file.name.endsWith(".json") ? file.name : DEFAULT_SYNC_FILENAME;
      downloadText(outName, res.mergedJson, "application/json;charset=utf-8");
      onBanner(
        "msg",
        `Merged ${file.name} (${res.message}) and saved updated "${outName}" — replace it in your cloud folder if you made local changes.`,
      );
    } catch (e) {
      onBanner("err", (e as Error).message);
    } finally {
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
              Recommended · Zero OAuth
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-app-muted">
            Link one <code className="rounded bg-app-bg px-1 py-0.5">.mqb.json</code> file or a plain folder inside{" "}
            <strong>OneDrive</strong>, <strong>Google Drive for Desktop</strong>, <strong>Dropbox</strong>,{" "}
            <strong>iCloud</strong>, or <strong>Syncthing</strong>. MQB only reads and writes that local file (1 atomic
            write per round) — no Google Cloud Console or OAuth sign-in required.
          </p>
        </div>
        <span className="self-start rounded-full border border-app-border bg-app-bg px-2.5 py-1 text-[11px] font-medium text-app-muted sm:shrink-0">
          {PLATFORM_LABELS[platform]}
        </span>
      </div>

      {busy && (
        <div className="flex items-center gap-2 rounded-xl border border-app-accent/40 bg-app-accent-soft px-3.5 py-2 text-xs font-medium text-app-accent">
          <span className="h-2 w-2 animate-pulse rounded-full bg-app-accent" />
          <span>{busy}</span>
        </div>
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
                  <span>Linked — click Sync Now to run your first round.</span>
                )}
              </div>
            </div>
            <button type="button" className={btn.ghost} disabled={!!busy} onClick={() => void handleUnlink()}>
              Unlink
            </button>
          </div>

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
              Sync Now (1-Round Merge)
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
              Sync on app focus
            </label>
            {platform === "electron" ? (
              <label className="flex min-w-0 max-w-full items-center gap-1.5 text-app-muted">
                <span className="shrink-0">Watch check:</span>
                <select
                  className={`${inputBase} min-w-0 max-w-full w-auto py-1 text-xs`}
                  disabled={!fsPrefs.autoSync}
                  value={fsPrefs.pollSeconds}
                  onChange={(e) => updateFileSyncPrefs({ pollSeconds: Number(e.target.value) as 0 | 15 | 30 | 60 })}
                  aria-label="Desktop watch interval"
                >
                  <option value={0}>Focus / manual only</option>
                  <option value={15}>Every 15s (fast stat check)</option>
                  <option value={30}>Every 30s (recommended)</option>
                  <option value={60}>Every 60s</option>
                </select>
              </label>
            ) : (
              <span className="text-[11px] text-app-muted">
                Smart on-demand sync — never polls Drive every 5s (zero mobile lag).
              </span>
            )}
          </div>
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
                <strong>Syncthing</strong>. MQB will merge both devices&apos; changes (including deletions) and save the
                updated <code className="rounded bg-app-surface px-1 py-0.5">.mqb.json</code> back in one step.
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
          How Simple File Sync works (and how it avoids lag &amp; collisions)
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 leading-relaxed">
          <li>
            <strong>1 atomic write per sync round:</strong> All local changes (blocks, questions, exam answers, FSRS
            reviews, notes, flashcards, Ward cases, and optional figures) merge in memory and write once via temp-file +
            rename — never rewriting the whole file 20 times.
          </li>
          <li>
            <strong>Zero-churn checksum check:</strong> If nothing changed on either device, MQB skips writing the file
            so OneDrive/Google Drive/Syncthing stay quiet.
          </li>
          <li>
            <strong>Deletion propagation (tombstones):</strong> Items deleted on one device cleanly remove on other
            devices, while a newer edit on another device still wins.
          </li>
          <li>
            <strong>Conflicted-copy folding (Folder mode):</strong> If two devices save simultaneously and your cloud
            app creates a conflict copy, MQB automatically merges it back in and cleans up the duplicate.
          </li>
          <li>
            <strong>Battery &amp; Android friendly:</strong> Desktop uses a cheap file timestamp (<code>stat</code>)
            check; Android/Web never re-downloads Drive every 5 seconds.
          </li>
        </ul>
      </details>
    </section>
  );
}
