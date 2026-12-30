// Stage 4 (deterministic half): NBME rule checks + Prometric-style option ordering.
// Pure functions: used server-side in the pipeline and covered by unit tests.

import { LETTERS } from "../util/id";
import type { Choice, Discipline, EhrTab, Explanation, Exam, GraphSpec, ItemFormat, ItemStyle, PhysicianTask } from "../types";
import { GLOBAL_BUZZWORDS } from "./prompts/nbmeRules";

/** The item as written by the model, before ids/metadata are attached. */
export interface DraftItem {
  /** Model-reported metadata (Step 2 CK) */
  meta?: { discipline?: Discipline; system?: string };
  stem: string;
  ehrTabs?: EhrTab[];
  arrowHeaders?: string[];
  figureSpec?: GraphSpec;
  leadIn: string;
  choices: Choice[];
  correctChoiceId: string;
  preserveOrder?: boolean;
  explanation: Explanation;
}

export interface QualityReport {
  /** Violations worth an automatic repair pass */
  hard: string[];
  /** Style notes shown to the user but not repaired */
  soft: string[];
}

export const ARROWS = ["↑", "↓", "↔"] as const;

const NEGATIVE_LEADIN = [
  /\b(NOT|EXCEPT|LEAST)\b/,
  /\ball of the following\b/i,
  /\bwhich (?:of the following )?(?:statements? )?is (?:true|false|correct|incorrect)\b/i,
  /\bwhich statement\b/i,
];

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

function normalizeArrow(cell: string): string {
  const c = cell.trim().toLowerCase();
  if (/^(↑|up|increased?|inc|\+|higher)$/.test(c)) return "↑";
  if (/^(↓|down|decreased?|dec|-|−|lower)$/.test(c)) return "↓";
  if (/^(↔|→|no change|unchanged|=|nc|normal|—|–)$/.test(c)) return "↔";
  return cell.trim();
}

export function normalizeArrowCells(choices: Choice[]): Choice[] {
  return choices.map((c) => {
    if (!c.cells) return c;
    const cells = c.cells.map(normalizeArrow);
    return { ...c, cells, text: cells.join(" / ") };
  });
}

