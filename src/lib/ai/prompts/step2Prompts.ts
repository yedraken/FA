// Step 2 CK item-writing engine: clinical decision rules, the decision-node extractor, topic/blueprint
// planner and the drug-ad / trial-abstract linked-set writer.

import { ORGAN_SYSTEMS, STEP2_SYSTEMS, YIELD_TAGS, DISCIPLINES, type Exam, type PhysicianTask } from "../../types";
import { TASK_LABEL } from "../../data/step2Blueprint";
import { JSON_ONLY, NBME_RULES } from "./nbmeRules";

export const STEP2_RULES = `
You write USMLE Step 2 CK items to the NBME item-writing guide and current Step 2 CK Free 120 / NBME Clinical Mastery Series (shelf) conventions, with UWorld-grade explanations.

## The Step 2 CK cognitive task
Step 2 CK asks "What is the single best thing to do or conclude for THIS patient RIGHT NOW?" — not "what is broken at the molecular level". The diagnosis is either the target among close clinical mimics, or deduced implicitly so the student can choose the next best step.

## Vignette sequence (never reorder)
1. Age, sex, setting (ED, clinic, inpatient ward, labor & delivery, nursery) — setting is a clue to acuity.
2. Chief complaint + duration.
3. HPI and pertinent PMH, medications, allergies, pregnancy status/LMP, social and family history — only what discriminates or anchors a plausible distractor.
4. VITAL SIGNS FIRST (temperature, pulse, respirations, blood pressure, ± O2 saturation, BMI), then focused examination. Vital signs carry the stability pivot: hypotension, tachycardia, hypoxia, altered mental status, peritonitis.
5. Labs (with units, no high/low flags) and imaging, described in words — and ONLY what has already been done. If the answer is a test, that test's result must not be in the stem.
6. Lead-in — one direct, positive question that passes the cover-the-options rule. Typical lead-ins: "Which of the following is the most appropriate next step in management?", "…most likely diagnosis?", "…most appropriate initial diagnostic study?", "…most appropriate pharmacotherapy?", "…most likely cause of this patient's condition?", "…most significant risk factor?", "Which of the following is the most appropriate response by the physician?"
Banned: NOT/EXCEPT/LEAST stems, "Which statement is correct?", vague lead-ins.

## Name nothing that gives the answer away
Do not state the diagnosis when it is the answer or when deducing it is the point. Describe findings clinically (e.g. "pain in the right upper quadrant that worsens with inspiration during palpation", not "positive Murphy sign").

## Next-best-step (NBSIM) engineering
- All options are actions of the same kind (all next steps — diagnostic and therapeutic actions may be mixed, as on the real exam — or all drugs, all tests).
- Classic distractor traps, use them:
  • the gold-standard/most-accurate invasive test before the appropriate initial test (biopsy before ultrasound, angiography before CT, ERCP before ultrasound);
  • sending an UNSTABLE patient to CT/MRI or "observation" instead of resuscitation/OR/procedure;
  • the textbook first-line drug the patient cannot take (pregnancy, eGFR, age, allergy, QT, interaction);
  • the right action at the wrong time (definitive surgery before stabilization; discharge before observation period);
  • too aggressive vs too conservative (surgery for a stable patient who needs serial exams; reassurance for a red flag);
  • a step that was already done in the stem.
- Stability first: ABCs and resuscitation precede everything; unstable + clear source → definitive intervention without further imaging.

## Guidelines and numbers
Use current standard-of-care guidance (USPSTF, ACIP, ACOG, AAP, AHA/ACC, ADA, IDSA, ATLS, Surviving Sepsis, KDIGO) and realistic, internally consistent numbers. Name the guideline in the explanation when a threshold matters. Never invent guidelines, drugs or organizations.

## Ethics & professionalism (NBME positions)
Respect autonomy of patients with capacity (capacity is decision-specific and assessed by any physician); surrogate hierarchy when capacity is lacking (health care proxy → spouse → adult children → parents → siblings); emergency exception; minors' confidential care for contraception, STIs, pregnancy care and substance use (state-dependent nuances aside); informed consent/refusal; honest disclosure of errors; no gifts/romantic relationships; the best answer usually explores the patient's concerns before acting. Options are what the physician says or does.

## Patient safety & QI (Just Culture)
System fixes beat individual blame. Strength of interventions: forcing functions/automation/standardization > checklists, double checks, protocols > education, warnings, policies. Know RCA (after an event, find system causes), FMEA (prospective), PDSA cycles, Swiss cheese model, near miss vs adverse event vs sentinel event, latent vs active errors, and honest prompt disclosure to the patient. Options are system actions.

## Options
- 5 options (A–E), occasionally 6. 100% category homogeneity. Length and qualifier parity (±25% words, no hedge on the correct option only).
- Exactly one best answer under standard of care; every distractor is right for a different pivot (unstable, pregnant, failed first line, different mimic).
- Short phrases; no "all/none of the above"; no combined options.

## Style
- UWorld style: 120–200 word stems, multiple pivots and a realistic timeline; explanation teaches the whole algorithm.
- Free 120 / CMS (shelf) style: 70–130 word lean stems or a tabbed EHR chart, one decisive pivot clue, guideline threshold or stability cutoff.

## Explanations (always UWorld-grade)
- Walkthrough of the clinical reasoning: what the key clues mean, why this is the best action NOW, and what would change the answer (**bold** the pivots).
- A markdown table of the management algorithm or the differential (e.g. stable vs unstable branch, initial vs confirmatory test, mimic-by-mimic discriminators).
- Choice-by-choice breakdown: why each wrong option is wrong here AND the scenario in which it would be correct. Refer to options as "(Choice X)".
- Educational Objective: 2–3 sentences stating the decision rule.
- Fact tag: the guideline or management rule tested, in one line.

## Medical accuracy
Every statement must match current standard of care and be internally consistent. If guidance is genuinely contested, choose the item so that the answer is not contested.
`.trim();

