/** Where a review draft came from, as pages the review can show next to it (and the AI fixer can re-read). */
import type { OriginalPageRef } from "@/components/import/OriginalPages";
import type { DraftQuestion } from "@/lib/import/build";
import type { ImportTab } from "@/lib/import/session";
import type { ImportSourceImage } from "@/lib/jobs/jobStore";
import { getPdfDoc } from "@/lib/pdf/pdfLibrary";
import { extractPdfPageImages, openPdf, renderPagePng } from "@/lib/pdf/pdfProcessor";

/** PDF pages (question, then explanation, then figure pages) or the screenshots the draft was read from. */
export function draftOriginals(d: DraftQuestion, ctx: { tab: ImportTab; docId: string | null; sources: ImportSourceImage[] }): OriginalPageRef[] {
  const { tab, docId: pickedDocId, sources } = ctx;
  const range = (a?: number, b?: number) => (a == null ? [] : Array.from({ length: Math.min(6, Math.max(1, (b ?? a) - a + 1)) }, (_, i) => a + i));
  if (tab === "pdf" && pickedDocId) {
    const docId = pickedDocId;
    const qp = range(d.sourcePage, d.endPage);
    const ep = range(d.explanationPage, d.explanationEndPage).filter((p) => !qp.includes(p));
    const figPages = d.figures.map((f) => f.pdfPage).filter((p): p is number => p != null && !qp.includes(p) && !ep.includes(p));
    return [...qp.map((p) => ({ p, kind: "" })), ...ep.map((p) => ({ p, kind: " (explanation)" })), ...[...new Set(figPages)].map((p) => ({ p, kind: " (figure)" }))]
      .slice(0, 8)
      .map(({ p, kind }) => ({
        key: `pdf:${docId}:${p}`,
        label: `p. ${p}${kind}`,
        load: async () => {
          const doc = await getPdfDoc(docId);
          if (!doc) throw new Error("the PDF isn't in your library any more");
          const pdf = await openPdf(doc.id, doc.blob);
          // Screenshot PDFs often embed one large raster image per page — pull it directly for crisp display
          // (and fall back to full PDF page rasterization for normal text/vector PDFs).
          const own = await extractPdfPageImages(pdf, p, { maxSide: 1600, quality: 0.9 }).catch(() => []);
          const fullShot = own.length === 1 && own[0].width >= 600 && own[0].height >= 400 ? own[0] : null;
          if (fullShot?.dataUrl) return fullShot.dataUrl;
          return `data:image/png;base64,${await renderPagePng(pdf, p, 1300)}`;
        },
      }));
  }
  const idx = d.sourceImages?.length
    ? d.sourceImages
    : d.sourcePage != null
      ? range(d.sourcePage, d.endPage).map((p) => p - 1)
      : [...new Set(d.figures.map((f) => f.sourceIndex).filter((i) => i >= 0))];
  return idx
    .filter((i) => !!sources[i]?.dataUrl)
    .slice(0, 8)
    .map((i) => ({ key: `shot:${i}:${sources[i].dataUrl.length}`, label: sources[i].label || `Screenshot ${i + 1}`, load: async () => sources[i].dataUrl }));
}
