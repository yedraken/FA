"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GraphStudio } from "@/components/media/GraphStudio";
import { Modal } from "@/components/ui/Modal";
import { btn, input, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import type { GraphSpec } from "@/lib/media/graphTypes";
import {
  cacheOnlineImageToReservoir,
  ONLINE_CATEGORIES,
  searchNihBioArtImages,
  searchOpenIImages,
  searchReactomePathways,
  searchWikimediaImages,
  type OnlineImageHit,
  type OnlineSearchCategory,
} from "@/lib/media/onlineSearch";
import {
  autoTagMediaImage,
  defaultBlindedCaption,
  downscaleDataUrl,
  listMedia,
  MEDIA_KINDS,
  newMediaId,
  normalizeTags,
  saveMedia,
} from "@/lib/media/reservoir";
import { ORGAN_SYSTEMS, type MediaItem, type MediaKind, type OrganSystem } from "@/lib/types";

export interface PickedFigure {
  mediaItem?: MediaItem;
  graphSpec?: GraphSpec;
  dataUrl?: string;
  width?: number;
  height?: number;
  caption?: string;
  attribution?: string;
  sourceRef?: string;
}

type ModalTab = "reservoir" | "online" | "graph" | "upload" | "crop";

export function MediaPickerModal({
  open,
  onClose,
  onPick,
  title = "Add exhibit or medical figure",
  cropTab,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (picked: PickedFigure) => void;
  title?: string;
  /** Optional cropper UI passed from Import page */
  cropTab?: ReactNode;
}) {
  const [tab, setTab] = useState<ModalTab>(cropTab ? "crop" : "reservoir");
  const [pool, setPool] = useState<MediaItem[]>([]);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<MediaKind | "all">("all");

  // Online search state
  const [onlineQ, setOnlineQ] = useState("");
  const [onlineCat, setOnlineCat] = useState<OnlineSearchCategory>("all");
  const [onlineHits, setOnlineHits] = useState<OnlineImageHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [onlineErr, setOnlineErr] = useState<string | null>(null);
  const [savingHitId, setSavingHitId] = useState<string | null>(null);

  // Upload state
  const [upTitle, setUpTitle] = useState("");
  const [upCaption, setUpCaption] = useState("Clinical exhibit");
  const [upDesc, setUpDesc] = useState("");
  const [upKind, setUpKind] = useState<MediaKind>("other");
  const [upSystem, setUpSystem] = useState<OrganSystem>("Multisystem");
  const [upTags, setUpTags] = useState("");
  const [upDataUrl, setUpDataUrl] = useState<string | null>(null);
  const [upDims, setUpDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [tagging, setTagging] = useState(false);
  const [upErr, setUpErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const hasCropTab = Boolean(cropTab);
  useEffect(() => {
    if (!open) return;
    setTab(hasCropTab ? "crop" : "reservoir");
    listMedia().then(setPool).catch(() => setPool([]));
  }, [open, hasCropTab]);

  const filteredPool = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pool.filter((m) => {
      if (kindFilter !== "all" && m.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.system.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [pool, query, kindFilter]);

  const runOnlineSearch = async () => {
    if (!onlineQ.trim()) return;
    setSearching(true);
    setOnlineErr(null);
    try {
      const [ba, rc, wm, oi] = await Promise.all([
        onlineCat === "all" || onlineCat === "bioart"
          ? searchNihBioArtImages(onlineQ).catch(() => [] as OnlineImageHit[])
          : Promise.resolve([] as OnlineImageHit[]),
        onlineCat === "all" || onlineCat === "reactome"
          ? searchReactomePathways(onlineQ).catch(() => [] as OnlineImageHit[])
          : Promise.resolve([] as OnlineImageHit[]),
        onlineCat === "bioart" || onlineCat === "reactome"
          ? Promise.resolve([] as OnlineImageHit[])
          : searchWikimediaImages(onlineQ, onlineCat).catch((e) => {
              setOnlineErr((e as Error).message);
              return [] as OnlineImageHit[];
            }),
        searchOpenIImages(onlineQ, onlineCat),
      ]);
      const combined = [...ba, ...rc, ...wm, ...oi.hits];
      setOnlineHits(combined);
      if (!combined.length) {
        setOnlineErr(oi.error ?? "No free medical images found for that query. Try broader medical terms.");
      }
    } finally {
      setSearching(false);
    }
  };

  const pickOnlineHit = async (hit: OnlineImageHit) => {
    setSavingHitId(hit.id);
    setOnlineErr(null);
    try {
      const saved = await cacheOnlineImageToReservoir(hit);
      setPool((p) => [saved, ...p]);
      onPick({
        mediaItem: saved,
        dataUrl: saved.dataUrl,
        width: saved.width,
        height: saved.height,
        caption: saved.caption,
        attribution: saved.attribution,
        sourceRef: saved.sourceRef,
      });
      onClose();
    } catch (e) {
      setOnlineErr(`Could not cache image: ${(e as Error).message}`);
    } finally {
      setSavingHitId(null);
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      setUpErr("Please pick an image file (PNG, JPEG, WebP).");
      return;
    }
    setUpErr(null);
    const raw = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
    const scaled = await downscaleDataUrl(raw, 1400);
    setUpDataUrl(scaled.dataUrl);
    setUpDims({ width: scaled.width, height: scaled.height });
    if (!upTitle) setUpTitle(file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "));
  };

  const runAutoTag = async () => {
    if (!upDataUrl) return;
    setTagging(true);
    setUpErr(null);
    try {
      const meta = await autoTagMediaImage(upDataUrl, { hint: upTitle });
      setUpTitle(meta.title);
      setUpCaption(meta.caption);
      setUpDesc(meta.description);
      setUpKind(meta.kind);
      setUpSystem(meta.system);
      setUpTags(meta.tags.join(", "));
    } catch (e) {
      setUpErr((e as Error).message);
    } finally {
      setTagging(false);
    }
  };

  const saveAndAttachUpload = async () => {
    if (!upDataUrl) return;
    const item: MediaItem = {
      id: newMediaId(),
      title: upTitle.trim() || "Uploaded exhibit",
      caption: upCaption.trim() || defaultBlindedCaption(upKind),
      description: upDesc.trim(),
      kind: upKind,
      system: upSystem,
      tags: normalizeTags(upTags),
      origin: "upload",
      dataUrl: upDataUrl,
      width: upDims.width,
      height: upDims.height,
      createdAt: Date.now(),
    };
    const saved = await saveMedia(item);
    onPick({
      mediaItem: saved,
      dataUrl: saved.dataUrl,
      width: saved.width,
      height: saved.height,
      caption: saved.caption,
    });
    onClose();
  };

  const tabs: [ModalTab, string][] = [
    ...(cropTab ? ([["crop", "Crop page / screenshot"]] as [ModalTab, string][]) : []),
    ["reservoir", `My Reservoir (${pool.length})`],
    ["online", "Search Online (Free)"],
    ["graph", "Build Graph ($0 API)"],
    ["upload", "Upload image"],
  ];

  return (
    <Modal open={open} onClose={onClose} title={title} width="max-w-5xl">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1 rounded-lg bg-app-bg p-1 text-sm">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                tab === id ? "bg-app-surface text-app-accent shadow-sm" : "text-app-muted hover:text-app-text"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "crop" && cropTab}

        {tab === "reservoir" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                className={`${input} min-w-48 flex-1`}
                placeholder="Search Reservoir by title, tag, or organ system…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select
                className={`${inputBase} w-auto`}
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as MediaKind | "all")}
              >
                <option value="all">All types</option>
                {MEDIA_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            {filteredPool.length === 0 ? (
              <div className="rounded-xl border border-dashed border-app-border p-8 text-center text-sm text-app-muted">
                Your Reservoir is empty or nothing matched. Try <strong>Search Online (Free)</strong>, <strong>Build Graph</strong>, or upload an image!
              </div>
            ) : (
              <div className="grid max-h-[55vh] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
                {filteredPool.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onPick({
                        mediaItem: m,
                        graphSpec: m.graphSpec,
                        dataUrl: m.dataUrl,
                        width: m.width,
                        height: m.height,
                        caption: m.caption,
                        attribution: m.attribution,
                        sourceRef: m.sourceRef,
                      });
                      onClose();
                    }}
                    className="group flex flex-col overflow-hidden rounded-xl border border-app-border bg-app-surface text-left transition hover:border-app-accent hover:shadow-md"
                  >
                    <div className="flex h-32 w-full items-center justify-center bg-white p-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={m.dataUrl} alt={m.title} className="max-h-full max-w-full object-contain" />
                    </div>
                    <div className="border-t border-app-border p-2">
                      <div className="truncate text-xs font-semibold text-app-text group-hover:text-app-accent">{m.title}</div>
                      <div className="truncate text-[11px] text-app-muted">
                        {m.system} · {m.kind}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "online" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                className={`${input} min-w-52 flex-1`}
                placeholder="Search e.g. 'Reed-Sternberg', 'pneumothorax x-ray', 'glomerulonephritis EM', 'atrial fibrillation ECG'…"
                value={onlineQ}
                onChange={(e) => setOnlineQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void runOnlineSearch();
                  }
                }}
              />
              <button type="button" className={btn.primary} disabled={searching || !onlineQ.trim()} onClick={() => void runOnlineSearch()}>
                {searching ? "Searching…" : "Search Wikimedia & NIH Open-i"}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ONLINE_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setOnlineCat(c.id)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    onlineCat === c.id ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            {onlineErr && <p className="text-xs text-app-amber">{onlineErr}</p>}
            {onlineHits.length > 0 && (
              <div className="grid max-h-[52vh] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
                {onlineHits.map((hit) => (
                  <div key={hit.id} className="flex flex-col overflow-hidden rounded-xl border border-app-border bg-app-surface">
                    <div className="flex h-32 items-center justify-center bg-white p-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={hit.thumbUrl} alt={hit.title} className="max-h-full max-w-full object-contain" />
                    </div>
                    <div className="flex flex-1 flex-col gap-1 border-t border-app-border p-2">
                      <div className="line-clamp-2 text-xs font-semibold">{hit.title}</div>
                      <div className="text-[10px] text-app-muted">
                        {hit.source === "wikimedia" ? "Wikimedia Commons" : "NIH Open-i"} · {hit.license}
                      </div>
                      <button
                        type="button"
                        className={`${btn.primary} mt-auto w-full py-1 text-xs`}
                        disabled={savingHitId === hit.id}
                        onClick={() => void pickOnlineHit(hit)}
                      >
                        {savingHitId === hit.id ? "Saving…" : "Cache & Attach"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "graph" && (
          <GraphStudio
            onSaved={(saved) => setPool((p) => [saved, ...p.filter((x) => x.id !== saved.id)])}
            onAttach={(spec, meta) => {
              onPick({
                mediaItem: meta.mediaItem,
                graphSpec: spec,
                dataUrl: meta.mediaItem?.dataUrl,
                width: 640,
                height: 420,
                caption: meta.caption || meta.title,
              });
              onClose();
            }}
          />
        )}

        {tab === "upload" && (
          <div className="space-y-3">
            <div
              onClick={() => fileRef.current?.click()}
              className="flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-app-border bg-app-bg/50 p-6 text-center hover:border-app-accent"
            >
              <div className="text-sm font-semibold">Click to choose a histology, radiology, ECG, or First Aid image</div>
              <div className="mt-1 text-xs text-app-muted">Stored locally in your Reservoir so future blocks can reuse it.</div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadFile(f);
                  e.target.value = "";
                }}
              />
            </div>
            {upErr && <p className="text-xs text-app-bad">{upErr}</p>}
            {upDataUrl && (
              <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
                <div className="flex items-center justify-center rounded-lg border border-app-border bg-white p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={upDataUrl} alt="Upload preview" className="max-h-44 object-contain" />
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">Figure metadata</span>
                    {hasKey() && (
                      <button type="button" className={btn.secondary} disabled={tagging} onClick={() => void runAutoTag()}>
                        {tagging ? "Tagging…" : "Auto-tag with AI"}
                      </button>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input className={input} placeholder="Reservoir title" value={upTitle} onChange={(e) => setUpTitle(e.target.value)} />
                    <input className={input} placeholder="Blinded exam caption" value={upCaption} onChange={(e) => setUpCaption(e.target.value)} />
                    <select className={input} value={upKind} onChange={(e) => setUpKind(e.target.value as MediaKind)}>
                      {MEDIA_KINDS.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                    <select className={input} value={upSystem} onChange={(e) => setUpSystem(e.target.value as OrganSystem)}>
                      {ORGAN_SYSTEMS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input className={input} placeholder="Tags (comma-separated)" value={upTags} onChange={(e) => setUpTags(e.target.value)} />
                  <input className={input} placeholder="Visual description (optional)" value={upDesc} onChange={(e) => setUpDesc(e.target.value)} />
                  <button type="button" className={btn.primary} onClick={() => void saveAndAttachUpload()}>
                    Save to Reservoir & Attach
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
