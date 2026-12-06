import { test } from "node:test";
import assert from "node:assert/strict";
import { applySpacingFixes, cleanExtractedText, isJunkLine, prepareExtractedText, segmentGlued, buildVocabulary } from "../src/lib/import/cleanText";
import { parseDocument } from "../src/lib/import/parseText";

// What the user's printed UWorld PDF produced (Xberg markdown output, toolbar icons, no spaces, watermark).
const USER_SAMPLE = `**r n**

—

#### P<sup>' Mark</sup>

# **\\<**<sup>**l**</sup>

**\\>**

L J

## © i

**=***

##### CEA<sup>)</sup>

i<sup>§</sup>\\!

Question W: 21503

(Choice C) **Glycogenstoragediseasescausedefectivemetabolismof glycogenintheliverand/or muscles. Thepresentationcanincludehypoglycemia, lacticacidosis, hepatomegaly, growthretardation,**

**and/ormusclefatigue/cramping. CardiomegalycanoccurwithPompedisease, butcornealcloudingis not a feature.**

(Choice E) **Niemann-Pickdiseaseresultsfroma deficiencyof sphingomyelinase**

**, whichleadsto the accumulationof sphingomyelinwithinphagocytes. Thisdiseaseischaracterizedbyhepatosplenomegaly andprogressiveneurologicdeterioration, buteye findingsincludea cherry-redspotonthemacula,**<sub>**not**</sub> **cornealclouding.**

Educational objective:

**Hurlersyndromeis a mucopolysaccharidosiscausedby a deficiencyofalpha-L-iduronidase , which hydrolyzesdermatanandheparansulfate.**

References

****<sup>**Early**</sup>**diseaseprogressionof Hurlersyndrome.**

**i**

#### O

**TUTOR**

**https://t.**<sup>**me**</sup>**/USMLEWorldStep1**

**Suspend EndBlock**`;

test("strips extractor formatting, icon junk, watermark and app buttons", () => {
  const c = cleanExtractedText(USER_SAMPLE);
  assert.doesNotMatch(c, /\*\*|<sup>|<sub>|^#+ /m);
  for (const junk of ["r n", "L J", "© i", "=*", "CEA)", "t.me", "Suspend", "Mark"]) assert.ok(!c.includes(junk), `still contains ${junk}`);
  assert.match(c, /^Question Id: 21503$/m);
  assert.match(c, /sphingomyelinase, whichleadsto/);
});

test("junk-line rules keep real short content", () => {
  for (const keep of ["pH", "IV", "K+", "A", "41.5%", "A.Ca", "E. Tay-Sachs"]) assert.equal(isJunkLine(keep), false, keep);
  for (const drop of ["r n", "<", "L J", "© i", "O", "i", "Suspend EndBlock", "https://t.me/USMLEWorldStep1"]) assert.equal(isJunkLine(drop), true, drop);
});

test("glued words are split only when every piece is a known word", () => {
  const vocab = buildVocabulary("glycogen storage diseases cause defective metabolism of the liver and muscles hurler syndrome");
  assert.equal(segmentGlued("Glycogenstoragediseasescausedefectivemetabolismof", vocab), "Glycogen storage diseases cause defective metabolism of");
  assert.equal(segmentGlued("Hurlersyndromeis", vocab), "Hurler syndrome is");
  assert.equal(segmentGlued("Zxqwvbnmlkjhgfdsa", vocab), null);
});

test("whole document: vocabulary from the rest of the PDF fixes most glued runs", () => {
  const otherPages = `Glycogen storage diseases cause defective metabolism of glycogen in the liver and muscles.
The presentation can include hypoglycemia and lactic acidosis. Hurler syndrome is a mucopolysaccharidosis caused by a deficiency of alpha-L-iduronidase.
Cardiomegaly can occur with Pompe disease, but corneal clouding is not a feature. Niemann-Pick disease results from a deficiency of sphingomyelinase.`;
  const { text, unresolved } = prepareExtractedText(`${otherPages}\n\n${USER_SAMPLE}`);
  assert.match(text, /\(Choice C\) Glycogen storage diseases cause defective metabolism of glycogen in the liver and\/or muscles\./);
  assert.match(text, /Hurler syndrome is a mucopolysaccharidosis caused by a deficiency of alpha-L-iduronidase/);
  assert.ok(unresolved.length < 12, `unresolved: ${unresolved.join(" | ")}`);
});

test("AI spacing fixes are only applied when the letters are unchanged", () => {
  const t = "Thisdiseaseischaracterizedby hepatosplenomegaly";
  assert.equal(applySpacingFixes(t, { Thisdiseaseischaracterizedby: "This disease is characterized by" }), "This disease is characterized by hepatosplenomegaly");
  assert.equal(applySpacingFixes(t, { Thisdiseaseischaracterizedby: "This illness is characterized by" }), t);
});

test("parser handles a cleaned printed-UWorld page", () => {
  const raw = `**r n**\n#### P<sup>' Mark</sup>\nQuestion W: 21503\nA 2-year-old boy has coarse facial features and corneal clouding. Which of the following enzymes is most likely deficient?\n**A.** Alpha-L-iduronidase\n**B.** Glucocerebrosidase\n**C.** Hexosaminidase A\n**D.** Iduronate sulfatase\n**E.** Sphingomyelinase\n**Suspend EndBlock**`;
  const { questions } = parseDocument(raw, "");
  assert.equal(questions.length, 1);
  assert.equal(questions[0].externalId, "21503");
  assert.equal(questions[0].choices.length, 5);
  assert.doesNotMatch(questions[0].stem, /Mark|r n|\*\*/);
});
