import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildContextLeakRepairPrompt,
  buildPdfFlashcardPrompt,
  buildQuestionFlashcardPrompt,
  buildTutorFlashcardPrompt,
  chunkPdfWithHeadingContext,
  detectContextLeaks,
  distillTutorSessionForFlashcards,
  examFocusForExam,
  findMatchingExistingCards,
  maskClozeFront,
  parseMedicalFlashcardResponse,
  revealClozeAnswer,
  validateMedicalCardDraft,
} from "../src/lib/flashcards/medicalPipeline";
import { buildAnkiTsv } from "../src/lib/export/anki";
import { quickDraftQuestionFlashcards } from "../src/lib/notes";
import { BACKUP_APP_ID, BACKUP_VERSION, mergeStudySnapshots, type StudySnapshot } from "../src/lib/sync/backup";
import { clusterVectorGraphicBoxes } from "../src/lib/pdf/pdfProcessor";
import { parseAiDiagramBoxes } from "../src/lib/media/pdfFigures";
import type { Flashcard, Question } from "../src/lib/types";

/** The PDF library page and the reader components it is built from (components/pdf/reader). */
function pdfReaderSource(root: string): string {
  const dir = path.join(root, "src/components/pdf/reader");
  return [path.join(root, "src/app/pdf/page.tsx"), ...fs.readdirSync(dir).map((f) => path.join(dir, f))].map((f) => fs.readFileSync(f, "utf8")).join("\n");
}

