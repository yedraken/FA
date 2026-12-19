"use client";

import { useEffect, useState } from "react";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { NOTES_CHANGED_EVENT } from "@/lib/notes";
import { PDF_HIGHLIGHTS_CHANGED_EVENT } from "@/lib/pdf/pdfHighlights";
import { STUDY_PROGRESS_CHANGED_EVENT } from "@/lib/pdf/readingProgress";
import { formatBytes, loadSyncPrefs } from "@/lib/sync/backup";
import { formatFileSyncSummary } from "@/lib/sync/fileSync";
import {
  detectFileSyncPlatform,
  LARGE_MOBILE_SYNC_BYTES,
  runFileSyncRound,
  statLinkedSyncFile,
} from "@/lib/sync/fileSyncAdapter";
import { isLowMemoryDevice } from "@/lib/util/device";

export const FILE_SYNC_UPDATED_EVENT = "fa-qbank:file-sync-updated";

/**
 * Background watcher for Simple File / Folder Sync:
 * - On Electron Desktop: performs cheap fs.stat polling on the user's chosen interval (default 30s)
 *   plus window-focus sync. Never re-reads unchanged files.
 * - On Android / low-memory devices: NEVER silently reads or rewrites a 20 MB+ (e.g. 500 MB) sync file
 *   in the background on every app focus or flashcard review (prevents crashes & battery drain). Instead
 *   uses zero-byte `statSyncFile` on focus to notify when an update is ready for progressive sync.
 */
