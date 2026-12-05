// Xberg high-speed Rust PDF/document extraction bridge for the PC (Electron) desktop shell.
// Supports 3 tiers automatically (fastest first):
//   1. Native in-process NAPI-RS bindings (@xberg-io/xberg) — zero subprocess overhead, milliseconds per PDF.
//   2. Local `xberg` CLI binary on PATH (or custom path) via safe execFile (no shell interpolation).
//   3. Local `xberg serve` REST API (default http://127.0.0.1:8000/extract).
// If none are available, returns { available: false } / { ok: false } so the renderer seamlessly falls back to pdf.js.

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAX_PDF_BYTES = 400 * 1024 * 1024;
const DEFAULT_SERVER_URL = "http://127.0.0.1:8000";

let cachedNodeModule = undefined; // undefined = untested, null = unavailable, object = loaded

function loadNodeXberg() {
  if (cachedNodeModule !== undefined) return cachedNodeModule;
  try {
    // Loaded dynamically so desktop/CI installs never fail if native optionalDependency is skipped.
    const mod = require("@xberg-io/xberg");
    if (mod && typeof mod.extract === "function") {
      cachedNodeModule = mod;
      return cachedNodeModule;
    }
  } catch {
    /* optional dependency not present on this platform */
  }
  cachedNodeModule = null;
  return null;
}

function getNodeXbergVersion() {
  try {
    const entry = require.resolve("@xberg-io/xberg");
    let dir = path.dirname(entry);
    for (let i = 0; i < 4; i++) {
      const candidate = path.join(dir, "package.json");
      if (fs.existsSync(candidate)) {
        const pkg = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (pkg && pkg.name === "@xberg-io/xberg" && typeof pkg.version === "string") return pkg.version;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    });
  });
}