describe("Unified Medicine-Only Flashcard Pipeline", () => {
  it("masks and reveals Cloze cards cleanly including hints and multiple deletions", () => {
    const front = "Loop diuretics inhibit the {{c1::NKCC2::transporter}} in the {{c2::thick ascending limb}}.";
    assert.equal(maskClozeFront(front), "Loop diuretics inhibit the [transporter] in the [...].");
    const rev = revealClozeAnswer(front);
    assert.equal(rev.revealedMarkdown, "Loop diuretics inhibit the **NKCC2** in the **thick ascending limb**.");
    assert.deepEqual(rev.answers, ["NKCC2", "thick ascending limb"]);
  });

  it("detects context leaks and multi-item list prompts while approving crisp standalone clinical cards", () => {
    assert.ok(detectContextLeaks("What is the best next step for this patient?").includes("this patient"));
    assert.ok(detectContextLeaks("According to the passage above, which enzyme is deficient?").length >= 2);
    assert.ok(detectContextLeaks("Which of the following causes hyperkalemia?").includes("the following"));
    assert.ok(detectContextLeaks("As discussed in your note, why does K+ drop?").length >= 2);

    const listCheck = validateMedicalCardDraft({
      cardType: "qa",
      front: "List 4 causes of nephrotic syndrome in adults.",
      back: "FSGS, membranous, minimal change, diabetic",
    });
    assert.equal(listCheck.ok, false);
    assert.ok(listCheck.issues.some((i) => i.includes("multi-item list")));

    const goodQa = validateMedicalCardDraft({
      cardType: "qa",
      front: "22M with gross hematuria 2 days after URI, normal C3, no rash. Most likely diagnosis?",
      back: "IgA nephropathy",
    });
    assert.equal(goodQa.ok, true);

    const goodCloze = validateMedicalCardDraft({
      cardType: "cloze",
      front: "Methotrexate inhibits {{c1::dihydrofolate reductase}}, blocking thymidylate synthesis.",
      back: "",
    });
    assert.equal(goodCloze.ok, true);
  });

  it("chunks PDF text into 500-1000 token segments and prepends full heading path to EVERY chunk", () => {
    const para = "IgA nephropathy presents with synpharyngitic gross hematuria and mesangial IgA deposition on immunofluorescence. ".repeat(12);
    const bigText = Array.from({ length: 8 }, (_, i) => `Section ${i + 1}: ${para}`).join("\n\n");
    const chunks = chunkPdfWithHeadingContext(bigText, "Renal / Glomerular / IgA Nephropathy");

    assert.ok(chunks.length >= 3, `expected >= 3 chunks, got ${chunks.length}`);
    for (const ch of chunks) {
      assert.ok(ch.text.startsWith("[Heading Path: Renal / Glomerular / IgA Nephropathy]\n\n"));
      assert.ok(ch.approxTokens <= 1150, `chunk too large: ${ch.approxTokens} tokens`);
    }

    const prompt = buildPdfFlashcardPrompt({
      chunk: chunks[0],
      examFocus: "preclinical",
      guidelineRegion: "us",
    });
    assert.match(prompt, /Renal \/ Glomerular \/ IgA Nephropathy/);
    assert.match(prompt, /exam_focus="preclinical"/);
  });

  it("distills Tutor Mode conversations into structured anchor/misconceptions/insights without raw transcript dumps", () => {
    const distilled = distillTutorSessionForFlashcards({
      anchorTitle: "Renal / IgA Nephropathy vs PSGN",
      messages: [
        { role: "user", content: "I thought hematuria after a sore throat was always PSGN — why is this different?" },
        {
          role: "assistant",
          content:
            "Great catch!\n- Key timing discriminator: IgA nephropathy occurs 1–3 days after URI (synpharyngitic), whereas PSGN appears 2–3 weeks later.\n- Lab pearl: C3 is normal in IgA nephropathy unlike PSGN where complement is consumed.",
        },
        { role: "user", content: "Oh got it, thanks!" },
      ],
    });

    assert.equal(distilled.clinicalAnchor, "Renal / IgA Nephropathy vs PSGN");
    assert.equal(distilled.resolvedMisconceptions.length, 1);
    assert.ok(distilled.keyInsights.length >= 2);

    const prompt = buildTutorFlashcardPrompt({
      session: distilled,
      examFocus: "clinical",
      guidelineRegion: "uk",
    });
    assert.match(prompt, /clinical_anchor: Renal \/ IgA Nephropathy vs PSGN/);
    assert.match(prompt, /exam_focus="clinical"/);
    assert.match(prompt, /NICE\/BNF/);
    assert.doesNotMatch(prompt, /Oh got it, thanks!/);
  });

  it("matches existing cards and strictly validates enrich_existing vs create JSON schema outputs", () => {
    const existing: Flashcard[] = [
      {
        id: "fc_iga_1",
        front: "22M with hematuria 2 days after URI, normal C3. Diagnosis?",
        back: "IgA nephropathy",
        cardType: "qa",
        mechanismPearl: "Mesangial IgA immune complex deposition.",
        distractorContrast: "PSGN occurs 2–3 weeks post-infection with low C3.",
        cognitiveLevel: "diagnosis",
        tags: ["Renal"],
        system: "Renal",
        topic: "IgA Nephropathy",
        createdAt: 1000,
      },
    ];

    const matched = findMatchingExistingCards(existing, { topic: "IgA Nephropathy", system: "Renal" });
    assert.equal(matched.length, 1);
    assert.equal(matched[0].id, "fc_iga_1");

    const parsed = parseMedicalFlashcardResponse(
      {
        cards: [
          {
            action: "enrich_existing",
            target_card_id: "fc_iga_1",
            card_type: "qa",
            front: "22M with synpharyngitic hematuria and normal C3. Diagnosis?",
            back: "IgA nephropathy",
            mechanism_pearl: "Mesangial IgA deposition; shares pathophysiology with Henoch-Schönlein purpura.",
            distractor_contrast: "Unlike PSGN (2–3 weeks post-strep, low C3), IgA occurs 1–3 days into URI with normal C3.",
            cognitive_level: "differentiator",
            tags: ["Renal", "Immunology"],
          },
          {
            action: "enrich_existing",
            target_card_id: "hallucinated_id_999",
            card_type: "cloze",
            front: "IgA nephropathy shows {{c1::mesangial IgA}} deposition on immunofluorescence.",
            back: "",
            mechanism_pearl: "Galactose-deficient IgA1 triggers immune complex deposition in the mesangium.",
            distractor_contrast: "PSGN shows subepithelial humps and granular IgG/C3 rather than dominant mesangial IgA.",
            cognitive_level: "mechanism",
            tags: ["Renal", "Pathology"],
          },
        ],
      },
      { existingCardIds: new Set(["fc_iga_1"]) },
    );

    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].action, "enrich_existing");
    assert.equal(parsed[0].targetCardId, "fc_iga_1");
    assert.equal(parsed[1].action, "create", "hallucinated target_card_id must safely downgrade to create");
    assert.equal(parsed[1].targetCardId, null);
    assert.equal(parsed[1].cardType, "cloze");
    assert.equal(examFocusForExam("step1"), "preclinical");
    assert.equal(examFocusForExam("step2ck"), "clinical");
    assert.equal(examFocusForExam("msra_cps"), "clinical");

    const repairPrompt = buildContextLeakRepairPrompt(
      [{ card: parsed[0], issues: ["context leak: this patient"] }],
      "Renal / IgA Nephropathy",
    );
    assert.match(repairPrompt, /Renal \/ IgA Nephropathy/);
  });

  it("produces leak-free cards with look-alike contrast in deterministic $0 quickDraftQuestionFlashcards & syncs enriched cards", () => {
    const q: Question = {
      id: "q_iga",
      blockId: "blk1",
      createdAt: 1000,
      style: "uworld",
      format: "vignette",
      granularity: "big_concept",
      system: "Renal",
      yieldTag: "Pathophys",
      stem: "A 21-year-old man develops painless gross hematuria 2 days after an upper respiratory infection. Serum C3 is normal.",
      leadIn: "Which of the following is the most likely diagnosis in this patient?",
      choices: [
        { id: "A", text: "IgA nephropathy" },
        { id: "B", text: "Poststreptococcal glomerulonephritis" },
        { id: "C", text: "Minimal change disease" },
      ],
      correctChoiceId: "A",
      explanation: {
        walkthrough: "Mesangial IgA immune complex deposition causes synpharyngitic hematuria.",
        comparisonTable: "",
        educationalObjective: "IgA nephropathy presents with synpharyngitic hematuria 1-3 days after URI with normal C3.",
        choiceBreakdown: [
          { choiceId: "A", text: "Correct: synpharyngitic onset with normal C3." },
          { choiceId: "B", text: "Occurs 2-3 weeks after group A strep with low C3." },
        ],
        faFactTag: "IgA Nephropathy",
      },
      sourceFact: { title: "IgA Nephropathy", fact: "Synpharyngitic gross hematuria 1-3 days after URI with normal C3." },
      qualityFlags: [],
      exam: "step1",
    };

    const qPrompt = buildQuestionFlashcardPrompt({ q, missedChoiceId: "B", examFocus: "preclinical" });
    assert.match(qPrompt, /USER WRONG ANSWER.*Poststreptococcal/);

    const drafted = quickDraftQuestionFlashcards(q, "B");
    assert.ok(drafted.length >= 2 && drafted.length <= 3);
    for (const d of drafted) {
      assert.equal(detectContextLeaks(d.front).length, 0, `unexpected leak in "${d.front}"`);
      assert.ok(d.mechanismPearl && d.mechanismPearl.length > 5);
      assert.ok(d.distractorContrast && d.distractorContrast.includes("Poststreptococcal"));
    }

    // Verify enriched flashcard merges cleanly across devices
    const snapA: StudySnapshot = {
      app: BACKUP_APP_ID,
      version: BACKUP_VERSION,
      exportedAt: 5000,
      includesMedia: true,
      blocks: [],
      questions: [],
      sessions: [],
      sources: [],
      cards: [],
      reviewLogs: [],
      notes: [],
      flashcards: [
        {
          id: "fc1",
          front: "Original front",
          back: "IgA nephropathy",
          mechanismPearl: "Enriched mechanism pearl from Tutor Mode",
          distractorContrast: "Unlike PSGN, normal C3.",
          tags: ["Renal", "Immunology"],
          createdAt: 1000,
          updatedAt: 5000,
        },
      ],
      tutorThreads: [],
      assets: [],
      media: [],
      wardEncounters: [],
      ddxSchemas: [],
      clinicalChains: [],
      pdfManifest: [],
    };
    const snapB: StudySnapshot = {
      ...snapA,
      flashcards: [
        {
          id: "fc1",
          front: "Original front",
          back: "IgA nephropathy",
          tags: ["Nephrology"],
          createdAt: 1000,
          updatedAt: 2000,
        },
      ],
    };
    const merged = mergeStudySnapshots(snapB, snapA).merged;
    assert.equal(merged.flashcards[0].mechanismPearl, "Enriched mechanism pearl from Tutor Mode");
    assert.deepEqual([...(merged.flashcards[0].tags ?? [])].sort(), ["Immunology", "Nephrology", "Renal"]);
  });
});

