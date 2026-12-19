/** Order tab: the pre-test differential gate, hypothesis-linked ordering, and the searchable order catalogue. */
import { btn, input } from "@/components/ui/buttons";
import { fmtDuration } from "@/lib/ward/engine";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function OrderTab({ w }: { w: EncounterWorkspaceState }) {
  const {
    busy,
    cats,
    filteredOrders,
    gate,
    handleLockPreTest,
    hypothesisChips,
    order,
    orderHypothesis,
    orderQ,
    preLeading,
    preMimic,
    preMnm,
    setOrderHypothesis,
    setOrderQ,
    setPreLeading,
    setPreMimic,
    setPreMnm,
    toggleReasoningGate,
  } = w;
  return (
    <div className="space-y-2">
      {/* Feature #3: Pre-Test DDx Gate before unlocking diagnostic orders */}
      {gate.gated && !gate.unlocked ? (
        <div className="rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-app-text">Pre-Test DDx Gate (Reasoning Mode)</div>
            <button type="button" className="text-[11px] text-app-muted underline hover:text-app-text" onClick={() => void toggleReasoningGate()}>
              Turn off gate for this case
            </button>
          </div>
          <p className="text-app-muted">
            Before ordering labs or imaging, commit your pre-test differential from the bedside story so we can measure how your thinking shifts after results.
          </p>
          <div className="grid gap-1.5 sm:grid-cols-3">
            <input className={`${input} text-xs`} placeholder="#1 Leading diagnosis" value={preLeading} onChange={(e) => setPreLeading(e.target.value)} />
            <input className={`${input} text-xs`} placeholder="⚑ Top must-not-miss" value={preMnm} onChange={(e) => setPreMnm(e.target.value)} />
            <input className={`${input} text-xs`} placeholder="Closest mimic" value={preMimic} onChange={(e) => setPreMimic(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btn.primary}
              disabled={!preLeading.trim() && !preMnm.trim()}
              onClick={() => void handleLockPreTest()}
            >
              Lock Pre-Test DDx &amp; Unlock Orders
            </button>
            {gate.turnsCompleted < gate.minTurnsBeforePrompt && (
              <span className="text-[11px] text-app-muted">Tip: take at least 2 Hx/Exam turns first if you want a sharper pre-test guess.</span>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Feature #7: Hypothesis-Linked Ordering */}
          <div className="rounded-lg border border-app-border/70 bg-app-bg/50 p-2 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-semibold text-app-muted">Optional — Ruling in / out hypothesis:</span>
              {orderHypothesis && (
                <button type="button" className="text-[11px] text-app-muted hover:underline" onClick={() => setOrderHypothesis("")}>
                  Clear tag
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {hypothesisChips.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setOrderHypothesis((cur) => (cur === h ? "" : h))}
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                    orderHypothesis === h
                      ? "border-app-accent bg-app-accent text-white"
                      : "border-app-border bg-app-surface text-app-text hover:border-app-accent"
                  }`}
                >
                  {h}
                </button>
              ))}
              <input
                className="min-w-[140px] flex-1 rounded border border-app-border bg-app-surface px-2 py-0.5 text-[11px]"
                placeholder="Or type hypothesis (e.g. PE, ACS, sepsis)…"
                value={orderHypothesis}
                onChange={(e) => setOrderHypothesis(e.target.value)}
              />
            </div>
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void order(filteredOrders.length === 1 ? filteredOrders[0].label : orderQ);
            }}
          >
            <input className={input} value={orderQ} onChange={(e) => setOrderQ(e.target.value)} placeholder="Search orders, or type any test and press Enter" />
            <button type="submit" className={btn.primary} disabled={!!busy || !orderQ.trim()}>
              Order
            </button>
          </form>
          <div className="thin-scroll max-h-48 space-y-1.5 overflow-y-auto">
            {cats.map((c) => {
              const list = filteredOrders.filter((o) => o.category === c);
              if (!list.length) return null;
              return (
                <div key={c}>
                  <div className="text-[11px] font-bold uppercase text-app-muted">{c}</div>
                  <div className="flex flex-wrap gap-1">
                    {list.map((o) => (
                      <button key={o.id} type="button" disabled={!!busy} className="rounded border border-app-border px-2 py-2 text-xs hover:bg-app-bg disabled:opacity-50" onClick={() => void order(o.label)} title={`~${fmtDuration(o.turnaroundMin)}`}>
                        {o.id==="abg"?"ABG · Arterial blood gas":o.label} · {o.turnaroundMin}m
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