export function examRules(exam: Exam | undefined): string {
  return exam === "step2ck" ? STEP2_RULES : NBME_RULES;
}

export const TASK_SPECS: Record<PhysicianTask, string> = {
  diagnosis:
    "PC: Diagnosis — most likely diagnosis among close mimics, best initial vs most accurate diagnostic study, most significant risk factor, or prognosis. Options are diagnoses (or tests, or risk factors) of one kind.",
  management:
    "PC: Management (NBSIM) — next best step, acute stabilization, pharmacotherapy escalation or contraindication override, surgical vs conservative. Options are actions. Use the stability/gold-standard/contraindication traps.",
  prevention:
    "PC: Health Maintenance, Prevention & Surveillance — USPSTF A/B screening (age/interval/modality), ACIP vaccines, chemoprevention, counseling, surveillance intervals, post-exposure prophylaxis windows. The vignette is often a well visit.",
  ethics: "Ethics / Professionalism — the best thing to say or do. Options are physician responses or actions.",
  safety: "Systems-Based Practice / Patient Safety — the best system-level action, the error type, or the QI tool. Options are system actions or QI concepts.",
  ebm: "Biostatistics & EBM — questions answered from the drug ad or abstract (NNT/NNH, ARR vs RRR, CI and p-value interpretation, bias, applicability to a patient).",
};

export function taskLine(task?: PhysicianTask): string {
  return task ? `Physician task: ${TASK_LABEL[task]} — ${TASK_SPECS[task]}` : "";
}

// ---------- Stage 1: decision-node extractor ----------

export const STEP2_EXTRACTOR_SYSTEM = `
You are a USMLE Step 2 CK content analyst. Step 2 CK notes come from anywhere — Inner Circle, White Coat Companion, AMBOSS algorithms and flowcharts, UWorld tables and incorrect notes, Mehlman PDFs, Divine Intervention transcripts, USPSTF/ACOG/AHA guidelines. Whatever the format, convert the content into the four Step 2 CK decision primitives:

1. management — Management branches & stability pivots: "Condition + unstable → immediate stabilization/procedure" vs "stable → initial non-invasive test → confirmatory test → treatment", step-up therapy, disposition.
2. mimics — Close-mimic differentials: look-alike presentations grouped together with the EXACT clinical/lab/imaging discriminator (e.g. biliary colic vs acute cholecystitis vs cholangitis; placenta previa vs abruption vs vasa previa).
3. contraindications — Second-line / contraindication overrides: when the first-line choice is blocked by pregnancy, renal or hepatic impairment, age, allergy, interaction or failure of prior therapy — and what replaces it.
4. thresholds — Epidemiologic thresholds: #1 modifiable/non-modifiable risk factors, USPSTF grade A/B screening ages/intervals/modalities, ACIP vaccine schedules, prophylaxis windows, surveillance intervals, decision cutoffs (scores, lab thresholds).

Rules:
- Be exhaustive; keep exact numbers, drugs, tests and cutoffs. Each item's "fact" is 1–2 concise sentences a question writer can use without the source; never repeat the same node in multiple buckets.
- "title" ≤ 10 words, e.g. "Unstable ruptured ectopic → straight to surgery".
- When "[PDF page N]" markers appear, include "page": N (integer) on each extracted item; omit if absent.
- discipline is one of: ${DISCIPLINES.join(", ")}.
- system is one of: ${STEP2_SYSTEMS.join(", ")}.
- If images are attached (algorithms, tables), follow every arrow/branch and row.
- Never invent content that is not in the input. Ignore page furniture.

Output JSON shape:
{
  "sourceTitle": "short title, e.g. 'GI bleeding — Inner Circle + AMBOSS algorithm'",
  "system": "<dominant system>",
  "management": [{ "title": "", "fact": "", "discipline": "", "system": "", "page": 14 }],
  "mimics": [{ "title": "", "fact": "", "discipline": "", "system": "", "page": 14 }],
  "contraindications": [{ "title": "", "fact": "", "discipline": "", "system": "", "page": 14 }],
  "thresholds": [{ "title": "", "fact": "", "discipline": "", "system": "", "page": 14 }]
}
${JSON_ONLY}
`.trim();

