// On-device OCR for page images: OCR first (free, no API), the AI then works on the TEXT, and the vision model is
// only the fallback. Engines, best first:
//   - Windows app: the OCR engine built into Windows (fast, nothing to download);
//   - everywhere else (Android, browser — and Windows if its OCR isn't set up): Tesseract, bundled in the app,
//     running in background workers.
// The vision model is still used where OCR can't be trusted: pages with answer choices (the ✓ key mark and
// struck-through choices are only in the picture), pages OCR couldn't read or read with low confidence, and pages
// whose text still doesn't parse. Figures on OCR-read pages are found locally: blocks of picture between the text.

import type { BBox } from "./figures";
import { isLowMemoryDevice } from "../util/device";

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
  /** average confidence 0–100 (Tesseract only) */
  confidence?: number;
}

export type OcrEngine = "windows" | "tesseract" | "test";

export interface LocalOcrStatus {
  available: boolean;
  engine?: OcrEngine;
  /** human-readable engine name for logs and the import screen */
  name?: string;
  lang?: string;
  maxDim: number;
  reason?: string;
}

interface OcrBridge {
  ocrStatus?: () => Promise<{ available: boolean; lang?: string; maxDim?: number; reason?: string }>;
  ocrImages?: (images: { id: string; dataUrl: string }[]) => Promise<({ id: string; error: string } | ({ id: string } & LocalOcrPage))[]>;
}

function nativeBridge(): OcrBridge | undefined {
  const g = globalThis as { faNative?: OcrBridge };
  return g.faNative?.ocrImages ? g.faNative : undefined;
}
function testBridge(): OcrBridge | undefined {
  return (globalThis as { __faLocalOcr?: OcrBridge }).__faLocalOcr;
}

const tesseractPossible = () => typeof Worker !== "undefined" && typeof WebAssembly === "object" && typeof document !== "undefined";

let statusCache: Promise<LocalOcrStatus> | null = null;

/** Which on-device OCR engine is available here (checked once). */
export function localOcrStatus(): Promise<LocalOcrStatus> {
  statusCache ??= (async (): Promise<LocalOcrStatus> => {
    const t = testBridge();
    if (t?.ocrStatus) {
      const s = await t.ocrStatus().catch((e: Error) => ({ available: false, reason: e.message }));
      if (s.available) return { ...s, engine: "test", name: "Windows OCR", maxDim: ("maxDim" in s && s.maxDim) || 2600 };
    }
    let windowsReason = "";
    const b = nativeBridge();
    if (b?.ocrStatus) {
      const s = await b.ocrStatus().catch((e: Error) => ({ available: false, reason: e.message, lang: undefined, maxDim: 0 }));
      if (s.available) return { available: true, engine: "windows", name: "Windows OCR", lang: s.lang, maxDim: s.maxDim || 2600 };
      windowsReason = s.reason ?? "unavailable";
    }
    if (tesseractPossible())
      return { available: true, engine: "tesseract", name: "Tesseract (in-app)", lang: "eng", maxDim: 2400, ...(windowsReason ? { reason: `Windows OCR: ${windowsReason}` } : {}) };
    return { available: false, maxDim: 0, reason: windowsReason || "this device can't run OCR" };
  })();
  return statusCache;
}

const OCR_PREF_KEY = "fa_import_local_ocr";
/** User preference (Import → options): read pages on this device first. Default on. */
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

