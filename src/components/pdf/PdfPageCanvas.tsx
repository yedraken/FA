"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { findTextBoxes, renderPageToCanvas } from "@/lib/pdf/pdfProcessor";

/** Renders one PDF page (lazily, when scrolled into view) with optional search-term highlight boxes. */
export function PdfPageCanvas({
  pdf,
  page,
  width,
  highlight = [],
  lazy = true,
  className = "",
}: {
  pdf: PDFDocumentProxy;
  page: number;
  width: number;
  highlight?: string[];
  lazy?: boolean;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(!lazy);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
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

  return (
    <div ref={wrapRef} className={`relative bg-white ${className}`} style={{ minHeight: state === "done" ? undefined : width * 1.3, width }}>
      <canvas ref={canvasRef} className="block" />
      <canvas ref={overlayRef} className="pointer-events-none absolute left-0 top-0" />
      {state !== "done" && (
        <div className="absolute inset-0 grid place-items-center text-xs text-gray-400">{state === "error" ? "Could not render page" : `Page ${page}`}</div>
      )}
    </div>
  );
}
