/** Chart column: live vitals with the NEWS2/MEWS flowsheet, the illness script, bedside exhibits to read, and results. */
import { useState } from "react";
import { btn, card } from "@/components/ui/buttons";
import { fmtClock, fmtDuration, isSerializableOrder, saveOrderStudentRead } from "@/lib/ward/engine";
import { isPendingRepeatOrder, missingReport, reportKind } from "@/lib/ward/reports";
import { computeNews2 } from "@/lib/ward/scoring";
import { ImagingGuide } from "../ImagingGuide";
import { BedsideExhibitVisual } from "./BedsideExhibitVisual";
import { news2BadgeClass } from "./constants";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function ChartColumn({ w }: { w: EncounterWorkspaceState }) {
  const [showAllVitals, setShowAllVitals] = useState(false);
  const {
    busy,
    cacheExhibitImage,
    done,
    enc,
    encRef,
    fillReport,
    illnessScript,
    jumpToTab,
    nextEvent,
    order,
    pending,
    readDrafts,
    results,
    save,
    saveRead,
    setInspectEcgOrderId,
    setReadDrafts,
    speedQuota,
    truth,
    unreadExhibits,
    vitalsLog,
    wait,
  } = w;
  const visibleVitals = showAllVitals || vitalsLog.length <= 6 ? vitalsLog : vitalsLog.slice(-6);
  return (
    <section className={`${card} space-y-3 p-4 text-sm`} aria-label="Chart">
      <div>
        <div className="mb-1 text-xs font-bold uppercase tracking-wide text-app-muted">Handover</div>
        <p>{truth.handoff}</p>
      </div>

      {/* Live Vitals + NEWS2 / MEWS Trend Flowsheet */}
      {vitalsLog.length > 0 && (
        <div>
          <div className="mb-1 flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide text-app-muted">
            <span>Vitals &amp; Early Warning Flowsheet</span>
            <span className="flex items-center gap-2">
              <span>{vitalsLog.length} obs</span>
              {vitalsLog.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllVitals((s) => !s)}
                  className="text-[11px] font-semibold normal-case text-app-accent hover:underline"
                >
                  {showAllVitals ? "Recent 6" : `Show all (${vitalsLog.length})`}
                </button>
              )}
            </span>
          </div>
          <div className="overflow-x-auto rounded border border-app-border">
            <table className="w-full min-w-[280px] border-collapse text-[11px] tabular-nums">
              <thead>
                <tr className="border-b border-app-border bg-app-bg text-left text-[10px] uppercase text-app-muted">
                  <th className="px-1.5 py-1">Time</th>
                  <th className="px-1 py-1">HR</th>
                  <th className="px-1 py-1">BP</th>
                  <th className="px-1 py-1">RR</th>
                  <th className="px-1 py-1">SpO₂</th>
                  <th className="px-1 py-1">T</th>
                  <th className="px-1.5 py-1 text-right">N2/M</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border/60">
                {visibleVitals.map((v, idx) => {
                  const n2 = computeNews2(v);
                  const rowTitle = [v.note, v.gcs != null ? `GCS ${v.gcs}` : "", v.o2 ? "Supplemental O₂" : ""]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <tr key={`${v.atMin}-${idx}`} title={rowTitle || undefined}>
                      <td className="px-1.5 py-1 font-medium whitespace-nowrap">
                        {fmtClock(v.atMin, enc.mode)}
                        {v.note ? <div className="max-w-[78px] truncate text-[9px] font-normal text-app-muted">{v.note}</div> : null}
                      </td>
                      <td className="px-1 py-1">{v.hr}</td>
                      <td className="px-1 py-1 whitespace-nowrap">{v.bp}</td>
                      <td className="px-1 py-1">{v.rr}</td>
                      <td className="px-1 py-1">
                        {v.spo2}%{v.o2 ? "⁺" : ""}
                      </td>
                      <td className="px-1 py-1">{v.temp}</td>
                      <td className="px-1.5 py-1 text-right whitespace-nowrap">
                        <span className={`rounded px-1 py-0.5 font-bold ${news2BadgeClass(n2.risk)}`}>{v.news2}</span>
                        <span className="ml-0.5 text-app-muted">/{v.mews}</span>
                        {v.gcs != null && v.gcs < 15 && (
                          <div className="mt-0.5 text-[9px] font-semibold text-red-600 dark:text-red-400">GCS {v.gcs}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Feature #8: Live Illness Script Builder */}
      <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2.5 space-y-2">
        <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-app-muted">
          <span>Live Illness Script</span>
          <span className="font-normal normal-case">{illnessScript.qualifiers.length} qualifiers</span>
        </div>
        {illnessScript.qualifiers.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {illnessScript.qualifiers.map((q) => (
              <span key={q} className="rounded-full bg-app-accent-soft px-2 py-0.5 text-[10px] font-semibold text-app-accent">
                {q}
              </span>
            ))}
          </div>
        )}
        {(
          [
            ["Tempo & Onset", illnessScript.tempoAndOnset],
            ["Key Positives", illnessScript.keyPositives],
            ["Pertinent Negatives", illnessScript.pertinentNegatives],
            ["Risks & Background", illnessScript.risksAndBackground],
            ["Exam & Key Results", illnessScript.examAndVitals],
          ] as [string, string[]][]
        ).every(([, list]) => list.length === 0) ? (
          <p className="text-xs text-app-muted">Take a history and examine the patient — facts auto-organize into an illness script here.</p>
        ) : (
          <div className="space-y-1.5 text-xs">
            {(
              [
                ["Tempo & Onset", illnessScript.tempoAndOnset],
                ["Key Positives", illnessScript.keyPositives],
                ["Pertinent Negatives", illnessScript.pertinentNegatives],
                ["Risks & Background", illnessScript.risksAndBackground],
                ["Exam & Key Results", illnessScript.examAndVitals],
              ] as [string, string[]][]
            )
              .filter(([, list]) => list.length > 0)
              .map(([label, list]) => (
                <div key={label}>
                  <div className="text-[10px] font-bold uppercase tracking-wide text-app-muted">{label}</div>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {list.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </div>

      {!speedQuota.active && (
      <div>
        <div className="mb-1 flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide text-app-muted">
          <span>Results &amp; Bedside Exhibits</span>
          {!done && (
            <button type="button" onClick={() => jumpToTab("order")} className="text-[11px] font-semibold normal-case text-app-accent hover:underline">
              + Order test
            </button>
          )}
        </div>
        {results.length === 0 && unreadExhibits.length === 0 && pending.length === 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-app-muted">Nothing ordered yet.</p>
            {!done && (
              <button type="button" className={`${btn.secondary} text-xs`} onClick={() => jumpToTab("order")}>
                Order labs / ECG / imaging →
              </button>
            )}
          </div>
        )}
        <ul className="space-y-2">
          {/* Unread bedside exhibits awaiting formal report */}
          {unreadExhibits.map((o) => (
            <li key={o.id} className="rounded-lg border border-sky-500/40 bg-sky-500/[0.06] p-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-bold">{o.label} — Raw Bedside Exhibit</span>
                <span className="text-[10px] text-app-muted">Formal report due {fmtClock(o.formalReadyAtMin!, enc.mode)}</span>
              </div>
              {o.hypothesis && <div className="mt-0.5 text-[10px] font-medium text-app-accent">Ruling in/out: {o.hypothesis}</div>}
              {o.exhibitCaption && <p className="mt-0.5 text-[11px] text-app-muted">{o.exhibitCaption}</p>}
              <BedsideExhibitVisual
                order={o}
                submitRead={o.studentRead?undefined:s=>void save(saveOrderStudentRead(encRef.current,o.id,s))}
                truth={truth}
                onImageLoaded={(oid, url) => void cacheExhibitImage(oid, url)}
                onOpenEcg={setInspectEcgOrderId}
              />
              <ImagingGuide order={o} released={false}/>
              {o.studentRead ? (
                <div className="mt-1.5 rounded bg-app-surface px-2 py-1 text-[11px]">
                  <strong>Your bedside read:</strong> {o.studentRead}
                </div>
              ) : (
                <form
                  className="mt-1.5 flex gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveRead(o.id);
                  }}
                >
                  <input
                    className="min-w-0 flex-1 rounded border border-app-border bg-app-surface px-2 py-1 text-xs"
                    placeholder="Your 1-line bedside read (e.g. Anterior STEMI V2-V4 / RLL consolidation)…"
                    value={readDrafts[o.id] ?? ""}
                    onChange={(e) => setReadDrafts((d) => ({ ...d, [o.id]: e.target.value }))}
                  />
                  <button type="submit" className="shrink-0 rounded bg-app-accent px-2 py-1 text-xs font-medium text-white disabled:opacity-50" disabled={!(readDrafts[o.id] ?? "").trim()}>
                    Save read
                  </button>
                </form>
              )}
            </li>
          ))}

          {/* Ready formal results */}
          {results.map((o) => (
            <li key={o.id} className={`rounded px-2 py-1.5 text-xs ${o.abnormal ? "bg-red-500/10" : "bg-app-bg"}`}>
              <div className="flex items-start justify-between gap-1.5">
                <div className="min-w-0 flex-1">
                  <span className="font-semibold">
                    {o.label}
                    {o.repeatNumber && o.repeatNumber > 1 ? ` (#${o.repeatNumber})` : ""}:
                  </span>{" "}
                  {isPendingRepeatOrder(o) ? (
                    <div className="mt-1 rounded-lg border border-app-border bg-app-surface p-2.5 text-xs [overflow-wrap:anywhere]">
                      <b>Repeat #{o.repeatNumber ?? 2} · Case-grounded trend</b>
                      <p className="mt-1 text-app-muted">
                        Pending case-grounded repeat result (calculated from this patient&apos;s diagnosis, live vitals, and treatments given — no hardcoded lab formulas).
                      </p>
                      {!done && (
                        <button
                          type="button"
                          disabled={!!busy}
                          className={btn.secondary + " mt-2 text-xs"}
                          onClick={() => void fillReport(o)}
                        >
                          Generate simulated repeat · 1 AI call
                        </button>
                      )}
                    </div>
                  ) : reportKind(o.label) ? (
                    <div className="mt-1 rounded-lg border border-app-border bg-app-surface p-3 text-sm [overflow-wrap:anywhere]">
                      <b>{reportKind(o.label)} · Simulated report</b>
                      {missingReport(o) ? (
                        <>
                          <p>No detailed report saved.</p>
                          {!done && (
                            <button type="button" disabled={!!busy} className={btn.secondary + " mt-2"} onClick={() => void fillReport(o)}>
                              Generate baseline report · 1 AI call
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="mt-2 whitespace-pre-line tabular-nums">{o.result?.replace(/;\s*|\s+(?=Impression:)/gi, "\n")}</p>
                          <p className="mt-2 text-xs text-app-muted">
                            {o.exhibitKind === "abg" || /blood gas/i.test(o.label)
                              ? "What is the primary disturbance? Is compensation appropriate?"
                              : "Which finding changes your differential?"}
                          </p>
                        </>
                      )}
                    </div>
                  ) : (
                    o.result
                  )}
                  {o.hypothesis && <div className="mt-0.5 text-[10px] font-medium text-app-muted">Hypothesis: {o.hypothesis}</div>}
                  {o.trendNote && <div className="mt-0.5 text-[10px] font-semibold text-app-accent">Trend: {o.trendNote}</div>}
                </div>
                {!done && isSerializableOrder(o.label) && (
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void order(o.label)}
                    className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-semibold text-app-accent hover:bg-app-accent hover:text-white disabled:opacity-50"
                    title={`Order serial repeat ${o.label} to track response to treatment`}
                  >
                    ↻ Repeat
                  </button>
                )}
              </div>
              {o.studentRead && (
                <div className="mt-1 rounded bg-app-surface/70 px-1.5 py-0.5 text-[11px] text-app-muted">
                  <strong>Your bedside read:</strong> {o.studentRead}
                </div>
              )}
              <ImagingGuide order={o} released diagnosis={done?truth.diagnosis:undefined}/>
              {(o.exhibitGraphSpec || o.exhibitDataUrl) && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[10px] font-semibold text-app-accent">View bedside exhibit</summary>
                  <BedsideExhibitVisual
                    order={o}
                    truth={truth}
                    onImageLoaded={(oid, url) => void cacheExhibitImage(oid, url)}
                    onOpenEcg={setInspectEcgOrderId}
                  />
                </details>
              )}
            </li>
          ))}

          {pending.map((o) => (
            <li key={o.id} className="rounded bg-app-bg px-2 py-1 text-xs text-app-muted">
              ⏳ {o.label}{o.hypothesis ? ` (${o.hypothesis})` : ""} — due {fmtClock(o.exhibitReadyAtMin ?? o.readyAtMin, enc.mode)}
            </li>
          ))}
        </ul>
        {!done && pending.length > 0 && nextEvent != null && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void wait(nextEvent)}
            className="mt-2 w-full rounded-md bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
          >
            ⏱ Fast-forward {fmtDuration(nextEvent)} to receive results
          </button>
        )}
      </div>
      )}
    </section>
  );
}
