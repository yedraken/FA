import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { sortPdfDocs } from "../src/lib/db/qbankDb";
import {
  dismissBackgroundJob,
  getMediaFindRuntime,
  getMediaFindSession,
  getReviewBatchRuntime,
  getReviewBatchSession,
  getSvgCreatorRuntime,
  getSvgCreatorSession,
  getWardRuntime,
  getWardSession,
  resetMediaFindSession,
  resetReviewBatchSession,
  resetSvgCreatorSession,
  resetWardSession,
  updateMediaFindSession,
  updateReviewBatchSession,
  updateSvgCreatorSession,
  updateWardSession,
  upsertBackgroundJob,
} from "../src/lib/jobs/jobStore";
import { computeReorderedPdfIds } from "../src/lib/pdf/pdfLibrary";
import { wardGradePrompt } from "../src/lib/ai/prompts/wardPrompts";
import {
  SPEED_DRILL_MAX_ASK,
  SPEED_DRILL_MAX_EXAM,
  annotateTurnSignals,
  auditHistoryAndExamCoverage,
  buildGapFlashcards,
  buildIllnessScript,
  clearMedRecDecision,
  commitPreTestDdx,
  computeComplaintMastery,
  placeOrder,
  preTestGateStatus,
  resolveWardHubTarget,
  setMedRecDecision,
  speedDrillQuota,
  submitTriageWarmup,
} from "../src/lib/ward/engine";
import { analyzeWardBlindSpots, summarizeWardStats } from "../src/lib/ward/scoring";
import type { SyndromeDdxSchema, WardEncounter, WardTruthSheet } from "../src/lib/ward/types";

function makeRichTruth(overrides: Partial<WardTruthSheet> = {}): WardTruthSheet {
  return {
    title: "Pulmonary Embolism",
    setting: "Emergency Department",
    handoff: "54F brought in with sudden pleuritic chest pain and shortness of breath starting 3 hours ago.",
    chiefComplaint: "Acute chest pain and dyspnoea",
    age: 54,
    sex: "F",
    vitals: { hr: 118, bp: "94/62", rr: 26, spo2: 91, temp: 37.3, gcs: 15 },
    history: [
      { topic: "Recent surgery / immobilization", answer: "I had a total knee replacement 10 days ago.", highYield: true, discriminates: "Strongly favors PE/DVT over ACS or pneumonia", category: "risk" },
      { topic: "Pleuritic quality", answer: "It's sharp and stabs worse when I take a deep breath.", highYield: true, discriminates: "Pleuritic pain splits PE/pericarditis from crushing ACS", category: "positive" },
      { topic: "Unilateral leg swelling", answer: "My right calf has felt tight and swollen for two days.", highYield: true, discriminates: "Points to DVT source of thromboembolism", category: "positive" },
      { topic: "Fever / productive cough", answer: "No fevers, chills, or phlegm.", highYield: true, discriminates: "Helps rule out lobar pneumonia", category: "negative" },
      { topic: "Regular medications", answer: "Just amlodipine; I stopped my blood thinner injections early.", highYield: false, category: "background" },
    ],
    pmh: ["Hypertension", "Recent right TKR"],
    meds: ["Amlodipine 5mg OD"],
    allergies: ["NKDA"],
    social: "Non-smoker",
    exam: [
      { system: "Respiratory", finding: "Clear lungs bilaterally despite hypoxia", highYield: true, discriminates: "Hypoxia with clear lungs is classic for PE" },
      { system: "Extremities / legs", finding: "Right calf 3.5 cm larger than left, tender", highYield: true, discriminates: "Bedside sign of DVT" },
      { system: "Cardiovascular", finding: "Tachycardic, normal heart sounds, no murmurs", highYield: false },
    ],
    results: [
      { order: "D-dimer", result: "2,450 ng/mL (markedly elevated)", abnormal: true },
      { order: "ECG (12-lead)", result: "Sinus tachycardia 118 bpm, S1Q3T3 pattern", abnormal: true },
      { order: "CT pulmonary angiogram (CTPA)", result: "Large saddle embolus with RV strain", abnormal: true },
    ],
    diagnosis: "Pulmonary embolism",
    ddx: {
      likely: ["Pulmonary embolism", "Acute coronary syndrome"],
      mustNotMiss: ["Pulmonary embolism", "Aortic dissection", "Tension pneumothorax", "Acute coronary syndrome"],
      mimics: ["Pneumonia", "Pericarditis"],
    },
    keyActions: ["Check Wells score & CTPA", "Start therapeutic anticoagulation", "Assess RV strain / haemodynamic stability"],
    dangerousActions: ["Discharge with oral antibiotics for presumed pneumonia"],
    clock: [],
    modifier: "framing_trap",
    modifierDetail: "Triage labeled 'probable chest infection', but clear lungs + post-TKR calf swelling point to PE.",
    teachingPoints: [
      "Hypoxia with clear chest auscultation + recent orthopedic surgery = PE until proven otherwise.",
      "Submassive/massive PE requires urgent RV strain assessment and anticoagulation.",
    ],
    hxFramework: [
      { domain: "VTE Risk Factors", mustAsk: "Recent surgery, immobility, malignancy, estrogen, prior DVT/PE?", whyItMatters: "Drives Wells pre-test probability for PE" },
      { domain: "Pain Character & Radiation", mustAsk: "Sudden tearing to back vs pleuritic vs exertional pressure?", whyItMatters: "Splits dissection, PE, and ACS" },
    ],
    mimicMatrix: [
      { diagnosis: "Pulmonary embolism", historyPivot: "Sudden pleuritic pain + recent surgery/immobility", bedsideExam: "Hypoxia with clear lungs + unilateral calf swelling", firstTest: "CTPA (or V/Q)", wardTrap: "Dismissing normal CXR as reassuring" },
      { diagnosis: "Aortic dissection", historyPivot: "Maximal-at-onset tearing pain radiating to back", bedsideExam: "Pulse/BP differential >20 mmHg between arms", firstTest: "CT aortogram", wardTrap: "Giving anticoagulation/thrombolytics before ruling out dissection" },
      { diagnosis: "Pneumonia", historyPivot: "Subacute fever, rigors, purulent sputum", bedsideExam: "Focal crackles, bronchial breathing, dullness", firstTest: "CXR showing focal consolidation", wardTrap: "Anchoring on mild tachycardia/dyspnoea without fever" },
    ],
    whatIfPivots: [
      { twist: "BP drops to 76/48 with JVP elevated and tracheal deviation to the left", newLeading: "Tension pneumothorax", firstAction: "Immediate needle thoracostomy / finger thoracostomy", why: "Obstructive shock with tracheal shift requires immediate decompression before imaging" },
      { twist: "Pain is ripping into the interscapular back with 30 mmHg BP difference between arms", newLeading: "Type A aortic dissection", firstAction: "IV esmolol/labetalol + emergent CT aortogram", why: "Anticoagulating dissection is fatal; reduce shear stress first" },
    ],
    topThreeQuestions: [
      "Have you had any recent surgery, immobility, cancer, or leg swelling?",
      "Is the pain sharp/pleuritic or tearing to your back?",
      "Have you had any fever, cough, or haemoptysis?",
    ],
    ...overrides,
  };
}

