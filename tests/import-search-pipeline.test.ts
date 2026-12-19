import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDocument } from "../src/lib/import/parseText";
import { buildImported, toDraft } from "../src/lib/import/build";
import { filterExtractedPdfImages, type ExtractedPdfImage } from "../src/lib/pdf/pdfProcessor";
import {
  collectTopTags,
  collectTopTopics,
  normalizeQuestionTags,
  questionMatchesQuery,
  questionTopicLabel,
} from "../src/lib/util/questionSearch";
import { buildDirectPlans } from "../src/lib/ai/pipeline";
import type { ExtractedFact, Question } from "../src/lib/types";

test("parseDocument parses UWorld/AMBOSS Q&A PDF text with page markers, peer %, checkmarks, system/topic, and objectives", () => {
  const raw = `
[PDF page 1]
UWorld Medical
Question 1
QID: 14829
A 58-year-old man comes to the emergency department due to crushing substernal chest pain radiating to the left jaw for 2 hours. ECG shows ST-segment elevation in leads II, III, and aVF.
Which of the following arteries is most likely occluded?
A. Left anterior descending artery (14%)
✓ B. Right coronary artery (71%)
C. Left circumflex artery (9%)
D. First obtuse marginal artery (4%)
E. Left main coronary artery (2%)

[PDF page 2]
Explanation
Inferior wall myocardial infarction is most commonly caused by occlusion of the right coronary artery in right-dominant hearts.
System: Cardiovascular
Topic: Acute coronary syndrome
Educational Objective: Occlusion of the right coronary artery most commonly causes inferior wall MI with ST elevations in leads II, III, and aVF.

[PDF page 3]
Question 2
QID: 19002
A 24-year-old woman presents with malar rash, joint pain, and proteinuria.
Which of the following antibodies is most specific for this patient's condition?
A. Antinuclear antibody (21%)
B. Anti-histone antibody (11%)
C. Anti-Smith antibody (Correct) (62%)
D. Anti-centromere antibody (6%)

Explanation
Anti-Smith and anti-dsDNA antibodies are highly specific for systemic lupus erythematosus.
System: Immunology
Topic: Systemic lupus erythematosus
Learning Objective: Anti-Sm antibodies have the highest specificity for SLE.
`;

  const { questions } = parseDocument(raw);
  assert.equal(questions.length, 2);

  const q1 = questions[0];
  assert.equal(q1.number, 1);
  assert.equal(q1.externalId, "14829");
  assert.equal(q1.correct, "B");
  assert.equal(q1.sourcePage, 1);
  assert.equal(q1.endPage, 2);
  assert.equal(q1.systemHint, "Cardiovascular");
  assert.equal(q1.topicHint, "Acute coronary syndrome");
  assert.ok(q1.educationalObjective?.includes("right coronary artery"));
  assert.equal(q1.choices.find((c) => c.id === "B")?.text, "Right coronary artery");
  assert.ok(!q1.choices.some((c) => c.text.includes("71%")));

  const q2 = questions[1];
  assert.equal(q2.number, 2);
  assert.equal(q2.externalId, "19002");
  assert.equal(q2.correct, "C");
  assert.equal(q2.sourcePage, 3);
  assert.equal(q2.systemHint, "Immunology");
  assert.equal(q2.topicHint, "Systemic lupus erythematosus");
  assert.equal(q2.choices.find((c) => c.id === "C")?.text, "Anti-Smith antibody");

  // Build imported questions with figures saved to Media Reservoir
  const d1 = toDraft(q1);
  d1.figures.push({
    id: "f_ecg",
    sourceIndex: -1,
    dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    width: 600,
    height: 360,
    pdfPage: 1,
    caption: "Electrocardiogram tracing",
  });
  const d2 = toDraft(q2);

  const built = buildImported(
    [d1, d2],
    {
      source: "uworld",
      form: "Cardio + Rheum",
      exam: "step1",
      sourceRef: { docId: "pdf_uw", docName: "UWorld_Export.pdf", pdfPage: 1 },
      pageOffset: 10,
      saveFiguresToReservoir: true,
    },
    "blk_uw",
  );

  assert.equal(built.questions.length, 2);
  assert.equal(built.assets.length, 0); // routed to Media Reservoir instead
  assert.equal(built.mediaItems.length, 1);
  assert.equal(built.questions[0].system, "Cardiovascular");
  assert.equal(built.questions[0].sourceFact.ref?.pdfPage, 1);
  assert.equal(built.questions[0].sourceFact.ref?.printedPage, 11);
  assert.equal(built.questions[1].sourceFact.ref?.pdfPage, 3);
  assert.equal(built.questions[1].sourceFact.ref?.printedPage, 13);
  assert.equal(built.questions[0].images?.[0].mediaId, built.mediaItems[0].id);
  assert.equal(built.mediaItems[0].pdfDocId, "pdf_uw");
  assert.equal(built.mediaItems[0].pdfPage, 1);
  assert.ok(built.questions[0].tags?.includes("uworld"));
});

