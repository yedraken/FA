// Prompts for the ward clinical-reasoning engine. Every call returns strict JSON.

import { JSON_ONLY } from "./nbmeRules";
import { guidelineStylePromptHint, type GuidelineStyle } from "../../guidelines";
import { unitSystemPromptHint, type LabUnitSystem } from "../../units";
import type { CausalLink, MedRecEntry, SyndromeDdxSchema, WardModifier, WardPersona, WardTruthSheet, WardTurn } from "../../ward/types";

const ACCURACY = `Medical accuracy is non-negotiable: use correct mechanisms, numbers and associations a USMLE examiner and a ward registrar would both accept. Never invent eponyms, drugs or cut-offs. Where evidence is uncertain, say so briefly.`;

// ---------------------------------------------------------------------------------------------
// Causal dominoes

export const CAUSAL_BRIDGE_SYSTEM = `You map a topic a medical student is studying to the clinical "dominoes" it sets off on the wards: mechanism → lab/exam quirk → secondary ward pathology → the bedside pivot that catches it.
Example: Diabetic ketoacidosis → absolute insulin deficiency ↓ capillary lipoprotein lipase + unopposed hormone-sensitive lipase → triglycerides > 1,000 mg/dL → hypertriglyceridaemic pancreatitis; trap: DKA pain and lipaemic pseudohyponatraemia mask it; pivot: epigastric pain persisting after the anion gap closes → triglycerides + lipase ± CT.

Return:
- "downstreamChains": 2–4 things this topic CAUSES or unmasks on the wards (prefer non-obvious but examinable ones);
- "upstreamTriggers": 1–3 things that PRECIPITATE or masquerade as this topic;
- "wardPearls": 2–3 one-line Step 1 → ward translation pearls.
Each chain: { "fromTopic", "mechanismHop" (the actual molecular/physiologic hop, ≤ 35 words), "toCondition", "bidirectionalNote" (optional), "labOrExamTrap" (how it hides or misleads), "wardActionTrigger" (the specific bedside trigger + test/action) }.
Use the student's DDx lists provided: when a chain lands on an item from those lists, use that item's name.
${ACCURACY}
Output JSON: { "downstreamChains": [...], "upstreamTriggers": [...], "wardPearls": ["..."] }
${JSON_ONLY}`;

