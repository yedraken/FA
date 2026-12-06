import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { expandCompact, matchTopicToDdx, mergeCatalog, normTerm, parseCustomDdxList, parseDdxMarkdown, splitItems, type CompactSchema } from "../src/lib/ward/ddxCatalog";
import { brier, missedMustNotMiss, normalizePanel, orderEfficiency, posttest, rollModifier, sameDiagnosis, sctItemCredit, sctScore, summarizeWardStats, thresholdDecision } from "../src/lib/ward/scoring";
import { mergeStudySnapshots, BACKUP_APP_ID, BACKUP_VERSION, parseStudySnapshot, type StudySnapshot } from "../src/lib/sync/backup";
import type { WardEncounter } from "../src/lib/ward/types";

const atlas = (JSON.parse(fs.readFileSync(path.join(__dirname, "../src/lib/data/ddxAtlas.json"), "utf8")) as CompactSchema[]).map(expandCompact);

test("built-in atlas: all 158 presenting complaints with ⚑ must-not-miss entries", () => {
  assert.equal(atlas.length, 158);
  const chest = atlas.find((s) => s.id === "ddx_chest-pain")!;
  assert.equal(chest.section, "Cardiovascular");
  assert.equal(chest.groups[0].label, "Cardiac – ischaemic");
  assert.ok(chest.buckets.mustNotMiss.some((e) => /aortic dissection/i.test(e.diagnosis)));
  assert.ok(!chest.groups.flatMap((g) => g.entries).some((e) => /[⚑✚]/.test(e.diagnosis)));
  const abd = atlas.find((s) => s.id === "ddx_acute-abdominal-pain")!;
  assert.ok(abd.causalLinks.some((l) => /pancreatitis/i.test(l.toCondition)), "curated DKA → pancreatitis domino attached");
});

test("separators inside brackets don't split an entry", () => {
  assert.deepEqual(splitItems("A (x · y) · B · C"), ["A (x · y)", "B", "C"]);
});

test("UK and US spellings fold together", () => {
  assert.equal(normTerm("Haemorrhage, oedema & tumour"), normTerm("hemorrhage edema tumor"));
  assert.equal(normTerm("Ménière's disease"), normTerm("meniere disease"));
});

test("topic matcher: DKA lights up the DDx lists it appears on, incl. abdominal pain and acid–base", () => {
  const m = matchTopicToDdx("Diabetic ketoacidosis: insulin deficiency and LPL", atlas, 30);
  const ids = m.map((x) => x.schema.id);
  for (const id of ["ddx_acute-abdominal-pain", "ddx_acid-base-blood-gases", "ddx_hyperglycemia-diabetic-emergencies"]) assert.ok(ids.includes(id), id);
  const abbr = matchTopicToDdx("DKA", atlas, 30).map((x) => x.schema.id);
  assert.ok(abbr.includes("ddx_acute-abdominal-pain"));
  const complaint = matchTopicToDdx("A man with acute abdominal pain", atlas)[0];
  assert.equal(complaint.schema.id, "ddx_acute-abdominal-pain");
  assert.equal(complaint.kind, "complaint");
});

test("custom DDx lists: simple headings + bullets, CSV and JSON", () => {
  const md = parseCustomDdxList("Syncope:\n- ! Aortic stenosis\n- Vasovagal\n- Long QT (must not miss)\n\nChest pain:\n- Mimics: GORD, costochondritis");
  assert.equal(md.length, 2);
  assert.equal(md[0].presentingProblem, "Syncope");
  assert.deepEqual(md[0].buckets.mustNotMiss.map((e) => e.diagnosis), ["Aortic stenosis", "Long QT"]);
  assert.deepEqual(md[1].groups[0].entries.map((e) => e.diagnosis), ["GORD", "costochondritis"]);
  const csv = parseCustomDdxList("complaint,diagnosis,must_not_miss\nHeadache,Subarachnoid haemorrhage,yes\nHeadache,Migraine,no");
  assert.equal(csv[0].buckets.mustNotMiss[0].diagnosis, "Subarachnoid haemorrhage");
  const json = parseCustomDdxList(JSON.stringify([{ presentingProblem: "Back pain", buckets: { mustNotMiss: ["Cauda equina"], common: ["Mechanical"] } }]));
  assert.equal(json[0].buckets.mustNotMiss[0].diagnosis, "Cauda equina");
  const atlasMd = parseDdxMarkdown("## Cardio\n\n### Chest pain\n- **Aorta:** ⚑ Aortic dissection · Costochondritis ✚");
  assert.equal(atlasMd.length, 1);
  assert.equal(atlasMd[0].groups[0].entries[1].diagnosis, "Costochondritis");
});

