const path = require("node:path");
const fs = require("node:fs");

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

function mimeFor(filePath) {
  return MIME_MAP[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

/**
 * Resolves a request pathname inside `outDir` safely for both GET and HEAD requests.
 * Missing static/RSC files return status 404 with filePath=null instead of 404.html as 200 OK.
 */
function resolveAppFile(outDir, urlPath) {
  const root = path.resolve(outDir);
  let decoded = "/";
  try {
    decoded = decodeURIComponent(String(urlPath || "/").split("?")[0]);
  } catch {
    decoded = "/";
  }
  const rel = decoded.replace(/^\/+/, "");
  let candidate = path.resolve(root, rel);

  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    const fallback = path.join(root, "index.html");
    return { filePath: fs.existsSync(fallback) ? fallback : null, status: 403, mime: "text/html; charset=utf-8" };
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "index.html");
  } else if (!fs.existsSync(candidate) && !path.extname(candidate) && fs.existsSync(`${candidate}.html`)) {
    candidate = `${candidate}.html`;
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return { filePath: candidate, status: 200, mime: mimeFor(candidate) };
  }

  const ext = path.extname(rel).toLowerCase();
  if (ext && ext !== ".html") {
    return { filePath: null, status: 404, mime: mimeFor(rel) };
  }

  const notFound = path.join(root, "404.html");
  if (fs.existsSync(notFound)) {
    return { filePath: notFound, status: 404, mime: "text/html; charset=utf-8" };
  }
  const index = path.join(root, "index.html");
  return { filePath: fs.existsSync(index) ? index : null, status: 404, mime: "text/html; charset=utf-8" };
}

module.exports = { resolveAppFile, mimeFor };