function makeEncounter(overrides: Partial<WardEncounter> = {}): WardEncounter {
  const truth = overrides.truth ?? makeRichTruth();
  return {
    id: "ward_test_1",
    mode: "disclosure",
    topic: "Pulmonary embolism",
    system: "Respiratory",
    exam: "step2ck",
    modifier: truth.modifier,
    status: "active",
    truth,
    clockMin: 0,
    turns: [{ id: "t0", atMin: 0, kind: "system", input: "Page", reply: truth.handoff }],
    orders: [],
    revealedVitals: truth.vitals,
    vitalsLog: [],
    medRec: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("Ward Learning Overhaul (#1-#14) — Core & Edge-Case Stress Tests", () => {
  it("#1 auditHistoryAndExamCoverage detects asked vs missed high-yield Hx & Exam + handles aliases & legacy truth sheets", () => {
    const truth = makeRichTruth();
    const enc = makeEncounter({
      turns: [
        { id: "t0", atMin: 0, kind: "system", input: "Page", reply: truth.handoff },
        { id: "t1", atMin: 2, kind: "ask", input: "Have you had any recent surgery or immobilization?", reply: "Knee replacement 10 days ago.", revealed: ["Total knee replacement 10 days ago"] },
        { id: "t2", atMin: 4, kind: "ask", input: "Any fever or cough?", reply: "No fevers, chills, or phlegm.", revealed: ["No fever or cough"] },
        { id: "t3", atMin: 6, kind: "examine", input: "Respiratory", reply: "Clear lungs bilaterally despite hypoxia", revealed: ["Respiratory: Clear lungs"] },
      ],
    });

    const audit = auditHistoryAndExamCoverage(truth, enc.turns);
    assert.equal(audit.history.asked.some((h) => h.topic.includes("surgery")), true);
    assert.equal(audit.history.asked.some((h) => h.topic.includes("Fever")), true);
    assert.equal(audit.history.missed.some((h) => h.topic.includes("leg swelling")), true);
    assert.equal(audit.exam.done.some((e) => e.system === "Respiratory"), true);
    assert.equal(audit.exam.missed.some((e) => e.system.includes("legs")), true);
    // 4 high-yield Hx + 2 high-yield Exam = 6 total; caught 2 Hx + 1 Exam = 3/6 = 50%
    assert.equal(audit.highYieldTotal, 6);
    assert.equal(audit.highYieldAsked, 3);
    assert.equal(audit.highYieldHitRate, 50);

    // Legacy truth sheet without highYield flags + system alias ("CVS" matched by "Cardiovascular")
    const legacyTruth = makeRichTruth({
      history: [
        { topic: "Onset", answer: "Started suddenly." },
        { topic: "Smoking", answer: "20 pack-years." },
      ],
      exam: [
        { system: "CVS", finding: "Harsh systolic murmur" },
        { system: "Abdomen", finding: "Unremarkable." },
      ],
    });
    const legacyAudit = auditHistoryAndExamCoverage(legacyTruth, [
      { id: "e1", atMin: 1, kind: "examine", input: "Cardiovascular", reply: "Harsh systolic murmur" },
    ]);
    assert.equal(legacyAudit.exam.done.length, 1);
    assert.equal(legacyAudit.exam.done[0].system, "CVS");
    assert.equal(legacyAudit.highYieldTotal, 3); // 2 Hx + 1 abnormal Exam
    assert.equal(legacyAudit.highYieldAsked, 1);

    // Edge case: 0 turns, empty history/exam
    const emptyAudit = auditHistoryAndExamCoverage(makeRichTruth({ history: [], exam: [] }), []);
    assert.equal(emptyAudit.highYieldTotal, 0);
    assert.equal(emptyAudit.highYieldHitRate, 100);
  });

  it("#3 Pre-Test DDx Gate locks orders by default, unlocks on commit, rejects blank, and bypasses when OFF/speed_hx/done", () => {
    const enc = makeEncounter();
    const initial = preTestGateStatus(enc);
    assert.equal(initial.gated, true);
    assert.equal(initial.unlocked, false);

    // Rejects all-blank pre-test commit
    const unchanged = commitPreTestDdx(enc, { leading: "   ", mustNotMiss: "", mimic: "GERD" });
    assert.equal(unchanged, enc);

    // Valid commit unlocks gate and adds a note turn
    const locked = commitPreTestDdx(enc, { leading: "Pulmonary embolism", mustNotMiss: "Aortic dissection", mimic: "Pneumonia" });
    assert.equal(preTestGateStatus(locked).unlocked, true);
    assert.equal(locked.preTestDdx?.leading, "Pulmonary embolism");
    assert.equal(locked.turns.at(-1)?.kind, "note");

    // Bypassed when reasoningGateEnabled === false, mode === "speed_hx", or status === "done"
    assert.equal(preTestGateStatus(makeEncounter({ reasoningGateEnabled: false })).unlocked, true);
    assert.equal(preTestGateStatus(makeEncounter({ mode: "speed_hx" })).gated, false);
    assert.equal(preTestGateStatus(makeEncounter({ status: "done" })).unlocked, true);
  });

  it("#7 Hypothesis-Linked Ordering attaches clean hypothesis and ignores blank whitespace", () => {
    const enc = makeEncounter();
    const withHyp = placeOrder(enc, "D-dimer", "  Pulmonary embolism  ");
    assert.equal(withHyp.orders[0].hypothesis, "Pulmonary embolism");
    assert.match(withHyp.turns.find((t) => t.kind === "order")!.input, /ruling in\/out: Pulmonary embolism/i);

    const noHyp = placeOrder(enc, "D-dimer", "   ");
    assert.equal(noHyp.orders[0].hypothesis, undefined);
  });

  it("#8 Live Illness Script Builder categorizes facts & extracts clinical semantic qualifiers cleanly", () => {
    const enc = makeEncounter({
      turns: [
        { id: "t0", atMin: 0, kind: "system", input: "Page", reply: "54F acute pleuritic chest pain" },
        {
          id: "t1",
          atMin: 2,
          kind: "ask",
          input: "Tell me more",
          reply: "Started 3 hours ago, sharp pleuritic pain, no fever, post-op total knee replacement.",
          revealed: [
            "Started suddenly 3 hours ago",
            "Sharp pleuritic chest pain",
            "No fever or cough",
            "PMH: recent surgery (total knee replacement)",
          ],
        },
        { id: "t2", atMin: 4, kind: "examine", input: "Extremities / legs", reply: "Unilateral right calf swelling" },
        { id: "t3", atMin: 6, kind: "examine", input: "Abdomen", reply: "Unremarkable." },
      ],
    });
    const script = buildIllnessScript(enc);
    assert.ok(script.tempoAndOnset.some((x) => /3 hours ago/i.test(x)));
    assert.ok(script.keyPositives.some((x) => /pleuritic/i.test(x)));
    assert.ok(script.pertinentNegatives.some((x) => /no fever/i.test(x)));
    assert.ok(script.pertinentNegatives.some((x) => /abdomen exam unremarkable/i.test(x)));
    assert.ok(script.risksAndBackground.some((x) => /recent surgery/i.test(x)));
    assert.ok(script.examAndVitals.some((x) => /calf swelling/i.test(x)));
    assert.ok(script.qualifiers.includes("Tachycardic"));
    assert.ok(script.qualifiers.includes("Hypotensive"));
    assert.ok(script.qualifiers.includes("Hypoxic"));
    assert.ok(script.qualifiers.includes("Pleuritic"));

    // Empty encounter edge case
    const emptyScript = buildIllnessScript(makeEncounter({ turns: [], revealedVitals: undefined, truth: undefined }));
    assert.deepEqual(emptyScript.keyPositives, []);
  });

  it("#11 annotateTurnSignals merges AI grader tags with deterministic fallbacks and handles out-of-bounds indices", () => {
    const enc = makeEncounter({
      turns: [
        { id: "t0", atMin: 0, kind: "system", input: "Page", reply: "Handover" },
        { id: "t1", atMin: 2, kind: "ask", input: "Recent surgery?", reply: "Yes, knee replacement.", revealed: ["Knee replacement 10d ago"] },
        { id: "t2", atMin: 4, kind: "ask", input: "Recent surgery?", reply: "Yes, knee replacement." }, // duplicate -> low_yield
        { id: "t3", atMin: 6, kind: "treat", input: "Discharge home on oral amoxicillin", reply: "Nurse questions discharge", safety: "Unsafe discharge of hypoxic unstable patient" },
      ],
      evaluation: {
        score: 55,
        diagnosisCorrect: false,
        missedMustNotMiss: ["Aortic dissection"],
        efficiency: 60,
        safetyIssues: ["Attempted unsafe discharge"],
        strengths: [],
        improvements: [],
        debrief: "Review PE.",
        turnSignals: [
          { turnIndex: 1, signal: "pivot", reason: "Uncovered major VTE risk factor" },
          { turnIndex: 999, signal: "pivot", reason: "Out of bounds must not crash" },
        ],
      },
    });
    const sigs = annotateTurnSignals(enc);
    assert.equal(sigs.t1.signal, "pivot");
    assert.equal(sigs.t1.reason, "Uncovered major VTE risk factor");
    assert.equal(sigs.t2.signal, "low_yield");
    assert.equal(sigs.t3.signal, "anchoring");
    assert.equal(sigs.t0, undefined);
  });

  it("#5 buildGapFlashcards builds targeted cards for missed Hx, Exam, Must-Not-Miss, Mimic Contrast, and Safety Traps", () => {
    const enc = makeEncounter({
      status: "done",
      turns: [{ id: "t0", atMin: 0, kind: "system", input: "Page", reply: "Handover" }],
      evaluation: {
        score: 48,
        diagnosisCorrect: false,
        missedMustNotMiss: ["Aortic dissection"],
        efficiency: 40,
        safetyIssues: ["Never discharge hypoxic tachycardic post-op patient without excluding PE"],
        strengths: [],
        improvements: [],
        debrief: "Review PE.",
      },
    });
    const cards = buildGapFlashcards(enc, "ward_dominoes");
    assert.ok(cards.length >= 4 && cards.length <= 6);
    assert.ok(cards.some((c) => c.gapKind === "missed_hx"));
    assert.ok(cards.some((c) => c.gapKind === "missed_exam"));
    assert.ok(cards.some((c) => c.gapKind === "missed_mnm" && /CT aortogram/i.test(c.back)));
    assert.ok(cards.some((c) => c.gapKind === "mimic_contrast"));
    assert.ok(cards.some((c) => c.gapKind === "safety_trap"));

    // Fallback to teaching pearls when student got everything right and missed nothing
    const perfectEnc = makeEncounter({
      status: "done",
      truth: makeRichTruth({ history: [], exam: [], mimicMatrix: [], modifier: "clean" }),
      evaluation: {
        score: 98,
        diagnosisCorrect: true,
        missedMustNotMiss: [],
        efficiency: 95,
        safetyIssues: [],
        strengths: ["Sharp"],
        improvements: [],
        debrief: "Great job.",
      },
    });
    const pearlCards = buildGapFlashcards(perfectEnc, "clinical_pearls");
    assert.ok(pearlCards.length >= 2);
    assert.equal(pearlCards[0].gapKind, "pearl");

    // Missing truth edge case
    assert.deepEqual(buildGapFlashcards(makeEncounter({ truth: undefined })), []);
  });

  it("#12 Speed Drill quota enforces 5 Hx + 2 Exam caps, forbids orders, and feeds Ward stats", () => {
    const turns = [
      { id: "t0", atMin: 0, kind: "system" as const, input: "Page", reply: "Handover" },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, atMin: i, kind: "ask" as const, input: `Q${i}`, reply: "A" })),
      ...Array.from({ length: 2 }, (_, i) => ({ id: `e${i}`, atMin: i, kind: "examine" as const, input: `Sys${i}`, reply: "Ok" })),
    ];
    const speedEnc = makeEncounter({
      mode: "speed_hx",
      status: "done",
      turns,
      evaluation: {
        score: 88,
        diagnosisCorrect: true,
        missedMustNotMiss: [],
        efficiency: 90,
        safetyIssues: [],
        strengths: [],
        improvements: [],
        debrief: "Fast!",
      },
    });
    const q = speedDrillQuota(speedEnc);
    assert.equal(q.active, true);
    assert.equal(q.askMax, SPEED_DRILL_MAX_ASK);
    assert.equal(q.examMax, SPEED_DRILL_MAX_EXAM);
    assert.equal(q.askLeft, 0); // clamped at 0 even with 6 ask turns
    assert.equal(q.examLeft, 0);
    assert.equal(q.ordersAllowed, false);
    assert.equal(q.complete, true);

    const stats = summarizeWardStats([speedEnc]);
    assert.equal(stats.encounters, 1);
    assert.equal(stats.avgScore, 88);
    assert.equal(analyzeWardBlindSpots([speedEnc]).totalCases, 1);
  });

  it("#13 computeComplaintMastery scales to 150+ schemas & 120 encounters and prioritizes unseen must-not-miss", () => {
    const catalog: SyndromeDdxSchema[] = [
      {
        id: "ddx_chest_pain",
        presentingProblem: "Acute chest pain",
        aliases: ["Chest pain"],
        system: "Cardiovascular",
        groups: [],
        buckets: {
          mustNotMiss: [{ diagnosis: "Pulmonary embolism", mustNotMiss: true }, { diagnosis: "Aortic dissection", mustNotMiss: true }],
          common: [{ diagnosis: "GERD" }, { diagnosis: "Costochondritis" }],
          metabolicOrSystemicMimics: [],
        },
        causalLinks: [],
        keyPivotQuestions: [],
        origin: "seed",
        updatedAt: 1,
      },
      ...Array.from({ length: 150 }, (_, i) => ({
        id: `ddx_extra_${i}`,
        presentingProblem: `Complaint ${i}`,
        aliases: [],
        system: "Multisystem" as const,
        groups: [],
        buckets: {
          mustNotMiss: [{ diagnosis: `Killer ${i}`, mustNotMiss: true }],
          common: [{ diagnosis: `Common ${i}` }],
          metabolicOrSystemicMimics: [],
        },
        causalLinks: [],
        keyPivotQuestions: [],
        origin: "seed" as const,
        updatedAt: 1,
      })),
    ];

    const encs: WardEncounter[] = [
      makeEncounter({
        id: "w_pe_ok",
        status: "done",
        truth: makeRichTruth({ diagnosis: "Pulmonary embolism", seededDdxId: "ddx_chest_pain" }),
        evaluation: { score: 90, diagnosisCorrect: true, missedMustNotMiss: [], efficiency: 90, safetyIssues: [], strengths: [], improvements: [], debrief: "ok" },
      }),
      ...Array.from({ length: 119 }, (_, i) =>
        makeEncounter({
          id: `w_bulk_${i}`,
          status: "done",
          truth: makeRichTruth({ diagnosis: `Killer ${i % 30}`, seededDdxId: `ddx_extra_${i % 30}` }),
          evaluation: { score: 80, diagnosisCorrect: true, missedMustNotMiss: [], efficiency: 80, safetyIssues: [], strengths: [], improvements: [], debrief: "ok" },
        }),
      ),
    ];

    // Best of three, so a busy CI machine can't fail it but a real slowdown still does
    let rows = computeComplaintMastery(encs, catalog);
    let elapsed = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      rows = computeComplaintMastery(encs, catalog);
      elapsed = Math.min(elapsed, performance.now() - t0);
    }
    assert.ok(elapsed < 250, `Expected mastery calc < 250ms, got ${elapsed}ms`);

    const cp = rows.find((r) => r.schemaId === "ddx_chest_pain")!;
    assert.equal(cp.nailedCount, 1);
    assert.equal(cp.mustNotMissNailed, 1);
    assert.equal(cp.mustNotMissTotal, 2);
    // Next unseen must prioritize the remaining must-not-miss ("Aortic dissection") over GERD!
    assert.equal(cp.nextUnseenEtiology, "Aortic dissection");
  });

  it("#14 submitTriageWarmup trims blanks, caps at 3 questions, and ignores empty submission", () => {
    const enc = makeEncounter();
    assert.equal(submitTriageWarmup(enc, ["  ", "", ""]), enc);
    const saved = submitTriageWarmup(enc, [" Onset? ", " Recent surgery? ", " Leg swelling? ", " Extra 4th "]);
    assert.deepEqual(saved.triageWarmup?.questions, ["Onset?", "Recent surgery?", "Leg swelling?"]);
  });
});

