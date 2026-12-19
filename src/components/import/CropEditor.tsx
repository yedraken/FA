"use client";

import { useEffect, useRef, useState } from "react";
import { clampBox, type BBox } from "@/lib/import/figures";

type PtrEvent = { clientX: number; clientY: number; pointerId: number; currentTarget: HTMLDivElement; preventDefault: () => void };

/**
 * Draw (or redraw) a crop rectangle on a screenshot / rendered page. Coordinates are normalised 0–1.
 * The drawn box always mirrors the parent's `box` (cleared after a save / page change), and the drag is tracked in
 * refs so a fast drag, or letting go outside the image, still produces the right box.
 */
export function CropEditor({ src, box, onChange }: { src: string; box?: BBox; onChange: (b: BBox) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const liveRef = useRef<BBox | undefined>(box);
  const [live, setLive] = useState<BBox | undefined>(box);
  // Natural size of the image that has actually loaded, tagged with its src: after a page switch the old page's
  // size (and "ready" state) can't leak into the new one, and render never has to read the <img> element.
  const [natural, setNatural] = useState<{ src: string; w: number; h: number } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const ready = natural?.src === src && natural.w > 0;
  const failed = failedSrc === src;

  // Follow the parent: a cleared box (after saving or switching page) must disappear here too.
  useEffect(() => {
    if (start.current) return;
    liveRef.current = box;
    setLive(box);
  }, [box]);

  // A cached / data: image can finish loading before React sees the load event — read the element itself.
  useEffect(() => {
    const i = imgRef.current;
    if (i?.complete && i.naturalWidth > 0) setNatural({ src, w: i.naturalWidth, h: i.naturalHeight });
  }, [src]);

  const pos = (e: PtrEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const update = (b: BBox) => {
    liveRef.current = b;
    setLive(b);
  };
  const finish = () => {
    const b = liveRef.current;
    const s = start.current;
    start.current = null;
    if (!b || !s) return;
    // a plain click (no drag) would make a useless sliver — keep the previous box instead
    if (Math.abs(b[2] - b[0]) < 0.01 && Math.abs(b[3] - b[1]) < 0.01) {
      liveRef.current = box;
      setLive(box);
      return;
    }
    const c = clampBox(b);
    update(c);
    onChange(c);
  };

  if (failed) {
    return (
      <p className="p-4 text-sm text-app-bad">
        The page image couldn&apos;t be displayed, so there&apos;s nothing to crop. Run Settings → Diagnostics and send the report.
      </p>
    );
  }

  const normBox = live
    ? {
        x1: Math.min(live[0], live[2]),
        y1: Math.min(live[1], live[3]),
        x2: Math.max(live[0], live[2]),
        y2: Math.max(live[1], live[3]),
      }
    : null;

  const natW = ready ? natural.w : 0;
  const natH = ready ? natural.h : 0;
  const selPxW = normBox && natW ? Math.round((normBox.x2 - normBox.x1) * natW) : 0;
  const selPxH = normBox && natH ? Math.round((normBox.y2 - normBox.y1) * natH) : 0;

  return (
    <div className="w-full min-w-0 select-none">
      <div className="flex w-full justify-center overflow-hidden">
        <div
          ref={ref}
          className="relative inline-block max-w-full cursor-crosshair touch-none overflow-hidden rounded-lg border border-app-border bg-white shadow-sm"
          onPointerDown={(e: PtrEvent) => {
            if (!ready) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* capture isn't essential */
            }
            const p = pos(e);
            start.current = p;
            update([p.x, p.y, p.x, p.y]);
          }}
          onPointerMove={(e: PtrEvent) => {
            if (!start.current) return;
            const p = pos(e);
            update([start.current.x, start.current.y, p.x, p.y]);
          }}
          onPointerUp={finish}
          onPointerCancel={finish}
          onLostPointerCapture={() => {
            if (start.current) finish();
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={src}
            alt="Source page"
            className="block h-auto max-h-[72vh] w-auto max-w-full object-contain"
            draggable={false}
            onLoad={(e) => setNatural({ src, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setFailedSrc(src)}
          />

        {/* Strictly bounded PDF-only dimming overlay: never bleeds outside the PDF canvas */}
        {!normBox && ready && (
          <div className="pointer-events-none absolute inset-0 bg-black/15 transition-opacity" aria-hidden="true" />
        )}

        {normBox && (
          <>
            {/* Top mask */}
            <div
              className="pointer-events-none absolute left-0 right-0 top-0 bg-black/45"
              style={{ height: `${normBox.y1 * 100}%` }}
              aria-hidden="true"
            />
            {/* Bottom mask */}
            <div
              className="pointer-events-none absolute bottom-0 left-0 right-0 bg-black/45"
              style={{ top: `${normBox.y2 * 100}%` }}
              aria-hidden="true"
            />
            {/* Left mask */}
            <div
              className="pointer-events-none absolute left-0 bg-black/45"
              style={{
                top: `${normBox.y1 * 100}%`,
                height: `${(normBox.y2 - normBox.y1) * 100}%`,
                width: `${normBox.x1 * 100}%`,
              }}
              aria-hidden="true"
            />
            {/* Right mask */}
            <div
              className="pointer-events-none absolute right-0 bg-black/45"
              style={{
                top: `${normBox.y1 * 100}%`,
                height: `${(normBox.y2 - normBox.y1) * 100}%`,
                left: `${normBox.x2 * 100}%`,
              }}
              aria-hidden="true"
            />
            {/* Clear bright selection frame with corner guides */}
            <div
              className="pointer-events-none absolute border-2 border-app-accent bg-transparent shadow-sm"
              style={{
                left: `${normBox.x1 * 100}%`,
                top: `${normBox.y1 * 100}%`,
                width: `${(normBox.x2 - normBox.x1) * 100}%`,
                height: `${(normBox.y2 - normBox.y1) * 100}%`,
              }}
            >
              <span className="absolute -left-1 -top-1 h-2.5 w-2.5 rounded-sm bg-app-accent" />
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-sm bg-app-accent" />
              <span className="absolute -bottom-1 -left-1 h-2.5 w-2.5 rounded-sm bg-app-accent" />
              <span className="absolute -bottom-1 -right-1 h-2.5 w-2.5 rounded-sm bg-app-accent" />
              {selPxW > 20 && selPxH > 20 && (
                <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white">
                  {selPxW}×{selPxH}px
                </span>
              )}
            </div>
          </>
        )}
        </div>
      </div>
      <p className="mt-1.5 text-xs text-app-muted">
        {ready ? "Drag across the PDF page to select a figure or pathway diagram. Draw again to adjust." : "Loading page image…"}
      </p>
    </div>
  );
}
