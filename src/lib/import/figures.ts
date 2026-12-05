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
