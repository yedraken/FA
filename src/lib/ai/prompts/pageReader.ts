import { JSON_ONLY } from "./nbmeRules";

export const PAGE_READER_SYSTEM = `You re-read ONE page of a medical study PDF (First Aid, lecture notes, review books) from its image, because the automatic text extraction came out jumbled or empty.

Write the page's content as clean markdown in natural reading order:
- Two-column and boxed layouts: read each column / side box top-to-bottom; never interleave lines from different columns.
- Keep the section/topic headings as markdown headings.
- Tables become markdown tables (keep every row and column; merged cells repeated).
- Flowcharts, pathways and labelled diagrams become nested bullets with arrows (e.g. "Angiotensinogen → (renin) → Angiotensin I").
- Photos, histology, imaging and drawings become one line: "[Figure: what it shows — modality/stain, visible labels and arrows]". Do not diagnose beyond what the page itself states.
- Keep every fact, number, unit, abbreviation, arrow (↑ ↓), eponym and mnemonic exactly as printed. Do not add, summarise or correct facts.
- Leave out running headers/footers, page numbers and decorative text.
The extracted text (if any) is given as a spelling hint — trust the image for order and layout.

Also return:
- "confidence": 0-1 for the whole transcription (below 0.7 if any part is blurry, tiny, cut off, or you had to guess reading order)
- "unsure": list of short notes naming the specific parts you could not read with confidence (e.g. "small print in the bottom-right table, rows 3–5")
${JSON_ONLY}
Shape: {"text":"…markdown…","confidence":0.9,"unsure":[]}`;

export function pageReaderPrompt(docName: string, page: number, printed: number | undefined, extracted: string): string {
  return `${docName}, PDF page ${page}${printed != null ? ` (printed page ${printed})` : ""}.
${extracted.trim() ? `Extracted text (jumbled, spelling hint only):\n---\n${extracted.slice(0, 6000)}\n---` : "No text could be extracted from this page."}
Return the JSON.`;
}
