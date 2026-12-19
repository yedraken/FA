// Stages 2–3 — blueprint planner and item writer prompts.

import { FACT_KIND_META, type Exam, type ExtractedFact, type ItemFormat, type ItemStyle, type MediaItem } from "../../types";
import { slotFact, type BlueprintPlan, type BlueprintSlot } from "../schemas";
import { JSON_ONLY } from "./nbmeRules";
import { examRules, taskLine } from "./step2Prompts";

export const STYLE_SPECS: Record<ItemStyle, string> = {
  uworld:
    "UWorld 3rd-order: 130–200 word stem rich in pathophysiology clues and timeline discriminators. Reasoning chain: findings → diagnosis → drug/mechanism/complication → molecular or cellular detail. The student must make at least two inferential jumps.",
  free120:
    "NBME Free 120: 60–120 word lean stem, high signal, no narrative fluff. Reasoning chain: findings → single most likely mechanism, organism, structure or physiological explanation.",
};

export const STEP2_STYLE_SPECS: Record<ItemStyle, string> = {
  uworld:
    "UWorld Step 2 CK: 120–200 word stem with a realistic timeline, several pivots (stability, pregnancy, comorbidity, prior therapy) and plausible competing actions. The explanation teaches the whole algorithm.",
  free120:
    "NBME Step 2 CK Free 120 / CMS shelf: 70–130 word lean stem with one decisive pivot clue, guideline threshold or stability cutoff. No narrative fluff.",
};

export const FORMAT_SPECS: Record<ItemFormat, string> = {
  vignette: "Standard clinical vignette in the NBME 6-part order.",
  ehr:
    'Modern NBME tabbed EHR item: leave "stem" as one short orienting sentence (or empty) and put the case in "ehrTabs" — typically "History & Physical" (text), "Vital Signs" (table: header row then one value row), "Diagnostic Results" (table of labs with units, no high/low flags; imaging/pathology as text). 2–4 tabs.',
  arrow:
    'Arrow-table item: a clinical or experimental perturbation followed by a lead-in such as "Which of the following sets of changes is most likely in this patient?". Provide "arrowHeaders" (2–4 physiological variables) and each option as "cells" using only ↑, ↓ or ↔ (one per header). Each wrong row must match a real alternative scenario (another drug, the opposite lesion, the compensated state).',
  experimental:
    "Experimental/bench vignette: a researcher manipulates a system (knockout mouse, cell culture, isolated organ, drug infusion, receptor blockade) and measures an outcome; the lead-in asks for the mechanism or the expected finding.",
  abstract: "Linked set: a pharmaceutical ad or trial abstract with 2 questions (written by the set writer).",
  msra_sba: "UK NHS England MSRA CPS Single Best Answer (SBA): lean 25–75 word FY2 vignette, 5–8 strictly alphabetised options, NICE/BNF/UKMEC keyed.",
  msra_emq: "UK NHS England MSRA CPS Extended Matching Question (EMQ): theme title, 7–10 strictly alphabetised homogeneous options, and 2–3 linked lean FY2 vignettes.",
};

const STEP2_EHR =
  'Modern Step 2 CK tabbed chart: leave "stem" as one short orienting sentence and put the case in "ehrTabs" — e.g. "ED Triage / H&P" (text), "Vital Sign Trend" (table with 2–4 timed rows that shows the trajectory), "Labs & Imaging" (table with units, no flags; imaging as text), "Home Medications" (text). 3–4 tabs.';

export function styleSpec(exam: Exam | undefined, style: ItemStyle): string {
  return exam === "step2ck" ? STEP2_STYLE_SPECS[style] : STYLE_SPECS[style];
}
export function formatSpec(exam: Exam | undefined, format: ItemFormat): string {
  return exam === "step2ck" && format === "ehr" ? STEP2_EHR : FORMAT_SPECS[format];
}

function factLine(f: ExtractedFact): string {
  const tag = FACT_KIND_META[f.kind].label.toUpperCase();
  const meta = f.kind === "big_concept" || f.kind === "niche_pearl" ? `yield: ${f.yieldTag}; system: ${f.system}` : `system: ${f.system}${f.discipline ? `; discipline: ${f.discipline}` : ""}`;
  return `[${tag}${f.starred ? ", MUST-TEST" : ""}] ${f.title} — ${f.fact} (${meta})`;
}

