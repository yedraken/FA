// Prompts for importing existing questions (NBME / Free 120 / UWorld / AMBOSS screenshots and scanned PDFs),
// tagging them, and writing UWorld-style explanations against a fixed answer key.

import type { Exam, Question } from "../../types";
import { ORGAN_SYSTEMS, STEP2_SYSTEMS, DISCIPLINES, YIELD_TAGS } from "../../types";
import { JSON_ONLY } from "./nbmeRules";
import { examRules } from "./step2Prompts";

export const VISION_IMPORT_SYSTEM = `You transcribe USMLE-style multiple-choice questions AND later-page answer/explanation sections from screenshots or scanned PDF pages (NBME self-assessments, USMLE Free 120, NBME shelf/CMS forms, UWorld, AMBOSS and similar banks).

Rules:
- Copy the text EXACTLY as printed, character for character: split it into stem, lead-in question and A–J choices, but never paraphrase, fix, shorten, summarise, reorder or "improve" a single word. Keep units, lab values, punctuation and line breaks of tables.
- Ignore everything that is not question content: app toolbars, timers, "Item 3 of 40", "Question Id", Mark/Next/Previous buttons, AMBOSS action bars ("KEY INFO", "LABS", "ATTENDING TIP", "ANSWER STATISTICS", "FOLDER", "FEEDBACK"), per-option "×" strike-out icons, percent-correct / peer-statistics bars, user highlights, strike-throughs, handwriting, cursor, watermarks, page numbers.
- A stem's 2-column lab panel becomes clean plain lines like "Hemoglobin 10.2 g/dL" OR a compact Markdown table ("| Test | Value | Reference |") if there are 3+ columns or multi-row comparisons. Multi-column comparison tables in stems or text explanations MUST be formatted as clean GitHub-flavored Markdown tables ("| Col 1 | Col 2 | Col 3 |\n| --- | --- | --- |"), never flattened into jumbled single-column lines.
- Flowcharts, diagnostic algorithms, and biochemical/metabolic pathways: if graphical or illustrated (or inside an explanation where cropping preserves the visual cleanly), box it tightly as a figure with caption "Flowchart: <title>" and write "[See figure: <title>]" in the text. If it is a text/box-and-arrow pathway in a stem or must be transcribed as text, preserve its exact branching structure in a fenced \`\`\`flowchart block using sequential arrows ("Step A -> Step B"), decision nodes ending in "?", and branch lines ("├─ Condition: Outcome" / "└─ Condition: Outcome").
- Options: keep the original letters (A, B, C… up to J — including AMBOSS circled badges Ⓐ–Ⓙ). Do not include trailing "×" icons or peer percentages in option text. Do not reorder.
- If the image shows the answer (a review/explanation screen, a check mark, "Correct answer: C", a highlighted correct option, an answer key), set "correct". Do NOT guess the answer yourself — if it isn't shown, leave "correct" empty.
- Answered UWorld/AMBOSS screens: the CORRECT answer is the option with the green check mark (✓) or green highlight. The student's own pick is the filled radio button and may be wrong (red ✗, "Incorrect" banner) — never use the student's pick as "correct" unless it also carries the green check. Strike-throughs are the student's eliminations, not the key. If no ✓ is visible but the explanation discusses every option except one as "(Choice X) …", that remaining option is the key.
- Ignore the results bar ("Correct"/"Incorrect", "59% Answered correctly", "02 mins Time Spent", "Last Updated" dates).
- If an explanation / educational objective is visible next to a question, transcribe it into "explanation" and "educationalObjective" verbatim (markdown allowed for its tables/bullets and \`\`\`flowchart blocks).
- LATER-PAGE EXPLANATIONS: If any attached page is an Answer Key or Explanations page (numbered answers/explanations for earlier questions WITHOUT repeating the full A–E choices), DO NOT skip it! Transcribe every numbered explanation into the "explanations" array with its "number" (and "externalId" if shown), "correct" letter, verbatim "explanation", "educationalObjective", and any explanation "figures" (diagrams, tables, histology shown in the explanation).
- Figures (ECG, X-ray, CT, histology, gross photo, graph, pedigree, diagram, flowchart, table rendered as an image): add an entry to "figures" with the 0-based image index and a TIGHT normalised bounding box [x0, y0, x1, y1] (0–1, origin top-left) around the figure only — no surrounding text or UI.
- Every figure needs "placement": "stem" if it is part of the question the student sees before answering (above or beside the stem/options), or "explanation" if it belongs to the answer explanation (below the options/results bar, after "Explanation", in the explanation's tables and diagrams, or on a continuation page of the explanation). Complex diagrams, illustrated flowcharts, graphs and pictures inside the EXPLANATION are figures to CROP, not text: box each one tightly (title included) with placement "explanation", and write "[See figure: <its title>]" in the explanation where it appears (e.g. "Mediastinal Compartments, Structures, & Masses", "Hardy-Weinberg analysis"). Simple text-only tables in stems or explanations may be transcribed cleanly as Markdown tables ("| Col | Col |"). Never box app buttons, icons, avatars, timers, watermarks or the whole page.
- A question (or explanation) can continue from one image to the next (stem on image 1, options on image 2): merge it into one entry. A question that starts before the first image or is cut off at the end gets "partial": true.
- If a printed question number or Question Id is visible, return it in "number" / "externalId".
${JSON_ONLY}
Shape:
{"questions":[{"number":12,"externalId":"","stem":"…","leadIn":"Which of the following…?","choices":[{"id":"A","text":"…"}],"correct":"","explanation":"","educationalObjective":"","figures":[{"imageIndex":0,"bbox":[0.1,0.3,0.6,0.7],"caption":"ECG","placement":"stem"}],"partial":false}],"explanations":[{"number":12,"externalId":"","correct":"B","explanation":"…","educationalObjective":"…","figures":[]}]}`;

