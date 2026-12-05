"use client";

import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { evaluate, formatResult } from "@/lib/util/calc";

const KEYS = ["(", ")", "%", "C", "7", "8", "9", "÷", "4", "5", "6", "×", "1", "2", "3", "−", "0", ".", "=", "+"];

export function Calculator({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [expr, setExpr] = useState("");
  const [result, setResult] = useState<string>("0");
  const [pos, setPos] = useState({ x: 0, y: 0 });
  if (!open) return null;

  const press = (k: string) => {
    if (k === "C") {
      setExpr("");
      setResult("0");
    } else if (k === "=") {
      try {
        const v = formatResult(evaluate(expr));
        setResult(v);
        setExpr(v);
      } catch (e) {
        setResult((e as Error).message);
      }
    } else setExpr((x) => x + k);
  };

  const startDrag = (e: ReactMouseEvent) => {
    const sx = e.clientX - pos.x;
    const sy = e.clientY - pos.y;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const move = (ev: MouseEvent) => {
      const nextX = Math.max(-vw + 280, Math.min(12, ev.clientX - sx));
      const nextY = Math.max(-52, Math.min(vh - 280, ev.clientY - sy));
      setPos({ x: nextX, y: nextY });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <div
      className="fixed right-3 top-16 z-40 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-ex-border bg-ex-bg text-ex-text shadow-2xl sm:right-6"
      style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
      role="dialog"
      aria-label="Calculator"
    >
      <div className="flex cursor-move items-center justify-between bg-ex-bar px-3 py-1.5 text-sm text-ex-bar-text" onMouseDown={startDrag}>
        Calculator
        <button onClick={onClose} className="px-1" aria-label="Close calculator">
          ✕
        </button>
      </div>
      <div className="p-3">
        <input
          value={expr}
          onChange={(e) => setExpr(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") press("=");
            if (e.key === "Escape") onClose();
          }}
          className="w-full rounded border border-ex-border bg-ex-panel px-2 py-1 text-right font-mono text-sm text-ex-text focus:outline-none"
          aria-label="Expression"
        />
        <div className="mt-1 truncate text-right font-mono text-xl" aria-live="polite">
          {result}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {KEYS.map((k) => (
            <button
              key={k}
              onClick={() => press(k)}
              className={`rounded py-2 text-sm font-semibold ${k === "=" ? "bg-ex-nav-active text-white" : "bg-ex-panel hover:brightness-95"}`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