export function FileSyncWatcher() {
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const platform = detectFileSyncPlatform();


    const isMobile = platform === "capacitor_saf" || isLowMemoryDevice();
    let timer: ReturnType<typeof setInterval> | null = null;
    let localPushTimer: ReturnType<typeof setTimeout> | null = null;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    let lastFocusRun = 0;
    let lastLargeNoticeMtime = 0;
    let suppressingSelfEvents = false;

    const showToast = (msg: string) => {
      setToast(msg);
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => setToast(null), 5000);
    };

    const triggerSync = async (backgroundCheckOnlyIfChanged: boolean, reason: "poll" | "focus" | "local") => {
      const fs = loadSyncPrefs().fileSync;
      if (!fs?.targetPath || !fs.autoSync) return;

      // On Android / low-memory phones, protect against background crashes on large (>20 MB) sync files!
      if (isMobile) {
        const knownSize = fs.lastFileSize ?? 0;
        if (fs.partialMediaSync) {
          if (reason === "focus") {
            showToast("Media sync paused — open Backup & Sync to resume progressively.");
          }
          return;
        }
        // Check zero-byte stat when available so we detect large files even on the first round
        const st = await statLinkedSyncFile().catch(() => null);
        const effectiveSize = Math.max(knownSize, st?.size ?? 0);
        if (effectiveSize >= LARGE_MOBILE_SYNC_BYTES) {
          if(fs.backgroundLarge && reason==="focus" && st?.exists && !fs.partialMediaSync &&
             ((fs.lastMtimeMs && st.mtimeMs>fs.lastMtimeMs)||(fs.lastFileSize&&st.size!==fs.lastFileSize))){
            showToast("Syncing changed study data in the background…");
            try{
              const result=await runFileSyncRound({backgroundCheckOnlyIfChanged:true,interactive:false});
              if(result.summary.pulledRemote)window.dispatchEvent(new Event("fa:refresh"));
              window.dispatchEvent(new Event(FILE_SYNC_UPDATED_EVENT));
            }catch{showToast("Background transfer paused. Open Sync to retry.")}
            return;
          }
          if (
            reason === "focus" &&
            st?.exists &&
            ((fs.lastMtimeMs && st.mtimeMs > fs.lastMtimeMs) || (fs.lastFileSize && st.size !== fs.lastFileSize)) &&
            st.mtimeMs !== lastLargeNoticeMtime
          ) {
            lastLargeNoticeMtime = st.mtimeMs;
            showToast(`Sync update ready (${formatBytes(effectiveSize)}) — open Backup & Sync to sync progressively.`);
          }
          return;
        }
      }

      try {
        const res = await runFileSyncRound({
          backgroundCheckOnlyIfChanged: backgroundCheckOnlyIfChanged || isMobile,
          interactive: false,
        });
        if (res.summary.pulledRemote) {
          suppressingSelfEvents = true;
          try {
            window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
            window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
            window.dispatchEvent(new Event(PDF_HIGHLIGHTS_CHANGED_EVENT));
          } finally {
            suppressingSelfEvents = false;
          }
          const detail = formatFileSyncSummary(res.summary);
          if (detail && detail !== "Already up to date") {
            showToast(`Synced: ${detail}`);
          }
        }
        if (!res.summary.skippedUnchanged) {
          window.dispatchEvent(new Event(FILE_SYNC_UPDATED_EVENT));
        }
      } catch {
        /* silently ignore transient cloud lock or missing browser permission in background */
      }
    };

    const onLocalDataChanged = () => {
      if (suppressingSelfEvents) return;
      const fs = loadSyncPrefs().fileSync;
      if (!fs?.targetPath || !fs.autoSync) return;
      // Never auto-rewrite a 20 MB+ sync file on Android after every single card review or note keystroke
      if (isMobile && ((fs.lastFileSize ?? 0) >= LARGE_MOBILE_SYNC_BYTES || fs.partialMediaSync)) {
        return;
      }
      if (localPushTimer) clearTimeout(localPushTimer);
      localPushTimer = setTimeout(() => {
        localPushTimer = null;
        void triggerSync(false, "local");
      }, isMobile ? 10_000 : 2500);
    };

    const schedule = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      const fs = loadSyncPrefs().fileSync;
      if (!fs?.targetPath || !fs.autoSync) return;
      // Only run interval stat-polling on Electron desktop (cheap fs.stat, zero lag on Android)
      if (platform === "electron" && fs.pollSeconds > 0) {
        timer = setInterval(() => {
          void triggerSync(true, "poll");
        }, fs.pollSeconds * 1000);
      }
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      const fs = loadSyncPrefs().fileSync;
      if (!fs?.targetPath || !fs.autoSync || !fs.syncOnFocus) return;
      const now = Date.now();
      if (now - lastFocusRun < (isMobile ? 25_000 : 10_000)) return;
      lastFocusRun = now;
      void triggerSync(true, "focus");
    };

    const progress=(e:Event)=>showToast((e as CustomEvent<string>).detail);
    window.addEventListener("fa:background",progress);
    schedule();
    if(platform!=="universal_manual")onFocusOrVisible();
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener(FILE_SYNC_UPDATED_EVENT, schedule);
    window.addEventListener("storage", schedule);
    window.addEventListener(NOTES_CHANGED_EVENT, onLocalDataChanged);
    window.addEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, onLocalDataChanged);
    window.addEventListener(DECK_CHANGED_EVENT, onLocalDataChanged);
    window.addEventListener(STUDY_PROGRESS_CHANGED_EVENT, onLocalDataChanged);

    return () => {
      if (timer) clearInterval(timer);
      if (localPushTimer) clearTimeout(localPushTimer);
      if (toastTimer) clearTimeout(toastTimer);
      window.removeEventListener("fa:background",progress);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener(FILE_SYNC_UPDATED_EVENT, schedule);
      window.removeEventListener("storage", schedule);
      window.removeEventListener(NOTES_CHANGED_EVENT, onLocalDataChanged);
      window.removeEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, onLocalDataChanged);
      window.removeEventListener(DECK_CHANGED_EVENT, onLocalDataChanged);
      window.removeEventListener(STUDY_PROGRESS_CHANGED_EVENT, onLocalDataChanged);
    };
  }, []);

  if (!toast) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[60] flex items-center gap-2 rounded-lg border border-app-accent/30 bg-app-card px-3.5 py-2 text-xs font-medium text-app-ink shadow-lg"
    >
      <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
      <span>{toast}</span>
      <button
        type="button"
        onClick={() => setToast(null)}
        className="ml-1 text-app-muted hover:text-app-ink"
        aria-label="Dismiss sync notice"
      >
        ✕
      </button>
    </div>
  );
}
