// Finds the embedded figures (histology, radiology, ECGs, diagrams, tables drawn as images) in any PDF,
// at any time — indexed or not — and labels them with the vision model for the Reservoir.
// Figures the model is unsure about are kept, flagged "Needs your label", so nothing is silently lost.

import { activeAiConfig, activeVision, hasKey } from "../ai/client";
import { callJson } from "../ai/providers";
import { clampBox, cropDataUrl, type BBox } from "../import/figures";
import { getPageTexts, getPdfDoc, printedPage } from "../pdf/pdfLibrary";
import {
  extractPdfPageImages,
  extractPdfVectorDiagramRegions,
  filterExtractedPdfImages,
  getPageText,
  openPdf,
  renderPagePng,
  type ExtractedPdfImage,
} from "../pdf/pdfProcessor";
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
  sourceKind?: "raster" | "vector_diagram" | "ai_diagram";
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

function blankLabel(docName: string, page: number, sourceKind?: ExtractedPdfImage["sourceKind"]): FigureLabel {
  const isDiagram = sourceKind === "vector_diagram" || sourceKind === "ai_diagram";
  return {
    title: `${isDiagram ? "Diagram / Pathway" : "Figure"} from ${docName} p. ${page}`,
    caption: defaultBlindedCaption(isDiagram ? "diagram" : "other"),
    description: "",
    kind: isDiagram ? "diagram" : "other",
    system: "Multisystem",
    tags: isDiagram ? ["diagram", "pathway"] : [],
  };
}

export interface AiLocatedFigureBox {
  title: string;
  kind: MediaKind;
  box: BBox;
}

/** Parses normalized [x1, y1, x2, y2] figure boxes returned by Vision AI diagram detection. */
export function parseAiDiagramBoxes(raw: unknown): AiLocatedFigureBox[] {
  const arr = Array.isArray((raw as { figures?: unknown[] })?.figures)
    ? ((raw as { figures: unknown[] }).figures as Record<string, unknown>[])
    : [];
  const out: AiLocatedFigureBox[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const rawBox = item.box ?? item.bbox;
    if (!Array.isArray(rawBox) || rawBox.length < 4) continue;
    const nums = rawBox.slice(0, 4).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) continue;
    // Support either 0..1 or 0..1000 coordinate grids
    const scale = nums.some((n) => n > 1.05) ? 1000 : 1;
    const box = clampBox([nums[0] / scale, nums[1] / scale, nums[2] / scale, nums[3] / scale]);
    const w = box[2] - box[0];
    const h = box[3] - box[1];
    if (w < 0.12 || h < 0.08 || w * h > 0.9) continue;
    const kindRaw = String(item.kind ?? "diagram").toLowerCase();
    const kind: MediaKind =
      kindRaw === "graph" ||
      kindRaw === "histology" ||
      kindRaw === "pathology" ||
      kindRaw === "radiology" ||
      kindRaw === "dermatology" ||
      kindRaw === "ecg" ||
      kindRaw === "microbiology" ||
      kindRaw === "anatomy" ||
      kindRaw === "diagram"
        ? (kindRaw as MediaKind)
        : "diagram";
    out.push({
      title: String(item.title ?? "").trim().slice(0, 100) || "Medical diagram",
      kind,
      box,
    });
  }
  return out.slice(0, 6);
}

const AI_DIAGRAM_LOCATOR_SYSTEM = `You locate visual medical figures on a textbook/slide PDF page — specifically including vector-drawn biochemical pathways, cartoon illustrations, flowcharts, nephrons, graphs, ECGs, histology, and radiology.
Ignore plain prose paragraphs, page headers/footers, and tiny bullet icons.
Return JSON ONLY:
{
  "figures": [
    {
      "title": "Short descriptive title (e.g. Urea Cycle Pathway, Nephron Diuretic Sites)",
      "kind": "diagram" | "graph" | "histology" | "radiology" | "ecg" | "clinical_photo" | "table",
      "box": [x1, y1, x2, y2]
    }
  ]
}
Coordinates MUST be normalized 0.0 to 1.0 (top-left origin: [left, top, right, bottom]) tightly framing each visual figure AND its direct axis/pathway labels.`;

