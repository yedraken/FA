// Client-side bridge for Xberg fast Rust PDF extraction.
// - In the PC desktop app (Electron): uses window.faNative.xbergExtractPdf (bundled @xberg-io/xberg NAPI,
//   local `xberg` CLI, or local `xberg serve`).
// - In a regular web browser: optionally connects to a local `xberg serve` REST server (default http://127.0.0.1:8000).
// - Everywhere else (e.g. mobile / browser without xberg): returns null immediately so pdf.js handles extraction seamlessly.

export type XbergBackend = "node" | "cli" | "server" | "none";

export interface XbergConfig {
  enabled: boolean;
  /** Local `xberg serve` endpoint (used in browser mode or as Electron fallback) */
  serverUrl: string;
  /** In regular web browser mode, whether to probe `serverUrl` automatically (enabled when Test Connection succeeds) */
  useBrowserServer?: boolean;
  /** Run local Xberg OCR on scanned PDFs */
  ocr: boolean;
  /** Plain text (best for positioned/tabular PDFs) or Markdown */
  outputFormat: "plain" | "markdown";
  /** Optional custom path to xberg CLI binary (Electron only) */
  cliPath?: string;
}

export interface XbergStatus {
  available: boolean;
  backend: XbergBackend;
  version?: string;
  detail: string;
  runtime: "desktop" | "browser";
}

export interface XbergPageResult {
  page: number;
  text: string;
}

export interface XbergExtractedImage {
  page: number;
  dataUrl: string;
  width: number;
  height: number;
  signature?: string;
}

export interface XbergExtractResult {
  backend: Exclude<XbergBackend, "none">;
  text: string;
  pages: XbergPageResult[];
  images: XbergExtractedImage[];
  pageCount: number;
  elapsedMs: number;
}

interface NativeXbergBridge {
  xbergStatus?: (opts?: { serverUrl?: string; cliPath?: string }) => Promise<{
    available: boolean;
    backend: XbergBackend;
    version?: string;
    detail?: string;
  }>;
  xbergExtractPdf?: (req: {
    bytes: Uint8Array;
    filename: string;
    ocr?: boolean;
    outputFormat?: "plain" | "markdown";
    extractImages?: boolean;
    serverUrl?: string;
    cliPath?: string;
    timeoutMs?: number;
  }) => Promise<
    | {
        ok: true;
        backend: Exclude<XbergBackend, "none">;
        text: string;
        pages: XbergPageResult[];
        images?: XbergExtractedImage[];
        pageCount: number;
        elapsedMs: number;
      }
    | { ok: false; error?: string }
  >;
}

const CONFIG_KEY = "fa-qbank:xberg-config";

export const DEFAULT_XBERG_CONFIG: XbergConfig = {
  enabled: true,
  serverUrl: "http://127.0.0.1:8000",
  useBrowserServer: false,
  ocr: false,
  outputFormat: "plain",
  cliPath: "",
};

function nativeXberg(): NativeXbergBridge | undefined {
  const g = globalThis as { faNative?: NativeXbergBridge };
  if (g.faNative && typeof g.faNative.xbergExtractPdf === "function") return g.faNative;
  return undefined;
}

export function isDesktopXbergAvailable(): boolean {
  return !!nativeXberg();
}

export function loadXbergConfig(): XbergConfig {
  try {
    if (typeof window === "undefined") return { ...DEFAULT_XBERG_CONFIG };
    const raw = window.localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_XBERG_CONFIG };
    const parsed = JSON.parse(raw) as Partial<XbergConfig>;
    return {
      enabled: parsed.enabled !== false,
      serverUrl: typeof parsed.serverUrl === "string" && parsed.serverUrl.trim() ? parsed.serverUrl.trim() : DEFAULT_XBERG_CONFIG.serverUrl,
      useBrowserServer: Boolean(parsed.useBrowserServer),
      ocr: Boolean(parsed.ocr),
      outputFormat: parsed.outputFormat === "markdown" ? "markdown" : "plain",
      cliPath: typeof parsed.cliPath === "string" ? parsed.cliPath.trim() : "",
    };
  } catch {
    return { ...DEFAULT_XBERG_CONFIG };
  }
}

export function saveXbergConfig(cfg: XbergConfig): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    cachedStatus = null;
  } catch {
    /* ignore quota errors */
  }
}

export function sanitizeXbergServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.origin + (u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, ""));
  } catch {
    return "";
  }
}

function browserBytesToBase64(data: unknown): string {
  if (!data) return "";
  if (typeof data === "string") return data.startsWith("data:") ? data.split(",")[1] || "" : data;
  if (data instanceof Uint8Array || Array.isArray(data)) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as number[]);
    let bin = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return typeof btoa === "function" ? btoa(bin) : Buffer.from(bytes).toString("base64");
  }
  return "";
}

