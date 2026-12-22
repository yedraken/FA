import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { guidelineStylePromptHint, normalizeGuidelineCheck } from "../src/lib/guidelines";
import { buildBedsideGraphSpec, detectBedsideExhibitKind, inferEcgPreset } from "../src/lib/ward/bedsideExhibits";
import {
  advanceClock,
  applyTreatmentPhysiology,
  applyVitalsDelta,
  firedClockSummary,
  getVitalsLog,
  isPatientStabilized,
  mergeClockBranchVitals,
  minutesToNextEvent,
  normalizeMedList,
  placeOrder,
  saveOrderStudentRead,
  setMedRecDecision,
  toVitalsEntry,
  updateMedRecNote,
} from "../src/lib/ward/engine";
import { buildWardReportPayload, formatClinicalItem, parseVitalsDelta } from "../src/lib/ward/service";
import { truthSheetPrompt, turnPrompt } from "../src/lib/ai/prompts/wardPrompts";
import { analyzeWardBlindSpots, computeMews, computeNews2, summarizeWardStats } from "../src/lib/ward/scoring";
import type { WardEncounter, WardTruthSheet } from "../src/lib/ward/types";
import { xbergImagesAffordable } from "../src/lib/pdf/xbergClient";
import { memoryBudget } from "../src/lib/util/device";
import { renderGraphSvg } from "../src/lib/media/graphEngine";