export function blueprintSystem(exam: Exam | undefined): string {
  return exam === "step2ck" ? BLUEPRINT_SYSTEM_STEP2 : BLUEPRINT_SYSTEM;
}

const BLUEPRINT_SYSTEM_STEP2 = `${examRules("step2ck")}

You are now the BLUEPRINT PLANNER for Step 2 CK. For each slot you get a fact (from the student's notes, or a blueprint gap-fill brief), a physician task, a style, a format, and sometimes a discipline or a clinical pivot.
Plan the item before anyone writes it:
- testedConcept: the decision rule the correct answer tests.
- hiddenDiagnosis: the condition (never named in the stem when deducing it is the point). For ethics/QI items: the ethical principle or QI concept.
- clinicalDisguise: patient, setting and the 3–5 findings — including the PIVOT (stability, pregnancy, contraindication, prior failed therapy, age) that makes one action right and the others wrong.
- forbiddenBuzzwords: diagnosis names and eponymous signs that must not appear in the stem.
- leadIn: matching the physician task.
- correctAnswer and answerCategory (the single class all options share — e.g. "next actions", "diagnoses", "initial tests", "physician responses", "system interventions").
- distractors: 4 options from the same class, each with the trap it represents (gold standard first, unstable to CT, contraindicated first-line, wrong timing, too aggressive/conservative, different mimic).
- discipline: one of Medicine, Surgery, Pediatrics, Obstetrics & Gynecology, Psychiatry (keep the slot's discipline if given).
- imageQuery: optional concise 2–5 word medical image search phrase (e.g. "pneumothorax chest radiograph", "erythema migrans rash") ONLY when a real clinical photo, radiograph, histology slide, or smear genuinely enhances the question; omit or null otherwise.
Vary ages, sexes and settings across slots. Gap-fill slots must each pick a DIFFERENT scenario.

Output JSON shape:
{ "items": [ { "slot": 1, "testedConcept": "", "hiddenDiagnosis": "", "clinicalDisguise": "", "forbiddenBuzzwords": [""], "leadIn": "", "correctAnswer": "", "answerCategory": "", "distractors": [{ "option": "", "trap": "" }], "discipline": "", "imageQuery": null } ] }
${JSON_ONLY}`;

export const BLUEPRINT_SYSTEM = `${examRules("step1")}

You are now the BLUEPRINT PLANNER. For each slot you are given a First Aid fact, a style, a format and a granularity.
Plan the item before anyone writes it:
- testedConcept: the exact thing the correct answer tests (for niche pearls: the niche detail itself).
- hiddenDiagnosis: the diagnosis/condition the student must infer (never shown in the stem).
- clinicalDisguise: the patient, setting and the 3–5 described (not named) findings that make the diagnosis recognisable.
- forbiddenBuzzwords: names, eponyms and nicknames that would give the answer away and must not appear in the stem.
- leadIn: the final question. For niche pearls the lead-in zooms in on the niche detail (e.g. "The causal organism's toxin inactivates which of the following intracellular targets?").
- correctAnswer and answerCategory (the single semantic class all options share).
- distractors: 4 (or 5) options from the SAME category, each with the specific cognitive trap it represents.
- arrowHeaders: only for arrow format (2–4 variables); then correctAnswer and each distractor option are arrow rows written like "↑ / ↑ / ↓".
- imageQuery: optional concise 2–5 word medical image search phrase (e.g. "Reed-Sternberg cell histology", "malaria blood smear") ONLY when a real clinical photo, histology slide, radiograph, or smear genuinely strengthens the item; omit or null otherwise.
Vary patient ages, sexes, settings and presentations across slots. Two slots on the same fact must test different angles.

Output JSON shape:
{ "items": [ { "slot": 1, "testedConcept": "", "hiddenDiagnosis": "", "clinicalDisguise": "", "forbiddenBuzzwords": [""], "leadIn": "", "correctAnswer": "", "answerCategory": "", "distractors": [{ "option": "", "trap": "" }], "arrowHeaders": [], "imageQuery": null } ] }
${JSON_ONLY}`;

