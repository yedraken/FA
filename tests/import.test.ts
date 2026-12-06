import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAnswerKey, parseDocument, parseQuestionsText } from "../src/lib/import/parseText";

const NBME = `National Board of Medical Examiners
Exam Section 1: Item 1 of 50
A 34-year-old woman comes to the physician because of fatigue for 3 months. She has had a
6-kg (13-lb) weight loss. Her pulse is 112/min.
Laboratory studies show:
Hemoglobin 10.2 g/dL
1. Serum ferritin 8 ng/mL
Which of the following is the most likely cause of these findings?
A) Celiac disease
B) Graves disease
C) Hereditary hemochromatosis
D) Iron deficiency due to
menorrhagia
E) Vitamin B12 deficiency
Exam Section 1: Item 2 of 50
A 6-year-old boy has periorbital edema.
Which of the following would most likely be seen on electron microscopy?
A. Effacement of podocyte foot processes
B. Mesangial deposits
C. Splitting of the basement membrane
D. Subendothelial deposits
E. Subepithelial humps
Page 1 of 25
Answer Key
1. D
2. A
3. B
4. C
5. E`;

test("NBME-style text: item markers, wrapped options, furniture and embedded key", () => {
  const { questions, keyCount } = parseDocument(NBME);
  assert.equal(keyCount, 5);
  assert.equal(questions.length, 2);
  const [q1, q2] = questions;
  assert.equal(q1.number, 1);
  assert.match(q1.stem, /6-kg \(13-lb\) weight loss/);
  assert.match(q1.stem, /1\. Serum ferritin/); // numbered line inside a stem is not a new question
  assert.equal(q1.leadIn, "Which of the following is the most likely cause of these findings?");
  assert.equal(q1.choices.length, 5);
  assert.equal(q1.choices[3].text, "Iron deficiency due to menorrhagia");
  assert.equal(q1.correct, "D");
  assert.equal(q2.correct, "A");
  assert.doesNotMatch(q2.stem + q2.leadIn, /National Board|Page 1/);
});

const UWORLD = `Question Id: 104523
A 58-year-old man has crushing chest pain. ECG shows ST elevations in leads II, III and aVF.
Which of the following is the most appropriate next step in management?
A. Aspirin and percutaneous coronary intervention
B. CT angiography of the chest
C. Exercise stress test
D. Thrombolytics after 24 hours
E. Troponin in 6 hours
Correct answer
A
Explanation:
This patient has an inferior ST-elevation myocardial infarction. Primary PCI within 90 minutes of first medical contact is the preferred reperfusion strategy.
Educational objective:
STEMI → aspirin + primary PCI.
Question Id: 104524
A 30-year-old woman has a painless neck mass.
What is the best initial test?
A. Fine-needle aspiration
B. Radioactive iodine uptake
C. TSH measurement
D. Thyroid ultrasound
The correct answer is C.`;

test("UWorld-style text: question ids, answers, explanations", () => {
  const qs = parseQuestionsText(UWORLD);
  assert.equal(qs.length, 2);
  assert.equal(qs[0].externalId, "104523");
  assert.equal(qs[0].correct, "A");
  assert.match(qs[0].explanation ?? "", /Primary PCI within 90 minutes/);
  assert.match(qs[0].explanation ?? "", /Educational objective/);
  assert.equal(qs[1].externalId, "104524");
  assert.equal(qs[1].correct, "C");
  assert.equal(qs[1].choices.length, 4);
  assert.deepEqual(qs[1].warnings, []);
});

test("numbered plain questions, inline options and separate key", () => {
  const raw = `1. A man has a cough. Which drug is best? A) Azithromycin B) Doxycycline C) Levofloxacin D) Amoxicillin E) Vancomycin
2. A woman has a rash.
Which virus is responsible?
A. HSV-1
B. Parvovirus B19
C. Rubella
D. Measles
E. Varicella`;
  const { questions } = parseDocument(raw, "1-B, 2-B");
  assert.equal(questions.length, 2);
  assert.equal(questions[0].choices.length, 5);
  assert.equal(questions[0].leadIn, "Which drug is best?");
  assert.equal(questions[0].correct, "B");
  assert.equal(questions[1].correct, "B");
});

test("answer key formats", () => {
  assert.deepEqual(parseAnswerKey("1:C 2:A, 3-E; 4) B\n5. J"), { 1: "C", 2: "A", 3: "E", 4: "B", 5: "J" });
  assert.deepEqual(parseAnswerKey("1 C 2 D 3 A"), { 1: "C", 2: "D", 3: "A" });
});

