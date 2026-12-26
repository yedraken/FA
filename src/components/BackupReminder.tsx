"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { btn } from "@/components/ui/buttons";
import { BACKUP_CHANGED_EVENT, daysSinceBackup, protectStorage, shouldRemindBackup, snoozeBackupReminder } from "@/lib/storageSafety";

/** Shown on the dashboard once there is study history and no recent copy of it anywhere else. */
export function BackupReminder({ records }: { records: number }) {
  const [state, setState] = useState<{ due: boolean; days: number | null }>({ due: false, days: null });
  useEffect(() => {
    const check = () => setState({ due: shouldRemindBackup(records), days: daysSinceBackup() });
    check();
    window.addEventListener(BACKUP_CHANGED_EVENT, check);
    return () => window.removeEventListener(BACKUP_CHANGED_EVENT, check);
  }, [records]);
  if (!state.due) return null;
  return (
    <aside aria-label="Backup reminder" className="flex flex-wrap items-center gap-3 rounded-xl border border-app-amber/50 bg-app-amber-soft p-4 text-sm">
      <p className="min-w-0 flex-1 basis-64">
        <strong className="block">{state.days == null ? "Your study data has never been backed up" : `Last backup: ${state.days} days ago`}</strong>
        Save a backup file so you don&apos;t lose it. Sync isn&apos;t a backup: it copies deletions too.
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href="/sync/" className={btn.primary}>
          Back up now
        </Link>
        <button type="button" className={btn.secondary} onClick={() => snoozeBackupReminder()}>
          Remind me next week
        </button>
      </div>
    </aside>
  );
}

/** One line for Settings: is the data protected, and when was it last copied? */
export function StorageStatus() {
  const [text, setText] = useState("");
  useEffect(() => {
    void protectStorage(false).then((kept) => {
      const days = daysSinceBackup();
      const copy = days == null ? "Never backed up." : days === 0 ? "Last backup: today." : `Last backup: ${days} day${days === 1 ? "" : "s"} ago.`;
      setText(kept === true ? `${copy} Storage on this device is protected.` : kept === false ? `${copy} This browser may clear app data when space runs low.` : copy);
    });
  }, []);
  return <p className="text-app-muted">{text}</p>;
}
