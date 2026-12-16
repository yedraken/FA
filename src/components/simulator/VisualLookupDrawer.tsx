"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { CustomSvgCreator } from "@/components/media/CustomSvgCreator";
import { MedicalGraph } from "@/components/simulator/MedicalGraph";
import { imageAiConfig } from "@/lib/ai/client";
import {
  cacheOnlineImageToReservoir,
  findVerifiedOnlineImageForQuestion,
  ONLINE_CATEGORIES,
  searchOnlineMedicalImages,
  type OnlineImageHit,
  type OnlineSearchCategory,
} from "@/lib/media/onlineSearch";
import { defaultBlindedCaption, tokenizeMedicalText } from "@/lib/media/reservoir";
import { ensureAtlasInReservoir, isBuiltInAtlasId, listAllMediaWithAtlas } from "@/lib/media/atlasDiagrams";
import type { MediaItem, Question, QuestionImage } from "@/lib/types";
import { uid } from "@/lib/util/id";

type LookupTab = "reservoir" | "online" | "svg";

function buildPostAnswerChips(q: Question): string[] {
  const raw: string[] = [];
  if (q.explanation.faFactTag?.trim()) raw.push(q.explanation.faFactTag.trim());
  if (q.sourceFact.title?.trim() && !/^(UWorld|AMBOSS|NBME|Free 120)/i.test(q.sourceFact.title.trim())) {
    raw.push(q.sourceFact.title.trim());
  }
  for (const t of q.tags ?? []) {
    if (t.length >= 3 && !/^(uworld|amboss|nbme_sa|nbme_cms|free120|other)$/i.test(t)) {
      raw.push(t.replace(/-/g, " "));
    }
  }
  if (q.system && q.system !== "Multisystem") raw.push(q.system);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    const clean = r.replace(/\s+/g, " ").trim().slice(0, 48);
    const key = clean.toLowerCase();
    if (clean.length < 3 || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 5) break;
  }
  return out;
}

function relevanceScore(item: MediaItem, q: Question): number {
  const qText = [q.explanation.faFactTag, q.sourceFact.title, q.sourceFact.fact, ...(q.tags ?? [])].filter(Boolean).join(" ");
  const qTokens = tokenizeMedicalText(qText);
  if (!qTokens.length) return 0;
  const qLower = qText.toLowerCase();
  let score = 0;
  for (const tag of item.tags) {
    const tl = tag.toLowerCase();
    if (tl.length >= 3 && qLower.includes(tl)) score += tl.includes(" ") ? 6 : 3.5;
  }
  const titleTokens = new Set(tokenizeMedicalText(item.title));
  const descTokens = new Set(tokenizeMedicalText(item.description));
  for (const qt of qTokens) {
    if (titleTokens.has(qt)) score += 3;
    else if (descTokens.has(qt)) score += 1.5;
  }
  if (score > 0 && item.system.toLowerCase() === q.system.toLowerCase()) score += 1.5;
  return score;
}

