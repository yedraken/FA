"use client";
// Renders one presenting-complaint DDx schema with:
// - ⚑ must-not-miss flags + optional classicClue / discriminatorTest badges
// - ⚖️ Compare 2–3 Mimics (cached Bedside Discriminator Matrix + 1-click flashcard)
// - ⚑ 60-Second Killer Sweep (hides ⚑ killers with a 60s countdown for recall or rule-out screening)

import { useEffect, useMemo, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { hasKey } from "@/lib/ai/client";
import { addFlashcards } from "@/lib/notes";
import { normTerm } from "@/lib/ward/ddxCatalog";
import { sameDiagnosis } from "@/lib/ward/scoring";
import { compareMimicsWithAi, type MimicMatrixResult } from "@/lib/ward/service";
import type { SyndromeDdxSchema } from "@/lib/ward/types";
import { CausalChainCard } from "./CausalChainCard";
import { wardTheme, type WardTheme } from "./theme";

type SweepSubMode = "recall" | "screen";

export function DdxSchemaView({
  schema,
  highlight,
  filter,
  theme = "app",
  onLaunch,
  onEdit,
}: {
  schema: SyndromeDdxSchema;
  /** diagnosis/topic name to highlight inside the schema */
  highlight?: string;
  /** optional search filter matching diagnosis names */
  filter?: string;
  theme?: WardTheme;
  onLaunch?: (opts: { schema: SyndromeDdxSchema; linkId?: string }) => void;
  onEdit?: (schema: SyndromeDdxSchema) => void;
}) {
  const T = wardTheme(theme);
  const hl = highlight ? normTerm(highlight) : "";
  const fl = filter ? normTerm(filter) : "";
  const isHit = (name: string) =>
    (!!hl && (normTerm(name).includes(hl) || hl.includes(normTerm(name)))) ||
    (!!fl && normTerm(name).includes(fl));

  // All must-not-miss entries on this complaint
  const killers = useMemo(() => {
    const out: { diagnosis: string; group: string; classicClue?: string; discriminatorTest?: string }[] = [];
    const seen = new Set<string>();
    for (const g of schema.groups) {
      for (const e of g.entries) {
        if (!e.mustNotMiss) continue;
        const k = normTerm(e.diagnosis);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ diagnosis: e.diagnosis, group: g.label, classicClue: e.classicClue, discriminatorTest: e.discriminatorTest });
      }
    }
    return out;
  }, [schema]);

  // --- Feature 4A: Compare 2-3 Mimics ---
  const [compareMode, setCompareMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<MimicMatrixResult | null>(null);
  const [matrixBusy, setMatrixBusy] = useState(false);
  const [matrixErr, setMatrixErr] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // --- Feature 4B: 60-Second ⚑ Killer Sweep ---
  const [sweepActive, setSweepActive] = useState(false);
  const [sweepMode, setSweepMode] = useState<SweepSubMode>("recall");
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [recallInput, setRecallInput] = useState("");
  const [screenInputs, setScreenInputs] = useState<Record<number, string>>({});
  const [sweepRevealed, setSweepRevealed] = useState(false);

  // Reset interactive modes when switching complaints
  useEffect(() => {
    setCompareMode(false);
    setSelected([]);
    setMatrix(null);
    setMatrixErr(null);
    setSweepActive(false);
    setSweepRevealed(false);
    setSecondsLeft(60);
    setRecallInput("");
    setScreenInputs({});
  }, [schema.id]);

  // 60-second countdown while sweep is live & unrevealed
  useEffect(() => {
    if (!sweepActive || sweepRevealed) return;
    if (secondsLeft <= 0) {
      setSweepRevealed(true);
      return;
    }
    const id = setTimeout(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(id);
  }, [sweepActive, sweepRevealed, secondsLeft]);

  const toggleSelect = (diag: string) => {
    setSelected((cur) => {
      if (cur.includes(diag)) return cur.filter((x) => x !== diag);
      if (cur.length >= 3) return [...cur.slice(1), diag];
      return [...cur, diag];
    });
  };

  const runCompare = async (refresh = false) => {
    if (selected.length < 2 || matrixBusy) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setMatrixBusy(true);
    setMatrixErr(null);
    try {
      const res = await compareMimicsWithAi({
        complaint: schema.presentingProblem,
        diagnoses: selected,
        refresh,
      });
      setMatrix(res);
    } catch (e) {
      setMatrixErr((e as Error).message);
    } finally {
      setMatrixBusy(false);
    }
  };

  const saveMatrixCard = async () => {
    if (!matrix) return;
    const backLines = matrix.rows.map(
      (r) => `• ${r.diagnosis}: Hx: ${r.historyPivot} | Exam: ${r.bedsideExam} | 1st test: ${r.firstTest} | Trap: ${r.wardTrap}`,
    );
    if (matrix.summaryPearl) backLines.push(`Pearl: ${matrix.summaryPearl}`);
    await addFlashcards(
      [
        {
          tier: "discriminator",
          deck: "clinical_pearls",
          front: `${schema.presentingProblem} — compare mimics: ${matrix.diagnoses.join(" vs. ")} (history, bedside exam, first test, trap)?`,
          back: backLines.join("\n"),
          context: `Mimic Showdown · ${schema.presentingProblem}`,
        },
      ],
      { topic: schema.presentingProblem, system: schema.system, deck: "clinical_pearls" },
    );
    setSavedMsg("Saved discriminator matrix to Clinical Pearls deck");
    setTimeout(() => setSavedMsg(null), 3000);
  };

  const startSweep = (mode: SweepSubMode = "recall") => {
    setCompareMode(false);
    setSweepActive(true);
    setSweepMode(mode);
    setSecondsLeft(60);
    setRecallInput("");
    setScreenInputs({});
    setSweepRevealed(false);
  };

  const sweepResults = useMemo(() => {
    if (!sweepRevealed) return null;
    const guesses = recallInput
      .split(/\n|,|;/)
      .map((x) => x.trim())
      .filter(Boolean);
    const matched = killers.map((k) => ({
      ...k,
      caught: guesses.some((g) => sameDiagnosis(g, k.diagnosis)),
    }));
    return {
      matched,
      caughtCount: matched.filter((m) => m.caught).length,
    };
  }, [sweepRevealed, recallInput, killers]);

  const hideKillers = sweepActive && !sweepRevealed;

  return (
    <div className="space-y-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{schema.presentingProblem}</span>
        {schema.section && <span className={T.chip}>{schema.section}</span>}
        <span className={`text-xs ${T.muted}`}>
          {schema.groups.reduce((n, g) => n + g.entries.length, 0)} causes · <span className="text-red-600">⚑</span> {killers.length} must-not-miss
        </span>
        <span className="flex-1" />
        <button
          type="button"
          className={compareMode ? T.accentBtn : T.btn}
          onClick={() => {
            setSweepActive(false);
            setCompareMode((v) => !v);
          }}
          title="Pick 2–3 diagnoses to generate a side-by-side Bedside Discriminator Matrix"
        >
          ⚖️ {compareMode ? `Compare (${selected.length}/3)` : "Compare mimics"}
        </button>
        {killers.length > 0 && (
          <button
            type="button"
            className={sweepActive ? T.accentBtn : T.btn}
            onClick={() => (sweepActive ? setSweepActive(false) : startSweep("recall"))}
            title="Hide ⚑ must-not-miss killers for 60 seconds and test your recall or bedside rule-out screens"
          >
            ⚑ {sweepActive ? "Exit sweep" : "60s killer sweep"}
          </button>
        )}
        {onLaunch && (
          <button type="button" className={T.btn} onClick={() => onLaunch({ schema })}>
            🏥 Case
          </button>
        )}
        {onEdit && (
          <button type="button" className={T.btn} onClick={() => onEdit(schema)}>
            Edit
          </button>
        )}
      </div>

      {/* Compare 2-3 Mimics bar */}
      {compareMode && (
        <div className={`rounded-md border border-sky-500/40 bg-sky-500/5 p-2.5 text-xs space-y-2`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">⚖️ Mimic Showdown:</span>
            <span className={T.muted}>Click 2–3 diagnoses below to compare side-by-side.</span>
            <span className="flex-1" />
            {selected.length > 0 && (
              <button type="button" className={T.btn} onClick={() => setSelected([])}>
                Clear
              </button>
            )}
            <button
              type="button"
              className={T.accentBtn}
              disabled={selected.length < 2 || matrixBusy}
              onClick={() => void runCompare(false)}
            >
              {matrixBusy ? "Building matrix…" : `Compare (${selected.length})`}
            </button>
          </div>
          {selected.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selected.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleSelect(d)}
                  className="rounded-full bg-sky-600 px-2 py-0.5 text-xs font-medium text-white"
                >
                  {d} ✕
                </button>
              ))}
            </div>
          )}
          {matrixErr && <p className="text-red-600">{matrixErr}</p>}
        </div>
      )}

      {/* Bedside Discriminator Matrix */}
      {matrix && (
        <div className={`rounded-md border ${T.border} ${T.panel} p-3 space-y-2 text-xs`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">⚖️ Bedside Discriminator Matrix</span>
            <span className="flex-1" />
            <button type="button" className={T.btn} disabled={matrixBusy} onClick={() => void runCompare(true)} title="Regenerate matrix">
              ↻ Refresh
            </button>
            <button type="button" className={T.accentBtn} onClick={() => void saveMatrixCard()}>
              + Save matrix flashcard
            </button>
            <button type="button" className={T.btn} onClick={() => setMatrix(null)} aria-label="Close matrix">
              ✕
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left">
              <thead>
                <tr className={`border-b ${T.border} text-[11px] uppercase tracking-wide ${T.muted}`}>
                  <th className="py-1.5 pr-2">Diagnosis</th>
                  <th className="px-2 py-1.5">History pivot</th>
                  <th className="px-2 py-1.5">Bedside exam</th>
                  <th className="px-2 py-1.5">First test</th>
                  <th className="py-1.5 pl-2">Classic ward trap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border/60">
                {matrix.rows.map((r) => (
                  <tr key={r.diagnosis} className="align-top">
                    <td className="py-2 pr-2 font-semibold">{r.diagnosis}</td>
                    <td className="px-2 py-2">{r.historyPivot}</td>
                    <td className="px-2 py-2">{r.bedsideExam}</td>
                    <td className="px-2 py-2">{r.firstTest}</td>
                    <td className="py-2 pl-2 text-amber-700">{r.wardTrap}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {matrix.summaryPearl && (
            <div className="rounded bg-sky-500/10 px-2.5 py-1.5">
              <strong>2 AM split pearl:</strong> {matrix.summaryPearl}
            </div>
          )}
          {savedMsg && <p className="font-medium text-emerald-600">✓ {savedMsg}</p>}
        </div>
      )}

      {/* 60-Second ⚑ Killer Sweep */}
      {sweepActive && (
        <div className="rounded-md border border-red-500/40 bg-red-500/5 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-red-600">⚑ 60-Second Killer Sweep</span>
            <span className={`rounded px-2 py-0.5 font-mono font-bold tabular-nums ${secondsLeft <= 15 && !sweepRevealed ? "bg-red-600 text-white" : "bg-app-surface text-app-text"}`}>
              {sweepRevealed ? "Done" : `${secondsLeft}s`}
            </span>
            <div className="inline-flex overflow-hidden rounded border border-app-border">
              <button
                type="button"
                onClick={() => startSweep("recall")}
                className={`px-2 py-0.5 font-medium ${sweepMode === "recall" ? "bg-red-600 text-white" : "bg-app-surface text-app-muted"}`}
              >
                Recall killers
              </button>
              <button
                type="button"
                onClick={() => startSweep("screen")}
                className={`px-2 py-0.5 font-medium ${sweepMode === "screen" ? "bg-red-600 text-white" : "bg-app-surface text-app-muted"}`}
              >
                Rule-out screen
              </button>
            </div>
            <span className="flex-1" />
            {!sweepRevealed ? (
              <button type="button" className={T.accentBtn} onClick={() => setSweepRevealed(true)}>
                Reveal &amp; score
              </button>
            ) : (
              <button type="button" className={T.btn} onClick={() => startSweep(sweepMode)}>
                ↻ Try again
              </button>
            )}
          </div>

          {!sweepRevealed ? (
            sweepMode === "recall" ? (
              <div className="space-y-1.5">
                <p className={T.muted}>
                  All <strong>{killers.length}</strong> must-not-miss killer{killers.length === 1 ? "" : "s"} are hidden below. Type as many as you can recall before 0s (one per line or comma-separated):
                </p>
                <textarea
                  className="w-full min-h-20 rounded border border-app-border bg-app-surface px-2.5 py-1.5 text-xs"
                  placeholder="e.g. Pulmonary embolism, Acute coronary syndrome, Aortic dissection…"
                  value={recallInput}
                  onChange={(e) => setRecallInput(e.target.value)}
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className={T.muted}>
                  For each hidden ⚑ killer below, type the <strong>one bedside question or first test</strong> you use on admission to screen it out:
                </p>
                <div className="space-y-1.5">
                  {killers.slice(0, 8).map((k, idx) => (
                    <div key={`${k.diagnosis}-${idx}`} className="flex flex-col gap-1 sm:flex-row sm:items-center">
                      <span className="w-44 shrink-0 font-semibold text-red-600">
                        ⚑ Hidden killer #{idx + 1} <span className={`font-normal ${T.muted}`}>({k.group})</span>
                      </span>
                      <input
                        className="flex-1 rounded border border-app-border bg-app-surface px-2 py-1 text-xs"
                        placeholder="Bedside pivot question or admission rule-out test…"
                        value={screenInputs[idx] ?? ""}
                        onChange={(e) => setScreenInputs((prev) => ({ ...prev, [idx]: e.target.value }))}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )
          ) : (
            <div className="space-y-2">
              {sweepMode === "recall" && sweepResults && (
                <div className="font-semibold">
                  Caught <span className="text-emerald-600">{sweepResults.caughtCount}/{killers.length}</span> must-not-miss killers!
                </div>
              )}
              <ul className="space-y-1">
                {killers.map((k, idx) => {
                  const caught = sweepMode === "recall" ? sweepResults?.matched[idx]?.caught : !!(screenInputs[idx] ?? "").trim();
                  return (
                    <li key={`${k.diagnosis}-${idx}`} className="rounded bg-app-surface px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={caught ? "text-emerald-600 font-bold" : "text-red-600 font-bold"}>{caught ? "✓" : "✗"}</span>
                        <span className="font-semibold">⚑ {k.diagnosis}</span>
                        <span className={T.muted}>({k.group})</span>
                      </div>
                      {sweepMode === "screen" && screenInputs[idx]?.trim() && (
                        <div className="mt-0.5 text-[11px]">
                          <strong>Your screen:</strong> {screenInputs[idx]}
                        </div>
                      )}
                      {(k.classicClue || k.discriminatorTest) && (
                        <div className={`mt-0.5 text-[11px] ${T.muted}`}>
                          {k.classicClue ? `Clue: ${k.classicClue}` : ""}
                          {k.classicClue && k.discriminatorTest ? " · " : ""}
                          {k.discriminatorTest ? `Test: ${k.discriminatorTest}` : ""}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Groups & diagnoses */}
      <div className="space-y-2">
        {schema.groups.map((g) => (
          <div key={g.label} className="leading-relaxed">
            <span className="mr-1.5 font-semibold">{g.label}:</span>
            {g.entries.map((e, i) => {
              const hit = isHit(e.diagnosis);
              const isSelected = selected.includes(e.diagnosis);
              const masked = hideKillers && e.mustNotMiss;
              const titleTip = [
                e.mustNotMiss ? "Must not miss" : "",
                e.classicClue ? `Clue: ${e.classicClue}` : "",
                e.discriminatorTest ? `First test: ${e.discriminatorTest}` : "",
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <span key={`${e.diagnosis}-${i}`}>
                  {i > 0 && <span className={`mx-1 ${T.muted}`}>·</span>}
                  {masked ? (
                    <span className="inline-block rounded bg-red-500/15 px-1.5 py-0.5 text-xs font-semibold text-red-600">
                      ⚑ [hidden killer]
                    </span>
                  ) : compareMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelect(e.diagnosis)}
                      title={titleTip || "Click to compare"}
                      className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-left transition ${
                        isSelected
                          ? "bg-sky-600 text-white font-semibold"
                          : "border border-dashed border-app-border hover:border-sky-500 hover:bg-sky-500/10"
                      }`}
                    >
                      {e.mustNotMiss && <span className={isSelected ? "text-amber-200" : "text-red-600"}>⚑</span>}
                      <span>{e.diagnosis}</span>
                    </button>
                  ) : (
                    <span
                      className={hit ? "rounded bg-sky-500/20 px-1 font-semibold" : ""}
                      title={titleTip || undefined}
                    >
                      {e.mustNotMiss && <span className="mr-0.5 font-bold text-red-600">⚑</span>}
                      {e.diagnosis}
                      {(e.classicClue || e.discriminatorTest) && (
                        <span className={`ml-1 text-[11px] ${T.muted}`}>
                          ({[e.classicClue, e.discriminatorTest].filter(Boolean).join(" · ")})
                        </span>
                      )}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        ))}
      </div>

      {schema.keyPivotQuestions.length > 0 && (
        <div className={`rounded-md border ${T.border} ${T.panel} px-2.5 py-2 text-xs`}>
          <div className={`mb-1 font-bold uppercase tracking-wide ${T.muted}`}>Bedside pivots</div>
          <ul className="list-disc space-y-0.5 pl-4">
            {schema.keyPivotQuestions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      {schema.causalLinks.length > 0 && (
        <div className="space-y-1.5">
          <div className={`text-[11px] font-bold uppercase tracking-wide ${T.muted}`}>Known causal dominoes</div>
          {schema.causalLinks.map((l) => (
            <CausalChainCard key={l.id} link={l} theme={theme} onSimulate={onLaunch ? () => onLaunch({ schema, linkId: l.id }) : undefined} />
          ))}
        </div>
      )}
    </div>
  );
}
