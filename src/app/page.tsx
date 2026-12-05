"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { btn, card } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { DEMO_BLOCK_ID } from "@/lib/data/demoBlock";
import { STEP2_DEMO_BLOCK_ID } from "@/lib/data/demoBlocks";
import { useExam } from "@/lib/exam";
import { examOf } from "@/lib/types";
import type { Attempt } from "@/lib/stats";
import { getAll, listPdfDocs } from "@/lib/db/qbankDb";
import { blockScore, buildAttempts, summarize, type StatsSummary } from "@/lib/stats";
import type { Block, Question, Session } from "@/lib/types";

export default function Dashboard() {
  const ai = useAiSettings();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [sessions, setSessions] = useState<Map<string, Session>>(new Map());
  const [qmap, setQmap] = useState<Map<string, Question>>(new Map());
  const exam = useExam();
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [allSessions, setAllSessions] = useState<Session[]>([]);
  const stats: StatsSummary | null = attempts ? summarize(attempts.filter((a) => examOf(a.q) === exam), allSessions) : null;
  const demoId = exam === "step2ck" ? STEP2_DEMO_BLOCK_ID : DEMO_BLOCK_ID;
  const [due, setDue] = useState(0);
  const [pdfCount, setPdfCount] = useState(0);

  useEffect(() => {
    void (async () => {
      const [b, s, q, cards, pdfs] = await Promise.all([getAll("blocks"), getAll("sessions"), getAll("questions"), getAll("cards"), listPdfDocs()]);
      const qm = new Map(q.map((x) => [x.id, x]));
      setBlocks(b.sort((x, y) => y.createdAt - x.createdAt));
      setSessions(new Map(s.map((x) => [x.blockId, x])));
      setQmap(qm);
      setAttempts(buildAttempts(s, qm));
      setAllSessions(s);
      setDue(cards.filter((c) => !c.suspended && c.due <= Date.now()).length);
      setPdfCount(pdfs.length);
    })();
  }, []);

  const keyed = hasKey(ai);
  const examBlocks = blocks.filter((b) => examOf(b) === exam);
  const inProgress = examBlocks.filter((b) => sessions.get(b.id)?.status === "in_progress");

  return (
    <div className="space-y-6">
      <section className={`${card} overflow-hidden`}>
        <div className="grid gap-6 p-6 md:grid-cols-[1.4fr_1fr] md:p-8">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">{exam === "step2ck" ? "Your notes → Step 2 CK questions" : "First Aid → Step 1 questions"}</h1>
            <p className="mt-2 max-w-xl text-app-muted">
              {exam === "step2ck"
                ? "Turn Inner Circle, AMBOSS, Mehlman, UWorld notes — or just a shelf topic — into blueprint-weighted Step 2 CK blocks: next-best-step, close mimics, screening, ethics, QI and drug-ad sets. Then drill your mistakes with spaced repetition. Everything stays on this device."
                : "Turn First Aid pages into NBME-style blocks — Free 120 realism with UWorld-depth explanations — then drill your mistakes with spaced repetition. Everything stays on this device."}
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="/create" className={btn.primary}>
                Create a block
              </Link>
              <Link href={`/exam?id=${demoId}`} className={btn.secondary}>
                Try the demo block (tutor)
              </Link>
              <Link href={`/exam?id=${demoId}&mode=timed`} className={btn.secondary}>
                Demo (timed)
              </Link>
              <Link href="/import" className={btn.secondary}>
                Import NBME / UWorld questions
              </Link>
            </div>
          </div>
          <ol className="space-y-3 text-sm">
            {[
              { done: keyed, label: "Add an AI key (Gemini, OpenAI, Claude, DeepSeek, OpenRouter…)", action: keyed ? null : <button className="text-app-accent underline" onClick={openSettings}>Add key</button> },
              { done: pdfCount > 0, label: "Add your First Aid PDF (optional — text & screenshots work too)", action: <Link className="text-app-accent underline" href="/pdf">Open</Link> },
              { done: blocks.some((b) => b.kind === "generated"), label: "Generate your first block", action: <Link className="text-app-accent underline" href="/create">Create</Link> },
              { done: due === 0 && (stats?.totalAnswered ?? 0) > 0, label: "Review missed questions with FSRS", action: <Link className="text-app-accent underline" href="/review">Review</Link> },
            ].map((s, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${s.done ? "bg-app-good text-white" : "bg-app-bg text-app-muted"}`}>{s.done ? "✓" : i + 1}</span>
                <span className="flex-1">{s.label}</span>
                {s.action}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link href="/stats" className={`${card} px-4 py-3 hover:border-app-accent`}>
          <div className="text-xs text-app-muted">Questions answered</div>
          <div className="text-2xl font-semibold tabular-nums">{stats?.totalAnswered ?? 0}</div>
        </Link>
        <Link href="/stats" className={`${card} px-4 py-3 hover:border-app-accent`}>
          <div className="text-xs text-app-muted">Overall correct</div>
          <div className="text-2xl font-semibold tabular-nums">{stats?.totalAnswered ? `${stats.pct}%` : "—"}</div>
        </Link>
        <Link href="/review" className={`${card} px-4 py-3 hover:border-app-accent`}>
          <div className="text-xs text-app-muted">Review cards due</div>
          <div className={`text-2xl font-semibold tabular-nums ${due ? "text-app-bad" : ""}`}>{due}</div>
        </Link>
        <Link href="/stats" className={`${card} px-4 py-3 hover:border-app-accent`}>
          <div className="text-xs text-app-muted">Weakest system</div>
          <div className="truncate text-lg font-semibold">{stats?.bySystem.find((b) => b.total >= 2)?.key ?? "—"}</div>
        </Link>
      </div>

      {inProgress.length > 0 && (
        <section className={card}>
          <h2 className="border-b border-app-border px-5 py-3 text-base font-semibold">Continue</h2>
          <ul className="divide-y divide-app-border">
            {inProgress.slice(0, 5).map((b) => {
              const s = sessions.get(b.id)!;
              const answered = Object.values(s.items).filter((i) => i.selected).length;
              return (
                <li key={b.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1 truncate font-medium">{b.title}</span>
                  <span className="text-sm text-app-muted">
                    {answered}/{b.questionIds.length} · {s.mode}
                  </span>
                  <Link href={`/exam?id=${b.id}`} className={btn.primary}>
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
          <Link href="/library" className="text-sm text-app-accent hover:underline">
            All blocks →
          </Link>
        </div>
        {examBlocks.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-app-muted">No blocks yet.</p>
        ) : (
          <ul className="divide-y divide-app-border">
            {examBlocks.slice(0, 6).map((b) => {
              const s = sessions.get(b.id);
              const sc = blockScore(b, s, qmap);
              return (
                <li key={b.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium">{b.title}</span>
                  <span className="text-app-muted">{s?.status === "completed" ? `${Math.round((sc.correct / Math.max(1, b.questionIds.length)) * 100)}%` : s ? "in progress" : "new"}</span>
                  <Link href={`/exam?id=${b.id}`} className={btn.ghost}>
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
