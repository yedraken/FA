// Builds the best possible reference image for the SVG creator (browser only), plus:
// - Direct PDF vector geometry extraction (boxes, fills, strokes, line segments on 0–1000 coordinates)
// - Crisp outer 0–1000 coordinate ruler frame (never occludes diagram pixels) for higher vision localization accuracy
// - Local First Aid PDF library grounding for prompt-only diagrams (zero extra API cost)

import { cropDataUrl, type BBox } from "../import/figures";
import { getPageTexts, getPdfDoc, inferPdfCategory, searchAllPdfs } from "../pdf/pdfLibrary";
import {
  extractPositionedTextInNormalizedRect,
  extractTextInNormalizedRect,
  extractVectorGeometryInNormalizedRect,
  getPageText,
  openPdf,
  renderPagePng,
} from "../pdf/pdfProcessor";
import type { MediaItem, OrganSystem } from "../types";
import type { SvgReferenceImage } from "./customSvgAi";
import { downscaleDataUrl } from "./reservoir";

function splitDataUrl(url: string): { mimeType: string; base64: string } | null {
  const m = url.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  return m ? { mimeType: m[1], base64: m[2] } : null;
}

// ---------------------------------------------------------------- Outer 0–1000 Coordinate Ruler Frame

export interface RulerFrameMetrics {
  pad: number;
  outW: number;
  outH: number;
  innerX: number;
  innerY: number;
  innerW: number;
  innerH: number;
  xTicks: { value: number; px: number }[];
  yTicks: { value: number; py: number }[];
}

/** Pure geometry helper computing outer margin and exact 0..1000 tick coordinates around an image. */
export function rulerFrameMetrics(width: number, height: number): RulerFrameMetrics {
  const innerW = Math.max(1, Math.round(width));
  const innerH = Math.max(1, Math.round(height));
  const pad = Math.round(Math.max(32, Math.min(48, Math.min(innerW, innerH) * 0.048)));
  const outW = innerW + pad * 2;
  const outH = innerH + pad * 2;
  const xTicks: { value: number; px: number }[] = [];
  const yTicks: { value: number; py: number }[] = [];
  for (let v = 0; v <= 1000; v += 100) {
    xTicks.push({ value: v, px: Math.round(pad + (v / 1000) * innerW) });
    yTicks.push({ value: v, py: Math.round(pad + (v / 1000) * innerH) });
  }
  return { pad, outW, outH, innerX: pad, innerY: pad, innerW, innerH, xTicks, yTicks };
}

/**
 * Adds a crisp outer white border with 0–1000 coordinate rulers along all 4 edges (browser only).
 * Never draws lines over the diagram pixels themselves, so small labels and arrowheads stay untouched
 * while giving the vision model exact coordinate anchors.
 */
