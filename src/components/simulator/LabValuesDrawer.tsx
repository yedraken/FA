"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { USMLE_LAB_SECTIONS, searchLabs } from "@/lib/data/usmleLabValues";
import { LAB_CONVERSIONS, convertLabValue, setLabUnits, useLabUnits } from "@/lib/units";

/** Side panel (sits beside the stem, never over it) with US Conventional & UK (SI) reference ranges + quick converter. */
export function LabValuesDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const units = useLabUnits();
  const [query, setQuery] = useState("");
  const [section, setSection] = useState(USMLE_LAB_SECTIONS[0].id);
  const [showBoth, setShowBoth] = useState(true);
  const [convOpen, setConvOpen] = useState(false);
  const [convId, setConvId] = useState(LAB_CONVERSIONS[0].id);
  const [convVal, setConvVal] = useState("");
  const [convFrom, setConvFrom] = useState<"us" | "uk">(units);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  const results = useMemo(() => (query.trim() ? searchLabs(query) : USMLE_LAB_SECTIONS.filter((s) => s.id === section)), [query, section]);
  const convSpec = LAB_CONVERSIONS.find((c) => c.id === convId) ?? LAB_CONVERSIONS[0];
  const convOut = convVal.trim() !== "" ? convertLabValue(convSpec.id, Number(convVal), convFrom) : null;

  if (!open) return null;

  const isUk = units === "uk";

  return (
    <aside
      className="pt-safe pb-safe fixed inset-0 z-40 flex flex-col bg-ex-bg text-ex-text lg:static lg:inset-auto lg:z-auto lg:w-[400px] lg:shrink-0 lg:border-l lg:border-ex-border lg:p-0"
      aria-label="Lab values"
    >
      <div className="flex items-center justify-between gap-2 bg-ex-bar px-3 py-2 text-ex-bar-text">
        <span className="text-sm font-semibold">Lab Values</span>
        <div className="flex items-center rounded bg-white/10 p-0.5 text-[11px] font-semibold" role="radiogroup" aria-label="Reference range system">
          <button
            type="button"
            role="radio"
            aria-checked={!isUk}
            onClick={() => setLabUnits("us")}
            className={`rounded px-2 py-0.5 transition ${!isUk ? "bg-white text-ex-bar" : "text-white/80 hover:text-white"}`}
          >
            US
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isUk}
            onClick={() => setLabUnits("uk")}
            className={`rounded px-2 py-0.5 transition ${isUk ? "bg-white text-ex-bar" : "text-white/80 hover:text-white"}`}
          >
            UK (SI)
          </button>
        </div>
        <button type="button" onClick={onClose} className="rounded px-2 py-0.5 text-sm hover:bg-white/10" aria-label="Close lab values">
          ✕
        </button>
      </div>
      <div className="space-y-2 border-b border-ex-border p-3">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="Search (e.g. ALT, TSH, Hb, urea, CSF glucose)"
          className="w-full rounded border border-ex-border bg-ex-bg px-2.5 py-1.5 text-sm text-ex-text focus:outline-none"
        />
        {!query.trim() && (
          <div className="flex flex-wrap gap-1">
            {USMLE_LAB_SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className={`rounded px-2 py-1 text-xs ${section === s.id ? "bg-ex-nav-active text-white" : "bg-ex-panel text-ex-muted hover:text-ex-text"}`}
              >
                {s.title}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ex-muted">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showBoth} onChange={(e) => setShowBoth(e.target.checked)} />
            Show {isUk ? "US conventional" : "UK / SI"} alongside
          </label>
          <button
            type="button"
            onClick={() => setConvOpen((v) => !v)}
            className="font-semibold text-ex-nav-active hover:underline"
          >
            {convOpen ? "Hide converter" : "⇄ US ↔ UK converter"}
          </button>
        </div>
        {convOpen && (
          <div className="space-y-1.5 rounded-md border border-ex-border bg-ex-panel p-2.5 text-xs">
            <div className="flex gap-1.5">
              <select
                value={convId}
                onChange={(e) => setConvId(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                className="min-w-0 flex-1 rounded border border-ex-border bg-ex-bg px-2 py-1 text-ex-text"
                aria-label="Analyte to convert"
              >
                {LAB_CONVERSIONS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setConvFrom((f) => (f === "us" ? "uk" : "us"))}
                className="shrink-0 rounded border border-ex-border bg-ex-bg px-2 py-1 font-semibold text-ex-text"
                title="Swap direction"
              >
                {convFrom === "us" ? "US → UK" : "UK → US"}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="any"
                value={convVal}
                onChange={(e) => setConvVal(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={`Enter ${convFrom === "us" ? convSpec.usUnit : convSpec.ukUnit}`}
                className="w-32 rounded border border-ex-border bg-ex-bg px-2 py-1 text-ex-text"
              />
              <span className="text-ex-muted">{convFrom === "us" ? convSpec.usUnit : convSpec.ukUnit}</span>
              <span className="font-semibold text-ex-text">→ {convOut ? convOut.formatted : "—"}</span>
            </div>
            <div className="text-[11px] text-ex-muted">
              Ref: {convFrom === "us" ? `${convSpec.usNormal} (${convSpec.ukNormal})` : `${convSpec.ukNormal} (${convSpec.usNormal})`}
            </div>
          </div>
        )}
      </div>
      <div className="thin-scroll flex-1 overflow-y-auto p-3 text-[13px]">
        {results.length === 0 && <p className="text-ex-muted">No matching lab values.</p>}
        {results.map((s) => (
          <div key={s.id} className="mb-4">
            {query.trim() && <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-ex-muted">{s.title}</h3>}
            {s.groups.map((g, gi) => (
              <table key={gi} className="mb-3 w-full border-collapse">
                <thead>
                  {g.title && (
                    <tr>
                      <th colSpan={showBoth ? 3 : 2} className="bg-ex-panel px-2 py-1 text-left text-xs font-semibold">
                        {g.title}
                      </th>
                    </tr>
                  )}
                  <tr className="border-b border-ex-border text-[11px] text-ex-muted">
                    <th className="py-1 pr-2 text-left font-medium">Test</th>
                    <th className="py-1 pr-2 text-left font-semibold text-ex-text">{isUk ? "UK (SI)" : "US (Conv.)"}</th>
                    {showBoth && <th className="py-1 text-left font-medium">{isUk ? "US (Conv.)" : "UK (SI)"}</th>}
                  </tr>
                </thead>
                <tbody>
                  {g.values.map((v) => {
                    const primary = isUk ? v.si : v.conventional;
                    const secondary = isUk ? v.conventional : v.si;
                    return (
                      <tr key={v.test} className="border-b border-ex-border align-top">
                        <td className="py-1 pr-2">{v.test}</td>
                        <td className="py-1 pr-2 font-medium">{primary}</td>
                        {showBoth && <td className="py-1 text-ex-muted">{secondary}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ))}
          </div>
        ))}
        <p className="mt-2 text-[11px] text-ex-muted">
          {isUk
            ? "Showing UK / SI reference intervals first (toggle US at the top for NBME conventional units)."
            : "Reference ranges as published on the NBME laboratory values sheet (toggle UK (SI) at the top for SI units)."}
        </p>
      </div>
    </aside>
  );
}
