"use client";
// The original page(s) a question came from, shown next to it in review: PDF pages (rendered on demand) or the
// screenshots. Tabs for each page, fit-width or full-size, and open in a large view.

import { useEffect, useRef, useState } from "react";
import { isLowMemoryDevice } from "@/lib/util/device";

export interface OriginalPageRef {
  key: string;
  label: string;
  load: () => Promise<string>;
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

export default function OriginalPages({ refs }: { refs: OriginalPageRef[] }) {
  const [at, setAt] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const [full, setFull] = useState(false);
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
    const r = curRef.current;
    if (!r) return;
    loadOriginal(r)
      .then((s) => live && setSrc(s))
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [curKey]);

  if (!refs.length) return <div className="grid h-40 place-items-center rounded border border-dashed border-app-border text-xs text-app-muted">No original page recorded for this question.</div>;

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
        <span className="ml-auto flex gap-1">
          <button type="button" className="rounded bg-app-bg px-1.5 py-0.5 text-app-muted hover:text-app-text" onClick={() => setFull((f) => !f)}>
            {full ? "Fit width" : "Actual size"}
          </button>
          <button type="button" className="rounded bg-app-bg px-1.5 py-0.5 text-app-muted hover:text-app-text" onClick={() => setBig(true)} disabled={!src}>
            Enlarge
          </button>
        </span>
      </div>
      <div className="max-h-[70vh] overflow-auto rounded border border-app-border bg-white">
        {err ? (
          <div className="p-4 text-xs text-app-bad">Couldn&apos;t show this page: {err}</div>
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={cur.label} className={full ? "max-w-none" : "w-full"} />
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