function imageMime(fmt: unknown): string {
  const f = String(fmt || "png").toLowerCase().replace(/^\./, "");
  if (f === "jpg" || f === "jpeg") return "image/jpeg";
  if (f === "webp") return "image/webp";
  if (f === "gif") return "image/gif";
  return "image/png";
}

/** Pure parser for any Xberg REST/JSON response payload into per-page text, embedded images, and full text. */
export function parseXbergResponse(raw: unknown): {
  text: string;
  pages: XbergPageResult[];
  images: XbergExtractedImage[];
  pageCount: number;
} {
  if (!raw || typeof raw !== "object") return { text: "", pages: [], images: [], pageCount: 0 };
  const obj = raw as Record<string, unknown>;
  let doc: Record<string, unknown> = obj;
  if (Array.isArray(raw)) {
    doc = (raw[0] as Record<string, unknown>) ?? {};
  } else if (Array.isArray(obj.results) && obj.results.length > 0) {
    doc = (obj.results[0] as Record<string, unknown>) ?? {};
  }

  const fullText = typeof doc.content === "string" ? doc.content : "";
  const pages: XbergPageResult[] = [];

  if (Array.isArray(doc.pages) && doc.pages.length > 0) {
    doc.pages.forEach((p, i) => {
      if (!p || typeof p !== "object") return;
      const rec = p as Record<string, unknown>;
      const num = Number(rec.pageNumber ?? rec.page_number ?? rec.page ?? i + 1);
      const txt = typeof rec.content === "string" ? rec.content : typeof rec.text === "string" ? rec.text : "";
      if (Number.isFinite(num) && num >= 1) pages.push({ page: Math.trunc(num), text: txt });
    });
  } else if (fullText) {
    const markerRe = /<!--\s*PAGE\s+(\d+)\s*-->/gi;
    const matches = [...fullText.matchAll(markerRe)];
    if (matches.length > 0) {
      for (let i = 0; i < matches.length; i++) {
        const pageNum = Number(matches[i][1]);
        const start = (matches[i].index ?? 0) + matches[i][0].length;
        const end = i + 1 < matches.length ? (matches[i + 1].index ?? fullText.length) : fullText.length;
        pages.push({ page: pageNum, text: fullText.slice(start, end).trim() });
      }
    } else if (fullText.includes("\f")) {
      const parts = fullText.split("\f");
      parts.forEach((part, idx) => {
        if (idx === parts.length - 1 && !part.trim()) return;
        pages.push({ page: idx + 1, text: part.trim() });
      });
    }
  }

  const images: XbergExtractedImage[] = [];
  if (Array.isArray(doc.images) && doc.images.length > 0) {
    for (const rawImg of doc.images) {
      if (!rawImg || typeof rawImg !== "object") continue;
      const im = rawImg as Record<string, unknown>;
      if (im.isMask || im.is_mask) continue;
      const width = Number(im.width ?? 0);
      const height = Number(im.height ?? 0);
      if ((width > 0 && width < 70) || (height > 0 && height < 55)) continue;
      const b64 = browserBytesToBase64(im.data);
      if (!b64 || b64.length > 10 * 1024 * 1024) continue;
      const dataUrl = `data:${imageMime(im.format)};base64,${b64}`;
      const pageNum = Number(im.pageNumber ?? im.page_number ?? im.page ?? 1);
      images.push({
        page: Number.isFinite(pageNum) && pageNum >= 1 ? Math.trunc(pageNum) : 1,
        dataUrl,
        width,
        height,
        signature: `${width}x${height}:${dataUrl.slice(0, 80)}:${dataUrl.slice(-40)}`,
      });
    }
  }

  pages.sort((a, b) => a.page - b.page);
  const counts = doc.counts as Record<string, unknown> | undefined;
  const meta = doc.metadata as Record<string, unknown> | undefined;
  const metaPages = Number(counts?.pages ?? meta?.page_count ?? meta?.pageCount ?? 0);
  const pageCount = Math.max(pages.length, Number.isFinite(metaPages) ? metaPages : 0);
  return { text: fullText, pages, images, pageCount };
}

let cachedStatus: { status: XbergStatus; at: number } | null = null;
const STATUS_TTL_MS = 15_000;

