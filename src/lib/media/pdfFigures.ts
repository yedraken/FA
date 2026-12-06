// Finds the embedded figures (histology, radiology, ECGs, diagrams, tables drawn as images) in any PDF,
// at any time — indexed or not — and labels them with the vision model for the Reservoir.
// Figures the model is unsure about are kept, flagged "Needs your label", so nothing is silently lost.

import { activeVision, hasKey } from "../ai/client";
import { getPageTexts, getPdfDoc, printedPage } from "../pdf/pdfLibrary";
import { extractPdfPageImages, filterExtractedPdfImages, getPageText, openPdf, type ExtractedPdfImage } from "../pdf/pdfProcessor";
import { extractPdfWithXberg, xbergImagesAffordable } from "../pdf/xbergClient";
import type { Exam, MediaItem, MediaKind, OrganSystem } from "../types";
import { autoTagMediaImage, defaultBlindedCaption, downscaleDataUrl, LABEL_CONFIDENCE_THRESHOLD, newMediaId, normalizeTags } from "./reservoir";

export type CandidateStatus = "found" | "labelling" | "labelled" | "unsure" | "not_figure" | "duplicate" | "error" | "saved";

export interface FigureLabel {
  title: string;
  caption: string;
  description: string;
  kind: MediaKind;
  system: OrganSystem;
  tags: string[];
}

export interface FigureCandidate {
  key: string;
  page: number;
  dataUrl: string;
  width: number;
  height: number;
  signature: string;
  status: CandidateStatus;
  selected: boolean;
  label: FigureLabel;
  note?: string;
  confidence?: number;
}

/** Short, stable fingerprint of an extracted image (dimensions + sampled bytes). */
export function figureSignature(img: Pick<ExtractedPdfImage, "width" | "height" | "dataUrl">): string {
  const d = img.dataUrl;
  const mid = Math.floor(d.length / 2);
  return `${img.width}x${img.height}:${d.length}:${d.slice(-48)}:${d.slice(mid, mid + 32)}`;
}

function blankLabel(docName: string, page: number): FigureLabel {
  return { title: `Figure from ${docName} p. ${page}`, caption: defaultBlindedCaption("other"), description: "", kind: "other", system: "Multisystem", tags: [] };
}

/**
 * Pulls embedded images from the chosen pages: Xberg (desktop, fast) when available, else pdf.js.
 * Drops tiny icons/banners and logos repeated across pages, and marks ones already in the Reservoir.
 */
export async function findPdfFigures(
  docId: string,
  pages: number[],
  existing: MediaItem[],
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<FigureCandidate[]> {
  const doc = await getPdfDoc(docId);
  if (!doc) throw new Error("PDF not found.");
  const wanted = new Set(pages);
  let raw: ExtractedPdfImage[] = [];
  onProgress?.("Looking for figures…");
  const xb = xbergImagesAffordable(doc.pageCount, pages.length) ? await extractPdfWithXberg(doc.blob, doc.name, { extractImages: true }).catch(() => null) : null;
  if (xb && xb.images.length) raw = xb.images.filter((im) => wanted.has(im.page));
  if (!raw.length) {
    const pdf = await openPdf(doc.id, doc.blob);
    for (let i = 0; i < pages.length; i++) {
      if (signal?.aborted) break;
      onProgress?.(`Scanning page ${pages[i]} (${i + 1}/${pages.length})…`);
      try {
        raw.push(...(await extractPdfPageImages(pdf, pages[i])));
      } catch {
        /* unreadable image objects on this page */
      }
    }
  }
  const kept = filterExtractedPdfImages(raw, pages.length);
  const known = new Set(existing.filter((m) => m.pdfDocId === docId && m.pdfSignature).map((m) => m.pdfSignature!));
  const seen = new Set<string>();
  const out: FigureCandidate[] = [];
  for (const im of kept) {
    const signature = figureSignature(im);
    if (seen.has(signature)) continue;
    seen.add(signature);
    const dup = known.has(signature);
    out.push({
      key: `${im.page}:${signature}`,
      page: im.page,
      dataUrl: im.dataUrl,
      width: im.width,
      height: im.height,
      signature,
      status: dup ? "duplicate" : "found",
      selected: !dup,
      label: blankLabel(doc.name, im.page),
    });
  }
  out.sort((a, b) => a.page - b.page);
  return out;
}

export function canAutoLabel(): boolean {
  return hasKey() && activeVision();
}

/** Labels one candidate with the vision model, using the page's text as context. */
export async function labelCandidate(docId: string, c: FigureCandidate, exam: Exam): Promise<FigureCandidate> {
  const doc = await getPdfDoc(docId);
  let pageText = (await getPageTexts(docId, [c.page]))[0]?.text ?? "";
  if (!pageText && doc) {
    try {
      pageText = await getPageText(await openPdf(doc.id, doc.blob), c.page);
    } catch {
      pageText = "";
    }
  }
  const small = await downscaleDataUrl(c.dataUrl, 1024);
  const meta = await autoTagMediaImage(small.dataUrl, {
    hint: `${doc?.name ?? "PDF"} page ${c.page}. Text on this page: ${pageText.replace(/\s+/g, " ").slice(0, 900)}`,
    exam,
  });
  const label: FigureLabel = { title: meta.title, caption: meta.caption, description: meta.description, kind: meta.kind, system: meta.system, tags: meta.tags };
  if (!meta.isMedicalFigure) return { ...c, label, status: "not_figure", selected: false, confidence: meta.confidence, note: meta.uncertainty || "Looks like a logo, icon or decoration." };
  const sure = meta.confidence >= LABEL_CONFIDENCE_THRESHOLD;
  return { ...c, label, status: sure ? "labelled" : "unsure", confidence: meta.confidence, note: sure ? undefined : meta.uncertainty || "The AI wasn't sure what this shows." };
}

/** Converts a reviewed candidate into a Reservoir item. Unlabelled/unsure ones are flagged "Needs your label". */
export async function candidateToMedia(c: FigureCandidate, docId: string): Promise<MediaItem> {
  const doc = await getPdfDoc(docId);
  const scaled = await downscaleDataUrl(c.dataUrl, 1400);
  const printed = doc?.pageOffset ? printedPage(c.page, doc.pageOffset) : undefined;
  const needsLabel = c.status !== "labelled";
  return {
    id: newMediaId(),
    title: c.label.title.trim() || `Figure from ${doc?.name ?? "PDF"} p. ${c.page}`,
    caption: c.label.caption.trim() || defaultBlindedCaption(c.label.kind),
    description: c.label.description.trim(),
    kind: c.label.kind,
    system: c.label.system,
    tags: normalizeTags(c.label.tags),
    origin: "fa_pdf",
    sourceRef: `${doc?.name ?? "PDF"} · PDF p. ${c.page}${printed != null ? ` (printed p. ${printed})` : ""}`,
    pdfDocId: docId,
    pdfDocName: doc?.name,
    pdfPage: c.page,
    ...(printed != null ? { pdfPrintedPage: printed } : {}),
    pdfSignature: c.signature,
    dataUrl: scaled.dataUrl,
    width: scaled.width,
    height: scaled.height,
    createdAt: Date.now(),
    ...(needsLabel ? { needsLabel: true, labelNote: c.note ?? "Not labelled yet." } : {}),
  };
}
