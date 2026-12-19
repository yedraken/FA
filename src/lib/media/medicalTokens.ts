// Shared medical tokenizer (kept separate so matching helpers can use it without import cycles).

export const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "what", "which", "most", "likely",
  "patient", "presents", "shows", "show", "normal", "high", "low", "cells", "cell", "disease", "syndrome",
  "condition", "acute", "chronic", "clinical", "finding", "findings", "history", "treatment", "therapy",
  "first", "line", "management", "step", "cause", "causes", "due", "after", "before", "associated",
]);

export function tokenizeMedicalText(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  );
}