export async function getXbergStatus(force = false): Promise<XbergStatus> {
  if (!force && cachedStatus && Date.now() - cachedStatus.at < STATUS_TTL_MS) {
    return cachedStatus.status;
  }
  const cfg = loadXbergConfig();
  const native = nativeXberg();
  if (native?.xbergStatus) {
    try {
      const r = await native.xbergStatus({ serverUrl: cfg.serverUrl, cliPath: cfg.cliPath });
      const status: XbergStatus = {
        available: !!r.available,
        backend: r.backend ?? "none",
        version: r.version,
        detail: r.detail || (r.available ? `Xberg (${r.backend})` : "Using pdf.js fallback"),
        runtime: "desktop",
      };
      cachedStatus = { status, at: Date.now() };
      return status;
    } catch {
      /* fall through */
    }
  }

  // Browser mode: only probe local `xberg serve` when the user explicitly clicked Test Connection
  // or previously connected a local server — avoids noisy ERR_CONNECTION_REFUSED console messages.
  const base = sanitizeXbergServerUrl(cfg.serverUrl);
  if ((force || cfg.useBrowserServer) && base && typeof fetch === "function") {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 1200);
    try {
      const res = await fetch(`${base}/health`, { method: "GET", signal: ac.signal });
      if (res.ok) {
        let version: string | undefined;
        try {
          const j = (await res.json()) as { version?: string; status?: string };
          version = j.version || j.status;
        } catch {
          /* ignore */
        }
        if (!cfg.useBrowserServer) {
          saveXbergConfig({ ...cfg, useBrowserServer: true });
        }
        const status: XbergStatus = {
          available: true,
          backend: "server",
          version,
          detail: `Connected to local xberg serve (${base})`,
          runtime: "browser",
        };
        cachedStatus = { status, at: Date.now() };
        return status;
      }
    } catch {
      /* server not running locally */
    } finally {
      clearTimeout(timer);
    }
  }

  const status: XbergStatus = {
    available: false,
    backend: "none",
    detail: native
      ? "Xberg engine not detected — using pdf.js"
      : "Browser default (pdf.js) — run `xberg serve` and click Test Connection, or use the PC desktop app (bundled)",
    runtime: native ? "desktop" : "browser",
  };
  cachedStatus = { status, at: Date.now() };
  return status;
}

/**
 * Attempts fast PDF extraction via Xberg (Electron native NAPI / CLI / local `xberg serve`).
 * Returns null cleanly when disabled, unavailable, or on any error so callers fall back to pdf.js.
 */
/**
 * Xberg extracts the WHOLE document in one pass. With images that means every picture of every page as base64 —
 * hundreds of MB for a big textbook or screenshot PDF, held twice (Electron main process + the app) — which is what
 * crashed big imports. Only ask for images when the PDF is small or most of it is wanted; otherwise pdf.js reads the
 * pictures of just the pages in use, one page at a time.
 */
export function xbergImagesAffordable(pageCount: number, wantedPages: number): boolean {
  return pageCount <= 150 || (pageCount <= 300 && wantedPages >= pageCount * 0.7);
}

export async function extractPdfWithXberg(
  blob: Blob,
  filename: string,
  opts?: { ocr?: boolean; outputFormat?: "plain" | "markdown"; extractImages?: boolean; timeoutMs?: number },
): Promise<XbergExtractResult | null> {
  const cfg = loadXbergConfig();
  if (!cfg.enabled) return null;

  const ocr = opts?.ocr ?? cfg.ocr;
  const outputFormat = opts?.outputFormat ?? cfg.outputFormat;
  const extractImages = Boolean(opts?.extractImages);

  // 1. Electron PC native bridge (fastest: in-process Rust NAPI or local CLI)
  const native = nativeXberg();
  if (native?.xbergExtractPdf) {
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const res = await native.xbergExtractPdf({
        bytes,
        filename,
        ocr,
        outputFormat,
        extractImages,
        serverUrl: cfg.serverUrl,
        cliPath: cfg.cliPath,
        timeoutMs: opts?.timeoutMs,
      });
      if (res && res.ok) {
        return {
          backend: res.backend,
          text: res.text,
          pages: res.pages,
          images: res.images ?? [],
          pageCount: res.pageCount,
          elapsedMs: res.elapsedMs,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  // 2. Browser optional local `xberg serve` REST API
  const status = await getXbergStatus();
  if (!status.available || status.backend !== "server") return null;
  const base = sanitizeXbergServerUrl(cfg.serverUrl);
  if (!base) return null;

  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts?.timeoutMs ?? 90_000);
  try {
    const form = new FormData();
    form.append("file", blob, filename || "document.pdf");
    const xCfg: Record<string, unknown> = {
      pages: { extract_pages: true },
      output_format: outputFormat,
      ocr: { enabled: ocr },
    };
    if (extractImages) {
      xCfg.images = { extract_images: true, inject_placeholders: false, max_image_dimension: 1400 };
    }
    form.append("config", JSON.stringify(xCfg));
    const res = await fetch(`${base}/extract`, { method: "POST", body: form, signal: ac.signal });
    if (!res.ok) return null;
    const json = await res.json();
    const parsed = parseXbergResponse(json);
    if (!parsed.text && parsed.pages.length === 0) return null;
    return {
      backend: "server",
      ...parsed,
      elapsedMs: Date.now() - t0,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
