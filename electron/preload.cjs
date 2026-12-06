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
});
