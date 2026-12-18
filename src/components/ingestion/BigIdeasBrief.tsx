"use client";
import {LessonPrediction} from "../Prediction";

import { SourceGuide } from "./BlockGuide";
import { studyBatches, sectionsFor } from "@/lib/readiness";
import { useState, useEffect, useRef } from "react";
import { openSettings } from "@/components/AppShell";
import { btn, card } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { generateGuide } from "@/lib/ai/service";
import type {
  BigIdeaConfidence,
  BigIdeasBriefData,
  Exam,
  ExtractedFact,
} from "@/lib/types";

const CONFIDENCE_OPTIONS: {
  id: BigIdeaConfidence;
  label: string;
  hint: string;
  activeCls: string;
}[] = [
  {
    id: "priority",
    label: "★ Priority",
    hint: "Test these concepts first in the block",
    activeCls:
      "border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300",
  },
  {
    id: "fuzzy",
    label: "Fuzzy (teach first)",
    hint: "Promote linked facts to Core Big Ideas so they are tested clearly before niche twists",
    activeCls: "border-sky-500 bg-sky-500/15 text-sky-800 dark:text-sky-300",
  },
  {
    id: "solid",
    label: "✓ Solid",
    hint: "Already comfortable — lower priority compared to Priority/Fuzzy ideas",
    activeCls:
      "border-emerald-500 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  },
];

/**
 * Applies Big Idea confidence tags ("priority", "fuzzy", "solid") onto ExtractedFact[]
 * so the user's self-assessment directly steers block ordering and Core vs Niche emphasis.
 */
export function applyBigIdeasToFacts(
  facts: ExtractedFact[],
  brief: BigIdeasBriefData,
): ExtractedFact[] {
  const priorityIds = new Set<string>();
  const fuzzyIds = new Set<string>();
  const solidIds = new Set<string>();

  for (const bi of brief.bigIdeas) {
    for (const fid of bi.relatedFactIds) {
      if (bi.confidence === "priority") priorityIds.add(fid);
      else if (bi.confidence === "fuzzy") fuzzyIds.add(fid);
      else if (bi.confidence === "solid") solidIds.add(fid);
    }
  }

  let nextPriorityRank = 1;
  const rankMap = new Map<string, number>();
  // Priority concepts first, then Fuzzy concepts next
  for (const f of facts) {
    if (priorityIds.has(f.id)) rankMap.set(f.id, nextPriorityRank++);
  }
  for (const f of facts) {
    if (!rankMap.has(f.id) && fuzzyIds.has(f.id))
      rankMap.set(f.id, nextPriorityRank++);
  }

  return facts.map((f) => {
    const rank = rankMap.get(f.id);
    if (priorityIds.has(f.id)) {
      return { ...f, selected: true, starred: true, priority: rank };
    }
    if (fuzzyIds.has(f.id)) {
      // Scaffold fuzzy Step 1 niche facts as big_concept so foundations are tested cleanly first
      const scaffoldKind =
        f.kind === "niche_pearl" ? ("big_concept" as const) : f.kind;
      return { ...f, selected: true, kind: scaffoldKind, priority: rank };
    }
    if (solidIds.has(f.id)) {
      return { ...f, starred: false, priority: undefined };
    }
    return f;
  });
}

/** Pre-generation Big Ideas Concept Map & Readiness Check panel shown above FactSelector in /create. */
export function BigIdeasBrief({
  sourceText,
  facts,
  exam,
  brief,
  onChangeBrief,
}: {
  sourceText: string;
  facts: ExtractedFact[];
  exam: Exam;
  brief: BigIdeasBriefData | null;
  onChangeBrief: (next: BigIdeasBriefData | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState(false);

  const [depth, setDeep] = useState<boolean>();
  const [progress, setProgress] = useState("");
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const selected = facts.filter((f) => f.selected);
  const batches = studyBatches(selected);
  const deep =
    depth ?? (sectionsFor(selected).length > 1 && batches.length === 1);
  const controls = (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <select
        aria-label="Lesson depth"
        disabled={busy}
        className="rounded border border-app-border bg-app-surface p-2"
        value={deep ? "deep" : "quick"}
        onChange={(e) => setDeep(e.target.value === "deep")}
      >
        <option value="quick">Overview · 1 AI call</option>
        <option value="deep">Detailed · {batches.length} AI calls</option>
      </select>
      {busy && (
        <button
          className={btn.ghost}
          type="button"
          onClick={() => ctrl.current?.abort()}
        >
          Cancel
        </button>
      )}
      <span className="text-xs text-app-muted" role="status">
        {busy
          ? progress
          : deep
            ? "All selected facts in source groups"
            : selected.length > 45
              ? "Samples 45 facts. Detailed includes every page."
              : batches.length > 1
                ? "For full coverage choose Detailed"
                : "Concise overview"}
      </span>
    </div>
  );
  const runMap = async () => {
    if (!hasKey()) {
      openSettings();
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const controller = new AbortController();
      ctrl.current = controller;
      const data = await generateGuide(
        sourceText,
        selected,
        exam,
        deep,
        controller.signal,
        (i, n) => setProgress("Section " + i + " of " + n),
      );
      if (controller.signal.aborted) return;
      onChangeBrief(data);
      setCollapsed(false);
      setRevealedIds(new Set());
    } catch (e) {
      if (!ctrl.current?.signal.aborted) setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setIdeaConfidence = (ideaId: string, confidence: BigIdeaConfidence) => {
    if (!brief) return;
    const next: BigIdeasBriefData = {
      ...brief,
      bigIdeas: brief.bigIdeas.map((b) =>
        b.id === ideaId
          ? {
              ...b,
              confidence: b.confidence === confidence ? undefined : confidence,
            }
          : b,
      ),
    };
    onChangeBrief(next);
  };

  const toggleCheck = (checkId: string) => {
    if (!brief) return;
    onChangeBrief({
      ...brief,
      readinessChecks: brief.readinessChecks.map((r) =>
        r.id === checkId ? { ...r, checked: !r.checked } : r,
      ),
    });
  };

  const toggleRefresher = (checkId: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(checkId)) next.delete(checkId);
      else next.add(checkId);
      return next;
    });
  };

  const local = (
    <details className={card + " p-3"}>
      <summary className="cursor-pointer font-medium">
        Review by source · {selected.length} facts · No AI
      </summary>
      <div className="mt-3">
        <SourceGuide points={selected} />
      </div>
    </details>
  );
  if (!brief) {
    return (
      <>
        {local}
        <div
          className={`${card} flex flex-wrap items-center justify-between gap-3 border-app-accent/30 bg-app-surface px-4 py-3`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-app-text">
              Big Ideas &amp; readiness
            </div>
            <p className="mt-0.5 text-xs text-app-muted">
              Review mechanisms, connections and common traps. Save the lesson
              with your next block.
            </p>
            {err && <p className="mt-1.5 text-xs text-app-bad">{err}</p>}
          </div>
          {controls}
          <button
            type="button"
            className={btn.secondary}
            disabled={busy || !selected.length}
            onClick={() => void runMap()}
          >
            {busy ? "Mapping Big Ideas…" : "Map Big Ideas First"}
          </button>
        </div>
      </>
    );
  }

  const mapped = new Set(brief.bigIdeas.flatMap((b) => b.relatedFactIds));
  const skipped = sectionsFor(selected).filter(
    (s) => !s.facts.some((f) => mapped.has(f.id)),
  );
  const checkedCount = brief.readinessChecks.filter((r) => r.checked).length;

  return (
    <>
      {local}
      <section className={`${card} overflow-hidden border-app-accent/40`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-app-bg/60 px-4 py-2.5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-app-text">
              Big Ideas Concept Map &amp; Readiness Check (
              {brief.bigIdeas.length} Big Ideas)
            </h3>
            <p className="mt-1 whitespace-pre-line text-sm text-app-muted">
              {brief.summary}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {controls}
            <button
              type="button"
              className={btn.ghost}
              disabled={busy}
              onClick={() => void runMap()}
            >
              {busy ? "Updating…" : "Rebuild lesson"}
            </button>
            <button
              type="button"
              className={btn.ghost}
              onClick={() => setCollapsed((v) => !v)}
            >
              {collapsed ? "Expand" : "Collapse"}
            </button>
          </div>
        </div>

        {!collapsed && (
          <div className="space-y-4 p-4">
            {err && (
              <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-app-bad">
                {err}
              </p>
            )}

            <p className="text-sm text-app-muted">
              Ratings adjust the planned mix for this block. Fuzzy teaches the
              core idea first. Clear a rating to restore the original selection.
            </p>
            <p className="text-xs">
              {skipped.length > 0 && (
                <span className="block text-app-amber">
                  {skipped.length} source groups have no linked idea. Review by
                  source or rebuild with Detailed.
                </span>
              )}
              {selected.filter((f) => mapped.has(f.id)).length} of{" "}
              {selected.length} facts linked to the overview. The source review
              includes every selected fact.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              {brief.bigIdeas.map((bi, idx) => (
                <div
                  key={bi.id}
                  className="flex flex-col justify-between space-y-2 rounded-xl border border-app-border bg-app-surface p-3.5 text-xs"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-app-text">
                        {idx + 1}. {bi.title}
                      </span>
                      {bi.relatedFactIds.length > 0 && (
                        <span className="shrink-0 rounded-full bg-app-bg px-2 py-0.5 text-[10px] text-app-muted">
                          {bi.relatedFactIds.length} linked fact
                          {bi.relatedFactIds.length === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                    {exam==="step1"&&<LessonPrediction passage={selected.filter(f=>bi.relatedFactIds.includes(f.id)).map(f=>f.fact).join("\n")}/>}
                    <p className="text-sm leading-relaxed text-app-text/90">
                      {bi.corePrinciple}
                    </p>
                    {!!bi.relatedFactIds.length && (
                      <details>
                        <summary className="cursor-pointer py-1 text-app-accent">
                          See linked facts
                        </summary>
                        {sectionsFor(
                          selected.filter((f) =>
                            bi.relatedFactIds.includes(f.id),
                          ),
                        ).map((g, i) => (
                          <div className="my-2" key={i}>
                            <strong>{g.label}</strong>
                            {g.facts.map((f) => (
                              <p className="mt-1" key={f.id}>
                                {f.fact}
                              </p>
                            ))}
                          </div>
                        ))}
                      </details>
                    )}
                    {bi.linksTo.length > 0 && (
                      <div className="space-y-1 rounded-lg bg-app-bg/70 px-2.5 py-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-app-muted">
                          How it links
                        </div>
                        <ul className="space-y-0.5 text-[11px] text-app-text">
                          {bi.linksTo.map((link, li) => (
                            <li key={li}>→ {link}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {bi.highYieldTrap && (
                      <div className="text-[11px] text-app-muted">
                        <strong className="text-app-text">Watch for:</strong>{" "}
                        {bi.highYieldTrap}
                      </div>
                    )}
                  </div>

                  {/* Self-assessment toggles steer FactSelector ordering automatically */}
                  <div className="flex flex-wrap items-center gap-1 border-t border-app-border/60 pt-2">
                    {CONFIDENCE_OPTIONS.map((opt) => {
                      const active = bi.confidence === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.hint}
                          onClick={() => setIdeaConfidence(bi.id, opt.id)}
                          className={`min-h-9 rounded-full border px-2 py-1 text-[11px] font-medium transition ${
                            active
                              ? opt.activeCls
                              : "border-app-border bg-app-bg text-app-muted hover:border-app-accent hover:text-app-text"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Check Your Understanding Probes */}
            {brief.readinessChecks.length > 0 && (
              <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-app-text">
                    Check Your Understanding Before Starting ({checkedCount}/
                    {brief.readinessChecks.length} ready)
                  </span>
                  <span className="text-app-muted">
                    Mental check first, then reveal the 2-line refresher if
                    needed
                  </span>
                </div>
                <ul className="space-y-2">
                  {brief.readinessChecks.map((rc) => {
                    const open = revealedIds.has(rc.id);
                    return (
                      <li
                        key={rc.id}
                        className="rounded-lg border border-app-border bg-app-surface px-3 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-0.5 shrink-0"
                            checked={!!rc.checked}
                            onChange={() => toggleCheck(rc.id)}
                            aria-label={`Mark ${rc.conceptTitle} ready`}
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="font-semibold text-app-text">
                              {rc.conceptTitle}:{" "}
                              <span className="font-normal">{rc.question}</span>
                            </div>
                            {open && rc.quickRefresher && (
                              <div className="rounded-md border-l-2 border-app-accent bg-app-bg px-2.5 py-1.5 text-[11px] leading-relaxed text-app-text">
                                {rc.quickRefresher}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleRefresher(rc.id)}
                            className="min-h-10 shrink-0 text-xs font-medium text-app-accent hover:underline"
                          >
                            {open ? "Hide refresher" : "Show refresher"}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
