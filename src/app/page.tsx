"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { StudyHome } from "@/components/FirstAid";
import { BackupReminder } from "@/components/BackupReminder";
import { openSettings } from "@/components/AppShell";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { DEMO_BLOCK_ID } from "@/lib/data/demoBlock";
import { MSRA_DEMO_BLOCK_ID, STEP2_DEMO_BLOCK_ID } from "@/lib/data/demoBlocks";
import {
  loadDashboardSnapshot,
  readDashboardPreview,
  type CachedDashboardPreview,
  type DashboardSnapshot,
} from "@/lib/dashboardCache";
import { renameBlock } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import { detectMisconceptions } from "@/lib/learning/misconceptions";
import { buildAdaptiveTimetable } from "@/lib/learning/timetable";
import { actions, focusHref } from "@/lib/planner";
import { prefetchRecall } from "@/lib/recallPack";
import { blockScore } from "@/lib/stats";
import { DEFAULT_STUDY_GOAL, loadStudyGoal, saveStudyGoal, type StudyGoalConfig } from "@/lib/studyPlan";
import { EXAM_LABELS, type Exam } from "@/lib/types";

const FULL_EXAM_TITLE: Record<Exam, string> = {
  step1: "USMLE Step 1",
  step2ck: "USMLE Step 2 CK",
  msra_cps: "NHS MSRA CPS",
};

function barTone(pct: number): string {
  if (pct >= 80) return "bg-app-good";
  if (pct >= 65) return "bg-app-accent";
  if (pct >= 50) return "bg-app-amber";
  return "bg-app-bad";
}

