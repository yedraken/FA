/** Structured SBAR escalation form (Situation, Background, Assessment, Recommendation). */
import { btn, input } from "@/components/ui/buttons";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function SbarForm({ w }: { w: EncounterWorkspaceState }) {
  const {
    autofillSbarVitals,
    busy,
    sbarA,
    sbarB,
    sbarR,
    sbarS,
    setSbarA,
    setSbarB,
    setSbarOpen,
    setSbarR,
    setSbarS,
    submitSbar,
  } = w;
  return (
    <div className="rounded-lg border border-red-500/40 bg-red-500/[0.04] p-2.5 text-xs space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-red-700">Call Senior Registrar / ICU Fellow (SBAR)</span>
        <button type="button" className="text-[11px] font-semibold text-app-accent hover:underline" onClick={autofillSbarVitals}>
          Fill live vitals
        </button>
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        <input className={input} placeholder="S — Situation: who & why you're calling now" value={sbarS} onChange={(e) => setSbarS(e.target.value)} />
        <input className={input} placeholder="B — Background: relevant PMH, meds, working dx" value={sbarB} onChange={(e) => setSbarB(e.target.value)} />
        <input className={input} placeholder="A — Assessment: current obs, ECG/VBG, acuity" value={sbarA} onChange={(e) => setSbarA(e.target.value)} />
        <input className={input} placeholder="R — Recommendation / Ask: ICU review? urgent scan?" value={sbarR} onChange={(e) => setSbarR(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btn.primary}
          disabled={!!busy || (!sbarS.trim() && !sbarA.trim() && !sbarR.trim())}
          onClick={() => void submitSbar()}
        >
          {busy ? "Working…" : "Send SBAR call"}
        </button>
        <button type="button" className={btn.ghost} onClick={() => setSbarOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
