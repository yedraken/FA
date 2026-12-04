"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { USMLE_LAB_SECTIONS, searchLabs } from "@/lib/data/usmleLabValues";

/** Side panel (sits beside the stem, never over it) with the USMLE reference ranges. */
export function LabValuesDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState(USMLE_LAB_SECTIONS[0].id);
  const [si, setSi] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  const results = useMemo(() => (query.trim() ? searchLabs(query) : USMLE_LAB_SECTIONS.filter((s) => s.id === section)), [query, section]);
  if (!open) return null;

  return (
    <aside className="fixed inset-0 z-40 flex flex-col bg-ex-bg text-ex-text lg:static lg:inset-auto lg:z-auto lg:w-[380px] lg:shrink-0 lg:border-l lg:border-ex-border" aria-label="Lab values">
      <div className="flex items-center justify-between bg-ex-bar px-3 py-2 text-ex-bar-text">
        <span className="text-sm font-semibold">Lab Values</span>
        <button onClick={onClose} className="rounded px-2 text-sm hover:bg-white/10" aria-label="Close lab values">
          ✕
        </button>
      </div>
      <div className="space-y-2 border-b border-ex-border p-3">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="Search (e.g. ALT, TSH, CSF glucose)"
          className="w-full rounded border border-ex-border bg-ex-bg px-2.5 py-1.5 text-sm text-ex-text focus:outline-none"
        />
        {!query.trim() && (
          <div className="flex flex-wrap gap-1">
            {USMLE_LAB_SECTIONS.map((s) => (
              <button
                key={s.id}
                onClick={() => setSection(s.id)}
                className={`rounded px-2 py-1 text-xs ${section === s.id ? "bg-ex-nav-active text-white" : "bg-ex-panel text-ex-muted hover:text-ex-text"}`}
              >
                {s.title}
              </button>
            ))}
          </div>
        )}
        <label className="flex items-center gap-2 text-xs text-ex-muted">
          <input type="checkbox" checked={si} onChange={(e) => setSi(e.target.checked)} /> Show SI reference intervals
        </label>
      </div>
      <div className="thin-scroll flex-1 overflow-y-auto p-3 text-[13px]">
        {results.length === 0 && <p className="text-ex-muted">No matching lab values.</p>}
        {results.map((s) => (
          <div key={s.id} className="mb-4">
            {query.trim() && <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-ex-muted">{s.title}</h3>}
            {s.groups.map((g, gi) => (
              <table key={gi} className="mb-3 w-full border-collapse">
                {g.title && (
                  <thead>
                    <tr>
                      <th colSpan={si ? 3 : 2} className="bg-ex-panel px-2 py-1 text-left text-xs font-semibold">
                        {g.title}
                      </th>
                    </tr>
                  </thead>
                )}
                <tbody>
                  {g.values.map((v) => (
                    <tr key={v.test} className="border-b border-ex-border align-top">
                      <td className="py-1 pr-2">{v.test}</td>
                      <td className="py-1 pr-2 font-medium">{v.conventional}</td>
                      {si && <td className="py-1 text-ex-muted">{v.si}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        ))}
        <p className="mt-2 text-[11px] text-ex-muted">Reference ranges as published on the NBME laboratory values sheet.</p>
      </div>
    </aside>
  );
}
