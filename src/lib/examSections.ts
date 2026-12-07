// Multi-section exams & May 2026 USMLE formats (Step 1: 14×20×30m, Step 2 CK: 16×18–20×30m),
// plus NBME self-assessments, Free 120, shelf forms, and single-block presets.

import type { Block, BlockSection, Exam, Session } from "./types";

export const SECONDS_PER_ITEM = 90;

export interface ExamPreset {
  id: string;
  label: string;
  hint: string;
  perSection: number;
  /** Optional minimum items per block (e.g., Step 2 CK May 2026: 18–20 items per 30-min block) */
  minPerSection?: number;
  sections: number;
  minutes: number;
  format: "standard" | "self_assessment";
  /** Total pooled break minutes across the full mock exam */
  breakMinutes?: number;
  /** Suggested exam track (optional) */
  exam?: Exam;
  /** Target total items for a full mock exam */
  targetTotal?: number;
}

export const EXAM_PRESETS: ExamPreset[] = [
  {
    id: "usmle_block_2026",
    label: "USMLE 2026 Block (20Q · 30 min)",
    hint: "May 2026 format: 1 block × 20 questions, 30 min (90 s/item)",
    perSection: 20,
    sections: 1,
    minutes: 30,
    format: "standard",
  },
  {
    id: "step1_mock_2026",
    label: "USMLE Step 1 Full Mock (May 2026)",
    hint: "14 blocks × up to 20 questions, 30 min each (280 Qs · 45 min break pool)",
    perSection: 20,
    sections: 14,
    minutes: 30,
    format: "self_assessment",
    breakMinutes: 45,
    exam: "step1",
    targetTotal: 280,
  },
  {
    id: "step2ck_mock_2026",
    label: "USMLE Step 2 CK Full Mock (May 2026)",
    hint: "16 blocks × 18–20 questions, 30 min each (~318 Qs · 45 min break pool)",
    perSection: 20,
    minPerSection: 18,
    sections: 16,
    minutes: 30,
    format: "self_assessment",
    breakMinutes: 45,
    exam: "step2ck",
    targetTotal: 318,
  },
  {
    id: "step1_half_mock_2026",
    label: "Step 1 Half-Mock (7 × 20Q · 30 min)",
    hint: "7 blocks × 20 questions, 30 min each (140 Qs · 25 min break pool)",
    perSection: 20,
    sections: 7,
    minutes: 30,
    format: "self_assessment",
    breakMinutes: 25,
    exam: "step1",
    targetTotal: 140,
  },
  {
    id: "step2ck_half_mock_2026",
    label: "Step 2 CK Half-Mock (8 × 18–20Q · 30 min)",
    hint: "8 blocks × 18–20 questions, 30 min each (~160 Qs · 25 min break pool)",
    perSection: 20,
    minPerSection: 18,
    sections: 8,
    minutes: 30,
    format: "self_assessment",
    breakMinutes: 25,
    exam: "step2ck",
    targetTotal: 160,
  },
  {
    id: "nbme",
    label: "NBME Self-Assessment",
    hint: "4 blocks × 50 questions, 75 min each, breaks between blocks",
    perSection: 50,
    sections: 4,
    minutes: 75,
    format: "self_assessment",
    breakMinutes: 15,
    targetTotal: 200,
  },
  {
    id: "free120",
    label: "USMLE Free 120",
    hint: "3 blocks × 40 questions, 60 min each",
    perSection: 40,
    sections: 3,
    minutes: 60,
    format: "self_assessment",
    breakMinutes: 15,
    targetTotal: 120,
  },
  {
    id: "shelf",
    label: "NBME CMS / Shelf Form",
    hint: "2 blocks × 55 questions, 82 min each",
    perSection: 55,
    sections: 2,
    minutes: 82,
    format: "self_assessment",
    breakMinutes: 10,
    targetTotal: 110,
  },
  {
    id: "msra_cps_mock",
    label: "MSRA CPS Full Paper (86Q · 75 min)",
    hint: "Official NHS England spec: 1 paper × 86 items (50/50 EMQ + SBA), 75 min (~52 s/item)",
    perSection: 86,
    sections: 1,
    minutes: 75,
    format: "self_assessment",
    breakMinutes: 0,
    exam: "msra_cps",
    targetTotal: 86,
  },
  {
    id: "msra_cps_half",
    label: "MSRA CPS Half-Paper (43Q · 38 min)",
    hint: "Half operational paper: 43 items, 38 min (~52 s/item)",
    perSection: 43,
    sections: 1,
    minutes: 38,
    format: "self_assessment",
    breakMinutes: 0,
    exam: "msra_cps",
    targetTotal: 43,
  },
  {
    id: "prometric",
    label: "Legacy Single Block (40Q · 60 min)",
    hint: "Pre-May 2026 format: 1 block × 40 questions, 60 min",
    perSection: 40,
    sections: 1,
    minutes: 60,
    format: "standard",
  },
  {
    id: "custom",
    label: "Custom",
    hint: "Choose block size, number of blocks and minutes",
    perSection: 20,
    sections: 1,
    minutes: 30,
    format: "standard",
  },
];

export function defaultMockPresetForExam(exam: Exam): ExamPreset {
  const id = exam === "msra_cps" ? "msra_cps_mock" : exam === "step2ck" ? "step2ck_mock_2026" : "step1_mock_2026";
  return EXAM_PRESETS.find((p) => p.id === id)!;
}

/** Splits question ids into sections of `perSection` (up to `maxSections`; last section pro-rated if shorter). */
export function makeSections(questionIds: string[], perSection: number, minutesPerSection: number, maxSections = 16): BlockSection[] {
  const out: BlockSection[] = [];
  const size = Math.max(1, perSection);
  for (let i = 0; i < questionIds.length && out.length < maxSections; i += size) {
    const ids = questionIds.slice(i, i + size);
    const minutes = ids.length === size ? minutesPerSection : Math.max(1, Math.round((minutesPerSection * ids.length) / size));
    out.push({ title: `Block ${out.length + 1}`, questionIds: ids, minutes });
  }
  return out;
}

/**
 * Splits question ids for a preset, balancing 18–20 items per 30-min block when `minPerSection` is set
 * (e.g., May 7, 2026 Step 2 CK: 16 blocks × 18–20 questions, 30 min each — full 318 items = 14×20 + 2×19,
 * or 304 items = 16×19, or 288 items = 16×18, all strictly 30 minutes per block).
 */
export function makeSectionsForPreset(
  questionIds: string[],
  preset: Pick<ExamPreset, "perSection" | "minPerSection" | "sections" | "minutes">,
): BlockSection[] {
  if (!questionIds.length) return [];
  const { perSection, minPerSection, sections: maxSections, minutes } = preset;

  // When a variable block range (e.g. 18–20) fits across `maxSections` evenly, distribute cleanly across all blocks
  if (minPerSection && minPerSection < perSection && questionIds.length >= minPerSection * maxSections) {
    const total = Math.min(questionIds.length, perSection * maxSections);
    const base = Math.floor(total / maxSections);
    const extra = total % maxSections;
    const out: BlockSection[] = [];
    let cursor = 0;
    for (let i = 0; i < maxSections; i++) {
      const count = base + (i < extra ? 1 : 0);
      const ids = questionIds.slice(cursor, cursor + count);
      cursor += count;
      out.push({ title: `Block ${i + 1}`, questionIds: ids, minutes });
    }
    return out;
  }

  return makeSections(questionIds, perSection, minutes, maxSections);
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
