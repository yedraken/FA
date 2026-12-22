"use client";
import {ZoomImage} from "@/components/media/ZoomImage";
import { ListedImage } from "@/components/media/ListedImage";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {mediaCatalogue} from "@/lib/db/qbankDb"
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CropEditor } from "@/components/import/CropEditor";
import { CustomSvgCreator } from "@/components/media/CustomSvgCreator";
import { ImageCheckStats } from "@/components/media/ImageCheckStats";
import { OrganPlateGallery } from "@/components/media/OrganPlateGallery";
import { GraphStudio } from "@/components/media/GraphStudio";
import { Modal } from "@/components/ui/Modal";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import {
  getMediaFindRuntime,
  resetMediaFindSession,
  updateMediaFindSession,
  upsertBackgroundJob,
  useMediaFindSession,
} from "@/lib/jobs/jobStore";
import { cropDataUrl, type BBox } from "@/lib/import/figures";
import { atlasEntryToMediaItem, BUILTIN_ATLAS, ensureAtlasInReservoir } from "@/lib/media/atlasDiagrams";
import {
  cacheOnlineImageToReservoir,
  ONLINE_CATEGORIES,
  ONLINE_SOURCE_LABELS,
  type OnlineImageHit,
} from "@/lib/media/onlineSearch";
import { useOnlineSearch } from "@/components/media/useOnlineSearch";
import {
  canAutoLabel,
  candidateToMedia,
  findPdfFigures,
  labelCandidates,
  type FigureCandidate,
  type FindFiguresReport,
} from "@/lib/media/pdfFigures";
import {
  autoTagMediaImage,
  LABEL_CONFIDENCE_THRESHOLD,
  defaultBlindedCaption,
  deleteMedia,
  downscaleDataUrl,
  getMedia,
  MEDIA_KINDS,
  newMediaId,
  normalizeTags,
  saveMedia,
} from "@/lib/media/reservoir";
import { getPdfDoc, PDF_DOCS_CHANGED_EVENT, printedPage } from "@/lib/pdf/pdfLibrary";
import { cachePrune } from "@/lib/db/cacheDb";
import {
  checkpointWriter,
  discardScanCheckpoint,
  loadScanCheckpoint,
  PAGE_CACHE_MS,
  pageCacheFor,
  remainingPages,
  scanProgressLabel,
  type ScanCheckpoint,
} from "@/lib/media/scanCheckpoint";
import { openPdf, parsePageRange, renderPagePng } from "@/lib/pdf/pdfProcessor";
import { ORGAN_SYSTEMS, type MediaItem, type MediaKind, type OrganSystem, type PdfDoc } from "@/lib/types";

type MediaTab = "reservoir" | "atlas" | "crop" | "online" | "graphs";
type DocMeta = Omit<PdfDoc, "blob">;

