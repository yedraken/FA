/** Clock tab: let time pass (fixed steps or to the next event) to see how the patient evolves. */
import { btn } from "@/components/ui/buttons";
import { fmtDuration } from "@/lib/ward/engine";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function ClockTab({ w }: { w: EncounterWorkspaceState }) {
  const {
    busy,
    enc,
    nextEvent,
    wait,
  } = w;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {[15, 30, 60, 240].map((m) => (
        <button key={m} type="button" className={btn.secondary} disabled={!!busy} onClick={() => void wait(m)}>
          Wait {fmtDuration(m)}
        </button>
      ))}
      {nextEvent != null && (
        <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void wait(nextEvent)}>
          Skip to next event ({fmtDuration(nextEvent)})
        </button>
      )}
      {enc.mode === "trajectory_48h" && <span className="text-xs text-app-muted">Overnight pages and the next-day review arrive as the clock moves.</span>}
    </div>
  );
}
