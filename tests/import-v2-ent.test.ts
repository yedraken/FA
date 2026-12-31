import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseDocument } from "../src/lib/import/parseText";
import { evaluateDraft, toDraft } from "../src/lib/import/build";
import { hasAnswerChoices, placementAtEnd, placementFor, type LocalOcrPage, type OcrLine } from "../src/lib/import/localOcr";
import { analyzeVisualMarksFromPixels } from "../src/lib/import/visualMarks";
import { thumbsNearlyIdentical, type FrameThumb } from "../src/lib/import/figures";
import { reconstructQuestionsV2, type ReconstructPageInput } from "../src/lib/import/v2/reconstruct";

// Helper: draw synthetic RGBA screenshot with scaled geometry, green checks, red X, filled/hollow radios, and strike-throughs
function makeScreen(W: number, H: number) {
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || xi >= W || yi < 0 || yi >= H) return;
    const i = (yi * W + xi) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  };
  const drawCheck = (cx: number, cy: number, size: number) => {
    // Diagonal V checkmark in vivid green
    for (let t = 0; t <= size * 0.45; t += 0.5) {
      for (let w = -1; w <= 1; w++) setPx(cx - size * 0.35 + t, cy + t + w, 24, 155, 58);
    }
    for (let t = 0; t <= size * 0.85; t += 0.5) {
      for (let w = -1; w <= 1; w++) setPx(cx + size * 0.1 + t * 0.7, cy + size * 0.45 - t + w, 24, 155, 58);
    }
  };
  const drawRedX = (cx: number, cy: number, size: number) => {
    for (let t = -size * 0.4; t <= size * 0.4; t += 0.5) {
      for (let w = -1; w <= 1; w++) {
        setPx(cx + t, cy + t + w, 210, 35, 35);
        setPx(cx + t, cy - t + w, 210, 35, 35);
      }
    }
  };
  const drawFilledRadio = (cx: number, cy: number, r: number) => {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) setPx(cx + dx, cy + dy, 35, 75, 165);
      }
    }
  };
  const drawStrike = (x0: number, x1: number, y: number) => {
    for (let x = x0; x <= x1; x++) setPx(x, y, 80, 80, 80);
  };
  return { rgba, drawCheck, drawRedX, drawFilledRadio, drawStrike };
}

