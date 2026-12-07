// Crops figures out of screenshots / rendered PDF pages (browser canvas).

export type BBox = [number, number, number, number];

export function clampBox(b: BBox): BBox {
  const c = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  let [x0, y0, x1, y1] = b.map(c) as BBox;
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 - x0 < 0.02) x1 = Math.min(1, x0 + 0.02);
  if (y1 - y0 < 0.02) y1 = Math.min(1, y0 + 0.02);
  return [x0, y0, x1, y1];
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = src;
  });
}

/** Returns a JPEG/PNG data URL of the cropped region (max 1600 px wide). */
export async function cropDataUrl(src: string, box: BBox): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(src);
  const [x0, y0, x1, y1] = clampBox(box);
  const sx = Math.round(x0 * img.naturalWidth);
  const sy = Math.round(y0 * img.naturalHeight);
  const sw = Math.max(1, Math.round((x1 - x0) * img.naturalWidth));
  const sh = Math.max(1, Math.round((y1 - y0) * img.naturalHeight));
  const scale = Math.min(1, 1600 / sw);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const isPng = src.startsWith("data:image/png");
  return { dataUrl: canvas.toDataURL(isPng ? "image/png" : "image/jpeg", 0.9), width: canvas.width, height: canvas.height };
}

/** 64-bit average hash of an 8×8 grayscale thumbnail (values 0–255, row-major). */
export function averageHash(gray: ArrayLike<number>): bigint {
  let sum = 0;
  for (let i = 0; i < 64; i++) sum += gray[i];
  const avg = sum / 64;
  let h = 0n;
  for (let i = 0; i < 64; i++) if (gray[i] > avg) h |= 1n << BigInt(i);
  return h;
}

export function hammingDistance(a: bigint, b: bigint): number {
  let x = a ^ b;
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

async function hashOf(dataUrl: string): Promise<bigint | null> {
  try {
    const img = await loadImage(dataUrl);
    const c = document.createElement("canvas");
    c.width = 8;
    c.height = 8;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    const gray = new Array(64);
    for (let i = 0; i < 64; i++) gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    return averageHash(gray);
  } catch {
    return null;
  }
}

/**
 * Drops figures that are the same picture as a bigger one (a figure screenshotted in the app's viewer, saved as a
 * file, and shown as a thumbnail). Keeps the largest copy. Returns the indices to keep.
 */
export async function dedupeSimilarFigures(figs: { dataUrl?: string; width?: number; height?: number }[], maxDistance = 10): Promise<number[]> {
  const items = await Promise.all(
    figs.map(async (f, i) => ({ i, area: (f.width ?? 0) * (f.height ?? 0), hash: f.dataUrl ? await hashOf(f.dataUrl) : null })),
  );
  const order = [...items].sort((a, b) => b.area - a.area);
  const kept: typeof items = [];
  for (const it of order) {
    if (it.hash != null && kept.some((k) => k.hash != null && hammingDistance(k.hash, it.hash!) <= maxDistance)) continue;
    kept.push(it);
  }
  // A tiny thumbnail (an explanation's preview of a figure) is dropped when the question already has a figure many
  // times bigger — that's the full-size version. A thumbnail that is the only copy stays.
  const isThumb = (i: number) => Math.max(figs[i].width ?? 0, figs[i].height ?? 0) > 0 && Math.max(figs[i].width ?? 0, figs[i].height ?? 0) < 220;
  const biggest = Math.max(0, ...kept.map((k) => k.area));
  return kept
    .filter((k) => !(isThumb(k.i) && biggest >= k.area * 6))
    .map((k) => k.i)
    .sort((a, b) => a - b);
}

/** Small greyscale copy of an image (for spotting the same screenshot captured twice). */
export async function grayThumb(dataUrl: string, width = 160): Promise<{ srcW: number; srcH: number; w: number; h: number; data: Uint8Array } | null> {
  try {
    const img = await loadImage(dataUrl);
    const w = Math.min(width, img.naturalWidth);
    const h = Math.max(1, Math.round((img.naturalHeight * w) / img.naturalWidth));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const data = new Uint8Array(w * h);
    for (let i = 0; i < data.length; i++) data[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
    return { srcW: img.naturalWidth, srcH: img.naturalHeight, w, h, data };
  } catch {
    return null;
  }
}

/** Same size and (almost) the same pixels — the same screen captured twice, not just a similar layout. */
export function thumbsNearlyIdentical(a: { srcW: number; srcH: number; data: Uint8Array }, b: { srcW: number; srcH: number; data: Uint8Array }): boolean {
  if (a.srcW !== b.srcW || a.srcH !== b.srcH || a.data.length !== b.data.length) return false;
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i]);
  return sum / a.data.length < 1.0;
}

/**
 * Pure pixel-based detector for UWorld/QBank "Exhibit Display" modals and central diagram regions.
 * Scans an RGBA image buffer (typically downscaled to ~320px wide) to locate the inner light canvas
 * inside a blue/dark modal frame, then trims excess blank white margin around the actual biological artwork.
 */