async function shrinkTo(dataUrl: string, maxDim: number): Promise<{ dataUrl: string; scale: number; width: number; height: number }> {
  if (typeof document === "undefined") return { dataUrl, scale: 1, width: 0, height: 0 };
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("image didn't load"));
    i.src = dataUrl;
  });
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  const big = Math.max(w0, h0);
  if (big <= maxDim) return { dataUrl, scale: 1, width: w0, height: h0 };
  const s = maxDim / big;
  const c = document.createElement("canvas");
  try {
    c.width = Math.round(w0 * s);
    c.height = Math.round(h0 * s);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return { dataUrl: c.toDataURL("image/png"), scale: s, width: w0, height: h0 };
  } finally {
    // Release the ~30 MB RGBA backing store immediately instead of waiting for GC
    c.width = 0;
    c.height = 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Tesseract (in-app). The engine, its worker and the English data are copied into /tesseract at build time
// (scripts/copy-tesseract.mjs), so it works offline; if they're missing it loads them from the jsDelivr CDN once.

interface TessLine {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  words?: unknown[];
}
interface TessWorker {
  recognize: (
    image: string,
    options?: Record<string, unknown>,
    output?: Record<string, boolean>,
  ) => Promise<{ data: { blocks?: { paragraphs?: { lines?: TessLine[] }[] }[] | null; confidence?: number } }>;
  terminate: () => Promise<unknown>;
}

let tessPool: Promise<TessWorker[]> | null = null;
let tessIdle: ReturnType<typeof setTimeout> | null = null;

function tessWorkerCount(): number {
  const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
  const phone = isLowMemoryDevice();
  const mem = (typeof navigator !== "undefined" && (navigator as { deviceMemory?: number }).deviceMemory) || 8;
  // each Tesseract worker holds ~100–150 MB; low-memory phones get one
  return Math.max(1, Math.min(phone ? (mem <= 3 ? 1 : 2) : 4, cores - 1));
}

async function localTessAssets(): Promise<Record<string, string | boolean> | null> {
  const base = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/tesseract`;
  try {
    // GET, not HEAD: some app file servers (Android WebView asset loader, app:// in the Windows app) only answer GET
    const r = await fetch(`${base}/worker.min.js`);
    if (!r.ok || /html/.test(r.headers.get("content-type") ?? "")) return null;
    return { workerPath: `${base}/worker.min.js`, corePath: `${base}/core`, langPath: `${base}/lang`, workerBlobURL: false, gzip: true, cacheMethod: "none" };
  } catch {
    return null;
  }
}

function startTesseract(): Promise<TessWorker[]> {
  tessPool ??= (async () => {
    const mod = (await import("tesseract.js")) as unknown as { createWorker: (lang: string, oem: number, opts: Record<string, unknown>) => Promise<TessWorker> };
    const paths = (await localTessAssets()) ?? {};
    const n = tessWorkerCount();
    // OEM 1 = LSTM only (the small, accurate model)
    // bundled files are read straight from the app; the CDN fallback is cached in the browser's storage after first use
    const workers = await Promise.all(Array.from({ length: n }, () => mod.createWorker("eng", 1, paths)));
    return workers;
  })().catch((e) => {
    tessPool = null;
    throw e;
  });
  return tessPool;
}

/** Frees the Tesseract workers (memory) a while after the last use. */
function scheduleTessShutdown() {
  if (tessIdle) clearTimeout(tessIdle);
  tessIdle = setTimeout(() => {
    const p = tessPool;
    tessPool = null;
    void p?.then((ws) => Promise.all(ws.map((w) => w.terminate().catch(() => {})))).catch(() => {});
  }, 90_000);
}

async function tesseractRecognize(
  images: { id: string; dataUrl: string }[],
  maxDim: number,
  opts: { signal?: AbortSignal; onProgress?: (done: number) => void },
): Promise<Map<string, LocalOcrPage | Error>> {
  const out = new Map<string, LocalOcrPage | Error>();
  let workers: TessWorker[];
  try {
    workers = await startTesseract();
  } catch (e) {
    for (const im of images) out.set(im.id, new Error(`Tesseract didn't start: ${(e as Error).message}`));
    return out;
  }
  if (tessIdle) clearTimeout(tessIdle);
  let next = 0;
  let done = 0;
  await Promise.all(
    workers.map(async (w) => {
      while (next < images.length && !opts.signal?.aborted) {
        const im = images[next++];
        try {
          const shrunk = await shrinkTo(im.dataUrl, maxDim).catch(() => ({ dataUrl: im.dataUrl, scale: 1, width: 0, height: 0 }));
          const size = shrunk.width && shrunk.height ? { w: shrunk.width, h: shrunk.height } : await imageSize(im.dataUrl);
          const { data } = await w.recognize(shrunk.dataUrl, {}, { blocks: true, text: false });
          const k = 1 / shrunk.scale;
          const lines: OcrLine[] = [];
          let confSum = 0;
          let confN = 0;
          for (const b of data.blocks ?? [])
            for (const p of b.paragraphs ?? [])
              for (const l of p.lines ?? []) {
                const t = l.text.replace(/\s+/g, " ").trim();
                if (!t || l.confidence < 20) continue;
                lines.push({ t, x: l.bbox.x0 * k, y: l.bbox.y0 * k, w: (l.bbox.x1 - l.bbox.x0) * k, h: (l.bbox.y1 - l.bbox.y0) * k, n: l.words?.length ?? t.split(" ").length });
                confSum += l.confidence * t.length;
                confN += t.length;
              }
          out.set(im.id, { width: size.w, height: size.h, lines, confidence: confN ? confSum / confN : 0 });
        } catch (e) {
          out.set(im.id, e as Error);
        }
        opts.onProgress?.(++done);
      }
    }),
  );
  scheduleTessShutdown();
  return out;
}

