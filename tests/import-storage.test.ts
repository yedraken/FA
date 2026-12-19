import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { getAll, mediaCatalogue, revision, saveQuestionBlocks, type QuestionBlockWrite } from "../src/lib/db/qbankDb";
import type { Block, MediaItem, Question } from "../src/lib/types";

function batch(): QuestionBlockWrite[] {
  return [20, 5].map((count, i) => {
    const id = `import-${i}`;
    const questions = Array.from({ length: count }, (_, n) => ({ id: `${id}-${n}`, blockId: id } as Question));
    const asset = { id: `${id}-asset`, dataUrl: "data:image/png;base64,AQID", height: 1, width: 1, createdAt: 1 };
    const media = { ...asset, id: `${id}-media`, title: "Imported figure", description: "", kind: "diagram", system: "Cardiovascular", tags: [], origin: "upload" } satisfies MediaItem;
    return { block: { id, title: id, questionIds: questions.map(q => q.id) } as Block, questions, assets: [asset], mediaItems: [media] };
  });
}

test("a failure while queuing the second import block rolls back all earlier writes and sync changes", async () => {
  const before = await revision();
  const writes = batch();
  Object.assign(writes[1].block, { notCloneable: () => undefined });
  await assert.rejects(saveQuestionBlocks(writes), { name: "DataCloneError" });
  for (const store of ["blocks", "questions", "assets", "media"] as const) assert.deepEqual(await getAll(store), []);
  assert.deepEqual(await mediaCatalogue(), []);
  assert.equal(await revision(), before);

  // A fresh save, the path taken by the retry button, commits only one copy.
  await saveQuestionBlocks(batch());
  assert.equal((await getAll("blocks")).length, 2);
  assert.equal((await getAll("questions")).length, 25);
  assert.equal((await getAll("assets")).length, 2);
  assert.equal((await getAll("media")).length, 2);
  const catalogue = await mediaCatalogue();
  assert.equal(catalogue.length, 2);
  assert.ok(catalogue.every(m => m.dataUrl === ""));
  assert.ok(await revision() > before);
});
