import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { timeoutSignal } from "../src/lib/util/abort";
import { ensureFreshDriveToken, fetchDriveUser, setDriveSession } from "../src/lib/sync/googleDrive";
import { assertSafeTransport, isPrivateNetworkHost, secureUrl } from "../src/lib/ai/transport";
import { sanitizeMedicalSvg, stripActiveSvg } from "../src/lib/media/customSvgAi";

const require = createRequire(import.meta.url);
const netPolicy = require("../electron/netPolicy.cjs") as {
  classifyUrl: (url: string, approved?: Set<string>) => "allowed" | "ask" | "invalid";
  isTrustedSender: (frameUrl: unknown) => boolean;
  isPrivateHost: (host: string) => boolean;
  navigationTarget: (url: string) => "app" | "external" | "block";
  loadApproved: (file: string) => Set<string>;
  saveApproved: (file: string, set: Set<string>) => void;
};

test("timeoutSignal aborts even where AbortSignal.timeout is missing (old Android WebViews)", async () => {
  const original = (AbortSignal as unknown as { timeout?: unknown }).timeout;
  try {
    delete (AbortSignal as unknown as { timeout?: unknown }).timeout;
    const s = timeoutSignal(20);
    assert.equal(s.aborted, false);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(s.aborted, true);
    assert.equal((s.reason as DOMException).name, "TimeoutError");
  } finally {
    (AbortSignal as unknown as { timeout?: unknown }).timeout = original;
  }
});

test("Drive session renews a token about to expire and retries once after a 401", async () => {
  const realFetch = globalThis.fetch;
  const seen: string[] = [];
  let reject401 = false;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get("Authorization") ?? "";
    seen.push(auth);
    if (reject401 && auth === "Bearer t2") return new Response("{}", { status: 401 });
    return Response.json({ user: { displayName: "Ada", emailAddress: "ada@example.com" } });
  }) as typeof fetch;
  try {
    let n = 1;
    const refreshed: string[] = [];
    setDriveSession({
      accessToken: "t1",
      expiresAt: Date.now() + 60_000, // inside the 5-minute margin
      refresh: async () => ({ accessToken: `t${++n}`, expiresAt: Date.now() + 3_600_000 }),
      onRefresh: (t) => refreshed.push(t.accessToken),
    });
    await fetchDriveUser("t1");
    assert.equal(seen.at(-1), "Bearer t2", "renewed before the request");
    assert.deepEqual(refreshed, ["t2"]);

    // A token captured at the start of a long sync keeps working after renewal, and a 401 renews again.
    reject401 = true;
    const user = await fetchDriveUser("t1");
    assert.equal(user.displayName, "Ada");
    assert.deepEqual(seen.slice(-2), ["Bearer t2", "Bearer t3"]);

    // Starting a sync renews when the token would expire during it.
    assert.equal(await ensureFreshDriveToken("t1", 2 * 3_600_000), "t4");
    // Tokens from other sessions pass through untouched.
    setDriveSession(null);
    await fetchDriveUser("manual");
    assert.equal(seen.at(-1), "Bearer manual");
  } finally {
    globalThis.fetch = realFetch;
    setDriveSession(null);
  }
});

test("Electron bridge policy: built-in https hosts pass, others need approval, odd URLs are refused", () => {
  const approved = new Set(["http://192.168.1.20:11434"]);
  assert.equal(netPolicy.classifyUrl("https://api.openai.com/v1/chat/completions"), "allowed");
  assert.equal(netPolicy.classifyUrl("https://upload.wikimedia.org/a.png"), "allowed");
  assert.equal(netPolicy.classifyUrl("https://openi.nlm.nih.gov/api"), "allowed");
  assert.equal(netPolicy.classifyUrl("http://localhost:11434/v1/models"), "allowed", "default Ollama endpoint");
  assert.equal(netPolicy.classifyUrl("http://api.openai.com/v1"), "ask", "no plain-http downgrade of built-ins");
  assert.equal(netPolicy.classifyUrl("https://evil-openai.com/v1"), "ask", "suffix must be a whole label");
  assert.equal(netPolicy.classifyUrl("http://localhost:8080/admin"), "ask");
  assert.equal(netPolicy.classifyUrl("http://192.168.1.20:11434/v1", approved), "allowed");
  assert.equal(netPolicy.classifyUrl("file:///etc/passwd"), "invalid");
  assert.equal(netPolicy.classifyUrl("https://user:pw@api.openai.com/"), "invalid");
  assert.equal(netPolicy.isTrustedSender("app://local/exam/"), true);
  assert.equal(netPolicy.isTrustedSender("https://example.com/"), false);
  assert.equal(netPolicy.isPrivateHost("10.0.0.5"), true);
  assert.equal(netPolicy.isPrivateHost("8.8.8.8"), false);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "np-")), "allowed.json");
  netPolicy.saveApproved(file, approved);
  assert.deepEqual([...netPolicy.loadApproved(file)], ["http://192.168.1.20:11434"]);
  assert.equal(netPolicy.loadApproved(path.join(os.tmpdir(), "missing-np.json")).size, 0);
});

