import { isBusyError } from "../ai/providers";
import type { RunLogger } from "../import/importLog";

// Adaptive pool: start at the provider's safe parallel limit; on "busy"/429 drop to one call at a time, cool down,
// and retry the item instead of failing it.

export async function runAdaptivePool<T>(
  count: number,
  initialLimit: number,
  task: (i: number) => Promise<T>,
  opts: { signal?: AbortSignal; log?: RunLogger; onProgress?: (done: number, limit: number) => void; onWait?: (s: number) => void; maxBusyRetries?: number } = {},
): Promise<{ results: (T | undefined)[]; errors: Map<number, Error> }> {
  const results: (T | undefined)[] = new Array(count);
  const errors = new Map<number, Error>();
  const pending = Array.from({ length: count }, (_, i) => i);
  const tries = new Array(count).fill(0);
  let limit = Math.max(1, Math.min(initialLimit, count));
  let running = 0;
  let coolUntil = 0;
  let done = 0;
  let fatal: Error | null = null;
  const run = async (i: number) => {
    const wait = coolUntil - Date.now();
    if (wait > 0) {
      opts.onWait?.(Math.ceil(wait / 1000));
      await new Promise((r) => setTimeout(r, wait));
    }
    if (opts.signal?.aborted || fatal) return;
    try {
      results[i] = await task(i);
    } catch (e) {
      if (opts.signal?.aborted) return;
      if (isBusyError(e) && tries[i] < (opts.maxBusyRetries ?? 4)) {
        tries[i]++;
        if (limit > 1) opts.log?.warn(`Provider says it's busy — dropping to 1 call at a time and cooling down ${8 * tries[i]}s`);
        limit = 1;
        coolUntil = Math.max(coolUntil, Date.now() + 8000 * tries[i]);
        pending.unshift(i);
        return;
      }
      if (/key|401|403|can't read images/i.test((e as Error).message)) {
        fatal = e as Error;
        return;
      }
      errors.set(i, e as Error);
    }
    done++;
    opts.onProgress?.(done, limit);
  };
  opts.onProgress?.(0, limit);
  await new Promise<void>((resolve) => {
    const pump = () => {
      if (opts.signal?.aborted || fatal) {
        if (running === 0) resolve();
        return;
      }
      while (running < limit && pending.length) {
        const i = pending.shift()!;
        running++;
        void run(i).finally(() => {
          running--;
          pump();
        });
      }
      if (running === 0 && pending.length === 0) resolve();
    };
    pump();
  });
  if (fatal) throw fatal;
  return { results, errors };
}

