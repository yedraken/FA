// Pure helpers for prioritizing which extracted concepts get tested first and moving concepts between Core & Niche.

import type { ExtractedFact, FactKind } from "../types";

/** Returns facts of a given kind sorted with starred/prioritized items first in exact #1, #2... order. */
export function orderedFactsForKind(facts: ExtractedFact[], kind: FactKind): ExtractedFact[] {
  const matching = facts.filter((f) => f.kind === kind);
  const starred = matching
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => f.starred)
    .sort((a, b) => {
      const pa = typeof a.f.priority === "number" ? a.f.priority : Number.MAX_SAFE_INTEGER;
      const pb = typeof b.f.priority === "number" ? b.f.priority : Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return a.idx - b.idx;
    })
    .map(({ f }) => f);
  const rest = matching.filter((f) => !f.starred);
  return [...starred, ...rest];
}

/** Renumbers starred facts within a single kind to dense 1..N priorities. */
function normalizePrioritiesForKind(facts: ExtractedFact[], kind: FactKind): ExtractedFact[] {
  const orderedStarred = orderedFactsForKind(facts, kind).filter((f) => f.starred);
  const rank = new Map(orderedStarred.map((f, i) => [f.id, i + 1]));
  return facts.map((f) => {
    if (f.kind !== kind) return f;
    if (f.starred) return { ...f, priority: rank.get(f.id) };
    if (f.priority !== undefined) {
      const { priority: _p, ...rest } = f;
      void _p;
      return rest;
    }
    return f;
  });
}

/** Toggles a fact's starred "test first" priority, keeping dense 1..N numbering within its group. */
export function toggleFactPriority(facts: ExtractedFact[], id: string): ExtractedFact[] {
  const target = facts.find((f) => f.id === id);
  if (!target) return facts;
  const nextStarred = !target.starred;
  const existingStarred = orderedFactsForKind(facts, target.kind).filter((f) => f.starred && f.id !== id);
  const updated = facts.map((f) => {
    if (f.id !== id) return f;
    if (nextStarred) {
      return { ...f, starred: true, selected: true, priority: existingStarred.length + 1 };
    }
    const { priority: _p, ...rest } = f;
    void _p;
    return { ...rest, starred: false };
  });
  return normalizePrioritiesForKind(updated, target.kind);
}

/** Moves a prioritized fact earlier (-1), later (+1), or straight to #1 ("top") within its group's priority queue. */
export function moveFactPriority(facts: ExtractedFact[], id: string, direction: -1 | 1 | "top"): ExtractedFact[] {
  const target = facts.find((f) => f.id === id);
  if (!target) return facts;
  const starred = orderedFactsForKind(facts, target.kind).filter((f) => f.starred);
  let ids = starred.map((f) => f.id);
  const idx = ids.indexOf(id);

  if (idx === -1) {
    // Not starred yet: star it and place at top (if "top" or -1) or end
    ids = direction === 1 ? [...ids, id] : [id, ...ids];
  } else if (direction === "top") {
    ids = [id, ...ids.filter((x) => x !== id)];
  } else {
    const nextIdx = Math.max(0, Math.min(ids.length - 1, idx + direction));
    if (nextIdx === idx) return normalizePrioritiesForKind(facts, target.kind);
    const copy = [...ids];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    ids = copy;
  }

  const rank = new Map(ids.map((x, i) => [x, i + 1]));
  return facts.map((f) => {
    if (f.kind !== target.kind) return f;
    const r = rank.get(f.id);
    if (r !== undefined) return { ...f, starred: true, selected: true, priority: r };
    return f;
  });
}

/** Moves a fact to a different FactKind (e.g. Core big_concept ↔ Niche niche_pearl) and keeps priority numbering clean in both groups. */
export function moveFactKind(facts: ExtractedFact[], id: string, nextKind: FactKind): ExtractedFact[] {
  const target = facts.find((f) => f.id === id);
  if (!target || target.kind === nextKind) return facts;
  const prevKind = target.kind;
  const destStarredCount = orderedFactsForKind(facts, nextKind).filter((f) => f.starred).length;
  const updated = facts.map((f) =>
    f.id === id
      ? {
          ...f,
          kind: nextKind,
          ...(f.starred ? { priority: destStarredCount + 1 } : {}),
        }
      : f,
  );
  return normalizePrioritiesForKind(normalizePrioritiesForKind(updated, prevKind), nextKind);
}
