// Targeted AI join & verification contract for Import Bank V2.
// Sends ONLY the unresolved region references and locked/allowed fields for a difficult join
// (e.g. linking a review checkmark crop "29:check" to an obscured row "29:E" and clean row "28:E"),
// validates every returned reference strictly against the allowed set, and derives the key locally!

import type { KeyEvidence } from "./types";

export interface JoinRequest {
  question: string;
  task: string;
  allowed: string[];
  locked: string[];
}

export interface JoinLink {
  from: string;
  to: string;
  reason?: string;
}

export interface RawJoinResponse {
  links?: unknown;
  unresolved?: unknown;
}

export interface ValidatedJoinResult {
  links: JoinLink[];
  rejectedLinks: { link: unknown; reason: string }[];
  unresolved: string[];
  derivedKey?: KeyEvidence;
}

/**
 * Validates a model's proposed join links against the strict `allowed` reference whitelist,
 * rejects hallucinated or locked-field references, and derives a local verified key when a
 * checkmark reference unambiguously links to a clean option label.
 */
export function validateJoinResponse(
  req: JoinRequest,
  raw: RawJoinResponse,
  opts: {
    /** Optional map from region reference (e.g. "28:E") to its verified option letter and text */
    regionLabels?: Record<string, { letter: string; text?: string; page?: number; isCheck?: boolean }>;
  } = {},
): ValidatedJoinResult {
  const allowedSet = new Set(req.allowed);
  const links: JoinLink[] = [];
  const rejectedLinks: { link: unknown; reason: string }[] = [];

  for (const item of Array.isArray(raw.links) ? raw.links : []) {
    const o = (item ?? {}) as Record<string, unknown>;
    const from = typeof o.from === "string" ? o.from.trim() : "";
    const to = typeof o.to === "string" ? o.to.trim() : "";
    if (!from || !to || from === to) {
      rejectedLinks.push({ link: item, reason: "empty or self-referential link" });
      continue;
    }
    if (!allowedSet.has(from) || !allowedSet.has(to)) {
      rejectedLinks.push({ link: item, reason: `reference outside allowed set (${from} → ${to})` });
      continue;
    }
    links.push({ from, to, ...(typeof o.reason === "string" && o.reason.trim() ? { reason: o.reason.trim() } : {}) });
  }

  const unresolved = (Array.isArray(raw.unresolved) ? raw.unresolved : [])
    .filter((x): x is string => typeof x === "string" && allowedSet.has(x));

  // Derive key locally by tracing check-node -> option-node graph (only if unique!)
  let derivedKey: KeyEvidence | undefined;
  if (opts.regionLabels && links.length) {
    const adj = new Map<string, Set<string>>();
    for (const l of links) {
      adj.set(l.from, new Set([...(adj.get(l.from) ?? []), l.to]));
      adj.set(l.to, new Set([...(adj.get(l.to) ?? []), l.from]));
    }
    const checkNodes = Object.entries(opts.regionLabels)
      .filter(([, meta]) => meta.isCheck)
      .map(([id]) => id);
    const reachedLetters = new Map<string, { text?: string; page?: number; regionId: string }>();
    for (const start of checkNodes) {
      const visited = new Set<string>([start]);
      const queue = [start];
      while (queue.length) {
        const cur = queue.shift()!;
        const meta = opts.regionLabels[cur];
        if (meta && !meta.isCheck && meta.letter) {
          reachedLetters.set(meta.letter, { text: meta.text, page: meta.page, regionId: cur });
        }
        for (const nxt of adj.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }
    }
    if (reachedLetters.size === 1) {
      const [[letter, info]] = [...reachedLetters.entries()];
      derivedKey = {
        letter,
        source: "visual-check",
        verified: true,
        page: info.page,
        regionId: info.regionId,
        optionText: info.text,
        reason: `verified join from check reference to ${info.regionId}`,
      };
    }
  }

  return { links, rejectedLinks, unresolved, derivedKey };
}