export function findExhibitBoxFromPixels(rgba: Uint8ClampedArray, w: number, h: number): BBox | null {
  if (w < 24 || h < 24 || rgba.length < w * h * 4) return null;

  const isBlueChrome = (x: number, y: number): boolean => {
    const i = (y * w + x) * 4;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    return b > 105 && b - r > 32 && b - g > 14;
  };
  const isNearWhite = (x: number, y: number): boolean => {
    const i = (y * w + x) * 4;
    return rgba[i] > 236 && rgba[i + 1] > 236 && rgba[i + 2] > 236;
  };

  // Pass 1: Detect horizontal blue chrome bars (UWorld top bar, Exhibit Display title bar, bottom bar)
  const rowBlueFrac = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let cnt = 0;
    for (let x = 0; x < w; x++) if (isBlueChrome(x, y)) cnt++;
    rowBlueFrac[y] = cnt / w;
  }

  // Find inner modal top (lowest blue bar in top 35% of image) and bottom (highest blue bar in bottom 35%)
  let modalTop = 0;
  let foundTopModalBar = false;
  const topLimit = Math.floor(h * 0.35);
  for (let y = 0; y < topLimit; y++) {
    if (rowBlueFrac[y] >= 0.35) {
      modalTop = y + 1;
      foundTopModalBar = true;
    }
  }
  let modalBottom = h - 1;
  let foundBotModalBar = false;
  const botStart = Math.floor(h * 0.65);
  for (let y = h - 1; y >= botStart; y--) {
    if (rowBlueFrac[y] >= 0.35) {
      modalBottom = y - 1;
      foundBotModalBar = true;
    }
  }

  // Find inner modal left/right bounds inside [modalTop, modalBottom]
  let modalLeft = 0;
  let modalRight = w - 1;
  if (foundTopModalBar && foundBotModalBar && modalBottom - modalTop > h * 0.25) {
    const midY0 = Math.floor(modalTop + (modalBottom - modalTop) * 0.15);
    const midY1 = Math.floor(modalTop + (modalBottom - modalTop) * 0.85);
    const spanY = Math.max(1, midY1 - midY0);
    const colBlueFrac = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let cnt = 0;
      for (let y = midY0; y < midY1; y++) if (isBlueChrome(x, y)) cnt++;
      colBlueFrac[x] = cnt / spanY;
    }
    const leftLimit = Math.floor(w * 0.3);
    for (let x = 0; x < leftLimit; x++) {
      if (colBlueFrac[x] >= 0.25) modalLeft = x + 1;
    }
    const rightStart = Math.floor(w * 0.7);
    for (let x = w - 1; x >= rightStart; x--) {
      if (colBlueFrac[x] >= 0.25) modalRight = x - 1;
    }
    // Trim a tiny inset (2% height at bottom for Exhibit zoom toolbar, 1% sides)
    const insetX = Math.max(2, Math.round((modalRight - modalLeft) * 0.015));
    const insetTop = Math.max(2, Math.round((modalBottom - modalTop) * 0.02));
    const insetBot = Math.max(3, Math.round((modalBottom - modalTop) * 0.075));
    modalLeft = Math.min(w - 2, modalLeft + insetX);
    modalRight = Math.max(modalLeft + 10, modalRight - insetX);
    modalTop = Math.min(h - 2, modalTop + insetTop);
    modalBottom = Math.max(modalTop + 10, modalBottom - insetBot);
  } else {
    // Pass 2: General PDF page — ignore top/bottom 5% headers/footers and scan for non-white content
    modalTop = Math.floor(h * 0.05);
    modalBottom = Math.floor(h * 0.95);
    modalLeft = Math.floor(w * 0.04);
    modalRight = Math.floor(w * 0.96);
  }

  // Tight-trim empty white space around the actual diagram artwork inside [modalLeft..modalRight, modalTop..modalBottom]
  let minX = modalRight;
  let maxX = modalLeft;
  let minY = modalBottom;
  let maxY = modalTop;
  let inkPixels = 0;
  for (let y = modalTop; y <= modalBottom; y++) {
    for (let x = modalLeft; x <= modalRight; x++) {
      if (!isNearWhite(x, y) && !isBlueChrome(x, y)) {
        inkPixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (inkPixels < 25 || maxX <= minX || maxY <= minY) {
    // Fall back to the modal bounds themselves if modal bars were found
    if (foundTopModalBar && foundBotModalBar) {
      return clampBox([modalLeft / w, modalTop / h, modalRight / w, modalBottom / h]);
    }
    return null;
  }

  // Add a crisp 2.5% breathing margin around the artwork
  const padX = Math.max(4, Math.round(w * 0.025));
  const padY = Math.max(4, Math.round(h * 0.025));
  const bx0 = Math.max(modalLeft, minX - padX) / w;
  const by0 = Math.max(modalTop, minY - padY) / h;
  const bx1 = Math.min(modalRight, maxX + padX) / w;
  const by1 = Math.min(modalBottom, maxY + padY) / h;

  if (bx1 - bx0 < 0.08 || by1 - by0 < 0.08) return null;
  return clampBox([bx0, by0, bx1, by1]);
}

/** Browser helper: detects the best bounding box for an Exhibit Display modal or diagram on a rendered page. */
export async function detectExhibitModalBox(dataUrl: string): Promise<BBox | null> {
  try {
    const img = await loadImage(dataUrl);
    const scale = Math.min(1, 360 / Math.max(1, img.naturalWidth));
    const w = Math.max(32, Math.round(img.naturalWidth * scale));
    const h = Math.max(32, Math.round(img.naturalHeight * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    return findExhibitBoxFromPixels(rgba, w, h);
  } catch {
    return null;
  }
}
