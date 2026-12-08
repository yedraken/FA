// Synced PDF highlights: create, list, edit, delete, and cross-device fingerprint relinking.

import { deleteOne, getAll, putOne } from "../db/qbankDb";
import type { PdfDoc, PdfHighlight, PdfHighlightColor, PdfHighlightRect } from "../types";
import { uid } from "../util/id";
import { belongsToPdfDoc } from "./pdfIdentity";

export const PDF_HIGHLIGHTS_CHANGED_EVENT = "fa-qbank:pdf-highlights-changed";

function notifyChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PDF_HIGHLIGHTS_CHANGED_EVENT));
}

export async function listAllPdfHighlights(): Promise<PdfHighlight[]> {
  const all = await getAll("pdfHighlights");
  return all.sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
}

export async function listHighlightsForDoc(
  doc: Pick<PdfDoc, "id" | "name" | "fingerprint">,
): Promise<PdfHighlight[]> {
  const all = await getAll("pdfHighlights");
  return all
    .filter((h) => belongsToPdfDoc({ docId: h.docId, docFingerprint: h.docFingerprint, docName: h.docName }, doc))
    .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
}

export async function createPdfHighlight(input: {
  doc: Pick<PdfDoc, "id" | "name" | "fingerprint">;
  page: number;
  printedPage?: number;
  color: PdfHighlightColor;
  text: string;
  note?: string;
  rects: PdfHighlightRect[];
}): Promise<PdfHighlight> {
  const now = Date.now();
  const clampedRects = input.rects
    .map((r) => ({
      x: Math.max(0, Math.min(1, r.x)),
      y: Math.max(0, Math.min(1, r.y)),
      w: Math.max(0.005, Math.min(1, r.w)),
      h: Math.max(0.005, Math.min(1, r.h)),
    }))
    .filter((r) => r.w > 0 && r.h > 0);

  const hl: PdfHighlight = {
    id: uid("hl"),
    docId: input.doc.id,
    ...(input.doc.fingerprint ? { docFingerprint: input.doc.fingerprint } : {}),
    docName: input.doc.name,
    page: input.page,
    ...(input.printedPage && input.printedPage !== input.page ? { printedPage: input.printedPage } : {}),
    color: input.color,
    text: input.text.trim() || `Highlighted passage (p.${input.printedPage ?? input.page})`,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    rects: clampedRects,
    createdAt: now,
    updatedAt: now,
  };
  await putOne("pdfHighlights", hl);
  notifyChanged();
  return hl;
}

export async function updatePdfHighlight(hl: PdfHighlight, patch: Partial<PdfHighlight>): Promise<PdfHighlight> {
  const next: PdfHighlight = { ...hl, ...patch, updatedAt: Date.now() };
  await putOne("pdfHighlights", next);
  notifyChanged();
  return next;
}

export async function deletePdfHighlight(id: string): Promise<void> {
  await deleteOne("pdfHighlights", id);
  notifyChanged();
}

/**
 * Formats a set of PDF highlights into structured study source text ready for the Create studio.
 */
export function buildSourceTextFromHighlights(
  docName: string,
  highlights: PdfHighlight[],
  colorFilter?: PdfHighlightColor | "all",
): string {
  const filtered = colorFilter && colorFilter !== "all" ? highlights.filter((h) => h.color === colorFilter) : highlights;
  const sorted = [...filtered].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
  const labelMap: Record<PdfHighlightColor, string> = {
    yellow: "HIGH-YIELD",
    green: "MECHANISM",
    pink: "WEAK SPOT / TRAP",
    blue: "DRUG / PHARM",
  };
  const header = `Highlighted passages from ${docName.replace(/\.pdf$/i, "")} (${sorted.length} highlights)`;
  const body = sorted.map((h) => {
    const pLabel = h.printedPage ? `p.${h.printedPage} (PDF p.${h.page})` : `p.${h.page}`;
    const noteLine = h.note?.trim() ? `\nMy note: ${h.note.trim()}` : "";
    return `[${labelMap[h.color]} · ${pLabel}]\n${h.text}${noteLine}`;
  });
  return `${header}\n\n${body.join("\n\n")}`;
}
