"use client";
// The original page(s) a question came from, shown next to it in review: PDF pages (rendered on demand) or the
// screenshots. Tabs for each page, fit-width or full-size, enlarge, plus 1-click Auto-crop Exhibit & drag-to-crop
// directly onto the question's stem or explanation figures.

import { useEffect, useRef, useState } from "react";
import { clampBox, cropDataUrl, detectExhibitModalBox, type BBox } from "@/lib/import/figures";
import { isLowMemoryDevice } from "@/lib/util/device";

export interface OriginalPageRef {
  key: string;
  label: string;
  load: () => Promise<string>;
}

export interface CroppedOriginalResult {
  dataUrl: string;
  width: number;
  height: number;
  bbox: BBox;
  placement: "stem" | "explanation";
  label: string;
}

const cache = new Map<string, Promise<string>>();

export function clearOriginalCache() {
  cache.clear();
}

export function loadOriginal(ref: OriginalPageRef): Promise<string> {
  if (!cache.has(ref.key)) {
    const maxCache = isLowMemoryDevice() ? 8 : 24;
    while (cache.size >= maxCache) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    const p = ref.load().catch((e) => {
      cache.delete(ref.key);
      throw e;
    });
    cache.set(ref.key, p);
  }
  return cache.get(ref.key)!;
}

