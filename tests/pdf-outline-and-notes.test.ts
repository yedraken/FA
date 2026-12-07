import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  assignOutlineRanges,
  buildBookOutlineDigestForAi,
  buildChapterDigestForAi,
  cleanOutlineTitle,
  enrichOutlineWithPageText,
  extractChapterOpenerToc,
  extractContiguousSectionBanners,
  findSectionForPage,
  inferOutlineFromPageTexts,
  mergeAiChapterOutline,
  normalizeAiOutlineSections,
  normalizeBookmarkHierarchy,
  searchPdfOutline,
  summarizeOutlineDiff,
} from "../src/lib/pdf/pdfOutline";
import type { PdfPageText } from "../src/lib/types";

function makePage(page: number, text: string): PdfPageText {
  return { id: `doc:${page}`, docId: "doc", page, text };
}

describe("PDF Chapter / Subchapter / Topic Outline Indexing (v2 Real-Textbook Stress Tests)", () => {
  it("cleans OCR typos, concatenated words, and boilerplate prefixes from real textbook bookmarks", () => {
    assert.equal(cleanOutlineTitle("HIGH - YIELD PRINCIPLES IN Biochemistry"), "Biochemistry");
    assert.equal(cleanOutlineTitle("HIGH-YIELD PRINCIPLES INPublic Health Sciences"), "Public Health Sciences");
    assert.equal(cleanOutlineTitle("SECTION IIIHigh-Yield Organ Systems"), "Section III: High-Yield Organ Systems");
    assert.equal(cleanOutlineTitle("CARdIOvASCUlAR—PHARMACOIOGY"), "Cardiovascular — Pharmacology");
    assert.equal(cleanOutlineTitle("CARDIOVASCULAR—EMBRYOLOGY"), "Cardiovascular — Embryology");
    assert.equal(cleanOutlineTitle("HIGH-YIELD SYSTEMS Cardiovascular"), "Cardiovascular");
  });

  it("repairs flat First Aid Cardiovascular bookmarks and stops Level-3 diseases from over-indexing", () => {
    // Exact broken bookmark dump from real First Aid PDF (image_2.png)
    const rawFlat = [
      { title: "HIGH-YIELD SYSTEMS Cardiovascular", level: 1 as const, startPage: 305, source: "bookmark" as const },
      { title: "CARDIOVASCULAR—EMBRYOLOGY", level: 1 as const, startPage: 306, source: "bookmark" as const },
      { title: "CARDIOVASCULAR—ANATOMY", level: 1 as const, startPage: 309, source: "bookmark" as const },
      { title: "CARDIOVASCULAR—PHYSIOLOGY", level: 1 as const, startPage: 310, source: "bookmark" as const },
      { title: "CARDIOVASCULAR—PATHOLOGY", level: 1 as const, startPage: 322, source: "bookmark" as const },
      { title: "Wolff-Parkinson-White syndrome", level: 1 as const, startPage: 332, source: "bookmark" as const },
      { title: "Infective endocarditis", level: 1 as const, startPage: 340, source: "bookmark" as const },
      { title: "CARdIOvASCUlAR—PHARMACOIOGY", level: 1 as const, startPage: 343, source: "bookmark" as const },
      { title: "HIGH-YIELD SYSTEMS Endocrine", level: 1 as const, startPage: 351, source: "bookmark" as const },
    ];

    const repaired = normalizeBookmarkHierarchy(rawFlat);
    const nodes = assignOutlineRanges(repaired, 400);

    const byTitle = (t: string) => nodes.find((n) => n.title === t);

    // Chapter spans the ENTIRE Cardiovascular chapter (305–350), NOT just p.305!
    assert.deepEqual(byTitle("Cardiovascular"), {
      id: nodes[0].id,
      title: "Cardiovascular",
      level: 1,
      startPage: 305,
      endPage: 350,
      source: "bookmark",
    });

    // Subchapters nest at Level 2 and Pathology spans 322–342 without being cut short by WPW or IE!
    assert.equal(byTitle("Cardiovascular — Embryology")?.level, 2);
    assert.equal(byTitle("Cardiovascular — Embryology")?.endPage, 308);
    assert.equal(byTitle("Cardiovascular — Pathology")?.level, 2);
    assert.equal(byTitle("Cardiovascular — Pathology")?.startPage, 322);
    assert.equal(byTitle("Cardiovascular — Pathology")?.endPage, 342);
    assert.equal(byTitle("Cardiovascular — Pharmacology")?.level, 2);
    assert.equal(byTitle("Cardiovascular — Pharmacology")?.startPage, 343);
    assert.equal(byTitle("Cardiovascular — Pharmacology")?.endPage, 350);

    // Level 3 diseases NEVER over-index across 8 unrelated pages!
    assert.equal(byTitle("Wolff-Parkinson-White syndrome")?.level, 3);
    assert.equal(byTitle("Wolff-Parkinson-White syndrome")?.startPage, 332);
    assert.equal(byTitle("Wolff-Parkinson-White syndrome")?.endPage, 332);
    assert.equal(byTitle("Infective endocarditis")?.level, 3);
    assert.equal(byTitle("Infective endocarditis")?.startPage, 340);
    assert.equal(byTitle("Infective endocarditis")?.endPage, 340);

    // Breadcrumb on p.332 shows all 3 levels cleanly
    assert.equal(
      findSectionForPage(nodes, 332).breadcrumb,
      "Cardiovascular › Cardiovascular — Pathology › Wolff-Parkinson-White syndrome",
    );
    // Page 335 stays inside Pathology (NOT falsely labeled Wolff-Parkinson-White syndrome!)
    assert.equal(findSectionForPage(nodes, 335).breadcrumb, "Cardiovascular › Cardiovascular — Pathology");
  });

  it("extracts First Aid chapter-opener mini-TOC subtopics with printed→PDF page mapping (image.png)", () => {
    const openerText = [
      "HIGH-YIELD PRINCIPLES IN",
      "Biochemistry",
      '"The nitrogen in our DNA... We are made of starstuff." —Carl Sagan',
      "▸ Molecular 32",
      "▸ Cellular 44",
      "▸ Laboratory",
      "Techniques 50",
      "▸ Genetics 54",
      "▸ Nutrition 63",
      "▸ Metabolism 71",
    ].join("\n");

    const entries = extractChapterOpenerToc(openerText, 53, 114, 0);
    assert.deepEqual(
      entries.map((e) => ({ title: e.title, level: e.level, startPage: e.startPage })),
      [
        { title: "Molecular", level: 2, startPage: 54 },
        { title: "Cellular", level: 2, startPage: 66 },
        { title: "Laboratory Techniques", level: 2, startPage: 72 },
        { title: "Genetics", level: 2, startPage: 76 },
        { title: "Nutrition", level: 2, startPage: 85 },
        { title: "Metabolism", level: 2, startPage: 93 },
      ],
    );
  });

  it("enriches shallow chapter bookmarks with contiguous running section banners and Level-3 page topics", () => {
    const shallowBookmarks = assignOutlineRanges(
      [
        { title: "HIGH - YIELD PRINCIPLES IN Biochemistry", level: 1, startPage: 53, source: "bookmark" },
        { title: "HIGH-YIELD PRINCIPLES IN Immunology", level: 1, startPage: 62, source: "bookmark" },
      ],
      70,
    );

    const pages: PdfPageText[] = [
      makePage(53, "HIGH-YIELD PRINCIPLES IN\nBiochemistry\nQuotes and overview."),
      makePage(54, "32 BIOCHEMISTRY—MOLECULAR\nChromatin Structure\nDNA exists in condensed heterochromatin and active euchromatin."),
      makePage(55, "33 BIOCHEMISTRY—MOLECULAR\nDNA Replication\nOrigin of replication and DNA polymerases."),
      makePage(56, "34 BIOCHEMISTRY—MOLECULAR\nTranscription and RNA Processing\n5' capping and poly-A tailing."),
      makePage(57, "35 BIOCHEMISTRY—CELLULAR\nMicrotubules and Cilia\nDynein is retrograde and kinesin is anterograde."),
      makePage(58, "36 BIOCHEMISTRY—CELLULAR\nCollagen Synthesis and Structure\nHydroxylation requires vitamin C."),
      makePage(59, "37 BIOCHEMISTRY—METABOLISM\nRate-Limiting Enzymes\nPFK-1 is the committed step of glycolysis."),
      makePage(60, "38 BIOCHEMISTRY—METABOLISM\nLysosomal Storage Diseases\nTay-Sachs lacks hexosaminidase A."),
      makePage(61, "39 BIOCHEMISTRY—METABOLISM\nGlycogen Storage Diseases\nVon Gierke lacks glucose-6-phosphatase."),
    ];

    // Contiguous banner tracker detects exact Level-2 spans
    const banners = extractContiguousSectionBanners(pages);
    assert.deepEqual(
      banners.map((b) => ({ title: b.title, startPage: b.startPage, explicitEndPage: b.explicitEndPage })),
      [
        { title: "Biochemistry — Molecular", startPage: 54, explicitEndPage: 56 },
        { title: "Biochemistry — Cellular", startPage: 57, explicitEndPage: 58 },
        { title: "Biochemistry — Metabolism", startPage: 59, explicitEndPage: 61 },
      ],
    );

    // Hybrid enrichment merges bookmarks + banners + per-page topics cleanly
    const enriched = enrichOutlineWithPageText(shallowBookmarks, pages, 70);
    const titles = enriched.map((n) => n.title);
    assert.ok(titles.includes("Biochemistry"));
    assert.ok(titles.includes("Biochemistry — Molecular"));
    assert.ok(titles.includes("Biochemistry — Cellular"));
    assert.ok(titles.includes("Biochemistry — Metabolism"));
    assert.ok(titles.includes("DNA Replication"));
    assert.ok(titles.includes("Lysosomal Storage Diseases"));

    const dna = enriched.find((n) => n.title === "DNA Replication");
    assert.equal(dna?.level, 3);
    assert.equal(dna?.startPage, 55);
    assert.equal(dna?.endPage, 55);
  });

  it("infers chapters, numbered subchapters, and Title-Case topics while filtering repeating running headers and table rows", () => {
    const pages: PdfPageText[] = [
      makePage(1, "FIRST AID USMLE STEP 1\nCHAPTER 1: CARDIOVASCULAR\nOverview of cardiac physiology."),
      makePage(2, "FIRST AID USMLE STEP 1\n1.1 Heart Failure\nReduced ejection fraction results in compensatory RAAS activation."),
      makePage(3, "FIRST AID USMLE STEP 1\nDrug | Mechanism | Side Effect\nLisinopril | ACE inhibitor | Cough"),
      makePage(4, "FIRST AID USMLE STEP 1\nNephrotic Syndrome\nHeavy proteinuria (>3.5 g/day), hypoalbuminemia, and edema."),
      makePage(5, "FIRST AID USMLE STEP 1\nCHAPTER 2: RENAL\nGlomerular filtration rate and tubular handling."),
      makePage(6, "FIRST AID USMLE STEP 1\n2.1 Acute Kidney Injury\nPrerenal azotemia shows FENa < 1%."),
    ];

    const outline = inferOutlineFromPageTexts(pages, 6);
    const titles = outline.map((n) => n.title);

    assert.ok(!titles.includes("FIRST AID USMLE STEP 1"), "Repeating running header should be filtered out");
    assert.ok(!titles.some((t) => t.includes("Drug | Mechanism")), "Table pipe rows should be ignored");

    assert.ok(titles.includes("Chapter 1: Cardiovascular"));
    assert.ok(titles.includes("1.1 Heart Failure"));
    assert.ok(titles.includes("Nephrotic Syndrome"));
    assert.ok(titles.includes("Chapter 2: Renal"));
    assert.ok(titles.includes("2.1 Acute Kidney Injury"));
  });

  it("groups no-bookmark First Aid pages with printed-page-prefixed banners under their parent chapter without duplicating pages", () => {
    const pages: PdfPageText[] = [
      makePage(1, "HIGH-YIELD PRINCIPLES IN Biochemistry\nMolecular 32\nCellular 34\nMetabolism 36"),
      makePage(2, "32 BIOCHEMISTRY—MOLECULAR\nChromatin Structure\nHeterochromatin is condensed."),
      makePage(3, "33 BIOCHEMISTRY—MOLECULAR\nDNA Replication\nDNA polymerase III synthesizes leading strand."),
      makePage(4, "34 BIOCHEMISTRY—CELLULAR\nMicrotubules and Cilia\nDynein is retrograde."),
      makePage(5, "35 BIOCHEMISTRY—CELLULAR\nCollagen Synthesis\nHydroxylation requires vitamin C."),
      makePage(6, "36 BIOCHEMISTRY—METABOLISM\nRate-Limiting Enzymes\nPFK-1 is rate limiting."),
      makePage(7, "HIGH-YIELD SYSTEMS Cardiovascular\nCARdIOvASCUlAR—PHARMACOIOGY\nClass I antiarrhythmics."),
    ];

    const outline = inferOutlineFromPageTexts(pages, 7);
    const biochem = outline.find((n) => n.title === "Biochemistry");
    const mol = outline.find((n) => n.title === "Biochemistry — Molecular");
    const cell = outline.find((n) => n.title === "Biochemistry — Cellular");
    const dna = outline.find((n) => n.title === "DNA Replication");
    const cardio = outline.find((n) => n.title === "Cardiovascular");
    const pharm = outline.find((n) => n.title === "Cardiovascular — Pharmacology");

    assert.equal(biochem?.level, 1);
    assert.equal(biochem?.startPage, 1);
    assert.equal(biochem?.endPage, 6);

    assert.equal(mol?.level, 2);
    assert.equal(mol?.startPage, 2);
    assert.equal(mol?.endPage, 3);

    assert.equal(cell?.level, 2);
    assert.equal(cell?.startPage, 4);
    assert.equal(cell?.endPage, 5);

    assert.equal(dna?.level, 3);
    assert.equal(dna?.startPage, 3);
    assert.equal(dna?.endPage, 3);

    assert.equal(cardio?.level, 1);
    assert.equal(cardio?.startPage, 7);
    assert.equal(pharm?.level, 2);
    assert.equal(pharm?.startPage, 7);

    // Must NOT create bogus "32 Biochemistry — Molecular" chapters
    assert.ok(!outline.some((n) => /^\d+\s+Biochemistry/i.test(n.title)));
  });

  it("builds compact AI digests and surgically merges AI-enriched chapter outlines without touching sibling chapters", () => {
    const full = assignOutlineRanges(
      [
        { title: "Biochemistry", level: 1, startPage: 53, source: "bookmark" },
        { title: "Immunology", level: 1, startPage: 115, source: "bookmark" },
        { title: "Immunology — Lymphoid Structures", level: 2, startPage: 116, source: "bookmark" },
      ],
      150,
    );

    const biochem = full[0];
    const pages: PdfPageText[] = [
      makePage(53, "Biochemistry\n▸ Molecular 32\n▸ Cellular 44"),
      makePage(54, "BIOCHEMISTRY—MOLECULAR\nChromatin Structure"),
      makePage(66, "BIOCHEMISTRY—CELLULAR\nMicrotubules"),
    ];

    const bookDigest = buildBookOutlineDigestForAi("FirstAid.pdf", 150, full, pages);
    assert.ok(bookDigest.includes("L1 | pp.53-114 | Biochemistry"));

    const chapDigest = buildChapterDigestForAi("FirstAid.pdf", biochem, full, pages);
    assert.ok(chapDigest.includes('Target Chapter: "Biochemistry" (PDF pp. 53–114)'));
    assert.ok(chapDigest.includes("p.54: BIOCHEMISTRY—MOLECULAR | Chromatin Structure"));

    const aiNodes = normalizeAiOutlineSections(
      [
        { title: "Biochemistry", level: 1, startPage: 53, endPage: 114 },
        { title: "Molecular", level: 2, startPage: 54, endPage: 65 },
        { title: "Chromatin Structure", level: 3, startPage: 54, endPage: 54 },
        { title: "Cellular", level: 2, startPage: 66, endPage: 71 },
      ],
      53,
      114,
    );

    const merged = mergeAiChapterOutline(full, biochem, aiNodes, 150);
    assert.ok(merged.some((n) => n.title === "Molecular" && n.source === "ai" && n.startPage === 54));
    assert.ok(merged.some((n) => n.title === "Chromatin Structure" && n.level === 3 && n.startPage === 54 && n.endPage === 54));
    // Sibling Immunology chapter remains completely untouched
    assert.ok(merged.some((n) => n.title === "Immunology" && n.source === "bookmark" && n.startPage === 115));
    assert.ok(merged.some((n) => n.title === "Immunology — Lymphoid Structures" && n.startPage === 116));

    const diff = summarizeOutlineDiff(full, merged);
    assert.equal(diff.beforeCount, 3);
    assert.equal(diff.afterCount, 6);
    assert.equal(diff.chapters, 2);
    assert.equal(diff.subchapters, 3);
    assert.equal(diff.topics, 1);
  });

  it("ranks topic and chapter search queries accurately", () => {
    const outline = assignOutlineRanges(
      [
        { title: "Cardiovascular", level: 1, startPage: 1, source: "bookmark" },
        { title: "Heart Failure Management", level: 2, startPage: 5, source: "bookmark" },
        { title: "Renal Physiology", level: 1, startPage: 20, source: "bookmark" },
        { title: "Nephrotic Syndrome", level: 2, startPage: 24, source: "bookmark" },
        { title: "Nephritic Syndrome", level: 2, startPage: 28, source: "bookmark" },
      ],
      35,
    );

    const exact = searchPdfOutline(outline, "nephrotic syndrome");
    assert.equal(exact.length, 1);
    assert.equal(exact[0].title, "Nephrotic Syndrome");

    const broad = searchPdfOutline(outline, "syndrome");
    assert.deepEqual(
      broad.map((n) => n.title),
      ["Nephrotic Syndrome", "Nephritic Syndrome"],
    );

    const multi = searchPdfOutline(outline, "heart failure");
    assert.equal(multi[0]?.title, "Heart Failure Management");
  });

  it("classifies Reference Books vs Imported QBank PDFs accurately (by override, linked imported questions, or filename)", async () => {
    const { inferPdfCategory } = await import("../src/lib/pdf/pdfLibrary");

    assert.equal(inferPdfCategory({ id: "d1", name: "FA2026.pdf" }), "reference");
    assert.equal(
      inferPdfCategory({
        id: "d2",
        name: "Tao le & Vikas Bhushan - First Aid for the USMLE Step 2 CK (2022) - libgen.li.pdf",
      }),
      "reference",
    );
    assert.equal(inferPdfCategory({ id: "d3", name: "UW 2024 - Biochemistry.pdf" }), "qbank");
    assert.equal(inferPdfCategory({ id: "d4", name: "NBME Form 31.pdf" }), "qbank");
    assert.equal(inferPdfCategory({ id: "d5", name: "MSRA CPS Practice Paper.pdf" }), "qbank");
    // Generic filename still detected as QBank if imported questions reference its docId
    assert.equal(inferPdfCategory({ id: "d6", name: "Cardio Practice Set.pdf" }, new Set(["d6"])), "qbank");
    // Explicit manual override wins
    assert.equal(inferPdfCategory({ id: "d3", name: "UW 2024 - Biochemistry.pdf", category: "reference" }), "reference");
    assert.equal(inferPdfCategory({ id: "d1", name: "FA2026.pdf", category: "qbank" }), "qbank");
  });
});
