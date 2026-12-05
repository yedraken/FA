import { test } from "node:test";
import assert from "node:assert/strict";
import { blockSections, makeSections, remainingFor, sectionOfIndex, sectionRange } from "../src/lib/examSections";
import type { Block, Session } from "../src/lib/types";

const ids = Array.from({ length: 110 }, (_, i) => `q${i}`);

test("makeSections splits into blocks and pro-rates the short last block", () => {
  const s = makeSections(ids, 50, 75);
  assert.deepEqual(s.map((x) => x.questionIds.length), [50, 50, 10]);
  assert.deepEqual(s.map((x) => x.minutes), [75, 75, 15]);
  assert.equal(makeSections(ids, 40, 60, 1).length, 1);
});

test("section ranges and lookup", () => {
  const s = makeSections(ids, 50, 75);
  assert.deepEqual(sectionRange(s, 1), [50, 100]);
  assert.equal(sectionOfIndex(s, 0), 0);
  assert.equal(sectionOfIndex(s, 50), 1);
  assert.equal(sectionOfIndex(s, 109), 2);
});

test("legacy blocks behave as one 90 s/item section and keep their old timer", () => {
  const b = { questionIds: ids.slice(0, 40) } as Block;
  const s = blockSections(b);
  assert.equal(s.length, 1);
  assert.equal(s[0].minutes, 60);
  const legacy = { remainingSeconds: 1234 } as Session;
  assert.equal(remainingFor(legacy, s), 1234);
  assert.equal(remainingFor({ section: 1, sectionRemaining: [0, 99] } as Session, makeSections(ids, 50, 75)), 99);
});
