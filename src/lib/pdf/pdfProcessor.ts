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

/** Parses "12-15, 18, 20–22" into sorted unique page numbers within 1..max. */
export function parsePageRange(input: string, max: number): number[] {
  const pages = new Set<number>();
  for (const part of input.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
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
