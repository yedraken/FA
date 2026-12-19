import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  groupOutlineByChapter,
  mergePageRangeSelection,
  outlineSectionPages,
  searchPdfOutline,
  sectionSelectionState,
} from "../src/lib/pdf/pdfOutline";
import type { PdfOutlineNode } from "../src/lib/types";

/** The PDF library page and the reader components it is built from (components/pdf/reader). */
function pdfReaderSource(root: string): string {
  const dir = path.join(root, "src/components/pdf/reader");
  return [path.join(root, "src/app/pdf/page.tsx"), ...fs.readdirSync(dir).map((f) => path.join(dir, f))].map((f) => fs.readFileSync(f, "utf8")).join("\n");
}

function makeNode(
  id: string,
  title: string,
  level: 1 | 2 | 3,
  startPage: number,
  endPage: number,
  source: "bookmark" | "inferred" | "ai" = "ai",
): PdfOutlineNode {
  return { id, title, level, startPage, endPage, source };
}

describe("Shared PDF Outline grouping & section page-range selection", () => {
  const sampleOutline: PdfOutlineNode[] = [
    makeNode("n0", "Preface Note", 2, 1, 2, "bookmark"),
    makeNode("c1", "Cardiovascular", 1, 3, 40, "ai"),
    makeNode("c1s1", "Embryology", 2, 3, 10, "ai"),
    makeNode("c1s2", "Physiology", 2, 11, 25, "ai"),
    makeNode("c1s2t1", "Pressure-Volume Loops", 3, 15, 18, "ai"),
    makeNode("c1s3", "Pharmacology", 2, 26, 40, "ai"),
    makeNode("c2", "Renal", 1, 41, 80, "ai"),
    makeNode("c2s1", "Diuretics", 2, 60, 72, "ai"),
  ];

  it("groups flat outlines into Level-1 chapters with nested subchapters/topics and leading orphans safely", () => {
    const groups = groupOutlineByChapter(sampleOutline);
    assert.equal(groups.length, 3);
    assert.equal(groups[0].parent, null);
    assert.equal(groups[0].children.length, 1);
    assert.equal(groups[0].children[0].id, "n0");

    assert.equal(groups[1].parent?.title, "Cardiovascular");
    assert.equal(groups[1].children.length, 4);
    assert.equal(groups[1].children[2].level, 3);
    assert.equal(groups[1].children[2].title, "Pressure-Volume Loops");

    assert.equal(groups[2].parent?.title, "Renal");
    assert.equal(groups[2].children.length, 1);
    assert.deepEqual(groupOutlineByChapter([]), []);
  });

  it("clamps outlineSectionPages safely on reversed, zero, or out-of-bounds ranges", () => {
    assert.deepEqual(outlineSectionPages(5, 8, 100), [5, 6, 7, 8]);
    assert.deepEqual(outlineSectionPages(8, 5, 100), [5, 6, 7, 8]);
    assert.deepEqual(outlineSectionPages(-3, 2, 10), [1, 2]);
    assert.deepEqual(outlineSectionPages(95, 120, 100), [95, 96, 97, 98, 99, 100]);
    assert.deepEqual(outlineSectionPages(1, 5, 0), []);
  });

  it("handles 1-click replace and multi-section toggle cleanly and reports none/partial/full state", () => {
    // 1-click replace selects Pressure-Volume Loops (pp. 15-18)
    let pages = mergePageRangeSelection([], 15, 18, 80, "replace");
    assert.deepEqual(pages, [15, 16, 17, 18]);

    // Parent Physiology (11-25) is partial, PV Loops (15-18) is full, Diuretics (60-72) is none
    assert.equal(sectionSelectionState(new Set(pages), 15, 18, 80), "full");
    assert.equal(sectionSelectionState(new Set(pages), 11, 25, 80), "partial");
    assert.equal(sectionSelectionState(new Set(pages), 60, 72, 80), "none");

    // + Add Diuretics (60-63) unions and sorts cleanly
    pages = mergePageRangeSelection(pages, 60, 63, 80, "toggle");
    assert.deepEqual(pages, [15, 16, 17, 18, 60, 61, 62, 63]);
    assert.equal(sectionSelectionState(new Set(pages), 60, 63, 80), "full");

    // Toggle Diuretics again removes only Diuretics, leaving PV Loops intact
    pages = mergePageRangeSelection(pages, 60, 63, 80, "toggle");
    assert.deepEqual(pages, [15, 16, 17, 18]);
    assert.equal(sectionSelectionState(new Set(pages), 60, 63, 80), "none");

    // Replace with Renal Embryology/Diuretics swaps selection cleanly
    pages = mergePageRangeSelection(pages, 60, 62, 80, "replace");
    assert.deepEqual(pages, [60, 61, 62]);
  });

  it("stress-tests grouping, searching, and toggling across a 1,500-node textbook outline in < 50ms", () => {
    const bigOutline: PdfOutlineNode[] = [];
    for (let ch = 1; ch <= 30; ch++) {
      const chStart = (ch - 1) * 30 + 1;
      bigOutline.push(makeNode(`ch_${ch}`, `Chapter ${ch} Organ System`, 1, chStart, chStart + 29, "ai"));
      for (let sub = 1; sub <= 49; sub++) {
        const p = chStart + Math.min(29, Math.floor((sub / 50) * 30));
        bigOutline.push(
          makeNode(`ch_${ch}_s_${sub}`, `Subtopic ${ch}.${sub} Pathway`, sub % 3 === 0 ? 3 : 2, p, Math.min(chStart + 29, p + 1), "ai"),
        );
      }
    }
    assert.equal(bigOutline.length, 1500);

    const t0 = performance.now();
    const groups = groupOutlineByChapter(bigOutline);
    const hits = searchPdfOutline(bigOutline, "Subtopic 15.22");
    const sel = mergePageRangeSelection([], 421, 450, 900, "replace");
    const st = sectionSelectionState(new Set(sel), 421, 450, 900);
    const elapsed = performance.now() - t0;

    assert.equal(groups.length, 30);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].title, "Subtopic 15.22 Pathway");
    assert.equal(st, "full");
    assert.ok(elapsed < 50, `Expected <50ms for 1,500-node outline operations, got ${elapsed.toFixed(1)}ms`);
  });
});

