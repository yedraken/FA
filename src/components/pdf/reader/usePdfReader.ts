/**
 * State for the PDF library page: which document and page are open, the viewer (zoom, sidebar, study drawer,
 * page text), page selection, indexing, and sending pages to Create or Import. It combines the concern hooks
 * next to it (outline, search, notes & highlights, page text, full-screen reader, Xberg, Sync Folder PDFs) into
 * one object that the page's sections read from.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { StudyDrawerTab } from "@/components/pdf/PdfStudyDrawer";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import {
  PDF_DOCS_CHANGED_EVENT,
  ensurePdfFingerprint,
  getPdfDoc,
  indexPdf,
  loadPageTexts,
  reindexPdf,
  setPdfLastPage,
  stashSelection,
} from "@/lib/pdf/pdfLibrary";
import { ensurePdfOutline, rebuildLocalPdfOutline } from "@/lib/pdf/pdfOutline";
import { openPdf } from "@/lib/pdf/pdfProcessor";
import type { PdfDoc, PdfPageText } from "@/lib/types";
import { useExpandedReader } from "./useExpandedReader";
import { useFolderPdfs } from "./useFolderPdfs";
import { usePageText } from "./usePageText";
import { usePdfMarks } from "./usePdfMarks";
import { usePdfOutline } from "./usePdfOutline";
import { usePdfSearch } from "./usePdfSearch";
import { usePdfXberg } from "./usePdfXberg";
import { useReadingProgress } from "./useReadingProgress";

export type DocMeta = Omit<PdfDoc, "blob">;

const PDF_ZOOM_KEY = "fa-qbank:pdf-zoom";

export function usePdfReader() {
  const router = useRouter();
  const currentExam=useExam();
  const aiSettings = useAiSettings();
  const aiKeyed = hasKey(aiSettings);
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [docId, setDocId] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PdfPageText[]>([]);
  const [sideTab, setSideTab] = useState<"outline" | "search">("outline");
  const [studyDrawer, setStudyDrawer] = useState<StudyDrawerTab | null>(null);
  const [page, setPage] = useState(1);
  const explicitPageRef = useRef(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [showText, setShowText] = useState(false);
  const [jump, setJump] = useState("");
  const [jumpPrinted, setJumpPrinted] = useState(true);
  const [indexing, setIndexing] = useState<{ done: number; total: number } | null>(null);
  const [offsetDraft, setOffsetDraft] = useState("");
  const [confirmDel, setConfirmDel] = useState<DocMeta | null>(null);
  const [renamingDoc, setRenamingDoc] = useState(false);
  const [renameDocDraft, setRenameDocDraft] = useState("");
  const [originHint, setOriginHint] = useState<string | null>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [viewerW, setViewerW] = useState(760);
  const [pdfZoom, setPdfZoom] = useState(1);
  const [hideSidebar, setHideSidebar] = useState(false);
  const [pageAspect, setPageAspect] = useState(0.77);
  // Pinch-to-zoom starts from the zoom when the fingers went down
  const zoomRef = useRef(pdfZoom);
  const pinchBase = useRef(1);
  useEffect(() => {
    zoomRef.current = pdfZoom;
  }, [pdfZoom]);
  const pinchZoom = useCallback((ratio: number, phase: "start" | "move" | "end") => {
    if (phase === "start") pinchBase.current = zoomRef.current;
    else if (phase === "move") setPdfZoom(Math.max(0.25, Math.min(2.5, Math.round(pinchBase.current * ratio * 100) / 100)));
  }, []);
  // Remember the zoom on this device
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(PDF_ZOOM_KEY, String(pdfZoom));
      } catch {
        /* ignore */
      }
    }, 400);
    return () => clearTimeout(t);
  }, [pdfZoom]);
  /** Text picked on the page to ask the tutor about (the id makes each request distinct) */
  const [tutorRequest, setTutorRequest] = useState<{ id: number; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const d = await listPdfDocs();
    setDocs(d);
    setLoaded(true);
    return d;
  }, []);

  const doc = docs.find((d) => d.id === docId) ?? null;
  const offset = doc?.pageOffset ?? 0;
  const total = doc?.pageCount ?? 0;

  const xberg = usePdfXberg();
  const openDocAt = useCallback((id: string, p: number) => {
    setDocId(id);
    setPage(p);
  }, []);
  const folder = useFolderPdfs({ docs, onOpen: openDocAt, onImported: refresh });
  const outlineApi = usePdfOutline({ docId, doc, pdf, pages, page, aiKeyed, refresh });
  const { outline, setOutline, resetOutline } = outlineApi;
  const search = usePdfSearch({ pages, outline });
  const marks = usePdfMarks({ doc, docId, page, offset });
  const { setSelectedHighlightId } = marks;
  const text = usePageText({ docId, page, pages, setPages });
  const expanded = useExpandedReader({ doc, studyDrawer, setPage, setPdfZoom });
  const progress = useReadingProgress({ doc, page });
  const { xbergCfg, setXbergNotice } = xberg;

  useEffect(() => {
    const onChanged = () => void refresh();
    window.addEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
  }, [refresh]);

  useEffect(() => {
    void (async () => {
      const d = await refresh();
      try {
        const z = Number(localStorage.getItem(PDF_ZOOM_KEY));
        if (z >= 0.25 && z <= 2.5) setPdfZoom(z);
      } catch {
        /* ignore */
      }
      const params = new URLSearchParams(window.location.search);
      const want = params.get("doc");
      const p = Number(params.get("page"));
      const qParam = params.get("q")?.trim();
      if (qParam) setOriginHint(qParam);
      const first = d.find((x) => x.id === want) ?? d[0];
      if (first) {
        setDocId(first.id);
        if (p > 0) {
          explicitPageRef.current = true;
          setPage(Math.min(first.pageCount, p));
        } else if (first.lastPage && first.lastPage > 1) {
          setPage(Math.min(first.pageCount, first.lastPage));
        }
      }
    })();
  }, [refresh]);

  useEffect(() => {
    let alive = true;
    setPdf(null);
    setPages([]);
    resetOutline();
      setSelected([]);
      setSelectedHighlightId(null);
    if (!docId) return;
    void (async () => {
      const raw = await getPdfDoc(docId);
      if (!raw || !alive) return;
      // Lazily backfill content fingerprint on legacy PDFs so notes/highlights match across devices
      const full = await ensurePdfFingerprint(raw).catch(() => raw);
      if (!alive) return;
      if (!raw.fingerprint && full.fingerprint) {
        setDocs((prev) => prev.map((x) => (x.id === full.id ? { ...x, fingerprint: full.fingerprint } : x)));
      }
      if (!explicitPageRef.current && full.lastPage && full.lastPage > 1) {
        setPage(Math.max(1, Math.min(full.pageCount, full.lastPage)));
      } else {
        setPage((p) => Math.max(1, Math.min(full.pageCount, p)));
      }
      explicitPageRef.current = false;
      const [p, texts] = await Promise.all([openPdf(full.id, full.blob), loadPageTexts(full.id)]);
      if (!alive) return;
      setPdf(p);
      setPages(texts);
      const nodes = await ensurePdfOutline(full, p, texts).catch(() => full.outline ?? []);
      if (!alive) return;
      setOutline(nodes);
      setSideTab(nodes.length > 0 ? "outline" : "search");
    })();
    return () => {
      alive = false;
    };
  }, [docId, resetOutline, setOutline, setSelectedHighlightId]);

  // Measure actual page aspect ratio for accurate Fit-to-Page sizing
  useEffect(() => {
    if (!pdf || page < 1) return;
    let alive = true;
    void pdf
      .getPage(page)
      .then((p) => {
        if (!alive) return;
        const vp = p.getViewport({ scale: 1 });
        if (vp.width > 0 && vp.height > 0) setPageAspect(vp.width / vp.height);
        p.cleanup();
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pdf, page]);

  // Persist last viewed page (debounced) so reopening or syncing resumes where you left off
  useEffect(() => {
    if (!docId || !pdf || page < 1) return;
    const t = setTimeout(() => {
      void setPdfLastPage(docId, page);
    }, 600);
    return () => clearTimeout(t);
  }, [docId, pdf, page]);

  useEffect(() => {
    setRenamingDoc(false);
  }, [docId]);

  useEffect(() => {
    const el = viewerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewerW(Math.max(300, Math.min(1240, el.clientWidth - 2))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [pdf, hideSidebar]);

  const pageRec = pages.find((p) => p.page === page);
  const pageText = pageRec?.text ?? "";

  const goto = (p: number) => {
    if (!total) return;
    setPage(Math.max(1, Math.min(total, p)));
    viewerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const toggleSel = (p: number) => setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p].sort((a, b) => a - b)));

  const selectRange = (startPage: number, endPage: number) => {
    const cappedEnd = Math.min(endPage, startPage + 24);
    const range: number[] = [];
    for (let p = startPage; p <= cappedEnd; p++) range.push(p);
    setSelected((s) => [...new Set([...s, ...range])].sort((a, b) => a - b));
  };

  const resumeIndex = async () => {
    if (!docId) return;
    const full = await getPdfDoc(docId);
    if (!full) return;
    setIndexing({ done: full.indexedPages, total: full.pageCount });
    await indexPdf(full, (done, t) => setIndexing({ done, total: t }));
    setIndexing(null);
    await refresh();
    const texts = await loadPageTexts(docId);
    setPages(texts);
    const updatedFull = await getPdfDoc(docId);
    if (updatedFull && pdf && !updatedFull.outline?.some((n) => n.source === "ai")) {
      const nodes = await rebuildLocalPdfOutline(updatedFull, pdf, texts).catch(() => []);
      setOutline(nodes);
    }
  };

  const runXbergReindex = async () => {
    if (!docId) return;
    const full = await getPdfDoc(docId);
    if (!full) return;
    setXbergNotice(null);
    setIndexing({ done: 0, total: full.pageCount });
    let engineUsed = "pdf.js";
    let elapsedMs: number | undefined;
    try {
      await reindexPdf(full, (done, t) => setIndexing({ done, total: t }), {
        ocr: xbergCfg.ocr,
        outputFormat: xbergCfg.outputFormat,
        onEngine: (info) => {
          engineUsed = info.engine === "xberg" ? `Xberg (${info.backend})` : "pdf.js";
          elapsedMs = info.elapsedMs;
        },
      });
      await refresh();
      const texts = await loadPageTexts(docId);
      setPages(texts);
      const updatedFull = await getPdfDoc(docId);
      if (updatedFull && pdf && !updatedFull.outline?.some((n) => n.source === "ai")) {
        const nodes = await rebuildLocalPdfOutline(updatedFull, pdf, texts).catch(() => []);
        setOutline(nodes);
      }
      setXbergNotice(
        `Re-indexed all ${full.pageCount} page(s) using ${engineUsed}${elapsedMs != null ? ` in ${elapsedMs} ms` : ""}.`,
      );
    } finally {
      setIndexing(null);
    }
  };

  /** Selected text on the page → search the whole book for it. */
  const searchForText = (text: string) => {
    search.setQuery(text);
    search.setSubmitted(text);
    setSideTab("search");
    if (expanded.expandedReader) {
      expanded.setExpandedNavTab("search");
      expanded.setExpandedNavOpen(true);
    }
  };

  /** Selected text on the page → open the tutor with a question about it. */
  const askTutorAbout = (text: string) => {
    setTutorRequest({ id: Date.now(), text });
    setStudyDrawer("tutor");
  };

  const sendToCreate = (ps: number[]) => {
    if (!docId || !ps.length) return;
    stashSelection(docId, ps);
    router.push("/create/");
  };

  const sendToImport = (ps: number[]) => {
    if (!docId || !ps.length) return;
    stashSelection(docId, ps);
    router.push("/import/");
  };

  return {
    router,
    currentExam,
    aiKeyed,
    docs,
    loaded,
    refresh,
    docId,
    setDocId,
    doc,
    offset,
    total,
    pdf,
    pages,
    pageRec,
    pageText,
    page,
    setPage,
    goto,
    jump,
    setJump,
    jumpPrinted,
    setJumpPrinted,
    sideTab,
    setSideTab,
    studyDrawer,
    setStudyDrawer,
    selected,
    setSelected,
    toggleSel,
    selectRange,
    sendToCreate,
    sendToImport,
    showText,
    setShowText,
    indexing,
    resumeIndex,
    runXbergReindex,
    offsetDraft,
    setOffsetDraft,
    confirmDel,
    setConfirmDel,
    renamingDoc,
    setRenamingDoc,
    renameDocDraft,
    setRenameDocDraft,
    originHint,
    setOriginHint,
    viewerRef,
    viewerW,
    pdfZoom,
    setPdfZoom,
    hideSidebar,
    setHideSidebar,
    pageAspect,
    tutorRequest,
    pinchZoom,
    searchForText,
    askTutorAbout,
    ...xberg,
    ...folder,
    ...outlineApi,
    ...search,
    ...marks,
    ...text,
    ...expanded,
    progress,
  };
}

export type PdfReader = ReturnType<typeof usePdfReader>;
