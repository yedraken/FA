// Client-side PDF handling with pdf.js: open, per-page text extraction, page rendering (thumbnails,
// viewer, PNG for vision models) and search-hit highlight boxes. Browser only — import lazily.
import { memoryBudget } from "../util/device";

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


/** Opens (and caches by key) a PDF from a Blob. The least recently used one is closed past MAX_OPEN_PDFS. */
export function openPdf(key: string, blob: Blob): Promise<PDFDocumentProxy> {
  let p = docCache.get(key);
  if (p) {
    // most recently used goes to the end
    docCache.delete(key);
    docCache.set(key, p);
  }
  if (!p) {
    // Each open PDF keeps its whole file (and pdf.js caches) in memory: 3 on a computer, 1 on a phone.
    while (docCache.size >= memoryBudget().openPdfs) {
      const oldest = docCache.keys().next().value as string | undefined;
      if (oldest == null) break;
      closePdf(oldest);
    }
    p = (async () => {
      const pdfjs = await loadPdfJs();
      const data = new Uint8Array(await blob.arrayBuffer());
      const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
      return pdfjs.getDocument({ data, wasmUrl: `${base}/pdf-wasm/` }).promise;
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

export interface TextItemLike {
  str: string;
  hasEOL?: boolean;
  transform: number[];
  width: number;
  height: number;
}

function isTextItem(x: unknown): x is TextItemLike {
  return !!x && typeof (x as TextItemLike).str === "string" && Array.isArray((x as TextItemLike).transform);
}

/**
 * Coordinate-aware PDF page text reconstruction ($0 API cost):
 * - Groups text spans by visual baseline (Y) and sorts left-to-right (X) within each row.
 * - Detects contiguous multi-column table blocks (2+ wide horizontal gaps across 3+ consecutive rows)
 *   and formats those rows with ` | ` cell separators so dense medical tables stay readable for
 *   both full-text search and AI question generation without mangling normal prose.
 */
export function reconstructPageText(items: readonly TextItemLike[]): string {
  const spans = items
    .filter((it) => it && typeof it.str === "string" && it.str.length > 0 && Array.isArray(it.transform) && it.transform.length >= 6)
    .map((it) => ({
      str: it.str,
      x: Number(it.transform[4]) || 0,
      y: Number(it.transform[5]) || 0,
      w: Math.max(0, Number(it.width) || 0),
      h: Math.max(6, Math.abs(Number(it.height) || Math.hypot(Number(it.transform[2]) || 0, Number(it.transform[3]) || 0) || 10)),
    }));
  if (!spans.length) return "";

  // Group into visual rows (descending Y in PDF coordinate space, tolerance ~0.45 * line height)
  const rows: { y: number; h: number; cells: typeof spans }[] = [];
  for (const s of spans) {
    if (!s.str.trim()) continue;
    let matched: (typeof rows)[number] | undefined;
    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 8); i--) {
      const tol = Math.max(2.5, Math.min(rows[i].h, s.h) * 0.45);
      if (Math.abs(rows[i].y - s.y) <= tol) {
        matched = rows[i];
        break;
      }
    }
    if (matched) {
      matched.cells.push(s);
    } else {
      rows.push({ y: s.y, h: s.h, cells: [s] });
    }
  }
  if (!rows.length) return "";

  // Sort rows top-to-bottom (higher Y first in PDF coordinates) and cells left-to-right
  rows.sort((a, b) => b.y - a.y);

  interface BuiltRow {
    y: number;
    h: number;
    columns: string[];
    plain: string;
  }

  const built: BuiltRow[] = rows.map((row) => {
    row.cells.sort((a, b) => a.x - b.x);
    const cols: string[] = [];
    let curCol = "";
    let prevRight = -Infinity;
    let avgCharW = 5;
    let totalChars = 0;
    let totalW = 0;
    for (const c of row.cells) {
      if (c.str.length > 0 && c.w > 0) {
        totalChars += c.str.length;
        totalW += c.w;
      }
    }
    if (totalChars > 0) avgCharW = Math.max(3, Math.min(12, totalW / totalChars));

    for (const c of row.cells) {
      const gap = prevRight === -Infinity ? 0 : c.x - prevRight;
      const colGapThreshold = Math.max(22, avgCharW * 4.2);
      if (prevRight !== -Infinity && gap >= colGapThreshold && curCol.trim()) {
        cols.push(curCol.trim().replace(/\s{2,}/g, " "));
        curCol = c.str;
      } else {
        const needsSpace =
          prevRight !== -Infinity &&
          gap > Math.max(1.2, avgCharW * 0.28) &&
          curCol.length > 0 &&
          !curCol.endsWith(" ") &&
          !c.str.startsWith(" ");
        curCol += (needsSpace ? " " : "") + c.str;
      }
      prevRight = Math.max(prevRight, c.x + (c.w || c.str.length * avgCharW));
    }
    if (curCol.trim()) cols.push(curCol.trim().replace(/\s{2,}/g, " "));
    return { y: row.y, h: row.h, columns: cols, plain: cols.join(" ") };
  });

  // Mark runs of >= 3 consecutive rows that have >= 2 columns as structured table rows
  const isTableRow = new Array<boolean>(built.length).fill(false);
  let i = 0;
  while (i < built.length) {
    if (built[i].columns.length >= 2) {
      let j = i;
      while (j < built.length && built[j].columns.length >= 2) j++;
      if (j - i >= 3) {
        for (let k = i; k < j; k++) isTableRow[k] = true;
      }
      i = j;
    } else {
      i++;
    }
  }

  const lines: string[] = [];
  for (let idx = 0; idx < built.length; idx++) {
    const row = built[idx];
    if (idx > 0) {
      const prev = built[idx - 1];
      const vGap = prev.y - row.y;
      // Preserve paragraph breaks when vertical spacing is notably larger than line height
      if (vGap > Math.max(16, prev.h * 1.9) && !(isTableRow[idx] && isTableRow[idx - 1])) {
        lines.push("");
      }
    }
    if (isTableRow[idx]) {
      lines.push(`| ${row.columns.join(" | ")} |`);
    } else {
      lines.push(row.plain);
    }
  }

  return lines
    .join("\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Page text with coordinate-aware line breaks and local table column preservation. */
export async function getPageText(doc: PDFDocumentProxy, pageNumber: number): Promise<string> {
  const page = await doc.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    const items: TextItemLike[] = [];
    for (const raw of content.items) {
      if (isTextItem(raw)) items.push(raw);
    }
    return reconstructPageText(items);
  } finally {
    page.cleanup();
  }
}

export async function renderPageToCanvas(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  targetWidth: number,
): Promise<{ page: PDFPageProxy; scale: number }> {
  const page = await doc.getPage(pageNumber);
  try {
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
  } catch (e) {
    page.cleanup();
    throw e;
  }
}

/** Rasterises a page to a base64 PNG (no data: prefix) for vision models. */
export async function renderPagePng(doc: PDFDocumentProxy, pageNumber: number, width = 1400): Promise<string> {
  const canvas = document.createElement("canvas");
  const page = await doc.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    await page.render({ canvas, viewport }).promise;
    return canvas.toDataURL("image/png").split(",")[1];
  } finally {
    page.cleanup();
    // free the bitmap now rather than whenever the GC gets to it (matters over hundreds of pages)
    canvas.width = 0;
    canvas.height = 0;
  }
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

/**
 * Extracts readable text intersecting a normalized (0..1) rectangle on a PDF page.
 * Used by the interactive PDF highlighter so drag-highlights capture the exact underlying passage.
 */
export async function extractTextInNormalizedRect(
  doc: PDFDocumentProxy,
  pageNumber: number,
  rect: { x: number; y: number; w: number; h: number },
): Promise<string> {
  const page = await doc.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const rx0 = rect.x * viewport.width;
    const ry0 = rect.y * viewport.height;
    const rx1 = (rect.x + rect.w) * viewport.width;
    const ry1 = (rect.y + rect.h) * viewport.height;
    const matched: TextItemLike[] = [];
    for (const raw of content.items) {
      if (!isTextItem(raw) || !raw.str.trim()) continue;
      const [x0, y0] = viewport.convertToViewportPoint(raw.transform[4], raw.transform[5]);
      const h = Math.max(6, Math.hypot(raw.transform[2], raw.transform[3]));
      const bx0 = x0;
      const by0 = y0 - h;
      const bx1 = x0 + Math.max(raw.width, 4);
      const by1 = y0 + h * 0.2;
      // Intersection test with small vertical tolerance
      const intersects = bx1 >= rx0 && bx0 <= rx1 && by1 >= ry0 && by0 <= ry1;
      if (intersects) matched.push(raw);
    }
    return reconstructPageText(matched);
  } catch {
    return "";
  } finally {
    page.cleanup();
  }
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
  /** Vertical position on the page as fractions from the top (0 = top edge, 1 = bottom), when known */
  yTop?: number;
  yBottom?: number;
  /** Normalized [x1, y1, x2, y2] page bounding box (0..1 top-left origin) when known */
  bbox?: [number, number, number, number];
  /** How this figure was pulled from the PDF (embedded raster vs vector pathway/cartoon vs AI box crop) */
  sourceKind?: "raster" | "vector_diagram" | "ai_diagram";
  /** Where an embedded image is drawn on the page, normalized [x0, y0, x1, y1] (only with `withPageBox`) */
  pageBox?: [number, number, number, number];
}

/** Normalized page rectangle [x0, y0, x1, y1] (top-left origin) of the unit-square image drawn with `ctm`. */
export function imagePageBox(ctm: number[], view: number[]): [number, number, number, number] | null {
  const [a, b, c, d, e, f] = ctm;
  const xs = [e, a + e, c + e, a + c + e];
  const ys = [f, b + f, d + f, b + d + f];
  const [vx0, vy0, vx1, vy1] = view;
  const vw = vx1 - vx0;
  const vh = vy1 - vy0;
  if (!(vw > 0) || !(vh > 0) || [...xs, ...ys].some((v) => !Number.isFinite(v))) return null;
  const cl = (v: number) => Math.min(1, Math.max(0, v));
  return [cl((Math.min(...xs) - vx0) / vw), cl((vy1 - Math.max(...ys)) / vh), cl((Math.max(...xs) - vx0) / vw), cl((vy1 - Math.min(...ys)) / vh)];
}

type Mat = [number, number, number, number, number, number];
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
function mul(m: Mat, n: Mat): Mat {
  // m applied after n (pdf.js / canvas convention: ctm = ctm × n)
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** Top/bottom of the unit-square image drawn with `ctm`, as fractions from the top of the page box `view`. */
export function imageVerticalSpan(ctm: number[], view: number[]): { yTop: number; yBottom: number } | null {
  const [, b, , d, , f] = ctm;
  const ys = [f, b + f, d + f, b + d + f];
  const [, y0, , y1] = view;
  const h = y1 - y0;
  if (!(h > 0) || ys.some((y) => !Number.isFinite(y))) return null;
  const frac = (y: number) => Math.min(1, Math.max(0, (y1 - y) / h));
  return { yTop: frac(Math.max(...ys)), yBottom: frac(Math.min(...ys)) };
}

/**
 * Fraction from the top of the page at which the text line containing `needle` ends (its baseline),
 * e.g. the last answer option — figures drawn below it belong to the explanation.
 */
export async function findTextBottomOnPage(doc: PDFDocumentProxy, pageNumber: number, needle: string): Promise<number | null> {
  const key = needle.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 24);
  if (key.length < 3) return null;
  const page = await doc.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    const [, y0, , y1] = page.view;
    let best: number | null = null;
    // Walk lines so options split across several text items still match.
    let line = "";
    let lineY: number | null = null;
    const flush = () => {
      if (lineY != null && line.replace(/\s+/g, " ").toLowerCase().includes(key)) {
        const frac = (y1 - lineY) / (y1 - y0);
        best = best == null ? frac : Math.max(best, frac);
      }
    };
    for (const raw of content.items) {
      if (!isTextItem(raw)) continue;
      const y = raw.transform[5];
      if (lineY != null && Math.abs(y - lineY) > Math.max(2, raw.height * 0.6)) {
        flush();
        line = "";
      }
      lineY = y;
      line += raw.str + " ";
    }
    flush();
    return best;
  } finally {
    page.cleanup();
  }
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

function pdfImageObjToDataUrl(obj: PdfImageObjLike, maxSide = 1200, quality = 0.88): { dataUrl: string; width: number; height: number } | null {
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

  const scale0 = Math.min(1, maxSide / Math.max(w0, h0));
  if (obj.bitmap) {
    // draw the decoded bitmap straight at the final size — no full-size copy (a scanned page can be 50+ MB decoded)
    srcCanvas.width = Math.max(1, Math.round(w0 * scale0));
    srcCanvas.height = Math.max(1, Math.round(h0 * scale0));
    srcCtx.drawImage(obj.bitmap, 0, 0, srcCanvas.width, srcCanvas.height);
    const dataUrl = srcCanvas.toDataURL("image/jpeg", quality);
    const out = { dataUrl, width: srcCanvas.width, height: srcCanvas.height };
    srcCanvas.width = srcCanvas.height = 0;
    return out;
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
  const dataUrl = outCanvas.toDataURL("image/jpeg", quality);
  // free both bitmaps straight away (a page of a scanned book can be tens of MB decoded)
  srcCanvas.width = srcCanvas.height = 0;
  outCanvas.width = outCanvas.height = 0;
  return { dataUrl, width: w, height: h };
}

/**
 * Extracts embedded raster images from a single PDF page locally with pdf.js (0 API tokens).
 * Works directly on selectable-text UWorld, AMBOSS, NBME, and First Aid PDFs.
 */
export async function extractPdfPageImages(
  doc: PDFDocumentProxy,
  pageNumber: number,
  /** Page screenshots meant for reading are kept at full size and higher quality. */
  opts: { maxSide?: number; quality?: number; withPageBox?: boolean } = {},
): Promise<ExtractedPdfImage[]> {
  const pdfjs = await loadPdfJs();
  const page = await doc.getPage(pageNumber);
  const out: ExtractedPdfImage[] = [];
  const seenNames = new Set<string>();
  try {
    const opList = await page.getOperatorList();
    const { OPS } = pdfjs;
    const view = page.view;
    // Track the current transformation matrix so each image gets its position on the page.
    let ctm: Mat = IDENTITY;
    const stack: Mat[] = [];
    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i] as unknown[] | null;
      if (fn === OPS.save) {
        stack.push(ctm);
        continue;
      }
      if (fn === OPS.restore) {
        ctm = stack.pop() ?? IDENTITY;
        continue;
      }
      if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = mul(ctm, args.slice(0, 6).map(Number) as Mat);
        continue;
      }
      if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        const m = Array.isArray(args?.[0]) ? (args![0] as number[]) : null;
        if (m && m.length >= 6) ctm = mul(ctm, m.slice(0, 6).map(Number) as Mat);
        continue;
      }
      if (fn === OPS.paintFormXObjectEnd) {
        ctm = stack.pop() ?? IDENTITY;
        continue;
      }
      const isPaint = fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat || fn === OPS.paintInlineImageXObject;
      const span = isPaint ? imageVerticalSpan(ctm, view) : null;
      const pageBox = isPaint && opts.withPageBox ? imagePageBox(ctm, view) : null;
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
          const converted = pdfImageObjToDataUrl(obj, opts.maxSide, opts.quality);
          if (converted) {
            out.push({
              page: pageNumber,
              ...converted,
              ...(span ?? {}),
              ...(pageBox ? { pageBox } : {}),
              signature: `${converted.width}x${converted.height}:${converted.dataUrl.slice(0, 80)}:${converted.dataUrl.slice(-40)}`,
            });
          }
        } catch {
          /* ignore unreadable xobject */
        }
      } else if (fn === OPS.paintInlineImageXObject) {
        const inlineObj = opList.argsArray[i]?.[0] as PdfImageObjLike | undefined;
        if (!inlineObj) continue;
        const converted = pdfImageObjToDataUrl(inlineObj, opts.maxSide, opts.quality);
        if (converted) {
          out.push({
            page: pageNumber,
            ...converted,
            ...(span ?? {}),
            ...(pageBox ? { pageBox } : {}),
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

export interface NormGraphicBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ops?: number;
}

function boxOverlapRatio(a: [number, number, number, number], b: [number, number, number, number]): number {
  const ix1 = Math.max(a[0], b[0]);
  const iy1 = Math.max(a[1], b[1]);
  const ix2 = Math.min(a[2], b[2]);
  const iy2 = Math.min(a[3], b[3]);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const areaA = Math.max(1e-6, (a[2] - a[0]) * (a[3] - a[1]));
  const areaB = Math.max(1e-6, (b[2] - b[0]) * (b[3] - b[1]));
  return Math.max(inter / Math.min(areaA, areaB), inter / (areaA + areaB - inter));
}

/**
 * Pure clustering algorithm that groups nearby PDF vector drawing primitives (arrows, ovals,
 * cartoon paths, callout boxes, small sub-icons) into cohesive pathway / diagram regions [x1, y1, x2, y2].
 * Filters out full-page background rectangles, thin divider lines, and regions already captured as raster images.
 */
export function clusterVectorGraphicBoxes(
  rawBoxes: readonly NormGraphicBox[],
  opts?: {
    existingBoxes?: readonly [number, number, number, number][];
    padX?: number;
    padY?: number;
    minWidth?: number;
    minHeight?: number;
    maxClusters?: number;
  },
): [number, number, number, number][] {
  const padX = opts?.padX ?? 0.04;
  const padY = opts?.padY ?? 0.035;
  const minW = opts?.minWidth ?? 0.14;
  const minH = opts?.minHeight ?? 0.09;
  const maxClusters = opts?.maxClusters ?? 6;
  const existing = opts?.existingBoxes ?? [];

  // 1. Clean & discard full-page backgrounds, page borders, and thin horizontal/vertical rules
  const filtered: { x1: number; y1: number; x2: number; y2: number; ops: number }[] = [];
  for (const b of rawBoxes) {
    const x1 = Math.max(0, Math.min(1, Math.min(b.x1, b.x2)));
    const y1 = Math.max(0, Math.min(1, Math.min(b.y1, b.y2)));
    const x2 = Math.max(0, Math.min(1, Math.max(b.x1, b.x2)));
    const y2 = Math.max(0, Math.min(1, Math.max(b.y1, b.y2)));
    const w = x2 - x1;
    const h = y2 - y1;
    // Ignore full-page background fills or margins
    if (w > 0.88 && h > 0.82) continue;
    // Ignore thin horizontal divider rules (e.g. header/footer separator lines)
    if (h < 0.006 && w > 0.35) continue;
    // Ignore thin vertical column dividers
    if (w < 0.006 && h > 0.45) continue;
    // Ignore degenerate specks
    if (w < 0.002 && h < 0.002) continue;
    filtered.push({ x1, y1, x2, y2, ops: Math.max(1, b.ops ?? 1) });
  }
  if (!filtered.length) return [];

  // 2. Agglomerative overlap/proximity clustering until fixed point
  const clusters = filtered.map((b) => ({ ...b }));
  let mergedAny = true;
  let guard = 0;
  while (mergedAny && guard < 12) {
    mergedAny = false;
    guard++;
    for (let i = 0; i < clusters.length; i++) {
      const a = clusters[i];
      if (!a) continue;
      for (let j = i + 1; j < clusters.length; j++) {
        const b = clusters[j];
        if (!b) continue;
        const nearX = a.x1 - padX <= b.x2 && b.x1 - padX <= a.x2;
        const nearY = a.y1 - padY <= b.y2 && b.y1 - padY <= a.y2;
        if (nearX && nearY) {
          a.x1 = Math.min(a.x1, b.x1);
          a.y1 = Math.min(a.y1, b.y1);
          a.x2 = Math.max(a.x2, b.x2);
          a.y2 = Math.max(a.y2, b.y2);
          a.ops += b.ops;
          clusters.splice(j, 1);
          j--;
          mergedAny = true;
        }
      }
    }
  }

  // 3. Keep diagram-sized multi-op clusters, add slight label margin, and deduplicate against raster images
  const out: [number, number, number, number][] = [];
  for (const c of clusters) {
    const w = c.x2 - c.x1;
    const h = c.y2 - c.y1;
    const area = w * h;
    if (w < minW || h < minH) continue;
    if (area > 0.86) continue;
    // Require either rich vector complexity (>= 5 ops) or meaningful standalone diagram box
    if (c.ops < 5 && area < 0.04) continue;
    // Expand slightly to keep surrounding text labels / axis titles inside the crop
    const box: [number, number, number, number] = [
      Math.max(0, c.x1 - 0.022),
      Math.max(0, c.y1 - 0.022),
      Math.min(1, c.x2 + 0.022),
      Math.min(1, c.y2 + 0.022),
    ];
    if (existing.some((ex) => boxOverlapRatio(box, ex) >= 0.55)) continue;
    if (out.some((prev) => boxOverlapRatio(box, prev) >= 0.6)) continue;
    out.push(box);
  }

  return out
    .sort((a, b) => a[1] - b[1] || a[0] - b[0])
    .slice(0, maxClusters);
}

function transformPt(m: Mat, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * Detects and crops vector-drawn pathways, flowcharts, graphs, and cartoon diagrams on a PDF page
 * by clustering PDF vector operator bounding boxes and cropping from a single rendered page canvas.
 */
export async function extractPdfVectorDiagramRegions(
  doc: PDFDocumentProxy,
  pageNumber: number,
  opts?: {
    existingBoxes?: readonly [number, number, number, number][];
    renderWidth?: number;
    /** Told how much drawing the page has: vector shapes (rules, boxes, paths) and painted images. */
    onStats?: (s: { graphicBoxes: number; images: number }) => void;
  },
): Promise<ExtractedPdfImage[]> {
  const pdfjs = await loadPdfJs();
  const page = await doc.getPage(pageNumber);
  let regions: [number, number, number, number][] = [];
  let imageOps = 0;
  try {
    const opList = await page.getOperatorList();
    const { OPS } = pdfjs;
    const [vx0, vy0, vx1, vy1] = page.view;
    const vw = Math.max(1, vx1 - vx0);
    const vh = Math.max(1, vy1 - vy0);

    const toNormBox = (pts: [number, number][], ops = 1): NormGraphicBox | null => {
      if (!pts.length) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [px, py] of pts) {
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      if (!Number.isFinite(minX)) return null;
      // PDF Y axis is bottom-up; convert to top-down normalized [0..1]
      return {
        x1: (minX - vx0) / vw,
        y1: (vy1 - maxY) / vh,
        x2: (maxX - vx0) / vw,
        y2: (vy1 - minY) / vh,
        ops,
      };
    };

    const rawBoxes: NormGraphicBox[] = [];
    let ctm: Mat = IDENTITY;
    const stack: Mat[] = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i] as unknown[] | null;

      if (fn === OPS.save) {
        stack.push(ctm);
        continue;
      }
      if (fn === OPS.restore) {
        ctm = stack.pop() ?? IDENTITY;
        continue;
      }
      if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = mul(ctm, args.slice(0, 6).map(Number) as Mat);
        continue;
      }
      if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        const m = Array.isArray(args?.[0]) ? (args![0] as number[]) : null;
        if (m && m.length >= 6) ctm = mul(ctm, m.slice(0, 6).map(Number) as Mat);
        continue;
      }
      if (fn === OPS.paintFormXObjectEnd) {
        ctm = stack.pop() ?? IDENTITY;
        continue;
      }

      if (fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
        const [x, y, w, h] = args.map(Number);
        const box = toNormBox(
          [
            transformPt(ctm, x, y),
            transformPt(ctm, x + w, y),
            transformPt(ctm, x, y + h),
            transformPt(ctm, x + w, y + h),
          ],
          1,
        );
        if (box) rawBoxes.push(box);
      } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
        const opsArr = Array.isArray(args[0]) ? (args[0] as number[]) : [];
        const coords = Array.isArray(args[1]) || ArrayBuffer.isView(args[1]) ? Array.from(args[1] as ArrayLike<number>) : [];
        const pts: [number, number][] = [];
        let ci = 0;
        for (const subOp of opsArr) {
          if (subOp === OPS.moveTo || subOp === OPS.lineTo) {
            if (ci + 1 < coords.length) pts.push(transformPt(ctm, Number(coords[ci]), Number(coords[ci + 1])));
            ci += 2;
          } else if (subOp === OPS.curveTo) {
            for (let k = 0; k < 3 && ci + 1 < coords.length; k++, ci += 2) {
              pts.push(transformPt(ctm, Number(coords[ci]), Number(coords[ci + 1])));
            }
          } else if (subOp === OPS.curveTo2 || subOp === OPS.curveTo3) {
            for (let k = 0; k < 2 && ci + 1 < coords.length; k++, ci += 2) {
              pts.push(transformPt(ctm, Number(coords[ci]), Number(coords[ci + 1])));
            }
          } else if (subOp === OPS.rectangle) {
            if (ci + 3 < coords.length) {
              const rx = Number(coords[ci]);
              const ry = Number(coords[ci + 1]);
              const rw = Number(coords[ci + 2]);
              const rh = Number(coords[ci + 3]);
              pts.push(
                transformPt(ctm, rx, ry),
                transformPt(ctm, rx + rw, ry),
                transformPt(ctm, rx, ry + rh),
                transformPt(ctm, rx + rw, ry + rh),
              );
            }
            ci += 4;
          }
        }
        const box = toNormBox(pts, Math.max(1, opsArr.length));
        if (box) rawBoxes.push(box);
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintImageXObjectRepeat ||
        fn === OPS.paintInlineImageXObject
      ) {
        // Include small sub-icons (e.g., cartoon cells/organelles inside a composite pathway figure)
        imageOps++;
        const box = toNormBox(
          [
            transformPt(ctm, 0, 0),
            transformPt(ctm, 1, 0),
            transformPt(ctm, 0, 1),
            transformPt(ctm, 1, 1),
          ],
          3,
        );
        if (box) rawBoxes.push(box);
      }
    }

    regions = clusterVectorGraphicBoxes(rawBoxes, { existingBoxes: opts?.existingBoxes });
    opts?.onStats?.({ graphicBoxes: Math.max(0, rawBoxes.length - imageOps), images: imageOps });
  } finally {
    page.cleanup();
  }

  if (!regions.length) return [];

  // Render the page once at crisp resolution and crop every detected pathway / cartoon diagram
  const pageB64 = await renderPagePng(doc, pageNumber, opts?.renderWidth ?? 1500);
  const pageUrl = `data:image/png;base64,${pageB64}`;
  const { cropDataUrl } = await import("../import/figures");
  const out: ExtractedPdfImage[] = [];
  for (const box of regions) {
    try {
      const cropped = await cropDataUrl(pageUrl, box);
      if (cropped.width < 120 || cropped.height < 90) continue;
      out.push({
        page: pageNumber,
        dataUrl: cropped.dataUrl,
        width: cropped.width,
        height: cropped.height,
        yTop: box[1],
        yBottom: box[3],
        bbox: box,
        sourceKind: "vector_diagram",
        signature: `vec:${cropped.width}x${cropped.height}:${box.map((n) => n.toFixed(2)).join(",")}`,
      });
    } catch {
      /* skip uncroppable region */
    }
  }
  return out;
}
