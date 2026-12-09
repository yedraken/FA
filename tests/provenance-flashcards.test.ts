import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
import { buildAnkiTsv } from "../src/lib/export/anki";
import { quickDraftQuestionFlashcards } from "../src/lib/notes";
import { questionFlashcardPrompt } from "../src/lib/ai/prompts/tutor";
import { normalizeExtraction } from "../src/lib/ai/schemas";
import type { ExtractedFact, Flashcard, SourceRef } from "../src/lib/types";
import {
  enrichExtractedFacts,
  extractBestExcerpt,
  formatSourceRefLabel,
  sourceRefPdfHref,
} from "../src/lib/util/sourceRef";

test("formatSourceRefLabel & sourceRefPdfHref format provenance cleanly", () => {
  const refPrinted: SourceRef = { docId: "fa2024", docName: "First Aid 2024", pdfPage: 318, printedPage: 302 };
  assert.equal(formatSourceRefLabel(refPrinted), "First Aid 2024 · p. 302");
  assert.equal(
    sourceRefPdfHref(refPrinted, "Nephritic syndrome"),
    "/pdf/?doc=fa2024&page=318&q=Nephritic%20syndrome",
  );

  assert.equal(formatSourceRefLabel({ docName: "Pathoma", pdfPage: 44 }), "Pathoma · PDF p. 44");
  assert.equal(formatSourceRefLabel({ label: "UWorld Note" }), "UWorld Note");
  assert.equal(formatSourceRefLabel({ pdfPage: 9 }), "PDF p. 9");
  assert.equal(formatSourceRefLabel(undefined), "");
  assert.equal(sourceRefPdfHref({ label: "Pasted notes" }), null);
});

test("extractBestExcerpt strips PDF markers and picks relevant sentence", () => {
  const raw = [
    "[PDF page 312] Normal tubular reabsorption occurs primarily in the proximal convoluted tubule via sodium-coupled transport.",
    "",
    "[PDF page 313] Loop diuretics inhibit the NKCC2 cotransporter in the thick ascending limb, abolishing the lumen-positive potential that drives paracellular Mg2+ and Ca2+ reabsorption.",
  ].join("\n");

  const excerpt = extractBestExcerpt(raw, "NKCC2 thick ascending limb paracellular calcium magnesium");
  assert.ok(excerpt);
  assert.ok(!excerpt.includes("[PDF page"));
  assert.match(excerpt, /NKCC2/);
  assert.match(excerpt, /thick ascending limb/i);

  assert.equal(extractBestExcerpt("   [PDF page 1]   ", "anything"), undefined);
});

test("enrichExtractedFacts attaches PDF page, printedPage, sourceId, and best excerpt", () => {
  const facts: ExtractedFact[] = [
    {
      id: "f1",
      kind: "big_concept",
      title: "Macula densa tubuloglomerular feedback",
      fact: "Decreased NaCl delivery decreases adenosine release and dilates afferent arteriole.",
      yieldTag: "Physiology",
      system: "Renal",
      selected: true,
      starred: false,
      sourceRef: { pdfPage: 315 },
    },
    {
      id: "f2",
      kind: "niche_pearl",
      title: "Collecting duct principal cells",
      fact: "Aldosterone upregulates ENaC and ROMK.",
      yieldTag: "Physiology",
      system: "Renal",
      selected: true,
      starred: false,
      sourceRef: { pdfPage: 999 }, // out of range -> falls back to pages[0]
    },
  ];

  const pageTextMap = new Map<number, string>([
    [314, "Collecting duct principal cells express ENaC and ROMK channels under aldosterone control."],
    [315, "Macula densa cells sense tubular NaCl delivery to regulate afferent arteriole tone via adenosine."],
  ]);

  const enriched = enrichExtractedFacts(facts, {
    sourceId: "src_fa",
    pdf: {
      docId: "doc_fa",
      docName: "First Aid",
      pages: [314, 315],
      pageCount: 800,
      pageOffset: -10,
      pageTextMap,
    },
  });

  assert.equal(enriched[0].sourceRef?.docId, "doc_fa");
  assert.equal(enriched[0].sourceRef?.pdfPage, 315);
  assert.equal(enriched[0].sourceRef?.printedPage, 305);
  assert.equal(enriched[0].sourceRef?.sourceId, "src_fa");
  assert.equal(enriched[0].sourceRef?.label, "First Aid · p. 305");
  assert.match(enriched[0].sourceRef?.excerpt ?? "", /Macula densa/);

  assert.equal(enriched[1].sourceRef?.pdfPage, 314);
  assert.equal(enriched[1].sourceRef?.printedPage, 304);
  assert.match(enriched[1].sourceRef?.excerpt ?? "", /principal cells/);

  const pasted = enrichExtractedFacts(
    [{ ...facts[1], sourceRef: undefined }],
    { sourceId: "src_paste", label: "Lecture notes", rawText: "Principal cells respond to aldosterone via ENaC upregulation." },
  );
  assert.equal(pasted[0].sourceRef?.sourceId, "src_paste");
  assert.equal(pasted[0].sourceRef?.label, "Lecture notes");
  assert.match(pasted[0].sourceRef?.excerpt ?? "", /aldosterone/i);
});