describe("Expanded PDF Reader & Create/Import PdfRangePicker Chapters wiring", () => {
  const root = path.resolve(import.meta.dirname, "..");

  it("wires in-reader Chapters/Subchapters & Search drawer inside Expanded PDF Reader", () => {
    const pdfPage = pdfReaderSource(root);
    assert.match(pdfPage, /const \[expandedNavOpen, setExpandedNavOpen\]/);
    assert.match(pdfPage, /Expanded reader chapters and search/);
    assert.match(pdfPage, /navReserve = expandedNavOpen && window\.innerWidth >= 1024 \? 320 : 0/);
    assert.match(pdfPage, /e\.key === "c" \|\| e\.key === "C"/);
    assert.match(pdfPage, /Chapters\{outline\.length > 0 \? ` \(\$\{outline\.length\}\)` : ""\}/);
    assert.match(pdfPage, /AI-fixed/);
  });

  it("wires inline Chapters & Subchapters picker with AI-fixed badge inside PdfRangePicker", () => {
    const picker = fs.readFileSync(path.join(root, "src/components/ingestion/PdfRangePicker.tsx"), "utf8");
    assert.match(picker, /ensurePdfOutline/);
    assert.match(picker, /Pick by Chapter &amp; Subchapter/);
    assert.match(picker, /AI-fixed/);
    assert.match(picker, /pickSection\(.*?"replace"\)/);
    assert.match(picker, /pickSection\(.*?"toggle"\)/);
  });
});
