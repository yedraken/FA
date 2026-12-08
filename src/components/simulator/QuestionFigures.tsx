"use client";

import { useEffect, useMemo, useState } from "react";
import { MedicalGraph } from "@/components/simulator/MedicalGraph";
import { getOne } from "@/lib/db/qbankDb";
import { getBuiltInAtlasMedia } from "@/lib/media/atlasDiagrams";
import type { QuestionImage } from "@/lib/types";

const cache = new Map<string, string>();

/** Figures (ECG, imaging, histology, Reservoir photos, and parametric vector graphs) with a zoomable lightbox. */
export function QuestionFigures({
  images: allImages,
  show = "stem",
  editable = false,
  onSwap,
  onTogglePlacement,
  onRemove,
}: {
  images: QuestionImage[];
  /** "stem" (default): figures shown with the question; "explanation": figures revealed with the answer; "all" */
  show?: "stem" | "explanation" | "all";
  /** When true (review mode), shows Swap / Move / Remove controls below each figure */
  editable?: boolean;
  onSwap?: (imageId: string) => void;
  onTogglePlacement?: (imageId: string) => void;
  onRemove?: (imageId: string) => void;
}) {
  const images = useMemo(
    () => (show === "all" ? allImages : allImages.filter((im) => (im.placement ?? "stem") === show)),
    [allImages, show],
  );
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    let alive = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const im of images) {
        if (im.graphSpec) continue;
        if (im.mediaId) {
          const m = (await getOne("media", im.mediaId)) ?? getBuiltInAtlasMedia(im.mediaId);
          if (m) next[im.id] = m.dataUrl;
        } else if (im.assetId) {
          const key = `asset:${im.assetId}`;
          let u = cache.get(key);
          if (!u) {
            const a = await getOne("assets", im.assetId);
            if (a) {
              u = a.dataUrl;
              cache.set(key, u);
            }
          }
          if (u) next[im.id] = u;
        }
      }
      if (alive) setUrls(next);
    })();
    return () => {
      alive = false;
    };
  }, [images]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!images.length) return null;
  const openImg = images.find((i) => i.id === open);

  const renderControls = (im: QuestionImage) => {
    if (!editable || (!onSwap && !onTogglePlacement && !onRemove)) return null;
    const inExplanation = (im.placement ?? "stem") === "explanation";
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-gray-200 px-1 pt-1.5 text-[11px] font-medium">
        {onSwap && (
          <button
            type="button"
            onClick={() => onSwap(im.id)}
            className="rounded border border-gray-300 bg-gray-50 px-2 py-0.5 text-gray-800 hover:border-blue-500 hover:text-blue-700"
          >
            ⇄ Swap image
          </button>
        )}
        {onTogglePlacement && (
          <button
            type="button"
            onClick={() => onTogglePlacement(im.id)}
            className="rounded border border-gray-300 bg-gray-50 px-2 py-0.5 text-gray-700 hover:border-gray-500"
          >
            {inExplanation ? "Move to Stem" : "Move to Explanation"}
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            onClick={() => onRemove(im.id)}
            className="ml-auto rounded px-1.5 py-0.5 text-red-600 hover:bg-red-50"
          >
            Remove
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="mb-4 flex flex-wrap gap-3">
      {images.map((im, i) => {
        const label = im.caption || `Exhibit ${i + 1}`;
        if (im.graphSpec) {
          return (
            <div key={im.id} className="w-full max-w-xl rounded-lg border border-ex-border bg-white p-2 shadow-sm">
              <button
                type="button"
                className="group block w-full text-left transition hover:opacity-95"
                onClick={() => {
                  setZoom(1);
                  setOpen(im.id);
                }}
                title="Click to enlarge"
              >
                <MedicalGraph spec={im.graphSpec} />
                <span className="block px-1 pt-1.5 text-xs text-gray-600">{label} · click to zoom</span>
              </button>
              {renderControls(im)}
            </div>
          );
        }
        if (urls[im.id]) {
          return (
            <div key={im.id} className="rounded-lg border border-ex-border bg-white p-1.5 shadow-sm">
              <button
                type="button"
                className="group block text-left transition hover:opacity-95"
                onClick={() => {
                  setZoom(1);
                  setOpen(im.id);
                }}
                title="Click to enlarge"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={urls[im.id]} alt={label} className="max-h-72 max-w-full object-contain" />
                <span className="block px-1 pt-1 text-xs text-gray-600">{label} · click to zoom</span>
              </button>
              {renderControls(im)}
            </div>
          );
        }
        return (
          <div key={im.id} className="rounded-lg border border-dashed border-ex-border bg-white p-2">
            <div className="grid h-20 w-44 place-items-center text-xs text-ex-muted">Figure missing</div>
            {renderControls(im)}
          </div>
        );
      })}
      {openImg && (openImg.graphSpec || urls[openImg.id]) && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black/85" role="dialog" aria-label="Exhibit">
          <div className="flex items-center gap-2 p-2 text-sm text-white">
            <span className="flex-1 truncate">{openImg.caption || "Exhibit"}</span>
            <button type="button" className="rounded px-3 py-1 hover:bg-white/15" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>−</button>
            <span className="w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <button type="button" className="rounded px-3 py-1 hover:bg-white/15" onClick={() => setZoom((z) => Math.min(4, z + 0.25))}>+</button>
            <button type="button" className="rounded px-3 py-1 hover:bg-white/15" onClick={() => setOpen(null)}>Close ✕</button>
          </div>
          <div className="thin-scroll flex-1 overflow-auto p-4">
            {openImg.graphSpec ? (
              <div style={{ width: `${zoom * 100}%`, maxWidth: "none" }} className="mx-auto max-w-4xl bg-white p-3 shadow-lg">
                <MedicalGraph spec={openImg.graphSpec} />
              </div>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={urls[openImg.id]} alt={openImg.caption || "Exhibit"} style={{ width: `${zoom * 100}%`, maxWidth: "none" }} className="mx-auto block bg-white" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