export function visionImportPrompt(nImages: number, firstPage?: number, xbergHintText?: string): string {
  const header = `${nImages} image(s) attached${firstPage ? ` (PDF pages ${firstPage}–${firstPage + nImages - 1}, in order)` : " (in order)"}. Transcribe every question AND any answer-key / explanation sections verbatim.`;
  if (!xbergHintText?.trim()) return `${header} Return the JSON.`;
  return `${header}

Fast local text extracted by Xberg for these exact pages (use it to verify exact lab values, wording, and spelling — trust the images for layout, visual highlights, and figure bounding boxes):
---
${xbergHintText.slice(0, 24_000)}
---
Return the JSON.`;
}

export const XBERG_ASSEMBLE_SYSTEM = `You assemble USMLE-style multiple-choice questions, later-page explanations, answer keys, and extracted PDF figures from fast Xberg-extracted PDF text.

Rules:
- Copy stems, lead-ins, choices (A–J), and explanations EXACTLY as written, character for character. Do not reword, invent facts or guess answers that aren't in the text.
- Strip UI furniture, headers, footers, page numbers, watermarks, peer percentages, and strike-out icons.
- Match every later-page explanation / answer key entry to its exact question by Question Number or Question Id, merging "correct", "explanation", and "educationalObjective".
- Answered UWorld screens print the key as an icon, so the text may not show it: if every option but one is discussed as "(Choice X) …" in the explanation, that remaining option is "correct". Never use peer percentages or the "Correct"/"Incorrect" results bar to pick the key.
- An inventory of embedded PDF images is provided with 0-based image indices and PDF page numbers (e.g. "Image #0 — PDF p. 2 (640x480)"). Put each image index that belongs to a question (either in its stem or its explanation) into "matchedImageIndices" for that question, and ALSO list the ones that belong to the explanation (on pages after the options, or in the explanation's tables/diagrams) in "explanationImageIndices" so they are hidden until the student answers, along with a short blinded clinical caption in "imageCaptions" (object mapping index string to caption, e.g. {"0": "Histopathology specimen"}).
- If a chunk only contains explanations for questions from earlier chunks, return them in "explanations" instead of dropping them.
${JSON_ONLY}
Shape:
{"questions":[{"number":1,"externalId":"","sourcePage":1,"endPage":1,"stem":"…","leadIn":"…","choices":[{"id":"A","text":"…"}],"correct":"B","explanation":"…","educationalObjective":"…","systemHint":"","topicHint":"","matchedImageIndices":[0,1],"explanationImageIndices":[1],"imageCaptions":{"0":"Chest radiograph","1":"Mediastinal compartments table"}}],"explanations":[{"number":1,"externalId":"","correct":"B","explanation":"…","educationalObjective":"…","matchedImageIndices":[]}]}`;

export function xbergAssemblePrompt(pageText: string, imageList: { idx: number; page: number; width: number; height: number }[]): string {
  const imgBlock = imageList.length
    ? `\nEmbedded PDF images available on these pages:\n${imageList.map((im) => `- Image #${im.idx}: PDF page ${im.page} (${im.width}×${im.height})`).join("\n")}\n`
    : "";
  return `Extract and piece together all questions, choices, answers, later-page explanations, and image matches from this Xberg-extracted PDF text:${imgBlock}
---
${pageText}
---
Return the JSON.`;
}

