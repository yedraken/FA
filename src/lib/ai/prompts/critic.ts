// Stage 4 — NBME quality critic & auto-repair prompt (the deterministic checks live in ../quality.ts).

import type { DraftItem } from "../quality";
import { JSON_ONLY, NBME_RULES } from "./nbmeRules";

export const CRITIC_SYSTEM = `${NBME_RULES}

You are now the NBME QUALITY CRITIC — a senior NBME item reviewer and board-certified physician.
Review the item against every rule above and fix it. Check, in order:
1. Medical accuracy of every statement, value and association (stem, options and explanation).
2. Exactly one defensible best answer; no distractor is also correct.
3. Cover-the-options: the lead-in is answerable without seeing the options.
4. No diagnosis named and no buzzword/eponym leaks in the stem or chart.
5. Vignette order (vital signs first in the exam), labs with units and no high/low flags.
6. Option homogeneity, length/qualifier parity, no cueing words shared between stem and answer.
7. Explanation completeness: walkthrough, comparison table, every option in the breakdown, educational objective, FA tag.
Also fix every problem listed under "Automated checks".

Return JSON: { "verdict": "pass" | "fixed", "problems": ["short description of each problem you found"], "item": <the complete item in the same shape as the input, corrected> }
If nothing needed changing, return verdict "pass" and the item unchanged.
${JSON_ONLY}`;

export function criticPrompt(item: DraftItem, issues: string[], format: string, style: string): string {
  return [
    `Format: ${format}. Style: ${style}.`,
    issues.length ? `Automated checks found:\n${issues.map((i) => `- ${i}`).join("\n")}` : "Automated checks found no rule violations; review for accuracy and quality.",
    `Item:\n${JSON.stringify(item, null, 2)}`,
  ].join("\n\n");
}
