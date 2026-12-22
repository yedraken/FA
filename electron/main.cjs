// Windows desktop shell. Serves the static export from /out over a private app:// scheme
// (so IndexedDB, absolute /_next paths and client routing all work) and performs AI HTTP calls
// in the main process, which avoids browser CORS limits for every provider.
const { app, BrowserWindow, protocol, net, ipcMain, shell, Menu, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { resolveAppFile } = require("./resolveAppFile.cjs");
const xbergBridge = require("./xbergBridge.cjs");
const windowsOcr = require("./windowsOcr.cjs");
const googleOAuth = require("./googleOAuth.cjs");
const fileSyncBridge = require("./fileSyncBridge.cjs");
const netPolicy = require("./netPolicy.cjs");

// ---- Native HTTP bridge policy: built-in hosts pass; anything else needs a one-time native "Allow" ----
let approvedOrigins = null;
const pendingAsks = new Map();
const recentlyBlocked = new Map();
const approvedFile = () => path.join(app.getPath("userData"), "allowed-network-origins.json");

async function guardUrl(event, url) {
  if (!netPolicy.isTrustedSender(event.senderFrame && event.senderFrame.url)) throw new Error("Blocked: request from a page outside the app.");
  if (typeof url !== "string") throw new Error("Only http(s) URLs are allowed.");
  approvedOrigins = approvedOrigins || netPolicy.loadApproved(approvedFile());
  const verdict = netPolicy.classifyUrl(url, approvedOrigins);
  if (verdict === "allowed") return;
  if (verdict === "invalid") throw new Error("Only plain http(s) URLs are allowed.");
  const { origin, hostname } = new URL(url);
  const blockedAt = recentlyBlocked.get(origin);
  if (blockedAt && Date.now() - blockedAt < 120_000) throw new Error(`MQB blocked a request to ${origin}. Try again in a couple of minutes to be asked again.`);
  if (!pendingAsks.has(origin)) {
    const win = BrowserWindow.fromWebContents(event.sender) || undefined;
    const local = netPolicy.isPrivateHost(hostname);
    const ask = dialog
      .showMessageBox(win, {
        type: "question",
        buttons: ["Allow", "Block"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: "Allow network access?",
        message: `Allow MQB to connect to ${origin}?`,
        detail: local
          ? "This address is on your computer or local network, for example a local AI model server. Allow it only if you set it up yourself."
          : "MQB doesn't use this site by default, for example a custom AI endpoint. Allow it only if you added it yourself.",
      })
      .then((r) => {
        const ok = r.response === 0;
        if (ok) {
          approvedOrigins.add(origin);
          netPolicy.saveApproved(approvedFile(), approvedOrigins);
        } else recentlyBlocked.set(origin, Date.now());
        return ok;
      })
      .finally(() => pendingAsks.delete(origin));
    pendingAsks.set(origin, ask);
  }
  if (!(await pendingAsks.get(origin) ?? approvedOrigins.has(origin))) {
    throw new Error(`MQB blocked a request to ${origin}. If you added this endpoint yourself, try again and choose Allow.`);
  }
}

/** Every native feature (files, network, OCR) answers the app's own pages only, never a page from the internet. */
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!netPolicy.isTrustedSender(event.senderFrame && event.senderFrame.url)) throw new Error("Blocked: request from a page outside the app.");
    return fn(event, ...args);
  });
}

// Links in notes and AI text open in the normal browser. No outside page ever loads in an app window, where it would
// sit next to the native bridge.
app.on("web-contents-created", (_event, contents) => {
  const guard = (event, url) => {
    const target = netPolicy.navigationTarget(url);
    if (target === "app") return;
    event.preventDefault();
    if (target === "external") shell.openExternal(url);
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const OUT = path.join(__dirname, "..", "out");
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

// Keep using the original data folder so questions, notes and review history survive the rename
// from "FA Step 1 QBank" to "Medical Question Bank (MQB)".
app.setPath("userData", path.join(app.getPath("appData"), "FA Step 1 QBank"));

/** window.open and target="_blank": outside links go to the normal browser, everything else is refused. */
function openWindow({ url }) {
  if (netPolicy.navigationTarget(url) === "external") shell.openExternal(url);
  return { action: "deny" };
}

let recallWindow;
function showRecall(){
 if(recallWindow && !recallWindow.isDestroyed()){
   if(recallWindow.isMinimized())recallWindow.restore();
   recallWindow.focus();
   return;
 }
 recallWindow = new BrowserWindow({
   title:"Quick Recall", width:540, height:800, minWidth:360, minHeight:500, autoHideMenuBar:true,
   webPreferences:{contextIsolation:true, sandbox:true, nodeIntegration:false, preload:path.join(__dirname,"preload.cjs")}
 });
 recallWindow.webContents.setWindowOpenHandler(openWindow);
 recallWindow.loadURL("app://local/recall/");
}
function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: "Medical Question Bank (MQB)",
    backgroundColor: "#f7f8fa",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      // Keep syncs and imports running at full speed when the window is minimised or covered
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (netPolicy.navigationTarget(url) === "app") win.loadURL(url);
    else openWindow({ url });
    return { action: "deny" };
  });
  win.loadURL("app://local/");
}

