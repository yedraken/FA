// Exportable baseline manifest and per-question diff engine (matched by question ID / content identity, not array position).

import { evaluateDraft, toDraft } from "../build";
import type { ParsedQuestion } from "../parseText";
import type {
  ImportManifest,
  ImportManifestDiff,
  KeyEvidenceSource,
  ManifestQuestionEntry,
  QuestionManifestDiff,
  ReconstructedQuestion,
  RegionDisposition,
  SourceRegion,
  UnassignedMediaItem,
} from "./types";

function normStem(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 64);
}

/** Stable question identity used for cross-run comparison (never relies on array position). */
export function questionIdentity(q: ParsedQuestion, fallbackIndex: number): string {
  if (q.externalId?.trim()) return `id:${q.externalId.trim()}`;
  const stemSig = normStem(`${q.stem} ${q.leadIn}`);
  if (q.number != null && stemSig.length >= 16) return `n:${q.number}:${stemSig.slice(0, 24)}`;
  if (stemSig.length >= 16) return `stem:${stemSig.slice(0, 32)}`;
  if (q.number != null) return `n:${q.number}:p${q.sourcePage ?? fallbackIndex}`;
  return `pos:${q.sourcePage ?? fallbackIndex}:${fallbackIndex}`;
}

function pageSpan(start?: number, end?: number): number[] {
  if (start == null) return [];
  const hi = Math.max(start, end ?? start);
  const out: number[] = [];
  for (let p = start; p <= hi; p++) out.push(p);
  return out;
}

export function buildImportManifest(
  questions: ReconstructedQuestion[],
  opts: {
    engine: "legacy" | "v2";
    totalPages?: number;
    regions?: SourceRegion[];
    unassignedMedia?: UnassignedMediaItem[];
  },
): ImportManifest {
  const regionSummary: Record<RegionDisposition, number> = {
    assigned: 0,
    repeated: 0,
    ignored_chrome: 0,
    pending_review: 0,
  };
  const accounted = new Set<number>();
  for (const r of opts.regions ?? []) {
    regionSummary[r.disposition] = (regionSummary[r.disposition] ?? 0) + 1;
    if (r.page > 0) accounted.add(r.page);
  }

  const entries: ManifestQuestionEntry[] = questions.map((q, idx) => {
    const draft = toDraft(q);
    const evalRes = evaluateDraft(draft);
    const srcPages = q.sourcePages?.length
      ? [...new Set(q.sourcePages)].sort((a, b) => a - b)
      : [...new Set([...pageSpan(q.sourcePage, q.endPage), ...pageSpan(q.explanationPage, q.explanationEndPage)])].sort((a, b) => a - b);
    const expPages = pageSpan(q.explanationPage, q.explanationEndPage);
    for (const p of srcPages) accounted.add(p);
    for (const p of q.exhibitPages ?? []) accounted.add(p);
    const figs = draft.figures;
    const keySource = q.keySource as KeyEvidenceSource | undefined;
    const keyVerified = !!q.correct && keySource !== "inferred-from-explanation" && !(q.keyConflicts && q.keyConflicts.length > 0);
    return {
      identity: questionIdentity(q, idx),
      externalId: q.externalId,
      number: q.number,
      captureOrder: idx,
      sourcePages: srcPages,
      exhibitPages: [...new Set(q.exhibitPages ?? [])].sort((a, b) => a - b),
      choiceLabels: q.choices.map((c) => c.id),
      correct: q.correct,
      keySource,
      keyVerified,
      keyConflicts: q.keyConflicts ?? [],
      explanationChars: q.explanation?.trim().length ?? 0,
      explanationPages: expPages,
      stemFigureCount: figs.filter((f) => (f.placement ?? "stem") === "stem").length,
      explanationFigureCount: figs.filter((f) => f.placement === "explanation").length,
      uncertainFigureCount: figs.filter((f) => f.placementSure === false).length,
      partial: !!q.partial,
      eligibleForSave: evalRes.eligibleForSave,
      issues: evalRes.issues.map((i) => i.message),
    };
  });

  for (const u of opts.unassignedMedia ?? []) {
    if (u.page != null && u.page > 0) accounted.add(u.page);
  }

  return {
    version: 2,
    engine: opts.engine,
    createdAt: Date.now(),
    totalPages: opts.totalPages ?? accounted.size,
    accountedPages: [...accounted].sort((a, b) => a - b),
    regionSummary,
    questions: entries,
    unassignedMediaCount: opts.unassignedMedia?.length ?? 0,
  };
}