test("UWorld exam-screen PDF print: glued option letters, radio glyphs, toolbar rows", () => {
  const stem = `A 27-year-old man comes to the office due to cough, chest discomfort, and dyspnea on exertion.
Chest imaging reveals a large, anterior mediastinal mass. Subsequent blood work shows elevated levels of
β-hCG and alpha fetoprotein. Which of the following is the most likely diagnosis?`;
  const opts = ["Benign teratoma", "Bronchogenic cyst", "Hodgkin lymphoma", "Nonseminomatous germ cell tumor", "Seminoma", "Thymoma"];
  const variants = [
    `Item 1 of 1\nQuestion Id: 20877\nMark\nPrevious\nNext\nFull Screen\nTutorial\nLab Values\nNotes\nCalculator\nReverse Color\nText Zoom\nSettings\n${stem}\n${opts.map((o, i) => `${"ABCDEF"[i]}.${o}`).join("\n")}\nBlock Time Remaining: 00:00:02\nTUTOR`,
    `Item 1 of 1   Question Id: 20877   Mark   Previous   Next   Full Screen   Lab Values   Calculator\n${stem}\n${opts.map((o, i) => `◯ ${"ABCDEF"[i]}.${o}`).join("\n")}`,
    `Item 1 of 1\n${stem}\n\n${opts.map((o, i) => `- **${"ABCDEF"[i]}.** ${o}`).join("\n")}`,
    `Item 1 of 1\n${stem}\n${opts.map((o, i) => `${"ABCDEF"[i]}.${o}`).join(" ")}`,
  ];
  for (const raw of variants) {
    const { questions } = parseDocument(`[PDF page 1]\n${raw}`, "");
    assert.equal(questions.length, 1, raw.slice(0, 60));
    assert.deepEqual(questions[0].choices.map((c) => c.text), opts);
    assert.equal(questions[0].leadIn, "Which of the following is the most likely diagnosis?");
    assert.match(questions[0].stem, /^A 27-year-old man/);
    assert.equal(questions[0].number, 1);
  }
});

test("answered UWorld print over two pages: results bar, repeated header, explanation and inferred key", () => {
  const page = (n: number, body: string) => `[PDF page ${n}]\nItem 1 of 1\nQuestion Id: 20877\nMark\nPrevious\nNext\nFull Screen\nLab Values\nCalculator\nReverse Color\nText Zoom\nSettings\n${body}\nBlock Time Remaining: 00:02:00\nTUTOR`;
  const raw =
    page(1, `A 27-year-old man has an anterior mediastinal mass with elevated β-hCG and alpha fetoprotein. Which of the following is the most likely diagnosis?
A.Benign teratoma (8%)
B.Bronchogenic cyst (1%)
C.Hodgkin lymphoma (4%)
D.Nonseminomatous germ cell tumor (59%)
E.Seminoma (13%)
F.Thymoma (13%)
Correct
59%
Answered correctly
02 mins
Time Spent
02/15/2021
Last Updated
Explanation
This patient has a nonseminomatous germ cell tumor of the anterior mediastinum.`) +
    "\n" +
    page(2, `(Choice A) Benign teratomas do not raise AFP.
(Choice B) Bronchogenic cysts arise in the middle mediastinum.
(Choices C and F) Hodgkin lymphoma and thymoma do not produce β-hCG or AFP.
(Choice E) Seminomas never raise AFP.
Educational objective:
Nonseminomatous germ cell tumors secrete AFP and β-hCG.`);
  const { questions } = parseDocument(raw, "");
  assert.equal(questions.length, 1);
  const q = questions[0];
  assert.equal(q.choices[5].text, "Thymoma");
  assert.equal(q.correct, "D");
  assert.equal(q.keySource, "inferred-from-explanation");
  assert.match(q.explanation ?? "", /^This patient has/);
  assert.match(q.explanation ?? "", /\n\n\(Choice B\)/);
  assert.deepEqual([q.sourcePage, q.endPage, q.optionsPage, q.explanationPage, q.explanationEndPage], [1, 2, 1, 1, 2]);
});

