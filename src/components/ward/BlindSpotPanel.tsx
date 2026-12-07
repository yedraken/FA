"use client";
// Adaptive "My Ward Blind Spots" panel (Feature 7) — aggregates missed must-not-miss diagnoses,
// recurring safety pitfalls, framing-trap anchoring rate, causal-domino misses, and Bayesian calibration bias
// across all completed Ward encounters, with a 1-click "Drill My Blind Spots" launcher.

import { useMemo } from "react";
import { btn, card } from "@/components/ui/buttons";
import { wardHref } from "@/lib/ward/links";
import { analyzeWardBlindSpots, type WardBlindSpotProfile } from "@/lib/ward/scoring";
import type { WardEncounter, WardModifier } from "@/lib/ward/types";

export function BlindSpotPanel({
  encounters,
  onDrill,
  compact = false,
}: {
  encounters: WardEncounter[];
  onDrill?: (opts: { topic: string; modifier: WardModifier | "realistic"; blindSpotFocus: string }) => void;
  compact?: boolean;
}) {
  const profile: WardBlindSpotProfile = useMemo(() => analyzeWardBlindSpots(encounters), [encounters]);

  const hasSignals =
    profile.summaryBullets.length > 0 ||
    profile.recurringMissedMustNotMiss.length > 0 ||
    profile.recurringSafetyIssues.length > 0 ||
    profile.bayesBias != null ||
    profile.totalCases > 0;

  if (!hasSignals) return null;

  const drill = profile.recommendedDrill;

  const handleDrill = () => {
    if (!drill) return;
    if (onDrill) {
      onDrill({
        topic: drill.topic,
        modifier: drill.modifier,
        blindSpotFocus: drill.focusReason,
      });
    } else {
      window.location.href = wardHref({
        topic: drill.topic,
        modifier: drill.modifier,
        mode: "disclosure",
        blindspot: drill.focusReason,
      });
    }
  };

  return (
    <section className={`${card} border-amber-500/35 bg-amber-500/[0.04] ${compact ? "p-3.5" : "p-4"} space-y-3`} aria-label="My Ward Blind Spots">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-bold flex items-center gap-1.5">
            <span>🎯 My Ward Blind Spots</span>
            <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] font-medium text-app-muted">
              {profile.totalCases} completed case{profile.totalCases === 1 ? "" : "s"}
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-app-muted">
            Recurring patterns across your finished Ward encounters &amp; Bayes drills.
          </p>
        </div>
        {drill && (
          <button
            type="button"
            className={`${btn.primary} shrink-0 text-xs`}
            onClick={handleDrill}
            title={drill.focusReason}
          >
            🎯 Drill My Blind Spots
          </button>
        )}
      </div>

      {profile.summaryBullets.length > 0 ? (
        <ul className="space-y-1 text-xs">
          {profile.summaryBullets.map((b) => (
            <li key={b} className="flex items-start gap-1.5">
              <span className="mt-0.5 text-amber-600">▸</span>
              <span>{b}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-app-muted">
          No recurring blind spots flagged yet — strong clinical reasoning across your completed cases!
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-3 text-xs">
        {profile.recurringMissedMustNotMiss.length > 0 && (
          <div className="rounded-lg border border-app-border bg-app-surface p-2.5">
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-red-600">⚑ Missed Killers</div>
            <ul className="space-y-0.5">
              {profile.recurringMissedMustNotMiss.slice(0, 4).map((m) => (
                <li key={m.name} className="flex items-center justify-between gap-2">
                  <span className="truncate">{m.name}</span>
                  <span className="shrink-0 rounded bg-red-500/10 px-1.5 text-[10px] font-semibold text-red-600">{m.count}×</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {profile.recurringSafetyIssues.length > 0 && (
          <div className="rounded-lg border border-app-border bg-app-surface p-2.5">
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-amber-700">⚠ Safety &amp; Med-Rec Pitfalls</div>
            <ul className="space-y-0.5">
              {profile.recurringSafetyIssues.slice(0, 4).map((s) => (
                <li key={s.issue} className="flex items-start justify-between gap-2">
                  <span className="line-clamp-2">{s.issue}</span>
                  {s.count > 1 && <span className="shrink-0 rounded bg-amber-500/15 px-1.5 text-[10px] font-semibold text-amber-700">{s.count}×</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {(profile.framingTrapStats.total > 0 || profile.bayesBias) && (
          <div className="rounded-lg border border-app-border bg-app-surface p-2.5">
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-app-muted">🧠 Calibration &amp; Bias</div>
            <div className="space-y-1">
              {profile.framingTrapStats.total > 0 && (
                <div>
                  Framing traps anchored:{" "}
                  <strong className={profile.framingTrapStats.anchored > 0 ? "text-amber-700" : "text-app-good"}>
                    {profile.framingTrapStats.anchored}/{profile.framingTrapStats.total}
                  </strong>
                </div>
              )}
              {profile.dominoStats.total > 0 && (
                <div>
                  Dominoes missed:{" "}
                  <strong className={profile.dominoStats.missed > 0 ? "text-amber-700" : "text-app-good"}>
                    {profile.dominoStats.missed}/{profile.dominoStats.total}
                  </strong>
                </div>
              )}
              {profile.bayesBias && (
                <div className="text-app-muted">
                  Bayes ({profile.bayesBias.n}):{" "}
                  <strong className={profile.bayesBias.direction === "calibrated" ? "text-app-good" : "text-amber-700"}>
                    {profile.bayesBias.meanSignedErrorPct >= 0 ? `+${profile.bayesBias.meanSignedErrorPct}%` : `${profile.bayesBias.meanSignedErrorPct}%`}
                  </strong>{" "}
                  (Brier {profile.bayesBias.avgBrier})
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