describe("Vector Pathway & Cartoon Diagram Detection + AI Box Parser", () => {
  it("clusters scattered vector pathway primitives into diagram crops while ignoring backgrounds, divider rules, and existing raster images", () => {
    const raw = [
      // Full-page background rect (must be ignored)
      { x1: 0.0, y1: 0.0, x2: 1.0, y2: 1.0, ops: 1 },
      // Thin header divider line (must be ignored)
      { x1: 0.05, y1: 0.06, x2: 0.95, y2: 0.062, ops: 1 },
      // Cluster 1: Urea cycle pathway in upper-left (6 nearby vector shapes/arrows)
      { x1: 0.08, y1: 0.14, x2: 0.22, y2: 0.20, ops: 2 },
      { x1: 0.24, y1: 0.16, x2: 0.36, y2: 0.22, ops: 2 },
      { x1: 0.14, y1: 0.23, x2: 0.30, y2: 0.32, ops: 3 },
      { x1: 0.32, y1: 0.24, x2: 0.45, y2: 0.34, ops: 2 },
      // Cluster 2: Cartoon nephron diagram in lower-right
      { x1: 0.55, y1: 0.55, x2: 0.72, y2: 0.68, ops: 4 },
      { x1: 0.70, y1: 0.62, x2: 0.88, y2: 0.78, ops: 4 },
      // Cluster 3: Overlaps existing raster histology photo (must be deduplicated out!)
      { x1: 0.08, y1: 0.58, x2: 0.38, y2: 0.82, ops: 6 },
    ];

    const boxes = clusterVectorGraphicBoxes(raw, {
      existingBoxes: [[0.07, 0.57, 0.39, 0.83]],
    });

    assert.equal(boxes.length, 2, "should isolate Urea cycle + Nephron cartoon and drop background/rule/duplicate raster");
    assert.ok(boxes[0][1] < 0.2 && boxes[0][2] > 0.44);
    assert.ok(boxes[1][0] > 0.5 && boxes[1][3] > 0.78);
  });

  it("stress-tests clustering 500 vector ops in < 40ms", () => {
    const ops = Array.from({ length: 500 }, (_, i) => {
      const group = i % 3;
      const gx = 0.1 + group * 0.28;
      const gy = 0.15 + group * 0.22;
      return {
        x1: gx + ((i * 7) % 15) * 0.01,
        y1: gy + ((i * 11) % 12) * 0.01,
        x2: gx + ((i * 7) % 15) * 0.01 + 0.03,
        y2: gy + ((i * 11) % 12) * 0.01 + 0.025,
        ops: 2,
      };
    });
    const t0 = performance.now();
    const boxes = clusterVectorGraphicBoxes(ops);
    const ms = performance.now() - t0;
    assert.ok(boxes.length >= 1 && boxes.length <= 3);
    assert.ok(ms < 40, `Expected <40ms, took ${ms.toFixed(1)}ms`);
  });

  it("parses both 0..1 and 0..1000 AI Vision diagram boxes safely", () => {
    const parsed = parseAiDiagramBoxes({
      figures: [
        { title: "Urea Cycle", kind: "diagram", box: [0.1, 0.2, 0.8, 0.6] },
        { title: "Nephron Cartoon", kind: "diagram", box: [100, 620, 900, 920] },
        { title: "Tiny bullet", kind: "diagram", box: [0.01, 0.01, 0.03, 0.03] },
      ],
    });
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].title, "Urea Cycle");
    assert.ok(parsed[1].box[1] > 0.6 && parsed[1].box[3] < 0.95);
  });
});

