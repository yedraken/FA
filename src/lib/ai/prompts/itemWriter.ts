// Stages 2–3 — blueprint planner and item writer prompts.

import type { ExtractedFact, ItemFormat, ItemStyle } from "../../types";
import type { BlueprintPlan, BlueprintSlot } from "../schemas";
import { JSON_ONLY, NBME_RULES } from "./nbmeRules";

export const STYLE_SPECS: Record<ItemStyle, string> = {
  uworld:
    "UWorld 3rd-order: 130–200 word stem rich in pathophysiology clues and timeline discriminators. Reasoning chain: findings → diagnosis → drug/mechanism/complication → molecular or cellular detail. The student must make at least two inferential jumps.",
  free120:
    "NBME Free 120: 60–120 word lean stem, high signal, no narrative fluff. Reasoning chain: findings → single most likely mechanism, organism, structure or physiological explanation.",
};

export const FORMAT_SPECS: Record<ItemFormat, string> = {
  vignette: "Standard clinical vignette in the NBME 6-part order.",
  ehr:
    'Modern NBME tabbed EHR item: leave "stem" as one short orienting sentence (or empty) and put the case in "ehrTabs" — typically "History & Physical" (text), "Vital Signs" (table: header row then one value row), "Diagnostic Results" (table of labs with units, no high/low flags; imaging/pathology as text). 2–4 tabs.',
  arrow:
    'Arrow-table item: a clinical or experimental perturbation followed by a lead-in such as "Which of the following sets of changes is most likely in this patient?". Provide "arrowHeaders" (2–4 physiological variables) and each option as "cells" using only ↑, ↓ or ↔ (one per header). Each wrong row must match a real alternative scenario (another drug, the opposite lesion, the compensated state).',
  experimental:
    "Experimental/bench vignette: a researcher manipulates a system (knockout mouse, cell culture, isolated organ, drug infusion, receptor blockade) and measures an outcome; the lead-in asks for the mechanism or the expected finding.",
};

function factLine(f: ExtractedFact): string {
  return `[${f.kind === "niche_pearl" ? "NICHE PEARL" : "BIG CONCEPT"}${f.starred ? ", MUST-TEST" : ""}] ${f.title} — ${f.fact} (yield: ${f.yieldTag}; system: ${f.system})`;
}

export const BLUEPRINT_SYSTEM = `${NBME_RULES}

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
Vary patient ages, sexes, settings and presentations across slots. Two slots on the same fact must test different angles.

Output JSON shape:
{ "items": [ { "slot": 1, "testedConcept": "", "hiddenDiagnosis": "", "clinicalDisguise": "", "forbiddenBuzzwords": [""], "leadIn": "", "correctAnswer": "", "answerCategory": "", "distractors": [{ "option": "", "trap": "" }], "arrowHeaders": [] } ] }
${JSON_ONLY}`;

export function blueprintPrompt(slots: BlueprintSlot[], facts: Map<string, ExtractedFact>, notes?: string): string {
  const lines = slots.map((s) => {
    const f = facts.get(s.factId);
    return `Slot ${s.slot}: style=${s.style}; format=${s.format}; granularity=${s.granularity}\n  Fact: ${f ? factLine(f) : "(missing)"}`;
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

export const ITEM_WRITER_SYSTEM = `${NBME_RULES}

You are now the ITEM WRITER. Write one complete item from the blueprint you are given.
- Follow the blueprint's diagnosis, disguise, lead-in, correct answer and distractors unless one would break an NBME rule or be medically wrong — then fix it.
- Never use any forbidden buzzword in the stem or chart.
- Omit "ehrTabs" unless the format is EHR; omit "arrowHeaders" and "cells" unless the format is arrow.
- Write options in any order; they will be sorted alphabetically afterwards and every "(Choice X)" reference remapped. Set "preserveOrder": true only when the options are an ordered numeric scale or anatomical sequence.
- The breakdown covers EVERY option, including the correct one ("(Choice C) Correct — ...").
- Explanations are UWorld-grade whatever the stem style.

Output JSON shape:
${ITEM_SHAPE}
${JSON_ONLY}`;

export function itemWriterPrompt(plan: BlueprintPlan, fact: ExtractedFact | undefined): string {
  return [
    `Style: ${STYLE_SPECS[plan.style]}`,
    `Format: ${FORMAT_SPECS[plan.format]}`,
    `Granularity: ${plan.granularity === "niche_pearl" ? "Niche FA pearl — recognisable vignette, lead-in zooms in on the niche detail." : "Core mechanism — test cause-and-effect / perturbation reasoning."}`,
    fact ? `First Aid source fact: ${factLine(fact)}` : "",
    `Blueprint:\n${JSON.stringify(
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
