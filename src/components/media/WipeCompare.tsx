"use client";

// Wipe comparison: the normal image is laid over the disease image and revealed from the left by a slider.
// Shared by "Compare with normal" and the organ plate mechanism viewer. Keyboard: the slider is a native range input.

import { useState } from "react";

export function WipeCompare({
  base,
  overlay,
  baseLabel = "Disease",
  overlayLabel = "Normal",
  baseAlt,
  overlayAlt,
  zoom = 1,
  initial = 50,
}: {
  /** Shown on the right of the divider (disease) */
  base: string;
  /** Shown on the left of the divider (normal); empty = nothing to compare yet */
  overlay?: string;
  baseLabel?: string;
  overlayLabel?: string;
  baseAlt?: string;
  overlayAlt?: string;
  zoom?: number;
  initial?: number;
}) {
  const [wipe, setWipe] = useState(initial);
  return (
    <div className="relative min-h-0 flex-1 overflow-auto" data-testid="wipe-compare">
      <div className="relative mx-auto" style={{ width: `${zoom * 100}%`, maxWidth: zoom > 1 ? "none" : "64rem" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={base} alt={baseAlt ?? baseLabel} className="block w-full bg-white" />
        {overlay && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={overlay}
            alt={overlayAlt ?? overlayLabel}
            className="absolute inset-0 block h-full w-full bg-white object-contain"
            style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }}
          />
        )}
        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400" style={{ left: `${wipe}%` }} />
        <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 text-xs text-white">{overlayLabel}</span>
        <span className="absolute right-2 top-2 rounded bg-black/70 px-2 py-0.5 text-xs text-white">{baseLabel}</span>
      </div>
      <div className="sticky bottom-0 bg-slate-950/90 px-3 py-2">
        <input
          type="range"
          min={0}
          max={100}
          value={wipe}
          onChange={(e) => setWipe(Number(e.target.value))}
          className="w-full"
          aria-label={`Wipe position: ${overlayLabel} on the left, ${baseLabel} on the right`}
        />
      </div>
    </div>
  );
}
