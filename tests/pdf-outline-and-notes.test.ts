import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  assignOutlineRanges,
  findSectionForPage,
  inferOutlineFromPageTexts,
  searchPdfOutline,
} from "../src/lib/pdf/pdfOutline";
import type { PdfPageText } from "../src/lib/types";

function makePage(page: number, text: string): PdfPageText {
  return { id: `doc:${page}`, docId: "doc", page, text };
}

describe("PDF Chapter / Subchapter / Topic Outline Indexing", () => {
  it("computes hierarchical inclusive page ranges across levels 1, 2, and 3", () => {
    const nodes = assignOutlineRanges(
      [
        { title: "Cardiovascular", level: 1, startPage: 10, source: "bookmark" },
        { title: "Heart Failure", level: 2, startPage: 12, source: "bookmark" },
        { title: "HFrEF Drugs", level: 3, startPage: 13, source: "bookmark" },
        { title: "Arrhythmias", level: 2, startPage: 18, source: "bookmark" },
        { title: "Renal", level: 1, startPage: 25, source: "bookmark" },
        { title: "Renal", level: 1, startPage: 25, source: "bookmark" }, // duplicate should be deduped
      ],
      40,
    );

    assert.equal(nodes.length, 5);
    assert.deepEqual(
      nodes.map((n) => ({ title: n.title, level: n.level, startPage: n.startPage, endPage: n.endPage })),
      [
        { title: "Cardiovascular", level: 1, startPage: 10, endPage: 24 },
        { title: "Heart Failure", level: 2, startPage: 12, endPage: 17 },
        { title: "HFrEF Drugs", level: 3, startPage: 13, endPage: 17 },
        { title: "Arrhythmias", level: 2, startPage: 18, endPage: 24 },
        { title: "Renal", level: 1, startPage: 25, endPage: 40 },
      ],
    );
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

    assert.ok(titles.includes("CHAPTER 1: CARDIOVASCULAR"));
    assert.ok(titles.includes("1.1 Heart Failure"));
    assert.ok(titles.includes("Nephrotic Syndrome"));
    assert.ok(titles.includes("CHAPTER 2: RENAL"));
    assert.ok(titles.includes("2.1 Acute Kidney Injury"));

    const cardio = outline.find((n) => n.title === "CHAPTER 1: CARDIOVASCULAR");
    const renal = outline.find((n) => n.title === "CHAPTER 2: RENAL");
    assert.equal(cardio?.level, 1);
    assert.equal(cardio?.startPage, 1);
    assert.equal(cardio?.endPage, 4);
    assert.equal(renal?.level, 1);
    assert.equal(renal?.startPage, 5);
    assert.equal(renal?.endPage, 6);
  });

  it("resolves active chapter + subchapter breadcrumbs for any page", () => {
    const outline = assignOutlineRanges(
      [
        { title: "Cardiovascular", level: 1, startPage: 1, source: "bookmark" },
        { title: "Antiarrhythmics", level: 2, startPage: 4, source: "bookmark" },
        { title: "Endocrine", level: 1, startPage: 10, source: "bookmark" },
      ],
      15,
    );

    assert.equal(findSectionForPage(outline, 2).breadcrumb, "Cardiovascular");
    assert.equal(findSectionForPage(outline, 5).breadcrumb, "Cardiovascular › Antiarrhythmics");
    assert.equal(findSectionForPage(outline, 12).breadcrumb, "Endocrine");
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
});
