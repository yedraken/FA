// "Fix with AI" for one imported question that came out wrong: the model gets the current version, the problems
// found, and the original page images (question pages first, then explanation pages), and returns a corrected
// version copied word-for-word from the pages. Without a model that reads images it works from the text alone
// (e.g. lead-in left in the stem, stray toolbar text, the key inferred from the explanation).

import { activeAiConfig, imageAiConfig } from "../ai/client";
import { callJson, type ImagePart } from "../ai/providers";

export interface FixableQuestion {
  number?: number;
  externalId?: string;
  stem: string;
  leadIn: string;
  choices: { id: string; text: string }[];
  correct?: string;
  explanation?: string;
}

export interface FixResult {
  stem: string;
  leadIn: string;
  choices: { id: string; text: string }[];
  correct?: string;
  keyFrom: "mark" | "explanation" | "unchanged" | "unknown";
  /** undefined = keep the current explanation */
  explanation?: string;
  notes: string;
  usedImages: number;
}

export type FixFocus = "all" | "tables_flowcharts";

export const FIX_QUESTION_SYSTEM = `You repair ONE exam question that was imported from PDF pages or screenshots and came out wrong, incomplete, or had its tables/flowcharts garbled.
You get the current imported version (JSON), the problems found and, when available, the original page images: the question page(s) first, then the explanation page(s).

Rules:
- Copy medical wording, numbers, and units EXACTLY as printed in the images. Never paraphrase, summarise, invent facts, or change clinical values. Without images, keep the existing wording and only restructure layout or move pieces to the right field.
- Fix structural and OCR formatting bugs: strip OCR radio-circle artifacts before option text (e.g. "0 A. Simple diffusion", "O B. …", "○ C. …" → clean option text "Simple diffusion" without leading "0 A."/"O B."); fix obvious OCR misreads against the page (e.g. "0- glucose" → "D-glucose"); separate the lead-in left inside the stem (the lead-in is the final question sentence, usually ending in "?"); fix merged, split, missing or cut-off options; strip app/toolbar text ("Item 3 of 40", "Question Id", timers, "Mark", "Previous/Next", answer percentages like "(59%)"); remove text from neighbouring questions or stray figure captions mixed into the stem.
- TABLES (in stem OR explanation): If there is a lab table, multi-column comparison table, diagnostic criteria table, or garbled/flattened columnar data, format it cleanly as a GitHub-flavored Markdown table:
  | Column 1 | Column 2 | Column 3 |
  | --- | --- | --- |
  | ... | ... | ... |
  Keep every exact number, unit, and label from the original. Leave normal prose paragraphs outside the table untouched.
- FLOWCHARTS / PATHWAYS / DIAGNOSTIC ALGORITHMS (in stem OR explanation): If there is a diagnostic algorithm, biochemical/metabolic pathway, decision tree, or garbled arrow/box diagram text (e.g. flattened boxes, stray arrows, broken branches), structure it cleanly inside a fenced \`\`\`flowchart block using exact original wording:
  \`\`\`flowchart
  Title: <optional pathway title>
  Initial presentation or step -> Next step
  Decision question ending in ?
  ├─ Branch condition A: Next step or outcome
  └─ Branch condition B: Next step or outcome
  \`\`\`
  Use "->" for sequential steps, "?" for decision nodes, and "├─" / "└─" for parallel branches.
- Answer key: a ✓, green highlight or "Correct answer" box in the image is best. Otherwise infer it from the explanation ("The correct answer is …", "(Choice C) … is correct", the option the explanation argues for, the educational objective). Say how you found it in keyFrom.
- Keep everything that is already right exactly as it is.
- explanation: null keeps the current one. Return updated explanation text if the current explanation is empty, clearly cut off, OR contains a garbled table or pathway/flowchart that you reformatted into a clean Markdown table / \`\`\`flowchart block.

Return JSON only:
{"stem": "...", "leadIn": "...", "choices": [{"id": "A", "text": "..."}], "correct": "C" or null, "keyFrom": "mark" | "explanation" | "unchanged" | "unknown", "explanation": null or "...", "notes": "one short sentence saying what you changed"}`;

const toPart = (d: string): ImagePart => {
  const m = d.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
};

