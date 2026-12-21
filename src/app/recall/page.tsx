"use client";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useExam } from "@/lib/exam";
import { openPack } from "@/lib/recallPack";
import { adapt, estimate, nextTask, type Task, type Pace, type Bucket } from "@/lib/micro";
import { DEFAULT_SRS_DAILY_CAPS, gradeRecall, loadSrsDailyCaps, saveSrsDailyCaps } from "@/lib/srs/deck";
import { MISS_REASON_META, type MissReason, type SrsRating } from "@/lib/types";
import { parseLiving, renderLiving } from "@/lib/media/living";
import { Markdown } from "@/components/ui/Markdown";

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* optional preferences */
  }
}
function speak(s: string) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(s);
  const voice = speechSynthesis.getVoices().find((v) => v.localService && v.lang.startsWith("en"));
  if (!voice) return;
  u.voice = voice;
  speechSynthesis.speak(u);
}
const button =
  "min-h-12 rounded-xl border border-app-border px-3 font-medium active:scale-95 disabled:opacity-50";
function Locate({
  item,
  shown,
  answer,
}: {
  item: NonNullable<Task["locate"]>;
  shown: boolean;
  answer: () => void;
}) {
  const [result, setResult] = useState("");
  let scene: ReturnType<typeof parseLiving>, svg: string;
  try {
    scene = parseLiving(item.scene);
    svg = renderLiving(scene, { labels: false, focus: shown ? item.target : undefined });
  } catch {
    return <p>Diagram unavailable. Skip this item.</p>;
  }
  return (
    <div>
      <div
        className="cursor-pointer rounded-xl bg-white [&_svg]:max-h-[44dvh] [&_svg]:w-full"
        dangerouslySetInnerHTML={{ __html: svg }}
        onClick={(e) => {
          const index = (e.target as Element).closest("[data-part]")?.getAttribute("data-part");
          if (index == null || shown) return;
          const part = scene.parts[+index];
          setResult(part.id === item.target ? "Correct" : "You selected " + part.name);
          answer();
        }}
      />
      <p role="status">{shown && result}</p>
    </div>
  );
}
export default function Recall() {
  const exam = useExam();
  return <Feed key={exam} exam={exam} />;
}
function Feed({ exam }: { exam: ReturnType<typeof useExam> }) {
  const key = "fa:recall:" + exam;
  const [tasks, fill] = useState<Task[]>([]),
    [current, set] = useState<Task>(),
    [shown, reveal] = useState(false),
    [error, fail] = useState(""),
    [ready, loaded] = useState(false),
    [busy, wait] = useState(false);
  const [sound, audio] = useState(false),
    [end, until] = useState(0),
    [now, tick] = useState(0),
    [done, total] = useState(0),
    [today, daily] = useState(0),
    [previous, streak] = useState(0),
    [filter, limit] = useState("All"),
    [budget, time] = useState(0),
    [dailyCap, setDailyCap] = useState<number>(DEFAULT_SRS_DAILY_CAPS.maxReviewsPerDay),
    [ignoreCap, setIgnoreCap] = useState(false);
  const pace = useRef<Pace>({}),
    counts = useRef<Partial<Record<Bucket, number>>>({}),
    buriedGroups = useRef<Set<string>>(new Set()),
    started = useRef(0),
    lock = useRef(false),
    touch = useRef(0),
    reasons = useRef<Record<string, MissReason>>({});
  const [retry, refresh] = useState(0);
  const [voiceAvailable, voices] = useState(false);
  const remaining = end ? Math.max(0, Math.ceil((end - now) / 1000)) : Infinity;
  const capReached = !ignoreCap && dailyCap > 0 && today >= dailyCap;
  function pick(pool: Task[], deadline: number, last = "", kind = filter) {
    const candidate = nextTask(
      pool.filter((x) => kind === "All" || x.kind === kind),
      deadline ? Math.max(0, (deadline - Date.now()) / 1000) : Infinity,
      pace.current,
      counts.current,
      last,
      buriedGroups.current,
    );
    set(candidate);
    reveal(false);
    started.current = Date.now();
  }
  // The first card always comes from the full pool, whatever filter was last chosen.
  const pickFirst = useEffectEvent((pool: Task[]) => pick(pool, 0, "", "All"));
  useEffect(() => {
    let active = true;
    pace.current = read(key + ":pace", {});
    reasons.current = read(key + ":why", {});
    buriedGroups.current = new Set();
    loaded(false);
    fail("");
    openPack(exam, reasons.current)
      .then(({ pool, today, previous }) => {
        if (!active) return;
        setDailyCap(loadSrsDailyCaps().maxReviewsPerDay);
        daily(today);
        streak(previous);
        fill(pool);
        pickFirst(pool);
        limit("All");
        time(0);
        until(0);
        loaded(true);
      })
      .catch((e) => {
        if (active) {
          fail(String(e));
          loaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [exam, key, retry]);
  useEffect(() => {
    const synth = window.speechSynthesis;
    function update() {
      voices(!!synth?.getVoices().some((v) => v.localService && v.lang.startsWith("en")));
    }
    function pause() {
      if (document.hidden) synth?.cancel();
      else {
        tick(Date.now());
        started.current = Date.now();
      }
    }
    update();
    synth?.addEventListener("voiceschanged", update);
    document.addEventListener("visibilitychange", pause);
    return () => {
      synth?.removeEventListener("voiceschanged", update);
      document.removeEventListener("visibilitychange", pause);
      synth?.cancel();
    };
  }, []);
  useEffect(() => {
    if (!end) return;
    const timer = setInterval(() => tick(Date.now()), 500);
    return () => clearInterval(timer);
  }, [end]);
  useEffect(() => {
    if (sound && current && !document.hidden) speak(shown ? current.back : current.front);
    else window.speechSynthesis?.cancel();
  }, [sound, shown, current]);
  async function advance(rating?: SrsRating) {
    if (!current || lock.current || (rating && !shown)) return;
    lock.current = true;
    wait(true);
    fail("");
    try {
      if (rating) {
        await gradeRecall(current, rating);
        counts.current[current.bucket] = (counts.current[current.bucket] || 0) + 1;
        // Bury sibling cards from the same question/source during this session so they don't cue each other
        if (current.group) buriedGroups.current.add(current.group);
        pace.current = adapt(pace.current, current, (Date.now() - started.current) / 1000);
        save(key + ":pace", pace.current);
        total((x) => x + 1);
        daily((x) => x + 1);
      }
      const rest = tasks.filter((x) => x.id !== current.id);
      fill(rest);
      pick(rest, end, current.group);
      window.scrollTo(0, 0);
    } catch (e) {
      fail(String(e));
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  useEffect(() => {
    function keypress(e: KeyboardEvent) {
      if (
        e.repeat ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        !current ||
        busy ||
        capReached ||
        (e.target as HTMLElement)?.closest?.("select,textarea,input,details")
      )
        return;
      if (e.code === "Space" && !shown) {
        e.preventDefault();
        reveal(true);
      } else if (shown && /^[1-4]$/.test(e.key)) {
        e.preventDefault();
        void advance(Number(e.key) as SrsRating);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        void advance();
      }
    }
    window.addEventListener("keydown", keypress);
    return () => window.removeEventListener("keydown", keypress);
  });
  return (
    <main
      className="mx-auto max-w-xl space-y-4 px-4 pb-8"
      style={{ paddingTop: "max(16px,env(safe-area-inset-top))" }}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Daily Recall (FSRS)</h1>
          <p className="text-sm text-app-muted">
            {done} this session · {today}
            {dailyCap > 0 ? ` / ${dailyCap} daily cap` : " reviews today"}{" "}
            {today > 0 && <>· {previous + 1} day streak</>}
          </p>
        </div>
        <Link className={button + " inline-flex items-center"} href="/">
          Finish
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          disabled={busy}
          aria-label="Time available"
          value={budget}
          className={button + " bg-app-panel"}
          onChange={(e) => {
            const n = +e.target.value,
              deadline = n ? Date.now() + n * 1000 : 0;
            tick(Date.now());
            time(n);
            until(deadline);
            pick(tasks, deadline);
          }}
        >
          {[0, 10, 30, 60, 180, 300, 600].map((n) => (
            <option key={n} value={n}>
              {!n ? "Until I stop" : n < 60 ? n + " seconds" : n / 60 + " min"}
            </option>
          ))}
        </select>
        <select
          aria-label="Exercise type"
          disabled={busy}
          className={button + " bg-app-panel"}
          value={filter}
          onChange={(e) => {
            limit(e.target.value);
            pick(tasks, end, "", e.target.value);
          }}
        >
          {["All", "Recall", "Cloze", "Differentiate", "Diagram", "Apply"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select
          aria-label="Daily review cap"
          disabled={busy}
          className={button + " bg-app-panel"}
          value={dailyCap}
          onChange={(e) => {
            const nextCap = Number(e.target.value);
            setDailyCap(nextCap);
            setIgnoreCap(false);
            const cur = loadSrsDailyCaps();
            saveSrsDailyCaps({ ...cur, maxReviewsPerDay: nextCap });
          }}
        >
          {[25, 30, 50, 80, 120, 0].map((n) => (
            <option key={n} value={n}>
              {n === 0 ? "Cap: Unlimited" : `Cap: ${n}/day`}
            </option>
          ))}
        </select>
        {voiceAvailable && (
          <button className={button} aria-pressed={sound} onClick={() => audio(!sound)}>
            {sound ? "Mute" : "Read aloud"}
          </button>
        )}
        {!!end && <span className="text-sm tabular-nums">{remaining}s</span>}
      </div>
      {error && (
        <div role="alert">
          {error}{" "}
          <button className={button} onClick={() => refresh((x) => x + 1)}>
            Reload
          </button>
        </div>
      )}
      {!ready ? (
        <p>Preparing saved cards…</p>
      ) : capReached ? (
        <section className="space-y-4 rounded-2xl border border-app-good/40 bg-app-good-soft/30 p-5">
          <h2 className="text-xl font-bold">Daily cap reached ({today}/{dailyCap})</h2>
          <p className="text-sm text-app-muted">
            Protecting your energy after shifts prevents SRS burnout. Your remaining {tasks.length} card(s) will wait cleanly until tomorrow.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => setIgnoreCap(true)}>
              Review extra anyway
            </button>
            <Link className={button + " inline-flex items-center"} href="/">
              Back to Dashboard
            </Link>
          </div>
        </section>
      ) : current ? (
        <div
          className="space-y-4"
          onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            if (touch.current - e.changedTouches[0].clientX > 110 && !current.image) void advance();
          }}
        >
          {current.leech && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
              <span>
                <strong>Leech ({current.card?.lapses} lapses)</strong> — re-anchor the mechanism instead of rote-drilling:
              </span>
              <div className="flex flex-wrap gap-2">
                {current.sourceRef?.docId && current.sourceRef.pdfPage && (
                  <Link
                    href={`/pdf/?doc=${encodeURIComponent(current.sourceRef.docId)}&page=${current.sourceRef.pdfPage}`}
                    className="font-semibold underline"
                  >
                    Open in First Aid p.{current.sourceRef.printedPage ?? current.sourceRef.pdfPage}
                  </Link>
                )}
                <Link
                  href={`/ward/?topic=${encodeURIComponent(current.topic)}&mode=speed_hx`}
                  className="font-semibold underline"
                >
                  3-min Ward case
                </Link>
                <Link href="/notes/" className="font-semibold underline">
                  Review Notes
                </Link>
              </div>
            </div>
          )}
          <article key={current.id} className="space-y-4 rounded-2xl border border-app-border p-5 shadow-sm">
            <div className="flex justify-between text-xs font-bold uppercase tracking-wider text-app-muted">
              <span>
                {current.kind} · {current.bucket}
              </span>
              <span>~{estimate(current, pace.current)}s</span>
            </div>
            {current.locate ? (
              <Locate item={current.locate} shown={shown} answer={() => reveal(true)} />
            ) : (
              current.image?.startsWith("data:image/") && (
                <img
                  alt="Identify the highlighted or hidden part"
                  className="mx-auto max-h-[40dvh] rounded-xl bg-white"
                  src={current.image}
                />
              )
            )}
            <div className="break-words text-xl leading-relaxed">
              <Markdown text={current.front} />
            </div>
            {shown && (
              <div className="space-y-3 border-t border-app-border pt-4" aria-live="polite">
                <div className="text-lg font-semibold">
                  <Markdown text={current.back} />
                </div>
                <p className="text-xs text-app-muted">{current.topic}</p>
                {current.detail && (
                  <details>
                    <summary className="min-h-11 cursor-pointer">Explanation &amp; contrast</summary>
                    <Markdown text={current.detail} />
                  </details>
                )}
                {current.reason && (
                  <label className="block text-sm">
                    Why I missed it{" "}
                    <select
                      className={button + " bg-app-panel"}
                      defaultValue={current.reason}
                      onChange={(e) => {
                        const why = e.target.value as MissReason;
                        reasons.current[current.group] = why;
                        save(key + ":why", reasons.current);
                        const target =
                          why === "misread" ? "Apply" : why === "knowledge" ? "Recall" : "Differentiate";
                        fill(
                          tasks.map((t) =>
                            t.group === current.group
                              ? { ...t, reason: why, priority: t.kind === target ? 20 : 0 }
                              : t,
                          ),
                        );
                      }}
                    >
                      {Object.entries(MISS_REASON_META).map(([v, m]) => (
                        <option value={v} key={v}>
                          {m.short}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </article>
          <div
            className="sticky bottom-0 space-y-2 rounded-xl bg-app-surface pt-2"
            style={{ paddingBottom: "max(12px,env(safe-area-inset-bottom))" }}
          >
            {!shown ? (
              <button
                disabled={busy}
                onClick={() => reveal(true)}
                className="min-h-14 w-full rounded-xl bg-teal-700 font-bold text-white"
              >
                Reveal answer
              </button>
            ) : (
              <div className="grid grid-cols-4 gap-1">
                {["Again", "Hard", "Good", "Easy"].map((x, i) => (
                  <button
                    key={x}
                    disabled={busy}
                    className={
                      "min-h-14 rounded-xl text-sm font-bold text-white " +
                      ["bg-rose-700", "bg-amber-800", "bg-teal-700", "bg-blue-700"][i]
                    }
                    onClick={() => advance((i + 1) as SrsRating)}
                  >
                    {x}
                  </button>
                ))}
              </div>
            )}
            <button className="min-h-11 w-full text-sm" disabled={busy} onClick={() => advance()}>
              Skip without grading →
            </button>
          </div>
          <p className="text-center text-xs text-app-muted">
            Space to reveal · 1–4 to rate · Swipe left or → to skip text
          </p>
        </div>
      ) : (
        <section className="space-y-4 py-6">
          <h2 className="text-xl font-bold">
            {tasks.length ? "No more cards fit your selection." : "All caught up for now."}
          </h2>
          <p>Grades are saved on this device. Short exercises leave the full case on its own schedule.</p>
          <button className={button} onClick={() => refresh((x) => x + 1)}>
            Check all due cards
          </button>{" "}
          <Link className="underline" href="/quick/">
            Quick Study
          </Link>{" "}
          ·{" "}
          <Link className="underline" href="/review/">
            Full review
          </Link>
        </section>
      )}
    </main>
  );
}
