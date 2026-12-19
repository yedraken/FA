/** Home medication reconciliation Kardex inside the Treat tab: continue, hold, stop or adjust each home medication. */
import { type MedRecDecision } from "@/lib/ward/types";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function MedRecKardex({ w }: { w: EncounterWorkspaceState }) {
  const {
    adjustingMed,
    busy,
    handleClearMedRec,
    handleMedNoteBlur,
    handleMedRec,
    handleSaveMedAdjust,
    kardexMeds,
    kardexOpen,
    medAdjustOrders,
    medNotes,
    medRecMap,
    setAdjustingMed,
    setKardexOpen,
    setMedAdjustOrders,
    setMedNotes,
  } = w;
  return (
    <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="font-semibold text-app-text hover:text-app-accent" onClick={() => setKardexOpen((v) => !v)}>
          Home Med Reconciliation (Kardex) — {kardexMeds.length} regular med{kardexMeds.length === 1 ? "" : "s"}
          {kardexMeds.length > 0 ? ` (${kardexMeds.filter((m) => medRecMap.has(m.toLowerCase())).length}/${kardexMeds.length} done)` : ""} {kardexOpen ? "▴" : "▾"}
        </button>
        <span className="text-[10px] text-app-muted">Continue · Hold · Adjust dose/route</span>
      </div>
      {kardexOpen && (
        <div className="mt-1.5 space-y-1.5">
          {kardexMeds.length === 0 ? (
            <p className="text-[11px] text-app-muted">No regular home medications listed on admission.</p>
          ) : (
            kardexMeds.map((med, idx) => {
              const savedRec = medRecMap.get(med.toLowerCase());
              const curDec = savedRec?.decision;
              const isAdjustOpen = adjustingMed === med;
              const adjDraft = medAdjustOrders[med] ?? savedRec?.adjustedOrder ?? "";
              return (
                <div key={`${med}::${idx}`} className="rounded border border-app-border/70 bg-app-surface px-2 py-1.5 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="min-w-0 flex-1 font-medium">{med}</span>
                    <div className="inline-flex overflow-hidden rounded border border-app-border text-[11px]" role="group" aria-label={`Reconcile ${med}`}>
                      {(
                        [
                          ["continue", "Continue", "bg-emerald-600 text-white"],
                          ["hold", "Hold", "bg-red-600 text-white"],
                          ["adjust", "Adjust", "bg-amber-600 text-white"],
                        ] as [MedRecDecision, string, string][]
                      ).map(([d, label, activeCls]) => (
                        <button
                          key={d}
                          type="button"
                          disabled={!!busy}
                          aria-pressed={curDec === d || (d === "adjust" && isAdjustOpen)}
                          onClick={() => void handleMedRec(med, d)}
                          className={`px-2 py-0.5 font-medium transition ${
                            curDec === d || (d === "adjust" && isAdjustOpen)
                              ? activeCls
                              : "bg-app-surface text-app-muted hover:text-app-text"
                          }`}
                          title={d === "adjust" ? "Modify dose, route, or frequency (e.g. stress-dose steroid, halve for AKI, PO → IV)" : undefined}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {!isAdjustOpen && (
                      <input
                        className="w-full sm:w-40 rounded border border-app-border bg-app-bg/50 px-1.5 py-0.5 text-[11px]"
                        placeholder="Optional note (e.g. AKI / NBM)"
                        value={medNotes[med] ?? savedRec?.note ?? ""}
                        onChange={(e) => setMedNotes((prev) => ({ ...prev, [med]: e.target.value }))}
                        onBlur={() => void handleMedNoteBlur(med)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleMedNoteBlur(med);
                          }
                        }}
                      />
                    )}
                    {savedRec && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => void handleClearMedRec(med)}
                        className="rounded px-1.5 py-0.5 text-[11px] text-app-muted hover:bg-app-bg hover:text-app-bad"
                        title={`Clear decision for ${med}`}
                        aria-label={`Clear decision for ${med}`}
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {curDec === "adjust" && savedRec?.adjustedOrder && !isAdjustOpen && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/35 bg-amber-500/[0.08] px-2 py-1 text-[11px]">
                      <span>
                        <strong className="text-amber-800 dark:text-amber-300">Adjusted order:</strong>{" "}
                        <span className="font-medium text-app-text">{savedRec.adjustedOrder}</span>
                        {savedRec.note ? <span className="text-app-muted"> — {savedRec.note}</span> : null}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleMedRec(med, "adjust")}
                        className="text-[11px] font-semibold text-app-accent hover:underline"
                      >
                        Edit
                      </button>
                    </div>
                  )}

                  {isAdjustOpen && (
                    <div className="space-y-1.5 rounded border border-amber-500/45 bg-amber-500/[0.06] p-2 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-amber-800 dark:text-amber-300">
                          Specify adjusted dose, route, or frequency for {med}:
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {[
                          "Double / stress dose (sick-day steroid)",
                          "Halve dose (50% reduction)",
                          "Switch PO → IV equivalent",
                          "Renal dose-adjust (eGFR)",
                          "Reduce basal by 20% / VRIII",
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setMedAdjustOrders((prev) => ({ ...prev, [med]: preset }))}
                            className="rounded-full border border-amber-500/40 bg-app-surface px-2 py-0.5 text-[10px] font-medium text-app-text hover:border-amber-600 hover:bg-amber-500/15"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        <input
                          className="rounded border border-app-border bg-app-surface px-2 py-1 text-xs"
                          placeholder="New order (e.g. Hydrocortisone 100 mg IV q6h, or halve to 2.5 mg OD)"
                          value={adjDraft}
                          onChange={(e) => setMedAdjustOrders((prev) => ({ ...prev, [med]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleSaveMedAdjust(med);
                            }
                          }}
                        />
                        <input
                          className="rounded border border-app-border bg-app-surface px-2 py-1 text-xs"
                          placeholder="Clinical reason (e.g. adrenal crisis risk, NBM, AKI)"
                          value={medNotes[med] ?? savedRec?.note ?? ""}
                          onChange={(e) => setMedNotes((prev) => ({ ...prev, [med]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleSaveMedAdjust(med);
                            }
                          }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!!busy || !adjDraft.trim()}
                          onClick={() => void handleSaveMedAdjust(med)}
                          className="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                          Apply adjustment
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdjustingMed(null)}
                          className="rounded border border-app-border bg-app-surface px-2 py-1 text-xs text-app-muted hover:text-app-text"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