/** Compares a legacy manifest and a V2 manifest by question identity (never by array position). */
export function diffImportManifests(legacy: ImportManifest, v2: ImportManifest): ImportManifestDiff {
  const legacyByKey = new Map<string, ManifestQuestionEntry>();
  const v2ByKey = new Map<string, ManifestQuestionEntry>();
  const dedupeKey = (map: Map<string, ManifestQuestionEntry>, q: ManifestQuestionEntry) => {
    let k = q.identity;
    let suffix = 2;
    while (map.has(k)) k = `${q.identity}#${suffix++}`;
    map.set(k, q);
  };
  for (const q of legacy.questions) dedupeKey(legacyByKey, q);
  for (const q of v2.questions) dedupeKey(v2ByKey, q);

  const allKeys = [...new Set([...legacyByKey.keys(), ...v2ByKey.keys()])];
  const items: QuestionManifestDiff[] = [];
  let unchanged = 0;
  let changed = 0;
  let onlyInLegacy = 0;
  let onlyInV2 = 0;

  for (const key of allKeys) {
    const a = legacyByKey.get(key);
    const b = v2ByKey.get(key);
    if (a && !b) {
      onlyInLegacy++;
      items.push({ identity: key, externalId: a.externalId, number: a.number, status: "only_in_legacy", changes: ["present only in legacy"] });
      continue;
    }
    if (!a && b) {
      onlyInV2++;
      items.push({ identity: key, externalId: b.externalId, number: b.number, status: "only_in_v2", changes: ["recovered in V2"] });
      continue;
    }
    if (!a || !b) continue;
    const changes: string[] = [];
    const aLabels = a.choiceLabels.join("");
    const bLabels = b.choiceLabels.join("");
    if (aLabels !== bLabels) changes.push(`choices: ${aLabels || "none"} → ${bLabels || "none"}`);
    if (a.correct !== b.correct || a.keySource !== b.keySource) {
      changes.push(`key: ${a.correct ?? "—"}${a.keySource ? ` (${a.keySource})` : ""} → ${b.correct ?? "—"}${b.keySource ? ` (${b.keySource})` : ""}`);
    }
    if (Math.abs(a.explanationChars - b.explanationChars) > 40) {
      changes.push(`explanation: ${a.explanationChars} → ${b.explanationChars} chars`);
    }
    if (a.stemFigureCount !== b.stemFigureCount || a.explanationFigureCount !== b.explanationFigureCount) {
      changes.push(`figures: ${a.stemFigureCount} stem/${a.explanationFigureCount} expl → ${b.stemFigureCount} stem/${b.explanationFigureCount} expl`);
    }
    if (a.eligibleForSave !== b.eligibleForSave) {
      changes.push(`save-eligible: ${a.eligibleForSave} → ${b.eligibleForSave}`);
    }
    if (changes.length) {
      changed++;
      items.push({ identity: key, externalId: b.externalId ?? a.externalId, number: b.number ?? a.number, status: "changed", changes });
    } else {
      unchanged++;
      items.push({ identity: key, externalId: b.externalId ?? a.externalId, number: b.number ?? a.number, status: "matched", changes: [] });
    }
  }

  return {
    legacyCount: legacy.questions.length,
    v2Count: v2.questions.length,
    legacyChoiceCount: legacy.questions.reduce((s, q) => s + q.choiceLabels.length, 0),
    v2ChoiceCount: v2.questions.reduce((s, q) => s + q.choiceLabels.length, 0),
    legacyVerifiedKeys: legacy.questions.filter((q) => q.keyVerified).length,
    v2VerifiedKeys: v2.questions.filter((q) => q.keyVerified).length,
    unchanged,
    changed,
    onlyInLegacy,
    onlyInV2,
    items,
  };
}

export function formatManifestDiffSummary(diff: ImportManifestDiff): string {
  const lines = [
    `Comparison (Legacy vs V2): ${diff.legacyCount} → ${diff.v2Count} question(s) · ${diff.legacyChoiceCount} → ${diff.v2ChoiceCount} choice(s) · ${diff.legacyVerifiedKeys} → ${diff.v2VerifiedKeys} verified key(s)`,
    `Matched: ${diff.unchanged}, Changed: ${diff.changed}, V2-only: ${diff.onlyInV2}, Legacy-only: ${diff.onlyInLegacy}`,
  ];
  for (const it of diff.items) {
    if (it.status === "matched") continue;
    lines.push(`- ${it.identity}: ${it.changes.join("; ")}`);
  }
  return lines.join("\n");
}
