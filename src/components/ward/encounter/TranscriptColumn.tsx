/** Middle column: the transcript (with the triage warm-up) and the action bar for the current tab. */
import { btn, card, input } from "@/components/ui/buttons";
import { abortWardEncounterRequest } from "@/lib/ward/backgroundRunner";
import { fmtClock } from "@/lib/ward/engine";
import { informantLabel } from "@/lib/ward/presentation";
import { Dictate, Team } from "../Team";
import { ASK_CHIPS, COLLATERAL_CHIPS, SIGNAL_BADGE, TREAT_CHIPS, type Tab } from "./constants";
import { CommitTab } from "./CommitTab";
import { ClockTab } from "./ClockTab";
import { OrderTab } from "./OrderTab";
import { ExamineTab } from "./ExamineTab";
import { SbarForm } from "./SbarForm";
import { MedRecKardex } from "./MedRecKardex";
import { HistoryPrompts } from "./HistoryPrompts";
import { TriageWarmup } from "./TriageWarmup";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function TranscriptColumn({ w }: { w: EncounterWorkspaceState }) {
  const {
    actionBarRef,
    aiTurn,
    busy,
    done,
    enc,
    err,
    gate,
    hxStyle,
    informant,
    jumpToTab,
    logRef,
    patient,
    requestHuddle,
    save,
    saveTurnAsNote,
    savedTurns,
    sbarOpen,
    setSbarOpen,
    setTab,
    setText,
    showWarmup,
    speaker,
    setSpeaker,
    speedQuota,
    suggestCollateral,
    tab,
    text,
    turnSignals,
  } = w;
  const collateral = speaker === "collateral";
  const askChips = collateral ? COLLATERAL_CHIPS : ASK_CHIPS;
  return (
    <section className={`${card} flex min-h-[520px] flex-col`} aria-label="Encounter">
      <div ref={logRef} className="thin-scroll max-h-[55vh] flex-1 space-y-2 overflow-y-auto p-4 text-sm">
        {/* Feature #14: Optional 30s "First 3 Questions" Triage Warm-Up */}
        {showWarmup && <TriageWarmup w={w} />}

        {patient.controls}
        {enc.turns.length === 0 && !done && (
          <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/40 p-3 text-xs space-y-2">
            <div className="font-semibold text-app-text">You&apos;re the on-call doctor — work up this patient step by step</div>
            <p className="text-app-muted">
              Use the tabs below (or the Workup bar above) to <strong>Ask</strong> focused history, <strong>Examine</strong> systems,{" "}
              {!speedQuota.active ? (
                <>
                  <strong>Order</strong> labs/ECG/imaging, <strong>Treat &amp; reconcile home meds</strong>, advance the <strong>Clock</strong> for results, and{" "}
                </>
              ) : null}
              <strong>Commit &amp; debrief</strong> when ready.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void aiTurn("ask", askChips[0])}>
                {collateral ? `Ask the ${informant.relation} what they're usually like` : "Ask what brought them in"}
              </button>
              <button type="button" className={btn.secondary} onClick={() => jumpToTab("examine")}>
                Examine patient
              </button>
              {!speedQuota.active && (
                <button type="button" className={btn.primary} onClick={() => jumpToTab("order")}>
                  Order labs / ECG / CXR
                </button>
              )}
            </div>
          </div>
        )}
        {enc.turns.map((t) => {
          const sig = done ? turnSignals[t.id] : undefined;
          return (
            <div key={t.id} className={t.kind === "system" ? "rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2" : "group"}>
              {t.kind !== "system" && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-app-muted">
                  <span className="min-w-0 flex-1">
                    {fmtClock(t.atMin, enc.mode)} ·{" "}
                    {t.kind === "ask"
                      ? t.source === "collateral" ? `You ask the ${informant.relation}` : "You ask"
                      : t.kind === "examine"
                        ? "You examine"
                        : t.kind === "order"
                          ? "You order"
                          : t.kind === "treat"
                            ? "You give / do"
                            : t.kind === "escalate"
                              ? "SBAR Escalation"
                              : t.kind === "medrec"
                                ? "Kardex Med Rec"
                                : t.kind === "advance"
                                  ? "⏱"
                                  : t.kind}
                    : <span className="font-medium text-app-text">{t.input}</span>
                  </span>
                  {/* Feature #11: Turn-by-Turn Signal-to-Noise Badge in Debrief */}
                  {sig && (
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${SIGNAL_BADGE[sig.signal].cls}`}
                      title={sig.reason || undefined}
                    >
                      {SIGNAL_BADGE[sig.signal].label}
                    </span>
                  )}
                  {t.kind !== "advance" && (
                    <button
                      type="button"
                      onClick={() => void saveTurnAsNote(t)}
                      className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-app-muted opacity-70 hover:bg-app-bg hover:text-app-accent hover:opacity-100"
                      title="Save this clinical clue to Notes"
                    >
                      {savedTurns[t.id] ? "★ Saved" : "☆ Note"}
                    </button>
                  )}
                </div>
              )}
              {t.kind==="ask"?patient.reply(t):<div className="whitespace-pre-line">{t.reply}</div>}
              {sig?.reason && <div className="mt-0.5 text-[11px] italic text-app-muted">↳ {sig.reason}</div>}
              {t.safety && <div className="mt-1 rounded bg-amber-500/15 px-2 py-1 text-xs text-amber-700">⚠ {t.safety}</div>}
            </div>
          );
        })}
        {busy && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-accent/30 bg-app-accent-soft/50 px-3 py-2 text-xs text-app-accent">
            <span className="animate-pulse font-medium">{busy} (keeps running if you switch tabs)</span>
            <button type="button" className="rounded border border-app-accent/40 px-2 py-0.5 text-[11px] font-semibold hover:bg-app-accent hover:text-white" onClick={() => abortWardEncounterRequest(enc.id)}>
              Stop
            </button>
          </div>
        )}
      </div>

      {!done && (
        <div ref={actionBarRef} className="border-t border-app-border p-3">
          <div className="mb-2 flex flex-wrap items-center gap-1" role="tablist">
            {(speedQuota.active
              ? ([
                  ["ask", `Ask (${speedQuota.askLeft} left)`],
                  ["examine", `Examine (${speedQuota.examLeft} left)`],
                  ["commit", "Commit & debrief"],
                ] as [Tab, string][])
              : ([
                  ["ask", "Ask"],["team","Registrar"],
                  ["examine", "Examine"],
                  ["order", gate.gated && !gate.unlocked ? "Order (Gated)" : "Order"],
                  ["treat", "Treat / do"],
                  ["clock", "⏱ Clock"],
                  ["commit", "Commit & debrief"],
                ] as [Tab, string][])
            ).map(([id, l]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  setTab(id);
                  setText("");
                }}
                className={`rounded px-2.5 py-1 text-xs font-medium ${tab === id ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`}
              >
                {l}
              </button>
            ))}
            {/* Feature #10: Mid-case Registrar Huddle Socratic nudge */}
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void requestHuddle()}
              title="Ask the senior registrar for one brief Socratic bedside nudge without revealing the diagnosis"
              className="ml-auto rounded border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-500/20 disabled:opacity-50 dark:text-violet-300"
            >
              Registrar Huddle{enc.huddleHints?.length ? ` (${enc.huddleHints.length})` : ""}
            </button>
          </div>
          {tab==="team"&&<Team e={enc} save={save} busy={!!busy} escalate={s=>void aiTurn("escalate",s)}/>}
          {tab==="ask"&&<Dictate set={setText}/>}
          {(tab === "ask" || tab === "treat") && (
            <div className="space-y-2">
              {tab === "ask" && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span id="ward-ask-who" className="text-app-muted">
                      Ask
                    </span>
                    <div className="inline-flex max-w-full overflow-hidden rounded border border-app-border font-medium" role="group" aria-labelledby="ward-ask-who">
                      {(["patient", "collateral"] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          aria-pressed={speaker === s}
                          onClick={() => setSpeaker(s)}
                          className={`min-h-9 px-2.5 py-1 ${speaker === s ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
                        >
                          {s === "patient" ? "Patient" : `Collateral: ${informantLabel(informant)}`}
                        </button>
                      ))}
                    </div>
                  </div>
                  {suggestCollateral && <p className="text-xs text-app-muted">That answer didn&apos;t give you a history. Someone who knows the patient might.</p>}
                </div>
              )}
              {tab === "ask" && <HistoryPrompts w={w} />}

              {/* Home Medication Reconciliation Kardex inside Treat tab */}
              {tab === "treat" && <MedRecKardex w={w} />}

              {(tab === "treat" || (tab === "ask" && hxStyle === "guided")) && (
                <div className="flex flex-wrap gap-1">
                  {(tab === "ask" ? askChips : TREAT_CHIPS).map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="rounded-full border border-app-border px-2 py-0.5 text-xs hover:bg-app-bg disabled:opacity-50"
                      disabled={!!busy || (tab === "ask" && speedQuota.active && speedQuota.askLeft <= 0)}
                      onClick={() => void aiTurn(tab, c)}
                    >
                      {c}
                    </button>
                  ))}
                  {tab === "treat" && (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => setSbarOpen((v) => !v)}
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                        sbarOpen ? "border-red-600 bg-red-600 text-white" : "border-red-500/50 bg-red-500/10 text-red-700 hover:bg-red-500/20"
                      }`}
                    >
                      Escalate (SBAR)
                    </button>
                  )}
                </div>
              )}

              {tab === "treat" && sbarOpen && <SbarForm w={w} />}

              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void aiTurn(tab, text);
                }}
              >
                <input
                  className={input}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  disabled={tab === "ask" && speedQuota.active && speedQuota.askLeft <= 0}
                  placeholder={
                    tab === "ask"
                      ? speedQuota.active && speedQuota.askLeft <= 0
                        ? "History quota complete (5/5) — examine or commit your DDx"
                        : hxStyle === "free_recall"
                          ? "Type your own history question (SOCRATES, red flags, ROS, PMH, meds, social)…"
                          : collateral
                            ? `Ask the ${informant.relation} anything…`
                            : "Ask the patient anything…"
                      : "What do you give or do? (drug, dose, route; procedure)"
                  }
                />
                <button type="submit" className={btn.primary} disabled={!!busy || !text.trim() || (tab === "ask" && speedQuota.active && speedQuota.askLeft <= 0)}>
                  {busy ? "…" : tab === "ask" ? "Ask" : "Do it"}
                </button>
              </form>
            </div>
          )}
          {tab === "examine" && <ExamineTab w={w} />}
          {tab === "order" && !speedQuota.active && <OrderTab w={w} />}
          {tab === "clock" && !speedQuota.active && <ClockTab w={w} />}
          {tab === "commit" && <CommitTab w={w} />}
          {err && <p className="mt-2 text-xs text-app-bad">{err}</p>}
        </div>
      )}
    </section>
  );
}
