"use client";

import { btn } from "@/components/ui/buttons";
import type { DeletionHold } from "@/lib/sync/deletionSafety";

/** Sync stopped before deleting a lot from this device. Nothing changes until one of these is chosen. */
export function LargeDeletionPrompt({
  hold,
  busy,
  onKeep,
  onDelete,
}: {
  hold: DeletionHold;
  busy: boolean;
  onKeep: () => void;
  onDelete: () => void;
}) {
  return (
    <div role="alert" className="space-y-2 rounded-xl border border-app-amber/50 bg-app-amber-soft p-4 text-sm">
      <p>
        <strong className="block">Sync would delete {hold.total} items from this device</strong>
        {hold.detail}. They were deleted or reset on another device. Nothing has been deleted here.
      </p>
      <p className="text-xs text-app-muted">
        Keeping them also puts them back on your other devices. If you&apos;re not sure, keep them.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn.primary} disabled={busy} onClick={onKeep}>
          Keep my items
        </button>
        <button type="button" className={btn.secondary} disabled={busy} onClick={onDelete}>
          Delete them here too
        </button>
      </div>
    </div>
  );
}