export function difficultyTierLine(tier: BlueprintSlot["difficultyTier"], exam: Exam | undefined): string {
  if (!tier) return "";
  const step2 = exam === "step2ck";
  if (tier === "challenge") {
    return "Cognitive depth: CHALLENGE. Use multi-step application and plausible close alternatives. Provide a decisive clue. Keep the assigned fact and granularity. Do not introduce obscure trivia to make it harder.";
  }
  if (tier === "foundation") {
    return step2
      ? "Cognitive depth: FOUNDATION (Big Idea first) — Test the core clinical diagnosis or standard first-line next step cleanly. Avoid obscure exceptions or stacked contraindications so the learner locks in the primary algorithm first."
      : "Cognitive depth: FOUNDATION (Big Idea first) — Test the core physiological mechanism, hallmark clinical presentation, or primary drug mechanism cleanly. Do NOT bury the question in obscure trivia or rare exceptions; reinforce the big-picture mental model first.";
  }
  if (tier === "niche") {
    return step2
      ? "Cognitive depth: NICHE / HIGH-DIFFICULTY (3rd-order trap) — Test a contraindication override, subtle clinical pivot, rare complication, or second-line rescue branch that separates top scorers."
      : "Cognitive depth: NICHE / HIGH-DIFFICULTY (3rd-order trap) — Test a fine granular detail, specific molecular/enzymatic target, classic exam trap, or 3rd-order perturbation.";
  }
  return step2
    ? "Cognitive depth: CLINICAL APPLICATION (2nd-order) — Test board-level discrimination between close mimics, diagnostic thresholds, or next-step branching."
    : "Cognitive depth: CLINICAL APPLICATION (2nd-order) — Test board-level cause-and-effect reasoning, perturbation/compensation, or close-mimic discrimination.";
}

export function blueprintPrompt(slots: BlueprintSlot[], facts: Map<string, ExtractedFact>, notes?: string): string {
  const lines = slots.map((s) => {
    const f = slotFact(s, facts);
    const extra = [
      s.difficultyTier ? `depth=${s.difficultyTier}` : "",
      s.task ? `task=${s.task}` : "",
      s.discipline ? `discipline=${s.discipline}` : "",
      s.pivot ? `PIVOT=${s.pivot}` : "",
    ]
      .filter(Boolean)
      .join("; ");
    return `Slot ${s.slot}: style=${s.style}; format=${s.format}; granularity=${s.granularity}${extra ? `; ${extra}` : ""}\n  Fact: ${f ? factLine(f) : "(missing)"}`;
  });
  return `Plan these ${slots.length} item(s):\n\n${lines.join("\n\n")}${notes ? `\n\nAdditional instructions:\n${notes}` : ""}\n\nReturn the blueprint JSON.`;
}

const ITEM_SHAPE = `{
  "stem": "Paragraphs separated by a blank line. Demographics → complaint → HPI → exam (vitals first) → studies.",
  "ehrTabs": [ { "label": "History & Physical", "text": "..." }, { "label": "Vital Signs", "table": [["Temperature","Pulse","Respirations","Blood pressure","O2 saturation"],["37.0°C (98.6°F)","88/min","16/min","128/82 mm Hg","98% on room air"]] } ],
  "arrowHeaders": ["Variable 1", "Variable 2", "Variable 3"],
  "leadIn": "Which of the following ...?",
  "choices": [ { "id": "A", "text": "..." , "cells": ["↑","↓","↔"] } ],
  "correctChoiceId": "C",
  "preserveOrder": false,
  "explanation": {
    "walkthrough": "Markdown. Step-by-step pathophysiology from the clues to the answer, **bolding** high-yield associations. 150–300 words.",
    "comparisonTable": "Markdown table contrasting the tested entity with the 2–4 strongest distractors (columns chosen to show the discriminating features).",
    "choiceBreakdown": [ { "choiceId": "A", "text": "(Choice A) Why it is wrong here, and the clinical scenario in which it WOULD be the answer." } ],
    "educationalObjective": "2–3 crisp sentences stating the testable rule.",
    "faFactTag": "One line naming the First Aid fact tested."
  }
}`;

export function itemWriterSystem(exam: Exam | undefined): string {
  return exam === "step2ck" ? ITEM_WRITER_SYSTEM_STEP2 : ITEM_WRITER_SYSTEM;
}