export default function Dashboard() {
  const ai = useAiSettings();
  const exam = useExam();
  const demoId = exam === "msra_cps" ? MSRA_DEMO_BLOCK_ID : exam === "step2ck" ? STEP2_DEMO_BLOCK_ID : DEMO_BLOCK_ID;

  const [syncVersion, bump] = useState(0);
  const [goal, setGoal] = useState<StudyGoalConfig>(() => ({ ...DEFAULT_STUDY_GOAL, examDates: {} }));
  const [editingGoal, setEditingGoal] = useState(false);
  const [preview, setPreview] = useState<CachedDashboardPreview | null>(null);
  const [snap, setSnap] = useState<DashboardSnapshot | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  useEffect(() => {
    const reload = () => bump((v) => v + 1);
    window.addEventListener("fa:refresh", reload);
    return () => window.removeEventListener("fa:refresh", reload);
  }, []);

  useEffect(() => {
    const loadedGoal = loadStudyGoal();
    setGoal(loadedGoal);
    setPreview(readDashboardPreview(exam));
    if (typeof location !== "undefined" && location.hash === "#goals") setEditingGoal(true);
    let active = true;
    void loadDashboardSnapshot(exam, loadedGoal).then((next) => {
      if (!active) return;
      setSnap(next);
      prefetchRecall(next.scopedPlan, exam);
    });
    return () => {
      active = false;
    };
  }, [exam, syncVersion]);

  const updateGoal = (next: StudyGoalConfig) => {
    setGoal(next);
    saveStudyGoal(next);
    void loadDashboardSnapshot(exam, next).then(setSnap);
  };

  const saveBlockRename = async (id: string) => {
    const updated = await renameBlock(id, renameDraft);
    if (updated) bump((v) => v + 1);
    setRenamingId(null);
  };

  const keyed = hasKey(ai);
  const examBlocks = snap?.examBlocks ?? [];
  const sessions: Map<string, import("@/lib/types").Session> = snap?.sessions ?? new Map();
  const qmap: Map<string, import("@/lib/types").Question> = snap?.questions ?? new Map();
  const inProgress = examBlocks.filter((b) => sessions.get(b.id)?.status === "in_progress");

  const priority = snap?.scopedPlan.rows.find((t) => t.tries.length || t.cases.length || t.due.length);
  const misconceptions = useMemo(() => (snap ? detectMisconceptions(snap.examAttempts, 2) : []), [snap]);
  const topMisconception = misconceptions[0];

  const overdueCards = useMemo(() => {
    if (!snap) return 0;
    const cutoff = snap.computedAt - 86_400_000;
    return snap.scopedPlan.cards.filter((c) => !c.suspended && c.due < cutoff).length;
  }, [snap]);

  const timetable = useMemo(() => {
    if (!snap) return null;
    return buildAdaptiveTimetable({
      examDateIso: goal.examDates[exam],
      dailyStudyHours: goal.dailyStudyHours ?? 2,
      dailyQuestionGoal: goal.dailyTarget,
      totalQuestions: snap.scopedPlan.questions.length,
      answeredUniqueQuestions: snap.scopedPlan.firstCount,
      dueCardsCount: snap.dueFlashcards,
      overdueCardsCount: overdueCards,
      weakTopics: snap.scopedPlan.rows,
      recentAttempts: snap.examAttempts,
      now: snap.computedAt,
    });
  }, [snap, goal, exam, overdueCards]);

  // Derived KPI values (instant fallback to localStorage preview while IDB resolves)
  const firstAttemptPct = snap ? snap.scopedPlan.first : (preview?.firstAttemptPct ?? null);
  const weeklyDeltaPct = snap
    ? snap.scopedPlan.thisWeek != null && snap.scopedPlan.lastWeek != null
      ? snap.scopedPlan.thisWeek - snap.scopedPlan.lastWeek
      : null
    : (preview?.weeklyDeltaPct ?? null);
  const retentionPct = snap ? snap.srs.trueRetention : (preview?.retentionPct ?? null);
  const dueToday = snap ? snap.dueFlashcards : (preview?.dueToday ?? 0);
  const streakDays = snap ? snap.daily.streakDays : (preview?.streakDays ?? 0);
  const daysUntilExam = snap ? snap.daily.daysUntilExam : (preview?.daysUntilExam ?? null);
  const todayCount = snap ? snap.daily.todayCount : (preview?.todayCount ?? 0);
  const dailyTarget = snap ? snap.daily.dailyTarget : (preview?.dailyTarget ?? goal.dailyTarget);
  const pctOfGoal = snap ? snap.daily.pctOfGoal : (preview?.pctOfGoal ?? 0);

  // Resume textbook / First Aid page
  const primaryPdf = useMemo(() => {
    if (!snap?.pdfDocs.length) return null;
    return snap.pdfDocs.find((d) => d.isDefault) ?? snap.pdfDocs[0];
  }, [snap]);

  const systemMastery = useMemo(() => {
    const raw = snap ? snap.stats.bySystem : (preview?.systemMastery ?? []);
    return [...raw].sort((a, b) => b.pct - a.pct).slice(0, 6);
  }, [snap, preview]);

  // Primary "What should I study today?" plan card
  const todayPlan = useMemo(() => {
    const todaySlot = timetable?.schedule[0];
    const qTarget = todaySlot?.questionsTarget ?? Math.min(20, goal.dailyTarget);
    const revTarget = todaySlot?.reviewsTarget ?? dueToday;
    const estMin = todaySlot?.estimatedMinutes ?? Math.max(15, Math.round(qTarget * 2 + revTarget * 0.4));

    if (inProgress.length > 0) {
      return {
        heading: inProgress[0].title,
        reason: `You have an unfinished ${sessions.get(inProgress[0].id)?.mode ?? "study"} block ready to pick up right where you left off.`,
        meta: `${Object.values(sessions.get(inProgress[0].id)?.items ?? {}).filter((i: { selected?: string }) => i.selected).length}/${inProgress[0].questionIds.length} answered · ${revTarget} reviews · ~${estMin} min`,
        href: `/exam/?id=${encodeURIComponent(inProgress[0].id)}`,
        cta: "Resume today's session →",
      };
    }
    if (priority && priority.action !== "maintain") {
      const missedN = priority.failed.length;
      const highConfN = priority.confident;
      const detailReason =
        topMisconception && topMisconception.system === priority.system
          ? topMisconception.patternSummary
          : missedN > 0
            ? `You missed ${missedN} question${missedN === 1 ? "" : "s"} on ${priority.title}${highConfN > 0 ? `, including ${highConfN} high-confidence error${highConfN === 1 ? "" : "s"}` : ""}.`
            : `${actions[priority.action]} on ${priority.title} to strengthen ${priority.system}.`;
      return {
        heading: priority.system !== priority.title ? `${priority.system} · ${priority.title}` : priority.title,
        reason: detailReason,
        meta: `${qTarget} questions · ${revTarget} reviews · ${estMin} min`,
        href: focusHref(priority),
        cta: "Start today's session →",
      };
    }
    if (dueToday >= 5) {
      return {
        heading: "Spaced repetition review",
        reason: `You have ${dueToday} flashcards due today. Clearing due reviews first protects long-term retention.`,
        meta: `${dueToday} reviews · ~${Math.max(10, Math.round(dueToday * 0.45))} min`,
        href: "/review/",
        cta: "Start today's session →",
      };
    }
    if (examBlocks.length > 0) {
      return {
        heading: `${EXAM_LABELS[exam]} mixed practice`,
        reason: "Build a timed or tutor block from your question bank to keep momentum steady.",
        meta: `${qTarget} questions · ${revTarget} reviews · ${estMin} min`,
        href: "/blocks/",
        cta: "Start today's session →",
      };
    }
    return {
      heading: `Start your ${EXAM_LABELS[exam]} study plan`,
      reason: "Generate your first targeted block from First Aid or notes, or jump straight into the interactive demo block.",
      meta: `Demo block ready · ~10 min`,
      href: `/exam/?id=${demoId}`,
      cta: "Start today's session →",
    };
  }, [timetable, goal.dailyTarget, dueToday, inProgress, sessions, priority, topMisconception, examBlocks.length, exam, demoId]);

  return (
    <div className="space-y-6">
      {/* Header strip: FA Study dashboard · Exam · Days remaining · Streak */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-app-text">Study dashboard</h1>
            <span className="rounded-full bg-app-accent-soft px-2.5 py-0.5 text-xs font-semibold text-app-accent">
              {FULL_EXAM_TITLE[exam]}
              {daysUntilExam !== null
                ? daysUntilExam > 0
                  ? ` · ${daysUntilExam} days remaining`
                  : daysUntilExam === 0
                    ? " · Exam day!"
                    : ` · ${Math.abs(daysUntilExam)}d past target`
                : ""}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-app-muted">
            Today&apos;s pace: <strong className="text-app-text tabular-nums">{todayCount}/{dailyTarget} units ({pctOfGoal}%)</strong>
            {snap ? ` · ${snap.daily.todayQuestions} Qs · ${snap.daily.todayReviews} reviews · ${snap.daily.todayWardCases} ward` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold tabular-nums text-app-amber">
            {streakDays}-day streak
          </span>
          <button
            type="button"
            onClick={() => setEditingGoal((v) => !v)}
            className="inline-flex min-h-8 items-center rounded-lg border border-app-border bg-app-surface px-3 text-xs font-medium text-app-text hover:border-app-accent"
          >
            {editingGoal ? "Done" : "Exam date & goal"}
          </button>
        </div>
      </header>

      {/* Collapsible Exam Date / Daily Goal / Study Hours settings */}
      {editingGoal && (
        <section id="goals" className={`${card} grid gap-3 p-4 sm:grid-cols-3 text-xs`}>
          <label className="space-y-1">
            <span className="block font-medium text-app-muted">{EXAM_LABELS[exam]} exam date</span>
            <input
              type="date"
              value={goal.examDates[exam] ?? ""}
              onChange={(e) =>
                updateGoal({
                  ...goal,
                  examDates: { ...goal.examDates, [exam]: e.target.value || undefined },
                })
              }
              className={`${inputBase} w-full`}
            />
          </label>
          <label className="space-y-1">
            <span className="block font-medium text-app-muted">Daily target (study units)</span>
            <input
              type="number"
              min={5}
              max={200}
              value={goal.dailyTarget}
              onChange={(e) =>
                updateGoal({
                  ...goal,
                  dailyTarget: Math.max(5, Math.min(200, Number(e.target.value) || 20)),
                })
              }
              className={`${inputBase} w-full`}
            />
          </label>
          <label className="space-y-1">
            <span className="block font-medium text-app-muted">Available hours / day</span>
            <input
              type="number"
              min={0.5}
              max={12}
              step={0.5}
              value={goal.dailyStudyHours ?? 2}
              onChange={(e) =>
                updateGoal({
                  ...goal,
                  dailyStudyHours: Math.max(0.5, Math.min(12, Number(e.target.value) || 2)),
                })
              }
              className={`${inputBase} w-full`}
            />
          </label>
        </section>
      )}

      {/* Hero: TODAY'S PERSONALISED PLAN */}
      <section className="study-hero overflow-hidden rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 max-w-2xl space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-widest text-teal-100">
              Today&apos;s personalised plan
            </div>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{todayPlan.heading}</h2>
            <p className="text-sm leading-relaxed text-teal-50">{todayPlan.reason}</p>
            <div className="text-xs font-medium text-teal-100/90 tabular-nums">{todayPlan.meta}</div>
            {timetable?.rescheduledNotice && (
              <div className="rounded-lg bg-black/20 px-3 py-1.5 text-xs text-teal-50">
                {timetable.rescheduledNotice}
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 md:flex-col md:items-end">
            <Link
              href={todayPlan.href}
              prefetch={false}
              className="inline-flex min-h-11 items-center rounded-xl bg-teal-200 px-5 text-sm font-bold text-slate-950 shadow-xs transition hover:bg-white"
            >
              {todayPlan.cta}
            </Link>
            <div className="flex flex-wrap gap-2 text-xs font-medium text-teal-50">
              <Link href="/recall/" prefetch={false} className="inline-flex min-h-8 items-center rounded-lg border border-white/30 px-3 hover:bg-white/10">
                Quick Recall
              </Link>
              <Link href="/create/" prefetch={false} className="inline-flex min-h-8 items-center rounded-lg border border-white/30 px-3 hover:bg-white/10">
                Create block
              </Link>
              {!examBlocks.length && (
                <Link href={`/exam/?id=${demoId}`} prefetch={false} className="inline-flex min-h-8 items-center rounded-lg border border-white/30 px-3 hover:bg-white/10">
                  Try demo
                </Link>
              )}
            </div>
          </div>
        </div>
        {/* Subtle goal progress bar */}
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/20">
          <div
            className="h-full rounded-full bg-teal-200 transition-all"
            style={{ width: `${Math.max(todayCount ? 4 : 0, pctOfGoal)}%` }}
          />
        </div>
      </section>

      {!keyed && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-app-amber/40 bg-app-amber-soft px-4 py-3 text-xs">
          <span>Add an AI API key (Gemini, OpenAI, Anthropic, DeepSeek…) to unlock question generation, Socratic tutoring, and Ward encounters.</span>
          <button type="button" onClick={openSettings} className={`${btn.primary} py-1.5 text-xs`}>
            Add AI key
          </button>
        </div>
      )}

      <BackupReminder records={(snap?.allAttemptsCount ?? 0) + (snap?.allReviewLogsCount ?? 0)} />

      {/* 3 Headline KPI Cards: First attempt | Retention | Due today */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Link href="/stats/" prefetch={false} className={`${card} p-4 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">First attempt</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-3xl font-bold tabular-nums">{firstAttemptPct !== null ? `${firstAttemptPct}%` : "—"}</span>
            {weeklyDeltaPct !== null && (
              <span className={`text-xs font-semibold tabular-nums ${weeklyDeltaPct >= 0 ? "text-app-good" : "text-app-bad"}`}>
                {weeklyDeltaPct >= 0 ? `↑ ${weeklyDeltaPct}%` : `↓ ${Math.abs(weeklyDeltaPct)}%`} this week
              </span>
            )}
          </div>
          <div className="mt-0.5 text-xs text-app-muted">
            {snap?.stats.totalOmitted
              ? `${snap.stats.examPct}% exam accuracy (${snap.stats.totalOmitted} omitted)`
              : "Unique first-pass accuracy"}
          </div>
        </Link>

        <Link href="/stats/" prefetch={false} className={`${card} p-4 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">Retention</div>
          <div className="mt-1 text-3xl font-bold tabular-nums">{retentionPct !== null ? `${retentionPct}%` : "—"}</div>
          <div className="mt-0.5 text-xs text-app-muted">Delayed recall (30-day mature FSRS)</div>
        </Link>

        <Link href="/review/" prefetch={false} className={`${card} p-4 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">Due today</div>
          <div className={`mt-1 text-3xl font-bold tabular-nums ${dueToday > 0 ? "text-app-accent" : ""}`}>{dueToday}</div>
          <div className="mt-0.5 text-xs text-app-muted">
            Flashcards{overdueCards > 0 ? ` · ${overdueCards} overdue` : ""}
          </div>
        </Link>
      </div>

      {/* Middle Grid: System mastery + Continue learning */}
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        {/* System mastery */}
        <section className={`${card} p-5`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">System mastery</h2>
            <Link href="/stats/" prefetch={false} className="text-xs font-semibold text-app-accent hover:underline">
              Full concept map →
            </Link>
          </div>
          {systemMastery.length === 0 ? (
            <p className="mt-4 text-sm text-app-muted">
              Complete a few questions to see your organ-system mastery breakdown here.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {systemMastery.map((s) => (
                <li key={s.key} className="text-sm">
                  <div className="mb-1 flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium text-app-text">{s.key}</span>
                    <span className="shrink-0 text-xs font-semibold tabular-nums text-app-text">
                      {s.pct}% <span className="font-normal text-app-muted">({s.total} Q)</span>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-app-bg">
                    <div className={`h-full rounded-full ${barTone(s.pct)}`} style={{ width: `${Math.max(4, s.pct)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Continue learning */}
        <section className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-app-muted">Continue learning</div>
          <Link
            href={
              primaryPdf
                ? `/pdf/?doc=${encodeURIComponent(primaryPdf.id)}&page=${primaryPdf.lastPage ?? 1}`
                : "/pdf/"
            }
            prefetch={false}
            className={`${card} block p-4 transition hover:border-app-accent`}
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="truncate text-sm text-app-text">
                {primaryPdf
                  ? `${primaryPdf.name.replace(/\.pdf$/i, "")} · Page ${primaryPdf.lastPage ?? 1}`
                  : "First Aid & Textbook Reader"}
              </strong>
              <span className="shrink-0 text-xs font-semibold text-app-accent">Open →</span>
            </div>
            <p className="mt-1 text-xs text-app-muted">
              {primaryPdf
                ? "Resume reading and testing right from your last page"
                : "Upload First Aid or study PDFs to read, highlight, and test pages"}
            </p>
          </Link>

          <Link href="/ward/" prefetch={false} className={`${card} block p-4 transition hover:border-app-accent`}>
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm text-app-text">Ward simulation</strong>
              <span className="shrink-0 text-xs font-semibold text-app-accent">Enter ward →</span>
            </div>
            <p className="mt-1 text-xs text-app-muted">
              Practise your weakest clinical decisions with live voice patients
            </p>
          </Link>

          {topMisconception && (
            <Link href="/stats/" prefetch={false} className={`${card} block border-app-amber/40 bg-app-amber-soft/30 p-4 transition hover:border-app-amber`}>
              <div className="flex items-center justify-between gap-2">
                <strong className="truncate text-sm text-app-text">Misconception watch · {topMisconception.title}</strong>
                <span className="shrink-0 text-xs font-semibold text-app-amber">Fix →</span>
              </div>
              <p className="mt-1 text-xs text-app-muted">{topMisconception.patternSummary}</p>
            </Link>
          )}
        </section>
      </div>

      {exam === "step1" && snap && (
        <StudyHome recall={snap.faRecall} blocks={examBlocks} sessions={sessions} questions={qmap} />
      )}

      {inProgress.length > 0 && (
        <section className={card}>
          <h2 className="border-b border-app-border px-5 py-3 text-base font-semibold">Continue in progress</h2>
          <ul className="divide-y divide-app-border">
            {inProgress.slice(0, 5).map((b) => {
              const s = sessions.get(b.id)!;
              const answered = Object.values(s.items).filter((i) => i.selected).length;
              const pct = Math.round((answered / Math.max(1, b.questionIds.length)) * 100);
              const isRenaming = renamingId === `progress:${b.id}`;
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    {isRenaming ? (
                      <form
                        className="flex items-center gap-1.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveBlockRename(b.id);
                        }}
                      >
                        <input
                          autoFocus
                          className={`${inputBase} min-w-0 flex-1 py-1 text-sm`}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                          aria-label="New block title"
                        />
                        <button type="submit" className={`${btn.primary} py-1 text-xs`}>
                          Save
                        </button>
                        <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setRenamingId(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <div className="truncate font-medium">{b.title}</div>
                    )}
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 w-28 overflow-hidden rounded-full bg-app-bg">
                        <div className="h-full bg-app-accent" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs text-app-muted tabular-nums">
                        {answered}/{b.questionIds.length} · {s.mode}
                      </span>
                    </div>
                  </div>
                  {!isRenaming && (
                    <button
                      type="button"
                      className={btn.ghost}
                      title="Rename block"
                      onClick={() => {
                        setRenamingId(`progress:${b.id}`);
                        setRenameDraft(b.title);
                      }}
                    >
                      Rename
                    </button>
                  )}
                  <Link href={`/exam/?id=${b.id}`} prefetch={false} className={btn.primary}>
                    Resume
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className={card}>
        <div className="flex items-center justify-between border-b border-app-border px-5 py-3">
          <h2 className="text-base font-semibold">Recent blocks</h2>
          <Link href="/library/" prefetch={false} className="text-sm font-medium text-app-accent hover:underline">
            All blocks →
          </Link>
        </div>
        {examBlocks.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-app-muted">
            No blocks yet — generate one or{" "}
            <Link href={`/exam/?id=${demoId}`} prefetch={false} className="font-medium text-app-accent underline">
              Try demo
            </Link>
            .
          </p>
        ) : (
          <ul className="divide-y divide-app-border">
            {examBlocks.slice(0, 6).map((b) => {
              const s = sessions.get(b.id);
              const sc = blockScore(b, s, qmap);
              const isRenaming = renamingId === `recent:${b.id}`;
              return (
                <li key={b.id} className="flex items-center gap-2 px-5 py-3 text-sm">
                  {isRenaming ? (
                    <form
                      className="flex min-w-0 flex-1 items-center gap-1.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveBlockRename(b.id);
                      }}
                    >
                      <input
                        autoFocus
                        className={`${inputBase} min-w-0 flex-1 py-1 text-sm`}
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setRenamingId(null);
                        }}
                        aria-label="New block title"
                      />
                      <button type="submit" className={`${btn.primary} py-1 text-xs`}>
                        Save
                      </button>
                      <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setRenamingId(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate font-medium">{b.title}</span>
                      <span className="text-xs text-app-muted tabular-nums">
                        {s?.status === "completed"
                          ? `${sc.examPct}%${sc.omitted > 0 && sc.attemptedPct !== null ? ` (${sc.attemptedPct}% att.)` : ""}`
                          : s
                            ? "in progress"
                            : "new"}
                      </span>
                      <button
                        type="button"
                        className={btn.ghost}
                        title="Rename block"
                        aria-label={`Rename ${b.title}`}
                        onClick={() => {
                          setRenamingId(`recent:${b.id}`);
                          setRenameDraft(b.title);
                        }}
                      >
                        Rename
                      </button>
                      <Link href={`/exam/?id=${b.id}`} prefetch={false} className={btn.ghost}>
                        Open
                      </Link>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
