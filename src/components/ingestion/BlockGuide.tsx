"use client";
import {LessonPrediction} from "../Prediction";
import { loadStudy, planStudy } from "@/lib/planner";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { openSettings } from "../AppShell";
import { hasKey } from "@/lib/ai/client";
import { generateGuide } from "@/lib/ai/service";
import { guideFacts, studyBatches } from "@/lib/readiness";
import { useRef, useEffect, useState } from "react";
import { FACT_KIND_META, type Block, type Question } from "@/lib/types";
import {
  localOverview,
  blockPoints,
  sectionsFor,
  type StudyPoint,
} from "@/lib/readiness";
import { btn, card } from "../ui/buttons";
import { Markdown } from "../ui/Markdown";
export function SourceGuide({ points }: { points: StudyPoint[] }) {
  const sections = sectionsFor(points);
  const [index, go] = useState(0);
  const [filter, set] = useState("all");
  const [recall, hide] = useState(false);
  const i = Math.min(index, sections.length - 1);
  const section = sections[i];
  if (!section) return null;
  const detail = (f: StudyPoint) =>
    ["niche_pearl", "threshold", "contraindication", "mimic"].includes(f.kind);
  const list = section.facts
    .filter((f) => filter === "all" || detail(f) === (filter === "detail"))
    .sort((a, b) => Number(detail(a)) - Number(detail(b)));
  return (
    <div className="min-w-0 space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong>
          {points.length} facts · {sections.length} source groups
        </strong>
        <label className="ml-auto">
          <input
            type="checkbox"
            checked={recall}
            onChange={(e) => hide(e.target.checked)}
          />{" "}
          Hide explanations for recall
        </label>
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Previous source"
          disabled={!i}
          className={btn.secondary}
          onClick={() => go(i - 1)}
        >
          ←
        </button>
        <select
          aria-label="Review source"
          className="min-w-0 flex-1 rounded border border-app-border bg-app-surface p-2"
          value={i}
          onChange={(e) => go(+e.target.value)}
        >
          {sections.map((s, j) => (
            <option key={j} value={j}>
              {j + 1}/{sections.length} · {s.label} ({s.facts.length})
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Next source"
          disabled={i === sections.length - 1}
          className={btn.secondary}
          onClick={() => go(i + 1)}
        >
          →
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {["all", "core", "detail"].map((v, j) => (
          <button
            type="button"
            key={v}
            className={filter === v ? btn.primary : btn.secondary}
            aria-pressed={filter === v}
            onClick={() => set(v)}
          >
            {["All", "Core", "Details"][j]}
          </button>
        ))}
      </div>
      <div key={i + filter + recall} className="space-y-2">
        {!list.length && (
          <p>
            No matching facts in this group. Choose All or move to another
            source.
          </p>
        )}
        {list.map((f) => (
          <details
            key={f.id}
            open={!recall}
            className="rounded-lg border border-app-border p-3 [overflow-wrap:anywhere]"
          >
            <summary className="cursor-pointer font-medium">
              <span className="mr-2 text-xs text-app-accent">
                {FACT_KIND_META[f.kind]?.short || "Concept"}
              </span>
              {f.title}
            </summary>
            <div className="mt-2">
              <Markdown text={f.fact} />
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
export function BlockGuide({
  block,
  questions,
  start,
  ready,
  toggle,
  saveLesson,
}: {
  block: Block;
  questions: Question[];
  start: () => void;
  ready: string[];
  toggle: (id: string) => void;
  saveLesson: (data: NonNullable<Block["readiness"]>) => Promise<void>;
}) {
  const [weak, setWeak] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    void loadStudy()
      .then((data) => {
        if (!live) return;
        const rows = planStudy(data, block.exam ?? "step1").rows.filter(
          (t) => t.failed.length || t.fading,
        );
        setWeak(
          new Set(
            rows.flatMap((t) =>
              t.qs.flatMap((q) => [
                q.sourceFact.title,
                q.sourceFact.factId || q.id,
              ]),
            ),
          ),
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [block.id, block.exam]);
  const points = blockPoints(questions).sort(
    (a, b) => Number(weak.has(b.title)) - Number(weak.has(a.title)),
  );
  const local = localOverview(points);
  const brief = block.readiness ?? local;
  const facts = guideFacts(blockPoints(questions));
  const batches = studyBatches(facts);
  const [progress, status] = useState("");
  const [error, fail] = useState("");
  const ctrl = useRef<AbortController | null>(null);
  const router = useRouter();
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !document.querySelector('[role="dialog"],dialog[open]')
      )
        router.push("/blocks/");
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [router]);
  useEffect(() => () => ctrl.current?.abort(), []);
  async function build(deep: boolean) {
    if (!hasKey()) {
      openSettings();
      return;
    }
    if (ctrl.current) return;
    const c = new AbortController();
    ctrl.current = c;
    fail("");
    status("Preparing…");
    try {
      const lesson = await generateGuide(
        "",
        facts,
        block.exam ?? "step1",
        deep,
        c.signal,
        (i, n) => status("Building " + i + " of " + n),
      );
      c.signal.throwIfAborted();
      await saveLesson(lesson);
    } catch (e) {
      if (!c.signal.aborted) fail(String(e));
    } finally {
      ctrl.current = null;
      status("");
    }
  }
  function linkedSources(ids: string[]) {
    const keys = new Set(ids);
    return sectionsFor(
      facts.filter((f) => keys.has(f.id) || (!!f.factId && keys.has(f.factId))),
    ).map((s) => s.label);
  }
  const priority = (b: (typeof brief.bigIdeas)[number]) =>
    weak.has(b.title) ||
    b.relatedFactIds.some(
      (id) =>
        weak.has(id) || weak.has(facts.find((f) => f.id === id)?.title ?? ""),
    ) ||
    (!block.readiness && b.linksTo.some((t) => weak.has(t)));
  const [part, set] = useState(0);
  const checks = brief.readinessChecks.length
    ? brief.readinessChecks
    : brief.bigIdeas.map((b) => ({
        id: b.id,
        conceptTitle: b.title,
        question:
          "If the initiating change reversed, what would you predict and why?",
        quickRefresher: b.corePrinciple,
      }));
  return (
    <main className="min-h-dvh bg-app-bg px-3 pb-28 text-app-text">
      <div className="mx-auto max-w-3xl space-y-4">
        <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-app-bg py-3">
          <nav className="flex items-center gap-4 text-sm font-medium text-app-accent">
            <Link href="/blocks/">← Blocks</Link>
            <Link href="/">Home</Link>
          </nav>
          <button className={btn.primary} onClick={start}>
            Continue to questions →
          </button>
        </header>
        <h1 className="text-xl font-bold">Big Ideas</h1>
        <p className="break-words text-sm text-app-muted">
          {block.title} · {questions.length} questions · Tutor
        </p>
        <div className="flex flex-wrap gap-2">
          {["Overview", "By source", "Readiness"].map((name, i) => (
            <button
              key={name}
              className={part === i ? btn.primary : btn.secondary}
              aria-pressed={part === i}
              disabled={(i === 0 && !brief) || (i === 1 && !points.length)}
              onClick={() => set(i)}
            >
              {name}
            </button>
          ))}
        </div>
        {part === 0 && brief && (
          <>
            {facts.length > 0 && (
              <div className={card + " space-y-2 p-3 text-sm"}>
                <p>
                  {block.readiness
                    ? "Saved lesson · Reopening is free"
                    : "Build a mechanism map with transfer questions. Saved to this block."}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {progress ? (
                    <>
                      <span role="status">{progress}</span>
                      <button
                        className={btn.secondary}
                        onClick={() => ctrl.current?.abort()}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className={btn.secondary}
                        onClick={() => build(true)}
                      >
                        {block.readiness ? "Rebuild" : "Map Big Ideas"} · All
                        sources · {batches.length} AI{" "}
                        {batches.length === 1 ? "call" : "calls"}
                      </button>
                      {batches.length > 1 && (
                        <button
                          className={btn.secondary}
                          onClick={() => build(false)}
                        >
                          Short overview · 1 AI call
                          {facts.length > 45 ? " · sample" : ""}
                        </button>
                      )}
                    </>
                  )}
                </div>
                {error && <p role="alert">{error}</p>}
              </div>
            )}
            <p className="whitespace-pre-line">{brief.summary}</p>
            {[...brief.bigIdeas]
              .sort((a, b) => Number(priority(b)) - Number(priority(a)))
              .map((b) => (
                <article
                  key={b.id}
                  className={card + " space-y-3 p-4 [overflow-wrap:anywhere]"}
                >
                  <h2 className="font-semibold">{b.title}</h2>
                  {block.readiness && (
                    <p className="text-xs text-app-muted">
                      {linkedSources(b.relatedFactIds).join(" · ")}
                    </p>
                  )}
                  {priority(b) && (
                    <p className="text-xs text-app-accent">
                      Review first · Previous difficulty
                    </p>
                  )}
                  {b.confidence && (
                    <span className="text-xs font-medium text-app-accent">
                      {b.confidence === "fuzzy" ? "Review first" : b.confidence}
                    </span>
                  )}
                  {(block.exam??"step1")==="step1"&&<LessonPrediction passage={points.filter(p=>b.relatedFactIds.includes(p.factId||p.id)).map(p=>p.fact).join("\n")}/>}
                  <Markdown text={b.corePrinciple} />
                  {!block.readiness ? (
                    <>
                      <p>{checks.find((c) => c.id === b.id)?.quickRefresher}</p>
                      <details>
                        <summary className="cursor-pointer text-app-accent text-sm">
                          Related topics
                        </summary>
                        <p>{b.linksTo.join(" · ")}</p>
                      </details>
                    </>
                  ) : (
                    b.linksTo.map((l, i) => (
                      <p className="border-l-2 border-app-accent pl-3" key={i}>
                        {l}
                      </p>
                    ))
                  )}
                  {b.highYieldTrap && (
                    <p>
                      <b>Watch for </b>
                      {b.highYieldTrap}
                    </p>
                  )}
                </article>
              ))}
          </>
        )}
        {part === 1 && (
          <>
            <p className="text-sm">
              Start with the main mechanism. Then explain which detail would
              change the answer.
            </p>
            <SourceGuide points={points} />
          </>
        )}
        {part === 2 && (
          <section className="space-y-3">
            <p className="font-semibold">
              {checks.filter((c) => ready.includes(c.id)).length} of{" "}
              {checks.length} ready
            </p>
            <p>
              Try each prompt before revealing the explanation. Mark it ready
              when you can explain it unaided.
            </p>
            {checks.map((c) => (
              <article
                key={c.id}
                className={card + " space-y-3 p-4 [overflow-wrap:anywhere]"}
              >
                <b>{c.conceptTitle}</b>
                <p>{c.question}</p>
                <details>
                  <summary className="cursor-pointer text-app-accent">
                    Show explanation
                  </summary>
                  <Markdown text={c.quickRefresher} />
                </details>
                <label className="block py-2">
                  <input
                    type="checkbox"
                    checked={ready.includes(c.id)}
                    onChange={() => toggle(c.id)}
                  />{" "}
                  Ready
                </label>
              </article>
            ))}
          </section>
        )}
        {part < 2 && (
          <button
            className={btn.secondary}
            onClick={() => {
              set(2);
              window.scrollTo(0, 0);
            }}
          >
            Optional readiness check →
          </button>
        )}
      </div>
    </main>
  );
}
