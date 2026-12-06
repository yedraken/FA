// Pieces questions back together from screenshot fragments.
//
// Web QBanks (AMBOSS, UWorld web, …) need several screenshots per question, and people take them in any
// order: the stem in one, the options in another, then one screenshot per option explanation, with the
// next question's shots mixed in. Each screenshot is transcribed into a fragment; fragments that belong
// to the same question are linked by the question number shown in the app (when visible), the answer
// options (letter + text), or the start of the stem — and merged.

import type { ParsedFigure, ParsedQuestion } from "./parseText";
import { LETTERS } from "../util/id";

export interface FragmentChoice {
  id: string;
  text: string;
  /** This option's own explanation (AMBOSS shows one under each option) */
  explanation?: string;
  /** Marked correct in the screenshot (green check / green highlight) */
  correct?: boolean;
}

export interface ScreenshotFragment {
  /** Screenshot index (in the user's upload order) */
  imageIndex: number;
  /** Question number from the app's own navigation (highlighted list row, "Item 3 of 40") */
  number?: number;
  externalId?: string;
  stem?: string;
  leadIn?: string;
  choices: FragmentChoice[];
  /** General explanation not tied to one option */
  explanation?: string;
  /** AMBOSS "Attending tip" / short teaching box */
  tip?: string;
  /** "Additional information" blocks */
  additionalInfo?: string;
  educationalObjective?: string;
  correct?: string;
  figures?: ParsedFigure[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const COMMON = new Set(["which", "following", "patient", "patients", "most", "likely", "these", "there", "their", "about", "after", "before", "other", "figure", "image", "caption", "explanation", "choice"]);
const longest = (xs: (string | undefined)[]) => xs.filter((x): x is string => !!x && !!x.trim()).sort((a, b) => b.length - a.length)[0];

function stemKey(f: ScreenshotFragment): string | undefined {
  const s = norm(f.stem ?? "");
  return s.length >= 25 ? s.slice(0, 60) : undefined;
}

/**
 * Joins stem pieces from overlapping screenshots (top of the vignette + scrolled lab table) without
 * duplicating the lines both show: each new line is placed after the line that precedes it in its own piece.
 */
export function joinStemPieces(pieces: string[]): string {
  const parts = pieces.map((p) => p.split("\n").map((l) => l.trim()).filter(Boolean)).filter((p) => p.length);
  if (!parts.length) return "";
  // Start from the piece whose first line no other piece contains (the top of the stem); else the longest.
  const keys = parts.map((p) => p.map(norm));
  let startIdx = parts.findIndex((p, i) => !keys.some((k, j) => j !== i && k.slice(1).includes(keys[i][0])));
  if (startIdx < 0) startIdx = parts.reduce((b, p, i) => (p.join(" ").length > parts[b].join(" ").length ? i : b), 0);
  const out = [...parts[startIdx]];
  const outKeys = out.map(norm);
  parts.forEach((p, i) => {
    if (i === startIdx) return;
    let insertAt = outKeys.length;
    p.forEach((line) => {
      const k = norm(line);
      const at = outKeys.indexOf(k);
      if (at >= 0) {
        insertAt = at + 1;
        return;
      }
      // a line that is a truncated/longer version of an existing one replaces it
      const near = outKeys.findIndex((o) => o.length > 12 && (o.startsWith(k) || k.startsWith(o)));
      if (near >= 0) {
        if (k.length > outKeys[near].length) {
          out[near] = line;
          outKeys[near] = k;
        }
        insertAt = near + 1;
        return;
      }
      out.splice(insertAt, 0, line);
      outKeys.splice(insertAt, 0, k);
      insertAt++;
    });
  });
  return out.join("\n");
}

/** Groups fragments into questions (union–find; two different question numbers are never merged). */
export function groupFragments(frags: ScreenshotFragment[]): ScreenshotFragment[][] {
  const parent = frags.map((_, i) => i);
  const num = frags.map((f) => f.number);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (num[ra] != null && num[rb] != null && num[ra] !== num[rb]) return; // different questions
    parent[rb] = ra;
    num[ra] = num[ra] ?? num[rb];
  };
  const choicePairs = frags.map((f) => new Set(f.choices.filter((c) => c.text.trim()).map((c) => `${c.id}:${norm(c.text)}`)));
  // 1. same app question number / id
  for (let i = 0; i < frags.length; i++)
    for (let j = i + 1; j < frags.length; j++) {
      if ((frags[i].number != null && frags[i].number === frags[j].number) || (frags[i].externalId && frags[i].externalId === frags[j].externalId)) union(i, j);
    }
  // 2. same stem opening
  for (let i = 0; i < frags.length; i++)
    for (let j = i + 1; j < frags.length; j++) {
      const a = stemKey(frags[i]);
      const b = stemKey(frags[j]);
      if (a && b && (a.startsWith(b.slice(0, 40)) || b.startsWith(a.slice(0, 40)))) union(i, j);
    }
  // 3. shared answer options (same letter + same text). Two shared options are required when both
  //    fragments show at least two, so a common drug at the same letter doesn't glue different questions.
  for (let i = 0; i < frags.length; i++)
    for (let j = i + 1; j < frags.length; j++) {
      let shared = 0;
      for (const p of choicePairs[i]) if (choicePairs[j].has(p)) shared++;
      const need = Math.min(choicePairs[i].size, choicePairs[j].size) >= 2 ? 2 : 1;
      if (shared >= need) union(i, j);
    }
  // 4. a fragment with nothing to match on (a tip box, a figure viewer, a bare image): join the question whose text
  //    shares the most distinctive words with it (figure caption, tip); if nothing clearly matches, the screenshot
  //    taken just before it.
  const orphan = (i: number) => frags[i].number == null && !frags[i].externalId && !stemKey(frags[i]) && !choicePairs[i].size;
  const words = (t: string) => new Set(norm(t).split(" ").map((w) => w.replace(/s$/, "")).filter((w) => w.length >= 5 && !COMMON.has(w)));
  const fragText = (f: ScreenshotFragment) =>
    [f.stem, f.leadIn, f.tip, f.explanation, f.additionalInfo, f.educationalObjective, ...(f.figures ?? []).map((g) => g.caption), ...f.choices.map((c) => `${c.text} ${c.explanation ?? ""}`)].filter(Boolean).join(" ");
  for (let i = 0; i < frags.length; i++) {
    if (!orphan(i)) continue;
    const mine = words(fragText(frags[i]));
    let best = -1;
    let bestScore = 0;
    let second = 0;
    const seenRoots = new Set<number>();
    for (let j = 0; j < frags.length; j++) {
      if (j === i || orphan(j)) continue;
      const r = find(j);
      if (seenRoots.has(r)) continue;
      seenRoots.add(r);
      const groupWords = new Set<string>();
      frags.forEach((g, k) => {
        if (k !== i && !orphan(k) && find(k) === r) words(fragText(g)).forEach((w) => groupWords.add(w));
      });
      let sc = 0;
      for (const w of mine) if (groupWords.has(w)) sc++;
      if (sc > bestScore) {
        second = bestScore;
        bestScore = sc;
        best = j;
      } else if (sc > second) second = sc;
    }
    if (best >= 0 && bestScore >= 2 && bestScore >= second + 2) union(best, i);
    else if (i > 0) union(i - 1, i);
  }
  const groups = new Map<number, ScreenshotFragment[]>();
  frags.forEach((f, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), f]);
  });
  return [...groups.entries()]
    .map(([r, g]) => ({ n: num[r], first: Math.min(...g.map((f) => f.imageIndex)), g }))
    .sort((a, b) => (a.n != null && b.n != null ? a.n - b.n : a.first - b.first))
    .map((x) => x.g.sort((a, b) => a.imageIndex - b.imageIndex));
}

