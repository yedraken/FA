import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blockSections,
  defaultMockPresetForExam,
  EXAM_PRESETS,
  makeSections,
  makeSectionsForPreset,
  remainingFor,
  sectionOfIndex,
  sectionRange,
} from "../src/lib/examSections";
import type { Block, Session } from "../src/lib/types";

const ids = Array.from({ length: 110 }, (_, i) => `q${i}`);

test("makeSections splits into blocks and pro-rates the short last block", () => {
  const s = makeSections(ids, 50, 75);
  assert.deepEqual(s.map((x) => x.questionIds.length), [50, 50, 10]);
  assert.deepEqual(s.map((x) => x.minutes), [75, 75, 15]);
  assert.equal(makeSections(ids, 40, 60, 1).length, 1);
});

test("May 2026 USMLE Step 1 (14×20×30m) and Step 2 CK (16×18–20×30m) mock presets build accurate sections", () => {
  const step1 = defaultMockPresetForExam("step1");
  assert.equal(step1.id, "step1_mock_2026");
  assert.equal(step1.sections, 14);
  assert.equal(step1.perSection, 20);
  assert.equal(step1.minutes, 30);

  const ids280 = Array.from({ length: 280 }, (_, i) => `s1_${i}`);
  const s1Secs = makeSectionsForPreset(ids280, step1);
  assert.equal(s1Secs.length, 14);
  assert.ok(s1Secs.every((b) => b.questionIds.length === 20 && b.minutes === 30));

  const step2 = defaultMockPresetForExam("step2ck");
  assert.equal(step2.id, "step2ck_mock_2026");
  assert.equal(step2.sections, 16);
  assert.equal(step2.minPerSection, 18);
  assert.equal(step2.perSection, 20);
  assert.equal(step2.minutes, 30);

  // Full 318-question Step 2 CK mock -> 14 blocks of 20 + 2 blocks of 19, all 30 min
  const ids318 = Array.from({ length: 318 }, (_, i) => `s2_${i}`);
  const s2Secs318 = makeSectionsForPreset(ids318, step2);
  assert.equal(s2Secs318.length, 16);
  assert.equal(s2Secs318.reduce((sum, b) => sum + b.questionIds.length, 0), 318);
  assert.ok(s2Secs318.every((b) => b.questionIds.length >= 18 && b.questionIds.length <= 20 && b.minutes === 30));

  // 288-question Step 2 CK mock -> 16 blocks of 18, all 30 min
  const s2Secs288 = makeSectionsForPreset(ids318.slice(0, 288), step2);
  assert.equal(s2Secs288.length, 16);
  assert.ok(s2Secs288.every((b) => b.questionIds.length === 18 && b.minutes === 30));

  // Partial pool (65 Qs) -> 4 blocks (20, 20, 20, 5) so mini-mocks work right away
  const partial = makeSectionsForPreset(ids280.slice(0, 65), step1);
  assert.deepEqual(partial.map((b) => b.questionIds.length), [20, 20, 20, 5]);
  assert.deepEqual(partial.map((b) => b.minutes), [30, 30, 30, 8]);

  assert.ok(EXAM_PRESETS.some((p) => p.id === "usmle_block_2026" && p.perSection === 20 && p.minutes === 30));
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
