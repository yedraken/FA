/**
 * Your notes and highlights on the open PDF: note counts per page (kept fresh when notes change anywhere), the
 * highlights on the current page, the active highlighter colour, and sending highlights to Create.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { NOTES_CHANGED_EVENT, notesForPdfDoc } from "@/lib/notes";
import { PDF_HIGHLIGHTS_CHANGED_EVENT, createPdfHighlight, listHighlightsForDoc } from "@/lib/pdf/pdfHighlights";
import { printedPage } from "@/lib/pdf/pdfLibrary";
import type { PdfDoc, PdfHighlight, PdfHighlightColor, PdfHighlightRect } from "@/lib/types";

export function usePdfMarks({ doc, docId, page, offset }: { doc: Omit<PdfDoc, "blob"> | null; docId: string | null; page: number; offset: number }) {
  const router = useRouter();
  const [docNoteCounts, setDocNoteCounts] = useState<Map<number, number>>(new Map());
  const [docHighlights, setDocHighlights] = useState<PdfHighlight[]>([]);
  const [highlightColor, setHighlightColor] = useState<PdfHighlightColor | null>(null);
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(null);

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

  const totalDocNotes = useMemo(() => {
    let sum = 0;
    for (const v of docNoteCounts.values()) sum += v;
    return sum;
  }, [docNoteCounts]);
  const currentPageNoteCount = docNoteCounts.get(page) ?? 0;

  const countNotesInRange = (startPage: number, endPage: number) => {
    let n = 0;
    for (const [pg, count] of docNoteCounts.entries()) {
      if (pg >= startPage && pg <= endPage) n += count;
    }
    return n;
  };

  const pageHighlights = useMemo(
    () => docHighlights.filter((h) => h.page === page),
    [docHighlights, page],
  );

  const handleCreateHighlight = useCallback(
    /** rects: one box, or one per line of selected text. color: an explicit colour, else the active highlighter. onPage: defaults to the current page. */
    async (rects: PdfHighlightRect[], extractedText: string, color?: PdfHighlightColor, onPage?: number) => {
      const useColor = color ?? highlightColor;
      if (!doc || !useColor || !rects.length) return;
      // Continuous scroll shows several pages: highlight the one the text is on
      const target = onPage ?? page;
      const created = await createPdfHighlight({
        doc: { id: doc.id, name: doc.name, fingerprint: doc.fingerprint },
        page: target,
        printedPage: printedPage(target, offset),
        color: useColor,
        text: extractedText,
        rects,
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

  return {
    docNoteCounts,
    totalDocNotes,
    currentPageNoteCount,
    countNotesInRange,
    docHighlights,
    pageHighlights,
    highlightColor,
    setHighlightColor,
    selectedHighlightId,
    setSelectedHighlightId,
    handleCreateHighlight,
    sendHighlightsToCreate,
  };
}

export type PdfMarks = ReturnType<typeof usePdfMarks>;