test("filterExtractedPdfImages drops tiny icons, thin banners, and repeating watermarks while preserving clinical figures", () => {
  const imgs: ExtractedPdfImage[] = [
    // Tiny icon (too small)
    { page: 1, dataUrl: "data:image/png;base64,tiny", width: 48, height: 48, signature: "icon_1" },
    // Thin footer banner (aspect > 6)
    { page: 1, dataUrl: "data:image/png;base64,banner", width: 900, height: 80, signature: "banner_1" },
    // Repeating logo watermark across 3 of 4 pages (>= 40%)
    { page: 1, dataUrl: "data:image/png;base64,logo", width: 200, height: 140, signature: "uw_logo" },
    { page: 2, dataUrl: "data:image/png;base64,logo", width: 200, height: 140, signature: "uw_logo" },
    { page: 3, dataUrl: "data:image/png;base64,logo", width: 200, height: 140, signature: "uw_logo" },
    // Genuine unique ECG and histology figures
    { page: 1, dataUrl: "data:image/png;base64,ecg", width: 640, height: 320, signature: "ecg_p1" },
    { page: 4, dataUrl: "data:image/png;base64,histo", width: 500, height: 420, signature: "histo_p4" },
  ];

  const kept = filterExtractedPdfImages(imgs, 4);
  assert.equal(kept.length, 2);
  assert.deepEqual(
    kept.map((k) => k.signature),
    ["ecg_p1", "histo_p4"],
  );
});

