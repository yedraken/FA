import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { markSearchMatches, parseQuery, searchPageTexts } from "../src/lib/pdf/pdfLibrary";
import { normalizeSearchText, termVariants } from "../src/lib/pdf/searchText";
import {
  MAX_SUGGESTED_QUIZ_PAGES,
  countInRange,
  newerReadingStart,
  pageRange,
  suggestQuizRange,
  unionPages,
  weakPagesFor,
} from "../src/lib/pdf/readingProgress";
import { chatToThread, pageTutorThreadId, threadToChat } from "../src/lib/pdf/pageTutor";
import { BACKUP_APP_ID, BACKUP_VERSION, mergeStudySnapshots, type StudySnapshot } from "../src/lib/sync/backup";
import type { Question, Session } from "../src/lib/types";

const root = path.resolve(import.meta.dirname, "..");

function snap(overrides: Partial<StudySnapshot> = {}): StudySnapshot {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: 1000,
    includesMedia: true,
    blocks: [],
    questions: [],
    sessions: [],
    sources: [],
    cards: [],
    reviewLogs: [],
    notes: [],
    flashcards: [],
    tutorThreads: [],
    assets: [],
    media: [],
    pdfManifest: [],
    ...overrides,
  };
}

// ---------- Search ----------

test("search text normalisation rejoins line-break hyphens, drops accents and punctuation, keeps B-cell/IL-2", () => {
  assert.equal(normalizeSearchText("Hypo-\nkalemia, B-cell (IL-2) — café."), "hypokalemia b-cell il-2 cafe");
  assert.equal(normalizeSearchText("  Multiple   spaces\tand\nlines "), "multiple spaces and lines");
});

test("search terms match singular and plural forms", () => {
  assert.deepEqual(termVariants("arteries"), ["arteries", "artery"]);
  assert.deepEqual(termVariants("artery"), ["artery", "arteries"]);
  assert.deepEqual(termVariants("nuclei"), ["nuclei", "nucleus"]);
  assert.deepEqual(termVariants("cell"), ["cell", "cells"]);
  assert.deepEqual(termVariants("glass"), ["glass", "glasses"]);
  // Short words are left alone
  assert.deepEqual(termVariants("egg"), ["egg"]);
  assert.deepEqual(parseQuery('"Raw  Egg" Avidin'), ["raw egg", "avidin"]);
});

test("PDF search tolerates hyphenated line breaks and plurals, and keeps original-case snippets", () => {
  const pages = [
    { id: "d:1", docId: "d", page: 1, text: "Low potassium (hypo-\nkalemia) narrows renal arteries." },
    { id: "d:2", docId: "d", page: 2, text: "Thiamine deficiency" },
    { id: "d:3", docId: "d", page: 3, text: "Renal Artery stenosis causes Hypokalemia via aldosterone." },
  ];
  const hits = searchPageTexts(pages, "hypokalemia artery");
  assert.deepEqual(hits.map((h) => h.page).sort(), [1, 3]);
  const p3 = hits.find((h) => h.page === 3)!;
  assert.equal(p3.snippet.match, "Hypokalemia");
  assert.match(p3.snippet.before, /Renal Artery stenosis/);
});

test("PDF search ranks pages in a matching chapter higher", () => {
  const pages = [
    { id: "d:1", docId: "d", page: 1, text: "Avidin binds biotin." },
    { id: "d:2", docId: "d", page: 2, text: "Avidin binds biotin." },
  ];
  assert.deepEqual(searchPageTexts(pages, "avidin").map((h) => h.page), [1, 2]);
  assert.deepEqual(searchPageTexts(pages, "avidin", 200, { boostPages: new Set([2]) }).map((h) => h.page), [2, 1]);
});

test("search matches are marked in the page text, plural forms included", () => {
  const parts = markSearchMatches("The renal arteries and an artery.", parseQuery("artery"));
  assert.deepEqual(
    parts.filter((p) => p.match).map((p) => p.text),
    ["arteries", "artery"],
  );
  assert.equal(parts.map((p) => p.text).join(""), "The renal arteries and an artery.");
  assert.deepEqual(markSearchMatches("No terms", []), [{ text: "No terms", match: false }]);
});

// ---------- Reading progress ----------

test("page sets union, sort and drop junk", () => {
  assert.deepEqual(unionPages([3, 1], [2, 3, 0, -1, 1.5], undefined), [1, 2, 3]);
  assert.deepEqual(pageRange(4, 6), [4, 5, 6]);
  assert.equal(countInRange(new Set([1, 2, 5, 9]), 2, 6), 2);
  assert.equal(countInRange(new Set([1, 500]), 1, 1000), 2);
});

test("suggested quiz range is the run read since the last quiz, ending at this page and capped", () => {
  const read = new Set([10, 11, 12, 13, 14]);
  assert.deepEqual(suggestQuizRange(15, read, new Set()), { start: 10, end: 15 });
  // Stops at a quizzed page
  assert.deepEqual(suggestQuizRange(15, read, new Set([12])), { start: 13, end: 15 });
  // Unread gap: just this page
  assert.deepEqual(suggestQuizRange(20, read, new Set()), { start: 20, end: 20 });
  // Long runs are capped
  const long = new Set(pageRange(1, 99));
  const r = suggestQuizRange(100, long, new Set());
  assert.equal(r.end - r.start + 1, MAX_SUGGESTED_QUIZ_PAGES);
});

test("the newest 'start reading here' wins", () => {
  assert.deepEqual(newerReadingStart({ readingStart: 40, readingStartAt: 100 }, { readingStart: 0, readingStartAt: 200 }), {
    readingStart: 0,
    readingStartAt: 200,
  });
  assert.deepEqual(newerReadingStart({ readingStart: 40, readingStartAt: 300 }, { readingStart: 12, readingStartAt: 200 }), {
    readingStart: 40,
    readingStartAt: 300,
  });
  assert.deepEqual(newerReadingStart({}, {}), {});
});

