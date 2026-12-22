import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { repairAll, repairRecord } from "../src/lib/db/repair";
import { cacheGet, cachePrune, cacheSet, KEEP_PREFIX } from "../src/lib/db/cacheDb";
import { guidelineSearchLinks } from "../src/lib/guidelines";
import { DEFAULT_SCHEDULER, FSRS6, newCard, previewIntervals } from "../src/lib/srs/fsrs";
import { backupIsDue, newestCopyAt } from "../src/lib/storageSafety";
import type { Flashcard, Note, Question, Session } from "../src/lib/types";

test("incomplete records are filled in and complete ones are left alone", () => {
  const note = repairRecord("notes", { id: "n1", text: "x", tags: "bad" } as unknown as Note);
  assert.deepEqual(note.flashcardIds, []);
  assert.equal(note.tags, undefined);
  assert.equal(note.text, "x");
  assert.equal(repairRecord("notes", note), note, "a healthy record is returned as is");

  const q = repairRecord("questions", { id: "q1", stem: "S", choices: [null, { id: "A", text: "a" }], explanation: { walkthrough: "w" } } as unknown as Question);
  assert.deepEqual(q.choices, [{ id: "A", text: "a" }]);
  assert.equal(q.explanation.walkthrough, "w");
  assert.deepEqual(q.explanation.choiceBreakdown, []);
  assert.ok(q.sourceFact.title);

  const s = repairRecord("sessions", { blockId: "b", items: { q1: { selected: "A" }, q2: null } } as unknown as Session);
  assert.equal(s.items.q1.selected, "A");
  assert.deepEqual(s.items.q2.struck, []);

  assert.equal(repairAll("notes", [null, { id: "n2" }] as unknown as Note[]).length, 1);
  const media = { id: "m" };
  assert.equal(repairRecord("media", media), media);
});

test("defaults are never shared between repaired records", () => {
  const [a, b] = repairAll("notes", [{ id: "a" }, { id: "b" }] as unknown as Note[]);
  a.flashcardIds.push("x");
  assert.deepEqual(b.flashcardIds, []);
});

test("old cards no longer claim to be guideline-verified", () => {
  assert.equal(repairRecord("flashcards", { id: "f", front: "Guideline-verified pearl (DKA)", back: "b", createdAt: 1 } as Flashcard).front, "AI-checked pearl (DKA)");
});

test("guideline links go to the official searches", () => {
  const both = guidelineSearchLinks("**Acute** asthma & steroids", "both").map((l) => l.href);
  assert.equal(both[0], "https://www.nice.org.uk/search?q=Acute%20asthma%20%26%20steroids");
  assert.equal(both.length, 3);
  assert.ok(guidelineSearchLinks("x", "us").every((l) => l.href.startsWith("https://pubmed.ncbi.nlm.nih.gov/")));
});

test("backup reminder: only with real history, no recent copy and no snooze", () => {
  const day = 86_400_000;
  const base = { records: 50, lastCopyAt: 0, snoozedUntil: 0, now: 100 * day };
  assert.equal(backupIsDue(base), true);
  assert.equal(backupIsDue({ ...base, records: 5 }), false);
  assert.equal(backupIsDue({ ...base, lastCopyAt: 95 * day }), false);
  assert.equal(backupIsDue({ ...base, lastCopyAt: 80 * day }), true);
  assert.equal(backupIsDue({ ...base, snoozedUntil: 101 * day }), false);
  assert.equal(newestCopyAt({ googleClientId: "", includeMediaInCore: true, syncedPdfIds: [], lastSyncAt: 5, fileSync: { mode: "file", autoSync: true, pollSeconds: 30, syncOnFocus: true, lastSavedAt: 9 } }, 7), 9);
});

test("a higher remember target brings cards back sooner", () => {
  const now = 1_800_000_000_000;
  const card = { ...newCard("q", "manual", now - 20 * 86_400_000), state: "review" as const, stability: 20, difficulty: 5, reps: 4, lastReview: now - 20 * 86_400_000 };
  const good = (desiredRetention: number) => previewIntervals(card, now, FSRS6, { ...DEFAULT_SCHEDULER, desiredRetention })[3];
  assert.ok(good(0.95) < good(0.9) && good(0.9) < good(0.8));
  assert.equal(previewIntervals(card, now)[3], good(0.9));
});

test("clearing old cache entries keeps films saved for offline use", async () => {
  await cacheSet(`${KEEP_PREFIX}film:a.jpg`, "data");
  await cacheSet("scan:1", "x");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await cachePrune(0), 1);
  assert.equal(await cacheGet(`${KEEP_PREFIX}film:a.jpg`), "data");
  assert.equal(await cacheGet("scan:1"), undefined);
});
