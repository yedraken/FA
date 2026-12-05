// Windows desktop shell. Serves the static export from /out over a private app:// scheme
// (so IndexedDB, absolute /_next paths and client routing all work) and performs AI HTTP calls
// in the main process, which avoids browser CORS limits for every provider.
const { app, BrowserWindow, protocol, net, ipcMain, shell, Menu } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const OUT = path.join(__dirname, "..", "out");

// Keep using the original data folder so questions, notes and review history survive the rename
// from "FA Step 1 QBank" to "USMLE QBank Studio".
app.setPath("userData", path.join(app.getPath("appData"), "FA Step 1 QBank"));

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  let file = path.normalize(path.join(OUT, clean));
  if (!file.startsWith(OUT)) return path.join(OUT, "index.html");
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
  if (!fs.existsSync(file)) file = path.join(OUT, "404.html");
  if (!fs.existsSync(file)) file = path.join(OUT, "index.html");
  return file;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: "USMLE QBank Studio",
    backgroundColor: "#f4f6f9",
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
  protocol.handle("app", (request) => {
    const { pathname } = new URL(request.url);
    return net.fetch(pathToFileURL(resolveFile(pathname)).toString());
  });

  ipcMain.handle("fa:http-post", async (_event, req) => {
    const { url, headers, body } = req || {};
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new Error("Only http(s) URLs are allowed.");
    const res = await net.fetch(url, { method: "POST", headers, body });
    return { status: res.status, text: await res.text() };
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: "File", submenu: [{ role: "quit" }] },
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
