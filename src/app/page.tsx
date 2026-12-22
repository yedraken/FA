"use client";
import {StudyHome} from "@/components/FirstAid";

import {mediaCount as countFigures} from "@/lib/db/qbankDb"
import {prefetchRecall} from '@/lib/recallPack'
import {loadStudy,planStudy} from "@/lib/planner";
import {focusHref,actions,type Topic} from "@/lib/planner";
import { BackupReminder } from "@/components/BackupReminder";
import Link from "next/link";
import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { DEMO_BLOCK_ID } from "@/lib/data/demoBlock";
import { MSRA_DEMO_BLOCK_ID, STEP2_DEMO_BLOCK_ID } from "@/lib/data/demoBlocks";
import { listPdfDocs, renameBlock } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import { blockScore, buildAttempts, summarize, type Attempt, type StatsSummary } from "@/lib/stats";
import { dueAtomicFlashcards } from "@/lib/srs/deck";
import { computeDailyProgress, DEFAULT_STUDY_GOAL, loadStudyGoal, saveStudyGoal, type StudyGoalConfig } from "@/lib/studyPlan";
import { EXAM_LABELS, examOf, type Block, type Question, type ReviewLog, type Session } from "@/lib/types";
import type { WardEncounter } from "@/lib/ward/types";

