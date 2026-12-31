import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mergeFragmentsDetailed, type ScreenshotFragment } from "../src/lib/import/fragments";
import { dedupeSimilarFiguresDetailed } from "../src/lib/import/figures";
import { evaluateDraft, toDraft } from "../src/lib/import/build";
import { sanitizeFix } from "../src/lib/import/fixQuestion";
import { dedupeQuestions, assembleWithLinePointers } from "../src/lib/import/linePointers";
import { parseWithPointerRepair } from "../src/lib/import/twoPassVision";
import { validateJoinResponse } from "../src/lib/import/v2/targetedRepair";
import { buildImportManifest, diffImportManifests } from "../src/lib/import/v2/manifest";
import { reconstructQuestionsV2 } from "../src/lib/import/v2/reconstruct";
import { parseDocument } from "../src/lib/import/parseText";
import { makeSections } from "../src/lib/examSections";
import { saveImportedDrafts, type ImportSaveDeps } from "../src/lib/jobs/importRunner";
import { saveAiSettings, loadAiSettings } from "../src/lib/ai/client";
import type { Block, Question } from "../src/lib/types";

describe("Import Bank V2 — AMBOSS, media ownership, AI repair mocks & release safety torture suite", () => {
  it("AMBOSS: green check on B wins over D (71% popularity), blood gas overlay matches by background options, obscured E requests review, partial DNA/Lynch captures stay incomplete, and unlinked tRNA/replication diagrams stay in tray", () => {
    const lynchHash = "ff00ff00aa55aa55";
    const abgChoices = [
      { id: "A", text: "Metabolic acidosis with respiratory compensation", peerPercent: 12 },
      { id: "B", text: "Primary respiratory alkalosis", peerPercent: 8 },
      { id: "C", text: "Mixed respiratory and metabolic acidosis", peerPercent: 15 },
      { id: "D", text: "Chronic respiratory acidosis", peerPercent: 9 },
      { id: "E", text: "Metabolic alkalosis (behind overlay)", correct: true, obscured: true, peerPercent: 56 },
    ];

    const frags: ScreenshotFragment[] = [
      // 1. AMBOSS first example: green check on B wins even though D has 71% popularity!
      {
        imageIndex: 0,
        number: 1,
        stem: "A 29-year-old man presents with acute monoarthritis of the knee and urethral discharge.",
        leadIn: "Which of the following is the most likely causal organism?",
        tip: "Septic arthritis in sexually active young adults: think Neisseria gonorrhoeae.",
        choices: [
          { id: "A", text: "Staphylococcus aureus", peerPercent: 14 },
          { id: "B", text: "Neisseria gonorrhoeae", correct: true, peerPercent: 11 },
          { id: "C", text: "Pseudomonas aeruginosa", peerPercent: 4 },
          { id: "D", text: "Chlamydia trachomatis", peerPercent: 71 },
        ],
        optionsListEnded: true,
      },
      // 2. AMBOSS blood gas table + overlay with partially visible background options + obscured E
      {
        imageIndex: 1,
        number: 2,
        stem: "A 61-year-old woman has protracted vomiting.\n| Parameter | Value |\n| --- | --- |\n| pH | 7.52 |\n| PaCO2 | 48 mmHg |\n| HCO3- | 38 mEq/L |",
        leadIn: "Which acid-base disturbance is present?",
        choices: abgChoices.slice(0, 4),
      },
      {
        imageIndex: 2,
        // Overlay modal screenshot: no header number, matches Q2 via backgroundOptionTexts, reveals obscured checked E
        choices: [abgChoices[4]],
        backgroundOptionTexts: ["Metabolic acidosis with respiratory compensation", "Chronic respiratory acidosis"],
        figures: [{ imageIndex: 2, bbox: [0.1, 0.1, 0.9, 0.9], caption: "Acid-base nomogram overlay", placement: "explanation" }],
      },
      // 3. AMBOSS DNA repair partial capture: only A–C visible with expanded C (D–E cut off — MUST NOT fabricate D–E!)
      {
        imageIndex: 3,
        number: 3,
        stem: "A 10-year-old boy has extreme photosensitivity and multiple skin cancers.",
        leadIn: "Which DNA repair pathway is defective?",
        choices: [
          { id: "A", text: "Base excision repair" },
          { id: "B", text: "Mismatch repair" },
          { id: "C", text: "Nucleotide excision repair", correct: true, explanation: "Xeroderma pigmentosum is caused by defective nucleotide excision repair of pyrimidine dimers." },
        ],
      },
      // 4. AMBOSS Lynch syndrome partial capture: ONLY A visible with expanded A + Lynch thumbnail
      {
        imageIndex: 4,
        number: 4,
        stem: "A 42-year-old man has right-sided colon cancer and a strong family history of endometrial cancer.",
        leadIn: "Which mechanism underlies this hereditary syndrome?",
        choices: [{ id: "A", text: "Defective DNA mismatch repair", correct: true, explanation: "Lynch syndrome (HNPCC) involves mutations in MLH1, MSH2, MSH6, or PMS2." }],
        figures: [{ imageIndex: 4, bbox: [0.2, 0.6, 0.3, 0.72], caption: "Lynch pedigree thumbnail", placement: "explanation", thumbnailHash: lynchHash }],
      },
      // 5–12. Eight enlarged figure overlays: 1 matches Lynch via thumbnailHash; 7 are UNLINKED tRNA/replication diagrams!
      {
        imageIndex: 5,
        choices: [],
        figures: [{ imageIndex: 5, bbox: [0.05, 0.05, 0.95, 0.95], caption: "Enlarged pedigree chart", placement: "explanation", thumbnailHash: lynchHash }],
      },
      { imageIndex: 6, choices: [], figures: [{ imageIndex: 6, bbox: [0, 0, 1, 1], caption: "tRNA cloverleaf structure", placement: "explanation" }] },
      { imageIndex: 7, choices: [], figures: [{ imageIndex: 7, bbox: [0, 0, 1, 1], caption: "tRNA anticodon loop", placement: "explanation" }] },
      { imageIndex: 8, choices: [], figures: [{ imageIndex: 8, bbox: [0, 0, 1, 1], caption: "Okazaki fragment synthesis", placement: "explanation" }] },
      { imageIndex: 9, choices: [], figures: [{ imageIndex: 9, bbox: [0, 0, 1, 1], caption: "Leading vs lagging strand helicase", placement: "explanation" }] },
      { imageIndex: 10, choices: [], figures: [{ imageIndex: 10, bbox: [0, 0, 1, 1], caption: "Ribosomal 40S/60S initiation", placement: "explanation" }] },
      { imageIndex: 11, choices: [], figures: [{ imageIndex: 11, bbox: [0, 0, 1, 1], caption: "Spliceosome lariat formation", placement: "explanation" }] },
      { imageIndex: 12, choices: [], figures: [{ imageIndex: 12, bbox: [0, 0, 1, 1], caption: "Poly-A tail addition", placement: "explanation" }] },
    ];

    const { questions, unassignedFigures } = mergeFragmentsDetailed(frags);
    // Exactly 4 questions — ZERO fake questions invented from the 8 enlarged diagrams!
    assert.equal(questions.length, 4);

    // Q1: green check on B wins over D (71% popularity), Attending tip stored separately from stem
    const q1 = questions.find((q) => q.number === 1)!;
    assert.equal(q1.correct, "B");
    assert.equal(q1.attendingTip, "Septic arthritis in sexually active young adults: think Neisseria gonorrhoeae.");
    assert.doesNotMatch(q1.stem, /Attending tip/i);
    assert.equal(evaluateDraft(toDraft(q1)).eligibleForSave, true);

    // Q2: blood gas table cells/units/signs preserved; overlay matched via background options; obscured E triggers review!
    const q2 = questions.find((q) => q.number === 2)!;
    assert.match(q2.stem, /\| HCO3- \| 38 mEq\/L \|/);
    assert.equal(q2.choices.length, 5);
    assert.equal(q2.correct, "E");
    assert.equal(q2.partial, true, "Obscured option E behind overlay must request review");
    assert.equal(evaluateDraft(toDraft(q2)).eligibleForSave, false);

    // Q3 (DNA repair A–C with expanded C) & Q4 (Lynch A-only with expanded A): retained with explanations & keys, flagged partial, NO fabricated choices!
    const q3 = questions.find((q) => q.number === 3)!;
    assert.deepEqual(q3.choices.map((c) => c.id), ["A", "B", "C"]);
    assert.equal(q3.correct, "C");
    assert.match(q3.explanation ?? "", /Xeroderma pigmentosum/);
    assert.equal(q3.partial, true);
    assert.equal(evaluateDraft(toDraft(q3)).eligibleForSave, false);

    const q4 = questions.find((q) => q.number === 4)!;
    assert.deepEqual(q4.choices.map((c) => c.id), ["A"]);
    assert.equal(q4.correct, "A");
    assert.match(q4.explanation ?? "", /MLH1/);
    assert.equal(q4.partial, true);
    assert.equal(evaluateDraft(toDraft(q4)).eligibleForSave, false);
    // Lynch thumbnail matched enlarged Lynch figure via hash, kept in explanation!
    assert.equal(q4.figures?.length, 2);
    assert.ok(q4.figures!.every((f) => f.placement === "explanation"));

    // All 7 unlinked tRNA/replication diagrams held in unassigned tray (NOT force-attached to Q4!)
    assert.equal(unassignedFigures.length, 7);
    assert.ok(unassignedFigures.every((u) => u.placement === "explanation"));
  });

  it("dedupeSimilarFiguresDetailed keeps a genuinely distinct small diagram next to a 10× larger CT scan, and retains provenance for hash matches", async () => {
    const res = await dedupeSimilarFiguresDetailed([
      { width: 1000, height: 800, hash: 0b1111000011110000n }, // large CT scan (area 800,000)
      { width: 160, height: 140, hash: 0b0000111100001111n }, // distinct small histology inset (area 22,400, 35× smaller — MUST KEEP!)
      { width: 320, height: 256, hash: 0b1111000011110001n }, // thumbnail copy of the CT scan (hamming distance 1 — MERGE into index 0!)
    ]);
    assert.deepEqual(res.keptIndices, [0, 1], "Distinct small figure MUST NOT be dropped solely due to size ratio");
    assert.deepEqual(res.mergedFrom[0], [2], "Confirmed hash duplicate recorded in mergedFrom for page provenance");
  });

  it("targeted join validation rejects hallucinated/locked refs and derives verified key locally", () => {
    const req = {
      question: "block-1/20020",
      task: "link a review mark to a clean option",
      allowed: ["28:E", "29:E", "29:check"],
      locked: ["stem", "choices.A", "choices.B", "choices.C", "choices.D"],
    };
    const res = validateJoinResponse(
      req,
      {
        links: [
          { from: "29:check", to: "29:E" },
          { from: "29:E", to: "28:E" },
          { from: "29:check", to: "choices.A" }, // INVALID: outside allowed / locked!
          { from: "99:fake", to: "28:E" }, // INVALID: hallucinated reference!
        ],
        unresolved: [],
      },
      {
        regionLabels: {
          "29:check": { letter: "", isCheck: true, page: 29 },
          "29:E": { letter: "E", page: 29 },
          "28:E": { letter: "E", text: "Vestibular neuritis", page: 28 },
        },
      },
    );
    assert.equal(res.links.length, 2);
    assert.equal(res.rejectedLinks.length, 2);
    assert.equal(res.derivedKey?.letter, "E");
    assert.equal(res.derivedKey?.verified, true);
    assert.equal(res.derivedKey?.optionText, "Vestibular neuritis");
  });

  it("AI repair mocks: consumes standalone explanation, preserves good boundary question, survives timeout, and reconciles split retry with overlap", async () => {
    const origFetch = globalThis.fetch;
    const origWindow = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
      dispatchEvent: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const baseSettings = loadAiSettings();
    saveAiSettings({
      ...baseSettings,
      provider: "openai",
      models: { ...baseSettings.models, openai: "gpt-4o-mini" },
      keys: { ...baseSettings.keys, openai: "test-key" },
    });
    try {
      // Scenario 1: Page 1 has a GOOD Q1, Page 2 has a BROKEN Q2 AND a standalone explanation for Q1!
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    questions: [
                      {
                        number: 2,
                        externalId: "9002",
                        question: [[1, 2]],
                        choices: [
                          { id: "A", lines: [3, 3] },
                          { id: "B", lines: [4, 4] },
                          { id: "C", lines: [5, 5] },
                        ],
                        correct: "B",
                      },
                    ],
                    explanations: [
                      {
                        number: 1,
                        externalId: "9001",
                        correct: "A",
                        explanation: [[6, 7]],
                      },
                    ],
                  }),
                },
                finish_reason: "stop",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof fetch;

      const r1 = await parseWithPointerRepair(
        [
          {
            page: 1,
            text: "Item 1 of 2\nQuestion Id: 9001\nA 35-year-old woman has palpitations and heat intolerance for 2 months. Which diagnosis is most likely?\nA. Graves disease\nB. Hashimoto thyroiditis\nC. Subacute thyroiditis\nD. Thyroid storm",
          },
          {
            page: 2,
            text: "Item 2 of 2\nQuestion Id: 9002\nA 62-year-old man has crushing chest pain. What is best?\nA. Aspirin\nB. Primary PCI\nC. Observation\nExplanation for 9001: Graves disease produces TSI antibodies.\nEducational objective: TSI stimulates the TSH receptor.",
          },
        ],
        { useAi: true },
      );
      // Force page 2 repair scenario: verify Q1 survived intact AND received the standalone explanation if page 2 was sent!
      assert.equal(r1.questions.length, 2);
      const q9001 = r1.questions.find((q) => q.externalId === "9001")!;
      assert.equal(q9001.choices.length, 4);

      // Scenario 2: Explicitly trigger bad page 2 (broken Q2) + standalone explanation for good Q1 on page 1
      const r2 = await parseWithPointerRepair(
        [
          {
            page: 1,
            text: "Item 1 of 2\nQuestion Id: 9001\nA 35-year-old woman has palpitations and heat intolerance for 2 months. Which diagnosis is most likely?\nA. Graves disease\nB. Hashimoto thyroiditis\nC. Subacute thyroiditis\nD. Thyroid storm",
          },
          {
            page: 2,
            text: "Item 2 of 2\nQuestion Id: 9002\nA 62-year-old man has crushing chest pain. What is best?\nA. Aspirin\nExplanation for 9001:\nGraves disease produces thyroid-stimulating immunoglobulins that cause hyperthyroidism.",
          },
        ],
        { useAi: true },
      );
      const stitched9001 = r2.questions.find((q) => q.externalId === "9001")!;
      assert.equal(stitched9001.correct, "A", "Standalone explanation returned by line pointers MUST stitch onto existing good Q1!");
      assert.match(stitched9001.explanation ?? "", /thyroid-stimulating immunoglobulins/);

      // Scenario 3: Timeout during pointer repair MUST preserve earlier confirmed local fields (never drop Q1 or bad local draft!)
      const origSetTimeout = globalThis.setTimeout;
      globalThis.setTimeout = ((fn: (...args: unknown[]) => void, _ms?: number, ...args: unknown[]) =>
        origSetTimeout(fn, 0, ...args)) as typeof setTimeout;
      globalThis.fetch = (async () => {
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      }) as typeof fetch;
      try {
        const rTimeout = await parseWithPointerRepair(
          [
            {
              page: 1,
              text: "Item 1 of 2\nQuestion Id: 9001\nA 35-year-old woman has palpitations and heat intolerance for 2 months. Which diagnosis is most likely?\nA. Graves disease\nB. Hashimoto thyroiditis\nC. Subacute thyroiditis\nD. Thyroid storm\nCorrect answer: A",
            },
            {
              page: 2,
              text: "Item 2 of 2\nQuestion Id: 9002\nA 62-year-old man has crushing chest pain. What is best?\nA. Aspirin",
            },
          ],
          { useAi: true },
        );
        assert.ok(rTimeout.questions.some((q) => q.externalId === "9001" && q.correct === "A"), "Confirmed good question survives AI timeout");
        assert.ok(rTimeout.questions.some((q) => q.externalId === "9002"), "Partial local draft survives AI timeout");
      } finally {
        globalThis.setTimeout = origSetTimeout;
      }

      // Scenario 4: Split retry with complementary spans reconciled via dedupeQuestions (options in chunk 1 + explanation & key in chunk 2)
      const reconciled = dedupeQuestions([
        {
          externalId: "777",
          number: 4,
          sourcePage: 10,
          endPage: 11,
          firstLine: 100,
          stem: "A 45-year-old man has fever and productive cough for 4 days.",
          leadIn: "Which organism is most likely?",
          choices: [
            { id: "A", text: "Streptococcus pneumoniae" },
            { id: "B", text: "Mycoplasma pneumoniae" },
            { id: "C", text: "Legionella pneumophila" },
            { id: "D", text: "Pseudomonas aeruginosa" },
          ],
          warnings: [],
        },
        {
          externalId: "777",
          number: 4,
          sourcePage: 11,
          endPage: 12,
          firstLine: 112,
          stem: "Short repeat",
          leadIn: "Which organism is most likely?",
          choices: [
            { id: "C", text: "Legionella pneumophila" },
            { id: "D", text: "Pseudomonas aeruginosa" },
          ],
          correct: "A",
          keySource: "explicit-key",
          explanation: "Streptococcus pneumoniae is the most common cause of community-acquired lobar pneumonia.",
          warnings: [],
        },
      ]);
      assert.equal(reconciled.length, 1);
      assert.equal(reconciled[0].choices.length, 4, "All 4 options from chunk 1 kept");
      assert.equal(reconciled[0].correct, "A", "Key from chunk 2 reconciled");
      assert.match(reconciled[0].explanation ?? "", /lobar pneumonia/, "Explanation from chunk 2 reconciled");

      // Scenario 5: AbortSignal cancels assembleWithLinePointers cleanly with zero fetch calls
      let fetchCalled = false;
      globalThis.fetch = (async () => {
        fetchCalled = true;
        return new Response("{}", { status: 200 });
      }) as typeof fetch;
      const ctrl = new AbortController();
      ctrl.abort();
      const aborted = await assembleWithLinePointers([{ page: 1, text: "Item 1 of 1\nStem?" }], [], { signal: ctrl.signal });
      assert.equal(fetchCalled, false, "Cancelled import must not make provider calls");
      assert.equal(aborted.questions.length, 0);
    } finally {
      globalThis.fetch = origFetch;
      if (origWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = origWindow;
    }
  });

  it("release safety: blocks unverified inferred keys, contradictory keys, ambiguous repeated numbers, and uncertain figure placement; preserves manual edits on retry; reproduces all 81 questions across 17 sections exactly once", async () => {
    // 1. Inferred key blocked until confirmed
    const inferredDraft = toDraft({
      stem: "A 30-year-old man has chest pain and ST elevation.",
      leadIn: "Which artery is occluded?",
      choices: [{ id: "A", text: "LAD" }, { id: "B", text: "RCA" }, { id: "C", text: "LCx" }],
      correct: "B",
      keySource: "inferred-from-explanation",
      warnings: [],
    });
    assert.equal(evaluateDraft(inferredDraft).eligibleForSave, false, "Unverified inferred key MUST block graded save");
    inferredDraft.keySource = "user-confirmed";
    assert.equal(evaluateDraft(inferredDraft).eligibleForSave, true, "Confirmed key becomes save-eligible");

    // 2. Contradictory keys blocked
    const conflictRes = reconstructQuestionsV2([
      { page: 1, text: "Question Id: 500\nA 40-year-old man has fever.\nWhich drug?\n✓ A. Drug A\nB. Drug B\nC. Drug C\nD. Drug D" },
      { page: 2, text: "Question Id: 500\nA. Drug A\n✓ B. Drug B\nC. Drug C\nD. Drug D" },
    ]);
    assert.equal(conflictRes.questions[0].correct, undefined, "Contradictory marks must not silently pick one");
    assert.deepEqual(conflictRes.questions[0].keyConflicts, ["A", "B"]);
    assert.equal(evaluateDraft(toDraft(conflictRes.questions[0])).eligibleForSave, false);

    // 3. Uncertain figure placement stays OUT of stem and blocks save until confirmed
    const figDraft = toDraft({
      stem: "A 40-year-old man has fever.",
      leadIn: "Which diagnosis?",
      choices: [{ id: "A", text: "Alpha" }, { id: "B", text: "Beta" }],
      correct: "A",
      keySource: "printed-mark",
      figures: [{ imageIndex: 0, bbox: [0, 0, 1, 1] }], // placement undefined!
      warnings: [],
    });
    figDraft.figures[0].dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    assert.equal(figDraft.figures[0].placement, "explanation", "Uncertain figure MUST default to explanation, never stem");
    assert.equal(figDraft.figures[0].placementSure, false);
    assert.equal(evaluateDraft(figDraft).eligibleForSave, false, "Unconfirmed figure placement must block save");

    // 4. Ambiguous repeated number refuses blind number-only key application
    const twoBlockOnes = parseDocument(
      [
        "[PDF page 1]\nItem 1 of 1\nQuestion Id: 1001\nA 20-year-old woman has rash.\nWhich virus?\nA. Measles\nB. Rubella\nC. Parvovirus\nD. HSV",
        "[PDF page 2]\nItem 1 of 1\nQuestion Id: 1002\nA 60-year-old man has dyspnea.\nWhich condition?\nA. COPD\nB. Asthma\nC. CHF\nD. PE",
      ].join("\n"),
      "1: C",
    );
    assert.equal(twoBlockOnes.questions.length, 2);
    assert.equal(twoBlockOnes.questions[0].correct, undefined, "Ambiguous number-only key #1 must NOT silently apply to both blocks");
    assert.equal(twoBlockOnes.questions[1].correct, undefined);
    assert.ok(twoBlockOnes.questions[0].warnings.some((w) => /ambiguous/i.test(w)));

    // 5. Manual edits survive AI fix / retry (userLockedFields)
    const edited = sanitizeFix(
      {
        stem: "User-corrected stem with exact 12.4 g/dL.",
        leadIn: "Which diagnosis?",
        choices: [{ id: "A", text: "Alpha" }, { id: "B", text: "Beta" }],
        correct: "B",
        userLockedFields: ["stem", "correct"],
      },
      {
        stem: "AI tried to overwrite stem",
        leadIn: "Which diagnosis is most likely?",
        choices: [{ id: "A", text: "Alpha" }, { id: "B", text: "Beta" }],
        correct: "A",
        keyFrom: "explanation",
      },
      1,
    );
    assert.equal(edited.stem, "User-corrected stem with exact 12.4 g/dL.", "User-locked stem survived AI fix");
    assert.equal(edited.correct, "B", "User-locked key survived AI fix");
    assert.equal(edited.leadIn, "Which diagnosis is most likely?", "Unlocked lead-in still updated");

    // 6. 81 questions at 5 per section -> 17 sections reproducing all 81 IDs exactly once!
    const storedBlocks: Block[] = [];
    const deps: ImportSaveDeps = {
      newBlockId: () => "blk_81",
      build: (ds, _meta, blockId) => ({
        questions: ds.map((d) => ({ id: `q_${d.number}`, blockId }) as unknown as Question),
        assets: [],
        mediaItems: [],
      }),
      sections: makeSections,
      block: (_meta, title, qs, sections, id, breakMinutes) =>
        ({ id, title, questionIds: qs.map((q) => q.id), sections, breakMinutes, settings: { mode: "timed" } }) as unknown as Block,
      saveBlocks: async (groups) => {
        for (const g of groups) storedBlocks.push(g.block);
      },
      putQuestions: async () => {},
      putQuestion: async () => {},
    };
    const drafts81 = Array.from({ length: 81 }, (_, i) => ({ number: i + 1, include: true })) as unknown as Parameters<typeof saveImportedDrafts>[0];
    await saveImportedDrafts(
      drafts81,
      { meta: { source: "uworld", form: "Test81", exam: "step1" }, baseTitle: "81Q Exam", perSection: 5, minutes: 8, combine: true },
      deps,
      { status: () => {} },
    );
    assert.equal(storedBlocks.length, 1);
    const sections = storedBlocks[0].sections!;
    assert.equal(sections.length, 17, "81 questions at 5 per section MUST create 17 sections (not cap at 16!)");
    const flatSectionIds = sections.flatMap((s) => s.questionIds);
    assert.equal(flatSectionIds.length, 81, "All 81 question IDs must appear in sections");
    assert.equal(new Set(flatSectionIds).size, 81, "Every question ID must appear exactly once");
    assert.deepEqual(flatSectionIds, storedBlocks[0].questionIds, "Section IDs must reproduce block.questionIds in exact order");

    // 7. Side-by-side manifest diff compares by externalId (independent of order)
    const legacyManifest = buildImportManifest(
      [
        { externalId: "20020", stem: "Stem", leadIn: "Lead?", choices: [{ id: "A", text: "a" }, { id: "B", text: "b" }, { id: "C", text: "c" }, { id: "D", text: "d" }], warnings: [] },
        { externalId: "20705", stem: "Stem 2", leadIn: "Lead 2?", choices: [{ id: "A", text: "a" }, { id: "B", text: "b" }], correct: "A", warnings: [] },
      ],
      { engine: "legacy" },
    );
    const v2Manifest = buildImportManifest(
      [
        // Intentionally reversed order to prove diff matches by ID, not position!
        { externalId: "20705", stem: "Stem 2", leadIn: "Lead 2?", choices: [{ id: "A", text: "a" }, { id: "B", text: "b" }], correct: "A", warnings: [] },
        { externalId: "20020", stem: "Stem", leadIn: "Lead?", choices: [{ id: "A", text: "a" }, { id: "B", text: "b" }, { id: "C", text: "c" }, { id: "D", text: "d" }, { id: "E", text: "e" }], correct: "E", keySource: "visual-check", warnings: [] },
      ],
      { engine: "v2" },
    );
    const diff = diffImportManifests(legacyManifest, v2Manifest);
    assert.equal(diff.unchanged, 1);
    assert.equal(diff.changed, 1);
    assert.equal(diff.legacyChoiceCount, 6);
    assert.equal(diff.v2ChoiceCount, 7);
    assert.equal(diff.v2VerifiedKeys, 2);
    assert.ok(diff.items.find((it) => it.identity === "id:20020")?.changes.some((c) => c.includes("ABCD → ABCDE")));
  });
});
