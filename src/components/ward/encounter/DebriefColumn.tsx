/** Right column: your working (problem representation, differential, plan) during the case, and the full debrief after it. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { GuidelineCheckBadge } from "@/components/ui/GuidelineCheckBadge";
import { Markdown } from "@/components/ui/Markdown";
import { btn, card, input } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { addFlashcards } from "@/lib/notes";
import { searchAllPdfs } from "@/lib/pdf/pdfLibrary";
import { enrichWardDebriefExtras } from "@/lib/ward/service";
import { MODIFIER_LABEL } from "@/lib/ward/types";
import { DdxSchemaView } from "../DdxSchemaView";
import { CourseReview } from "../WardTeaching";
import { CoverageAudit } from "./CoverageAudit";
import { WhatIfPivots } from "./WhatIfPivots";
import { MimicMatrix } from "./MimicMatrix";
import { TakeawayCards } from "./TakeawayCards";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function DebriefColumn({ w }: { w: EncounterWorkspaceState }) {
  const {
    atlas,
    busy,
    commit,
    coverageAudit,
    done,
    enc,
    encRef,
    examCount,
    flashToast,
    jumpToTab,
    likelyText,
    save,
    scratchpadOpen,
    setCommit,
    setLikelyText,
    setScratchpadOpen,
    setShowAtlas,
    showAtlas,
    speedQuota,
    toList,
    toast,
    treatCount,
    truth,
  } = w;

  const [faHitState, setFaHitState] = useState<{
    query: string;
    docId: string;
    docName: string;
    page: number;
    printedPage?: number;
  } | null>(null);
  const [extrasBusy, setExtrasBusy] = useState(false);
  const [extrasErr, setExtrasErr] = useState<string | null>(null);
  const faQuery = done ? (truth.diagnosis || enc.topic || "").trim() : "";
  const faHit = faQuery && faHitState?.query === faQuery ? faHitState : null;

  useEffect(() => {
    if (!faQuery) return;
    let alive = true;
    void searchAllPdfs(faQuery, { maxPerDoc: 1 })
      .then((groups) => {
        if (!alive) return;
        const first = groups.find((g) => g.hits.length > 0);
        if (!first) return;
        const hit = first.hits[0];
        setFaHitState({
          query: faQuery,
          docId: first.docId,
          docName: first.docName,
          page: hit.page,
          printedPage: hit.printedPage,
        });
      })
      .catch(() => {
        /* ignore PDF lookup failures */
      });
    return () => {
      alive = false;
    };
  }, [faQuery]);

  const hasDeepDiveExtras =
    (truth.mimicMatrix?.length ?? 0) > 0 ||
    (truth.whatIfPivots?.length ?? 0) > 0 ||
    (truth.hxFramework?.length ?? 0) > 0;

  const generateExtras = async () => {
    if (extrasBusy || busy) return;
    if (!hasKey()) return openSettings();
    setExtrasBusy(true);
    setExtrasErr(null);
    try {
      const extras = await enrichWardDebriefExtras(truth, enc.exam);
      const cur = encRef.current;
      if (cur.truth) {
        await save({
          ...cur,
          truth: {
            ...cur.truth,
            ...(extras.hxFramework.length ? { hxFramework: extras.hxFramework } : {}),
            ...(extras.mimicMatrix.length ? { mimicMatrix: extras.mimicMatrix } : {}),
            ...(extras.whatIfPivots.length ? { whatIfPivots: extras.whatIfPivots } : {}),
          },
        });
        flashToast("Deep-dive Mimic Matrix, What-If Pivots & Hx Checklist generated");
      }
    } catch (e) {
      setExtrasErr((e as Error).message || "Could not generate debrief extras.");
    } finally {
      setExtrasBusy(false);
    }
  };

  return (
    <section className={`${card} space-y-3 p-4 text-sm`} aria-label={done ? "Debrief" : "Your working"}>
      {done && enc.evaluation ? (
        <>
          {/* Part 1: Verdict, Safety & First Aid Backlink */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold">{enc.evaluation.score}</span>
              <span className="text-app-muted">/ 100</span>
            </div>
            {faHit ? (
              <Link
                href={`/pdf/?doc=${encodeURIComponent(faHit.docId)}&page=${faHit.page}`}
                className={`${btn.secondary} text-xs`}
                title={`Jump to ${faHit.docName} p.${faHit.printedPage ?? faHit.page}`}
              >
                Open in First Aid (p.{faHit.printedPage ?? faHit.page}) →
              </Link>
            ) : (
              <Link
                href={`/pdf/?q=${encodeURIComponent(truth.diagnosis || enc.topic)}`}
                className={`${btn.ghost} text-xs`}
              >
                Search First Aid PDF →
              </Link>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            <span className={`rounded px-2 py-0.5 ${enc.evaluation.diagnosisCorrect ? "bg-app-good-soft text-app-good" : "bg-app-bad-soft text-app-bad"}`}>{enc.evaluation.diagnosisCorrect ? "✓ Diagnosis" : "✗ Diagnosis"}</span>
            {enc.evaluation.caughtSecondary != null && (
              <span className={`rounded px-2 py-0.5 ${enc.evaluation.caughtSecondary ? "bg-app-good-soft text-app-good" : "bg-app-bad-soft text-app-bad"}`}>{enc.evaluation.caughtSecondary ? "✓ Caught the domino" : "✗ Missed the domino"}</span>
            )}
            <span className="rounded bg-app-bg px-2 py-0.5">Efficiency {enc.evaluation.efficiency}%</span>
            {coverageAudit && coverageAudit.highYieldTotal > 0 && (
              <span className="rounded bg-app-accent-soft px-2 py-0.5 font-semibold text-app-accent">
                Key Hx/Exam {coverageAudit.highYieldAsked}/{coverageAudit.highYieldTotal} ({coverageAudit.highYieldHitRate}%)
              </span>
            )}
            {(enc.huddleHints?.length ?? 0) > 0 && (
              <span className="rounded bg-violet-500/15 px-2 py-0.5 text-violet-700 dark:text-violet-300">
                {enc.huddleHints!.length} huddle{enc.huddleHints!.length === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <div className="rounded-md border border-app-border bg-app-bg/60 px-3 py-2">
            <div className="text-xs font-bold uppercase text-app-muted">The case</div>
            <div>
              <strong>{truth.diagnosis}</strong>
              {truth.secondaryDiagnosis ? (
                <>
                  {" "}
                  → <strong className="text-red-600">{truth.secondaryDiagnosis}</strong>
                </>
              ) : null}
            </div>
            <div className="mt-1 text-xs">
              <strong>Twist:</strong> {MODIFIER_LABEL[enc.modifier]}
              {truth.modifierDetail ? ` — ${truth.modifierDetail}` : ""}
            </div>
          </div>
          {enc.evaluation.missedMustNotMiss.length > 0 && <p className="text-xs text-app-bad">⚑ Not considered: {enc.evaluation.missedMustNotMiss.join(", ")}</p>}
          {enc.evaluation.safetyIssues.length > 0 && <p className="text-xs text-amber-700">⚠ Safety: {enc.evaluation.safetyIssues.join("; ")}</p>}
          {enc.evaluation.biasNotes && <p className="text-xs">{enc.evaluation.biasNotes}</p>}
          {enc.evaluation.orderJustificationNote && (
            <p className="rounded bg-app-bg px-2.5 py-1.5 text-xs">
              <strong>Order justification:</strong> {enc.evaluation.orderJustificationNote}
            </p>
          )}

          {/* Part 2: Attending Debrief, Missed High-Yield Hx/Exam & Takeaway Flashcards */}
          <CourseReview enc={enc} />
          <Markdown text={enc.evaluation.debrief} />
          {coverageAudit && <CoverageAudit w={w} audit={coverageAudit} evaluation={enc.evaluation} />}
          <TakeawayCards w={w} />

          {/* Part 3: Collapsed Deep-Dive Extras (Mimic Matrix, What-If Pivots, Hx Checklist, Shift & Guidelines) */}
          <details className="rounded-lg border border-app-border bg-app-bg/40 p-3 text-xs">
            <summary className="cursor-pointer font-semibold text-app-text">
              Deep-Dive Extras (Mimic Matrix, What-If Pivots, Hx Checklist, Guidelines)
            </summary>
            <div className="mt-3 space-y-3">
              {!hasDeepDiveExtras && (
                <div className="rounded-md border border-app-border/80 bg-app-surface p-2.5 space-y-1.5">
                  <p className="text-app-muted">
                    Compiled lean for faster case start. Generate the side-by-side Mimic Matrix, What-If sensitivity twists, and reusable Must-Ask History Checklist on demand.
                  </p>
                  <button
                    type="button"
                    disabled={extrasBusy || !!busy}
                    onClick={() => void generateExtras()}
                    className={`${btn.secondary} text-xs`}
                  >
                    {extrasBusy ? "Generating deep-dive extras…" : "Generate Mimic Matrix & What-If Pivots · 1 AI call"}
                  </button>
                  {extrasErr && <p className="text-app-bad">{extrasErr}</p>}
                </div>
              )}

              {enc.preTestDdx && enc.commit && (
                <div className="rounded-lg border border-app-border bg-app-surface p-2.5 space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Reasoning Shift (Pre-Test → Final DDx)</div>
                  <div>
                    <span className="text-app-muted">Before labs (T+{enc.preTestDdx.lockedAtMin}m):</span>{" "}
                    <strong>{enc.preTestDdx.leading || "—"}</strong>
                    {enc.preTestDdx.mustNotMiss ? ` · ⚑ ${enc.preTestDdx.mustNotMiss}` : ""}
                  </div>
                  <div>
                    <span className="text-app-muted">Final commit:</span>{" "}
                    <strong>{enc.commit.likely[0] || "—"}</strong>
                    {enc.commit.mustNotMiss.length ? ` · ⚑ ${enc.commit.mustNotMiss.slice(0, 2).join(", ")}` : ""}
                  </div>
                </div>
              )}

              {(enc.triageWarmup?.questions.length || truth.topThreeQuestions?.length) ? (
                <div className="rounded-lg border border-app-border bg-app-surface p-2.5 space-y-2">
                  <div className="font-semibold text-app-text">
                    First 3 Opening Questions {enc.triageWarmup?.questions.length ? "(Yours vs Attending)" : "(Attending's Top 3)"}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {enc.triageWarmup?.questions.length ? (
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase text-app-muted">Your 30s Triage Top 3</div>
                        <ol className="list-decimal space-y-0.5 pl-4">
                          {enc.triageWarmup.questions.map((q, i) => (
                            <li key={i}>{q}</li>
                          ))}
                        </ol>
                      </div>
                    ) : null}
                    {truth.topThreeQuestions?.length ? (
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase text-app-accent">Attending&apos;s Top 3</div>
                        <ol className="list-decimal space-y-0.5 pl-4">
                          {truth.topThreeQuestions.map((q, i) => (
                            <li key={i}>{q}</li>
                          ))}
                        </ol>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {(truth.mimicMatrix?.length ?? 0) > 0 && <MimicMatrix w={w} />}

              {(truth.hxFramework?.length ?? 0) > 0 && (
                <div className="rounded-lg border border-app-border bg-app-surface p-2.5 space-y-1.5">
                  <div className="font-semibold text-app-text">
                    Reusable Must-Ask History Checklist for {truth.chiefComplaint || "this complaint"} ({truth.hxFramework!.length} domains)
                  </div>
                  <ul className="space-y-1.5">
                    {truth.hxFramework!.map((d) => (
                      <li key={d.domain} className="rounded border border-app-border/70 bg-app-bg/40 px-2 py-1.5">
                        <div className="font-semibold text-app-text">{d.domain}</div>
                        <div>Ask: {d.mustAsk}</div>
                        {d.whyItMatters && <div className="text-[11px] text-app-muted">Why: {d.whyItMatters}</div>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(truth.whatIfPivots?.length ?? 0) > 0 && <WhatIfPivots w={w} />}

              {truth.keyActions.length > 0 && (
                <div className="rounded-lg border border-app-border bg-app-surface p-2.5 space-y-1">
                  <div className="font-semibold text-app-text">Key actions a strong clinician takes</div>
                  <ul className="list-disc pl-5">
                    {truth.keyActions.map((k) => (
                      <li key={k}>{k}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-lg border border-app-border bg-app-surface p-2.5 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Ask AI to check these points against US / UK guidance</div>
                <GuidelineCheckBadge
                  text={[enc.evaluation.debrief, ...(truth.teachingPoints ?? [])].join("\n")}
                  title={truth.title}
                  topic={truth.diagnosis}
                  onApplyCorrection={async (corrected) => {
                    await addFlashcards(
                      [{ front: `AI-checked pearl (${truth.diagnosis})`, back: corrected, tier: "key_fact", deck: "clinical_pearls", context: `Ward · AI-checked, confirm in the guideline · ${truth.title}` }],
                      { topic: enc.topic, system: enc.system, questionId: enc.questionId, exam: enc.exam, deck: "clinical_pearls" },
                    );
                    flashToast("Saved the AI rewrite to your Clinical Pearls deck");
                  }}
                />
              </div>
            </div>
          </details>

          {toast && <p className="text-xs text-app-good">✓ {toast}</p>}
        </>
      ) : (
        <>
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-app-muted">Quick clinical actions</div>
            <p className="text-xs text-app-muted">
              {speedQuota.active
                ? "History-Only Speed Drill: use your 5 questions and 2 exams wisely, then commit your 3-tier DDx."
                : "Work up the patient in the center panel — lock a Pre-Test DDx, order hypothesis-linked tests, examine systems, and treat before committing."}
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("examine")}>
                Examine ({examCount}{speedQuota.active ? `/${speedQuota.examMax}` : ""})
              </button>
              {!speedQuota.active && (
                <button type="button" className={`${btn.primary} justify-center text-xs`} onClick={() => jumpToTab("order")}>
                  Order Tests ({enc.orders.length})
                </button>
              )}
              {!speedQuota.active && (
                <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("treat")}>
                  Treat / Meds ({treatCount})
                </button>
              )}
              <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("commit")}>
                Commit &amp; Debrief
              </button>
            </div>
          </div>

          {enc.preTestDdx && (
            <div className="rounded-lg border border-app-good/40 bg-app-good-soft/40 p-2.5 text-xs space-y-0.5">
              <div className="text-[10px] font-bold uppercase tracking-wide text-app-good">✓ Pre-Test DDx Locked (T+{enc.preTestDdx.lockedAtMin}m)</div>
              <div><strong>#1:</strong> {enc.preTestDdx.leading || "—"}</div>
              {enc.preTestDdx.mustNotMiss && <div><strong>⚑ Must-not-miss:</strong> {enc.preTestDdx.mustNotMiss}</div>}
              {enc.preTestDdx.mimic && <div><strong>Mimic:</strong> {enc.preTestDdx.mimic}</div>}
            </div>
          )}

          <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2.5 space-y-2">
            <button
              type="button"
              onClick={() => setScratchpadOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-app-text hover:text-app-accent"
            >
              <span>Working DDx scratchpad</span>
              <span className="text-[11px] font-normal text-app-muted">{scratchpadOpen ? "Hide ▴" : "Open ▾"}</span>
            </button>
            <p className="text-[11px] text-app-muted">
              Jot rough ideas anytime — they survive tab switches and auto-fill your final <strong>Commit &amp; Debrief</strong>.
            </p>
            {scratchpadOpen && (
              <div className="space-y-2 pt-1">
                <div>
                  <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Problem representation</div>
                  <textarea className={`${input} min-h-16 text-xs`} value={commit.problemRepresentation} onChange={(e) => setCommit({ ...commit, problemRepresentation: e.target.value })} placeholder="1-line summary (age/sex + tempo + key syndrome)…" />
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Working differential</div>
                  <textarea
                    className={`${input} min-h-20 text-xs`}
                    value={likelyText}
                    onChange={(e) => {
                      setLikelyText(e.target.value);
                      setCommit((c) => ({ ...c, likely: toList(e.target.value) }));
                    }}
                    placeholder="One per line — most likely first"
                  />
                </div>
              </div>
            )}
          </div>

          {atlas && (
            <div>
              <button type="button" className="text-xs font-semibold text-app-accent underline" onClick={() => setShowAtlas((v) => !v)}>
                {showAtlas ? "Hide" : "Open"} your DDx reference for “{atlas.presentingProblem}”
              </button>
              {showAtlas && (
                <div className="mt-2 max-h-[50vh] overflow-y-auto rounded-md border border-app-border p-2">
                  <DdxSchemaView schema={atlas} />
                </div>
              )}
            </div>
          )}
          {toast && <p className="text-xs text-app-good">✓ {toast}</p>}
        </>
      )}
    </section>
  );
}
