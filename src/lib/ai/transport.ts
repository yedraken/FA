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
}

interface CapacitorHttpPlugin {
  request(opts: {
    url: string;
    method: string;
    headers: Record<string, string>;
    data: unknown;
    responseType?: string;
    connectTimeout?: number;
    readTimeout?: number;
  }): Promise<{ status: number; data: unknown }>;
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