function sanitizeServerUrl(raw) {
  if (typeof raw !== "string") return "";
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

function imageBytesToBase64(data) {
  if (!data) return "";
  if (typeof data === "string") {
    return data.startsWith("data:") ? data.split(",")[1] || "" : data;
  }
  if (Buffer.isBuffer(data)) return data.toString("base64");
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64");
  if (Array.isArray(data)) return Buffer.from(data).toString("base64");
  return "";
}

function normalizeImageMime(fmt) {
  const f = String(fmt || "png").toLowerCase().replace(/^\./, "");
  if (f === "jpg" || f === "jpeg") return "image/jpeg";
  if (f === "webp") return "image/webp";
  if (f === "gif") return "image/gif";
  return "image/png";
}

/**
 * Normalizes any Xberg extraction payload (Node NAPI envelope, CLI JSON, or REST JSON)
 * into { text, pages: [{ page, text }], images: [{ page, dataUrl, width, height, signature }], pageCount }.
 */
function normalizeXbergResult(raw) {
  if (!raw) return { text: "", pages: [], images: [], pageCount: 0 };

  // Unwrap v1 ExtractionResult envelope: { results: [ExtractedDocument, ...] }
  let doc = raw;
  if (Array.isArray(raw)) {
    doc = raw[0] || {};
  } else if (Array.isArray(raw.results) && raw.results.length > 0) {
    doc = raw.results[0] || {};
  }

  const fullText = typeof doc.content === "string" ? doc.content : "";
  const pages = [];

  if (Array.isArray(doc.pages) && doc.pages.length > 0) {
    for (let i = 0; i < doc.pages.length; i++) {
      const p = doc.pages[i];
      if (!p || typeof p !== "object") continue;
      const num = Number(p.pageNumber ?? p.page_number ?? p.page ?? i + 1);
      const txt = typeof p.content === "string" ? p.content : typeof p.text === "string" ? p.text : "";
      if (Number.isFinite(num) && num >= 1) {
        pages.push({ page: Math.trunc(num), text: txt });
      }
    }
  } else if (fullText) {
    // Fallback: parse <!-- PAGE N --> markers if present, or form-feed \f splits
    const markerRe = /<!--\s*PAGE\s+(\d+)\s*-->/gi;
    const matches = [...fullText.matchAll(markerRe)];
    if (matches.length > 0) {
      for (let i = 0; i < matches.length; i++) {
        const pageNum = Number(matches[i][1]);
        const start = matches[i].index + matches[i][0].length;
        const end = i + 1 < matches.length ? matches[i + 1].index : fullText.length;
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

  const images = [];
  if (Array.isArray(doc.images) && doc.images.length > 0) {
    for (const im of doc.images) {
      if (!im || typeof im !== "object") continue;
      if (im.isMask || im.is_mask) continue;
      const width = Number(im.width || 0);
      const height = Number(im.height || 0);
      if ((width > 0 && width < 70) || (height > 0 && height < 55)) continue;
      const b64 = imageBytesToBase64(im.data);
      if (!b64 || b64.length > 10 * 1024 * 1024) continue;
      const mime = normalizeImageMime(im.format);
      const dataUrl = `data:${mime};base64,${b64}`;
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
  const metaPages = Number(doc.counts?.pages ?? doc.metadata?.page_count ?? doc.metadata?.pageCount ?? 0);
  const pageCount = Math.max(pages.length, Number.isFinite(metaPages) ? metaPages : 0);

  return { text: fullText, pages, images, pageCount };
}

async function checkCli(cliPath) {
  const bin = typeof cliPath === "string" && cliPath.trim() ? cliPath.trim() : "xberg";
  try {
    const { stdout } = await execFileAsync(bin, ["version"], { timeout: 2500, maxBuffer: 1024 * 1024 });
    const ver = stdout.trim().split(/\r?\n/)[0]?.slice(0, 80) || "installed";
    return { available: true, bin, version: ver };
  } catch {
    return { available: false, bin };
  }
}

async function checkServer(serverUrl, fetchImpl = globalThis.fetch) {
  const base = sanitizeServerUrl(serverUrl || DEFAULT_SERVER_URL);
  if (!base || typeof fetchImpl !== "function") return { available: false };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 1500);
  try {
    const res = await fetchImpl(`${base}/health`, { method: "GET", signal: ac.signal });
    if (!res.ok) return { available: false };
    let version;
    try {
      const data = await res.json();
      version = data?.version || data?.status;
    } catch {
      /* plain text health ok */
    }
    return { available: true, base, version: version ? String(version) : "online" };
  } catch {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
}

async function getStatus(opts = {}, deps = {}) {
  const nodeMod = deps.nodeMod !== undefined ? deps.nodeMod : loadNodeXberg();
  if (nodeMod) {
    return {
      available: true,
      backend: "node",
      version: deps.nodeVersion ?? getNodeXbergVersion() ?? "native",
      detail: "Bundled native Rust engine (@xberg-io/xberg)",
    };
  }

  const cli = await checkCli(opts.cliPath);
  if (cli.available) {
    return {
      available: true,
      backend: "cli",
      version: cli.version,
      detail: `Local xberg CLI (${cli.bin})`,
    };
  }

  const srv = await checkServer(opts.serverUrl, deps.fetch);
  if (srv.available) {
    return {
      available: true,
      backend: "server",
      version: srv.version,
      detail: `Local Xberg REST server (${srv.base})`,
    };
  }

  return {
    available: false,
    backend: "none",
    detail: "Xberg not detected — using pdf.js fallback",
  };
}

function buildXbergConfig(opts = {}) {
  const useOcr = Boolean(opts.ocr);
  const cfg = {
    pages: { extractPages: true },
    outputFormat: opts.outputFormat === "markdown" ? "markdown" : "plain",
    ocr: { enabled: useOcr },
  };
  if (opts.extractImages) {
    cfg.images = { extractImages: true, injectPlaceholders: false, maxImageDimension: 1400 };
  }
  return cfg;
}

function buildSnakeXbergConfig(opts = {}) {
  const useOcr = Boolean(opts.ocr);
  const cfg = {
    pages: { extract_pages: true },
    output_format: opts.outputFormat === "markdown" ? "markdown" : "plain",
    ocr: { enabled: useOcr },
  };
  if (opts.extractImages) {
    cfg.images = { extract_images: true, inject_placeholders: false, max_image_dimension: 1400 };
  }
  return cfg;
}

async function extractViaNode(nodeMod, bytes, filename, opts) {
  const input = {
    kind: "bytes",
    bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
    mimeType: "application/pdf",
    filename: filename || "document.pdf",
  };
  const cfg = buildXbergConfig(opts);
  const raw = await nodeMod.extract(input, cfg);
  return normalizeXbergResult(raw);
}

async function extractViaCli(cliBin, bytes, filename, opts) {
  const safeExt = path.extname(filename || ".pdf").toLowerCase() === ".pdf" ? ".pdf" : ".pdf";
  const tmpPath = path.join(os.tmpdir(), `usmle-xberg-${crypto.randomUUID()}${safeExt}`);
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  await fs.promises.writeFile(tmpPath, buf);
  try {
    const cfgJson = JSON.stringify(buildSnakeXbergConfig(opts));
    const args = ["extract", tmpPath, "--format", "json", "--config-json", cfgJson];
    const { stdout } = await execFileAsync(cliBin, args, {
      timeout: Math.min(300_000, Math.max(15_000, Number(opts.timeoutMs) || 120_000)),
      maxBuffer: 128 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    return normalizeXbergResult(parsed);
  } finally {
    await fs.promises.unlink(tmpPath).catch(() => undefined);
  }
}

async function extractViaServer(serverUrl, bytes, filename, opts, fetchImpl = globalThis.fetch) {
  const base = sanitizeServerUrl(serverUrl || DEFAULT_SERVER_URL);
  if (!base) throw new Error("Invalid Xberg server URL");
  const form = new FormData();
  const blob = new Blob([bytes], { type: "application/pdf" });
  form.append("file", blob, filename || "document.pdf");
  form.append("config", JSON.stringify(buildSnakeXbergConfig(opts)));

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Math.min(300_000, Math.max(15_000, Number(opts.timeoutMs) || 120_000)));
  try {
    const res = await fetchImpl(`${base}/extract`, { method: "POST", body: form, signal: ac.signal });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Xberg server HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    const json = await res.json();
    return normalizeXbergResult(json);
  } finally {
    clearTimeout(timer);
  }
}

async function extractPdf(req = {}, deps = {}) {
  const {
    bytes,
    filename = "document.pdf",
    ocr = false,
    outputFormat = "plain",
    extractImages = false,
    serverUrl,
    cliPath,
    timeoutMs,
  } = req || {};
  if (!bytes || typeof bytes.byteLength !== "number" || bytes.byteLength === 0) {
    return { ok: false, error: "Empty PDF payload." };
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    return { ok: false, error: "PDF exceeds 400 MB limit." };
  }

  const opts = { ocr, outputFormat, extractImages, timeoutMs };
  const t0 = Date.now();

  // Tier 1: Native @xberg-io/xberg NAPI-RS bindings
  const nodeMod = deps.nodeMod !== undefined ? deps.nodeMod : loadNodeXberg();
  if (nodeMod) {
    try {
      const normalized = await extractViaNode(nodeMod, bytes, filename, opts);
      return { ok: true, backend: "node", ...normalized, elapsedMs: Date.now() - t0 };
    } catch (e) {
      // Fall through to CLI / server if native call unexpectedly fails
      const msg = e && e.message ? e.message : String(e);
      if (deps.noFallback) return { ok: false, error: msg };
    }
  }

  // Tier 2: Local xberg CLI binary
  const cli = await checkCli(cliPath);
  if (cli.available) {
    try {
      const normalized = await extractViaCli(cli.bin, bytes, filename, opts);
      return { ok: true, backend: "cli", ...normalized, elapsedMs: Date.now() - t0 };
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      if (deps.noFallback) return { ok: false, error: msg };
    }
  }

  // Tier 3: Local xberg serve REST API
  const srv = await checkServer(serverUrl, deps.fetch);
  if (srv.available) {
    try {
      const normalized = await extractViaServer(srv.base, bytes, filename, opts, deps.fetch);
      return { ok: true, backend: "server", ...normalized, elapsedMs: Date.now() - t0 };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  return { ok: false, error: "Xberg engine is not installed or running." };
}

module.exports = {
  DEFAULT_SERVER_URL,
  normalizeXbergResult,
  buildXbergConfig,
  buildSnakeXbergConfig,
  getStatus,
  extractPdf,
};