describe("Cross-Tab AI Persistence & Zero Unmount-Abort Stress Tests", () => {
  it("jobStore keeps Ward, MediaFind, SvgCreator, and ReviewBatch sessions & runtimes alive across simulated route switches", () => {
    resetWardSession();
    updateWardSession({
      activeEncounterId: "ward_live_42",
      starting: { label: "Acute Chest Pain", blinded: true, startedAt: Date.now() },
      busyByEncounter: { ward_live_42: "Patient replying…" },
      draftByEncounter: { ward_live_42: { text: "Any calf swelling?" } },
    });
    upsertBackgroundJob({
      id: "ward:turn:ward_live_42",
      kind: "ward",
      title: "Ward · Acute Chest Pain",
      detail: "Patient replying…",
      status: "running",
      href: "/ward/?id=ward_live_42",
    });

    const wardCtrl = new AbortController();
    getWardRuntime().turnAbortByEncounter.set("ward_live_42", wardCtrl);
    assert.equal(wardCtrl.signal.aborted, false);
    assert.equal(getWardSession().activeEncounterId, "ward_live_42");
    assert.equal(getWardSession().draftByEncounter.ward_live_42?.text, "Any calf swelling?");

    // Media figure scan persists across tab switches
    updateMediaFindSession({ docId: "pdf_1", autoPages: "1-20", finding: "Scanning page 8/20…", cands: [{ key: "p1" }] });
    const mediaCtrl = new AbortController();
    getMediaFindRuntime().abortCtrl = mediaCtrl;
    assert.equal(getMediaFindSession().cands.length, 1);
    assert.equal(getMediaFindRuntime().abortCtrl?.signal.aborted, false);

    // Custom SVG Creator persists prompt, busy state, and generated SVG across tab switches
    updateSvgCreatorSession({ prompt: "Heme synthesis", title: "Heme", busy: true, status: "Drawing…", svg: "<svg/>" });
    const svgCtrl = new AbortController();
    getSvgCreatorRuntime().abortCtrl = svgCtrl;
    assert.equal(getSvgCreatorSession().svg, "<svg/>");
    assert.equal(getSvgCreatorRuntime().abortCtrl?.signal.aborted, false);

    // Review batch flashcards persist across tab switches
    updateReviewBatchSession({ batchState: { done: 3, total: 10 }, batchMsg: "Drafting…" });
    const revCtrl = new AbortController();
    getReviewBatchRuntime().abortCtrl = revCtrl;
    assert.equal(getReviewBatchSession().batchState?.done, 3);
    assert.equal(getReviewBatchRuntime().abortCtrl?.signal.aborted, false);

    // Cleanup
    resetWardSession();
    dismissBackgroundJob("ward:turn:ward_live_42");
    getMediaFindRuntime().abortCtrl = null;
    getSvgCreatorRuntime().abortCtrl = null;
    getReviewBatchRuntime().abortCtrl = null;
  });

  it("UI components do NOT abort active AI calls on React unmount (route/tab switch safety contract)", () => {
    const files = [
      "src/components/simulator/TutorPanel.tsx",
      "src/components/pdf/PdfStudyDrawer.tsx",
      "src/app/review/page.tsx",
      "src/app/media/page.tsx",
      "src/components/media/CustomSvgCreator.tsx",
      "src/components/ward/WardHub.tsx",
      "src/components/ward/EncounterWorkspace.tsx",
      ...fs.readdirSync(path.join(process.cwd(), "src/components/ward/encounter")).map((f) => `src/components/ward/encounter/${f}`),
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      // Must never have useEffect(() => () => abortRef.current?.abort(), [])
      assert.doesNotMatch(
        src,
        /useEffect\(\s*\(\)\s*=>\s*\(\)\s*=>\s*[^;]*\.abort\(\)/,
        `${rel} must not abort in-flight AI calls on unmount`,
      );
    }

    // Blinded roulette spoiler regression check: WardHub must not leak pick.key in roulette message
    const wardHubSrc = fs.readFileSync(path.join(process.cwd(), "src/components/ward/WardHub.tsx"), "utf8");
    assert.doesNotMatch(wardHubSrc, /setRoulette\(`\$\{pick\.key\}/, "Weakest-topic roulette must stay blinded");
  });

  it("resolveWardHubTarget never snaps back when exiting an encounter or clicking Ward in sidebar, while resuming active cases from other tabs", () => {
    // 1. Clicking "← All encounters" while stale ?id=ward_123 is still in searchParams during router.replace("/ward/")
    assert.deepEqual(
      resolveWardHubTarget({
        urlId: "ward_123",
        prevUrlId: "ward_123",
        hasStartParam: false,
        exitingId: "ward_123",
        persistedActiveId: null,
        isInitialMount: false,
      }),
      { action: "exit_to_hub" },
    );

    // 2. Clicking "Ward" in left sidebar or pressing Back while already inside /ward/?id=ward_123 (urlId transitions ward_123 -> null)
    assert.deepEqual(
      resolveWardHubTarget({
        urlId: null,
        prevUrlId: "ward_123",
        hasStartParam: false,
        exitingId: null,
        persistedActiveId: "ward_123",
        isInitialMount: false,
      }),
      { action: "exit_to_hub" },
    );

    // 3. Returning to /ward/ from ANOTHER tab (fresh mount, no ?id=, active case persisted) -> resumes active encounter!
    assert.deepEqual(
      resolveWardHubTarget({
        urlId: null,
        prevUrlId: null,
        hasStartParam: false,
        exitingId: null,
        persistedActiveId: "ward_123",
        isInitialMount: true,
      }),
      { action: "resume_if_active", encounterId: "ward_123" },
    );

    // 4. Launching a brand-new case via ?start=1 stays on hub / compile screen without reopening old case
    assert.deepEqual(
      resolveWardHubTarget({
        urlId: null,
        prevUrlId: null,
        hasStartParam: true,
        exitingId: null,
        persistedActiveId: "ward_123",
        isInitialMount: true,
      }),
      { action: "stay_hub" },
    );

    // 5. Explicitly opening a different case from the Hub list opens it even if another case was previously exited
    assert.deepEqual(
      resolveWardHubTarget({
        urlId: "ward_999",
        prevUrlId: null,
        hasStartParam: false,
        exitingId: "ward_123",
        persistedActiveId: null,
        isInitialMount: false,
      }),
      { action: "open", encounterId: "ward_999" },
    );
  });

  it("Kardex Adjust stores adjustedOrder, forwards it to the grader, clears on Continue/Hold, and supports Clear undo", () => {
    let enc = makeEncounter();
    enc = setMedRecDecision(
      enc,
      "Prednisolone 10 mg PO daily",
      "adjust",
      "Sepsis stress-dose steroid",
      "Hydrocortisone 100 mg IV q6h",
    );
    assert.equal(enc.medRec?.length, 1);
    assert.equal(enc.medRec?.[0].decision, "adjust");
    assert.equal(enc.medRec?.[0].adjustedOrder, "Hydrocortisone 100 mg IV q6h");
    assert.equal(enc.medRec?.[0].note, "Sepsis stress-dose steroid");
    assert.ok(enc.turns.some((t) => t.kind === "medrec" && t.input.includes("→ Hydrocortisone 100 mg IV q6h")));

    // Grader prompt includes the exact adjusted dose!
    const gp = wardGradePrompt(
      enc.truth!,
      enc.turns,
      [],
      { problemRepresentation: "54F PE", likely: ["PE"], mustNotMiss: ["PE"], mimics: [], plan: "Anticoagulate" },
      { medRec: enc.medRec },
    );
    assert.ok(gp.includes("Prednisolone 10 mg PO daily: ADJUST → Hydrocortisone 100 mg IV q6h (Sepsis stress-dose steroid)"));

    // Switching to Continue clears adjustedOrder
    enc = setMedRecDecision(enc, "Prednisolone 10 mg PO daily", "continue", "Stable on PO");
    assert.equal(enc.medRec?.[0].decision, "continue");
    assert.equal(enc.medRec?.[0].adjustedOrder, undefined);

    // Clear undo removes the entry without touching other meds
    enc = setMedRecDecision(enc, "Ramipril 5 mg PO daily", "hold", "Hypotension");
    enc = clearMedRecDecision(enc, "Prednisolone 10 mg PO daily");
    assert.equal(enc.medRec?.length, 1);
    assert.equal(enc.medRec?.[0].med, "Ramipril 5 mg PO daily");
  });

  it("all jobStore reset helpers cleanly reset persisted tab state and abort any active runtime controller", () => {
    const mediaCtrl = new AbortController();
    getMediaFindRuntime().abortCtrl = mediaCtrl;
    updateMediaFindSession({ docId: "doc_1", autoPages: "1-10", cands: [{ id: "c1" }], findMsg: "Done" });
    resetMediaFindSession();
    assert.equal(mediaCtrl.signal.aborted, true);
    assert.equal(getMediaFindSession().cands.length, 0);
    assert.equal(getMediaFindSession().findMsg, null);

    const svgCtrl = new AbortController();
    getSvgCreatorRuntime().abortCtrl = svgCtrl;
    updateSvgCreatorSession({ prompt: "Heme", svg: "<svg/>", err: "Oops" });
    resetSvgCreatorSession();
    assert.equal(svgCtrl.signal.aborted, true);
    assert.equal(getSvgCreatorSession().prompt, "");
    assert.equal(getSvgCreatorSession().svg, null);
    assert.equal(getSvgCreatorSession().err, null);

    const revCtrl = new AbortController();
    getReviewBatchRuntime().abortCtrl = revCtrl;
    updateReviewBatchSession({ batchMsg: "Built 3 cards", batchErr: "Old error" });
    resetReviewBatchSession();
    assert.equal(revCtrl.signal.aborted, true);
    assert.equal(getReviewBatchSession().batchMsg, null);
    assert.equal(getReviewBatchSession().batchErr, null);
  });
});

describe("PDF Library Reordering & Default Startup Selection — Edge-Case Stress Tests", () => {
  it("sortPdfDocs puts isDefault first, then sortOrder ascending, then addedAt descending, without mutating input", () => {
    const input = [
      { id: "old", addedAt: 100 },
      { id: "newest", addedAt: 500 },
      { id: "ordered_2", addedAt: 200, sortOrder: 2 },
      { id: "ordered_0", addedAt: 150, sortOrder: 0 },
      { id: "pinned_default", addedAt: 50, sortOrder: 99, isDefault: true },
      { id: "nan_order", addedAt: 400, sortOrder: Number.NaN },
    ];
    const snap = input.map((d) => d.id);
    const sorted = sortPdfDocs(input);

    // Input array was not mutated
    assert.deepEqual(input.map((d) => d.id), snap);

    // Expected order: pinned_default -> ordered_0 -> ordered_2 -> newest (500) -> nan_order (400) -> old (100)
    assert.deepEqual(
      sorted.map((d) => d.id),
      ["pinned_default", "ordered_0", "ordered_2", "newest", "nan_order", "old"],
    );

    // Edge cases: empty, single, 200 docs
    assert.deepEqual(sortPdfDocs([]), []);
    assert.deepEqual(sortPdfDocs([{ id: "only", addedAt: 1 }]).map((d) => d.id), ["only"]);
    const many = Array.from({ length: 200 }, (_, i) => ({
      id: `doc_${String(i).padStart(3, "0")}`,
      addedAt: i * 10,
      sortOrder: 200 - i,
      ...(i === 137 ? { isDefault: true } : {}),
    }));
    const sortedMany = sortPdfDocs(many);
    assert.equal(sortedMany[0].id, "doc_137");
    assert.equal(sortedMany[1].id, "doc_199");
    assert.equal(sortedMany.at(-1)?.id, "doc_000");
  });

  it("computeReorderedPdfIds handles up/down swaps and boundary/missing-ID edge cases safely", () => {
    const ids = ["a", "b", "c", "d"];
    assert.deepEqual(computeReorderedPdfIds(ids, "b", "up"), ["b", "a", "c", "d"]);
    assert.deepEqual(computeReorderedPdfIds(ids, "b", "down"), ["a", "c", "b", "d"]);
    // Boundary no-ops
    assert.deepEqual(computeReorderedPdfIds(ids, "a", "up"), ["a", "b", "c", "d"]);
    assert.deepEqual(computeReorderedPdfIds(ids, "d", "down"), ["a", "b", "c", "d"]);
    // Missing ID & single/empty list no-ops
    assert.deepEqual(computeReorderedPdfIds(ids, "missing", "up"), ["a", "b", "c", "d"]);
    assert.deepEqual(computeReorderedPdfIds(["solo"], "solo", "down"), ["solo"]);
    assert.deepEqual(computeReorderedPdfIds([], "a", "up"), []);
    // Does not mutate original array
    assert.deepEqual(ids, ["a", "b", "c", "d"]);
  });
});