function stemCorpus(item: DraftItem): string {
  const parts = [item.stem];
  for (const t of item.ehrTabs ?? []) {
    if (t.text) parts.push(t.text);
    if (t.table) parts.push(t.table.map((r) => r.join(" ")).join("\n"));
  }
  return parts.join("\n");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findBuzzwordLeaks(item: DraftItem, forbidden: string[]): string[] {
  const corpus = stemCorpus(item).toLowerCase();
  const all = [...new Set([...forbidden, ...GLOBAL_BUZZWORDS].map((b) => b.trim().toLowerCase()).filter((b) => b.length >= 4))];
  return all.filter((b) => new RegExp(`(^|[^a-z])${escapeRegExp(b)}([^a-z]|$)`).test(corpus));
}

export function checkItem(
  item: DraftItem,
  opts: { format: ItemFormat; style: ItemStyle; forbidden: string[]; exam?: Exam; task?: PhysicianTask; skipExplanation?: boolean },
): QualityReport {
  const hard: string[] = [];
  const soft: string[] = [];
  const ids = item.choices.map((c) => c.id);

  // Lead-in
  if (NEGATIVE_LEADIN.some((r) => r.test(item.leadIn))) {
    hard.push(`Lead-in is negatively phrased or vague ("${item.leadIn}"). Rewrite as a single positive best-answer question that passes the cover-the-options rule.`);
  }
  if (!item.leadIn.trim().endsWith("?")) hard.push("Lead-in must be a direct question ending with a question mark.");

  // Choices
  const min = 5;
  const max = opts.format === "arrow" ? 8 : 6;
  if (item.choices.length < min || item.choices.length > max) {
    hard.push(`Item has ${item.choices.length} options; use ${min}–${max}.`);
  }
  if (!ids.includes(item.correctChoiceId)) hard.push("correctChoiceId does not match any option.");
  const texts = item.choices.map((c) => c.text.trim().toLowerCase());
  if (new Set(texts).size !== texts.length) hard.push("Two or more options are identical.");

  if (opts.format === "arrow") {
    const cols = item.arrowHeaders?.length ?? 0;
    if (cols < 2) hard.push("Arrow-table items need 2–4 column headers.");
    for (const c of item.choices) {
      if (!c.cells || c.cells.length !== cols) {
        hard.push(`Option ${c.id} must have exactly ${cols} arrow cells.`);
        break;
      }
      if (c.cells.some((x) => !(ARROWS as readonly string[]).includes(x))) {
        hard.push(`Option ${c.id} uses a symbol other than ↑, ↓ or ↔.`);
        break;
      }
    }
  } else {
    const correct = item.choices.find((c) => c.id === item.correctChoiceId);
    const distractors = item.choices.filter((c) => c.id !== item.correctChoiceId);
    if (correct && distractors.length) {
      const cw = wordCount(correct.text);
      const avg = distractors.reduce((s, d) => s + wordCount(d.text), 0) / distractors.length;
      if (avg >= 3 && cw > avg * 1.3 && cw - avg > 2) {
        hard.push(
          `Correct option is ${Math.round((cw / avg - 1) * 100)}% longer than the average distractor (${cw} vs ${avg.toFixed(1)} words). Equalise option length (±25%) without changing meaning.`,
        );
      }
      const hedge = /\b(may|might|often|usually|sometimes|can|typically)\b/i;
      const absolute = /\b(always|never|only|all|none|completely)\b/i;
      if (hedge.test(correct.text) && distractors.some((d) => absolute.test(d.text))) {
        hard.push("Qualifier asymmetry: the correct option hedges while distractors use absolutes. Remove the cue.");
      }
    }
  }

  // Explanation coverage (skipped for question-first items: the explanation is written and checked later)
  if (!opts.skipExplanation) hard.push(...explanationProblems(item.explanation, ids));

  // Buzzwords
  const leaks = findBuzzwordLeaks(item, opts.forbidden);
  if (leaks.length) {
    hard.push(`Buzzword(s) leaked into the vignette: ${leaks.map((l) => `"${l}"`).join(", ")}. Replace each with a description of the finding.`);
  }

  // Format-specific
  if (opts.format === "ehr" && (item.ehrTabs?.length ?? 0) < 2) {
    hard.push("EHR-format item needs at least 2 chart tabs (e.g. History & Physical, Vital Signs, Diagnostic Results).");
  }

  // Style (soft)
  const words = wordCount(stemCorpus(item));
  if (opts.format !== "abstract") {
    const minU = opts.exam === "step2ck" ? 90 : 100;
    if (opts.style === "uworld" && words < minU) soft.push(`Stem is short for UWorld style (${words} words).`);
    if (opts.style === "uworld" && words > 260) soft.push(`Stem is long for UWorld style (${words} words).`);
    if (opts.style === "free120" && opts.format !== "ehr" && words > 160) soft.push(`Stem is long for Free 120 / CMS style (${words} words).`);
  }

  // Step 2 CK: lead-in should match the physician task (soft)
  if (opts.exam === "step2ck" && opts.task) {
    const li = item.leadIn.toLowerCase();
    if (opts.task === "management" && !/next|most appropriate|management|treatment|pharmacotherapy|therapy|intervention|step|initial/.test(li)) {
      soft.push("Management slot, but the lead-in doesn't ask for an action (next best step / most appropriate management).");
    }
    if (opts.task === "diagnosis" && /next (best )?step(?! in (the )?(diagnosis|evaluation|workup))|most appropriate (management|treatment|pharmacotherapy)/.test(li)) {
      soft.push("Diagnosis slot, but the lead-in asks for management.");
    }
  }

  return { hard, soft };
}

/** Missing pieces of an explanation (breakdown for every option, educational objective). */
export function explanationProblems(ex: Explanation, ids: string[]): string[] {
  const out: string[] = [];
  const covered = new Set(ex.choiceBreakdown.map((b) => b.choiceId));
  const missing = ids.filter((id) => !covered.has(id));
  if (missing.length) out.push(`Explanation is missing the choice-by-choice breakdown for ${missing.join(", ")}.`);
  if (!ex.educationalObjective.trim()) out.push("Missing Educational Objective.");
  return out;
}

/**
 * Words the stem must not contain: the planner's list plus the hidden diagnosis itself (a planner often leaves the
 * diagnosis name off its own list). Management/prevention/ethics items may legitimately name the condition.
 */
export function forbiddenTerms(plan: { forbiddenBuzzwords?: string[]; hiddenDiagnosis?: string; exam?: Exam; task?: PhysicianTask }): string[] {
  const out = [...(plan.forbiddenBuzzwords ?? [])];
  const dx = (plan.hiddenDiagnosis ?? "").trim();
  const namingOk = plan.exam === "step2ck" && plan.task && plan.task !== "diagnosis";
  if (dx && !namingOk && dx.length >= 5 && dx.split(/\s+/).length <= 6 && !/[(),;:]/.test(dx)) out.push(dx);
  return out;
}

// ---------- Option ordering + label remapping ----------

function compareChoices(a: Choice, b: Choice, arrow: boolean): number {
  if (arrow && a.cells && b.cells) {
    for (let i = 0; i < Math.min(a.cells.length, b.cells.length); i++) {
      const d = ARROWS.indexOf(a.cells[i] as (typeof ARROWS)[number]) - ARROWS.indexOf(b.cells[i] as (typeof ARROWS)[number]);
      if (d !== 0) return d;
    }
    return 0;
  }
  return a.text.localeCompare(b.text, "en", { numeric: true, sensitivity: "base" });
}

const REF_RE = /\b([Cc]hoices?|[Oo]ptions?|[Aa]nswers?)(\s+)([A-H](?:(?:\s*,\s*|\s+and\s+|\s+or\s+|\s*&\s*|\s*,\s*and\s+|\s*\/\s*)[A-H])*)\b/g;

/** Rewrites "Choice B", "(Choice B)", "Choices A and C" using the old→new letter map. */
export function remapChoiceRefs(text: string, map: Record<string, string>): string {
  return text.replace(REF_RE, (_m, word: string, sp: string, letters: string) => {
    const remapped = letters.replace(/[A-H]/g, (l) => map[l] ?? l);
    return `${word}${sp}${remapped}`;
  });
}

/**
 * Sorts options alphabetically/numerically (arrow rows by ↑ < ↓ < ↔ per column), relabels A–F,
 * and rewrites correctChoiceId, the breakdown and every "(Choice X)" reference in the explanation.
 */
export function sortAndRelabel(item: DraftItem, format: ItemFormat): DraftItem {
  const arrow = format === "arrow";
  const ordered = item.preserveOrder ? [...item.choices] : [...item.choices].sort((a, b) => compareChoices(a, b, arrow));
  const map: Record<string, string> = {};
  ordered.forEach((c, i) => {
    map[c.id] = LETTERS[i];
  });
  const choices = ordered.map((c, i) => ({ ...c, id: LETTERS[i] }));
  const ex = item.explanation;
  const remap = (s: string) => remapChoiceRefs(s, map);
  const breakdown = ex.choiceBreakdown
    .filter((b) => map[b.choiceId])
    .map((b) => ({ choiceId: map[b.choiceId], text: remap(b.text) }))
    .sort((a, b) => a.choiceId.localeCompare(b.choiceId));
  return {
    ...item,
    choices,
    correctChoiceId: map[item.correctChoiceId] ?? item.correctChoiceId,
    explanation: {
      walkthrough: remap(ex.walkthrough),
      comparisonTable: remap(ex.comparisonTable),
      choiceBreakdown: breakdown,
      educationalObjective: remap(ex.educationalObjective),
      faFactTag: ex.faFactTag,
    },
  };
}

// ---------- Publishing Quality Record, Duplicate Detection & Source Grounding ----------

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "which", "following",
  "most", "likely", "patient", "presents", "years", "year", "old", "man", "woman",
  "history", "shows", "physical", "examination", "normal", "blood", "pressure", "heart",
  "rate", "temperature", "most", "appropriate", "next", "step", "management", "diagnosis",
  "cause", "mechanism", "finding", "option", "choice", "correct", "answer", "about", "after",
  "before", "during", "while", "where", "there", "their", "these", "those", "have", "been",
]);

