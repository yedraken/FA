/**
 * The book's chapters and subtopics: the outline shown in the sidebar and reader, the chapter that contains the
 * current page (auto-expanded), filtering, local rebuild, and AI suggestions (whole book or one chapter) that you
 * review before applying.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { openSettings } from "@/components/AppShell";
import { suggestChapterOutlineEnrich, suggestPdfOutlineFix, type AiOutlineSuggestion } from "@/lib/ai/service";
import { getPdfDoc } from "@/lib/pdf/pdfLibrary";
import { findSectionForPage, groupOutlineByChapter, rebuildLocalPdfOutline, savePdfOutline, searchPdfOutline, type OutlineChapterGroup } from "@/lib/pdf/pdfOutline";
import type { PdfDoc, PdfOutlineNode, PdfPageText } from "@/lib/types";

export function usePdfOutline({
  docId,
  doc,
  pdf,
  pages,
  page,
  aiKeyed,
  refresh,
}: {
  docId: string | null;
  doc: Omit<PdfDoc, "blob"> | null;
  pdf: PDFDocumentProxy | null;
  pages: PdfPageText[];
  page: number;
  aiKeyed: boolean;
  /** Reload the library (the outline is saved on the document). */
  refresh: () => Promise<unknown>;
}) {
  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [expandedChapters, setExpandedChapters] = useState<Set<string>>(new Set());
  const [outlineBusy, setOutlineBusy] = useState<string | null>(null);
  const [outlineErr, setOutlineErr] = useState<string | null>(null);
  const [aiSuggestion, setAiSuggestion] = useState<(AiOutlineSuggestion & { scopeLabel: string }) | null>(null);
  const [outlineFilter, setOutlineFilter] = useState("");
  const filteredOutline = useMemo(
    () => (outlineFilter.trim() ? searchPdfOutline(outline, outlineFilter) : outline),
    [outline, outlineFilter],
  );
  const chapterGroups = useMemo<OutlineChapterGroup[]>(() => groupOutlineByChapter(outline), [outline]);
  const activeSection = useMemo(() => findSectionForPage(outline, page), [outline, page]);

  /** Clear everything when another document is opened. */
  const resetOutline = useCallback(() => {
    setOutline([]);
    setExpandedChapters(new Set());
    setAiSuggestion(null);
    setOutlineErr(null);
  }, []);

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

  return {
    outline,
    setOutline,
    resetOutline,
    expandedChapters,
    setExpandedChapters,
    toggleChapter,
    outlineBusy,
    outlineErr,
    setOutlineErr,
    aiSuggestion,
    setAiSuggestion,
    outlineFilter,
    setOutlineFilter,
    filteredOutline,
    chapterGroups,
    activeSection,
    handleRebuildLocalOutline,
    handleAiFixBookOutline,
    handleAiEnrichChapter,
    handleApplyAiSuggestion,
  };
}

export type PdfOutline = ReturnType<typeof usePdfOutline>;
