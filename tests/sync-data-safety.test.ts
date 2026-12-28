import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import "fake-indexeddb/auto";
import { clearStores, deleteBlock, deleteOne, getAll, getAllKeys, getOne, putMany, putOne, STUDY_STORES, type StoreName } from "../src/lib/db/qbankDb";
import { getActiveSync } from "../src/lib/sync/activeSync";
import {
  exportSnapshotToBlob,
  importSnapshotFromBlob,
  importStudySnapshot,
  loadSyncPrefs,
  parseStudySnapshot,
  resetLocalAppData,
  saveSyncPrefs,
} from "../src/lib/sync/backup";
import { deletionHoldOf, keepHeldItems, LargeDeletionError } from "../src/lib/sync/deletionSafety";
import { buildSyncEnvelope, parseSyncFileText, type SyncTombstones } from "../src/lib/sync/fileSync";
import { runFileSyncRound, unlinkSyncTarget, withSyncPaused } from "../src/lib/sync/fileSyncAdapter";
import { syncStudyCoreWithDrive } from "../src/lib/sync/googleDrive";
import { createMockAndroidPlugin } from "./helpers/androidPlugin";

const bridge = createRequire(import.meta.url)("../electron/fileSyncBridge.cjs");
const T = Date.now() - 5 * 86_400_000;

// ---------- Two pretend devices sharing one sync file ----------
// Each has its own localStorage and database contents; `pickUp()` swaps them in, like picking up the other device.

