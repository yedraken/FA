"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { extractTextInNormalizedRect, findNormalizedTextBoxes, getRenderedPage, loadPdfJs } from "@/lib/pdf/pdfProcessor";
import { PDF_HIGHLIGHT_COLORS, type PdfHighlight, type PdfHighlightColor, type PdfHighlightRect } from "@/lib/types";

const COLOR_MAP = Object.fromEntries(PDF_HIGHLIGHT_COLORS.map((c) => [c.id, c])) as Record<
  PdfHighlightColor,
  (typeof PDF_HIGHLIGHT_COLORS)[number]
>;

/** After a zoom step, wait this long for the next one before redrawing sharp (the page is stretched meanwhile). */
const ZOOM_SETTLE_MS = 220;
/** Neighbouring pages are drawn in the background this long after the current page is on screen. */
const PREFETCH_DELAY_MS = 150;

type Box = { x: number; y: number; w: number; h: number };

/** The nearest ancestor that scrolls along an axis (null = the window). */
function scrollerFor(el: HTMLElement, axis: "x" | "y"): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p)[axis === "x" ? "overflowX" : "overflowY"];
    if ((o === "auto" || o === "scroll") && (axis === "x" ? p.scrollWidth > p.clientWidth : p.scrollHeight > p.clientHeight)) return p;
  }
  return null;
}

/** Turns a text selection into page-relative (0..1) rectangles, one per line. */
function selectionRects(range: Range, page: DOMRect): Box[] {
  const out: Box[] = [];
  for (const r of Array.from(range.getClientRects())) {
    if (r.width < 1 || r.height < 1) continue;
    const box = {
      x: Math.max(0, (r.left - page.left) / page.width),
      y: Math.max(0, (r.top - page.top) / page.height),
      w: Math.min(1, r.width / page.width),
      h: Math.min(1, r.height / page.height),
    };
    const last = out[out.length - 1];
    const sameLine = last && Math.abs(last.y + last.h / 2 - (box.y + box.h / 2)) < Math.min(last.h, box.h) / 2;
    if (last && sameLine && box.x <= last.x + last.w + 0.015 && box.x + box.w >= last.x - 0.015) {
      const x0 = Math.min(last.x, box.x);
      const y0 = Math.min(last.y, box.y);
      last.w = Math.max(last.x + last.w, box.x + box.w) - x0;
      last.h = Math.max(last.y + last.h, box.y + box.h) - y0;
      last.x = x0;
      last.y = y0;
    } else if (out.length < 60) out.push(box);
  }
  return out;
}

/**
 * One PDF page, drawn smoothly:
 * - the page you were on stays visible until the new one is fully drawn (drawn off-screen, then swapped in);
 * - stale drawings are cancelled when you turn pages or zoom quickly, and neighbouring pages (`prefetch`) are drawn
 *   in the background so turning to them is instant;
 * - zooming stretches the current picture at once and redraws it sharp once you stop.
 * Layers on top: search-hit boxes, your synced highlights, and (with `textLayer`) selectable text — select to copy,
 * search, ask the tutor or highlight exactly that text. With the highlighter on, dragging across text highlights it;
 * dragging elsewhere (or on a scanned page, or by touch) draws a box.
 */
