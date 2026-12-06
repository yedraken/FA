import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { auditQuestion, looksLikeQuestionPage, pageSimilarity } from "../src/lib/import/validate";
import { cleanExtractedText, unflattenOcr } from "../src/lib/import/cleanText";
import type { ParsedQuestion } from "../src/lib/import/parseText";

const q = (over: Partial<ParsedQuestion>): ParsedQuestion => ({
  stem: "A 34-year-old woman comes to the physician because of fatigue for 3 months. Her pulse is 112/min.",
  leadIn: "Which of the following is the most likely diagnosis?",
  choices: ["Celiac disease", "Graves disease", "Hemochromatosis", "Iron deficiency", "B12 deficiency"].map((text, i) => ({ id: "ABCDE"[i], text })),
  warnings: [],
  ...over,
});

test("a normal question passes the sense check", () => {
  assert.deepEqual(auditQuestion(q({})), { ok: true, problems: [] });
});

test("broken parses fail the sense check", () => {
  assert.equal(auditQuestion(q({ choices: [{ id: "A", text: "x" }] })).ok, false);
  assert.equal(auditQuestion(q({ leadIn: "" })).ok, false);
  assert.equal(auditQuestion(q({ choices: [...q({}).choices.slice(0, 4), { id: "E", text: "Vitamin B12 deficiency ".repeat(15) }] })).ok, false);
  assert.equal(auditQuestion(q({ stem: "(Choice C) Glycogen storage diseases cause defective metabolism of glycogen in the liver." })).ok, false);
  const s = "The husband is infertile and the patient's son was recently diagnosed with Pompe disease.";
  assert.equal(auditQuestion(q({ stem: `${s} ${s}` })).ok, false);
  assert.equal(auditQuestion(q({ stem: "Glycogenstoragediseasescausedefectivemetabolism Thepresentationcanincludehypoglycemia lacticacidosishepatomegaly growth retardation and muscle fatigue cramping occur" })).ok, false);
});

test("collapsed OCR line: item header and question id back on their own lines, margin numbers gone", () => {
  const line = "ee 10 11 12 13 14 15 16 17 18 19 + 20 21 + 22 23 24 25 + 26 27 Item 2 of 40 a V Mark Question id: 1355 Next Fi Lab Valu Biochemists working for a national endocrinology institute";
  const out = unflattenOcr(line);
  assert.match(out, /^Item 2 of 40/m);
  assert.match(out, /^Question id: 1355$/m);
  assert.doesNotMatch(out, /\b1[0-9] 1[0-9] /);
  assert.equal(unflattenOcr("**Item1 of1**"), "**Item 1 of 1**");
  assert.match(unflattenOcr("(ChoiceC )Glycogen"), /^\(Choice C\)Glycogen/);
});

test("user's OCR attachment: no fake question is invented, and item 2's page is recognised", () => {
  const p = "/mnt/user-data/uploads/e4610912-attachment.txt";
  if (!fs.existsSync(p)) return;
  const c = cleanExtractedText(fs.readFileSync(p, "utf8"));
  assert.ok(looksLikeQuestionPage(c));
  assert.doesNotMatch(c, /t\.me|r n|L J|CEA\)/);
});

test("near-duplicate pages are detected", () => {
  const a = "Glycogen storage diseases cause defective metabolism of glycogen in the liver and muscles. The presentation can include hypoglycemia, lactic acidosis and hepatomegaly. Niemann-Pick disease results from a deficiency of sphingomyelinase.";
  assert.ok(pageSimilarity(a, a.replace("hepatomegaly", "hepatomegaly, growth retardation")) > 0.85);
  assert.ok(pageSimilarity(a, "Biochemists working for a national endocrinology institute are investigating glucose transport across adipose cell membranes in the presence of insulin and GLUT4.") < 0.2);
});

test("a text layer stamped onto every page is detected (spacing differences ignored)", async () => {
  const { staleTextPages } = await import("../src/lib/import/validate");
  const stamp = "(Choice C) Glycogen storage diseases cause defective metabolism of glycogen in the liver and/or muscles. ".repeat(6);
  const glued = stamp.replace(/ /g, "");
  const pages = [
    { page: 1, text: stamp },
    { page: 2, text: glued },
    { page: 3, text: stamp + " Block Time Remaining 00:02:05" },
    { page: 4, text: "A 27-year-old man comes to the office due to cough, chest discomfort, and dyspnea on exertion. ".repeat(5) },
  ];
  assert.deepEqual(staleTextPages(pages), [1, 2, 3]);
  assert.deepEqual(staleTextPages(pages.slice(0, 2)), []);
});

test("stamped text is still caught when one engine shuffles the line order", async () => {
  const { staleTextPages } = await import("../src/lib/import/validate");
  const lines = ["Item 1 of 1 Question Id 21503 Mark Previous Next Full Screen Tutorial", "(Choice C) Glycogen storage diseases cause defective metabolism of glycogen in the liver and/or muscles.", "(Choice E) Niemann-Pick disease results from a deficiency of sphingomyelinase, which leads to accumulation.", "Educational objective: Hurler syndrome is a mucopolysaccharidosis caused by a deficiency of alpha-L-iduronidase.", "Block Time Remaining 00:02:05 TUTOR Suspend End Block https://t.me/USMLEWorldStep1"];
  const a = lines.join("\\n");
  const b = [lines[4], lines[0], ...lines.slice(1, 4)].join("\\n").replace(/ /g, "");
  const c = [...lines.slice(1), lines[0]].join(" ");
  assert.deepEqual(staleTextPages([{ page: 1, text: a }, { page: 2, text: b }, { page: 3, text: c }, { page: 4, text: "A 5-year-old girl is brought to the clinic due to several months of fatigue and difficulty walking. ".repeat(4) }]), [1, 2, 3]);
});