test("your edits win over the built-in complaint; hidden copies remove it", () => {
  const chest = atlas.find((s) => s.id === "ddx_chest-pain")!;
  const merged = mergeCatalog(atlas, [{ ...chest, presentingProblem: "Chest pain (mine)", origin: "user" }, { ...atlas[1], hidden: true }]);
  assert.equal(merged.length, 157);
  assert.equal(merged.find((s) => s.id === "ddx_chest-pain")!.presentingProblem, "Chest pain (mine)");
});

test("SCT aggregate scoring", () => {
  const item = { panel: [0, 1, 2, 6, 1] as [number, number, number, number, number] };
  assert.equal(sctItemCredit(item, 3), 1);
  assert.equal(sctItemCredit(item, 2), 2 / 6);
  assert.equal(sctItemCredit(item, 0), 0);
  assert.equal(sctScore([item, item], [3, null]), 50);
  assert.deepEqual(normalizePanel([0, 2, 4, 12, 2]), [0, 1, 2, 6, 1]);
  assert.equal(normalizePanel([1, 1, 1, 1, 1]).reduce((a, b) => a + b, 0), 10);
});

test("Bayes: odds × LR, Brier and test/treat thresholds", () => {
  assert.ok(Math.abs(posttest(0.2, 9) - 0.6923) < 0.001);
  assert.ok(Math.abs(posttest(0.5, 0.1) - 0.0909) < 0.001);
  assert.equal(brier(0.7, 0.4), 0.09);
  assert.equal(thresholdDecision(0.05, 0.1, 0.6), "stop");
  assert.equal(thresholdDecision(0.3, 0.1, 0.6), "test");
  assert.equal(thresholdDecision(0.8, 0.1, 0.6), "treat");
});

test("encounter checks: same diagnosis, missed must-not-miss, order efficiency, modifier dice", () => {
  assert.ok(sameDiagnosis("hypertriglyceridemic pancreatitis", "Acute hypertriglyceridaemic pancreatitis"));
  assert.ok(!sameDiagnosis("pancreatitis", "myocardial infarction"));
  assert.deepEqual(missedMustNotMiss({ ddx: { likely: [], mustNotMiss: ["Inferior MI", "Perforated ulcer"], mimics: [] } }, ["inferior myocardial infarction", "perforated peptic ulcer"]), ["Inferior MI"]);
  assert.equal(orderEfficiency([{ label: "Lipase", abnormal: true }, { label: "TSH" }], { keyActions: [] }), 50);
  assert.equal(rollModifier(0.1), "clean");
  assert.equal(rollModifier(0.4), "causal_domino");
  assert.equal(rollModifier(0.7), "multimorbid_collision");
  assert.equal(rollModifier(0.95), "framing_trap");
});