app.whenReady().then(() => {
  protocol.handle("app", async (request) => {
    const { pathname } = new URL(request.url);
    const { filePath, status, mime } = resolveAppFile(OUT, pathname);
    if (!filePath) {
      return new Response(null, { status, headers: { "content-type": mime } });
    }
    const buf = await fs.promises.readFile(filePath);
    const isHead = request.method && request.method.toUpperCase() === "HEAD";
    return new Response(isHead ? null : buf, {
      status,
      headers: {
        "content-type": mime,
        "content-length": String(buf.byteLength),
      },
    });
  });

  handle("fa:http-post", async (_event, req) => {
    const { url, headers, body, timeoutMs } = req || {};
    await guardUrl(_event, url);
    const ms = Math.min(300_000, Math.max(5_000, Number(timeoutMs) || 120_000));
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), ms);
    try {
      const res = await net.fetch(url, { method: "POST", headers, body, signal: ac.signal });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      if (e && (e.name === "AbortError" || ac.signal.aborted)) {
        throw new Error(`Request timed out after ${Math.round(ms / 1000)}s`);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  });

  handle("fa:http-get", async (_event, req) => {
    const { url, headers } = req || {};
    await guardUrl(_event, url);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 25_000);
    try {
      const res = await net.fetch(url, { method: "GET", headers, signal: ac.signal });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      if (e && (e.name === "AbortError" || ac.signal.aborted)) {
        throw new Error("Request timed out after 25s");
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  });

  handle("fa:http-get-dataurl", async (_event, req) => {
    const { url, headers } = req || {};
    await guardUrl(_event, url);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 25_000);
    try {
      const res = await net.fetch(url, { method: "GET", headers, signal: ac.signal });
      if (res.status < 200 || res.status >= 300) {
        return { status: res.status, dataUrl: "", mimeType: "" };
      }
      const rawType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!rawType.startsWith("image/")) {
        throw new Error(`Expected image/* response, got ${rawType || "unknown"}`);
      }
      const lenHeader = Number(res.headers.get("content-length") || 0);
      if (lenHeader > MAX_IMAGE_BYTES) throw new Error("Image exceeds 10 MB limit.");
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error("Image exceeds 10 MB limit.");
      return {
        status: res.status,
        mimeType: rawType,
        dataUrl: `data:${rawType};base64,${buf.toString("base64")}`,
      };
    } catch (e) {
      if (e && (e.name === "AbortError" || ac.signal.aborted)) {
        throw new Error("Image request timed out after 25s");
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  });

  handle("fa:xberg-status", async (_event, opts) => {
    return xbergBridge.getStatus(opts || {}, { fetch: net.fetch });
  });

  handle("fa:xberg-extract-pdf", async (_event, req) => {
    return xbergBridge.extractPdf(req || {}, { fetch: net.fetch });
  });

  handle("fa:ocr-status", async () => windowsOcr.getStatus());
  handle("fa:ocr-images", async (_event, req) => windowsOcr.recognize(req || {}));

  handle("fa:google-oauth-start", async (_event, opts) => {
    return googleOAuth.startDesktopOAuth(opts || {}, {
      openExternal: (url) => shell.openExternal(url),
      fetch: net.fetch,
    });
  });

  handle("fa:google-oauth-refresh", async (_event, opts) => {
    return googleOAuth.refreshDesktopToken(opts || {}, { fetch: net.fetch });
  });

  handle("fa:file-sync-pick", async (event, req) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return fileSyncBridge.pickSyncTarget(dialog, win, req?.kind || "file");
  });

  handle("fa:file-sync-stat", async (_event, target) => {
    return fileSyncBridge.statSyncTarget(target || {});
  });

  handle("fa:file-sync-read", async (_event, target) => {
    return fileSyncBridge.readSyncTarget(target || {});
  });

  handle("fa:file-sync-write", async (_event, req) => {
    return fileSyncBridge.writeSyncTargetAtomic(req || {});
  });

  handle("fa:file-sync-read-open", async (_event, target) => {
    return fileSyncBridge.openSyncReadStream(target || {});
  });

  handle("fa:file-sync-read-chunk", async (_event, req) => {
    return fileSyncBridge.readSyncStreamChunk(req || {});
  });

  handle("fa:file-sync-read-close", async (_event, req) => {
    return fileSyncBridge.closeSyncReadStream(req || {});
  });

  handle("fa:file-sync-write-open", async (_event, target) => {
    return fileSyncBridge.beginSyncWriteStream(target || {});
  });

  handle("fa:file-sync-write-chunk", async (_event, req) => {
    return fileSyncBridge.writeSyncStreamChunk(req || {});
  });

  handle("fa:file-sync-write-commit", async (_event, req) => {
    return fileSyncBridge.commitSyncWriteStream(req || {});
  });

  handle("fa:file-sync-write-abort", async (_event, req) => {
    return fileSyncBridge.abortSyncWriteStream(req || {});
  });

  handle("fa:journal", (_event, req) => fileSyncBridge.journalFile(req));
  handle("fa:file-sync-pdf-list", async (_event, target) => {
    return fileSyncBridge.listFolderPdfs(target || {});
  });

  handle("fa:file-sync-pdf-write", async (_event, req) => {
    return fileSyncBridge.writeFolderPdf(req || {});
  });

  handle("fa:file-sync-pdf-read", async (_event, req) => {
    return fileSyncBridge.readFolderPdf(req || {});
  });

  handle("fa:file-sync-pdf-delete", async (_event, req) => {
    return fileSyncBridge.deleteFolderPdf(req || {});
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: "File", submenu: [{label:"Quick Recall",accelerator:"CmdOrCtrl+Shift+Q",click:showRecall},{type:"separator"}, { role: "quit" }] },
      { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
      { label: "View", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" }] },
    ]),
  );
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
