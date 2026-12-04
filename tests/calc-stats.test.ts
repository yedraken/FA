import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../src/lib/util/calc";
import { parsePageRange, formatPageList } from "../src/lib/pdf/pdfProcessor";
import { searchPageTexts } from "../src/lib/pdf/pdfLibrary";
import { buildAnkiTsv } from "../src/lib/export/anki";
import { DEMO_QUESTIONS } from "../src/lib/data/demoBlock";
import { checkItem } from "../src/lib/ai/quality";

test("calculator", () => {
  assert.equal(evaluate("140-(102+24)"), 14);
  assert.equal(evaluate("2^3^2"), 512);
  assert.equal(evaluate("-3*-2"), 6);
  assert.equal(evaluate("50%*4"), 2);
  assert.throws(() => evaluate("2+"));
});

test("page ranges", () => {
  assert.deepEqual(parsePageRange("312–315, 318 2", 400), [2, 312, 313, 314, 315, 318]);
  assert.equal(formatPageList([1, 2, 3, 7, 9, 10]), "1–3, 7, 9–10");
});

test("PDF search ranks and requires all terms", () => {
  const pages = [
    { id: "d:1", docId: "d", page: 1, text: "Biotin deficiency from avidin in raw egg whites." },
    { id: "d:2", docId: "d", page: 2, text: "Avidin avidin avidin binds biotin" },
    { id: "d:3", docId: "d", page: 3, text: "Thiamine" },
  ];
  const hits = searchPageTexts(pages, 'avidin biotin');
  assert.deepEqual(hits.map((h) => h.page), [2, 1]);
  assert.equal(searchPageTexts(pages, '"raw egg"').length, 1);
});

test("demo questions pass the NBME checks", () => {
  for (const q of DEMO_QUESTIONS) {
    const r = checkItem(q, { format: q.format, style: q.style, forbidden: [] });
    assert.deepEqual(r.hard, [], `${q.id}: ${r.hard.join(" | ")}`);
  }
});

test("Anki TSV has headers and one row per note (+discriminator)", () => {
  const tsv = buildAnkiTsv([{ question: DEMO_QUESTIONS[0], missedWith: "A" }], { deck: "D", includeDiscriminatorCards: true });
  const lines = tsv.trim().split("\n");
  assert.equal(lines[0], "#separator:tab");
  const rows = lines.filter((l) => !l.startsWith("#"));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.split("\t").length === 3));
  assert.match(rows[0], /missed/);
});

test("tutor system prompt hides the answer before submission and reveals it after", async () => {
  const { tutorSystem } = await import("../src/lib/ai/prompts/tutor");
  const q = DEMO_QUESTIONS[0];
  const pre = tutorSystem(q, { phase: "pre", struck: [], selected: "A" });
  assert.match(pre, /Never state, confirm, or deny/);
  assert.match(pre, /leaning toward A/);
  const post = tutorSystem(q, { phase: "post", struck: [], selected: "A" });
  assert.match(post, /They were incorrect/);
  assert.match(post, /SOCRATIC DEBRIEF/);
});
