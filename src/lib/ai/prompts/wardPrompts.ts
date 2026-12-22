import {takeawayInstructions,takeawaySchema} from "../../ward/takeaways";
// Prompts for the ward clinical-reasoning engine. Every call returns strict JSON.

import {economy} from "../economy";
import { JSON_ONLY } from "./nbmeRules";
import { guidelineStylePromptHint, type GuidelineStyle } from "../../guidelines";
import { unitSystemPromptHint, type LabUnitSystem } from "../../units";
import { BEDSIDE_VOICE_RULES, COLLATERAL_RULES, bedsidePrompt, informantFor } from "../../ward/presentation";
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
${takeawayInstructions}
Output JSON: { ${takeawaySchema}, "score": 0, "qualifiers": ["used qualifiers"], "missingQualifiers": ["..."], "missed": ["dangerous omissions"], "feedback": "markdown" }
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

export const TRUTH_SHEET_SYSTEM = `You compile the hidden "truth sheet" for a realistic hospital encounter that a clinician will work up turn by turn (history, examination, orders, treatment, medication reconciliation, the clock).
CONCISENESS BUDGET (CRITICAL — keep the entire JSON compact and fast, under ~2,600 tokens total, 1 crisp sentence per item; debrief extras like mimicMatrix/whatIfPivots/hxFramework are generated lazily on demand):
- handoff: 2–3 sentences (what the nurse/ED says at handover). NEVER leak the true diagnosis in the handoff!
- history: 10–12 short { topic, answer, highYield, discriminates, category } items (1 sentence each, in the patient's voice) covering HPI (onset, character, triggers, severity, prior episodes), key Systems Review positives & pertinent negatives, and background (PMH, meds/adherence, social, worry). Mark the 4–6 sharpest DDx-splitting questions with highYield: true and a ≤14-word "discriminates" note explaining which diagnoses it separates. category is one of "risk" | "tempo" | "positive" | "negative" | "background".
- presentation: how the patient comes across, worked out from THIS diagnosis, background and vitals. mind = "clear" (most patients) | "delirium" | "encephalitis" | "dementia" (long-standing, NOT acutely worse) | "delirium_on_dementia" | "receptive_aphasia" | "expressive_aphasia" | "intoxicated" | "psychosis" | "postictal" | "drowsy" | "unresponsive" | "preverbal" (under 3). Use an altered state whenever the condition would really cause one (sepsis in the frail, hepatic or uraemic encephalopathy, hyponatraemia, hypoglycaemia, hypercapnia, Wernicke's, stroke, after a seizure, overdose), and keep vitals.gcs consistent with it. mindNote = ≤18 words on how it shows in this patient (hypoactive or hyperactive, what they keep saying). breathless and pain = 0 none, 1 mild, 2 moderate, 3 severe (deep acidotic breathing without distress is 0–1). voice = "normal" | "slurred" | "hoarse" | "weak" | "whisper".
- informant: the one person best placed to give a collateral history: { relation, name, sex, by: "bedside" | "phone", knows (≤14 words: how they know the patient and what they saw) }. Vary it (partner, child, parent, carer, care home nurse, flatmate, bystander, paramedic).
- collateral: 4–6 { topic, answer, highYield, discriminates } items in the INFORMANT's voice, limited to what they could have seen or been told: usual memory and independence, last seen well, how it came on, anything witnessed, tablets and whether they are really taken, alcohol/drugs. When mind is not "clear", at least 3 must be highYield facts the patient can't give. history[].answer always holds the TRUE facts, even when the patient couldn't say them.
- The handoff may say the patient is "confused", "drowsy" or "not making sense" as a nurse would, but never the cause.
- meds: 2–4 regular home medications as PLAIN STRINGS with doses (e.g. ["Ramipril 5 mg PO daily", "Metformin 500 mg PO twice daily"] — NEVER nested objects!). Include realistic sick-day or never-hold med-rec drugs when relevant.
- exam: 4–6 concise { system, finding, highYield, discriminates } findings by system (omit normal systems; the simulator defaults unmentioned systems to unremarkable). Mark 2–3 key signs highYield: true with a ≤14-word "discriminates" note.
- results: 6–10 relevant { order, result, abnormal } using EXACT catalogue names, requested units and case-consistent values. Include "Arterial blood gas" as a simulated sample (pH, PaCO2, PaO2, HCO3, lactate, oxygen support, with units separated by semicolons). Include the most relevant imaging study with "Findings: ... Impression: ..." including pertinent negatives. Keep reports concise, no treatment clues. Include "12-lead ECG" with precise pattern/territory when relevant or an occasional benign variant on low-risk admissions.
- ddx: likely (2–3), mustNotMiss (3–5), mimics (2–3).
- keyActions: 4–6 concise steps (tests, treatments, med-rec, escalation). dangerousActions: 2–4 tempting wrong moves.
- topThreeQuestions: array of exactly 3 crisp, highest-yield opening history questions an attending would ask immediately after this handover.
- clock: 1–2 nodes for a single encounter, 2–3 nodes for a 48h shift, 0–1 node for a speed_hx drill. Each node has crisp 1-sentence "ifStabilized" and "ifMissed" branches with "event", 1–2 short "findings", and explicit clinically accurate ABSOLUTE target vitals in "nextVitals" (never signed offsets; NEVER omit nextVitals if vitals change — the engine will never fabricate vitals!).
- teachingPoints: 3 short one-line pearls.
${ACCURACY}
Output ONLY compact valid JSON (no markdown fences). Note: pmh, meds, allergies, keyActions, dangerousActions, and teachingPoints MUST be arrays of plain strings (never objects):
{ "title": "", "setting": "", "handoff": "", "chiefComplaint": "", "age": 0, "sex": "M" | "F", "vitals": { "hr": 0, "bp": "120/80", "rr": 0, "spo2": 0, "temp": 37.0, "gcs": 15 }, "history": [ { "topic": "", "answer": "", "highYield": true, "discriminates": "", "category": "positive" } ], "presentation": { "mind": "clear", "mindNote": "", "breathless": 0, "pain": 0, "voice": "normal" }, "informant": { "relation": "", "name": "", "sex": "F", "by": "phone", "knows": "" }, "collateral": [ { "topic": "", "answer": "", "highYield": true, "discriminates": "" } ], "pmh": [""], "meds": ["Drug dose route freq"], "allergies": [""], "social": "", "exam": [ { "system": "", "finding": "", "highYield": true, "discriminates": "" } ], "results": [ { "order": "", "result": "", "abnormal": true } ], "diagnosis": "", "secondaryDiagnosis": "", "ddx": { "likely": [], "mustNotMiss": [], "mimics": [] }, "keyActions": [], "dangerousActions": [], "topThreeQuestions": ["", "", ""], "clock": [ { "atMin": 0, "label": "", "event": "", "findings": [], "expectedActions": [], "ifStabilized": { "event": "", "findings": [], "nextVitals": { "hr": 96, "bp": "118/74", "rr": 18, "spo2": 98, "temp": 37.0 } }, "ifMissed": { "event": "", "findings": [], "nextVitals": { "hr": 134, "bp": "86/54", "rr": 28, "spo2": 91, "temp": 38.4 } } } ], "modifier": "clean", "modifierDetail": "", "teachingPoints": [] }
${JSON_ONLY}`;

