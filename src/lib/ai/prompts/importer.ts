// Prompts for importing existing questions (NBME / Free 120 / UWorld / AMBOSS screenshots and scanned PDFs),
// tagging them, and writing UWorld-style explanations against a fixed answer key.

import type { Exam, Question } from "../../types";
import { ORGAN_SYSTEMS, STEP2_SYSTEMS, DISCIPLINES, YIELD_TAGS } from "../../types";
import { JSON_ONLY } from "./nbmeRules";
import { examRules } from "./step2Prompts";

export const VISION_IMPORT_SYSTEM = `You transcribe USMLE-style multiple-choice questions AND later-page answer/explanation sections from screenshots or scanned PDF pages (NBME self-assessments, USMLE Free 120, NBME shelf/CMS forms, UWorld, AMBOSS and similar banks).

Rules:
- Transcribe VERBATIM into clean NBME/UWorld exam format (vignette stem, bolded lead-in question, plain A–J choices). Do not paraphrase, fix, shorten, summarise or "improve" anything. Keep units, lab values, punctuation and line breaks of tables.
- Ignore everything that is not question content: app toolbars, timers, "Item 3 of 40", "Question Id", Mark/Next/Previous buttons, AMBOSS action bars ("KEY INFO", "LABS", "ATTENDING TIP", "ANSWER STATISTICS", "FOLDER", "FEEDBACK"), per-option "×" strike-out icons, percent-correct / peer-statistics bars, user highlights, strike-throughs, handwriting, cursor, watermarks, page numbers.
- A stem's lab table becomes plain lines like "Hemoglobin 10.2 g/dL".
- Options: keep the original letters (A, B, C… up to J — including AMBOSS circled badges Ⓐ–Ⓙ). Do not include trailing "×" icons or peer percentages in option text. Do not reorder.
- If the image shows the answer (a review/explanation screen, a check mark, "Correct answer: C", a highlighted correct option, an answer key), set "correct". Do NOT guess the answer yourself — if it isn't shown, leave "correct" empty.
- Answered UWorld/AMBOSS screens: the CORRECT answer is the option with the green check mark (✓) or green highlight. The student's own pick is the filled radio button and may be wrong (red ✗, "Incorrect" banner) — never use the student's pick as "correct" unless it also carries the green check. Strike-throughs are the student's eliminations, not the key. If no ✓ is visible but the explanation discusses every option except one as "(Choice X) …", that remaining option is the key.
- Ignore the results bar ("Correct"/"Incorrect", "59% Answered correctly", "02 mins Time Spent", "Last Updated" dates).
- If an explanation / educational objective is visible next to a question, transcribe it into "explanation" and "educationalObjective" verbatim (markdown allowed for its tables/bullets).
- LATER-PAGE EXPLANATIONS: If any attached page is an Answer Key or Explanations page (numbered answers/explanations for earlier questions WITHOUT repeating the full A–E choices), DO NOT skip it! Transcribe every numbered explanation into the "explanations" array with its "number" (and "externalId" if shown), "correct" letter, verbatim "explanation", "educationalObjective", and any explanation "figures" (diagrams, tables, histology shown in the explanation).
- Figures (ECG, X-ray, CT, histology, gross photo, graph, pedigree, diagram, table rendered as an image): add an entry to "figures" with the 0-based image index and a TIGHT normalised bounding box [x0, y0, x1, y1] (0–1, origin top-left) around the figure only — no surrounding text or UI.
- Every figure needs "placement": "stem" if it is part of the question the student sees before answering (above or beside the stem/options), or "explanation" if it belongs to the answer explanation (below the options/results bar, after "Explanation", in the explanation's tables and diagrams, or on a continuation page of the explanation). Tables, diagrams, flowcharts, graphs and pictures inside the EXPLANATION are figures to CROP, not text: box each one tightly (title included) with placement "explanation", and do NOT re-type its contents — write only "[See figure: <its title>]" in the explanation where it appears (e.g. "Mediastinal Compartments, Structures, & Masses", "Hardy-Weinberg analysis"). The lab-value table in a question STEM is the exception: type it as "Name value" lines because it's needed to answer. Never box app buttons, icons, avatars, timers, watermarks or the whole page.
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

export const XBERG_ASSEMBLE_SYSTEM = `You assemble USMLE-style multiple-choice questions, later-page explanations, answer keys, and extracted PDF figures from fast Xberg-extracted PDF text into clean NBME/UWorld exam format.

Rules:
- Preserve stems, lead-ins, choices (A–J), and explanations VERBATIM. Do not invent facts or guess answers that aren't in the text.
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
- "stem": the visible part of the vignette, VERBATIM, including lab tables as "Name value" lines (one row per line, keep superscripts as plain text like mm3). If the screenshot starts mid-vignette or mid-table, transcribe just what is visible.
- "leadIn": the question sentence ("Which of the following…?") if visible.
- "choices": every VISIBLE option: {"id": letter, "text": option text without percentages, "explanation": the explanation shown directly under THIS option (verbatim, if expanded), "correct": true only if this option has the green check mark / green highlight}. The red "—" or red bar marks wrong options; percentages are peer statistics — ignore them. The student's own pick is not the key. Options whose letter you can see but whose text is cut off: include the letter and the visible text.
- "tip": the short teaching box shown above the options after answering (AMBOSS "Attending tip" with the doctor avatar; UWorld summary box).
- "explanation": any general explanation text not attached to a single option.
- "additionalInfo": text under an "ADDITIONAL INFORMATION" heading.
- "educationalObjective": if shown.
- "figures": images that belong to the question or explanation (ECG, imaging, histology, photos, diagrams) — NOT avatars, icons, logos, buttons — as {"bbox":[x0,y0,x1,y1] normalised 0–1 on that screenshot,"caption":"blinded label like 'Chest radiograph'","placement":"stem" or "explanation"}.
Ignore app chrome: search bar, sidebar list text, timers, "KEY INFO / LABS / ATTENDING TIP / ANSWER STATISTICS / FOLDER / FEEDBACK" tabs, "SHOW ANSWER", "RESET QUESTION", "PREVIOUS/NEXT/SKIP", "SEE ANALYSIS", glossary underlines and highlights.
Transcribe VERBATIM — do not summarise, fix or complete cut-off sentences.
${JSON_ONLY}
Shape: {"fragments":[{"imageIndex":0,"number":1,"externalId":"","stem":"","leadIn":"","choices":[{"id":"B","text":"Ticlopidine","explanation":"…","correct":true}],"tip":"","explanation":"","additionalInfo":"","educationalObjective":"","figures":[]}]}`;

export function screenshotFragmentPrompt(n: number): string {
  return `${n} screenshot(s) attached, imageIndex 0–${n - 1}. Return one fragment per screenshot as JSON.`;
}