export default function MediaStudioPage() {
  const router = useRouter();
  const exam = useExam();
  const [tab, setTab] = useState<MediaTab>("reservoir");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Built-in Visual Atlas state
  const [atlasQ, setAtlasQ] = useState("");
  const [atlasSys, setAtlasSys] = useState<string>("all");
  const [atlasPreview, setAtlasPreview] = useState<MediaItem | null>(null);
  const [atlasSavingId, setAtlasSavingId] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<"parametric" | "custom_svg">("parametric");

  // Reservoir filters & edit modal
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<MediaKind | "all">("all");
  const [sysFilter, setSysFilter] = useState<string>("all");
  const [needsLabelOnly, setNeedsLabelOnly] = useState(false);
  const [bulkLabel, setBulkLabel] = useState<string | null>(null);
  const [editAiBusy, setEditAiBusy] = useState(false);
  const [editing, setEditing] = useState<MediaItem | null>(null);
  const [editTags, setEditTags] = useState("");
  const [graphToEdit, setGraphToEdit] = useState<MediaItem | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Crop from PDF state
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [docId, setDocId] = useState<string>("");
  const [pageNum, setPageNum] = useState(1);
  const [pageDataUrl, setPageDataUrl] = useState<string | null>(null);
  const [cropBox, setCropBox] = useState<BBox | undefined>();
  const [renderingPage, setRenderingPage] = useState(false);
  const [cropTitle, setCropTitle] = useState("");
  const [cropCaption, setCropCaption] = useState("Histopathologic section");
  const [cropDesc, setCropDesc] = useState("");
  const [cropKind, setCropKind] = useState<MediaKind>("diagram");
  const [cropSystem, setCropSystem] = useState<OrganSystem>("Multisystem");
  const [cropTags, setCropTags] = useState("");
  const [cropBusy, setCropBusy] = useState(false);
  const [cropMsg, setCropMsg] = useState<string | null>(null);

  // Auto-find figures in a PDF (persisted in jobStore so switching tabs keeps the scan running)
  const mediaFind = useMediaFindSession();
  const autoPages = mediaFind.autoPages;
  const setAutoPages = useCallback((v: string) => updateMediaFindSession({ autoPages: v }), []);
  const [autoLabel, setAutoLabel] = useState(true);
  const [includeVectors, setIncludeVectors] = useState(true);
  const [useAiLocator, setUseAiLocator] = useState(true);
  const cands = mediaFind.cands as FigureCandidate[];
  const setCands = useCallback(
    (updater: FigureCandidate[] | ((prev: FigureCandidate[]) => FigureCandidate[])) => {
      updateMediaFindSession((prev) => ({
        ...prev,
        cands: typeof updater === "function" ? updater(prev.cands as FigureCandidate[]) : updater,
      }));
    },
    [],
  );
  const finding = mediaFind.finding;
  const setFinding = useCallback((v: string | null) => {
    updateMediaFindSession({ finding: v });
    if (v) {
      const currentDocId = mediaFind.docId;
      upsertBackgroundJob({
        id: "media:find-figures",
        kind: "media",
        title: "Scanning PDF figures",
        detail: v,
        status: "running",
        href: currentDocId ? `/media/?tab=crop&doc=${encodeURIComponent(currentDocId)}` : "/media/?tab=crop",
      });
    }
  }, [mediaFind.docId]);
  const [savingCands, setSavingCands] = useState(false);
  // An unfinished (stopped / interrupted) scan of the selected PDF that can be resumed.
  const [scanCheckpoint, setScanCheckpoint] = useState<ScanCheckpoint | null>(null);
  const findMsg = mediaFind.findMsg;
  const setFindMsg = useCallback((v: string | null) => updateMediaFindSession({ findMsg: v }), []);
  const [confirmAiPages, setConfirmAiPages] = useState<number | null>(null);
  const renderSeqRef = useRef(0);
  // "Adjust crop" on a found figure: open its page in the crop editor with the box preselected
  const pendingCropBox = useRef<BBox | null>(null);
  const [adjustingKey, setAdjustingKey] = useState<string | null>(null);
  const cropSectionRef = useRef<HTMLElement>(null);

  // Subscribe so canAutoLabel() and hasKey() re-render live after editing API keys in Settings
  useAiSettings();

  // Online search state
  const [onlineQ, setOnlineQ] = useState("");
  const online = useOnlineSearch();
  const [savingHitId, setSavingHitId] = useState<string | null>(null);
  const [savedHitIds, setSavedHitIds] = useState<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    const [m, pdfs] = await Promise.all([mediaCatalogue(), listPdfDocs()]);
    setItems(m.sort((a,b)=>b.createdAt-a.createdAt));
    setDocs(pdfs);
    setDocId((prev) => {
      if (prev && pdfs.some((d) => d.id === prev)) return prev;
      if (mediaFind.docId && pdfs.some((d) => d.id === mediaFind.docId)) return mediaFind.docId;
      return pdfs[0]?.id || "";
    });
    setLoaded(true);
  }, [mediaFind.docId]);

  useEffect(() => {
    void refresh();
    const onChanged = () => void refresh();
    window.addEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
  }, [refresh]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("tab");
    const d = params.get("doc");
    const p = Number(params.get("page"));
    const studio = params.get("studio");
    if (t === "atlas" || t === "crop" || t === "online" || t === "graphs") setTab(t);
    if (studio === "custom_svg") setStudioMode("custom_svg");
    else if (studio === "parametric") setStudioMode("parametric");
    if (d) setDocId(d);
    if (p > 0) setPageNum(p);
  }, []);

  const atlasAll = useMemo(() => BUILTIN_ATLAS.map(atlasEntryToMediaItem), []);
  const savedIds = useMemo(() => new Set(items.map((m) => m.id)), [items]);
  const filteredAtlas = useMemo(() => {
    const needle = atlasQ.trim().toLowerCase();
    return atlasAll.filter((m) => {
      if (atlasSys !== "all" && m.system !== atlasSys) return false;
      if (!needle) return true;
      return (
        m.title.toLowerCase().includes(needle) ||
        m.description.toLowerCase().includes(needle) ||
        m.system.toLowerCase().includes(needle) ||
        m.tags.some((t) => t.toLowerCase().includes(needle))
      );
    });
  }, [atlasAll, atlasQ, atlasSys]);

  const selectedDoc = docs.find((d) => d.id === docId) ?? null;
  useEffect(() => {
    let alive = true;
    if (!selectedDoc || finding) {
      if (!selectedDoc) setScanCheckpoint(null);
      return;
    }
    void loadScanCheckpoint(selectedDoc.id).then((cp) => {
      if (alive) setScanCheckpoint(cp && !cp.finished && remainingPages(cp).length > 0 ? cp : null);
    });
    return () => {
      alive = false;
    };
  }, [selectedDoc, finding]);
  useEffect(() => {
    // Expired cached page scans are removed quietly after the page settles.
    const t = setTimeout(() => void cachePrune(PAGE_CACHE_MS).catch(() => 0), 4000);
    return () => clearTimeout(t);
  }, []);

  const loadPdfPage = useCallback(async (id: string, p: number) => {
    if (!id || p < 1) return;
    const seq = ++renderSeqRef.current;
    setRenderingPage(true);
    setCropMsg(null);
    setCropBox(undefined);
    try {
      const full = await getPdfDoc(id);
      if (!full || renderSeqRef.current !== seq) return;
      const clamped = Math.max(1, Math.min(full.pageCount, p));
      if (clamped !== p) setPageNum(clamped);
      const pdf = await openPdf(full.id, full.blob);
      if (renderSeqRef.current !== seq) return;
      const b64 = await renderPagePng(pdf, clamped, 1500);
      if (renderSeqRef.current !== seq) return;
      setPageDataUrl(`data:image/png;base64,${b64}`);
      if (pendingCropBox.current) {
        setCropBox(pendingCropBox.current);
        pendingCropBox.current = null;
      }
    } catch (e) {
      if (renderSeqRef.current !== seq) return;
      setPageDataUrl(null);
      setCropMsg((e as Error).message || String(e));
    } finally {
      if (renderSeqRef.current === seq) setRenderingPage(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "crop" && docId) {
      void loadPdfPage(docId, pageNum);
    }
  }, [tab, docId, pageNum, loadPdfPage]);

  const switchDoc = (nextId: string) => {
    getMediaFindRuntime().abortCtrl?.abort();
    pendingCropBox.current = null;
    setDocId(nextId);
    setPageNum(1);
    updateMediaFindSession({ docId: nextId, cands: [], findMsg: null });
    setConfirmAiPages(null);
    setAdjustingKey(null);
    setCropBox(undefined);
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((m) => {
      if (needsLabelOnly && !m.needsLabel) return false;
      if (kindFilter !== "all" && m.kind !== kindFilter) return false;
      if (sysFilter !== "all" && m.system !== sysFilter) return false;
      if (!needle) return true;
      return (
        m.title.toLowerCase().includes(needle) ||
        m.description.toLowerCase().includes(needle) ||
        (m.caption ?? "").toLowerCase().includes(needle) ||
        m.tags.some((t) => t.toLowerCase().includes(needle))
      );
    });
  }, [items, query, kindFilter, sysFilter, needsLabelOnly]);
  const [offset,movePage]=useState(0)
  const [display,setDisplay]=useState<MediaItem[]>([])
  const [loadError,failed]=useState(false)
  const start=Math.min(offset,Math.max(0,Math.floor((filtered.length-1)/24)*24))
  useEffect(()=>movePage(0),[query,kindFilter,sysFilter,needsLabelOnly])
  useEffect(()=>{
    let active=true
    setDisplay([]);failed(false)
    if(tab==="reservoir")void Promise.all(filtered.slice(start,start+24).map(m=>getMedia(m.id))).then(rows=>{
      if(active)setDisplay(rows.filter((m):m is MediaItem=>!!m))
    }).catch(()=>{if(active)failed(true)})
    return ()=>{active=false}
  },[tab,start,filtered])
  const needsLabelCount = useMemo(() => items.filter((m) => m.needsLabel).length, [items]);

  const patchCand = (key: string, fn: (c: FigureCandidate) => FigureCandidate) => setCands((cs) => cs.map((c) => (c.key === key ? fn(c) : c)));

  /** Pages the AI scan would look at (for the cost warning). */
  const AI_CONFIRM_PAGES = 40;

  const runFindFigures = async (confirmed = false, aiOverride?: boolean, resume?: ScanCheckpoint) => {
    if (!selectedDoc) return;
    const pages = resume ? resume.pages : autoPages.trim() ? parsePageRange(autoPages, selectedDoc.pageCount) : [pageNum];
    if (!pages.length) {
      setFindMsg("Enter pages like 12, 40-55 or 1-" + selectedDoc.pageCount);
      return;
    }
    const aiOn = resume ? resume.aiOn && canAutoLabel() : (aiOverride ?? useAiLocator) && canAutoLabel();
    const vectorsOn = resume ? resume.includeVectors : includeVectors;
    if (!resume && aiOn && pages.length > AI_CONFIRM_PAGES && !confirmed) {
      setConfirmAiPages(pages.length);
      return;
    }
    // Multi-page scans are checkpointed: finished pages are cached, so Stop, a reload or an Android kill can resume.
    const checkpoint = pages.length >= 3
      ? checkpointWriter(
          resume
            ? { ...resume, aiOn, finished: false }
            : { docId: selectedDoc.id, docName: selectedDoc.name, pages, done: [], includeVectors: vectorsOn, aiOn, startedAt: Date.now(), updatedAt: Date.now(), finished: false },
        )
      : null;
    if (checkpoint) await checkpoint.flush(false);
    setScanCheckpoint(null);
    setConfirmAiPages(null);
    const runtime = getMediaFindRuntime();
    runtime.abortCtrl?.abort();
    const ctrl = new AbortController();
    runtime.abortCtrl = ctrl;
    const jobHref = `/media/?tab=crop&doc=${encodeURIComponent(selectedDoc.id)}`;
    updateMediaFindSession({ docId: selectedDoc.id, findMsg: null, cands: [], finding: `Scanning ${pages.length} page(s)…` });
    upsertBackgroundJob({
      id: "media:find-figures",
      kind: "media",
      title: `PDF figures · ${selectedDoc.name}`,
      detail: `Scanning ${pages.length} page(s)…`,
      status: "running",
      href: jobHref,
    });
    let report: FindFiguresReport | null = null;
    try {
      const found = await findPdfFigures(selectedDoc.id, pages, items, setFinding, ctrl.signal, {
        includeVectorDiagrams: vectorsOn,
        useAiDiagramLocator: aiOn,
        ...(checkpoint ? { pageCache: pageCacheFor(selectedDoc.id, vectorsOn), onPageDone: (p: number) => checkpoint.pageDone(p) } : {}),
        onPartial: (partial) => {
          // keep edits the user already made to figures that are still there
          setCands((prev) => {
            const byKey = new Map(prev.map((c) => [c.key, c]));
            return partial.map((c) => byKey.get(c.key) ?? c);
          });
        },
        onReport: (r) => {
          report = r;
        },
      });
      setCands((prev) => {
        const byKey = new Map(prev.map((c) => [c.key, c]));
        return found.map((c) => byKey.get(c.key) ?? c);
      });
      const r = report as FindFiguresReport | null;
      if (checkpoint) await checkpoint.flush(!ctrl.signal.aborted);
      const summary = [
        `${found.length} figure(s) on ${r?.pagesScanned ?? pages.length} page(s)`,
        r?.cachedPages ? `${r.cachedPages} page(s) restored from the last scan` : "",
        r && aiOn ? `AI looked at ${r.aiPages} page(s)${r.aiSkippedTextPages ? `, skipped ${r.aiSkippedTextPages} text-only page(s)` : ""}` : "",
        r?.aiFailedPages.length ? `AI failed on page(s) ${r.aiFailedPages.slice(0, 15).join(", ")}${r.aiFailedPages.length > 15 ? "…" : ""}${r.aiError ? ` (${r.aiError.slice(0, 140)})` : ""} — local results for those pages are still shown` : "",
        r?.stopped ? "stopped early — everything found so far is below" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      if (!found.length) {
        setFindMsg(`${summary}. No embedded images, vector pathways, or diagrams detected on these pages. You can still draw a manual box around any region below.`);
        upsertBackgroundJob({
          id: "media:find-figures",
          kind: "media",
          title: `PDF figures · ${selectedDoc.name}`,
          detail: "No figures detected on selected pages",
          status: "done",
          href: jobHref,
        });
        return;
      }
      setFindMsg(summary + ".");
      const fresh = found.filter((c) => c.status === "found");
      if (autoLabel && canAutoLabel() && fresh.length && !ctrl.signal.aborted) {
        await labelCandidates(selectedDoc.id, fresh, exam, {
          signal: ctrl.signal,
          onEach: (c) => patchCand(c.key, (prev) => (prev.status === "saved" ? prev : { ...c, selected: c.status === "not_figure" ? false : prev.selected })),
          onProgress: (done, total, atOnce) => setFinding(`Labelling figures with AI — ${done}/${total}${atOnce > 1 ? ` (${atOnce} at a time)` : ""}…`),
        });
      }
      upsertBackgroundJob({
        id: "media:find-figures",
        kind: "media",
        title: `PDF figures · ${selectedDoc.name}`,
        detail: `${found.length} figure(s) ready to review`,
        status: "done",
        href: jobHref,
      });
    } catch (e) {
      const msg = (e as Error).message;
      if (checkpoint) await checkpoint.flush(false);
      setFindMsg(msg);
      upsertBackgroundJob({
        id: "media:find-figures",
        kind: "media",
        title: `PDF figures · ${selectedDoc.name}`,
        detail: msg,
        status: "error",
        href: jobHref,
      });
    } finally {
      if (runtime.abortCtrl === ctrl) runtime.abortCtrl = null;
      updateMediaFindSession({ finding: null });
    }
  };

  /** Opens a found figure's page in the crop editor below with its box selected, to fix a tight / loose crop. */
  const adjustCandidate = (c: FigureCandidate) => {
    if (!c.bbox) return;
    setAdjustingKey(c.key);
    setCropTitle(c.label.title);
    setCropCaption(c.label.caption);
    setCropDesc(c.label.description);
    setCropKind(c.label.kind);
    setCropSystem(c.label.system);
    setCropTags(c.label.tags.join(", "));
    if (c.page === pageNum && pageDataUrl) setCropBox(c.bbox);
    else {
      pendingCropBox.current = c.bbox;
      setPageNum(c.page);
    }
    setTimeout(() => cropSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const saveCandidates = async () => {
    if (!selectedDoc || savingCands) return;
    const chosen = cands.filter((c) => c.selected && c.status !== "saved" && c.status !== "duplicate");
    if (!chosen.length) return;
    setSavingCands(true);
    try {
      let flagged = 0;
      for (const c of chosen) {
        const item = await candidateToMedia(c, selectedDoc.id);
        if (item.needsLabel) flagged++;
        await saveMedia(item);
        patchCand(c.key, (x) => ({ ...x, status: "saved", selected: false }));
      }
      setFindMsg(
        `Saved ${chosen.length} figure(s) to the Reservoir${flagged ? ` — ${flagged} need your label (find them with the “Needs your label” filter)` : ""}.`,
      );
      await refresh();
    } finally {
      setSavingCands(false);
    }
  };

  /** Re-runs the AI labeller on Reservoir items flagged "Needs your label"; confident results clear the flag. */
  const labelFlaggedWithAi = async () => {
    const todo = items.filter((m) => m.needsLabel);
    let cleared = 0;
    for (let i = 0; i < todo.length; i++) {
      setBulkLabel(`Labelling ${i + 1}/${todo.length}…`);
      try {
        const full=await getMedia(todo[i].id);if(!full)continue
        const small = await downscaleDataUrl(full.dataUrl, 1024);
        const meta = await autoTagMediaImage(small.dataUrl, { hint: todo[i].sourceRef, exam });
        const sure = meta.isMedicalFigure && meta.confidence >= LABEL_CONFIDENCE_THRESHOLD;
        if (sure) cleared++;
        await saveMedia({
          ...full,
          title: meta.title,
          caption: meta.caption,
          description: meta.description || todo[i].description,
          kind: meta.kind,
          system: meta.system,
          tags: meta.tags,
          needsLabel: sure ? undefined : true,
          labelNote: sure ? undefined : meta.isMedicalFigure ? meta.uncertainty || "Still unsure — please label." : "Looks like a logo or decoration — delete it if so.",
        });
      } catch {
        /* keep flagged */
      }
    }
    setBulkLabel(`${cleared} labelled automatically · ${todo.length - cleared} still need you.`);
    await refresh();
  };

  const uploadImages = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    for (const file of imgs) {
      const raw = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
      const scaled = await downscaleDataUrl(raw, 1400);
      const cleanName = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim() || "Medical figure";
      const item: MediaItem = {
        id: newMediaId(),
        title: cleanName,
        caption: "Clinical exhibit",
        description: cleanName,
        kind: "other",
        system: "Multisystem",
        tags: normalizeTags(cleanName.split(/\s+/)),
        origin: "upload",
        dataUrl: scaled.dataUrl,
        width: scaled.width,
        height: scaled.height,
        createdAt: Date.now(),
      };
      await saveMedia(item);
    }
    await refresh();
  };

  const autoTagCrop = async () => {
    if (!pageDataUrl || !cropBox) return;
    setCropBusy(true);
    setCropMsg(null);
    try {
      const crop = await cropDataUrl(pageDataUrl, cropBox);
      const meta = await autoTagMediaImage(crop.dataUrl, {
        hint: selectedDoc ? `${selectedDoc.name} page ${pageNum}` : undefined,
        exam,
      });
      setCropTitle(meta.title);
      setCropCaption(meta.caption);
      setCropDesc(meta.description);
      setCropKind(meta.kind);
      setCropSystem(meta.system);
      setCropTags(meta.tags.join(", "));
    } catch (e) {
      setCropMsg((e as Error).message);
    } finally {
      setCropBusy(false);
    }
  };

  const saveCropToReservoir = async () => {
    if (!pageDataUrl || !cropBox) return;
    setCropBusy(true);
    setCropMsg(null);
    try {
      const crop = await cropDataUrl(pageDataUrl, cropBox);
      const faPage = selectedDoc?.pageOffset ? ` (FA p. ${printedPage(pageNum, selectedDoc.pageOffset)})` : "";
      const ref = selectedDoc ? `${selectedDoc.name} · PDF p. ${pageNum}${faPage}` : undefined;
      const item: MediaItem = {
        id: newMediaId(),
        title: cropTitle.trim() || `Figure from ${selectedDoc?.name ?? "PDF"} p. ${pageNum}`,
        caption: cropCaption.trim() || defaultBlindedCaption(cropKind),
        description: cropDesc.trim(),
        kind: cropKind,
        system: cropSystem,
        tags: normalizeTags(cropTags),
        origin: "fa_pdf",
        sourceRef: ref,
        ...(selectedDoc
          ? {
              pdfDocId: selectedDoc.id,
              pdfDocName: selectedDoc.name,
              pdfPage: pageNum,
              pdfBox: cropBox,
              ...(selectedDoc.pageOffset ? { pdfPrintedPage: printedPage(pageNum, selectedDoc.pageOffset) } : {}),
            }
          : {}),
        dataUrl: crop.dataUrl,
        width: crop.width,
        height: crop.height,
        createdAt: Date.now(),
      };
      await saveMedia(item);
      setCropBox(undefined);
      setCropTitle("");
      setCropDesc("");
      setCropTags("");
      if (adjustingKey) {
        patchCand(adjustingKey, (x) => ({ ...x, status: "saved", selected: false, note: "Saved with your adjusted crop." }));
        setAdjustingKey(null);
      }
      setCropMsg("Saved to Reservoir! Drag another box or switch pages to keep cropping.");
      await refresh();
    } catch (e) {
      setCropMsg((e as Error).message);
    } finally {
      setCropBusy(false);
    }
  };

  const saveOnlineHit = async (hit: OnlineImageHit) => {
    setSavingHitId(hit.id);
    online.setNote(null);
    try {
      await cacheOnlineImageToReservoir(hit);
      setSavedHitIds((prev) => new Set(prev).add(hit.id));
      await refresh();
    } catch (e) {
      online.setNote(`Failed to download ${hit.title}: ${(e as Error).message}`);
    } finally {
      setSavingHitId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Media Reservoir &amp; Graph Studio</h1>
          <p className="mt-1 text-sm text-app-muted">
            Build an offline reservoir of First Aid diagrams, histology, radiology, and open-access clinical images — or craft $0-API parametric ECGs &amp; curves.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn.secondary} onClick={() => fileRef.current?.click()}>
            + Upload images
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void uploadImages(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <Link href="/create/" prefetch={false} className={btn.primary}>
            Use in Create studio →
          </Link>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-app-border bg-app-surface p-1.5 shadow-sm">
        {(
          [
            ["reservoir", `My Reservoir (${items.length})`],
            ["atlas", `High-Yield Atlas (${BUILTIN_ATLAS.length})`],
            ["crop", "From a PDF"],
            ["online", "Find Online (Wikimedia, Wellcome & Open-i)"],
            ["graphs", "Graph & SVG Studio"],
          ] as [MediaTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
              tab === id ? "bg-app-accent text-white shadow-sm" : "text-app-muted hover:bg-app-bg hover:text-app-text"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1b: Built-In High-Yield Visual Atlas (28 textbook SVGs, $0 API) */}
      {tab === "atlas" && (
        <section className="space-y-4">
          <OrganPlateGallery />
          <div className={`${card} space-y-3 p-4`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">Built-In High-Yield Medical Visual Atlas ({BUILTIN_ATLAS.length} Textbook SVGs · $0 API)</h2>
                <p className="mt-0.5 text-xs text-app-muted">
                  Zero-overlap 1000×800 diagrams (compartments, substrates, enzymes, drug targets &amp; red inhibition T-bars). Automatically matched to generated explanations and immediately available in Exam Simulator Visual Lookup.
                </p>
              </div>
              <button
                type="button"
                className={btn.secondary}
                disabled={atlasSavingId === "__all__"}
                onClick={async () => {
                  setAtlasSavingId("__all__");
                  try {
                    for (const entry of BUILTIN_ATLAS) {
                      if (!savedIds.has(entry.id)) await ensureAtlasInReservoir(entry);
                    }
                    await refresh();
                  } finally {
                    setAtlasSavingId(null);
                  }
                }}
              >
                {atlasSavingId === "__all__" ? "Saving all…" : "Save All 28 to My Reservoir"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${input} min-w-52 flex-1`}
                placeholder="Search Atlas e.g. 'urea cycle', 'coagulation', 'nephron', 'hypersensitivity', 'brachial plexus', 'HIV'…"
                value={atlasQ}
                onChange={(e) => setAtlasQ(e.target.value)}
              />
              <select
                className={`${inputBase} w-auto`}
                value={atlasSys}
                onChange={(e) => setAtlasSys(e.target.value)}
                aria-label="Filter Atlas by organ system"
              >
                <option value="all">All systems ({atlasAll.length})</option>
                {Array.from(new Set(atlasAll.map((a) => a.system))).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredAtlas.map((m) => {
              const inRes = savedIds.has(m.id);
              return (
                <article key={m.id} className={`${card} flex flex-col overflow-hidden transition hover:border-app-accent/60`}>
                  <button
                    type="button"
                    onClick={() => setAtlasPreview(m)}
                    className="relative flex h-44 w-full items-center justify-center bg-white p-2 text-center"
                    title="Click to see it full size"
                  >
                    <ListedImage item={m} className="max-h-full max-w-full object-contain" />
                    <span className="absolute left-2 top-2 rounded bg-emerald-800/90 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                      {m.system}
                    </span>
                    <span className="absolute bottom-2 right-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white">
                      Zoom
                    </span>
                  </button>
                  <div className="flex flex-1 flex-col gap-2 border-t border-app-border p-3.5">
                    <div>
                      <h3 className="line-clamp-2 text-sm font-semibold leading-snug">{m.title}</h3>
                      <p className="mt-0.5 line-clamp-2 text-xs text-app-muted">{m.description}</p>
                    </div>
                    <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                      <button
                        type="button"
                        className={btn.primary}
                        onClick={() => setAtlasPreview(m)}
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        className={btn.secondary}
                        onClick={() => router.push(`/create/?media=${encodeURIComponent(m.id)}`)}
                      >
                        Create Q
                      </button>
                      <button
                        type="button"
                        className={inRes ? btn.ghost : btn.secondary}
                        disabled={inRes || atlasSavingId === m.id}
                        onClick={async () => {
                          setAtlasSavingId(m.id);
                          try {
                            await ensureAtlasInReservoir(m.id);
                            await refresh();
                          } finally {
                            setAtlasSavingId(null);
                          }
                        }}
                      >
                        {inRes ? "✓ Saved" : atlasSavingId === m.id ? "…" : "+ Reservoir"}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 1: My Reservoir */}
      {tab === "reservoir" && (
        <section className="space-y-4">
          <ImageCheckStats />
          <div className={`${card} flex flex-wrap items-center gap-3 p-4`}>
            <input
              className={`${input} min-w-52 flex-1`}
              placeholder="Search Reservoir by title, tag, finding, or organ system…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className={`${inputBase} w-auto`}
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as MediaKind | "all")}
              aria-label="Filter by media type"
            >
              <option value="all">All types</option>
              {MEDIA_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
            {needsLabelCount > 0 && (
              <button
                type="button"
                onClick={() => setNeedsLabelOnly((v) => !v)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${needsLabelOnly ? "bg-app-amber text-white" : "bg-app-amber-soft text-app-amber"}`}
                aria-pressed={needsLabelOnly}
              >
                ⚠ Needs your label ({needsLabelCount})
              </button>
            )}
            {needsLabelOnly && needsLabelCount > 0 && canAutoLabel() && (
              <button type="button" className={btn.secondary} disabled={!!bulkLabel?.endsWith("…")} onClick={() => void labelFlaggedWithAi()}>
                {bulkLabel?.endsWith("…") ? bulkLabel : "Try AI labelling again"}
              </button>
            )}
            {bulkLabel && !bulkLabel.endsWith("…") && <span className="text-xs text-app-muted">{bulkLabel}</span>}
            <select
              className={`${inputBase} w-auto`}
              value={sysFilter}
              onChange={(e) => setSysFilter(e.target.value)}
              aria-label="Filter by organ system"
            >
              <option value="all">All systems</option>
              {ORGAN_SYSTEMS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {loadError&&<p role="alert">Could not read these images.</p>}
          {filtered.length>24&&<div className="flex items-center gap-3"><button type="button" className={btn.secondary} disabled={!start} onClick={()=>movePage(start-24)}>Previous</button>
           {start+1}–{Math.min(start+24,filtered.length)} of {filtered.length}
           <button type="button" className={btn.secondary} disabled={start+24>=filtered.length} onClick={()=>movePage(start+24)}>Next</button></div>}
          {loaded && filtered.length === 0 ? (
            <div className={`${card} p-10 text-center`}>
              <h2 className="text-base font-semibold">No figures in your Reservoir yet</h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-app-muted">
                Pull figures out of any PDF in your library (First Aid, question banks, lecture notes), search free open-access medical images on Wikimedia/NIH Open-i, or build crisp vector ECGs &amp; curves in Graph Studio.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button type="button" className={btn.primary} onClick={() => setTab("graphs")}>
                  Open Graph &amp; ECG Studio
                </button>
                <button type="button" className={btn.secondary} onClick={() => setTab("online")}>
                  Search Free Medical Images
                </button>
                <button type="button" className={btn.secondary} onClick={() => setTab("crop")}>
                  Get figures from a PDF
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {display.map((m) => (
                <article key={m.id} className={`${card} flex flex-col overflow-hidden transition hover:border-app-accent/60`}>
                  <div className="relative flex h-44 items-center justify-center bg-white p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.dataUrl} alt={m.title} className="max-h-full max-w-full object-contain" />
                    <span className="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                      {m.kind}
                    </span>
                    {m.needsLabel && (
                      <span className="absolute right-2 top-2 rounded bg-app-amber px-1.5 py-0.5 text-[10px] font-semibold text-white" title={m.labelNote}>
                        ⚠ Needs label
                      </span>
                    )}
                    {m.usage === "teaching" && (
                      <span className="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white" title="Not used as an exhibit in new questions">
                        Teaching only
                      </span>
                    )}
                    <ZoomImage cover src={m.dataUrl} title={m.title}/>
                  </div>
                  <div className="flex flex-1 flex-col gap-2 border-t border-app-border p-3.5">
                    <div>
                      <h3 className="truncate text-sm font-semibold">{m.title}</h3>
                      <p className="truncate text-xs text-app-muted">
                        {m.system} · {m.caption || "No blinded caption"}
                      </p>
                      {m.needsLabel && m.labelNote && <p className="mt-0.5 line-clamp-2 text-[11px] text-app-amber">{m.labelNote}</p>}
                    </div>
                    {m.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {m.tags.slice(0, 4).map((t) => (
                          <span key={t} className="rounded-md bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                      <button
                        type="button"
                        className={btn.secondary}
                        onClick={() => router.push(`/create/?media=${encodeURIComponent(m.id)}`)}
                      >
                        Create Q
                      </button>
                      {m.graphSpec && (
                        <button
                          type="button"
                          className={btn.ghost}
                          onClick={() => {
                            setGraphToEdit(m);
                            setTab("graphs");
                          }}
                        >
                          Edit Graph
                        </button>
                      )}
                      <button
                        type="button"
                        className={m.needsLabel ? btn.primary : btn.ghost}
                        onClick={() => {
                          setEditing(m);
                          setEditTags(m.tags.join(", "));
                        }}
                      >
                        {m.needsLabel ? "Label" : "Edit"}
                      </button>
                      <button
                        type="button"
                        className="ml-auto rounded-md px-2 py-1 text-xs text-app-muted hover:bg-app-bad-soft hover:text-app-bad"
                        onClick={async () => {
                          await deleteMedia(m.id);
                          await refresh();
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 2a: Find figures in a PDF automatically */}
      {tab === "crop" && docs.length > 0 && (
        <section className={`${card} space-y-4 overflow-hidden p-5`}>
          <div>
            <h2 className="text-base font-semibold">Find figures, pathways &amp; cartoon diagrams automatically</h2>
            <p className="mt-0.5 text-xs text-app-muted">
              Extracts embedded images (histology, radiology, ECGs, photos) AND crops vector-drawn pathways, flowcharts, and cartoon diagrams directly from your PDF pages.
              {canAutoLabel()
                ? " Your vision model also catches complex cartoons/diagrams and labels each one automatically."
                : " Add a vision-capable AI key in Settings for AI diagram detection & automatic labelling."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select className={`${inputBase} min-w-0 max-w-full flex-1 basis-52 sm:max-w-md`} value={docId} onChange={(e) => switchDoc(e.target.value)} aria-label="PDF">
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.pageCount} pages)
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5">
              Pages
              <input
                className={`${inputBase} w-36 py-1`}
                value={autoPages}
                onChange={(e) => setAutoPages(e.target.value)}
                placeholder={`${pageNum} (current)`}
                aria-label="Pages to search"
              />
            </label>
            <button type="button" className={btn.ghost} onClick={() => setAutoPages(`1-${selectedDoc?.pageCount ?? 1}`)}>
              Whole PDF
            </button>
            <label className="flex items-center gap-1.5 text-xs" title="Detect vector-drawn biochemical pathways, flowcharts, graphs & cartoon illustrations locally ($0)">
              <input type="checkbox" checked={includeVectors} onChange={(e) => setIncludeVectors(e.target.checked)} /> Pathways &amp; vector diagrams
            </label>
            <label className="flex items-center gap-1.5 text-xs" title="Your vision model boxes cartoons, pathways and scanned figures on every page that has any drawing on it (text-only pages are skipped), several pages at a time">
              <input type="checkbox" checked={useAiLocator && canAutoLabel()} disabled={!canAutoLabel()} onChange={(e) => setUseAiLocator(e.target.checked)} /> AI cartoon/diagram scan
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={autoLabel && canAutoLabel()} disabled={!canAutoLabel()} onChange={(e) => setAutoLabel(e.target.checked)} /> Label with AI
            </label>
            <button type="button" className={btn.primary} disabled={!!finding} onClick={() => void runFindFigures()}>
              {finding ?? "Find figures"}
            </button>
            {finding ? (
              <button type="button" className={btn.ghost} onClick={() => getMediaFindRuntime().abortCtrl?.abort()}>
                Stop
              </button>
            ) : (cands.length > 0 || !!findMsg || !!autoPages.trim()) ? (
              <button
                type="button"
                className={btn.ghost}
                onClick={() => {
                  setConfirmAiPages(null);
                  resetMediaFindSession();
                }}
                title="Clear scanned candidates and page range to start fresh"
              >
                Start fresh
              </button>
            ) : null}
          </div>
          {scanCheckpoint && !finding && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-app-accent/50 bg-app-accent/5 px-3 py-2 text-xs" role="status">
              <span className="min-w-0 flex-1">
                <b>Unfinished figure scan</b> of this PDF ({scanCheckpoint.pages.length} pages{scanCheckpoint.aiOn ? ", AI scan on" : ""}): {scanProgressLabel(scanCheckpoint)}.
                Finished pages are restored instantly without new AI calls.
              </span>
              <button type="button" className={btn.primary} onClick={() => void runFindFigures(true, undefined, scanCheckpoint)}>
                Resume scan
              </button>
              <button
                type="button"
                className={btn.ghost}
                onClick={() => {
                  void discardScanCheckpoint(scanCheckpoint.docId, { pages: true });
                  setScanCheckpoint(null);
                }}
              >
                Discard
              </button>
            </div>
          )}
          {confirmAiPages != null && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-app-amber/60 bg-app-amber-soft px-3 py-2 text-xs text-app-amber">
              <span className="min-w-0 flex-1">
                The AI scan will look at up to <b>{confirmAiPages}</b> pages (one vision call per page that has drawings; text-only pages are skipped{autoLabel ? ", plus one call per figure to label it" : ""}). Large scans can take a while and use API credit.
              </span>
              <button type="button" className={btn.primary} onClick={() => void runFindFigures(true)}>
                Scan {confirmAiPages} pages
              </button>
              <button
                type="button"
                className={btn.secondary}
                onClick={() => {
                  setConfirmAiPages(null);
                  setUseAiLocator(false);
                  void runFindFigures(true, false);
                }}
              >
                Without AI scan
              </button>
              <button type="button" className={btn.ghost} onClick={() => setConfirmAiPages(null)}>
                Cancel
              </button>
            </div>
          )}
          {findMsg && <p className="text-xs text-app-muted">{findMsg}</p>}
          {cands.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-app-muted">
                <span>
                  {cands.length} found · {cands.filter((c) => c.status === "labelled").length} labelled · {cands.filter((c) => c.status === "unsure" || c.status === "found" || c.status === "error").length} need your label ·{" "}
                  {cands.filter((c) => c.status === "not_figure").length} look like logos/decoration · {cands.filter((c) => c.status === "duplicate").length} already in Reservoir
                </span>
                <span className="flex-1" />
                <button type="button" className={btn.ghost} onClick={() => setCands((cs) => cs.map((c) => ({ ...c, selected: c.status !== "duplicate" && c.status !== "saved" && c.status !== "not_figure" })))}>
                  Select figures
                </button>
                <button type="button" className={btn.ghost} onClick={() => setCands((cs) => cs.map((c) => ({ ...c, selected: false })))}>
                  Select none
                </button>
                <button type="button" className={btn.primary} disabled={!cands.some((c) => c.selected) || !!finding || savingCands} onClick={() => void saveCandidates()}>
                  {savingCands ? "Saving…" : `Save ${cands.filter((c) => c.selected).length} to Reservoir`}
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {cands.map((c) => {
                  const warn = c.status === "unsure" || c.status === "found" || c.status === "error";
                  const badge =
                    c.status === "labelled" ? ["✓ Labelled", "bg-app-good-soft text-app-good"]
                    : c.status === "labelling" ? ["Labelling…", "bg-app-accent-soft text-app-accent"]
                    : c.status === "unsure" ? ["⚠ AI unsure — label me", "bg-app-amber-soft text-app-amber"]
                    : c.status === "not_figure" ? ["Logo / decoration?", "bg-app-bg text-app-muted"]
                    : c.status === "duplicate" ? ["Already in Reservoir", "bg-app-bg text-app-muted"]
                    : c.status === "saved" ? ["✓ Saved", "bg-app-good-soft text-app-good"]
                    : c.status === "error" ? ["⚠ Labelling failed", "bg-app-amber-soft text-app-amber"]
                    : ["⚠ Not labelled", "bg-app-amber-soft text-app-amber"];
                  const printedPg = selectedDoc?.pageOffset ? printedPage(c.page, selectedDoc.pageOffset) : null;
                  return (
                    <article key={c.key} className={`flex flex-col overflow-hidden rounded-xl border ${warn ? "border-app-amber/70" : "border-app-border"} ${c.selected ? "" : "opacity-60"}`}>
                      <label className="relative flex h-36 cursor-pointer items-center justify-center bg-white p-2">
                        <input
                          type="checkbox"
                          className="absolute left-2 top-2"
                          checked={c.selected}
                          disabled={c.status === "duplicate" || c.status === "saved"}
                          onChange={(e) => patchCand(c.key, (x) => ({ ...x, selected: e.target.checked }))}
                          aria-label={`Include figure from page ${c.page}`}
                        />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={c.dataUrl} alt={c.label.title} className="max-h-full max-w-full object-contain" />
                        {c.sourceKind && c.sourceKind !== "raster" && (
                          <span className="absolute bottom-1 left-1 rounded bg-app-accent/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
                            {c.sourceKind === "ai_diagram" ? "AI Diagram" : "Pathway / Vector"}
                          </span>
                        )}
                        <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 text-[10px] text-white">
                          p. {c.page}{printedPg != null ? ` (book ${printedPg})` : ""}
                        </span>
                        {c.bbox && c.status !== "saved" && c.status !== "duplicate" && (
                          <button
                            type="button"
                            className="absolute right-1 top-1 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-app-accent shadow-sm hover:bg-white"
                            onClick={(e) => {
                              e.preventDefault();
                              adjustCandidate(c);
                            }}
                            title="Open this page below with the box selected, to make the crop tighter or looser"
                          >
                            Adjust crop
                          </button>
                        )}
                      </label>
                      <div className="space-y-1.5 border-t border-app-border p-2.5 text-xs">
                        <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge[1]}`}>{badge[0]}</span>
                        {c.note && <p className="text-[11px] text-app-muted">{c.note}</p>}
                        <input
                          className={`${inputBase} w-full py-1 text-xs`}
                          value={c.label.title}
                          onChange={(e) => patchCand(c.key, (x) => ({ ...x, label: { ...x.label, title: e.target.value }, status: x.status === "saved" ? x.status : "labelled" }))}
                          aria-label="Title"
                          disabled={c.status === "saved" || c.status === "duplicate"}
                        />
                        <div className="flex gap-1">
                          <select
                            className={`${inputBase} w-1/2 py-1 text-xs`}
                            value={c.label.kind}
                            onChange={(e) => {
                              const k = e.target.value as MediaKind;
                              patchCand(c.key, (x) => ({ ...x, label: { ...x.label, kind: k, caption: defaultBlindedCaption(k) }, status: x.status === "saved" ? x.status : "labelled" }));
                            }}
                            aria-label="Type"
                            disabled={c.status === "saved" || c.status === "duplicate"}
                          >
                            {MEDIA_KINDS.map((k) => (
                              <option key={k.id} value={k.id}>
                                {k.label}
                              </option>
                            ))}
                          </select>
                          <select
                            className={`${inputBase} w-1/2 py-1 text-xs`}
                            value={c.label.system}
                            onChange={(e) => patchCand(c.key, (x) => ({ ...x, label: { ...x.label, system: e.target.value as OrganSystem }, status: x.status === "saved" ? x.status : "labelled" }))}
                            aria-label="System"
                            disabled={c.status === "saved" || c.status === "duplicate"}
                          >
                            {ORGAN_SYSTEMS.map((sys) => (
                              <option key={sys} value={sys}>
                                {sys}
                              </option>
                            ))}
                          </select>
                        </div>
                        <input
                          className={`${inputBase} w-full py-1 text-xs`}
                          value={c.label.tags.join(", ")}
                          onChange={(e) => patchCand(c.key, (x) => ({ ...x, label: { ...x.label, tags: e.target.value.split(",").map((t: string) => t.trimStart()) } }))}
                          placeholder="tags, e.g. histology, granuloma"
                          aria-label="Tags"
                          disabled={c.status === "saved" || c.status === "duplicate"}
                        />
                      </div>
                    </article>
                  );
                })}
              </div>
              <p className="text-[11px] text-app-muted">Editing a figure&apos;s title, type or system counts as labelling it. Unlabelled or unsure figures are still saved, marked “Needs your label”.</p>
            </>
          )}
        </section>
      )}

      {/* Tab 2: Crop from PDF */}
      {tab === "crop" && (
        <section ref={cropSectionRef} className={`${card} scroll-mt-4 overflow-hidden p-5`}>
          {!docs.length ? (
            <div className="py-8 text-center text-sm text-app-muted">
              No PDFs in your library yet. <Link href="/pdf/" prefetch={false} className="font-semibold text-app-accent underline">Add a PDF</Link> (First Aid, a question bank export, lecture slides…) first, then come back to pull its figures into your Reservoir.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)]">
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select className={`${inputBase} min-w-0 max-w-full flex-1 basis-52`} value={docId} onChange={(e) => switchDoc(e.target.value)}>
                    {docs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.pageCount} pages)
                      </option>
                    ))}
                  </select>
                  <button type="button" className={btn.secondary} disabled={pageNum <= 1} onClick={() => setPageNum((p) => Math.max(1, p - 1))}>
                    ◀
                  </button>
                  <label className="flex items-center gap-1.5 text-sm">
                    Page
                    <input
                      type="number"
                      min={1}
                      max={selectedDoc?.pageCount ?? 9999}
                      className={`${inputBase} w-20 py-1`}
                      value={pageNum}
                      onChange={(e) => setPageNum(Math.max(1, Number(e.target.value) || 1))}
                    />
                  </label>
                  <button
                    type="button"
                    className={btn.secondary}
                    disabled={!!selectedDoc && pageNum >= selectedDoc.pageCount}
                    onClick={() => setPageNum((p) => p + 1)}
                  >
                    ▶
                  </button>
                  {selectedDoc?.pageOffset ? (
                    <span className="text-xs text-app-muted">Printed p. {printedPage(pageNum, selectedDoc.pageOffset)}</span>
                  ) : null}
                </div>
                <div className="overflow-hidden rounded-xl border border-app-border bg-white p-2">
                  {renderingPage ? (
                    <div className="grid h-96 place-items-center text-sm text-app-muted">Rendering PDF page…</div>
                  ) : !pageDataUrl ? (
                    <div className="grid h-96 place-items-center p-6 text-center text-sm text-app-bad">
                      {cropMsg ? `Couldn't draw this PDF page: ${cropMsg}` : "No page image."} Run Settings → Diagnostics and send me the report.
                    </div>
                  ) : (
                    <CropEditor key={`${docId}-${pageNum}`} src={pageDataUrl} box={cropBox} onChange={setCropBox} />
                  )}
                </div>
              </div>

              <div className="min-w-0 space-y-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold">Crop details</h2>
                  {hasKey() && (
                    <button type="button" className={btn.secondary} disabled={!cropBox || cropBusy} onClick={() => void autoTagCrop()}>
                      {cropBusy ? "Tagging…" : "Auto-tag selection"}
                    </button>
                  )}
                </div>
                {adjustingKey && (
                  <p className="rounded-lg bg-app-accent-soft px-3 py-2 text-xs text-app-accent">
                    Adjusting a found figure — drag the box edges, then “Save crop to Reservoir” (it is saved instead of the original crop).{" "}
                    <button type="button" className="font-semibold underline" onClick={() => setAdjustingKey(null)}>
                      Cancel
                    </button>
                  </p>
                )}
                <p className="text-xs text-app-muted">
                  Drag a rectangle around any diagram, histology photo, or table on the left — useful for drawn diagrams and tables that “Find figures” can&apos;t pull out on its own. Keep the exam caption blinded (no diagnosis spoiler).
                </p>
                <label className="block">
                  <span className="mb-1 block font-medium">Reservoir title</span>
                  <input className={input} value={cropTitle} onChange={(e) => setCropTitle(e.target.value)} placeholder="e.g. Nephritic vs Nephrotic EM" />
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium">Blinded exhibit caption</span>
                  <input className={input} value={cropCaption} onChange={(e) => setCropCaption(e.target.value)} placeholder="e.g. Electron micrograph of glomerulus" />
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 [&>*]:min-w-0">
                  <label>
                    <span className="mb-1 block font-medium">Type</span>
                    <select
                      className={input}
                      value={cropKind}
                      onChange={(e) => {
                        const k = e.target.value as MediaKind;
                        setCropKind(k);
                        setCropCaption(defaultBlindedCaption(k));
                      }}
                    >
                      {MEDIA_KINDS.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1 block font-medium">System</span>
                    <select className={input} value={cropSystem} onChange={(e) => setCropSystem(e.target.value as OrganSystem)}>
                      {ORGAN_SYSTEMS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="block">
                  <span className="mb-1 block font-medium">Tags (for auto-matching during generation)</span>
                  <input className={input} value={cropTags} onChange={(e) => setCropTags(e.target.value)} placeholder="glomerulonephritis, subepithelial humps, psgn" />
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium">Visual findings (optional)</span>
                  <textarea className={`${input} min-h-20`} value={cropDesc} onChange={(e) => setCropDesc(e.target.value)} placeholder="Helps the AI writer reference what is visible without naming the disease" />
                </label>
                <button type="button" className={`${btn.primary} w-full`} disabled={!cropBox || cropBusy} onClick={() => void saveCropToReservoir()}>
                  Save crop to Reservoir
                </button>
                {cropMsg && <p className={`text-xs font-medium ${/^Saved/.test(cropMsg) ? "text-app-good" : "text-app-bad"}`}>{cropMsg}</p>}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Find Online */}
      {tab === "online" && (
        <section className={`${card} space-y-4 p-5`}>
          <div>
            <h2 className="text-base font-semibold">Search Free Open-Access Medical Images</h2>
            <p className="mt-0.5 text-xs text-app-muted">
              Searches Wikimedia Commons, Wikipedia articles, Wellcome Collection and NIH Open-i, best matches first. Saved images go to your Reservoir with a caption that doesn&apos;t give the answer away.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              className={`${input} min-w-56 flex-1`}
              placeholder="Search e.g. 'nephron', 'psoriasis plaque', 'Reed-Sternberg', 'pneumothorax chest x-ray', 'gram positive diplococci'…"
              value={onlineQ}
              onChange={(e) => setOnlineQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void online.search(onlineQ, online.category);
                }
              }}
            />
            <button type="button" className={btn.primary} disabled={!onlineQ.trim()} onClick={() => void online.search(onlineQ, online.category)}>
              {online.searching ? "Searching…" : "Search"}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ONLINE_CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={online.category === c.id}
                onClick={() => void online.search(onlineQ, c.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  online.category === c.id ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          {online.note && <p role="status" className="rounded-lg bg-app-amber-soft px-3 py-2 text-xs text-app-amber">{online.note}</p>}
          {online.hits.length > 0 && (
            <div aria-label="Online images" aria-busy={online.searching} className={`grid gap-4 transition-opacity sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${online.searching ? "opacity-40" : ""}`}>
              {online.hits.map((hit) => {
                const isSaved = savedHitIds.has(hit.id);
                return (
                  <article key={hit.id} className="flex flex-col overflow-hidden rounded-xl border border-app-border bg-app-surface">
                    <div className="relative flex h-44 items-center justify-center bg-white p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={hit.thumbUrl} alt={hit.title} loading="lazy" onError={() => online.drop(hit.id)} className="max-h-full max-w-full object-contain" />
                      <ZoomImage cover src={hit.thumbUrl} title={hit.title} />
                    </div>
                    <div className="flex flex-1 flex-col gap-1.5 border-t border-app-border p-3">
                      <div className="line-clamp-2 text-xs font-semibold">{hit.title}</div>
                      {hit.description !== hit.title && <p className="line-clamp-2 text-[11px] text-app-muted">{hit.description}</p>}
                      <div className="text-[10px] text-app-muted">
                        <a href={hit.pageUrl} target="_blank" rel="noreferrer" className="underline hover:text-app-text">
                          {ONLINE_SOURCE_LABELS[hit.source]}
                        </a>{" "}
                        · {hit.license}
                        {hit.article ? ` · In Wikipedia: ${hit.article}` : ""}
                      </div>
                      <button
                        type="button"
                        className={`${isSaved ? btn.secondary : btn.primary} mt-auto w-full py-1.5 text-xs`}
                        disabled={savingHitId === hit.id || isSaved}
                        onClick={() => void saveOnlineHit(hit)}
                      >
                        {isSaved ? "✓ In Reservoir" : savingHitId === hit.id ? "Saving…" : "Save to Reservoir"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {online.more > 0 && (
            <button type="button" className={`${btn.secondary} w-full`} onClick={online.showMore}>
              Show more ({online.more})
            </button>
          )}
        </section>
      )}

      {/* Tab 4: Graph & SVG Studio */}
      {tab === "graphs" && (
        <section className={`${card} space-y-5 p-5`}>
          <div className="flex flex-wrap gap-1.5 rounded-lg bg-app-bg p-1 text-sm">
            <button
              type="button"
              onClick={() => setStudioMode("parametric")}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                studioMode === "parametric" ? "bg-app-surface text-app-accent shadow-sm" : "text-app-muted hover:text-app-text"
              }`}
            >
              Parametric Graphs &amp; ECGs ($0 API)
            </button>
            <button
              type="button"
              onClick={() => setStudioMode("custom_svg")}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                studioMode === "custom_svg" ? "bg-app-surface text-app-accent shadow-sm" : "text-app-muted hover:text-app-text"
              }`}
            >
              Medical SVG Studio
            </button>
          </div>
          {studioMode === "parametric" ? (
            <GraphStudio
              initialMedia={graphToEdit}
              onSaved={() => {
                setGraphToEdit(null);
                void refresh();
              }}
            />
          ) : (
            <CustomSvgCreator onSaved={() => void refresh()} />
          )}
        </section>
      )}

      {/* Full-Size Atlas Diagram Inspection Modal */}
      <Modal
        open={!!atlasPreview}
        onClose={() => setAtlasPreview(null)}
        title={atlasPreview?.title || "Visual Atlas Diagram"}
        width="max-w-5xl"
      >
        {atlasPreview && (
          <div className="space-y-3">
            <div className="overflow-auto rounded-xl border border-app-border bg-white p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={atlasPreview.dataUrl} alt={atlasPreview.title} className="mx-auto max-h-[70vh] w-full object-contain" />
            </div>
            <p className="text-xs text-app-muted">{atlasPreview.description}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={btn.primary}
                onClick={() => {
                  const id = atlasPreview.id;
                  setAtlasPreview(null);
                  router.push(`/create/?media=${encodeURIComponent(id)}`);
                }}
              >
                Create Question from Diagram →
              </button>
              <button
                type="button"
                className={btn.secondary}
                disabled={savedIds.has(atlasPreview.id)}
                onClick={async () => {
                  await ensureAtlasInReservoir(atlasPreview.id);
                  await refresh();
                }}
              >
                {savedIds.has(atlasPreview.id) ? "✓ In My Reservoir" : "+ Save to My Reservoir"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Metadata Modal */}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.needsLabel ? "Label this figure" : "Edit Reservoir figure"} width="max-w-lg">
        {editing && (
          <div className="space-y-3 text-sm">
            <div className="flex items-start gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={editing.dataUrl} alt={editing.title} className="max-h-40 max-w-[45%] rounded border border-app-border bg-white object-contain" />
              <div className="min-w-0 flex-1 space-y-1.5 text-xs text-app-muted">
                {editing.sourceRef && <p>{editing.sourceRef}</p>}
                {editing.needsLabel && <p className="text-app-amber">{editing.labelNote || "The AI wasn't sure what this shows — please check the details."}</p>}
                {canAutoLabel() && (
                  <button
                    type="button"
                    className={btn.secondary}
                    disabled={editAiBusy}
                    onClick={async () => {
                      setEditAiBusy(true);
                      try {
                        const small = await downscaleDataUrl(editing.dataUrl, 1024);
                        const meta = await autoTagMediaImage(small.dataUrl, { hint: editing.sourceRef, exam });
                        setEditing({ ...editing, title: meta.title, caption: meta.caption, description: meta.description, kind: meta.kind, system: meta.system, labelNote: meta.uncertainty || editing.labelNote });
                        setEditTags(meta.tags.join(", "));
                      } catch (e) {
                        setEditing({ ...editing, labelNote: (e as Error).message });
                      } finally {
                        setEditAiBusy(false);
                      }
                    }}
                  >
                    {editAiBusy ? "Asking AI…" : "Suggest with AI"}
                  </button>
                )}
              </div>
            </div>
            <label className="block">
              <span className="mb-1 block font-medium">Reservoir title</span>
              <input className={input} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium">Blinded exhibit caption (shown during exam)</span>
              <input className={input} value={editing.caption ?? ""} onChange={(e) => setEditing({ ...editing, caption: e.target.value })} />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                <span className="mb-1 block font-medium">Type</span>
                <select className={input} value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as MediaKind })}>
                  {MEDIA_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="mb-1 block font-medium">Organ system</span>
                <select className={input} value={editing.system} onChange={(e) => setEditing({ ...editing, system: e.target.value as OrganSystem })}>
                  {ORGAN_SYSTEMS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block font-medium">Matching tags</span>
              <input className={input} value={editTags} onChange={(e) => setEditTags(e.target.value)} />
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={editing.usage === "teaching"}
                onChange={(e) => setEditing({ ...editing, usage: e.target.checked ? "teaching" : "exhibit" })}
              />
              <span>
                <span className="font-medium">Teaching figure — don&apos;t use as a question exhibit</span>
                <span className="block text-xs text-app-muted">
                  For explanation diagrams, labelled pathways and tables that would give the answer away, and screenshots of QBank screens.
                </span>
              </span>
            </label>
            <label className="block">
              <span className="mb-1 block font-medium">Visual description</span>
              <textarea className={`${input} min-h-20`} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className={btn.secondary} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={btn.primary}
                onClick={async () => {
                  await saveMedia({ ...editing, tags: normalizeTags(editTags), needsLabel: undefined, labelNote: undefined });
                  setEditing(null);
                  await refresh();
                }}
              >
                {editing.needsLabel ? "Save label" : "Save changes"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
