/** Sticky clock bar: elapsed time, pending orders, NEWS2 risk, waiting for the next event, and asking for help. */
import { btn } from "@/components/ui/buttons";
import { looping } from "@/lib/ward/continuity";
import { fmtDuration } from "@/lib/ward/engine";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function CaseClockBar({ w }: { w: EncounterWorkspaceState }) {
  const {
    busy,
    enc,
    jumpToTab,
    liveNews2,
    nextEvent,
    pending,
    wait,
  } = w;
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 rounded-xl border border-app-border bg-app-surface p-1 text-xs shadow-sm [&_button]:min-h-11">
    <span className="px-2">+{enc.clockMin} min · {pending.length} pending · {liveNews2?.risk}</span>
    {[5,15,30].map(n=><button type="button" className={btn.ghost} key={n} disabled={!!busy} onClick={()=>void wait(n)}>+{n}m</button>)}
    {nextEvent!=null?<button type="button" className={btn.primary} disabled={!!busy} onClick={()=>void wait(nextEvent)}>Next event · {fmtDuration(nextEvent)}</button>:<button type="button" className={btn.ghost} onClick={()=>jumpToTab("commit")}>No events · conclude</button>}
    <button type="button" className={btn.ghost} onClick={()=>jumpToTab("team")}>I’m stuck / handover</button>
    {looping(enc.turns)&&enc.style!=="Hands-off"&&<span role="status">Revisiting a decision? Review results or discuss your plan with the registrar.</span>}
    </div>
  );
}
