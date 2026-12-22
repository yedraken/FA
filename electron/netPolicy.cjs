// Network policy for the renderer's native HTTP bridge (fa:http-*). The bridge exists so AI providers that block
// browser requests (CORS) still work in the desktop app, which also means it can reach any host, including
// services on the user's own computer or network. Built-in hosts are allowed; any other host (a custom AI
// endpoint, a local model server) needs a one-time "Allow" in a native dialog the web page can't fake or click.
// Pure functions here; main.cjs owns the dialog and the saved list.

const fs = require("node:fs");
const path = require("node:path");

/** Registrable domains the app itself talks to (AI providers, Google sign-in and Drive, open image sources). */
const BUILTIN_DOMAINS = [
  // AI providers
  "anthropic.com",
  "openai.com",
  "googleapis.com",
  "openrouter.ai",
  "x.ai",
  "mistral.ai",
  "groq.com",
  "deepseek.com",
  // Google sign-in and Drive downloads
  "google.com",
  "googleusercontent.com",
  // Open-licence image and reference sources
  "wikimedia.org",
  "wikipedia.org",
  "wellcomecollection.org",
  "nih.gov",
  "reactome.org",
  "github.com",
  "githubusercontent.com",
];

/** Exact origins allowed by default: the Ollama default endpoint shipped in the provider list. */
const BUILTIN_ORIGINS = ["http://localhost:11434", "http://127.0.0.1:11434"];

function parse(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u;
  } catch {
    return null;
  }
}

/** "allowed" | "ask" | "invalid" for a request URL, given the user's approved origins. */
function classifyUrl(url, approvedOrigins = new Set()) {
  const u = parse(url);
  if (!u || u.username || u.password) return "invalid";
  if (approvedOrigins.has(u.origin) || BUILTIN_ORIGINS.includes(u.origin)) return "allowed";
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  // Built-in domains are only trusted over https (never a plain-http downgrade).
  if (u.protocol === "https:" && BUILTIN_DOMAINS.some((d) => host === d || host.endsWith("." + d))) return "allowed";
  return "ask";
}

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h.endsWith(".local") ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^169\.254\./.test(h) ||
    h === "::1" ||
    /^f[cd][0-9a-f]{2}:/.test(h)
  );
}

/** Only the app's own pages may use the bridge (not an embedded or navigated-to page). */
function isTrustedSender(frameUrl) {
  return typeof frameUrl === "string" && frameUrl.startsWith("app://local/");
}

/** Where a link may go: "app" stays in the window, "external" opens in the normal browser, "block" goes nowhere. */
function navigationTarget(url) {
  if (isTrustedSender(url)) return "app";
  return parse(url) ? "external" : "block";
}

function loadApproved(file) {
  try {
    const list = JSON.parse(fs.readFileSync(file, "utf8"));
    return new Set(Array.isArray(list) ? list.filter((o) => typeof o === "string") : []);
  } catch {
    return new Set();
  }
}

function saveApproved(file, set) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([...set].sort(), null, 2));
  } catch {
    /* the approval still holds for this session */
  }
}

module.exports = { BUILTIN_DOMAINS, BUILTIN_ORIGINS, classifyUrl, isPrivateHost, isTrustedSender, navigationTarget, loadApproved, saveApproved };
