"use client";
import {locatedDiagram} from "@/lib/media/living"
import {Suggestion} from "@/components/Plan";
import Link from "next/link";
import { useRef, useState, useEffect } from "react";
import { getAll, getOne } from "@/lib/db/qbankDb";
import { addCard, recordReview, syncMistakeCards } from "@/lib/srs/deck";
import { buildQueue } from "@/lib/quick";
import {
  maskClozeFront,
  revealClozeAnswer,
} from "@/lib/flashcards/medicalPipeline";
import { Markdown } from "@/components/ui/Markdown";
import { btn, card } from "@/components/ui/buttons";
import { DECK_CHANGED_EVENT } from "@/components/AppShell";
import { ReviewTabs } from "@/components/review/ReviewTabs";
import { Usage } from "@/components/Usage";
import type { SrsRating } from "@/lib/types";
import {useExam} from "@/lib/exam";
import {planStudy} from "@/lib/planner";
type Progress = {
  minutes: number;
  done: string[];
  shown: boolean;
  until: number;
  remaining?: string[];
};
export default function QuickStudy() {
  const exam=useExam();
  const [includeAll,include]=useState(false);
  const key="fa:quick-progress:"+(includeAll?"all":exam);
  const [queue, setQueue] = useState<ReturnType<typeof buildQueue>>([]);
  const [session, setSession] = useState<Progress>();
  const [saved, setSaved] = useState<Progress>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    touch = useRef([0, 0]);
  useEffect(() => {
    try {
      setSaved(undefined);setSession(undefined);setQueue([]);
      const s = JSON.parse(localStorage.getItem(key) || "null");
      if (Array.isArray(s?.done) && s.remaining?.length) setSaved(s);
    } catch {}
  }, [key]);
  function persist(s: Progress) {
    setSession(s);
    setSaved(s);
    try {
      localStorage.setItem(key, JSON.stringify(s));
    } catch {
      setError("Session resume unavailable on this device.");
    }
  }
  async function start(minutes: number, prior?: Progress) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await syncMistakeCards();
      const data = await Promise.all([
        getAll("questions"),
        getAll("flashcards"),
        getAll("cards"),
        getAll("reviewLogs"),
        getAll("sessions"),
        getAll("wardEncounters"),
      ] as const);
      const done = new Set(prior?.done);
      const [questions,flash,cards,logs,sessions,ward]=data
      const plan=planStudy({questions,flash,cards,logs,sessions,ward},includeAll?"all":exam)
      const available = buildQueue(minutes,plan.questions,flash,plan.cards,plan.logs,plan.sessions,plan.ward,Date.now(),plan.rows).filter(
        (t) => !done.has(t.id),
      );
      const byId = new Map(available.map((t) => [t.id, t]));
      const tasks = prior?.remaining
        ? prior.remaining.flatMap((id) => byId.get(id) ?? [])
        : available;
      setQueue(tasks);
      persist({
        ...prior,
        minutes,
        done: [...done],
        remaining: tasks.map((t) => t.id),
        shown:
          !!prior?.shown &&
          tasks.length > 0 &&
          prior.remaining?.[0] === tasks[0].id,
        until: prior?.until || (minutes ? Date.now() + 60000 * minutes : 0),
      });
    } catch (e) {
      setError(String(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const t = queue[0];
  async function grade(rating: SrsRating) {
    if (lock.current || !session?.shown || !t) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const c = t.card
        ? await getOne("cards", t.card.id)
        : t.q
          ? await addCard(t.q.id, "manual")
          : undefined;
      if (c && !c.suspended && (!t.card || c.due === t.card.due)) {
        await recordReview(c, rating);
        window.dispatchEvent(new Event(DECK_CHANGED_EVENT));
      }
      const done = [...session.done, t.id];
      const rest = queue.slice(1);
      if (!session.minutes && !rest.length) {
        lock.current = false;
        await start(0, {
          ...session,
          done,remaining:undefined,
        });
        return;
      }
      const next = session.until && Date.now() >= session.until ? [] : rest;
      setQueue(next);
      persist({
        ...session,
        done,
        shown: false,
        remaining: next.map((t) => t.id),
      });
    } catch (e) {
      setError(String(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const cloze = t && revealClozeAnswer(t.front);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">Review</h1>
      {!session && <ReviewTabs />}
      {error && <p role="alert">{error}</p>}
      {!session ? (
        <>
      {!includeAll && <Suggestion place="quick"/>}
      <label className="block text-sm"><input type="checkbox" checked={includeAll} disabled={busy} onChange={e=>include(e.target.checked)}/> Include all exams and unassigned cards</label>
          <p>
            Pick how long you have. A session mixes due cards, questions you
            missed and clinical decisions from your saved material.
          </p>
          {saved && (
            <button
              disabled={busy}
              className={btn.primary}
              onClick={() => start(saved.minutes, saved)}
            >
              Resume · {saved.done.length} completed
            </button>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              "1 min · Recall",
              "3 min · Diagram & recall",
              "5 min · Clinical decisions",
              "10 min · Mixed review",
              "Continuous · Until caught up",
            ].map((label, i) => (
              <button
                disabled={busy}
                key={label}
                className={card + " study-duration p-4 text-left font-semibold last:sm:col-span-2"}
                onClick={() => start([1, 3, 5, 10, 0][i])}
              >
                <span className="block text-xl text-app-accent">{label.split(" · ")[0]}</span><span className="text-sm">{label.split(" · ")[1]} →</span>
              </button>
            ))}
          </div>
          <Usage />
        </>
      ) : !t ? (
        <section className={card + " space-y-4 p-5"}>
          {session.done.length>0&&<div className="text-sm font-semibold text-app-good">Session complete ✓</div>}
          <h2>
            {session.done.length
              ? session.done.length + " completed"
              : "No eligible reviews yet. Answer a question or create flashcards first."}
          </h2>
          <button
            className={btn.primary}
            onClick={() => {
              setSession(undefined);
              setSaved(undefined);
              localStorage.removeItem(key);
            }}
          >
            Finish
          </button>
          <Link href="/stats/" className="ml-3 text-sm text-app-accent">See progress →</Link>
        </section>
      ) : (
        <>
          <div className="flex justify-between">
            <strong>
              {t.kind} · {session.done.length} done
            </strong>
            <button disabled={busy} onClick={() => setSession(undefined)}>
              Pause
            </button>
          </div>
          <progress aria-label="Session progress" className="study-progress" max={session.done.length+queue.length} value={session.done.length}/>
          <section
            className={card + " space-y-4 p-5"}
            style={{ touchAction: "pan-y" }}
            onTouchStart={(e) => {
              touch.current = [e.touches[0].clientX, e.touches[0].clientY];
            }}
            onTouchEnd={(e) => {
              const x = e.changedTouches[0].clientX - touch.current[0],
                y = e.changedTouches[0].clientY - touch.current[1];
              if (
                session.shown &&
                !t.wardId &&
                (t.q || t.card) &&
                Math.abs(x) > Math.max(85, 2 * Math.abs(y))
              )
                void grade(x > 0 ? 3 : 1);
            }}
          >
            {t.image?.startsWith("data:image/") && (
              <img src={session.shown&&t.locate?locatedDiagram(t.locate,t.image):t.image} alt="Find the missing label" />
            )}
            <Markdown
              text={
                session.shown
                  ? cloze!.revealedMarkdown
                  : maskClozeFront(t.front)
              }
            />
            {session.shown && (
              <div className="border-t pt-4">
                <Markdown
                  text={
                    t.back === t.front ? cloze!.answers.join(" · ") : t.back
                  }
                />
                {t.wardId && (
                  <Link href={"/ward/?id=" + encodeURIComponent(t.wardId)}>
                    Review patient →
                  </Link>
                )}
              </div>
            )}
          </section>
          <div className="sticky bottom-20 bg-app-bg py-2">
            {!session.shown ? (
              <button
                className={btn.primary + " w-full min-h-12"}
                onClick={() => persist({ ...session, shown: true })}
              >
                Reveal
              </button>
            ) : t.card || t.q ? (
              <>
                <div className="grid grid-cols-4 gap-2">
                  {["Again", "Hard", "Good", "Easy"].map((s, i) => (
                    <button
                      key={s}
                      disabled={busy}
                      className={
                        (i === 2 ? btn.primary : btn.secondary) + " min-h-12"
                      }
                      onClick={() => grade((i + 1) as SrsRating)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-center text-xs">
                  Swipe left for Again · right for Good
                </p>
              </>
            ) : (
              <button
                className={btn.primary}
                disabled={busy}
                onClick={() => grade(3)}
              >
                Continue
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
