// Source-Grounded AI Explanations: links claims in an explanation directly to the supporting
// passage in the uploaded textbook/First Aid PDF, and clearly labels unsupported AI-synthesised claims.

import type { Question } from "../types";
import { formatSourceRefLabel, sourceRefPdfHref } from "../util/sourceRef";

export interface GroundedClaim {
  id: string;
  text: string;
  grounded: boolean;
  confidence: "verified" | "partial" | "ai_inferred";
  citationLabel?: string;
  pdfHref?: string;
  matchedTerms: string[];
}

const STOP = new Set([
  "that", "this", "with", "from", "into", "have", "been", "were", "will", "would",
  "could", "should", "which", "where", "when", "while", "because", "therefore", "however",
  "patient", "patients", "option", "choice", "correct", "incorrect", "answer", "causes",
  "caused", "leads", "results", "associated", "most", "more", "less", "also", "such", "than",
  "their", "there", "these", "those", "about", "after", "before", "during", "through",
]);

function extractTerms(s: string): string[] {
  return [
    ...new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOP.has(w)),
    ),
  ];
}

function splitIntoClaims(markdown: string): string[] {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\|.*\|/g, "")
    .replace(/^#+\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return [];
  return plain
    .split(/(?<=[.!?])\s+(?=[A-Z0-9(])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24)
    .slice(0, 8);
}

/**
 * Inspect explanation claims against the question's source passage/fact.
 * Returns grounded claims with direct PDF jump links alongside explicitly flagged AI-synthesised claims.
 */
export function analyzeExplanationGrounding(q: Pick<Question, "explanation" | "sourceFact">): {
  claims: GroundedClaim[];
  groundedCount: number;
  unverifiedCount: number;
  hasSourceDocument: boolean;
  sourceLabel?: string;
} {
  const ref = q.sourceFact.ref;
  const sourceCorpus = [q.sourceFact.title, q.sourceFact.fact, ref?.excerpt ?? ""].filter(Boolean).join(" ");
  const sourceTerms = new Set(extractTerms(sourceCorpus));
  const hasSourceDocument = Boolean(ref?.docId || ref?.excerpt || q.sourceFact.fact?.trim());
  const sourceLabel = formatSourceRefLabel(ref) || (q.sourceFact.title ? `Source · ${q.sourceFact.title}` : undefined);

  const rawText = [q.explanation.educationalObjective, q.explanation.walkthrough].filter(Boolean).join(" ");
  const sentences = splitIntoClaims(rawText);

  const claims: GroundedClaim[] = sentences.map((text, idx) => {
    const terms = extractTerms(text);
    const matched: string[] = [];
    for (const t of terms) {
      if (sourceTerms.has(t)) {
        matched.push(t);
      } else {
        const stem = t.slice(0, Math.max(5, t.length - 2));
        for (const st of sourceTerms) {
          if (st.startsWith(stem) || t.startsWith(st.slice(0, Math.max(5, st.length - 2)))) {
            matched.push(t);
            break;
          }
        }
      }
    }

    const ratio = terms.length ? matched.length / Math.min(terms.length, 8) : 0;
    const grounded = hasSourceDocument && (matched.length >= 2 || (matched.length >= 1 && ratio >= 0.3));
    const confidence: GroundedClaim["confidence"] =
      hasSourceDocument && (matched.length >= 3 || ratio >= 0.45)
        ? "verified"
        : grounded
          ? "partial"
          : "ai_inferred";

    const searchHint = matched.slice(0, 3).join(" ") || q.sourceFact.title;
    const pdfHref = grounded && ref?.docId ? sourceRefPdfHref(ref, searchHint) ?? undefined : undefined;

    return {
      id: `claim_${idx}`,
      text,
      grounded,
      confidence,
      ...(grounded && sourceLabel ? { citationLabel: sourceLabel } : {}),
      ...(pdfHref ? { pdfHref } : {}),
      matchedTerms: matched.slice(0, 4),
    };
  });

  const groundedCount = claims.filter((c) => c.grounded).length;
  return {
    claims,
    groundedCount,
    unverifiedCount: claims.length - groundedCount,
    hasSourceDocument,
    sourceLabel,
  };
}