export default function OriginalPages({
  refs,
  onAttachCrop,
}: {
  refs: OriginalPageRef[];
  onAttachCrop?: (crop: CroppedOriginalResult) => void;
}) {
  const [at, setAt] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const [full, setFull] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [box, setBox] = useState<BBox>([0.1, 0.12, 0.9, 0.85]);
  const [busyCrop, setBusyCrop] = useState(false);
  const [cropMsg, setCropMsg] = useState<string | null>(null);
  const dragStartRef = useRef<[number, number] | null>(null);
  const imgWrapRef = useRef<HTMLDivElement | null>(null);

  const safeAt = Math.min(at, Math.max(0, refs.length - 1));
  const cur = refs[safeAt];
  // the parent rebuilds the refs on every render; only reload when the page itself changes
  const curRef = useRef(cur);
  curRef.current = cur;
  const curKey = cur?.key;

  useEffect(() => {
    let live = true;
    setSrc(null);
    setErr(null);
    setCropping(false);
    setCropMsg(null);
    const r = curRef.current;
    if (!r) return;
    loadOriginal(r)
      .then((s) => live && setSrc(s))
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [curKey]);

  const runAutoCrop = async () => {
    if (!src || busyCrop) return;
    setBusyCrop(true);
    setCropMsg(null);
    try {
      const detected = await detectExhibitModalBox(src);
      setBox(detected ?? [0.1, 0.12, 0.9, 0.85]);
      setFull(false);
      setCropping(true);
      setCropMsg(detected ? "Detected diagram region — click Attach or drag to adjust." : "Drag over the diagram, then click Attach.");
    } finally {
      setBusyCrop(false);
    }
  };

  const commitCrop = async (placement: "stem" | "explanation") => {
    if (!src || !onAttachCrop || busyCrop) return;
    setBusyCrop(true);
    try {
      const cropped = await cropDataUrl(src, box);
      onAttachCrop({
        ...cropped,
        bbox: box,
        placement,
        label: cur?.label || "Exhibit diagram",
      });
      setCropping(false);
      setCropMsg(`✓ Attached cropped diagram to ${placement}`);
      setTimeout(() => setCropMsg((m) => (m?.startsWith("✓") ? null : m)), 3000);
    } catch (e) {
      setCropMsg(`Crop failed: ${(e as Error).message}`);
    } finally {
      setBusyCrop(false);
    }
  };

  const relPoint = (e: React.PointerEvent<HTMLDivElement>): [number, number] => {
    const rect = imgWrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return [0.5, 0.5];
    return [
      Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    ];
  };

  if (!refs.length) return <div className="grid h-40 place-items-center rounded border border-dashed border-app-border text-xs text-app-muted">No original page recorded for this question.</div>;

  const isExplanationPage = /explanation/i.test(cur?.label ?? "");

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        <span className="font-semibold text-app-muted">Original:</span>
        {refs.map((r, i) => (
          <button
            key={r.key}
            type="button"
            className={`rounded px-1.5 py-0.5 ${i === safeAt ? "bg-app-accent font-semibold text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`}
            onClick={() => setAt(i)}
          >
            {r.label}
          </button>
        ))}
        <span className="ml-auto flex flex-wrap gap-1">
          {onAttachCrop && src && (
            <>
              <button
                type="button"
                className="rounded bg-app-accent-soft px-1.5 py-0.5 font-medium text-app-accent hover:bg-app-accent hover:text-white disabled:opacity-50"
                onClick={() => void runAutoCrop()}
                disabled={busyCrop}
                title="Automatically detect the Exhibit Display / biological diagram box on this page"
              >
                Auto-crop
              </button>
              <button
                type="button"
                className={`rounded px-1.5 py-0.5 font-medium ${cropping ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`}
                onClick={() => {
                  setFull(false);
                  setCropping((v) => !v);
                  setCropMsg(null);
                }}
                title="Drag a box over any diagram on this page to attach it as an image"
              >
                Crop
              </button>
            </>
          )}
          <button type="button" className="rounded bg-app-bg px-1.5 py-0.5 text-app-muted hover:text-app-text" onClick={() => setFull((f) => !f)}>
            {full ? "Fit width" : "Actual size"}
          </button>
          <button type="button" className="rounded bg-app-bg px-1.5 py-0.5 text-app-muted hover:text-app-text" onClick={() => setBig(true)} disabled={!src}>
            Enlarge
          </button>
        </span>
      </div>

      {cropping && src && onAttachCrop && (
        <div className="flex flex-wrap items-center gap-1.5 rounded border border-app-accent/40 bg-app-accent-soft/40 px-2 py-1.5 text-[11px]">
          <span className="text-app-text">Drag over the diagram, then attach:</span>
          <button
            type="button"
            disabled={busyCrop}
            onClick={() => void commitCrop(isExplanationPage ? "explanation" : "stem")}
            className="rounded bg-app-accent px-2 py-0.5 font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            ✓ Attach to {isExplanationPage ? "Explanation" : "Stem"}
          </button>
          <button
            type="button"
            disabled={busyCrop}
            onClick={() => void commitCrop(isExplanationPage ? "stem" : "explanation")}
            className="rounded border border-app-border bg-app-surface px-2 py-0.5 font-medium text-app-text hover:border-app-accent disabled:opacity-50"
          >
            Attach to {isExplanationPage ? "Stem" : "Explanation"}
          </button>
          <button type="button" onClick={() => setCropping(false)} className="ml-auto text-app-muted hover:text-app-text">
            Cancel
          </button>
        </div>
      )}
      {cropMsg && <div className="text-[11px] font-medium text-app-accent">{cropMsg}</div>}

      <div className="max-h-[70vh] overflow-auto rounded border border-app-border bg-white">
        {err ? (
          <div className="p-4 text-xs text-app-bad">Couldn&apos;t show this page: {err}</div>
        ) : src ? (
          <div
            ref={imgWrapRef}
            className={`relative overflow-hidden select-none ${cropping ? "cursor-crosshair touch-none" : ""}`}
            onPointerDown={(e) => {
              if (!cropping) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const pt = relPoint(e);
              dragStartRef.current = pt;
              setBox(clampBox([pt[0], pt[1], pt[0] + 0.02, pt[1] + 0.02]));
            }}
            onPointerMove={(e) => {
              if (!cropping || !dragStartRef.current) return;
              const [sx, sy] = dragStartRef.current;
              const [cx, cy] = relPoint(e);
              setBox(clampBox([sx, sy, cx, cy]));
            }}
            onPointerUp={() => {
              dragStartRef.current = null;
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={cur.label} draggable={false} className={full && !cropping ? "max-w-none" : "block w-full"} />
            {cropping && (
              <>
                <div className="pointer-events-none absolute left-0 right-0 top-0 bg-slate-900/45" style={{ height: `${box[1] * 100}%` }} />
                <div className="pointer-events-none absolute bottom-0 left-0 right-0 bg-slate-900/45" style={{ top: `${box[3] * 100}%` }} />
                <div
                  className="pointer-events-none absolute left-0 bg-slate-900/45"
                  style={{ top: `${box[1] * 100}%`, height: `${(box[3] - box[1]) * 100}%`, width: `${box[0] * 100}%` }}
                />
                <div
                  className="pointer-events-none absolute right-0 bg-slate-900/45"
                  style={{ top: `${box[1] * 100}%`, height: `${(box[3] - box[1]) * 100}%`, left: `${box[2] * 100}%` }}
                />
                <div
                  className="pointer-events-none absolute border-2 border-sky-500 bg-transparent"
                  style={{
                    left: `${box[0] * 100}%`,
                    top: `${box[1] * 100}%`,
                    width: `${(box[2] - box[0]) * 100}%`,
                    height: `${(box[3] - box[1]) * 100}%`,
                  }}
                />
              </>
            )}
          </div>
        ) : (
          <div className="grid h-40 place-items-center text-xs text-app-muted">Loading {cur.label}…</div>
        )}
      </div>
      {big && src && (
        <div className="pt-safe pb-safe fixed inset-0 z-50 flex flex-col bg-black/80 p-4" role="dialog" aria-label={`Original ${cur.label}`} onClick={() => setBig(false)}>
          <div className="mb-2 flex items-center gap-2 text-sm text-white">
            <span className="font-semibold">{cur.label}</span>
            <button type="button" className="ml-auto rounded bg-white/20 px-3 py-1" onClick={() => setBig(false)}>
              Close
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={cur.label} className="mx-auto max-w-none" />
          </div>
        </div>
      )}
    </div>
  );
}
