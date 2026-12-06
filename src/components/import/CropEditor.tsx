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
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  // Follow the parent: a cleared box (after saving or switching page) must disappear here too.
  useEffect(() => {
    if (start.current) return;
    liveRef.current = box;
    setLive(box);
  }, [box]);

  // A cached / data: image can finish loading before React sees the load event — read the element itself.
  useEffect(() => {
    const i = imgRef.current;
    setLoaded(!!(i?.complete && i.naturalWidth > 0));
    setFailed(false);
  }, [src]);
  const ready = () => loaded || !!(imgRef.current?.complete && imgRef.current.naturalWidth > 0);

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

  return (
    <div className="select-none">
      <div
        ref={ref}
        className="relative inline-block max-w-full cursor-crosshair touch-none"
        onPointerDown={(e: PtrEvent) => {
          if (!ready()) return;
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
          className="block max-h-[70vh] max-w-full"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
        {live && (
          <div
            className="pointer-events-none absolute border-2 border-app-accent bg-app-accent/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
            style={{
              left: `${Math.min(live[0], live[2]) * 100}%`,
              top: `${Math.min(live[1], live[3]) * 100}%`,
              width: `${Math.abs(live[2] - live[0]) * 100}%`,
              height: `${Math.abs(live[3] - live[1]) * 100}%`,
            }}
          />
        )}
      </div>
      <p className="mt-1 text-xs text-app-muted">{ready() ? "Drag on the image to draw the figure's box. Draw again to adjust." : "Loading page image…"}</p>
    </div>
  );
}
