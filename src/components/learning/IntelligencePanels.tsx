"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { buildConceptMasteryMap, type MasteryStage } from "@/lib/learning/conceptMastery";
import { detectMisconceptions } from "@/lib/learning/misconceptions";
import { buildAdaptiveTimetable } from "@/lib/learning/timetable";
import type { Plan } from "@/lib/planner";
import { loadStudyGoal, saveStudyGoal, type StudyGoalConfig } from "@/lib/studyPlan";
import type { Exam, Question } from "@/lib/types";
import { sourceRefPdfHref } from "@/lib/util/sourceRef";

const STAGE_META: Record<MasteryStage, { label: string; cls: string }> = {
  mastered: { label: "Mastered", cls: "bg-app-good-soft text-app-good" },
  applying: { label: "Applying", cls: "bg-app-accent-soft text-app-accent" },
  recognising: { label: "Recognising", cls: "bg-amber-500/15 text-app-amber" },
  fading: { label: "Fading", cls: "bg-app-bad-soft text-app-bad" },
  novice: { label: "Needs work", cls: "bg-app-bad-soft text-app-bad" },
  untested: { label: "Untested", cls: "bg-app-bg text-app-muted" },
};

const pctCell = (v: number | null) => (v == null ? "—" : `${v}%`);
const cellTone = (v: number | null) =>
  v == null ? "bg-app-bg text-app-muted" : v < 60 ? "bg-red-500/15 text-app-bad" : v < 80 ? "bg-amber-500/15 text-app-amber" : "bg-emerald-500/15 text-app-good";