class Storage {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

type Route = "pc" | "pc-large" | "phone";
interface Device {
  route: Route;
  storage: Storage;
  rows: Partial<Record<StoreName, unknown[]>>;
}
const g = globalThis as unknown as Record<string, unknown>;
const storage = new Storage();
const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
let current: Device;
let dir = "";
const syncFile = () => path.join(dir, "mqb-sync.mqb.json");
const readSync = () => parseSyncFileText(fs.readFileSync(syncFile(), "utf8"));

function setGlobal(name: string, value: unknown) {
  if (!savedGlobals.has(name)) savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

const desktop = {
  fileSyncPick: async () => null,
  fileSyncStat: bridge.statSyncTarget,
  fileSyncRead: bridge.readSyncTarget,
  fileSyncWrite: bridge.writeSyncTargetAtomic,
  fileSyncReadOpen: bridge.openSyncReadStream,
  fileSyncReadChunk: bridge.readSyncStreamChunk,
  fileSyncReadClose: bridge.closeSyncReadStream,
  fileSyncWriteOpen: bridge.beginSyncWriteStream,
  fileSyncWriteChunk: bridge.writeSyncStreamChunk,
  fileSyncWriteCommit: bridge.commitSyncWriteStream,
  fileSyncWriteAbort: bridge.abortSyncWriteStream,
};

const newDevice = (route: Route): Device => ({ route, storage: new Storage(), rows: {} });

async function pickUp(next: Device) {
  if (current) {
    current.storage.map = new Map(storage.map);
    for (const s of STUDY_STORES) current.rows[s] = await getAll(s);
  }
  await clearStores(STUDY_STORES);
  for (const s of STUDY_STORES) if (next.rows[s]?.length) await putMany(s, next.rows[s] as never[]);
  storage.map = new Map(next.storage.map);
  current = next;
  if (next.route === "phone") {
    setGlobal("faNative", undefined);
  } else {
    setGlobal("faNative", desktop);
  }
  // A small memory budget switches the PC to the large-file route without needing a 12 MB test file
  setGlobal("navigator", { userAgent: "node", ...(next.route === "pc-large" ? { deviceMemory: 4 } : {}) });
}

function link(at = dir) {
  dir = at;
  saveSyncPrefs({
    ...loadSyncPrefs(),
    fileSync: { mode: current.route === "phone" ? "file" : "folder", targetPath: at, autoSync: true, pollSeconds: 30, syncOnFocus: true },
  });
}

async function sync(opts: { allowLargeDeletion?: boolean; interactive?: boolean } = {}) {
  if (current.route === "phone") {
    const text = fs.existsSync(syncFile()) ? fs.readFileSync(syncFile(), "utf8") : null;
    const { plugin } = createMockAndroidPlugin(text, 2, (t) => fs.writeFileSync(syncFile(), t));
    setGlobal("Capacitor", { Plugins: { MqbFileSync: { ...plugin, pickSyncFile: async () => null } } });
  }
  try {
    return (await runFileSyncRound({ interactive: true, ...opts })).summary;
  } finally {
    setGlobal("Capacitor", undefined);
  }
}

const picture = (seed: number, kb: number) => `data:image/png;base64,${Buffer.alloc(kb * 768, seed % 251).toString("base64")}`;

async function seed(route: Route) {
  const kb = route === "pc-large" ? 200 : 2; // 3 MB in all for the large route, over its 2 MB switch
  for (let b = 0; b < 3; b++) {
    const ids = Array.from({ length: 40 }, (_, i) => `q${b}_${i}`);
    await putMany("assets", [{ id: `a${b}`, dataUrl: picture(b, kb), width: 10, height: 10, createdAt: T }]);
    await putMany(
      "questions",
      ids.map((id, i) => ({
        id, blockId: `b${b}`, createdAt: T, updatedAt: T, style: "vignette", format: "single", granularity: "mechanism", system: "Cardiovascular", yieldTag: "high",
        stem: `Stem é 漢 "${id}" [}`, leadIn: "?", choices: [{ id: "A", text: "x" }], correctChoiceId: "A", explanation: { summary: "s", choiceBreakdown: [], keyFact: "k" },
        sourceFact: { title: "t", fact: "f" }, qualityFlags: [], images: i ? [] : [{ id: `im${b}`, assetId: `a${b}`, placement: "stem" }],
      })) as never[],
    );
    await putOne("blocks", { id: `b${b}`, title: `Block ${b}`, createdAt: T, updatedAt: T, questionIds: ids, settings: {}, kind: "generated" } as never);
    await putOne("sessions", { blockId: `b${b}`, mode: "tutor", status: "completed", currentIndex: 0, startedAt: T, completedAt: T + 1, items: {} } as never);
  }
  await putMany("notes", Array.from({ length: 25 }, (_, i) => note(`n${i}`)) as never[]);
  await putMany("flashcards", Array.from({ length: 30 }, (_, i) => ({ id: `f${i}`, front: `F${i}`, back: "B", createdAt: T, updatedAt: T, tags: [] })) as never[]);
  await putMany("sources", [{ id: "s1", title: "S", createdAt: T, text: "long", imageCount: 0, facts: [] }] as never[]);
  await putMany("media", Array.from({ length: 12 }, (_, i) => image(`m${i}`, kb, i)) as never[]);
}
const note = (id: string, text = "body", at = T) => ({ id, title: id, text, source: "user", starred: false, createdAt: T, updatedAt: at, flashcardIds: [] });
const image = (id: string, kb = 2, n = 1) => ({ id, title: id, description: "d", kind: "histology", system: "Cardiovascular", tags: ["t"], origin: "upload", dataUrl: picture(100 + n, kb), width: 10, height: 10, createdAt: T });

async function everything() {
  const out: Record<string, unknown[]> = {};
  for (const s of STUDY_STORES) {
    out[s] = ((await getAll(s)) as unknown[]).map((r) => JSON.stringify(r)).sort();
  }
  return out;
}
const count = async (s: StoreName) => (await getAllKeys(s)).length;

/** The sync file an old app version leaves behind after a reset: no data, and a deletion for everything. */
function wipeSyncFileLikeOldVersion() {
  const was = readSync();
  const at = Date.now();
  const tombstones: SyncTombstones = {};
  for (const s of ["blocks", "questions", "notes", "flashcards", "sources", "media"] as const) {
    tombstones[s] = Object.fromEntries((was.snapshot[s] as { id: string }[]).map((x) => [x.id, at]));
  }
  const empty = parseStudySnapshot({ app: was.app, blocks: [], questions: [] });
  fs.writeFileSync(syncFile(), JSON.stringify(buildSyncEnvelope(empty, tombstones)));
}

before(() => {
  setGlobal("localStorage", storage);
  setGlobal("sessionStorage", new Storage());
  setGlobal("window", Object.assign(new EventTarget(), { localStorage: storage, sessionStorage: new Storage(), location: { origin: "app://x" } }));
});
after(() => {
  for (const [name, d] of savedGlobals) {
    if (d) Object.defineProperty(globalThis, name, d);
    else delete g[name];
  }
});

/** A and B both hold the same data and are in sync. Leaves A in hand. */
async function twoSyncedDevices(route: Route) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mqb-safety-"));
  const a = newDevice(route);
  const b = newDevice(route);
  await pickUp(a);
  await seed(route);
  link();
  await sync();
  await pickUp(b);
  link();
  await sync();
  assert.equal(await count("notes"), 25, "B received A's data");
  await pickUp(a);
  return { a, b, original: await everything() };
}

for (const route of ["pc", "pc-large", "phone"] as const) {
  describe(`sync never deletes data nobody deleted (${route})`, () => {
    it("reset, then sync: the data comes back and the other device keeps everything", async () => {
      const { b, original } = await twoSyncedDevices(route);
      await resetLocalAppData({ studyData: true, pdfs: false, settings: false });
      assert.equal(await count("questions"), 0);
      await sync();
      assert.deepEqual(await everything(), original);
      assert.deepEqual(readSync().tombstones, {});
      await pickUp(b);
      await sync();
      assert.deepEqual(await everything(), original);
    });

    it("a database that vanished without a reset is refilled, not synced as deletions", async () => {
      const { original } = await twoSyncedDevices(route);
      const remembered = new Map(storage.map);
      await clearStores(STUDY_STORES);
      storage.map = remembered; // the list of what was synced survives, the data doesn't
      await sync();
      assert.deepEqual(await everything(), original);
    });

    it("ordinary deletions still reach the other device without a question", async () => {
      const { b } = await twoSyncedDevices(route);
      await deleteOne("notes", "n1");
      await deleteOne("media", "m1");
      await deleteBlock("b0"); // 40 questions, one decision
      await sync();
      await pickUp(b);
      await sync();
      assert.equal(await getOne("notes", "n1"), undefined);
      assert.equal(await getOne("media", "m1"), undefined);
      assert.equal(await getOne("blocks", "b0"), undefined);
      assert.deepEqual([await count("questions"), await count("notes"), await count("media")], [80, 24, 11]);
      await sync();
      assert.equal(readSync().snapshot.questions.length, 80);
    });

    it("restored items survive later syncs on both devices, and can be deleted again", async () => {
      const { a, b } = await twoSyncedDevices(route);
      const { blob } = await exportSnapshotToBlob({ includeMedia: true });
      await deleteOne("notes", "n1");
      await deleteOne("media", "m1");
      await deleteOne("sources", "s1");
      await deleteBlock("b0");
      await sync();
      await pickUp(b);
      await sync();
      // Restored on B, although the deletion happened on A
      const res = await importSnapshotFromBlob(blob, "merge");
      assert.equal(res.protectedFromSync, true);
      const all = async () => [await count("blocks"), await count("questions"), await count("notes"), await count("media"), await count("sources")];
      for (let i = 0; i < 2; i++) {
        await sync();
        assert.deepEqual(await all(), [3, 120, 25, 12, 1], `B, sync ${i + 1}`);
      }
      await pickUp(a);
      for (let i = 0; i < 2; i++) {
        await sync();
        assert.deepEqual(await all(), [3, 120, 25, 12, 1], `A, sync ${i + 1}`);
      }
      await deleteOne("notes", "n1");
      await deleteOne("media", "m1");
      await sync();
      await pickUp(b);
      await sync();
      assert.equal(await getOne("notes", "n1"), undefined, "a deletion after the restore counts");
      assert.equal(await getOne("media", "m1"), undefined);
    });

    it("restoring an old backup doesn't undo newer edits from the other device", async () => {
      const { a, b } = await twoSyncedDevices(route);
      const { blob } = await exportSnapshotToBlob({ includeMedia: true });
      await pickUp(b);
      await putOne("notes", note("n2", "newer edit on B", Date.now()) as never);
      await sync();
      await pickUp(a);
      await resetLocalAppData({ studyData: true, pdfs: false, settings: false });
      await importSnapshotFromBlob(blob, "merge");
      await sync();
      assert.equal((await getOne("notes", "n2"))?.text, "newer edit on B");
    });

    it("a wiped sync file stops the round: keeping the items puts them back everywhere", async () => {
      const { b, original } = await twoSyncedDevices(route);
      wipeSyncFileLikeOldVersion();
      const wiped = fs.readFileSync(syncFile(), "utf8");
      const error = await sync().then(() => null, (e: unknown) => e);
      assert.ok(error instanceof LargeDeletionError);
      assert.match(error.message, /3 blocks, 120 questions, 25 notes, 30 flashcards, 12 library images/);
      assert.deepEqual(await everything(), original, "nothing changed here");
      assert.equal(fs.readFileSync(syncFile(), "utf8"), wiped, "nor in the file");
      assert.ok(getActiveSync().held);
      assert.equal((await sync({ interactive: false })).skippedUnchanged, true, "background rounds wait for the answer");
      assert.deepEqual(await everything(), original);

      assert.equal(keepHeldItems(getActiveSync().held!), true);
      await sync();
      assert.equal(getActiveSync().held, null);
      const sizes = async () => [await count("blocks"), await count("questions"), await count("notes"), await count("flashcards"), await count("media")];
      assert.deepEqual(await sizes(), [3, 120, 25, 30, 12]);
      assert.equal(readSync().snapshot.media.length, 12);
      await pickUp(b);
      await sync(); // B never needs asking: the file is whole again
      assert.deepEqual(await sizes(), [3, 120, 25, 30, 12]);
    });

    it("a large deletion goes ahead once it is agreed to", async () => {
      await twoSyncedDevices(route);
      wipeSyncFileLikeOldVersion();
      await assert.rejects(sync(), (e) => deletionHoldOf(e)?.total === 191);
      await sync({ allowLargeDeletion: true });
      assert.deepEqual([await count("blocks"), await count("notes"), await count("media")], [0, 0, 0]);
      assert.equal(getActiveSync().held, null);
    });
  });
}

describe("Google Drive sign-in sync never deletes data nobody deleted", () => {
  const drive = (direction: "merge" | "push" | "pull", allowLargeDeletion = false) =>
    syncStudyCoreWithDrive("token", { direction, includeMedia: true, allowLargeDeletion });

  /** One folder holding one study file; `api.file` is its text. */
  function fakeDrive(t: { mock: typeof import("node:test").mock }) {
    const api = { file: "", uploads: 0 };
    const meta = () => ({ id: "core", name: "usmle-studio-core.json", mimeType: "application/json", size: String(Buffer.byteLength(api.file)) });
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.searchParams.get("uploadType") === "multipart") {
        const raw = Buffer.from(await (init.body as Blob).arrayBuffer()).toString("utf8");
        const part = raw.split("--" + new Headers(init.headers).get("content-type")!.split("boundary=")[1])[2];
        api.file = part.slice(part.indexOf("\r\n\r\n") + 4, -2);
        api.uploads++;
        return Response.json(meta());
      }
      if (url.searchParams.has("alt")) return new Response(new Blob([api.file]));
      if (url.searchParams.get("q")?.includes("mimeType=")) return Response.json({ files: [{ id: "folder" }] });
      return Response.json({ files: api.file ? [meta()] : [] });
    });
    return api;
  }
  const inDrive = (api: { file: string }) => parseSyncFileText(api.file);

  it("reset then merge brings the data back, and pushing an empty device is refused", async (t) => {
    const api = fakeDrive(t);
    await pickUp(newDevice("pc"));
    await seed("pc");
    const original = await everything();
    await drive("merge");
    assert.equal(inDrive(api).snapshot.questions.length, 120);
    await resetLocalAppData({ studyData: true, pdfs: false, settings: false });
    const { uploads } = api;
    await assert.rejects(drive("push"), /would empty your Drive copy/);
    assert.equal(api.uploads, uploads);
    await drive("merge");
    assert.deepEqual(await everything(), original);
    assert.equal(inDrive(api).snapshot.questions.length, 120);
  });

  it("a restored note survives push, merge and pull", async (t) => {
    const api = fakeDrive(t);
    await pickUp(newDevice("pc"));
    await seed("pc");
    const { blob } = await exportSnapshotToBlob({ includeMedia: true });
    await drive("merge");
    await deleteOne("notes", "n1");
    await deleteOne("media", "m1");
    await drive("merge");
    assert.equal(inDrive(api).snapshot.notes.length, 24);
    await importSnapshotFromBlob(blob, "merge");
    for (const direction of ["push", "merge", "pull"] as const) {
      await drive(direction);
      assert.deepEqual([await count("notes"), await count("media")], [25, 12], direction);
      assert.deepEqual([inDrive(api).snapshot.notes.length, inDrive(api).snapshot.media.length], [25, 12], direction);
    }
  });

  it("merge and pull both ask before a large deletion", async (t) => {
    const api = fakeDrive(t);
    await pickUp(newDevice("pc"));
    await seed("pc");
    await drive("merge");
    const original = await everything();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mqb-safety-"));
    fs.writeFileSync(syncFile(), api.file);
    wipeSyncFileLikeOldVersion();
    api.file = fs.readFileSync(syncFile(), "utf8");
    for (const direction of ["merge", "pull"] as const) {
      await assert.rejects(drive(direction), (e) => deletionHoldOf(e)?.total === 191);
      assert.deepEqual(await everything(), original, direction);
    }
    await drive("pull", true);
    assert.equal(await count("notes"), 0);
  });
});

