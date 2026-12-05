// HTTP transport for AI calls. The app has no server, so requests go straight from the client:
// - Windows app (Electron): through the main process (no CORS, Chromium network stack)
// - Android app (Capacitor): through the native CapacitorHttp plugin (no CORS)
// - Browser / dev server: plain fetch (works for providers that allow browser CORS)

export interface HttpResult {
  status: number;
  text: string;
}

interface FaNative {
  post(url: string, headers: Record<string, string>, body: string): Promise<HttpResult>;
  get?(url: string, headers?: Record<string, string>): Promise<HttpResult>;
  getDataUrl?(url: string, headers?: Record<string, string>): Promise<{ status: number; dataUrl: string; mimeType: string }>;
}

interface CapacitorHttpPlugin {
  request(opts: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    data?: unknown;
    responseType?: string;
    connectTimeout?: number;
    readTimeout?: number;
  }): Promise<{ status: number; data: unknown; headers?: Record<string, string> }>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: { CapacitorHttp?: CapacitorHttpPlugin };
}

function nativeBridge(): FaNative | undefined {
  return (globalThis as { faNative?: FaNative }).faNative;
}

function capacitorHttp(): CapacitorHttpPlugin | undefined {
  const cap = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap?.isNativePlatform?.()) return undefined;
  return cap.Plugins?.CapacitorHttp;
}

export function runtimeName(): "windows-app" | "android-app" | "browser" {
  if (nativeBridge()) return "windows-app";
  if (capacitorHttp()) return "android-app";
  return "browser";
}

export async function postJson(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<HttpResult> {
  const payload = JSON.stringify(body);
  const allHeaders = { "content-type": "application/json", ...headers };

  const native = nativeBridge();
  if (native) return native.post(url, allHeaders, payload);

  const cap = capacitorHttp();
  if (cap) {
    const r = await cap.request({
      url,
      method: "POST",
      headers: allHeaders,
      data: body,
      responseType: "text",
      connectTimeout: 30_000,
      readTimeout: 300_000,
    });
    return { status: r.status, text: typeof r.data === "string" ? r.data : JSON.stringify(r.data) };
  }

  try {
    const res = await fetch(url, { method: "POST", headers: allHeaders, body: payload, signal });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error(
      `Network error calling ${new URL(url).host}. If you're using the app in a web browser, this provider may block browser requests (CORS); use the Windows or Android app, or pick another provider. (${(e as Error).message})`,
    );
  }
}

export async function getText(url: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<HttpResult> {
  const native = nativeBridge();
  if (native?.get) return native.get(url, headers);

  const cap = capacitorHttp();
  if (cap) {
    const r = await cap.request({
      url,
      method: "GET",
      headers,
      responseType: "text",
      connectTimeout: 20_000,
      readTimeout: 60_000,
    });
    return { status: r.status, text: typeof r.data === "string" ? r.data : JSON.stringify(r.data) };
  }

  try {
    const res = await fetch(url, { method: "GET", headers, signal });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error(`Network error calling ${new URL(url).host} (${(e as Error).message})`);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read image blob"));
    reader.readAsDataURL(blob);
  });
}

function loadCorsImageAsDataUrl(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth || 1;
      c.height = img.naturalHeight || 1;
      const ctx = c.getContext("2d");
      if (!ctx) return reject(new Error("Canvas unavailable"));
      ctx.drawImage(img, 0, 0);
      try {
        resolve(c.toDataURL("image/png"));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error("Could not load image from host"));
    img.src = url;
  });
}

export async function fetchImageAsDataUrl(url: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<string> {
  const native = nativeBridge();
  if (native?.getDataUrl) {
    const r = await native.getDataUrl(url, headers);
    if (r.status < 200 || r.status >= 300 || !r.dataUrl) throw new Error(`HTTP ${r.status} fetching image`);
    return r.dataUrl;
  }

  const cap = capacitorHttp();
  if (cap) {
    const r = await cap.request({
      url,
      method: "GET",
      headers,
      responseType: "blob",
      connectTimeout: 20_000,
      readTimeout: 60_000,
    });
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status} fetching image`);
    const ct =
      Object.entries(r.headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1]?.split(";")[0]?.trim() ||
      "image/png";
    if (typeof r.data === "string") {
      return r.data.startsWith("data:") ? r.data : `data:${ct};base64,${r.data}`;
    }
    throw new Error("Unexpected Capacitor binary response");
  }

  try {
    const res = await fetch(url, { method: "GET", headers, signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching image`);
    const blob = await res.blob();
    return await blobToDataUrl(blob);
  } catch {
    return await loadCorsImageAsDataUrl(url);
  }
}
