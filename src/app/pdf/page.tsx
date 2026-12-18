"use client";
import {useExam} from "@/lib/exam";
import {PageQuiz} from "@/components/FirstAid";

import {Suggestion} from "@/components/Plan";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfDocChooser } from "@/components/pdf/PdfDocChooser";
import { PdfDropzone } from "@/components/pdf/PdfDropzone";
import { PdfPageCanvas } from "@/components/pdf/PdfPageCanvas";
import { PdfStudyDrawer, type StudyDrawerTab } from "@/components/pdf/PdfStudyDrawer";
import { openSettings } from "@/components/AppShell";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { hasKey, useAiSettings } from "@/lib/ai/client";
import { suggestChapterOutlineEnrich, suggestPdfOutlineFix, type AiOutlineSuggestion } from "@/lib/ai/service";
import { deletePdfDoc, listPdfDocs } from "@/lib/db/qbankDb";
import { NOTES_CHANGED_EVENT, notesForPdfDoc } from "@/lib/notes";
import {
  PDF_HIGHLIGHTS_CHANGED_EVENT,
  createPdfHighlight,
  listHighlightsForDoc,
} from "@/lib/pdf/pdfHighlights";
import {
  PDF_DOCS_CHANGED_EVENT,
  ensurePdfFingerprint,
  getPdfDoc,
  indexPdf,
  loadPageTexts,
  parseQuery,
  printedPage,
  reindexPdf,
  renamePdfDoc,
  searchPageTexts,
  setPageOffset,
  setPdfLastPage,
  stashSelection,
  type SearchHit,
} from "@/lib/pdf/pdfLibrary";
import {
  ensurePdfOutline,
  findSectionForPage,
  groupOutlineByChapter,
  rebuildLocalPdfOutline,
  savePdfOutline,
  searchPdfOutline,
  summarizeOutlineDiff,
  type OutlineChapterGroup,
} from "@/lib/pdf/pdfOutline";
import { closePdf, formatPageList, openPdf } from "@/lib/pdf/pdfProcessor";
import { normalizePdfName } from "@/lib/pdf/pdfIdentity";
import { loadSyncPrefs } from "@/lib/sync/backup";
import {
  canSyncPdfsToFolder,
  downloadFolderPdfToDevice,
  listFolderSyncedPdfs,
  type FolderPdfItem,
} from "@/lib/sync/fileSyncAdapter";
import { DEFAULT_XBERG_CONFIG, getXbergStatus, loadXbergConfig, saveXbergConfig, type XbergConfig, type XbergStatus } from "@/lib/pdf/xbergClient";
import {
  PDF_HIGHLIGHT_COLORS,
  type PdfDoc,
  type PdfHighlight,
  type PdfHighlightColor,
  type PdfHighlightRect,
  type PdfOutlineNode,
  type PdfPageText,
} from "@/lib/types";
import { pageQualityOf } from "@/lib/pdf/pageQuality";
import { canReadPagesWithAi, confirmPageText, readPageWithAi, restoreOriginalPageText, savePageTextEdit } from "@/lib/pdf/aiPageReader";

type DocMeta = Omit<PdfDoc, "blob">;

