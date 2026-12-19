// Picks normal reference figures to show beside a disease figure (same organ, modality and stain first).

import type { MediaItem } from "../types";
import { tokenizeMedicalText } from "./medicalTokens";
import { isNormalReference } from "./semantic";
import { matchPlateState, parsePlateMediaId } from "./organPlates";

const CLINICAL_KINDS = new Set(["radiology", "histology", "pathology", "dermatology", "ecg", "microbiology"]);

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
  /** Extra text used only for matching (e.g. the figure's own title behind a blinded caption) */
  matchText?: string;
  kind?: MediaItem["kind"];
  system?: MediaItem["system"];
  tags?: string[];
  mediaId?: string;
}

/** Normal references for a figure, best first. `query` narrows by words (all must appear). */
export function normalCounterparts(subject: CompareTarget, pool: MediaItem[], opts: { query?: string; limit?: number } = {}): MediaItem[] {
  const subjectText = [subject.title, subject.matchText, ...(subject.tags ?? [])].filter(Boolean).join(" ");
  const subjectTokens = new Set(tokenizeMedicalText(subjectText).filter((t) => !NOISE.has(t)));
  const subjectModality = modalityOf(subjectText);
  const queryTokens = tokenizeMedicalText(opts.query ?? "");
  // The organ plate whose disease this figure shows: its normal plate is a natural reference.
  const subjectPlate = matchPlateState({ title: subjectText })?.plate.id;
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
    // A drawing is a weaker reference for a clinical image than a study of the same kind,
    // and "Normal vs disease" teaching figures show the disease too.
    if (subject.kind && CLINICAL_KINDS.has(subject.kind) && (m.kind === "graph" || m.kind === "diagram")) score -= 2;
    if (/\b(vs\.?|versus)\b/i.test(m.title)) score -= 2;
    const plate = parsePlateMediaId(m.id);
    if (plate && subjectPlate && plate.plateId === subjectPlate) score += 4;
    scored.push({ m, score });
  }
  return scored
    .filter((x) => x.score > 0 || queryTokens.length > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 12)
    .map((x) => x.m);
}

const MODALITY_WORDS: Record<string, string> = {
  cxr: "chest radiograph",
  ct: "CT",
  mri: "MRI",
  us: "ultrasound",
  ecg: "ECG",
  he: "histology",
  smear: "blood smear",
};

const ORGANS = [
  "heart", "lung", "liver", "kidney", "colon", "stomach", "small intestine", "esophagus", "pancreas", "spleen", "brain",
  "spinal cord", "thyroid", "adrenal", "pituitary", "skin", "bone", "bone marrow", "lymph node", "breast", "prostate",
  "testis", "ovary", "uterus", "cervix", "placenta", "bladder", "gallbladder", "muscle", "nerve", "retina", "artery", "aorta",
];

const SYSTEM_ORGAN: Partial<Record<NonNullable<MediaItem["system"]>, string>> = {
  Cardiovascular: "heart",
  Respiratory: "lung",
  Gastrointestinal: "liver",
  Renal: "kidney",
  Neurology: "brain",
  Endocrine: "thyroid",
  Dermatology: "skin",
  Musculoskeletal: "bone",
  Reproductive: "uterus",
  "Hematology/Oncology": "bone marrow",
};

/** Search words for an open-licence normal reference matching the figure's organ and modality. */
export function normalSearchQuery(subject: CompareTarget): string {
  const text = [subject.title, subject.matchText, ...(subject.tags ?? [])].filter(Boolean).join(" ").toLowerCase();
  const modality = modalityOf(text);
  if (modality === "cxr") return "normal chest radiograph";
  if (modality === "ecg" || subject.kind === "ecg") return "normal ECG sinus rhythm";
  if (modality === "smear") return "normal peripheral blood smear";
  const organ = ORGANS.find((o) => new RegExp(`\\b${o}s?\\b`).test(text)) ?? (subject.system ? SYSTEM_ORGAN[subject.system] : undefined) ?? "";
  const kindWord =
    modality && MODALITY_WORDS[modality]
      ? MODALITY_WORDS[modality]
      : subject.kind === "histology"
        ? "histology"
        : subject.kind === "radiology"
          ? "radiograph"
          : subject.kind === "pathology"
            ? "gross anatomy"
            : subject.kind === "dermatology"
              ? "skin"
              : "anatomy";
  return ["normal", organ, kindWord === organ ? "" : kindWord].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

/** Online search category for a figure kind (open-licence normals). */
export function normalSearchCategory(kind?: MediaItem["kind"]): "histology" | "radiology" | "ecg" | "dermatology" | "pathology" | "diagrams" | "all" {
  switch (kind) {
    case "histology":
      return "histology";
    case "radiology":
      return "radiology";
    case "ecg":
      return "ecg";
    case "dermatology":
      return "dermatology";
    case "pathology":
      return "pathology";
    case "diagram":
      return "diagrams";
    default:
      return "all";
  }
}

/** Title for a cached online normal so it is recognised as a normal reference. */
export function normalReferenceTitle(title: string): string {
  const t = title.trim().replace(/\s+/g, " ");
  return /\b(normal|healthy|unremarkable)\b/i.test(t) && !/\babnormal\b/i.test(t) ? t.slice(0, 120) : `Normal reference: ${t}`.slice(0, 120);
}
