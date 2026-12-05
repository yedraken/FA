// Multi-section exams (NBME self-assessments, Free 120, shelf forms) and their presets.

import type { Block, BlockSection, Session } from "./types";

export const SECONDS_PER_ITEM = 90;

export interface ExamPreset {
  id: string;
  label: string;
  hint: string;
  perSection: number;
  sections: number;
  minutes: number;
  format: "standard" | "self_assessment";
  breakMinutes?: number;
}

export const EXAM_PRESETS: ExamPreset[] = [
  { id: "nbme", label: "NBME Self-Assessment", hint: "4 blocks × 50 questions, 75 min each, breaks between blocks", perSection: 50, sections: 4, minutes: 75, format: "self_assessment", breakMinutes: 15 },
  { id: "free120", label: "Free 120", hint: "3 blocks × 40 questions, 60 min each", perSection: 40, sections: 3, minutes: 60, format: "self_assessment", breakMinutes: 15 },
  { id: "shelf", label: "NBME CMS / shelf form", hint: "2 blocks × 55 questions, 82 min each", perSection: 55, sections: 2, minutes: 82, format: "self_assessment", breakMinutes: 10 },
  { id: "prometric", label: "Single Prometric block", hint: "1 block × 40 questions, 60 min", perSection: 40, sections: 1, minutes: 60, format: "standard" },
  { id: "custom", label: "Custom", hint: "Choose block size, number of blocks and minutes", perSection: 40, sections: 1, minutes: 60, format: "standard" },
];

/** Splits question ids into sections of `perSection` (last one may be shorter). */
export function makeSections(questionIds: string[], perSection: number, minutesPerSection: number, maxSections = 8): BlockSection[] {
  const out: BlockSection[] = [];
  for (let i = 0; i < questionIds.length && out.length < maxSections; i += perSection) {
    const ids = questionIds.slice(i, i + perSection);
    const minutes = ids.length === perSection ? minutesPerSection : Math.max(1, Math.round((minutesPerSection * ids.length) / perSection));
    out.push({ title: `Block ${out.length + 1}`, questionIds: ids, minutes });
  }
  return out;
}

/** Sections for any block; older blocks behave as one 90 s/item section. */
export function blockSections(b: Block): BlockSection[] {
  if (b.sections?.length) return b.sections;
  return [{ title: "Block", questionIds: b.questionIds, minutes: (SECONDS_PER_ITEM * b.questionIds.length) / 60 }];
}

/** Index range [start, end) of section i in the block's question order. */
export function sectionRange(sections: BlockSection[], i: number): [number, number] {
  let start = 0;
  for (let k = 0; k < i; k++) start += sections[k].questionIds.length;
  return [start, start + (sections[i]?.questionIds.length ?? 0)];
}

export function sectionOfIndex(sections: BlockSection[], idx: number): number {
  let end = 0;
  for (let k = 0; k < sections.length; k++) {
    end += sections[k].questionIds.length;
    if (idx < end) return k;
  }
  return Math.max(0, sections.length - 1);
}

export function initialSectionTimers(sections: BlockSection[]): number[] {
  return sections.map((s) => Math.round(s.minutes * 60));
}

/** Remaining seconds for the active section (handles sessions created before sections existed). */
export function remainingFor(session: Session, sections: BlockSection[]): number {
  const i = session.section ?? 0;
  if (session.sectionRemaining) return session.sectionRemaining[i] ?? 0;
  return session.remainingSeconds ?? Math.round((sections[i]?.minutes ?? 0) * 60);
}