export default function Dashboard() {
  const ai = useAiSettings();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [sessions, setSessions] = useState<Map<string, Session>>(new Map());
  const [qmap, setQmap] = useState<Map<string, Question>>(new Map());
  const exam = useExam();
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [allSessions, setAllSessions] = useState<Session[]>([]);
  const [reviewLogs, setReviewLogs] = useState<ReviewLog[]>([]);
  const [wardCases, setWardCases] = useState<WardEncounter[]>([]);
  const examAttempts = attempts ? attempts.filter((a) => examOf(a.q) === exam) : [];
  const stats: StatsSummary | null = attempts ? summarize(examAttempts, allSessions) : null;
  const demoId = exam === "msra_cps" ? MSRA_DEMO_BLOCK_ID : exam === "step2ck" ? STEP2_DEMO_BLOCK_ID : DEMO_BLOCK_ID;
  const [syncVersion,bump]=useState(0);
  useEffect(()=>{const reload=()=>bump(v=>v+1);window.addEventListener("fa:refresh",reload);return ()=>window.removeEventListener("fa:refresh",reload)},[]);
  const [priority,setPriority]=useState<Topic>();
  const [recall,setRecall]=useState([0,0]);
  const [due, setDue] = useState(0);
  const [pdfCount, setPdfCount] = useState(0);
  const [mediaCount, setMediaCount] = useState(0);
  const [goal, setGoal] = useState<StudyGoalConfig>(() => ({ ...DEFAULT_STUDY_GOAL, examDates: {} }));
  const [editingGoal, setEditingGoal] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const saveBlockRename = async (id: string) => {
    const updated = await renameBlock(id, renameDraft);
    if (updated) {
      setBlocks((prev) => prev.map((b) => (b.id === id ? updated : b)));
    }
    setRenamingId(null);
  };

  useEffect(() => {
    setGoal(loadStudyGoal());
    if(location.hash==="#goals")setEditingGoal(true);
    void (async () => {
      const [study,pdfs,media] = await Promise.all([
        loadStudy(),
        listPdfDocs(),
        countFigures(),
      ]);
      const {blocks:b,sessions:s,questions:q}=study;
      const scoped=planStudy(study,exam);
      const qm = new Map(q.map((x) => [x.id, x]));
      setBlocks(b.sort((x, y) => y.createdAt - x.createdAt));
      setSessions(new Map(s.map((x) => [x.blockId, x])));
      setQmap(qm);
      setAttempts(buildAttempts(s, qm));
      setAllSessions(scoped.sessions);
      setReviewLogs(study.logs);
      setWardCases(study.ward);
      setPriority(scoped.rows.find(t=>t.tries.length||t.cases.length||t.due.length));
      const ids=new Set(b.filter(x=>x.fa).flatMap(x=>x.questionIds));
      const reviews=study.logs.filter(l=>ids.has(l.questionId));
      setRecall([reviews.filter(l=>l.rating>=3).length,reviews.length]);
      setDue(dueAtomicFlashcards(scoped.cards).length);
      setPdfCount(pdfs.length);
      setMediaCount(media);
      prefetchRecall(scoped,exam);
    })();
  }, [exam,syncVersion]);

  const updateGoal = (next: StudyGoalConfig) => {
    setGoal(next);
    saveStudyGoal(next);
  };

  const keyed = hasKey(ai);
  const examBlocks = blocks.filter((b) => examOf(b) === exam);
  const inProgress = examBlocks.filter((b) => sessions.get(b.id)?.status === "in_progress");
  const daily = computeDailyProgress(examAttempts, goal.dailyTarget, goal.examDates[exam], undefined, {
    reviewLogs,
    wardEncounters: wardCases,
    faBlocks: examBlocks.filter((b) => !!b.fa),
  });
  const weakSystems = (stats?.bySystem ?? []).filter((b) => b.total >= 2 && b.pct<80).slice(0, 3);

  // Context-aware primary next action for today's study session
  const smartAction = inProgress.length > 0
    ? {
        href: `/exam/?id=${encodeURIComponent(inProgress[0].id)}`,
        label: `Resume "${inProgress[0].title.slice(0, 28)}${inProgress[0].title.length > 28 ? "…" : ""}"`,
        hint: "Pick up right where you left off",
      }
    : priority && priority.exam===exam && priority.action!=="maintain" ? {href:focusHref(priority),label:"Start Today's Plan →",hint:actions[priority.action]+" · "+priority.title} : due >= 5
      ? {
          href: "/review/",
          label: `Review ${due} Due FSRS Cards`,
          hint: "Lock in missed concepts before adding new blocks",
        }
      : examBlocks.length > 0
        ? {
            href: "/blocks/",
            label: `Start Today's ${goal.dailyTarget}Q Mixed Block`,
            hint: "Random Timed or Tutor drill from your QBank",
          }
        : {
            href: "/create/",
            label: `Create Your First ${EXAM_LABELS[exam]} Block`,
            hint: "Synthesize from your PDFs, notes, or blueprint",
          };

  const setupSteps = [
    {
      done: keyed,
      label: "Add an AI key (Gemini, OpenAI, Claude, DeepSeek, OpenRouter…)",
      action: keyed ? null : (
        <button type="button" className="inline-flex min-h-6 items-center font-medium text-app-accent hover:underline" onClick={openSettings}>
          Add key
        </button>
      ),
    },
    {
      done: pdfCount > 0 || mediaCount > 0,
      label: "Add a PDF or build your Media Reservoir",
      action: (
        <span className="flex gap-2">
          <Link className="inline-flex min-h-6 items-center font-medium text-app-accent hover:underline" href="/pdf/" prefetch={false}>
            PDFs
          </Link>
          <Link className="inline-flex min-h-6 items-center font-medium text-app-accent hover:underline" href="/media/" prefetch={false}>
            Media
          </Link>
        </span>
      ),
    },
    {
      done: blocks.some((b) => b.kind === "generated"),
      label: "Generate your first practice block",
      action: (
        <Link className="inline-flex min-h-6 items-center font-medium text-app-accent hover:underline" href="/create/" prefetch={false}>
          Create
        </Link>
      ),
    },
    {
      done: due === 0 && (stats?.totalAnswered ?? 0) > 0,
      label: "Review missed questions with FSRS",
      action: (
        <Link className="inline-flex min-h-6 items-center font-medium text-app-accent hover:underline" href="/review/" prefetch={false}>
          Review
        </Link>
      ),
    },
  ];
  const setupDoneCount = setupSteps.filter((s) => s.done).length;

  return (
    <div className="space-y-6">
      <section className="study-hero overflow-hidden rounded-2xl">
        <div className="grid grid-cols-1 gap-5 p-4 sm:p-5 md:grid-cols-[1.4fr_1fr] md:p-6">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-app-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-app-accent">
                {EXAM_LABELS[exam]}
              </span>
              {daily.daysUntilExam !== null && (
                <span className="rounded-full border border-app-border bg-app-bg px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-app-text">
                  {daily.daysUntilExam > 0
                    ? `${daily.daysUntilExam}d until exam`
                    : daily.daysUntilExam === 0
                      ? "Exam day!"
                      : `${Math.abs(daily.daysUntilExam)}d past target`}
                </span>
              )}
              {daily.streakDays > 0 && (
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-100">
                  {daily.streakDays}-day streak
                </span>
              )}
            </div>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{daily.pctOfGoal>=100?"Daily target reached":inProgress.length?"Pick up where you left off":priority?"Today’s practice":"Start your first session"}</h1>
            <p className="break-words text-sm text-teal-50">{smartAction.hint}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link className="inline-flex min-h-11 max-w-full items-center rounded-xl bg-teal-200 px-4 text-sm font-bold text-slate-950" href={smartAction.href}><span className="truncate">{smartAction.label}</span></Link>
              <Link className="inline-flex min-h-11 items-center rounded-xl border border-white/40 px-4 text-sm font-semibold" href="/recall/">Quick Recall · Start now</Link>
              <Link className="inline-flex min-h-11 items-center rounded-xl border border-white/40 px-4 text-sm font-semibold" href="/ward/">3-min Ward</Link>
            </div>
            <div className="flex flex-wrap gap-4 text-sm font-medium text-teal-50">
             <Link href="/create/">Create block</Link><Link href="/blocks/">Blocks</Link><Link href="/quick/">Timed session</Link><Link href="/stats/">Stats ↗</Link>
             {!examBlocks.length&&<Link href={`/exam/?id=${demoId}`}>Try demo</Link>}
            </div>
          </div>
          {/* Today's Pace & Target Box */}
          <div className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-app-border bg-app-surface p-4 text-app-text">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span id="goals" className="scroll-mt-24 text-xs font-semibold uppercase tracking-wider text-app-muted">Today&apos;s Study Goal</span>
                <button
                  type="button"
                  onClick={() => setEditingGoal((v) => !v)}
                  className="inline-flex min-h-6 items-center text-xs font-medium text-app-accent hover:underline"
                >
                  {editingGoal ? "Done" : "Set date / goal"}
                </button>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-2xl font-bold tabular-nums">
                  {daily.todayCount} <span className="text-sm font-normal text-app-muted">/ {daily.dailyTarget} units</span>
                </span>
                <span className={`text-xs font-semibold tabular-nums ${daily.pctOfGoal >= 100 ? "text-app-good" : "text-app-muted"}`}>
                  {daily.pctOfGoal}%
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-app-border">
                <div
                  className={`h-full transition-all ${daily.pctOfGoal >= 100 ? "bg-app-good" : "bg-app-accent"}`}
                  style={{ width: `${Math.max(daily.todayCount ? 4 : 0, daily.pctOfGoal)}%` }}
                />
              </div>
              <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums text-app-muted">
                <span>{daily.todayQuestions} Qs</span>
                <span>· {daily.todayReviews} cards</span>
                <span>· {daily.todayWardCases} ward</span>
                {daily.todayFaPages > 0 && <span>· {daily.todayFaPages} FA pp</span>}
              </div>

              {editingGoal && (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-app-border bg-app-surface p-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="block font-medium text-app-muted">{EXAM_LABELS[exam]} date</span>
                    <input
                      type="date"
                      value={goal.examDates[exam] ?? ""}
                      onChange={(e) =>
                        updateGoal({
                          ...goal,
                          examDates: { ...goal.examDates, [exam]: e.target.value || undefined },
                        })
                      }
                      className="w-full rounded border border-app-border bg-app-bg px-2 py-1 text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-app-muted">Daily target (units)</span>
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
                      className="w-full rounded border border-app-border bg-app-bg px-2 py-1 text-xs"
                    />
                  </label>
                </div>
              )}
            </div>

            {weakSystems.length > 0 ? (
              <div className="space-y-1.5 border-t border-app-border/70 pt-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-app-muted">Focus areas</span>
                  <Link href="/stats/" prefetch={false} className="text-app-accent hover:underline">
                    Drill weaknesses →
                  </Link>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {weakSystems.map((w) => (
                    <span
                      key={w.key}
                      className="rounded-full border border-app-bad/30 bg-app-bad-soft px-2 py-0.5 text-[11px] font-medium text-app-bad"
                    >
                      {w.key} · {w.pct}%
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              setupDoneCount < setupSteps.length && (
                <div className="border-t border-app-border/70 pt-2.5">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-app-muted">
                    <span>Quick Start</span>
                    <span className="tabular-nums">{setupDoneCount}/{setupSteps.length}</span>
                  </div>
                  <ol className="space-y-1.5 text-xs">
                    {setupSteps.map((s, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <span
                          className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
                            s.done ? "bg-app-good text-white" : "border border-app-border bg-app-surface text-app-muted"
                          }`}
                        >
                          {s.done ? "✓" : i + 1}
                        </span>
                        <span className={`min-w-0 flex-1 truncate ${s.done ? "text-app-muted line-through" : "text-app-text"}`}>{s.label}</span>
                        <span className="shrink-0">{s.action}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )
            )}
          </div>
        </div>
      </section>

      <BackupReminder records={(attempts?.length ?? 0) + reviewLogs.length} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Link href="/stats/" prefetch={false} className={`${card} px-4 py-3.5 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">Questions answered</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{stats?.totalAnswered ?? 0}</div>
        </Link>
        <Link href="/stats/" prefetch={false} className={`${card} px-4 py-3.5 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">Overall correct</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{stats?.totalAnswered ? `${stats.pct}%` : "—"}</div>
        </Link>
        <Link href="/review/" prefetch={false} className={`${card} px-4 py-3.5 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">Review cards due</div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${due ? "text-app-bad" : ""}`}>{due}</div>
        </Link>
        <Link href="/pdf/" prefetch={false} className={`${card} px-4 py-3.5 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">Library &amp; Media</div>
          <div className="mt-1 truncate text-lg font-semibold tabular-nums">
            {pdfCount} PDF{pdfCount === 1 ? "" : "s"} · {mediaCount} fig{mediaCount === 1 ? "" : "s"}
          </div>
        </Link>
      </div>

      {exam === "step1" && <StudyHome recall={recall} blocks={examBlocks} sessions={sessions} questions={qmap} />}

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
          <p className="px-5 py-8 text-center text-sm text-app-muted">No blocks yet — generate one or try the demo block above.</p>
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
                      <span className="text-xs text-app-muted">
                        {s?.status === "completed" ? `${Math.round((sc.correct / Math.max(1, b.questionIds.length)) * 100)}%` : s ? "in progress" : "new"}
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