test("ward telemetry summary", () => {
  const base = { topic: "DKA", system: "Endocrine", exam: "step1", clockMin: 0, turns: [], orders: [], createdAt: 1, updatedAt: 2 } as const;
  const list = [
    { ...base, id: "a", mode: "disclosure", modifier: "causal_domino", status: "done", truth: { ddx: { likely: [], mustNotMiss: ["Pancreatitis", "MI"], mimics: [] }, secondaryDiagnosis: "Pancreatitis", title: "DKA" }, evaluation: { score: 80, diagnosisCorrect: true, caughtSecondary: true, missedMustNotMiss: ["MI"], efficiency: 60, safetyIssues: [], strengths: [], improvements: [], debrief: "" } },
    { ...base, id: "b", mode: "sct", modifier: "clean", status: "done", drill: { kind: "sct", vignette: "", items: [], answers: [], score: 70 } },
    { ...base, id: "c", mode: "bayesian", modifier: "clean", status: "done", drill: { kind: "bayesian", drill: {} as never, brier: 0.04 } },
  ] as unknown as WardEncounter[];
  const s = summarizeWardStats(list);
  assert.equal(s.encounters, 1);
  assert.equal(s.avgScore, 80);
  assert.equal(s.mustNotMissCatch, 50);
  assert.equal(s.secondaryCatch, 100);
  assert.equal(s.sctAvg, 70);
  assert.equal(s.bayesBrier, 0.04);
});

test("backup v6 merges ward stores; v5 backups load with empty ward data", () => {
  const snap = (o: Partial<StudySnapshot>): StudySnapshot => ({ app: BACKUP_APP_ID, version: BACKUP_VERSION, exportedAt: 1, blocks: [], questions: [], sessions: [], sources: [], cards: [], reviewLogs: [], notes: [], flashcards: [], tutorThreads: [], assets: [], media: [], pdfManifest: [], ...o });
  const enc = (id: string, updatedAt: number) => ({ id, updatedAt, mode: "sct", topic: id }) as unknown as WardEncounter;
  const { merged } = mergeStudySnapshots(snap({ wardEncounters: [enc("x", 1)] }), snap({ wardEncounters: [enc("x", 5), enc("y", 1)] }));
  assert.equal(merged.wardEncounters!.length, 2);
  assert.equal(merged.wardEncounters!.find((e) => e.id === "x")!.updatedAt, 5);
  const v5 = parseStudySnapshot({ app: BACKUP_APP_ID, version: 5, blocks: [] });
  assert.deepEqual(v5.ddxSchemas, []);
  assert.equal(BACKUP_VERSION, 6);
});

import { advanceClock, examineLocally, fmtClock, minutesToNextEvent, placeOrder, revealedFacts } from "../src/lib/ward/engine";
import { findResult } from "../src/lib/ward/orderCatalog";
import type { WardTruthSheet } from "../src/lib/ward/types";

const truth = {
  title: "DKA",
  vitals: { hr: 110, bp: "100/60", rr: 26, spo2: 98, temp: 37 },
  exam: [{ system: "Abdomen", finding: "Epigastric tenderness." }],
  results: [{ order: "Lipase / amylase", result: "Lipase 1,450 U/L", abnormal: true }, { order: "Arterial blood gas", result: "pH 7.12", abnormal: true }],
  clock: [{ atMin: 240, label: "Nurse page", event: "Pain worse", findings: ["BP 96/60"], expectedActions: [] }],
  keyActions: [],
} as unknown as WardTruthSheet;
const enc0 = { id: "e", mode: "disclosure", topic: "DKA", system: "Endocrine", exam: "step1", modifier: "clean", status: "active", truth, clockMin: 0, turns: [], orders: [], createdAt: 0, updatedAt: 0 } as unknown as WardEncounter;