function contentTokens(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return new Set(words);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  matchedId?: string;
  similarity: number;
}

/** Detect near-duplicate stems/concepts against existing bank or earlier slots in the same block. */
export function findDuplicateQuestion(
  candidate: Pick<DraftItem, "stem" | "leadIn" | "choices" | "correctChoiceId" | "explanation">,
  existing: readonly Pick<import("../types").Question, "id" | "stem" | "leadIn" | "choices" | "correctChoiceId" | "explanation">[],
  threshold = 0.68,
): DuplicateCheckResult {
  const normStem = candidate.stem.trim().toLowerCase().replace(/\s+/g, " ");
  const candStemTokens = contentTokens(`${candidate.stem} ${candidate.leadIn}`);
  const candCorrect = candidate.choices.find((c) => c.id === candidate.correctChoiceId)?.text.trim().toLowerCase() ?? "";

  let bestSim = 0;
  let matchedId: string | undefined;

  for (const ex of existing) {
    const exNorm = ex.stem.trim().toLowerCase().replace(/\s+/g, " ");
    if (normStem.length >= 40 && normStem === exNorm) {
      return { isDuplicate: true, matchedId: ex.id, similarity: 1 };
    }
    const stemSim = jaccard(candStemTokens, contentTokens(`${ex.stem} ${ex.leadIn}`));
    const exCorrect = ex.choices.find((c) => c.id === ex.correctChoiceId)?.text.trim().toLowerCase() ?? "";
    const sameAnswerBoost = candCorrect && exCorrect && candCorrect === exCorrect ? 0.14 : 0;
    const sim = Math.min(1, stemSim + sameAnswerBoost);
    if (sim > bestSim) {
      bestSim = sim;
      matchedId = ex.id;
    }
  }
  return {
    isDuplicate: bestSim >= threshold,
    matchedId: bestSim >= threshold ? matchedId : undefined,
    similarity: Number(bestSim.toFixed(2)),
  };
}