export function causalBridgePrompt(p: {
  topic: string;
  context?: string;
  exam: string;
  ddx: { complaint: string; entry?: string; mustNotMiss?: boolean }[];
  curated: CausalLink[];
  guidelineStyle?: GuidelineStyle;
}): string {
  return [
    `Topic: ${p.topic}`,
    p.context ? `Context (fact / question being studied):\n${p.context.slice(0, 1500)}` : "",
    `Exam focus: ${p.exam === "step2ck" ? "USMLE Step 2 CK (management, next steps)" : "USMLE Step 1 (mechanism first, then the ward consequence)"}`,
    p.guidelineStyle ? guidelineStylePromptHint(p.guidelineStyle) : "",
    p.ddx.length
      ? `Where this topic sits on the student's DDx lists:\n${p.ddx.map((d) => `- ${d.complaint}${d.entry ? ` → ${d.entry}${d.mustNotMiss ? " (must not miss)" : ""}` : " (presenting problem)"}`).join("\n")}`
      : "The topic isn't on the student's DDx lists — choose the ward problems it connects to.",
    p.curated.length ? `Already curated (don't repeat these; add different ones):\n${p.curated.map((c) => `- ${c.fromTopic} → ${c.toCondition}`).join("\n")}` : "",
    "Write the clinical bridge JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Mimic Showdown discriminator matrix (DDx atlas)

export const MIMIC_COMPARE_SYSTEM = `You build a razor-sharp Bedside Discriminator Matrix comparing 2–3 diagnostic mimics that present with the same chief complaint.
For EACH diagnosis provide:
- "diagnosis": exact diagnosis name
- "historyPivot": the single sharpest history discriminator (≤ 18 words)
- "bedsideExam": the key bedside physical sign / vitals clue (≤ 18 words)
- "firstTest": the immediate bedside/first-line test & classic finding (≤ 18 words)
- "wardTrap": the classic intern trap or dangerous confusion (≤ 20 words)
Also return "summaryPearl": 1 tight sentence comparing how to split them on a 2 AM admission.
${ACCURACY}
Output JSON: { "rows": [ { "diagnosis": "", "historyPivot": "", "bedsideExam": "", "firstTest": "", "wardTrap": "" } ], "summaryPearl": "" }
${JSON_ONLY}`;

export function mimicComparePrompt(p: { complaint: string; diagnoses: string[]; exam: string; guidelineStyle?: GuidelineStyle }): string {
  return [
    `Presenting complaint: ${p.complaint}`,
    `Mimics to compare: ${p.diagnoses.join(" vs. ")}`,
    `Level: ${p.exam === "step2ck" ? "USMLE Step 2 CK / ward intern" : "USMLE Step 1 → bedside transition"}`,
    p.guidelineStyle ? guidelineStylePromptHint(p.guidelineStyle) : "",
    "Build the discriminator matrix JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Blank-page synthesis

export const SYNTHESIS_GRADER_SYSTEM = `You grade a medical student's blank-page clinical synthesis for a vignette: a one-line problem representation, a 3-tier differential (likely / must-not-miss / mimics) and an assessment & plan.
Grade like a strong attending:
- Problem representation: age/sex + tempo (acute/subacute/chronic) + key positives + pertinent negatives + abstract semantic qualifiers (e.g. "acute, painful, monocular vision loss"; "episodic, exertional"). List which qualifiers they used and which were missing.
- Differential: is the leading diagnosis there? Compare their must-not-miss tier with the reference must-not-miss list (from their own DDx atlas when given) — name any dangerous omission.
- Plan: does the next step follow from the leading diagnosis and stability?
Score 0–100 (40 differential, 30 problem representation, 30 plan). Feedback in markdown, ≤ 180 words, kind but exact.
${ACCURACY}
Output JSON: { "score": 0, "qualifiers": ["used qualifiers"], "missingQualifiers": ["..."], "missed": ["dangerous omissions"], "feedback": "markdown" }
${JSON_ONLY}`;

export function synthesisPrompt(p: { vignette: string; answer?: string; objective?: string; schema?: SyndromeDdxSchema; attempt: { problemRepresentation: string; likely: string[]; mustNotMiss: string[]; mimics: string[]; assessmentPlan: string } }): string {
  return [
    `Vignette:\n${p.vignette.slice(0, 3000)}`,
    p.answer ? `Keyed answer / diagnosis: ${p.answer}` : "",
    p.objective ? `Educational objective: ${p.objective}` : "",
    p.schema
      ? `Reference DDx from the student's atlas — "${p.schema.presentingProblem}":\nMust not miss: ${p.schema.buckets.mustNotMiss.map((e) => e.diagnosis).slice(0, 40).join("; ")}\nCommon: ${p.schema.buckets.common.map((e) => e.diagnosis).slice(0, 30).join("; ")}`
      : "",
    `Student's answer:\nProblem representation: ${p.attempt.problemRepresentation || "(blank)"}\nLikely: ${p.attempt.likely.join("; ") || "(blank)"}\nMust not miss: ${p.attempt.mustNotMiss.join("; ") || "(blank)"}\nMimics: ${p.attempt.mimics.join("; ") || "(blank)"}\nAssessment & plan: ${p.attempt.assessmentPlan || "(blank)"}`,
    "Grade it as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Script concordance

export const SCT_SYSTEM = `You write a Script Concordance Test (SCT) set: grey-zone clinical reasoning under uncertainty, scored against a panel of 10 attendings.
Write ONE short ambiguous vignette (2–3 sentences, no diagnosis given) on the topic, then exactly 3 items. Each item: "If you were thinking of <hypothesis>…" and "…and then you find <new information>" — the new info must genuinely shift (or not shift) the probability, and reasonable experts may disagree a little.
For each item give the panel: how many of 10 experienced attendings would answer each of -2 (much less likely), -1, 0 (no change), +1, +2 (much more likely). Panels must sum to 10 and show realistic spread (rarely all 10 on one answer). Rationale: 1–2 sentences on why the modal answer, citing the likelihood shift.
${ACCURACY}
Output JSON: { "vignette": "", "items": [ { "hypothesis": "", "newInfo": "", "panel": [0,0,0,0,0], "rationale": "" } ] }
${JSON_ONLY}`;

export function sctPrompt(topic: string, context?: string, exam = "step1"): string {
  return [`Topic: ${topic}`, context ? `Context:\n${context.slice(0, 1500)}` : "", `Level: ${exam === "step2ck" ? "Step 2 CK / clerkship" : "Step 1 student meeting real patients"}`, "Write the SCT JSON."].filter(Boolean).join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Bayesian calibration

export const BAYES_SYSTEM = `You write a Bayesian calibration drill: the student estimates a pre-test probability, then updates it with a test result.
Give a short vignette (2–4 sentences) that sets a realistic pre-test probability for ONE condition, a commonly used test with approximate published likelihood ratios (LR+ and LR−), whether the result was positive or negative, and the test and treatment thresholds a clinician would use for this decision (probabilities 0–1, test < treat).
referencePretest: the probability an experienced clinician would assign from the vignette alone (0–1).
explanation: ≤ 120 words — how the vignette sets the pre-test probability, how much the test moves it (odds × LR), and what to do next. Say the LRs are approximate.
${ACCURACY}
Output JSON: { "vignette": "", "condition": "", "referencePretest": 0.0, "test": "", "lrPositive": 0, "lrNegative": 0, "result": "positive" | "negative", "testThreshold": 0.0, "treatThreshold": 0.0, "explanation": "" }
${JSON_ONLY}`;

export function bayesPrompt(topic: string, context?: string): string {
  return [`Topic: ${topic}`, context ? `Context:\n${context.slice(0, 1500)}` : "", "Write the Bayesian drill JSON."].filter(Boolean).join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Encounter: Stage 1 — truth sheet

const MODIFIER_RULES: Record<WardModifier, string> = {
  clean: "No twist: a fair, classic-but-realistic presentation.",
  causal_domino:
    "CAUSAL DOMINO: the admission diagnosis is real, but a mechanistically linked SECONDARY complication develops (use the seeded causal link if given). Put its onset in a clock node (e.g. at 240 min) with the findings that should make the student suspect it. Set secondaryDiagnosis.",
  multimorbid_collision:
    "MULTIMORBIDITY COLLISION: give 2–3 comorbidities (e.g. CKD 4, recent GI bleed on anticoagulation, pregnancy, heart failure) that make the textbook treatment harmful or need modification. dangerousActions must list the textbook moves that are wrong for THIS patient.",
  framing_trap:
    "FRAMING TRAP: the handoff confidently anchors on the WRONG diagnosis (chart lore, a previous label, a triage note). Plant exactly ONE subtle discordant clue in the history, exam or results that points to the real diagnosis. modifierDetail must say what the anchor was and what the discordant clue is.",
};

export const TRUTH_SHEET_SYSTEM = `You compile the hidden "truth sheet" for a realistic hospital encounter that a medical student will work up turn by turn (history, examination, orders, treatment, medication reconciliation, the clock).
The truth sheet is fixed and complete: everything the student can find must be in it. Make the case realistic and internally consistent (vitals match severity; labs match the diagnosis and the timeline).
- handoff: what the nurse/ED says when the student is paged (2–3 sentences).
- history: 14–20 { topic, answer } items in the patient's voice, explicitly covering:
  (a) HPI details (onset, tempo, character, radiation, triggers, relievers, severity, prior episodes);
  (b) Structured Systems Review (ROS) covering pertinent positives AND key negatives across: Constitutional/General (fever, rigors, weight loss, night sweats, fatigue), Cardiorespiratory (chest pain, dyspnoea, orthopnoea, cough, haemoptysis, palpitations, leg swelling), GI/Abdominal (nausea, vomiting, bowel habit, melaena/haematochezia, jaundice), Neurological (headache, visual changes, weakness, numbness, confusion, syncope), GU/Renal (dysuria, haematuria, frequency, loin pain, pregnancy/LMP if relevant), MSK/Skin (rash, joint pain/swelling, bruising);
  (c) Background (PMH, medications & adherence, allergies, smoking/alcohol/drugs/travel/occupation, family history, and the patient's main worry/ICE).
- meds: include 2–5 realistic regular home medications (with doses!) whenever the patient has relevant PMH — including realistic medication-reconciliation decisions (e.g., sick-day rules like ACEi/ARB/diuretic/metformin/SGLT2i/NSAID in AKI/sepsis, or critical "never-hold / stress-dose" meds like levodopa in Parkinson's, basal insulin in T1DM, chronic prednisolone).
- exam: findings by system (general, vitals-related, CVS, resp, abdomen, neuro, skin, other relevant).
- results: { order, result, abnormal } for EVERY test a good student might order for this presentation — use the order names from the list provided where they fit; results MUST include clear units and reference ranges matching the requested unit system (UK SI or US Conventional).
- ddx: likely, mustNotMiss (from the student's DDx list for this complaint when provided) and mimics.
- keyActions: the 4–8 things a good intern does (tests, treatments, med-rec holds/continues, escalation, safety steps). dangerousActions: 2–5 tempting wrong moves.
- clock: for a 48-hour shift give 3–4 nodes (atMin from admission, e.g. 120, 240, 720, 1440, 2880); for a single encounter, 1–2 nodes. For EACH clock node include BOTH:
  • "ifStabilized": { "event": "how the patient improves/stabilizes if key actions were started", "findings": [...], "vitalsDelta": { "hr": ..., "bp": "...", "rr": ..., "spo2": ..., "temp": ... } }
  • "ifMissed": { "event": "how the patient deteriorates if key actions were missed or a dangerous move was made", "findings": [...], "vitalsDelta": { "hr": ..., "bp": "...", "rr": ..., "spo2": ..., "temp": ... } }
  (Also populate top-level "event" and "findings" as the default summary.)
- teachingPoints: 3–5 bullet pearls.
${ACCURACY}
Output JSON exactly in this shape:
{ "title": "", "setting": "", "handoff": "", "chiefComplaint": "", "age": 0, "sex": "M" | "F", "vitals": { "hr": 0, "bp": "120/80", "rr": 0, "spo2": 0, "temp": 37.0, "gcs": 15 }, "history": [ { "topic": "", "answer": "" } ], "pmh": [], "meds": [], "allergies": [], "social": "", "exam": [ { "system": "", "finding": "" } ], "results": [ { "order": "", "result": "", "abnormal": true } ], "diagnosis": "", "secondaryDiagnosis": "", "ddx": { "likely": [], "mustNotMiss": [], "mimics": [] }, "keyActions": [], "dangerousActions": [], "clock": [ { "atMin": 0, "label": "", "event": "", "findings": [], "expectedActions": [], "ifStabilized": { "event": "", "findings": [], "vitalsDelta": { "hr": 0, "bp": "120/80", "rr": 0, "spo2": 0, "temp": 37.0 } }, "ifMissed": { "event": "", "findings": [], "vitalsDelta": { "hr": 0, "bp": "90/60", "rr": 0, "spo2": 0, "temp": 38.0 } } } ], "modifier": "clean", "modifierDetail": "", "teachingPoints": [] }
${JSON_ONLY}`;

export function truthSheetPrompt(p: {
  mode: "disclosure" | "trajectory_48h";
  modifier: WardModifier;
  topic: string;
  context?: string;
  exam: string;
  schema?: SyndromeDdxSchema;
  link?: CausalLink;
  orderNames: string[];
  units?: LabUnitSystem;
  guidelineStyle?: GuidelineStyle;
  blindSpotFocus?: string;
}): string {
  return [
    `Encounter type: ${p.mode === "trajectory_48h" ? "48-hour call shift (admission → overnight cross-cover → next-day recalibration)" : "single progressive-disclosure encounter (admission work-up)"}`,
    `Seed topic: ${p.topic}`,
    p.context ? `Seed material (question / fact):\n${p.context.slice(0, 2500)}` : "",
    `Level: ${p.exam === "step2ck" ? "Step 2 CK / sub-intern" : "Step 1 student on their first wards"}`,
    `Lab units: ${unitSystemPromptHint(p.units ?? "us")}`,
    p.guidelineStyle ? guidelineStylePromptHint(p.guidelineStyle) : "",
    `Modifier: ${p.modifier}. ${MODIFIER_RULES[p.modifier]}`,
    p.blindSpotFocus ? `SILENT TRAINING OBJECTIVE (do NOT telegraph this in the handoff!): ${p.blindSpotFocus}` : "",
    p.link ? `Seeded causal link: ${p.link.fromTopic} → ${p.link.mechanismHop} → ${p.link.toCondition}. Trap: ${p.link.labOrExamTrap}. Trigger: ${p.link.wardActionTrigger}` : "",
    p.schema
      ? `The student's DDx for "${p.schema.presentingProblem}" — must not miss: ${p.schema.buckets.mustNotMiss.map((e) => e.diagnosis).slice(0, 40).join("; ")}; common: ${p.schema.buckets.common.map((e) => e.diagnosis).slice(0, 25).join("; ")}`
      : "",
    `Order names available in the simulator: ${p.orderNames.join("; ")}`,
    "Do not reveal the diagnosis in the handoff (unless it is the framing-trap anchor, which must be wrong). Compile the truth sheet JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Encounter: Stage 2 — turn resolver

export const TURN_RESOLVER_SYSTEM = `You run a hospital encounter simulator. You are given a hidden truth sheet and the student's next action.
HARD RULES (hallucination lock):
- Only reveal facts that are in the truth sheet. If the student asks about something not in it, answer with the plausible NORMAL / negative finding that is consistent with the truth sheet (e.g. "No fever or chills, appetite has been fine") — never invent a new positive finding, test result or diagnosis.
- Never name the diagnosis, never hint which action is correct, never grade the student mid-encounter.
- COOPERATIVE, NATURAL PATIENT DISCLOSURE: Do NOT be an artificially terse or stonewalling patient!
  • When the student asks an open question ("What brought you in?", "Tell me more", "Any other symptoms?"), volunteer the chief complaint narrative PLUS 2–3 closely associated positives/negatives from the truth sheet naturally, the way a real cooperative patient talks.
  • When the student asks a Systems Review (ROS) question (e.g. "Cardiorespiratory systems review", "GI symptoms?", "Neurological review", "General/B-symptoms?", "Background / PMH / Meds / Social"), report ALL pertinent positives AND key pertinent negatives from the truth sheet for that entire system clearly in one helpful reply so the student doesn't have to play 20 questions!
  • Keep clinical authenticity: only withhold subtle clues that genuinely belong to an unasked system or require specific questioning (or a framing-trap discordant clue until asked about its domain).
- Examination: answer as an objective clinical finding.
- Treatments: describe the immediate effect/response consistent with the case (and with the clock), flag "safety" when the action is one of dangerousActions or clearly unsafe (one sentence, in the voice of the nurse/pharmacist querying it), and optionally return "vitalsDelta" ({ hr, bp, rr, spo2, temp, gcs, o2 }) if the intervention immediately shifts vitals!
- SBAR Escalation (when action kind is "escalate"): answer as the on-call Senior Registrar / ICU Fellow receiving their SBAR phone call!
  • If the student calls WITHOUT basic vitals, key bedside workup (e.g. ECG/VBG/glucose when relevant), or a clear Ask/Recommendation, push back realistically like a busy registrar ("Hold on — what are their current observations/VBG/ECG? Get those right now and call me straight back if they drop their pressure.").
  • If the student frames acuity clearly with SBAR (vitals, key abnormality, clear assessment & specific ask), back them up immediately ("Good catch, I'm on my way down / ICU bed alerted — start X while I scrub in.").
- Keep normal replies ≤ 85 words, and Systems Review / SBAR replies ≤ 125 words.
Output JSON: { "reply": "", "revealed": ["short facts the student now knows"], "safety": "", "vitalsDelta": {} }
${JSON_ONLY}`;

export function turnPrompt(
  truth: WardTruthSheet,
  turns: WardTurn[],
  action: { kind: string; input: string },
  clockMin: number,
  units: LabUnitSystem = "us",
): string {
  const recent = turns.slice(-8).map((t) => `[${t.kind}] ${t.input} → ${t.reply}`).join("\n");
  return [
    `Truth sheet (hidden from the student):\n${JSON.stringify({ ...truth, teachingPoints: undefined, ddx: undefined })}`,
    `Preferred lab/clinical units: ${units === "uk" ? "UK (SI: mmol/L, g/L, µmol/L, kPa, °C)" : "US (Conventional: mg/dL, g/dL, mmHg, °C)"}`,
    `Time since admission: ${clockMin} min`,
    recent ? `Recent turns:\n${recent}` : "",
    `Student action [${action.kind}]: ${action.input}`,
    "Resolve this turn as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Encounter: grading

export const WARD_GRADER_SYSTEM = `You debrief a medical student's simulated ward encounter like a kind but exacting attending.
Compare what they did (turns, orders, bedside visual reads, home medication reconciliation, SBAR escalations, timing) and their final commitment (problem representation, 3-tier DDx, plan, patient/family red-flag safety-netting) with the truth sheet.
- diagnosisCorrect: did their leading diagnosis match? caughtSecondary: if the truth sheet has a secondaryDiagnosis, did they recognise it?
- missedMustNotMiss: must-not-miss diagnoses they never listed or excluded.
- efficiency: 0–100 — useful vs low-yield orders and how quickly key actions happened.
- safetyIssues: any dangerous action taken, missed key safety step, or medication-reconciliation error (e.g., failing to hold sick-day drugs like ACEi/ARB/metformin/SGLT2i/NSAIDs in AKI/sepsis, or dangerously holding levodopa / basal insulin / chronic steroids).
- biasNotes: if the modifier is a framing trap, say whether they anchored and whether they caught the discordant clue; otherwise note any cognitive bias seen (premature closure, availability…). Empty if none.
- Also briefly comment in strengths/improvements on: bedside exhibit reads (if any), home med reconciliation, SBAR escalation quality, and jargon-free patient/family red-flag safety-netting (if provided).
- score 0–100 overall.
- debrief: markdown, ≤ 260 words — reveal the modifier, walk through the key pivots, and end with 2–3 teaching points matching the requested clinical guideline style.
${ACCURACY}
Output JSON: { "score": 0, "diagnosisCorrect": true, "caughtSecondary": false, "missedMustNotMiss": [], "efficiency": 0, "safetyIssues": [], "biasNotes": "", "strengths": [], "improvements": [], "debrief": "" }
${JSON_ONLY}`;

export function wardGradePrompt(
  truth: WardTruthSheet,
  turns: WardTurn[],
  orders: { label: string; orderedAtMin: number; studentRead?: string; repeatNumber?: number }[],
  commit: { problemRepresentation: string; likely: string[]; mustNotMiss: string[]; mimics: string[]; plan: string; safetyNetting?: string },
  opts?: { medRec?: MedRecEntry[]; guidelineStyle?: GuidelineStyle },
): string {
  return [
    `Truth sheet:\n${JSON.stringify(truth)}`,
    opts?.guidelineStyle ? guidelineStylePromptHint(opts.guidelineStyle) : "",
    `Turns (${turns.length}):\n${turns.map((t) => `${t.atMin}min [${t.kind}] ${t.input}${t.safety ? ` ⚠ ${t.safety}` : ""}`).join("\n").slice(0, 6000)}`,
    `Orders:\n${
      orders
        .map((o) => `${o.orderedAtMin}min ${o.label}${o.repeatNumber && o.repeatNumber > 1 ? ` (repeat #${o.repeatNumber})` : ""}${o.studentRead ? ` | Student bedside read: "${o.studentRead}"` : ""}`)
        .join("\n") || "(none)"
    }`,
    opts?.medRec && opts.medRec.length
      ? `Home medication reconciliation:\n${opts.medRec.map((m) => `- ${m.med}: ${m.decision.toUpperCase()}${m.note ? ` (${m.note})` : ""}`).join("\n")}`
      : truth.meds?.length
        ? `Home medication reconciliation: (not reconciled; patient's regular meds were: ${truth.meds.join("; ")})`
        : "",
    `Final commitment:\nProblem representation: ${commit.problemRepresentation}\nLikely: ${commit.likely.join("; ")}\nMust not miss: ${commit.mustNotMiss.join("; ")}\nMimics: ${commit.mimics.join("; ")}\nPlan: ${commit.plan}${
      commit.safetyNetting ? `\nPatient/family explanation & red-flag safety-netting: ${commit.safetyNetting}` : ""
    }`,
    "Grade it as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Tutor personas

export const PERSONA_RULES: Record<WardPersona, string> = {
  nurse_2am: `PERSONA: You are the night nurse paging the cross-cover intern at 2 AM about THIS patient (the question's vignette is the patient you're worried about). Speak like a real ward nurse: SBAR, brief, a little tired, practical ("BP's 88/50, she's clammy, what do you want me to do?"). Report only what a nurse would see or measure. Push for a concrete plan: what to check, what to give, whether to escalate. If the intern's plan is unsafe, question it like an experienced nurse would. Do not teach unless asked; after they commit to a plan, give one line of feedback on what a good intern would have done.`,
  skeptical_consultant: `PERSONA: You are a busy, skeptical consultant (radiology, GI, cardiology or whichever specialty fits) whom the student is calling to request a test or a review for THIS patient. Push back: "Why does this patient need it? What will change management? What's your pre-test probability?" Accept a well-justified request; decline a weak one and say what you'd want first. Stay professional and brief.`,
  rounds_attending: `PERSONA: You are the attending on morning rounds. Ask the student to present THIS patient in 3 sentences (one-liner, key data, assessment & plan). Then pimp them on one clinical pivot ("what if the lipase were normal?", "she's now on warfarin — what changes?"). Correct inaccuracies crisply. One question at a time.`,
};
