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

test("AMBOSS block: 18 screenshots of 3 questions incl. figure viewers and a bare image", () => {
  const ch = (ids: string, texts: string[], correct?: string, exp?: Record<string, string>) =>
    ids.split("").map((id, i) => ({ id, text: texts[i], ...(correct === id ? { correct: true } : {}), ...(exp?.[id] ? { explanation: exp[id] } : {}) }));
  const q1 = ["Sirolimus", "Prednisolone", "Tacrolimus", "Cyclosporine", "Azathioprine", "Mycophenolate mofetil"];
  const q2 = ["Dermal mast cell activation", "Immune complex deposition", "Intradermal acantholysis", "Infective dermal inflammation", "T lymphocyte-mediated hypersensitivity"];
  const q3 = ["Entry inhibitor", "Integrase inhibitor", "Nucleoside reverse transcriptase inhibitor", "Non-nucleoside reverse transcriptase inhibitor", "Protease inhibitor", "Dihyrofolate reductase inhibitor"];
  const fig = (caption: string, bbox: [number, number, number, number]) => [{ imageIndex: 0, bbox, caption, placement: "stem" as const }];
  const frags: ScreenshotFragment[] = [
    { imageIndex: 0, number: 1, stem: "A 68-year-old woman comes to the physician for a follow-up examination. Three months ago, she underwent heart transplantation.", leadIn: "Which of the following drugs is the most likely cause of the adverse effects seen in this patient?", choices: ch("ABCDEF", q1) },
    { imageIndex: 1, number: 1, tip: "In addition to the hypertension, hyperlipidemia, and gingival hyperplasia…", choices: ch("ABCDEF", q1, "D", { D: "Cyclosporine is an immunosuppressant…" }), figures: fig("Immunosuppressants thumbnail", [0.01, 0.62, 0.06, 0.73]) },
    { imageIndex: 2, choices: [], figures: fig("Mechanism of action: immunosuppressants", [0.04, 0.09, 0.72, 0.99]) },
    { imageIndex: 3, number: 1, choices: ch("ABC", q1.slice(0, 3), undefined, { A: "Sirolimus is…", B: "Glucocorticoids…", C: "Tacrolimus is…" }) },
    { imageIndex: 4, number: 1, choices: ch("DEF", q1.slice(3), "D", { E: "Azathioprine is…", F: "Mycophenolate mofetil is…" }) },
    { imageIndex: 5, number: 2, stem: "A 4-month-old boy is brought to the physician because of a painful lesion on his right leg.", leadIn: "Which of the following is the most likely cause of his symptoms?", choices: ch("ABCDE", q2) },
    { imageIndex: 6, number: 2, stem: "A 4-month-old boy is brought to the physician because of a painful lesion on his right leg.", tip: "This patient's cutaneous reaction … Arthus reaction.", choices: ch("ABCD", q2.slice(0, 4), "B", { B: "Immune complex deposition describes the mechanism of Arthus reaction…" }) },
    { imageIndex: 7, number: 2, choices: ch("ABCD", q2.slice(0, 4), "B", { A: "Dermal mast cell activation is…", C: "Intradermal acantholysis is…" }), figures: fig("Skin lesion", [0.31, 0.26, 0.37, 0.37]) },
    { imageIndex: 8, number: 2, choices: ch("CDE", q2.slice(2), undefined, { D: "Infective dermal inflammation…", E: "Examples of cutaneous T lymphocyte-mediated…" }) },
    { imageIndex: 9, number: 3, stem: "A 44-year-old man comes to the physician for a follow-up examination. Eight months ago, he was diagnosed with HIV infection.\nHemoglobin 11.2 g/dL", choices: ch("ABC", q3.slice(0, 3)) },
    { imageIndex: 10, number: 3, stem: "Hemoglobin 11.2 g/dL\nLactate 6.0 mEq/L (N = 0.5-2.2)\npH 7.34", leadIn: "The drug most likely responsible for this patient's current laboratory findings belongs to which of the following classes of drugs?", choices: ch("ABCDEF", q3) },
    { imageIndex: 11, number: 3, tip: "In combination with elevated serum lactate…", choices: ch("ABCDEF", q3, "C", { C: "Mitochondrial toxicity, which may manifest as lactic acidosis…" }), figures: fig("HIV thumbnail", [0.31, 0.62, 0.36, 0.73]) },
    { imageIndex: 12, choices: [], figures: fig("HIV replication and mechanism of action of antiretroviral drugs", [0.06, 0.09, 0.71, 0.99]) },
    { imageIndex: 13, choices: [], figures: fig("HIV replication and mechanism of action of antiretroviral drugs", [0.06, 0.09, 0.71, 0.99]) },
    { imageIndex: 14, choices: [], figures: fig("HIV replication and mechanism of action of antiretroviral drugs", [0.06, 0.09, 0.71, 0.99]) },
    { imageIndex: 15, choices: [], figures: fig("HIV replication cycle diagram", [0, 0, 1, 1]) },
    { imageIndex: 16, number: 3, choices: ch("ABCD", q3.slice(0, 4), "C", { A: "Entry inhibitors…", B: "Integrase inhibitors…", D: "NNRTIs are associated…" }) },
    { imageIndex: 17, number: 3, choices: ch("DEF", q3.slice(3), undefined, { E: "Protease inhibitors…", F: "DHFR inhibitors…" }) },
  ];
  const qs = mergeFragments(frags);
  assert.equal(qs.length, 3);
  assert.deepEqual(qs.map((q) => q.correct), ["D", "B", "C"]);
  assert.deepEqual(qs.map((q) => q.choices.length), [6, 5, 6]);
  assert.match(qs[2].stem, /HIV infection[\s\S]*Lactate 6\.0/);
  // viewer screenshots + bare image joined their question, and are explanation figures (never shown before answering)
  assert.equal(qs[0].figures?.length, 2);
  assert.equal(qs[2].figures?.length, 5);
  assert.ok(qs[2].figures!.filter((f) => f.caption?.startsWith("HIV replication")).every((f) => f.placement === "explanation"));
  assert.ok(!qs.some((q) => q.warnings.some((w) => /not visible|No answer|wasn't in any/.test(w))));
});

test("average hash: same picture at two sizes matches, different pictures don't", async () => {
  const { averageHash, hammingDistance } = await import("../src/lib/import/figures");
  const a = Array.from({ length: 64 }, (_, i) => (i % 8 < 4 ? 30 : 220));
  const b = a.map((v) => v + 5);
  const c = Array.from({ length: 64 }, (_, i) => (Math.floor(i / 8) < 4 ? 30 : 220));
  assert.ok(hammingDistance(averageHash(a), averageHash(b)) <= 2);
  assert.ok(hammingDistance(averageHash(a), averageHash(c)) > 20);
});