/** Side panel in the Exam Simulator to search the local Media Reservoir, free online repositories, or draw an AI Custom SVG. */
export function VisualLookupDrawer({
  q,
  reveal,
  locked,
  replaceImageId = null,
  onClearReplace,
  onAttach,
  onClose,
}: {
  q: Question;
  reveal: boolean;
  locked?: string;
  /** When set, picking or generating any visual replaces this specific QuestionImage in-place. */
  replaceImageId?: string | null;
  onClearReplace?: () => void;
  onAttach: (img: QuestionImage, replaceId?: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const replacingImg = replaceImageId ? (q.images ?? []).find((im) => im.id === replaceImageId) ?? null : null;
  const [tab, setTab] = useState<LookupTab>("reservoir");
  const [query, setQuery] = useState("");
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [loadingReservoir, setLoadingReservoir] = useState(true);

  const [category, setCategory] = useState<OnlineSearchCategory>("all");
  const [hits, setHits] = useState<OnlineImageHit[]>([]);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [autoFinding, setAutoFinding] = useState(false);
  const [attachPlacement, setAttachPlacement] = useState<"stem" | "explanation">(() =>
    replacingImg?.placement ?? (reveal ? "explanation" : "stem"),
  );
  const [onlineErr, setOnlineErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [zoom, setZoom] = useState<{ src?: string; item?: MediaItem; title: string; attribution?: string } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setAttachPlacement(replacingImg?.placement ?? (reveal ? "explanation" : "stem"));
  }, [reveal, q.id, replacingImg?.placement]);

  useEffect(() => {
    let alive = true;
    setLoadingReservoir(true);
    void listAllMediaWithAtlas()
      .then((items) => {
        if (alive) setMedia(items);
      })
      .finally(() => {
        if (alive) setLoadingReservoir(false);
      });
    return () => {
      alive = false;
    };
  }, [q.id]);

  useEffect(() => {
    if (!locked) setTimeout(() => inputRef.current?.focus(), 60);
  }, [locked, tab]);

  const attachedMediaIds = useMemo(() => new Set((q.images ?? []).map((im) => im.mediaId).filter(Boolean)), [q.images]);
  const chips = useMemo(() => (reveal ? buildPostAnswerChips(q) : []), [q, reveal]);

  const filteredMedia = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = media
      .map((item) => ({ item, rel: reveal ? relevanceScore(item, q) : 0 }))
      .filter(({ item }) => {
        if (!needle) return true;
        const hay = `${item.title} ${item.caption} ${item.description} ${item.system} ${item.kind} ${item.tags.join(" ")} ${item.sourceRef ?? ""}`.toLowerCase();
        return needle.split(/\s+/).every((tok) => hay.includes(tok));
      });
    if (reveal && !needle) {
      list.sort((a, b) => b.rel - a.rel || b.item.createdAt - a.item.createdAt);
    }
    return list;
  }, [media, query, reveal, q]);

  const runOnlineSearch = async (searchText?: string, catOverride?: OnlineSearchCategory) => {
    const qStr = (searchText ?? query).trim();
    if (!qStr) return;
    const cat = catOverride ?? category;
    setSearchingOnline(true);
    setOnlineErr(null);
    try {
      const res = await searchOnlineMedicalImages(qStr, cat);
      setHits(res.hits);
      if (res.note) setOnlineErr(res.note);
    } catch (e) {
      setOnlineErr((e as Error).message);
    } finally {
      setSearchingOnline(false);
    }
  };

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800);
  };

  const handleAutoFindWithAi = async () => {
    if (autoFinding) return;
    setAutoFinding(true);
    setOnlineErr(null);
    try {
      const correctChoice = q.choices.find((c) => c.id === q.correctChoiceId)?.text;
      const res = await findVerifiedOnlineImageForQuestion(
        {
          imageQuery: query.trim() || undefined,
          title: q.explanation.faFactTag || q.sourceFact.title,
          stem: q.stem,
          leadIn: q.leadIn,
          correctText: correctChoice,
          testedConcept: q.explanation.faFactTag || q.sourceFact.title,
          system: q.system,
        },
        {
          existingPool: media,
          usedMediaIds: new Set(Array.from(attachedMediaIds).filter((x): x is string => !!x)),
          preferStem: false,
          allowGenericFallback: true,
          verifyWithVision: true,
        },
      );
      if (!res) {
        setOnlineErr("No matching open-access image passed the check. Try typing specific visual keywords above.");
        return;
      }
      setMedia((prev) => [res.media, ...prev.filter((x) => x.id !== res.media.id)]);
      await onAttach(
        {
          id: replaceImageId ?? uid("fig"),
          mediaId: res.media.id,
          caption: res.media.caption,
          attribution: res.media.attribution,
          sourceRef: res.media.sourceRef,
          placement: replaceImageId ? attachPlacement : res.placement,
        },
        replaceImageId,
      );
      flash(
        replaceImageId
          ? `Replaced figure with “${res.media.title}”`
          : `${res.visionChecked ? "Vision AI" : "Online"} → ${res.placement === "stem" ? "Question exhibit" : "Explanation figure"}: ${res.reason}`,
      );
    } catch (e) {
      setOnlineErr((e as Error).message);
    } finally {
      setAutoFinding(false);
    }
  };

  const handleAttachReservoir = async (m: MediaItem) => {
    setBusyId(m.id);
    try {
      if (isBuiltInAtlasId(m.id)) {
        await ensureAtlasInReservoir(m.id);
      }
      const img: QuestionImage = {
        id: replaceImageId ?? uid("fig"),
        mediaId: m.id,
        ...(m.graphSpec ? { graphSpec: m.graphSpec } : {}),
        caption: m.caption || defaultBlindedCaption(m.kind),
        attribution: m.attribution,
        sourceRef: m.sourceRef,
        placement: attachPlacement,
      };
      await onAttach(img, replaceImageId);
      flash(
        replaceImageId
          ? `Replaced figure with “${m.title}”`
          : `Attached “${m.title}” to ${attachPlacement === "stem" ? "Question" : "Explanation"}`,
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleOnlineAction = async (hit: OnlineImageHit, alsoAttach: boolean) => {
    setBusyId(hit.id);
    try {
      const saved = await cacheOnlineImageToReservoir(hit, {
        system: q.system,
        caption: defaultBlindedCaption(hit.suggestedKind),
        tags: [...query.split(/\s+/), ...hit.title.split(/\s+/)],
      });
      setMedia((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
      if (alsoAttach) {
        await onAttach(
          {
            id: replaceImageId ?? uid("fig"),
            mediaId: saved.id,
            caption: saved.caption,
            attribution: saved.attribution,
            sourceRef: saved.sourceRef,
            placement: attachPlacement,
          },
          replaceImageId,
        );
        flash(
          replaceImageId
            ? "Saved to Reservoir & replaced figure"
            : `Saved to Reservoir & attached to ${attachPlacement === "stem" ? "Question" : "Explanation"}`,
        );
      } else {
        flash("Saved to Media Reservoir");
      }
    } catch (e) {
      setOnlineErr(`Could not download image: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleAttachCustomSvg = async (saved: MediaItem) => {
    setMedia((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
    await onAttach(
      {
        id: replaceImageId ?? uid("fig"),
        mediaId: saved.id,
        caption: saved.caption || saved.title,
        attribution: saved.attribution,
        sourceRef: saved.sourceRef,
        placement: attachPlacement,
      },
      replaceImageId,
    );
    flash(replaceImageId ? `Replaced figure with “${saved.title}”` : `Attached “${saved.title}” to ${attachPlacement === "stem" ? "Question" : "Explanation"}`);
  };

  const defaultSvgTopic = q.explanation.faFactTag || q.sourceFact.title || q.system;

  return (
    <aside
      className="pt-safe pb-safe fixed inset-0 z-40 flex flex-col bg-ex-bg text-ex-text lg:static lg:inset-auto lg:z-auto lg:w-[410px] lg:shrink-0 lg:border-l lg:border-ex-border lg:p-0"
      aria-label="Visuals and Media Reservoir lookup"
    >
      <div className="flex items-center justify-between bg-ex-bar px-3 py-2 text-ex-bar-text">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{replaceImageId ? "Swap Question Figure" : "Visual Lookup · Reservoir"}</div>
          <div className="truncate text-[11px] opacity-80">
            {replaceImageId
              ? "Pick a better figure from Atlas, Reservoir, Online, or draw a Custom SVG"
              : reveal
                ? "Review mode · topic suggestions unlocked"
                : "Exam-safe lookup · no spoilers"}
          </div>
        </div>
        <button onClick={onClose} className="rounded px-2 py-0.5 text-sm hover:bg-white/10" aria-label="Close visual lookup">
          ✕
        </button>
      </div>

      {locked ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-sm text-ex-muted">
          <p className="max-w-xs">{locked}</p>
        </div>
      ) : (
        <>
          <div className="space-y-2 border-b border-ex-border p-3">
            {replacingImg && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs">
                <span className="min-w-0 truncate">
                  Replacing: <strong>{replacingImg.caption || "Current figure"}</strong>
                </span>
                {onClearReplace && (
                  <button type="button" onClick={onClearReplace} className="shrink-0 font-semibold text-ex-nav-active hover:underline">
                    Cancel swap
                  </button>
                )}
              </div>
            )}

            <div className="flex gap-1 rounded-md bg-ex-panel p-1 text-xs">
              <button
                type="button"
                onClick={() => setTab("reservoir")}
                className={`flex-1 rounded px-2 py-1 font-semibold transition ${tab === "reservoir" ? "bg-ex-nav-active text-white" : "text-ex-muted hover:text-ex-text"}`}
              >
                Reservoir ({media.length})
              </button>
              <button
                type="button"
                onClick={() => setTab("online")}
                className={`flex-1 rounded px-2 py-1 font-semibold transition ${tab === "online" ? "bg-ex-nav-active text-white" : "text-ex-muted hover:text-ex-text"}`}
              >
                Search Online
              </button>
              {reveal && (
                <button
                  type="button"
                  onClick={() => setTab("svg")}
                  className={`flex-1 rounded px-2 py-1 font-semibold transition ${tab === "svg" ? "bg-ex-nav-active text-white" : "text-ex-muted hover:text-ex-text"}`}
                >
                  Custom SVG
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-ex-muted">{replaceImageId ? "Replacement placement:" : "Attach new images to:"}</span>
              <div className="inline-flex overflow-hidden rounded border border-ex-border" role="radiogroup" aria-label="Attach image placement">
                {(["stem", "explanation"] as const).map((pl) => (
                  <button
                    key={pl}
                    type="button"
                    role="radio"
                    aria-checked={attachPlacement === pl}
                    onClick={() => setAttachPlacement(pl)}
                    className={`px-2 py-0.5 font-medium ${attachPlacement === pl ? "bg-ex-nav-active text-white" : "bg-ex-panel text-ex-muted hover:text-ex-text"}`}
                  >
                    {pl === "stem" ? "Question" : "Explanation"}
                  </button>
                ))}
              </div>
            </div>

            {reveal && tab === "online" && (
              <button
                type="button"
                disabled={autoFinding}
                onClick={() => void handleAutoFindWithAi()}
                className="w-full rounded-md border border-ex-nav-active/50 bg-ex-nav-active/10 px-2.5 py-1.5 text-xs font-semibold text-ex-nav-active hover:bg-ex-nav-active/15 disabled:opacity-50"
              >
                {autoFinding
                  ? "Searching & checking with Vision AI…"
                  : imageAiConfig()
                    ? "Auto-find & verify with Vision AI (stem vs explanation)"
                    : "Auto-find best matching online image"}
              </button>
            )}

            {!reveal && (
              <p className="rounded bg-ex-panel px-2.5 py-1.5 text-[11px] text-ex-muted">
                Pre-answer mode: search any morphology, ECG, radiograph, or physiology curve by keyword without revealing the answer.
              </p>
            )}

            {tab !== "svg" && (
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (tab === "online") void runOnlineSearch();
                }}
              >
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder={tab === "reservoir" ? "Filter your Reservoir & 28 Atlas diagrams…" : "Search Wikimedia, Wellcome & Open-i (e.g. nephron, Auer rods)…"}
                  className="min-w-0 flex-1 rounded border border-ex-border bg-ex-bg px-2.5 py-1.5 text-sm text-ex-text focus:outline-none"
                  aria-label="Search visuals"
                />
                {tab === "online" && (
                  <button
                    type="submit"
                    disabled={searchingOnline || !query.trim()}
                    className="shrink-0 rounded bg-ex-nav-active px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {searchingOnline ? "…" : "Search"}
                  </button>
                )}
              </form>
            )}

            {tab === "online" && (
              <div className="flex flex-wrap gap-1">
                {ONLINE_CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCategory(c.id);
                      if (query.trim()) void runOnlineSearch(query, c.id);
                    }}
                    className={`rounded px-2 py-0.5 text-[11px] ${category === c.id ? "bg-ex-nav-active font-semibold text-white" : "bg-ex-panel text-ex-muted hover:text-ex-text"}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}

            {reveal && tab !== "svg" && chips.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-ex-muted">Suggested for this question:</div>
                <div className="flex flex-wrap gap-1">
                  {chips.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setQuery(c);
                        if (tab === "online") void runOnlineSearch(c);
                      }}
                      className="rounded-full border border-ex-border bg-ex-panel px-2 py-0.5 text-[11px] text-ex-text hover:border-ex-nav-active"
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {toast && <div className="rounded bg-green-500/15 px-2.5 py-1 text-xs font-medium text-green-700 dark:text-green-400">✓ {toast}</div>}
          </div>

          <div className="thin-scroll flex-1 overflow-y-auto p-3">
            {tab === "svg" ? (
              <CustomSvgCreator
                key={`${q.id}-${replaceImageId ?? "add"}`}
                compact
                initialPrompt={`Clear textbook mechanism diagram for ${defaultSvgTopic} (${q.system}). Show biological compartments, key substrates/enzymes/receptors, and relevant pathology or drug inhibition sites. Source fact: ${q.sourceFact.fact.slice(0,700)}`}
                initialTitle={defaultSvgTopic}
                initialSystem={q.system}
                attachLabel={replaceImageId ? "Save & Replace Figure" : "Save & Attach to Question"}
                onAttach={(item) => void handleAttachCustomSvg(item)}
              />
            ) : tab === "reservoir" ? (
              loadingReservoir ? (
                <p className="text-xs text-ex-muted">Loading Media Reservoir…</p>
              ) : filteredMedia.length === 0 ? (
                <div className="space-y-2 rounded-md border border-dashed border-ex-border p-4 text-center text-xs text-ex-muted">
                  <p>{media.length === 0 ? "Your Media Reservoir is empty." : `No Reservoir figures match “${query}”.`}</p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    {query.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setTab("online");
                          void runOnlineSearch(query);
                        }}
                        className="rounded bg-ex-nav-active px-3 py-1.5 font-semibold text-white"
                      >
                        Search “{query.trim()}” online (Free)
                      </button>
                    )}
                    <Link href="/media/" prefetch={false} className="rounded border border-ex-border px-3 py-1.5 font-medium text-ex-text hover:bg-ex-panel">
                      Open Media Reservoir →
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredMedia.slice(0, 60).map(({ item, rel }) => {
                    const isAttached = attachedMediaIds.has(item.id);
                    return (
                      <article key={item.id} className="overflow-hidden rounded-md border border-ex-border bg-ex-panel">
                        <button
                          type="button"
                          onClick={() => setZoom({ item, src: item.dataUrl, title: item.title, attribution: item.attribution || item.sourceRef })}
                          className="block w-full bg-white p-1.5 text-center"
                          title="Click to enlarge"
                        >
                          {item.graphSpec ? (
                            <div className="mx-auto w-full">
                              <MedicalGraph spec={item.graphSpec} />
                            </div>
                          ) : item.dataUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.dataUrl} alt={item.title} className="mx-auto max-h-40 object-contain" />
                          ) : null}
                        </button>
                        <div className="space-y-1.5 p-2.5 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold leading-snug">{item.title}</span>
                            {rel >= 4 && (
                              <span className="shrink-0 rounded bg-green-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-green-700 dark:text-green-400">
                                Relevant
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-ex-muted">
                            {item.system} · {item.kind}
                            {item.pdfPage ? ` · PDF p. ${item.pdfPage}` : ""}
                          </div>
                          {item.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {item.tags.slice(0, 4).map((t) => (
                                <span key={t} className="rounded bg-ex-bg px-1.5 py-0.5 text-[10px] text-ex-muted">
                                  #{t}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              disabled={busyId === item.id || isAttached}
                              onClick={() => void handleAttachReservoir(item)}
                              className="rounded bg-ex-nav-active px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-55"
                            >
                              {isAttached ? "✓ Attached" : busyId === item.id ? "Attaching…" : "Attach to Q"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setZoom({ item, src: item.dataUrl, title: item.title, attribution: item.attribution || item.sourceRef })}
                              className="rounded border border-ex-border bg-ex-bg px-2 py-1 text-[11px] hover:brightness-95"
                            >
                              Zoom
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="space-y-2.5">
                {onlineErr && <p className="rounded bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300">{onlineErr}</p>}
                {!hits.length && !searchingOnline && !onlineErr && (
                  <p className="py-6 text-center text-xs text-ex-muted">
                    Search Wikimedia Commons (incl. SVG anatomy diagrams), Wellcome Collection &amp; NIH Open-i for free clinical photos, histology, ECGs, and radiographs.
                    {reveal && chips.length > 0 ? " Or click a suggested topic above." : ""}
                  </p>
                )}
                {hits.map((h) => (
                  <article key={h.id} className="overflow-hidden rounded-md border border-ex-border bg-ex-panel">
                    <button
                      type="button"
                      onClick={() => setZoom({ src: h.fullUrl || h.thumbUrl, title: h.title, attribution: h.attribution })}
                      className="block w-full bg-white p-1.5 text-center"
                      title="Click to enlarge"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={h.thumbUrl} alt={h.title} className="mx-auto max-h-40 object-contain" loading="lazy" />
                    </button>
                    <div className="space-y-1.5 p-2.5 text-xs">
                      <div className="font-semibold leading-snug">{h.title}</div>
                      {h.description && h.description !== h.title && (
                        <p className="line-clamp-2 text-[11px] text-ex-muted">{h.description}</p>
                      )}
                      <div className="text-[10px] text-ex-muted">{h.attribution}</div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={busyId === h.id}
                          onClick={() => void handleOnlineAction(h, true)}
                          className="rounded bg-ex-nav-active px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-55"
                        >
                          {busyId === h.id ? "Saving…" : "Cache & Attach"}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === h.id}
                          onClick={() => void handleOnlineAction(h, false)}
                          className="rounded border border-ex-border bg-ex-bg px-2 py-1 text-[11px] hover:brightness-95 disabled:opacity-55"
                        >
                          Save to Reservoir
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {zoom && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/80 p-4"
          onClick={() => setZoom(null)}
          role="dialog"
          aria-label={zoom.title}
        >
          <div className="max-h-[90vh] max-w-4xl overflow-auto rounded-lg bg-white p-4 text-slate-900 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-4">
              <div className="text-sm font-semibold">{zoom.title}</div>
              <button type="button" onClick={() => setZoom(null)} className="rounded px-2 py-1 text-sm hover:bg-slate-100">
                ✕
              </button>
            </div>
            {zoom.item?.graphSpec ? (
              <div className="min-w-[320px] max-w-[760px]">
                <MedicalGraph spec={zoom.item.graphSpec} />
              </div>
            ) : zoom.src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={zoom.src} alt={zoom.title} className="max-h-[72vh] max-w-full object-contain" />
            ) : null}
            {zoom.attribution && <div className="mt-2 text-xs text-slate-500">{zoom.attribution}</div>}
          </div>
        </div>
      )}
    </aside>
  );
}
