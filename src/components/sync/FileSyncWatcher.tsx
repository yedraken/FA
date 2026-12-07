"use client";

import { useEffect } from "react";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { loadSyncPrefs } from "@/lib/sync/backup";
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
  useEffect(() => {
    const platform = detectFileSyncPlatform();
    if (platform === "universal_manual") return;

    let timer: ReturnType<typeof setInterval> | null = null;
    let lastFocusRun = 0;

    const triggerSync = async (backgroundCheckOnlyIfChanged: boolean) => {
      const fs = loadSyncPrefs().fileSync;
      if (!fs?.targetPath || !fs.autoSync) return;
      try {
        const res = await runFileSyncRound({
          backgroundCheckOnlyIfChanged,
          interactive: false,
        });
        if (res.summary.pulledRemote) {
          window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
        }
        if (!res.summary.skippedUnchanged) {
          window.dispatchEvent(new Event(FILE_SYNC_UPDATED_EVENT));
        }
      } catch {
        /* silently ignore transient cloud lock or missing browser permission in background */
      }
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
      void triggerSync(true);
    };

    schedule();
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener(FILE_SYNC_UPDATED_EVENT, schedule);
    window.addEventListener("storage", schedule);

    return () => {
      if (timer) clearInterval(timer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener(FILE_SYNC_UPDATED_EVENT, schedule);
      window.removeEventListener("storage", schedule);
    };
  }, []);

  return null;
}
