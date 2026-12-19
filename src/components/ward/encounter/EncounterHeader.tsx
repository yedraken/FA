/** Case header: title (hidden while blinded), patient, mode and modifiers, history style, units, labs, atlas and exit. */
import { GuidelineStyleToggle } from "@/components/ui/GuidelineCheckBadge";
import { btn, card } from "@/components/ui/buttons";
import { setLabUnits } from "@/lib/units";
import { fmtClock } from "@/lib/ward/engine";
import { MODIFIER_LABEL } from "@/lib/ward/types";
import { news2BadgeClass } from "./constants";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function EncounterHeader({ w, onExit }: { w: EncounterWorkspaceState; onExit: () => void }) {
  const {
    done,
    enc,
    liveMews,
    liveNews2,
    liveVitals,
    setLabsOpen,
    speedQuota,
    toggleReasoningGate,
    truth,
    units,
  } = w;
  return (
    <div className={`${card} flex flex-wrap items-center gap-2.5 px-4 py-3`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-app-muted">
          <span>{truth.setting}</span>
          {enc.blindedTopic && !done && (
            <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
              Blinded case
            </span>
          )}
        </div>
        <div className="text-lg font-bold">
          {truth.age}
          {truth.sex} · {truth.chiefComplaint || "New admission"}
        </div>
      </div>
      <span className="rounded bg-app-bg px-2 py-1 font-mono text-sm tabular-nums">{fmtClock(enc.clockMin, enc.mode)}</span>
      {liveVitals && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="rounded bg-app-bg px-2 py-1 tabular-nums">HR {liveVitals.hr}</span>
          <span className="rounded bg-app-bg px-2 py-1 tabular-nums">BP {liveVitals.bp}</span>
          <span className="rounded bg-app-bg px-2 py-1 tabular-nums">RR {liveVitals.rr}</span>
          <span className="rounded bg-app-bg px-2 py-1 tabular-nums">
            SpO₂ {liveVitals.spo2}%{liveVitals.o2 ? " (O₂)" : ""}
          </span>
          <span className="rounded bg-app-bg px-2 py-1 tabular-nums">T {liveVitals.temp}°C</span>
          {liveVitals.gcs != null && <span className="rounded bg-app-bg px-2 py-1 tabular-nums">GCS {liveVitals.gcs}</span>}
          {liveNews2 && (
            <span className={`rounded px-2 py-1 font-semibold tabular-nums ${news2BadgeClass(liveNews2.risk)}`} title={`UK RCP NEWS2 (${liveNews2.risk} clinical risk) · MEWS ${liveMews}`}>
              NEWS2 {liveNews2.score} · MEWS {liveMews}
            </span>
          )}
        </div>
      )}
      <span className="flex-1" />
      {!done && !speedQuota.active && (
        <button
          type="button"
          onClick={() => void toggleReasoningGate()}
          title="Reasoning Mode pauses before unlocking lab orders until you commit a 3-tier Pre-Test DDx"
          className={`rounded border px-2 py-1 text-xs font-medium transition ${
            enc.reasoningGateEnabled !== false
              ? "border-app-accent/50 bg-app-accent-soft text-app-accent"
              : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
          }`}
        >
          DDx Gate: {enc.reasoningGateEnabled !== false ? "ON" : "OFF"}
        </button>
      )}
      <GuidelineStyleToggle compact />
      <div className="inline-flex overflow-hidden rounded border border-app-border text-xs" role="radiogroup" aria-label="Lab unit system">
        {(["us", "uk"] as const).map((u) => (
          <button
            key={u}
            type="button"
            role="radio"
            aria-checked={units === u}
            onClick={() => setLabUnits(u)}
            className={`px-2 py-1 font-medium ${units === u ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
            title={u === "uk" ? "UK / SI reference ranges (mmol/L, g/L, µmol/L, kPa)" : "US / Conventional reference ranges (mg/dL, g/dL, mmHg)"}
          >
            {u === "uk" ? "UK (SI)" : "US"}
          </button>
        ))}
      </div>
      <button type="button" className={btn.secondary} onClick={() => setLabsOpen(true)} title="Reference ranges & US ↔ UK converter">
        Labs
      </button>
      <span className="rounded bg-app-accent-soft px-2 py-1 text-xs font-semibold text-app-accent">
        {enc.mode === "trajectory_48h" ? "⏱ 48h call shift" : enc.mode === "speed_hx" ? "Speed Hx Drill" : "Encounter"}
      </span>
      <span className="rounded bg-app-bg px-2 py-1 text-xs">{enc.blindModifier && !done ? "Realistic (twist hidden)" : MODIFIER_LABEL[enc.modifier]}</span>
      <button type="button" className={btn.secondary} onClick={onExit} title="Exit back to Ward Hub to view all encounters or start a fresh case">
        ← All encounters
      </button>
    </div>
  );
}
