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
  /** True when the draft already has a cropped/attached visual diagram or exhibit figure. */
  hasVisualExhibit?: boolean;
  /** Fields manually edited/confirmed by the user that must be preserved across AI fix / retry. */
  userLockedFields?: string[];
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

export const FIX_QUESTION_SYSTEM = `You repair ONE exam question that was imported from PDF pages or screenshots and came out wrong, incomplete, or had its tables/diagrams garbled.
You get the current imported version (JSON), the problems found and, when available, the original page images: the question page(s) first, then the explanation page(s).

Rules:
- Copy medical wording, numbers, and units EXACTLY as printed in the images. Never paraphrase, summarise, invent facts, or change clinical values. Without images, keep the existing wording and only restructure layout or move pieces to the right field.
- Fix structural and OCR formatting bugs: strip OCR radio-circle artifacts before option text (e.g. "0 A. Simple diffusion", "O B. …", "○ C. …" → clean option text "Simple diffusion" without leading "0 A."/"O B."); fix obvious OCR misreads against the page (e.g. "0- glucose" → "D-glucose"); separate the lead-in left inside the stem (the lead-in is the final question sentence, usually ending in "?"); fix merged, split, missing or cut-off options; strip app/toolbar text ("Item 3 of 40", "Question Id", timers, "Mark", "Previous/Next", "Exhibit Display", zoom controls, answer percentages like "(59%)"); remove text from neighbouring questions or stray figure captions mixed into the stem.
- TABLES (in stem OR explanation): If there is a lab table, multi-column comparison table, diagnostic criteria table, or garbled/flattened columnar data, format it cleanly as a GitHub-flavored Markdown table:
  | Column 1 | Column 2 | Column 3 |
  | --- | --- | --- |
  | ... | ... | ... |
  Keep every exact number, unit, and label from the original. Leave normal prose paragraphs outside the table untouched.
- ANATOMICAL / BIOLOGICAL ILLUSTRATIONS vs 2D PATHWAY DIAGRAMS:
  1) If a visual exhibit/figure is ALREADY attached (hasVisualExhibit = true) OR the original page shows an anatomical/organ/cell/histology illustration (e.g. an "Exhibit Display" popup with liver/kidney anatomy or microscopy), DO NOT transcribe scattered labels from that illustration into a garbled 1D text list! Delete the stray OCR fragments scraped off the illustration from the prose so the explanation reads cleanly alongside the cropped image.
  2) When NO visual exhibit is attached and the question genuinely contains a multi-organ biochemical pathway, metabolic cycle, endocrine feedback loop, or branching clinical algorithm, structure it as a clean 2D compartmentalized \`\`\`diagram block (never repeat the same node twice in a row!):
  \`\`\`diagram
  Title: Glucose-Alanine & Urea Cycle
  Direction: LR
  @compartment Muscle
  Protein --> Alanine
  @end
  @compartment Liver
  Alanine -->|ALT (Vit B6)| Pyruvate
  Pyruvate --> Glucose
  Glutamate -->|Urea cycle| Urea
  @end
  @compartment Kidney
  Urea -->|Excretion| Urine
  @end
  \`\`\`
  Supported arrows: \`-->\` (forward), \`<->\` (reversible), \`-|\` (inhibits / blocks), \`-.->\` (feedback/dashed), and \`-->|enzyme/label|\` (labeled step). Use simple \`\`\`flowchart only for short linear clinical decision trees with \`├─\` / \`└─\` branches.
- Answer key: a ✓, green highlight or "Correct answer" box in the image is best. Otherwise infer it from the explanation ("The correct answer is …", "(Choice C) … is correct", the option the explanation argues for, the educational objective). Say how you found it in keyFrom.
- Keep everything that is already right exactly as it is.
- explanation: null keeps the current one. Return updated explanation text if the current explanation is empty, clearly cut off, contains stray OCR diagram fragments to remove, OR contains a garbled table or pathway that you reformatted cleanly.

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
    hasVisualExhibit: !!q.hasVisualExhibit,
    stem: q.stem,
    leadIn: q.leadIn,
    choices: q.choices,
    correct: q.correct ?? null,
    explanation: (q.explanation ?? "").length > 6000 ? `${q.explanation!.slice(0, 6000)} …[cut here for length]` : (q.explanation ?? ""),
  };
  const focusNote =
    focus === "tables_flowcharts"
      ? "PRIORITY FOCUS: Inspect both the stem and explanation (and attached page images if present) for any lab/comparison tables or biochemical/clinical pathways. Convert garbled tables into clean Markdown tables (| Col | Col |). If a visual exhibit is attached, scrub stray OCR diagram labels instead of building a text list; otherwise format multi-organ pathways/cycles as a clean 2D ```diagram block with @compartment groups and labeled arrows."
      : null;
  return [
    imageLabels.length ? `Original pages attached, in order: ${imageLabels.join("; ")}.` : "No original images — work from the text only.",
    q.hasVisualExhibit ? "NOTE: This question ALREADY has a cropped visual exhibit/figure attached — remove stray OCR diagram fragments rather than recreating the illustration as text boxes." : null,
    focusNote,
    problems.length ? `Problems found:\n${problems.map((p) => `- ${p}`).join("\n")}` : "No specific problem was flagged — check everything against the pages (including tables and diagrams/pathways).",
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

/** Checks the model's answer, preserves user-locked manual edits, and falls back to the current values for anything unusable. */
export function sanitizeFix(q: FixableQuestion, raw: RawFix, usedImages: number): FixResult {
  const locked = new Set(q.userLockedFields ?? []);
  const choices = Array.isArray(raw.choices)
    ? raw.choices
        .map((c, i) => ({ id: /^[A-J]$/.test(String(c?.id ?? "").trim().toUpperCase()) ? String(c?.id).trim().toUpperCase() : "ABCDEFGHIJ"[i], text: String(c?.text ?? "").trim() }))
        .filter((c) => c.text)
    : [];
  const okChoices = locked.has("choices") ? q.choices : choices.length >= 2 ? choices : q.choices;
  const stem = locked.has("stem") ? q.stem : typeof raw.stem === "string" && (raw.stem.trim() || !q.stem.trim()) ? raw.stem.trim() : q.stem;
  const leadIn = locked.has("leadIn") ? q.leadIn : typeof raw.leadIn === "string" && raw.leadIn.trim() ? raw.leadIn.trim() : q.leadIn;
  const key = typeof raw.correct === "string" ? raw.correct.trim().toUpperCase() : undefined;
  const correct = locked.has("correct")
    ? q.correct
    : key && okChoices.some((c) => c.id === key)
      ? key
      : q.correct && okChoices.some((c) => c.id === q.correct)
        ? q.correct
        : undefined;
  const keyFrom = locked.has("correct")
    ? "unchanged"
    : (["mark", "explanation", "unchanged", "unknown"] as const).includes(raw.keyFrom as FixResult["keyFrom"])
      ? (raw.keyFrom as FixResult["keyFrom"])
      : correct
        ? "unchanged"
        : "unknown";
  const explanation = locked.has("explanation")
    ? undefined
    : typeof raw.explanation === "string" && raw.explanation.trim().length > 40
      ? raw.explanation.trim()
      : undefined;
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