export async function addCoordinateRulerFrame(img: {
  mimeType: string;
  base64: string;
  width?: number;
  height?: number;
}): Promise<{ mimeType: string; base64: string } | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  try {
    const loaded = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not load reference image for ruler framing"));
      el.src = `data:${img.mimeType};base64,${img.base64}`;
    });
    const w = loaded.naturalWidth || img.width || 0;
    const h = loaded.naturalHeight || img.height || 0;
    if (w < 40 || h < 40) return null;

    const m = rulerFrameMetrics(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = m.outW;
    canvas.height = m.outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Clean white outer margin + subtle slate border around the untouched inner diagram
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, m.outW, m.outH);
    ctx.drawImage(loaded, m.innerX, m.innerY, m.innerW, m.innerH);

    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1;
    ctx.strokeRect(m.innerX - 0.5, m.innerY - 0.5, m.innerW + 1, m.innerH + 1);

    // Draw minor 50-unit ticks
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    for (let v = 50; v < 1000; v += 100) {
      const px = Math.round(m.innerX + (v / 1000) * m.innerW) + 0.5;
      const py = Math.round(m.innerY + (v / 1000) * m.innerH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, m.innerY - 5);
      ctx.lineTo(px, m.innerY);
      ctx.moveTo(px, m.innerY + m.innerH);
      ctx.lineTo(px, m.innerY + m.innerH + 5);
      ctx.moveTo(m.innerX - 5, py);
      ctx.lineTo(m.innerX, py);
      ctx.moveTo(m.innerX + m.innerW, py);
      ctx.lineTo(m.innerX + m.innerW + 5, py);
      ctx.stroke();
    }

    // Draw major 100-unit ticks & crisp coordinate labels in outer margins
    const fontPx = Math.max(10, Math.min(13, Math.round(m.pad * 0.34)));
    ctx.font = `600 ${fontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.strokeStyle = "#334155";
    ctx.fillStyle = "#0f172a";
    ctx.lineWidth = 1.25;

    ctx.textAlign = "center";
    for (const t of m.xTicks) {
      const px = t.px + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, m.innerY - 9);
      ctx.lineTo(px, m.innerY);
      ctx.moveTo(px, m.innerY + m.innerH);
      ctx.lineTo(px, m.innerY + m.innerH + 9);
      ctx.stroke();
      ctx.textBaseline = "bottom";
      ctx.fillText(String(t.value), t.px, m.innerY - 11);
      ctx.textBaseline = "top";
      ctx.fillText(String(t.value), t.px, m.innerY + m.innerH + 11);
    }

    ctx.textBaseline = "middle";
    for (const t of m.yTicks) {
      const py = t.py + 0.5;
      ctx.beginPath();
      ctx.moveTo(m.innerX - 9, py);
      ctx.lineTo(m.innerX, py);
      ctx.moveTo(m.innerX + m.innerW, py);
      ctx.lineTo(m.innerX + m.innerW + 9, py);
      ctx.stroke();
      ctx.textAlign = "right";
      ctx.fillText(String(t.value), m.innerX - 11, t.py);
      ctx.textAlign = "left";
      ctx.fillText(String(t.value), m.innerX + m.innerW + 11, t.py);
    }

    const url = canvas.toDataURL("image/png");
    canvas.width = canvas.height = 0;
    return splitDataUrl(url);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Reference image builders

/** Reference from any image data URL (uploads, pastes, Reservoir items not from a PDF). */
export async function referenceFromDataUrl(dataUrl: string, title?: string): Promise<SvgReferenceImage | null> {
  const scaled = await downscaleDataUrl(dataUrl, 1600);
  const parts = splitDataUrl(scaled.dataUrl);
  if (!parts) return null;
  const rulerImage = await addCoordinateRulerFrame({ ...parts, width: scaled.width, height: scaled.height });
  return {
    ...parts,
    title,
    width: scaled.width,
    height: scaled.height,
    ...(rulerImage ? { rulerImage } : {}),
  };
}

/** Reference for a Reservoir item; PDF figures are re-rendered sharply and carry printed words, label positions & native vector geometry. */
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
      const normRect = { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] };
      const [words, positionedLabels, vectorGeometry, rulerImage] = await Promise.all([
        extractTextInNormalizedRect(pdf, item.pdfPage, normRect).catch(() => ""),
        extractPositionedTextInNormalizedRect(pdf, item.pdfPage, normRect).catch(() => []),
        extractVectorGeometryInNormalizedRect(pdf, item.pdfPage, normRect).catch(() => ({ boxes: [], segments: [] })),
        parts ? addCoordinateRulerFrame({ ...parts, width: crop.width, height: crop.height }) : Promise.resolve(null),
      ]);
      if (parts) {
        const hasVectors = vectorGeometry.boxes.length > 0 || vectorGeometry.segments.length > 0;
        return {
          ...parts,
          title: item.title,
          width: crop.width,
          height: crop.height,
          ...(words.trim() ? { vocabulary: words, vocabularyScope: "figure" as const } : {}),
          ...(positionedLabels.length ? { positionedLabels } : {}),
          ...(hasVectors ? { vectorGeometry } : {}),
          ...(rulerImage ? { rulerImage } : {}),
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

// ---------------------------------------------------------------- Local First Aid PDF Grounding (Prompt-Only Diagrams)

export interface LocalFirstAidContext {
  docId: string;
  docName: string;
  pages: number[];
  printedPages: number[];
  excerpt: string;
  label: string;
}

const QUERY_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "bars",
  "block",
  "blocks",
  "blocked",
  "by",
  "cell",
  "chart",
  "compare",
  "comparison",
  "create",
  "diagram",
  "draw",
  "drugs",
  "fig",
  "figure",
  "for",
  "from",
  "graph",
  "in",
  "including",
  "inhibited",
  "into",
  "is",
  "make",
  "mechanism",
  "membranes",
  "of",
  "on",
  "or",
  "panel",
  "panels",
  "pathway",
  "plus",
  "red",
  "schematic",
  "show",
  "showing",
  "side",
  "spanning",
  "the",
  "to",
  "two",
  "vertical",
  "versus",
  "vs",
  "with",
]);

/**
 * Extracts 2–4 high-signal medical search keywords from a freeform diagram prompt
 * so local PDF search hits the exact First Aid reference page.
 */
export function buildFirstAidQuery(topic: string, system?: OrganSystem, maxTerms = 4): string {
  const cleaned = topic
    .replace(/[()[\]{},;:•→←↔⇌↑↓+]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rawTokens = cleaned.split(" ").filter(Boolean);
  const picked: string[] = [];
  const seen = new Set<string>();

  for (const tok of rawTokens) {
    const bare = tok.replace(/^[^a-zA-Z0-9αβγδ]+|[^a-zA-Z0-9αβγδ]+$/g, "");
    if (!bare || bare.length < 2) continue;
    const lower = bare.toLowerCase();
    if (QUERY_STOPWORDS.has(lower) || seen.has(lower)) continue;
    // Skip pure numbers like "1" or "2"
    if (/^\d+$/.test(lower)) continue;
    seen.add(lower);
    picked.push(bare);
    if (picked.length >= maxTerms) break;
  }

  if (picked.length < 2 && system) {
    const sysWord = system.split(/[/\s]+/)[0]?.trim();
    if (sysWord && !seen.has(sysWord.toLowerCase())) picked.push(sysWord);
  }
  return picked.join(" ").trim();
}

/**
 * Searches the user's locally indexed PDF library (preferring First Aid / reference textbooks over QBank PDFs)
 * and returns a clean read-only excerpt from the top 1–2 matching pages to ground diagram generation.
 */
export async function findLocalFirstAidContext(topic: string, system?: OrganSystem): Promise<LocalFirstAidContext | null> {
  if (typeof indexedDB === "undefined") return null;
  const primaryQuery = buildFirstAidQuery(topic, system, 4);
  if (!primaryQuery) return null;

  try {
    let groups = await searchAllPdfs(primaryQuery, { maxPerDoc: 4 });
    if (!groups.length) {
      const shorter = buildFirstAidQuery(topic, undefined, 2);
      if (shorter && shorter !== primaryQuery) {
        groups = await searchAllPdfs(shorter, { maxPerDoc: 4 });
      }
    }
    if (!groups.length) return null;

    // Prefer reference textbooks (especially First Aid) over imported QBank PDFs
    const scored = groups
      .map((g) => {
        const isRef = inferPdfCategory({ id: g.docId, name: g.docName }) === "reference";
        const isFirstAid = /first\s*aid|\bfa\b/i.test(g.docName);
        const topScore = g.hits[0]?.score ?? 0;
        const boost = (isRef ? 20 : 0) + (isFirstAid ? 15 : 0);
        return { group: g, rank: topScore + boost };
      })
      .sort((a, b) => b.rank - a.rank);

    const best = scored[0]?.group;
    if (!best || !best.hits.length) return null;

    const topHits = best.hits.slice(0, 2);
    const pages = topHits.map((h) => h.page);
    const printedPages = topHits.map((h) => h.printedPage);
    const pageTexts = await getPageTexts(best.docId, pages);
    if (!pageTexts.length) return null;

    const combined = pageTexts
      .map((pt) => {
        const hit = topHits.find((h) => h.page === pt.page);
        const header = `[Page ${hit?.printedPage ?? pt.page}${hit?.sectionTitle ? ` — ${hit.sectionTitle}` : ""}]`;
        return `${header}\n${pt.text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()}`;
      })
      .join("\n\n")
      .slice(0, 2600);

    if (combined.length < 40) return null;

    const shortName = best.docName.replace(/\.pdf$/i, "");
    const pageStr = printedPages.length === 1 ? `p. ${printedPages[0]}` : `pp. ${printedPages.join(", ")}`;
    return {
      docId: best.docId,
      docName: best.docName,
      pages,
      printedPages,
      excerpt: combined,
      label: `${shortName} (${pageStr})`,
    };
  } catch {
    return null;
  }
}
