/** Feature #1: after the case, the key history and exam you covered or missed, by domain. */
import type { WardEncounter } from "@/lib/ward/types";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

type Audit = NonNullable<EncounterWorkspaceState["coverageAudit"]>;
type Evaluation = NonNullable<WardEncounter["evaluation"]>;

export function CoverageAudit({ w, audit, evaluation }: { w: EncounterWorkspaceState; audit: Audit; evaluation: Evaluation }) {
  const {
  } = w;
  return (
    <div className="rounded-lg border border-app-border bg-app-bg/40 p-2.5 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Key History &amp; Exam Audit</span>
        <span className="font-semibold text-app-accent">
          {audit.highYieldAsked}/{audit.highYieldTotal} key clues caught
        </span>
      </div>
      {(() => {
        const missedHx =
          evaluation.missedHistory && evaluation.missedHistory.length > 0
            ? evaluation.missedHistory
            : audit.history.missed
                .filter((h) => h.highYield)
                .slice(0, 4)
                .map((h) => ({ topic: h.topic, answer: h.answer, why: h.discriminates || "" }));
        const missedEx =
          evaluation.missedExam && evaluation.missedExam.length > 0
            ? evaluation.missedExam
            : audit.exam.missed
                .filter((e) => e.highYield)
                .slice(0, 3)
                .map((e) => ({ system: e.system, finding: e.finding, why: e.discriminates || "" }));
        return (
          <div className="space-y-1.5">
            {missedHx.length > 0 ? (
              <div>
                <div className="font-semibold text-app-bad">✗ Key History Missed ({missedHx.length})</div>
                <ul className="mt-1 space-y-1">
                  {missedHx.map((m, i) => (
                    <li key={`${m.topic}-${i}`} className="rounded border border-red-500/20 bg-red-500/[0.04] px-2 py-1">
                      <div className="font-semibold text-app-text">{m.topic}</div>
                      <div className="text-app-muted">Patient would have said: &ldquo;{m.answer}&rdquo;</div>
                      {m.why && <div className="text-[11px] text-app-accent">Splits DDx: {m.why}</div>}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="text-app-good font-medium">✓ You uncovered every high-yield history pivot!</div>
            )}
            {missedEx.length > 0 && (
              <div>
                <div className="font-semibold text-amber-700 dark:text-amber-300">✗ Key Exam Missed ({missedEx.length})</div>
                <ul className="mt-1 space-y-1">
                  {missedEx.map((m, i) => (
                    <li key={`${m.system}-${i}`} className="rounded border border-amber-500/25 bg-amber-500/[0.05] px-2 py-1">
                      <div className="font-semibold text-app-text">{m.system}: {m.finding}</div>
                      {m.why && <div className="text-[11px] text-app-accent">Splits DDx: {m.why}</div>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(audit.history.asked.length > 0 || audit.exam.done.length > 0) && (
              <details>
                <summary className="cursor-pointer font-medium text-app-good">
                  ✓ Caught ({audit.history.asked.length} Hx · {audit.exam.done.length} Exam)
                </summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-app-muted">
                  {audit.history.asked.slice(0, 8).map((h) => (
                    <li key={h.topic}>
                      <strong className="text-app-text">{h.topic}:</strong> {h.answer}
                    </li>
                  ))}
                  {audit.exam.done.map((e) => (
                    <li key={e.system}>
                      <strong className="text-app-text">{e.system}:</strong> {e.finding}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        );
      })()}
    </div>
  );
}
