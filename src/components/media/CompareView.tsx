"use client";

// Normal vs disease comparison: the figure under study beside a normal reference of the same organ and modality.
// Side by side on wide screens, stacked on phones, with a "wipe" mode that overlays the two and a shared zoom.

import { useEffect, useMemo, useState } from "react";
import { getMedia } from "@/lib/media/reservoir";
import { listAllMediaWithAtlas, getBuiltInAtlasMedia } from "@/lib/media/atlasDiagrams";
import { normalCounterparts, normalReferenceTitle, normalSearchCategory, normalSearchQuery } from "@/lib/media/compare";
import { cacheOnlineImageToReservoir, searchOnlineMedicalImages, type OnlineImageHit } from "@/lib/media/onlineSearch";
import { WipeCompare } from "@/components/media/WipeCompare";
import type { MediaItem } from "@/lib/types";

export interface CompareSubject {
  title: string;
  /** Matching only (never shown): the figure's own title and description behind its caption */
  matchText?: string;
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
  const [zoom, setZoom] = useState(1);
  const [query, setQuery] = useState("");
  // Open-licence normals found online (Wikimedia Commons, Wellcome, NIH Open-i), cached to the Reservoir on use.
  const [online, setOnline] = useState<{ busy: boolean; hits: OnlineImageHit[]; note?: string; q?: string } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const searchOnline = async () => {
    const q = (query.trim() ? `normal ${query.trim()}` : normalSearchQuery(subject)).replace(/^normal normal\b/i, "normal");
    setOnline({ busy: true, hits: [], q });
    try {
      const r = await searchOnlineMedicalImages(q, normalSearchCategory(subject.kind));
      setOnline({ busy: false, hits: r.hits.slice(0, 12), note: r.note, q });
    } catch (e) {
      setOnline({ busy: false, hits: [], note: (e as Error).message || "Online search failed", q });
    }
  };

  const pickOnline = async (hit: OnlineImageHit) => {
    setSaving(hit.id);
    try {
      const saved = await cacheOnlineImageToReservoir(hit, {
        title: normalReferenceTitle(hit.title),
        kind: subject.kind,
        system: subject.system,
        tags: ["normal", "reference", ...(online?.q ?? "").split(/\s+/).filter((w) => w.length > 2)],
      });
      setPool((prev) => [saved, ...(prev ?? []).filter((m) => m.id !== saved.id)]);
      setQuery("");
      setPickedId(saved.id);
      setOnline(null);
    } catch (e) {
      setOnline((o) => (o ? { ...o, note: `Couldn't download that image (${(e as Error).message}). Try another.` } : o));
    } finally {
      setSaving(null);
    }
  };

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
        <button
          type="button"
          className="min-h-9 rounded border border-white/20 px-3 hover:bg-white/10 disabled:opacity-50"
          disabled={online?.busy}
          onClick={() => void searchOnline()}
          title="Wikimedia Commons, Wellcome Collection and NIH Open-i"
        >
          {online?.busy ? "Searching…" : "Find open-licence normals online"}
        </button>
      </div>

      {online && !online.busy && (
        <div className="border-b border-white/10 px-2 py-2 text-xs" aria-label="Online normal references">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="text-white/70">
              {online.hits.length ? `Open-licence results for “${online.q}” · choose one to save it to your Reservoir` : online.note || "No results."}
            </span>
            <button type="button" className="ml-auto min-h-8 rounded px-2 hover:bg-white/10" onClick={() => setOnline(null)}>
              Hide
            </button>
          </div>
          {online.hits.length > 0 && (
            <div className="thin-scroll flex gap-2 overflow-x-auto pb-1">
              {online.hits.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  disabled={!!saving}
                  onClick={() => void pickOnline(h)}
                  className="w-32 shrink-0 rounded border border-white/15 bg-slate-900 p-1 text-left hover:border-amber-400 disabled:opacity-60"
                  title={`${h.title} · ${h.license || h.attribution}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={h.thumbUrl || h.fullUrl} alt={h.title} className="h-20 w-full rounded bg-white object-contain" loading="lazy" referrerPolicy="no-referrer" />
                  <span className="mt-1 line-clamp-2 block text-[11px] leading-tight">{saving === h.id ? "Saving…" : h.title}</span>
                  <span className="block truncate text-[10px] text-white/50">{h.license || h.source}</span>
                </button>
              ))}
            </div>
          )}
          {online.hits.length > 0 && online.note && <p className="mt-1 text-amber-300">{online.note}</p>}
        </div>
      )}

      {mode === "side" ? (
        <div className="grid min-h-0 flex-1 grid-rows-2 gap-px bg-white/10 md:grid-cols-2 md:grid-rows-1">
          <Pane label="Normal" caption={picked?.title} url={normalUrl} style={imgStyle} empty="Save a normal reference to the Reservoir (title it “Normal …”) to compare." />
          <Pane label="Disease" caption={subject.title} url={subject.dataUrl} style={imgStyle} />
        </div>
      ) : (
        <WipeCompare base={subject.dataUrl} overlay={normalUrl} baseAlt={subject.title} overlayAlt={picked?.title ?? "Normal reference"} zoom={zoom} />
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
