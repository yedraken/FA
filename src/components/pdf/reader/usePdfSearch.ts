/** Full-text search over the indexed pages (and the outline): the box's text, the submitted query and its hits. */
import { useMemo, useState } from "react";
import { parseQuery, searchPageTexts, type SearchHit } from "@/lib/pdf/pdfLibrary";
import { searchPdfOutline } from "@/lib/pdf/pdfOutline";
import type { PdfOutlineNode, PdfPageText } from "@/lib/types";

export function usePdfSearch({ pages, outline }: { pages: PdfPageText[]; outline: PdfOutlineNode[] }) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const hits: SearchHit[] = useMemo(() => (submitted ? searchPageTexts(pages, submitted) : []), [pages, submitted]);
  const outlineSearchHits = useMemo(
    () => (submitted ? searchPdfOutline(outline, submitted) : []),
    [outline, submitted],
  );
  const terms = useMemo(() => parseQuery(submitted), [submitted]);
  return { query, setQuery, submitted, setSubmitted, terms, hits, outlineSearchHits };
}

export type PdfSearch = ReturnType<typeof usePdfSearch>;
