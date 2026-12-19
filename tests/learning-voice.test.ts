import { test } from "node:test";
import assert from "node:assert/strict";
import { patientSpeech, voiceFor } from "../src/lib/ward/patientVoice";
import { draftIssues, type MedicalCardDraft } from "../src/lib/flashcards/medicalPipeline";
import { quickDraftQuestionFlashcards } from "../src/lib/notes";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
test("pain scores are spoken without changing dates, BP or larger denominators", () => {
  assert.equal(
    patientSpeech("10/10 pain, now 7 / 10. BP 110/100. 12/10/2026, 3/10/24"),
    "ten out of ten pain, now seven out of ten. BP 110/100. 12/10/2026, 3/10/24",
  );
});
test("voice stays consistent within a patient and respects override", () => {
  const voices = ["a", "b"].map((id) => ({ id, label: id }));
  assert.notEqual(voiceFor(voices, "", "case1"), voiceFor(voices, "", "case2"));
  assert.equal(voiceFor(voices, "b", "case1"), "b");
  assert.equal(voiceFor(voices, "", "case1"), voiceFor(voices, "", "case1"));
});
test("rejects tautologies and answers in the question", () => {
  const c = {
    front: "Which finding favours Alpha over Beta?",
    back: "Alpha",
    cardType: "qa",
    mechanismPearl: "The timing makes the difference here.",
  } as MedicalCardDraft;
  assert.ok(draftIssues(c).length);
  assert.ok(draftIssues({ ...c, back: "Always screen for it" }).length);
});
test("offline extraction preserves actual contrast and avoids placeholders", () => {
  const cards = quickDraftQuestionFlashcards(DEMO_QUESTIONS[0], "A");
  for (const c of cards) {
    assert.match(c.front, /\{\{c1::/);
    assert.doesNotMatch(c.front, /key mechanism|…|the following/);
    assert.ok(c.distractorContrast);
  }
});
