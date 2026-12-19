// Question-first generation.
//   1. CORE WRITER: plans the item inline (first JSON key) and writes only what the student sees before answering,
//      plus a short "proof" of the key. Small output → fast, and the critic can check it cheaply.
//   2. EXPLANATION WRITER: writes the UWorld-grade explanation later, against the final (checked, sorted) item.

import type { Exam, ExtractedFact, MediaItem } from "../../types";
import type { BlueprintPlan } from "../schemas";
import { FACT_KIND_META } from "../../types";
import { difficultyTierLine, GRAPH_SPEC_GUIDE } from "./itemWriter";
import { JSON_ONLY } from "./nbmeRules";
import { examRules, taskLine } from "./step2Prompts";

const PLAN_KEYS = `"plan": {
    "testedConcept": "exactly what the correct answer tests",
    "hiddenDiagnosis": "the diagnosis/condition the student must infer (never written in the stem)",
    "clinicalDisguise": "patient, setting and the 3–5 findings you will DESCRIBE (not name)",
    "forbiddenBuzzwords": ["names, eponyms, nicknames that would give it away"],
    "answerCategory": "the single category all options share",
    "imageQuery": "optional 2–5 word search phrase for a real clinical image, only if one would genuinely help"
  }`;

const CORE_SHAPE_STEP1 = `{
  ${PLAN_KEYS},
  "stem": "Paragraphs separated by a blank line. Demographics → complaint → HPI → exam (vitals first) → studies.",
  "ehrTabs": [ { "label": "History & Physical", "text": "..." }, { "label": "Vital Signs", "table": [["Temperature","Pulse","Respirations","Blood pressure"],["37.0°C (98.6°F)","88/min","16/min","128/82 mm Hg"]] } ],
  "arrowHeaders": ["Variable 1", "Variable 2", "Variable 3"],
  "leadIn": "Which of the following ...?",
  "choices": [ { "id": "A", "text": "...", "cells": ["↑","↓","↔"] } ],
  "correctChoiceId": "C",
  "preserveOrder": false,
  "proof": "One line on why the key is right for THIS patient, then one line per distractor on why it fails here."
}`;

const CORE_SHAPE_STEP2 = `{
  ${PLAN_KEYS},
  "discipline": "Medicine | Surgery | Pediatrics | Obstetrics & Gynecology | Psychiatry",
  "system": "one of the 13 USMLE systems",
  "stem": "Paragraphs separated by a blank line. Age/sex/setting → complaint → HPI/PMH/meds → vitals first, then exam → studies already done.",
  "ehrTabs": [ { "label": "ED Triage / H&P", "text": "..." }, { "label": "Vital Sign Trend", "table": [["Time","Pulse","Blood pressure"],["08:00","96/min","118/76 mm Hg"]] } ],
  "leadIn": "Which of the following is the most appropriate next step in management?",
  "choices": [ { "id": "A", "text": "..." } ],
  "correctChoiceId": "C",
  "preserveOrder": false,
  "proof": "One line on why the key is the standard of care for THIS patient now, then one line per distractor on why it fails here."
}`;

export function coreWriterSystem(exam: Exam | undefined): string {
  const step2 = exam === "step2ck";
  return `${examRules(exam)}

You are now the ITEM WRITER. Write ONE item — only the part the student sees before answering. The explanation is written separately later, so do NOT write one.
Work top-down in the JSON: fill "plan" FIRST (it decides everything after it), then the stem, lead-in and options, then "proof".
- If a blueprint is given, follow it unless it would break an NBME rule or be medically wrong — then fix it.
- Never write the hidden diagnosis or any forbidden buzzword in the stem${step2 ? " when deducing it is part of the task" : ""}; describe findings instead.
- Options: 5 (A–E), 6 only when needed; arrow tables 5–8 rows. All from the same category, similar length (±25%), no hedging on the key, every distractor a real trap. Exactly one best answer.
- Omit "ehrTabs" unless the format is EHR; omit "arrowHeaders" and "cells" unless the format is arrow.
- Write options in any order; they are sorted afterwards. Set "preserveOrder": true only for ordered numeric scales or anatomical sequences.
- "proof" is your own check: if you can't write a convincing line for every option, fix the item before answering.

Output JSON shape:
${step2 ? CORE_SHAPE_STEP2 : CORE_SHAPE_STEP1}
${JSON_ONLY}`;
}

function factLine(f: ExtractedFact): string {
  const tag = FACT_KIND_META[f.kind].label.toUpperCase();
  const meta = f.kind === "big_concept" || f.kind === "niche_pearl" ? `yield: ${f.yieldTag}; system: ${f.system}` : `system: ${f.system}${f.discipline ? `; discipline: ${f.discipline}` : ""}`;
  return `[${tag}${f.starred ? ", MUST-TEST" : ""}] ${f.title} — ${f.fact} (${meta})`;
}

export interface CoreSpecs {
  style: string;
  format: string;
}