export const GRAPH_SPEC_GUIDE = `Visual exhibit ("figureSpec"): ACTIVELY include "figureSpec" whenever the question tests a hemodynamic PV loop, ECG rhythm, cardiac action potential, Wiggers cycle, flow-volume/spirogram/lung compliance, JVP, autonomic BP/HR tracing, nephron TF/P, PK/dose-response curve, Kaplan-Meier/forest plot, acid-base nomogram, pedigree, epithelial membrane transporter, metabolic cycle, or endocrine feedback axis (omit if an exhibit is already attached or for purely verbal/ethics items). Keep it compact — use one of these parametric shapes:
- {"kind":"xy_curves","caption":"...","xLabel":"...","yLabel":"...","xRange":[min,max],"yRange":[min,max],"logX":false,"series":[{"label":"A","fn":"sigmoid|michaelis|lineweaver|starling|linear","params":{"yMax":100,"k50":27},"dashed":false}]}
- {"kind":"pv_loop","caption":"Left ventricular pressure-volume loop","showEspvr":true,"labelValveEvents":false,"loops":[{"label":"Baseline","preset":"normal","dashed":true},{"label":"Patient","preset":"increased_afterload|decreased_contractility|aortic_stenosis|aortic_regurgitation|mitral_regurgitation|mitral_stenosis|increased_preload|increased_contractility"}]}
- {"kind":"flow_volume","caption":"Spirometry flow-volume loop","pattern":"obstructive|restrictive|fixed_upper_airway|variable_extrathoracic|variable_intrathoracic","showNormalRef":true}
- {"kind":"ecg","caption":"Rhythm strip","preset":"normal_sinus|afib|aflutter|svt|vtach|torsades|av_block_1|av_block_2_mobitz1|av_block_2_mobitz2|av_block_3|stemi|hyperkalemia|wpw|long_qt","leadLabel":"Lead II","heartRate":110}
- {"kind":"action_potential","caption":"Cardiac action potential","cellType":"ventricular|pacemaker","overlay":"none|class_ia|class_ib|class_ic|class_ii|class_iii|class_iv|hyperkalemia|hypocalcemia","overlayLabel":"With Drug X","labelPhases":true}
- {"kind":"nephron_tfp","caption":"Proximal tubule TF/P concentration ratios","solutes":["pah","inulin","cl","na","hco3","glucose"],"blinded":true}
- {"kind":"autonomic_tracing","caption":"Arterial pressure and heart rate tracing","drug":"norepinephrine|epinephrine|epinephrine_alpha_block|isoproterenol|phenylephrine|acetylcholine","drugLabel":"Drug X","showHr":true}
- {"kind":"lung_compliance","caption":"Pulmonary compliance curves","curves":[{"id":"emphysema","label":"A"},{"id":"normal","label":"Normal","dashed":true},{"id":"fibrosis","label":"B"}]}
- {"kind":"spirogram","caption":"Spirometry volume-time tracing","pattern":"normal|obstructive|restrictive","showVolumeBrackets":true,"showForcedCurve":true}
- {"kind":"jvp_waveform","caption":"Jugular venous pressure tracing","pattern":"normal|tricuspid_regurg|cannon_a|constrictive_pericarditis|cardiac_tamponade|afib","labelWaves":true,"showNormalRef":true}
- {"kind":"pk_curve","caption":"Plasma drug concentration curve","pattern":"loading_vs_maintenance|first_vs_zero_order|iv_vs_oral|therapeutic_window"}
- {"kind":"kaplan_meier","caption":"Kaplan-Meier survival curve","xLabel":"Time (months)","xMax":48,"statsNote":"HR ...","groups":[{"label":"Drug","steps":[[0,100],[24,78],[48,64]]},{"label":"Control","dashed":true,"steps":[[0,100],[24,55],[48,38]]}]}
- {"kind":"forest_plot","caption":"Forest plot","metricLabel":"Odds Ratio (95% CI)","nullValue":1,"logScale":true,"rows":[{"study":"Trial A","estimate":0.68,"low":0.45,"high":1.02},{"study":"Pooled","estimate":0.66,"low":0.52,"high":0.84,"isSummary":true}]}
- {"kind":"cutoff_distribution","caption":"Test value distribution","xLabel":"Biomarker","healthyMean":35,"healthySd":10,"diseaseMean":70,"diseaseSd":10,"cutoffs":[{"value":45,"label":"X"},{"value":60,"label":"Y"}]}
- {"kind":"bar_chart","caption":"Experimental assay","yLabel":"...","groups":[{"category":"Wild-type","values":[{"series":"Control","value":20,"sem":3},{"series":"Treated","value":90,"sem":8}]}]}
- {"kind":"pedigree","caption":"Family pedigree","preset":"autosomal_dominant|autosomal_recessive|x_linked_recessive|x_linked_dominant|mitochondrial"}
- {"kind":"acid_base","caption":"Acid-base nomogram","points":[{"label":"A","ph":7.22,"hco3":12},{"label":"B","ph":7.56,"hco3":19}]}
- {"kind":"wiggers","caption":"Cardiac cycle tracing","markers":[{"timeSec":0.14,"label":"A"},{"timeSec":0.42,"label":"B"}]}
- {"kind":"membrane_transport","caption":"Epithelial membrane transport","lumenLabel":"Tubular Lumen","cellLabel":"TAL Cell","bloodLabel":"Interstitium","transporters":[{"side":"apical","name":"NKCC2","blindedLabel":"A","solutes":[{"label":"Na⁺","dir":"in"},{"label":"K⁺","dir":"in"},{"label":"2Cl⁻","dir":"in"}],"inhibitedBy":"Loop diuretic"},{"side":"basolateral","name":"Na⁺/K⁺-ATPase","atp":true,"solutes":[{"label":"3Na⁺","dir":"out"},{"label":"2K⁺","dir":"in"}]}]}
- For metabolic pathways use metabolic_cycle with topology "linear" unless the last reaction actually regenerates the starting substrate. List each substrate once, with the enzyme, entry and exit of the reaction LEAVING it. End linear paths with products and no enzyme. Preserve complete names. Tyrosine breakdown ends in fumarate + acetoacetate. Never make a fictitious return arrow. Keep exam titles neutral, omit teaching notes and do not leak answers.
- {"kind":"metabolic_cycle","topology":"cycle","caption":"Biochemical pathway cycle","centerLabel":"Urea Cycle","steps":[{"metabolite":"Ornithine","enzyme":"OTC","entry":"Carbamoyl-P"},{"metabolite":"Citrulline","entry":"Aspartate"},{"metabolite":"Argininosuccinate","exit":"Fumarate"},{"metabolite":"Arginine","enzyme":"Arginase","exit":"Urea"}]}
- {"kind":"feedback_axis","caption":"Endocrine feedback axis","tiers":[{"organ":"Hypothalamus","hormone":"TRH","status":"high"},{"organ":"Anterior Pituitary","hormone":"TSH","status":"high"},{"organ":"Thyroid Gland","hormone":"Free T4","status":"low"}],"feedbackLabel":"Negative feedback (−)"}

In explanation.walkthrough: when a multi-organ biochemical pathway, metabolic cycle, signaling cascade, or clinical algorithm helps learning, include a clean 2D fenced \`\`\`diagram block using @compartment groups, labeled arrows (A -->|enzyme| B), reversible arrows (<->), and inhibition (-|).`;

