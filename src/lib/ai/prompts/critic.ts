// Stage 4 — NBME quality critic & auto-repair prompt (the deterministic checks live in ../quality.ts).

import type { Exam, PhysicianTask } from "../../types";
import type { DraftItem } from "../quality";
import { JSON_ONLY } from "./nbmeRules";
import { examRules, taskLine } from "./step2Prompts";

const STEP1_CHECKS = `1. Medical accuracy of every statement, value and association (stem, options and explanation).
2. Exactly one defensible best answer; no distractor is also correct.
3. Cover-the-options: the lead-in is answerable without seeing the options.
4. No diagnosis named and no buzzword/eponym leaks in the stem or chart.
5. Vignette order (vital signs first in the exam), labs with units and no high/low flags.
6. Option homogeneity, length/qualifier parity, no cueing words shared between stem and answer.
7. Explanation completeness: walkthrough, comparison table, every option in the breakdown, educational objective, FA tag.`;

const STEP2_CHECKS = `1. Standard of care: the keyed answer matches current guidelines (USPSTF, ACIP, ACOG, AAP, AHA/ACC, ATLS…) and every number is right and internally consistent.
2. Exactly one best action/answer for THIS patient now; every distractor is clearly wrong here yet right for a different pivot.
3. The stability pivot is respected: an unstable patient is never sent to imaging; resuscitation before definitive steps.
4. The stem does not already contain the result of the test that is the answer, and no option repeats a step already done.
5. Contraindications are honoured (pregnancy, renal/hepatic function, age, allergy, interactions).
6. Lead-in matches the physician task and passes cover-the-options; no diagnosis named when deducing it is the point.
7. Ethics items follow NBME positions (autonomy, capacity, surrogate order, confidentiality, disclosure); QI items prefer system fixes (forcing functions > double checks > education).
8. Option homogeneity and length parity; vitals first; labs with units, no flags.
9. Explanation completeness: walkthrough with pivots, algorithm/differential table, every option in the breakdown, educational objective, rule tag.`;

export function criticSystem(exam: Exam | undefined): string {
  return `${examRules(exam)}

You are now the NBME QUALITY CRITIC — a senior NBME item reviewer and board-certified physician.
Review the item against every rule above and fix it. Check, in order:
${exam === "step2ck" ? STEP2_CHECKS : STEP1_CHECKS}
Also fix every problem listed under "Automated checks".

Return ONLY what changes — never re-type unchanged parts:
{ "verdict": "pass" | "fixed", "problems": ["short description of each problem you found"], "patch": null | { …only the top-level fields you changed… } }
- Nothing to fix → {"verdict":"pass","problems":[],"patch":null}.
- Fixing → "patch" holds the corrected top-level fields in full (e.g. the whole "choices" array if any option changed, the whole "stem" if the stem changed, "correctChoiceId" if the key changed). Fields you leave out stay as they are.
- Allowed patch fields: stem, ehrTabs, arrowHeaders, leadIn, choices, correctChoiceId, preserveOrder, figureSpec, explanation.
- If you change the options or the key and the item has an explanation, include the corrected "explanation" too.
${JSON_ONLY}`;
}

/** Kept for callers that predate Step 2 CK support. */
export const CRITIC_SYSTEM = criticSystem("step1");

export function criticPrompt(
  item: DraftItem,
  issues: string[],
  format: string,
  style: string,
  task?: PhysicianTask,
  pivot?: string,
  context?: {
    hiddenDiagnosis?: string;
    testedConcept?: string;
    proof?: string;
    sourceExcerpt?: string;
    blindSolve?: { answer: string; ambiguous: boolean; reason?: string; disagreed: boolean };
  },
): string {
  const hasExplanation = !!(item.explanation.walkthrough || item.explanation.choiceBreakdown.length);
  const shown = hasExplanation ? item : { ...item, explanation: undefined };
  const blindNote = context?.blindSolve
    ? context.blindSolve.disagreed
      ? `INDEPENDENT BLIND SOLVE DISAGREED (CRITICAL — resolve this ambiguity or fix the key!): Blind solver picked "${context.blindSolve.answer || "none"}" (keyed "${item.correctChoiceId}"), ambiguous=${context.blindSolve.ambiguous}${context.blindSolve.reason ? `. Reason: ${context.blindSolve.reason}` : ""}`
      : `Independent blind solve agreed with keyed answer "${context.blindSolve.answer}" without seeing the key.`
    : "";
  return [
    `Format: ${format}. Style: ${style}.`,
    task ? taskLine(task) : "",
    pivot ? `Required clinical pivot: ${pivot}` : "",
    blindNote,
    context?.sourceExcerpt ? `Ground-truth source excerpt (verify every fact against this):\n${context.sourceExcerpt.slice(0, 1200)}` : "",
    context?.hiddenDiagnosis ? `Writer's intended diagnosis (verify independently — do not assume correct): ${context.hiddenDiagnosis}` : "",
    context?.testedConcept ? `Writer's intended concept: ${context.testedConcept}` : "",
    context?.proof ? `Writer's rationale (treat skeptically — check for leaps or double-correct distractors):\n${context.proof}` : "",
    hasExplanation ? "" : "This item has no explanation yet (it is written later) — review only the question part; skip the explanation checks.",
    issues.length ? `Automated checks found:\n${issues.map((i) => `- ${i}`).join("\n")}` : "Automated checks found no rule violations; review for accuracy and quality.",
    `Item:\n${JSON.stringify(shown, null, 1)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
