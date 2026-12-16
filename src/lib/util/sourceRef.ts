import type { ExtractedFact, SourceRef } from "../types";

export function formatSourceRefLabel(ref?: SourceRef): string {
  if (!ref) return "";
  if (ref.docName && ref.printedPage != null)
    return `${ref.docName} · p. ${ref.printedPage}`;
  if (ref.docName && ref.pdfPage != null)
    return `${ref.docName} · PDF p. ${ref.pdfPage}`;
  if (ref.label) return ref.label;
  if (ref.pdfPage != null) return `PDF p. ${ref.pdfPage}`;
  return "";
}

export function sourceRefPdfHref(
  ref?: SourceRef,
  searchHint?: string,
): string | null {
  if (!ref?.docId) return null;
  const page = ref.pdfPage ?? 1;
  const q = searchHint?.trim();
  return `/pdf/?doc=${encodeURIComponent(ref.docId)}&page=${page}${q ? `&q=${encodeURIComponent(q.slice(0, 80))}` : ""}`;
}

export function extractBestExcerpt(
  text: string,
  hint: string,
  maxLen = 320,
): string | undefined {
  const cleaned = text.replace(/\[PDF page \d+\]/gi, "").trim();
  if (!cleaned) return undefined;

  const tokens = Array.from(
    new Set(
      hint
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4),
    ),
  );

  const chunks = cleaned
    .split(/\n\s*\n|(?<=[.?!])\s+(?=[A-Z0-9])/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 20);

  let best = chunks[0] ?? cleaned.replace(/\s+/g, " ").trim();
  if (tokens.length && chunks.length) {
    let bestScore = -1;
    for (const seg of chunks) {
      const low = seg.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (low.includes(tok)) score++;
      }
      if (score > bestScore) {
        bestScore = score;
        best = seg;
      }
    }
  }

  if (best.length <= maxLen) return best;
  const cut = best.lastIndexOf(" ", maxLen - 1);
  return `${best.slice(0, cut > 80 ? cut : maxLen - 1).trimEnd()}…`;
}

export interface PdfEnrichContext {
  docId: string;
  docName: string;
  pages: number[];
  pageCount: number;
  pageOffset: number;
  pageTextMap: Map<number, string>;
}

export function enrichExtractedFacts(
  facts: ExtractedFact[],
  ctx: {
    pdf?: PdfEnrichContext;
    sourceId?: string;
    label?: string;
    rawText?: string;
  },
): ExtractedFact[] {
  const pdf = ctx.pdf;
  const candidates =
    pdf?.pages.filter(
      (p) => Number.isInteger(p) && p >= 1 && p <= pdf.pageCount,
    ) ?? [];
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const texts = new Map(
    candidates.map((p) => [p, normalize(pdf?.pageTextMap.get(p) ?? "")]),
  );
  return facts.map((fact) => {
    if (ctx.pdf) {
      const hintPage = fact.sourceRef?.pdfPage;
      let pdfPage =
        hintPage != null && candidates.includes(hintPage)
          ? hintPage
          : candidates.length === 1
            ? candidates[0]
            : undefined;
      if (pdfPage == null) {
        for (const term of [normalize(fact.fact), normalize(fact.title)]) {
          if (term.length < 10) continue;
          const matches = candidates.filter((p) =>
            texts.get(p)?.includes(term),
          );
          if (matches.length === 1) {
            pdfPage = matches[0];
            break;
          }
        }
      }
      if (pdfPage == null) {
        const label =
          ctx.pdf.docName +
          " · " +
          candidates.length +
          " selected pages (page uncertain)";
        return {
          ...fact,
          sourceRef: {
            docId: ctx.pdf.docId,
            docName: ctx.pdf.docName,
            label,
            sourceId: ctx.sourceId,
          },
        };
      }
      const printedPage = ctx.pdf.pageOffset
        ? pdfPage + ctx.pdf.pageOffset
        : undefined;
      const pageText = ctx.pdf.pageTextMap.get(pdfPage) ?? ctx.rawText ?? "";
      const ref: SourceRef = {
        docId: ctx.pdf.docId,
        docName: ctx.pdf.docName,
        pdfPage,
        ...(printedPage != null ? { printedPage } : {}),
        ...(ctx.sourceId ? { sourceId: ctx.sourceId } : {}),
      };
      ref.label = formatSourceRefLabel(ref) || ctx.label;
      ref.excerpt = extractBestExcerpt(pageText, `${fact.title} ${fact.fact}`);
      return { ...fact, sourceRef: ref };
    }

    if (ctx.sourceId || ctx.label || ctx.rawText) {
      const ref: SourceRef = {
        ...(ctx.sourceId ? { sourceId: ctx.sourceId } : {}),
        ...(ctx.label ? { label: ctx.label } : {}),
        ...(ctx.rawText
          ? {
              excerpt: extractBestExcerpt(
                ctx.rawText,
                `${fact.title} ${fact.fact}`,
              ),
            }
          : {}),
      };
      return { ...fact, sourceRef: ref };
    }

    return fact;
  });
}
