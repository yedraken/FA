"use client";

import { useState } from "react";

export type ExamTheme = "prometric" | "uworld-light" | "uworld-dark";

export function fmtClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function ExamTopBar({
  index,
  total,
  flagged,
  onFlag,
  clockLabel,
  clock,
  clockWarn,
  theme,
  onTheme,
  onLabs,
  labsOpen,
  onTutor,
  tutorOpen,
  onVisuals,
  visualsOpen,
  onCalc,
  fontSize,
  onFont,
  highlighter,
  onHighlighter,
  modeLabel,
  disableFlag,
  onWard,
  wardOpen,
  uncued,
  onUncued,
}: {
  index: number;
  total: number;
  flagged: boolean;
  onFlag: () => void;
  clockLabel: string;
  clock: string;
  clockWarn: boolean;
  theme: ExamTheme;
  onTheme: (t: ExamTheme) => void;
  onLabs: () => void;
  labsOpen: boolean;
  onTutor: () => void;
  tutorOpen: boolean;
  onVisuals: () => void;
  visualsOpen: boolean;
  onCalc: () => void;
  fontSize: number;
  onFont: (n: number) => void;
  highlighter: boolean;
  onHighlighter: () => void;
  modeLabel: string;
  disableFlag?: boolean;
  /** Ward drawer (drills) */
  onWard?: () => void;
  wardOpen?: boolean;
  /** Un-cued mode toggle (tutor mode only) */
  uncued?: boolean;
  onUncued?: () => void;
}) {
  const tool = "flex shrink-0 flex-col items-center gap-0.5 rounded px-1 py-1 text-[10px] hover:bg-white/10 sm:px-2.5 sm:text-[11px]";
  // On small screens the less-used tools, text size and theme move into a "More" menu so nothing is off-screen
  const [moreOpen, setMoreOpen] = useState(false);
  const menuItem = "flex flex-col items-center gap-1 rounded-lg px-2 py-2 text-[11px] hover:bg-white/10";
  const pick = (fn?: () => void) => () => {
    setMoreOpen(false);
    fn?.();
  };
  return (
    <header className="pt-safe relative flex min-h-14 shrink-0 items-center gap-1.5 bg-ex-bar px-2 py-1 text-ex-bar-text sm:gap-4 sm:px-4">
      <div className="shrink-0 leading-tight">
        <div className="text-sm font-semibold">
          <span className="hidden sm:inline">Item </span>
          {index + 1}
          <span className="sm:hidden">/</span>
          <span className="hidden sm:inline"> of </span>
          {total}
        </div>
        <div className="hidden max-w-56 truncate text-[11px] opacity-75 sm:block">{modeLabel}</div>
      </div>
      <label className={`flex items-center gap-1.5 rounded px-1 py-1 text-sm sm:gap-2 sm:px-2 ${disableFlag ? "opacity-60" : "cursor-pointer hover:bg-white/10"}`}>
        <input type="checkbox" checked={flagged} onChange={onFlag} disabled={disableFlag} className="h-4 w-4 accent-red-500" />
        <span className={flagged ? "font-semibold text-red-300" : ""}>⚑<span className="hidden sm:inline"> Mark</span></span>
      </label>
      <div className="flex-1" />
      <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto sm:gap-1">
        <button className={tool} onClick={onHighlighter} aria-pressed={highlighter} title="Select text in the question to highlight; click a highlight to remove it">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className={`h-4 w-4 ${highlighter ? "text-yellow-300" : "opacity-80"}`} aria-hidden="true">
            <path d="M13.5 3.5l3 3-8.5 8.5-3.5.5.5-3.5 8.5-8.5z" />
          </svg>
          Highlight
        </button>
        <button className={`${tool} hidden sm:flex ${visualsOpen ? "bg-white/15" : ""}`} onClick={onVisuals} title="Search your Media Reservoir or free online medical images">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4" aria-hidden="true">
            <rect x="2.5" y="3.5" width="15" height="13" rx="1.8" />
            <path d="M5.5 13l3-3.5 2.5 2.5 2-2 2.5 3" />
            <circle cx="7" cy="7.5" r="1" />
          </svg>
          Visuals
        </button>
        <button className={`${tool} ${tutorOpen ? "bg-white/15" : ""}`} onClick={onTutor} title="Socratic tutor: guided reasoning before you answer, debrief after">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4" aria-hidden="true">
            <path d="M3 7.5L10 4l7 3.5-7 3.5-7-3.5z" />
            <path d="M5.5 9v4.5c0 1.2 2 2.2 4.5 2.2s4.5-1 4.5-2.2V9" />
          </svg>
          Tutor
        </button>
        {onWard && (
          <button className={`${tool} hidden sm:flex ${wardOpen ? "bg-white/15" : ""}`} onClick={onWard} title="Ward drills: causal dominoes & DDx, write an A&P, SCT, pre/post odds">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4" aria-hidden="true">
              <rect x="3" y="4" width="14" height="12" rx="2" />
              <path d="M10 7v6M7 10h6" />
            </svg>
            Ward
          </button>
        )}
        {onUncued && (
          <button className={`${tool} hidden sm:flex`} onClick={onUncued} aria-pressed={uncued} title="Un-cued: hide the options until you commit a problem representation, leading diagnosis and next step">
            <span className={`text-base leading-none ${uncued ? "text-yellow-300" : "opacity-70"}`}>◌</span>
            Un-cued
          </button>
        )}
        <button className={`${tool} ${labsOpen ? "bg-white/15" : ""}`} onClick={onLabs} aria-label="Lab Values">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4" aria-hidden="true">
            <path d="M7.5 3h5M8.5 3v4.5L4.5 15a1.5 1.5 0 001.3 2.2h8.4a1.5 1.5 0 001.3-2.2l-4-7.5V3" />
          </svg>
          <span className="sm:hidden">Labs</span>
          <span className="hidden sm:inline">Lab Values</span>
        </button>
        <button className={tool} onClick={onCalc} aria-label="Calculator">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4" aria-hidden="true">
            <rect x="4" y="2.5" width="12" height="15" rx="1.8" />
            <path d="M6.5 6h7M7 10h1.5M11.5 10H13M7 13.5h1.5M11.5 13.5H13" />
          </svg>
          <span className="sm:hidden">Calc</span>
          <span className="hidden sm:inline">Calculator</span>
        </button>
        <button className={`${tool} md:hidden ${moreOpen ? "bg-white/15" : ""}`} onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen} aria-haspopup="menu" aria-label="More tools">
          <span className="text-base leading-4" aria-hidden="true">⋯</span>
          More
        </button>
        <div className="hidden flex-col items-center gap-0.5 px-1 text-[11px] md:flex">
          <span className="flex gap-0.5">
            <button className="rounded px-1.5 hover:bg-white/10" onClick={() => onFont(Math.max(13, fontSize - 1))} aria-label="Smaller text">
              A−
            </button>
            <button className="rounded px-1.5 hover:bg-white/10" onClick={() => onFont(Math.min(22, fontSize + 1))} aria-label="Larger text">
              A+
            </button>
          </span>
          Text
        </div>
        <label className="hidden flex-col items-center gap-0.5 px-1 text-[11px] md:flex">
          <select
            value={theme}
            onChange={(e) => onTheme(e.target.value as ExamTheme)}
            className="rounded bg-white/10 px-1 py-0.5 text-xs text-ex-bar-text focus:outline-none [&>option]:text-black"
            aria-label="Theme"
          >
            <option value="prometric">NBME Prometric</option>
            <option value="uworld-light">UWorld Light</option>
            <option value="uworld-dark">UWorld Dark</option>
          </select>
          Theme
        </label>
      </div>
      <div className={`shrink-0 text-right leading-tight sm:min-w-24 ${clockWarn ? "text-red-300" : ""}`}>
        <div className="font-mono text-lg tabular-nums">{clock}</div>
        <div className="hidden text-[11px] opacity-75 sm:block">{clockLabel}</div>
      </div>

      {moreOpen && (
        <>
          <button type="button" className="fixed inset-0 z-40 cursor-default" aria-label="Close menu" onClick={() => setMoreOpen(false)} />
          <div role="menu" aria-label="More tools" className="absolute right-2 top-full z-50 mt-1 w-64 rounded-xl border border-white/15 bg-ex-bar p-2 text-ex-bar-text shadow-xl md:hidden">
            <div className="grid grid-cols-3 gap-1 sm:hidden">
              <button role="menuitem" className={`${menuItem} ${visualsOpen ? "bg-white/15" : ""}`} onClick={pick(onVisuals)}>
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4" aria-hidden="true">
                  <rect x="2.5" y="3.5" width="15" height="13" rx="1.8" />
                  <path d="M5.5 13l3-3.5 2.5 2.5 2-2 2.5 3" />
                  <circle cx="7" cy="7.5" r="1" />
                </svg>
                Visuals
              </button>
              {onWard && (
                <button role="menuitem" className={`${menuItem} ${wardOpen ? "bg-white/15" : ""}`} onClick={pick(onWard)}>
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4" aria-hidden="true">
                    <rect x="3" y="4" width="14" height="12" rx="2" />
                    <path d="M10 7v6M7 10h6" />
                  </svg>
                  Ward
                </button>
              )}
              {onUncued && (
                <button role="menuitemcheckbox" className={menuItem} onClick={pick(onUncued)} aria-checked={!!uncued}>
                  <span className={`text-base leading-4 ${uncued ? "text-yellow-300" : ""}`} aria-hidden="true">◌</span>
                  Un-cued
                </button>
              )}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 border-t border-white/15 px-1 pt-2 text-xs sm:mt-0 sm:border-0 sm:pt-0">
              <span>Text size</span>
              <span className="flex gap-1">
                <button className="min-h-9 rounded-lg px-3 hover:bg-white/10" onClick={() => onFont(Math.max(13, fontSize - 1))} aria-label="Smaller text">
                  A−
                </button>
                <button className="min-h-9 rounded-lg px-3 hover:bg-white/10" onClick={() => onFont(Math.min(22, fontSize + 1))} aria-label="Larger text">
                  A+
                </button>
              </span>
            </div>
            <label className="mt-1 flex items-center justify-between gap-2 px-1 text-xs">
              <span>Theme</span>
              <select
                value={theme}
                onChange={(e) => {
                  onTheme(e.target.value as ExamTheme);
                  setMoreOpen(false);
                }}
                className="min-h-9 rounded-lg bg-white/10 px-2 text-xs text-ex-bar-text focus:outline-none [&>option]:text-black"
              >
                <option value="prometric">NBME Prometric</option>
                <option value="uworld-light">UWorld Light</option>
                <option value="uworld-dark">UWorld Dark</option>
              </select>
            </label>
          </div>
        </>
      )}
    </header>
  );
}
