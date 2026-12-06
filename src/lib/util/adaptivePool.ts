import { isBusyError } from "../ai/providers";
import type { RunLogger } from "../import/importLog";

// Adaptive pool: start at the provider's safe parallel limit and — when a ceiling is given — climb one step at a time
// while calls keep succeeding. On "busy"/429: halve, cool down, retry the item instead of failing it, and never climb
// back above the level that was too much.

export async function runAdaptivePool<T>(
  count: number,
  initialLimit: number,
  task: (i: number) => Promise<T>,
  opts: {
    signal?: AbortSignal;
    log?: RunLogger;
    onProgress?: (done: number, limit: number) => void;
    onWait?: (s: number) => void;
    maxBusyRetries?: number;
    /** Highest number of calls at once to climb to while nothing is busy (default: no climbing). */
    ceiling?: number;
  } = {},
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
  let ceiling = Math.max(limit, Math.min(opts.ceiling ?? limit, count));
  let streak = 0;
  let peakLogged = limit;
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
        if (limit > 1) {
          ceiling = Math.max(1, limit - 1);
          limit = Math.max(1, Math.floor(limit / 2));
          opts.log?.warn(`Provider says it's busy — dropping to ${limit} call(s) at a time and cooling down ${8 * tries[i]}s`);
        }
        streak = 0;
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
    if (!errors.has(i)) {
      streak++;
      // climb one step after a full round of successes at the current level
      if (limit < ceiling && streak >= limit && Date.now() >= coolUntil) {
        limit++;
        streak = 0;
        if (limit >= peakLogged + 4 || limit === ceiling) {
          peakLogged = limit;
          opts.log?.info(`No busy replies — now ${limit} call(s) at a time`);
        }
      }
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

