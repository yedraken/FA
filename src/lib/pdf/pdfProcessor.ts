// Client-side PDF handling with pdf.js: open, per-page text extraction, page rendering (thumbnails,
// viewer, PNG for vision models) and search-hit highlight boxes. Browser only — import lazily.

import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((m) => {
      // Copied into /public (as .js) by scripts/copy-pdf-worker.mjs on npm install.
      m.GlobalWorkerOptions.workerSrc = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/pdf.worker.min.js`;
      return m;
    });
  }
  return pdfjsPromise;
}

const docCache = new Map<string, Promise<PDFDocumentProxy>>();

/** Opens (and caches by key) a PDF from a Blob. */
export function openPdf(key: string, blob: Blob): Promise<PDFDocumentProxy> {
  let p = docCache.get(key);
  if (!p) {
    p = (async () => {
      const pdfjs = await loadPdfJs();
      const data = new Uint8Array(await blob.arrayBuffer());
      return pdfjs.getDocument({ data }).promise;
    })();
    p.catch(() => docCache.delete(key));
    docCache.set(key, p);
  }
  return p;
}

export function closePdf(key: string): void {
  const p = docCache.get(key);
  docCache.delete(key);
  p?.then((d) => d.loadingTask.destroy()).catch(() => undefined);
}

interface TextItemLike {
  str: string;
  hasEOL?: boolean;
  transform: number[];
  width: number;
  height: number;
}

function isTextItem(x: unknown): x is TextItemLike {
  return !!x && typeof (x as TextItemLike).str === "string" && Array.isArray((x as TextItemLike).transform);
}

/** Page text with line breaks reconstructed from pdf.js EOL markers and vertical jumps. */
export async function getPageText(doc: PDFDocumentProxy, pageNumber: number): Promise<string> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  let out = "";
  let lastY: number | null = null;
  for (const raw of content.items) {
    if (!isTextItem(raw)) continue;
    const y = raw.transform[5];
    if (lastY !== null && Math.abs(y - lastY) > Math.max(2, raw.height * 0.6) && !out.endsWith("\n")) out += "\n";
    out += raw.str;
    if (raw.hasEOL) out += "\n";
    else if (raw.str && !raw.str.endsWith(" ")) out += " ";
    lastY = y;
  }
  page.cleanup();
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/ {2,}/g, " ").trim();
}

export async function renderPageToCanvas(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  targetWidth: number,
): Promise<{ page: PDFPageProxy; scale: number }> {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const scale = targetWidth / base.width;
  const viewport = page.getViewport({ scale: scale * dpr });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
  await page.render({ canvas, viewport }).promise;
  return { page, scale: scale * dpr };
}

/** Rasterises a page to a base64 PNG (no data: prefix) for vision models. */
export async function renderPagePng(doc: PDFDocumentProxy, pageNumber: number, width = 1400): Promise<string> {
  const canvas = document.createElement("canvas");
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
  return canvas.toDataURL("image/png").split(",")[1];
}

/** Rectangles (canvas pixels) of text items containing any of the search terms. */
export async function findTextBoxes(
  page: PDFPageProxy,
  scale: number,
  terms: string[],
): Promise<{ x: number; y: number; w: number; h: number }[]> {
  const needles = terms.map((t) => t.toLowerCase()).filter(Boolean);
  if (!needles.length) return [];
  const viewport = page.getViewport({ scale });
  const content = await page.getTextContent();
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  for (const raw of content.items) {
    if (!isTextItem(raw) || !raw.str.trim()) continue;
    const s = raw.str.toLowerCase();
    if (!needles.some((n) => s.includes(n))) continue;
    const [x0, y0] = viewport.convertToViewportPoint(raw.transform[4], raw.transform[5]);
    const h = Math.hypot(raw.transform[2], raw.transform[3]) * scale;
    boxes.push({ x: x0, y: y0 - h, w: raw.width * scale, h: h * 1.15 });
  }
  return boxes;
}

/** Parses "12-15, 18, 20–22", "1 - 5", or "all" into sorted unique page numbers within 1..max. */
export function parsePageRange(input: string, max: number): number[] {
  const trimmed = input.trim();
  if (!trimmed || max < 1) return [];
  if (/^(all|\*)$/i.test(trimmed)) {
    return Array.from({ length: max }, (_, i) => i + 1);
  }
  const normalized = trimmed.replace(/\bto\b/gi, "-").replace(/\s*([-–—])\s*/g, "$1");
  const pages = new Set<number>();
  for (const part of normalized.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)[-–—](\d+)$/);
    if (m) {
      let a = Number(m[1]);
      let b = Number(m[2]);
      if (a > b) [a, b] = [b, a];
      for (let p = a; p <= Math.min(b, max); p++) if (p >= 1) pages.add(p);
    } else if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p >= 1 && p <= max) pages.add(p);
    }
  }
  return [...pages].sort((x, y) => x - y);
}

export function formatPageList(pages: number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < pages.length) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(j > i ? `${pages[i]}–${pages[j]}` : `${pages[i]}`);
    i = j + 1;
  }
  return out.join(", ");
}

// ---------- Local Zero-AI Embedded Image Extraction from PDFs ----------

export interface ExtractedPdfImage {
  page: number;
  dataUrl: string;
  width: number;
  height: number;
  /** Lightweight fingerprint used to drop repeating logos/watermarks across pages */
  signature?: string;
}

/**
 * Filters out tiny UI icons, header/footer banners, and repeating watermarks/logos
 * (any image signature appearing on >40% of pages when importing ≥3 pages).
 */
export function filterExtractedPdfImages(images: ExtractedPdfImage[], totalPages: number): ExtractedPdfImage[] {
  const minW = 110;
  const minH = 90;
  const sized = images.filter((im) => {
    if (im.width < minW || im.height < minH) return false;
    const ratio = im.width / Math.max(1, im.height);
    if (ratio > 6 || ratio < 0.16) return false;
    return true;
  });

  if (totalPages < 3) return sized;

  const pageCounts = new Map<string, Set<number>>();
  for (const im of sized) {
    const sig = im.signature || `${im.width}x${im.height}:${im.dataUrl.slice(0, 80)}:${im.dataUrl.slice(-40)}`;
    const set = pageCounts.get(sig) ?? new Set<number>();
    set.add(im.page);
    pageCounts.set(sig, set);
  }
  const threshold = Math.max(2, Math.ceil(totalPages * 0.4));
  return sized.filter((im) => {
    const sig = im.signature || `${im.width}x${im.height}:${im.dataUrl.slice(0, 80)}:${im.dataUrl.slice(-40)}`;
    return (pageCounts.get(sig)?.size ?? 0) < threshold;
  });
}

interface PdfImageObjLike {
  width?: number;
  height?: number;
  data?: Uint8ClampedArray | Uint8Array;
  kind?: number; // 1=GRAYSCALE_1BPP, 2=RGB_24BPP, 3=RGBA_32BPP
  bitmap?: ImageBitmap;
}

function pdfImageObjToDataUrl(obj: PdfImageObjLike, maxSide = 1200): { dataUrl: string; width: number; height: number } | null {
  const w0 = obj.bitmap?.width ?? obj.width ?? 0;
  const h0 = obj.bitmap?.height ?? obj.height ?? 0;
  if (w0 < 110 || h0 < 90) return null;
  const ratio = w0 / Math.max(1, h0);
  if (ratio > 6 || ratio < 0.16) return null;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = w0;
  srcCanvas.height = h0;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) return null;

  if (obj.bitmap) {
    srcCtx.drawImage(obj.bitmap, 0, 0, w0, h0);
  } else if (obj.data && obj.data.length > 0) {
    const imgData = srcCtx.createImageData(w0, h0);
    const dst = imgData.data;
    const pixels = w0 * h0;
    if (obj.data.length === pixels * 4) {
      dst.set(obj.data);
    } else if (obj.data.length === pixels * 3) {
      for (let s = 0, d = 0; s < obj.data.length; s += 3, d += 4) {
        dst[d] = obj.data[s];
        dst[d + 1] = obj.data[s + 1];
        dst[d + 2] = obj.data[s + 2];
        dst[d + 3] = 255;
      }
    } else if (obj.data.length === pixels) {
      for (let s = 0, d = 0; s < obj.data.length; s += 1, d += 4) {
        const v = obj.data[s];
        dst[d] = v;
        dst[d + 1] = v;
        dst[d + 2] = v;
        dst[d + 3] = 255;
      }
    } else {
      return null;
    }
    srcCtx.putImageData(imgData, 0, 0);
  } else {
    return null;
  }

  const scale = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const outCanvas = scale < 1 ? document.createElement("canvas") : srcCanvas;
  if (scale < 1) {
    outCanvas.width = w;
    outCanvas.height = h;
    const outCtx = outCanvas.getContext("2d");
    if (!outCtx) return null;
    outCtx.drawImage(srcCanvas, 0, 0, w, h);
  }
  const dataUrl = outCanvas.toDataURL("image/jpeg", 0.88);
  return { dataUrl, width: w, height: h };
}

/**
 * Extracts embedded raster images from a single PDF page locally with pdf.js (0 API tokens).
 * Works directly on selectable-text UWorld, AMBOSS, NBME, and First Aid PDFs.
 */
export async function extractPdfPageImages(doc: PDFDocumentProxy, pageNumber: number): Promise<ExtractedPdfImage[]> {
  const pdfjs = await loadPdfJs();
  const page = await doc.getPage(pageNumber);
  const out: ExtractedPdfImage[] = [];
  const seenNames = new Set<string>();
  try {
    const opList = await page.getOperatorList();
    const { OPS } = pdfjs;
    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
        const name = String(opList.argsArray[i]?.[0] ?? "");
        if (!name || seenNames.has(name)) continue;
        seenNames.add(name);
        try {
          const obj = await new Promise<PdfImageObjLike | null>((resolve) => {
            let settled = false;
            const timer = setTimeout(() => {
              if (!settled) {
                settled = true;
                resolve(null);
              }
            }, 1500);
            const pool = name.startsWith("g_") ? page.commonObjs : page.objs;
            pool.get(name, (val: unknown) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve((val as PdfImageObjLike) ?? null);
            });
          });
          if (!obj) continue;
          const converted = pdfImageObjToDataUrl(obj);
          if (converted) {
            out.push({
              page: pageNumber,
              ...converted,
              signature: `${converted.width}x${converted.height}:${converted.dataUrl.slice(0, 80)}:${converted.dataUrl.slice(-40)}`,
            });
          }
        } catch {
          /* ignore unreadable xobject */
        }
      } else if (fn === OPS.paintInlineImageXObject) {
        const inlineObj = opList.argsArray[i]?.[0] as PdfImageObjLike | undefined;
        if (!inlineObj) continue;
        const converted = pdfImageObjToDataUrl(inlineObj);
        if (converted) {
          out.push({
            page: pageNumber,
            ...converted,
            signature: `${converted.width}x${converted.height}:${converted.dataUrl.slice(0, 80)}:${converted.dataUrl.slice(-40)}`,
          });
        }
      }
    }
  } finally {
    page.cleanup();
  }
  return out;
}
