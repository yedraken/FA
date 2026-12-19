/**
 * Full-text search over the indexed pages (and the outline): the box's text, the submitted query and its hits.
 * Pages inside chapters/sections whose title matches the query rank higher.
 */
import { useMemo, useState } from "react";
import { parseQuery, searchPageTexts, type SearchHit } from "@/lib/pdf/pdfLibrary";
import { searchPdfOutline } from "@/lib/pdf/pdfOutline";
import type { PdfOutlineNode, PdfPageText } from "@/lib/types";

export function usePdfSearch({ pages, outline }: { pages: PdfPageText[]; outline: PdfOutlineNode[] }) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const outlineSearchHits = useMemo(
    () => (submitted ? searchPdfOutline(outline, submitted) : []),
    [outline, submitted],
  );
  const hits: SearchHit[] = useMemo(() => {
    if (!submitted) return [];
    const boostPages = new Set<number>();
    for (const n of outlineSearchHits.slice(0, 6)) for (let p = n.startPage; p <= n.endPage && p - n.startPage < 80; p++) boostPages.add(p);
    return searchPageTexts(pages, submitted, 200, { boostPages });
  }, [pages, submitted, outlineSearchHits]);
  const terms = useMemo(() => parseQuery(submitted), [submitted]);
  return { query, setQuery, submitted, setSubmitted, terms, hits, outlineSearchHits };
}

export type PdfSearch = ReturnType<typeof usePdfSearch>;