export default function PdfLibraryPage() {
  const router = useRouter();
  const currentExam=useExam();
  const aiSettings = useAiSettings();
  const aiKeyed = hasKey(aiSettings);
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [docId, setDocId] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PdfPageText[]>([]);
  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [expandedChapters, setExpandedChapters] = useState<Set<string>>(new Set());
  const [outlineBusy, setOutlineBusy] = useState<string | null>(null);
  const [outlineErr, setOutlineErr] = useState<string | null>(null);
  const [aiSuggestion, setAiSuggestion] = useState<(AiOutlineSuggestion & { scopeLabel: string }) | null>(null);
  const [sideTab, setSideTab] = useState<"outline" | "search">("outline");
  const [outlineFilter, setOutlineFilter] = useState("");
  const [docNoteCounts, setDocNoteCounts] = useState<Map<number, number>>(new Map());
  const [docHighlights, setDocHighlights] = useState<PdfHighlight[]>([]);
  const [highlightColor, setHighlightColor] = useState<PdfHighlightColor | null>(null);
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(null);
  const [studyDrawer, setStudyDrawer] = useState<StudyDrawerTab | null>(null);
  const [page, setPage] = useState(1);
  const explicitPageRef = useRef(false);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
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
  const [xbergCfg, setXbergCfg] = useState<XbergConfig>(() => ({ ...DEFAULT_XBERG_CONFIG }));
  const [xbergStatus, setXbergStatus] = useState<XbergStatus | null>(null);
  const [xbergTesting, setXbergTesting] = useState(false);
  const [xbergNotice, setXbergNotice] = useState<string | null>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const [viewerW, setViewerW] = useState(760);
  const [pdfZoom, setPdfZoom] = useState(1);
  const [hideSidebar, setHideSidebar] = useState(false);
  const [expandedReader, setExpandedReader] = useState(false);
  const [expandedW, setExpandedW] = useState(1120);
  const [expandedH, setExpandedH] = useState(680);
  const [expandedFitMode, setExpandedFitMode] = useState<"page" | "width">("page");
  const [expandedNavOpen, setExpandedNavOpen] = useState(false);
  const [expandedNavTab, setExpandedNavTab] = useState<"outline" | "search">("outline");
  const [pageAspect, setPageAspect] = useState(0.77);
  const [folderPdfs, setFolderPdfs] = useState<FolderPdfItem[]>([]);
  const [folderPdfReady, setFolderPdfReady] = useState(false);
  const [folderImporting, setFolderImporting] = useState<string | null>(null);
  const [folderImportStatus, setFolderImportStatus] = useState<string | null>(null);
  const [folderImportErr, setFolderImportErr] = useState<string | null>(null);

  const refreshFolderPdfs = useCallback(async (interactive = false) => {
    const ready = canSyncPdfsToFolder(loadSyncPrefs().fileSync);
    setFolderPdfReady(ready);
    if (!ready) {
      setFolderPdfs([]);
      return;
    }
    const list = await listFolderSyncedPdfs(interactive).catch(() => [] as FolderPdfItem[]);
    setFolderPdfs(list);
  }, []);

  const findLocalDocForFolderPdf = useCallback(
    (item: FolderPdfItem) =>
      docs.find(
        (d) =>
          d.id === item.docId ||
          (item.fingerprint && d.fingerprint && item.fingerprint === d.fingerprint) ||
          (d.size === item.size && normalizePdfName(d.name) === normalizePdfName(item.name)),
      ),
    [docs],
  );

  const handleImportFolderPdf = useCallback(
    async (item: FolderPdfItem) => {
      const existing = findLocalDocForFolderPdf(item);
      if (existing) {
        setDocId(existing.id);
        setPage(existing.lastPage && existing.lastPage > 1 ? existing.lastPage : 1);
        return;
      }
      setFolderImporting(item.fileName);
      setFolderImportErr(null);
      setFolderImportStatus(`Importing ${item.name} from Sync Folder…`);
      try {
        const imported = await downloadFolderPdfToDevice(item, (m) => setFolderImportStatus(m));
        const nextDocs = await listPdfDocs();
        setDocs(nextDocs);
        setLoaded(true);
        setDocId(imported.id);
        setPage(imported.lastPage && imported.lastPage > 1 ? imported.lastPage : 1);
        setFolderImportStatus(null);
      } catch (e) {
        setFolderImportErr(e instanceof Error ? e.message : "Could not import PDF from Sync Folder.");
        setFolderImportStatus(null);
      } finally {
        setFolderImporting(null);
      }
    },
    [findLocalDocForFolderPdf],
  );

  const refreshXberg = useCallback(async (force = false) => {
    setXbergTesting(true);
    try {
      const st = await getXbergStatus(force);
      setXbergStatus(st);
    } finally {
      setXbergTesting(false);
    }
  }, []);

  const updateXberg = (patch: Partial<XbergConfig>) => {
    setXbergCfg((prev) => {
      const next = { ...prev, ...patch };
      saveXbergConfig(next);
      return next;
    });
  };

  const refresh = useCallback(async () => {
    const d = await listPdfDocs();
    setDocs(d);
    setLoaded(true);
    return d;
  }, []);

  useEffect(() => {
    setXbergCfg(loadXbergConfig());
    void refreshXberg(false);
    void refreshFolderPdfs(false);
  }, [refreshXberg, refreshFolderPdfs]);

  useEffect(() => {
    const onChanged = () => void refresh();
    window.addEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PDF_DOCS_CHANGED_EVENT, onChanged);
  }, [refresh]);

  useEffect(() => {
    void (async () => {
      const d = await refresh();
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

  const doc = docs.find((d) => d.id === docId) ?? null;
  const offset = doc?.pageOffset ?? 0;

  useEffect(() => {
    let alive = true;
    setPdf(null);
    setPages([]);
    setOutline([]);
    setExpandedChapters(new Set());
    setAiSuggestion(null);
    setOutlineErr(null);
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
  }, [docId]);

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

  const refreshDocNotes = useCallback(async () => {
    if (!doc) {
      setDocNoteCounts(new Map());
      return;
    }
    const list = await notesForPdfDoc({ id: doc.id, name: doc.name, fingerprint: doc.fingerprint });
    const counts = new Map<number, number>();
    for (const n of list) {
      const pg = n.sourceRef?.pdfPage;
      if (pg) counts.set(pg, (counts.get(pg) ?? 0) + 1);
    }
    setDocNoteCounts(counts);
  }, [doc]);

  const refreshDocHighlights = useCallback(async () => {
    if (!doc) {
      setDocHighlights([]);
      return;
    }
    const list = await listHighlightsForDoc({ id: doc.id, name: doc.name, fingerprint: doc.fingerprint });
    setDocHighlights(list);
  }, [doc]);

  useEffect(() => {
    void refreshDocNotes();
    window.addEventListener(NOTES_CHANGED_EVENT, refreshDocNotes);
    return () => window.removeEventListener(NOTES_CHANGED_EVENT, refreshDocNotes);
  }, [refreshDocNotes]);

  useEffect(() => {
    void refreshDocHighlights();
    window.addEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, refreshDocHighlights);
    return () => window.removeEventListener(PDF_HIGHLIGHTS_CHANGED_EVENT, refreshDocHighlights);
  }, [refreshDocHighlights]);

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

  useEffect(() => {
    if (!expandedReader) return;
    const updateDims = () => {
      const navReserve = expandedNavOpen && window.innerWidth >= 1024 ? 320 : 0;
      const drawerReserve = studyDrawer && window.innerWidth >= 1024 ? 440 : 0;
      const availW = window.innerWidth - navReserve - drawerReserve - 48;
      const availH = window.innerHeight - 104;
      setExpandedW(Math.max(280, Math.min(1440, availW)));
      setExpandedH(Math.max(260, availH));
    };
    updateDims();
    window.addEventListener("resize", updateDims);
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        if (e.key === "Escape") setExpandedReader(false);
        return;
      }
      if (e.key === "Escape") {
        if (expandedNavOpen && window.innerWidth < 1024) {
          setExpandedNavOpen(false);
        } else {
          setExpandedReader(false);
        }
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        setExpandedNavOpen((v) => !v);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPage((p) => Math.max(1, p - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPage((p) => (doc ? Math.min(doc.pageCount, p + 1) : p));
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setPdfZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100));
      } else if (e.key === "-") {
        e.preventDefault();
        setPdfZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100));
      } else if (e.key === "0") {
        e.preventDefault();
        setPdfZoom(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updateDims);
      window.removeEventListener("keydown", onKey);
    };
  }, [expandedReader, expandedNavOpen, studyDrawer, doc]);

  const hits: SearchHit[] = useMemo(() => (submitted ? searchPageTexts(pages, submitted) : []), [pages, submitted]);
  const outlineSearchHits = useMemo(
    () => (submitted ? searchPdfOutline(outline, submitted) : []),
    [outline, submitted],
  );
  const filteredOutline = useMemo(
    () => (outlineFilter.trim() ? searchPdfOutline(outline, outlineFilter) : outline),
    [outline, outlineFilter],
  );
  const chapterGroups = useMemo<OutlineChapterGroup[]>(() => groupOutlineByChapter(outline), [outline]);
  const activeSection = useMemo(() => findSectionForPage(outline, page), [outline, page]);

  // Auto-expand the active chapter whenever the user navigates to a new chapter
  useEffect(() => {
    const chId = activeSection.chapter?.id;
    if (!chId) return;
    setExpandedChapters((prev) => {
      if (prev.has(chId)) return prev;
      const next = new Set(prev);
      next.add(chId);
      return next;
    });
  }, [activeSection.chapter?.id]);

  const toggleChapter = (id: string) => {
    setExpandedChapters((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRebuildLocalOutline = async () => {
    if (!docId || !pdf || outlineBusy) return;
    setOutlineBusy("Rebuilding chapters & subtopics from PDF…");
    setOutlineErr(null);
    setAiSuggestion(null);
    try {
      const full = await getPdfDoc(docId);
      if (!full) return;
      const nodes = await rebuildLocalPdfOutline(full, pdf, pages);
      setOutline(nodes);
      await refresh();
    } catch (e) {
      setOutlineErr((e as Error).message);
    } finally {
      setOutlineBusy(null);
    }
  };

  const handleAiFixBookOutline = async () => {
    if (!doc || outlineBusy) return;
    if (!aiKeyed) {
      openSettings();
      return;
    }
    setOutlineBusy("AI is organizing chapters, fixing typos & checking subtopics…");
    setOutlineErr(null);
    setAiSuggestion(null);
    try {
      const suggestion = await suggestPdfOutlineFix(doc.name, doc.pageCount, outline, pages);
      setAiSuggestion({ ...suggestion, scopeLabel: "Whole book" });
    } catch (e) {
      setOutlineErr((e as Error).message);
    } finally {
      setOutlineBusy(null);
    }
  };

  const handleAiEnrichChapter = async (chapter: PdfOutlineNode) => {
    if (!doc || outlineBusy) return;
    if (!aiKeyed) {
      openSettings();
      return;
    }
    setOutlineBusy(`AI is mapping subtopics inside “${chapter.title}”…`);
    setOutlineErr(null);
    setAiSuggestion(null);
    try {
      const suggestion = await suggestChapterOutlineEnrich(doc.name, doc.pageCount, chapter, outline, pages);
      setAiSuggestion({ ...suggestion, scopeLabel: chapter.title });
    } catch (e) {
      setOutlineErr((e as Error).message);
    } finally {
      setOutlineBusy(null);
    }
  };

  const handleApplyAiSuggestion = async () => {
    if (!docId || !aiSuggestion) return;
    const full = await getPdfDoc(docId);
    if (!full) return;
    await savePdfOutline(full, aiSuggestion.nodes);
    setOutline(aiSuggestion.nodes);
    setAiSuggestion(null);
    await refresh();
  };

  const totalDocNotes = useMemo(() => {
    let sum = 0;
    for (const v of docNoteCounts.values()) sum += v;
    return sum;
  }, [docNoteCounts]);
  const currentPageNoteCount = docNoteCounts.get(page) ?? 0;

  const terms = useMemo(() => parseQuery(submitted), [submitted]);
  const pageRec = pages.find((p) => p.page === page);
  const pageText = pageRec?.text ?? "";

  // ---- Text quality & AI re-reading ----
  const [aiRun, setAiRun] = useState<{ done: number; total: number; failed: number; msg?: string } | null>(null);
  const aiAbort = useRef<AbortController | null>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [pageBusy, setPageBusy] = useState<string | null>(null);
  const [qualityOpen, setQualityOpen] = useState(false);
  const qualityStats = useMemo(() => {
    const weak: number[] = [];
    const check: number[] = [];
    let ai = 0;
    let user = 0;
    for (const p of pages) {
      if (p.textSource === "ai") ai++;
      if (p.textSource === "user") user++;
      if (p.needsCheck) check.push(p.page);
      else if (pageQualityOf(p).quality !== "good") weak.push(p.page);
    }
    return { weak, check, ai, user };
  }, [pages]);
  useEffect(() => {
    setEditingText(null);
    setPageBusy(null);
  }, [page, docId]);
  const upsertPage = (rec: PdfPageText) => setPages((ps) => (ps.some((p) => p.page === rec.page) ? ps.map((p) => (p.page === rec.page ? rec : p)) : [...ps, rec].sort((a, b) => a.page - b.page)));

  const reReadPages = async (list: number[]) => {
    if (!docId || !list.length) return;
    aiAbort.current?.abort();
    const ctrl = new AbortController();
    aiAbort.current = ctrl;
    let failed = 0;
    setAiRun({ done: 0, total: list.length, failed: 0 });
    for (let i = 0; i < list.length; i++) {
      if (ctrl.signal.aborted) break;
      try {
        upsertPage(await readPageWithAi(docId, list[i], ctrl.signal));
      } catch (e) {
        if (ctrl.signal.aborted) break;
        failed++;
        if (i === 0 && /key|401|403|vision/i.test((e as Error).message)) {
          setAiRun({ done: 0, total: list.length, failed, msg: (e as Error).message });
          return;
        }
      }
      setAiRun({ done: i + 1, total: list.length, failed });
    }
    if (aiAbort.current === ctrl) aiAbort.current = null;
    setAiRun((r) => (r ? { ...r, msg: ctrl.signal.aborted ? "Stopped." : `Done — ${r.done - r.failed} page(s) re-read${r.failed ? `, ${r.failed} failed` : ""}.` } : r));
  };
  const total = doc?.pageCount ?? 0;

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

  const countNotesInRange = (startPage: number, endPage: number) => {
    let n = 0;
    for (const [pg, count] of docNoteCounts.entries()) {
      if (pg >= startPage && pg <= endPage) n += count;
    }
    return n;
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

  const pageHighlights = useMemo(
    () => docHighlights.filter((h) => h.page === page),
    [docHighlights, page],
  );

  const handleCreateHighlight = useCallback(
    async (rect: PdfHighlightRect, extractedText: string) => {
      if (!doc || !highlightColor) return;
      const created = await createPdfHighlight({
        doc: { id: doc.id, name: doc.name, fingerprint: doc.fingerprint },
        page,
        printedPage: printedPage(page, offset),
        color: highlightColor,
        text: extractedText,
        rects: [rect],
      });
      setSelectedHighlightId(created.id);
    },
    [doc, highlightColor, page, offset],
  );

  const sendHighlightsToCreate = useCallback(
    (color: PdfHighlightColor | "all" = "all") => {
      if (!docId) return;
      const params = new URLSearchParams({ highlights: docId });
      if (color !== "all") params.set("hlColor", color);
      router.push(`/create/?${params.toString()}`);
    },
    [docId, router],
  );

  return (
    <div className="space-y-5">
      <Suggestion place="pdf"/>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">PDF study workspace</h1>
          <p className="mt-1 text-sm text-app-muted">Browse chapters &amp; topics, understand pages with the Socratic Tutor, take page-linked notes &amp; flashcards, and send sections straight to the question generator.</p>
        </div>
        {docs.length > 0 && (
          <PdfDocChooser
            docs={docs}
            value={docId}
            align="left"
            className="w-full max-w-md sm:w-80"
            onDocsChanged={() => void refresh()}
            onChange={(nextId) => {
              setDocId(nextId);
              setPage(1);
              setOriginHint(null);
            }}
          />
        )}
      </div>

      {doc&&currentExam==="step1"&&<PageQuiz key={doc.id} doc={doc} page={page}/>}
      {/* Xberg Fast PDF Engine status & configuration (PC / Local Server) */}
      <details className={`${card} px-4 py-3 text-sm`}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2.5">
          <span className="font-semibold">Fast PDF Engine (Xberg)</span>
          {xbergCfg.enabled && xbergStatus?.available ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-app-good-soft px-2.5 py-0.5 text-xs font-semibold text-app-good">
              ● Active ·{" "}
              {xbergStatus.backend === "node"
                ? `Native Rust${xbergStatus.version ? ` v${xbergStatus.version}` : ""}`
                : xbergStatus.backend === "cli"
                  ? "Local CLI"
                  : "Local Server"}
            </span>
          ) : !xbergCfg.enabled ? (
            <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">Disabled (using pdf.js)</span>
          ) : (
            <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">
              pdf.js fallback · Configure Xberg for PC speed
            </span>
          )}
          <span className="ml-auto text-xs font-medium text-app-accent">Configure ▾</span>
        </summary>

        <div className="mt-3 space-y-3 border-t border-app-border pt-3 text-xs">
          <p className="text-app-muted">
            <strong>Xberg</strong> (Rust) extracts entire 800-page textbooks &amp; UWorld/NBME PDFs in seconds on PC instead of slow page-by-page browser parsing.
            The PC desktop app bundles native <code className="rounded bg-app-bg px-1 py-0.5">@xberg-io/xberg</code> automatically; in a web browser, run{" "}
            <code className="rounded bg-app-bg px-1 py-0.5">xberg serve</code> locally and click <strong>Test Connection</strong>.
          </p>

          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={xbergCfg.enabled}
                onChange={(e) => updateXberg({ enabled: e.target.checked })}
              />
              Enable Xberg fast extraction
            </label>
            <label className="flex cursor-pointer items-center gap-2" title="Runs local Xberg OCR on scanned/image-only PDF pages">
              <input
                type="checkbox"
                checked={xbergCfg.ocr}
                onChange={(e) => updateXberg({ ocr: e.target.checked })}
              />
              Local OCR for scanned PDFs
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              Output:
              <select
                className={`${inputBase} w-auto py-1 text-xs`}
                value={xbergCfg.outputFormat}
                onChange={(e) => updateXberg({ outputFormat: e.target.value === "markdown" ? "markdown" : "plain" })}
              >
                <option value="plain">Plain text (best for tables)</option>
                <option value="markdown">Markdown</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[220px] flex-1">
              <span className="mb-1 block font-medium text-app-muted">Local `xberg serve` URL (browser / fallback)</span>
              <input
                className={`${input} font-mono text-xs`}
                value={xbergCfg.serverUrl}
                onChange={(e) => updateXberg({ serverUrl: e.target.value })}
                placeholder="http://127.0.0.1:8000"
              />
            </label>
            <button
              type="button"
              className={btn.secondary}
              disabled={xbergTesting}
              onClick={() => void refreshXberg(true)}
            >
              {xbergTesting ? "Checking…" : "Test Connection"}
            </button>
          </div>

          {xbergStatus && (
            <div className="rounded-lg bg-app-bg px-3 py-2 text-xs text-app-muted">
              Status: <strong className="text-app-text">{xbergStatus.detail}</strong>
              {!xbergStatus.available && (
                <div className="mt-1.5 space-y-1 font-mono text-[11px] text-app-text/80">
                  <div>PC Desktop App: bundled automatically via @xberg-io/xberg</div>
                  <div>Windows CLI: scoop bucket add xberg https://github.com/xberg-io/scoop-bucket &amp;&amp; scoop install xberg</div>
                  <div>Browser local server: xberg serve --host 127.0.0.1 --port 8000</div>
                </div>
              )}
            </div>
          )}
        </div>
      </details>

      {folderPdfReady && (
        <details className={`${card} px-4 py-3 text-sm`} open={!docs.length && folderPdfs.length > 0}>
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2.5">
            <span className="font-semibold">Import from Sync Folder</span>
            <span className="rounded-full bg-app-bg px-2.5 py-0.5 text-xs text-app-muted">
              {folderPdfs.length > 0 ? `${folderPdfs.length} PDF${folderPdfs.length === 1 ? "" : "s"} found` : "Click Scan Folder"}
            </span>
            <span className="ml-auto text-xs font-medium text-app-accent">Browse folder ▾</span>
          </summary>

          <div className="mt-3 space-y-2.5 border-t border-app-border pt-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-app-muted">
                Pick any PDF inside your linked Sync Folder (or its <code className="rounded bg-app-bg px-1 py-0.5">pdfs/</code> subfolder).
                Importing computes a content fingerprint so your page notes, highlights, and bookmarks link automatically across devices.
              </p>
              <button
                type="button"
                className={`${btn.secondary} py-1 text-xs`}
                disabled={!!folderImporting}
                onClick={() => void refreshFolderPdfs(true)}
              >
                Scan Sync Folder
              </button>
            </div>

            {folderImportStatus && (
              <p className="rounded-lg border border-app-accent/30 bg-app-accent-soft px-3 py-2 text-xs text-app-accent">
                {folderImportStatus}
              </p>
            )}
            {folderImportErr && (
              <p className="rounded-lg border border-app-bad/30 bg-red-500/10 px-3 py-2 text-xs text-app-bad">
                {folderImportErr}
              </p>
            )}

            {folderPdfs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-app-border px-3 py-2.5 text-app-muted">
                No PDFs detected yet. Place any textbook or QBank PDF in your Sync Folder (or <code className="rounded bg-app-bg px-1">pdfs/</code>) and click{" "}
                <strong>Scan Sync Folder</strong>.
              </p>
            ) : (
              <ul className="divide-y divide-app-border rounded-lg border border-app-border bg-app-bg/50">
                {folderPdfs.map((item) => {
                  const localMatch = findLocalDocForFolderPdf(item);
                  const busy = folderImporting === item.fileName;
                  return (
                    <li key={`${item.relativeDir ?? "pdfs"}:${item.fileName}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-app-text" title={item.name}>
                          {item.name}
                        </div>
                        <div className="text-[11px] text-app-muted">
                          {(item.size / 1024 / 1024).toFixed(1)} MB
                          {item.pageCount > 0 ? ` · ${item.pageCount} pages` : ""}
                          {" · "}
                          {item.relativeDir === "root" ? "Sync Folder root" : "pdfs/"}
                          {localMatch ? " · Linked on this device" : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!!folderImporting}
                        className={localMatch ? `${btn.ghost} py-1 text-xs` : `${btn.primary} py-1 text-xs`}
                        onClick={() => void handleImportFolderPdf(item)}
                      >
                        {busy ? "Importing…" : localMatch ? "Open" : "Import & Link"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </details>
      )}

      {xbergNotice && <p className="rounded-xl border border-app-good/30 bg-app-good-soft px-4 py-2 text-sm text-app-good">✓ {xbergNotice}</p>}

      {loaded && !docs.length && (
        <PdfDropzone
          onImported={async (d) => {
            await refresh();
            setDocId(d.id);
          }}
        />
      )}

      {doc && (
        <>
          <div className={`${card} flex flex-wrap items-center gap-3 px-5 py-3 text-sm`}>
            {renamingDoc ? (
              <form
                className="flex min-w-[220px] flex-1 flex-wrap items-center gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const updated = await renamePdfDoc(doc.id, renameDocDraft);
                  if (updated) await refresh();
                  setRenamingDoc(false);
                }}
              >
                <input
                  autoFocus
                  className={`${inputBase} min-w-[180px] flex-1 py-1 text-sm`}
                  value={renameDocDraft}
                  onChange={(e) => setRenameDocDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setRenamingDoc(false);
                  }}
                  aria-label="New PDF name"
                />
                <button type="submit" className={`${btn.primary} py-1 text-xs`}>
                  Save
                </button>
                <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setRenamingDoc(false)}>
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <strong className="truncate">{doc.name}</strong>
                <button
                  type="button"
                  className={btn.ghost}
                  onClick={() => {
                    setRenameDocDraft(doc.name);
                    setRenamingDoc(true);
                  }}
                  title="Rename this PDF"
                >
                  Rename
                </button>
              </>
            )}
            <span className="text-app-muted">
              {doc.pageCount} pages · {(doc.size / 1024 / 1024).toFixed(1)} MB · {doc.indexedPages < doc.pageCount ? `indexed ${doc.indexedPages}/${doc.pageCount}` : "fully indexed"}
            </span>
            {doc.indexedPages < doc.pageCount && !indexing && (
              <button className={btn.secondary} onClick={() => void resumeIndex()}>
                Finish indexing
              </button>
            )}
            {xbergCfg.enabled && xbergStatus?.available && !indexing && (
              <button type="button" className={btn.ghost} onClick={() => void runXbergReindex()} title="Re-extract all pages with Xberg">
                Re-index with Xberg
              </button>
            )}
            {indexing && (
              <span className="text-app-accent">
                Indexing {indexing.done}/{indexing.total}…
              </span>
            )}
            <span className="flex-1" />
            <details className="relative">
              <summary className={`${btn.ghost} cursor-pointer list-none`}>Add another PDF</summary>
              <div className="absolute right-0 z-20 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-app-border bg-app-surface p-3 shadow-xl">
                <PdfDropzone
                  compact
                  listenPaste={false}
                  onImported={async (d) => {
                    await refresh();
                    setDocId(d.id);
                  }}
                />
              </div>
            </details>
            <button className={btn.ghost} onClick={() => setConfirmDel(doc)}>
              Remove
            </button>
          </div>

          {pages.length > 0 && (qualityStats.weak.length > 0 || qualityStats.check.length > 0 || qualityStats.ai > 0 || qualityStats.user > 0) && (
            <section className={`${card} px-5 py-3 text-sm`}>
              <div className="flex flex-wrap items-center gap-3">
                <strong>Text quality</strong>
                <span className="text-app-muted">
                  {qualityStats.weak.length} page(s) with jumbled or missing text · {qualityStats.ai} re-read by AI · {qualityStats.user} edited by you
                </span>
                {qualityStats.check.length > 0 && (
                  <span className="rounded bg-app-amber-soft px-1.5 py-0.5 text-xs font-semibold text-app-amber">⚠ {qualityStats.check.length} need your check</span>
                )}
                <span className="flex-1" />
                {aiRun && aiRun.done < aiRun.total && !aiRun.msg ? (
                  <>
                    <span className="text-app-accent">
                      Re-reading {aiRun.done}/{aiRun.total}…
                    </span>
                    <button type="button" className={btn.ghost} onClick={() => aiAbort.current?.abort()}>
                      Stop
                    </button>
                  </>
                ) : (
                  <>
                    {selected.length > 0 && canReadPagesWithAi() && (
                      <button type="button" className={btn.secondary} onClick={() => void reReadPages(selected)}>
                        Re-read {selected.length} selected with AI
                      </button>
                    )}
                    {qualityStats.weak.length > 0 && (
                      <button
                        type="button"
                        className={btn.primary}
                        disabled={!canReadPagesWithAi()}
                        title={canReadPagesWithAi() ? "Send only these pages' images to your vision model" : "Add a vision-capable AI key in Settings"}
                        onClick={() => void reReadPages(qualityStats.weak)}
                      >
                        Fix {qualityStats.weak.length} weak page(s) with AI
                      </button>
                    )}
                  </>
                )}
                <button type="button" className={btn.ghost} onClick={() => setQualityOpen((v) => !v)} aria-expanded={qualityOpen}>
                  {qualityOpen ? "Hide pages" : "Show pages"}
                </button>
              </div>
              {aiRun?.msg && <p className="mt-1 text-xs text-app-muted">{aiRun.msg}</p>}
              {qualityOpen && (
                <div className="mt-3 space-y-2">
                  {qualityStats.check.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-xs font-semibold text-app-amber">Needs your check:</span>
                      {qualityStats.check.map((p) => (
                        <button key={p} type="button" className="rounded bg-app-amber-soft px-1.5 py-0.5 text-xs text-app-amber hover:underline" onClick={() => { goto(p); setShowText(true); }}>
                          p. {p}
                        </button>
                      ))}
                    </div>
                  )}
                  {qualityStats.weak.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-xs font-semibold text-app-muted">Weak text:</span>
                      {qualityStats.weak.slice(0, 300).map((p) => (
                        <button key={p} type="button" className="rounded bg-app-bg px-1.5 py-0.5 text-xs text-app-muted hover:text-app-text hover:underline" onClick={() => { goto(p); setShowText(true); }}>
                          p. {p}
                        </button>
                      ))}
                      {qualityStats.weak.length > 300 && <span className="text-xs text-app-muted">…and {qualityStats.weak.length - 300} more</span>}
                    </div>
                  )}
                  <p className="text-xs text-app-muted">
                    Weak pages are found locally for free (almost no text, garbled symbols, letters spaced apart, words run together, table or diagram fragments). “Fix with AI” sends
                    only those page images to your vision model; good pages stay as they are. The original extraction is kept, so you can always restore it.
                  </p>
                </div>
              )}
            </section>
          )}

          {originHint && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-app-border bg-app-accent-soft px-4 py-2 text-sm text-app-accent">
              <span className="min-w-0 flex-1 truncate">
                Opened from question · <strong>{originHint}</strong>
              </span>
              <button
                type="button"
                className={`${btn.primary} py-1 text-xs`}
                onClick={() => {
                  setQuery(originHint);
                  setSubmitted(originHint);
                  setSideTab("search");
                }}
              >
                Search in PDF
              </button>
              <button type="button" className="px-1.5 text-app-muted hover:text-app-text" aria-label="Dismiss hint" onClick={() => setOriginHint(null)}>
                ×
              </button>
            </div>
          )}

          <div className={`grid gap-5 ${hideSidebar ? "grid-cols-1" : "lg:grid-cols-[360px_1fr]"}`}>
            {/* Chapters/Topics + Search + Selection */}
            <div className={`min-w-0 space-y-4 ${hideSidebar ? "hidden" : ""}`}>
              <div className={`${card} p-4`}>
                {/* 2-tab sidebar switcher */}
                <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-app-bg p-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setSideTab("outline")}
                    className={`rounded-md px-2.5 py-1.5 transition ${
                      sideTab === "outline" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    Chapters ({outline.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSideTab("search")}
                    className={`rounded-md px-2.5 py-1.5 transition ${
                      sideTab === "search" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
                    }`}
                  >
                    Search{submitted ? ` (${hits.length})` : ""}
                  </button>
                </div>

                {sideTab === "outline" ? (
                  <div className="space-y-2">
                    <input
                      className={`${input} text-xs`}
                      value={outlineFilter}
                      onChange={(e) => setOutlineFilter(e.target.value)}
                      placeholder="Filter chapters, subchapters & topics…"
                    />

                    {/* Index tools bar: AI Fix Index + Local Rebuild + Expand/Collapse */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        disabled={!!outlineBusy || !pages.length}
                        onClick={() => void handleAiFixBookOutline()}
                        title={
                          aiKeyed
                            ? "Ask AI to clean OCR typos, fix broken chapter nesting, remove over-indexed topics, and suggest missing subchapters"
                            : "Add an AI API key in Settings to use AI Index Fix"
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-app-accent/40 bg-app-accent-soft px-2 py-1 font-semibold text-app-accent transition hover:bg-app-accent hover:text-white disabled:opacity-50"
                      >
                        AI Fix Index
                      </button>
                      <button
                        type="button"
                        disabled={!!outlineBusy || !pdf}
                        onClick={() => void handleRebuildLocalOutline()}
                        title="Re-scan PDF bookmarks + chapter mini-TOCs + page headings locally ($0)"
                        className="rounded-lg border border-app-border bg-app-bg px-2 py-1 font-medium text-app-muted transition hover:text-app-text disabled:opacity-50"
                      >
                        ↺ Rebuild
                      </button>
                      {!outlineFilter.trim() && chapterGroups.some((g) => g.children.length > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            const expandableIds = chapterGroups
                              .filter((g) => g.parent && g.children.length > 0)
                              .map((g) => g.parent!.id);
                            const allExpanded = expandableIds.every((id) => expandedChapters.has(id));
                            setExpandedChapters(allExpanded ? new Set() : new Set(expandableIds));
                          }}
                          className="ml-auto text-app-muted hover:text-app-text"
                        >
                          {chapterGroups.filter((g) => g.parent && g.children.length > 0).every((g) => expandedChapters.has(g.parent!.id))
                            ? "Collapse all"
                            : "Expand all"}
                        </button>
                      )}
                    </div>

                    {outlineBusy && (
                      <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/60 px-2.5 py-2 text-xs text-app-accent animate-pulse">
                        {outlineBusy}
                      </div>
                    )}

                    {outlineErr && (
                      <div className="flex items-start justify-between gap-2 rounded-lg bg-red-500/10 px-2.5 py-2 text-xs text-app-bad">
                        <span>{outlineErr}</span>
                        <button type="button" onClick={() => setOutlineErr(null)} aria-label="Dismiss error">
                          ✕
                        </button>
                      </div>
                    )}

                    {/* Suggested AI Index Fix Review Banner */}
                    {aiSuggestion && (() => {
                      const diff = summarizeOutlineDiff(outline, aiSuggestion.nodes);
                      return (
                        <div className="space-y-2 rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-3 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-semibold text-app-accent">
                                Suggested AI Index Fix ({aiSuggestion.scopeLabel})
                              </div>
                              <p className="mt-0.5 text-[11px] leading-snug text-app-text">{aiSuggestion.summary}</p>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5 text-[10px] font-medium text-app-muted">
                            <span className="rounded bg-app-surface px-1.5 py-0.5 text-app-text">
                              {diff.beforeCount} → {diff.afterCount} items
                            </span>
                            <span className="rounded bg-app-surface px-1.5 py-0.5">{diff.chapters} chapters</span>
                            <span className="rounded bg-app-surface px-1.5 py-0.5">{diff.subchapters} subchapters</span>
                            <span className="rounded bg-app-surface px-1.5 py-0.5">{diff.topics} topics</span>
                          </div>
                          <ul className="thin-scroll max-h-32 space-y-0.5 overflow-y-auto rounded-lg bg-app-surface/80 p-2 text-[11px]">
                            {aiSuggestion.nodes.slice(0, 24).map((n) => (
                              <li
                                key={n.id}
                                className={`truncate ${n.level === 1 ? "font-semibold text-app-text" : n.level === 2 ? "pl-2.5 text-app-text" : "pl-5 text-app-muted"}`}
                              >
                                {n.title}{" "}
                                <span className="text-[10px] text-app-muted">
                                  ({n.startPage === n.endPage ? `p.${printedPage(n.startPage, offset)}` : `pp.${printedPage(n.startPage, offset)}–${printedPage(n.endPage, offset)}`})
                                </span>
                              </li>
                            ))}
                            {aiSuggestion.nodes.length > 24 && (
                              <li className="text-[10px] italic text-app-muted">…and {aiSuggestion.nodes.length - 24} more sections</li>
                            )}
                          </ul>
                          <div className="flex flex-wrap gap-1.5">
                            <button type="button" className={`${btn.primary} py-1 text-xs`} onClick={() => void handleApplyAiSuggestion()}>
                              ✓ Apply AI Index
                            </button>
                            <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setAiSuggestion(null)}>
                              Discard
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {outline.length === 0 ? (
                      <p className="mt-2 text-xs leading-relaxed text-app-muted">
                        No chapter bookmarks or headings detected yet.
                        {doc.indexedPages < doc.pageCount
                          ? " Click “Finish indexing” above to auto-detect chapters & subtopics, or use AI Fix Index."
                          : " Click AI Fix Index above to build a structured chapter & topic index, or use Search."}
                      </p>
                    ) : outlineFilter.trim() ? (
                      filteredOutline.length === 0 ? (
                        <div className="mt-2 space-y-2 text-xs text-app-muted">
                          <p>No chapter or topic titles matched &ldquo;{outlineFilter}&rdquo;.</p>
                          <button
                            type="button"
                            className={`${btn.secondary} py-1 text-xs`}
                            onClick={() => {
                              setQuery(outlineFilter);
                              setSubmitted(outlineFilter);
                              setSideTab("search");
                            }}
                          >
                            Search full text for &ldquo;{outlineFilter}&rdquo; →
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center justify-between text-[11px] text-app-muted">
                            <span>{filteredOutline.length} matching topic{filteredOutline.length === 1 ? "" : "s"}</span>
                            <button type="button" className="text-app-accent hover:underline" onClick={() => setOutlineFilter("")}>
                              Clear filter
                            </button>
                          </div>
                          <ul className="thin-scroll max-h-[46vh] space-y-0.5 overflow-y-auto pr-0.5">
                            {filteredOutline.map((node) => {
                              const isActive =
                                activeSection.topic?.id === node.id ||
                                activeSection.subchapter?.id === node.id ||
                                (!activeSection.subchapter && !activeSection.topic && activeSection.chapter?.id === node.id);
                              const spanPages = node.endPage - node.startPage + 1;
                              const sectionNotes = countNotesInRange(node.startPage, node.endPage);
                              const startPrinted = printedPage(node.startPage, offset);
                              const endPrinted = printedPage(node.endPage, offset);
                              const pageRangeLabel = node.startPage === node.endPage ? `p.${startPrinted}` : `pp.${startPrinted}–${endPrinted}`;
                              return (
                                <li
                                  key={node.id}
                                  className={`group flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition ${
                                    isActive ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => goto(node.startPage)}
                                    className="min-w-0 flex-1 text-left"
                                    title={`${node.title} (PDF pp. ${node.startPage}–${node.endPage})`}
                                  >
                                    <div className={`truncate ${node.level === 1 ? "font-semibold" : node.level === 2 ? "font-medium" : "text-app-text"}`}>
                                      {node.title}
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                                      <span>{pageRangeLabel}</span>
                                      <span className="uppercase opacity-70">{node.level === 1 ? "ch" : node.level === 2 ? "sub" : "topic"}</span>
                                      {sectionNotes > 0 && (
                                        <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                                      )}
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => selectRange(node.startPage, node.endPage)}
                                    className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted hover:border-app-accent hover:text-app-accent"
                                  >
                                    + {Math.min(spanPages, 25)}p
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </>
                      )
                    ) : (
                      <>
                        <div className="flex items-center justify-between text-[11px] text-app-muted">
                          <span>
                            {chapterGroups.filter((g) => g.parent).length || outline.length} chapters · {outline.length} indexed items
                            {outline.some((n) => n.source === "ai") ? " · AI" : outline.some((n) => n.source === "inferred") ? " · hybrid" : " · TOC"}
                          </span>
                        </div>
                        <ul className="thin-scroll max-h-[48vh] space-y-1 overflow-y-auto pr-0.5">
                          {chapterGroups.map((group, gIdx) => {
                            const parent = group.parent;
                            const isExpanded = parent ? expandedChapters.has(parent.id) : true;
                            const renderChildRow = (child: PdfOutlineNode) => {
                              const isActiveChild =
                                activeSection.topic?.id === child.id ||
                                (!activeSection.topic && activeSection.subchapter?.id === child.id);
                              const spanPages = child.endPage - child.startPage + 1;
                              const sectionNotes = countNotesInRange(child.startPage, child.endPage);
                              const startP = printedPage(child.startPage, offset);
                              const endP = printedPage(child.endPage, offset);
                              const label = child.startPage === child.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
                              return (
                                <li
                                  key={child.id}
                                  className={`group flex items-center gap-1 rounded-lg py-1 pr-1.5 text-xs transition ${
                                    child.level === 3 ? "pl-6" : "pl-3"
                                  } ${isActiveChild ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"}`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => goto(child.startPage)}
                                    className="min-w-0 flex-1 text-left"
                                    title={`${child.title} (PDF ${child.startPage === child.endPage ? `p.${child.startPage}` : `pp.${child.startPage}–${child.endPage}`})`}
                                  >
                                    <div className={`truncate ${child.level === 2 ? "font-medium text-app-text" : "text-app-muted"}`}>
                                      {child.level === 3 ? "• " : ""}{child.title}
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                                      <span>{label}</span>
                                      {sectionNotes > 0 && (
                                        <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                                      )}
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => selectRange(child.startPage, child.endPage)}
                                    title={`Select ${Math.min(spanPages, 25)} page(s) of "${child.title}" for Create`}
                                    className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted opacity-80 transition hover:border-app-accent hover:text-app-accent group-hover:opacity-100"
                                  >
                                    + {Math.min(spanPages, 25)}p
                                  </button>
                                </li>
                              );
                            };

                            if (!parent) {
                              return (
                                <li key={`orphan_${gIdx}`}>
                                  <ul className="space-y-0.5">{group.children.map(renderChildRow)}</ul>
                                </li>
                              );
                            }

                            const isActiveChapter = activeSection.chapter?.id === parent.id;
                            const spanPages = parent.endPage - parent.startPage + 1;
                            const sectionNotes = countNotesInRange(parent.startPage, parent.endPage);
                            const startP = printedPage(parent.startPage, offset);
                            const endP = printedPage(parent.endPage, offset);
                            const rangeLabel = parent.startPage === parent.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;

                            return (
                              <li key={parent.id} className="rounded-lg">
                                <div
                                  className={`group flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs transition ${
                                    isActiveChapter && !activeSection.subchapter && !activeSection.topic
                                      ? "bg-app-accent-soft text-app-accent"
                                      : isActiveChapter
                                        ? "bg-app-bg/80 text-app-text"
                                        : "hover:bg-app-bg"
                                  }`}
                                >
                                  {group.children.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => toggleChapter(parent.id)}
                                      aria-label={isExpanded ? `Collapse ${parent.title}` : `Expand ${parent.title}`}
                                      className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-[10px] text-app-muted hover:bg-app-surface hover:text-app-text"
                                    >
                                      {isExpanded ? "▾" : "▸"}
                                    </button>
                                  ) : (
                                    <span className="inline-block w-4 shrink-0 text-center text-[10px] text-app-muted/50">·</span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      goto(parent.startPage);
                                      if (group.children.length > 0 && !isExpanded) toggleChapter(parent.id);
                                    }}
                                    className="min-w-0 flex-1 text-left"
                                    title={`${parent.title} (PDF pp. ${parent.startPage}–${parent.endPage})`}
                                  >
                                    <div className="truncate font-semibold">{parent.title}</div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-app-muted">
                                      <span>{rangeLabel}</span>
                                      {group.children.length > 0 && (
                                        <span className="rounded bg-app-surface px-1 text-[10px] text-app-muted">
                                          {group.children.length} sub
                                        </span>
                                      )}
                                      {sectionNotes > 0 && (
                                        <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                                      )}
                                    </div>
                                  </button>
                                  {spanPages >= 3 && pages.length > 0 && (
                                    <button
                                      type="button"
                                      disabled={!!outlineBusy}
                                      onClick={() => void handleAiEnrichChapter(parent)}
                                      title={`AI-enrich subchapters & subtopics inside "${parent.title}" (pp. ${parent.startPage}–${parent.endPage})`}
                                      className="shrink-0 rounded border border-transparent px-1.5 py-0.5 text-[10px] font-semibold text-app-muted opacity-80 transition hover:border-app-accent/40 hover:bg-app-accent-soft hover:text-app-accent group-hover:opacity-100 disabled:opacity-40"
                                    >
                                      AI
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => selectRange(parent.startPage, parent.endPage)}
                                    title={
                                      spanPages > 25
                                        ? `Select first 25 pages of "${parent.title}" (pp. ${parent.startPage}–${parent.startPage + 24}) for Create`
                                        : `Select all ${spanPages} page(s) of "${parent.title}" for Create`
                                    }
                                    className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted opacity-80 transition hover:border-app-accent hover:text-app-accent group-hover:opacity-100"
                                  >
                                    + {Math.min(spanPages, 25)}p
                                  </button>
                                </div>
                                {isExpanded && group.children.length > 0 && (
                                  <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-app-border/70 pl-1">
                                    {group.children.map(renderChildRow)}
                                  </ul>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setSubmitted(query);
                    }}
                  >
                    <label className="mb-1 block text-xs font-medium text-app-muted">Search chapters &amp; every page</label>
                    <div className="flex gap-2">
                      <input className={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder='e.g. avidin   or   "nephrotic"' />
                      <button className={btn.primary} type="submit">
                        Search
                      </button>
                    </div>
                    {submitted && (
                      <p className="mt-2 text-xs text-app-muted">
                        {outlineSearchHits.length > 0 && `${outlineSearchHits.length} topic(s) · `}
                        {hits.length} page(s) contain {terms.map((t) => `“${t}”`).join(" + ")}
                      </p>
                    )}

                    {/* Matching Chapters / Topics strip */}
                    {outlineSearchHits.length > 0 && (
                      <div className="mt-2 space-y-1 rounded-lg border border-app-border bg-app-bg/50 p-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-app-muted">
                          Matching chapters &amp; topics
                        </div>
                        <div className="space-y-1">
                          {outlineSearchHits.slice(0, 6).map((node) => {
                            const span = Math.min(25, node.endPage - node.startPage + 1);
                            return (
                              <div key={node.id} className="flex items-center gap-1.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() => goto(node.startPage)}
                                  className="min-w-0 flex-1 truncate text-left font-medium text-app-accent hover:underline"
                                >
                                  {node.title}{" "}
                                  <span className="font-normal text-app-muted">
                                    (p.{printedPage(node.startPage, offset)})
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => selectRange(node.startPage, node.endPage)}
                                  className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-medium text-app-muted hover:border-app-accent hover:text-app-accent"
                                >
                                  + {span}p
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {hits.length > 0 && (
                      <div className="mt-2 flex gap-2">
                        <button type="button" className={btn.ghost} onClick={() => setSelected((s) => [...new Set([...s, ...hits.map((h) => h.page)])].sort((a, b) => a - b))}>
                          Select all hits
                        </button>
                      </div>
                    )}
                    <ul className="thin-scroll mt-2 max-h-[42vh] space-y-1 overflow-y-auto">
                      {hits.map((h) => {
                        const sec = findSectionForPage(outline, h.page);
                        return (
                          <li key={h.page}>
                            <button
                              type="button"
                              onClick={() => goto(h.page)}
                              className={`w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-app-bg ${h.page === page ? "bg-app-accent-soft" : ""}`}
                            >
                              <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-app-muted">
                                <span>
                                  PDF p. {h.page}
                                  {offset ? ` · FA p. ${printedPage(h.page, offset)}` : ""}
                                </span>
                                <span className="font-normal">· {h.score} match(es)</span>
                                {selected.includes(h.page) && <span className="text-app-accent">✓ selected</span>}
                              </div>
                              {sec.breadcrumb && (
                                <div className="mb-0.5 truncate text-[11px] font-medium text-app-accent">
                                  {sec.breadcrumb}
                                </div>
                              )}
                              <div className="line-clamp-3 text-[13px] leading-snug">
                                {h.snippet.before}
                                <mark className="rounded bg-yellow-200 px-0.5">{h.snippet.match}</mark>
                                {h.snippet.after}
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </form>
                )}
              </div>

              <div className={`${card} p-4`}>
                <div className="mb-2 text-sm font-medium">Selected pages ({selected.length})</div>
                {selected.length === 0 ? (
                  <p className="text-xs text-app-muted">Click <strong>+ Select</strong> on any chapter/topic, tick “Select this page” in the viewer, or select search hits to send to Create.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {selected.map((p) => (
                        <span key={p} className="inline-flex items-center gap-1 rounded-full bg-app-accent-soft px-2 py-0.5 text-xs text-app-accent">
                          <button onClick={() => goto(p)}>p. {p}</button>
                          <button onClick={() => toggleSel(p)} aria-label={`Remove page ${p}`}>
                            ✕
                          </button>
                        </span>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-app-muted">PDF {formatPageList(selected)}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button className={btn.primary} onClick={() => sendToCreate(selected)}>
                        Generate from {selected.length} page(s) →
                      </button>
                      <button className={btn.secondary} onClick={() => sendToImport(selected)}>
                        Import Qs ({selected.length}) →
                      </button>
                      <button className={btn.ghost} onClick={() => setSelected([])}>
                        Clear
                      </button>
                    </div>
                  </>
                )}
              </div>

              <div className={`${card} p-4 text-sm`}>
                <div className="mb-1 font-medium">Printed page numbers</div>
                <p className="mb-2 text-xs text-app-muted">
                  First Aid&apos;s printed page numbers differ from PDF page numbers. Enter the number printed on the page you&apos;re viewing (PDF p. {page}) to align them.
                </p>
                <div className="flex gap-2">
                  <input className={input} inputMode="numeric" placeholder={`Printed number on PDF p. ${page}`} value={offsetDraft} onChange={(e) => setOffsetDraft(e.target.value)} />
                  <button
                    className={btn.secondary}
                    disabled={!/^\d+$/.test(offsetDraft)}
                    onClick={async () => {
                      await setPageOffset(doc.id, Number(offsetDraft) - page);
                      setOffsetDraft("");
                      await refresh();
                    }}
                  >
                    Set
                  </button>
                </div>
                {offset !== 0 && <p className="mt-1 text-xs text-app-muted">Current offset: {offset > 0 ? "+" : ""}{offset} (FA page = PDF page {offset > 0 ? "+" : "−"} {Math.abs(offset)})</p>}
              </div>
            </div>

            {/* Viewer */}
            <div ref={viewerRef} className="min-w-0 space-y-3">
              <div className={`${card} flex flex-wrap items-center gap-2 px-3 py-2 text-sm`}>
                <button
                  type="button"
                  className={`hidden lg:inline-flex ${btn.ghost}`}
                  onClick={() => setHideSidebar((v) => !v)}
                  title={hideSidebar ? "Show chapters & search sidebar" : "Hide sidebar for wider reading"}
                >
                  {hideSidebar ? "◧ Chapters" : "◧ Wide"}
                </button>
                <button className={btn.ghost} onClick={() => goto(page - 1)} disabled={page <= 1} aria-label="Previous page">
                  ◀
                </button>
                <span className="tabular-nums">
                  PDF p. <strong>{page}</strong> / {total}
                  {offset ? <span className="text-app-muted"> · FA p. {printedPage(page, offset)}</span> : null}
                </span>
                <button className={btn.ghost} onClick={() => goto(page + 1)} disabled={page >= total} aria-label="Next page">
                  ▶
                </button>
                <form
                  className="flex items-center gap-1 sm:ml-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = Number(jump);
                    if (n > 0) goto(jumpPrinted && offset ? n - offset : n);
                    setJump("");
                  }}
                >
                  <input className={`${inputBase} w-16 py-1 sm:w-20`} inputMode="numeric" placeholder="Go to" value={jump} onChange={(e) => setJump(e.target.value)} />
                  {offset !== 0 && (
                    <select className={`${inputBase} w-auto py-1`} value={jumpPrinted ? "fa" : "pdf"} onChange={(e) => setJumpPrinted(e.target.value === "fa")}>
                      <option value="fa">FA page</option>
                      <option value="pdf">PDF page</option>
                    </select>
                  )}
                </form>

                {/* Zoom Controls */}
                <div className="inline-flex items-center overflow-hidden rounded-lg border border-app-border bg-app-bg text-xs">
                  <button
                    type="button"
                    className="px-2 py-1 font-semibold text-app-muted hover:bg-app-surface hover:text-app-text disabled:opacity-40"
                    disabled={pdfZoom <= 0.25}
                    onClick={() => setPdfZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100))}
                    title="Zoom out (down to 25%)"
                    aria-label="Zoom out"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="border-x border-app-border px-2 py-1 font-medium tabular-nums text-app-text hover:bg-app-surface"
                    onClick={() => setPdfZoom(1)}
                    title="Reset zoom to 100%"
                  >
                    {Math.round(pdfZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    className="px-2 py-1 font-semibold text-app-muted hover:bg-app-surface hover:text-app-text disabled:opacity-40"
                    disabled={pdfZoom >= 2.5}
                    onClick={() => setPdfZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100))}
                    title="Zoom in (up to 250%)"
                    aria-label="Zoom in"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  className={btn.secondary}
                  onClick={() => setExpandedReader(true)}
                  title="Expand PDF into full-screen reader (Esc to exit, ← → to turn pages)"
                >
                  Expand
                </button>

                {/* Highlighter Color Bar */}
                <div className="inline-flex items-center gap-1 rounded-lg border border-app-border bg-app-bg px-2 py-1 text-xs" title="Select a color, then drag across any passage on the page to highlight">
                  <span className="text-[11px] font-medium text-app-muted">Highlight:</span>
                  {PDF_HIGHLIGHT_COLORS.map((c) => {
                    const active = highlightColor === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setHighlightColor((cur) => (cur === c.id ? null : c.id))}
                        className={`h-4 w-4 rounded-full border transition ${
                          active ? "scale-110 ring-2 ring-app-accent ring-offset-1" : "border-black/20 opacity-75 hover:opacity-100"
                        }`}
                        style={{ backgroundColor: c.swatch }}
                        title={`${c.label}${active ? " (active — click to turn off)" : ""}`}
                        aria-label={`Highlight ${c.label}`}
                        aria-pressed={active}
                      />
                    );
                  })}
                  {highlightColor && (
                    <button
                      type="button"
                      onClick={() => setHighlightColor(null)}
                      className="ml-0.5 text-[11px] text-app-muted hover:text-app-text"
                      title="Turn off highlighter"
                    >
                      Off
                    </button>
                  )}
                </div>

                <span className="flex-1" />
                <button
                  type="button"
                  className={studyDrawer === "notes" ? btn.primary : btn.secondary}
                  onClick={() => setStudyDrawer((cur) => (cur === "notes" ? null : "notes"))}
                >
                  Notes{currentPageNoteCount > 0 ? ` (${currentPageNoteCount})` : totalDocNotes > 0 ? ` · ${totalDocNotes}` : ""}
                </button>
                <button
                  type="button"
                  className={studyDrawer === "highlights" ? btn.primary : btn.secondary}
                  onClick={() => setStudyDrawer((cur) => (cur === "highlights" ? null : "highlights"))}
                >
                  Highlights{pageHighlights.length > 0 ? ` (${pageHighlights.length})` : docHighlights.length > 0 ? ` · ${docHighlights.length}` : ""}
                </button>
                <button
                  type="button"
                  className={studyDrawer === "tutor" ? btn.primary : btn.secondary}
                  onClick={() => setStudyDrawer((cur) => (cur === "tutor" ? null : "tutor"))}
                >
                  Socratic Tutor
                </button>
                <label className="flex items-center gap-1.5 text-xs sm:text-sm">
                  <input type="checkbox" checked={selected.includes(page)} onChange={() => toggleSel(page)} />
                  Select
                </label>
                <button type="button" className={btn.secondary} onClick={() => sendToCreate([page])}>
                  Generate Qs
                </button>
                {docHighlights.length > 0 && (
                  <button
                    type="button"
                    className={btn.secondary}
                    onClick={() => sendHighlightsToCreate("all")}
                    title="Build a question block strictly from your highlighted passages in this PDF"
                  >
                    Qs from Highlights ({docHighlights.length})
                  </button>
                )}
                {docId && (
                  <button
                    type="button"
                    className={btn.ghost}
                    onClick={() => router.push(`/media/?tab=crop&doc=${encodeURIComponent(docId)}&page=${page}`)}
                  >
                    Crop figure
                  </button>
                )}
                <button type="button" className={btn.ghost} onClick={() => setShowText((v) => !v)}>
                  {showText ? "Hide text" : "Show text"}
                  {pageRec && (pageRec.needsCheck || pageQualityOf(pageRec).quality !== "good") && <span className="ml-1 text-app-amber" title="This page's text needs attention">!</span>}
                </button>
              </div>

              {highlightColor && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-accent/30 bg-app-accent-soft/50 px-3 py-1.5 text-xs text-app-text">
                  <span>
                    <strong>Highlighter active ({PDF_HIGHLIGHT_COLORS.find((c) => c.id === highlightColor)?.label}):</strong> drag across any passage on the page to save a synced highlight.
                  </span>
                  <button type="button" className="font-medium text-app-accent hover:underline" onClick={() => setHighlightColor(null)}>
                    Done highlighting
                  </button>
                </div>
              )}

              {/* Active Chapter / Subchapter Breadcrumb Bar */}
              {activeSection.breadcrumb && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-app-border bg-app-surface px-3.5 py-2 text-xs">
                  <div className="min-w-0 flex-1 truncate font-medium text-app-text">
                    {activeSection.breadcrumb}
                  </div>
                  {(activeSection.subchapter ?? activeSection.chapter) && (() => {
                    const sec = (activeSection.subchapter ?? activeSection.chapter)!;
                    const span = Math.min(25, sec.endPage - sec.startPage + 1);
                    return (
                      <button
                        type="button"
                        onClick={() => selectRange(sec.startPage, sec.endPage)}
                        className="shrink-0 rounded-lg border border-app-border bg-app-bg px-2 py-0.5 text-[11px] font-medium text-app-accent hover:border-app-accent"
                      >
                        + Select section ({span}p)
                      </button>
                    );
                  })()}
                </div>
              )}

              {/* Integrated Page Notes, Highlights & Socratic Page Tutor Drawer */}
              {studyDrawer && !expandedReader && (
                <PdfStudyDrawer
                  doc={doc}
                  pdf={pdf}
                  page={page}
                  printedPageNum={printedPage(page, offset)}
                  chapterTitle={activeSection.breadcrumb}
                  pageText={pageText}
                  pageQualityPoor={!pageRec || pageRec.needsCheck === true || pageQualityOf(pageRec).quality !== "good"}
                  initialTab={studyDrawer}
                  selectedHighlightId={selectedHighlightId}
                  onSelectHighlightId={setSelectedHighlightId}
                  onGenerateFromHighlights={(c) => sendHighlightsToCreate(c)}
                  onJumpToPage={goto}
                  onClose={() => setStudyDrawer(null)}
                />
              )}

              {pdf ? (
                !expandedReader && (() => {
                  const renderW = Math.max(180, Math.min(2600, Math.round(viewerW * pdfZoom)));
                  return (
                    <div className="overflow-x-auto rounded-xl border border-app-border bg-white shadow-sm">
                      <div className={pdfZoom <= 1 ? "mx-auto w-fit" : "w-fit"}>
                        <PdfPageCanvas
                          key={`${docId}-${page}-${renderW}`}
                          pdf={pdf}
                          page={page}
                          width={renderW}
                          highlight={terms}
                          savedHighlights={pageHighlights}
                          activeHighlightColor={highlightColor}
                          selectedHighlightId={selectedHighlightId}
                          onCreateHighlight={(rect, txt) => void handleCreateHighlight(rect, txt)}
                          onSelectHighlight={(hl) => {
                            setSelectedHighlightId(hl.id);
                            setStudyDrawer("highlights");
                          }}
                          lazy={false}
                        />
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className={`${card} grid h-96 place-items-center text-sm text-app-muted`}>Opening PDF…</div>
              )}

              {/* Full-Viewport Expanded PDF Reader */}
              {expandedReader && pdf && (
                <div
                  className="fixed inset-0 z-50 flex flex-col bg-app-bg"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Expanded PDF reader: ${doc.name}`}
                >
                  <div className="flex flex-wrap items-center gap-2 border-b border-app-border bg-app-surface px-4 py-2.5 text-sm shadow-sm">
                    <button
                      type="button"
                      className={expandedNavOpen ? btn.primary : btn.secondary}
                      onClick={() => setExpandedNavOpen((v) => !v)}
                      aria-expanded={expandedNavOpen}
                      title="Browse chapters, subchapters & search inside this PDF (shortcut: C)"
                    >
                      Chapters{outline.length > 0 ? ` (${outline.length})` : ""}
                    </button>
                    <strong className="max-w-[180px] truncate sm:max-w-xs" title={doc.name}>
                      {doc.name}
                    </strong>
                    {activeSection.breadcrumb && (
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedNavTab("outline");
                          setExpandedNavOpen(true);
                        }}
                        className="hidden max-w-xs truncate rounded-md border border-app-border bg-app-bg px-2 py-0.5 text-xs text-app-muted transition hover:border-app-accent hover:text-app-text xl:inline"
                        title={`Current section: ${activeSection.breadcrumb} — click to browse chapters`}
                      >
                        {activeSection.breadcrumb}
                      </button>
                    )}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className={btn.ghost}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        disabled={page <= 1}
                        aria-label="Previous page"
                      >
                        ◀
                      </button>
                      <span className="tabular-nums text-xs sm:text-sm">
                        p. <strong>{page}</strong> / {total}
                        {offset ? <span className="text-app-muted"> (FA {printedPage(page, offset)})</span> : null}
                      </span>
                      <button
                        type="button"
                        className={btn.ghost}
                        onClick={() => setPage((p) => Math.min(total, p + 1))}
                        disabled={page >= total}
                        aria-label="Next page"
                      >
                        ▶
                      </button>
                    </div>
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const n = Number(jump);
                        if (n > 0) setPage(Math.max(1, Math.min(total, jumpPrinted && offset ? n - offset : n)));
                        setJump("");
                      }}
                    >
                      <input
                        className={`${inputBase} w-16 py-1 text-xs`}
                        inputMode="numeric"
                        placeholder="Go to"
                        value={jump}
                        onChange={(e) => setJump(e.target.value)}
                      />
                    </form>

                    {/* Expanded Fit Mode Toggle (Fit Page vs Fit Width) */}
                    <div className="inline-flex items-center overflow-hidden rounded-lg border border-app-border bg-app-bg text-xs" role="group" aria-label="Page fit mode">
                      <button
                        type="button"
                        className={`px-2.5 py-1 font-medium transition ${
                          expandedFitMode === "page"
                            ? "bg-app-accent text-white"
                            : "text-app-muted hover:bg-app-surface hover:text-app-text"
                        }`}
                        onClick={() => {
                          setExpandedFitMode("page");
                          setPdfZoom(1);
                        }}
                        aria-pressed={expandedFitMode === "page"}
                        title="Fit the entire page inside the screen height"
                      >
                        Fit Page
                      </button>
                      <button
                        type="button"
                        className={`border-l border-app-border px-2.5 py-1 font-medium transition ${
                          expandedFitMode === "width"
                            ? "bg-app-accent text-white"
                            : "text-app-muted hover:bg-app-surface hover:text-app-text"
                        }`}
                        onClick={() => {
                          setExpandedFitMode("width");
                          setPdfZoom(1);
                        }}
                        aria-pressed={expandedFitMode === "width"}
                        title="Fill the full screen width"
                      >
                        Fit Width
                      </button>
                    </div>

                    {/* Expanded Zoom Controls (25% - 250%) */}
                    <div className="inline-flex items-center overflow-hidden rounded-lg border border-app-border bg-app-bg text-xs">
                      <button
                        type="button"
                        className="px-2 py-1 font-semibold text-app-muted hover:bg-app-surface hover:text-app-text disabled:opacity-40"
                        disabled={pdfZoom <= 0.25}
                        onClick={() => setPdfZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100))}
                        title="Zoom out (down to 25%)"
                        aria-label="Zoom out"
                      >
                        −
                      </button>
                      <button
                        type="button"
                        className="border-x border-app-border px-2 py-1 font-medium tabular-nums text-app-text hover:bg-app-surface"
                        onClick={() => setPdfZoom(1)}
                        title={`Reset zoom to 100% (${expandedFitMode === "page" ? "Fit Page" : "Fit Width"})`}
                      >
                        {Math.round(pdfZoom * 100)}%
                      </button>
                      <button
                        type="button"
                        className="px-2 py-1 font-semibold text-app-muted hover:bg-app-surface hover:text-app-text disabled:opacity-40"
                        disabled={pdfZoom >= 2.5}
                        onClick={() => setPdfZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100))}
                        title="Zoom in (up to 250%)"
                        aria-label="Zoom in"
                      >
                        +
                      </button>
                    </div>

                    {/* Expanded Highlighter Swatches */}
                    <div className="inline-flex items-center gap-1 rounded-lg border border-app-border bg-app-bg px-2 py-1 text-xs">
                      {PDF_HIGHLIGHT_COLORS.map((c) => {
                        const active = highlightColor === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setHighlightColor((cur) => (cur === c.id ? null : c.id))}
                            className={`h-4 w-4 rounded-full border transition ${
                              active ? "scale-110 ring-2 ring-app-accent ring-offset-1" : "border-black/20 opacity-75 hover:opacity-100"
                            }`}
                            style={{ backgroundColor: c.swatch }}
                            title={`Highlight ${c.label}`}
                            aria-label={`Highlight ${c.label}`}
                          />
                        );
                      })}
                    </div>

                    <span className="flex-1" />

                    <button
                      type="button"
                      className={studyDrawer === "notes" ? btn.primary : btn.secondary}
                      onClick={() => setStudyDrawer((cur) => (cur === "notes" ? null : "notes"))}
                    >
                      Notes{currentPageNoteCount > 0 ? ` (${currentPageNoteCount})` : ""}
                    </button>
                    <button
                      type="button"
                      className={studyDrawer === "highlights" ? btn.primary : btn.secondary}
                      onClick={() => setStudyDrawer((cur) => (cur === "highlights" ? null : "highlights"))}
                    >
                      Highlights{pageHighlights.length > 0 ? ` (${pageHighlights.length})` : ""}
                    </button>
                    <button
                      type="button"
                      className={studyDrawer === "tutor" ? btn.primary : btn.secondary}
                      onClick={() => setStudyDrawer((cur) => (cur === "tutor" ? null : "tutor"))}
                    >
                      Tutor
                    </button>
                    <label className="hidden items-center gap-1.5 text-xs sm:flex">
                      <input type="checkbox" checked={selected.includes(page)} onChange={() => toggleSel(page)} />
                      Select
                    </label>
                    <button
                      type="button"
                      className={btn.primary}
                      onClick={() => setExpandedReader(false)}
                      title="Exit expanded reader (Esc)"
                    >
                      ✕ Exit
                    </button>
                  </div>

                  <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
                    {/* In-Reader Chapters / Subchapters & Search Drawer */}
                    {expandedNavOpen && (
                      <>
                        <div
                          className="absolute inset-0 z-10 bg-black/45 lg:hidden"
                          onClick={() => setExpandedNavOpen(false)}
                          aria-hidden="true"
                        />
                        <aside
                          aria-label="Expanded reader chapters and search"
                          className="absolute inset-y-0 left-0 z-20 flex h-full min-h-0 w-[min(320px,88vw)] shrink-0 flex-col overflow-hidden border-r border-app-border bg-app-surface p-3 shadow-xl lg:static lg:z-auto lg:w-[320px] lg:shadow-none"
                        >
                          <div className="mb-2.5 flex shrink-0 items-center gap-1.5">
                            <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-app-bg p-1 text-xs font-semibold">
                              <button
                                type="button"
                                onClick={() => setExpandedNavTab("outline")}
                                className={`rounded-md px-2 py-1 transition ${
                                  expandedNavTab === "outline" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
                                }`}
                              >
                                Chapters ({outline.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedNavTab("search")}
                                className={`rounded-md px-2 py-1 transition ${
                                  expandedNavTab === "search" ? "bg-app-surface text-app-text shadow-sm" : "text-app-muted hover:text-app-text"
                                }`}
                              >
                                Search{submitted ? ` (${hits.length})` : ""}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setExpandedNavOpen(false)}
                              className="rounded-lg px-2 py-1 text-xs text-app-muted hover:bg-app-bg hover:text-app-text"
                              aria-label="Close chapters panel"
                              title="Close chapters panel"
                            >
                              ✕
                            </button>
                          </div>

                          {expandedNavTab === "outline" ? (
                            <div className="flex min-h-0 flex-1 flex-col gap-2">
                              <input
                                className={`${input} py-1.5 text-xs`}
                                value={outlineFilter}
                                onChange={(e) => setOutlineFilter(e.target.value)}
                                placeholder="Filter chapters, subchapters & topics…"
                              />
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <button
                                  type="button"
                                  disabled={!!outlineBusy || !pages.length}
                                  onClick={() => void handleAiFixBookOutline()}
                                  className="inline-flex items-center gap-1 rounded-lg border border-app-accent/40 bg-app-accent-soft px-2 py-1 font-semibold text-app-accent transition hover:bg-app-accent hover:text-white disabled:opacity-50"
                                >
                                  AI Fix Index
                                </button>
                                {!outlineFilter.trim() && chapterGroups.some((g) => g.children.length > 0) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const expandableIds = chapterGroups
                                        .filter((g) => g.parent && g.children.length > 0)
                                        .map((g) => g.parent!.id);
                                      const allExpanded = expandableIds.every((id) => expandedChapters.has(id));
                                      setExpandedChapters(allExpanded ? new Set() : new Set(expandableIds));
                                    }}
                                    className="ml-auto text-app-muted hover:text-app-text"
                                  >
                                    {chapterGroups.filter((g) => g.parent && g.children.length > 0).every((g) => expandedChapters.has(g.parent!.id))
                                      ? "Collapse all"
                                      : "Expand all"}
                                  </button>
                                )}
                              </div>

                              {outlineBusy && (
                                <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/60 px-2.5 py-1.5 text-xs text-app-accent animate-pulse">
                                  {outlineBusy}
                                </div>
                              )}
                              {outlineErr && (
                                <div className="flex items-start justify-between gap-2 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-xs text-app-bad">
                                  <span>{outlineErr}</span>
                                  <button type="button" onClick={() => setOutlineErr(null)} aria-label="Dismiss error">
                                    ✕
                                  </button>
                                </div>
                              )}
                              {aiSuggestion && (() => {
                                const diff = summarizeOutlineDiff(outline, aiSuggestion.nodes);
                                return (
                                  <div className="space-y-1.5 rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-2.5 text-xs">
                                    <div className="font-semibold text-app-accent">AI Fix Ready ({diff.afterCount} items)</div>
                                    <p className="text-[11px] text-app-text">{aiSuggestion.summary}</p>
                                    <div className="flex gap-1.5">
                                      <button type="button" className={`${btn.primary} flex-1 py-1 text-xs`} onClick={() => void handleApplyAiSuggestion()}>
                                        Apply
                                      </button>
                                      <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setAiSuggestion(null)}>
                                        Discard
                                      </button>
                                    </div>
                                  </div>
                                );
                              })()}

                              {outline.length === 0 ? (
                                <p className="py-4 text-center text-xs text-app-muted">
                                  No chapters indexed yet. Click <strong>AI Fix Index</strong> or use the Search tab.
                                </p>
                              ) : outlineFilter.trim() ? (
                                filteredOutline.length === 0 ? (
                                  <p className="py-4 text-center text-xs text-app-muted">No chapters match “{outlineFilter}”.</p>
                                ) : (
                                  <ul className="thin-scroll min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
                                    {filteredOutline.map((node) => {
                                      const isActive =
                                        activeSection.topic?.id === node.id ||
                                        activeSection.subchapter?.id === node.id ||
                                        activeSection.chapter?.id === node.id;
                                      const startP = printedPage(node.startPage, offset);
                                      const endP = printedPage(node.endPage, offset);
                                      const rangeLabel = node.startPage === node.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
                                      return (
                                        <li
                                          key={node.id}
                                          className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition ${
                                            isActive ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"
                                          }`}
                                        >
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setPage(Math.max(1, Math.min(total, node.startPage)));
                                              if (window.innerWidth < 1024) setExpandedNavOpen(false);
                                            }}
                                            className="min-w-0 flex-1 text-left"
                                          >
                                            <div className={`truncate ${node.level === 1 ? "font-semibold" : node.level === 2 ? "font-medium" : ""}`}>
                                              {node.title}
                                            </div>
                                            <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                                              <span>{rangeLabel}</span>
                                              <span className="uppercase opacity-70">{node.level === 1 ? "ch" : node.level === 2 ? "sub" : "topic"}</span>
                                            </div>
                                          </button>
                                        </li>
                                      );
                                    })}
                                  </ul>
                                )
                              ) : (
                                <>
                                  <div className="text-[11px] text-app-muted">
                                    {chapterGroups.filter((g) => g.parent).length || outline.length} chapters · {outline.length} sections
                                    {outline.some((n) => n.source === "ai") ? " · AI-fixed" : outline.some((n) => n.source === "inferred") ? " · hybrid" : " · TOC"}
                                  </div>
                                  <ul className="thin-scroll min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
                                    {chapterGroups.map((group, gIdx) => {
                                      const parent = group.parent;
                                      const isExpanded = parent ? expandedChapters.has(parent.id) : true;
                                      const jumpInExpanded = (targetPage: number) => {
                                        setPage(Math.max(1, Math.min(total, targetPage)));
                                        if (window.innerWidth < 1024) setExpandedNavOpen(false);
                                      };
                                      const renderExpChild = (child: PdfOutlineNode) => {
                                        const isActiveChild =
                                          activeSection.topic?.id === child.id ||
                                          (!activeSection.topic && activeSection.subchapter?.id === child.id);
                                        const startP = printedPage(child.startPage, offset);
                                        const endP = printedPage(child.endPage, offset);
                                        const label = child.startPage === child.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
                                        const sectionNotes = countNotesInRange(child.startPage, child.endPage);
                                        return (
                                          <li
                                            key={child.id}
                                            className={`flex items-center gap-1 rounded-lg py-1 pr-1.5 text-xs transition ${
                                              child.level === 3 ? "pl-6" : "pl-3"
                                            } ${isActiveChild ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"}`}
                                          >
                                            <button
                                              type="button"
                                              onClick={() => jumpInExpanded(child.startPage)}
                                              className="min-w-0 flex-1 text-left"
                                              title={`${child.title} (PDF pp. ${child.startPage}–${child.endPage})`}
                                            >
                                              <div className={`truncate ${child.level === 2 ? "font-medium text-app-text" : "text-app-muted"}`}>
                                                {child.level === 3 ? "• " : ""}{child.title}
                                              </div>
                                              <div className="flex items-center gap-1.5 text-[10px] text-app-muted">
                                                <span>{label}</span>
                                                {sectionNotes > 0 && (
                                                  <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                                                )}
                                              </div>
                                            </button>
                                          </li>
                                        );
                                      };

                                      if (!parent) {
                                        return (
                                          <li key={`exp_orphan_${gIdx}`}>
                                            <ul className="space-y-0.5">{group.children.map(renderExpChild)}</ul>
                                          </li>
                                        );
                                      }

                                      const isActiveChapter = activeSection.chapter?.id === parent.id;
                                      const startP = printedPage(parent.startPage, offset);
                                      const endP = printedPage(parent.endPage, offset);
                                      const rangeLabel = parent.startPage === parent.endPage ? `p.${startP}` : `pp.${startP}–${endP}`;
                                      const sectionNotes = countNotesInRange(parent.startPage, parent.endPage);

                                      return (
                                        <li key={parent.id} className="rounded-lg">
                                          <div
                                            className={`flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs transition ${
                                              isActiveChapter && !activeSection.subchapter && !activeSection.topic
                                                ? "bg-app-accent-soft text-app-accent"
                                                : isActiveChapter
                                                  ? "bg-app-bg/80 text-app-text"
                                                  : "hover:bg-app-bg"
                                            }`}
                                          >
                                            {group.children.length > 0 ? (
                                              <button
                                                type="button"
                                                onClick={() => toggleChapter(parent.id)}
                                                aria-label={isExpanded ? `Collapse ${parent.title}` : `Expand ${parent.title}`}
                                                className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-[10px] text-app-muted hover:bg-app-surface hover:text-app-text"
                                              >
                                                {isExpanded ? "▾" : "▸"}
                                              </button>
                                            ) : (
                                              <span className="inline-block w-4 shrink-0 text-center text-[10px] text-app-muted/50">·</span>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => {
                                                jumpInExpanded(parent.startPage);
                                                if (group.children.length > 0 && !isExpanded) toggleChapter(parent.id);
                                              }}
                                              className="min-w-0 flex-1 text-left"
                                              title={`${parent.title} (PDF pp. ${parent.startPage}–${parent.endPage})`}
                                            >
                                              <div className="truncate font-semibold">{parent.title}</div>
                                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-app-muted">
                                                <span>{rangeLabel}</span>
                                                {group.children.length > 0 && (
                                                  <span className="rounded bg-app-surface px-1 text-[10px] text-app-muted">
                                                    {group.children.length} sub
                                                  </span>
                                                )}
                                                {sectionNotes > 0 && (
                                                  <span className="rounded bg-app-bg px-1 font-medium text-app-text">{sectionNotes}</span>
                                                )}
                                              </div>
                                            </button>
                                          </div>
                                          {isExpanded && group.children.length > 0 && (
                                            <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-app-border/70 pl-1">
                                              {group.children.map(renderExpChild)}
                                            </ul>
                                          )}
                                        </li>
                                      );
                                    })}
                                  </ul>
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="flex min-h-0 flex-1 flex-col gap-2">
                              <form
                                className="flex gap-1.5"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  setSubmitted(query);
                                }}
                              >
                                <input
                                  className={`${input} py-1.5 text-xs`}
                                  value={query}
                                  onChange={(e) => setQuery(e.target.value)}
                                  placeholder="Search topic, drug, gene…"
                                />
                                <button type="submit" className={`${btn.primary} py-1.5 text-xs`}>
                                  Go
                                </button>
                              </form>
                              <div className="thin-scroll min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
                                {submitted && outlineSearchHits.length > 0 && (
                                  <div>
                                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-app-muted">
                                      Matching chapters ({outlineSearchHits.length})
                                    </div>
                                    <ul className="space-y-1">
                                      {outlineSearchHits.slice(0, 12).map((n) => (
                                        <li key={n.id}>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setPage(Math.max(1, Math.min(total, n.startPage)));
                                              if (window.innerWidth < 1024) setExpandedNavOpen(false);
                                            }}
                                            className="w-full rounded-lg border border-app-border bg-app-bg px-2 py-1 text-left text-xs hover:border-app-accent"
                                          >
                                            <div className="truncate font-medium text-app-text">{n.title}</div>
                                            <div className="text-[10px] text-app-muted">
                                              p. {printedPage(n.startPage, offset)}
                                              {n.endPage > n.startPage ? `–${printedPage(n.endPage, offset)}` : ""}
                                            </div>
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                {submitted ? (
                                  hits.length === 0 ? (
                                    <p className="py-3 text-center text-xs text-app-muted">No page matches for “{submitted}”.</p>
                                  ) : (
                                    <ul className="space-y-1">
                                      {hits.slice(0, 80).map((h) => (
                                        <li key={h.page}>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setPage(Math.max(1, Math.min(total, h.page)));
                                              if (window.innerWidth < 1024) setExpandedNavOpen(false);
                                            }}
                                            className={`w-full rounded-lg px-2 py-1.5 text-left text-xs transition ${
                                              h.page === page ? "bg-app-accent-soft text-app-accent" : "hover:bg-app-bg"
                                            }`}
                                          >
                                            <div className="font-semibold">
                                              PDF p. {h.page}
                                              {offset ? ` (FA ${printedPage(h.page, offset)})` : ""} · {h.score} match{h.score === 1 ? "" : "es"}
                                            </div>
                                            <div className="line-clamp-2 text-[11px] text-app-muted">
                                              {h.snippet.before}
                                              <mark className="rounded bg-amber-200/70 px-0.5 text-app-text dark:bg-amber-500/30">{h.snippet.match}</mark>
                                              {h.snippet.after}
                                            </div>
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  )
                                ) : (
                                  <p className="py-4 text-center text-xs text-app-muted">
                                    Search all indexed pages without leaving full-screen mode.
                                  </p>
                                )}
                              </div>
                            </div>
                          )}
                        </aside>
                      </>
                    )}

                    <div className="min-h-0 min-w-0 flex-1 overflow-auto bg-neutral-100/70 p-3 dark:bg-neutral-900/60 sm:p-5">
                      {(() => {
                        const baseW =
                          expandedFitMode === "page"
                            ? Math.max(220, Math.min(expandedW, Math.floor((expandedH - 24) * pageAspect)))
                            : expandedW;
                        const fullW = Math.max(180, Math.min(2600, Math.round(baseW * pdfZoom)));
                        return (
                          <div className="mx-auto w-fit overflow-hidden rounded-xl border border-app-border bg-white shadow-lg">
                            <PdfPageCanvas
                              key={`exp-${docId}-${page}-${fullW}`}
                              pdf={pdf}
                              page={page}
                              width={fullW}
                              highlight={terms}
                              savedHighlights={pageHighlights}
                              activeHighlightColor={highlightColor}
                              selectedHighlightId={selectedHighlightId}
                              onCreateHighlight={(rect, txt) => void handleCreateHighlight(rect, txt)}
                              onSelectHighlight={(hl) => {
                                setSelectedHighlightId(hl.id);
                                setStudyDrawer("highlights");
                              }}
                              lazy={false}
                            />
                          </div>
                        );
                      })()}
                    </div>
                    {studyDrawer && (
                      <div className="min-h-0 max-h-[45vh] overflow-y-auto border-t border-app-border bg-app-surface p-3 lg:h-full lg:max-h-none lg:w-[420px] lg:shrink-0 lg:border-l lg:border-t-0">
                        <PdfStudyDrawer
                          doc={doc}
                          pdf={pdf}
                          page={page}
                          printedPageNum={printedPage(page, offset)}
                          chapterTitle={activeSection.breadcrumb}
                          pageText={pageText}
                          pageQualityPoor={!pageRec || pageRec.needsCheck === true || pageQualityOf(pageRec).quality !== "good"}
                          initialTab={studyDrawer}
                          selectedHighlightId={selectedHighlightId}
                          onSelectHighlightId={setSelectedHighlightId}
                          onGenerateFromHighlights={(c) => sendHighlightsToCreate(c)}
                          onJumpToPage={(p) => setPage(Math.max(1, Math.min(total, p)))}
                          onClose={() => setStudyDrawer(null)}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
              {showText && (() => {
                const q = pageRec ? pageQualityOf(pageRec) : { quality: "poor" as const, issues: ["Not indexed yet."] };
                const sourceLabel =
                  pageRec?.textSource === "ai"
                    ? `AI re-read${pageRec.aiConfidence != null ? ` · ${Math.round(pageRec.aiConfidence * 100)}% sure` : ""}`
                    : pageRec?.textSource === "user"
                      ? "Edited by you"
                      : "Extracted";
                return (
                  <div className={`${card} space-y-2 p-4`}>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded bg-app-bg px-1.5 py-0.5 font-semibold text-app-muted">{sourceLabel}</span>
                      {pageRec?.needsCheck ? (
                        <span className="rounded bg-app-amber-soft px-1.5 py-0.5 font-semibold text-app-amber">⚠ Needs your check</span>
                      ) : q.quality !== "good" ? (
                        <span className="rounded bg-app-amber-soft px-1.5 py-0.5 font-semibold text-app-amber" title={q.issues.join(" ")}>
                          {q.quality === "poor" ? "Poor text" : "Text may be jumbled"}
                        </span>
                      ) : (
                        <span className="rounded bg-app-good-soft px-1.5 py-0.5 font-semibold text-app-good">Text looks fine</span>
                      )}
                      <span className="flex-1" />
                      {pageBusy && <span className="text-app-accent">{pageBusy}</span>}
                      {pageRec?.needsCheck && editingText === null && (
                        <button
                          type="button"
                          className={btn.secondary}
                          onClick={async () => docId && upsertPage(await confirmPageText(docId, page))}
                        >
                          Looks right
                        </button>
                      )}
                      {canReadPagesWithAi() && editingText === null && (
                        <button
                          type="button"
                          className={btn.ghost}
                          disabled={!!pageBusy}
                          onClick={async () => {
                            if (!docId) return;
                            setPageBusy("Reading page with AI…");
                            try {
                              upsertPage(await readPageWithAi(docId, page));
                            } catch (e) {
                              setPageBusy((e as Error).message);
                              return;
                            }
                            setPageBusy(null);
                          }}
                        >
                          {pageRec?.textSource === "ai" ? "Re-read again" : "Re-read with AI"}
                        </button>
                      )}
                      {editingText === null ? (
                        <button type="button" className={btn.ghost} onClick={() => setEditingText(pageText)}>
                          Edit text
                        </button>
                      ) : (
                        <>
                          <button type="button" className={btn.ghost} onClick={() => setEditingText(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className={btn.primary}
                            onClick={async () => {
                              if (!docId || editingText === null) return;
                              upsertPage(await savePageTextEdit(docId, page, editingText));
                              setEditingText(null);
                            }}
                          >
                            Save text
                          </button>
                        </>
                      )}
                      {pageRec?.originalText != null && pageRec.textSource !== "extracted" && editingText === null && (
                        <button type="button" className={btn.ghost} onClick={async () => docId && upsertPage(await restoreOriginalPageText(docId, page))}>
                          Restore original
                        </button>
                      )}
                    </div>
                    {pageRec?.aiNotes && <p className="text-xs text-app-amber">AI wasn&apos;t sure about: {pageRec.aiNotes}</p>}
                    {pageRec?.textSource !== "ai" && pageRec?.textSource !== "user" && q.issues.length > 0 && <p className="text-xs text-app-muted">{q.issues.join(" ")}</p>}
                    {editingText !== null ? (
                      <textarea className={`${input} h-96 font-mono text-[12px]`} value={editingText} onChange={(e) => setEditingText(e.target.value)} aria-label="Page text" />
                    ) : (
                      <pre className="thin-scroll max-h-96 overflow-auto whitespace-pre-wrap font-sans text-[13px] leading-relaxed">
                        {pageText || "No extractable text on this page (scanned image or all figures). Re-read it with AI, or use Vision mode when generating."}
                      </pre>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </>
      )}

      <Modal open={!!confirmDel} onClose={() => setConfirmDel(null)} title="Remove PDF?" width="max-w-md">
        <p className="text-sm">“{confirmDel?.name}” and its search index will be removed from this browser. Questions already generated from it stay in your library.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className={btn.secondary} onClick={() => setConfirmDel(null)}>
            Cancel
          </button>
          <button
            className={btn.danger}
            onClick={async () => {
              if (!confirmDel) return;
              closePdf(confirmDel.id);
              await deletePdfDoc(confirmDel.id);
              setConfirmDel(null);
              const d = await refresh();
              setDocId(d[0]?.id ?? null);
            }}
          >
            Remove
          </button>
        </div>
      </Modal>
    </div>
  );
}
