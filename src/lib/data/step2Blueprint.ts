// USMLE Step 2 CK content outline: physician tasks, disciplines and organ systems with their
// published ranges, plus the task-mix presets offered in the Create studio.

import type { Discipline, PhysicianTask, TaskMixPreset } from "../types";

export interface WeightedItem<T extends string> {
  id: T;
  label: string;
  range: [number, number];
  description?: string;
}

export const PHYSICIAN_TASKS: WeightedItem<PhysicianTask>[] = [
  {
    id: "diagnosis",
    label: "PC: Diagnosis",
    range: [34, 46],
    description: "Most likely diagnosis, best initial / most accurate test, most significant risk factor, prognosis",
  },
  {
    id: "management",
    label: "PC: Pharmacotherapy, Interventions & Management",
    range: [26, 38],
    description: "Next best step, acute stabilization (ABCDE), escalation and contraindications, surgical vs conservative",
  },
  {
    id: "prevention",
    label: "PC: Health Maintenance, Prevention & Surveillance",
    range: [8, 12],
    description: "USPSTF A/B screening, ACIP immunizations, counseling, cancer/polyp surveillance intervals",
  },
  {
    id: "ethics",
    label: "Ethics / Professionalism",
    range: [5, 7],
    description: "Capacity, surrogate hierarchy, adolescent confidentiality, informed consent/refusal, bad news",
  },
  {
    id: "safety",
    label: "Systems-Based Practice / Patient Safety",
    range: [5, 7],
    description: "QI (RCA, FMEA, PDSA), Swiss cheese model, human factors & forcing functions, error disclosure",
  },
  {
    id: "ebm",
    label: "Biostatistics & EBM (drug ad / abstract sets)",
    range: [3, 5],
    description: "Interpreting trial abstracts and pharmaceutical ads: NNT, RRR vs ARR, bias, applicability",
  },
];

export const TASK_LABEL: Record<PhysicianTask, string> = Object.fromEntries(PHYSICIAN_TASKS.map((t) => [t.id, t.label])) as Record<PhysicianTask, string>;
export const TASK_SHORT: Record<PhysicianTask, string> = {
  diagnosis: "Diagnosis",
  management: "Management / NBSIM",
  prevention: "Prevention & Screening",
  ethics: "Ethics",
  safety: "Patient Safety / QI",
  ebm: "Biostats / EBM",
};

export const STEP2_DISCIPLINES: WeightedItem<Discipline>[] = [
  { id: "Medicine", label: "Medicine", range: [50, 60] },
  { id: "Surgery", label: "Surgery", range: [25, 30] },
  { id: "Pediatrics", label: "Pediatrics", range: [20, 25] },
  { id: "Obstetrics & Gynecology", label: "OB/GYN", range: [10, 20] },
  { id: "Psychiatry", label: "Psychiatry", range: [10, 15] },
];

export const STEP2_SYSTEM_WEIGHTS: { id: string; range: [number, number] }[] = [
  { id: "Cardiovascular", range: [8, 10] },
  { id: "Gastrointestinal", range: [7, 9] },
  { id: "Respiratory", range: [7, 9] },
  { id: "Musculoskeletal/Skin", range: [6, 10] },
  { id: "Behavioral Health", range: [6, 8] },
  { id: "Nervous System/Special Senses", range: [6, 8] },
  { id: "Blood/Lymphoreticular", range: [4, 6] },
  { id: "Endocrine", range: [4, 6] },
  { id: "Female Reproductive/Breast", range: [4, 6] },
  { id: "Multisystem", range: [4, 6] },
  { id: "Pregnancy/Childbirth/Puerperium", range: [4, 6] },
  { id: "Renal/Urinary/Male Reproductive", range: [4, 6] },
  { id: "Immune", range: [3, 5] },
];

const mid = (r: [number, number]) => (r[0] + r[1]) / 2;

export const TASK_MIX_PRESETS: Record<TaskMixPreset, { label: string; hint: string; weights: Partial<Record<PhysicianTask, number>> }> = {
  official: {
    label: "Official USMLE mix",
    hint: "Diagnosis 34–46%, Management 26–38%, Prevention 8–12%, Ethics 5–7%, Safety/QI 5–7%",
    weights: Object.fromEntries(PHYSICIAN_TASKS.filter((t) => t.id !== "ebm").map((t) => [t.id, mid(t.range)])),
  },
  nbsim: { label: "Heavy NBSIM / management", hint: "65% next best step, 30% diagnosis, 5% prevention", weights: { management: 65, diagnosis: 30, prevention: 5 } },
  diagnosis: { label: "Diagnosis & mimics only", hint: "Close-mimic differentials, best initial vs most accurate test", weights: { diagnosis: 100 } },
  screening: { label: "Screening + risk factors", hint: "USPSTF/ACIP thresholds and most-significant-risk-factor stems", weights: { prevention: 70, diagnosis: 30 } },
  qi_ethics: { label: "QI / Ethics drill", hint: "Half ethics, half patient safety & quality improvement", weights: { ethics: 50, safety: 50 } },
};

/** Largest-remainder apportionment of `n` slots across weights (deterministic order). */
export function apportion<T extends string>(n: number, weights: Partial<Record<T, number>>): T[] {
  const entries = (Object.entries(weights) as [T, number][]).filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  if (!total || n <= 0) return [];
  const exact = entries.map(([k, w]) => ({ k, q: (n * w) / total }));
  const base = exact.map((e) => ({ k: e.k, n: Math.floor(e.q), r: e.q - Math.floor(e.q) }));
  let left = n - base.reduce((s, b) => s + b.n, 0);
  [...base].sort((a, b) => b.r - a.r).forEach((b) => {
    if (left > 0) {
      b.n++;
      left--;
    }
  });
  return base.flatMap((b) => Array<T>(b.n).fill(b.k));
}

/** Clinical pivots offered by "Flip the clinical pivot" on Step 2 CK explanations. */
export const CLINICAL_PIVOTS = [
  "The patient is now hemodynamically unstable",
  "The patient is pregnant (about 28 weeks' gestation)",
  "First-line therapy has already failed",
  "The patient has advanced chronic kidney disease (eGFR < 30)",
  "The patient is a child (age-appropriate presentation)",
  "The patient is frail and older than 80",
  "The patient has a severe allergy to the first-line drug",
  "The patient lacks decision-making capacity",
] as const;
