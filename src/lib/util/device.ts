// Memory budget for the device the app is running on. Phones (the Android app or a mobile browser) get far less
// memory per page than a desktop, and Android kills the WebView outright when it runs out — so the heavy steps
// (open PDFs, page pictures in flight, OCR workers, picture sizes) are scaled down there.

export function isLowMemoryDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  if (cap?.isNativePlatform?.() || cap?.getPlatform?.() === "android") return true;
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) return true;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory;
  return typeof mem === "number" && mem <= 4;
}

export interface MemoryBudget {
  /** PDFs kept open in pdf.js at once */
  openPdfs: number;
  /** page pictures loaded at once while reading pages on the device */
  pageChunk: number;
  /** longest side of a page picture taken out of a screenshot PDF */
  pagePictureMaxSide: number;
  /** biggest PDF the app will take */
  maxPdfBytes: number;
}

export function memoryBudget(): MemoryBudget {
  return isLowMemoryDevice()
    ? { openPdfs: 1, pageChunk: 8, pagePictureMaxSide: 2000, maxPdfBytes: 250 * 1024 * 1024 }
    : { openPdfs: 3, pageChunk: 24, pagePictureMaxSide: 2600, maxPdfBytes: 400 * 1024 * 1024 };
}

/** The Android app or a phone/tablet browser (where PC-only features such as a local Xberg engine can't run). */
export function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  if (cap?.isNativePlatform?.() || cap?.getPlatform?.() === "android") return true;
  return /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
}
