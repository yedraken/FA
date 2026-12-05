// Exposes a minimal bridge for AI and online media HTTP calls (see src/lib/ai/transport.ts).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("faNative", {
  post: (url, headers, body, timeoutMs) => ipcRenderer.invoke("fa:http-post", { url, headers, body, timeoutMs }),
  get: (url, headers) => ipcRenderer.invoke("fa:http-get", { url, headers }),
  getDataUrl: (url, headers) => ipcRenderer.invoke("fa:http-get-dataurl", { url, headers }),
});
