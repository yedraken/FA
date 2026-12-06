"use client";
// Inline Ward drawer in the exam view: dominoes & DDx, blank-page A&P, SCT and pre/post odds — without leaving the block.

import { useMemo, useState } from "react";
import type { Question } from "@/lib/types";
import { ClinicalChainPanel } from "./ClinicalChainPanel";
import { BayesDrill, BlankPageDrill, SctDrill, subjectFromQuestion } from "./Drills";

export type WardTab = "links" | "synthesis" | "sct" | "bayes";

const TABS: [WardTab, string][] = [
  ["links", "🔗 Dominoes & DDx"],
  ["synthesis", "✍️ Write A&P"],
  ["sct", "⚖️ SCT"],
  ["bayes", "📊 Pre/Post odds"],
];

export function WardDrawer({ q, tab, onTab, locked, onClose }: { q: Question; tab: WardTab; onTab: (t: WardTab) => void; locked?: string; onClose: () => void }) {
  const subject = useMemo(() => subjectFromQuestion(q), [q]);
  const [seen] = useState(() => new Set<WardTab>());
  seen.add(tab);
  return (
    <aside className="pt-safe pb-safe fixed inset-0 z-40 flex flex-col bg-ex-bg text-ex-text lg:static lg:inset-auto lg:z-auto lg:w-[460px] lg:shrink-0 lg:border-l lg:border-ex-border lg:p-0" aria-label="Ward drills">
      <div className="flex items-center gap-2 bg-ex-bar px-3 py-2 text-ex-bar-text">
        <span className="text-sm font-semibold">🏥 Ward</span>
        <span className="flex-1" />
        <button type="button" onClick={onClose} className="rounded px-2 text-sm hover:bg-white/10" aria-label="Close ward drawer">
          ✕
        </button>
      </div>
      {locked ? (
        <div className="p-5 text-sm text-ex-muted">{locked}</div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1 border-b border-ex-border bg-ex-panel px-2 py-1.5" role="tablist">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => onTab(id)}
                className={`rounded px-2 py-1 text-xs font-medium ${tab === id ? "bg-ex-nav-active text-white" : "text-ex-muted hover:text-ex-text"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="thin-scroll flex-1 overflow-y-auto p-3">
            {/* keep drills mounted once opened so switching tabs doesn't lose your work */}
            {seen.has("links") && (
              <div hidden={tab !== "links"}>
                <ClinicalChainPanel topic={subject.topic} context={subject.context} system={q.system} exam={subject.exam} questionId={q.id} theme="exam" />
              </div>
            )}
            {seen.has("synthesis") && (
              <div hidden={tab !== "synthesis"}>
                <BlankPageDrill subject={subject} theme="exam" />
              </div>
            )}
            {seen.has("sct") && (
              <div hidden={tab !== "sct"}>
                <SctDrill subject={subject} theme="exam" />
              </div>
            )}
            {seen.has("bayes") && (
              <div hidden={tab !== "bayes"}>
                <BayesDrill subject={subject} theme="exam" />
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
