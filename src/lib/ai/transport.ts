// HTTP transport for AI calls. The app has no server, so requests go straight from the client:
// - Windows app (Electron): through the main process (no CORS, Chromium network stack)
// - Android app (Capacitor): through the native CapacitorHttp plugin (no CORS)
// - Browser / dev server: plain fetch (works for providers that allow browser CORS)

export interface HttpResult {
  status: number;
  text: string;
}

interface FaNative {
  post(url: string, headers: Record<string, string>, body: string, timeoutMs?: number): Promise<HttpResult>;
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

function abortError(): Error {
  const e = new Error("Aborted");
  e.name = "AbortError";
  return e;
}

function raceSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
  timeoutMs = 120_000,
): Promise<HttpResult> {
  if (signal?.aborted) throw abortError();
  const payload = JSON.stringify(body);
  const allHeaders = { "content-type": "application/json", ...headers };

  const native = nativeBridge();
  if (native) return raceSignal(native.post(url, allHeaders, payload, timeoutMs), signal);

  const cap = capacitorHttp();
  if (cap) {
    const r = await raceSignal(
      cap.request({
        url,
        method: "POST",
        headers: allHeaders,
        data: body,
        responseType: "text",
        connectTimeout: 30_000,
        readTimeout: Math.max(timeoutMs, 120_000),
      }),
      signal,
    );
    return { status: r.status, text: typeof r.data === "string" ? r.data : JSON.stringify(r.data) };
  }

  const ac = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => ac.abort();
  signal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, Math.max(1_000, timeoutMs));

  try {
    const res = await fetch(url, { method: "POST", headers: allHeaders, body: payload, signal: ac.signal });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    if (timedOut && !signal?.aborted) {
      const te = new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s calling ${new URL(url).host}.`);
      te.name = "TimeoutError";
      throw te;
    }
    if ((e as Error).name === "AbortError") throw e;
    throw new Error(
      `Network error calling ${new URL(url).host}. If you're using the app in a web browser, this provider may block browser requests (CORS); use the Windows or Android app, or pick another provider. (${(e as Error).message})`,
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }
}

export async function getText(url: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<HttpResult> {
  if (signal?.aborted) throw abortError();
  const native = nativeBridge();
  if (native?.get) return raceSignal(native.get(url, headers), signal);

  const cap = capacitorHttp();
  if (cap) {
    const r = await raceSignal(
      cap.request({
        url,
        method: "GET",
        headers,
        responseType: "text",
        connectTimeout: 20_000,
        readTimeout: 25_000,
      }),
      signal,
    );
    return { status: r.status, text: typeof r.data === "string" ? r.data : JSON.stringify(r.data) };
  }

  const ac = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => ac.abort();
  signal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, 25_000);

  try {
    const res = await fetch(url, { method: "GET", headers, signal: ac.signal });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    if (timedOut && !signal?.aborted) {
      const te = new Error(`Request timed out after 25s calling ${new URL(url).host}.`);
      te.name = "TimeoutError";
      throw te;
    }
    if ((e as Error).name === "AbortError") throw e;
    throw new Error(`Network error calling ${new URL(url).host} (${(e as Error).message})`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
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
  if (signal?.aborted) throw abortError();
  const native = nativeBridge();
  if (native?.getDataUrl) {
    const r = await raceSignal(native.getDataUrl(url, headers), signal);
    if (r.status < 200 || r.status >= 300 || !r.dataUrl) throw new Error(`HTTP ${r.status} fetching image`);
    return r.dataUrl;
  }

  const cap = capacitorHttp();
  if (cap) {
    const r = await raceSignal(
      cap.request({
        url,
        method: "GET",
        headers,
        responseType: "blob",
        connectTimeout: 20_000,
        readTimeout: 25_000,
      }),
      signal,
    );
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status} fetching image`);
    const ct =
      Object.entries(r.headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1]?.split(";")[0]?.trim() ||
      "image/png";
    if (typeof r.data === "string") {
      return r.data.startsWith("data:") ? r.data : `data:${ct};base64,${r.data}`;
    }
    throw new Error("Unexpected Capacitor binary response");
  }

  const ac = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => ac.abort();
  signal?.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, 25_000);

  try {
    const res = await fetch(url, { method: "GET", headers, signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching image`);
    const blob = await res.blob();
    return await blobToDataUrl(blob);
  } catch (e) {
    if (timedOut && !signal?.aborted) {
      const te = new Error(`Image request timed out after 25s calling ${new URL(url).host}.`);
      te.name = "TimeoutError";
      throw te;
    }
    if (signal?.aborted || (e as Error).name === "AbortError") throw e;
    return await loadCorsImageAsDataUrl(url);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCallerAbort);
  }
}
