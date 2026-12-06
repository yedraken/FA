import { test } from "node:test";
import assert from "node:assert/strict";
import { dedupeQuestions, numberLines, renderNumbered, slicePointerResponse } from "../src/lib/import/linePointers";
import { figureLabels, joinHalves, pagesNeedingRepair, stripFigureMarkers } from "../src/lib/import/twoPassVision";
import { addCallObserver } from "../src/lib/ai/providers";

const PAGE1 = `Item 1 of 40   Question Id: 20877
A 42-year-old woman comes to the physician because of fatigue and weight gain.
Her TSH is 12 µU/mL and free T4 is low.
Which of the following is the most likely diagnosis?
A. Graves disease (14%)
B. Hashimoto thyroiditis (68%)
C. Subacute thyroiditis (9%)
Copyright © UWorld. All rights reserved.`;
const PAGE2 = `Explanation
This patient has hypothyroidism due to Hashimoto thyroiditis.
(Choice A) Graves disease causes hyperthyroidism.
(Choice C) Subacute thyroiditis is painful.
Educational objective:
Hashimoto thyroiditis is the most common cause of hypothyroidism.`;

const lines = numberLines([
  { page: 1, text: PAGE1 },
  { page: 2, text: PAGE2 },
]);

test("numberLines numbers non-empty lines across pages and renders page tags", () => {
  assert.equal(lines.length, 14);
  assert.equal(lines[0].n, 1);
  assert.equal(lines[8].page, 2);
  assert.match(renderNumbered(lines.slice(0, 1)), /^\[L1 p1\] Item 1 of 40/);
});

test("slicePointerResponse copies exact text, strips option badges and peer %, infers the key", () => {
  const r = slicePointerResponse(
    {
      questions: [
        {
          number: 1,
          externalId: "20877",
          question: [[2, 4]],
          choices: [
            { id: "A", lines: [5, 5] },
            { id: "B", lines: [6, 6] },
            { id: "C", lines: [7, 7] },
          ],
          explanation: [[9, 12]],
          objective: [[13, 14]],
        },
      ],
    },
    lines,
    0,
  );
  assert.equal(r.rejected.length, 0);
  const q = r.questions[0];
  assert.equal(q.stem, "A 42-year-old woman comes to the physician because of fatigue and weight gain.\nHer TSH is 12 µU/mL and free T4 is low.");
  assert.equal(q.leadIn, "Which of the following is the most likely diagnosis?");
  assert.deepEqual(q.choices.map((c) => c.text), ["Graves disease", "Hashimoto thyroiditis", "Subacute thyroiditis"]);
  assert.equal(q.correct, "B"); // only option not discussed as "(Choice X)"
  assert.equal(q.keySource, "inferred-from-explanation");
  assert.match(q.explanation!, /^This patient has hypothyroidism/);
  assert.equal(q.educationalObjective, "Hashimoto thyroiditis is the most common cause of hypothyroidism.");
  assert.equal(q.sourcePage, 1);
  assert.equal(q.explanationPage, 2);
  assert.equal(q.optionsPage, 1);
});

test("✓ mark on an option sets the key; shared-line options are split; skip lines dropped", () => {
  const l = numberLines([{ page: 3, text: "A boy has a rash.\nHEADER JUNK\nWhich drug is best?\nA. Penicillin   ✓ B. Doxycycline   C. Ceftriaxone" }]);
  const r = slicePointerResponse(
    {
      questions: [
        {
          question: [[1, 3]],
          skip: [2],
          choices: [
            { id: "A", lines: [4, 4] },
            { id: "B", lines: [4, 4] },
            { id: "C", lines: [4, 4] },
          ],
        },
      ],
    },
    l,
    0,
  );
  const q = r.questions[0];
  assert.equal(q.stem, "A boy has a rash.");
  assert.equal(q.leadIn, "Which drug is best?");
  assert.deepEqual(q.choices.map((c) => `${c.id}:${c.text}`), ["A:Penicillin", "B:Doxycycline", "C:Ceftriaxone"]);
  assert.equal(q.correct, "B");
});