/** Verify whether the question's tested answer/objective is grounded in the source fact/excerpt. */
export function verifySourceGrounding(
  item: Pick<DraftItem, "choices" | "correctChoiceId" | "explanation">,
  sourceFact?: { title?: string; fact?: string; ref?: import("../types").SourceRef },
): { sourcePassageLocated: boolean; answerSupportedBySource: boolean } {
  const ref = sourceFact?.ref;
  const sourcePassageLocated = Boolean(
    ref?.docId || ref?.sourceId || (ref?.excerpt && ref.excerpt.trim().length >= 12) || (sourceFact?.fact && sourceFact.fact.trim().length >= 15),
  );
  const sourceCorpus = [sourceFact?.title ?? "", sourceFact?.fact ?? "", ref?.excerpt ?? ""].join(" ");
  const srcTokens = contentTokens(sourceCorpus);
  if (!srcTokens.size) {
    return { sourcePassageLocated, answerSupportedBySource: false };
  }
  const correctText = item.choices.find((c) => c.id === item.correctChoiceId)?.text ?? "";
  const claimTokens = contentTokens(
    `${correctText} ${item.explanation.educationalObjective ?? ""} ${item.explanation.faFactTag ?? ""}`,
  );
  if (!claimTokens.size) {
    return { sourcePassageLocated, answerSupportedBySource: sourcePassageLocated };
  }
  let hits = 0;
  for (const t of claimTokens) {
    if (srcTokens.has(t)) hits++;
    else {
      // Allow prefix stem match (e.g. hyperkalemia / hyperkalemic)
      const stem = t.slice(0, Math.max(5, t.length - 2));
      for (const s of srcTokens) {
        if (s.startsWith(stem) || t.startsWith(s.slice(0, Math.max(5, s.length - 2)))) {
          hits++;
          break;
        }
      }
    }
  }
  const answerSupportedBySource = hits >= 1 && (hits / Math.min(claimTokens.size, 6) >= 0.25 || hits >= 2);
  return { sourcePassageLocated, answerSupportedBySource };
}

export function buildQualityRecord(opts: {
  item: DraftItem;
  hardFlags: readonly string[];
  softFlags: readonly string[];
  blindAgreed?: boolean;
  blindNote?: string;
  sourceFact?: { title?: string; fact?: string; ref?: import("../types").SourceRef };
  existingQuestions?: readonly Pick<import("../types").Question, "id" | "stem" | "leadIn" | "choices" | "correctChoiceId" | "explanation">[];
  now?: number;
}): import("../types").QualityRecord {
  const { sourcePassageLocated, answerSupportedBySource } = verifySourceGrounding(opts.item, opts.sourceFact);
  const dup = opts.existingQuestions?.length
    ? findDuplicateQuestion(opts.item, opts.existingQuestions)
    : { isDuplicate: false, similarity: 0 };
  const distractorIssue = opts.hardFlags.some((f) =>
    /option|choice|identical|longer than|qualifier|arrow/i.test(f),
  );
  const distractorsChecked = !distractorIssue && opts.item.choices.length >= 5;
  const independentSolverAgrees = opts.blindAgreed === undefined ? null : opts.blindAgreed;
  const noDuplicateDetected = !dup.isDuplicate;

  const hasHardFailure = opts.hardFlags.length > 0 || independentSolverAgrees === false || !noDuplicateDetected;
  const needsReview = !hasHardFailure && (!answerSupportedBySource || !sourcePassageLocated || opts.softFlags.length > 0);
  const status: import("../types").QualityRecord["status"] = hasHardFailure
    ? "quarantined"
    : needsReview
      ? "needs_review"
      : "verified";

  const notes: string[] = [];
  if (opts.blindNote) notes.push(opts.blindNote);
  if (dup.isDuplicate) notes.push(`Near-duplicate detected (${Math.round(dup.similarity * 100)}% overlap)`);
  if (opts.hardFlags.length) notes.push(opts.hardFlags[0].replace(/^⚠\s*/, ""));

  return {
    status,
    sourcePassageLocated,
    answerSupportedBySource,
    independentSolverAgrees,
    distractorsChecked,
    noDuplicateDetected,
    ...(notes.length ? { disagreementNote: notes.join(" · ") } : {}),
    checkedAt: opts.now ?? Date.now(),
  };
}

/** Returns true when a question must be held out of scored exams until repaired or manually approved. */
export function isQuarantinedQuestion(q: Pick<import("../types").Question, "qualityFlags" | "qualityRecord">): boolean {
  if (q.qualityRecord?.approvedByUser) return false;
  if (q.qualityRecord?.status === "quarantined") return true;
  if (q.qualityRecord?.independentSolverAgrees === false) return true;
  if (q.qualityRecord?.noDuplicateDetected === false) return true;
  return q.qualityFlags.some((f) => f.startsWith("⚠"));
}
