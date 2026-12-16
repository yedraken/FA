"use client";
import { loadStudy, planStudy } from "@/lib/planner";
import { useEffect, useState } from "react";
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
}: {
  block: Block;
  questions: Question[];
  start: () => void;
  ready: string[];
  toggle: (id: string) => void;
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
  const brief = block.readiness ?? localOverview(points);
  const priority = (b: (typeof brief.bigIdeas)[number]) =>
    weak.has(b.title) || b.relatedFactIds.some((id) => weak.has(id));
  const [part, set] = useState(0);
  const checks = brief?.readinessChecks || [];
  return (
    <main className="min-h-dvh bg-app-bg px-3 pb-28 text-app-text">
      <div className="mx-auto max-w-3xl space-y-4">
        <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-app-bg py-3">
          <h1 className="text-xl font-bold">Big Ideas</h1>
          <button className={btn.primary} onClick={start}>
            Continue to questions →
          </button>
        </header>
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
            <p className="whitespace-pre-line">{brief.summary}</p>
            {[...brief.bigIdeas]
              .sort((a, b) => Number(priority(b)) - Number(priority(a)))
              .map((b) => (
                <article
                  key={b.id}
                  className={card + " space-y-3 p-4 [overflow-wrap:anywhere]"}
                >
                  <h2 className="font-semibold">{b.title}</h2>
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
                  <Markdown text={b.corePrinciple} />
                  {b.linksTo.map((l, i) => (
                    <p className="border-l-2 border-app-accent pl-3" key={i}>
                      {l}
                    </p>
                  ))}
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
              {
                (checks.length ? checks : points).filter((c) =>
                  ready.includes(c.id),
                ).length
              }{" "}
              of {checks.length || points.length} ready
            </p>
            <p>
              Try each prompt before revealing the explanation. Mark it ready
              when you can explain it unaided.
            </p>
            {(checks.length
              ? checks
              : points.map((p) => ({
                  id: p.id,
                  conceptTitle: p.title,
                  question: "What would you expect, and why?",
                  quickRefresher: p.fact,
                }))
            ).map((c) => (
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
              set(part === 0 && points.length ? 1 : 2);
              window.scrollTo(0, 0);
            }}
          >
            {part === 0 && points.length ? "Review sources" : "Check readiness"}{" "}
            →
          </button>
        )}
      </div>
    </main>
  );
}
