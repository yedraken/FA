// On-device OCR (Windows app: the OCR engine built into Windows) for page images. Free and fast, so it reads
// every page first; the vision model is then only needed where on-device OCR can't be trusted:
//   - pages with answer choices (the ✓ key mark and struck-through choices only show in the picture),
//   - pages OCR couldn't read, and pages whose text still doesn't parse.
// Figures on OCR-read pages are found locally too: blocks of picture (not text) between the text lines.

import type { BBox } from "./figures";

export interface OcrLine {
  /** text */
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** number of words */
  n?: number;
}

export interface LocalOcrPage {
  width: number;
  height: number;
  lines: OcrLine[];
}

interface OcrBridge {
  ocrStatus?: () => Promise<{ available: boolean; lang?: string; maxDim?: number; reason?: string }>;
  ocrImages?: (images: { id: string; dataUrl: string }[]) => Promise<({ id: string; error: string } | ({ id: string } & LocalOcrPage))[]>;
}

function bridge(): OcrBridge | undefined {
  const g = globalThis as { faNative?: OcrBridge; __faLocalOcr?: OcrBridge };
  if (g.faNative?.ocrImages) return g.faNative;
  return g.__faLocalOcr;
}

let statusCache: Promise<{ available: boolean; lang?: string; maxDim: number; reason?: string }> | null = null;

/** Is on-device OCR available here? (Checked once.) */
export function localOcrStatus(): Promise<{ available: boolean; lang?: string; maxDim: number; reason?: string }> {
  const b = bridge();
  if (!b?.ocrStatus) return Promise.resolve({ available: false, maxDim: 0, reason: "only in the Windows app" });
  statusCache ??= b
    .ocrStatus()
    .then((s) => ({ ...s, maxDim: s.maxDim || 2600 }))
    .catch((e: Error) => ({ available: false, maxDim: 0, reason: e.message }));
  return statusCache;
}

const OCR_PREF_KEY = "fa_import_local_ocr";
/** User preference (Import → options): read pages on this PC first. Default on. */
export function localOcrEnabled(): boolean {
  try {
    return localStorage.getItem(OCR_PREF_KEY) !== "0";
  } catch {
    return true;
  }
}
export function setLocalOcrEnabled(on: boolean) {
  try {
    localStorage.setItem(OCR_PREF_KEY, on ? "1" : "0");
  } catch {
    /* no storage */
  }
}

async function shrinkTo(dataUrl: string, maxDim: number): Promise<{ dataUrl: string; scale: number }> {
  if (typeof document === "undefined") return { dataUrl, scale: 1 };
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("image didn't load"));
    i.src = dataUrl;
  });
  const big = Math.max(img.naturalWidth, img.naturalHeight);
  if (big <= maxDim) return { dataUrl, scale: 1 };
  const s = maxDim / big;
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * s);
  c.height = Math.round(img.naturalHeight * s);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return { dataUrl: c.toDataURL("image/png"), scale: s };
}

/**
 * Reads page images on this device. Returns one entry per input (an Error for pages it couldn't read).
 * Batches of 12 images per OCR process, 3 processes at once.
 */