test("questionSearch supports multi-token queries, #tags, system:, topic:, has:image, has:graph, and tag/topic aggregation", () => {
  const makeQ = (overrides: Partial<Question>): Question => ({
    id: "q1",
    blockId: "b1",
    createdAt: 1,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system: "Cardiovascular",
    yieldTag: "Pathophys",
    stem: "A 62-year-old man has exertional dyspnea and a harsh crescendo-decrescendo systolic murmur.",
    leadIn: "Which of the following pressure-volume loops matches this patient?",
    choices: [
      { id: "A", text: "Aortic stenosis" },
      { id: "B", text: "Mitral regurgitation" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: "Increased afterload increases LV systolic pressure.",
      comparisonTable: "",
      choiceBreakdown: [],
      educationalObjective: "Aortic stenosis causes concentric LV hypertrophy.",
      faFactTag: "Aortic stenosis hemodynamics",
    },
    sourceFact: { title: "Aortic Stenosis", fact: "Systolic ejection murmur" },
    qualityFlags: [],
    tags: ["high-yield", "murmurs"],
    images: [{ id: "im1", graphSpec: { kind: "pv_loop", loops: [{ label: "AS", preset: "increased_afterload" }] } }],
    ...overrides,
  });

  const qCardio = makeQ({ id: "q_cardio" });
  const qRenal = makeQ({
    id: "q_renal",
    system: "Renal",
    stem: "A 10-year-old boy develops periorbital edema after pharyngitis.",
    leadIn: "What is seen on electron microscopy?",
    explanation: {
      walkthrough: "Subepithelial humps in PSGN.",
      comparisonTable: "",
      choiceBreakdown: [],
      educationalObjective: "PSGN causes subepithelial immune complex humps.",
      faFactTag: "Poststreptococcal glomerulonephritis",
    },
    sourceFact: { title: "PSGN", fact: "Nephritic syndrome" },
    tags: ["nephritic", "high-yield"],
    images: undefined,
  });

  assert.deepEqual(normalizeQuestionTags("#High Yield, murmurs; high-yield, a"), ["high-yield", "murmurs"]);
  assert.equal(questionTopicLabel(qCardio), "Aortic stenosis hemodynamics");
  assert.equal(questionMatchesQuery(qCardio, "#high-yield has:graph system:cardio"), true);
  assert.equal(questionMatchesQuery(qCardio, "has:image topic:aortic"), true);
  assert.equal(questionMatchesQuery(qCardio, "#nephritic"), false);
  assert.equal(questionMatchesQuery(qRenal, "has:image"), false);
  assert.equal(questionMatchesQuery(qRenal, '"subepithelial humps" system:renal'), true);

  const tags = collectTopTags([qCardio, qRenal]);
  assert.equal(tags[0].tag, "high-yield");
  assert.equal(tags[0].count, 2);

  const topics = collectTopTopics([qCardio, qRenal]);
  assert.equal(topics.length, 2);
});

test("buildDirectPlans produces fast 1-pass blueprints covering all requested slots", () => {
  const facts: ExtractedFact[] = [
    {
      id: "f1",
      title: "Loop Diuretics",
      fact: "Inhibit NKCC2 in the thick ascending limb of Henle",
      kind: "big_concept",
      system: "Renal",
      yieldTag: "Pharm",
      selected: true,
      starred: false,
    },
    {
      id: "f2",
      title: "Class IA Antiarrhythmics",
      fact: "Block open Na+ channels and prolong action potential duration",
      kind: "niche_pearl",
      system: "Cardiovascular",
      yieldTag: "Pharm",
      selected: true,
      starred: false,
    },
  ];
  const slots = [
    { slot: 1, factId: facts[0].id, style: "uworld" as const, format: "vignette" as const, granularity: "big_concept" as const, exam: "step1" as const },
    { slot: 2, factId: facts[1].id, style: "free120" as const, format: "arrow" as const, granularity: "niche_pearl" as const, exam: "step1" as const },
  ];
  const plans = buildDirectPlans(slots, facts);
  assert.equal(plans.length, 2);
  assert.equal(plans[0].factId, "f1");
  assert.equal(plans[0].style, "uworld");
  assert.equal(plans[0].format, "vignette");
  assert.equal(plans[0].distractors.length, 0);
  assert.equal(plans[1].factId, "f2");
  assert.equal(plans[1].format, "arrow");
});

test("parseDocument & buildImported convert AMBOSS-style 7-option exports (toolbar chrome, circled/split badges, × icons) into clean NBME/UWorld format", () => {
  const splitLineAmboss = `
A 66-year-old man with hypertension develops acute substernal chest pain and collapses. Autopsy demonstrates a fresh occlusive thrombus overlying a disrupted coronary atheroma. Which of the following enzymatic processes directly destabilizes the fibrous cap?
KEY INFO  LABS  ATTENDING TIP  ANSWER STATISTICS  FOLDER  FEEDBACK
A
Venous stasis
×
B
Type I collagen synthesis
×
C
Endothelial nitric oxide release
×
D
Smooth muscle proliferation
×
E
Matrix metalloproteinase secretion  58%  (Correct)
×
F
Platelet-derived growth factor release
×
G
Foam cell apoptosis inhibition
×
`;

  const res1 = parseDocument(splitLineAmboss);
  assert.equal(res1.questions.length, 1);
  const q1 = res1.questions[0];
  assert.equal(q1.choices.length, 7);
  assert.deepEqual(
    q1.choices.map((c) => c.id),
    ["A", "B", "C", "D", "E", "F", "G"],
  );
  assert.equal(q1.correct, "E");
  assert.equal(q1.choices[4].text, "Matrix metalloproteinase secretion");
  assert.ok(!q1.leadIn.includes("KEY INFO"));
  assert.ok(!q1.leadIn.includes("ANSWER STATISTICS"));
  assert.ok(!q1.choices.some((c) => c.text.includes("×") || c.text.includes("58%")));

  const circledAmboss = `
A 42-year-old woman presents with progressive fatigue and hyperpigmentation of palmar creases. Which of the following laboratory abnormalities is most likely present?
KEY INFO
LABS
ATTENDING TIP
ANSWER STATISTICS
FOLDER
FEEDBACK
Ⓐ Hypernatremia ×
Ⓑ Hypokalemia ×
Ⓒ Hyponatremia and hyperkalemia ✓ ×
Ⓓ Metabolic alkalosis ×
Ⓔ Elevated serum cortisol ×
Ⓕ Suppressed ACTH ×
Ⓖ Elevated aldosterone ×
`;

  const res2 = parseDocument(circledAmboss);
  assert.equal(res2.questions.length, 1);
  const q2 = res2.questions[0];
  assert.equal(q2.choices.length, 7);
  assert.equal(q2.correct, "C");
  assert.equal(q2.choices[2].text, "Hyponatremia and hyperkalemia");
  assert.ok(!q2.stem.includes("ATTENDING TIP"));

  const built = buildImported(
    [toDraft(q1), toDraft(q2)],
    { source: "amboss", form: "Cardio + Endo", exam: "step1" },
    "blk_amboss",
  );
  assert.equal(built.questions.length, 2);
  assert.equal(built.questions[0].style, "uworld");
  assert.equal(built.questions[0].choices.length, 7);
  assert.equal(built.questions[1].choices.length, 7);
});

