import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePageRange, formatPageList } from "../src/lib/pdf/pdfProcessor";
import {
  BACKUP_APP_ID,
  BACKUP_VERSION,
  formatBytes,
  mergeStudySnapshots,
  parseStudySnapshot,
  type StudySnapshot,
} from "../src/lib/sync/backup";
import { parseCloudPdfList, pdfDriveFilename, pdfMetaDriveFilename } from "../src/lib/sync/googleDrive";
import type { Question, Session, SrsCard } from "../src/lib/types";

test("parsePageRange handles multi-page ranges, spaced dashes, comma lists, 'all', and clamping", () => {
  assert.deepEqual(parsePageRange("1-4", 20), [1, 2, 3, 4]);
  assert.deepEqual(parsePageRange("1 - 4, 7, 10 – 12", 20), [1, 2, 3, 4, 7, 10, 11, 12]);
  assert.deepEqual(parsePageRange("5-3", 20), [3, 4, 5]);
  assert.deepEqual(parsePageRange("all", 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(parsePageRange("18-25", 20), [18, 19, 20]);
  assert.equal(formatPageList([1, 2, 3, 4, 7, 10, 11, 12]), "1–4, 7, 10–12");
});

function emptySnap(overrides: Partial<StudySnapshot> = {}): StudySnapshot {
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

test("mergeStudySnapshots merges questions (tags+images), sessions, FSRS cards, and PDF manifests without data loss", () => {
  const qBase: Question = {
    id: "q1",
    blockId: "b1",
    createdAt: 100,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system: "Cardiovascular",
    yieldTag: "Pathophys",
    stem: "Stem",
    leadIn: "Lead-in?",
    choices: [
      { id: "A", text: "One" },
      { id: "B", text: "Two" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: "W",
      comparisonTable: "",
      choiceBreakdown: [],
      educationalObjective: "EO",
      faFactTag: "Tag",
    },
    sourceFact: { title: "Title", fact: "Fact" },
    qualityFlags: [],
    tags: ["laptop-tag"],
    images: [{ id: "f1", mediaId: "med_1" }],
  };

  const qRemote: Question = {
    ...qBase,
    tags: ["phone-tag"],
    images: [{ id: "f2", mediaId: "med_2" }],
  };

  const sLocal: Session = {
    blockId: "b1",
    mode: "tutor",
    status: "in_progress",
    currentIndex: 1,
    startedAt: 100,
    items: {
      q1: { selected: "A", struck: [], flagged: true, highlights: {}, submitted: true, timeSpentMs: 30000, answeredAt: 500 },
    },
  };

  const sRemote: Session = {
    blockId: "b1",
    mode: "tutor",
    status: "completed",
    currentIndex: 1,
    startedAt: 100,
    completedAt: 900,
    items: {
      q1: { selected: "A", struck: [], flagged: false, highlights: {}, submitted: true, timeSpentMs: 45000, answeredAt: 500 },
      q2: { selected: "B", struck: [], flagged: false, highlights: {}, submitted: true, timeSpentMs: 20000, answeredAt: 850 },
    },
  };

  const cLocal: SrsCard = {
    id: "card_q1",
    questionId: "q1",
    origin: "incorrect",
    step: 0,
    suspended: false,
    createdAt: 100,
    due: 2000,
    stability: 1,
    difficulty: 5,
    reps: 1,
    lapses: 0,
    state: "learning",
    lastReview: 500,
  };
  const cRemote: SrsCard = { ...cLocal, reps: 3, lastReview: 1500, state: "review" };

  const local = emptySnap({
    questions: [qBase],
    sessions: [sLocal],
    cards: [cLocal],
    pdfManifest: [{ id: "pdf_fa", name: "FirstAid.pdf", size: 80_000_000, pageCount: 800, pageOffset: -30, addedAt: 100 }],
  });
  const remote = emptySnap({
    questions: [qRemote, { ...qBase, id: "q2" }],
    sessions: [sRemote],
    cards: [cRemote],
    pdfManifest: [{ id: "pdf_uw", name: "UWorld.pdf", size: 12_000_000, pageCount: 40, pageOffset: 0, addedAt: 200 }],
  });

  const { merged, summary } = mergeStudySnapshots(local, remote);
  assert.equal(summary.addedQuestions, 1);
  assert.equal(merged.questions.length, 2);

  const mq1 = merged.questions.find((q) => q.id === "q1")!;
  assert.deepEqual(new Set(mq1.tags), new Set(["laptop-tag", "phone-tag"]));
  assert.equal(mq1.images?.length, 2);

  const ms = merged.sessions[0];
  assert.equal(ms.status, "completed");
  assert.equal(ms.items.q1.flagged, true); // preserved flag from local
  assert.equal(ms.items.q1.timeSpentMs, 45000);
  assert.equal(ms.items.q2.selected, "B"); // merged answer from phone

  assert.equal(merged.cards[0].reps, 3);
  assert.equal(merged.pdfManifest.length, 2);
});

test("parseStudySnapshot validates backup format and parseCloudPdfList pairs Google Drive PDFs with metadata", () => {
  assert.throws(() => parseStudySnapshot({ app: "other" }), /not a Medical Question Bank \(MQB\) backup/i);
  const valid = parseStudySnapshot(emptySnap());
  assert.equal(valid.app, BACKUP_APP_ID);
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");

  const cloud = parseCloudPdfList(
    [
      { id: "gd_core", name: "usmle-studio-core.json", mimeType: "application/json", size: 120000 },
      { id: "gd_pdf1", name: pdfDriveFilename("pdf_fa"), mimeType: "application/pdf", size: 52_000_000, modifiedTime: "2026-12-01T00:00:00Z" },
      { id: "gd_meta1", name: pdfMetaDriveFilename("pdf_fa"), mimeType: "application/json", size: 200 },
    ],
    [{ id: "pdf_fa", name: "FirstAid2026.pdf", size: 52_000_000, pageCount: 820, pageOffset: -28, addedAt: 1 }],
  );
  assert.equal(cloud.length, 1);
  assert.equal(cloud[0].docId, "pdf_fa");
  assert.equal(cloud[0].pdfFileId, "gd_pdf1");
  assert.equal(cloud[0].metaFileId, "gd_meta1");
  assert.equal(cloud[0].name, "FirstAid2026.pdf");
  assert.equal(cloud[0].pageCount, 820);
});
