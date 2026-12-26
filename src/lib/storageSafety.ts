// Study data lives only on this device, so: ask the browser not to evict it, and remind the learner to keep a copy.

const LAST_BACKUP_KEY = "fa-qbank:last-backup";
const SNOOZE_KEY = "fa-qbank:backup-snooze";
export const BACKUP_CHANGED_EVENT = "fa-qbank:backup-changed";

const DAY = 86_400_000;
export const BACKUP_EVERY_DAYS = 14;
export const SNOOZE_DAYS = 7;
/** Answers and card reviews before a reminder is worth showing */
export const MIN_RECORDS = 20;

function readTime(key: string): number {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}
function writeTime(key: string, at: number) {
  try {
    localStorage.setItem(key, String(at));
    window.dispatchEvent(new Event(BACKUP_CHANGED_EVENT));
  } catch {
    /* the reminder just shows again */
  }
}

/** Call after a backup file has been written. */
export const markBackedUp = (at = Date.now()) => writeTime(LAST_BACKUP_KEY, at);
export const snoozeBackupReminder = (now = Date.now()) => writeTime(SNOOZE_KEY, now + SNOOZE_DAYS * DAY);

export function backupIsDue(o: { records: number; lastCopyAt: number; snoozedUntil: number; now: number }): boolean {
  return o.records >= MIN_RECORDS && o.now >= o.snoozedUntil && o.now - o.lastCopyAt >= BACKUP_EVERY_DAYS * DAY;
}

/**
 * Days since the last backup file, or null when there has never been one. Sync doesn't count: it copies
 * deletions and mistakes too, so it can't bring back what you had.
 */
export function daysSinceBackup(now = Date.now()): number | null {
  const at = readTime(LAST_BACKUP_KEY);
  return at ? Math.max(0, Math.floor((now - at) / DAY)) : null;
}

export function shouldRemindBackup(records: number, now = Date.now()): boolean {
  return backupIsDue({ records, lastCopyAt: readTime(LAST_BACKUP_KEY), snoozedUntil: readTime(SNOOZE_KEY), now });
}

/** Asks for storage the browser won't clear by itself when space runs low. null = this device can't say. */
export async function protectStorage(ask = true): Promise<boolean | null> {
  try {
    const storage = navigator.storage;
    if (!storage?.persisted) return null;
    if (await storage.persisted()) return true;
    return ask && storage.persist ? await storage.persist() : false;
  } catch {
    return null;
  }
}