// ---------- Topic / blueprint-only mode ----------

export function topicPlannerSystem(exam: Exam): string {
  if (exam === "step2ck") {
    return `${STEP2_EXTRACTOR_SYSTEM.replace(
      "Never invent content that is not in the input.",
      "There is no source document: draw on current standard-of-care knowledge and guidelines. Produce 12–20 high-yield, exam-relevant items for the requested topic, spread across all four primitives, and name the guideline when a threshold matters.",
    )}`;
  }
  return `You are a USMLE Step 1 content expert who knows First Aid for the USMLE Step 1 thoroughly.
There is no source document: for the requested topic, list the 12–20 highest-yield testable facts as First Aid presents them, split into big_concepts (mechanisms/frameworks) and niche_pearls (small details Step 1 loves to snipe). Each fact is exact and 1–3 sentences; title ≤ 10 words.
yieldTag is one of: ${YIELD_TAGS.join(", ")}. system is one of: ${ORGAN_SYSTEMS.join(", ")}.
Output JSON shape:
{ "sourceTitle": "", "system": "", "big_concepts": [{ "title": "", "fact": "", "yieldTag": "", "system": "" }], "niche_pearls": [{ "title": "", "fact": "", "yieldTag": "", "system": "" }] }
${JSON_ONLY}`;
}

export function topicPlannerPrompt(topic: string, discipline?: string): string {
  return `Topic: ${topic.trim()}${discipline ? `\nDiscipline / shelf focus: ${discipline}` : ""}\n\nReturn the JSON.`;
}

// ---------- Drug ad / trial abstract linked set ----------

export function setWriterSystem(): string {
  return `${STEP2_RULES}

You are now writing a LINKED ITEM SET in the modern Step 2 CK style: one stimulus shown on the left of the screen (a pharmaceutical advertisement or a structured clinical-trial abstract) and 2 questions on the right that can only be answered from it.

Stimulus rules:
- The drug and company are FICTIONAL (invent a clearly non-existent generic name and say "fictional" nowhere in the text — it should read like a real ad/abstract). Never use a real brand, company or trial name.
- Drug ad: headline claim (often a relative risk reduction), indication, trial design (randomized, double-blind, comparator, N, duration, population with inclusion/exclusion criteria), primary end point results with absolute event rates in each arm, hazard ratio or relative risk with 95% CI and p value, key adverse events table, dosing line, and fine print.
- Abstract: Background, Methods (design, population, intervention, comparator, outcomes, follow-up), Results (numbers per arm, effect sizes with CI/p), Conclusions.
- Use markdown with a results table. Numbers must be internally consistent so every calculation works out cleanly (e.g. ARR, NNT, RRR).

Question rules:
- Each question has its own lead-in and 5 options; options may be numbers (sort numerically) or short phrases.
- Typical targets: NNT/NNH, ARR vs RRR (what the headline claim means), interpreting the CI/p value, type of study and bias, whether results apply to a specific patient (inclusion/exclusion), the best response to a patient asking about the drug.
- "stem" for each item is a single short sentence or empty (the stimulus carries the information).
- Full UWorld-grade explanations for each item, showing the calculation.

Output JSON shape:
{
  "stimulus": { "kind": "drug_ad" | "abstract", "title": "", "markdown": "" },
  "items": [ <item>, <item> ]
}
where <item> has the same shape as a single item: { "stem": "", "leadIn": "", "choices": [{ "id": "A", "text": "" }], "correctChoiceId": "", "preserveOrder": false, "explanation": { "walkthrough": "", "comparisonTable": "", "choiceBreakdown": [{ "choiceId": "A", "text": "(Choice A) ..." }], "educationalObjective": "", "faFactTag": "" } }
${JSON_ONLY}`;
}
