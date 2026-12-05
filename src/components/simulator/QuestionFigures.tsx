"use client";

import { useEffect, useState } from "react";
import { getOne } from "@/lib/db/qbankDb";
import type { QuestionImage } from "@/lib/types";

const cache = new Map<string, string>();

/** Figures (ECG, imaging, histology…) for imported questions, with a zoomable lightbox. */
export function QuestionFigures({ images }: { images: QuestionImage[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    let alive = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const im of images) {
        let u = cache.get(im.assetId);
        if (!u) {
          const a = await getOne("assets", im.assetId);
          if (a) {
            u = a.dataUrl;
            cache.set(im.assetId, u);
          }
        }
        if (u) next[im.id] = u;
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
  return (
    <div className="mb-4 flex flex-wrap gap-3">
      {images.map((im, i) =>
        urls[im.id] ? (
          <button
            key={im.id}
            className="group rounded border border-ex-border bg-white p-1 text-left"
            onClick={() => {
              setZoom(1);
              setOpen(im.id);
            }}
            title="Click to enlarge"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={urls[im.id]} alt={im.caption || `Exhibit ${i + 1}`} className="max-h-72 max-w-full object-contain" />
            <span className="block px-1 pt-1 text-xs text-gray-600">{im.caption || `Exhibit ${i + 1}`} · click to zoom</span>
          </button>
        ) : (
          <div key={im.id} className="grid h-24 w-40 place-items-center rounded border border-dashed border-ex-border text-xs text-ex-muted">
            Figure missing
          </div>
        ),
      )}
      {openImg && urls[openImg.id] && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black/85" role="dialog" aria-label="Exhibit">
          <div className="flex items-center gap-2 p-2 text-sm text-white">
            <span className="flex-1 truncate">{openImg.caption || "Exhibit"}</span>
            <button className="rounded px-3 py-1 hover:bg-white/15" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>−</button>
            <span className="w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <button className="rounded px-3 py-1 hover:bg-white/15" onClick={() => setZoom((z) => Math.min(4, z + 0.25))}>+</button>
            <button className="rounded px-3 py-1 hover:bg-white/15" onClick={() => setOpen(null)}>Close ✕</button>
          </div>
          <div className="thin-scroll flex-1 overflow-auto p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={urls[openImg.id]} alt={openImg.caption || "Exhibit"} style={{ width: `${zoom * 100}%`, maxWidth: "none" }} className="mx-auto block bg-white" />
          </div>
        </div>
      )}
    </div>
  );
}