export function PdfPageCanvas({
  pdf,
  page,
  width,
  highlight = [],
  savedHighlights = [],
  activeHighlightColor = null,
  selectedHighlightId = null,
  onCreateHighlight,
  onSelectHighlight,
  onSearchText,
  onAskTutor,
  textLayer = false,
  prefetch = [],
  onPinchZoom,
  lazy = true,
  className = "",
}: {
  pdf: PDFDocumentProxy;
  page: number;
  width: number;
  highlight?: string[];
  savedHighlights?: PdfHighlight[];
  /** When non-null, dragging on the page creates a synced highlight in this color. */
  activeHighlightColor?: PdfHighlightColor | null;
  selectedHighlightId?: string | null;
  onCreateHighlight?: (rects: PdfHighlightRect[], extractedText: string, color?: PdfHighlightColor) => void;
  onSelectHighlight?: (hl: PdfHighlight) => void;
  /** Selected text → search the book for it */
  onSearchText?: (text: string) => void;
  /** Selected text → ask the page tutor about it */
  onAskTutor?: (text: string) => void;
  /** Put selectable text over the page */
  textLayer?: boolean;
  /** Pages to draw in the background (e.g. the next and previous page) */
  prefetch?: number[];
  /**
   * Two-finger pinch on the page: the ratio to the size when the pinch began. The parent turns it into a new width;
   * the page stretches at once and redraws sharp when you stop, keeping the spot between your fingers in place.
   */
  onPinchZoom?: (ratio: number, phase: "start" | "move" | "end") => void;
  lazy?: boolean;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const textHostRef = useRef<HTMLDivElement>(null);
  const textLayerDivRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(!lazy);
  const [shown, setShown] = useState<{ page: number; width: number; baseW: number; baseH: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ startX: number; startY: number; curX: number; curY: number } | null>(null);
  const [boxes, setBoxes] = useState<{ key: string; list: Box[] }>({ key: "", list: [] });
  const [sel, setSel] = useState<{ text: string; rects: Box[]; x: number; y: number; top: number } | null>(null);
  const hlKey = highlight.join("\u0000");
  const prefetchKey = prefetch.join(",");

  // Width to draw at: follows `width` at once on a page turn, after ZOOM_SETTLE_MS on zoom
  const [renderW, setRenderW] = useState(width);
  const [drawnFor, setDrawnFor] = useState(page);
  if (page !== drawnFor) {
    setDrawnFor(page);
    setRenderW(width);
  }
  useEffect(() => {
    if (width === renderW) return;
    const t = setTimeout(() => setRenderW(width), ZOOM_SETTLE_MS);
    return () => clearTimeout(t);
  }, [width, renderW]);

  useEffect(() => {
    if (!lazy || visible) return;
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [lazy, visible]);

  // Draw off-screen, swap in when ready, then draw the neighbours in the background
  useEffect(() => {
    if (!visible) return;
    const ac = new AbortController();
    let prefetchTimer: ReturnType<typeof setTimeout> | undefined;
    getRenderedPage(pdf, page, renderW, ac.signal).then(
      (r) => {
        const host = hostRef.current;
        if (ac.signal.aborted || !host) return;
        let canvas = r.canvas;
        if (canvas.isConnected && canvas.parentElement !== host) {
          // Already on screen elsewhere (same page and size): show a copy
          const copy = document.createElement("canvas");
          copy.width = canvas.width;
          copy.height = canvas.height;
          copy.getContext("2d")?.drawImage(canvas, 0, 0);
          canvas = copy;
        }
        canvas.className = "block h-full w-full";
        if (host.firstChild !== canvas) host.replaceChildren(canvas);
        setShown({ page, width: renderW, baseW: r.baseWidth, baseH: r.baseHeight });
        setFailed(null);
        const next = prefetchKey ? prefetchKey.split(",").map(Number) : [];
        prefetchTimer = setTimeout(() => {
          for (const n of next) if (n >= 1 && n <= pdf.numPages && n !== page) void getRenderedPage(pdf, n, renderW, ac.signal).catch(() => {});
        }, PREFETCH_DELAY_MS);
      },
      () => {
        if (!ac.signal.aborted) setFailed(`${page}:${renderW}`);
      },
    );
    return () => {
      ac.abort();
      clearTimeout(prefetchTimer);
    };
  }, [visible, pdf, page, renderW, prefetchKey]);

  const current = shown?.page === page ? shown : null;
  const shownPage = current?.page ?? null;
  const aspect = shown ? shown.baseH / shown.baseW : 1.3;
  const scaleFactor = shown ? width / shown.baseW : 1;

  // Pinch to zoom (touch events: reliable for two fingers, and work where the app disables browser zoom)
  const pinchRef = useRef<{ dist: number; fx: number; fy: number; midX: number; midY: number } | null>(null);
  const onPinchRef = useRef(onPinchZoom);
  useEffect(() => {
    onPinchRef.current = onPinchZoom;
  });
  const canPinch = !!onPinchZoom;
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || !canPinch) return;
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const middle = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const r = el.getBoundingClientRect();
      const m = middle(e.touches);
      pinchRef.current = { dist: Math.max(1, spread(e.touches)), fx: (m.x - r.left) / r.width, fy: (m.y - r.top) / r.height, midX: m.x, midY: m.y };
      document.getSelection()?.removeAllRanges();
      onPinchRef.current?.(1, "start");
    };
    const onMove = (e: TouchEvent) => {
      const p = pinchRef.current;
      if (!p || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const m = middle(e.touches);
      p.midX = m.x;
      p.midY = m.y;
      onPinchRef.current?.(spread(e.touches) / p.dist, "move");
    };
    const onEnd = (e: TouchEvent) => {
      if (!pinchRef.current || e.touches.length >= 2) return;
      pinchRef.current = null;
      onPinchRef.current?.(1, "end");
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [canPinch]);
  // While pinching, scroll so the spot that was between your fingers stays there as the page grows or shrinks
  useLayoutEffect(() => {
    const p = pinchRef.current;
    const el = wrapRef.current;
    if (!p || !el) return;
    const r = el.getBoundingClientRect();
    const dx = r.left + p.fx * r.width - p.midX;
    const dy = r.top + p.fy * r.height - p.midY;
    const sx = scrollerFor(el, "x");
    const sy = scrollerFor(el, "y");
    if (sx) sx.scrollLeft += dx;
    if (sy) sy.scrollTop += dy;
    else window.scrollBy(0, dy);
  }, [width]);

  // Search-hit boxes for the page on screen (fractions of the page, so they follow zoom)
  useEffect(() => {
    if (shownPage === null || !hlKey) return;
    let alive = true;
    void findNormalizedTextBoxes(pdf, shownPage, hlKey.split("\u0000"))
      .then((list) => alive && setBoxes({ key: `${shownPage}|${hlKey}`, list }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pdf, shownPage, hlKey]);
  const searchBoxes = boxes.key === `${shownPage}|${hlKey}` ? boxes.list : [];

  // Selectable text layer for the page on screen
  useEffect(() => {
    const host = textHostRef.current;
    if (!textLayer || shownPage === null || !host) return;
    let alive = true;
    let layer: { cancel(): void } | null = null;
    void (async () => {
      const [pdfjs, p] = await Promise.all([loadPdfJs(), pdf.getPage(shownPage)]);
      if (!alive) return;
      const div = document.createElement("div");
      div.className = "textLayer";
      host.replaceChildren(div);
      textLayerDivRef.current = div;
      const tl = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container: div, viewport: p.getViewport({ scale: 1.5 }) });
      layer = tl;
      await tl.render();
      if (!alive) return;
      const end = document.createElement("div");
      end.className = "endOfContent";
      div.append(end);
    })().catch(() => {});
    return () => {
      alive = false;
      layer?.cancel();
      textLayerDivRef.current = null;
      host.replaceChildren();
    };
  }, [textLayer, pdf, shownPage]);

  // Track a text selection on this page (for the action bubble, and for highlighting exactly the selected text)
  useEffect(() => {
    if (!textLayer) return;
    const onSelectionChange = () => {
      const s = document.getSelection();
      const host = textHostRef.current;
      const wrap = wrapRef.current;
      if (!s || s.isCollapsed || !s.rangeCount || !host || !wrap) return setSel(null);
      const range = s.getRangeAt(0);
      if (!host.contains(range.commonAncestorContainer)) return setSel(null);
      const text = s.toString().replace(/\s+/g, " ").trim();
      const rects = text.length >= 2 ? selectionRects(range, wrap.getBoundingClientRect()) : [];
      if (!rects.length) return setSel(null);
      const last = rects[rects.length - 1];
      setSel({ text, rects, x: last.x + last.w, y: last.y + last.h, top: Math.min(...rects.map((r) => r.y)) });
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, [textLayer]);

  const toNormalized = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = wrapRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (clientY - r.top) / r.height)),
    };
  };

  const onText = (e: React.PointerEvent) => !!(e.target as HTMLElement).closest(".textLayer span");

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !current) return;
    if ((e.target as HTMLElement).closest("[data-hl-box],[data-sel-actions]")) return;
    if (textLayer && e.pointerType !== "touch" && onText(e)) {
      // Native text selection; keep it from jumping when the pointer crosses gaps between lines
      textLayerDivRef.current?.classList.add("selecting");
      return;
    }
    if (!activeHighlightColor) return;
    const pt = toNormalized(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const pt = toNormalized(e.clientX, e.clientY);
    if (!pt) return;
    setDrag((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null));
  };

  const highlightSelection = (color?: PdfHighlightColor) => {
    if (!sel || !onCreateHighlight) return;
    onCreateHighlight(sel.rects, sel.text, color);
    document.getSelection()?.removeAllRanges();
    setSel(null);
  };

  const finishDrag = async (e: React.PointerEvent<HTMLDivElement>) => {
    textLayerDivRef.current?.classList.remove("selecting");
    if (!drag) {
      // Highlighter on and text was selected by dragging: highlight exactly that text
      if (activeHighlightColor && textLayer && e.pointerType !== "touch") {
        // selectionchange may not have fired yet for the final position
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        const s = document.getSelection();
        const wrap = wrapRef.current;
        const host = textHostRef.current;
        if (s && !s.isCollapsed && s.rangeCount && wrap && host?.contains(s.getRangeAt(0).commonAncestorContainer) && onCreateHighlight) {
          const text = s.toString().replace(/\s+/g, " ").trim();
          const rects = selectionRects(s.getRangeAt(0), wrap.getBoundingClientRect());
          if (text.length >= 2 && rects.length) {
            onCreateHighlight(rects, text);
            s.removeAllRanges();
            setSel(null);
          }
        }
      }
      return;
    }
    if (!activeHighlightColor || !onCreateHighlight) {
      setDrag(null);
      return;
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const x = Math.min(drag.startX, drag.curX);
    const y = Math.min(drag.startY, drag.curY);
    const w = Math.abs(drag.curX - drag.startX);
    const h = Math.abs(drag.curY - drag.startY);
    setDrag(null);
    // Ignore accidental tiny taps (<1.2% width or <0.7% height)
    if (w < 0.012 || h < 0.007) return;
    const rect: PdfHighlightRect = { x, y, w, h };
    const text = await extractTextInNormalizedRect(pdf, page, rect);
    onCreateHighlight([rect], text);
  };

  const activeStyle = activeHighlightColor ? COLOR_MAP[activeHighlightColor] : null;
  const draftRect = drag
    ? {
        x: Math.min(drag.startX, drag.curX),
        y: Math.min(drag.startY, drag.curY),
        w: Math.abs(drag.curX - drag.startX),
        h: Math.abs(drag.curY - drag.startY),
      }
    : null;
  const failedHere = failed === `${page}:${renderW}`;
  const selActions = textLayer && sel && current && !activeHighlightColor;
  // Room above the selection for the action bubble (~40px)?
  const selAbove = !!sel && sel.top * width * aspect > 44;
  // Keep the whole bubble (about 250px wide) on the page: near the selection's end, but never past either edge
  const SEL_HALF = 128;
  const selLeft = sel ? (width < SEL_HALF * 2 + 8 ? width / 2 : Math.min(Math.max(sel.x * width, SEL_HALF + 4), width - SEL_HALF - 4)) : 0;

  return (
    <div
      ref={wrapRef}
      className={`relative overflow-hidden bg-white ${textLayer ? "" : "select-none"} ${
        activeHighlightColor ? "cursor-crosshair touch-none" : onPinchZoom ? "touch-pan-x touch-pan-y" : ""
      } ${className}`}
      style={{ width, height: Math.round(width * aspect) }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => void finishDrag(e)}
      onPointerCancel={() => {
        textLayerDivRef.current?.classList.remove("selecting");
        setDrag(null);
      }}
      data-page={current?.page}
    >
      {/* The drawn page (stretched while a zoom settles; the previous page stays until the next is ready) */}
      <div ref={hostRef} className="absolute inset-0" />

      {current && searchBoxes.length > 0 && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          {searchBoxes.map((b, i) => (
            <div
              key={i}
              className="absolute"
              style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, backgroundColor: "rgba(255, 214, 0, 0.42)" }}
            />
          ))}
        </div>
      )}

      {/* Saved user highlights (normalized coordinates scale cleanly across zoom levels & devices) */}
      {current &&
        savedHighlights.map((hl) => {
          const palette = COLOR_MAP[hl.color] ?? COLOR_MAP.yellow;
          const isSelected = hl.id === selectedHighlightId;
          return hl.rects.map((r, idx) => (
            <button
              key={`${hl.id}-${idx}`}
              type="button"
              data-hl-box="true"
              onClick={(e) => {
                e.stopPropagation();
                onSelectHighlight?.(hl);
              }}
              title={hl.note ? `${hl.text}\nNote: ${hl.note}` : hl.text}
              style={{
                left: `${r.x * 100}%`,
                top: `${r.y * 100}%`,
                width: `${r.w * 100}%`,
                height: `${r.h * 100}%`,
                backgroundColor: palette.fill,
                borderColor: isSelected ? palette.border : "transparent",
              }}
              className={`absolute z-[3] min-h-0 min-w-0 rounded-[2px] border mix-blend-multiply transition ${isSelected ? "ring-2 ring-app-accent/60" : "hover:border-black/30"}`}
              aria-label={`Highlight: ${hl.text.slice(0, 60)}`}
            />
          ));
        })}

      {/* Selectable text (transparent, over the picture) */}
      {textLayer && (
        <div
          ref={textHostRef}
          className={`absolute inset-0 z-[2] ${current ? "" : "invisible"}`}
          style={{ "--total-scale-factor": scaleFactor } as React.CSSProperties}
        />
      )}

      {/* Live drag highlight rectangle */}
      {draftRect && activeStyle && (
        <div
          className="pointer-events-none absolute z-[4] rounded-[2px] border border-dashed"
          style={{
            left: `${draftRect.x * 100}%`,
            top: `${draftRect.y * 100}%`,
            width: `${draftRect.w * 100}%`,
            height: `${draftRect.h * 100}%`,
            backgroundColor: activeStyle.fill,
            borderColor: activeStyle.border,
          }}
        />
      )}

      {/* Actions for selected text */}
      {selActions && (
        <div
          data-sel-actions="true"
          role="toolbar"
          aria-label="Selected text"
          className={`absolute z-[5] flex -translate-x-1/2 gap-0.5 whitespace-nowrap rounded-lg border border-app-border bg-app-surface p-0.5 text-xs shadow-lg ${
            selAbove ? "-translate-y-full" : ""
          }`}
          // Above the selection so it doesn't cover the next line; below it when the selection is at the top of the page
          style={{ left: selLeft, top: selAbove ? `calc(${sel.top * 100}% - 6px)` : `calc(${Math.min(92, sel.y * 100)}% + 6px)` }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {onCreateHighlight && (
            <button type="button" className="rounded px-2 py-1 font-medium hover:bg-app-bg" onClick={() => highlightSelection("yellow")}>
              Highlight
            </button>
          )}
          {onSearchText && (
            <button type="button" className="rounded px-2 py-1 font-medium hover:bg-app-bg" onClick={() => onSearchText(sel.text.slice(0, 120))}>
              Search
            </button>
          )}
          {onAskTutor && (
            <button type="button" className="rounded px-2 py-1 font-medium hover:bg-app-bg" onClick={() => onAskTutor(sel.text.slice(0, 1500))}>
              Ask tutor
            </button>
          )}
          <button type="button" className="rounded px-2 py-1 font-medium hover:bg-app-bg" onClick={() => void navigator.clipboard?.writeText(sel.text).catch(() => {})}>
            Copy
          </button>
        </div>
      )}

      {shown && !current && !failedHere && (
        <div className="pointer-events-none absolute right-2 top-2 z-[5] rounded bg-black/55 px-2 py-0.5 text-[11px] text-white" aria-live="polite">
          Loading p. {page}…
        </div>
      )}
      {(!shown || failedHere) && (
        <div className="absolute inset-0 grid place-items-center text-xs text-gray-400">{failedHere ? "Could not render page" : `Page ${page}`}</div>
      )}
    </div>
  );
}
