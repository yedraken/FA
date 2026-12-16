import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateSlots } from "../src/lib/ai/blueprint";
import {
  blockPoints,
  depthMix,
  sectionsFor,
  sampleAcross,
  studyBatches,
  mergeBriefs,
} from "../src/lib/readiness";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
import type { ExtractedFact, BigIdeasBriefData } from "../src/lib/types";
const facts: ExtractedFact[] = Array.from({ length: 900 }, (_, i) => ({
  id: String(i),
  sourceRef: {
    docId: "doc" + Math.floor(i / 90),
    pdfPage: 1 + (Math.floor(i / 6) % 15),
  },
  system: "Renal",
  title: "Topic " + i,
  fact: "Evidence " + i,
  kind: i % 3 ? "big_concept" : "niche_pearl",
  starred: false,
  selected: true,
  yieldTag: "Physiology",
}));
test("ten PDFs with overlapping page numbers retain every selected fact across bounded requests", () => {
  assert.equal(sectionsFor(facts).length, 150);
  const batches = studyBatches(facts);
  assert.deepEqual(batches.flat(), facts);
  assert.ok(batches.every((b) => b.length <= 18));
  assert.equal(sampleAcross(facts, 45).at(-1), facts.at(-1));
  assert.equal(studyBatches(facts.slice(0, 0)).length, 0);
});
test("overview keeps independent check IDs even when the model reuses IDs", () => {
  const part: BigIdeasBriefData = {
    summary: "Summary",
    generatedAt: 0,
    bigIdeas: [
      {
        id: "x",
        title: "Mechanism",
        corePrinciple: "Rule",
        relatedFactIds: ["1"],
        linksTo: [],
      },
    ],
    readinessChecks: [
      {
        id: "x",
        conceptTitle: "Recall",
        question: "Why?",
        quickRefresher: "Answer",
      },
    ],
  };
  const merged = mergeBriefs(Array(50).fill(part));
  assert.equal(new Set(merged.readinessChecks.map((c) => c.id)).size, 50);
  assert.equal(new Set(merged.bigIdeas.map((c) => c.id)).size, 50);
  assert.equal(
    blockPoints([...DEMO_QUESTIONS, ...DEMO_QUESTIONS]).length,
    blockPoints(DEMO_QUESTIONS).length,
  );
});
test("depth preview agrees with actual slots across sizes, progressions and percentages", () => {
  const selected = facts.slice(0, 17).map((f, i) => ({ ...f, starred: i < 3 }));
  for (const count of [1, 3, 5, 10, 20, 40])
    for (const progression of [
      "big_first",
      "balanced",
      "foundations_only",
      "niche_drill",
    ] as const)
      for (let nichePercent = 0; nichePercent <= 100; nichePercent += 5) {
        const settings = {
          count,
          progression,
          nichePercent,
          uworldPercent: 50,
        };
        const preview = depthMix(selected, settings);
        const slots = allocateSlots(
          selected,
          { ...settings, formats: ["vignette"] },
          123,
        );
        assert.equal(
          slots.filter((s) => s.granularity === "niche_pearl").length,
          preview.nicheCount,
        );
        assert.equal(
          slots.filter((s) => s.granularity === "big_concept").length,
          preview.bigCount,
        );
        assert.equal(
          count - new Set(slots.map((s) => s.factId)).size,
          preview.repeats,
        );
        if (count >= 3 && progression !== "foundations_only")
          for (const f of selected.slice(0, 3))
            assert.ok(slots.some((s) => s.factId === f.id));
      }
});
test("foundations never silently substitutes niche questions", () => {
  assert.throws(
    () =>
      allocateSlots([facts[0]], {
        count: 4,
        nichePercent: 50,
        uworldPercent: 50,
        formats: ["vignette"],
        progression: "foundations_only",
      }),
    /core fact|core concept/i,
  );
});

import { enrichExtractedFacts } from "../src/lib/util/sourceRef";
test("use only selected PDF pages and leave ambiguous attribution explicit", () => {
  const pdf = {
    docId: "book",
    docName: "Book",
    pages: [20, 38],
    pageCount: 100,
    pageOffset: 0,
    pageTextMap: new Map([
      [20, "The same heading"],
      [38, "The same heading. This is only on the second page."],
    ]),
  };
  const [match, uncertain] = enrichExtractedFacts(
    [
      {
        ...facts[0],
        title: "This is only on the second page",
        sourceRef: { pdfPage: 30 },
      },
      { ...facts[1], title: "The same heading", sourceRef: undefined },
    ],
    { pdf },
  );
  assert.equal(match.sourceRef?.pdfPage, 38);
  assert.equal(uncertain.sourceRef?.pdfPage, undefined);
  assert.match(uncertain.sourceRef?.label || "", /uncertain/);
});
