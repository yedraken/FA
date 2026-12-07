// Exposes a minimal bridge for AI, online media HTTP calls, and native Xberg PDF extraction.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("faNative", {
  post: (url, headers, body, timeoutMs) => ipcRenderer.invoke("fa:http-post", { url, headers, body, timeoutMs }),
  get: (url, headers) => ipcRenderer.invoke("fa:http-get", { url, headers }),
  getDataUrl: (url, headers) => ipcRenderer.invoke("fa:http-get-dataurl", { url, headers }),
  xbergStatus: (opts) => ipcRenderer.invoke("fa:xberg-status", opts),
  xbergExtractPdf: (req) => ipcRenderer.invoke("fa:xberg-extract-pdf", req),
  ocrStatus: () => ipcRenderer.invoke("fa:ocr-status"),
  ocrImages: (images) => ipcRenderer.invoke("fa:ocr-images", { images }),
  googleOAuthStart: (opts) => ipcRenderer.invoke("fa:google-oauth-start", opts),
  googleOAuthRefresh: (opts) => ipcRenderer.invoke("fa:google-oauth-refresh", opts),
  fileSyncPick: (kind) => ipcRenderer.invoke("fa:file-sync-pick", { kind }),
  fileSyncStat: (target) => ipcRenderer.invoke("fa:file-sync-stat", target),
  fileSyncRead: (target) => ipcRenderer.invoke("fa:file-sync-read", target),
  fileSyncWrite: (req) => ipcRenderer.invoke("fa:file-sync-write", req),
  fileSyncPdfList: (target) => ipcRenderer.invoke("fa:file-sync-pdf-list", target),
  fileSyncPdfWrite: (req) => ipcRenderer.invoke("fa:file-sync-pdf-write", req),
  fileSyncPdfRead: (req) => ipcRenderer.invoke("fa:file-sync-pdf-read", req),
  fileSyncPdfDelete: (req) => ipcRenderer.invoke("fa:file-sync-pdf-delete", req),
});
