"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { DECK_CHANGED_EVENT, openSettings } from "@/components/AppShell";
import { Calculator } from "@/components/simulator/Calculator";
import { EhrChartView } from "@/components/simulator/EhrChartView";
import { ExamTopBar, fmtClock, type ExamTheme } from "@/components/simulator/ExamTopBar";
import { ExplanationPanel } from "@/components/simulator/ExplanationPanel";
import { HighlightArea, HL } from "@/components/simulator/Highlight";
import { LabValuesDrawer } from "@/components/simulator/LabValuesDrawer";
import { OptionList } from "@/components/simulator/OptionList";
import { TutorPanel } from "@/components/simulator/TutorPanel";
import { Modal } from "@/components/ui/Modal";
import { hasKey } from "@/lib/ai/client";
import { similar } from "@/lib/ai/service";
import { DEMO_BLOCK } from "@/lib/data/demoBlock";
import { DEMO_BLOCKS } from "@/lib/data/demoBlocks";
import { Markdown } from "@/components/ui/Markdown";
import { getAll, getOne, getQuestions, putOne, saveBlockWithQuestions } from "@/lib/db/qbankDb";
import { addCard, syncMistakeCards } from "@/lib/srs/deck";
import { emptyItemState, type Block, type Highlight, type ItemState, type Question, type Session } from "@/lib/types";
import { uid } from "@/lib/util/id";

const SECONDS_PER_ITEM = 90;
const THEME_KEY = "fa-qbank:exam-theme";
const FONT_KEY = "fa-qbank:exam-font";

function readPref<T extends string | number>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v == null) return fallback;
    return (typeof fallback === "number" ? Number(v) : v) as T;
  } catch {
    return fallback;
  }
}