async function imageSize(dataUrl: string): Promise<{ w: number; h: number }> {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("image didn't load"));
    i.src = dataUrl;
  });
  return { w: img.naturalWidth, h: img.naturalHeight };
}

// ---------------------------------------------------------------------------------------------

/**
 * Reads page images on this device. Returns one entry per input (an Error for pages it couldn't read).
 * Windows OCR: batches of 12 images per OCR process, 3 processes at once. Tesseract: 2–4 background workers.
 */
export async function recognizePages(
  images: { id: string; dataUrl: string }[],
  opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<Map<string, LocalOcrPage | Error>> {
  const out = new Map<string, LocalOcrPage | Error>();
  const st = await localOcrStatus();
  if (!st.available) {
    for (const im of images) out.set(im.id, new Error(`on-device OCR unavailable (${st.reason ?? "no engine"})`));
    return out;
  }
  if (st.engine === "tesseract") return tesseractRecognize(images, st.maxDim, opts);
  const b = st.engine === "test" ? testBridge() : nativeBridge();
  if (!b?.ocrImages) {
    for (const im of images) out.set(im.id, new Error("on-device OCR bridge missing"));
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

const OPTION_LINE = /^\s*(?:[✓✔✗✘✕×•○●□■]\s*)?(?:(?:[0Oo©®@]\.?|\(\)|\[\])\s+)?\(?([A-J])\s*[.)](?:\s*\S|\s*$)/;
const OPTION_MARKED_SINGLE = /^\s*(?:[✓✔✗✘✕×•○●□■]\s+|(?:[0Oo©®@]\.?|\(\)|\[\])\s+)\(?([A-J])\s*[.)]/;
const QUESTION_START_HEADING = /^\s*(?:(?:exam\s+section\s*\d+\s*:\s*)?(?:item|question)\s+#?\d{1,3}\s+of\s+\d{1,3}|question\s*(?:id|1d|ld|w)\s*[:#]?\s*\d{3,8})\b/i;

/**
 * Answer choices on this page? Detects:
 * - 2+ distinct option letters in A–J (including OCR radio prefixes like "0 A."/"O B.", circled badges, and letter-only diagram options), OR
 * - even 1 visible option row when it carries an explicit check/radio mark or peer-percentage badge.
 * Prose like "(Choice A) ... / A. single mention" stays false.
 */
export function hasAnswerChoices(page: LocalOcrPage): boolean {
  const matched: { letter: string; line: OcrLine; explicitMark: boolean }[] = [];
  for (const l of page.lines) {
    const t = l.t.trim();
    if (!t || /^\(\s*choices?\s+[A-J]/i.test(t)) continue;
    const norm = t.replace(/[\u24B6-\u24BF]/g, (ch) => `${String.fromCharCode(65 + (ch.charCodeAt(0) - 0x24b6))}. `);
    const m = OPTION_LINE.exec(norm);
    if (!m) continue;
    const explicitMark =
      OPTION_MARKED_SINGLE.test(norm) ||
      /\(\s*\d{1,3}\s*%\s*\)\s*$/.test(norm) ||
      /[\u24B6-\u24BF]/.test(t);
    matched.push({ letter: m[1], line: l, explicitMark });
  }
  const letters = new Set(matched.map((x) => x.letter));
  if (letters.size >= 3) return true;
  if (letters.size === 2) {
    // 2 visible rows (e.g. split page A–B or D–E): require monotonic order top-to-bottom and rough column alignment
    const ordered = [...matched].sort((a, b) => a.line.y - b.line.y);
    const first = ordered[0];
    const second = ordered.find((x) => x.letter !== first.letter);
    if (second && second.letter.charCodeAt(0) > first.letter.charCodeAt(0)) {
      const xDiff = Math.abs(second.line.x - first.line.x);
      if (xDiff <= Math.max(page.width * 0.12, 80)) return true;
    }
  }
  if (letters.size === 1 && matched[0].explicitMark) return true;
  return false;
}

const EXPLANATION_HEADING =
  /^\W{0,3}(explanation|educational\s+objective|learning\s+objective|answer\s*(?:&|and)?\s*explanation|correct\s+answer|answered\s+correctly|attending\s+tip|\(\s*choices?\s+[A-J])/i;

/** Where each picture region sits: question stem or explanation (resets on new question headers and flips on explanation/answer cues). */
export function placementFor(page: LocalOcrPage, yTop: number, carried: "stem" | "explanation" | undefined): "stem" | "explanation" | undefined {
  let mode: "stem" | "explanation" | undefined = hasAnswerChoices(page) ? "stem" : carried;
  for (const l of page.lines) {
    if (l.y > yTop) break;
    const t = l.t.trim();
    if (QUESTION_START_HEADING.test(t) && mode !== "stem") {
      // A new question header resets carried explanation mode unless an explanation cue appears below it
      if (carried === "explanation" && !hasAnswerChoices(page)) {
        // Keep carried only if this page also looks like a continuation of an explanation; otherwise reset on stem text
        if (/\b(?:year-old|comes to|presents with|brought to|which of the following)\b/i.test(page.lines.map((x) => x.t).join(" "))) {
          mode = "stem";
        }
      } else {
        mode = "stem";
      }
    }
    if (EXPLANATION_HEADING.test(t)) mode = "explanation";
  }
  return mode;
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

/** Browser helper: runs scale-aware visual option-row and check/radio/strikeout detection on a page image. */
export async function detectVisualMarks(
  dataUrl: string,
  page: LocalOcrPage,
  opts: { pageNumber?: number; imageIndex?: number } = {},
) {
  const { analyzeVisualMarksFromPixels } = await import("./visualMarks");
  if (typeof document === "undefined") return null;
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("image didn't load"));
    i.src = dataUrl;
  });
  const s = Math.min(1, 1400 / Math.max(1, img.naturalWidth));
  const W = Math.max(1, Math.round(img.naturalWidth * s));
  const H = Math.max(1, Math.round(img.naturalHeight * s));
  const c = document.createElement("canvas");
  try {
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, W, H);
    return analyzeVisualMarksFromPixels(ctx.getImageData(0, 0, W, H).data, W, H, page, opts);
  } finally {
    c.width = 0;
    c.height = 0;
  }
}
