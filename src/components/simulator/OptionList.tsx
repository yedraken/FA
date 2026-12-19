"use client";

import { useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { Question } from "@/lib/types";

interface Props {
  q: Question;
  selected?: string;
  struck: string[];
  locked: boolean;
  reveal: boolean;
  onSelect: (id: string) => void;
  onToggleStrike: (id: string) => void;
}

function markFor(q: Question, id: string, selected: string | undefined, reveal: boolean) {
  if (!reveal) return null;
  if (id === q.correctChoiceId) return <span className="ml-2 font-bold text-green-600" aria-label="Correct answer">✓</span>;
  if (id === selected) return <span className="ml-2 font-bold text-red-600" aria-label="Your incorrect answer">✗</span>;
  return null;
}

const LONG_PRESS_MS = 500;

/**
 * How an answer's text responds. With a mouse it works like Prometric/UWorld: click (or right-click) crosses it out
 * and the radio selects. On a touch screen, tapping the text selects it and a long press crosses it out.
 */
function useChoiceGestures(locked: boolean, onSelect: (id: string) => void, onToggleStrike: (id: string) => void) {
  const touch = useRef(false);
  const longPressed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return (id: string) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      touch.current = e.pointerType === "touch";
      longPressed.current = false;
      clear();
      if (!touch.current || locked) return;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        timer.current = null;
        longPressed.current = true;
        onToggleStrike(id);
        navigator.vibrate?.(12);
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      // A scroll isn't a long press
      if (timer.current && start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onClick: () => {
      if (locked) return;
      if (longPressed.current) {
        longPressed.current = false;
        return;
      }
      if (touch.current) onSelect(id);
      else onToggleStrike(id);
    },
    onContextMenu: (e: ReactMouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // On a touch screen the long-press timer above already crossed it out
      if (!locked && !touch.current) onToggleStrike(id);
    },
  });
}

/** Shown on touch screens only, while the answer can still change. */
function TouchHint({ locked }: { locked: boolean }) {
  if (locked) return null;
  return <p className="mt-1.5 hidden px-1 text-xs opacity-60 pointer-coarse:block">Tap an answer to choose it · long-press to cross it out</p>;
}

/**
 * Answer choices: radio selects; clicking (or right-clicking) the text crosses it out, like Prometric/UWorld.
 * On touch screens tapping the text selects it and a long press crosses it out.
 */
export function OptionList(p: Props) {
  if (p.q.format === "arrow" && p.q.arrowHeaders?.length) return <ArrowTableOptions {...p} />;
  return <ChoiceList {...p} />;
}

function ChoiceList({ q, selected, struck, locked, reveal, onSelect, onToggleStrike }: Props) {
  const gestures = useChoiceGestures(locked, onSelect, onToggleStrike);
  return (
    <div className="inline-block min-w-[60%]">
      <div role="radiogroup" aria-label="Answer choices" className="rounded-md border border-ex-border p-2">
        {q.choices.map((c) => {
          const isStruck = struck.includes(c.id);
          const correct = reveal && c.id === q.correctChoiceId;
          const wrong = reveal && c.id === selected && c.id !== q.correctChoiceId;
          return (
            <div
              key={c.id}
              className={`flex items-start gap-3 rounded px-2 py-1.5 ${correct ? "bg-green-500/10" : wrong ? "bg-red-500/10" : ""}`}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!locked) onToggleStrike(c.id);
              }}
            >
              <input
                type="radio"
                name={`q-${q.id}`}
                className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[var(--ex-nav-active)] pointer-coarse:mt-0.5 pointer-coarse:h-6 pointer-coarse:w-6"
                checked={selected === c.id}
                disabled={locked}
                onChange={() => onSelect(c.id)}
                aria-label={`Choice ${c.id}`}
              />
              <button
                type="button"
                disabled={locked}
                {...gestures(c.id)}
                className={`flex-1 text-left [-webkit-touch-callout:none] disabled:cursor-default pointer-coarse:select-none ${isStruck ? "struck" : ""}`}
                title={locked ? undefined : "Click to cross out"}
              >
                <span className="font-semibold">{c.id}.</span> {c.text}
              </button>
              {markFor(q, c.id, selected, reveal)}
            </div>
          );
        })}
      </div>
      <TouchHint locked={locked} />
    </div>
  );
}

function ArrowTableOptions({ q, selected, struck, locked, reveal, onSelect, onToggleStrike }: Props) {
  const gestures = useChoiceGestures(locked, onSelect, onToggleStrike);
  return (
    <div className="inline-block">
      <div className="overflow-x-auto rounded-md border border-ex-border">
        <table className="text-center" role="radiogroup" aria-label="Answer choices">
          <thead>
            <tr className="border-b border-ex-border bg-ex-panel text-sm">
              <th className="w-16 px-3 py-2" />
              {q.arrowHeaders!.map((h, i) => (
                <th key={i} className="px-5 py-2 font-semibold">
                  {h}
                </th>
              ))}
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {q.choices.map((c) => {
              const isStruck = struck.includes(c.id);
              const correct = reveal && c.id === q.correctChoiceId;
              const wrong = reveal && c.id === selected && c.id !== q.correctChoiceId;
              return (
                <tr
                  key={c.id}
                  className={`border-b border-ex-border last:border-0 ${correct ? "bg-green-500/10" : wrong ? "bg-red-500/10" : ""}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!locked) onToggleStrike(c.id);
                  }}
                >
                  <td className="px-3 py-2 text-left">
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`q-${q.id}`}
                        className="h-4 w-4 accent-[var(--ex-nav-active)] pointer-coarse:h-6 pointer-coarse:w-6"
                        checked={selected === c.id}
                        disabled={locked}
                        onChange={() => onSelect(c.id)}
                        aria-label={`Choice ${c.id}`}
                      />
                      <span className="font-semibold">{c.id}</span>
                    </label>
                  </td>
                  {(c.cells ?? []).map((cell, i) => (
                    <td
                      key={i}
                      className={`cursor-pointer px-5 py-2 text-xl leading-none [-webkit-touch-callout:none] pointer-coarse:select-none ${isStruck ? "struck" : ""}`}
                      {...gestures(c.id)}
                    >
                      {cell}
                    </td>
                  ))}
                  <td className="pr-3">{markFor(q, c.id, selected, reveal)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TouchHint locked={locked} />
    </div>
  );
}
