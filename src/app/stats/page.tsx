"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { btn, card } from "@/components/ui/buttons";
import { drillMissedQuestions } from "@/lib/ai/drillMistakes";
import { summarize, summarizeSrs, weakness, type Bucket, type StatsSummary } from "@/lib/stats";
import {loadStudy,planStudy,type Study} from "@/lib/planner";
import {Dashboard} from "@/components/Plan";
import {setExam as switchExam, useExam } from "@/lib/exam";
import { EXAM_LABELS, type Exam } from "@/lib/types";
import { BlindSpotPanel } from "@/components/ward/BlindSpotPanel";
import { IntelligencePanels } from "@/components/learning/IntelligencePanels";
import { summarizeWardStats } from "@/lib/ward/scoring";
import { MODIFIER_LABEL } from "@/lib/ward/types";
import { examOf, type Block } from "@/lib/types";

function pctColor(p: number) {
  if (p >= 75) return "bg-app-good";
  if (p >= 55) return "bg-app-amber";
  return "bg-app-bad";
}

function BucketBars({ title, rows, empty }: { title: string; rows: Bucket[]; empty?: string }) {
  return (
    <section className={`${card} p-5`}>
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-app-muted">{empty ?? "No answers yet."}</p>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r) => (
            <li key={r.key} className="text-sm">
              <div className="mb-1 flex items-baseline justify-between gap-3">
                <span className="truncate">{r.key}</span>
                <span className="shrink-0 tabular-nums text-app-muted">
                  <strong className="text-app-text">{r.pct}%</strong> · {r.correct}/{r.total} · {r.avgTimeSec}s
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-app-bg" role="img" aria-label={`${r.key}: ${r.pct}% correct`}>
                <div className={`h-full ${pctColor(r.pct)}`} style={{ width: `${Math.max(2, r.pct)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Trend({ daily }: { daily: StatsSummary["daily"] }) {
  if (daily.length < 2) return <p className="text-sm text-app-muted">Answer questions on at least two days to see a trend.</p>;
  const W = 640;
  const H = 140;
  const pad = 24;
  const maxN = Math.max(...daily.map((d) => d.total));
  const x = (i: number) => pad + (i * (W - pad * 2)) / (daily.length - 1);
  const y = (p: number) => H - pad - (p / 100) * (H - pad * 2);
  const path = daily.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.pct).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Daily accuracy trend">
      {[0, 50, 100].map((g) => (
        <g key={g}>
          <line x1={pad} x2={W - pad} y1={y(g)} y2={y(g)} stroke="var(--app-border)" />
          <text x={2} y={y(g) + 4} fontSize="10" fill="var(--app-muted)">
            {g}%
          </text>
        </g>
      ))}
      {daily.map((d, i) => (
        <rect key={d.day} x={x(i) - 5} width={10} y={H - pad - (d.total / maxN) * 30} height={(d.total / maxN) * 30} fill="var(--app-accent-soft)" />
      ))}
      <path d={path} fill="none" stroke="var(--app-accent)" strokeWidth={2} />
      {daily.map((d, i) => (
        <circle key={d.day} cx={x(i)} cy={y(d.pct)} r={3} fill="var(--app-accent)">
          <title>{`${d.day}: ${d.pct}% of ${d.total}`}</title>
        </circle>
      ))}
      <text x={pad} y={H - 6} fontSize="10" fill="var(--app-muted)">
        {daily[0].day}
      </text>
      <text x={W - pad} y={H - 6} fontSize="10" fill="var(--app-muted)" textAnchor="end">
        {daily[daily.length - 1].day}
      </text>
    </svg>
  );
}

export default function StatsPage() {
  const router = useRouter();
  const globalExam = useExam();
  const [exam, setExam] = useState<Exam | "all">(globalExam);
  const [raw, setRaw] = useState<Awaited<ReturnType<typeof loadStudy>>>();
  const [failed,setFailed]=useState(false)
  const data=useMemo(()=>raw?planStudy(raw,exam):null,[raw,exam])
  const srs=useMemo(()=>data?summarizeSrs(data.cards,data.logs):null,[data])
  const [drillBusy, setDrillBusy] = useState<string | null>(null);
  const [drillErr, setDrillErr] = useState<string | null>(null);
  useEffect(() => setExam(globalExam), [globalExam]);

  useEffect(()=>{void loadStudy().then(setRaw).catch(()=>setFailed(true))},[])
  const scopedAttempts=useMemo(()=>data?.attempts??[],[data])
  const scopedBlocks: Block[] = useMemo(
    () => (raw?.blocks ?? []).filter((b) => exam === "all" || examOf(b) === exam),
    [raw, exam],
  );
  const stats: StatsSummary | null = useMemo(() => {
    if (!data) return null;
    return summarize(scopedAttempts, data.sessions, 30, scopedBlocks);
  }, [data, scopedAttempts, scopedBlocks]);

  const missedAttempts = useMemo(
    () => [...scopedAttempts].filter((a) => !a.correct).sort((a, b) => b.at - a.at),
    [scopedAttempts],
  );

  const runQuickMistakeDrill = async () => {
    if (!missedAttempts.length || drillBusy) return;
    setDrillErr(null);
    setDrillBusy("Generating fresh drill variants from your missed concepts…");
    try {
      const { block } = await drillMissedQuestions(
        missedAttempts.map((a) => ({ q: a.q, missedChoiceId: a.selected })),
        {
          count: Math.min(5, missedAttempts.length),
          title: `${exam === "all" ? "Weakness" : EXAM_LABELS[exam]} Mistake Drill`,
          onStatus: setDrillBusy,
        },
      );
      router.push(`/exam/?id=${encodeURIComponent(block.id)}`);
    } catch (e) {
      setDrillErr((e as Error).message);
    } finally {
      setDrillBusy(null);
    }
  };

  const weakSystems = useMemo(() => (stats ? stats.bySystem.filter((b) => b.total >= 2).slice(0, 3) : []), [stats]);
  const examPicker = (
    <select className="rounded-lg border border-app-border bg-app-surface px-2 py-1.5 text-sm" value={exam} onChange={(e) => setExam(e.target.value as Exam | "all")} aria-label="Exam">
      <option value="step1">{EXAM_LABELS.step1}</option>
      <option value="step2ck">{EXAM_LABELS.step2ck}</option>
      <option value="msra_cps">{EXAM_LABELS.msra_cps}</option>
      <option value="all">All exams</option>
    </select>
  );

  if(failed)return <p>Could not load study history. Reopen Stats to try again.</p>
  if (!data || !stats || !srs) return <p className="text-app-muted">Loading…</p>;

  if (!stats.totalAnswered && !data.rows.length && !data.cards.length && !data.ward.length) {
    return (
      <div className="space-y-6">
        <div className={`${card} p-10 text-center`}>
          <div className="mb-3 flex justify-center">{examPicker}</div>
          <h1 className="text-xl font-semibold">No {exam === "all" ? "" : EXAM_LABELS[exam] + " "}study records yet</h1>
          <p className="mt-2 text-sm text-app-muted">Answer some questions and your performance by system, topic area, error breakdown, and accuracy shows up here.</p>
          <Link
            href={exam === "msra_cps" ? "/exam/?id=demo_msra_cps" : exam === "step2ck" ? "/exam/?id=demo_step2ck" : "/exam/?id=demo_cardio_renal"}
            prefetch={false}
            className={`${btn.primary} mt-4`}
          >
            Try the demo block
          </Link>
        </div>
        <WardTelemetry encs={data.ward} />
      </div>
    );
  }

  const maxForecast = Math.max(1, ...srs.forecast.map((f) => f.due));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Progress &amp; Analytics</h1>
          <p className="mt-1 text-sm text-app-muted">
            Concept mastery map, misconception detection, adaptive exam timetable, and performance analytics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {examPicker}
          {missedAttempts.length > 0 && (
            <button type="button" className={btn.primary} disabled={!!drillBusy} onClick={() => void runQuickMistakeDrill()}>
              {drillBusy ? drillBusy : `AI drill · recent mistakes (${Math.min(5, missedAttempts.length)} Fresh Qs)`}
            </button>
          )}
          <Link onClick={()=>{if(exam!=="all"&&exam!==globalExam)switchExam(exam)}} href={`/create/?weak=1&exam=${exam==="all"?globalExam:exam}`} prefetch={false} className={btn.secondary}>
            Open {EXAM_LABELS[exam==="all"?globalExam:exam]} weaknesses in Create
          </Link>
        </div>
      </div>

      <Dashboard key={exam} plan={data}/>
      {raw && <IntelligencePanels plan={data} exam={exam} allQuestions={raw.questions} />}
      {drillErr && <p className="rounded-xl border border-app-bad/30 bg-red-500/10 px-4 py-2.5 text-sm text-app-bad">{drillErr}</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {[
          ["Attempted accuracy", `${stats.attemptedPct}%`, `${stats.totalCorrect}/${stats.totalAnswered} answered`],
          ["Exam accuracy", `${stats.examPct}%`, stats.totalOmitted > 0 ? `${stats.totalOmitted} omitted counted wrong` : "No omissions"],
          ["Answered", String(stats.totalAnswered), `${stats.blocksCompleted} completed attempts`],
          ["Avg time / item", `${stats.avgTimeSec}s`, "Per answered question"],
          ["Retention (30d)", srs.trueRetention != null ? `${srs.trueRetention}%` : "—", "Mature FSRS reviews"],
          ["Review cards due", String(srs.dueNow), `${srs.dueToday} due today`],
        ].map(([k, v, sub]) => (
          <div key={String(k)} className={`${card} px-4 py-3`}>
            <div className="text-xs text-app-muted">{k}</div>
            <div className="text-2xl font-semibold tabular-nums">{v}</div>
            <div className="mt-0.5 text-[11px] text-app-muted">{sub}</div>
          </div>
        ))}
      </div>

      {weakSystems.length > 0 && (
        <div className="rounded-xl border border-app-bad/30 bg-app-bad-soft px-5 py-3 text-sm">
          <strong className="text-app-bad">Struggling most with:</strong>{" "}
          {weakSystems.map((w, i) => (
            <span key={w.key}>
              {i > 0 && ", "}
              {w.key} ({w.pct}% of {w.total})
            </span>
          ))}
        </div>
      )}

      {/* Error-Type Breakdown (Why You Missed Questions) */}
      <section className={`${card} p-5`}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">Error Breakdown (Why You Missed Questions)</h2>
          <span className="text-xs text-app-muted">Tag misses right after answering to spot score-killing habits</span>
        </div>
        {stats.byMissReason.length === 0 ? (
          <p className="text-sm text-app-muted">
            No error reasons tagged yet — after missing a question in Tutor or Review mode, click a tag (<strong>Knowledge gap</strong>, <strong>Misread stem</strong>, <strong>2nd-order trap</strong>, or <strong>Changed right → wrong</strong>) to track your patterns here.
          </p>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-2">
              {stats.byMissReason.map((m) => (
                <li key={m.reason} className="text-sm">
                  <div className="mb-1 flex items-baseline justify-between gap-3">
                    <span className="font-medium">{m.label}</span>
                    <span className="shrink-0 tabular-nums text-app-muted">
                      <strong className="text-app-text">{m.pct}%</strong> · {m.count} miss{m.count === 1 ? "" : "es"}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-app-bg">
                    <div className="h-full bg-app-bad" style={{ width: `${Math.max(4, m.pct)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            <p className="rounded-lg border border-app-border bg-app-bg/50 px-3 py-2 text-xs text-app-muted">
              <strong className="text-app-text">Top coaching lever ({stats.byMissReason[0].label}):</strong> {stats.byMissReason[0].tip}
            </p>
          </div>
        )}
      </section>

      <section className={`${card} p-5`}>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold">Weakest First Aid topics</h2>
          <span className="text-xs text-app-muted">Topics you have missed at least once</span>
        </div>
        {stats.weakestTopics.length === 0 ? (
          <p className="text-sm text-app-muted">No misses yet — nice.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-app-muted">
                <tr>
                  <th className="py-2 pr-3">Topic</th>
                  <th className="px-3 py-2">System</th>
                  <th className="px-3 py-2">Yield</th>
                  <th className="px-3 py-2 text-right">Correct</th>
                  <th className="px-3 py-2 text-right">Weakness</th>
                  <th className="px-3 py-2 text-right">Last missed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {stats.weakestTopics.slice(0, 25).map((t) => (
                  <tr key={t.key}>
                    <td className="max-w-md truncate py-2 pr-3 font-medium">{t.key}</td>
                    <td className="px-3 py-2 text-app-muted">{t.system}</td>
                    <td className="px-3 py-2 text-app-muted">{t.yieldTag}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {t.correct}/{t.total}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{Math.round(weakness(t) * 100)}</td>
                    <td className="px-3 py-2 text-right text-app-muted">{t.lastMissed ? new Date(t.lastMissed).toLocaleDateString() : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {stats.byTask.length > 0 && <BucketBars title="Step 2 CK physician tasks" rows={stats.byTask} />}
        {stats.byDiscipline.length > 0 && <BucketBars title="Step 2 CK disciplines (shelves)" rows={stats.byDiscipline} />}
        <BucketBars title="By organ system" rows={stats.bySystem} />
        {exam !== "step2ck" && <BucketBars title="By discipline (yield tag)" rows={stats.byYield} />}
        <BucketBars title={exam === "step2ck" ? "By decision-point type" : "Niche pearls vs core mechanisms"} rows={stats.byGranularity} />
        <BucketBars title="By question style & format" rows={[...stats.byStyle, ...stats.byFormat]} />
      </div>

      <section className={`${card} p-5`}>
        <h2 className="mb-3 text-base font-semibold">Accuracy over the last 30 days</h2>
        <Trend daily={stats.daily} />
      </section>

      <section className={`${card} p-5`}>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-base font-semibold">Review deck forecast (14 days)</h2>
          <span className="text-xs text-app-muted">
            {srs.total} cards · new {srs.byState.new} · learning {srs.byState.learning + srs.byState.relearning} · review {srs.byState.review}
            {srs.trueRetention != null ? ` · retention ${srs.trueRetention}%` : ""}
          </span>
        </div>
        <div className="flex h-28 items-end gap-1.5">
          {srs.forecast.map((f, i) => (
            <div key={f.day} className="flex flex-1 flex-col items-center gap-1" title={`${f.day}: ${f.due} due`}>
              <span className="text-[10px] tabular-nums text-app-muted">{f.due || ""}</span>
              <div className="w-full rounded-t bg-app-accent" style={{ height: `${(f.due / maxForecast) * 80}px`, minHeight: f.due ? 3 : 0 }} />
              <span className="text-[10px] text-app-muted">{i === 0 ? "today" : f.day.slice(5)}</span>
            </div>
          ))}
        </div>
      </section>
      <WardTelemetry encs={data.ward} />
    </div>
  );
}

function WardTelemetry({encs}:{encs:Study["ward"]}) {
  const w=summarizeWardStats(encs)
  if (!w || (!w.encounters && !w.sctDrills && !w.bayesDrills && !w.synthesisDrills)) return null;
  const tiles: [string, string][] = [
    ["Ward cases", String(w.encounters)],
    ["Average case score", w.avgScore != null ? `${w.avgScore}/100` : "—"],
    ["Diagnosis right", w.diagnosisRate != null ? `${w.diagnosisRate}%` : "—"],
    ["⚑ Must-not-miss caught", w.mustNotMissCatch != null ? `${w.mustNotMissCatch}%` : "—"],
    ["Dominoes caught", w.secondaryCatch != null ? `${w.secondaryCatch}%` : "—"],
    ["Order efficiency", w.avgEfficiency != null ? `${w.avgEfficiency}%` : "—"],
    [`SCT concordance (${w.sctDrills})`, w.sctAvg != null ? `${w.sctAvg}%` : "—"],
    [`Bayes Brier (${w.bayesDrills})`, w.bayesBrier != null ? String(w.bayesBrier) : "—"],
    [`Blank-page A&P (${w.synthesisDrills})`, w.synthesisAvg != null ? `${w.synthesisAvg}/100` : "—"],
  ];
  return (
    <div className="space-y-4">
      <section className={`${card} p-5`}>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-base font-semibold">Ward reasoning</h2>
          <Link href="/ward/" prefetch={false} className="text-sm font-medium text-app-accent underline">
            Open the Ward →
          </Link>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {tiles.map(([l, v]) => (
            <div key={l} className="rounded-lg bg-app-bg px-3 py-2">
              <div className="text-[11px] text-app-muted">{l}</div>
              <div className="text-lg font-bold tabular-nums">{v}</div>
            </div>
          ))}
        </div>
        {w.byModifier.length > 0 && (
          <p className="mt-3 text-xs text-app-muted">
            By twist: {w.byModifier.map((m) => `${MODIFIER_LABEL[m.modifier as keyof typeof MODIFIER_LABEL]?.split(" (")[0] ?? m.modifier} ${m.avg}/100 (${m.n})`).join(" · ")}
          </p>
        )}
      </section>
      <BlindSpotPanel encounters={encs} />
    </div>
  );
}
