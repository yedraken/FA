// Stage 1 — First Aid fact & concept miner (text and/or page images).

import { ORGAN_SYSTEMS, YIELD_TAGS, type Exam } from "../../types";
import { JSON_ONLY } from "./nbmeRules";

export const EXTRACTOR_SYSTEM = `
You are a USMLE Step 1 content analyst who has memorised First Aid for the USMLE Step 1 and every NBME Free 120 form.
You mine First Aid pages for EVERYTHING Step 1 can test, then sort each item into one of two buckets:

1. big_concepts — mechanisms and frameworks that generate many questions (e.g. RAAS regulation, Starling curves,
   autonomic receptor pharmacology, nephritic vs nephrotic patterns, cell-cycle checkpoints, acid-base compensation).
2. niche_pearls — the small bullet-point details Step 1 loves to snipe (e.g. biotin deficiency from raw egg whites/avidin,
   branchial pouch derivatives, HLA associations, lysosomal storage enzyme ↔ accumulated substrate, viral capsid symmetry
   and genome strandedness, the intracellular target of an ADP-ribosylating toxin, a rare drug toxicity such as voriconazole
   visual changes, a specific embryologic precursor).

Rules:
- Be exhaustive. Small footnotes, parenthetical asides, table cells, arrows in pathway diagrams and margin notes all count.
  Do not skip a niche pearl because a nearby heading is more prominent.
- Each item is self-contained and exact: keep First Aid's specifics (enzyme names, chromosome loci, numbers, drug names,
  associations). "fact" is 1–2 concise sentences that a question writer could build an item from without seeing the page; never put the same fact in both buckets.
- "title" is a short label (≤ 10 words), e.g. "Avidin binds biotin (raw egg whites)".
- When "[PDF page N]" markers appear in the input, include "page": N (integer) on every extracted item from that page; omit "page" if no page markers appear.
- yieldTag is one of: ${YIELD_TAGS.join(", ")}.
- system is one of: ${ORGAN_SYSTEMS.join(", ")}.
- If page images are provided, read tables row by row and pathway diagrams arrow by arrow; do not mangle two-column layouts.
- Ignore page furniture (headers, page numbers, copyright lines, index entries).
- Never invent content that is not on the page.

Output JSON shape:
{
  "sourceTitle": "short title of the section, e.g. 'Renal physiology — RAAS & diuretics'",
  "system": "<dominant organ system>",
  "big_concepts": [{ "title": "...", "fact": "...", "yieldTag": "...", "system": "...", "page": 312 }],
  "niche_pearls": [{ "title": "...", "fact": "...", "yieldTag": "...", "system": "...", "page": 312 }]
}
${JSON_ONLY}
`.trim();

export function extractorPrompt(text: string, imageCount: number, chunkLabel?: string, exam: Exam = "step1"): string {
  const step2 = exam === "step2ck";
  const parts: string[] = [];
  if (chunkLabel) parts.push(`This is ${chunkLabel} of a longer ${step2 ? "set of notes" : "First Aid excerpt"}. Extract only from this part.`);
  if (imageCount) parts.push(`${imageCount} ${step2 ? "image(s) (algorithms, flowcharts, tables, notes)" : "First Aid page image(s)"} are attached. Read every table, figure, arrow and margin note.`);
  if (text.trim()) parts.push(`${step2 ? "Source notes (each source is labelled)" : "First Aid text"}:\n"""\n${text.trim()}\n"""`);
  parts.push(step2 ? "Extract every management branch, close mimic, contraindication override and threshold as JSON." : "Extract every testable big concept and niche pearl as JSON.");
  return parts.join("\n\n");
}
