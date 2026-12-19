import { test } from "node:test";
import assert from "node:assert/strict";
import { groupDraftsIntoBlocks, importModeFor, saveImportedDrafts, type ImportSaveDeps } from "../src/lib/jobs/importRunner";
import type { DraftQuestion, ImportMeta } from "../src/lib/import/build";
import type { Asset, Block, MediaItem, Question } from "../src/lib/types";

const draft = (n: number) => ({ number: n, include: true }) as unknown as DraftQuestion;
const drafts = (n: number) => Array.from({ length: n }, (_, i) => draft(i + 1));

test("drafts are grouped into blocks of a section, or one combined exam", () => {
  const g = groupDraftsIntoBlocks(drafts(45), { baseTitle: "NBME 30", perSection: 20, combine: false });
  assert.deepEqual(g.map((x) => [x.title, x.drafts.length, x.multi]), [
    ["NBME 30 · Block 1", 20, false],
    ["NBME 30 · Block 2", 20, false],
    ["NBME 30 · Block 3", 5, false],
  ]);
  assert.deepEqual(groupDraftsIntoBlocks(drafts(12), { baseTitle: "Free 120", perSection: 40, combine: true }).map((x) => [x.title, x.multi]), [["Free 120", false]]);
  assert.deepEqual(groupDraftsIntoBlocks(drafts(80), { baseTitle: "Free 120", perSection: 40, combine: true }).map((x) => [x.title, x.drafts.length, x.multi]), [["Free 120", 80, true]]);
  assert.deepEqual(groupDraftsIntoBlocks([], { baseTitle: "x", perSection: 10, combine: false }), []);
  assert.equal(importModeFor({ multi: false }, "nbme_form" as never), "timed");
  assert.equal(importModeFor({ multi: false }, "free120"), "timed");
  assert.equal(importModeFor({ multi: true }, "uworld" as never), "timed");
  assert.equal(importModeFor({ multi: false }, "uworld" as never), "tutor");
});

function fakeDeps(over: Partial<ImportSaveDeps> = {}) {
  const store = { blocks: [] as Block[], questions: new Map<string, Question>(), assets: [] as Asset[], media: [] as MediaItem[], pdf: [] as string[] };
  let blockN = 0;
  const deps: ImportSaveDeps = {
    newBlockId: () => `blk${++blockN}`,
    build: (ds, _meta, blockId) => ({
      questions: ds.map((d) => ({ id: `${blockId}-q${d.number}`, blockId }) as unknown as Question),
      assets: ds.length > 1 ? [{ id: `${blockId}-a` } as Asset] : [],
      mediaItems: [{ id: `${blockId}-m` } as MediaItem],
    }),
    sections: (ids, per, minutes, max) => [{ questionIds: ids, minutes, per, max }] as never,
    block: (_meta, title, qs, sections, id, breakMinutes) => ({ id, title, questionIds: qs.map((q) => q.id), sections, breakMinutes, settings: { mode: "tutor" } }) as unknown as Block,
    saveBlocks: async (groups) => {
      for (const { block, questions, assets = [], mediaItems = [] } of groups) {
        store.blocks.push(block);
        store.assets.push(...assets);
        store.media.push(...mediaItems);
        questions.forEach((q) => store.questions.set(q.id, q));
      }
    },
    putQuestions: async (qs) => qs.forEach((q) => store.questions.set(q.id, q)),
    putQuestion: async (q) => void store.questions.set(q.id, q),
    markPdf: async (id) => void store.pdf.push(id),
    ...over,
  };
  return { deps, store };
}

const meta = { source: "nbme_form", form: "30", exam: "step1" } as unknown as ImportMeta;

