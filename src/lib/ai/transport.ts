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

const NATIVE_UA = "USMLEQBankStudio/1.0 (https://github.com/yedraken/FA; contact@usmle-studio.local)";

function withNativeUa(headers: Record<string, string>): Record<string, string> {
  const hasUa = Object.keys(headers).some((k) => k.toLowerCase() === "user-agent");
  return hasUa ? headers : { "User-Agent": NATIVE_UA, ...headers };
}

function normalizeNativeError(err: unknown, url: string, timeoutMs: number): Error {
  const e = err instanceof Error ? err : new Error(String(err));
  if (e.name === "AbortError" || e.name === "TimeoutError") return e;
  if (/timeout|timed\s*out|SocketTimeoutException|ConnectTimeoutException/i.test(e.message)) {
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      /* ignore */
    }
    const te = new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s calling ${host}.`);
    te.name = "TimeoutError";
    return te;
  }
  return e;
}

/** localhost, private IPv4 ranges, link-local, home-network names (my-pc, *.local, *.lan) and IPv6 loopback / unique-local. */
export function isPrivateNetworkHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    /\.(local|lan|home|internal|home\.arpa)$/.test(h) ||
    /^[a-z][a-z0-9-]*$/.test(h) ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    h === "::1" ||
    /^f[cd][0-9a-f]{2}:/.test(h)
  );
}

/**
 * Plain http is fine for a model server on your own computer or home network, but keys, notes and questions must
 * never cross the internet unencrypted. Android has to allow cleartext so phones can reach a PC on the same Wi-Fi,
 * and it can't limit that to private addresses, so the limit is enforced here.
 */
export function assertSafeTransport(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  if (u.protocol !== "http:" || isPrivateNetworkHost(u.hostname)) return;
  throw new Error(`Refusing to use unencrypted http for ${u.host}. Use an https:// address (plain http is only allowed for servers on your own computer or network).`);
}

/** Public images listed with an old http address are fetched over https instead. */
export function secureUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" || isPrivateNetworkHost(u.hostname)) return url;
    u.protocol = "https:";
    return u.toString();
  } catch {
    return url;
  }
}

export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
  timeoutMs = 120_000,
): Promise<HttpResult> {
  if (signal?.aborted) throw abortError();
  assertSafeTransport(url);
  const payload = JSON.stringify(body);
  const allHeaders = { "content-type": "application/json", ...headers };

  const native = nativeBridge();
  if (native) {
    try {
      return await raceSignal(native.post(url, allHeaders, payload, timeoutMs), signal);
    } catch (e) {
      throw normalizeNativeError(e, url, timeoutMs);
    }
  }

  const cap = capacitorHttp();
  if (cap) {
    try {
      const r = await raceSignal(
        cap.request({
          url,
          method: "POST",
          headers: allHeaders,
          data: body,
          responseType: "text",
          connectTimeout: 30_000,
          readTimeout: Math.max(15_000, timeoutMs),
        }),
        signal,
      );
      return { status: r.status, text: typeof r.data === "string" ? r.data : JSON.stringify(r.data) };
    } catch (e) {
      throw normalizeNativeError(e, url, timeoutMs);
    }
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
  assertSafeTransport(url);
  if (signal?.aborted) throw abortError();
  const native = nativeBridge();
  if (native?.get) {
    try {
      return await raceSignal(native.get(url, withNativeUa(headers)), signal);
    } catch (e) {
      throw normalizeNativeError(e, url, 25_000);
    }
  }

  const cap = capacitorHttp();
  if (cap) {
    try {
      const r = await raceSignal(
        cap.request({
          url,
          method: "GET",
          headers: withNativeUa(headers),
          responseType: "text",
          connectTimeout: 20_000,
          readTimeout: 25_000,
        }),
        signal,
      );
      return { status: r.status, text: typeof r.data === "string" ? r.data : JSON.stringify(r.data) };
    } catch (e) {
      throw normalizeNativeError(e, url, 25_000);
    }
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

export async function fetchImageAsDataUrl(address: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<string> {
  const url = secureUrl(address);
  if (signal?.aborted) throw abortError();
  const native = nativeBridge();
  if (native?.getDataUrl) {
    try {
      const r = await raceSignal(native.getDataUrl(url, withNativeUa(headers)), signal);
      if (r.status < 200 || r.status >= 300 || !r.dataUrl) throw new Error(`HTTP ${r.status} fetching image`);
      return r.dataUrl;
    } catch (e) {
      throw normalizeNativeError(e, url, 25_000);
    }
  }

  const cap = capacitorHttp();
  if (cap) {
    try {
      const r = await raceSignal(
        cap.request({
          url,
          method: "GET",
          headers: withNativeUa(headers),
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
        // Android Base64.DEFAULT inserts line breaks every 76 chars — strip all whitespace so data URL regexes & decoders work reliably
        const compact = r.data.replace(/\s+/g, "");
        return compact.startsWith("data:") ? compact : `data:${ct};base64,${compact}`;
      }
      throw new Error("Unexpected Capacitor binary response");
    } catch (e) {
      throw normalizeNativeError(e, url, 25_000);
    }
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