export function coreWriterPrompt(
  plan: BlueprintPlan,
  fact: ExtractedFact | undefined,
  specs: CoreSpecs,
  opts: { attachedMedia?: MediaItem; allowGraphs?: boolean } = {},
): string {
  const step2 = plan.exam === "step2ck";
  const hasBlueprint = !!plan.clinicalDisguise || plan.distractors.length > 0;
  const visuals = opts.attachedMedia
    ? `ATTACHED EXHIBIT (already paired to this item — do not emit "figureSpec"):
Blinded exhibit label: "${opts.attachedMedia.caption || opts.attachedMedia.kind}"
Visual findings in the exhibit: ${opts.attachedMedia.description || opts.attachedMedia.title}
Use the exhibit without revealing the diagnosis. A teaching diagram, model or graph is an illustration. Never describe it as a patient specimen or imply that it was collected from this patient. Only refer to clinical findings actually shown.`
    : opts.allowGraphs === false
      ? 'Visuals: do NOT include "figureSpec".'
      : `Visuals (optional "figureSpec" key): ${GRAPH_SPEC_GUIDE}`;
  return [
    `Style: ${specs.style}`,
    `Format: ${specs.format}`,
    difficultyTierLine(plan.difficultyTier, plan.exam),
    step2
      ? taskLine(plan.task)
      : `Granularity: ${plan.granularity === "niche_pearl" ? "Niche FA pearl — recognisable vignette, lead-in zooms in on the niche detail." : "Core mechanism — test cause-and-effect / perturbation / compensation."}`,
    step2 && plan.discipline ? `Discipline: ${plan.discipline}` : "",
    plan.pivot ? `CLINICAL PIVOT (must drive the answer): ${plan.pivot}` : "",
    plan.angle ? `Angle for this slot (the lead-in must test this): ${plan.angle}` : "",
    plan.patientHint ? `Patient for variety (use it if clinically plausible for this condition; otherwise pick what fits): ${plan.patientHint}` : "",
    fact ? `${step2 ? (fact.id.startsWith("gap_") ? "Blueprint brief" : "Source note") : "First Aid source fact"}: ${factLine(fact)}` : "",
    hasBlueprint
      ? `Blueprint:\n${JSON.stringify(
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
          1,
        )}`
      : "",
    visuals,
    "Write the item as JSON (plan first).",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------

export function explanationWriterSystem(exam: Exam | undefined): string {
  const step2 = exam === "step2ck";
  return `${examRules(exam)}

You are now the EXPLANATION WRITER. The question below is final: its options are already in their final order and letters, and the key is fixed. Write its UWorld-grade explanation.
- Never change the question, the options or the key. Refer to options as "(Choice X)" using the letters given.
- walkthrough: Markdown, step by step from the clues to the answer, **bold** the high-yield associations${step2 ? " and the pivots; say what would change the answer" : ""}. 150–300 words. When a multi-step mechanism, biochemical pathway, endocrine feedback loop, or clinical algorithm clarifies the reasoning, include ONE compact fenced \`\`\`diagram block using @compartment groups, labeled arrows (A -->|enzyme| B), reversible arrows (<->), and inhibition T-bars (-|).
- comparisonTable: a Markdown table contrasting the tested entity with the 2–4 strongest distractors${step2 ? " (or the algorithm's branches)" : ""}.
- choiceBreakdown: EVERY option, including the key ("(Choice C) Correct — …"): why it is right/wrong here and the scenario in which a wrong one WOULD be correct.
- educationalObjective: 2–3 crisp sentences stating the testable rule.
- faFactTag: one line naming the ${step2 ? "guideline / management rule" : "First Aid fact"} tested.
- If you believe the key is medically wrong, still explain it but start "keyConcern" with a one-line description of the problem.
Output JSON shape:
{ "walkthrough": "...", "comparisonTable": "...", "choiceBreakdown": [ { "choiceId": "A", "text": "(Choice A) ..." } ], "educationalObjective": "...", "faFactTag": "...", "keyConcern": "" }
${JSON_ONLY}`;
}

export function explanationWriterPrompt(input: {
  stem: string;
  leadIn: string;
  choices: { id: string; text: string; cells?: string[] }[];
  arrowHeaders?: string[];
  correctChoiceId: string;
  brief?: { testedConcept?: string; hiddenDiagnosis?: string; proof?: string; factTitle?: string; fact?: string; task?: string };
}): string {
  const opts = input.choices.map((c) => `${c.id}. ${c.cells?.length ? c.cells.join(" / ") : c.text}`).join("\n");
  const b = input.brief ?? {};
  return [
    input.arrowHeaders?.length ? `Arrow-table columns: ${input.arrowHeaders.join(" / ")}` : "",
    `Stem:\n${input.stem}`,
    `Lead-in: ${input.leadIn}`,
    `Options:\n${opts}`,
    `Correct answer: ${input.correctChoiceId}`,
    b.hiddenDiagnosis ? `Hidden diagnosis: ${b.hiddenDiagnosis}` : "",
    b.testedConcept ? `Tested concept: ${b.testedConcept}` : "",
    b.task ? `Physician task: ${b.task}` : "",
    b.factTitle ? `Source fact: ${b.factTitle}${b.fact ? ` — ${b.fact}` : ""}` : "",
    b.proof ? `Writer's notes on the options:\n${b.proof}` : "",
    "Write the explanation JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