test("pages to revisit come from questions whose latest answer was wrong", () => {
  const q = (id: string, pdfPage: number, extra: Partial<Question["sourceFact"]["ref"]> = {}) =>
    ({ id, correctChoiceId: "A", sourceFact: { title: "", fact: "", ref: { docId: "fa", pdfPage, ...extra } } }) as unknown as Question;
  const questions = [q("q1", 120), q("q2", 120), q("q3", 200), q("q4", 300, { docId: "other" }), q("q5", 50, { docId: undefined, docFingerprint: "fp1" })];
  const item = (selected: string, answeredAt: number) => ({ selected, answeredAt, struck: [], flagged: false, highlights: {}, submitted: true, timeSpentMs: 1 });
  const sessions = [
    { blockId: "b1", items: { q1: item("B", 10), q2: item("C", 10), q3: item("B", 10), q4: item("B", 10), q5: item("B", 10) } },
    // q2 answered right later → no longer weak
    { blockId: "b2", items: { q2: item("A", 20) } },
  ] as unknown as Session[];
  const weak = weakPagesFor({ id: "fa", fingerprint: "fp1", name: "FA.pdf" }, questions, sessions);
  assert.deepEqual([...weak.entries()].sort((a, b) => a[0] - b[0]), [
    [50, 1],
    [120, 1],
    [200, 1],
  ]);
});

test("sync merges reading progress without losing pages and keeps the newest reading start", () => {
  const base = { name: "FirstAid.pdf", size: 80_000_000, pageCount: 800, pageOffset: -30, fingerprint: "fp1" };
  const local = snap({
    pdfManifest: [{ ...base, id: "pdf_a", addedAt: 100, updatedAt: 500, readPages: [1, 2, 3], quizzedPages: [1, 2], readingStart: 40, readingStartAt: 900 }],
  });
  const remote = snap({
    pdfManifest: [{ ...base, id: "pdf_b", addedAt: 200, updatedAt: 800, readPages: [3, 4, 50], quizzedPages: [50], readingStart: 0, readingStartAt: 700 }],
  });
  const { merged } = mergeStudySnapshots(local, remote);
  assert.equal(merged.pdfManifest.length, 1);
  const m = merged.pdfManifest[0];
  assert.deepEqual(m.readPages, [1, 2, 3, 4, 50]);
  assert.deepEqual(m.quizzedPages, [1, 2, 50]);
  assert.equal(m.readingStart, 40);
  assert.equal(m.readingStartAt, 900);
  assert.equal(m.id, "pdf_a");
});

// ---------- Page tutor persistence ----------

test("page tutor chats save per book page (by fingerprint) and round-trip", () => {
  const doc = { id: "pdf_local", fingerprint: "fp1" };
  assert.equal(pageTutorThreadId(doc, 42), "pdfpage:fp1:42");
  assert.equal(pageTutorThreadId({ id: "pdf_local" }, 42), "pdfpage:pdf_local:42");
  const chat = [
    { id: "u1", role: "user" as const, content: "Why?", createdAt: 10 },
    { id: "a1", role: "assistant" as const, content: "Because.", createdAt: 11, savedNote: true, savedCard: true },
  ];
  const thread = chatToThread(doc, 42, chat, 99);
  assert.equal(thread.questionId, "pdfpage:fp1:42");
  assert.equal(thread.updatedAt, 99);
  assert.ok(thread.messages.every((m) => m.phase === "post"));
  assert.deepEqual(threadToChat(thread), chat);
  assert.deepEqual(threadToChat(undefined), []);
});

// ---------- Wiring ----------

test("reader uses one shared chapter tree and search panel, and the page has a text layer", () => {
  const dir = path.join(root, "src/components/pdf/reader");
  for (const gone of ["SidebarOutlineTab.tsx", "ReaderOutlineTab.tsx", "SidebarSearchTab.tsx", "ReaderSearchTab.tsx"]) {
    assert.equal(fs.existsSync(path.join(dir, gone)), false, `${gone} should be replaced by the shared panels`);
  }
  const sidebar = fs.readFileSync(path.join(dir, "PdfSidebar.tsx"), "utf8");
  const expanded = fs.readFileSync(path.join(dir, "ExpandedPdfReader.tsx"), "utf8");
  assert.match(sidebar, /<PdfOutlinePanel r=\{r\} doc=\{doc\} variant="sidebar" \/>/);
  assert.match(sidebar, /<PdfSearchPanel r=\{r\} variant="sidebar" \/>/);
  assert.match(expanded, /<PdfOutlinePanel r=\{r\} doc=\{doc\} variant="reader" \/>/);
  assert.match(expanded, /<PdfSearchPanel r=\{r\} variant="reader" \/>/);
  const canvas = fs.readFileSync(path.join(root, "src/components/pdf/PdfPageCanvas.tsx"), "utf8");
  assert.match(canvas, /new pdfjs\.TextLayer\(/);
  assert.match(canvas, /getRenderedPage\(pdf, page, renderW, ac\.signal\)/);
  const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
  assert.match(css, /\.textLayer :is\(span, br\)/);
  // The quiz start now syncs on the document instead of per-device localStorage
  const firstAid = fs.readFileSync(path.join(root, "src/components/FirstAid.tsx"), "utf8");
  assert.match(firstAid, /setPdfReadingStart\(doc\.id, page\)/);
  assert.match(firstAid, /markPdfPagesQuizzed\(b\.fa\.docId, b\.fa\.start, b\.fa\.end\)/);
  assert.doesNotMatch(firstAid, /localStorage\.setItem\(savedStart/);
});
