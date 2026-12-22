import test from "node:test";
import assert from "node:assert/strict";
import { plateRequest, renderOrganPlate } from "../src/lib/media/organPlates";
import { wardCards } from "../src/lib/conceptStore";
import { teachingMatch, sameStudy } from "../src/lib/media/clinicalImages";
import { rankReservoirMedia } from "../src/lib/media/reservoir";
import type { MediaItem } from "../src/lib/types";
import type { WardEncounter } from "../src/lib/ward/types";
test("coronal plate for basic kidney prompts only", () => {
  for (const s of ["Kidney anatomy", "Draw the human kidney", "renal anatomy"]) assert.deepEqual(plateRequest(s), { plateId: "kidney", stateId: "normal" });
  assert.equal(plateRequest("kidney anatomy flowchart"), null);
  assert.match(renderOrganPlate("kidney"), /Renal pyramid/);
});
test("teaching images stay in explanations and match modality", () => {
  const item = {
    id: "x",
    kind: "radiology",
    usage: "teaching",
    title: "Pneumothorax chest X-ray",
    description: "",
    tags: ["pneumothorax"],
  } as MediaItem;
  assert.equal(teachingMatch([item], "pneumothorax", "", new Set(), "cxr"), item);
  assert.equal(sameStudy(item, "ct"), false);
  assert.equal(rankReservoirMedia({ title: "Pneumothorax", fact: "" }, [item], new Set()).length, 0);
  assert.equal(teachingMatch([{ ...item, needsLabel: true }], "pneumothorax", ""), undefined);
});
test("a missed question becomes a rationale without a vignette or negative answer", () => {
  const cards = wardCards({
    truth: { chiefComplaint: "Chest pain", diagnosis: "MI", handoff: "long ".repeat(200) },
    evaluation: {
      diagnosisCorrect: true,
      debrief: "long ".repeat(300),
      missedHistory: [{ topic: "stimulant use", answer: "No history", why: "Excludes vasospasm" }],
    },
  } as unknown as WardEncounter);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].back, "To assess for vasospasm");
  assert.doesNotMatch(cards[0].front, /long|missed/);
});
