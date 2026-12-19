// Picks normal reference figures to show beside a disease figure (same organ, modality and stain first).

import type { MediaItem } from "../types";
import { tokenizeMedicalText } from "./medicalTokens";
import { isNormalReference } from "./semantic";

const MODALITIES: [string, RegExp][] = [
  ["cxr", /\b(cxr|chest (x[- ]?ray|radiograph|film))\b/i],
  ["ct", /\b(ct|computed tomography)\b/i],
  ["mri", /\b(mri|magnetic resonance|t1|t2|flair)\b/i],
  ["us", /\b(ultrasound|sonograph\w*|echo\w*|doppler)\b/i],
  ["ecg", /\b(ecg|ekg|electrocardiogram)\b/i],
  ["he", /\b(h&e|h and e|hematoxylin)\b/i],
  ["smear", /\b(smear|gram stain|blood film)\b/i],
];

const NOISE = new Set(["normal", "healthy", "reference", "control", "unremarkable", "image", "figure", "section", "view", "showing", "shows"]);

function modalityOf(text: string): string | undefined {
  return MODALITIES.find(([, re]) => re.test(text))?.[0];
}

export interface CompareTarget {
  title: string;
  kind?: MediaItem["kind"];
  system?: MediaItem["system"];
  tags?: string[];
  mediaId?: string;
}

/** Normal references for a figure, best first. `query` narrows by words (all must appear). */
export function normalCounterparts(subject: CompareTarget, pool: MediaItem[], opts: { query?: string; limit?: number } = {}): MediaItem[] {
  const subjectText = [subject.title, ...(subject.tags ?? [])].join(" ");
  const subjectTokens = new Set(tokenizeMedicalText(subjectText).filter((t) => !NOISE.has(t)));
  const subjectModality = modalityOf(subjectText);
  const queryTokens = tokenizeMedicalText(opts.query ?? "");
  const scored: { m: MediaItem; score: number }[] = [];
  for (const m of pool) {
    if (m.id === subject.mediaId || m.needsLabel || m.feedback?.blocked || !isNormalReference(m)) continue;
    const text = [m.title, ...m.tags, m.description].join(" ");
    const lower = text.toLowerCase();
    if (queryTokens.length && !queryTokens.every((t) => lower.includes(t))) continue;
    let score = 0;
    if (subject.kind && m.kind === subject.kind) score += 4;
    if (subject.system && m.system === subject.system) score += 3;
    const mod = modalityOf(text);
    if (subjectModality && mod === subjectModality) score += 5;
    else if (subjectModality && mod && mod !== subjectModality) score -= 6;
    let shared = 0;
    for (const t of tokenizeMedicalText([m.title, ...m.tags].join(" "))) if (subjectTokens.has(t)) shared++;
    score += Math.min(3, shared) * 3;
    scored.push({ m, score });
  }
  return scored
    .filter((x) => x.score > 0 || queryTokens.length > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 12)
    .map((x) => x.m);
}
