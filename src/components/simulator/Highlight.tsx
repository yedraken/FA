"use client";

import { createContext, useCallback, useContext, useRef, type ReactNode } from "react";
import type { Highlight } from "@/lib/types";

/** Merge overlapping/adjacent ranges into a sorted, disjoint list. */
export function mergeRanges(ranges: Highlight[]): Highlight[] {
  const sorted = ranges.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start);
  const out: Highlight[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

interface Ctx {
  get: (unit: string) => Highlight[];
  remove: (unit: string, range: Highlight) => void;
  enabled: boolean;
}

const HlContext = createContext<Ctx>({ get: () => [], remove: () => undefined, enabled: false });

/** A highlightable run of plain text. Offsets are into `text`, so they survive re-renders. */
export function HL({ unit, text, className = "" }: { unit: string; text: string; className?: string }) {
  const { get, remove } = useContext(HlContext);
  const ranges = mergeRanges(get(unit)).map((r) => ({ start: Math.max(0, r.start), end: Math.min(text.length, r.end) }));
  const parts: ReactNode[] = [];
  let pos = 0;
  ranges.forEach((r, i) => {
    if (r.start > pos) parts.push(text.slice(pos, r.start));
    parts.push(
      <mark
        key={i}
        className="hl"
        title="Click to remove highlight"
        onClick={(e) => {
          e.stopPropagation();
          remove(unit, r);
        }}
      >
        {text.slice(r.start, r.end)}
      </mark>,
    );
    pos = r.end;
  });
  if (pos < text.length) parts.push(text.slice(pos));
  return (
    <span data-hl-unit={unit} className={`whitespace-pre-line ${className}`}>
      {parts}
    </span>
  );
}

function offsetWithin(el: Element, node: Node, offset: number): number {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(node, offset);
  return r.toString().length;
}

/**
 * Wraps highlightable content: releasing a text selection highlights it (across several units if needed).
 */
export function HighlightArea({
  highlights,
  onChange,
  enabled,
  children,
}: {
  highlights: Record<string, Highlight[]>;
  onChange: (next: Record<string, Highlight[]>) => void;
  enabled: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const hlRef = useRef(highlights);
  hlRef.current = highlights;

  const get = useCallback((unit: string) => hlRef.current[unit] ?? [], []);
  const remove = useCallback(
    (unit: string, range: Highlight) => {
      const cur = mergeRanges(hlRef.current[unit] ?? []);
      onChange({ ...hlRef.current, [unit]: cur.filter((r) => r.end <= range.start || r.start >= range.end) });
    },
    [onChange],
  );

  const onMouseUp = () => {
    if (!enabled) return;
    const sel = window.getSelection();
    const root = ref.current;
    if (!sel || sel.isCollapsed || !sel.rangeCount || !root) return;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    const next = { ...hlRef.current };
    let changed = false;
    root.querySelectorAll("[data-hl-unit]").forEach((el) => {
      if (!range.intersectsNode(el)) return;
      const unit = el.getAttribute("data-hl-unit")!;
      const len = (el.textContent ?? "").length;
      const start = el.contains(range.startContainer) ? offsetWithin(el, range.startContainer, range.startOffset) : 0;
      const end = el.contains(range.endContainer) ? offsetWithin(el, range.endContainer, range.endOffset) : len;
      if (end > start) {
        next[unit] = mergeRanges([...(next[unit] ?? []), { start, end }]);
        changed = true;
      }
    });
    if (changed) {
      sel.removeAllRanges();
      onChange(next);
    }
  };

  return (
    <HlContext.Provider value={{ get, remove, enabled }}>
      <div ref={ref} onMouseUp={onMouseUp}>
        {children}
      </div>
    </HlContext.Provider>
  );
}
