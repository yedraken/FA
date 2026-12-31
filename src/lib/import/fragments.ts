// Pieces questions back together from screenshot fragments.
//
// Web QBanks (AMBOSS, UWorld web, …) need several screenshots per question, and people take them in any
// order: the stem in one, the options in another, then one screenshot per option explanation, with the
// next question's shots mixed in. Each screenshot is transcribed into a fragment; fragments that belong
// to the same question are linked by the question number shown in the app (when visible), the answer
// options (letter + text), or the start of the stem — and merged.

import type { ParsedFigure, ParsedQuestion } from "./parseText";
import { LETTERS, uid } from "../util/id";
import { hammingDistance } from "./figures";
import { distinctiveTokens } from "./v2/reconstruct";
import type { CandidateOwner, ReconstructedQuestion, UnassignedMediaItem } from "./v2/types";

export interface FragmentChoice {
  id: string;
  text: string;
  /** This option's own explanation (AMBOSS shows one under each option) */
  explanation?: string;
  /** Marked correct in the screenshot (green check / green highlight) */
  correct?: boolean;
  /** Popularity / peer percentage (strictly separated from answer evidence) */
  peerPercent?: number;
  /** Obscured behind an overlay/modal (needs review if unverified) */
  obscured?: boolean;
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
  figures?: (ParsedFigure & { thumbnailHash?: string })[];
  /** Partially visible option texts behind an enlarged overlay/modal (for ownership matching) */
  backgroundOptionTexts?: string[];
  /** Optional perceptual hash for matching a thumbnail to an enlarged view */
  thumbnailHash?: string;
  /** True when the screenshot visibly clips off options at the bottom edge */
  clippedBottom?: boolean;
  /** True when the bottom of the option list was clearly visible on screen */
  optionsListEnded?: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const longest = (xs: (string | undefined)[]) => xs.filter((x): x is string => !!x && !!x.trim()).sort((a, b) => b.length - a.length)[0];

function stemKey(f: ScreenshotFragment): string | undefined {
  const s = norm(f.stem ?? "");
  return s.length >= 25 ? s.slice(0, 60) : undefined;
}

function parseHexHash(hex?: string): bigint | null {
  if (!hex) return null;
  try {
    return BigInt(hex.startsWith("0x") ? hex : `0x${hex}`);
  } catch {
    return null;
  }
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

function groupFragmentsInternal(frags: ScreenshotFragment[]): { groups: ScreenshotFragment[][]; orphanIndices: number[] } {
  const parent = frags.map((_, i) => i);
  const num = frags.map((f) => f.number);
  const extId = frags.map((f) => f.externalId);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const canUnion = (a: number, b: number): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    // Different verified externalIds ALWAYS forbid merging, even transitively through a third fragment!
    if (extId[ra] && extId[rb] && extId[ra] !== extId[rb]) return false;
    // Different question numbers (when neither carries a matching externalId) forbid merging
    if (num[ra] != null && num[rb] != null && num[ra] !== num[rb] && !(extId[ra] && extId[ra] === extId[rb])) return false;
    return true;
  };
  const union = (a: number, b: number) => {
    if (!canUnion(a, b)) return;
    const ra = find(a);
    const rb = find(b);
    parent[rb] = ra;
    num[ra] = num[ra] ?? num[rb];
    extId[ra] = extId[ra] ?? extId[rb];
  };

  const choicePairs = frags.map((f) => new Set(f.choices.filter((c) => c.text.trim()).map((c) => `${c.id}:${norm(c.text)}`)));
  // Count how many distinct question roots contain each option pair (prevents merging on a common drug shared across questions)
  const pairFrequency = new Map<string, number>();
  for (const s of choicePairs) for (const p of s) pairFrequency.set(p, (pairFrequency.get(p) ?? 0) + 1);

  // 1a. Same verified externalId
  for (let i = 0; i < frags.length; i++)
    for (let j = i + 1; j < frags.length; j++) {
      if (frags[i].externalId && frags[i].externalId === frags[j].externalId) union(i, j);
    }
  // 1b. Same app question number (only when externalIds don't conflict)
  for (let i = 0; i < frags.length; i++)
    for (let j = i + 1; j < frags.length; j++) {
      if (frags[i].number != null && frags[i].number === frags[j].number) union(i, j);
    }
  // 2. Same stem opening
  for (let i = 0; i < frags.length; i++)
    for (let j = i + 1; j < frags.length; j++) {
      const a = stemKey(frags[i]);
      const b = stemKey(frags[j]);
      if (a && b && (a.startsWith(b.slice(0, 40)) || b.startsWith(a.slice(0, 40)))) union(i, j);
    }
  // 3. Shared answer options (same letter + same text). Require ≥2 shared options when both show ≥2,
  //    and when one shows only 1 option require it to be distinctive (not a common drug appearing in other questions) or have stem/text alignment.
  for (let i = 0; i < frags.length; i++)
    for (let j = i + 1; j < frags.length; j++) {
      let shared = 0;
      let sharedDistinctive = false;
      for (const p of choicePairs[i]) {
        if (choicePairs[j].has(p)) {
          shared++;
          const textPart = p.slice(p.indexOf(":") + 1);
          if (textPart.length >= 20 || (pairFrequency.get(p) ?? 0) <= 2) sharedDistinctive = true;
        }
      }
      const minCount = Math.min(choicePairs[i].size, choicePairs[j].size);
      if (minCount >= 2 && shared >= 2) union(i, j);
      else if (minCount === 1 && shared === 1 && sharedDistinctive) union(i, j);
    }

  // 3b. Overlay fragments that reveal/obscure a choice while showing background options or a matching thumbnail hash
  //     (e.g. AMBOSS blood gas overlay with visible background options A/D and obscured checked option E).
  for (let i = 0; i < frags.length; i++) {
    const f = frags[i];
    const myBgOpts = (f.backgroundOptionTexts ?? []).map(norm).filter((x) => x.length >= 3);
    const myHashes = [parseHexHash(f.thumbnailHash), ...(f.figures ?? []).map((g) => parseHexHash(g.thumbnailHash))].filter((h): h is bigint => h != null);
    if (!myBgOpts.length && !myHashes.length) continue;

    let bestJ = -1;
    let bestSc = 0;
    let secondSc = 0;
    for (let j = 0; j < frags.length; j++) {
      if (j === i || !canUnion(i, j)) continue;
      const g = frags[j];
      let sc = 0;
      if (myHashes.length) {
        const gHashes = [parseHexHash(g.thumbnailHash), ...(g.figures ?? []).map((fig) => parseHexHash(fig.thumbnailHash))].filter((h): h is bigint => h != null);
        if (gHashes.length && myHashes.some((mh) => gHashes.some((gh) => hammingDistance(mh, gh) <= 10))) sc += 10;
      }
      if (myBgOpts.length && g.choices.length) {
        const gOptTexts = g.choices.map((c) => norm(c.text)).filter((x) => x.length >= 3);
        let hits = 0;
        for (const b of myBgOpts) if (gOptTexts.some((gt) => gt === b || gt.includes(b) || b.includes(gt))) hits++;
        if (hits >= 2 || (hits === 1 && myBgOpts.length === 1 && gOptTexts.length >= 2)) sc += hits * 4;
      }
      if (sc > bestSc) {
        secondSc = bestSc;
        bestSc = sc;
        bestJ = j;
      } else if (sc > secondSc && find(j) !== (bestJ >= 0 ? find(bestJ) : -1)) {
        secondSc = sc;
      }
    }
    if (bestJ >= 0 && bestSc >= 4 && bestSc >= secondSc + 2) union(bestJ, i);
  }

  // 4. Orphan fragments (enlarged figure viewers, bare diagrams, standalone tips without ID/number/stem/choices):
  //    Match strictly by evidence: (a) thumbnail perceptual hash, (b) visible background option texts,
  //    or (c) unique distinctive medical token/acronym overlap (e.g. HIV, Lynch, immunosuppressant).
  //    NEVER force-attach an unlinked figure by proximity alone!
  const orphan = (i: number) => frags[i].number == null && !frags[i].externalId && !stemKey(frags[i]) && !choicePairs[i].size;
  const fragText = (f: ScreenshotFragment) =>
    [f.stem, f.leadIn, f.tip, f.explanation, f.additionalInfo, f.educationalObjective, ...(f.figures ?? []).map((g) => g.caption), ...f.choices.map((c) => `${c.text} ${c.explanation ?? ""}`)]
      .filter(Boolean)
      .join(" ");

  const unresolvedOrphans: number[] = [];
  // Precompute per-group tokens, thumbnail-caption tokens, hashes, and option texts for IDF weighting
  const groupRoots: number[] = [];
  {
    const seen = new Set<number>();
    for (let j = 0; j < frags.length; j++) {
      if (orphan(j)) continue;
      const r = find(j);
      if (!seen.has(r)) {
        seen.add(r);
        groupRoots.push(r);
      }
    }
  }
  const groupMeta = new Map<
    number,
    { repIndex: number; tokens: Set<string>; figTokens: Set<string>; hashes: bigint[]; optTexts: string[] }
  >();
  const tokenGroupFreq = new Map<string, number>();
  for (const r of groupRoots) {
    const groupFrags = frags.filter((_, k) => !orphan(k) && find(k) === r);
    const tokens = new Set<string>();
    const figTokens = new Set<string>();
    const hashes: bigint[] = [];
    const optTexts: string[] = [];
    for (const g of groupFrags) {
      distinctiveTokens(fragText(g)).forEach((w) => tokens.add(w));
      const gh = parseHexHash(g.thumbnailHash);
      if (gh != null) hashes.push(gh);
      for (const fig of g.figures ?? []) {
        if (fig.caption) distinctiveTokens(fig.caption).forEach((w) => figTokens.add(w));
        const fh = parseHexHash(fig.thumbnailHash);
        if (fh != null) hashes.push(fh);
      }
      for (const c of g.choices) if (c.text.trim()) optTexts.push(norm(c.text));
    }
    for (const t of tokens) tokenGroupFreq.set(t, (tokenGroupFreq.get(t) ?? 0) + 1);
    const repIndex = frags.findIndex((_, k) => !orphan(k) && find(k) === r);
    groupMeta.set(r, { repIndex, tokens, figTokens, hashes, optTexts });
  }

  for (let i = 0; i < frags.length; i++) {
    if (!orphan(i)) continue;
    const f = frags[i];
    const mineTokens = distinctiveTokens(fragText(f));
    const myHashes = [parseHexHash(f.thumbnailHash), ...(f.figures ?? []).map((g) => parseHexHash(g.thumbnailHash))].filter((h): h is bigint => h != null);
    const myBgOpts = (f.backgroundOptionTexts ?? []).map(norm).filter((x) => x.length >= 3);

    let best = -1;
    let bestScore = 0;
    let second = 0;

    for (const r of groupRoots) {
      const meta = groupMeta.get(r)!;
      let sc = 0;
      // Thumbnail hash match
      if (myHashes.length && meta.hashes.length && myHashes.some((mh) => meta.hashes.some((gh) => hammingDistance(mh, gh) <= 10))) {
        sc += 10;
      }
      // Background option text match (AMBOSS overlay over options)
      if (myBgOpts.length && meta.optTexts.length) {
        let bgHits = 0;
        for (const b of myBgOpts) if (meta.optTexts.some((gt) => gt === b || gt.includes(b) || b.includes(gt))) bgHits++;
        if (bgHits >= 2) sc += bgHits * 4;
        else if (bgHits === 1 && myBgOpts.length === 1) sc += 3;
      }
      // IDF-weighted distinctive medical token / acronym overlap (generic terms appearing in multiple questions count 0;
      // unique terms appearing in only 1 question count 3, and +2 extra if matching a thumbnail caption in that question!)
      for (const w of mineTokens) {
        if (!meta.tokens.has(w)) continue;
        const df = tokenGroupFreq.get(w) ?? 1;
        if (df === 1) {
          sc += meta.figTokens.has(w) ? 5 : 3;
        }
      }

      if (sc > bestScore) {
        second = bestScore;
        bestScore = sc;
        best = meta.repIndex;
      } else if (sc > second) {
        second = sc;
      }
    }

    // Require clear unique evidence (unique medical/thumbnail token, thumbnail hash, or background options)
    if (best >= 0 && bestScore >= 3 && bestScore >= second + 2) {
      union(best, i);
    } else {
      unresolvedOrphans.push(i);
    }
  }

  const unresolvedSet = new Set(unresolvedOrphans);
  const groups = new Map<number, ScreenshotFragment[]>();
  frags.forEach((f, i) => {
    if (unresolvedSet.has(i)) return;
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), f]);
  });
  const orderedGroups = [...groups.entries()]
    .map(([r, g]) => ({ n: num[r], first: Math.min(...g.map((f) => f.imageIndex)), g }))
    .sort((a, b) => (a.n != null && b.n != null && a.n !== b.n ? a.n - b.n : a.first - b.first))
    .map((x) => x.g.sort((a, b) => a.imageIndex - b.imageIndex));

  return { groups: orderedGroups, orphanIndices: unresolvedOrphans };
}

