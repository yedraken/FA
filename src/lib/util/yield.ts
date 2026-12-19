/**
 * Lets other work run between batches of a long job (sync, imports).
 *
 * On screen it waits a few milliseconds on a timer, which keeps the page smooth. When the app is hidden (another
 * screen app, a background browser tab, a minimised window) browsers stretch timers to a second or even a minute,
 * which made background syncs crawl to a stop. There's nothing to keep smooth then, so it hops through a
 * MessageChannel instead: still yields to the event loop, but isn't throttled like timers.
 */
export function yieldToEventLoop(ms = 0): Promise<void> {
  if (typeof document !== "undefined" && document.visibilityState === "hidden" && typeof MessageChannel !== "undefined") {
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        resolve();
      };
      ch.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}
