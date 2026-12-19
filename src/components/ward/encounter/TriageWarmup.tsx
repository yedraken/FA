/** Feature #14: the optional 30-second warm-up — write your first three questions before talking to the patient. */
import { btn, input } from "@/components/ui/buttons";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function TriageWarmup({ w }: { w: EncounterWorkspaceState }) {
  const {
    handleWarmupSubmit,
    setWarmupActive,
    setWarmupQs,
    setWarmupSkipped,
    warmupActive,
    warmupQs,
    warmupSec,
  } = w;
  return (
    <div className="rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-3 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-bold text-app-text">⏱ 30-Second Triage Warm-Up (Optional)</span>
          <span className="ml-1.5 text-app-muted">Before clicking anything, what are your top 3 opening history questions?</span>
        </div>
        <div className="flex items-center gap-1.5">
          {warmupActive ? (
            <span className={`rounded px-1.5 py-0.5 font-mono font-bold tabular-nums ${warmupSec <= 10 ? "bg-red-500/20 text-red-700" : "bg-app-surface text-app-accent"}`}>
              {warmupSec}s
            </span>
          ) : (
            <button type="button" className={`${btn.secondary} py-0.5 text-[11px]`} onClick={() => setWarmupActive(true)}>
              Start 30s timer
            </button>
          )}
          <button type="button" className="text-[11px] text-app-muted hover:underline" onClick={() => setWarmupSkipped(true)}>
            Skip
          </button>
        </div>
      </div>
      {warmupActive && (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <input
              key={i}
              className={`${input} py-1 text-xs`}
              value={warmupQs[i]}
              onChange={(e) =>
                setWarmupQs((prev) => {
                  const next: [string, string, string] = [...prev] as [string, string, string];
                  next[i] = e.target.value;
                  return next;
                })
              }
              placeholder={`Opening question #${i + 1} (e.g. onset/character, red-flag screen, key risk factor)…`}
            />
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={`${btn.primary} py-1 text-xs`}
              disabled={!warmupQs.some((q) => q.trim())}
              onClick={() => void handleWarmupSubmit()}
            >
              Lock my top 3 (compare at debrief)
            </button>
            <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setWarmupSkipped(true)}>
              Skip warm-up
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
