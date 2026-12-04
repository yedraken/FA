"use client";

import { useState } from "react";
import type { EhrTab } from "@/lib/types";
import { HL } from "./Highlight";

/** Free 120-style tabbed chart (History & Physical / Vital Signs / Diagnostic Results). */
export function EhrChartView({ tabs, qid }: { tabs: EhrTab[]; qid: string }) {
  const [active, setActive] = useState(0);
  const tab = tabs[Math.min(active, tabs.length - 1)];
  const ti = Math.min(active, tabs.length - 1);
  return (
    <div className="overflow-hidden rounded-md border border-ex-border" key={qid}>
      <div role="tablist" className="flex flex-wrap border-b border-ex-border bg-ex-panel">
        {tabs.map((t, i) => (
          <button
            key={i}
            role="tab"
            aria-selected={i === ti}
            onClick={() => setActive(i)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${i === ti ? "border-ex-nav-active bg-ex-bg text-ex-text" : "border-transparent text-ex-muted hover:text-ex-text"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="space-y-3 p-4">
        {tab.text &&
          tab.text.split(/\n\s*\n/).map((p, pi) => (
            <p key={pi}>
              <HL unit={`tab:${ti}:p${pi}`} text={p} />
            </p>
          ))}
        {tab.table && (
          <div className="overflow-x-auto">
            <table className="ehr-table">
              <thead>
                <tr>
                  {tab.table[0].map((h, c) => (
                    <th key={c}>
                      <HL unit={`tab:${ti}:r0c${c}`} text={h} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tab.table.slice(1).map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c}>
                        <HL unit={`tab:${ti}:r${r + 1}c${c}`} text={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