describe("Import Bank V2 — ENT 219-page / 35-question / 188-option / 64-exhibit structural & visual mark torture suite", () => {
  it("reconstructs a synthetic 219-page ENT benchmark: 35 distinct IDs, 188 options, 35 verified keys, 64 exhibits, reverse numbering, restarted blocks, and 0 leaked teaching images", () => {
    const pages: ReconstructPageInput[] = [];
    let p = 1;
    let totalExpectedChoices = 0;
    let totalExpectedExhibits = 0;
    const expectedKeys = new Map<string, string>();
    const expectedOptionCounts = new Map<string, number>();

    const pushUworldHeader = (item: number, total: number, qid: string) =>
      `Item ${item} of ${total}\nQuestion Id: ${qid}\nMark Previous Next Full Screen Lab Values Calculator`;

    // Helper to build a multi-page question matching ENT structural characteristics
    const addQuestion = (spec: {
      item: number;
      total: number;
      qid: string;
      optionCount: number;
      correctIdx: number;
      exhibits: number;
      hasStemImage?: boolean;
      stemCaption?: string;
      letterOnly?: boolean;
      mangleCheckedRowOnReview?: boolean;
      overlapStemPages?: boolean;
      overlapExplanationAcrossExhibit?: boolean;
      selectedWrongIdx?: number;
      extraPages?: number;
    }) => {
      const letters = "ABCDEF".slice(0, spec.optionCount).split("");
      const correctLetter = letters[spec.correctIdx];
      expectedKeys.set(spec.qid, correctLetter);
      expectedOptionCounts.set(spec.qid, spec.optionCount);
      totalExpectedChoices += spec.optionCount;
      totalExpectedExhibits += spec.exhibits;

      const optLinesClean = letters.map((l) => (spec.letterOnly ? `${l}.` : `${l}. Clinical option ${spec.qid}-${l}`));
      const stemTop = `A 48-year-old patient (case ${spec.qid}) presents with progressive ear pain, hearing loss, and cranial nerve findings over 3 months.`;
      const stemBot = `Physical examination and imaging confirm a localized lesion in case ${spec.qid}. Which of the following is the most likely diagnosis?`;

      // Optional overlapping stem + CT/audiogram pages (like ENT ID 20020 pp26-27 & ID 1633 p114)
      if (spec.overlapStemPages) {
        pages.push({
          page: p++,
          text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\n${stemTop}`,
          figures: spec.hasStemImage
            ? [{ imageIndex: p - 2, bbox: [0.1, 0.25, 0.65, 0.72], caption: spec.stemCaption ?? "CT scan", placement: "stem", placementSure: true }]
            : undefined,
        });
        pages.push({
          page: p++,
          text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\n${stemTop}\n${stemBot}`,
        });
      }

      // Clean unanswered options page (e.g. ENT p1 or p28)
      const stemOnOpts = spec.overlapStemPages ? stemBot : `${stemTop}\n${stemBot}`;
      pages.push({
        page: p++,
        text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\n${stemOnOpts}\n${optLinesClean.join("\n")}`,
        figures:
          !spec.overlapStemPages && spec.hasStemImage
            ? [{ imageIndex: p - 2, bbox: [0.1, 0.2, 0.6, 0.55], caption: spec.stemCaption ?? "Audiogram", placement: "stem", placementSure: true }]
            : undefined,
      });

      // Answered review page (e.g. ENT p2, p29, p116, p140)
      // Simulate the EXACT ENT p29 bug where OCR drops or mangles the checked option letter, while visual mark detector captures the green check!
      const reviewOptLines = letters
        .map((l, idx) => {
          if (idx === spec.correctIdx && spec.mangleCheckedRowOnReview) {
            return `@@GARBLED_TICK_ROW@@ ${spec.letterOnly ? "" : `Clinical option ${spec.qid}-${l}`}`.trim();
          }
          const prefix = idx === spec.correctIdx ? "✓ " : idx === spec.selectedWrongIdx ? "● " : "";
          return spec.letterOnly ? `${prefix}${l}.` : `${prefix}${l}. Clinical option ${spec.qid}-${l} (${idx === spec.correctIdx ? 62 : 9}%)`;
        });
      pages.push({
        page: p++,
        text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\n${stemBot}\n${reviewOptLines.join("\n")}\n${spec.selectedWrongIdx != null ? "Incorrect" : "Correct"}\n62% Answered correctly\n01 min Time Spent`,
        visualMarks: spec.mangleCheckedRowOnReview
          ? {
              template: "uworld",
              rows: letters.map((l, idx) => ({
                label: l,
                text: spec.letterOnly ? l : `Clinical option ${spec.qid}-${l}`,
                rawText: optLinesClean[idx],
                line: { t: optLinesClean[idx], x: 80, y: 300 + idx * 36, w: 300, h: 16 },
                bbox: [0.05, 0.35 + idx * 0.05, 0.5, 0.38 + idx * 0.05],
                gutterBox: [0.02, 0.35 + idx * 0.05, 0.06, 0.38 + idx * 0.05],
                hasGreenCheck: idx === spec.correctIdx,
                greenCheckScore: idx === spec.correctIdx ? 0.94 : 0,
                hasRedX: idx === spec.selectedWrongIdx,
                isSelectedRadio: idx === spec.selectedWrongIdx,
                isStruckThrough: false,
                labelCorruptedByMark: idx === spec.correctIdx,
              })),
              keyEvidence: [
                {
                  letter: correctLetter,
                  source: "visual-check",
                  verified: true,
                  page: p - 1,
                  optionText: spec.letterOnly ? correctLetter : `Clinical option ${spec.qid}-${correctLetter}`,
                  confidence: 0.94,
                  reason: "visual check recovered mangled row",
                },
              ],
              ambiguousMarks: [],
              missingInteriorLabels: [],
              clippedTop: false,
              clippedBottom: false,
              spuriousRejected: 0,
            }
          : undefined,
      });

      // Explanation page 1
      const expLine1 = `Explanation\nIn case ${spec.qid}, the characteristic clinical presentation points directly to choice ${correctLetter}.`;
      const expOverlap = `Careful evaluation of cranial nerve anatomy distinguishes this entity from competing diagnoses in case ${spec.qid}.`;
      const expTail = `(Choice ${letters[(spec.correctIdx + 1) % letters.length]}) Does not explain the full presentation.\nEducational objective:\nRecognize key ENT presentation for case ${spec.qid}.`;

      pages.push({
        page: p++,
        text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\n${expLine1}\n${expOverlap}`,
      });

      // Intervening exhibit screens (teaching figures — MUST NEVER leak into stem!)
      for (let e = 0; e < spec.exhibits; e++) {
        pages.push({
          page: p++,
          text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\nExhibit Display\nTeaching diagram ${spec.qid} view ${e + 1}`,
          isExhibitScreen: true,
          figures: [
            {
              imageIndex: p - 2,
              bbox: [0.12, 0.14, 0.88, 0.86],
              caption: `Teaching exhibit ${spec.qid}-${e + 1}`,
              placement: "explanation",
              placementSure: true,
            },
          ],
        });
      }

      // Explanation continuation page after exhibit(s) (testing overlap deduplication & objective retention!)
      if (spec.overlapExplanationAcrossExhibit || (spec.extraPages ?? 0) > 0) {
        pages.push({
          page: p++,
          text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\n${expOverlap}\n${expTail}`,
        });
      }
      // Additional explanation filler pages to hit exact 219-page budget
      for (let x = 0; x < Math.max(0, (spec.extraPages ?? 0) - 1); x++) {
        pages.push({
          page: p++,
          text: `${pushUworldHeader(spec.item, spec.total, spec.qid)}\nAdditional clinical review paragraph ${x + 1} for case ${spec.qid}.`,
        });
      }
    };

    // Build all 35 questions with exact ENT distributions:
    // Block 1 (Items 1..10 of 33), Block 1 reversed (Items 33..11 of 33), Block 2 (Item 1 of 1, ID 19130), Block 3 (Item 1 of 1, ID 21438)
    // Total options: 188 across 35 questions (13 questions with 6 options = 78, 22 questions with 5 options = 110 -> 188!)
    // Total exhibits: 64 across 35 questions!
    // Total pages: 219!
    // Specific anchor questions from the audit table:
    // Q1 (ID 20705): 5 opts, correct E, selected A, 1 exhibit, overlap exp across exhibit -> 5 pages (pp 1-5)
    addQuestion({ item: 1, total: 33, qid: "20705", optionCount: 5, correctIdx: 4, selectedWrongIdx: 0, exhibits: 1, overlapExplanationAcrossExhibit: true, mangleCheckedRowOnReview: true });
    // Q2..Q4: fill pp 6-25 (20 pages total: 3 questions of 7, 7, 6 pages; 6, 5, 5 opts; 2, 2, 1 exhibits)
    addQuestion({ item: 2, total: 33, qid: "20706", optionCount: 6, correctIdx: 2, exhibits: 2, overlapExplanationAcrossExhibit: true, extraPages: 2 });
    addQuestion({ item: 3, total: 33, qid: "20707", optionCount: 5, correctIdx: 1, exhibits: 2, overlapExplanationAcrossExhibit: true, extraPages: 2 });
    addQuestion({ item: 4, total: 33, qid: "20708", optionCount: 5, correctIdx: 3, exhibits: 1, overlapExplanationAcrossExhibit: true, extraPages: 2 });
    // Q5 (ID 20020): pp 26-38 (13 pages!): CT + overlapping stem pp26-27, p28 A-E, p29 mangled checked E, 7 exhibits, prose on pp31 & 35 -> 2 stem + 1 opts + 1 review + 1 exp1 + 7 exhibits + 1 exp2 = 13 pages!
    addQuestion({
      item: 5,
      total: 33,
      qid: "20020",
      optionCount: 5,
      correctIdx: 4,
      exhibits: 7,
      hasStemImage: true,
      stemCaption: "Temporal bone CT",
      overlapStemPages: true,
      mangleCheckedRowOnReview: true,
      overlapExplanationAcrossExhibit: true,
    });
    // Q6..Q10: items 6..10 of 33 (5 questions, 32 pages -> pp 39-70)
    const block1Rest = [
      { item: 6, qid: "20021", opts: 6, exh: 2, extra: 2 },
      { item: 7, qid: "20022", opts: 5, exh: 2, extra: 2 },
      { item: 8, qid: "20023", opts: 6, exh: 2, extra: 1 },
      { item: 9, qid: "20024", opts: 5, exh: 2, extra: 1 },
      { item: 10, qid: "20025", opts: 5, exh: 2, extra: 1 },
    ];
    for (const q of block1Rest) {
      addQuestion({ item: q.item, total: 33, qid: q.qid, optionCount: q.opts, correctIdx: 2, exhibits: q.exh, overlapExplanationAcrossExhibit: true, extraPages: q.extra, mangleCheckedRowOnReview: true });
    }
    assert.equal(p - 1, 70, "Block 1 (items 1-10) should end on page 70");

    // Reverse order: items 33 down to 11 of 33 (23 questions, pp 71-205 = 135 pages)
    // Include ID 1633 (audiogram + A-F + checked D + teaching image) and ID 19972 (letter-only diagram A-F + checked F)
    const revItems: number[] = [];
    for (let it = 33; it >= 11; it--) revItems.push(it);
    // Remaining 6-option count needed: 13 - 3 already used = 10; remaining exhibits needed: 64 - (1+2+2+1+7+10) = 41
    // Allocate 37 exhibits across the 23 reverse items, and 4 across the final two 1-of-1 blocks (2 + 2 = 4) -> total 64!
    // Allocate exact page counts across the 23 reverse items so total = 135 pages (pp 71-205) and 37 exhibits:
    // Each question uses base (4 + exh) pages + Math.max(0, extra - 1) filler pages!
    // Base sum for 23 questions + 37 exhibits = 23*4 + 37 = 129 pages -> exactly 6 filler pages to distribute!
    let sixOptsLeft = 10;
    let revExhibitsBudget = 37;
    let fillerLeft = 135 - (23 * 4 + 37); // 6 filler pages
    revItems.forEach((itemNum, idx) => {
      const remainingQs = revItems.length - idx;
      const is1633 = idx === 7; // around p113
      const is19972 = idx === 11; // around p137
      const optCount = is1633 || is19972 ? 6 : sixOptsLeft > 0 && remainingQs <= sixOptsLeft + 2 ? 6 : 5;
      if (optCount === 6) sixOptsLeft--;
      const exh = is1633 ? 1 : is19972 ? 2 : Math.min(2, Math.max(1, Math.round(revExhibitsBudget / remainingQs)));
      revExhibitsBudget -= exh;
      const addFiller = fillerLeft > 0 ? 1 : 0;
      fillerLeft -= addFiller;
      const extra = 1 + addFiller; // extra=1 => 0 filler pages (4+exh pages total); extra=2 => 1 filler page

      addQuestion({
        item: itemNum,
        total: 33,
        qid: is1633 ? "1633" : is19972 ? "19972" : `300${itemNum}`,
        optionCount: optCount,
        correctIdx: is1633 ? 3 : is19972 ? 5 : idx % optCount,
        exhibits: exh,
        hasStemImage: is1633 || is19972,
        stemCaption: is1633 ? "Pure-tone audiogram" : is19972 ? "Labeled ear anatomy diagram" : undefined,
        letterOnly: is19972,
        mangleCheckedRowOnReview: true,
        overlapExplanationAcrossExhibit: true,
        extraPages: extra,
      });
    });
    assert.equal(p - 1, 205, "Reverse block (items 33-11) should end on page 205");

    // Two restarted "Item 1 of 1" blocks: pp 206-211 (6 pages, ID 19130) & pp 212-219 (8 pages, ID 21438)
    addQuestion({ item: 1, total: 1, qid: "19130", optionCount: 5, correctIdx: 1, exhibits: 2, overlapExplanationAcrossExhibit: true, extraPages: 1, mangleCheckedRowOnReview: true });
    addQuestion({ item: 1, total: 1, qid: "21438", optionCount: 5, correctIdx: 3, exhibits: 2, overlapExplanationAcrossExhibit: true, extraPages: 3, mangleCheckedRowOnReview: true });

    assert.equal(pages.length, 219, "Benchmark must have exactly 219 pages");
    assert.equal(totalExpectedChoices, 188, "Benchmark must have exactly 188 choices");
    assert.equal(totalExpectedExhibits, 64, "Benchmark must have exactly 64 exhibits");

    const res = reconstructQuestionsV2(pages, { sourceKind: "pdf" });

    // ENT structural invariants
    assert.equal(res.questions.length, 35, "Must recover exactly 35 distinct questions");
    assert.equal(new Set(res.questions.map((q) => q.externalId)).size, 35, "All 35 externalIds must be distinct");
    assert.equal(res.manifest.accountedPages.length, 219, "All 219 pages must be accounted for");
    assert.equal(res.unassignedFigures.length, 0, "All 64 exhibits + stem images must be owned by their verified IDs");

    const totalRecoveredChoices = res.questions.reduce((s, q) => s + q.choices.length, 0);
    assert.equal(totalRecoveredChoices, 188, "Must recover all 188 answer options");

    let totalTrackedExhibits = 0;
    for (const q of res.questions) {
      assert.equal(q.choices.length, expectedOptionCounts.get(q.externalId!), `Option count mismatch for ${q.externalId}`);
      assert.equal(q.correct, expectedKeys.get(q.externalId!), `Key mismatch for ${q.externalId}`);
      assert.ok(
        q.keySource === "visual-check" || q.keySource === "printed-mark",
        `Key should be verified via visual-check or printed-mark for ${q.externalId} (got ${q.keySource})`,
      );
      // Simulate post-crop figures (cropping runs in browser canvas during finishParse)
      const draft = toDraft(q);
      draft.figures = draft.figures.map((f) => ({ ...f, dataUrl: f.dataUrl ?? "data:image/png;base64,iVBORw0KGgo=" }));
      assert.equal(evaluateDraft(draft).eligibleForSave, true, `Question ${q.externalId} should be save-eligible (got ${JSON.stringify(evaluateDraft(draft).blockingIssues)})`);
      totalTrackedExhibits += q.exhibitPages?.length ?? 0;
      // Zero teaching exhibits leaked into stem!
      for (const f of q.figures ?? []) {
        if (f.caption?.startsWith("Teaching exhibit")) {
          assert.equal(f.placement, "explanation", `Teaching exhibit leaked into stem on ${q.externalId}!`);
        }
      }
    }
    assert.equal(totalTrackedExhibits, 64, "All 64 exhibit pages must be tracked");

    // Verify specific ENT anchor behaviors:
    const q20705 = res.questions.find((q) => q.externalId === "20705")!;
    assert.equal(q20705.correct, "E");
    assert.equal(q20705.keySource, "visual-check");
    assert.equal(q20705.choices[3].text, "Clinical option 20705-D", "Option D must NOT swallow mangled tick row E!");
    assert.equal(q20705.choices[4].text, "Clinical option 20705-E");
    assert.equal((q20705.explanation?.match(/Careful evaluation of cranial nerve anatomy/g) ?? []).length, 1, "Overlapping explanation line across p4 exhibit removed once");
    assert.match(q20705.educationalObjective ?? "", /20705/);

    const q20020 = res.questions.find((q) => q.externalId === "20020")!;
    assert.equal(q20020.choices.length, 5);
    assert.equal(q20020.choices[3].text, "Clinical option 20020-D", "Option D on ID 20020 must stay clean across p28-p29!");
    assert.equal(q20020.choices[4].text, "Clinical option 20020-E");
    assert.equal(q20020.correct, "E");
    assert.equal(q20020.keySource, "visual-check");
    assert.equal((q20020.stem.match(/progressive ear pain/g) ?? []).length, 1, "Overlapping stem across pp26-27 deduplicated");
    assert.equal(q20020.exhibitPages?.length, 7);
    assert.ok(q20020.figures?.some((f) => f.caption === "Temporal bone CT" && f.placement === "stem"));

    const q1633 = res.questions.find((q) => q.externalId === "1633")!;
    assert.deepEqual(q1633.choices.map((c) => c.id), ["A", "B", "C", "D", "E", "F"]);
    assert.equal(q1633.correct, "D");
    assert.ok(q1633.figures?.some((f) => f.caption === "Pure-tone audiogram" && f.placement === "stem"));

    const q19972 = res.questions.find((q) => q.externalId === "19972")!;
    assert.deepEqual(q19972.choices, ["A", "B", "C", "D", "E", "F"].map((l) => ({ id: l, text: l })), "Letter-only options preserved without inventing names");
    assert.equal(q19972.correct, "F");

    // Verify all three Item 1 questions (20705, 19130, 21438) stayed separate!
    const itemOnes = res.questions.filter((q) => q.number === 1).map((q) => q.externalId);
    assert.deepEqual(itemOnes, ["20705", "19130", "21438"]);
  });

  it("baseline parseDocument ALSO fixes ENT p28–p29 option loss (never drops E when answered page only reads A–D)", () => {
    const raw = [
      "[PDF page 28]",
      "Item 5 of 33",
      "Question Id: 20020",
      "A 52-year-old man has unilateral sensorineural hearing loss. Which of the following is the most likely diagnosis?",
      "A. Acoustic neuroma",
      "B. Cholesteatoma",
      "C. Meniere disease",
      "D. Otosclerosis",
      "E. Vestibular neuritis",
      "[PDF page 29]",
      "Item 5 of 33",
      "Question Id: 20020",
      "Which of the following is the most likely diagnosis?",
      "A. Acoustic neuroma (12%)",
      "B. Cholesteatoma (8%)",
      "C. Meniere disease (15%)",
      "D. Otosclerosis (9%)",
      "@@TICK_GARBAGE@@ Vestibular neuritis (56%)",
      "Explanation",
      "(Choice A) Acoustic neuroma causes progressive hearing loss.",
      "(Choice B) Cholesteatoma causes conductive hearing loss.",
      "(Choice C) Meniere disease presents with episodic vertigo.",
      "(Choice D) Otosclerosis causes conductive hearing loss.",
    ].join("\n");
    const { questions } = parseDocument(raw);
    assert.equal(questions.length, 1);
    assert.deepEqual(questions[0].choices.map((c) => c.id), ["A", "B", "C", "D", "E"], "Clean option E from p28 MUST survive p29 OCR corruption!");
    assert.equal(questions[0].choices[4].text, "Vestibular neuritis");
    assert.equal(questions[0].correct, "E");
  });

  it("visualMarks detects green check across multiple scales, excludes selected radio / red X / strikeout, recovers OCR-mangled row E, and rejects spurious outlier circles", () => {
    for (const scale of [0.75, 1.0, 1.4]) {
      const W = Math.round(900 * scale);
      const H = Math.round(700 * scale);
      const { rgba, drawCheck, drawRedX, drawFilledRadio, drawStrike } = makeScreen(W, H);
      const mh = Math.round(16 * scale);
      const pitch = Math.round(44 * scale);
      const xText = Math.round(140 * scale);
      const y0 = Math.round(220 * scale);

      // Draw: A = selected radio (wrong pick!), B = red X, C = struck through, D = hollow, E = green check (but OCR mangled E!)
      drawFilledRadio(xText - Math.round(16 * scale), y0 + mh / 2, Math.round(6 * scale));
      drawRedX(xText - Math.round(24 * scale), y0 + pitch + mh / 2, Math.round(14 * scale));
      drawStrike(xText, xText + Math.round(240 * scale), y0 + 2 * pitch + mh / 2);
      drawCheck(xText - Math.round(24 * scale), y0 + 4 * pitch + mh / 2, Math.round(16 * scale));

      const ocrLines: OcrLine[] = [
        { t: "Item 1 of 33", x: 30 * scale, y: 12 * scale, w: 120 * scale, h: mh },
        { t: "Question Id: 20020", x: 180 * scale, y: 12 * scale, w: 160 * scale, h: mh },
        { t: "0 A. First option", x: xText, y: y0, w: 220 * scale, h: mh },
        { t: "O B. Second option", x: xText, y: y0 + pitch, w: 220 * scale, h: mh },
        { t: "C. Third option", x: xText, y: y0 + 2 * pitch, w: 220 * scale, h: mh },
        { t: "D. Fourth option", x: xText, y: y0 + 3 * pitch, w: 220 * scale, h: mh },
        // OCR mangled the letter E due to the green check overlapping it:
        { t: "%* Fifth option", x: xText, y: y0 + 4 * pitch, w: 220 * scale, h: mh },
        // Spurious outlier row far down the screen (like ENT p122)
        { t: "J. Spurious footer circle", x: xText, y: y0 + 10 * pitch, w: 220 * scale, h: mh },
      ];
      const page: LocalOcrPage = { width: W, height: H, lines: ocrLines };
      const analysis = analyzeVisualMarksFromPixels(rgba, W, H, page, { pageNumber: 29 });

      assert.equal(analysis.template, "uworld");
      assert.deepEqual(analysis.rows.map((r) => r.label), ["A", "B", "C", "D", "E"], `scale ${scale}: recovered E and rejected spurious J`);
      assert.equal(analysis.rows[0].isSelectedRadio, true, `scale ${scale}: detected selected radio on A`);
      assert.equal(analysis.rows[0].hasGreenCheck, false, `scale ${scale}: selected radio is NOT a green check`);
      assert.equal(analysis.rows[1].hasRedX, true, `scale ${scale}: detected red X on B`);
      assert.equal(analysis.rows[2].isStruckThrough, true, `scale ${scale}: detected strike-through on C`);
      assert.equal(analysis.rows[4].hasGreenCheck, true, `scale ${scale}: recovered green check on obscured row E`);
      assert.equal(analysis.rows[4].labelCorruptedByMark, true);
      assert.equal(analysis.keyEvidence.length, 1);
      assert.equal(analysis.keyEvidence[0].letter, "E");
      assert.equal(analysis.keyEvidence[0].verified, true);
    }
  });

  it("visualMarks flags multiple green checks as ambiguous (never auto-accepts a guess) and handles 1–2 visible option rows", () => {
    const W = 800;
    const H = 600;
    const { rgba, drawCheck } = makeScreen(W, H);
    drawCheck(100, 208, 16);
    drawCheck(100, 258, 16);
    const page: LocalOcrPage = {
      width: W,
      height: H,
      lines: [
        { t: "D. Fourth choice (18%)", x: 130, y: 200, w: 220, h: 16 },
        { t: "E. Fifth choice (72%)", x: 130, y: 250, w: 220, h: 16 },
      ],
    };
    assert.equal(hasAnswerChoices(page), true, "2 aligned visible rows (D–E) must be detected as answer choices");
    const res = analyzeVisualMarksFromPixels(rgba, W, H, page, { pageNumber: 12 });
    assert.equal(res.keyEvidence.length, 0, "Multiple green checks must NOT emit a verified key");
    assert.equal(res.ambiguousMarks.length, 1);

    // Single visible marked option row (AMBOSS expanded card)
    const singlePage: LocalOcrPage = {
      width: 800,
      height: 600,
      lines: [{ t: "✓ A. Mismatch repair defect (64%)", x: 120, y: 180, w: 300, h: 16 }],
    };
    assert.equal(hasAnswerChoices(singlePage), true, "Single visible marked row must be detected");
  });

  it("placementFor resets explanation mode when a new question header + vignette begins (preventing Q2 CT/audiogram from leaking into explanation)", () => {
    const q1Exp: LocalOcrPage = {
      width: 1000,
      height: 800,
      lines: [{ t: "Explanation", x: 50, y: 100, w: 120, h: 16 }, { t: "Some rationale...", x: 50, y: 140, w: 400, h: 16 }],
    };
    const carried = placementAtEnd(q1Exp, "stem");
    assert.equal(carried, "explanation");

    const q2StemWithCt: LocalOcrPage = {
      width: 1000,
      height: 800,
      lines: [
        { t: "Item 5 of 33", x: 40, y: 15, w: 100, h: 16 },
        { t: "Question Id: 20020", x: 160, y: 15, w: 150, h: 16 },
        { t: "A 52-year-old man comes to the clinic with progressive hearing loss.", x: 60, y: 100, w: 600, h: 16 },
      ],
    };
    assert.equal(placementFor(q2StemWithCt, 350, carried), "stem", "CT scan on new question's stem page must stay in stem");
  });

  it("thumbsNearlyIdentical distinguishes an answered screen with a small green checkmark from an identical duplicate capture", () => {
    const w = 160;
    const h = 77;
    const baseData = new Uint8Array(w * h).fill(245);
    const baseChroma = new Uint8Array(w * h * 2).fill(128);
    const a: FrameThumb = { srcW: 1649, srcH: 798, w, h, data: baseData, chroma: baseChroma, indicatorPixels: { green: 0, red: 0 } };
    const identicalCopy: FrameThumb = { srcW: 1649, srcH: 798, w, h, data: new Uint8Array(baseData), chroma: new Uint8Array(baseChroma), indicatorPixels: { green: 0, red: 0 } };
    assert.equal(thumbsNearlyIdentical(a, identicalCopy), true);

    // Add a tiny 4-pixel green checkmark on the answered screen (mean greyscale diff is only ~0.04, which broke the old < 1.0 check!)
    const answeredData = new Uint8Array(baseData);
    const answeredChroma = new Uint8Array(baseChroma);
    for (const pIdx of [4200, 4201, 4361, 4362]) {
      answeredData[pIdx] = 110;
      answeredChroma[pIdx * 2] = 240; // strong green chroma shift
    }
    const answered: FrameThumb = { srcW: 1649, srcH: 798, w, h, data: answeredData, chroma: answeredChroma, indicatorPixels: { green: 4, red: 0 } };
    assert.equal(thumbsNearlyIdentical(a, answered), false, "Answered screen with small green check MUST NOT be skipped as duplicate!");
  });
});
