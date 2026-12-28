import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { FileSyncPrefs } from "../src/lib/sync/backup";
import { desktopAutoSync } from "../src/lib/sync/desktopAutoSync";

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const prefs: FileSyncPrefs = {
    mode: "folder", targetPath: "drive", autoSync: true, pollSeconds: 60, syncOnFocus: true,
  };
  const active = { running: false, held: null, last: null };
  const calls: string[] = [];
  const watcher = desktopAutoSync(() => prefs, () => active, async reason => { calls.push(reason); });
  t.after(() => watcher.dispose());
  return { prefs, active, calls, watcher, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test("focus, visibility and rescheduling share the desktop deadline", async t => {
  const { watcher, calls, tick } = setup(t);
  watcher.schedule();
  await watcher.focus();
  for (let i = 0; i < 23; i++) {
    tick(2500);
    await watcher.focus();
    watcher.schedule();
  }
  tick(2499);
  assert.deepEqual(calls, ["focus"]);
  tick(1);
  await watcher.focus();
  assert.deepEqual(calls, ["focus", "poll"]);
  tick(60_000);
  assert.deepEqual(calls, ["focus", "poll", "poll"]);
});

test("a recent sync survives remount and changing the interval replaces the pending timer", async t => {
  const { watcher, prefs, tick, calls } = setup(t);
  prefs.lastSyncAt = Date.now() - 5_000;
  watcher.schedule();
  await watcher.focus();
  tick(9_999);
  prefs.pollSeconds = 15;
  watcher.schedule();
  assert.equal(calls.length, 0);
  tick(1);
  await Promise.resolve();
  assert.deepEqual(calls, ["poll"]);
  prefs.autoSync = false;
  watcher.schedule();
  tick(120_000);
  await watcher.focus();
  assert.deepEqual(calls, ["poll"]);
});

test("focus-only never polls, and paused media or an active round blocks focus", async t => {
  const { watcher, prefs, tick, calls, active } = setup(t);
  prefs.pollSeconds = 0;
  watcher.schedule();
  tick(180_000);
  prefs.partialMediaSync = true;
  await watcher.focus();
  prefs.partialMediaSync = false;
  active.running = true;
  await watcher.focus();
  active.running = false;
  prefs.syncOnFocus = false;
  await watcher.focus();
  assert.equal(calls.length, 0);
  prefs.syncOnFocus = true;
  await watcher.focus();
  tick(180_000);
  assert.deepEqual(calls, ["focus"]);
});
