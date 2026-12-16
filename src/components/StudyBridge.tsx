"use client";
import Link from "next/link";
import {planStudy,topicKey,focusHref} from "@/lib/planner";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { getAll } from "@/lib/db/qbankDb";
import { mastery } from "@/lib/conceptStore";
import type { Question } from "@/lib/types";
import type { WardEncounter } from "@/lib/ward/types";
import { startEncounterInBackground } from "@/lib/ward/backgroundRunner";
import { QuestionFigures } from "./simulator/QuestionFigures";
import { Markdown } from "./ui/Markdown";
const Workspace = dynamic(
  () => import("./ward/EncounterWorkspace").then((m) => m.EncounterWorkspace),
  { ssr: false },
);
export function Primer({ q }: { q: Question }) {
  const [open, set] = useState(false);
  const fact = q.sourceFact.fact || q.explanation.educationalObjective;
  const why =
    q.explanationBrief?.proof || q.explanation.walkthrough.split(/\n\n/)[0];
  const contrast = q.explanation.choiceBreakdown.find(
    (c) => c.choiceId !== q.correctChoiceId,
  );
  if (!fact && !why) return null;
  return (
    <aside className="m-3 rounded-lg border border-ex-border bg-ex-panel p-3 text-sm">
      <button
        className="font-semibold"
        aria-expanded={open}
        onClick={() => set(!open)}
      >
        {open
          ? "Close primer"
          : "60-second primer · Show hints before answering"}
      </button>
      {open && (
        <div className="space-y-3 py-3">
          <strong>{q.sourceFact.title}</strong>
          <Markdown text={fact} />
          {why && why !== fact && (
            <>
              <b>Why it happens</b>
              <Markdown text={why} />
            </>
          )}
          {q.images && <QuestionFigures images={q.images} show="explanation" />}
          {contrast && (
            <details>
              <summary>Compare a look-alike</summary>
              <Markdown text={contrast.text} />
            </details>
          )}
          <label className="block">
            Which finding would change your decision?
            <textarea
              placeholder="Optional prediction"
              className="block w-full rounded border p-2"
            />
          </label>
          <button onClick={() => set(false)}>Go to question ↓</button>
        </div>
      )}
    </aside>
  );
}
export function StudyBridge({ q, blockId }: { q: Question; blockId?: string }) {
  const [patient, show] = useState<WardEncounter>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [summary, set] = useState<{
    text: string;
    active?: WardEncounter;
    latest?: WardEncounter;
    misses: number;
    history?:string;
    href?:string;
    notes: string[];
  }>();
  useEffect(() => {
    let live = true;
    void Promise.all([
      getAll("questions"),
      getAll("sessions"),
      getAll("wardEncounters"),
      getAll("reviewLogs"),
      getAll("cards"),
      getAll("flashcards"),
      getAll("notes"),
    ])
      .then(([qs, s, w, l, c, f, n]) => {
        if (!live) return;
        const plan=planStudy({questions:qs,sessions:s,ward:w,logs:l,cards:c,flash:f},q.exam??"step1")
        const row=plan.rows.find(r=>r.key===topicKey(q))
        const prior=row?.failed.filter(a=>a.questionId!==q.id || a.blockId!==blockId).at(-1)
        const m = mastery(plan.questions,plan.sessions,plan.ward,plan.logs,plan.cards,f),
          id = m.resolve(q),
          x = m.get(id);
        const cases = w
          .filter(
            (e) =>
              e.truth && m.resolve(e) === id && e.exam === (q.exam || "step1"),
          )
          .sort((a, b) => b.updatedAt - a.updatedAt);
        set({
          history:prior?"Previous miss · "+new Date(prior.at).toLocaleDateString()+" · "+(prior.missReason?.replaceAll("_"," ")||prior.q.leadIn):undefined,
          href:row?focusHref(row):undefined,
          text: [
            "Questions " + (x.answered - x.misses) + "/" + x.answered,
            "Recall " + x.recall + "/" + x.reviews,
            "Ward " + (x.cases ? Math.round(x.clinical / x.cases) + "%" : "—"),
          ].join(" · "),
          active: cases.find((e) => e.status === "active"),
          latest: cases.find((e) => e.status === "done"),
          misses: x.misses,
          notes: n
            .filter((a) => m.resolve(a) === id)
            .map((a) => a.text)
            .slice(0, 3),
        });
      })
      .catch(() => {
        if (live) setError("Study history unavailable");
      });
    return () => {
      live = false;
    };
  }, [q.id, blockId, patient?.status]);
  async function start() {
    if (summary?.active) return show(summary.active);
    setBusy(true);
    setError("");
    try {
      const e = await startEncounterInBackground({
        questionId: q.id,
        mode: "speed_hx",
        modifier: "realistic",
        exam: q.exam,
      });
      if (e) show(e);
      else setError("No patient opened. Check the Ward job or AI settings.");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="my-3 space-y-2 rounded-lg border border-ex-border p-3 text-sm">
      <div>{summary?.text}</div>
      {summary?.history&&<p>{summary.history}</p>}
      {summary?.href&&<Link className="underline" href={summary.href}>Practise this topic →</Link>}
      {summary && summary.misses >= 2 && (
        <p>Repeated misses · Try this concept with a patient.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          disabled={busy || !summary}
          className="rounded bg-ex-bar px-3 py-2 text-ex-bar-text"
          onClick={start}
        >
          {busy
            ? "Preparing patient…"
            : summary?.active
              ? "Resume patient"
              : "Start bedside history · AI"}
        </button>
        {summary?.latest && (
          <button onClick={() => show(summary.latest)}>Last debrief</button>
        )}
        <Link href="/quick/">Quick Study →</Link>
      </div>
      {summary?.notes.map((text, i) => (
        <details key={i}>
          <summary>Related note {i + 1}</summary>
          <Markdown text={text} />
        </details>
      ))}
      {error && <p role="alert">{error}</p>}
      {patient && (
        <div
          className="fixed inset-0 z-[100] overflow-auto bg-app-bg p-3 text-app-text"
          role="dialog"
          aria-label="Bedside history"
        >
          <button
            className="mb-3 rounded border p-2"
            onClick={() => show(undefined)}
          >
            ← Return to question
          </button>
          <Workspace
            key={patient.id}
            encounter={patient}
            onExit={() => show(undefined)}
            onChange={show}
          />
        </div>
      )}
    </section>
  );
}