export function IntelligencePanels({
  plan,
  exam,
  allQuestions,
}: {
  plan: Plan;
  exam: Exam | "all";
  allQuestions: readonly Question[];
}) {
  const [stageFilter, setStageFilter] = useState<MasteryStage | "all">("all");
  const [search, setSearch] = useState("");
  const [goal, setGoal] = useState<StudyGoalConfig>(() => loadStudyGoal());
  const [showAllConcepts, setShowAllConcepts] = useState(false);

  const masteryRows = useMemo(
    () =>
      buildConceptMasteryMap({
        questions: allQuestions,
        sessions: plan.sessions,
        cards: plan.cards,
        logs: plan.logs,
        flashcards: [...plan.fc.values()],
        ward: plan.ward,
        exam,
      }),
    [allQuestions, plan, exam],
  );

  const misconceptions = useMemo(() => detectMisconceptions(plan.attempts, 2), [plan.attempts]);

  const activeExam: Exam = exam === "all" ? "step1" : exam;
  const [now] = useState(() => Date.now());
  const overdueCards = useMemo(
    () => plan.cards.filter((c) => !c.suspended && c.due < now - 86_400_000).length,
    [plan.cards, now],
  );
  const dueCards = useMemo(
    () => plan.cards.filter((c) => !c.suspended && c.due <= now).length,
    [plan.cards, now],
  );

  const timetable = useMemo(
    () =>
      buildAdaptiveTimetable({
        examDateIso: goal.examDates[activeExam],
        dailyStudyHours: goal.dailyStudyHours ?? 2,
        dailyQuestionGoal: goal.dailyTarget,
        totalQuestions: plan.questions.length,
        answeredUniqueQuestions: plan.firstCount,
        dueCardsCount: dueCards,
        overdueCardsCount: overdueCards,
        weakTopics: plan.rows,
        recentAttempts: plan.attempts,
        now,
      }),
    [goal, activeExam, plan, dueCards, overdueCards, now],
  );

  const filteredMastery = useMemo(() => {
    const q = search.trim().toLowerCase();
    return masteryRows.filter(
      (r) =>
        (stageFilter === "all" || r.stage === stageFilter) &&
        (!q || `${r.title} ${r.system}`.toLowerCase().includes(q)),
    );
  }, [masteryRows, stageFilter, search]);

  const updateStudyHours = (hours: number) => {
    const clamped = Math.max(0.5, Math.min(12, hours || 2));
    const next = { ...goal, dailyStudyHours: clamped };
    setGoal(next);
    saveStudyGoal(next);
  };

  return (
    <div className="space-y-5">
      {/* 1. Misconception Detection */}
      {misconceptions.length > 0 && (
        <section className={`${card} p-5`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Recurring misconceptions ({misconceptions.length})</h2>
              <p className="text-xs text-app-muted">
                Repeated reasoning errors clustered across questions, paired with corrective rules and contrast prompts.
              </p>
            </div>
          </div>
          <div className="mt-3 space-y-3">
            {misconceptions.slice(0, 5).map((m) => (
              <div key={m.id} className="rounded-xl border border-app-border bg-app-bg p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${m.severity === "high" ? "bg-app-bad-soft text-app-bad" : "bg-app-amber-soft text-app-amber"}`}>
                      {m.severity === "high" ? "High priority" : "Watch"}
                    </span>
                    <strong className="text-app-text">{m.title}</strong>
                    <span className="text-xs text-app-muted">· {m.system}</span>
                  </div>
                  <Link
                    href={`/focus/?exam=${activeExam}&topic=${encodeURIComponent(`${activeExam}|${m.conceptId}`)}&mode=core`}
                    prefetch={false}
                    className="text-xs font-semibold text-app-accent hover:underline"
                  >
                    Practise corrective drill →
                  </Link>
                </div>
                <p className="mt-1.5 text-xs text-app-muted">{m.patternSummary}</p>
                <p className="mt-2 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-xs leading-relaxed text-app-text">
                  <strong className="text-app-accent">Corrective lesson: </strong>
                  {m.correctiveLesson}
                </p>
                {m.contrastChecks.length > 0 && (
                  <div className="mt-2 space-y-1 text-xs">
                    {m.contrastChecks.map((c, idx) => (
                      <div key={idx} className="rounded bg-app-surface/60 px-2.5 py-1.5 text-app-muted">
                        <strong className="text-app-text">Contrast check:</strong> {c.prompt}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 2. Adaptive Exam Countdown & Timetable */}
      <section className={`${card} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Adaptive exam timetable</h2>
            <p className="text-xs text-app-muted">
              {timetable.daysRemaining !== null
                ? `${Math.max(0, timetable.daysRemaining)} days remaining · ${timetable.remainingQuestions} unseen Qs · ${timetable.overdueReviews} overdue reviews`
                : "Set an exam date on Home to pace remaining syllabus automatically."}
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-app-muted">
            Study hrs/day
            <input
              type="number"
              min={0.5}
              max={12}
              step={0.5}
              value={goal.dailyStudyHours ?? 2}
              onChange={(e) => updateStudyHours(Number(e.target.value))}
              className={`${inputBase} w-16 px-2 py-1 text-xs`}
            />
          </label>
        </div>
        {timetable.rescheduledNotice && (
          <div className="mt-3 rounded-lg border border-app-amber/40 bg-app-amber-soft px-3 py-2 text-xs text-app-text">
            {timetable.rescheduledNotice}
          </div>
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {timetable.schedule.slice(0, 4).map((d) => (
            <div
              key={d.dateIso}
              className={`rounded-xl border p-3 text-xs ${d.isToday ? "border-app-accent bg-app-accent-soft/40" : "border-app-border bg-app-bg"}`}
            >
              <div className="flex items-center justify-between gap-1">
                <strong className="text-app-text">{d.label}</strong>
                {d.isCatchUp && (
                  <span className="rounded bg-app-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-amber">Catch-up</span>
                )}
              </div>
              <div className="mt-1 truncate font-medium text-app-text" title={d.focusTopic}>
                {d.focusTopic}
              </div>
              <div className="mt-1 text-app-muted tabular-nums">
                {d.questionsTarget} Qs · {d.reviewsTarget} reviews · ~{d.estimatedMinutes} min
              </div>
              {d.focusHref && d.isToday && (
                <Link href={d.focusHref} prefetch={false} className="mt-2 inline-block font-semibold text-app-accent hover:underline">
                  Start session →
                </Link>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 3. 4-Dimension Concept Mastery Map */}
      <section className={`${card} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Concept mastery map ({masteryRows.length})</h2>
            <p className="text-xs text-app-muted">
              Distinguishes Recognition (MCQ), Recall (FSRS), Application (vignettes &amp; Ward), and Long-term Retention (≥7d).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="search"
              placeholder="Filter concepts…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`${inputBase} w-40 px-2.5 py-1 text-xs`}
            />
            <select
              aria-label="Mastery stage filter"
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as MasteryStage | "all")}
              className={`${inputBase} px-2 py-1 text-xs`}
            >
              <option value="all">All stages</option>
              <option value="novice">Needs work</option>
              <option value="fading">Fading</option>
              <option value="recognising">Recognising</option>
              <option value="applying">Applying</option>
              <option value="mastered">Mastered</option>
              <option value="untested">Untested</option>
            </select>
          </div>
        </div>
        {filteredMastery.length === 0 ? (
          <p className="mt-3 text-sm text-app-muted">No concepts match this filter yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {(showAllConcepts ? filteredMastery : filteredMastery.slice(0, 12)).map((c) => {
              const pdfHref = sourceRefPdfHref(c.sourceRef);
              return (
                <div key={c.conceptId} className="grid items-center gap-2 rounded-xl border border-app-border bg-app-bg p-3 text-xs md:grid-cols-[1.4fr_2fr_auto]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <strong className="truncate text-sm text-app-text">{c.title}</strong>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STAGE_META[c.stage].cls}`}>
                        {STAGE_META[c.stage].label}
                      </span>
                    </div>
                    <div className="mt-0.5 text-app-muted">
                      {c.system} · {c.uniqueQuestions} Q{c.highConfidenceErrors > 0 ? ` · ${c.highConfidenceErrors} high-conf miss` : ""}
                      {pdfHref && (
                        <>
                          {" · "}
                          <Link href={pdfHref} prefetch={false} className="text-app-accent hover:underline">
                            Source PDF →
                          </Link>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-center">
                    {(
                      [
                        ["Recognise", c.recognition],
                        ["Recall", c.recall],
                        ["Apply", c.application],
                        ["Retain", c.retention],
                      ] as const
                    ).map(([label, val]) => (
                      <div key={label} className={`rounded-lg px-1.5 py-1.5 ${cellTone(val)}`}>
                        <div className="text-[10px] opacity-80">{label}</div>
                        <div className="font-bold tabular-nums">{pctCell(val)}</div>
                      </div>
                    ))}
                  </div>
                  <div className="text-right font-bold tabular-nums text-app-text">{c.stage === "untested" ? "—" : `${c.masteryPct}%`}</div>
                </div>
              );
            })}
            {filteredMastery.length > 12 && (
              <button type="button" className={btn.secondary} onClick={() => setShowAllConcepts((v) => !v)}>
                {showAllConcepts ? "Show fewer" : `Show all ${filteredMastery.length} concepts`}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
