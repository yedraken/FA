"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { btn, card, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { similar } from "@/lib/ai/service";
import { TASK_LABEL } from "@/lib/data/step2Blueprint";
import { getOne, getQuestions, putOne, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { blockSections, sectionRange } from "@/lib/examSections";
import { estimateMsraScore } from "@/lib/data/msraBlueprint";
import { archiveAndRestartSession, listBlockAttempts } from "@/lib/sessionHistory";
import { effectiveCorrectKey, EXAM_LABELS, IMPORT_SOURCE_LABELS, isImported, type Block, type ItemState, type Question, type Session } from "@/lib/types";
import { uid } from "@/lib/util/id";

interface Row {
  key: string;
  total: number;
  correct: number;
  pct: number;
}

function rows(qs: Question[], items: Record<string, ItemState>, keyFn: (q: Question) => string | undefined): Row[] {
  const m = new Map<string, { total: number; correct: number }>();
  for (const q of qs) {
    const k = keyFn(q);
    if (!k) continue;
    const r = m.get(k) ?? { total: 0, correct: 0 };
    r.total++;
    const st = items[q.id];
    if (st?.selected && st.selected === effectiveCorrectKey(q, st)) r.correct++;
    m.set(k, r);
  }
  return [...m.entries()]
    .map(([key, r]) => ({ key, ...r, pct: Math.round((r.correct / r.total) * 100) }))
    .sort((a, b) => a.pct - b.pct || b.total - a.total);
}

function barColor(p: number, target: number) {
  if (p >= target + 5) return "bg-app-good";
  if (p >= target - 5) return "bg-app-amber";
  return "bg-app-bad";
}

function Bars({ title, data, target, note }: { title: string; data: Row[]; target: number; note?: string }) {
  if (!data.length) return null;
  return (
    <section className={`${card} p-5`}>
      <h2 className="text-base font-semibold">{title}</h2>
      {note && <p className="mb-2 text-xs text-app-muted">{note}</p>}
      <ul className="mt-3 space-y-2.5">
        {data.map((r) => (
          <li key={r.key} className="text-sm">
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="truncate">{r.key}</span>
              <span className="shrink-0 tabular-nums text-app-muted">
                <strong className="text-app-text">{r.pct}%</strong> · {r.correct}/{r.total}
              </span>
            </div>
            <div className="relative h-2 overflow-hidden rounded-full bg-app-bg" role="img" aria-label={`${r.key}: ${r.pct}% correct`}>
              <div className={`h-full ${barColor(r.pct, target)}`} style={{ width: `${Math.max(2, r.pct)}%` }} />
              <div className="absolute inset-y-0 w-px bg-app-text/60" style={{ left: `${target}%` }} aria-hidden />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function fmt(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}h ${m}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}

const TARGET_KEY = "fa-qbank:report-target";

function Report() {
  const search = useSearchParams();
  const id = search?.get("id") ?? "";
  const router = useRouter();
  const [block, setBlock] = useState<Block | null>(null);
  const [qs, setQs] = useState<Question[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string>("latest");
  const [err, setErr] = useState<string | null>(null);
  const [target, setTarget] = useState(65);
  const [include, setInclude] = useState({ missed: true, flagged: true, omitted: true });
  const [cap, setCap] = useState(20);
  const [rem, setRem] = useState<{ busy: boolean; done: number; total: number; error?: string; blockId?: string; failed?: number }>({ busy: false, done: 0, total: 0 });

  useEffect(() => {
    try {
      const t = Number(localStorage.getItem(TARGET_KEY));
      if (t >= 30 && t <= 95) setTarget(t);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const b = await getOne("blocks", id);
        if (!b) throw new Error("Block not found.");
        const s = await getOne("sessions", id);
        setBlock(b);
        setQs(await getQuestions(b.questionIds));
        setSession(s ?? null);
      } catch (e) {
        setErr((e as Error).message);
      }
    })();
  }, [id]);

  const qmap = useMemo(() => new Map(qs.map((q) => [q.id, q])), [qs]);
  const allAttempts = useMemo(() => (block && session ? listBlockAttempts(block, session, qmap) : []), [block, session, qmap]);
  const completedAttempts = useMemo(() => allAttempts.filter((a) => a.status === "completed"), [allAttempts]);
  const activeAttempt = useMemo(() => {
    if (!completedAttempts.length) return null;
    if (selectedAttemptId === "latest") return completedAttempts[completedAttempts.length - 1];
    return completedAttempts.find((a) => a.id === selectedAttemptId) ?? completedAttempts[completedAttempts.length - 1];
  }, [completedAttempts, selectedAttemptId]);

  const data = useMemo(() => {
    if (!block || !activeAttempt) return null;
    const items = activeAttempt.items;
    const step2 = (block.exam ?? "step1") === "step2ck";
    const answered = qs.filter((q) => !!items[q.id]?.selected).length;
    const correct = qs.filter((q) => {
      const st = items[q.id];
      return !!st?.selected && st.selected === effectiveCorrectKey(q, st);
    }).length;
    const omitted = qs.length - answered;
    const keyChangedCount = qs.filter((q) => {
      const st = items[q.id];
      return !!st?.keySnapshot && st.keySnapshot !== q.correctChoiceId;
    }).length;
    const time = Math.round(qs.reduce((t, q) => t + (items[q.id]?.timeSpentMs ?? 0), 0) / 1000);
    const sections = blockSections(block);
    const bySection: Row[] = sections.map((sec, k) => {
      const [a, b] = sectionRange(sections, k);
      const part = qs.slice(a, b);
      const c = part.filter((q) => {
        const st = items[q.id];
        return !!st?.selected && st.selected === effectiveCorrectKey(q, st);
      }).length;
      return { key: sections.length > 1 ? `${sec.title} (${part.length} Q)` : "Block", total: part.length, correct: c, pct: part.length ? Math.round((c / part.length) * 100) : 0 };
    });
    const mixed = new Set(qs.map((q) => (isImported(q) ? "i" : "g"))).size > 1;
    return {
      step2,
      answered,
      correct,
      omitted,
      keyChangedCount,
      time,
      pct: qs.length ? Math.round((correct / qs.length) * 100) : 0,
      attemptedPct: answered ? Math.round((correct / answered) * 100) : null,
      bySection,
      bySystem: rows(qs, items, (q) => q.system),
      byTask: step2 ? rows(qs, items, (q) => (q.physicianTask ? TASK_LABEL[q.physicianTask] : undefined)) : [],
      byDiscipline: step2 ? rows(qs, items, (q) => q.discipline) : [],
      byDiscipline1: !step2 ? rows(qs, items, (q) => q.yieldTag) : [],
      byOrigin: mixed ? rows(qs, items, (q) => (isImported(q) ? `Imported · ${IMPORT_SOURCE_LABELS[q.importInfo?.source ?? "other"]}` : "AI-generated")) : [],
      untagged: qs.filter((q) => isImported(q) && q.system === "Multisystem" && !q.sourceFact.fact).length,
      missed: qs.filter((q) => {
        const st = items[q.id];
        return st?.selected && st.selected !== effectiveCorrectKey(q, st);
      }),
      flagged: qs.filter((q) => items[q.id]?.flagged),
      omittedQs: qs.filter((q) => !items[q.id]?.selected),
    };
  }, [block, activeAttempt, qs]);

  const remediationPool = useMemo(() => {
    if (!data) return [];
    const seen = new Set<string>();
    const out: Question[] = [];
    const add = (list: Question[]) => list.forEach((q) => !seen.has(q.id) && (seen.add(q.id), out.push(q)));
    if (include.missed) add(data.missed);
    if (include.omitted) add(data.omittedQs);
    if (include.flagged) add(data.flagged);
    return out.filter((q) => q.format !== "abstract");
  }, [data, include]);

  const retakeBlock = async () => {
    if (!block) return;
    const next = archiveAndRestartSession(block, session ?? undefined, qmap);
    await putOne("sessions", next);
    router.push(`/exam/?id=${encodeURIComponent(block.id)}`);
  };

  const remediate = async () => {
    if (!block || !activeAttempt) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    const itemsMap = activeAttempt.items;
    const pool = remediationPool.slice(0, cap);
    setRem({ busy: true, done: 0, total: pool.length });
    if (block.exam === "msra_cps") {
      try {
        const { drillMissedQuestions } = await import("@/lib/ai/drillMistakes");
        const { block: nb } = await drillMissedQuestions(
          pool.map((q) => {
            const st = itemsMap[q.id];
            return { q, missedChoiceId: st?.selected !== effectiveCorrectKey(q, st) ? st?.selected : undefined };
          }),
          { count: pool.length, title: `Remediation: ${block.title}` },
        );
        setRem({ busy: false, done: pool.length, total: pool.length, blockId: nb.id, failed: 0 });
      } catch (e) {
        setRem({ busy: false, done: 0, total: pool.length, error: (e as Error).message });
      }
      return;
    }
    const made: Question[] = [];
    const newId = uid("blk");
    let failed = 0;
    for (let i = 0; i < pool.length; i++) {
      const q = pool[i];
      try {
        const st = itemsMap[q.id];
        const { items } = await similar(q, { missedChoiceId: st?.selected !== effectiveCorrectKey(q, st) ? st?.selected : undefined, llmReview: true, count: 1 });
        made.push(...items.flatMap((w) => w.questions.map((x) => ({ ...x, blockId: newId }))));
        if (!items.length) failed++;
      } catch (e) {
        failed++;
        if (i === 0 && pool.length > 1 && /401|403|key/i.test((e as Error).message)) {
          setRem({ busy: false, done: 0, total: pool.length, error: (e as Error).message });
          return;
        }
      }
      setRem((r) => ({ ...r, done: i + 1 }));
    }
    if (!made.length) {
      setRem({ busy: false, done: pool.length, total: pool.length, error: "No questions could be generated — check your AI settings." });
      return;
    }
    const nb: Block = {
      id: newId,
      title: `Remediation: ${block.title}`,
      createdAt: Date.now(),
      questionIds: made.map((q) => q.id),
      settings: { ...block.settings, count: made.length, mode: "tutor", exam: block.exam },
      kind: "remediation",
      exam: block.exam,
    };
    await saveBlockWithQuestions(nb, made);
    setRem({ busy: false, done: pool.length, total: pool.length, blockId: newId, failed });
  };

  if (err) return <p className="p-6 text-app-bad">{err}</p>;
  if (!block) return <p className="p-6 text-app-muted">Loading report…</p>;
  if (!session || !activeAttempt || !data)
    return (
      <div className={`${card} mx-auto mt-8 max-w-xl p-6 text-center`}>
        <p className="font-semibold">This exam isn&apos;t finished yet.</p>
        <p className="mt-1 text-sm text-app-muted">The score report appears after you end the last block.</p>
        <Link href={`/exam/?id=${encodeURIComponent(block.id)}`} prefetch={false} className={`${btn.primary} mt-4`}>
          {session ? "Resume" : "Start"}
        </Link>
      </div>
    );

  const gaugeDelta = data.pct - target;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {block.focus && <Link className={btn.primary} href={"/focus/?after="+encodeURIComponent(block.id)}>Continue your study plan →</Link>}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-app-muted">
            Score report · {EXAM_LABELS[block.exam ?? "step1"]} · {block.format === "self_assessment" ? "Self-assessment" : "Block"}
            {completedAttempts.length > 1 ? ` · Attempt #${activeAttempt.attemptNumber}` : ""}
          </p>
          <h1 className="text-2xl font-bold">{block.title}</h1>
          <p className="text-sm text-app-muted">
            Completed {activeAttempt.completedAt ? new Date(activeAttempt.completedAt).toLocaleString() : ""} · {qs.length} questions · time used {fmt(data.time)}
            {activeAttempt.isCurrent && session.breakSecondsUsed ? ` · breaks ${fmt(session.breakSecondsUsed)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btn.secondary} onClick={() => router.push(`/exam/?id=${encodeURIComponent(block.id)}`)}>
            Review questions
          </button>
          <button className={btn.secondary} onClick={() => void retakeBlock()}>
            Retake (keep history)
          </button>
          <Link href="/stats/" prefetch={false} className={btn.secondary}>
            All stats
          </Link>
        </div>
      </header>

      {completedAttempts.length > 1 && (
        <section className={`${card} p-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Attempt history &amp; comparison ({completedAttempts.length} completed)</h2>
            <span className="text-xs text-app-muted">All prior attempts are preserved with their original answer keys.</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {completedAttempts.map((att) => {
              const selected = att.id === activeAttempt.id;
              return (
                <button
                  key={att.id}
                  type="button"
                  onClick={() => setSelectedAttemptId(att.id)}
                  className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                    selected ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-border bg-app-bg text-app-text hover:border-app-accent/50"
                  }`}
                >
                  <div className="font-semibold">
                    Attempt #{att.attemptNumber} · {att.score.examPct}%
                    {att.deltaExamPct !== null && (
                      <span className={`ml-1.5 ${att.deltaExamPct >= 0 ? "text-app-good" : "text-app-bad"}`}>
                        {att.deltaExamPct >= 0 ? `↑ +${att.deltaExamPct}%` : `↓ ${att.deltaExamPct}%`}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] opacity-80">
                    {att.score.correct}/{att.score.total} exam
                    {att.score.omitted > 0 && att.score.attemptedPct !== null ? ` · ${att.score.attemptedPct}% attempted` : ""}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className={`${card} grid gap-6 p-5 md:grid-cols-[1fr_1.3fr]`}>
        <div className="text-center">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">Exam accuracy</div>
          <div className="text-6xl font-bold tabular-nums">{data.pct}%</div>
          <div className="mt-1 text-sm text-app-muted">
            {data.correct}/{qs.length} correct · {data.omitted} omitted (scored as incorrect)
          </div>
          <div className="mt-3 inline-flex items-center gap-2 rounded-lg border border-app-border bg-app-bg px-3 py-1.5 text-xs">
            <span className="text-app-muted">Attempted accuracy:</span>
            <strong className="tabular-nums text-app-text">
              {data.attemptedPct !== null ? `${data.attemptedPct}%` : "—"} ({data.correct}/{data.answered} answered)
            </strong>
          </div>
          {data.keyChangedCount > 0 && (
            <p className="mt-2 text-xs text-app-amber">
              {data.keyChangedCount} question(s) were edited or regenerated after this attempt; historical score uses the original answer key.
            </p>
          )}
          {block.exam === "msra_cps" && (() => {
            const msra = estimateMsraScore(data.pct);
            const toneCls =
              msra.tone === "good"
                ? "border-app-good/40 bg-app-good/10 text-app-good"
                : msra.tone === "accent"
                  ? "border-app-accent/40 bg-app-accent-soft text-app-accent"
                  : msra.tone === "amber"
                    ? "border-app-amber/40 bg-app-amber/10 text-app-amber"
                    : "border-app-bad/40 bg-app-bad/10 text-app-bad";
            return (
              <div className={`mt-4 rounded-xl border p-3 text-left ${toneCls}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide">MSRA CPS Scaled Estimate</span>
                  <span className="rounded-full bg-app-surface/80 px-2 py-0.5 text-[11px] font-bold">{msra.bandLabel}</span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-3xl font-bold tabular-nums">{msra.scaledScore}</span>
                  <span className="text-[11px] opacity-80">Cohort mean 250 · SD 40 · Band 1 ≤ 185</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-app-text/90">{msra.summary}</p>
              </div>
            );
          })()}
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-sm">
            <span className="font-semibold">Readiness (rough estimate)</span>
            <label className="flex items-center gap-1.5 text-xs text-app-muted">
              Your target %
              <input
                type="number"
                min={30}
                max={95}
                value={target}
                onChange={(e) => {
                  const v = Math.max(30, Math.min(95, Number(e.target.value) || 65));
                  setTarget(v);
                  try {
                    localStorage.setItem(TARGET_KEY, String(v));
                  } catch {
                    /* ignore */
                  }
                }}
                className={`${inputBase} w-16 px-2 py-1`}
              />
            </label>
          </div>
          <div className="relative mt-3 h-4 rounded-full bg-gradient-to-r from-app-bad via-app-amber to-app-good" role="img" aria-label={`${data.pct}% correct against a ${target}% target`}>
            <div className="absolute -top-1 h-6 w-1 rounded bg-app-text" style={{ left: `calc(${data.pct}% - 2px)` }} />
            <div className="absolute -bottom-5 text-[10px] text-app-muted" style={{ left: `calc(${target}% - 14px)` }}>
              ▲ target
            </div>
          </div>
          <p className="mt-7 text-sm">
            {gaugeDelta >= 5 ? "Comfortably above your target." : gaugeDelta >= -5 ? "Around your target — borderline zone." : "Below your target."}{" "}
            <span className="text-app-muted">
              ({gaugeDelta >= 0 ? "+" : ""}
              {gaugeDelta} points)
            </span>
          </p>
          <p className="mt-2 text-xs text-app-muted">
            This is percent correct compared with a target you choose — not a score conversion. NBME doesn&apos;t publish how percent correct maps to its score scale, and
            imported or AI-written questions differ in difficulty from the real forms. Use the official NBME score report for your actual estimate; use this page to see
            where you lost points.
          </p>
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-2">
        {data.bySection.length > 1 && <Bars title="By block" data={data.bySection} target={target} />}
        <Bars title="By organ system" data={data.bySystem} target={target} note={data.untagged ? `${data.untagged} imported question(s) aren't tagged yet (shown as Multisystem).` : undefined} />
        {data.step2 && <Bars title="By physician task" data={data.byTask} target={target} />}
        {data.step2 && <Bars title="By discipline" data={data.byDiscipline} target={target} />}
        {!data.step2 && <Bars title="By discipline (yield tag)" data={data.byDiscipline1} target={target} />}
        <Bars title="Imported vs AI-generated" data={data.byOrigin} target={target} />
      </div>

      <section className={`${card} p-5`}>
        <h2 className="text-base font-semibold">Remediate: sister questions for what you missed</h2>
        <p className="mt-1 text-sm text-app-muted">
          Writes one new question per item below — same concept, new patient and new distractors (aimed at the trap you fell for) — into a tutor-mode block.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={include.missed} onChange={(e) => setInclude({ ...include, missed: e.target.checked })} /> Missed ({data.missed.length})
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={include.omitted} onChange={(e) => setInclude({ ...include, omitted: e.target.checked })} /> Omitted ({data.omittedQs.length})
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={include.flagged} onChange={(e) => setInclude({ ...include, flagged: e.target.checked })} /> Flagged ({data.flagged.length})
          </label>
          <label className="flex items-center gap-1.5">
            Max
            <input type="number" min={1} max={60} value={cap} onChange={(e) => setCap(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} className={`${inputBase} w-16 px-2 py-1`} />
          </label>
          <button className={btn.primary} disabled={rem.busy || !remediationPool.length} onClick={() => void remediate()}>
            {rem.busy ? `Writing ${rem.done}/${rem.total}…` : `Generate ${Math.min(cap, remediationPool.length)} sister question(s)`}
          </button>
        </div>
        {rem.error && <p className="mt-2 text-sm text-app-bad">{rem.error}</p>}
        {rem.blockId && (
          <p className="mt-3 text-sm">
            Remediation block ready{rem.failed ? ` (${rem.failed} item(s) failed)` : ""}.{" "}
            <Link href={`/exam/?id=${encodeURIComponent(rem.blockId)}`} prefetch={false} className="font-semibold text-app-accent underline">
              Start it →
            </Link>
          </p>
        )}
      </section>

      {data.missed.length + data.omittedQs.length > 0 && (
        <section className={`${card} p-5`}>
          <h2 className="mb-2 text-base font-semibold">Missed and omitted</h2>
          <ul className="divide-y divide-app-border text-sm">
            {qs.map((q, i) => {
              const st = session.items[q.id];
              if (st?.selected === q.correctChoiceId) return null;
              return (
                <li key={q.id} className="flex flex-wrap items-center gap-2 sm:gap-3 py-2">
                  <span className="w-10 shrink-0 tabular-nums text-app-muted">#{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">
                    {q.sourceFact.fact || q.sourceFact.title} <span className="text-app-muted">· {q.system}</span>
                  </span>
                  {st?.missReason && (
                    <span className="shrink-0 rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-app-bad">
                      {st.missReason === "second_guessed"
                        ? "Second-guessed"
                        : st.missReason === "trap"
                          ? "2nd-order trap"
                          : st.missReason === "misread"
                            ? "Misread"
                            : "Knowledge gap"}
                    </span>
                  )}
                  <span className="shrink-0 text-xs text-app-muted">{st?.selected ? `You: ${st.selected} · Key: ${q.correctChoiceId}` : "Omitted"}</span>
                  <Link href={`/exam/?id=${encodeURIComponent(block.id)}&q=${encodeURIComponent(q.id)}`} prefetch={false} className="shrink-0 text-app-accent underline">
                    Review
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function ReportPage() {
  return (
    <Suspense fallback={<p className="p-6 text-app-muted">Loading report…</p>}>
      <Report />
    </Suspense>
  );
}