describe("backup files", () => {
  it("a full backup restores every record exactly", async () => {
    await pickUp(newDevice("pc"));
    await seed("pc");
    const original = await everything();
    const { blob } = await exportSnapshotToBlob({ includeMedia: true });
    for (const mode of ["merge", "replace"] as const) {
      await pickUp(newDevice("pc"));
      await importSnapshotFromBlob(blob, mode);
      assert.deepEqual(await everything(), original, mode);
    }
  });

  it("a cut-off backup is refused before anything is written", async () => {
    await pickUp(newDevice("pc"));
    await seed("pc");
    const { blob } = await exportSnapshotToBlob({ includeMedia: true });
    for (const part of [0, 0.3, 0.7, 0.999]) {
      await pickUp(newDevice("pc"));
      await assert.rejects(importSnapshotFromBlob(blob.slice(0, Math.floor(blob.size * part)), "merge"), /truncated|empty/);
      for (const s of STUDY_STORES) assert.equal(await count(s), 0, `${s} after ${part}`);
    }
  });

  it("says when library images were left out", async () => {
    await pickUp(newDevice("pc"));
    await seed("pc");
    const { blob } = await exportSnapshotToBlob({ includeMedia: true });
    await pickUp(newDevice("pc"));
    assert.equal((await importSnapshotFromBlob(blob, "merge", { includeMedia: false })).skippedMedia, true);
    assert.equal((await importSnapshotFromBlob(blob, "merge")).skippedMedia, false);
  });

  it("the Library page's restore is protected from sync too", async () => {
    await twoSyncedDevices("pc");
    const { blob } = await exportSnapshotToBlob({ includeMedia: true });
    await deleteOne("notes", "n1");
    await sync();
    await importStudySnapshot(parseStudySnapshot(JSON.parse(await blob.text())), "merge");
    await sync();
    await sync();
    assert.ok(await getOne("notes", "n1"));
  });

  it("reset and restore never overlap a sync round", async () => {
    await twoSyncedDevices("pc");
    const first = sync().catch(() => {}); // paused by the reset, or finished
    assert.equal(getActiveSync().running, true);
    let resetting = false;
    let overlapped = false;
    const work = withSyncPaused(async () => {
      overlapped ||= getActiveSync().running;
      resetting = true;
      await new Promise((r) => setTimeout(r, 30));
      overlapped ||= getActiveSync().running;
      resetting = false;
    });
    while (!resetting) await new Promise((r) => setTimeout(r, 1));
    const second = sync().then(() => (overlapped ||= resetting));
    await Promise.all([first, work, second]);
    assert.equal(overlapped, false);
    await assert.rejects(withSyncPaused(async () => { throw new Error("boom"); }), /boom/);
    await sync(); // a failed reset doesn't leave sync blocked
    await unlinkSyncTarget();
  });
});