test("normalizeExtraction captures valid integer page onto sourceRef.pdfPage", () => {
  const res = normalizeExtraction(
    {
      sourceTitle: "Renal Physiology",
      system: "Renal",
      big_concepts: [
        { title: "FF = GFR / RPF", fact: "Efferent arteriolar constriction increases filtration fraction.", yieldTag: "Physiology", page: 584 },
        { title: "Bad page ignored", fact: "Zero or NaN page should not set sourceRef.", yieldTag: "Physiology", page: -2 },
      ],
      niche_pearls: [],
    },
    "step1",
  );
  assert.equal(res.facts[0].sourceRef?.pdfPage, 584);
  assert.equal(res.facts[1].sourceRef, undefined);
});

test("quickDraftQuestionFlashcards generates 1-3 medical cards with missed distractor contrast and mechanism pearls", () => {
  const q = DEMO_QUESTIONS[0];
  const wrongChoice = q.choices.find((c) => c.id !== q.correctChoiceId)!;

  const allCards = quickDraftQuestionFlashcards(q, wrongChoice.id);
  assert.ok(allCards.length >= 2 && allCards.length <= 3, `expected 1-3 cards, got ${allCards.length}`);
  const tiers = new Set(allCards.map((c) => c.tier));
  assert.ok(tiers.has("key_fact"));
  assert.ok(tiers.has("discriminator"));
  assert.ok(tiers.has("detail"));

  const disc = allCards.find((c) => c.tier === "discriminator")!;
  assert.ok(disc.distractorContrast && disc.distractorContrast.length > 5);
  assert.ok(disc.mechanismPearl && disc.mechanismPearl.length > 5);
  assert.match(disc.context ?? "", /Missed trap/i);

  const subset = quickDraftQuestionFlashcards(q, wrongChoice.id, ["key_fact", "discriminator"]);
  assert.deepEqual(
    subset.map((c) => c.tier),
    ["key_fact", "discriminator"],
  );
});

test("questionFlashcardPrompt includes requested tiers and trap details", () => {
  const q = DEMO_QUESTIONS[0];
  const wrongChoice = q.choices.find((c) => c.id !== q.correctChoiceId)!.id;
  const prompt = questionFlashcardPrompt(q, { missedChoiceId: wrongChoice, tiers: ["big_picture", "discriminator"] });
  assert.match(prompt, /Requested tiers: big_picture, discriminator/);
  assert.match(prompt, new RegExp(`Student MISS trap: ${wrongChoice}\\.`));
  assert.match(prompt, /Educational objective:/);
});

test("buildAnkiTsv includes flashcard tier tags, hook, source provenance, and question source ref", () => {
  const q = {
    ...DEMO_QUESTIONS[0],
    sourceFact: {
      ...DEMO_QUESTIONS[0].sourceFact,
      ref: { docId: "fa", docName: "First Aid 2024", pdfPage: 290, printedPage: 274 },
    },
  };
  const fc: Flashcard = {
    id: "fc_1",
    front: "Why does efferent constriction raise FF?",
    back: "GFR stays stable/rises while RPF falls, raising GFR/RPF.",
    tier: "big_picture",
    context: "Core angiotensin II mechanism",
    system: q.system,
    topic: "Renal hemodynamics",
    sourceRef: { docId: "fa", docName: "First Aid 2024", pdfPage: 290, printedPage: 274 },
    createdAt: Date.now(),
  };

  const tsv = buildAnkiTsv(
    [{ question: q }],
    { deck: "Step 1 QBank::Key Facts", includeDiscriminatorCards: false },
    [fc],
  );
  const rows = tsv.trim().split("\n").filter((l) => !l.startsWith("#"));
  assert.equal(rows.length, 2);

  assert.match(rows[0], /First Aid 2024 · p\. 274/);
  assert.match(rows[1], /Hook: Core angiotensin II mechanism/);
  assert.match(rows[1], /Source: First Aid 2024 · p\. 274/);
  assert.match(rows[1], /tier::big_picture/);
  assert.match(rows[1], /\t[^\t]*flashcard/);
});
