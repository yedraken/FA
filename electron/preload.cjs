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
  fileSyncReadOpen: (target) => ipcRenderer.invoke("fa:file-sync-read-open", target),
  fileSyncReadChunk: (req) => ipcRenderer.invoke("fa:file-sync-read-chunk", req),
  fileSyncReadClose: (req) => ipcRenderer.invoke("fa:file-sync-read-close", req),
  fileSyncWriteOpen: (target) => ipcRenderer.invoke("fa:file-sync-write-open", target),
  fileSyncWriteChunk: (req) => ipcRenderer.invoke("fa:file-sync-write-chunk", req),
  fileSyncWriteCommit: (req) => ipcRenderer.invoke("fa:file-sync-write-commit", req),
  fileSyncWriteAbort: (req) => ipcRenderer.invoke("fa:file-sync-write-abort", req),
  fileSyncPdfList: (target) => ipcRenderer.invoke("fa:file-sync-pdf-list", target),
  fileSyncPdfWrite: (req) => ipcRenderer.invoke("fa:file-sync-pdf-write", req),
  fileSyncPdfRead: (req) => ipcRenderer.invoke("fa:file-sync-pdf-read", req),
  fileSyncPdfDelete: (req) => ipcRenderer.invoke("fa:file-sync-pdf-delete", req),
});