async function locatePageDiagramsWithAi(
  pagePngBase64: string,
  pageNumber: number,
  signal?: AbortSignal,
): Promise<ExtractedPdfImage[]> {
  const cfg = activeAiConfig();
  const raw = await callJson<{ figures?: unknown[] }>(cfg, {
    system: AI_DIAGRAM_LOCATOR_SYSTEM,
    prompt: "Find every pathway, cartoon diagram, flowchart, physiological graph, or clinical image on this page and return tight normalized bounding boxes.",
    images: [{ mimeType: "image/png", base64: pagePngBase64 }],
    maxTokens: 1500,
    thinkingBudget: 512,
    reasoningEffort: "low",
    signal,
  });
  const located = parseAiDiagramBoxes(raw);
  if (!located.length) return [];

  const pageUrl = `data:image/png;base64,${pagePngBase64}`;
  const out: ExtractedPdfImage[] = [];
  for (const loc of located) {
    try {
      const cropped = await cropDataUrl(pageUrl, loc.box);
      if (cropped.width < 110 || cropped.height < 85) continue;
      out.push({
        page: pageNumber,
        dataUrl: cropped.dataUrl,
        width: cropped.width,
        height: cropped.height,
        yTop: loc.box[1],
        yBottom: loc.box[3],
        bbox: loc.box,
        sourceKind: "ai_diagram",
        signature: `aidiag:${cropped.width}x${cropped.height}:${loc.box.map((n) => n.toFixed(2)).join(",")}`,
      });
    } catch {
      /* ignore uncroppable box */
    }
  }
  return out;
}

/**
 * Pulls embedded raster images AND vector-drawn pathways / cartoon diagrams from the chosen pages.
 * Optionally uses Vision AI diagram box detection on pages without detected figures (or when enabled)
 * so cartoon illustrations and complex pathways are never missed.
 */
export async function findPdfFigures(
  docId: string,
  pages: number[],
  existing: MediaItem[],
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
  opts?: { includeVectorDiagrams?: boolean; useAiDiagramLocator?: boolean },
): Promise<FigureCandidate[]> {
  const doc = await getPdfDoc(docId);
  if (!doc) throw new Error("PDF not found.");
  const includeVectors = opts?.includeVectorDiagrams !== false;
  const useAiLocator = opts?.useAiDiagramLocator === true && canAutoLabel();
  const wanted = new Set(pages);

  let rasterRaw: ExtractedPdfImage[] = [];
  onProgress?.("Scanning for embedded figures, pathways & cartoon diagrams…");
  const xb = xbergImagesAffordable(doc.pageCount, pages.length)
    ? await extractPdfWithXberg(doc.blob, doc.name, { extractImages: true }).catch(() => null)
    : null;
  if (xb && xb.images.length) {
    rasterRaw = xb.images.filter((im) => wanted.has(im.page)).map((im) => ({ ...im, sourceKind: "raster" as const }));
  }

  const pdf = await openPdf(doc.id, doc.blob);
  const vectorRaw: ExtractedPdfImage[] = [];

  for (let i = 0; i < pages.length; i++) {
    if (signal?.aborted) break;
    const p = pages[i];
    onProgress?.(`Scanning page ${p} (${i + 1}/${pages.length}) for images & pathways…`);

    let pageRasters = rasterRaw.filter((im) => im.page === p);
    if (!xb?.images.length) {
      try {
        const extracted = (await extractPdfPageImages(pdf, p)).map((im) => ({ ...im, sourceKind: "raster" as const }));
        rasterRaw.push(...extracted);
        pageRasters = extracted;
      } catch {
        /* unreadable image objects on this page */
      }
    }

    const existingBoxes: BBox[] = pageRasters
      .map((r) => r.bbox ?? (r.yTop != null && r.yBottom != null ? ([0.05, r.yTop, 0.95, r.yBottom] as BBox) : null))
      .filter((b): b is BBox => b !== null);

    let pageVectors: ExtractedPdfImage[] = [];
    if (includeVectors) {
      try {
        pageVectors = await extractPdfVectorDiagramRegions(pdf, p, { existingBoxes });
        vectorRaw.push(...pageVectors);
      } catch {
        /* non-fatal vector scan error */
      }
    }

    // Vision AI fallback/boost for cartoon drawings, Sketchy illustrations, or scanned-page pathways (capped to 12 pages)
    if (useAiLocator && pages.length <= 12 && pageVectors.length === 0 && !signal?.aborted) {
      try {
        onProgress?.(`AI scanning page ${p} (${i + 1}/${pages.length}) for cartoons & pathways…`);
        const b64 = await renderPagePng(pdf, p, 1400);
        const aiCrops = await locatePageDiagramsWithAi(b64, p, signal);
        vectorRaw.push(...aiCrops);
      } catch {
        /* non-fatal AI locator error */
      }
    }
  }

  const keptRaster = filterExtractedPdfImages(rasterRaw, pages.length);
  const kept = [...keptRaster, ...vectorRaw];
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
      sourceKind: im.sourceKind ?? "raster",
      status: dup ? "duplicate" : "found",
      selected: !dup,
      label: blankLabel(doc.name, im.page, im.sourceKind),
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