test("UWorld print with margin line numbers and 3 pages per item (unanswered, answered, explanation)", () => {
  const margin = (lines: string[]) => lines.map((l, i) => `${i + 1} ${l}`).join("\n");
  const head = (n: number, id: string) => [`Item ${n} of 40`, `Question Id: ${id}`, "Mark", "Previous Next Full Screen Tutorial Lab Values Notes Calculator Reverse Color Text Zoom Settings"];
  const tail = ["Block Time Remaining: 00:00:03", "TUTOR", "Feedback Suspend End Block"];
  const opts = ["1/4", "1/240", "1/400", "1/800", "1/40,000", "1/160,000"];
  const stem = ["A healthy 31-year-old woman comes to the office as she and her husband desire a second child. The", "husband is infertile and the patient's son was recently diagnosed with Pompe disease."];
  const lead = "What is the probability of the patient having an affected child with the new sperm donor?";
  const pages = [
    margin([...head(1, "11635"), ...stem, lead, ...opts.map((o, i) => `${"ABCDEF"[i]}.${o}`), ...tail]),
    margin([...head(1, "11635"), stem[1], lead, ...opts.map((o, i) => `${"ABCDEF"[i]}.${o} (${10 + i}%)`), "Incorrect", "Correct answer", "C", "23%", "Answered correctly", "05 mins, 38 secs", "Time Spent", ...tail]),
    margin([...head(1, "11635"), "Hardy-Weinberg analysis", "To be affected by an autosomal recessive disorder, an offspring must inherit 2 copies.", ...tail]),
    margin([...head(2, "11720"), "A 4-year-old boy has proximal muscle weakness and calf pseudohypertrophy.", "Which of the following is the most likely mode of inheritance?", "A.Autosomal dominant", "B.Autosomal recessive", "C.Mitochondrial", "D.X-linked dominant", "E.X-linked recessive", ...tail]),
  ];
  const raw = "Apr 01, 2021 11:58 PM EDT\nCopyright © UWorld. All rights reserved.\n" + pages.map((p, i) => `[PDF page ${i + 1}]\n${p}`).join("\n");
  const { questions } = parseDocument(raw, "");
  assert.equal(questions.length, 2);
  const [q1, q2] = questions;
  assert.deepEqual([q1.number, q1.externalId, q1.correct], [1, "11635", "C"]);
  assert.deepEqual(q1.choices.map((c) => c.text), opts);
  assert.match(q1.stem, /^A healthy 31-year-old woman/);
  assert.equal((q1.stem.match(/husband is infertile/g) ?? []).length, 1, "repeated stem on the answered page is dropped");
  assert.doesNotMatch(q1.stem, /1\/240|Mark|Copyright|^\d+ /m);
  assert.equal(q1.leadIn, lead);
  assert.match(q1.explanation ?? "", /Hardy-Weinberg analysis\nTo be affected/);
  assert.doesNotMatch(q1.explanation ?? "", /mins|secs|Answered correctly/);
  assert.deepEqual([q1.sourcePage, q1.optionsPage, q1.endPage], [1, 2, 3]);
  assert.deepEqual([q2.number, q2.externalId, q2.choices.length], [2, "11720", 5]);
});

test("one UWorld item over several screenshots (question → answered → table → explanation) becomes one question", () => {
  const head = "Item 1 of 1\nQuestion Id: 20877\n";
  const stem = "A 27-year-old man comes to the office due to cough, chest discomfort, and dyspnea on exertion. Symptoms began approximately a month ago and were initially mild but have gradually worsened. Chest imaging reveals a large, anterior mediastinal mass. Subsequent blood work shows elevated levels of β-hCG and alpha fetoprotein. Which of the following is the most likely diagnosis?";
  const opts = ["Benign teratoma", "Bronchogenic cyst", "Hodgkin lymphoma", "Nonseminomatous germ cell tumor", "Seminoma", "Thymoma"];
  const pages = [
    head + stem + "\n" + opts.map((o, i) => `${"ABCDEF"[i]}. ${o}`).join("\n"),
    head + stem.slice(stem.indexOf("Symptoms")) + "\n" + opts.map((o, i) => `${i === 3 ? "✓ " : ""}${"ABCDEF"[i]}. ${o} (${[8, 1, 4, 59, 13, 13][i]}%)`).join("\n") + "\nCorrect\n59% Answered correctly\n02 mins Time Spent",
    head + "Masses that arise within the mediastinum are typically classified according to their compartment. This patient most likely has a GCT.\n- Seminomas may cause elevated β-hCG levels in a minority of cases, but AFP is almost always normal (Choice E).",
  ];
  const r = parseDocument(pages.map((t, i) => `[PDF page ${i + 1}]\n${t}`).join("\n"));
  assert.equal(r.questions.length, 1);
  const q = r.questions[0];
  assert.deepEqual(q.choices.map((c) => c.text), opts);
  assert.equal(q.correct, "D");
  assert.ok(!/Symptoms began approximately[\s\S]*Symptoms began approximately/.test(q.stem), "stem not repeated");
  assert.match(q.explanation ?? "", /^Masses that arise/);
});

test("same item number, different Question Id = different questions (blocks restart at Item 1)", () => {
  const q = (item: string, id: string, stem: string, opts: string[]) => `${item}\nQuestion Id: ${id}\n${stem} Which of the following is most likely?\n${opts.map((o, i) => `${"ABCDE"[i]}. ${o}`).join("\n")}`;
  const raw = [
    `[PDF page 1]\n${q("Item 1 of 1", "20877", "A 27-year-old man has an anterior mediastinal mass and raised AFP.", ["Teratoma", "Bronchogenic cyst", "Lymphoma", "Nonseminomatous GCT", "Seminoma"])}`,
    `[PDF page 2]\n${q("Item 1 of 40", "2042", "A mutation in a non-coding DNA sequence affects expression of a fetal enzyme.", ["Northern blot", "Western blot", "Southern blot", "Southwestern blot", "ELISA"])}`,
  ].join("\n");
  const r = parseDocument(raw);
  assert.deepEqual(r.questions.map((x) => x.externalId), ["20877", "2042"]);
});
