/** Workflow strip: the encounter stages (history, exam, orders, treatment, commit) with counts and the gate status. */
import { card } from "@/components/ui/buttons";
import { fmtDuration } from "@/lib/ward/engine";
import { type Tab } from "./constants";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function WorkflowStrip({ w }: { w: EncounterWorkspaceState }) {
  const {
    askCount,
    busy,
    enc,
    examCount,
    gate,
    jumpToTab,
    nextEvent,
    pending,
    speedQuota,
    tab,
    treatCount,
    unreadExhibits,
    wait,
  } = w;
  return (
    <nav className={`${card} flex flex-wrap items-center gap-1.5 px-3 py-2 text-xs`} aria-label="Encounter workflow steps">
      <span className="mr-1 font-semibold uppercase tracking-wide text-app-muted">Workup:</span>
      {(speedQuota.active
        ? [
            { id: "ask" as Tab, label: `1. History (${speedQuota.askUsed}/${speedQuota.askMax})`, count: askCount, alert: 0 },
            { id: "examine" as Tab, label: `2. Examine (${speedQuota.examUsed}/${speedQuota.examMax})`, count: examCount, alert: 0 },
            { id: "commit" as Tab, label: "3. Commit & Debrief", count: 0, alert: speedQuota.complete ? 1 : 0 },
          ]
        : [
            { id: "ask" as Tab, label: "1. History", count: askCount, alert: 0 },
            { id: "examine" as Tab, label: "2. Examine", count: examCount, alert: 0 },
            { id: "order" as Tab, label: gate.gated && !gate.unlocked ? "3. Order Tests (Gated)" : "3. Order Tests", count: enc.orders.length, alert: pending.length + unreadExhibits.length },
            { id: "treat" as Tab, label: "4. Treat & Meds", count: treatCount, alert: 0 },
            { id: "commit" as Tab, label: "5. Commit & Debrief", count: 0, alert: 0 },
          ]
      ).map((step) => {
        const activeStep = tab === step.id;
        return (
          <button
            key={step.id}
            type="button"
            onClick={() => jumpToTab(step.id)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium transition ${
              activeStep
                ? "border-app-accent bg-app-accent text-white"
                : step.count > 0
                  ? "border-app-good/40 bg-app-good-soft/60 text-app-text hover:border-app-accent"
                  : "border-app-border bg-app-bg text-app-text hover:border-app-accent hover:text-app-accent"
            }`}
          >
            <span>{step.label}</span>
            {step.count > 0 && !speedQuota.active && (
              <span className={`rounded-full px-1.5 text-[10px] font-bold ${activeStep ? "bg-white/20 text-white" : "bg-app-surface text-app-good"}`}>
                {step.count}
              </span>
            )}
            {step.alert ? (
              <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white" title="Attention needed">
                {step.alert}
              </span>
            ) : null}
          </button>
        );
      })}
      {!speedQuota.active && pending.length > 0 && nextEvent != null && (
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void wait(nextEvent)}
          className="ml-auto rounded-full bg-amber-500 px-2.5 py-1 font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
          title="Advance the ward clock to receive pending lab/imaging results"
        >
          ⏱ Get pending results ({fmtDuration(nextEvent)})
        </button>
      )}
    </nav>
  );
}
