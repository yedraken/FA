import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beginActiveSync, endActiveSync, getActiveSync, pauseActiveSync, reportActiveSync, subscribeActiveSync } from "../src/lib/sync/activeSync";
import { yieldToEventLoop } from "../src/lib/util/yield";

const root = path.resolve(import.meta.dirname, "..");

test("the running sync is tracked app-wide: progress, pause and the result", () => {
  let notified = 0;
  const stop = subscribeActiveSync(() => notified++);
  const signal = beginActiveSync(true);
  assert.equal(getActiveSync().running, true);
  assert.equal(getActiveSync().visible, true);
  reportActiveSync({ status: "Pulling figures…", progress: { stage: "media", label: "Pulling figures", percent: 40, canPause: true } });
  assert.equal(getActiveSync().progress?.percent, 40);
  assert.equal(getActiveSync().status, "Pulling figures…");
  pauseActiveSync();
  assert.equal(signal.aborted, true);
  assert.equal(getActiveSync().pausing, true);
  endActiveSync({ message: "12 figures pulled", paused: true, pulledRemote: true });
  const s = getActiveSync();
  assert.equal(s.running, false);
  assert.equal(s.progress, null);
  assert.deepEqual({ ...s.last, at: 0 }, { message: "12 figures pulled", paused: true, pulledRemote: true, interactive: true, at: 0 });
  assert.ok(notified >= 4);
  stop();
});

test("background rounds stay hidden at first, and an outside signal still pauses the round", () => {
  const outside = new AbortController();
  const signal = beginActiveSync(false, outside.signal);
  assert.equal(getActiveSync().visible, false);
  outside.abort();
  assert.equal(signal.aborted, true);
  endActiveSync({ message: "paused", paused: true, pulledRemote: false });
  assert.equal(getActiveSync().last?.interactive, false);
});

test("yielding between batches still works without a page (timers)", async () => {
  const t = Date.now();
  await yieldToEventLoop(5);
  assert.ok(Date.now() - t >= 3);
});

test("sync wiring: the Sync screen follows the app-wide sync, hidden pages aren't throttled, Windows doesn't throttle", () => {
  const card = fs.readFileSync(path.join(root, "src/components/sync/SimpleFileSyncCard.tsx"), "utf8");
  assert.match(card, /useSyncExternalStore\(subscribeActiveSync, getActiveSync, getActiveSync\)/);
  assert.match(card, /pauseActiveSync\(\)/);
  const adapter = fs.readFileSync(path.join(root, "src/lib/sync/fileSyncAdapter.ts"), "utf8");
  assert.match(adapter, /beginActiveSync\(opts\?\.interactive !== false, opts\?\.signal\)/);
  for (const f of ["src/lib/sync/progressiveSync.ts", "src/lib/db/qbankDb.ts"]) {
    assert.match(fs.readFileSync(path.join(root, f), "utf8"), /yieldToEventLoop\(ms\)/, f);
  }
  const main = fs.readFileSync(path.join(root, "electron/main.cjs"), "utf8");
  assert.match(main, /backgroundThrottling: false/);
});