describe("Crop Editor Bounded Mask, Expanded Sidebar Layout & Reference SVG Guards", () => {
  const root = path.resolve(import.meta.dirname, "..");

  it("eliminates bleeding 9999px box-shadows from CropEditor and OriginalPages", () => {
    const crop = fs.readFileSync(path.join(root, "src/components/import/CropEditor.tsx"), "utf8");
    const orig = fs.readFileSync(path.join(root, "src/components/import/OriginalPages.tsx"), "utf8");
    assert.doesNotMatch(crop, /9999px/);
    assert.doesNotMatch(orig, /9999px/);
    assert.match(crop, /overflow-hidden/);
    assert.match(orig, /overflow-hidden/);
  });

  it("uses bounded flex layout without hardcoded top-[52px] for Expanded PDF Reader sidebar", () => {
    const pdfPage = pdfReaderSource(root);
    assert.doesNotMatch(pdfPage, /top-\[52px\]/);
    assert.match(pdfPage, /relative flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row/);
    assert.match(pdfPage, /h-full min-h-0 w-\[min\(320px,88vw\)\]/);
  });

  it("supports reference PDF diagram grounding in CustomSvgCreator and customSvgAi", () => {
    const creator = fs.readFileSync(path.join(root, "src/components/media/CustomSvgCreator.tsx"), "utf8");
    const ai = fs.readFileSync(path.join(root, "src/lib/media/customSvgAi.ts"), "utf8");
    assert.match(creator, /Reference PDF diagram:/);
    assert.match(ai, /referenceImage/);
  });

  it("prevents Media PDF Crop grid from overflowing Crop details outside its card", () => {
    const mediaPage = fs.readFileSync(path.join(root, "src/app/media/page.tsx"), "utf8");
    const crop = fs.readFileSync(path.join(root, "src/components/import/CropEditor.tsx"), "utf8");
    assert.match(mediaPage, /lg:grid-cols-\[minmax\(0,1\.35fr\)_minmax\(300px,1fr\)\]/);
    assert.doesNotMatch(mediaPage, /lg:grid-cols-\[1\.35fr_1fr\]/);
    assert.match(crop, /w-full min-w-0 select-none/);
  });

  it("exposes advanced medical flashcard filters, exam focus, editing, and Anki export in Review", () => {
    const reviewPage = fs.readFileSync(path.join(root, "src/app/review/page.tsx"), "utf8");
    assert.match(reviewPage, /aria-label="Cognitive level filter"/);
    assert.match(reviewPage, /aria-label="Card format filter"/);
    assert.match(reviewPage, /aria-label="Filter by source type"/);
    assert.match(reviewPage, /aria-label="Exam focus for batch extraction"/);
    assert.match(reviewPage, /EditFlashcardModal/);
    assert.match(reviewPage, /Extract medical flashcards from missed questions/);

    const clozeCard: Flashcard = {
      id: "fc_ank_1",
      front: "PFK-1 is allosterically activated by {{c1::fructose-2,6-bisphosphate}} in the fed state.",
      back: "",
      cardType: "cloze",
      mechanismPearl: "Insulin increases PFK-2 activity, raising F-2,6-BP and driving glycolysis.",
      distractorContrast: "Unlike F-2,6-BP (activates PFK-1), ATP and citrate allosterically inhibit PFK-1.",
      cognitiveLevel: "mechanism",
      sourceType: "pdf",
      tags: ["Biochemistry", "Glycolysis"],
      system: "Biochemistry",
      createdAt: 1000,
    };
    const tsv = buildAnkiTsv([], { deck: "Step 1 QBank::Key Facts", includeDiscriminatorCards: true }, [clozeCard]);
    assert.match(tsv, /PFK-1 is allosterically activated by \[\.\.\.\] in the fed state\./);
    assert.match(tsv, /<b>fructose-2,6-bisphosphate<\/b>/);
    assert.match(tsv, /<b>Mechanism Pearl:<\/b>/);
    assert.match(tsv, /<b>Look-Alike Contrast:<\/b>/);
    assert.match(tsv, /type::cloze/);
    assert.match(tsv, /level::mechanism/);
    assert.match(tsv, /source::pdf/);
  });
});
