/** Feature #9: 'What if?' pivots — reveal how one changed finding would change the diagnosis. */
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function WhatIfPivots({ w }: { w: EncounterWorkspaceState }) {
  const {
    revealedPivots,
    setRevealedPivots,
    truth,
  } = w;
  return (
    <div className="rounded-lg border border-violet-500/30 bg-violet-500/[0.04] p-2.5 text-xs space-y-2">
      <div className="text-[11px] font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
        &ldquo;What If?&rdquo; Sensitivity Pivot Drill (click to test yourself)
      </div>
      <div className="space-y-1.5">
        {truth.whatIfPivots!.map((p, idx) => {
          const open = !!revealedPivots[idx];
          return (
            <div key={idx} className="rounded-md border border-app-border bg-app-surface p-2">
              <div className="font-medium text-app-text">
                Twist {idx + 1}: {p.twist}
              </div>
              {open ? (
                <div className="mt-1.5 space-y-0.5 border-t border-app-border/60 pt-1.5">
                  <div>
                    <strong className="text-app-good">New #1 Dx:</strong> {p.newLeading}
                  </div>
                  {p.firstAction && (
                    <div>
                      <strong>First action:</strong> {p.firstAction}
                    </div>
                  )}
                  {p.why && <div className="text-app-muted">{p.why}</div>}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setRevealedPivots((prev) => ({ ...prev, [idx]: true }))}
                  className="mt-1 text-[11px] font-semibold text-app-accent hover:underline"
                >
                  Think first → Reveal new #1 Dx &amp; action
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