export async function recognizePages(
  images: { id: string; dataUrl: string }[],
  opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<Map<string, LocalOcrPage | Error>> {
  const out = new Map<string, LocalOcrPage | Error>();
  const b = bridge();
  const st = await localOcrStatus();
  if (!b?.ocrImages || !st.available) {
    for (const im of images) out.set(im.id, new Error(`on-device OCR unavailable (${st.reason ?? "no bridge"})`));
    return out;
  }
  const batches: { id: string; dataUrl: string }[][] = [];
  for (let i = 0; i < images.length; i += 12) batches.push(images.slice(i, i + 12));
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < batches.length && !opts.signal?.aborted) {
      const batch = batches[next++];
      const prepared = await Promise.all(batch.map(async (im) => ({ id: im.id, ...(await shrinkTo(im.dataUrl, st.maxDim).catch(() => ({ dataUrl: im.dataUrl, scale: 1 }))) })));
      try {
        const res = await b.ocrImages!(prepared.map((p) => ({ id: p.id, dataUrl: p.dataUrl })));
        for (const r of res) {
          if ("error" in r) {
            out.set(r.id, new Error(r.error));
            continue;
          }
          // map coordinates back to the original image size
          const s = prepared.find((p) => p.id === r.id)?.scale ?? 1;
          const k = 1 / s;
          out.set(r.id, {
            width: Math.round(r.width * k),
            height: Math.round(r.height * k),
            lines: (r.lines ?? []).map((l) => ({ ...l, x: l.x * k, y: l.y * k, w: l.w * k, h: l.h * k })),
          });
        }
      } catch (e) {
        for (const im of batch) if (!out.has(im.id)) out.set(im.id, e as Error);
      }
      done += batch.length;
      opts.onProgress?.(done);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  for (const im of images) if (!out.has(im.id)) out.set(im.id, new Error("not read"));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Text

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const inside = (l: OcrLine, b: BBox, W: number, H: number) => {
  const cx = (l.x + l.w / 2) / W;
  const cy = (l.y + l.h / 2) / H;
  return cx >= b[0] && cx <= b[2] && cy >= b[1] && cy <= b[3];
};

/**
 * Plain text in reading order, with a blank line where the gap between lines is larger than usual (paragraphs).
 * Lines inside figure boxes (labels, table cells drawn as a picture) are left out — the figure is cropped instead.
 */
export function ocrPageText(page: LocalOcrPage, figureBoxes: BBox[] = []): string {
  const lines = page.lines.filter((l) => l.t.trim() && !figureBoxes.some((b) => inside(l, b, page.width, page.height)));
  if (!lines.length) return "";
  const mh = median(lines.map((l) => l.h)) || 12;
  const out: string[] = [];
  let prev: OcrLine | null = null;
  for (const l of lines) {
    if (prev && l.y - (prev.y + prev.h) > mh * 0.9) out.push("");
    out.push(l.t.trim());
    prev = l;
  }
  return out.join("\n");
}

const OPTION_LINE = /^\W{0,3}[A-H]\s?[.)]\s*\S/;
/** Answer choices on this page? (Then the vision model reads it — the ✓ key mark and strike-outs are only in the picture.) */
export function hasAnswerChoices(page: LocalOcrPage): boolean {
  const letters = new Set(page.lines.map((l) => OPTION_LINE.exec(l.t.trim())?.[0].replace(/[^A-H]/g, "")).filter(Boolean));
  return letters.size >= 3;
}

const EXPLANATION_HEADING = /^\W{0,3}(explanation|educational objective|answer\s*(?:&|and)?\s*explanation)\b/i;

/** Where each picture region sits: question stem or explanation (from the "Explanation" heading and answer choices). */
export function placementFor(page: LocalOcrPage, yTop: number, carried: "stem" | "explanation" | undefined): "stem" | "explanation" | undefined {
  let mode = hasAnswerChoices(page) ? "stem" : carried;
  for (const l of page.lines) {
    if (l.y > yTop) break;
    if (EXPLANATION_HEADING.test(l.t.trim())) mode = "explanation";
  }
  return mode as "stem" | "explanation" | undefined;
}

/** Mode at the bottom of the page, carried onto the next page. */
export function placementAtEnd(page: LocalOcrPage, carried: "stem" | "explanation" | undefined) {
  return placementFor(page, Infinity, carried);
}

// ---------------------------------------------------------------------------------------------
// Figures: picture blocks between text lines

/**
 * Finds picture regions in a page image (RGBA pixels): everything that differs from the background after the
 * OCR'd text lines are masked out, grouped into blocks. Small bits (radio buttons, icons, rules) are ignored, as is
 * anything in the top/bottom 7% (app toolbars). Text lines overlapping a block (labels) are included in its box.
 */
export interface ChromeMask {
  w: number;
  h: number;
  /** 1 = the same pixels on most pages (app toolbars, side panels, scrollbars) */
  mask: Uint8Array;
}

/**
 * Pixels that look the same on most pages of a screenshot PDF are the app's frame (toolbars, question list, scroll
 * bars), never a figure. Built from small greyscale copies of a sample of pages (all the same size).
 */
export function chromeFromGray(thumbs: Uint8Array[], w: number, h: number): ChromeMask | null {
  if (thumbs.length < 5) return null;
  const mask = new Uint8Array(w * h);
  const vals = new Array<number>(thumbs.length);
  const meds = new Uint8Array(w * h);
  const steady = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    for (let k = 0; k < thumbs.length; k++) vals[k] = thumbs[k][i];
    vals.sort((a, b) => a - b);
    const med = vals[vals.length >> 1];
    meds[i] = med;
    let same = 0;
    for (const v of vals) if (Math.abs(v - med) <= 8) same++;
    steady[i] = same >= thumbs.length * 0.7 ? 1 : 0;
  }
  // the page background is steady too, but it's not chrome (a figure can appear anywhere on it)
  const hist = new Map<number, number>();
  for (const m of meds) hist.set(m >> 3, (hist.get(m >> 3) ?? 0) + 1);
  const bg = ([...hist.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 31) * 8 + 4;
  for (let i = 0; i < w * h; i++) if (steady[i] && Math.abs(meds[i] - bg) > 12) mask[i] = 1;
  // grow by one cell so anti-aliased edges of the frame go too
  const grown = new Uint8Array(mask);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x])
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const yy = y + dy;
            const xx = x + dx;
            if (yy >= 0 && yy < h && xx >= 0 && xx < w) grown[yy * w + xx] = 1;
          }
  return { w, h, mask: grown };
}

