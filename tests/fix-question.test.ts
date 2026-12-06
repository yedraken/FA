import { test } from "node:test";
import assert from "node:assert/strict";
import { fixQuestionPrompt, sanitizeFix } from "../src/lib/import/fixQuestion";

const q = { number: 3, stem: "A 30-year-old man has fever. Which drug is best?", leadIn: "", choices: [{ id: "A", text: "Ampicillin" }, { id: "B", text: "Ceftriaxone" }], explanation: "(Choice B) Ceftriaxone is correct." };

test("AI fix result is checked: bad options and keys fall back, explanation null keeps the current one", () => {
  const r = sanitizeFix(q, { stem: "A 30-year-old man has fever.", leadIn: "Which drug is best?", choices: [{ id: "a", text: "Ampicillin" }, { id: "B", text: "Ceftriaxone" }, { id: "C", text: "" }], correct: "b", keyFrom: "explanation", explanation: null, notes: "split lead-in" }, 1);
  assert.equal(r.leadIn, "Which drug is best?");
  assert.deepEqual(r.choices.map((c) => c.id), ["A", "B"]);
  assert.equal(r.correct, "B");
  assert.equal(r.keyFrom, "explanation");
  assert.equal(r.explanation, undefined);
  const bad = sanitizeFix(q, { stem: "", choices: [{ id: "A", text: "x" }], correct: "Z" }, 0);
  assert.equal(bad.stem, q.stem, "empty stem from the AI never wipes the current one");
  assert.equal(bad.choices.length, 2, "fewer than 2 options → keep the current options");
  assert.equal(bad.correct, undefined);
});

test("fix prompt lists the problems, the attached pages and the current version", () => {
  const p = fixQuestionPrompt(q, ["No lead-in question.", "No answer key."], ["p. 12", "p. 13 (explanation)"]);
  assert.match(p, /p\. 12; p\. 13 \(explanation\)/);
  assert.match(p, /- No answer key\./);
  assert.match(p, /"stem": "A 30-year-old man has fever/);
});