/** Groups fragments into questions (union–find; different externalIds and numbers are never merged). */
export function groupFragments(frags: ScreenshotFragment[]): ScreenshotFragment[][] {
  return groupFragmentsInternal(frags).groups;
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

/**
 * Merges screenshot fragments into reconstructed questions plus an unassigned media tray for
 * enlarged diagrams/overlays that have no defensible owner (never force-attached by proximity alone).
 */
export function mergeFragmentsDetailed(all: ScreenshotFragment[]): {
  questions: ReconstructedQuestion[];
  unassignedFigures: UnassignedMediaItem[];
} {
  const frags = all
    .filter((f) => f.stem?.trim() || f.leadIn?.trim() || f.choices.length || f.explanation?.trim() || f.tip?.trim() || f.additionalInfo?.trim() || f.figures?.length)
    .map((f) =>
      !f.stem?.trim() && !f.leadIn?.trim() && f.figures?.length
        ? { ...f, figures: f.figures.map((fig) => ({ ...fig, placement: "explanation" as const, placementSure: true })) }
        : f,
    );

  const { groups, orphanIndices } = groupFragmentsInternal(frags);

  const questions: ReconstructedQuestion[] = groups.map((g, gi) => {
    const byLetter = new Map<string, FragmentChoice>();
    const markedLetters = new Set<string>();
    let anyClippedBottom = false;
    let anyListEnded = false;
    let anyObscuredChoice = false;

    for (const f of g) {
      if (f.clippedBottom) anyClippedBottom = true;
      if (f.optionsListEnded || f.additionalInfo || f.educationalObjective) anyListEnded = true;
      for (const c of f.choices) {
        if (!LETTERS.includes(c.id)) continue;
        if (c.obscured) anyObscuredChoice = true;
        const prev = byLetter.get(c.id);
        const nextText =
          prev && !prev.obscured && c.obscured
            ? prev.text
            : prev?.obscured && !c.obscured
              ? c.text
              : longest([prev?.text, c.text]) ?? "";
        byLetter.set(c.id, {
          id: c.id,
          text: nextText,
          explanation: longest([prev?.explanation, c.explanation]),
          correct: prev?.correct || c.correct,
          peerPercent: prev?.peerPercent ?? c.peerPercent,
          obscured: prev ? prev.obscured && c.obscured : c.obscured,
        });
        if (c.correct) markedLetters.add(c.id);
      }
      if (f.correct && LETTERS.includes(f.correct)) markedLetters.add(f.correct);
    }

    const choices = [...byLetter.values()].sort((a, b) => LETTERS.indexOf(a.id) - LETTERS.indexOf(b.id));
    // Never use majority vote to hide a contradictory key across screenshots!
    const markList = [...markedLetters].sort();
    const keyConflicts = markList.length > 1 ? markList : undefined;
    const correct = markList.length === 1 ? markList[0] : undefined;

    const stem = joinStemPieces(g.map((f) => f.stem ?? "").filter((x) => x.trim()));
    const leadIn = longest(g.map((f) => f.leadIn)) ?? "";
    const tip = longest(g.map((f) => f.tip));
    const explanation = composeExplanation({
      tip,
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

    // Detect truncated AMBOSS captures (e.g. only A with expanded A, or A–C with expanded C and no end-of-list confirmation)
    const lastChoice = choices[choices.length - 1];
    const lastChoiceExpandedWithoutMore = choices.length <= 3 && !!lastChoice?.explanation && !anyListEnded;
    const truncatedCapture =
      choices.length < 2 ||
      missing.length > 0 ||
      anyClippedBottom ||
      lastChoiceExpandedWithoutMore ||
      choices.some((c) => c.obscured);

    if (choices.length < 2) {
      warnings.push(`Only ${choices.length} option(s) captured (${choices.map((c) => c.id).join(", ") || "none"}) — partial capture; add missing option screenshots.`);
    } else if (lastChoiceExpandedWithoutMore || anyClippedBottom) {
      warnings.push(`Partial capture (${choices.map((c) => c.id).join("–")} visible) — check whether additional options were cut off.`);
    }
    if (anyObscuredChoice && choices.some((c) => c.obscured)) {
      warnings.push("One or more options were partially obscured behind an overlay — verify wording in review.");
    }
    if (keyConflicts) {
      warnings.push(`Conflicting answer marks across screenshots (${keyConflicts.join(" vs ")}) — confirm in review.`);
    } else if (!correct) {
      warnings.push("No answer — the correct option wasn't marked in these screenshots.");
    }

    const number = g.find((f) => f.number != null)?.number;
    const externalId = g.find((f) => f.externalId)?.externalId;
    return {
      recordId: `frag_${gi + 1}${externalId ? `_${externalId}` : number != null ? `_q${number}` : ""}`,
      number,
      externalId,
      stem,
      leadIn,
      choices: choices.map((c) => ({ id: c.id, text: c.text })),
      correct,
      ...(correct ? { keySource: "visual-check" as const } : {}),
      ...(keyConflicts ? { keyConflicts } : {}),
      ...(tip ? { attendingTip: tip } : {}),
      explanation: explanation || undefined,
      educationalObjective: longest(g.map((f) => f.educationalObjective)),
      figures: g.flatMap((f) => f.figures ?? []),
      sourceImages: [...new Set(g.map((f) => f.imageIndex))].sort((a, b) => a - b),
      optionsComplete: !truncatedCapture,
      ...(missing.length ? { missingOptionLabels: missing } : {}),
      partial: truncatedCapture || (!stem && !leadIn),
      warnings,
    };
  });

  // Unresolved orphan fragments (e.g. unlinked tRNA or replication diagrams) go to the unassigned media tray — never fake questions!
  const unassignedFigures: UnassignedMediaItem[] = [];
  for (const idx of orphanIndices) {
    const f = frags[idx];
    const figs = f.figures?.length ? f.figures : [{ imageIndex: f.imageIndex, bbox: [0, 0, 1, 1] as [number, number, number, number], caption: f.tip || f.explanation?.slice(0, 80) || "Unlinked figure" }];
    const candidates: CandidateOwner[] = questions.map((q) => ({
      recordId: q.recordId ?? `q_${q.number ?? "?"}`,
      externalId: q.externalId,
      number: q.number,
      score: 0,
      reason: "manual assignment candidate",
    }));
    for (const fig of figs) {
      unassignedFigures.push({
        id: uid("um_"),
        imageIndex: fig.imageIndex ?? f.imageIndex,
        bbox: fig.bbox,
        caption: fig.caption,
        placement: "explanation",
        reason: "no verified ID, thumbnail hash, background option, or unique caption match (proximity alone does not establish ownership)",
        candidateOwners: candidates.slice(0, 4),
      });
    }
  }

  return { questions, unassignedFigures };
}

/** Merges each group of fragments into one question (backwards-compatible wrapper). */
export function mergeFragments(all: ScreenshotFragment[]): ParsedQuestion[] {
  return mergeFragmentsDetailed(all).questions;
}