export function figureRegionsFromPixels(rgba: Uint8ClampedArray, W: number, H: number, lines: OcrLine[], chrome?: ChromeMask | null): BBox[] {
  // background = most common colour (quantised) on a sparse grid
  const hist = new Map<number, number>();
  for (let y = 0; y < H; y += 7)
    for (let x = 0; x < W; x += 7) {
      const i = (y * W + x) * 4;
      const k = ((rgba[i] >> 4) << 8) | ((rgba[i + 1] >> 4) << 4) | (rgba[i + 2] >> 4);
      hist.set(k, (hist.get(k) ?? 0) + 1);
    }
  const bgKey = [...hist.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0xfff;
  const bg = [((bgKey >> 8) & 15) * 16 + 8, ((bgKey >> 4) & 15) * 16 + 8, (bgKey & 15) * 16 + 8];
  const mask = new Uint8Array(W * H);
  const y0 = Math.floor(H * 0.07);
  const y1 = Math.ceil(H * 0.93);
  for (let y = y0; y < y1; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (chrome && chrome.mask[Math.min(chrome.h - 1, Math.floor((y * chrome.h) / H)) * chrome.w + Math.min(chrome.w - 1, Math.floor((x * chrome.w) / W))]) continue;
      if (Math.abs(rgba[i] - bg[0]) > 40 || Math.abs(rgba[i + 1] - bg[1]) > 40 || Math.abs(rgba[i + 2] - bg[2]) > 40) mask[y * W + x] = 1;
    }
  // mask out text lines (slightly padded)
  for (const l of lines) {
    const pad = Math.max(2, l.h * 0.3);
    const xa = Math.max(0, Math.floor(l.x - pad));
    const xb = Math.min(W, Math.ceil(l.x + l.w + pad));
    const ya = Math.max(0, Math.floor(l.y - pad));
    const yb = Math.min(H, Math.ceil(l.y + l.h + pad));
    for (let y = ya; y < yb; y++) mask.fill(0, y * W + xa, y * W + xb);
  }
  // rows with picture content → bands (gaps ≤ 14px bridged)
  const rowMin = Math.max(4, Math.round(W * 0.01));
  const rowHas = new Array(H).fill(false);
  for (let y = y0; y < y1; y++) {
    let c = 0;
    for (let x = 0; x < W; x++) c += mask[y * W + x];
    rowHas[y] = c >= rowMin;
  }
  const bands: [number, number][] = [];
  let start = -1;
  let lastOn = -100;
  for (let y = y0; y < y1; y++) {
    if (rowHas[y]) {
      if (start < 0 || y - lastOn > 14) {
        if (start >= 0) bands.push([start, lastOn]);
        start = y;
      }
      lastOn = y;
    }
  }
  if (start >= 0) bands.push([start, lastOn]);
  const seeds: [number, number, number, number][] = [];
  for (const [ya, yb] of bands) {
    if (yb - ya < 50) continue;
    // columns with content inside the band → blocks side by side (gaps > 40px split)
    const colHas: boolean[] = new Array(W).fill(false);
    for (let x = 0; x < W; x++) {
      let c = 0;
      for (let y = ya; y <= yb && c < 2; y++) c += mask[y * W + x];
      colHas[x] = c >= 2;
    }
    let xs = -1;
    let lastX = -100;
    const runs: [number, number][] = [];
    for (let x = 0; x < W; x++) {
      if (!colHas[x]) continue;
      if (xs < 0 || x - lastX > 40) {
        if (xs >= 0) runs.push([xs, lastX]);
        xs = x;
      }
      lastX = x;
    }
    if (xs >= 0) runs.push([xs, lastX]);
    for (const [xa, xb] of runs) {
      const w = xb - xa + 1;
      const h = yb - ya + 1;
      if (w < 80 || w * h < W * H * 0.012) continue;
      // tighten vertically to this column run and measure how much of it is picture
      let top = yb;
      let bot = ya;
      let filled = 0;
      for (let y = ya; y <= yb; y++) {
        let c = 0;
        for (let x = xa; x <= xb; x++) c += mask[y * W + x];
        if (c) {
          top = Math.min(top, y);
          bot = Math.max(bot, y);
        }
        filled += c;
      }
      const hh = bot - top + 1;
      if (hh < 50 || filled / (w * hh) < 0.06) continue;
      seeds.push([xa, top, xb + 1, bot + 1]);
    }
  }
  // lines in the app frame (toolbars, the question-number list) never belong to a figure
  const inChrome = (l: OcrLine) => {
    const cy = l.y + l.h / 2;
    if (cy < y0 || cy > y1) return true;
    if (/^\W*\d{1,3}\W*$/.test(l.t.trim())) return true;
    if (!chrome) return false;
    let hit = 0;
    let n = 0;
    for (let k = 0; k <= 4; k++) {
      const x = l.x + (l.w * k) / 4;
      n++;
      hit += chrome.mask[Math.min(chrome.h - 1, Math.floor((cy * chrome.h) / H)) * chrome.w + Math.min(chrome.w - 1, Math.max(0, Math.floor((x * chrome.w) / W)))];
    }
    return hit / n >= 0.5;
  };
  return growFigureBoxes(seeds, lines.filter((l) => !inChrome(l)), W, H).map(([x0, y0, x1, y1]) => {
    const pad = 4;
    return [Math.max(0, x0 - pad) / W, Math.max(0, y0 - pad) / H, Math.min(W, x1 + pad) / W, Math.min(H, y1 + pad) / H] as BBox;
  });
}

/**
 * A figure's picture bits are only part of it — labels, arrows' captions, table cells and the title are text the OCR
 * read. Grow each block over nearby SHORT lines (labels) and other blocks; stop at paragraph lines (long sentences).
 */
export function growFigureBoxes(seeds: [number, number, number, number][], lines: OcrLine[], W: number, H: number): [number, number, number, number][] {
  const mh = median(lines.map((l) => l.h)) || H * 0.02;
  const isParagraph = (l: OcrLine) => l.w >= W * 0.4 && (l.n ?? l.t.split(/\s+/).length) >= 7;
  const near = (b: number[], x0: number, y0: number, x1: number, y1: number, gap: number) =>
    x0 < b[2] + gap && x1 > b[0] - gap && y0 < b[3] + gap && y1 > b[1] - gap;
  let boxes = seeds.map((b) => [...b] as [number, number, number, number]);
  for (let round = 0; round < 6; round++) {
    let changed = false;
    // merge blocks that touch or nearly touch
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const c = boxes[j];
        if (near(a, c[0], c[1], c[2], c[3], mh * 4)) {
          boxes[i] = [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[2], c[2]), Math.max(a[3], c[3])];
          boxes.splice(j, 1);
          j--;
          changed = true;
        }
      }
    // take in short lines close to a block
    for (const b of boxes)
      for (const l of lines) {
        if (isParagraph(l)) continue;
        const inside = l.x >= b[0] && l.x + l.w <= b[2] && l.y >= b[1] && l.y + l.h <= b[3];
        if (inside || !near(b, l.x, l.y, l.x + l.w, l.y + l.h, mh * 2.2)) continue;
        b[0] = Math.min(b[0], l.x);
        b[1] = Math.min(b[1], l.y);
        b[2] = Math.max(b[2], l.x + l.w);
        b[3] = Math.max(b[3], l.y + l.h);
        changed = true;
      }
    if (!changed) break;
  }
  // a block that grew into mostly a paragraph's width of text lines is not a figure
  boxes = boxes.filter((b) => b[2] - b[0] >= 60 && b[3] - b[1] >= 40);
  return boxes;
}