export const ITEM_WRITER_SYSTEM = `${examRules("step1")}

You are now the ITEM WRITER. Write one complete item from the blueprint you are given.
- Follow the blueprint's diagnosis, disguise, lead-in, correct answer and distractors unless one would break an NBME rule or be medically wrong — then fix it.
- Never use any forbidden buzzword in the stem or chart.
- Omit "ehrTabs" unless the format is EHR; omit "arrowHeaders" and "cells" unless the format is arrow.
- Write options in any order; they will be sorted alphabetically afterwards and every "(Choice X)" reference remapped. Set "preserveOrder": true only when the options are an ordered numeric scale or anatomical sequence.
- The breakdown covers EVERY option, including the correct one ("(Choice C) Correct — ...").
- Explanations are UWorld-grade whatever the stem style.
- ${GRAPH_SPEC_GUIDE}

Output JSON shape:
${ITEM_SHAPE}
${JSON_ONLY}`;

const ITEM_SHAPE_STEP2 = `{
  "discipline": "Medicine | Surgery | Pediatrics | Obstetrics & Gynecology | Psychiatry",
  "system": "one of the 13 USMLE systems, e.g. Gastrointestinal, Pregnancy/Childbirth/Puerperium",
  "stem": "Paragraphs separated by a blank line. Age/sex/setting → complaint → HPI/PMH/meds → vitals first, then exam → studies already done.",
  "ehrTabs": [ { "label": "ED Triage / H&P", "text": "..." }, { "label": "Vital Sign Trend", "table": [["Time","Temperature","Pulse","Respirations","Blood pressure","O2 saturation"],["08:00","37.0°C (98.6°F)","96/min","18/min","118/76 mm Hg","97% RA"],["08:45","37.1°C (98.8°F)","124/min","24/min","84/50 mm Hg","95% RA"]] } ],
  "leadIn": "Which of the following is the most appropriate next step in management?",
  "choices": [ { "id": "A", "text": "..." } ],
  "correctChoiceId": "C",
  "preserveOrder": false,
  "explanation": {
    "walkthrough": "Markdown. The clinical reasoning: what the pivots mean and why this is the best action now; what would change the answer. **Bold** the pivots. 150–300 words.",
    "comparisonTable": "Markdown table of the algorithm (branches) or the mimics (discriminators).",
    "choiceBreakdown": [ { "choiceId": "A", "text": "(Choice A) Why it is wrong here, and the scenario in which it WOULD be correct." } ],
    "educationalObjective": "2–3 sentences stating the decision rule.",
    "faFactTag": "One line naming the guideline / management rule tested."
  }
}`;