test("encounter engine: exam by system, orders with turnaround, the clock and timed pages", () => {
  assert.equal(examineLocally(truth, "Abdomen"), "Epigastric tenderness.");
  assert.equal(examineLocally(truth, "Respiratory"), "Unremarkable.");
  let e = placeOrder(enc0, "Lipase / amylase");
  assert.equal(e.orders[0].readyAtMin, 60);
  assert.equal(e.orders[0].result, "Lipase 1,450 U/L");
  e = placeOrder(e, "Arterial blood gas"); // bedside: back straight away
  assert.ok(e.turns.some((t) => /pH 7.12/.test(t.reply)));
  e = placeOrder(e, "TSH / free T4");
  assert.equal(e.orders[2].result, "Within normal limits.");
  assert.equal(minutesToNextEvent(e), 60 - e.clockMin);
  e = advanceClock(e, 300);
  assert.ok(e.turns.some((t) => /Lipase 1,450/.test(t.reply)));
  assert.ok(e.turns.some((t) => /Nurse page — Pain worse/.test(t.reply)));
  assert.ok(revealedFacts(e).includes("BP 96/60"));
  const again = advanceClock(e, 10);
  assert.equal(again.turns.filter((t) => /Nurse page/.test(t.reply)).length, 1, "a page fires once");
  assert.equal(fmtClock(0, "trajectory_48h"), "Day 1 · 18:00");
  assert.equal(fmtClock(390, "trajectory_48h"), "Day 2 · 00:30");
});

test("regressions: DDx abbreviation precision, orderCatalog matching, scoring clamp, co-occurring clock events", () => {
  // Lowercase prose words like "mg", "all", "men", "ten", "hit" must not trigger medical abbreviations
  const prose = "A 30-year-old man hit his shin ten days ago; all patients received 500 mg paracetamol and could dress normally.";
  const falseHits = matchTopicToDdx(prose, atlas, 30);
  assert.ok(!falseHits.some((m) => m.entry && /myasthenia gravis|lymphoblastic|multiple endocrine|toxic epidermal|heparin/i.test(m.entry.diagnosis)), "prose words shouldn't false-match abbreviations");
  // Short standalone lowercase query ("dka") still works
  assert.ok(matchTopicToDdx("dka", atlas, 30).some((m) => m.schema.id === "ddx_acute-abdominal-pain"));

  // Order result matching must not confuse unrelated tests sharing generic words ("blood", "urine", "abdomen")
  const results = [
    { order: "Full blood count", result: "Hb 8.2 g/dL", abnormal: true },
    { order: "Urinalysis (dipstick + microscopy)", result: "3+ ketones", abnormal: true },
    { order: "Ultrasound abdomen (RUQ / renal)", result: "Gallstones", abnormal: true },
  ];
  assert.equal(findResult(results, "Blood cultures ×2", ["cultures"]), undefined);
  assert.equal(findResult(results, "Urine culture"), undefined);
  assert.equal(findResult(results, "CT abdomen/pelvis (contrast)", ["ct abdomen"]), undefined);
  assert.equal(findResult(results, "Full blood count", ["cbc", "fbc"])?.result, "Hb 8.2 g/dL");

  // Empty diagnoses don't match; mustNotMissCatch never goes negative
  assert.equal(sameDiagnosis("", ""), false);
  const stats = summarizeWardStats([
    {
      ...enc0,
      status: "done",
      truth: { ...truth, ddx: { likely: [], mustNotMiss: ["PE"], mimics: [] } },
      evaluation: { score: 50, diagnosisCorrect: false, missedMustNotMiss: ["PE", "MI", "Dissection"], efficiency: 50, safetyIssues: [], strengths: [], improvements: [], debrief: "" },
    },
  ]);
  assert.equal(stats.mustNotMissCatch, 0);

  // Two clock events at the same timestamp both fire once
  const dualTruth = {
    ...truth,
    exam: [{ system: "---", finding: "Noise" }, ...truth.exam],
    clock: [
      { atMin: 60, label: "Nurse", event: "Hypotension", findings: ["BP 80/50"], expectedActions: [] },
      { atMin: 60, label: "Lab", event: "Critical potassium", findings: ["K 6.8"], expectedActions: [] },
    ],
  } as unknown as WardTruthSheet;
  assert.equal(examineLocally(dualTruth, "Respiratory"), "Unremarkable.");
  const after = advanceClock({ ...enc0, truth: dualTruth }, 60);
  assert.equal(after.turns.filter((t) => t.kind === "system").length, 2);
});