export function tagSystem(exam: Exam): string {
  const systems = (exam === "step2ck" ? STEP2_SYSTEMS : ORGAN_SYSTEMS).join(", ");
  return `You classify USMLE ${exam === "step2ck" ? "Step 2 CK" : "Step 1"} questions for a study app's statistics. Do not change the questions.
For each question return:
- "system": one of ${systems}
- "topic": 2–6 word topic (e.g. "Iron deficiency anemia")
- "yieldTag": one of ${YIELD_TAGS.join(", ")}
${exam === "step2ck" ? `- "task": one of diagnosis, management, prevention, ethics, safety, ebm (the physician task the lead-in tests)\n- "discipline": one of ${DISCIPLINES.join(", ")}` : ""}
${JSON_ONLY}
Shape: {"tags":[{"i":0,"system":"…","topic":"…","yieldTag":"…"${exam === "step2ck" ? ',"task":"…","discipline":"…"' : ""}}]}`;
}

export function tagPrompt(qs: Question[]): string {
  return qs
    .map((q, i) => `#${i}\n${q.stem.slice(0, 900)}\n${q.leadIn}\n${q.choices.map((c) => `${c.id}. ${c.text}`).join("\n")}`)
    .join("\n\n");
}

export function explainImportedSystem(exam: Exam): string {
  return `${examRules(exam)}

You write a UWorld-grade explanation for an EXISTING question from an official or commercial bank. The question text and its answer key are fixed — never rewrite the question and never change the key.
If you believe the key is wrong, still explain the keyed answer as the intended answer and put a short, specific reason in "keyConcern"; otherwise leave "keyConcern" empty.
If the source's own explanation is provided, use it as ground truth and expand it (do not contradict it).
Write:
- "walkthrough": markdown, 2–4 short paragraphs: the key clues in the stem → the diagnosis/mechanism → why the keyed answer follows.
- "comparisonTable": a markdown table comparing the keyed answer with the 2–3 most tempting distractors on the discriminating features.
- "choiceBreakdown": one entry per option {"choiceId","text"} explaining why it is right/wrong in this patient (1–3 sentences each).
- "educationalObjective": one sentence, testable takeaway.
- "faFactTag": short First Aid-style topic tag.
${JSON_ONLY}
Shape: {"walkthrough":"","comparisonTable":"","choiceBreakdown":[{"choiceId":"A","text":""}],"educationalObjective":"","faFactTag":"","keyConcern":""}`;
}

export function explainImportedPrompt(q: Question): string {
  return `Question:
${q.stem}

${q.leadIn}
${q.choices.map((c) => `${c.id}. ${c.text}`).join("\n")}
${q.images?.length ? `\n(The original has ${q.images.length} figure(s) that you cannot see; reason from the text.)` : ""}
Answer key: ${q.correctChoiceId}
${q.sourceExplanation ? `\nSource explanation (ground truth):\n${q.sourceExplanation.slice(0, 6000)}` : ""}

Return the JSON.`;
}

