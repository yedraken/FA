// Exposes a minimal bridge for AI HTTP calls (see src/lib/ai/transport.ts).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("faNative", {
  post: (url, headers, body) => ipcRenderer.invoke("fa:http-post", { url, headers, body }),
});
