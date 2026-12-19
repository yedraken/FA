import { test } from "node:test";
import assert from "node:assert/strict";
import { readTakeaways } from "../src/lib/ward/takeaways";
import { buildGapFlashcards } from "../src/lib/ward/engine";
import { wardCards } from "../src/lib/conceptStore";
import type { WardEncounter } from "../src/lib/ward/types";
test("reject circular reminders, missing evidence, leaked answers and verbose backs", () => {
  const card = {
    front: "Which observation distinguishes the two patterns?",
    back: "A changing interval",
    mechanismPearl: "The interval varies while the comparison pattern stays fixed.",
    evidence: "a changing interval",
  };
  const truth = { teachingPoints: ["A changing interval"] };
  const takeaways = readTakeaways(
    [
      { ...card, back: "Always screen for the other condition" },
      { ...card, evidence: "invented clue" },
      { ...card, front: "Is a changing interval relevant?" },
      { ...card, back: "one two three four five six seven eight nine" },
      card,
      card,
    ],
    truth,
  );
  assert.deepEqual(takeaways, [card]);
  const e = { truth, status: "done", evaluation: { takeaways } } as unknown as WardEncounter;
  assert.equal(buildGapFlashcards(e)[0].context, card.mechanismPearl);
  assert.equal(wardCards(e)[0].back, card.back);
});
test("no invented bedside clue when mimic data is missing", () => {
  assert.deepEqual(
    buildGapFlashcards({ truth: {}, evaluation: { missedMustNotMiss: ["Tension pneumothorax"] } } as unknown as WardEncounter),
    [],
  );
});

test("an empty AI result cannot silently repopulate rejected cards", () => {
  const e = {
    truth: { diagnosis: "Example", chiefComplaint: "Clue" },
    evaluation: { diagnosisCorrect: false, takeaways: [] },
  } as unknown as WardEncounter;
  assert.deepEqual(wardCards(e), []);
  assert.deepEqual(buildGapFlashcards(e), []);
});