export function ExamView() {
  const search = useSearchParams();
  const blockId = search?.get("id") ?? "";
  const startQuestion = search?.get("q") ?? "";
  const router = useRouter();

  const [block, setBlock] = useState<Block | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [theme, setTheme] = useState<ExamTheme>("prometric");
  const [fontSize, setFontSize] = useState(16);
  const [panel, setPanel] = useState<"labs" | "tutor" | null>(null);
  const [calcOpen, setCalcOpen] = useState(false);
  const [highlighter, setHighlighter] = useState(true);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [deckIds, setDeckIds] = useState<Set<string>>(new Set());
  const [drill, setDrill] = useState<{ busy: boolean; error?: string; blockId?: string; made?: number; count?: number }>({ busy: false });

  // ---------- Load ----------
  useEffect(() => {
    setTheme(readPref<ExamTheme>(THEME_KEY, "prometric"));
    setFontSize(readPref<number>(FONT_KEY, 16));
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let b = await getOne("blocks", blockId);
        const demo = DEMO_BLOCKS[blockId];
        if (!b && demo) {
          await saveBlockWithQuestions(demo.block, demo.questions);
          b = demo.block;
        }
        if (!blockId) throw new Error("No block selected.");
        if (!b) throw new Error("Block not found. It may have been deleted.");
        const qs = await getQuestions(b.questionIds);
        if (!qs.length) throw new Error("This block has no questions yet.");
        let s = await getOne("sessions", blockId);
        if (!s) {
          const urlMode = new URLSearchParams(window.location.search).get("mode");
          const mode = urlMode === "timed" || urlMode === "tutor" ? urlMode : b.settings.mode;
          s = {
            blockId,
            mode,
            status: "in_progress",
            currentIndex: 0,
            startedAt: Date.now(),
            remainingSeconds: mode === "timed" ? SECONDS_PER_ITEM * qs.length : undefined,
            items: {},
          };
          await putOne("sessions", s);
        }
        const cards = await getAll("cards");
        if (startQuestion) {
          const i = b.questionIds.indexOf(startQuestion);
          if (i >= 0) s = { ...s, currentIndex: i };
        }
        if (!alive) return;
        setBlock(b);
        setQuestions(qs);
        setSession(s);
        setDeckIds(new Set(cards.map((c) => c.questionId)));
      } catch (e) {
        if (alive) setLoadError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [blockId, startQuestion]);

  // ---------- Persist (debounced) ----------
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  useEffect(() => {
    if (!session) return;
    const t = window.setTimeout(() => void putOne("sessions", session), 500);
    return () => window.clearTimeout(t);
  }, [session]);
  useEffect(() => {
    const flush = () => {
      if (sessionRef.current) void putOne("sessions", sessionRef.current);
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      flush();
      window.removeEventListener("beforeunload", flush);
    };
  }, []);

  const completed = session?.status === "completed";
  const idx = Math.min(session?.currentIndex ?? 0, Math.max(0, questions.length - 1));
  const q = questions[idx];
  const item: ItemState = (q && session?.items[q.id]) || emptyItemState();
  const locked = completed || (session?.mode === "tutor" && item.submitted);
  const reveal = completed || (session?.mode === "tutor" && item.submitted);

  const patchItem = useCallback((qid: string, fn: (s: ItemState) => ItemState) => {
    setSession((s) => (s ? { ...s, items: { ...s.items, [qid]: fn(s.items[qid] ?? emptyItemState()) } } : s));
  }, []);

  const go = useCallback(
    (i: number) => {
      setSession((s) => (s ? { ...s, currentIndex: Math.max(0, Math.min(questions.length - 1, i)) } : s));
      document.getElementById("exam-main")?.scrollTo({ top: 0 });
    },
    [questions.length],
  );

  // ---------- End block ----------
  const endBlock = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || s.status === "completed") return;
    const now = Date.now();
    const items = { ...s.items };
    for (const qq of questions) {
      const st = items[qq.id];
      if (st?.selected && !st.answeredAt) items[qq.id] = { ...st, submitted: true, answeredAt: now };
    }
    const done: Session = { ...s, items, status: "completed", completedAt: now, currentIndex: 0 };
    setSession(done);
    await putOne("sessions", done);
    await syncMistakeCards();
    const cards = await getAll("cards");
    setDeckIds(new Set(cards.map((c) => c.questionId)));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    setConfirmEnd(false);
  }, [questions]);

  // ---------- Timer ----------
  const hasSession = !!session;
  useEffect(() => {
    if (!hasSession || completed) return;
    const t = window.setInterval(() => {
      setSession((s) => {
        if (!s || s.status === "completed") return s;
        const cur = questions[Math.min(s.currentIndex, questions.length - 1)];
        const st = cur ? s.items[cur.id] ?? emptyItemState() : null;
        const items = cur && st && !(s.mode === "tutor" && st.submitted) ? { ...s.items, [cur.id]: { ...st, timeSpentMs: st.timeSpentMs + 1000 } } : s.items;
        return { ...s, items, remainingSeconds: s.mode === "timed" ? Math.max(0, (s.remainingSeconds ?? 0) - 1) : s.remainingSeconds };
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [hasSession, completed, questions]);

  useEffect(() => {
    if (session?.mode === "timed" && session.status === "in_progress" && session.remainingSeconds === 0) void endBlock();
  }, [session?.mode, session?.status, session?.remainingSeconds, endBlock]);

  // ---------- Actions ----------
  const select = (id: string) => {
    if (!q || locked) return;
    patchItem(q.id, (s) => ({ ...s, selected: id, struck: s.struck.filter((x) => x !== id) }));
  };
  const toggleStrike = (id: string) => {
    if (!q || locked) return;
    patchItem(q.id, (s) => ({
      ...s,
      struck: s.struck.includes(id) ? s.struck.filter((x) => x !== id) : [...s.struck, id],
      selected: s.selected === id ? undefined : s.selected,
    }));
  };
  const toggleFlag = () => q && patchItem(q.id, (s) => ({ ...s, flagged: !s.flagged }));
  const setHighlights = (h: Record<string, Highlight[]>) => q && patchItem(q.id, (s) => ({ ...s, highlights: h }));

  const submitTutor = async () => {
    if (!q || !item.selected || item.submitted || session?.mode !== "tutor") return;
    patchItem(q.id, (s) => ({ ...s, submitted: true, answeredAt: Date.now() }));
    if (item.selected !== q.correctChoiceId) {
      await addCard(q.id, "incorrect", item.selected);
      setDeckIds((d) => new Set(d).add(q.id));
      window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
    }
  };

  const addToDeck = async () => {
    if (!q) return;
    await addCard(q.id, item.selected && item.selected !== q.correctChoiceId ? "incorrect" : item.flagged ? "flagged" : "manual", item.selected);
    setDeckIds((d) => new Set(d).add(q.id));
    window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
  };

  const runSimilar = async (count: number, pivot?: string) => {
    if (!q) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setDrill({ busy: true, count });
    try {
      const { items, errors } = await similar(q, { missedChoiceId: item.selected, llmReview: block?.settings.llmReview ?? true, count, pivot });
      const id = uid("blk");
      const qs: Question[] = items.flatMap((w) => w.questions.map((x) => ({ ...x, blockId: id })));
      const b: Block = {
        id,
        exam: q.exam ?? "step1",
        title: `${pivot ? "Pivot flip" : count > 1 ? "Similar" : "Drill"}: ${q.sourceFact.title}`,
        createdAt: Date.now(),
        questionIds: qs.map((x) => x.id),
        settings: { ...(block?.settings ?? DEMO_BLOCK.settings), count: qs.length, mode: "tutor" },
        kind: "drill",
      };
      await saveBlockWithQuestions(b, qs);
      setDrill({ busy: false, blockId: id, made: qs.length, error: errors.length ? `${errors.length} item(s) failed` : undefined });
    } catch (e) {
      setDrill({ busy: false, error: (e as Error).message });
    }
  };
  useEffect(() => setDrill({ busy: false }), [idx]);

  // ---------- Keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || !q) return;
      const k = e.key.toUpperCase();
      if (/^[A-H]$/.test(k) && q.choices.some((c) => c.id === k)) {
        select(k);
        e.preventDefault();
      } else if (e.key === "ArrowRight" || k === "N") go(idx + 1);
      else if (e.key === "ArrowLeft" || k === "P") go(idx - 1);
      else if (e.key === "Enter" && session?.mode === "tutor") void submitTutor();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const score = useMemo(() => {
    if (!session) return { answered: 0, correct: 0 };
    let answered = 0;
    let correct = 0;
    for (const qq of questions) {
      const st = session.items[qq.id];
      if (!st?.answeredAt) continue;
      answered++;
      if (st.selected === qq.correctChoiceId) correct++;
    }
    return { answered, correct };
  }, [session, questions]);

  if (loadError) {
    return (
      <div className="grid min-h-screen place-items-center p-6 text-center">
        <div>
          <p className="text-lg font-semibold">{loadError}</p>
          <Link href="/library" className="mt-3 inline-block text-app-accent underline">
            Back to library
          </Link>
        </div>
      </div>
    );
  }
  if (!session || !block || !q) return <div className="grid min-h-screen place-items-center text-app-muted">Loading block…</div>;

  const elapsed = Math.floor((Date.now() - session.startedAt) / 1000);
  const totalTimeSec = Math.round(Object.values(session.items).reduce((s, it) => s + it.timeSpentMs, 0) / 1000);
  const clock =
    completed ? fmtClock(totalTimeSec) : session.mode === "timed" ? fmtClock(session.remainingSeconds ?? 0) : fmtClock(Math.round((item.timeSpentMs ?? 0) / 1000));
  const clockLabel = completed ? "Total time" : session.mode === "timed" ? "Block time remaining" : `Item time · block ${fmtClock(elapsed)}`;
  const unanswered = questions.filter((qq) => !session.items[qq.id]?.selected).length;

  return (
    <div
      data-exam-theme={theme}
      className="flex h-screen flex-col bg-ex-bg text-ex-text"
      style={{ "--ex-size": `${fontSize}px` } as CSSProperties}
    >
      <ExamTopBar
        index={idx}
        total={questions.length}
        flagged={item.flagged}
        onFlag={toggleFlag}
        clock={clock}
        clockLabel={clockLabel}
        clockWarn={session.mode === "timed" && !completed && (session.remainingSeconds ?? 0) < 60}
        theme={theme}
        onTheme={(t) => {
          setTheme(t);
          try {
            localStorage.setItem(THEME_KEY, t);
          } catch {
            /* ignore */
          }
        }}
        onLabs={() => setPanel((p) => (p === "labs" ? null : "labs"))}
        labsOpen={panel === "labs"}
        onTutor={() => setPanel((p) => (p === "tutor" ? null : "tutor"))}
        tutorOpen={panel === "tutor"}
        onCalc={() => setCalcOpen((v) => !v)}
        fontSize={fontSize}
        onFont={(n) => {
          setFontSize(n);
          try {
            localStorage.setItem(FONT_KEY, String(n));
          } catch {
            /* ignore */
          }
        }}
        highlighter={highlighter}
        onHighlighter={() => setHighlighter((v) => !v)}
        modeLabel={`${block.title} · ${completed ? "Review" : session.mode === "tutor" ? "Tutor" : "Timed"}`}
      />

      <div className="flex min-h-0 flex-1">
        {/* Question navigator */}
        <nav className="thin-scroll w-12 shrink-0 overflow-y-auto sm:w-[76px] border-r border-ex-border bg-ex-nav py-1 text-ex-nav-text" aria-label="Questions">
          {questions.map((qq, i) => {
            const st = session.items[qq.id];
            const isCur = i === idx;
            const showResult = completed || (session.mode === "tutor" && st?.submitted);
            const right = st?.selected === qq.correctChoiceId;
            return (
              <button
                key={qq.id}
                onClick={() => go(i)}
                className={`flex w-full items-center justify-between px-2.5 py-1.5 text-sm tabular-nums ${isCur ? "bg-ex-nav-active font-bold text-white" : "hover:bg-black/5"}`}
                aria-current={isCur ? "true" : undefined}
                title={st?.selected ? "Answered" : "Unanswered"}
              >
                <span className="flex items-center gap-1">
                  {!st?.selected && !isCur && <span className="h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden />}
                  {i + 1}
                </span>
                <span className="flex items-center gap-0.5 text-xs">
                  {st?.flagged && <span className="text-red-500">⚑</span>}
                  {showResult && st?.selected && <span className={right ? "text-green-500" : "text-red-500"}>{right ? "✓" : "✗"}</span>}
                  {showResult && !st?.selected && completed && <span className="text-ex-muted">–</span>}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Question */}
        <main id="exam-main" className="thin-scroll min-w-0 flex-1 overflow-y-auto">
          {completed && idx === 0 && (
            <div className="mx-auto mt-4 max-w-4xl rounded-md border border-ex-border bg-ex-panel px-5 py-3 text-sm">
              <strong>Block complete.</strong> Score {score.correct}/{questions.length} ({Math.round((score.correct / questions.length) * 100)}%) · {questions.length - score.answered} omitted · total time {fmtClock(totalTimeSec)}. Missed questions were added to your review deck.
            </div>
          )}
          <div className={q.stimulus ? "lg:grid lg:grid-cols-2" : ""}>
          {q.stimulus && (
            <section className="thin-scroll border-b border-ex-border bg-ex-panel px-4 py-4 sm:px-6 lg:sticky lg:top-0 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:border-b-0 lg:border-r" aria-label="Linked item set stimulus">
              <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-ex-muted">
                <span className="rounded bg-ex-bar px-1.5 py-0.5 text-ex-bar-text">{q.stimulus.kind === "drug_ad" ? "Drug advertisement" : "Research abstract"}</span>
                {q.setIndex && q.setSize ? <span>Item {q.setIndex} of {q.setSize} in this set</span> : null}
              </div>
              <h2 className="mb-3 text-lg font-bold">{q.stimulus.title}</h2>
              <Markdown text={q.stimulus.markdown} className="text-[14px]" />
            </section>
          )}
          <div className={`exam-stem mx-auto px-3 py-4 sm:px-6 sm:py-6 ${q.stimulus ? "max-w-3xl" : "max-w-4xl"}`}>
            <HighlightArea highlights={item.highlights} onChange={setHighlights} enabled={highlighter}>
              {q.stem &&
                q.stem.split(/\n\s*\n/).map((p, i) => (
                  <p key={`${q.id}-${i}`} className="mb-4">
                    <HL unit={`stem:${i}`} text={p} />
                  </p>
                ))}
              {q.ehrTabs && q.ehrTabs.length > 0 && (
                <div className="mb-4">
                  <EhrChartView tabs={q.ehrTabs} qid={q.id} />
                </div>
              )}
              <p className="mb-4 font-semibold">
                <HL unit="leadin" text={q.leadIn} />
              </p>
            </HighlightArea>
            <OptionList q={q} selected={item.selected} struck={item.struck} locked={locked} reveal={reveal} onSelect={select} onToggleStrike={toggleStrike} />

            {reveal && (
              <ExplanationPanel
                q={q}
                selected={item.selected}
                inDeck={deckIds.has(q.id)}
                onAddToDeck={addToDeck}
                onSimilar={(n, pivot) => void runSimilar(n, pivot)}
                similarState={drill}
                onOpenTutor={() => setPanel("tutor")}
              />
            )}
          </div>
          </div>
        </main>

        <LabValuesDrawer open={panel === "labs"} onClose={() => setPanel(null)} />
        {panel === "tutor" && (
          <TutorPanel
            q={q}
            phase={reveal ? "post" : "pre"}
            selected={item.selected}
            struck={item.struck}
            locked={session.mode === "timed" && !completed ? "The tutor is off during a timed block, like the real exam. It unlocks for every question once you end the block — or use Tutor mode to get guided reasoning while you answer." : undefined}
            onClose={() => setPanel(null)}
          />
        )}
      </div>

      {/* Bottom bar */}
      <footer className="flex h-14 shrink-0 items-center gap-1 overflow-x-auto bg-ex-bar px-2 text-ex-bar-text sm:gap-2 sm:px-4">
        <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:opacity-40" onClick={() => go(idx - 1)} disabled={idx === 0}>
          ◀<span className="hidden sm:inline"> Previous</span>
        </button>
        <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:opacity-40" onClick={() => go(idx + 1)} disabled={idx >= questions.length - 1}>
          <span className="hidden sm:inline">Next </span>▶
        </button>
        {session.mode === "tutor" && !completed && !item.submitted && (
          <button className="ml-2 rounded bg-white px-5 py-1.5 text-sm font-bold text-ex-bar disabled:opacity-40" onClick={() => void submitTutor()} disabled={!item.selected}>
            Submit
          </button>
        )}
        <div className="flex-1" />
        {completed ? (
          <>
            <span className="text-sm opacity-80">
              {score.correct}/{questions.length} correct
            </span>
            <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10" onClick={() => router.push("/library")}>
              Library
            </button>
            <button className="rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10" onClick={() => router.push("/review")}>
              Review deck
            </button>
          </>
        ) : (
          <>
            <button className="hidden rounded px-4 py-1.5 text-sm font-semibold hover:bg-white/10 sm:block" onClick={() => router.push("/library")} title="Progress is saved; resume from the Library">
              Suspend
            </button>
            <button className="whitespace-nowrap rounded border border-white/40 px-3 py-1.5 text-sm font-semibold hover:bg-white/10 sm:px-4" onClick={() => setConfirmEnd(true)}>
              End Block
            </button>
          </>
        )}
      </footer>

      <Calculator open={calcOpen} onClose={() => setCalcOpen(false)} />
      <Modal open={confirmEnd} onClose={() => setConfirmEnd(false)} title="End block?" width="max-w-md">
        <p className="text-sm">
          {unanswered > 0 ? `${unanswered} question(s) are unanswered. ` : ""}
          Ending the block locks your answers and opens review with all explanations. Missed questions go to your FSRS review deck.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="rounded-lg border border-app-border px-4 py-2 text-sm" onClick={() => setConfirmEnd(false)}>
            Keep working
          </button>
          <button className="rounded-lg bg-app-accent px-4 py-2 text-sm font-semibold text-white" onClick={() => void endBlock()}>
            End block
          </button>
        </div>
      </Modal>
    </div>
  );
}
