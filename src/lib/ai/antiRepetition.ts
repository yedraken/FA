// Anti-Repetition QBank Memory: builds a compact fingerprint of concepts & clinical vignettes
// already present in the student's local QBank so Block #10 feels as fresh as Block #1.

import { getAll } from "../db/qbankDb";
import { examOf, type Exam, type Question } from "../types";

function compactSnippet(s: string, maxLen: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

/**
 * Pure builder: selects the most relevant existing questions in the user's bank (matching exam,
 * organ system, or topic keywords first, then most recent) and formats a compact <= 1,400-char
 * anti-repetition instruction block for the AI writer / blueprinter / topic planner.
 */
export function buildAntiRepetitionBlock(
  existingQuestions: readonly Question[],
  opts?: {
    exam?: Exam;
    systems?: string[];
    topicKeywords?: string[];
    maxItems?: number;
  },
): string {
  if (!existingQuestions.length) return "";
  const maxItems = opts?.maxItems ?? 24;
  const wantExam = opts?.exam;
  const sysSet = new Set((opts?.systems ?? []).map((s) => s.toLowerCase()));
  const kwList = (opts?.topicKeywords ?? [])
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4);

  const pool = wantExam ? existingQuestions.filter((q) => examOf(q) === wantExam) : [...existingQuestions];
  if (!pool.length) return "";

  const scored = pool.map((q) => {
    let score = 0;
    if (sysSet.size && sysSet.has(q.system.toLowerCase())) score += 5;
    if (kwList.length) {
      const hay = `${q.sourceFact?.title ?? ""} ${q.explanation?.educationalObjective ?? ""} ${q.msra?.header ?? ""}`.toLowerCase();
      for (const kw of kwList) {
        if (hay.includes(kw)) score += 3;
      }
    }
    return { q, score };
  });

  scored.sort((a, b) => b.score - a.score || (b.q.createdAt ?? 0) - (a.q.createdAt ?? 0));

  const seenTitles = new Set<string>();
  const lines: string[] = [];
  let charBudget = 1350;

  for (const { q } of scored) {
    if (lines.length >= maxItems || charBudget <= 0) break;
    const title = compactSnippet(q.msra?.header || q.sourceFact?.title || q.system, 55);
    const obj = compactSnippet(q.explanation?.educationalObjective || q.leadIn || "", 80);
    const key = `${title.toLowerCase()}|${obj.slice(0, 32).toLowerCase()}`;
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    const line = `- ${title}${obj ? `: ${obj}` : ""}`;
    if (line.length > charBudget) break;
    lines.push(line);
    charBudget -= line.length + 1;
  }

  if (!lines.length) return "";

  return [
    "ANTI-REPETITION MEMORY (questions already in this student's QBank — DO NOT duplicate):",
    ...lines,
    "RULE: Do NOT reuse the same clinical scenario, demographic archetype, or exact 1st-line angle above. Test a fresh angle (complication, contraindication, mimic, atypical presentation, mechanism, or 2nd-line step).",
  ].join("\n");
}

/** Convenience helper that reads local IndexedDB questions and returns the anti-repetition block. */
export async function loadAntiRepetitionBlock(opts?: {
  exam?: Exam;
  systems?: string[];
  topicKeywords?: string[];
  maxItems?: number;
}): Promise<string> {
  try {
    const all = await getAll("questions");
    return buildAntiRepetitionBlock(all, opts);
  } catch {
    return "";
  }
}
