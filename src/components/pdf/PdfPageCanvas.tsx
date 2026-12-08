"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { extractTextInNormalizedRect, findTextBoxes, renderPageToCanvas } from "@/lib/pdf/pdfProcessor";
import { PDF_HIGHLIGHT_COLORS, type PdfHighlight, type PdfHighlightColor, type PdfHighlightRect } from "@/lib/types";

const COLOR_MAP = Object.fromEntries(PDF_HIGHLIGHT_COLORS.map((c) => [c.id, c])) as Record<
  PdfHighlightColor,
  (typeof PDF_HIGHLIGHT_COLORS)[number]
>;

/**
 * Renders one PDF page (lazily, when scrolled into view) with:
 * - optional search-term highlight boxes
 * - synced user highlights (clickable normalized overlays)
 * - interactive drag-to-highlight mode (works on both text PDFs & scanned PDFs, desktop + touch)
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
  onCreateHighlight?: (rect: PdfHighlightRect, extractedText: string) => void;
  onSelectHighlight?: (hl: PdfHighlight) => void;
  lazy?: boolean;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(!lazy);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [drag, setDrag] = useState<{ startX: number; startY: number; curX: number; curY: number } | null>(null);
  const hlKey = highlight.join("\u0000");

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

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !overlay) return;
    setState("loading");
    (async () => {
      try {
        const { page: p, scale } = await renderPageToCanvas(pdf, page, canvas, width);
        if (cancelled) return;
        overlay.width = canvas.width;
        overlay.height = canvas.height;
        overlay.style.width = canvas.style.width;
        overlay.style.height = canvas.style.height;
        const ctx = overlay.getContext("2d");
        ctx?.clearRect(0, 0, overlay.width, overlay.height);
        const terms = hlKey ? hlKey.split("\u0000") : [];
        if (ctx && terms.length) {
          const boxes = await findTextBoxes(p, scale, terms);
          if (cancelled) return;
          ctx.fillStyle = "rgba(255, 214, 0, 0.42)";
          for (const b of boxes) ctx.fillRect(b.x, b.y, b.w, b.h);
        }
        p.cleanup();
        setState("done");
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, pdf, page, width, hlKey]);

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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeHighlightColor || state !== "done" || e.button !== 0) return;
    // Let clicks on existing highlight pills select them instead of starting a drag
    if ((e.target as HTMLElement).closest("[data-hl-box]")) return;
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

  const finishDrag = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag || !activeHighlightColor || !onCreateHighlight) {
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
    onCreateHighlight(rect, text);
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

  return (
    <div
      ref={wrapRef}
      className={`relative select-none bg-white ${activeHighlightColor ? "cursor-crosshair touch-none" : ""} ${className}`}
      style={{ minHeight: state === "done" ? undefined : width * 1.3, width }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => void finishDrag(e)}
      onPointerCancel={() => setDrag(null)}
    >
      <canvas ref={canvasRef} className="block" />
      <canvas ref={overlayRef} className="pointer-events-none absolute left-0 top-0" />

      {/* Saved user highlights (normalized coordinates scale cleanly across zoom levels & devices) */}
      {state === "done" &&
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
              className={`absolute rounded-[2px] border transition ${
                isSelected ? "ring-2 ring-app-accent/60" : "hover:border-black/30"
              }`}
              aria-label={`Highlight: ${hl.text.slice(0, 60)}`}
            />
          ));
        })}

      {/* Live drag highlight rectangle */}
      {draftRect && activeStyle && (
        <div
          className="pointer-events-none absolute rounded-[2px] border border-dashed"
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

      {state !== "done" && (
        <div className="absolute inset-0 grid place-items-center text-xs text-gray-400">
          {state === "error" ? "Could not render page" : `Page ${page}`}
        </div>
      )}
    </div>
  );
}