test("nothing travels over plain http to the internet; local servers and https are fine", () => {
  assert.throws(() => assertSafeTransport("http://api.example.com/v1/chat"), /unencrypted http/);
  assert.throws(() => assertSafeTransport("http://8.8.8.8/v1/models?key=abc"), /unencrypted http/);
  assert.doesNotThrow(() => assertSafeTransport("https://api.example.com/v1/chat"));
  for (const host of ["192.168.1.20", "localhost", "my-pc", "my-pc.local", "nas.lan", "[::1]"]) assert.doesNotThrow(() => assertSafeTransport(`http://${host}:11434/v1/chat`), host);
  assert.equal(secureUrl("http://images.example.org/a.png"), "https://images.example.org/a.png");
  assert.equal(secureUrl("http://192.168.1.20/a.png"), "http://192.168.1.20/a.png");
  assert.equal(isPrivateNetworkHost("172.20.1.1"), true);
  assert.equal(isPrivateNetworkHost("172.40.1.1"), false);
  assert.equal(isPrivateNetworkHost("local.example.com"), false);
});

test("Windows app: outside pages never open in an app window, and every native feature checks who is asking", () => {
  assert.equal(netPolicy.navigationTarget("app://local/review/"), "app");
  assert.equal(netPolicy.navigationTarget("https://example.com/"), "external");
  assert.equal(netPolicy.navigationTarget("app://evil/"), "block");
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ms-settings:", "data:text/html,x", ""]) assert.equal(netPolicy.navigationTarget(url), "block", url);
  const main = fs.readFileSync(path.join(process.cwd(), "electron/main.cjs"), "utf8");
  assert.equal(main.match(/ipcMain\.handle\(/g)?.length, 1, "register native features through handle(), which checks the sender");
});

test("SVG sanitizer removes known script vectors and keeps internal references and styles", () => {
  const pad = "<rect x='0' y='0' width='10' height='10'/>".repeat(4);
  const dirty = [
    `<svg/onload=alert(1) viewBox="0 0 10 10">${pad}</svg>`,
    `<svg viewBox="0 0 10 10"><a href="&#106;avascript:alert(1)"><text>x</text></a>${pad}</svg>`,
    `<svg viewBox="0 0 10 10"><a xlink:href=javascript:alert(1)>x</a><animate attributeName="href" to="javascript:alert(1)"/><set attributeName="href" to="javascript:x"/>${pad}</svg>`,
    `<svg viewBox="0 0 10 10"><script/><script src="x"></script><foreignObject><div onclick="x">y</div></foreignObject><image href="http://x/y.png"/>${pad}</svg>`,
    `<svg viewBox="0 0 10 10"><a href=" data:text/html,<script>x</script>">x</a>${pad}</svg>`,
  ];
  for (const d of dirty) {
    const out = sanitizeMedicalSvg(d);
    assert.doesNotMatch(out, /onload|onclick|javascript|<script|<animate|<set\b|<foreignObject|<image|data:text/i, out);
  }
  const clean = stripActiveSvg(
    `<svg><defs><marker id="arrow"><path d="M0 0L10 5z"/></marker></defs><use href="#arrow"/><rect fill="url(#g)" style="background:url(http://evil/x)"/><style>@import url(http://evil.css); .a{fill:red}</style></svg>`,
  );
  assert.match(clean, /<use href="#arrow"\/>/);
  assert.match(clean, /fill="url\(#g\)"/);
  assert.match(clean, /\.a\{fill:red\}/);
  assert.doesNotMatch(clean, /evil/);
});