test("saving stores every block with its figures, then reports progress", async () => {
  const { deps, store } = fakeDeps();
  const statuses: string[] = [];
  let savedEvent: unknown;
  const r = await saveImportedDrafts(drafts(25), { meta, baseTitle: "NBME 30", perSection: 20, minutes: 30, combine: false, pdfDocId: "pdf1" }, deps, {
    status: (m) => statuses.push(m),
    saved: (x) => (savedEvent = x),
  });
  assert.deepEqual(r.blocks, [
    { id: "blk1", title: "NBME 30 · Block 1" },
    { id: "blk2", title: "NBME 30 · Block 2" },
  ]);
  assert.equal(r.questions.length, 25);
  assert.equal(r.reservoirCount, 2);
  assert.equal(store.assets.length, 2);
  assert.deepEqual(store.pdf, ["pdf1"]);
  assert.equal(store.blocks[0].settings.mode, "timed", "NBME forms are timed");
  assert.equal((store.blocks[0] as unknown as { breakMinutes?: number }).breakMinutes, undefined);
  assert.deepEqual(savedEvent, { blocks: r.blocks, reservoirCount: 2 });
  assert.deepEqual(statuses, ["Saving 25 question(s)…"]);
});

test("a combined exam gets sections and a break; tagging and explanations follow the save", async () => {
  const { deps, store } = fakeDeps({
    tag: async (qs, onProgress) => {
      onProgress(qs.length);
      return qs.map((q) => ({ ...q, system: "Renal" }) as Question);
    },
    explain: async (q) => {
      if (q.id.endsWith("q2")) throw new Error("model busy");
      return { explanation: { walkthrough: `why ${q.id}` } as never, keyNote: "ok" };
    },
  });
  const statuses: string[] = [];
  const r = await saveImportedDrafts(drafts(3), { meta: { ...meta, source: "uworld" } as never, baseTitle: "Mix", perSection: 2, minutes: 20, combine: true, breakMinutes: 30 }, deps, {
    status: (m) => statuses.push(m),
  });
  assert.equal(r.blocks.length, 1);
  const block = store.blocks[0] as unknown as { settings: { mode: string }; breakMinutes?: number; sections: { max: number }[] };
  assert.equal(block.settings.mode, "timed");
  assert.equal(block.breakMinutes, 30);
  assert.equal(block.sections[0].max, 16);
  assert.ok(r.questions.every((q) => q.system === "Renal"), "tagged versions are kept");
  assert.equal(r.explanationFailures, 1);
  assert.equal(store.questions.get("blk1-q1")?.explanationStatus, "generated");
  assert.equal(store.questions.get("blk1-q2")?.explanationStatus, undefined, "a failed explanation leaves the question as saved");
  assert.ok(statuses.includes("Tagging systems & topics with AI (3/3)…"));
  assert.ok(statuses.includes("Writing UWorld-style explanations (3/3)…"));
  assert.deepEqual(store.pdf, [], "no PDF to file");
});

test("a storage failure stops the save with the error", async () => {
  const { deps } = fakeDeps({ saveBlocks: async () => Promise.reject(new Error("quota exceeded")) });
  await assert.rejects(saveImportedDrafts(drafts(2), { meta, baseTitle: "x", perSection: 5, minutes: 10, combine: false }, deps, { status: () => {} }), /quota exceeded/);
});

test("optional tagging failures do not turn a committed import into a failed job", async () => {
  for (const failure of ["provider", "batch", "storage"]) {
    const { deps, store } = fakeDeps({
      tag: async (qs, _progress, failed) => {
        if (failure === "provider") throw new Error("model unavailable");
        if (failure === "batch") failed();
        return qs.map((q) => ({ ...q, system: "Renal" }));
      },
      ...(failure === "storage" ? { putQuestions: async () => { throw new Error("could not store tags"); } } : {}),
      explain: async () => ({ explanation: { walkthrough: "Explanation still runs" } as never }),
    });
    const r = await saveImportedDrafts(drafts(2), { meta, baseTitle: "x", perSection: 1, minutes: 10, combine: false }, deps, { status: () => {} });
    assert.equal(r.taggingIncomplete, true, failure);
    assert.equal(r.explanationFailures, 0, failure);
    assert.equal(store.blocks.length, 2, failure);
    assert.equal(store.questions.size, 2, failure);
    assert.ok(r.questions.every(q => q.explanationStatus === "generated"), failure);
    if (failure !== "batch") assert.ok(r.questions.every(q => q.system !== "Renal"), failure);
  }
});