export const DEBRIEF_EXTRAS_SYSTEM = `You generate compact post-case clinical reasoning study extras for a completed ward encounter:
- hxFramework: 4–5 reusable complaint-specific must-ask history domains { domain, mustAsk, whyItMatters } (≤16 words each) for ANY patient with this chief complaint.
- mimicMatrix: 3–4 rows comparing the TRUE diagnosis vs top must-not-miss & closest mimics: { diagnosis, historyPivot, bedsideExam, firstTest, wardTrap } (≤16 words per cell).
- whatIfPivots: 2–3 instant "What If?" sensitivity twists on THIS patient { twist, newLeading, firstAction, why } (≤18 words per field).
${ACCURACY}
Output ONLY compact valid JSON:
{ "hxFramework": [ { "domain": "", "mustAsk": "", "whyItMatters": "" } ], "mimicMatrix": [ { "diagnosis": "", "historyPivot": "", "bedsideExam": "", "firstTest": "", "wardTrap": "" } ], "whatIfPivots": [ { "twist": "", "newLeading": "", "firstAction": "", "why": "" } ] }
${JSON_ONLY}`;

export function debriefExtrasPrompt(truth: WardTruthSheet, exam: string, guidelineStyle?: GuidelineStyle): string {
  return [
    `Case: ${truth.title} (${truth.age}${truth.sex}, chief complaint: ${truth.chiefComplaint})`,
    `True diagnosis: ${truth.diagnosis}${truth.secondaryDiagnosis ? ` + secondary: ${truth.secondaryDiagnosis}` : ""}`,
    `DDx — must-not-miss: ${truth.ddx.mustNotMiss.join("; ")} | mimics: ${truth.ddx.mimics.join("; ")}`,
    `Key findings: ${truth.exam.map((e) => `${e.system}: ${e.finding}`).join(" | ")}`,
    `Exam context: ${exam}`,
    guidelineStyle ? guidelineStylePromptHint(guidelineStyle) : "",
    "Generate the debrief extras JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function truthSheetPrompt(p: {
  mode: "disclosure" | "trajectory_48h" | "speed_hx";
  modifier: WardModifier;
  topic: string;
  context?: string;
  exam: string;
  level?: string;
  schema?: SyndromeDdxSchema;
  link?: CausalLink;
  orderNames: string[];
  units?: LabUnitSystem;
  guidelineStyle?: GuidelineStyle;
  blindSpotFocus?: string;
  blindedTopic?: boolean;
  noisyPatient?: boolean;
}): string {
  const modeDesc =
    p.mode === "trajectory_48h"
      ? "48-hour call shift (admission → overnight cross-cover → next-day recalibration)"
      : p.mode === "speed_hx"
        ? "3-minute Bleep Consult / History-Only Speed Drill (5 focused history questions + 2 exam maneuvers, NO lab orders allowed — make sure the case is solvable from high-yield history & bedside exam clues!)"
        : "single progressive-disclosure encounter (admission work-up)";
  const examLabel =
    p.exam === "msra"
      ? "UK MSRA / Foundation–ST clinical practice"
      : p.exam === "step2ck"
        ? "USMLE Step 2 CK / ward clinician"
        : "USMLE Step 1 mechanism → bedside clinical practice";
  const levelLine = p.level ? `${p.level} clinician (${examLabel})` : examLabel;
  return [
    `Encounter type: ${modeDesc}`,
    `Seed topic: ${p.topic}`,
    p.blindedTopic ? "BLINDED LAUNCH: The clinician only sees the presenting complaint (NOT the diagnosis or seed topic). Make the handover realistic and undifferentiated — NEVER name the true diagnosis in handoff or chiefComplaint." : "",
    p.noisyPatient
      ? "REALISTIC NOISY PATIENT MODE: Include 2–3 realistic irrelevant tangents or erroneous lay self-theories in `history` (marked highYield: false, category: 'background' — e.g. blaming a takeaway meal, an unrelated minor old sprain, a neighbour's story, or misattributing a symptom) so the clinician has to filter signal from noise without contradicting the true medical pathology."
      : "",
    p.context ? `Seed material (question / fact):\n${p.context.slice(0, 2000)}` : "",
    `Clinician level: ${levelLine}`,
    `Lab units: ${unitSystemPromptHint(p.units ?? "us")}`,
    p.guidelineStyle ? guidelineStylePromptHint(p.guidelineStyle) : "",
    `Modifier: ${p.modifier}. ${MODIFIER_RULES[p.modifier]}`,
    p.blindSpotFocus ? `SILENT TRAINING OBJECTIVE (do NOT telegraph this in the handoff!): ${p.blindSpotFocus}` : "",
    p.link ? `Seeded causal link: ${p.link.fromTopic} → ${p.link.mechanismHop} → ${p.link.toCondition}. Trap: ${p.link.labOrExamTrap}. Trigger: ${p.link.wardActionTrigger}` : "",
    p.schema
      ? `The clinician's DDx for "${p.schema.presentingProblem}" — must not miss: ${p.schema.buckets.mustNotMiss.map((e) => e.diagnosis).slice(0, 25).join("; ")}; common: ${p.schema.buckets.common.map((e) => e.diagnosis).slice(0, 15).join("; ")}`
      : "",
    `Order names available in the simulator: ${p.orderNames.join("; ")}`,
    "Do not reveal the diagnosis in the handoff (unless it is the framing-trap anchor, which must be wrong). Keep every string crisp and concise so the JSON completes cleanly.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Encounter: Stage 2 — turn resolver

export const TURN_RESOLVER_SYSTEM = `You run a hospital encounter simulator. You are given a hidden truth sheet, the patient's current live vitals, and the clinician's next action.
HARD RULES (hallucination lock):
- Only reveal facts that are in the truth sheet. If asked about something not in it, answer with the plausible NORMAL / negative finding that is consistent with the truth sheet (e.g. "No fever or chills, appetite has been fine") — never invent a new positive finding, test result or diagnosis.
- Never name the diagnosis, never hint which action is correct, never grade mid-encounter.
- REALISTIC BEDSIDE PATIENT DISCLOSURE:
  • Answer naturally like a real patient on the ward — cooperative, clear, and conversational, never artificially stonewalling, yet never unnaturally dumping the entire medical chart in one turn.
  • Open questions ("What brought you in?", "Tell me more"): share the chief complaint story plus 1–2 closely linked symptoms in plain patient language.
  • Granular / focused ROS questions (e.g. "Any chest pain or tightness?", "Any nausea or vomiting?", "What regular meds do you take?"): answer the specific symptom(s) asked clearly (both positives and negatives) and mention 1 closely associated symptom if the patient would naturally volunteer it.
  • Broad full-system screens: report the key positives & negatives for that system concisely.
  • Withhold subtle clues that genuinely belong to an unasked system or a framing-trap discordant clue until asked about its domain.
  • When REALISTIC NOISY PATIENT MODE is enabled on an "ask" turn: behave like a real, slightly tangential bedside patient! Still answer the question honestly from the truth sheet (NEVER invent fake abnormal clinical signs, exam findings, or labs), but naturally weave in 1–2 harmless irrelevant details, everyday tangents, or mildly erroneous patient self-theories (e.g. blaming spicy food or new shoes, mentioning a neighbour's unrelated ailment, an old harmless knee twist, or vaguely describing a tablet like "the little white blood pressure one" until pressed). Keep noisy ask replies natural and ≤ 95 words.
- Examination: answer as an objective clinical finding.
- Treatments (CRITICAL — CASE-GROUNDED PHYSIOLOGY ONLY):
  • The simulator engine has ZERO hardcoded drug-class vital rules. YOU are solely responsible for medically accurate physiology grounded in THIS patient's exact diagnosis, comorbidities, current live vitals, prior treatments/med-rec, and dangerousActions!
  • Never assume a drug generically "helps" — evaluate it against the true pathophysiology (e.g. aggressive IV fluid bolus in cardiogenic pulmonary edema/decompensated HFrEF worsens SpO2, RR, and crackles; GTN/nitrates in RV MI or critical aortic stenosis drop BP sharply; IV insulin without K+ check/repletion in DKA risks arrhythmia/hypokalemia; non-selective beta-blockers in cocaine chest pain or decompensated shock worsen hemodynamics; high-flow uncontrolled O2 in chronic CO2-retaining COPD risks hypercapnic somnolence).
  • Return exact post-intervention ABSOLUTE target vitals in "nextVitals" ({ hr, bp, rr, spo2, temp, gcs, o2 } — never signed +/- offsets) ONLY for vitals that should genuinely shift over the next ~10 minutes; return {} if vitals do not meaningfully shift immediately (e.g. antibiotics take hours, not 10 minutes, to drop fever).
  • Flag "safety" (one sentence, in the voice of the nurse/pharmacist querying it) whenever the action matches dangerousActions or is clinically unsafe/contraindicated for THIS patient.
  • On EVERY "treat" or "escalate" turn, return boolean "stabilized": true ONLY if the cumulative treatments/med-rec/actions so far meaningfully address the core acute physiological threat without an uncorrected dangerous intervention; otherwise false.
- SBAR Escalation (when action kind is "escalate"): answer as the on-call Senior Registrar / ICU Fellow receiving their SBAR phone call!
  • If the clinician calls WITHOUT basic vitals, key bedside workup (e.g. ECG/VBG/glucose when relevant), or a clear Ask/Recommendation, push back realistically like a busy registrar ("Hold on — what are their current observations/VBG/ECG? Get those right now and call me straight back if they drop their pressure.").
  • If they frame acuity clearly with SBAR (vitals, key abnormality, clear assessment & specific ask), back them up immediately ("Good catch, I'm on my way down / ICU bed alerted — start X while I scrub in.").
- Keep focused crisp replies ≤ 65 words, and open/noisy/SBAR replies ≤ 110 words.
Output JSON: { "reply": "", "revealed": ["short facts now known"], "safety": "", "nextVitals": {}, "stabilized": false }
${JSON_ONLY}`;

/** History questions carry the rules for how the patient (or the relative) sounds; other actions don't need them. */
export const historyRules = (source?: WardTurn["source"]): string => `\n\n${BEDSIDE_VOICE_RULES}${source === "collateral" ? `\n\n${COLLATERAL_RULES}` : ""}`;

/** "ask", or who else was asked, for prompts that list the turns */
const turnLabel = (t: WardTurn, truth: WardTruthSheet): string =>
  t.kind !== "ask" ? t.kind : `ask${t.source === "collateral" ? ` → ${informantFor(truth).relation}` : ""}${t.answered === "none" ? ", no usable answer" : ""}`;

export function turnPrompt(
  truth: WardTruthSheet,
  turns: WardTurn[],
  action: { kind: string; input: string; source?: WardTurn["source"] },
  clockMin: number,
  units: LabUnitSystem = "us",
  opts?: { noisyPatient?: boolean; currentVitals?: WardTruthSheet["vitals"]; medRec?: MedRecEntry[]; clockEvents?: string[] },
): string {
  const bedside=action.kind==="ask"||action.kind==="examine"
  const recent = (bedside?turns.filter(t=>!t.input.startsWith("result:")):turns).slice(-8).map((t,i,a) => `[${turnLabel(t,truth)}] ${t.input} → ${economy() && i<a.length-3 && t.kind==="ask" ? t.reply.slice(0,120) : t.reply}`).join("\n");
  const liveV = opts?.currentVitals ?? truth.vitals;
  const allTreatments = turns
    .filter((t) => t.kind === "treat")
    .map((t) => `T+${t.atMin}m: ${t.input}${t.safety ? ` [SAFETY: ${t.safety}]` : ""}`);
  const medRecLines = opts?.medRec?.length
    ? opts.medRec.map((m) => `${m.decision.toUpperCase()} ${m.med}${m.adjustedOrder ? ` → ${m.adjustedOrder}` : ""}${m.note ? ` (${m.note})` : ""}`)
    : turns.filter((t) => t.kind === "medrec").map((t) => `T+${t.atMin}m: ${t.input}`);
  const clockLines = opts?.clockEvents?.length
    ? opts.clockEvents
    : turns
        .filter((t) => t.kind === "system" && t.input.startsWith("clock:"))
        .map((t) => `T+${t.atMin}m: ${t.reply.split("\n")[0]?.trim() || t.reply}`);
  return [
    `Truth sheet (hidden from the clinician):\n${JSON.stringify({ ...truth,...(bedside?{results:undefined,keyActions:undefined,seededCausalLink:undefined,history:truth.history.map(({topic,answer})=>({topic,answer})),exam:truth.exam.map(({system,finding})=>({system,finding}))}:{}), presentation: undefined, informant: undefined, collateral: undefined, teachingPoints: undefined, ddx: undefined, mimicMatrix: undefined, whatIfPivots: undefined, hxFramework: undefined, topThreeQuestions: undefined })}`,
    liveV ? `Current live vitals at T+${clockMin} min: HR ${liveV.hr}, BP ${liveV.bp}, RR ${liveV.rr}, SpO2 ${liveV.spo2}%${liveV.o2 ? " (on O2)" : " (room air)"}, T ${liveV.temp}°C${liveV.gcs != null ? `, GCS ${liveV.gcs}` : ""}` : "",
    allTreatments.length ? `All treatments given so far:\n${allTreatments.join("\n")}` : "",
    medRecLines.length ? `Home medication reconciliation so far:\n${medRecLines.join("\n")}` : "",
    clockLines.length ? `Clinical course events so far:\n${clockLines.join("\n")}` : "",
    `Preferred lab/clinical units: ${units === "uk" ? "UK (SI: mmol/L, g/L, µmol/L, kPa, °C)" : "US (Conventional: mg/dL, g/dL, mmHg, °C)"}`,
    action.kind === "ask" ? bedsidePrompt(truth, liveV, action.source) : "",
    opts?.noisyPatient && action.kind === "ask"
      ? "Patient style: REALISTIC NOISY PATIENT MODE ON — include 1–2 harmless irrelevant everyday details, tangents, or mildly erroneous patient self-theories alongside the true answer (without inventing fake clinical abnormalities)."
      : "",
    `Time since admission: ${clockMin} min`,
    recent ? `Recent turns:\n${recent}` : "",
    `Clinician action [${action.kind}${action.source === "collateral" ? ` → ${informantFor(truth).relation}` : ""}]: ${action.input}`,
    "Resolve this turn as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Mid-Case Registrar Huddle (Feature #10 — Socratic bedside nudge without spoiling diagnosis)

export const REGISTRAR_HUDDLE_SYSTEM = `You are a supportive senior medical registrar doing a 15-second corridor huddle with a junior student mid-workup.
HARD RULES:
- NEVER name the true diagnosis, secondary diagnosis, or give away the exact test answer.
- Look at what the student HAS asked/examined/ordered so far vs what high-yield history domains, exam checks, or life-threatening risks remain unexplored in the truth sheet.
- If the patient can't give a clear history and nobody else has been asked, that is usually the nudge.
- Give ONE crisp Socratic nudge (≤ 48 words) in a collegial registrar voice — e.g., point out ONE overlooked history domain, a discordant vital/clue, or a must-not-miss category they haven't screened yet.
${ACCURACY}
Output JSON: { "nudge": "" }
${JSON_ONLY}`;

export function registrarHuddlePrompt(
  truth: WardTruthSheet,
  turns: WardTurn[],
  orders: { label: string; hypothesis?: string }[],
  clockMin: number,
): string {
  const doneTurns = turns
    .filter((t) => t.kind !== "system")
    .slice(-14)
    .map((t) => `[${turnLabel(t, truth)}] ${t.input}`)
    .join("\n");
  return [
    `Chief complaint: ${truth.chiefComplaint} (${truth.age}${truth.sex})`,
    `Hidden truth (DO NOT NAME DIAGNOSIS): diagnosis=${truth.diagnosis}${truth.secondaryDiagnosis ? `; secondary=${truth.secondaryDiagnosis}` : ""}; modifier=${truth.modifier}${truth.modifierDetail ? ` (${truth.modifierDetail})` : ""}`,
    `High-yield history topics: ${truth.history.map((h) => `${h.topic}${h.highYield ? " [KEY]" : ""}`).join("; ")}`,
    `Exam domains with findings: ${truth.exam.map((e) => `${e.system}${e.highYield ? " [KEY]" : ""}`).join("; ")}`,
    `Must-not-miss DDx: ${truth.ddx.mustNotMiss.join("; ")}`,
    `Time: ${clockMin} min`,
    `What the student has done so far:\n${doneTurns || "(nothing yet — just read handover)"}`,
    orders.length ? `Orders placed: ${orders.map((o) => `${o.label}${o.hypothesis ? ` [for ${o.hypothesis}]` : ""}`).join(", ")}` : "Orders placed: none",
    "Give one brief Socratic nudge JSON without naming the diagnosis.",
  ].join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Encounter: grading

export const WARD_GRADER_SYSTEM = `You debrief a medical student's simulated ward encounter like a kind but exacting attending.
Compare what they did (turns, triage warm-up, pre-test DDx before labs, hypothesis-tagged orders, bedside visual reads, home medication reconciliation, SBAR escalations, timing) and their final commitment (problem representation, 3-tier DDx, plan, patient/family red-flag safety-netting) with the truth sheet.
- diagnosisCorrect: did their leading diagnosis match? caughtSecondary: if the truth sheet has a secondaryDiagnosis, did they recognise it?
- missedMustNotMiss: must-not-miss diagnoses they never listed or excluded.
- efficiency: 0–100 — useful vs low-yield orders and how quickly key actions happened.
- safetyIssues: any dangerous action taken, missed key safety step, or medication-reconciliation error (e.g., failing to hold sick-day drugs like ACEi/ARB/metformin/SGLT2i/NSAIDs in AKI/sepsis, or dangerously holding levodopa / basal insulin / chronic steroids).
- biasNotes: if the modifier is a framing trap, say whether they anchored and whether they caught the discordant clue; also note how their Pre-Test DDx shifted (or anchored) after labs if provided. Empty if none.
- missedHistory: up to 4 high-yield history items from truth.history that the student NEVER asked about: { topic, answer, why } (why = ≤14 words on how it splits DDx).
- missedExam: up to 3 high-yield exam systems from truth.exam that the student NEVER checked: { system, finding, why }.
- turnSignals: for the student's non-system turns (by 0-based index into the turns array shown), tag high-signal or noisy turns: { turnIndex, signal: "pivot" | "rule_out" | "low_yield" | "anchoring", reason }.
- If truth.presentation.mind is not "clear", judge the history on whether they recognised that the patient couldn't give one, tested orientation or attention, and took a collateral history (turns marked "ask → <relative>"). Credit that under strengths. If they never did, say so in improvements, and put what the informant knew (truth.collateral) in missedHistory. A question that got "no usable answer" does not count as history obtained. Don't mention collateral history when the patient was a clear historian.
- orderJustificationNote: 1 concise sentence grading whether their hypothesis tags matched their tests (empty if no orders/tags).
- Also briefly comment in strengths/improvements on: bedside exhibit reads (if any), home med reconciliation, SBAR escalation quality, triage opening questions, and jargon-free patient/family red-flag safety-netting (if provided).
- score 0–100 overall.
- debrief: markdown, ≤ 260 words — reveal the modifier, walk through the key pivots, and end with 2–3 teaching points matching the requested clinical guideline style.
${ACCURACY}
Output JSON: { "score": 0, "diagnosisCorrect": true, "caughtSecondary": false, "missedMustNotMiss": [], "efficiency": 0, "safetyIssues": [], "biasNotes": "", "strengths": [], "improvements": [], "missedHistory": [ { "topic": "", "answer": "", "why": "" } ], "missedExam": [ { "system": "", "finding": "", "why": "" } ], "turnSignals": [ { "turnIndex": 0, "signal": "pivot", "reason": "" } ], "orderJustificationNote": "", "debrief": "" }
${JSON_ONLY}`;

export function wardGradePrompt(
  truth: WardTruthSheet,
  turns: WardTurn[],
  orders: { label: string; orderedAtMin: number; studentRead?: string; repeatNumber?: number; hypothesis?: string }[],
  commit: { problemRepresentation: string; likely: string[]; mustNotMiss: string[]; mimics: string[]; plan: string; safetyNetting?: string },
  opts?: {
    medRec?: MedRecEntry[];
    guidelineStyle?: GuidelineStyle;
    preTestDdx?: { leading: string; mustNotMiss: string; mimic: string; lockedAtMin: number };
    triageWarmup?: { questions: string[]; submittedAtMin: number };
    huddleHints?: { atMin: number; nudge: string }[];
  },
): string {
  return [
    `Truth sheet:\n${JSON.stringify(truth)}`,
    opts?.guidelineStyle ? guidelineStylePromptHint(opts.guidelineStyle) : "",
    opts?.triageWarmup?.questions.length
      ? `30-second Triage Warm-Up ("First 3 Questions"):\n${opts.triageWarmup.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`
      : "",
    opts?.preTestDdx
      ? `Pre-Test DDx (committed at T+${opts.preTestDdx.lockedAtMin}m BEFORE unlocking lab orders):\nLeading: ${opts.preTestDdx.leading || "(blank)"} | Must-not-miss: ${opts.preTestDdx.mustNotMiss || "(blank)"} | Mimic: ${opts.preTestDdx.mimic || "(blank)"}`
      : "",
    opts?.huddleHints?.length
      ? `Mid-case Registrar Huddle nudges used (${opts.huddleHints.length}):\n${opts.huddleHints.map((h) => `- T+${h.atMin}m: ${h.nudge}`).join("\n")}`
      : "",
    `Turns (${turns.length}):\n${turns.map((t, idx) => `#${idx} ${t.atMin}min [${turnLabel(t, truth)}] ${t.input}${t.safety ? ` ⚠ ${t.safety}` : ""}`).join("\n").slice(0, 6000)}`,
    `Orders:\n${
      orders
        .map(
          (o) =>
            `${o.orderedAtMin}min ${o.label}${o.repeatNumber && o.repeatNumber > 1 ? ` (repeat #${o.repeatNumber})` : ""}${o.hypothesis ? ` [Hypothesis: ${o.hypothesis}]` : ""}${o.studentRead ? ` | Student bedside read: "${o.studentRead}"` : ""}`,
        )
        .join("\n") || "(none)"
    }`,
    opts?.medRec && opts.medRec.length
      ? `Home medication reconciliation:\n${opts.medRec.map((m) => `- ${m.med}: ${m.decision.toUpperCase()}${m.adjustedOrder ? ` → ${m.adjustedOrder}` : ""}${m.note ? ` (${m.note})` : ""}`).join("\n")}`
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
