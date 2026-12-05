"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { EhrChartView } from "@/components/simulator/EhrChartView";
import { HL } from "@/components/simulator/Highlight";
import { OptionList } from "@/components/simulator/OptionList";
import { QuestionFigures } from "@/components/simulator/QuestionFigures";
import { Markdown } from "@/components/ui/Markdown";
import { btn, card } from "@/components/ui/buttons";
import { deleteOne, getAll, putMany, putOne } from "@/lib/db/qbankDb";
import { buildAnkiTsv, downloadText } from "@/lib/export/anki";
import { loadDeck, recordReview, syncMistakeCards, dueCards } from "@/lib/srs/deck";
import { FSRS6, formatInterval, previewIntervals } from "@/lib/srs/fsrs";
import { summarizeSrs } from "@/lib/stats";
import type { Flashcard, Question, ReviewLog, SrsCard, SrsRating } from "@/lib/types";

const RATINGS: { r: SrsRating; label: string; cls: string }[] = [
  { r: 1, label: "Again", cls: "bg-red-600" },
  { r: 2, label: "Hard", cls: "bg-amber-600" },
  { r: 3, label: "Good", cls: "bg-green-600" },
  { r: 4, label: "Easy", cls: "bg-sky-600" },
];

export default function ReviewPage() {
  const [cards, setCards] = useState<SrsCard[]>([]);
  const [logs, setLogs] = useState<ReviewLog[]>([]);
  const [qs, setQs] = useState<Map<string, Question>>(new Map());
  const [fcs, setFcs] = useState<Map<string, Flashcard>>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [studying, setStudying] = useState(false);
  const [current, setCurrent] = useState<SrsCard | null>(null);
  const [picked, setPicked] = useState<string | undefined>();
  const [shown, setShown] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [onlyNewExport, setOnlyNewExport] = useState(true);

  const load = useCallback(async () => {
    await syncMistakeCards();
    const [{ cards: cs, questions, flashcards }, ls] = await Promise.all([loadDeck(), getAll("reviewLogs")]);
    setCards(cs);
    setQs(questions);
    setFcs(flashcards);
    setLogs(ls);
    setLoaded(true);
    return cs;
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const due = useMemo(() => dueCards(cards), [cards]);
  const summary = useMemo(() => summarizeSrs(cards, logs), [cards, logs]);

  const next = useCallback((pool: SrsCard[]) => {
    const d = dueCards(pool);
    setCurrent(d[0] ?? null);
    setPicked(undefined);
    setShown(false);
  }, []);

  const startStudy = () => {
    setStudying(true);
    setDoneCount(0);
    next(cards);
  };

  const rate = async (r: SrsRating) => {
    if (!current) return;
    const updated = await recordReview(current, r);
    const pool = cards.map((c) => (c.id === updated.id ? updated : c));
    setCards(pool);
    setLogs((l) => [...l, { id: "tmp", cardId: updated.id, questionId: updated.questionId, rating: r, reviewedAt: Date.now(), elapsedDays: 0, scheduledDays: 0, stateBefore: current.state }]);
    setDoneCount((n) => n + 1);
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    next(pool);
  };

  useEffect(() => {
    if (!studying || !current) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (!shown && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setShown(true);
      } else if (shown && ["1", "2", "3", "4"].includes(e.key)) void rate(Number(e.key) as SrsRating);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const exportAnki = async () => {
    const pool = cards.filter((c) => !c.suspended && (!onlyNewExport || !c.exportedAt));
    const items = pool.flatMap((c) => {
      const q = !c.flashcardId ? qs.get(c.questionId) : undefined;
      return q ? [{ card: c, question: q, missedWith: c.missedWith }] : [];
    });
    const flash = pool.flatMap((c) => (c.flashcardId && fcs.get(c.flashcardId) ? [fcs.get(c.flashcardId)!] : []));
    if (!items.length && !flash.length) return;
    downloadText(
      `step1-mistakes-${new Date().toISOString().slice(0, 10)}.txt`,
      buildAnkiTsv(items, { deck: "Step 1 QBank::Mistakes", includeDiscriminatorCards: true }, flash),
    );
    const now = Date.now();
    const marked = pool.map((c) => ({ ...c, exportedAt: now }));
    await putMany("cards", marked);
    setCards((cs) => cs.map((c) => marked.find((m) => m.id === c.id) ?? c));
  };

  const toggleSuspend = async (c: SrsCard) => {
    const u = { ...c, suspended: !c.suspended };
    await putOne("cards", u);
    setCards((cs) => cs.map((x) => (x.id === c.id ? u : x)));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  };
  const remove = async (c: SrsCard) => {
    await deleteOne("cards", c.id);
    setCards((cs) => cs.filter((x) => x.id !== c.id));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  };

  // ---------- Study view ----------
  if (studying) {
    const fc = current?.flashcardId ? fcs.get(current.flashcardId) : undefined;
    const q = current && !current.flashcardId ? qs.get(current.questionId) : undefined;
    const previews = current ? previewIntervals(current, Date.now()) : null;
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <button className={btn.secondary} onClick={() => setStudying(false)}>
            ← Deck
          </button>
          <span className="text-sm text-app-muted">
            {doneCount} reviewed · {due.length} due
          </span>
        </div>
        {current && fc ? (
          <div className={`${card} overflow-hidden`}>
            <div className="flex items-center gap-2 border-b border-app-border bg-app-bg px-5 py-2 text-xs text-app-muted">
              <span className="rounded bg-app-surface px-1.5 py-0.5 font-semibold uppercase">{current.state}</span>
              <span>Flashcard{fc.topic ? ` · ${fc.topic}` : ""}</span>
            </div>
            <div className="px-6 py-8">
              <Markdown text={fc.front} className="text-lg font-medium" />
              {!shown ? (
                <button className={`${btn.primary} mt-6`} onClick={() => setShown(true)}>
                  Show answer <span className="opacity-70">(Space)</span>
                </button>
              ) : (
                <>
                  <div className="mt-5 border-t border-app-border pt-5">
                    <Markdown text={fc.back} />
                  </div>
                  <div className="mt-5 flex flex-wrap gap-2 border-t border-app-border pt-4">
                    {RATINGS.map(({ r, label, cls }) => (
                      <button key={r} onClick={() => void rate(r)} className={`flex min-w-24 flex-col items-center rounded-lg px-4 py-2 text-white hover:brightness-110 ${cls}`}>
                        <span className="text-sm font-semibold">
                          {label} <span className="opacity-70">({r})</span>
                        </span>
                        <span className="text-xs opacity-90">{previews ? formatInterval(previews[r]) : ""}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : !current || !q ? (
          <div className={`${card} p-10 text-center`}>
            <p className="text-lg font-semibold">All caught up 🎉</p>
            <p className="mt-1 text-sm text-app-muted">Nothing else is due. FSRS will bring cards back right before you are likely to forget them.</p>
          </div>
        ) : (
          <div data-exam-theme="uworld-light" className={`${card} exam-stem overflow-hidden bg-ex-bg text-ex-text`}>
            <div className="flex items-center gap-2 border-b border-ex-border bg-ex-panel px-5 py-2 text-xs text-ex-muted">
              <span className="rounded bg-ex-bg px-1.5 py-0.5 font-semibold uppercase">{current.state}</span>
              <span>{q.system} · {q.yieldTag}</span>
              {current.lapses > 0 && <span>· {current.lapses} lapse(s)</span>}
              {current.missedWith && current.missedWith !== q.correctChoiceId && <span>· you originally chose {current.missedWith}</span>}
            </div>
            <div className="px-6 py-5">
              {q.stimulus && (
                <details className="mb-4 rounded-md border border-ex-border bg-ex-panel px-4 py-2" open>
                  <summary className="cursor-pointer text-sm font-semibold">{q.stimulus.title}</summary>
                  <Markdown text={q.stimulus.markdown} className="mt-2 text-[14px]" />
                </details>
              )}
              {q.stem &&
                q.stem.split(/\n\s*\n/).map((p, i) => (
                  <p key={i} className="mb-4">
                    <HL unit={`r${i}`} text={p} />
                  </p>
                ))}
              {q.images && q.images.length > 0 && <QuestionFigures images={q.images} />}
              {q.ehrTabs && (
                <div className="mb-4">
                  <EhrChartView tabs={q.ehrTabs} qid={q.id} />
                </div>
              )}
              <p className="mb-4 font-semibold">{q.leadIn}</p>
              <OptionList q={q} selected={picked} struck={[]} locked={shown} reveal={shown} onSelect={setPicked} onToggleStrike={() => undefined} />

              {!shown ? (
                <div className="mt-6">
                  <button className={btn.primary} onClick={() => setShown(true)}>
                    Show answer <span className="opacity-70">(Space)</span>
                  </button>
                </div>
              ) : (
                <div className="mt-6 space-y-4 text-[15px]">
                  <div className="rounded-md border border-sky-400/50 bg-sky-500/10 px-4 py-3">
                    <div className="mb-1 text-xs font-bold uppercase tracking-wide text-sky-700">Educational objective</div>
                    <Markdown text={q.explanation.educationalObjective} />
                  </div>
                  {current.missedWith && current.missedWith !== q.correctChoiceId && (
                    <div className="rounded-md border-l-4 border-red-600 bg-red-500/5 px-3 py-2">
                      <Markdown text={q.explanation.choiceBreakdown.find((b) => b.choiceId === current.missedWith)?.text ?? ""} />
                    </div>
                  )}
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold">Full explanation</summary>
                    <div className="mt-3 space-y-4">
                      <Markdown text={q.explanation.walkthrough} />
                      <div className="overflow-x-auto">
                        <Markdown text={q.explanation.comparisonTable} />
                      </div>
                    </div>
                  </details>
                  <div className="flex flex-wrap gap-2 border-t border-ex-border pt-4">
                    {RATINGS.map(({ r, label, cls }) => (
                      <button key={r} onClick={() => void rate(r)} className={`flex min-w-24 flex-col items-center rounded-lg px-4 py-2 text-white hover:brightness-110 ${cls}`}>
                        <span className="text-sm font-semibold">
                          {label} <span className="opacity-70">({r})</span>
                        </span>
                        <span className="text-xs opacity-90">{previews ? formatInterval(previews[r]) : ""}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------- Deck overview ----------
  const sorted = [...cards].sort((a, b) => a.due - b.due);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Mistakes review</h1>
          <p className="mt-1 text-sm text-app-muted">
            Every question you miss — plus every flashcard you make from notes — is scheduled with {FSRS6.name} at 90% desired retention.
          </p>
        </div>
        <button className={btn.primary} onClick={startStudy} disabled={!due.length}>
          {due.length ? `Review ${due.length} due` : "Nothing due"}
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ["Due now", summary.dueNow],
          ["Due today", summary.dueToday],
          ["In deck", summary.total],
          ["Reviewed today", summary.reviewsToday],
          ["Retention (30 d)", summary.trueRetention == null ? "—" : `${summary.trueRetention}%`],
        ].map(([k, v]) => (
          <div key={String(k)} className={`${card} px-4 py-3`}>
            <div className="text-xs text-app-muted">{k}</div>
            <div className="text-2xl font-semibold tabular-nums">{v}</div>
          </div>
        ))}
      </div>

      <section className={`${card} p-5`}>
        <h2 className="mb-1 text-base font-semibold">Export to Anki</h2>
        <p className="mb-3 text-sm text-app-muted">
          Downloads a tab-separated file Anki imports directly (File → Import) into the deck <code>Step 1 QBank::Mistakes</code>, with a full-vignette card and a
          “discriminate X vs Y” card for each miss, tagged by system and yield. Anki schedules imported cards with its own FSRS settings.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button className={btn.secondary} onClick={() => void exportAnki()} disabled={!cards.length}>
            Download Anki file
          </button>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyNewExport} onChange={(e) => setOnlyNewExport(e.target.checked)} />
            Only cards not exported before ({cards.filter((c) => !c.exportedAt && !c.suspended).length})
          </label>
        </div>
      </section>

      <section className={card}>
        <h2 className="border-b border-app-border px-5 py-3 text-base font-semibold">Cards</h2>
        {loaded && !cards.length ? (
          <p className="px-5 py-8 text-center text-sm text-app-muted">
            No mistakes yet. Missed questions appear here automatically — try the <Link className="text-app-accent underline" href="/exam/?id=demo_cardio_renal" prefetch={false}>demo block</Link>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-app-bg text-left text-xs text-app-muted">
                <tr>
                  <th className="px-5 py-2">Topic</th>
                  <th className="px-3 py-2">State</th>
                  <th className="px-3 py-2">Due</th>
                  <th className="px-3 py-2">Stability</th>
                  <th className="px-3 py-2">Difficulty</th>
                  <th className="px-3 py-2">Lapses</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-app-border">
                {sorted.map((c) => {
                  const q = c.flashcardId ? undefined : qs.get(c.questionId);
                  const f = c.flashcardId ? fcs.get(c.flashcardId) : undefined;
                  const dueIn = c.due - Date.now();
                  return (
                    <tr key={c.id} className={c.suspended ? "opacity-50" : ""}>
                      <td className="max-w-md truncate px-5 py-2">
                        {f ? <span className="mr-1.5 rounded bg-app-amber-soft px-1 text-[10px] font-semibold text-app-amber">CARD</span> : null}
                        {f ? f.front : q?.sourceFact.title ?? c.questionId}
                      </td>
                      <td className="px-3 py-2">{c.state}</td>
                      <td className="px-3 py-2 tabular-nums">{dueIn <= 0 ? <span className="font-semibold text-app-bad">now</span> : `in ${formatInterval(dueIn)}`}</td>
                      <td className="px-3 py-2 tabular-nums">{c.state === "new" ? "—" : `${c.stability.toFixed(1)} d`}</td>
                      <td className="px-3 py-2 tabular-nums">{c.state === "new" ? "—" : c.difficulty.toFixed(1)}</td>
                      <td className="px-3 py-2 tabular-nums">{c.lapses}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <button className={btn.ghost} onClick={() => void toggleSuspend(c)}>
                          {c.suspended ? "Unsuspend" : "Suspend"}
                        </button>
                        <button className={btn.ghost} onClick={() => void remove(c)}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
