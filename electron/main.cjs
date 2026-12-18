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

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const OUT = path.join(__dirname, "..", "out");
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

// Keep using the original data folder so questions, notes and review history survive the rename
// from "FA Step 1 QBank" to "Medical Question Bank (MQB)".
app.setPath("userData", path.join(app.getPath("appData"), "FA Step 1 QBank"));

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
 recallWindow.webContents.setWindowOpenHandler(()=>({action:"deny"}));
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
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("app://")) {
      win.loadURL(url);
      return { action: "deny" };
    }
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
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

  ipcMain.handle("fa:http-post", async (_event, req) => {
    const { url, headers, body, timeoutMs } = req || {};
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new Error("Only http(s) URLs are allowed.");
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

  ipcMain.handle("fa:http-get", async (_event, req) => {
    const { url, headers } = req || {};
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new Error("Only http(s) URLs are allowed.");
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

  ipcMain.handle("fa:http-get-dataurl", async (_event, req) => {
    const { url, headers } = req || {};
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new Error("Only http(s) URLs are allowed.");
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

  ipcMain.handle("fa:xberg-status", async (_event, opts) => {
    return xbergBridge.getStatus(opts || {}, { fetch: net.fetch });
  });

  ipcMain.handle("fa:xberg-extract-pdf", async (_event, req) => {
    return xbergBridge.extractPdf(req || {}, { fetch: net.fetch });
  });

  ipcMain.handle("fa:ocr-status", async () => windowsOcr.getStatus());
  ipcMain.handle("fa:ocr-images", async (_event, req) => windowsOcr.recognize(req || {}));

  ipcMain.handle("fa:google-oauth-start", async (_event, opts) => {
    return googleOAuth.startDesktopOAuth(opts || {}, {
      openExternal: (url) => shell.openExternal(url),
      fetch: net.fetch,
    });
  });

  ipcMain.handle("fa:google-oauth-refresh", async (_event, opts) => {
    return googleOAuth.refreshDesktopToken(opts || {}, { fetch: net.fetch });
  });

  ipcMain.handle("fa:file-sync-pick", async (event, req) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return fileSyncBridge.pickSyncTarget(dialog, win, req?.kind || "file");
  });

  ipcMain.handle("fa:file-sync-stat", async (_event, target) => {
    return fileSyncBridge.statSyncTarget(target || {});
  });

  ipcMain.handle("fa:file-sync-read", async (_event, target) => {
    return fileSyncBridge.readSyncTarget(target || {});
  });

  ipcMain.handle("fa:file-sync-write", async (_event, req) => {
    return fileSyncBridge.writeSyncTargetAtomic(req || {});
  });

  ipcMain.handle("fa:file-sync-read-open", async (_event, target) => {
    return fileSyncBridge.openSyncReadStream(target || {});
  });

  ipcMain.handle("fa:file-sync-read-chunk", async (_event, req) => {
    return fileSyncBridge.readSyncStreamChunk(req || {});
  });

  ipcMain.handle("fa:file-sync-read-close", async (_event, req) => {
    return fileSyncBridge.closeSyncReadStream(req || {});
  });

  ipcMain.handle("fa:file-sync-write-open", async (_event, target) => {
    return fileSyncBridge.beginSyncWriteStream(target || {});
  });

  ipcMain.handle("fa:file-sync-write-chunk", async (_event, req) => {
    return fileSyncBridge.writeSyncStreamChunk(req || {});
  });

  ipcMain.handle("fa:file-sync-write-commit", async (_event, req) => {
    return fileSyncBridge.commitSyncWriteStream(req || {});
  });

  ipcMain.handle("fa:file-sync-write-abort", async (_event, req) => {
    return fileSyncBridge.abortSyncWriteStream(req || {});
  });

  ipcMain.handle("fa:journal", (_event, req) => fileSyncBridge.journalFile(req));
  ipcMain.handle("fa:file-sync-pdf-list", async (_event, target) => {
    return fileSyncBridge.listFolderPdfs(target || {});
  });

  ipcMain.handle("fa:file-sync-pdf-write", async (_event, req) => {
    return fileSyncBridge.writeFolderPdf(req || {});
  });

  ipcMain.handle("fa:file-sync-pdf-read", async (_event, req) => {
    return fileSyncBridge.readFolderPdf(req || {});
  });

  ipcMain.handle("fa:file-sync-pdf-delete", async (_event, req) => {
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