describe("desktop background writes", () => {
  it("keeps an auto-sync opt-out made during a write and skips an unchanged file", async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mqb-write-"));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    await pickUp(newDevice("pc"));
    link(folder);
    await putOne("notes", note("n") as never);
    let writes = 0;
    setGlobal("faNative", {
      ...desktop,
      fileSyncWrite: async (req: unknown) => {
        writes++;
        const prefs = loadSyncPrefs();
        saveSyncPrefs({ ...prefs, fileSync: { ...prefs.fileSync!, autoSync: false, pollSeconds: 60 } });
        return bridge.writeSyncTargetAtomic(req);
      },
    });
    const check = () => runFileSyncRound({ interactive: false, backgroundCheckOnlyIfChanged: true });
    await check();
    assert.equal(loadSyncPrefs().fileSync?.autoSync, false);
    assert.equal(loadSyncPrefs().fileSync?.pollSeconds, 60);
    assert.equal((await check()).summary.skippedUnchanged, true);
    assert.equal(writes, 1);
  });

  it("incremental progress updates reuse existing images and leave the full snapshot intact", async t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mqb-progress-"));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    await pickUp(newDevice("pc"));
    link(folder);
    await putOne("media", image("m1", 128) as never);
    await putOne("notes", note("n") as never);
    await sync();
    const original = fs.readFileSync(syncFile());
    setGlobal("faNative", { ...desktop, journalFile: bridge.journalFile });
    const prefs = loadSyncPrefs();
    saveSyncPrefs({ ...prefs, fileSync: { ...prefs.fileSync!, journal: true } });
    await sync();
    const files = new Set(fs.readdirSync(folder));
    assert.ok([...files].some(name => name.startsWith("fa-part-") && fs.statSync(path.join(folder, name)).size > 100_000));
    await putOne("notes", note("n", "edited", T + 100) as never);
    const check = () => runFileSyncRound({ interactive: false, backgroundCheckOnlyIfChanged: true });
    assert.equal((await check()).summary.pushedFile, true);
    const added = fs.readdirSync(folder).filter(name => !files.has(name));
    const changes = added.map(name => fs.readFileSync(path.join(folder, name), "utf8")).join("");
    assert.match(changes, /edited/);
    assert.ok(changes.length < 4096);
    assert.deepEqual(fs.readFileSync(syncFile()), original);
    assert.equal((await check()).summary.skippedUnchanged, true);
    assert.equal(await count("media"), 1);
  });
});
