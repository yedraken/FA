import test from "node:test";
import assert from "node:assert/strict";
import { mix, objectives, progress, nextPage, type Section } from "../src/lib/firstAid/model";
import { visibleItem } from "../src/lib/firstAid/generate";
import { orderedHeads, exchange } from "../src/lib/sync/journal";
import {
  putOne,
  deleteOne,
  getOne,
  revision,
  changesSince,
  clearStores,
} from "../src/lib/db/qbankDb";
import "fake-indexeddb/auto";
import type { Block, PdfDoc, Question, Session, SrsCard } from "../src/lib/types";

test("first-pass presets keep rare details opt-in and limit repeated objectives", () => {
  assert.deepEqual(mix(5, "Foundation", false), {
    easy: 4,
    applied: 1,
    detail: 0,
  });
  assert.deepEqual(mix(10, "Standard", false), {
    easy: 4,
    applied: 6,
    detail: 0,
  });
  const facts = ["a", "b", "C", "d", "e", "c", "rare"].map((title, i) => ({
    title,
    kind: i === 6 ? "niche_pearl" : "big_concept",
  }));
  const section = {
    facts,
    preset: "Challenge",
    target: 10,
    niche: false,
    docId: "x",
    end: 42,
    pages: 100,
  } as unknown as Section;
  const jobs = objectives(section);
  assert.equal(jobs.length, 5);
  assert(jobs.every((j) => j.tier === "clinical"));
  assert.equal(
    objectives({ ...section, niche: true }).filter((j) => j.tier === "niche")
      .length,
    1,
  );
  assert.match(nextPage(section), /page=43/);
});
test("blind check strips the key, explanation, metadata and answer rationale", () => {
  const item = visibleItem({
    choices: [{ id: "A", text: "first", correct: true }],
    correctChoiceId: "A",
    explanation: {},
    sourceFact: { title: "leak" },
  } as unknown as Question);
  assert.deepEqual(JSON.parse(JSON.stringify(item)), {
    choices: [{ id: "A", text: "first" }],
  });
});
test("guesses open a retest and an early retry cannot clear it", () => {
  const blocks: Block[] = [],
    sessions = new Map<string, Session>(),
    qs = new Map<string, Question>();
  const run = (day: number, confidence: string, selected = "A") => {
    const id = "q" + day;
    blocks.push({
      id,
      questionIds: [id],
      fa: { retest: day > 0, start: 1, end: 2 },
    } as Block);
    sessions.set(id, {
      completedAt: 1 + day * 86400000,
      status: "completed",
      items: { [id]: { selected, confidence } },
    } as Session);
    qs.set(id, { id, correctChoiceId: "A", conceptId: "same" } as Question);
    return progress(blocks, sessions, qs);
  };
  assert.equal(run(0, "low").weak.length, 1);
  assert.equal(run(0.1, "high").weak[0].stage, 0);
  assert.equal(run(1, "high").weak[0].stage, 1);
  assert.equal(run(4, "high", "B").weak[0].stage, 0);
  for (const d of [5, 8, 15]) run(d, "high");
  assert.equal(run(36, "high").weak[0].due, Infinity);
});
test("gaps in remote batches prevent checkpoint advance", () => {
  assert.throws(
    () =>
      orderedHeads(new Set(["fa-log-dev_a-2-" + "a".repeat(64) + ".json"]), {}),
    /Missing/,
  );
});
test("journal tracks edits, deduplicates image payloads, survives retry and never sends PDF blobs", async () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    window: { localStorage: { getItem: () => "dev_abc" } },
  });
  const r = await revision();
  for (const id of ["a", "b"])
    await putOne("assets", {
      id,
      dataUrl: "data:image/png;base64," + "a".repeat(1100000),
      width: 10,
      height: 10,
      createdAt: 1,
    });
  assert.equal((await changesSince(r, await revision())).length, 2);
  await putOne("pdfDocs", {
    id: "doc",
    blob: new Blob(["private"]),
    pageCount: 2,
    name: "name",
    size: 10,
    pageOffset: 0,
    addedAt: 1,
    indexedPages: 2,
  } as PdfDoc);
  const target = {
    id: "local",
    names: new Set<string>(),
    read: async (n: string) => store.get(n)!,
    write: async (n: string, t: string) => {
      store.set(n, t);
    },
  };
  const first = await exchange(target, true);
  assert(first.bytes < 1200000);
  assert(![...store.values()].some((v) => v.includes('"blob"')));
  assert.equal((await exchange(target, true)).bytes, 0);
  await putOne("sessions", {
    blockId: "x",
    items: {},
    status: "in_progress",
    startedAt: 2,
    mode: "tutor",
    currentIndex: 0,
  });
  const second = await exchange(target, true);
  assert(second.bytes < 2000);
  assert.equal(second.sent, 1);
  await deleteOne("assets", "b");
  await exchange(target, true);
  await clearStores(["assets", "sessions"]);
  Object.assign(globalThis, {
    window: { localStorage: { getItem: () => "dev_xyz" } },
  });
  const secondTarget = { ...target, id: "other" };
  await assert.rejects(
    exchange({ ...secondTarget, read: async () => "bad" }, true),
    /checksum/,
  );
  await exchange(secondTarget, true);
  assert.equal((await getOne("assets", "a"))?.width, 10);
  assert.equal(await getOne("assets", "b"), undefined);
  assert.equal((await getOne("sessions", "x"))?.startedAt, 2);
});

test("repeated edits preserve the latest mutation and a newer local review survives a stale sync", async () => {
  const { mergeLiveRows } = await import("../src/lib/db/qbankDb");
  const start = await revision();
  const card = { id: "card_q", reps: 4, due: 30, lastReview: 10 } as SrsCard;
  await putOne("cards", card);
  await putOne("cards", { ...card, reps: 5 });
  await mergeLiveRows("cards", [card], (a, b) => (a.reps > b.reps ? a : b));
  assert.equal((await getOne("cards", "card_q"))?.reps, 5);
  assert.equal(
    (await changesSince(start, await revision())).filter(
      (r) => r.key === "card_q",
    ).length,
    1,
  );
});