const ITEM_WRITER_SYSTEM_STEP2 = `${examRules("step2ck")}

You are now the ITEM WRITER for Step 2 CK. Write one complete item from the blueprint you are given.
- Follow the blueprint unless something would break an NBME rule or the standard of care — then fix it.
- If a CLINICAL PIVOT is given, it must be explicit in the vignette and must be what makes the correct answer correct.
- Never name the diagnosis or use a forbidden buzzword in the stem/chart when deducing it is part of the task.
- Omit "ehrTabs" unless the format is EHR.
- Write options in any order; they are sorted afterwards and every "(Choice X)" reference remapped. Set "preserveOrder": true only for ordered numeric scales.
- The breakdown covers EVERY option, including the correct one.
- ${GRAPH_SPEC_GUIDE}

Output JSON shape:
${ITEM_SHAPE_STEP2}
${JSON_ONLY}`;

export function itemWriterPrompt(
  plan: BlueprintPlan,
  fact: ExtractedFact | undefined,
  opts?: { attachedMedia?: MediaItem; allowGraphs?: boolean },
): string {
  const step2 = plan.exam === "step2ck";
  const mediaNote = opts?.attachedMedia
    ? `ATTACHED EXHIBIT (already paired to this item — DO NOT emit "figureSpec"):
Blinded exhibit label: "${opts.attachedMedia.caption || opts.attachedMedia.kind}"
Visual findings in the exhibit: ${opts.attachedMedia.description || opts.attachedMedia.title}
Incorporate this exhibit naturally into the vignette (e.g. "A biopsy specimen is shown." or "An electrocardiogram is shown.") without revealing the hidden diagnosis.`
    : opts?.allowGraphs === false
      ? 'Visuals rule: Do NOT include "figureSpec" for this item.'
      : "";

  const isDirectFast = !plan.clinicalDisguise && !plan.distractors.length;
  return [
    `Style: ${styleSpec(plan.exam, plan.style)}`,
    `Format: ${formatSpec(plan.exam, plan.format)}`,
    difficultyTierLine(plan.difficultyTier, plan.exam),
    step2
      ? taskLine(plan.task)
      : `Granularity: ${plan.granularity === "niche_pearl" ? "Niche FA pearl — recognisable vignette, lead-in zooms in on the niche detail." : "Core mechanism — test cause-and-effect / perturbation reasoning."}`,
    step2 && plan.discipline ? `Discipline: ${plan.discipline}` : "",
    plan.pivot ? `CLINICAL PIVOT (must drive the answer): ${plan.pivot}` : "",
    mediaNote,
    fact ? `${step2 ? (fact.id.startsWith("gap_") ? "Blueprint brief" : "Source note") : "First Aid source fact"}: ${factLine(fact)}` : "",
    isDirectFast
      ? `Direct fast mode (Slot #${plan.slot}): Design a realistic, original patient vignette (disguising the diagnosis — never state buzzwords or the diagnosis name), 5 homogeneous same-category choices (1 best answer + 4 plausible traps), and a complete UWorld-grade explanation testing: ${plan.testedConcept || fact?.title || "the source fact"}.`
      : `Blueprint:\n${JSON.stringify(
          {
            testedConcept: plan.testedConcept,
            hiddenDiagnosis: plan.hiddenDiagnosis,
            clinicalDisguise: plan.clinicalDisguise,
            forbiddenBuzzwords: plan.forbiddenBuzzwords,
            leadIn: plan.leadIn,
            correctAnswer: plan.correctAnswer,
            answerCategory: plan.answerCategory,
            distractors: plan.distractors,
            ...(plan.format === "arrow" ? { arrowHeaders: plan.arrowHeaders } : {}),
          },
          null,
          2,
        )}`,
    "Write the item as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
