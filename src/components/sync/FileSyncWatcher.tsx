"use client";

import { useEffect, useState } from "react";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { NOTES_CHANGED_EVENT } from "@/lib/notes";
import { PDF_HIGHLIGHTS_CHANGED_EVENT } from "@/lib/pdf/pdfHighlights";
import { loadSyncPrefs } from "@/lib/sync/backup";
import { formatFileSyncSummary } from "@/lib/sync/fileSync";
import { detectFileSyncPlatform, runFileSyncRound } from "@/lib/sync/fileSyncAdapter";

export const FILE_SYNC_UPDATED_EVENT = "fa-qbank:file-sync-updated";

/**
 * Background watcher for Simple File / Folder Sync:
 * - On Electron Desktop: performs cheap fs.stat polling on the user's chosen interval (default 30s)
 *   plus window-focus sync. Never re-reads unchanged files.
 * - On Web / Android SAF: never aggressively polls every 5s (prevents Google Drive download lag);
 *   only checks gently on window focus if enabled and permission is already granted.
 */
export function FileSyncWatcher() {
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const platform = detectFileSyncPlatform();
    if (platform === "universal_manual") return;

    let timer: ReturnType<typeof setInterval> | null = null;
    let localPushTimer: ReturnType<typeof setTimeout> | null = null;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    let lastFocusRun = 0;
    let suppressingSelfEvents = false;

    const showToast = (msg: string) => {
      setToast(msg);
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => setToast(null), 4200);
    };

    const triggerSync = async (backgroundCheckOnlyIfChanged: boolean) => {
      const fs = loadSyncPrefs().fileSync;
      if (!fs?.targetPath || !fs.autoSync) return;
      try {
        const res = await runFileSyncRound({
          backgroundCheckOnlyIfChanged,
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
      if (localPushTimer) clearTimeout(localPushTimer);
      localPushTimer = setTimeout(() => {
        localPushTimer = null;
        void triggerSync(false);
      }, 2500);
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
          void triggerSync(true);
        }, fs.pollSeconds * 1000);
      }
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      const fs = loadSyncPrefs().fileSync;
      if (!fs?.targetPath || !fs.autoSync || !fs.syncOnFocus) return;
      const now = Date.now();
      if (now - lastFocusRun < 10_000) return; // debounce rapid tab switches
      lastFocusRun = now;
      void triggerSync(false);
    };

    schedule();
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener(FILE_SYNC_UPDATED_EVENT, schedule);
    window.addEventListener("storage", schedule);
    window.addEventListener(NOTES_CHANGED_EVENT, onLocalDataChanged);
    window.addEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, onLocalDataChanged);
    window.addEventListener(DECK_CHANGED_EVENT, onLocalDataChanged);

    return () => {
      if (timer) clearInterval(timer);
      if (localPushTimer) clearTimeout(localPushTimer);
      if (toastTimer) clearTimeout(toastTimer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener(FILE_SYNC_UPDATED_EVENT, schedule);
      window.removeEventListener("storage", schedule);
      window.removeEventListener(NOTES_CHANGED_EVENT, onLocalDataChanged);
      window.removeEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, onLocalDataChanged);
      window.removeEventListener(DECK_CHANGED_EVENT, onLocalDataChanged);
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
