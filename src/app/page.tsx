"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { btn, card } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { DEMO_BLOCK_ID } from "@/lib/data/demoBlock";
import { MSRA_DEMO_BLOCK_ID, STEP2_DEMO_BLOCK_ID } from "@/lib/data/demoBlocks";
import { getAll, listPdfDocs } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import { blockScore, buildAttempts, summarize, type Attempt, type StatsSummary } from "@/lib/stats";
import { examOf, type Block, type Question, type Session } from "@/lib/types";

export default function Dashboard() {
  const ai = useAiSettings();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [sessions, setSessions] = useState<Map<string, Session>>(new Map());
  const [qmap, setQmap] = useState<Map<string, Question>>(new Map());
  const exam = useExam();
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [allSessions, setAllSessions] = useState<Session[]>([]);
  const stats: StatsSummary | null = attempts ? summarize(attempts.filter((a) => examOf(a.q) === exam), allSessions) : null;
  const demoId = exam === "msra_cps" ? MSRA_DEMO_BLOCK_ID : exam === "step2ck" ? STEP2_DEMO_BLOCK_ID : DEMO_BLOCK_ID;
  const [due, setDue] = useState(0);
  const [pdfCount, setPdfCount] = useState(0);
  const [mediaCount, setMediaCount] = useState(0);

  useEffect(() => {
    void (async () => {
      const [b, s, q, cards, pdfs, media] = await Promise.all([
        getAll("blocks"),
        getAll("sessions"),
        getAll("questions"),
        getAll("cards"),
        listPdfDocs(),
        getAll("media"),
      ]);
      const qm = new Map(q.map((x) => [x.id, x]));
      setBlocks(b.sort((x, y) => y.createdAt - x.createdAt));
      setSessions(new Map(s.map((x) => [x.blockId, x])));
      setQmap(qm);
      setAttempts(buildAttempts(s, qm));
      setAllSessions(s);
      setDue(cards.filter((c) => !c.suspended && c.due <= Date.now()).length);
      setPdfCount(pdfs.length);
      setMediaCount(media.length);
    })();
  }, []);

  const keyed = hasKey(ai);
  const examBlocks = blocks.filter((b) => examOf(b) === exam);
  const inProgress = examBlocks.filter((b) => sessions.get(b.id)?.status === "in_progress");

  const setupSteps = [
    {
      done: keyed,
      label: "Add an AI key (Gemini, OpenAI, Claude, DeepSeek, OpenRouter…)",
      action: keyed ? null : (
        <button type="button" className="font-medium text-app-accent hover:underline" onClick={openSettings}>
          Add key
        </button>
      ),
    },
    {
      done: pdfCount > 0 || mediaCount > 0,
      label: "Add a PDF or build your Media Reservoir",
      action: (
        <span className="flex gap-2">
          <Link className="font-medium text-app-accent hover:underline" href="/pdf/" prefetch={false}>
            PDFs
          </Link>
          <Link className="font-medium text-app-accent hover:underline" href="/media/" prefetch={false}>
            Media
          </Link>
        </span>
      ),
    },
    {
      done: blocks.some((b) => b.kind === "generated"),
      label: "Generate your first NBME-style block",
      action: (
        <Link className="font-medium text-app-accent hover:underline" href="/create/" prefetch={false}>
          Create
        </Link>
      ),
    },
    {
      done: due === 0 && (stats?.totalAnswered ?? 0) > 0,
      label: "Review missed questions with FSRS",
      action: (
        <Link className="font-medium text-app-accent hover:underline" href="/review/" prefetch={false}>
          Review
        </Link>
      ),
    },
  ];
  const setupDoneCount = setupSteps.filter((s) => s.done).length;

  return (
    <div className="space-y-6">
      <section className={`${card} overflow-hidden`}>
        <div className="grid gap-6 p-6 md:grid-cols-[1.45fr_1fr] md:p-8">
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {exam === "msra_cps"
                ? "NICE / BNF → MSRA CPS practice"
                : exam === "step2ck"
                  ? "Your notes → Step 2 CK questions"
                  : "First Aid → Step 1 questions"}
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-app-muted sm:text-[15px]">
              {exam === "msra_cps"
                ? "Authentic UK FY2 Clinical Problem Solving (86 items · 75 min · 52 s/Q) with 50/50 SBAs (5–8 options) & linked EMQs (7–10 options), strict NICE/CKS/BNF/UKMEC guidance, UK SI lab ranges, and Band 1–4 scaled scoring."
                : exam === "step2ck"
                  ? "Turn Inner Circle, AMBOSS, Mehlman, UWorld notes — or just a shelf topic — into blueprint-weighted Step 2 CK blocks with ECGs, survival curves, and your image reservoir. Drill mistakes with FSRS on this device."
                  : "Turn First Aid pages into NBME-style blocks with P-V loops, flow-volume curves, and your histology/radiology reservoir — Free 120 realism with UWorld-depth explanations."}
            </p>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Link href="/blocks/" prefetch={false} className={btn.primary}>
                Block &amp; Mock Mode
              </Link>
              <Link href="/create/" prefetch={false} className={btn.secondary}>
                Create questions
              </Link>
              <Link href="/import/" prefetch={false} className={btn.secondary}>
                Import questions
              </Link>
              <Link href="/media/" prefetch={false} className={btn.secondary}>
                Media &amp; Graphs
              </Link>
              <Link href={`/exam/?id=${demoId}`} prefetch={false} className={btn.ghost}>
                Try demo (tutor)
              </Link>
              <Link href={`/exam/?id=${demoId}&mode=timed`} prefetch={false} className={btn.ghost}>
                Demo (timed)
              </Link>
            </div>
          </div>

          <div className="rounded-xl border border-app-border bg-app-bg/55 p-4">
            <div className="mb-3 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-app-muted">
              <span>Quick Start</span>
              <span className="tabular-nums">{setupDoneCount}/{setupSteps.length}</span>
            </div>
            <ol className="space-y-2.5 text-sm">
              {setupSteps.map((s, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span
                    className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                      s.done ? "bg-app-good text-white" : "border border-app-border bg-app-surface text-app-muted"
                    }`}
                  >
                    {s.done ? "✓" : i + 1}
                  </span>
                  <span className={`flex-1 leading-snug ${s.done ? "text-app-muted line-through" : "text-app-text"}`}>{s.label}</span>
                  <span className="shrink-0 text-xs">{s.action}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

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
        <Link href="/media/" prefetch={false} className={`${card} px-4 py-3.5 transition hover:border-app-accent`}>
          <div className="text-xs font-medium text-app-muted">Reservoir &amp; Weakest</div>
          <div className="mt-1 truncate text-lg font-semibold">
            {stats?.bySystem.find((b) => b.total >= 2)?.key ?? `${mediaCount} figure${mediaCount === 1 ? "" : "s"}`}
          </div>
        </Link>
      </div>

      {inProgress.length > 0 && (
        <section className={card}>
          <h2 className="border-b border-app-border px-5 py-3 text-base font-semibold">Continue in progress</h2>
          <ul className="divide-y divide-app-border">
            {inProgress.slice(0, 5).map((b) => {
              const s = sessions.get(b.id)!;
              const answered = Object.values(s.items).filter((i) => i.selected).length;
              const pct = Math.round((answered / Math.max(1, b.questionIds.length)) * 100);
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{b.title}</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 w-28 overflow-hidden rounded-full bg-app-bg">
                        <div className="h-full bg-app-accent" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs text-app-muted tabular-nums">
                        {answered}/{b.questionIds.length} · {s.mode}
                      </span>
                    </div>
                  </div>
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
              return (
                <li key={b.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium">{b.title}</span>
                  <span className="text-xs text-app-muted">
                    {s?.status === "completed" ? `${Math.round((sc.correct / Math.max(1, b.questionIds.length)) * 100)}%` : s ? "in progress" : "new"}
                  </span>
                  <Link href={`/exam/?id=${b.id}`} prefetch={false} className={btn.ghost}>
                    Open
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