/** Builds the source explanation in UWorld-like order: tip, explanation, correct option, then the others. */
export function composeExplanation(parts: {
  tip?: string;
  explanation?: string;
  choices: FragmentChoice[];
  correct?: string;
  additionalInfo?: string;
  educationalObjective?: string;
}): string {
  const out: string[] = [];
  if (parts.tip) out.push(`> **Attending tip:** ${parts.tip.replace(/\n+/g, " ")}`);
  if (parts.explanation) out.push(parts.explanation);
  const withExp = parts.choices.filter((c) => c.explanation?.trim());
  const ordered = [...withExp.filter((c) => c.id === parts.correct), ...withExp.filter((c) => c.id !== parts.correct)];
  for (const c of ordered) out.push(`**${c.id}. ${c.text}${c.id === parts.correct ? " — correct" : ""}:** ${c.explanation!.trim()}`);
  if (parts.additionalInfo) out.push(`**Additional information:** ${parts.additionalInfo}`);
  if (parts.educationalObjective) out.push(`**Educational objective:** ${parts.educationalObjective}`);
  return out.join("\n\n");
}

/** Merges each group of fragments into one question. */
export function mergeFragments(all: ScreenshotFragment[]): ParsedQuestion[] {
  // Screenshots with nothing question-related (a toolbar, a cropped button) are ignored. A screenshot that only shows
  // a figure (the app's full-screen image viewer, or the bare image) is kept: it joins the screenshot taken before it.
  // Figures from screenshots without any question text are explanation figures — never shown before answering.
  const frags = all
    .filter((f) => f.stem?.trim() || f.leadIn?.trim() || f.choices.length || f.explanation?.trim() || f.tip?.trim() || f.additionalInfo?.trim() || f.figures?.length)
    .map((f) =>
      !f.stem?.trim() && !f.leadIn?.trim() && f.figures?.length
        ? { ...f, figures: f.figures.map((fig) => ({ ...fig, placement: "explanation" as const })) }
        : f,
    );
  return groupFragments(frags).map((g) => {
    const byLetter = new Map<string, FragmentChoice>();
    const votes = new Map<string, number>();
    for (const f of g) {
      for (const c of f.choices) {
        if (!LETTERS.includes(c.id)) continue;
        const prev = byLetter.get(c.id);
        byLetter.set(c.id, {
          id: c.id,
          text: longest([prev?.text, c.text]) ?? "",
          explanation: longest([prev?.explanation, c.explanation]),
          correct: prev?.correct || c.correct,
        });
        if (c.correct) votes.set(c.id, (votes.get(c.id) ?? 0) + 1);
      }
      if (f.correct && LETTERS.includes(f.correct)) votes.set(f.correct, (votes.get(f.correct) ?? 0) + 1);
    }
    const choices = [...byLetter.values()].sort((a, b) => LETTERS.indexOf(a.id) - LETTERS.indexOf(b.id));
    const correct = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const stem = joinStemPieces(g.map((f) => f.stem ?? "").filter((x) => x.trim()));
    const leadIn = longest(g.map((f) => f.leadIn)) ?? "";
    const explanation = composeExplanation({
      tip: longest(g.map((f) => f.tip)),
      explanation: longest(g.map((f) => f.explanation)),
      choices,
      correct,
      additionalInfo: longest(g.map((f) => f.additionalInfo)),
      educationalObjective: longest(g.map((f) => f.educationalObjective)),
    });
    const warnings: string[] = [];
    if (!stem && !leadIn) warnings.push("The question itself wasn't in any screenshot — add the screenshot showing the stem.");
    const missing = choices.length ? LETTERS.slice(0, LETTERS.indexOf(choices[choices.length - 1].id) + 1).filter((l) => !byLetter.has(l)) : [];
    if (missing.length) warnings.push(`Option ${missing.join(", ")} not visible in any screenshot.`);
    if (!correct) warnings.push("No answer — the correct option wasn't marked in these screenshots.");
    const number = g.find((f) => f.number != null)?.number;
    return {
      number,
      externalId: g.find((f) => f.externalId)?.externalId,
      stem,
      leadIn,
      choices: choices.map((c) => ({ id: c.id, text: c.text })),
      correct,
      explanation: explanation || undefined,
      educationalObjective: longest(g.map((f) => f.educationalObjective)),
      figures: g.flatMap((f) => f.figures ?? []),
      sourceImages: [...new Set(g.map((f) => f.imageIndex))].sort((a, b) => a - b),
      warnings,
    } satisfies ParsedQuestion;
  });
}
