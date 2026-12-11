// Builds the best possible reference image for the SVG creator (browser only).
// - Figures cut from a PDF are re-rendered from the PDF itself at high resolution, so small labels are crisp
//   instead of coming from the downscaled Reservoir copy.
// - The words in the PDF's text layer inside the figure (or on its page, for older crops without a saved box)
//   go along as a spelling guide, so the copy uses the book's exact terms.

import { cropDataUrl, type BBox } from "../import/figures";
import { getPageTexts, getPdfDoc } from "../pdf/pdfLibrary";
import { extractTextInNormalizedRect, getPageText, openPdf, renderPagePng } from "../pdf/pdfProcessor";
import type { MediaItem } from "../types";
import type { SvgReferenceImage } from "./customSvgAi";
import { downscaleDataUrl } from "./reservoir";

function splitDataUrl(url: string): { mimeType: string; base64: string } | null {
  const m = url.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  return m ? { mimeType: m[1], base64: m[2] } : null;
}

/** Reference from any image data URL (uploads, pastes, Reservoir items not from a PDF). */
export async function referenceFromDataUrl(dataUrl: string, title?: string): Promise<SvgReferenceImage | null> {
  const scaled = await downscaleDataUrl(dataUrl, 1600);
  const parts = splitDataUrl(scaled.dataUrl);
  return parts ? { ...parts, title, width: scaled.width, height: scaled.height } : null;
}

/** Reference for a Reservoir item; PDF figures are re-rendered sharply and carry their printed words. */
export async function referenceFromMedia(item: MediaItem): Promise<SvgReferenceImage | null> {
  const fallback = () => referenceFromDataUrl(item.dataUrl, item.title);
  if (!item.pdfDocId || !item.pdfPage) return fallback();
  try {
    const doc = await getPdfDoc(item.pdfDocId);
    if (!doc) return fallback();
    const pdf = await openPdf(doc.id, doc.blob);
    const box = item.pdfBox;
    if (box && box[2] - box[0] > 0.02 && box[3] - box[1] > 0.02) {
      // aim for ~1700 px across the figure, within what a phone can render
      const renderWidth = Math.round(Math.min(2600, Math.max(1400, 1700 / (box[2] - box[0]))));
      const pageB64 = await renderPagePng(pdf, item.pdfPage, renderWidth);
      const crop = await cropDataUrl(`data:image/png;base64,${pageB64}`, box as BBox);
      const parts = splitDataUrl(crop.dataUrl);
      const words = await extractTextInNormalizedRect(pdf, item.pdfPage, { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] }).catch(() => "");
      if (parts) {
        return {
          ...parts,
          title: item.title,
          width: crop.width,
          height: crop.height,
          ...(words.trim() ? { vocabulary: words, vocabularyScope: "figure" as const } : {}),
        };
      }
    }
    const ref = await fallback();
    if (!ref) return null;
    let pageText = (await getPageTexts(item.pdfDocId, [item.pdfPage]))[0]?.text ?? "";
    if (!pageText) pageText = await getPageText(pdf, item.pdfPage).catch(() => "");
    return pageText.trim() ? { ...ref, vocabulary: pageText, vocabularyScope: "page" } : ref;
  } catch {
    return fallback();
  }
}
