/** Feature #12: the 2-minute history-only speed drill — questions and exams left, and the time limit. */
import { btn, card } from "@/components/ui/buttons";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function SpeedDrillHud({ w }: { w: EncounterWorkspaceState }) {
  const {
    jumpToTab,
    speedQuota,
  } = w;
  return (
    <div className={`${card} flex flex-wrap items-center justify-between gap-2 border-amber-500/40 bg-amber-500/[0.06] px-4 py-2 text-xs`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold text-amber-800 dark:text-amber-300">2-Min History-Only Speed Drill</span>
        <span className="rounded bg-app-surface px-2 py-0.5 font-semibold tabular-nums">
          Hx left: {speedQuota.askLeft}/{speedQuota.askMax}
        </span>
        <span className="rounded bg-app-surface px-2 py-0.5 font-semibold tabular-nums">
          Exam left: {speedQuota.examLeft}/{speedQuota.examMax}
        </span>
        <span className="text-app-muted">No labs allowed — split the differential at the bedside!</span>
      </div>
      {speedQuota.complete && (
        <button type="button" className={`${btn.primary} py-1 text-xs`} onClick={() => jumpToTab("commit")}>
          Quota done → Commit 3-tier DDx
        </button>
      )}
    </div>
  );
}