export function fixQuestionPrompt(
  q: FixableQuestion,
  problems: string[],
  imageLabels: string[],
  focus: FixFocus = "all",
): string {
  const current = {
    number: q.number,
    questionId: q.externalId,
    stem: q.stem,
    leadIn: q.leadIn,
    choices: q.choices,
    correct: q.correct ?? null,
    explanation: (q.explanation ?? "").length > 6000 ? `${q.explanation!.slice(0, 6000)} …[cut here for length]` : (q.explanation ?? ""),
  };
  const focusNote =
    focus === "tables_flowcharts"
      ? "PRIORITY FOCUS: Inspect both the stem and explanation (and attached page images if present) for any lab/comparison tables or diagnostic/biochemical flowcharts & pathways. Convert garbled or flattened tables into clean Markdown tables (| Col | Col |) and convert garbled pathways/algorithms into clean ```flowchart blocks without altering any clinical wording or numbers."
      : null;
  return [
    imageLabels.length ? `Original pages attached, in order: ${imageLabels.join("; ")}.` : "No original images — work from the text only.",
    focusNote,
    problems.length ? `Problems found:\n${problems.map((p) => `- ${p}`).join("\n")}` : "No specific problem was flagged — check everything against the pages (including tables and flowcharts/pathways).",
    `Current version:\n${JSON.stringify(current, null, 1)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** What the model sends back (anything may be missing or wrong). */
export interface RawFix {
  stem?: string;
  leadIn?: string;
  choices?: { id?: string; text?: string }[];
  correct?: string | null;
  keyFrom?: string;
  explanation?: string | null;
  notes?: string;
}

/** Checks the model's answer and falls back to the current values for anything unusable. */
export function sanitizeFix(q: FixableQuestion, raw: RawFix, usedImages: number): FixResult {
  const choices = Array.isArray(raw.choices)
    ? raw.choices
        .map((c, i) => ({ id: /^[A-J]$/.test(String(c?.id ?? "").trim().toUpperCase()) ? String(c?.id).trim().toUpperCase() : "ABCDEFGHIJ"[i], text: String(c?.text ?? "").trim() }))
        .filter((c) => c.text)
    : [];
  const okChoices = choices.length >= 2 ? choices : q.choices;
  const stem = typeof raw.stem === "string" && (raw.stem.trim() || !q.stem.trim()) ? raw.stem.trim() : q.stem;
  const leadIn = typeof raw.leadIn === "string" && raw.leadIn.trim() ? raw.leadIn.trim() : q.leadIn;
  const key = typeof raw.correct === "string" ? raw.correct.trim().toUpperCase() : undefined;
  const correct = key && okChoices.some((c) => c.id === key) ? key : q.correct && okChoices.some((c) => c.id === q.correct) ? q.correct : undefined;
  const keyFrom = (["mark", "explanation", "unchanged", "unknown"] as const).includes(raw.keyFrom as FixResult["keyFrom"]) ? (raw.keyFrom as FixResult["keyFrom"]) : correct ? "unchanged" : "unknown";
  const explanation = typeof raw.explanation === "string" && raw.explanation.trim().length > 40 ? raw.explanation.trim() : undefined;
  return { stem, leadIn, choices: okChoices, correct, keyFrom: correct === q.correct && keyFrom !== "mark" ? "unchanged" : keyFrom, explanation, notes: String(raw.notes ?? "").slice(0, 300), usedImages };
}

export async function fixQuestionWithAi(
  q: FixableQuestion,
  problems: string[],
  pages: { label: string; dataUrl: string }[],
  signal?: AbortSignal,
  focus: FixFocus = "all",
): Promise<FixResult> {
  const reader = imageAiConfig();
  const cfg = reader && pages.length ? reader : activeAiConfig();
  const imgs = reader && pages.length ? pages.slice(0, 5) : [];
  const raw = await callJson<RawFix>(cfg, {
    system: FIX_QUESTION_SYSTEM,
    prompt: fixQuestionPrompt(q, problems, imgs.map((p) => p.label), focus),
    images: imgs.map((p) => toPart(p.dataUrl)),
    maxTokens: 5000,
    thinkingBudget: 0,
    literal: true,
    signal,
    label: `import:fix-question${focus === "tables_flowcharts" ? ":structure" : ""}${q.number ? ` #${q.number}` : ""}`,
  });
  return sanitizeFix(q, raw, imgs.length);
}