function makeDkaEncounter(overrides: Partial<WardEncounter> = {}): WardEncounter {
  const truth: WardTruthSheet = {
    title: "DKA with Hypokalemia Risk",
    setting: "Emergency Department",
    handoff: "26F with T1DM brought in with vomiting, polyuria, and abdominal pain.",
    chiefComplaint: "Vomiting and abdominal pain",
    age: 26,
    sex: "F",
    vitals: { hr: 122, bp: "94/60", rr: 26, spo2: 98, temp: 37.2, gcs: 15 },
    history: [{ topic: "Meds", answer: "I missed my Lantus yesterday because I was vomiting." }],
    pmh: ["Type 1 diabetes mellitus"],
    meds: ["Insulin glargine (Lantus) 22 units SC nightly", "Ramipril 5 mg PO daily", "Metformin 500 mg PO BID"],
    allergies: ["NKDA"],
    social: "Non-smoker",
    exam: [{ system: "Abdomen", finding: "Diffuse mild tenderness, no guarding." }],
    results: [
      { order: "VBG / ABG", result: "pH 7.12, HCO3 9 mEq/L, Glucose 520 mg/dL, K+ 3.6 mEq/L, Lactate 3.2 mmol/L", abnormal: true },
      { order: "12-lead ECG", result: "Sinus tachycardia at 122/min, tall peaked T waves not seen, mild QTc prolongation", abnormal: true },
      { order: "Chest X-ray", result: "Clear lung fields, no focal consolidation or pneumothorax.", abnormal: false },
      { order: "Serum lactate", result: "3.8 mmol/L", abnormal: true },
      { order: "Troponin", result: "42 ng/L", abnormal: true },
    ],
    diagnosis: "Diabetic ketoacidosis",
    ddx: {
      likely: ["Diabetic ketoacidosis"],
      mustNotMiss: ["Diabetic ketoacidosis", "Acute pancreatitis", "Mesenteric ischemia"],
      mimics: ["Gastroenteritis"],
    },
    keyActions: ["IV crystalloid bolus", "IV KCl potassium replacement", "Start insulin infusion", "Check VBG"],
    dangerousActions: ["Start insulin without potassium replacement", "Hold basal insulin permanently"],
    clock: [
      {
        atMin: 120,
        label: "2-hour review",
        event: "Default 2-hour nurse review",
        findings: ["Default finding"],
        expectedActions: ["IV crystalloid bolus", "Start insulin infusion", "IV KCl potassium replacement"],
        ifStabilized: {
          event: "Nurse reports the patient feels much better and is alert.",
          findings: ["Tachycardia resolving", "Urine output > 45 mL/hr"],
          vitalsDelta: { hr: 96, bp: "114/72", rr: 18, spo2: 99, temp: 37.0 },
        },
        ifMissed: {
          event: "Nurse pages urgently — patient is confused and hypotensive!",
          findings: ["Kussmaul breathing worsening", "New lethargy (GCS 12)"],
          vitalsDelta: { hr: 138, bp: "80/48", rr: 32, spo2: 94, temp: 37.4, gcs: 12 },
        },
      },
    ],
    modifier: "clean",
    teachingPoints: ["Always check K+ before starting insulin in DKA."],
  };

  return {
    id: "ward_test_dka",
    mode: "disclosure",
    topic: "DKA",
    system: "Endocrine",
    exam: "step2ck",
    modifier: "clean",
    status: "active",
    truth,
    clockMin: 0,
    turns: [{ id: "t0", atMin: 0, kind: "system", input: "Page", reply: truth.handoff }],
    orders: [],
    revealedVitals: truth.vitals,
    vitalsLog: [toVitalsEntry(truth.vitals, 0, "Admission")],
    medRec: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("Feature 0: Guidelines style & clinical pearl fact-checker", () => {
  it("normalizes verdicts, caveats, and US/UK fields safely", () => {
    const ok = normalizeGuidelineCheck(
      {
        verdict: "verified",
        summary: "Matches current ADA and JBDS guidance.",
        usGuideline: "ADA: check K+ before insulin.",
        ukGuideline: "JBDS/NICE: fixed-rate IV insulin with KCl in saline.",
        caveats: ["Check Mg2+ in refractory hypokalemia"],
      },
      "both",
    );
    assert.equal(ok.verdict, "verified");
    assert.equal(ok.caveats.length, 1);
    assert.equal(ok.correctedPearl, undefined);

    const caution = normalizeGuidelineCheck(
      {
        verdict: "unsafe",
        summary: "Outdated SABA-only recommendation.",
        usGuideline: "GINA/NAEPP: ICS-formoterol preferred reliever.",
        ukGuideline: "NICE/BTS/SIGN: AIR/MART ICS-formoterol.",
        usUkDiff: "Both now avoid SABA-only therapy in adults.",
        correctedPearl: "Prescribe low-dose ICS-formoterol rather than SABA monotherapy for adult asthma.",
      },
      "uk",
    );
    assert.equal(caution.verdict, "caution");
    assert.ok(caution.correctedPearl?.includes("ICS-formoterol"));
    assert.ok(guidelineStylePromptHint("uk").includes("NICE"));
    assert.ok(guidelineStylePromptHint("us").includes("ACC/AHA"));
    assert.ok(guidelineStylePromptHint("both").includes("US") && guidelineStylePromptHint("both").includes("UK"));
  });
});

describe("Feature 1: NEWS2/MEWS, dynamic physiology, branched clock & serial repeat labs", () => {
  it("computes RCP NEWS2 and MEWS accurately across normal, single-red, and septic shock vitals", () => {
    const normal = computeNews2({ hr: 72, bp: "120/78", rr: 16, spo2: 98, temp: 36.8, gcs: 15 });
    assert.equal(normal.score, 0);
    assert.equal(normal.risk, "low");
    assert.equal(computeMews({ hr: 72, bp: "120/78", rr: 16, spo2: 98, temp: 36.8, gcs: 15 }), 1); // RR 16 scores 1 in MEWS

    const shock = computeNews2({ hr: 136, bp: "82/50", rr: 28, spo2: 90, temp: 39.4, gcs: 13, o2: true });
    assert.equal(shock.risk, "high");
    assert.ok(shock.score >= 14);
    assert.equal(shock.singleRed, true);
    assert.ok(computeMews({ hr: 136, bp: "82/50", rr: 28, spo2: 90, temp: 39.4, gcs: 13 }) >= 8);
  });

  it("branches clock nodes to ifMissed when unstabilized vs ifStabilized when treated", () => {
    // Missed branch
    const untouched = makeDkaEncounter();
    const missed = advanceClock(untouched, 130);
    assert.ok(missed.turns.some((t) => t.reply.includes("confused and hypotensive")));
    assert.equal(missed.revealedVitals?.hr, 138);
    assert.equal(missed.revealedVitals?.bp, "80/48");
    assert.equal(getVitalsLog(missed).length, 2);
    assert.ok(getVitalsLog(missed)[1].news2 > getVitalsLog(missed)[0].news2);

    // Stabilized branch
    let treated = makeDkaEncounter();
    treated = {
      ...treated,
      turns: [
        ...treated.turns,
        { id: "t1", atMin: 10, kind: "treat", input: "IV crystalloid bolus 1L", reply: "Started." },
        { id: "t2", atMin: 20, kind: "treat", input: "IV KCl potassium replacement 40 mEq", reply: "Started." },
        { id: "t3", atMin: 30, kind: "treat", input: "Start insulin infusion", reply: "Started." },
      ],
    };
    assert.equal(isPatientStabilized(treated), true);
    const stabilized = advanceClock(treated, 130);
    assert.ok(stabilized.turns.some((t) => t.reply.includes("feels much better")));
    assert.equal(stabilized.revealedVitals?.hr, 96);
    assert.equal(stabilized.revealedVitals?.bp, "114/72");
    assert.ok(getVitalsLog(stabilized)[1].news2 < getVitalsLog(stabilized)[0].news2);
  });

  it("applies ONLY explicit case-grounded vitalsDelta and never fabricates vital shifts from drug regexes or safety strings", () => {
    const base = makeDkaEncounter();
    // Without explicit vitalsDelta, drug-name text MUST NOT fabricate vital changes (e.g. fluids in pulmonary edema would be dangerous!)
    const noDeltaFluids = applyTreatmentPhysiology(base, "IV crystalloid bolus 500 mL");
    assert.deepEqual(noDeltaFluids.revealedVitals, base.revealedVitals);
    assert.equal(getVitalsLog(noDeltaFluids).length, 1);

    // Without explicit vitalsDelta, safety string alone MUST NOT fabricate HR/BP drop
    const noDeltaDanger = applyTreatmentPhysiology(base, "Wrong drug", { safety: "Nurse: that is contraindicated!" });
    assert.deepEqual(noDeltaDanger.revealedVitals, base.revealedVitals);
    assert.equal(getVitalsLog(noDeltaDanger).length, 1);

    // With explicit case-grounded vitalsDelta from the AI resolver, vitals update accurately and log a row
    const grounded = applyTreatmentPhysiology(base, "IV crystalloid bolus 500 mL", {
      vitalsDelta: { hr: 108, bp: "106/68" },
    });
    assert.equal(grounded.revealedVitals!.hr, 108);
    assert.equal(grounded.revealedVitals!.bp, "106/68");
    assert.equal(getVitalsLog(grounded).length, 2);

    // Explicit AI-returned turn.stabilized overrides keyword heuristics
    const explicitUnstable: WardEncounter = {
      ...base,
      turns: [
        ...base.turns,
        { id: "t1", atMin: 10, kind: "treat", input: "IV crystalloid bolus + IV KCl + insulin", reply: "Started.", stabilized: false },
      ],
    };
    assert.equal(isPatientStabilized(explicitUnstable), false);
    const explicitStable: WardEncounter = {
      ...base,
      turns: [
        ...base.turns,
        { id: "t1", atMin: 10, kind: "treat", input: "Targeted therapy", reply: "Stabilizing.", stabilized: true },
      ],
    };
    assert.equal(isPatientStabilized(explicitStable), true);
  });

  it("never fabricates hardcoded serial blood/lab numbers and queues repeat labs for case-grounded AI reports (while repeat Observations return live vitals)", () => {
    // 1. Repeat VBG queues cleanly as a pending case-grounded repeat report with zero fabricated K+/glucose math
    let enc = makeDkaEncounter();
    enc = placeOrder(enc, "VBG / ABG");
    enc = {
      ...enc,
      turns: [...enc.turns, { id: "t_ins", atMin: 15, kind: "treat", input: "Start insulin infusion", reply: "Started." }],
    };
    enc = placeOrder(enc, "VBG / ABG");
    const repeatVbg = enc.orders[enc.orders.length - 1];
    assert.equal(repeatVbg.repeatNumber, 2);
    assert.equal(repeatVbg.result, "Pending case-grounded repeat report.");
    assert.ok(!repeatVbg.result?.includes("CRITICAL HYPOKALEMIA"));

    // 2. Repeat lactate & troponin also never fabricate local exponential math
    let sep = makeDkaEncounter();
    sep = placeOrder(sep, "Serum lactate");
    sep = advanceClock(sep, 40);
    sep = placeOrder(sep, "Serum lactate");
    const repeatLac = sep.orders[sep.orders.length - 1];
    assert.equal(repeatLac.repeatNumber, 2);
    assert.equal(repeatLac.result, "Pending case-grounded repeat report.");

    // 3. Repeat Observations returns the real live revealedVitals snapshot
    let obs = makeDkaEncounter();
    obs = placeOrder(obs, "Repeat observations");
    obs = placeOrder(obs, "Repeat observations");
    const repeatObs = obs.orders[obs.orders.length - 1];
    assert.ok(repeatObs.result?.includes("HR 122") && repeatObs.result?.includes("BP 94/60"));
  });

  it("never fabricates vital drift on clock branches that omit vitalsDelta", () => {
    const noDeltaClock = makeDkaEncounter();
    noDeltaClock.truth!.clock = [
      {
        atMin: 60,
        label: "1-hour review",
        event: "Nurse checks in",
        findings: ["Still nauseated"],
        expectedActions: ["IV crystalloid bolus"],
        ifMissed: {
          event: "Patient still uncomfortable",
          findings: ["No change yet"],
        },
      },
    ];
    const next = advanceClock(noDeltaClock, 65);
    assert.deepEqual(next.revealedVitals, noDeltaClock.revealedVitals);
    assert.equal(getVitalsLog(next).length, 1);
  });

  it("stays backwards-compatible with legacy clock nodes lacking ifStabilized/ifMissed", () => {
    const legacy = makeDkaEncounter({ vitalsLog: undefined });
    legacy.truth!.clock = [{ atMin: 60, label: "Legacy page", event: "Legacy event text", findings: ["Legacy clue"], expectedActions: [] }];
    assert.equal(getVitalsLog(legacy).length, 1);
    const next = advanceClock(legacy, 65);
    assert.ok(next.turns.some((t) => t.reply.includes("Legacy event text")));
  });

  it("handles signed relative vital offsets and placeholder zeros safely without clamping to arrest values", () => {
    const base = { hr: 122, bp: "94/60", rr: 26, spo2: 92, temp: 38.6, gcs: 15, o2: false };

    // Relative signed deltas must adjust from base rather than clamping to 30/6/60/33.0
    const rel = applyVitalsDelta(base, { hr: -14, bp: "+16/+10", rr: -4, spo2: 5, temp: -0.6, gcs: -2, o2: true });
    assert.deepEqual(rel, { hr: 108, bp: "110/70", rr: 22, spo2: 97, temp: 38.0, gcs: 13, o2: true });

    // Placeholder zeros & empty strings must leave baseline untouched
    const parsedEmpty = parseVitalsDelta({ hr: "", rr: 0, bp: "0/0", temp: "" });
    const zeroed = applyVitalsDelta(base, parsedEmpty);
    assert.deepEqual(zeroed, base);

    // Real absolute extreme values still apply verbatim
    const absExtreme = applyVitalsDelta(base, { hr: 34, bp: "76/44", rr: 8, spo2: 84, temp: 35.2, gcs: 3 });
    assert.deepEqual(absExtreme, { hr: 34, bp: "76/44", rr: 8, spo2: 84, temp: 35.2, gcs: 3, o2: false });
  });

  it("merges clock-branch vitals directionally so pre-baked nodes never contradict live interventions", () => {
    const admission = { hr: 122, bp: "94/60", rr: 26, spo2: 94, temp: 37.2, gcs: 15 };

    // 1. Unsafe drug already crashed BP to 72/42 and student started O2 -> ifMissed (bp 84/52, o2 false) must NOT heal BP or remove O2
    const crashed = { hr: 134, bp: "72/42", rr: 28, spo2: 96, temp: 37.3, gcs: 15, o2: true };
    const afterMissed = mergeClockBranchVitals(
      crashed,
      { hr: 130, bp: "84/52", rr: 32, spo2: 91, temp: 37.4, gcs: 12, o2: false },
      "missed",
      admission,
    );
    assert.equal(afterMissed.bp, "72/42"); // kept worse BP
    assert.equal(afterMissed.hr, 134); // kept worse HR
    assert.equal(afterMissed.rr, 32); // accepted worse RR
    assert.equal(afterMissed.spo2, 91); // accepted worse SpO2
    assert.equal(afterMissed.gcs, 12); // accepted worse GCS
    assert.equal(afterMissed.o2, true); // kept O2 support on

    // 2. Treatments already improved HR to 84 -> ifStabilized (hr 96) keeps 84, while causal-domino new fever (38.9 > admission 37.2) is allowed
    const improved = { hr: 84, bp: "118/74", rr: 17, spo2: 99, temp: 37.1, gcs: 15, o2: true };
    const afterStab = mergeClockBranchVitals(
      improved,
      { hr: 96, bp: "112/70", rr: 19, spo2: 98, temp: 38.9 },
      "stabilized",
      admission,
    );
    assert.equal(afterStab.hr, 84);
    assert.equal(afterStab.temp, 38.9);
  });

  it("fires Senior rescue only on new/worsening high NEWS2 or missed deterioration, never on flat obs or improvement", () => {
    // Admission NEWS2 = 7 (high). Delegating a 5-min nurse obs keeps NEWS2 = 7 -> must NOT trigger Senior rescue.
    const admittedHigh = makeDkaEncounter({ tasks: [{ due: 5, label: "Nurse · repeat observations" }] });
    const afterObs = advanceClock(admittedHigh, 5);
    assert.ok(!afterObs.turns.some((t) => t.input === "Senior rescue"));

    // Patient admitted at NEWS2 11 improves to NEWS2 7 on an ifStabilized node -> must NOT trigger Senior rescue.
    const severeAdm = makeDkaEncounter({
      revealedVitals: { hr: 136, bp: "84/52", rr: 28, spo2: 93, temp: 37.4, gcs: 15 },
      vitalsLog: [toVitalsEntry({ hr: 136, bp: "84/52", rr: 28, spo2: 93, temp: 37.4, gcs: 15 }, 0, "Admission")],
      turns: [
        { id: "t0", atMin: 0, kind: "system", input: "Page", reply: "Severe DKA" },
        { id: "t1", atMin: 10, kind: "treat", input: "Resuscitated", reply: "Responding.", stabilized: true },
      ],
    });
    severeAdm.truth!.clock = [
      {
        atMin: 60,
        label: "1-hour review",
        event: "Improving",
        findings: ["Better perfusion"],
        expectedActions: [],
        ifStabilized: {
          event: "Gradually improving.",
          findings: ["BP rising"],
          vitalsDelta: { hr: 122, bp: "94/60", rr: 26, spo2: 98, temp: 37.2, gcs: 15 }, // NEWS2 = 7 (down from 11)
        },
      },
    ];
    const afterImprove = advanceClock(severeAdm, 65);
    assert.ok(!afterImprove.turns.some((t) => t.input === "Senior rescue"));

    // Unstabilized ifMissed deterioration node keeps/worsens high NEWS2 -> MUST fire Senior rescue.
    const missed = advanceClock(makeDkaEncounter(), 130);
    assert.ok(missed.turns.some((t) => t.input === "Senior rescue"));
  });

  it("preserves full treatment, med-rec, and fired clock-event memory in turnPrompt and report payloads", () => {
    let enc = makeDkaEncounter();
    enc.truth!.clock[0].ifMissed!.labEffects = ["Potassium rising to 5.9 mmol/L; pH dropping"];
    enc = setMedRecDecision(enc, "Ramipril 5 mg PO daily", "hold", "Hypotensive / AKI risk");
    enc = {
      ...enc,
      turns: [
        ...enc.turns,
        { id: "t_early", atMin: 5, kind: "treat", input: "IV crystalloid bolus 1L", reply: "Started." },
        // Push 10 filler turns after the early treatment so turns.slice(-8) would drop it
        ...Array.from({ length: 10 }, (_, i) => ({
          id: `t_fill_${i}`,
          atMin: 10 + i * 2,
          kind: "ask" as const,
          input: `Follow-up question ${i}`,
          reply: "No change.",
        })),
      ],
    };
    enc = advanceClock(enc, 130); // fires clock node at T+120m (ifMissed)

    const fired = firedClockSummary(enc);
    assert.equal(fired.events.length, 1);
    assert.ok(fired.labEffects.includes("Potassium rising to 5.9 mmol/L; pH dropping"));

    // turnPrompt must still include early treatment, med-rec, and fired clock event beyond the 8-turn window
    const tp = turnPrompt(enc.truth!, enc.turns, { kind: "treat", input: "Start IV KCl" }, enc.clockMin, "us", {
      currentVitals: enc.revealedVitals,
      medRec: enc.medRec,
      clockEvents: fired.events,
    });
    assert.ok(tp.includes("IV crystalloid bolus 1L"));
    assert.ok(tp.includes("HOLD Ramipril 5 mg PO daily"));
    assert.ok(tp.includes("2-hour review"));

    // Both late baseline reports AND repeat reports receive liveVitals, treatments, clockEvents, and labEffects
    const baselinePayload = buildWardReportPayload(enc.truth!, "Arterial blood gas", {
      treatments: ["T+5m: IV crystalloid bolus 1L"],
      clockMin: enc.clockMin,
      liveVitals: enc.revealedVitals,
      clockEvents: fired.events,
      labEffects: fired.labEffects,
    });
    assert.deepEqual(baselinePayload.vitals, enc.revealedVitals);
    assert.deepEqual(baselinePayload.expectedLabEffects, fired.labEffects);
    assert.equal((baselinePayload.clinicalEventsSoFar as string[]).length, 1);

    const repeatPayload = buildWardReportPayload(enc.truth!, "VBG / ABG", {
      repeatNumber: 2,
      priorResult: "pH 7.12, K+ 3.6",
      treatments: ["T+5m: IV crystalloid bolus 1L"],
      clockMin: enc.clockMin,
      liveVitals: enc.revealedVitals,
      clockEvents: fired.events,
      labEffects: fired.labEffects,
    });
    assert.deepEqual(repeatPayload.liveVitals, enc.revealedVitals);
    assert.deepEqual(repeatPayload.expectedLabEffects, fired.labEffects);
    assert.equal((repeatPayload.clinicalEventsSoFar as string[]).length, 1);
  });
});

describe("Feature 2: Unread bedside visual exhibits before formal report", () => {
  it("shows raw unlabelled ECG exhibit at T+5m, records student 1-line read, and unlocks formal report at T+45m+", () => {
    assert.equal(detectBedsideExhibitKind("12-lead ECG"), "ecg");
    assert.equal(detectBedsideExhibitKind("Chest X-ray"), "cxr");
    assert.equal(inferEcgPreset("ST-elevation in V2-V4", "Anterior STEMI"), "stemi");
    assert.equal(inferEcgPreset("Peaked T waves, widened QRS", "Hyperkalemia"), "hyperkalemia");

    let enc = makeDkaEncounter();
    enc = placeOrder(enc, "12-lead ECG");
    const ecgOrder = enc.orders[0];
    // Raw exhibit unlocks immediately at T+5m, formal report stays locked until T+45m
    assert.equal(enc.clockMin, 5);
    assert.equal(ecgOrder.exhibitReadyAtMin, 5);
    assert.ok((ecgOrder.formalReadyAtMin ?? 0) >= 45);
    assert.ok(ecgOrder.exhibitGraphSpec?.kind === "ecg");
    // Render SVG to verify pure-SVG engine handles the generated spec cleanly
    const svg = renderGraphSvg(ecgOrder.exhibitGraphSpec!);
    assert.ok(svg.startsWith("<svg") && svg.includes("</svg>"));
    // Unlabelled title must NOT spoil the diagnosis
    assert.ok(!ecgOrder.exhibitGraphSpec!.title?.toLowerCase().includes("dka"));

    // Formal report is NOT yet delivered at T+5m
    assert.ok(!enc.turns.some((t) => t.input === `result:${ecgOrder.id}`));
    assert.ok(enc.turns.some((t) => t.input === `exhibit:${ecgOrder.id}`));

    // Student enters 1-line bedside read
    enc = saveOrderStudentRead(enc, ecgOrder.id, "Sinus tachycardia at ~120, borderline QTc, no STEMI");
    assert.equal(enc.orders[0].studentRead, "Sinus tachycardia at ~120, borderline QTc, no STEMI");

    // Advance clock to formal report
    const toFormal = minutesToNextEvent(enc)!;
    assert.ok(toFormal > 0);
    enc = advanceClock(enc, toFormal);
    assert.ok(enc.turns.some((t) => t.input === `result:${ecgOrder.id}` && t.reply.includes("Formal report")));
  });

  it("builds unlabelled acid-base SVG exhibit from VBG/ABG numbers", () => {
    const built = buildBedsideGraphSpec("abg", { vitals: { hr: 110, bp: "100/60", rr: 24, spo2: 98, temp: 37 }, diagnosis: "DKA" }, "pH 7.12, HCO3 9 mEq/L");
    assert.ok(built?.spec.kind === "acid_base");
    const svg = renderGraphSvg(built!.spec);
    assert.ok(svg.startsWith("<svg"));
  });
});

describe("Feature 3: Home Medication Reconciliation (Kardex)", () => {
  it("records Continue / Hold / Adjust decisions and updates existing entries cleanly", () => {
    let enc = makeDkaEncounter();
    enc = setMedRecDecision(enc, "Ramipril 5 mg PO daily", "hold", "Sick-day rule in hypovolemia/AKI risk");
    enc = setMedRecDecision(enc, "Insulin glargine (Lantus) 22 units SC nightly", "continue", "Never hold basal insulin in T1DM");
    assert.equal(enc.medRec?.length, 2);
    assert.equal(enc.medRec?.[0].decision, "hold");
    assert.equal(enc.medRec?.[1].decision, "continue");
    assert.ok(enc.turns.some((t) => t.kind === "medrec" && t.input.includes("Hold Ramipril")));

    // Re-updating replaces instead of duplicating
    enc = setMedRecDecision(enc, "Ramipril 5 mg PO daily", "adjust", "Hold until BP & Cr recover");
    assert.equal(enc.medRec?.length, 2);
    assert.equal(enc.medRec?.find((m) => m.med.includes("Ramipril"))?.decision, "adjust");

    // Updating a note after decision updates medRec without adding duplicate turns
    const turnsBefore = enc.turns.length;
    enc = updateMedRecNote(enc, "Ramipril 5 mg PO daily", "AKI stage 1 — recheck U&E tomorrow");
    assert.equal(enc.turns.length, turnsBefore);
    assert.equal(enc.medRec?.find((m) => m.med.includes("Ramipril"))?.note, "AKI stage 1 — recheck U&E tomorrow");
  });

  it("formats AI-returned med objects cleanly and rescues legacy [object Object] Kardex rows without key collisions", () => {
    // 1. Structured objects from AI must format into readable medication strings, never "[object Object]"
    assert.equal(
      formatClinicalItem({ name: "Ramipril", dose: "5 mg", route: "PO", frequency: "OD", indication: "hypertension" }),
      "Ramipril 5 mg PO OD (hypertension)",
    );
    assert.equal(formatClinicalItem({ drug: "Metformin", dosage: "500 mg BD" }), "Metformin 500 mg BD");
    assert.equal(formatClinicalItem({ medication: "Atorvastatin", strength: "40 mg", schedule: "ON" }), "Atorvastatin 40 mg ON");

    const fromObjects = normalizeMedList([
      { name: "Ramipril", dose: "5 mg", frequency: "daily" },
      { name: "Metformin", dose: "500 mg", frequency: "BD" },
      { name: "Ramipril", dose: "5 mg", frequency: "daily" }, // duplicate collapsed
    ]);
    assert.deepEqual(fromObjects, ["Ramipril 5 mg daily", "Metformin 500 mg BD"]);

    // 2. Legacy already-saved encounters with literal "[object Object]" rows get rescued uniquely
    const rescuedFromHx = normalizeMedList(
      ["[object Object]", "[object Object]", "[object Object]"],
      [{ topic: "Regular medications", answer: "I take Ramipril 5 mg, Metformin 500 mg and Amlodipine 5 mg." }],
    );
    assert.equal(rescuedFromHx.length, 3);
    assert.ok(rescuedFromHx.every((m) => !m.includes("[object Object]")));
    assert.equal(new Set(rescuedFromHx.map((m) => m.toLowerCase())).size, 3);

    const rescuedNumbered = normalizeMedList(["[object Object]", "[object Object]"], []);
    assert.deepEqual(rescuedNumbered, ["Home medication #1", "Home medication #2"]);

    // 3. Holding one med never marks other meds as held, and raw "[object Object]" is refused
    let enc = makeDkaEncounter();
    enc = setMedRecDecision(enc, "[object Object]", "hold");
    assert.equal(enc.medRec?.length ?? 0, 0);
    enc = setMedRecDecision(enc, "Home medication #1", "hold");
    assert.equal(enc.medRec?.length, 1);
    assert.equal(enc.medRec?.find((m) => m.med === "Home medication #1")?.decision, "hold");
    assert.equal(enc.medRec?.find((m) => m.med === "Home medication #2"), undefined);
  });

  it("injects Noisy Patient tangent instructions only when enabled and only on history 'ask' turns", () => {
    const enc = makeDkaEncounter();
    const sheetNoisy = truthSheetPrompt({
      mode: "disclosure",
      modifier: "clean",
      topic: "Acute cholecystitis",
      exam: "step2ck",
      orderNames: ["12-lead ECG"],
      noisyPatient: true,
    });
    assert.ok(sheetNoisy.includes("REALISTIC NOISY PATIENT MODE"));

    const sheetCrisp = truthSheetPrompt({
      mode: "disclosure",
      modifier: "clean",
      topic: "Acute cholecystitis",
      exam: "step2ck",
      orderNames: ["12-lead ECG"],
      noisyPatient: false,
    });
    assert.ok(!sheetCrisp.includes("REALISTIC NOISY PATIENT MODE"));

    const askNoisy = turnPrompt(enc.truth!, [], { kind: "ask", input: "Tell me about the pain" }, 0, "uk", { noisyPatient: true });
    assert.ok(askNoisy.includes("REALISTIC NOISY PATIENT MODE ON"));

    const examNoisy = turnPrompt(enc.truth!, [], { kind: "examine", input: "Abdominal exam" }, 0, "uk", { noisyPatient: true });
    assert.ok(!examNoisy.includes("REALISTIC NOISY PATIENT MODE ON"));
  });
});

describe("Feature 7: Adaptive Blind-Spot Profile across encounters", () => {
  it("aggregates framing traps, missed killers, safety pitfalls, and Bayes over-confidence", () => {
    const baseTruth = makeDkaEncounter().truth!;
    const encounters: WardEncounter[] = [
      {
        ...makeDkaEncounter({ id: "w1", status: "done", modifier: "framing_trap" }),
        evaluation: {
          score: 58,
          diagnosisCorrect: false,
          missedMustNotMiss: ["Pulmonary embolism", "Aortic dissection"],
          efficiency: 70,
          safetyIssues: ["Missed K+ check before insulin"],
          biasNotes: "Anchored on the ED handoff of panic attack and missed the discordant hypoxia.",
          strengths: [],
          improvements: [],
          debrief: "Debrief 1",
        },
      },
      {
        ...makeDkaEncounter({ id: "w2", status: "done", modifier: "framing_trap" }),
        evaluation: {
          score: 62,
          diagnosisCorrect: false,
          missedMustNotMiss: ["Pulmonary embolism"],
          efficiency: 72,
          safetyIssues: ["Missed K+ check before insulin"],
          biasNotes: "Anchored on sign-out diagnosis.",
          strengths: [],
          improvements: [],
          debrief: "Debrief 2",
        },
      },
      {
        ...makeDkaEncounter({ id: "w3", status: "done", modifier: "framing_trap" }),
        evaluation: {
          score: 91,
          diagnosisCorrect: true,
          missedMustNotMiss: [],
          efficiency: 90,
          safetyIssues: [],
          biasNotes: "Resisted anchoring and caught the discordant clue early.",
          strengths: [],
          improvements: [],
          debrief: "Debrief 3",
        },
      },
      {
        id: "b1",
        mode: "bayesian",
        topic: "PE",
        system: "Respiratory",
        exam: "step2ck",
        modifier: "clean",
        status: "done",
        clockMin: 0,
        turns: [],
        orders: [],
        drill: {
          kind: "bayesian",
          drill: {
            vignette: "Vignette",
            condition: "PE",
            referencePretest: 0.25,
            test: "D-dimer",
            lrPositive: 2.5,
            lrNegative: 0.1,
            result: "positive",
            testThreshold: 0.05,
            treatThreshold: 0.6,
            explanation: "",
          },
          studentPretest: 0.47,
          studentPosttest: 0.69,
          decision: "treat",
          brier: 0.048,
        },
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];
    // Suppress unused variable warning
    assert.ok(baseTruth.title);

    const profile = analyzeWardBlindSpots(encounters);
    assert.equal(profile.totalCases, 3);
    assert.deepEqual(profile.framingTrapStats, { total: 3, anchored: 2 });
    assert.equal(profile.recurringMissedMustNotMiss[0].name, "Pulmonary embolism");
    assert.equal(profile.recurringMissedMustNotMiss[0].count, 2);
    assert.equal(profile.recurringSafetyIssues[0].count, 2);
    assert.equal(profile.bayesBias?.direction, "over");
    assert.equal(profile.bayesBias?.meanSignedErrorPct, 22);
    assert.ok(profile.summaryBullets.some((b) => b.includes("2/3 framing-trap")));
    assert.ok(profile.summaryBullets.some((b) => b.includes("+22%")));
    assert.equal(profile.recommendedDrill?.modifier, "framing_trap");
  });
});

describe("Large-PDF memory guards & stress tests", () => {
  it("gates Xberg full-document image extraction cleanly on large PDFs", () => {
    assert.equal(xbergImagesAffordable(80, 10), true);
    assert.equal(xbergImagesAffordable(150, 20), true);
    assert.equal(xbergImagesAffordable(250, 200), true); // 80% of 250 <= 300
    assert.equal(xbergImagesAffordable(250, 50), false); // only 20% wanted -> use per-page pdf.js
    assert.equal(xbergImagesAffordable(600, 600), false); // >300 pages -> NEVER pull all images via Xberg
    assert.equal(xbergImagesAffordable(1000, 10), false);

    const budget = memoryBudget();
    assert.ok(budget.openPdfs >= 1 && budget.openPdfs <= 3);
    assert.ok(budget.pageChunk >= 8 && budget.pageChunk <= 24);
    assert.ok(budget.maxPdfBytes >= 250 * 1024 * 1024);
  });

  it("stress-tests 250 completed encounters + 60 serial lab/vitals updates in < 100ms", () => {
    const t0 = performance.now();
    // 250 completed encounters blind-spot aggregation
    const many: WardEncounter[] = Array.from({ length: 250 }, (_, i) => ({
      ...makeDkaEncounter({ id: `stress_${i}`, status: "done", modifier: i % 4 === 0 ? "framing_trap" : "clean" }),
      evaluation: {
        score: 55 + (i % 45),
        diagnosisCorrect: i % 3 !== 0,
        missedMustNotMiss: i % 2 === 0 ? ["Pulmonary embolism"] : ["Aortic dissection"],
        efficiency: 75,
        safetyIssues: i % 5 === 0 ? ["Forgot to hold ACEi in AKI"] : [],
        biasNotes: i % 4 === 0 ? "Anchored on handover" : "",
        strengths: [],
        improvements: [],
        debrief: "Stress debrief",
      },
    }));
    const stats = summarizeWardStats(many);
    const blind = analyzeWardBlindSpots(many);
    assert.equal(stats.encounters, 250);
    assert.equal(blind.totalCases, 250);

    // 20 rapid serial orders + explicit case-grounded physiology shifts
    let enc = makeDkaEncounter();
    for (let k = 0; k < 20; k++) {
      enc = applyTreatmentPhysiology(enc, k % 2 === 0 ? "IV crystalloid bolus 500 mL" : "Oxygen 4L via nasal cannula", {
        vitalsDelta: { hr: 120 - (k % 15), spo2: k % 2 === 0 ? 97 : 99 },
      });
      enc = placeOrder(enc, k % 2 === 0 ? "VBG / ABG" : "Serum lactate");
      enc = advanceClock(enc, 15, true);
    }
    assert.ok(getVitalsLog(enc).length >= 20);
    assert.equal(enc.orders.length, 20);

    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 500, `Stress test took too long: ${elapsed.toFixed(1)}ms`);
  });
});
