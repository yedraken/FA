// Abort helpers that also work on older Android System WebViews (AbortSignal.timeout needs Chrome 103+).

type TimeoutFn = (ms: number) => AbortSignal;

/** A signal that aborts after `ms` milliseconds, with a fallback where AbortSignal.timeout is missing. */
export function timeoutSignal(ms: number): AbortSignal {
  const native = (AbortSignal as unknown as { timeout?: TimeoutFn }).timeout;
  if (typeof native === "function") return native.call(AbortSignal, ms);
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
  return ctrl.signal;
}