test("pointers outside the text or with <2 options are rejected, never invented", () => {
  const r = slicePointerResponse(
    { questions: [{ number: 9, question: [[900, 950]], choices: [{ id: "A", lines: [5, 5] }] }, { number: 2, question: [[2, 4]], choices: [{ id: "A", lines: [5, 5] }] }] },
    lines,
    0,
  );
  assert.equal(r.questions.length, 0);
  assert.equal(r.rejected.length, 2);
});

test("a guessed key letter that isn't an option is ignored", () => {
  const r = slicePointerResponse({ questions: [{ question: [[2, 4]], correct: "E", choices: [{ id: "A", lines: [5, 5] }, { id: "B", lines: [6, 6] }] }] }, lines, 0);
  assert.equal(r.questions[0].correct, undefined);
});

test("dedupeQuestions keeps the more complete copy from overlapping chunks", () => {
  const base = { stem: "s", leadIn: "q?", warnings: [] as string[], number: 4, firstLine: 10 };
  const a = { ...base, choices: [{ id: "A", text: "x" }, { id: "B", text: "y" }] };
  const b = { ...base, choices: [{ id: "A", text: "x" }, { id: "B", text: "y" }, { id: "C", text: "z" }], correct: "C" };
  const out = dedupeQuestions([a, b]);
  assert.equal(out.length, 1);
  assert.equal(out[0].choices.length, 3);
});

test("two-pass helpers: figure markers and half-page joins", () => {
  const t = "Stem text\n[FIGURE: ECG]\nWhich artery?\n[FIGURE]";
  assert.deepEqual(figureLabels(t), ["ECG", "figure"]);
  assert.equal(stripFigureMarkers(t), "Stem text\nWhich artery?");
  assert.equal(joinHalves("a\nb\nc\nd", "c\nd\ne"), "a\nb\nc\nd\ne");
  assert.equal(joinHalves("a\nb", "x\ny"), "a\nb\nx\ny");
});

test("pagesNeedingRepair flags broken questions and question pages with no question", () => {
  const good = {
    stem: "A 42-year-old woman comes to the physician because of fatigue and weight gain for 3 months.",
    leadIn: "Which of the following is the most likely diagnosis?",
    choices: [{ id: "A", text: "a" }, { id: "B", text: "b" }, { id: "C", text: "c" }],
    sourcePage: 1,
    endPage: 1,
    warnings: [],
  };
  const bad = { ...good, choices: [{ id: "A", text: "a" }], sourcePage: 2, endPage: 2, number: 2 };
  const r = pagesNeedingRepair([good, bad], [
    { page: 1, text: "x" },
    { page: 2, text: "y" },
    { page: 3, text: "Item 3 of 40\nstuff" },
  ]);
  assert.deepEqual(r.bad, [2, 3]);
});

test("call observer can be added and removed", () => {
  const seen: string[] = [];
  const off = addCallObserver((r) => seen.push(r.label));
  off();
  assert.equal(seen.length, 0);
});

test("header and app-furniture lines inside a range are dropped", () => {
  const l = numberLines([{ page: 1, text: "Item 1 of 40\nQuestion Id: 11635\nA woman has fatigue for 3 months and weight gain.\nWhat is the diagnosis?\nA. Hypothyroidism\nB. Anemia\nBlock Time Remaining: 00:00:03\nCorrect answer\nIncorrect\nThe TSH is high." }]);
  const r = slicePointerResponse({ questions: [{ question: [[1, 4]], choices: [{ id: "A", lines: [5, 5] }, { id: "B", lines: [6, 6] }], explanation: [[7, 10]] }] }, l, 0);
  const q = r.questions[0];
  assert.equal(q.stem, "A woman has fatigue for 3 months and weight gain.");
  assert.equal(q.explanation, "The TSH is high.");
});
