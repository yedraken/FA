import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
test("Capacitor setup can run repeatedly without duplicate launchers", () => {
  const root = mkdtempSync(path.join(tmpdir(), "fa-widget-"));
  try {
    const main = path.join(root, "android/app/src/main");
    const dir = path.join(main, "java/com/fastep1/qbank");
    mkdirSync(dir, { recursive: true });
    cpSync("scripts/capacitor-plugins", path.join(root, "scripts/capacitor-plugins"), { recursive: true });
    const manifest = path.join(main, "AndroidManifest.xml"),
      activity = path.join(dir, "MainActivity.java");
    writeFileSync(manifest, "<manifest><application></application></manifest>");
    writeFileSync(activity, "package com.fastep1.qbank; public class MainActivity extends BridgeActivity {}");
    for (let i = 0; i < 2; i++)
      execFileSync(process.execPath, [path.resolve("scripts/setup-android-sync.mjs")], { cwd: root });
    assert.equal(readFileSync(manifest, "utf8").match(/\.RecallWidget/g)?.length, 1);
    assert.equal(readFileSync(activity, "utf8").match(/registerPlugin\(RecallLaunch.class\)/g)?.length, 1);
    assert.match(readFileSync(path.join(main, "res/layout/quick_recall.xml"), "utf8"), /recall_start/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
