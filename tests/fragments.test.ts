import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeFragments, type ScreenshotFragment } from "../src/lib/import/fragments";

// The user's AMBOSS screenshot set, in the order they were taken (out of question order, split per option).
const Q1 = { A: "Abciximab", B: "Ticlopidine", C: "Clopidogrel", D: "Apixaban", E: "Enoxaparin", F: "Aspirin" } as const;
const Q2 = { A: "Ramipril", B: "Clopidogrel", C: "Aspirin", D: "Propranolol", E: "Diltiazem" } as const;
const opt = (o: Record<string, string>, ids: string[], extra: Record<string, Partial<{ explanation: string; correct: boolean }>> = {}) =>
  ids.map((id) => ({ id, text: o[id], ...(extra[id] ?? {}) }));

function amboss(withNumbers: boolean): ScreenshotFragment[] {
  const n = (x: number) => (withNumbers ? x : undefined);
  return [
    { imageIndex: 0, choices: [] }, // the "Crop from First Aid PDF" button screenshot
    { imageIndex: 1, number: n(1), tip: "Oral ulcers, sore throat, fever and low neutrophils after new medications: drug-induced neutropenia.", choices: opt(Q1, ["A", "B", "C", "D", "E"], { B: { correct: true, explanation: "Ticlopidine is a P2Y12 receptor antagonist… a rare side effect is neutropenia (agranulocytosis)." } }) },
    { imageIndex: 2, number: n(1), choices: opt(Q1, ["A", "B", "C", "D"], { A: { explanation: "Abciximab is indicated only in high-risk patients… does not cause neutropenia." }, B: { correct: true }, C: { explanation: "Clopidogrel is used for dual antiplatelet therapy… does not cause neutropenia." }, D: { explanation: "Apixaban is used for VTE" } }) },
    { imageIndex: 3, number: n(1), choices: opt(Q1, ["D", "E", "F"], { D: { explanation: "Apixaban is used for the treatment and prophylaxis of venous thromboembolism… would not be expected." }, E: { explanation: "Enoxaparin… does not cause neutropenia." }, F: { explanation: "Low-dose aspirin… does not cause isolated neutropenia." } }) },
    { imageIndex: 4, number: n(2), stem: "A 55-year-old woman comes to the emergency room 30 minutes after the sudden onset of chest pain radiating to the left shoulder. Her only medication is sumatriptan.", leadIn: "Administration of which of the following is most likely to prevent further episodes of chest pain in this patient?", choices: opt(Q2, ["A", "B", "C", "D", "E"]) },
    { imageIndex: 5, number: n(2), tip: "Reversible ST-elevations with negative troponins are typical for vasospastic angina.", choices: opt(Q2, ["A", "B", "C", "D", "E"], { E: { correct: true } }) },
    { imageIndex: 6, number: n(2), additionalInfo: "Vasospastic angina can be confirmed during coronary angiography with provocative tests.", choices: opt(Q2, ["A", "B", "C", "D", "E"], { E: { correct: true, explanation: "Calcium channel blockers such as diltiazem are first-line for vasospastic angina." } }) },
    { imageIndex: 7, number: n(2), choices: opt(Q2, ["A", "B", "C"], { A: { explanation: "ACE inhibitors… do not play a role in vasospastic angina." }, B: { explanation: "Vasospastic angina is not treated with clopidogrel." }, C: { explanation: "Aspirin is used for ACS" } }) },
    { imageIndex: 8, number: n(1), stem: "A 58-year-old man comes to the physician because of a sore throat and painful lesions in his mouth for the past few days.\nLaboratory studies show:\nHematocrit 41.5%\nLeukocyte count 1,050/mm3", leadIn: "Which of the following drugs is most likely responsible for this patient's current condition?", choices: opt(Q1, ["A", "B", "C", "D"]) },
    { imageIndex: 9, number: n(1), stem: "Hematocrit 41.5%\nLeukocyte count 1,050/mm3\nSegmented neutrophils 35%\nPlatelet count 175,000/mm3", leadIn: "Which of the following drugs is most likely responsible for this patient's current condition?", choices: opt(Q1, ["A", "B", "C", "D", "E", "F"]) },
  ];
}

for (const withNumbers of [true, false]) {
  test(`AMBOSS shuffled, split screenshots → 2 complete questions (${withNumbers ? "with" : "without"} visible question numbers)`, () => {
    const qs = mergeFragments(amboss(withNumbers));
    assert.equal(qs.length, 2);
    const q1 = qs.find((q) => q.choices[0]?.text === "Abciximab")!;
    const q2 = qs.find((q) => q.choices[0]?.text === "Ramipril")!;
    assert.deepEqual(q1.choices.map((c) => c.text), Object.values(Q1));
    assert.deepEqual(q2.choices.map((c) => c.text), Object.values(Q2));
    assert.equal(q1.correct, "B");
    assert.equal(q2.correct, "E");
    assert.match(q1.stem, /^A 58-year-old man/);
    assert.equal(q1.stem.split("\n").filter((l) => /Leukocyte count/.test(l)).length, 1, "overlapping lab rows not duplicated");
    assert.match(q1.stem, /Leukocyte count 1,050\/mm3\nSegmented neutrophils 35%\nPlatelet count 175,000\/mm3$/);
    assert.match(q1.leadIn, /most likely responsible/);
    assert.match(q2.stem, /^A 55-year-old woman/);
    const e1 = q1.explanation ?? "";
    assert.match(e1, /^> \*\*Attending tip:\*\* Oral ulcers/);
    assert.ok(e1.indexOf("**B. Ticlopidine — correct:**") < e1.indexOf("**A. Abciximab:**"), "correct option explained first");
    for (const l of ["A", "C", "D", "E", "F"]) assert.match(e1, new RegExp(`\\*\\*${l}\\. `));
    assert.match(e1, /would not be expected/); // longest version of the split D explanation kept
    assert.match(q2.explanation ?? "", /\*\*Additional information:\*\* Vasospastic angina/);
    assert.deepEqual(q1.warnings, []);
    assert.deepEqual(q2.warnings, []);
    if (withNumbers) assert.deepEqual(qs.map((q) => q.number), [1, 2]);
  });
}

test("same drug at the same letter in two different questions doesn't merge them", () => {
  const qs = mergeFragments([
    { imageIndex: 0, number: 3, stem: "A 40-year-old woman has a headache and visual aura before each episode of pain.", choices: [{ id: "A", text: "Aspirin" }, { id: "B", text: "Sumatriptan" }] },
    { imageIndex: 1, number: 4, stem: "A 70-year-old man has crushing chest pain radiating to his jaw for one hour.", choices: [{ id: "A", text: "Aspirin" }, { id: "B", text: "Heparin" }] },
  ]);
  assert.equal(qs.length, 2);
});

test("missing stem and missing options are reported", () => {
  const [q] = mergeFragments([{ imageIndex: 0, choices: [{ id: "A", text: "X" }, { id: "C", text: "Z", correct: true }] }]);
  assert.ok(q.warnings.some((w) => /stem/.test(w)));
  assert.ok(q.warnings.some((w) => /Option B/.test(w)));
});
