import type { AiConfig } from "../types";
import type { CallOptions } from "./providers";

export function economy() {
  try {
    return localStorage.getItem("fa:economy") === "on";
  } catch {
    return false;
  }
}
type Usage = {
  model: string;
  stage: string;
  input: number;
  output: number;
  attempts: number;
  retries: number;
  hits: number;
  unknown: number;
  cached: number;
};
const key = "fa:usage:v1";
export function usage(): Usage[] {
  try {
    return JSON.parse(localStorage.getItem(key) || "[]");
  } catch {
    return [];
  }
}
export function meter(cfg: AiConfig, o: CallOptions) {
  let count = 0;
  const stage = o.label?.split(" ")[0] || "other";
  const model = cfg.provider + "/" + cfg.model;
  return (data?: unknown, hit = false) => {
    try {
      const rows = usage();
      let row = rows.find((x) => x.model === model && x.stage === stage);
      if (!row)
        rows.push(
          (row = {
            model,
            stage,
            input: 0,
            output: 0,
            attempts: 0,
            retries: 0,
            hits: 0,
            unknown: 0,
            cached: 0,
          }),
        );
      if (hit) row.hits++;
      else {
        row.attempts++;
        if (count++) row.retries++;
        const d = data as Record<string, Record<string, number>>;
        const u = d?.usage || d?.usageMetadata;
        if (!u) row.unknown++;
        else {
          row.input +=
            (u.prompt_tokens ?? u.input_tokens ?? u.promptTokenCount ?? 0) +
            (u.cache_creation_input_tokens || 0) +
            (u.cache_read_input_tokens || 0);
          row.cached +=
            u.cache_read_input_tokens ??
            u.cachedContentTokenCount ??
            (
              u as unknown as {
                prompt_tokens_details?: { cached_tokens: number };
              }
            ).prompt_tokens_details?.cached_tokens ??
            0;
          row.output +=
            u.completion_tokens ??
            u.output_tokens ??
            (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
        }
      }
      localStorage.setItem(key, JSON.stringify(rows.slice(-200)));
    } catch {
      /* telemetry must never interrupt study */
    }
  };
}
const dbName = "fa-generation-cache-v1";
export function clearCache() {
  indexedDB.deleteDatabase(dbName);
}
async function cache(id: string, value?: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("results");
    req.onerror = req.onblocked = () => resolve(undefined);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("results", value ? "readwrite" : "readonly");
      const store = tx.objectStore("results");
      tx.onabort = () => resolve(undefined);
      tx.oncomplete = () => resolve(undefined);
      if (value) {
        store.put({ value, expires: Date.now() + 7 * 86400000 }, id);
        const keys = store.getAllKeys();
        keys.onsuccess = () =>
          keys.result
            .filter((k) => k !== id)
            .slice(0, -63)
            .forEach((k) => store.delete(k));
      } else {
        const r = store.get(id);
        r.onsuccess = () =>
          resolve(r.result?.expires > Date.now() ? r.result.value : undefined);
      }
      db.close();
    };
  });
}
export async function reuse<T>(
  cfg: AiConfig,
  o: CallOptions,
  run: () => Promise<T>,
): Promise<T> {
  if (
    !economy() ||
    !/^(facts:extract|facts:primer|svg:plan|svg:copy|gen:explain)( |$)/.test(
      o.label || "",
    ) ||
    !globalThis.crypto?.subtle ||
    typeof indexedDB === "undefined"
  )
    return run();
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      cfg.provider,
      cfg.model,
      cfg.baseUrl,
      { ...o, signal: undefined, label: o.label?.split(" ")[0] },
    ]),
  );
  const id = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  ).join("-");
  const found = await cache(id).catch(() => undefined);
  o.signal?.throwIfAborted();
  if (found) {
    meter(cfg, o)(undefined, true);
    return JSON.parse(found);
  }
  const result = await run();
  const value = JSON.stringify(result);
  if (value && value.length < 250000 && !o.signal?.aborted)
    await cache(id, value).catch(() => {});
  return result;
}
