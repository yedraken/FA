import type { ActiveSyncState } from "./activeSync";
import type { FileSyncPrefs } from "./backup";

/**
 * Desktop checks both the linked target and local changes on each tick.
 * Focus can catch up after sleep, but never bypasses the interval. Use the
 * app-wide completion time so remounting the watcher can't start another round.
 */
export function desktopAutoSync(
  prefs: () => FileSyncPrefs | undefined,
  activity: () => Pick<ActiveSyncState, "running" | "last" | "held">,
  check: (reason: "poll" | "focus") => Promise<void>,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let checking = false;
  let finishedAt = 0;

  function remaining(fs: FileSyncPrefs) {
    const now = Date.now();
    const last = Math.max(...[finishedAt, activity().last?.at, fs.lastSyncAt]
      .map(at => at && at <= now ? at : 0));
    // Focus-only mode still coalesces focus + visibility events.
    return Math.max(0, last + (fs.pollSeconds || 60) * 1000 - now);
  }

  function schedule() {
    clearTimeout(timer);
    const fs = prefs();
    if (disposed || checking || !fs?.targetPath || !fs.autoSync || !fs.pollSeconds) return;
    timer = setTimeout(() => void attempt("poll"), remaining(fs) || fs.pollSeconds * 1000);
  }

  async function attempt(reason: "poll" | "focus") {
    const fs = prefs();
    if (disposed || checking || !fs?.targetPath || !fs.autoSync) return;
    if (reason === "focus" ? !fs.syncOnFocus : !fs.pollSeconds) return;
    const active = activity();
    if (active.running || active.held || fs.partialMediaSync || remaining(fs)) {
      if (reason === "poll") schedule();
      return;
    }
    checking = true;
    clearTimeout(timer);
    try {
      await check(reason);
    } finally {
      finishedAt = Date.now();
      checking = false;
      schedule();
    }
  }

  return {
    schedule,
    focus: () => attempt("focus"),
    dispose() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}
