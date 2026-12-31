import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanExtractedText } from "../src/lib/import/cleanText";
import { parseDocument, parseScopedAnswerKey } from "../src/lib/import/parseText";
import { evaluateDraft, toDraft } from "../src/lib/import/build";
import { mergePair } from "../src/lib/import/sameQuestion";
import { parseDocumentV2, reconstructQuestionsV2 } from "../src/lib/import/v2/reconstruct";

describe("Import Bank V2 — Split-page, boundary, clinical table, shuffled option & key-scoping torture suite", () => {
  it("handles clean A–B / C–E split across pages + two-page explanation", () => {
    const raw = [
      "[PDF page 1]",
      "1. A 60-year-old man has exertional chest pain relieved by rest. Which of the following is the best initial test?",
      "A. Coronary angiography",
      "B. Exercise ECG stress test",
      "[PDF page 2]",
      "C. Holter monitor",
      "D. Serum troponin only",
      "E. Transthoracic echocardiogram",
      "[PDF page 3]",
      "Correct answer: B",
      "Explanation",
      "Stable angina in a patient with an interpretable baseline ECG is evaluated with an exercise stress test.",
      "[PDF page 4]",
      "Coronary angiography is reserved for high-risk or refractory findings.",
    ].join("\n");

    const leg = parseDocument(raw);
    const v2 = parseDocumentV2(raw);
    for (const [label, qs] of [["legacy", leg.questions], ["v2", v2.questions]] as const) {
      assert.equal(qs.length, 1, label);
      assert.deepEqual(qs[0].choices.map((c) => c.id), ["A", "B", "C", "D", "E"], label);
      assert.equal(qs[0].correct, "B", label);
      assert.match(qs[0].explanation ?? "", /exercise stress test/i, label);
      assert.match(qs[0].explanation ?? "", /reserved for high-risk/i, label);
    }
  });

  it("handles separately indexed back-of-document Answers & Explanations section", () => {
    const raw = [
      "[PDF page 1]",
      "1. A 25-year-old woman has heat intolerance and weight loss. Which hormone is elevated?",
      "A. Cortisol",
      "B. Free T4",
      "C. Insulin",
      "D. Prolactin",
      "2. A 70-year-old man has resting tremor and bradykinesia. Which neurotransmitter is depleted?",
      "A. Acetylcholine",
      "B. Dopamine",
      "C. GABA",
      "D. Serotonin",
      "[PDF page 10]",
      "Answers and Explanations",
      "1. B — Graves disease increases free T4 and suppresses TSH.",
      "2. B — Parkinson disease results from loss of dopaminergic neurons in the substantia nigra.",
    ].join("\n");

    const v2 = parseDocumentV2(raw);
    assert.equal(v2.questions.length, 2);
    assert.deepEqual(v2.questions.map((q) => q.correct), ["B", "B"]);
    assert.match(v2.questions[0].explanation ?? "", /Graves disease/);
    assert.match(v2.questions[1].explanation ?? "", /substantia nigra/);
  });

  it("splits Q1 explanation and Q2 start cleanly when Q2 begins halfway down the SAME page (and when inline Correct answer sits in Q1)", () => {
    const raw = [
      "[PDF page 1]",
      "1. A 40-year-old woman has watery diarrhea after clindamycin use. Which organism is responsible?",
      "A. Campylobacter jejuni",
      "B. Clostridioides difficile",
      "C. Giardia lamblia",
      "D. Norovirus",
      "E. Salmonella enterica",
      "[PDF page 2]",
      "Correct answer",
      "B",
      "Explanation",
      "Clindamycin disrupts normal gut flora and predisposes to Clostridioides difficile colitis.",
      "2. A 32-year-old man develops hemolytic anemia after primaquine therapy. Which enzyme is deficient?",
      "A. Aldolase B",
      "B. Glucose-6-phosphate dehydrogenase",
      "C. Hexokinase",
      "D. Pyruvate kinase",
      "E. Transketolase",
      "Correct answer: B",
      "Explanation",
      "G6PD deficiency impairs NADPH regeneration and leads to oxidative hemolysis with Heinz bodies.",
    ].join("\n");

    const leg = parseDocument(raw);
    const v2 = parseDocumentV2(raw);
    for (const [label, qs] of [["legacy", leg.questions], ["v2", v2.questions]] as const) {
      assert.equal(qs.length, 2, `${label}: Q2 on the same page MUST NOT be swallowed by Q1's inline Correct answer!`);
      assert.equal(qs[0].correct, "B", label);
      assert.equal(qs[1].correct, "B", label);
      assert.equal(qs[0].choices.length, 5, label);
      assert.equal(qs[1].choices.length, 5, label);
      assert.match(qs[0].explanation ?? "", /Clostridioides difficile/, label);
      assert.doesNotMatch(qs[0].explanation ?? "", /primaquine/, `${label}: Q2 stem must not leak into Q1 explanation`);
      assert.match(qs[1].stem, /primaquine/, label);
      assert.match(qs[1].explanation ?? "", /Heinz bodies/, label);
    }
  });

  it("handles repeated headers, continuation banner after B/C, and option B cut halfway through a sentence across pages", () => {
    const raw = [
      "[PDF page 1]",
      "Item 1 of 20",
      "Question Id: 55101",
      "A 34-year-old woman has microcytic anemia and low ferritin. Which mechanism explains these findings?",
      "A. Impaired globin chain synthesis",
      "B. Chronic blood loss leading to depletion of",
      "[PDF page 2]",
      "Item 1 of 20",
      "Question Id: 55101",
      "Continued from previous page",
      "iron stores in bone marrow macrophages",
      "C. Autoimmune destruction of parietal cells",
      "Question 1 (continued)",
      "D. Defective heme synthesis due to lead exposure",
      "E. Hypersplenism with sequestration",
      "Correct answer: B",
    ].join("\n");

    const leg = parseDocument(raw);
    const v2 = parseDocumentV2(raw);
    for (const [label, qs] of [["legacy", leg.questions], ["v2", v2.questions]] as const) {
      assert.equal(qs.length, 1, label);
      assert.deepEqual(qs[0].choices.map((c) => c.id), ["A", "B", "C", "D", "E"], label);
      assert.equal(
        qs[0].choices[1].text,
        "Chronic blood loss leading to depletion of iron stores in bone marrow macrophages",
        `${label}: wrapped option B across page break must stitch cleanly`,
      );
      assert.equal(qs[0].correct, "B", label);
    }
  });

  it("binds cross-page 'Correct answer' → 'C' ONLY within the same question, never leaking into Q2", () => {
    const validSplit = [
      "[PDF page 3]",
      "1. A 50-year-old man has painless jaundice and weight loss. Which diagnosis is most likely?",
      "A. Acute cholecystitis",
      "B. Gallstone ileus",
      "C. Pancreatic head adenocarcinoma",
      "D. Viral hepatitis",
      "Correct answer",
      "[PDF page 4]",
      "C",
      "Explanation: Painless jaundice with weight loss in an older adult suggests pancreatic head cancer.",
    ].join("\n");
    const v2Ok = parseDocumentV2(validSplit);
    assert.equal(v2Ok.questions.length, 1);
    assert.equal(v2Ok.questions[0].correct, "C");

    // Adversarial: Q1 ends with "Correct answer" (answer page missing!), and page 4 immediately begins Q2!
    const brokenSplit = [
      "[PDF page 3]",
      "1. A 50-year-old man has painless jaundice. Which diagnosis is most likely?",
      "A. Cholecystitis",
      "B. Gallstone ileus",
      "C. Pancreatic cancer",
      "D. Viral hepatitis",
      "Correct answer",
      "[PDF page 4]",
      "2. A 20-year-old student has neck stiffness and fever. Which drug is first-line?",
      "A. Azithromycin",
      "B. Ceftriaxone plus vancomycin",
      "C. Doxycycline",
      "D. Nitrofurantoin",
    ].join("\n");
    const v2Guard = parseDocumentV2(brokenSplit);
    assert.equal(v2Guard.questions.length, 2);
    assert.equal(v2Guard.questions[0].correct, undefined, "Missing key letter must NOT bind from Q2");
    assert.equal(v2Guard.questions[1].correct, undefined);
  });

  it("preserves clinical lab/blood-gas tables, ions (Ca2+, HCO3-), arrows (↑, ↓), and inequalities (<7.35) split across a page boundary", () => {
    const tableChunk = [
      "[PDF page 1]",
      "1. A 66-year-old man with COPD develops acute dyspnea. Arterial blood gas shows:",
      "| Parameter | Value | Reference |",
      "| --- | --- | --- |",
      "| pH | <7.35 (7.28) | 7.35–7.45 |",
      "| PaCO2 | 64 mmHg ↑ | 35–45 mmHg |",
      "[PDF page 2]",
      "| Parameter | Value | Reference |",
      "| --- | --- | --- |",
      "| HCO3- | 29 mEq/L | 22–26 mEq/L |",
      "| Ca2+ | 9.1 mg/dL | 8.5–10.2 mg/dL |",
      "| Base excess | -3.5 | -2 to +2 |",
      "Which acid-base disorder is present?",
      "A. Acute-on-chronic respiratory acidosis",
      "B. Metabolic alkalosis",
      "C. Pure metabolic acidosis",
      "D. Respiratory alkalosis",
      "Correct answer: A",
    ].join("\n");

    // Verify cleanExtractedText itself never deletes standalone clinical lines!
    const cleaned = cleanExtractedText("Ca2+\nHCO3-\n<7.35\n>45\n↑\n↓\n-3.5");
    for (const tok of ["Ca2+", "HCO3-", "<7.35", ">45", "↑", "↓", "-3.5"]) {
      assert.ok(cleaned.includes(tok), `cleanExtractedText must preserve clinical symbol/value "${tok}"`);
    }

    const v2 = parseDocumentV2(tableChunk);
    assert.equal(v2.questions.length, 1);
    const stem = v2.questions[0].stem;
    assert.match(stem, /pH \| <7\.35/);
    assert.match(stem, /PaCO2 \| 64 mmHg ↑/);
    assert.match(stem, /HCO3- \| 29 mEq\/L/);
    assert.match(stem, /Ca2\+ \| 9\.1 mg\/dL/);
    assert.match(stem, /Base excess \| -3\.5/);
    assert.equal((stem.match(/\| Parameter \| Value \| Reference \|/g) ?? []).length, 1, "Repeated table header row deduplicated across page break");
  });

  it("records a missing middle page as a partial draft and blocks graded save; accounts for exact duplicate captures as aliases", () => {
    const res = reconstructQuestionsV2([
      {
        page: 1,
        text: "1. A 45-year-old woman presents with joint stiffness. Which test is most specific?\nA. ANA\nB. Anti-CCP",
      },
      // Page 2 (C, D, E) is missing! Page 3 is an exact duplicate capture of Page 1:
      {
        page: 3,
        text: "1. A 45-year-old woman presents with joint stiffness. Which test is most specific?\nA. ANA\nB. Anti-CCP",
        duplicateOfPage: 1,
      },
    ]);
    assert.equal(res.questions.length, 1);
    assert.deepEqual(res.questions[0].choices.map((c) => c.id), ["A", "B"]);
    const evalRes = evaluateDraft(toDraft(res.questions[0]));
    assert.equal(evalRes.eligibleForSave, false, "Incomplete capture without key/remaining options must be blocked from graded save");
    assert.ok(res.regions.some((r) => r.page === 3 && r.disposition === "repeated"), "Duplicate capture must be accounted for as repeated alias");
  });

  it("aligns shuffled options by text before transferring a key (never transfers letter blindly across different option orders)", () => {
    // Unanswered capture: A = Beta-blocker, B = ACE inhibitor, C = Calcium channel blocker, D = Diuretic
    // Answered review capture (SHUFFLED!): A = Calcium channel blocker (✓), B = Diuretic, C = Beta-blocker, D = ACE inhibitor
    const raw = [
      "[PDF page 1]",
      "Question Id: 88412",
      "A 55-year-old woman has Prinzmetal vasospastic angina. Which drug class is first-line?",
      "A. Beta-blocker",
      "B. ACE inhibitor",
      "C. Calcium channel blocker",
      "D. Loop diuretic",
      "[PDF page 2]",
      "Question Id: 88412",
      "✓ A. Calcium channel blocker",
      "B. Loop diuretic",
      "C. Beta-blocker",
      "D. ACE inhibitor",
    ].join("\n");

    const leg = parseDocument(raw);
    assert.equal(leg.questions.length, 1);
    assert.equal(leg.questions[0].choices[2].text, "Calcium channel blocker");
    assert.equal(leg.questions[0].correct, "C", "Shuffled ✓ A (Calcium channel blocker) must align to C in canonical order!");

    // Also test sameQuestion.mergePair directly with shuffled option order
    const merged = mergePair(
      {
        externalId: "88412",
        sourcePage: 1,
        stem: "A 55-year-old woman has vasospastic angina.",
        leadIn: "Which drug class is first-line?",
        choices: [
          { id: "A", text: "Beta-blocker" },
          { id: "B", text: "ACE inhibitor" },
          { id: "C", text: "Calcium channel blocker" },
          { id: "D", text: "Loop diuretic" },
        ],
        warnings: [],
      },
      {
        externalId: "88412",
        sourcePage: 2,
        stem: "A 55-year-old woman has vasospastic angina.",
        leadIn: "Which drug class is first-line?",
        choices: [
          { id: "A", text: "Calcium channel blocker" },
          { id: "B", text: "Loop diuretic" },
          { id: "C", text: "Beta-blocker" },
          { id: "D", text: "ACE inhibitor" },
        ],
        correct: "A",
        keySource: "visual-check",
        warnings: [],
      },
    );
    assert.equal(merged.correct, "C", "mergePair must align shuffled key by option text!");
  });

  it("scopes compact answer keys strictly to key rows (never scrapes '1. A 45-year-old...' or 'Stage 2 B' from prose)", () => {
    const prose = [
      "Explanation:",
      "1. A 45-year-old man with Stage 2 B Hodgkin lymphoma receives ABVD.",
      "2. C peptide levels differentiate endogenous from exogenous insulin.",
      "Grade 3 A splenic lacerations are managed conservatively.",
    ].join("\n");
    assert.deepEqual(parseScopedAnswerKey(prose), {}, "Prose sentences must produce ZERO compact keys");

    const realKey = "Answer Key\n1. D\n2. A\n3: C  4: B\n5-E";
    assert.deepEqual(parseScopedAnswerKey(realKey), { 1: "D", 2: "A", 3: "C", 4: "B", 5: "E" });
  });
});
