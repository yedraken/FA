"use client";
import type { WardEncounter } from "@/lib/ward/types";
import { applyVitalsDelta, getVitalsLog } from "@/lib/ward/engine";
import { computeNews2 } from "@/lib/ward/scoring";
export function CourseReview({ enc }: { enc: WardEncounter }) {
  if (!enc.truth || !enc.evaluation) return null;
  const log = getVitalsLog(enc);
  const rescue = enc.turns.filter((t) => t.kind === "escalate");
  const peak = log.reduce((a, b) => (a.news2 >= b.news2 ? a : b));
  const missed =
    enc.truth.clock
      ?.filter((n) => n.ifMissed)
      .slice()
      .sort((a, b) => a.atMin - b.atMin) ?? [];
  let baseline = enc.truth.vitals;
  const high = computeNews2(peak);
  const response =
    high.score >= 7
      ? "Emergency assessment and continuous monitoring"
      : high.score >= 5
        ? "Urgent clinical review"
        : high.singleRed
          ? "A single red parameter warrants medical review"
          : "Review clinical concern even with a low score";
  return (
    <section className="my-3 space-y-3 rounded-xl border border-app-border p-4 text-sm">
      <h3 className="font-semibold">How the patient changed</h3>
      <p>
        Observed peak NEWS2 estimate · {high.score} at {peak.atMin} min · {response}
      </p>
      <ol>
        {log.map((v, i) => (
          <li key={i} className="my-2">
            <div className="flex gap-2">
              <b>{v.atMin} min</b>
              <span>
                NEWS2 {v.news2} · RR {v.rr} · SpO₂ {v.spo2}% · BP {v.bp} · HR {v.hr}
              </span>
            </div>
            <div className="mt-1 h-2 rounded bg-app-border">
              <div
                className={
                  "h-full rounded " +
                  (v.news2 >= 7 ? "bg-red-600" : v.news2 >= 5 ? "bg-amber-500" : "bg-teal-600")
                }
                style={{ width: Math.min(100, v.news2 * 8) + "%" }}
              />
            </div>
          </li>
        ))}
      </ol>
      <p>
        {rescue.length
          ? "Escalation recorded at " + rescue.map((t) => t.atMin + " min").join(", ")
          : "No explicit escalation recorded."}
      </p>
      <h4 className="font-semibold">If key actions were missed · alternative simulation</h4>
      {missed.length ? (
        missed.map((n, i) => {
          const delta = n.ifMissed!.vitalsDelta;
          if (delta) baseline = applyVitalsDelta(baseline, delta);
          return (
            <div key={i} className="rounded border-l-4 border-amber-500 p-2">
              <b>{n.atMin} min</b> · {n.ifMissed!.event}
              {delta && (
                <p>
                  Model NEWS2 ≈ {computeNews2(baseline).score} · BP {baseline.bp} · RR {baseline.rr} · SpO₂{" "}
                  {baseline.spo2}%
                </p>
              )}
              {n.ifMissed!.findings?.join(" · ")}
              {n.ifStabilized && <p>With timely action · {n.ifStabilized.event}</p>}
            </div>
          );
        })
      ) : (
        <p>This case has no missed-action trajectory. A specific deterioration cannot be inferred.</p>
      )}
      <div className="rounded-lg border border-teal-600 p-3">
        <b>Registrar handover rehearsal</b>
        <p>
          “At {peak.atMin} minutes, my concern is the change in observations. NEWS2 is approximately{" "}
          {peak.news2}. I need a senior review.”
        </p>
        <p>
          Registrar priorities in this simulation ·{" "}
          {enc.truth.keyActions?.slice(0, 3).join(" · ") || "Reassess and review the observations."}
        </p>
      </div>
      <small>
        Educational illustration using the simulator’s Scale 1 estimate and GCS proxy. Alternative scores
        start from admission and apply only supplied missed-branch observations. Follow local escalation
        policy.
      </small>
    </section>
  );
}
