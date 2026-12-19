"use client";

// Normal vs disease comparison: the figure under study beside a normal reference of the same organ and modality.
// Side by side on wide screens, stacked on phones, with a "wipe" mode that overlays the two and a shared zoom.

import { useEffect, useMemo, useState } from "react";
import { getMedia } from "@/lib/media/reservoir";
import { listAllMediaWithAtlas, getBuiltInAtlasMedia } from "@/lib/media/atlasDiagrams";
import { normalCounterparts } from "@/lib/media/compare";
import type { MediaItem } from "@/lib/types";

export interface CompareSubject {
  title: string;
  dataUrl: string;
  kind?: MediaItem["kind"];
  system?: MediaItem["system"];
  tags?: string[];
  mediaId?: string;
}

export function CompareView({ subject, onClose }: { subject: CompareSubject; onClose: () => void }) {
  const [pool, setPool] = useState<MediaItem[] | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [normalUrl, setNormalUrl] = useState<string>("");
  const [mode, setMode] = useState<"side" | "wipe">("side");
  const [wipe, setWipe] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    void listAllMediaWithAtlas(true)
      .then((items) => alive && setPool(items))
      .catch(() => alive && setPool([]));
    return () => {
      alive = false;
    };
  }, []);

  const options = useMemo(() => (pool ? normalCounterparts(subject, pool, { query, limit: 12 }) : []), [pool, subject, query]);

  useEffect(() => {
    if (!pickedId && options.length) setPickedId(options[0].id);
  }, [options, pickedId]);

  useEffect(() => {
    let alive = true;
    if (!pickedId) {
      setNormalUrl("");
      return;
    }
    void (async () => {
      const m = (await getMedia(pickedId).catch(() => undefined)) ?? getBuiltInAtlasMedia(pickedId);
      if (alive) setNormalUrl(m?.dataUrl ?? "");
    })();
    return () => {
      alive = false;
    };
  }, [pickedId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const picked = options.find((o) => o.id === pickedId);
  const imgStyle = { width: `${zoom * 100}%`, maxWidth: "none" } as const;

  return (
    <div className="pt-safe pb-safe fixed inset-0 z-[80] flex flex-col bg-slate-950 text-white" role="dialog" aria-modal="true" aria-label="Compare with normal">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 p-2 text-sm">
        <span className="hidden min-w-0 flex-1 truncate font-semibold sm:inline">Compare with normal</span>
        <div className="flex overflow-hidden rounded border border-white/20" role="group" aria-label="Layout">
          {(["side", "wipe"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`min-h-9 px-3 ${mode === m ? "bg-white text-slate-900" : "hover:bg-white/10"}`}
            >
              {m === "side" ? "Side by side" : "Wipe"}
            </button>
          ))}
        </div>
        <button type="button" className="min-h-9 rounded px-3 hover:bg-white/15" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} aria-label="Zoom out">
          −
        </button>
        <span className="w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
        <button type="button" className="min-h-9 rounded px-3 hover:bg-white/15" onClick={() => setZoom((z) => Math.min(4, z + 0.25))} aria-label="Zoom in">
          +
        </button>
        <button type="button" className="ml-auto min-h-9 rounded px-3 hover:bg-white/15" onClick={onClose}>
          Close ✕
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-2 py-1.5 text-xs">
        <label className="flex min-w-[14rem] flex-1 items-center gap-2">
          <span className="hidden shrink-0 text-white/70 sm:inline">Normal reference</span>
          <select
            className="min-h-9 min-w-0 flex-1 rounded border border-white/20 bg-slate-900 px-2 text-white"
            value={pickedId ?? ""}
            onChange={(e) => setPickedId(e.target.value || null)}
          >
            {!options.length && <option value="">{pool ? "No normal reference found" : "Loading…"}</option>}
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title.slice(0, 90)}
              </option>
            ))}
          </select>
        </label>
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPickedId(null);
          }}
          placeholder="Search normals…"
          className="min-h-9 w-full rounded border border-white/20 bg-slate-900 px-2 text-white placeholder:text-white/40 sm:w-40"
          aria-label="Search normal references"
        />
      </div>

      {mode === "side" ? (
        <div className="grid min-h-0 flex-1 grid-rows-2 gap-px bg-white/10 md:grid-cols-2 md:grid-rows-1">
          <Pane label="Normal" caption={picked?.title} url={normalUrl} style={imgStyle} empty="Save a normal reference to the Reservoir (title it “Normal …”) to compare." />
          <Pane label="Disease" caption={subject.title} url={subject.dataUrl} style={imgStyle} />
        </div>
      ) : (
        <div className="relative min-h-0 flex-1 overflow-auto">
          <div className="relative mx-auto" style={{ width: `${zoom * 100}%`, maxWidth: zoom > 1 ? "none" : "64rem" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={subject.dataUrl} alt={subject.title} className="block w-full bg-white" />
            {normalUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={normalUrl}
                alt={picked?.title ?? "Normal reference"}
                className="absolute inset-0 block h-full w-full bg-white object-contain"
                style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }}
              />
            )}
            <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400" style={{ left: `${wipe}%` }} />
            <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 text-xs">Normal</span>
            <span className="absolute right-2 top-2 rounded bg-black/70 px-2 py-0.5 text-xs">Disease</span>
          </div>
          <div className="sticky bottom-0 bg-slate-950/90 px-3 py-2">
            <input type="range" min={0} max={100} value={wipe} onChange={(e) => setWipe(Number(e.target.value))} className="w-full" aria-label="Wipe position" />
          </div>
        </div>
      )}
    </div>
  );
}

function Pane({ label, caption, url, style, empty }: { label: string; caption?: string; url: string; style: React.CSSProperties; empty?: string }) {
  return (
    <section className="flex min-h-0 flex-col bg-slate-950" aria-label={label}>
      <div className="flex items-center gap-2 px-2 py-1 text-xs">
        <span className={`rounded px-1.5 py-0.5 font-bold ${label === "Normal" ? "bg-emerald-600" : "bg-rose-600"}`}>{label}</span>
        <span className="truncate text-white/70">{caption}</span>
      </div>
      <div className="thin-scroll min-h-0 flex-1 overflow-auto p-2">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={caption || label} style={style} className="mx-auto block bg-white object-contain" />
        ) : (
          <p className="grid h-full place-items-center p-4 text-center text-sm text-white/60">{empty ?? "Loading…"}</p>
        )}
      </div>
    </section>
  );
}
