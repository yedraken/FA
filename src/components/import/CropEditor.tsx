"use client";

import { useRef, useState } from "react";

type PtrEvent = { clientX: number; clientY: number; pointerId: number; currentTarget: HTMLDivElement };
import { clampBox, type BBox } from "@/lib/import/figures";

/** Draw (or redraw) a crop rectangle on a screenshot / rendered page. Coordinates are normalised 0–1. */
export function CropEditor({ src, box, onChange }: { src: string; box?: BBox; onChange: (b: BBox) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<BBox | undefined>(box);
  const shown = live ?? box;

  const pos = (e: PtrEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  return (
    <div className="select-none">
      <div
        ref={ref}
        className="relative inline-block max-w-full cursor-crosshair touch-none"
        onPointerDown={(e: PtrEvent) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = pos(e);
          setDrag(p);
          setLive([p.x, p.y, p.x, p.y]);
        }}
        onPointerMove={(e: PtrEvent) => {
          if (!drag) return;
          const p = pos(e);
          setLive([drag.x, drag.y, p.x, p.y]);
        }}
        onPointerUp={() => {
          if (drag && live) {
            const b = clampBox(live);
            setLive(b);
            onChange(b);
          }
          setDrag(null);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="Source page" className="block max-h-[70vh] max-w-full" draggable={false} />
        {shown && (
          <div
            className="pointer-events-none absolute border-2 border-app-accent bg-app-accent/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
            style={{
              left: `${Math.min(shown[0], shown[2]) * 100}%`,
              top: `${Math.min(shown[1], shown[3]) * 100}%`,
              width: `${Math.abs(shown[2] - shown[0]) * 100}%`,
              height: `${Math.abs(shown[3] - shown[1]) * 100}%`,
            }}
          />
        )}
      </div>
      <p className="mt-1 text-xs text-app-muted">Drag on the image to draw the figure&apos;s box. Draw again to adjust.</p>
    </div>
  );
}