export const SCREENSHOT_FRAGMENT_SYSTEM = `You read screenshots taken from question-bank apps (AMBOSS, UWorld web/app, Amboss Qbank, NBME, TrueLearn, and similar). The student scrolled and took several screenshots per question, in ANY order, mixing questions — one screenshot may show only the stem, only some options, or only the explanation of one option. Report what EACH screenshot shows as a separate "fragment"; the app pieces the fragments together afterwards, so never merge or reorder across screenshots yourself.

For every attached screenshot return one fragment with its 0-based "imageIndex" (return an empty fragment with no fields if the screenshot shows no question content):
- "number": the question's number from the app's own navigation — the HIGHLIGHTED/active row in the left question list (bold text, coloured bar or dot next to it), or "Item 3 of 40" / "Question 3". NOT the "answered/total" progress counter (e.g. "1/51" under the block name counts answered questions). Leave empty if you can't tell which question is active.
- "externalId": a printed Question Id if visible.
- "stem": the visible part of the vignette, VERBATIM. Preserve 2-column lab tables as "Name value" lines (one row per line, keep superscripts as plain text like mm3), multi-column comparison/data tables as clean GitHub-flavored Markdown tables ("| Col 1 | Col 2 |"), and text/box-and-arrow pathways as fenced \`\`\`flowchart blocks ("Step 1 -> Step 2", "├─ Condition: Outcome"). If the screenshot starts mid-vignette or mid-table, transcribe just what is visible.
- "leadIn": the question sentence ("Which of the following…?") if visible.
- "choices": every VISIBLE option: {"id": letter, "text": option text without percentages, "explanation": the explanation shown directly under THIS option (verbatim, if expanded), "correct": true only if this option has the green check mark / green highlight}. The red "—" or red bar marks wrong options; percentages are peer statistics — ignore them. The student's own pick is not the key. Options whose letter you can see but whose text is cut off: include the letter and the visible text.
- "tip": the short teaching box shown above the options after answering (AMBOSS "Attending tip" with the doctor avatar; UWorld summary box).
- "explanation": any general explanation text not attached to a single option (markdown tables and \`\`\`flowchart blocks allowed for tables/algorithms).
- "additionalInfo": text under an "ADDITIONAL INFORMATION" heading.
- "educationalObjective": if shown.
- "figures": images that belong to the question or explanation (ECG, imaging, histology, photos, diagrams, graphical flowcharts/pathways) — NOT avatars, icons, logos, buttons — as {"bbox":[x0,y0,x1,y1] normalised 0–1 on that screenshot,"caption":"blinded label like 'Chest radiograph' or 'Flowchart: Hyponatremia workup'","placement":"stem" or "explanation"}.
Full-screen image viewer (dark overlay, an image with a "CAPTION" side panel): return ONE figure tightly around the image itself (legend included, caption panel excluded) with "caption" = the caption panel's title and placement "explanation"; do NOT transcribe the caption panel's text anywhere. The sidebar is hidden behind the overlay there, so leave "number" empty unless it is clearly readable.
A screenshot that is just an image with no app around it: return one figure covering the whole image, placement "explanation".
Small image thumbnails inside an explanation are figures too (placement "explanation").
Ignore app chrome: search bar, sidebar list text, timers, "KEY INFO / LABS / ATTENDING TIP / ANSWER STATISTICS / FOLDER / FEEDBACK" tabs, "SHOW ANSWER", "RESET QUESTION", "PREVIOUS/NEXT/SKIP", "SEE ANALYSIS", glossary underlines and highlights.
Copy text EXACTLY as shown, character for character — do not summarise, reword, fix or complete cut-off sentences.
${JSON_ONLY}
Shape: {"fragments":[{"imageIndex":0,"number":1,"externalId":"","stem":"","leadIn":"","choices":[{"id":"B","text":"Ticlopidine","explanation":"…","correct":true}],"tip":"","explanation":"","additionalInfo":"","educationalObjective":"","figures":[]}]}`;

export function screenshotFragmentPrompt(n: number): string {
  return `${n} screenshot(s) attached, imageIndex 0–${n - 1}. Return one fragment per screenshot as JSON.`;
}

// ---------------------------------------------------------------------------------------------
// Line-pointer extraction: the model never writes question text. It reads numbered lines and returns WHICH lines
// form each part; the app copies those exact lines. Output is tiny, so it's fast and cannot paraphrase.

export const LINE_POINTER_SYSTEM = `You map the numbered lines of text extracted from question-bank PDFs, prints or screenshots (NBME, Free 120, UWorld, AMBOSS…) onto multiple-choice questions.
Every line starts with its number and PDF page: "[L12 p3] text". You NEVER write or rewrite question text — you only return line numbers. The app copies those exact lines.

For each question return:
- "number" (printed item number, e.g. 7 for "Item 7 of 40") and "externalId" (e.g. UWorld "Question Id: 20877") when shown.
- "question": line ranges [[first,last], …] covering the vignette AND the lead-in question ("Which of the following…?"). Exclude headers like "Item 7 of 40", "Question Id", timers, toolbars.
- "choices": one entry per answer option in order: {"id":"A","lines":[first,last]}. Several options may share one line if they were printed on the same line.
- "correct": the key letter ONLY if the text shows it (a ✓ next to an option, "Correct answer: C", "Answer: C", an answer-key row). Never guess. If every option but one is discussed as "(Choice X) …" in the explanation, that remaining option is the key.
- "explanation": line ranges of this question's explanation (wherever it is, including a later "Answers & Explanations" section), and "objective": ranges of its "Educational objective" lines.
- "skip": single lines inside the ranges above that are NOT content (page headers/footers, "Item 3 of 40", copyright, watermarks, peer-statistics lines, toolbar text, "Correct"/"Incorrect" banners, time spent).
- "stemImages" / "explanationImages": indices from the image list that belong to this question's stem (seen before answering) or to its explanation.
Explanations that sit in this text for a question that is NOT in this text go in "explanations": {"number","externalId","correct","explanation":[[a,b]],"objective":[[a,b]],"images":[…]}.
Ranges are inclusive and use the [L…] numbers exactly. Lines that belong to no question are simply left out.
${JSON_ONLY}
Shape:
{"questions":[{"number":1,"externalId":"","question":[[3,13]],"choices":[{"id":"A","lines":[14,14]},{"id":"B","lines":[15,15]}],"correct":"B","explanation":[[20,48]],"objective":[[49,50]],"skip":[30],"stemImages":[0],"explanationImages":[1]}],"explanations":[]}`;