/** Picture regions of a page image (browser canvas). */
export async function findFigureRegions(dataUrl: string, page: LocalOcrPage, chrome?: ChromeMask | null): Promise<BBox[]> {
  if (typeof document === "undefined") return [];
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("image didn't load"));
    i.src = dataUrl;
  });
  // work at ≤1000px wide for speed; boxes are fractions anyway
  const s = Math.min(1, 1000 / img.naturalWidth);
  const W = Math.max(1, Math.round(img.naturalWidth * s));
  const H = Math.max(1, Math.round(img.naturalHeight * s));
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, W, H);
  const k = W / (page.width || img.naturalWidth);
  const lines = page.lines.map((l) => ({ ...l, x: l.x * k, y: l.y * k, w: l.w * k, h: l.h * k }));
  return figureRegionsFromPixels(ctx.getImageData(0, 0, W, H).data, W, H, lines, chrome);
}

/** Chrome mask for a set of same-size page images (samples up to 24 of them). */
export async function chromeMaskFor(dataUrls: string[]): Promise<ChromeMask | null> {
  if (typeof document === "undefined" || dataUrls.length < 5) return null;
  const step = Math.max(1, Math.floor(dataUrls.length / 24));
  const pick = dataUrls.filter((_, i) => i % step === 0).slice(0, 24);
  const thumbs: Uint8Array[] = [];
  let size = "";
  let w = 0;
  let h = 0;
  for (const u of pick) {
    const img = await new Promise<HTMLImageElement | null>((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = u;
    });
    if (!img) continue;
    const key = `${img.naturalWidth}x${img.naturalHeight}`;
    if (size && key !== size) return null; // pages of different sizes: no shared frame to learn
    size = key;
    w = 250;
    h = Math.max(1, Math.round((img.naturalHeight * w) / img.naturalWidth));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const g = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = Math.round((d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3);
    thumbs.push(g);
  }
  return chromeFromGray(thumbs, w, h);
}

/** Small grey fingerprint of a crop, to spot the same app-toolbar block repeated on many pages. */
export async function regionFingerprint(dataUrl: string, box: BBox): Promise<string> {
  if (typeof document === "undefined") return "";
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("image didn't load"));
    i.src = dataUrl;
  });
  const c = document.createElement("canvas");
  c.width = 12;
  c.height = 12;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  const [x0, y0, x1, y1] = box;
  ctx.drawImage(img, x0 * img.naturalWidth, y0 * img.naturalHeight, (x1 - x0) * img.naturalWidth, (y1 - y0) * img.naturalHeight, 0, 0, 12, 12);
  const d = ctx.getImageData(0, 0, 12, 12).data;
  let s = `${Math.round((x1 - x0) * 20)}x${Math.round((y1 - y0) * 20)}:`;
  for (let i = 0; i < d.length; i += 4) s += Math.round((d[i] + d[i + 1] + d[i + 2]) / 3 / 64).toString();
  return s;
}
