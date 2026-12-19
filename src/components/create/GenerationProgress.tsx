/** Progress strip for a Create run: overall bar, verified-figure progress and the live activity log. */
import { useCreateSession } from "@/lib/jobs/jobStore";
import { figureProgressText } from "@/lib/media/figurePicker";

export function GenerationProgress({ failed }: { failed: number }) {
  const { slots, phase, genStatus, genLog, figureProgress } = useCreateSession();
  const total = Math.max(1, slots.length);
  const completedUnits = slots.reduce((acc, s) => {
    if (s.state === "done" || s.state === "error") return acc + 1;
    if (s.state === "writing") return acc + 0.55;
    if (s.state === "media") return acc + 0.35;
    if (s.state === "queued") return acc + 0.25;
    return acc + 0.05;
  }, 0);
  const pct = Math.min(100, Math.round((completedUnits / total) * 100));
  return (
    <div className="mb-4 space-y-2 rounded-lg border border-app-border bg-app-bg/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-app-text">
          {genStatus || (phase === "done" ? "Generation complete." : "Working…")}
        </span>
        <span className="tabular-nums text-app-muted">{pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-app-border/70">
        <div
          className={`h-full rounded-full transition-all duration-300 ${phase === "done" && !failed ? "bg-app-good" : "bg-app-accent"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {figureProgress && figureProgress.total > 0 && (
        <div className="space-y-1" role="status" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-app-muted">
            <span>{figureProgressText(figureProgress)}</span>
            <span className="tabular-nums">{figureProgress.attached} attached</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-app-border/70">
            <div
              className="h-full rounded-full bg-violet-500 transition-all duration-300"
              style={{ width: `${Math.round((figureProgress.done / figureProgress.total) * 100)}%` }}
            />
          </div>
        </div>
      )}
      {genLog.length > 0 && (
        <details className="text-xs text-app-muted">
          <summary className="cursor-pointer select-none font-medium hover:text-app-text">
            Live activity log ({genLog.length} events)
          </summary>
          <ul className="thin-scroll mt-1.5 max-h-32 space-y-0.5 overflow-y-auto font-mono text-[11px]">
            {genLog.map((e, idx) => (
              <li key={idx}>
                <span className="opacity-60">{e.t}</span> {e.msg}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