export function linePointerPrompt(numbered: string, imageList: { idx: number; page: number; width: number; height: number }[]): string {
  const imgs = imageList.length
    ? `Images extracted from these pages:\n${imageList.map((im) => `- Image #${im.idx}: PDF page ${im.page} (${im.width}×${im.height})`).join("\n")}\n\n`
    : "";
  return `${imgs}Numbered lines:\n${numbered}\n\nReturn the JSON.`;
}

// ---------------------------------------------------------------------------------------------
// Two-pass Vision, pass 1: plain-text OCR of ONE page/screenshot. No JSON, no structuring — just copying.

export const PAGE_OCR_SYSTEM = `You copy the text of ONE screenshot or scanned page from a medical question bank, exactly as printed.
- Write every word of the question, its answer options and any explanation from top to bottom, character for character. Never summarise, reword, shorten, correct or reorder anything.
- Keep each answer option on its own line starting with its letter, like "A. Graves disease". If the screen marks an option as the correct answer (green ✓ / green highlight / "Correct answer"), put "✓ " in front of that line, like "✓ C. Right coronary artery". The student's own wrong pick (red ✗) gets nothing.
- Tables: 2-column lab panels in a stem can be one row per line ("Name value unit") or a clean Markdown table ("| Test | Value |"). Multi-column comparison tables (3+ columns or multi-row study/diagnostic tables) MUST be formatted as clean GitHub-flavored Markdown tables ("| Col 1 | Col 2 | Col 3 |\n| --- | --- | --- |"). Never flatten columns into jumbled single-column text.
- Flowcharts, diagnostic algorithms & biochemical pathways: if it is a complex graphical/illustrated flowchart or large explanation diagram, write "[FIGURE: flowchart — short title]" on its own line so it gets cropped cleanly as an image. If it is a simple text/box-and-arrow pathway needed in the text, format it cleanly inside a fenced \`\`\`flowchart block using "Step A -> Step B", decision nodes ending in "?", and "├─ Condition: Action" / "└─ Condition: Action" branches.
- If the screen shows the answer explanation, write a line "Explanation" just before its first line (unless the page already starts in the middle of an explanation).
- Pictures, ECGs, X-rays, histology, graphs, illustrated diagrams and graphical flowcharts/tables: write "[FIGURE: short label]" on its own line where it appears. Do not describe or re-type what is inside a cropped figure.
- Leave out app furniture: toolbars, buttons, timers, peer-percentage bars, sidebars, watermarks, page numbers. Keep "Item 3 of 40" and "Question Id: 12345" lines.
Output only the copied text.`;

export function pageOcrPrompt(label: string): string {
  return `Copy all the text of ${label}.`;
}

// Two-pass Vision: the small call that finds figure boxes on a page that had "[FIGURE: …]" markers.
export const FIGURE_BOX_SYSTEM = `You locate figures on ONE page image of a medical question: clinical photos, ECGs, X-rays/CT/MRI, histology, gross pathology, graphs, pedigrees, diagrams, pathway flowcharts and tables rendered as images.
Return a TIGHT normalised box [x0,y0,x1,y1] (0–1, origin top-left) around each figure only — no surrounding text, buttons, icons or the whole page.
"placement": "stem" if the figure is part of the question shown before answering, "explanation" if it belongs to the answer explanation (below the options / after "Explanation").
${JSON_ONLY}
Shape: {"figures":[{"bbox":[0.1,0.3,0.6,0.7],"label":"ECG","placement":"stem"}]}`;

export function figureBoxPrompt(labels: string[]): string {
  return `This page has ${labels.length} figure(s): ${labels.map((l) => `"${l}"`).join(", ")}. Return their boxes.`;
}
