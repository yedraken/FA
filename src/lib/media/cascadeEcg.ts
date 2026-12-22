// Pure TypeScript, zero-DOM port of the Cascade 3-D dipole 12-lead ECG & 32-rhythm engine,
// extended with clinically calibrated benign normal variants ("looks scary, actually fine"),
// technical traps (arm/chest lead swaps, tremor/movement artefact, signal dropout),
// acute OMI / STEMI equivalents, channelopathies, electrolyte/toxicology models,
// and pure-SVG standard pink-paper renderers (12-lead 3x4 + rhythm strip, and rhythm strips).

export type Vec3 = [number, number, number];

export type LeadName =
  | "I"
  | "II"
  | "III"
  | "aVR"
  | "aVL"
  | "aVF"
  | "V1"
  | "V2"
  | "V3"
  | "V4"
  | "V5"
  | "V6"
  | "V4R"
  | "V8";

export type CascadeCondId =
  | "normal"
  | "rbbb"
  | "lbbb"
  | "lafb"
  | "lpfb"
  | "bifasc"
  | "wpw"
  | "lvh"
  | "rvh"
  | "rvhcopd"
  | "rae"
  | "lae";

export type CascadeWallId =
  | "inferiorRCA"
  | "inferiorLCx"
  | "antProx"
  | "antWrap"
  | "lateral"
  | "highLat"
  | "posterior"
  | "leftMain";

export type CascadePatternId =
  | "pericarditis"
  | "earlyRepol"
  | "maleSTE"
  | "brugada"
  | "takotsubo"
  | "hyperK"
  | "hypoK"
  | "digoxin"
  | "wellens"
  | "deWinter"
  | "lbbbMI";

export type CascadeRhythmId =
  | "nsr"
  | "brady"
  | "tachy"
  | "sarr"
  | "pac"
  | "pvc"
  | "bigem"
  | "af"
  | "flutter2"
  | "flutter4"
  | "fluttervar"
  | "at"
  | "mat"
  | "jesc"
  | "jacc"
  | "avnrt"
  | "avrt"
  | "wpw"
  | "vesc"
  | "aivr"
  | "vt"
  | "tdp"
  | "vflutter"
  | "vf"
  | "asys"
  | "avb1"
  | "wenck"
  | "mobitz2"
  | "avb21"
  | "chb"
  | "chbw"
  | "paced";

export type CascadeEcgCategory =
  | "normal_variant"
  | "technical_trap"
  | "ischemia_omi"
  | "emergency_mimic"
  | "electrolyte_tox"
  | "conduction_chamber"
  | "rhythm";

export type CascadeEcgId =
  // Normal & benign normal variants ("doesn't look normal, actually fine")
  | "normal_sinus"
  | "early_repol"
  | "male_ste"
  | "sinus_arrhythmia"
  | "athlete_bradycardia"
  | "incomplete_rbbb"
  | "benign_pac"
  | "benign_pvc"
  | "septal_q"
  | "short_pr_normal"
  | "ta_wave_tachycardia"
  | "digoxin_effect"
  | "vagal_av_block"
  // Technical traps (repeat the ECG!)
  | "lead_swap_la_ra"
  | "lead_swap_v1_v3"
  | "right_sided_chest"
  | "tremor_artefact"
  | "movement_vt_artefact"
  | "signal_loss_pause"
  // Acute ischemia / OMI / STEMI equivalents
  | "anterior_prox"
  | "anterior_wrap"
  | "inferior_rca"
  | "inferior_lcx"
  | "lateral_stemi"
  | "high_lateral_stemi"
  | "posterior_stemi"
  | "left_main"
  | "hyperacute_t"
  | "de_winter"
  | "wellens_a"
  | "wellens_b"
  | "lbbb_sgarbossa"
  | "lateral_ischemia"
  | "old_inferior_mi"
  // Emergency mimics, channelopathies, pericardial & PE
  | "pericarditis"
  | "brugada_1"
  | "brugada_2"
  | "takotsubo"
  | "hypothermia_osborn"
  | "pe_rv_strain"
  | "tamponade_alternans"
  // Electrolytes & toxicology
  | "hyperkalemia"
  | "hyperkalemia_severe"
  | "hypokalemia"
  | "hypocalcemia_long_qt"
  | "hypercalcemia_short_qt"
  | "drug_long_qt"
  | "tca_toxicity"
  // Conduction & chamber enlargement
  | "lvh_strain"
  | "rvh"
  | "rvh_copd"
  | "rae"
  | "lae"
  | "rbbb"
  | "lbbb"
  | "lafb"
  | "lpfb"
  | "bifascicular"
  | "wpw"
  // Arrhythmias & AV blocks
  | "sinus_tachy"
  | "sinus_brady"
  | "afib"
  | "afib_rvr"
  | "afib_slow_hyperk"
  | "preexcited_afib"
  | "aflutter_2_1"
  | "aflutter_4_1"
  | "aflutter_var"
  | "svt_avnrt"
  | "svt_avrt"
  | "atach"
  | "mat"
  | "bigeminy"
  | "vtach"
  | "torsades"
  | "vfib"
  | "asystole"
  | "av_block_1"
  | "mobitz_1"
  | "mobitz_2"
  | "av_block_2_1"
  | "complete_heart_block"
  | "paced_vvi"
  | "junctional_escape"
  | "aivr";

export interface DipoleComponent {
  k?: string;
  v: Vec3;
  t: number;
  s: number;
}

export interface LeadRemap {
  lead?: LeadName;
  inv?: boolean;
  vec?: Vec3;
}

export interface CascadeEcgModel {
  hr: number;
  rr: number;
  pr: number;
  qrsd: number;
  p: DipoleComponent[];
  qrs: DipoleComponent[];
  st: Vec3;
  stShape: "flat" | "convex" | "concave" | "sag" | "upslope" | "coved";
  t: DipoleComponent;
  t2?: DipoleComponent;
  u: number;
  j: DipoleComponent | null;
  prDep: number;
  ta?: Vec3;
  scale?: number;
  /** True when the underlying rhythm is AF (suppresses P waves, irregular R-R, fibrillatory baseline). */
  af?: boolean;
  /** Optional rhythm template for irregular / blocked / ectopic 12-lead & strip rendering. */
  rhythmId?: CascadeRhythmId;
  /** Optional custom rhythm event sequence (for vagal block, signal loss, tamponade alternans, etc.). */
  customRhythm?: RhythmTrack;
  /** Optional lead remap for arm swap / chest swap / dextrocardia / right-sided chest leads. */
  leadMap?: Partial<Record<LeadName, LeadRemap>>;
  /** Optional artefact overlay for teaching technical traps. */
  artefact?: "tremor" | "movement_vt" | "wander";
  /** Optional beat amplitude alternation (e.g. electrical alternans in tamponade). */
  alternans?: number;
}

export interface RhythmAtrialEvent {
  t: number;
  k: "p" | "pe" | "f";
  blocked?: boolean;
}

export interface RhythmVentricularEvent {
  t: number;
  k: "n" | "pvc" | "pvcq" | "vt" | "tdp" | "delta" | "paced" | "lbbb" | "esc";
  a?: number | null;
  pr?: number;
  rp?: number | null;
  st?: number;
  stShape?: "flat" | "sag";
  amp?: number;
  tamp?: number;
  u?: number;
  ta?: number;
  w?: number;
}

export interface RhythmTrack {
  A: RhythmAtrialEvent[];
  V: RhythmVentricularEvent[];
  base: null | "af" | "flutter" | "vfl" | "vf" | "asys";
  info: { rate?: number; reg?: boolean; broad?: boolean; p?: string };
  wander?: number;
  spikes?: number[];
  blank?: [number, number][];
  gain?: number;
}

export interface LeadMeasurement {
  r: number;
  s: number;
  st: number;
  t: number;
  p: number;
  net: number;
}

export interface CascadeEcgCatalogEntry {
  id: CascadeEcgId;
  label: string;
  shortLabel: string;
  category: CascadeEcgCategory;
  /** True if clinically benign normal variant or technical trap (not an acute cardiac emergency). */
  benign: boolean;
  /** Recommended default display mode. */
  defaultLayout: "12_lead" | "rhythm_strip";
  /** Clinical action tier for the "Benign Variant or Emergency?" drill. */
  triageTier: "benign_variant" | "technical_trap" | "emergency" | "chronic_or_non_emergent";
  /** What emergency this benign variant / trap commonly impersonates. */
  mimics?: string;
  /** Concise clinical summary for debriefs and tooltips. */
  teachingSummary: string;
  /** Bullet-style diagnostic clues to verify on the tracing. */
  keyClues: string[];
  /** Default heart rate when none is supplied. */
  defaultHr: number;
}

// ---------------------------------------------------------------------------------------------
// 1. 3-D Lead Vectors & Pure Math Dipole Engine (ported from Cascade js/ecg-engine.js)

const D = Math.PI / 180;
const limb = (deg: number): Vec3 => [Math.cos(deg * D), Math.sin(deg * D), 0];
const chest = (azDeg: number, elDeg: number): Vec3 => [
  Math.cos(azDeg * D) * Math.cos(elDeg * D) * 1.4,
  Math.sin(elDeg * D) * 1.4,
  Math.sin(azDeg * D) * Math.cos(elDeg * D) * 1.4,
];

export const LEADS: Record<LeadName, Vec3> = {
  I: limb(0),
  II: limb(60),
  III: limb(120),
  aVR: limb(-150),
  aVL: limb(-30),
  aVF: limb(90),
  V1: chest(115, -4),
  V2: chest(90, -2),
  V3: chest(68, 3),
  V4: chest(48, 8),
  V5: chest(25, 8),
  V6: chest(4, 6),
  V4R: chest(138, 6),
  V8: chest(-112, 4),
};

export const LIMB_LEADS: LeadName[] = ["I", "II", "III", "aVR", "aVL", "aVF"];
export const CHEST_LEADS: LeadName[] = ["V1", "V2", "V3", "V4", "V5", "V6"];

export const LEAD_ANGLES: Record<"I" | "II" | "III" | "aVR" | "aVL" | "aVF", number> = {
  I: 0,
  II: 60,
  III: 120,
  aVR: -150,
  aVL: -30,
  aVF: 90,
};

export const LEAD_FACES: Record<LeadName, string> = {
  I: "High lateral wall (0°)",
  II: "Inferior wall (+60°; aligns with P wave)",
  III: "Inferior wall (+120°; right-inferior)",
  aVR: "Right upper cavity (−150°; reciprocal mirror)",
  aVL: "High lateral wall (−30°; D1 / OM territory)",
  aVF: "Inferior wall (+90°)",
  V1: "Right ventricle & septum (4th ICS right)",
  V2: "Anterior septum (4th ICS left)",
  V3: "Anterior wall",
  V4: "Anterior wall & apex (5th ICS MCL)",
  V5: "Low lateral wall",
  V6: "Lateral wall (mid-axillary)",
  V4R: "Right ventricular free wall (right 5th ICS MCL)",
  V8: "Posterior wall (left subscapular)",
};

export const ARM_SWAP_MAP: Partial<Record<LeadName, LeadRemap>> = {
  I: { lead: "I", inv: true },
  II: { lead: "III" },
  III: { lead: "II" },
  aVR: { lead: "aVL" },
  aVL: { lead: "aVR" },
  aVF: { lead: "aVF" },
};

export const V1_V3_SWAP_MAP: Partial<Record<LeadName, LeadRemap>> = {
  V1: { lead: "V3" },
  V3: { lead: "V1" },
};

export function mirrorChestMap(): Partial<Record<LeadName, LeadRemap>> {
  const o: Partial<Record<LeadName, LeadRemap>> = {};
  for (const l of CHEST_LEADS) {
    const v = LEADS[l];
    o[l] = { vec: [-v[0], v[1], v[2]] };
  }
  return o;
}

export function dextrocardiaMap(): Partial<Record<LeadName, LeadRemap>> {
  const o: Partial<Record<LeadName, LeadRemap>> = {};
  for (const l of [...LIMB_LEADS, ...CHEST_LEADS]) {
    const v = LEADS[l];
    o[l] = { vec: [-v[0], v[1], v[2]] };
  }
  return o;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function gauss(t: number, mu: number, s: number): number {
  const d = (t - mu) / s;
  return Math.exp(-0.5 * d * d);
}

function cloneModel(m: CascadeEcgModel): CascadeEcgModel {
  return {
    ...m,
    p: m.p.map((c) => ({ ...c, v: [...c.v] as Vec3 })),
    qrs: m.qrs.map((c) => ({ ...c, v: [...c.v] as Vec3 })),
    st: [...m.st] as Vec3,
    t: { ...m.t, v: [...m.t.v] as Vec3 },
    ...(m.t2 ? { t2: { ...m.t2, v: [...m.t2.v] as Vec3 } } : {}),
    j: m.j ? { ...m.j, v: [...m.j.v] as Vec3 } : null,
    ...(m.ta ? { ta: [...m.ta] as Vec3 } : {}),
    ...(m.leadMap ? { leadMap: { ...m.leadMap } } : {}),
  };
}

function findComp(m: CascadeEcgModel, k: string): DipoleComponent {
  return m.qrs.find((c) => c.k === k) ?? m.qrs[0];
}

/** Normal resting cardiac 3-D dipole model (QRS onset at t = 0 ms). */
export function normalModel(hr = 72): CascadeEcgModel {
  const safeHr = Number.isFinite(hr) ? Math.max(25, Math.min(260, hr)) : 72;
  const rr = 60000 / safeHr;
  return {
    hr: safeHr,
    rr,
    pr: 160,
    qrsd: 85,
    p: [
      { v: [0.06, 0.1, 0.05], t: -130, s: 18 },
      { v: [0.07, 0.06, -0.05], t: -98, s: 19 },
    ],
    qrs: [
      { k: "sep", v: [-0.14, -0.1, 0.24], t: 10, s: 7 },
      { k: "ant", v: [0.32, 0.34, 0.4], t: 28, s: 9 },
      { k: "lv", v: [0.95, 0.72, -0.72], t: 44, s: 11 },
      { k: "bas", v: [-0.22, -0.26, -0.14], t: 66, s: 9 },
    ],
    st: [0, 0, 0],
    stShape: "flat",
    t: { v: [0.24, 0.22, 0.14], t: Math.min(340, 145 + 0.17 * rr), s: 44 },
    u: 0,
    j: null,
    prDep: 0,
  };
}

/**
 * Net electrical vector of one beat (mV) at time t (ms from QRS onset): x = patient's left, y = down, z = front.
 * Every lead is this same vector seen from a different direction, so the trace and the heart view share it.
 */
export function beatDipole(m: CascadeEcgModel, t: number): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  const add = (v: Vec3, k: number) => {
    x += v[0] * k;
    y += v[1] * k;
    z += v[2] * k;
  };
  const prShift = 160 - m.pr;

  if (!m.af) for (const c of m.p) add(c.v, gauss(t, c.t + prShift, c.s));
  if (m.prDep && t > -m.pr + 55 && t < -2) add([0.55, 0.75, 0.3], m.prDep);
  if (m.ta && t > -m.pr + 60 && t < 180) add(m.ta, gauss(t, -15, 78));
  for (const c of m.qrs) add(c.v, gauss(t, c.t, c.s));
  if (m.j) add(m.j.v, gauss(t, m.j.t, m.j.s));

  const j0 = m.qrsd - 6;
  const t0 = m.t.t;
  if ((m.st[0] || m.st[1] || m.st[2]) && t > j0 - 15 && t < t0 + 95) {
    const u = Math.max(0, Math.min(1, (t - j0) / Math.max(40, t0 - j0)));
    const env = (1 / (1 + Math.exp(-(t - j0) / 7))) * (1 / (1 + Math.exp((t - t0 - 18) / 26)));
    let shape = 1;
    if (m.stShape === "convex") shape = 1 + 0.45 * Math.sin(Math.PI * u);
    else if (m.stShape === "concave") shape = 0.5 + 0.55 * u * u;
    else if (m.stShape === "sag") shape = 0.25 + 0.9 * Math.pow(u, 1.4);
    else if (m.stShape === "upslope") shape = 1.15 - 0.9 * u;
    else if (m.stShape === "coved") shape = Math.max(0, 1.35 - 1.25 * u);
    add(m.st, env * shape);
  }

  add(m.t.v, gauss(t, m.t.t, m.t.s * (t < m.t.t ? 1.22 : 0.78)));
  if (m.t2) add(m.t2.v, gauss(t, m.t2.t, m.t2.s));
  if (m.u) add([0.35, 0.3, 0.55], m.u * gauss(t, m.t.t + m.t.s * 2.1 + 45, 38));
  return [x, y, z];
}

/** Evaluates a single cardiac beat dipole projected onto lead vector L at time t (ms from QRS onset). */
export function beatPotential(m: CascadeEcgModel, L: Vec3, t: number): number {
  return dot(beatDipole(m, t), L);
}

const COND_MODS: Record<CascadeCondId, (m: CascadeEcgModel) => void> = {
  normal: () => {},
  rbbb: (m) => {
    m.qrsd = 142;
    m.qrs.push({ k: "rvlate", v: [-0.42, 0.04, 0.62], t: 102, s: 20 });
    m.t.v = [0.22, 0.24, -0.22];
    m.t.t += 35;
  },
  lbbb: (m) => {
    m.qrsd = 152;
    m.qrs = [
      { k: "sep", v: [0.35, 0.14, -0.32], t: 18, s: 12 },
      { k: "lv1", v: [0.68, 0.14, -0.82], t: 54, s: 19 },
      { k: "lv2", v: [0.76, 0.08, -0.78], t: 98, s: 22 },
    ];
    m.st = [-0.14, -0.02, 0.18];
    m.stShape = "concave";
    m.t.v = [-0.34, -0.06, 0.42];
    m.t.t += 48;
  },
  lafb: (m) => {
    m.qrsd = 104;
    // Starts down and to the right (small q in I and aVL, small r inferiorly), then swings far up and to the left.
    findComp(m, "sep").v = [-0.14, 0.34, 0.12];
    findComp(m, "lv").v = [0.85, -1.4, -0.55];
    findComp(m, "bas").v = [0.28, -0.34, -0.14];
  },
  lpfb: (m) => {
    m.qrsd = 104;
    findComp(m, "sep").v = [0.18, -0.24, 0.08];
    findComp(m, "lv").v = [-0.48, 1.12, -0.45];
  },
  bifasc: (m) => {
    COND_MODS.rbbb(m);
    COND_MODS.lafb(m);
    m.qrsd = 146;
  },
  wpw: (m) => {
    m.pr = 104;
    m.qrsd = 134;
    // The QRS starts with the delta wave; the normal route arrives about 40 ms later. Pre-excitation also replaces the
    // left-to-right septal start, so the delta wave slurs straight into the R wave.
    findComp(m, "sep").v = [0.34, 0.26, 0.06];
    findComp(m, "sep").s = 12;
    m.qrs.forEach((c) => (c.t += 40));
    m.qrs.unshift({ k: "delta", v: [0.25, 0.19, 0.12], t: 30, s: 14 });
    m.t.t += 40;
    m.t.v = [-0.06, 0.04, -0.1];
  },
  lvh: (m) => {
    m.qrsd = 98;
    findComp(m, "lv").v = [1.55, 0.65, -1.35];
    findComp(m, "ant").v = [0.36, 0.32, 0.22];
    m.st = [-0.16, -0.06, 0.15];
    m.stShape = "concave";
    m.t.v = [-0.34, -0.12, 0.32];
    m.p[1].v = [0.08, 0.08, -0.11];
    m.p[1].s = 23;
  },
  rvh: (m) => {
    m.qrsd = 92;
    findComp(m, "lv").v = [-0.52, 0.88, 0.85];
    findComp(m, "ant").v = [-0.2, 0.38, 0.72];
    m.st = [0.06, -0.04, -0.12];
    m.t.v = [0.18, 0.12, -0.3];
    m.p[0].v = [0.08, 0.22, 0.12];
  },
  rvhcopd: (m) => {
    m.qrsd = 90;
    findComp(m, "lv").v = [-0.34, 0.68, -0.42];
    findComp(m, "ant").v = [-0.05, 0.24, -0.1];
    m.p[0].v = [0.06, 0.26, 0.1];
    m.scale = 0.68;
  },
  rae: (m) => {
    m.p[0].v = [0.08, 0.28, 0.14];
    m.p[0].s = 16;
  },
  lae: (m) => {
    m.p[1].v = [0.1, 0.08, -0.13];
    m.p[1].t = -76;
    m.p[1].s = 25;
  },
};

export const WALL_VECTORS: Record<CascadeWallId, Vec3> = {
  inferiorRCA: [-0.25, 0.96, 0.08],
  inferiorLCx: [0.32, 0.86, -0.38],
  antProx: [0.22, -0.18, 0.95],
  antWrap: [0.3, 0.46, 0.82],
  lateral: [0.78, -0.12, 0.45],
  highLat: [0.74, -0.66, 0.1],
  posterior: [-0.14, 0.15, -0.96],
  leftMain: [-0.62, -0.58, -0.5],
};

function applyStemi(m: CascadeEcgModel, wall: CascadeWallId, stage: number): void {
  const w = WALL_VECTORS[wall];
  if (!w || stage <= 0) return;
  const g = Math.sqrt(dot(w, w)) || 1;
  const u: Vec3 = [w[0] / g, w[1] / g, w[2] / g];
  if (wall === "leftMain") {
    m.st = [0.2 * u[0], 0.2 * u[1], 0.2 * u[2]];
    m.stShape = "flat";
    m.t.v = [m.t.v[0] + 0.14 * u[0], m.t.v[1] + 0.14 * u[1], m.t.v[2] + 0.14 * u[2]];
    return;
  }
  if (stage === 1) {
    m.t.v = [m.t.v[0] + 0.46 * u[0], m.t.v[1] + 0.46 * u[1], m.t.v[2] + 0.46 * u[2]];
    m.t.s = 54;
    m.st = [0.06 * u[0], 0.06 * u[1], 0.06 * u[2]];
    m.stShape = "convex";
  } else if (stage === 2) {
    m.st = [0.34 * u[0], 0.34 * u[1], 0.34 * u[2]];
    m.stShape = "convex";
    m.t.v = [m.t.v[0] + 0.3 * u[0], m.t.v[1] + 0.3 * u[1], m.t.v[2] + 0.3 * u[2]];
  } else if (stage === 3) {
    m.st = [0.22 * u[0], 0.22 * u[1], 0.22 * u[2]];
    m.stShape = "convex";
    m.qrs.unshift({ k: "q", v: [-0.46 * u[0], -0.46 * u[1], -0.46 * u[2]], t: 14, s: 12 });
    findComp(m, "ant").v = [
      findComp(m, "ant").v[0] - 0.28 * u[0],
      findComp(m, "ant").v[1] - 0.28 * u[1],
      findComp(m, "ant").v[2] - 0.28 * u[2],
    ];
    m.t.v = [m.t.v[0] - 0.2 * u[0], m.t.v[1] - 0.2 * u[1], m.t.v[2] - 0.2 * u[2]];
  } else if (stage === 4) {
    m.st = [0.05 * u[0], 0.05 * u[1], 0.05 * u[2]];
    m.qrs.unshift({ k: "q", v: [-0.52 * u[0], -0.52 * u[1], -0.52 * u[2]], t: 14, s: 14 });
    m.t.v = [m.t.v[0] - 0.52 * u[0], m.t.v[1] - 0.52 * u[1], m.t.v[2] - 0.52 * u[2]];
    m.t.t += 22;
  } else if (stage >= 5) {
    m.qrs.unshift({ k: "q", v: [-0.5 * u[0], -0.5 * u[1], -0.5 * u[2]], t: 14, s: 15 });
    findComp(m, "ant").v = [
      findComp(m, "ant").v[0] - 0.3 * u[0],
      findComp(m, "ant").v[1] - 0.3 * u[1],
      findComp(m, "ant").v[2] - 0.3 * u[2],
    ];
  }
}

const PATTERN_MODS: Record<CascadePatternId, (m: CascadeEcgModel) => void> = {
  pericarditis: (m) => {
    m.st = [0.16, 0.19, 0.14];
    m.stShape = "concave";
    m.prDep = -0.075;
    m.t.v = [0.3, 0.28, 0.22];
  },
  earlyRepol: (m) => {
    m.st = [0.11, 0.11, 0.14];
    m.stShape = "concave";
    m.j = { v: [0.18, 0.14, 0.2], t: m.qrsd - 6, s: 8 };
    m.t.v = [0.36, 0.32, 0.34];
  },
  maleSTE: (m) => {
    m.st = [0.02, 0.01, 0.18];
    m.stShape = "concave";
    m.t.v = [0.24, 0.22, 0.34];
  },
  brugada: (m) => {
    m.qrsd = 112;
    m.qrs.push({ k: "rp", v: [-0.26, 0, 0.44], t: 74, s: 12 });
    m.st = [-0.14, 0, 0.26];
    m.stShape = "coved";
    m.t.v = [0.22, 0.2, -0.34];
  },
  takotsubo: (m) => {
    m.t.v = [-0.46, -0.4, -0.54];
    m.t.t += 60;
    m.t.s = 56;
  },
  hyperK: (m) => {
    m.p.forEach((c) => {
      c.v = c.v.map((x) => x * 0.3) as Vec3;
    });
    m.qrsd = 128;
    m.qrs.forEach((c) => {
      c.s *= 1.5;
      c.t *= 1.35;
    });
    m.t.v = [0.5, 0.46, 0.56];
    m.t.s = 22;
    m.t.t -= 25;
  },
  hypoK: (m) => {
    m.st = [-0.07, -0.08, -0.05];
    m.t.v = m.t.v.map((x) => x * 0.32) as Vec3;
    m.u = 0.26;
  },
  digoxin: (m) => {
    m.st = [-0.16, -0.16, -0.08];
    m.stShape = "sag";
    m.t.v = m.t.v.map((x) => x * 0.45) as Vec3;
    m.t.t -= 32;
  },
  wellens: (m) => {
    m.t.v = [0.04, 0.08, -0.52];
    m.t.s = 46;
  },
  deWinter: (m) => {
    m.st = [-0.08, -0.04, -0.22];
    m.stShape = "upslope";
    m.t.v = [0.36, 0.22, 0.68];
    m.t.s = 40;
    m.t.t -= 28;
  },
  lbbbMI: (m) => {
    COND_MODS.lbbb(m);
    m.st = [0.22, 0.1, 0.26];
    m.stShape = "convex";
  },
};

export function buildModel(spec: {
  hr?: number;
  cond?: (CascadeCondId | CascadePatternId)[];
  wall?: CascadeWallId;
  stage?: number;
}): CascadeEcgModel {
  const m = normalModel(spec.hr ?? 72);
  for (const c of spec.cond ?? []) {
    if (c in COND_MODS) COND_MODS[c as CascadeCondId](m);
    if (c in PATTERN_MODS) PATTERN_MODS[c as CascadePatternId](m);
  }
  if (spec.wall && (spec.stage ?? 0) > 0) {
    applyStemi(m, spec.wall, spec.stage!);
  }
  return m;
}

export function sampleBeat(m: CascadeEcgModel, leadName: LeadName, dt = 4): [number, number][] {
  const L = LEADS[leadName];
  const out: [number, number][] = [];
  const s = m.scale ?? 1;
  for (let t = -200; t <= m.rr - 200; t += dt) {
    out.push([t, beatPotential(m, L, t) * s]);
  }
  return out;
}

export function qrsNet(m: CascadeEcgModel, leadName: LeadName): number {
  const L = LEADS[leadName];
  let hi = 0;
  let lo = 0;
  for (let t = -25; t <= m.qrsd + 20; t += 2) {
    const v = beatPotential(m, L, t);
    if (v > hi) hi = v;
    if (v < lo) lo = v;
  }
  return hi + lo;
}

export function frontalAxis(m: CascadeEcgModel): number {
  const x = qrsNet(m, "I");
  const y = (2 * qrsNet(m, "aVF")) / Math.sqrt(3);
  return Math.round((Math.atan2(y, x) * 180) / Math.PI);
}

/** Measures R, S, ST (at J+50 ms), T, P and net QRS amplitude (in mV) for a lead. */
export function measureLead(m: CascadeEcgModel, leadName: LeadName): LeadMeasurement {
  const remap = m.leadMap?.[leadName];
  const srcLead = remap?.lead ?? leadName;
  const inv = remap?.inv ? -1 : 1;
  const L = remap?.vec ?? LEADS[srcLead];
  const scale = (m.scale ?? 1) * inv;
  const evalAt = (t: number) => beatPotential(m, L, t) * scale;

  let r = 0;
  let s = 0;
  for (let t = -25; t <= m.qrsd + 15; t += 2) {
    const v = evalAt(t);
    if (v > r) r = v;
    if (v < s) s = v;
  }
  const st = evalAt(m.qrsd + 50);
  let tpk = 0;
  for (let t = m.t.t - 80; t <= m.t.t + 80; t += 4) {
    const v = evalAt(t);
    if (Math.abs(v) > Math.abs(tpk)) tpk = v;
  }
  let p = 0;
  if (!m.af) {
    for (let t = -m.pr - 40; t <= -m.pr + 100; t += 4) {
      const v = evalAt(t);
      if (Math.abs(v) > Math.abs(p)) p = v;
    }
  }
  return { r, s, st, t: tpk, p, net: r + s };
}

// ---------------------------------------------------------------------------------------------
// 2. 32-Rhythm Event & Strip Engine (ported from Cascade js/ecg-engine.js)

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRhythm(name: CascadeRhythmId, durMs = 10000, seed = 1, hrOverride?: number): RhythmTrack {
  const rng = mulberry32(seed);
  const A: RhythmAtrialEvent[] = [];
  const V: RhythmVentricularEvent[] = [];
  let base: RhythmTrack["base"] = null;
  let info: RhythmTrack["info"] = { rate: 75, reg: true, broad: false, p: "before every QRS" };

  const rrFrom = (fallbackHr: number) => 60000 / (hrOverride && hrOverride > 20 ? hrOverride : fallbackHr);

  const regular = (rr: number, pr: number, kind: RhythmVentricularEvent["k"] = "n", pKind: RhythmAtrialEvent["k"] = "p") => {
    for (let t = 250; t < durMs; t += rr) {
      if (pKind) A.push({ t, k: pKind });
      V.push({ t: t + pr, k: kind, a: A.length - 1, pr });
    }
  };

  if (name === "nsr") {
    const rr = rrFrom(75);
    regular(rr, 160);
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "normal before every QRS" };
  } else if (name === "brady") {
    const rr = rrFrom(46);
    regular(rr, 175);
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "normal" };
  } else if (name === "tachy") {
    const rr = rrFrom(128);
    regular(rr, 140);
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "normal" };
  } else if (name === "sarr") {
    let t = 250;
    let i = 0;
    const baseRr = rrFrom(70);
    while (t < durMs) {
      const rr = baseRr + 170 * Math.sin(i * 0.9);
      A.push({ t, k: "p" });
      V.push({ t: t + 160, k: "n", a: A.length - 1, pr: 160 });
      t += rr;
      i++;
    }
    info = { rate: Math.round(60000 / baseRr), reg: false, broad: false, p: "normal; R–R varies with breathing" };
  } else if (name === "pac") {
    const rr = rrFrom(75);
    let t = 250;
    let i = 0;
    while (t < durMs) {
      const early = i === 3 || i === 8;
      A.push({ t, k: early ? "pe" : "p" });
      V.push({ t: t + (early ? 175 : 160), k: "n", a: A.length - 1, pr: 160 });
      t += early ? rr * 1.15 : i === 2 || i === 7 ? rr * 0.6 : rr;
      i++;
    }
    info = { rate: Math.round(60000 / rr), reg: false, broad: false, p: "early, different shape" };
  } else if (name === "pvc") {
    const rr = rrFrom(75);
    regular(rr, 160);
    for (const k of [3, 8]) {
      if (V[k]) {
        V[k] = { t: V[k].t - rr * 0.34, k: "pvc", a: null };
        if (A[k]) A[k].blocked = true;
      }
    }
    info = { rate: Math.round(60000 / rr), reg: false, broad: true, p: "absent before ectopic" };
  } else if (name === "bigem") {
    const rr = rrFrom(75);
    let t = 250;
    let i = 0;
    while (t < durMs) {
      if (i % 2 === 0) {
        A.push({ t, k: "p" });
        V.push({ t: t + 160, k: "n", a: A.length - 1, pr: 160 });
        t += rr * 0.68;
      } else {
        V.push({ t, k: "pvc", a: null });
        t += rr * 1.32;
      }
      i++;
    }
    info = { rate: Math.round(60000 / rr), reg: false, broad: true, p: "normal on alternate beats" };
  } else if (name === "af") {
    base = "af";
    const meanRr = rrFrom(110);
    let t = 240;
    while (t < durMs) {
      V.push({ t, k: "n", a: null });
      t += Math.max(300, meanRr * (0.62 + rng() * 0.85));
    }
    info = { rate: Math.round(60000 / meanRr), reg: false, broad: false, p: "none — fibrillatory baseline" };
  } else if (name === "flutter2" || name === "flutter4" || name === "fluttervar") {
    base = "flutter";
    for (let t = 60; t < durMs; t += 200) A.push({ t, k: "f" });
    const ratios = name === "flutter2" ? [2] : name === "flutter4" ? [4] : [2, 3, 2, 4, 2];
    let i = 0;
    let r = 0;
    while (i < A.length) {
      V.push({ t: A[i].t + 160, k: "n", a: i, pr: 160 });
      i += ratios[r++ % ratios.length];
    }
    info = {
      rate: name === "flutter2" ? 150 : name === "flutter4" ? 75 : 115,
      reg: name !== "fluttervar",
      broad: false,
      p: "300/min sawtooth flutter waves",
    };
  } else if (name === "at") {
    const rr = rrFrom(160);
    regular(rr, 150, "n", "pe");
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "ectopic P before each QRS" };
  } else if (name === "mat") {
    let t = 200;
    let i = 0;
    while (t < durMs) {
      const pr = [120, 175, 210][i % 3];
      A.push({ t, k: i % 3 ? "pe" : "p" });
      V.push({ t: t + pr, k: "n", a: A.length - 1, pr });
      t += 400 + rng() * 210;
      i++;
    }
    info = { rate: 120, reg: false, broad: false, p: "≥3 P morphologies, irregular" };
  } else if (name === "jesc" || name === "jacc") {
    const rr = name === "jesc" ? rrFrom(46) : rrFrom(78);
    for (let t = 300; t < durMs; t += rr) V.push({ t, k: "n", a: null });
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "absent or inverted" };
  } else if (name === "avnrt") {
    const rr = rrFrom(180);
    for (let t = 180; t < durMs; t += rr) V.push({ t, k: "n", a: null, rp: 35 });
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "buried / pseudo-r' in V1" };
  } else if (name === "avrt") {
    const rr = rrFrom(175);
    for (let t = 180; t < durMs; t += rr) V.push({ t, k: "n", a: null, rp: 110 });
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "retrograde P after QRS" };
  } else if (name === "wpw") {
    const rr = rrFrom(78);
    regular(rr, 105, "delta");
    info = { rate: Math.round(60000 / rr), reg: true, broad: true, p: "short PR + delta wave" };
  } else if (name === "vesc" || name === "aivr") {
    const rr = name === "vesc" ? rrFrom(34) : rrFrom(72);
    for (let t = 350; t < durMs; t += rr) V.push({ t, k: "pvc", a: null });
    info = { rate: Math.round(60000 / rr), reg: true, broad: true, p: "none / dissociated" };
  } else if (name === "vt") {
    const rr = rrFrom(175);
    for (let t = 140; t < durMs; t += rr) V.push({ t, k: "vt", a: null });
    for (let t = 220; t < durMs; t += 730) A.push({ t, k: "p", blocked: true });
    info = { rate: Math.round(60000 / rr), reg: true, broad: true, p: "AV dissociation" };
  } else if (name === "tdp") {
    for (let t = 120; t < durMs; t += 265) V.push({ t, k: "tdp", a: null });
    info = { rate: 225, reg: false, broad: true, p: "none — twisting axis" };
  } else if (name === "vflutter") {
    base = "vfl";
    info = { rate: 260, reg: true, broad: true, p: "none" };
  } else if (name === "vf") {
    base = "vf";
    info = { rate: 0, reg: false, broad: true, p: "chaotic ventricular fibrillation" };
  } else if (name === "asys") {
    base = "asys";
    info = { rate: 0, reg: true, broad: false, p: "none" };
  } else if (name === "avb1") {
    const rr = rrFrom(70);
    regular(rr, 280);
    info = { rate: Math.round(60000 / rr), reg: true, broad: false, p: "PR constant at 280 ms" };
  } else if (name === "wenck") {
    const prs = [180, 260, 340];
    let i = 0;
    for (let t = 200; t < durMs; t += 780) {
      const ph = i % 4;
      A.push({ t, k: "p", blocked: ph === 3 });
      if (ph < 3) V.push({ t: t + prs[ph], k: "n", a: A.length - 1, pr: prs[ph] });
      i++;
    }
    info = { rate: 58, reg: false, broad: false, p: "PR lengthens until a beat drops" };
  } else if (name === "mobitz2") {
    let i = 0;
    for (let t = 200; t < durMs; t += 760) {
      const drop = i % 4 === 3;
      A.push({ t, k: "p", blocked: drop });
      if (!drop) V.push({ t: t + 180, k: "lbbb", a: A.length - 1, pr: 180 });
      i++;
    }
    info = { rate: 58, reg: false, broad: true, p: "constant PR, sudden dropped QRS" };
  } else if (name === "avb21") {
    let i = 0;
    for (let t = 200; t < durMs; t += 720) {
      const drop = i % 2 === 1;
      A.push({ t, k: "p", blocked: drop });
      if (!drop) V.push({ t: t + 180, k: "n", a: A.length - 1, pr: 180 });
      i++;
    }
    info = { rate: 42, reg: true, broad: false, p: "2 P waves per QRS" };
  } else if (name === "chb" || name === "chbw") {
    for (let t = 180; t < durMs; t += 730) A.push({ t, k: "p", blocked: true });
    const vr = name === "chb" ? rrFrom(40) : rrFrom(32);
    for (let t = 350; t < durMs; t += vr) V.push({ t, k: name === "chb" ? "n" : "pvc", a: null });
    info = { rate: Math.round(60000 / vr), reg: true, broad: name === "chbw", p: "complete AV dissociation" };
  } else if (name === "paced") {
    const rr = rrFrom(70);
    for (let t = 250; t < durMs; t += rr) V.push({ t, k: "paced", a: null });
    info = { rate: Math.round(60000 / rr), reg: true, broad: true, p: "pacing spike before each wide QRS" };
  }
  return { A, V, base, info };
}

/** Evaluates a rhythm strip voltage (in mV) at time t (ms) for Lead II or V1. */
export function stripSignal(rh: RhythmTrack, lead: "II" | "V1", t: number): number {
  const sgn = lead === "V1" ? -1 : 1;
  let v = 0;

  if (rh.blank) {
    for (const [b0, b1] of rh.blank) {
      if (t >= b0 && t <= b1) return 0;
    }
  }
  if (rh.wander) {
    v += rh.wander * (Math.sin(t / 1350) + 0.55 * Math.sin(t / 710 + 1.4));
  }
  if (rh.base === "asys") return 0.01 * Math.sin(t / 500) + v;
  if (rh.base === "vf") {
    return (
      0.55 * Math.sin(t / 34) * Math.cos(t / 190) +
      0.32 * Math.sin(t / 21 + 1.1) +
      0.18 * Math.sin(t / 53)
    );
  }
  if (rh.base === "vfl") return 0.95 * Math.sin(t / 36);
  if (rh.base === "af") {
    v +=
      (lead === "V1" ? 0.095 : 0.05) *
      (Math.sin(t / 22) + 0.7 * Math.sin(t / 15 + 1.7) + 0.4 * Math.sin(t / 33 + 0.5));
  }
  if (rh.base === "flutter") {
    const ph = ((t % 200) + 200) % 200 / 200;
    v += lead === "II" ? -0.18 * (1 - ph) + 0.09 * Math.sin(6.28 * ph) : 0.14 * gauss(ph, 0.3, 0.12) - 0.05;
  }

  for (let i = 0; i < rh.A.length; i++) {
    const a = rh.A[i];
    const dt = t - a.t;
    if (dt < -60 || dt > 120 || a.k === "f") continue;
    if (lead === "V1") {
      v += (a.k === "pe" ? -0.08 : 0.07) * gauss(dt, 20, 14) - 0.06 * gauss(dt, 52, 16);
    } else {
      v += (a.k === "pe" ? -0.13 : 0.16) * gauss(dt, 35, 22);
    }
  }

  for (let i = 0; i < rh.V.length; i++) {
    const q = rh.V[i];
    const dt = t - q.t;
    if (dt < -65 || dt > 520) continue;
    let bv = 0;
    if (q.k === "n" || q.k === "delta") {
      if (q.k === "delta") bv += 0.34 * sgn * gauss(dt, -16, 17);
      const amp = q.amp ?? 1;
      bv += amp * sgn * (-0.11 * gauss(dt, 10, 6) + 1.02 * gauss(dt, 32, 10) - 0.22 * gauss(dt, 56, 9));
      if (q.rp) bv += (lead === "V1" ? 0.14 : -0.13) * gauss(dt, 62 + q.rp, 17);
      if (q.st && dt > 62 && dt < 280) {
        const u = Math.max(0, Math.min(1, (dt - 68) / 145));
        const env = (1 / (1 + Math.exp(-(dt - 68) / 7))) * (1 / (1 + Math.exp((dt - 210) / 22)));
        bv += q.st * env * (q.stShape === "sag" ? 0.3 + 0.9 * Math.pow(u, 1.4) : 1);
      }
      if (q.ta && dt > -90 && dt < 160) bv -= q.ta * gauss(dt, -5, 68);
      bv += (q.tamp ?? 1) * (lead === "V1" ? 0.08 : 0.32) * gauss(dt, 235, dt < 235 ? 48 : 32);
      if (q.u) bv += q.u * gauss(dt, 375, 38);
    } else if (q.k === "lbbb" || q.k === "paced") {
      if (q.k === "paced") bv += 0.92 * gauss(dt, -5, 2.2);
      const ls = lead === "V1" ? -1 : 0.72;
      bv += ls * (0.9 * gauss(dt, 48, 22) + 0.65 * gauss(dt, 98, 24)) - ls * 0.36 * gauss(dt, 265, 48);
      if (q.rp) bv += (lead === "V1" ? 0.14 : -0.14) * gauss(dt, 100 + q.rp, 18);
    } else if (q.k === "pvc" || q.k === "pvcq" || q.k === "vt") {
      const k = q.k === "vt" ? 1 : -1;
      const w = q.w ?? 1;
      if (q.k === "pvcq") bv -= 0.32 * gauss(dt, 18, 12);
      bv +=
        k * sgn * (0.98 * gauss(dt, 48 * w, 21 * w) + 0.52 * gauss(dt, 95 * w, 24 * w)) -
        k * sgn * 0.42 * gauss(dt, 245, 45);
      if (q.st && dt > 95 && dt < 260) {
        const env = (1 / (1 + Math.exp(-(dt - 102) / 9))) * (1 / (1 + Math.exp((dt - 210) / 22)));
        bv += q.st * env;
      }
      if (q.u) bv += q.u * gauss(dt, 375, 38);
      if (q.rp) bv += (lead === "V1" ? 0.14 : -0.14) * gauss(dt, 110 + q.rp, 18);
    } else if (q.k === "tdp") {
      const env = Math.sin(q.t / 700);
      bv += env * 1.15 * gauss(dt, 60, 32) - env * 0.48 * gauss(dt, 150, 36);
    }
    v += bv;
  }

  if (rh.spikes) {
    for (let i = 0; i < rh.spikes.length; i++) {
      const ds = t - rh.spikes[i];
      if (ds > -15 && ds < 15) v += 0.92 * gauss(ds, 0, 2.2);
    }
  }
  return v * (rh.gain ?? 1);
}

// ---------------------------------------------------------------------------------------------
// 3. Custom Clinical & Pretender Model Builders (combining Cascade widgets + case-strips)

function seqPTrack(rate: number, start: number, end: number, pr: number, kind: RhythmVentricularEvent["k"] = "n"): RhythmTrack {
  const A: RhythmAtrialEvent[] = [];
  const V: RhythmVentricularEvent[] = [];
  let t = start;
  const rr = 60000 / rate;
  while (t < end) {
    A.push({ t, k: "p" });
    V.push({ t: t + pr, k: kind, a: A.length - 1, pr });
    t += rr;
  }
  return { A, V, base: null, info: { rate, reg: true, broad: kind !== "n", p: "normal" } };
}

function buildVagalBlockTrack(): RhythmTrack {
  const pp = [800, 800, 800, 890, 1020, 1180, 960, 830, 800, 800, 800, 800];
  const A: RhythmAtrialEvent[] = [];
  const V: RhythmVentricularEvent[] = [];
  let t = 200;
  pp.forEach((d, i) => {
    A.push({ t, k: "p", blocked: i === 5 });
    if (i !== 5) V.push({ t: t + 170, k: "n", a: i, pr: 170 });
    t += d;
  });
  return { A, V, base: null, info: { rate: 64, reg: false, broad: false, p: "P–P lengthens at blocked P" } };
}

function buildSignalLossTrack(): RhythmTrack {
  const rh = seqPTrack(70, 200, 10000, 160);
  rh.blank = [[2600, 5200]];
  rh.wander = 0.024;
  return rh;
}

function buildTamponadeTrack(hr = 114): RhythmTrack {
  const rh = seqPTrack(hr, 200, 10000, 150);
  rh.V.forEach((v, i) => {
    v.amp = i % 2 ? 0.58 : 1.0;
  });
  rh.gain = 0.48;
  return rh;
}

function buildPreexcitedAfTrack(): RhythmTrack {
  const rng = mulberry32(41);
  const V: RhythmVentricularEvent[] = [];
  let t = 180;
  while (t < 10000) {
    const gap = 255 + rng() * 195; // 135–235 bpm irregular wide beats
    V.push({ t, k: rng() > 0.2 ? "vt" : "delta", a: null, w: 0.72 + rng() * 0.45 });
    t += gap;
  }
  return { A: [], V, base: "af", info: { rate: 185, reg: false, broad: true, p: "none — irregular wide polymorphic" } };
}

/** Builds a full CascadeEcgModel from any named catalog ID (with optional HR override). */
export function buildNamedCascadeModel(id: CascadeEcgId, hrOverride?: number): CascadeEcgModel {
  const hr = (fallback: number) => (hrOverride && Number.isFinite(hrOverride) ? Math.max(25, Math.min(250, hrOverride)) : fallback);

  switch (id) {
    // --- Normal & Benign Normal Variants ---
    case "normal_sinus":
      return buildModel({ hr: hr(72) });
    case "early_repol":
      return buildModel({ cond: ["earlyRepol"], hr: hr(58) });
    case "male_ste":
      return buildModel({ cond: ["maleSTE"], hr: hr(66) });
    case "sinus_arrhythmia": {
      const m = buildModel({ hr: hr(68) });
      m.rhythmId = "sarr";
      return m;
    }
    case "athlete_bradycardia": {
      const m = buildModel({ hr: hr(46) });
      m.pr = 188;
      findComp(m, "lv").v = [1.18, 0.78, -0.88];
      m.t.v = [0.3, 0.26, 0.22];
      return m;
    }
    case "incomplete_rbbb": {
      const m = buildModel({ hr: hr(70) });
      m.qrsd = 104;
      m.qrs.push({ k: "rvlate", v: [-0.22, 0.02, 0.36], t: 78, s: 12 });
      return m;
    }
    case "benign_pac": {
      const m = buildModel({ hr: hr(74) });
      m.rhythmId = "pac";
      return m;
    }
    case "benign_pvc": {
      const m = buildModel({ hr: hr(74) });
      m.rhythmId = "pvc";
      return m;
    }
    case "septal_q": {
      const m = buildModel({ hr: hr(70) });
      findComp(m, "sep").v = [0.25, -0.44, 0.08];
      findComp(m, "sep").s = 5;
      return m;
    }
    case "short_pr_normal": {
      const m = buildModel({ hr: hr(74) });
      m.pr = 102;
      return m;
    }
    case "ta_wave_tachycardia": {
      const m = buildModel({ hr: hr(132) });
      m.pr = 138;
      m.ta = [-0.06, -0.13, -0.04];
      return m;
    }
    case "digoxin_effect":
      return buildModel({ cond: ["digoxin"], hr: hr(68) });
    case "vagal_av_block": {
      const m = buildModel({ hr: hr(64) });
      m.customRhythm = buildVagalBlockTrack();
      return m;
    }

    // --- Technical Traps ---
    case "lead_swap_la_ra": {
      const m = buildModel({ hr: hr(74) });
      m.leadMap = ARM_SWAP_MAP;
      return m;
    }
    case "lead_swap_v1_v3": {
      const m = buildModel({ hr: hr(74) });
      m.leadMap = V1_V3_SWAP_MAP;
      return m;
    }
    case "right_sided_chest": {
      const m = buildModel({ hr: hr(72) });
      m.leadMap = mirrorChestMap();
      return m;
    }
    case "tremor_artefact": {
      const m = buildModel({ hr: hr(76) });
      m.artefact = "tremor";
      return m;
    }
    case "movement_vt_artefact": {
      const m = buildModel({ hr: hr(76) });
      m.artefact = "movement_vt";
      return m;
    }
    case "signal_loss_pause": {
      const m = buildModel({ hr: hr(70) });
      m.customRhythm = buildSignalLossTrack();
      return m;
    }

    // --- Acute Ischaemia / OMI / STEMI Equivalents ---
    case "anterior_prox":
      return buildModel({ wall: "antProx", stage: 2, hr: hr(88) });
    case "anterior_wrap":
      return buildModel({ wall: "antWrap", stage: 2, hr: hr(92) });
    case "inferior_rca":
      return buildModel({ wall: "inferiorRCA", stage: 2, hr: hr(58) });
    case "inferior_lcx":
      return buildModel({ wall: "inferiorLCx", stage: 2, hr: hr(82) });
    case "lateral_stemi":
      return buildModel({ wall: "lateral", stage: 2, hr: hr(86) });
    case "high_lateral_stemi": {
      const m = buildModel({ hr: hr(84) });
      const st: Vec3 = [0.015, -0.22, 0.15];
      const g = Math.sqrt(dot(st, st));
      m.st = st;
      m.stShape = "convex";
      m.t.v = [m.t.v[0] + (0.25 * st[0]) / g, m.t.v[1] + (0.25 * st[1]) / g, m.t.v[2] + (0.25 * st[2]) / g];
      return m;
    }
    case "posterior_stemi": {
      // Mirror image of an anterior STEMI: flat ST depression, tall R and upright T in V1–V3.
      const m = buildModel({ wall: "posterior", stage: 2, hr: hr(84) });
      m.st = m.st.map((x) => x * 0.62) as Vec3;
      m.stShape = "flat";
      m.t.v = [0.2, 0.2, 0.42];
      findComp(m, "lv").v = [0.95, 0.72, -0.3];
      return m;
    }
    case "left_main": {
      const m = buildModel({ wall: "leftMain", stage: 2, hr: hr(104) });
      m.st = m.st.map((x) => x * 1.7) as Vec3;
      return m;
    }
    case "hyperacute_t":
      return buildModel({ wall: "antProx", stage: 1, hr: hr(86) });
    case "de_winter":
      return buildModel({ cond: ["deWinter"], hr: hr(88) });
    case "wellens_a": {
      const m = buildModel({ hr: hr(70) });
      m.t.v = [0.05, 0.08, 0.32];
      m.t.t = 255;
      m.t.s = 32;
      m.t2 = { v: [-0.02, -0.04, -0.34], t: 330, s: 34 };
      return m;
    }
    case "wellens_b":
      return buildModel({ cond: ["wellens"], hr: hr(68) });
    case "lbbb_sgarbossa":
      return buildModel({ cond: ["lbbbMI"], hr: hr(90) });
    case "lateral_ischemia": {
      const m = buildModel({ hr: hr(96) });
      m.st = [-0.14, -0.05, -0.1];
      m.stShape = "flat";
      m.t.v = [-0.08, 0.16, 0.02];
      return m;
    }
    case "old_inferior_mi":
      return buildModel({ wall: "inferiorLCx", stage: 5, hr: hr(72) });

    // --- Emergency Mimics, Channelopathies, Pericardial & PE ---
    case "pericarditis":
      return buildModel({ cond: ["pericarditis"], hr: hr(100) });
    case "brugada_1":
      return buildModel({ cond: ["brugada"], hr: hr(74) });
    case "brugada_2": {
      const m = buildModel({ cond: ["brugada"], hr: hr(74) });
      m.st = [-0.06, 0, 0.16];
      m.stShape = "concave";
      m.t.v = [0.2, 0.2, 0.22];
      return m;
    }
    case "takotsubo":
      return buildModel({ cond: ["takotsubo"], hr: hr(82) });
    case "hypothermia_osborn": {
      const m = buildModel({ hr: hr(44) });
      m.j = { v: [0.22, 0.3, 0.02], t: m.qrsd - 2, s: 12 };
      m.t.t += 70;
      m.t.s *= 1.3;
      m.artefact = "wander";
      return m;
    }
    case "pe_rv_strain": {
      const m = buildModel({ hr: hr(118) });
      m.qrs.push({ k: "s1", v: [-0.28, 0.08, 0.14], t: 62, s: 10 });
      m.qrs.unshift({ k: "q3", v: [0.14, -0.22, 0.02], t: 10, s: 7 });
      m.t.v = [0.16, -0.14, -0.28];
      return m;
    }
    case "tamponade_alternans": {
      const m = buildModel({ hr: hr(116) });
      m.scale = 0.48;
      m.alternans = 0.58;
      m.customRhythm = buildTamponadeTrack(hr(116));
      return m;
    }

    // --- Electrolytes & Toxicology ---
    case "hyperkalemia": {
      const m = buildModel({ hr: hr(66) });
      m.p.forEach((c) => {
        c.v = c.v.map((x) => x * 0.65) as Vec3;
      });
      m.qrsd = 104;
      m.t.v = [0.44, 0.42, 0.48];
      m.t.s = 22;
      m.t.t -= 22;
      return m;
    }
    case "hyperkalemia_severe":
      return buildModel({ cond: ["hyperK"], hr: hr(48) });
    case "hypokalemia":
      return buildModel({ cond: ["hypoK"], hr: hr(76) });
    case "hypocalcemia_long_qt": {
      const m = buildModel({ hr: hr(74) });
      m.t.t += 145;
      return m;
    }
    case "hypercalcemia_short_qt": {
      const m = buildModel({ hr: hr(78) });
      m.t.t -= 88;
      m.t.s = 34;
      return m;
    }
    case "drug_long_qt": {
      const m = buildModel({ hr: hr(58) });
      m.t.t += 105;
      m.t.s = 74;
      m.t.v = m.t.v.map((x) => x * 0.85) as Vec3;
      return m;
    }
    case "tca_toxicity": {
      const m = buildModel({ hr: hr(126) });
      m.qrsd = 138;
      m.qrs.forEach((c) => {
        c.s *= 1.4;
        c.t *= 1.3;
      });
      m.qrs.push({ k: "avrR", v: [-0.48, -0.34, 0.2], t: 102, s: 18 });
      m.t.t += 48;
      return m;
    }

    // --- Conduction & Chamber Enlargement ---
    case "lvh_strain":
      return buildModel({ cond: ["lvh"], hr: hr(72) });
    case "rvh":
      return buildModel({ cond: ["rvh"], hr: hr(82) });
    case "rvh_copd":
      return buildModel({ cond: ["rvhcopd"], hr: hr(88) });
    case "rae":
      return buildModel({ cond: ["rae"], hr: hr(80) });
    case "lae":
      return buildModel({ cond: ["lae"], hr: hr(72) });
    case "rbbb":
      return buildModel({ cond: ["rbbb"], hr: hr(72) });
    case "lbbb":
      return buildModel({ cond: ["lbbb"], hr: hr(72) });
    case "lafb":
      return buildModel({ cond: ["lafb"], hr: hr(72) });
    case "lpfb":
      return buildModel({ cond: ["lpfb"], hr: hr(74) });
    case "bifascicular":
      return buildModel({ cond: ["bifasc"], hr: hr(66) });
    case "wpw":
      return buildModel({ cond: ["wpw"], hr: hr(76) });

    // --- Arrhythmias & AV Blocks ---
    case "sinus_tachy":
      return buildModel({ hr: hr(126) });
    case "sinus_brady":
      return buildModel({ hr: hr(48) });
    case "afib": {
      const m = buildModel({ hr: hr(86) });
      m.af = true;
      m.rhythmId = "af";
      return m;
    }
    case "afib_rvr": {
      const m = buildModel({ hr: hr(142) });
      m.af = true;
      m.rhythmId = "af";
      m.st = [-0.09, -0.07, -0.05];
      m.stShape = "flat";
      return m;
    }
    case "afib_slow_hyperk": {
      const m = buildModel({ cond: ["hyperK"], hr: hr(48) });
      m.af = true;
      m.rhythmId = "af";
      return m;
    }
    case "preexcited_afib": {
      const m = buildModel({ cond: ["wpw"], hr: hr(185) });
      m.af = true;
      m.customRhythm = buildPreexcitedAfTrack();
      return m;
    }
    case "aflutter_2_1": {
      const m = buildModel({ hr: hr(150) });
      m.rhythmId = "flutter2";
      return m;
    }
    case "aflutter_4_1": {
      const m = buildModel({ hr: hr(75) });
      m.rhythmId = "flutter4";
      return m;
    }
    case "aflutter_var": {
      const m = buildModel({ hr: hr(112) });
      m.rhythmId = "fluttervar";
      return m;
    }
    case "svt_avnrt": {
      const m = buildModel({ hr: hr(180) });
      m.rhythmId = "avnrt";
      return m;
    }
    case "svt_avrt": {
      const m = buildModel({ hr: hr(174) });
      m.rhythmId = "avrt";
      return m;
    }
    case "atach": {
      const m = buildModel({ hr: hr(158) });
      m.rhythmId = "at";
      return m;
    }
    case "mat": {
      const m = buildModel({ hr: hr(122) });
      m.rhythmId = "mat";
      return m;
    }
    case "bigeminy": {
      const m = buildModel({ hr: hr(74) });
      m.rhythmId = "bigem";
      return m;
    }
    case "vtach": {
      const m = buildModel({ hr: hr(176) });
      m.rhythmId = "vt";
      return m;
    }
    case "torsades": {
      const m = buildModel({ hr: hr(225) });
      m.rhythmId = "tdp";
      return m;
    }
    case "vfib": {
      const m = buildModel({ hr: hr(0) });
      m.rhythmId = "vf";
      return m;
    }
    case "asystole": {
      const m = buildModel({ hr: hr(0) });
      m.rhythmId = "asys";
      return m;
    }
    case "av_block_1": {
      const m = buildModel({ hr: hr(68) });
      m.pr = 280;
      m.rhythmId = "avb1";
      return m;
    }
    case "mobitz_1": {
      const m = buildModel({ hr: hr(58) });
      m.rhythmId = "wenck";
      return m;
    }
    case "mobitz_2": {
      const m = buildModel({ cond: ["lbbb"], hr: hr(56) });
      m.rhythmId = "mobitz2";
      return m;
    }
    case "av_block_2_1": {
      const m = buildModel({ hr: hr(42) });
      m.rhythmId = "avb21";
      return m;
    }
    case "complete_heart_block": {
      const m = buildModel({ hr: hr(36) });
      m.rhythmId = "chb";
      return m;
    }
    case "paced_vvi": {
      const m = buildModel({ cond: ["lbbb"], hr: hr(70) });
      m.rhythmId = "paced";
      return m;
    }
    case "junctional_escape": {
      const m = buildModel({ hr: hr(46) });
      m.rhythmId = "jesc";
      return m;
    }
    case "aivr": {
      const m = buildModel({ hr: hr(72) });
      m.rhythmId = "aivr";
      return m;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 4. Clinical Catalog (Single Source of Truth for Ward, Studio & Pretenders Drill)

export const CASCADE_ECG_CATALOG: CascadeEcgCatalogEntry[] = [
  // Benign normal variants ("looks abnormal, actually fine")
  {
    id: "normal_sinus",
    label: "Normal Sinus Rhythm",
    shortLabel: "Normal Sinus",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    teachingSummary: "Regular sinus rhythm 60–100/min, normal axis, narrow QRS, isoelectric ST segments.",
    keyClues: ["Upright P in II before every QRS, PR 120–200 ms", "Normal R-wave progression V1→V6, transition V3–V4", "Isoelectric ST segments with concordant upright T waves"],
    defaultHr: 72,
  },
  {
    id: "early_repol",
    label: "Benign Early Repolarisation",
    shortLabel: "Early Repol (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Anterior STEMI / Acute Pericarditis",
    teachingSummary: "Common benign variant in young fit adults: concave ST elevation with a classic J-point 'fish-hook' notch and tall asymmetrical T waves.",
    keyClues: ["Notch or slur right at the J point (best in V4–V6)", "Concave ('smiling') ST elevation without reciprocal ST depression", "No PR depression, slow/normal resting rate, stable on serial ECGs"],
    defaultHr: 58,
  },
  {
    id: "male_ste",
    label: "Normal Male Pattern ST Elevation",
    shortLabel: "Male Pattern STE (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Anterior STEMI",
    teachingSummary: "Present in most healthy young men: 1–2.5 mm concave ST elevation in V2–V3 with tall upright T waves and zero reciprocal depression.",
    keyClues: ["Concave ST elevation restricted to V2–V3 (sometimes V1–V4)", "No reciprocal ST depression in III or aVF", "Preserved R waves, normal QRS, no dynamic evolution on repeat ECG"],
    defaultHr: 66,
  },
  {
    id: "sinus_arrhythmia",
    label: "Respiratory Sinus Arrhythmia",
    shortLabel: "Sinus Arrhythmia (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Atrial Fibrillation / Sick Sinus",
    teachingSummary: "Normal vagally mediated phasic slowing and speeding with breathing in young healthy patients — frequently mislabelled as irregular AF.",
    keyClues: ["Identical upright sinus P wave before EVERY QRS", "Constant PR interval throughout the strip", "Smooth cyclical phasic R–R variation (faster on inspiration, slower on expiration)"],
    defaultHr: 68,
  },
  {
    id: "athlete_bradycardia",
    label: "Athletic Sinus Bradycardia",
    shortLabel: "Athlete Bradycardia (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Complete Heart Block / Sinus Node Disease",
    teachingSummary: "High resting vagal tone in fit adults: resting HR 40–52/min with crisp 1:1 AV conduction, upper-normal PR, and prominent healthy voltages.",
    keyClues: ["1:1 upright P wave before every narrow QRS (no AV block)", "Asymptomatic, normotensive, accelerates appropriately with exertion", "No ischaemic ST shifts or pathological Q waves"],
    defaultHr: 46,
  },
  {
    id: "incomplete_rbbb",
    label: "Incomplete RBBB (Benign Variant)",
    shortLabel: "Incomplete RBBB",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Brugada Pattern / Complete RBBB / RV Strain",
    teachingSummary: "rSR' pattern in V1 with QRS < 120 ms — an extremely common incidental benign finding in healthy young adults (also check for high V1–V2 placement).",
    keyClues: ["rSR' in V1–V2 with QRS 100–115 ms (not ≥ 120 ms)", "No coved ST elevation in V1–V2 (rules out Brugada Type 1)", "Normal frontal axis and normal T waves across V2–V6"],
    defaultHr: 70,
  },
  {
    id: "benign_pac",
    label: "Occasional Premature Atrial Contractions",
    shortLabel: "Isolated PACs (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Atrial Fibrillation / Sinus Pause",
    teachingSummary: "Common benign ectopics triggered by caffeine, stress, sleep loss, or acute illness; narrow early beat preceded by a slightly different P wave.",
    keyClues: ["Early narrow QRS preceded by a premature P wave of different morphology", "Incomplete (non-compensatory) pause because the PAC resets the sinus node", "Underlying rhythm is regular sinus"],
    defaultHr: 74,
  },
  {
    id: "benign_pvc",
    label: "Isolated Unifocal PVC",
    shortLabel: "Isolated PVC (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Ventricular Tachycardia / Mobitz Block",
    teachingSummary: "Single unifocal premature ventricular beat with discordant T wave and full compensatory pause — common incidental finding in normal hearts.",
    keyClues: ["Single wide bizarre QRS without a preceding P wave", "Full compensatory pause (R–R bracketing the PVC ≈ 2 × normal R–R)", "No R-on-T, no runs of VT, normal underlying sinus tracing"],
    defaultHr: 74,
  },
  {
    id: "septal_q",
    label: "Normal Septal q Wave in Lead III",
    shortLabel: "Normal Septal q (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Old Inferior Myocardial Infarction",
    teachingSummary: "Width beats depth: a deep but crisp narrow (< 30 ms) Q wave isolated to III with normal septal q in I/aVL/V6 is completely normal.",
    keyClues: ["Q wave duration < 30 ms (less than three-quarters of 1 small box)", "Normal upright T wave and no ST elevation", "Absent wide Q waves in II and aVF"],
    defaultHr: 70,
  },
  {
    id: "short_pr_normal",
    label: "Short PR Without Delta Wave",
    shortLabel: "Short PR Variant (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "Wolff–Parkinson–White (WPW)",
    teachingSummary: "Fast AV nodal conduction gives a PR < 120 ms with a crisp narrow QRS and no slurred delta upstroke — a normal variant, not WPW.",
    keyClues: ["PR ≈ 100 ms with upright sinus P in II", "Crisp narrow QRS (< 90 ms) with zero delta wave slurring", "Normal secondary repolarisation (no discordant T inversion)"],
    defaultHr: 74,
  },
  {
    id: "ta_wave_tachycardia",
    label: "Sinus Tachycardia with Ta Wave",
    shortLabel: "Ta Wave Pseudo-ST↓ (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "NSTEMI / Demand Ischaemia",
    teachingSummary: "At fast sinus rates, atrial repolarisation (the Ta wave) bows the PR segment and J point into one smooth U-shaped curve — NOT true ischaemic ST depression.",
    keyClues: ["Downsloping PR segment flows smoothly into an upsloping ST segment", "No sharp horizontal step-down at the J point", "Resolves as sinus tachycardia settles (treat the fever/pain/dehydration)"],
    defaultHr: 132,
  },
  {
    id: "digoxin_effect",
    label: "Digoxin Effect (Scooped ST)",
    shortLabel: "Digoxin Effect (Expected)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "NSTEMI / Digoxin Toxicity",
    teachingSummary: "Rounded, 'pulled-down-by-a-finger' sagging ST segments with shortened QT are the expected therapeutic digoxin effect — NOT ischaemia and NOT toxicity.",
    keyClues: ["Smooth scooped/sagging concave ST depression (Salvador Dalí moustache)", "Shortened QT interval with blunted upright T wave", "Digoxin toxicity presents as arrhythmia (e.g. AT with 2:1 block, bidirectional VT, regularised AF), not scooped ST alone"],
    defaultHr: 68,
  },
  {
    id: "vagal_av_block",
    label: "Vagally Mediated Dropped Beat",
    shortLabel: "Vagal Surge Pause (Benign)",
    category: "normal_variant",
    benign: true,
    defaultLayout: "rhythm_strip",
    triageTier: "benign_variant",
    mimics: "Mobitz Type II AV Block",
    teachingSummary: "A single non-conducted P wave accompanied by simultaneous sinus slowing (lengthening P–P interval) signals a benign vagal surge (pain, retching, sleep), NOT Mobitz II.",
    keyClues: ["P–P interval noticeably lengthens right at the moment the P wave blocks", "Narrow normal QRS complex", "True Mobitz II has rock-steady P–P intervals and usually a wide QRS"],
    defaultHr: 64,
  },

  // Technical Traps ("Don't treat the paper — check the leads & patient!")
  {
    id: "lead_swap_la_ra",
    label: "LA / RA Arm Lead Reversal",
    shortLabel: "LA/RA Lead Swap (Trap)",
    category: "technical_trap",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "technical_trap",
    mimics: "Dextrocardia / High Lateral Infarct / Extreme Axis",
    teachingSummary: "Upside-down P, QRS, and T in Lead I with upright aVR while chest leads V1–V6 progress normally = swapped left and right arm leads. Repeat ECG!",
    keyClues: ["Lead I is completely inverted (negative P, QRS, T) while aVR is positive", "V1–V6 show completely normal R-wave progression (rules out dextrocardia!)", "Check limb lead placement and repeat the 12-lead before acting"],
    defaultHr: 74,
  },
  {
    id: "lead_swap_v1_v3",
    label: "V1 / V3 Chest Lead Swap",
    shortLabel: "V1/V3 Lead Swap (Trap)",
    category: "technical_trap",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "technical_trap",
    mimics: "Anterior MI / Posterior MI / RVH",
    teachingSummary: "Tall R wave in 'V1' followed by an unexpected deep S wave in 'V3' breaks smooth precordial progression — check chest stickers and repeat!",
    keyClues: ["Abrupt jump then drop in R-wave amplitude between V1, V2, and V3", "Most biphasic P wave sits in V3 instead of V1", "Limb leads are completely normal; re-record with correct precordial placement"],
    defaultHr: 74,
  },
  {
    id: "right_sided_chest",
    label: "Unlabelled Right-Sided Chest Leads",
    shortLabel: "Right-Sided Leads (Trap)",
    category: "technical_trap",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "technical_trap",
    mimics: "Anterior Myocardial Infarction",
    teachingSummary: "Shrinking R waves from V1 to V6 where V6 points opposite to Lead I and aVL means the chest leads were placed on the right hemithorax (or dextrocardia).",
    keyClues: ["R waves dwindle V1 → V6 while Lead I and aVL stay normal and positive", "V6 QRS is opposite in polarity to Lead I/aVL (impossible on standard left-sided leads)", "Verify sticker placement — QS in V4R–V6R is normal"],
    defaultHr: 72,
  },
  {
    id: "tremor_artefact",
    label: "Tremor Artefact Mimicking Flutter",
    shortLabel: "Tremor Artefact (Trap)",
    category: "technical_trap",
    benign: true,
    defaultLayout: "rhythm_strip",
    triageTier: "technical_trap",
    mimics: "Atrial Flutter",
    teachingSummary: "Parkinsonian tremor, shivering, or anxiety injects ~300/min waves into one lead (often V1) while Lead II still reveals clean normal sinus P waves!",
    keyClues: ["Regular normal QRS complexes march steadily at sinus rate", "Lead II shows crisp normal P waves with no inferior sawtooth", "Artefact disappears when limb leads move to trunk or shivering stops"],
    defaultHr: 76,
  },
  {
    id: "movement_vt_artefact",
    label: "Movement Artefact Mimicking VT",
    shortLabel: "Pseudo-VT Artefact (Trap)",
    category: "technical_trap",
    benign: true,
    defaultLayout: "rhythm_strip",
    triageTier: "technical_trap",
    mimics: "Ventricular Tachycardia",
    teachingSummary: "Sudden wild broad oscillations from tooth-brushing, tapping, or a loose lead — sharp normal QRS spikes still march right on time THROUGH the chaos!",
    keyClues: ["Patient is awake, talking, with a steady normal radial pulse", "Native narrow QRS complexes march on schedule right through the wide deflections", "Always check the patient before reaching for the defibrillator"],
    defaultHr: 76,
  },
  {
    id: "signal_loss_pause",
    label: "Lead Disconnect / Signal Loss",
    shortLabel: "Signal Loss Flatline (Trap)",
    category: "technical_trap",
    benign: true,
    defaultLayout: "rhythm_strip",
    triageTier: "technical_trap",
    mimics: "Sinus Arrest / Asystole",
    teachingSummary: "A perfectly ruler-straight flat segment with zero baseline wander is electronic signal blanking (loose electrode), NOT a biological pause.",
    keyClues: ["Absolutely ruler-straight line with zero micro-wander (biology is never ruler-straight)", "Baseline wanders gently before and after the dropout", "Check electrodes and pulse — patient is unaffected"],
    defaultHr: 70,
  },

  // Acute Ischaemia / OMI / STEMI Equivalents
  {
    id: "anterior_prox",
    label: "Anterior STEMI (Proximal LAD)",
    shortLabel: "Anterior STEMI (LAD)",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Convex ST elevation across V1–V5 and aVL with reciprocal ST depression in III/aVF — acute proximal LAD occlusion requiring primary PCI.",
    keyClues: ["Convex ('frowning') ST↑ in V1–V5 and aVL", "Reciprocal ST↓ in inferior leads (especially III and aVF)", "High risk of pump failure and ventricular arrhythmias"],
    defaultHr: 88,
  },
  {
    id: "anterior_wrap",
    label: "Anterior Wraparound LAD STEMI",
    shortLabel: "Wraparound LAD STEMI",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Long wraparound LAD occlusion produces simultaneous anterior (V2–V6) AND inferior (II, III, aVF) ST elevation without inferior reciprocal depression.",
    keyClues: ["Convex ST↑ in both precordial V2–V6 and inferior II, III, aVF", "Easy to misread as pericarditis if you miss the convex shape and absent PR↓", "Large myocardial territory at risk — immediate cath lab activation"],
    defaultHr: 92,
  },
  {
    id: "inferior_rca",
    label: "Inferior STEMI (Proximal RCA)",
    shortLabel: "Inferior STEMI (RCA)",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "ST↑ in II, III, aVF with III > II and reciprocal ST↓ in both aVL and I. Record V4R for RV infarction (avoid nitrates; preload-sensitive!).",
    keyClues: ["ST↑ III > II with reciprocal ST↓ in aVL and I", "Often accompanied by sinus bradycardia or AV nodal block", "Check right-sided V4R before giving GTN/morphine"],
    defaultHr: 58,
  },
  {
    id: "inferior_lcx",
    label: "Inferior STEMI (Circumflex)",
    shortLabel: "Inferior STEMI (LCx)",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Inferior ST↑ with II ≥ III, lateral extension (V5–V6 / I flat or up), and frequent posterior ST↓ in V1–V3.",
    keyClues: ["ST↑ in II, III, aVF with II ≥ III", "Lead I flat or slightly elevated (unlike RCA)", "Look for V1–V3 depression indicating posterior wall involvement"],
    defaultHr: 82,
  },
  {
    id: "lateral_stemi",
    label: "Anterolateral STEMI",
    shortLabel: "Anterolateral STEMI",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Convex ST elevation across lateral leads I, aVL, V4–V6 with reciprocal depression in III.",
    keyClues: ["ST↑ in I, aVL, V4–V6", "Reciprocal ST↓ in inferior lead III", "Immediate reperfusion therapy"],
    defaultHr: 86,
  },
  {
    id: "high_lateral_stemi",
    label: "High Lateral OMI ('South African Flag')",
    shortLabel: "High Lateral OMI (D1)",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "First diagonal branch occlusion: subtle ST↑ in aVL and V2 with striking reciprocal ST↓ in III (forming the South African flag pattern on 3×4 layout).",
    keyClues: ["ST↑ in aVL and V2 (often missed if small)", "Prominent reciprocal ST↓ in III and aVF is usually the first clue", "Treat as acute coronary occlusion (PCI)"],
    defaultHr: 84,
  },
  {
    id: "posterior_stemi",
    label: "Posterior OMI (STEMI Equivalent)",
    shortLabel: "Posterior OMI",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Horizontal ST depression in V1–V3 with upright T waves is the mirror image of posterior ST↑. Confirm with posterior leads V7–V9 (V8 toggle!).",
    keyClues: ["Horizontal ST↓ maximal in V1–V3 with upright T waves", "Confirm with V7–V9 (≥ 0.5 mm ST↑ is diagnostic)", "STEMI equivalent — emergent cath lab activation"],
    defaultHr: 84,
  },
  {
    id: "left_main",
    label: "Left Main / Multivessel Ischaemia (aVR↑)",
    shortLabel: "Left Main / aVR↑",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Widespread ST depression (≥ 6–8 leads, maximal V4–V6, I, II) with ST elevation in aVR — diffuse subendocardial ischaemia (LMCA/3VD or shock/hypoxia).",
    keyClues: ["Diffuse ST↓ across I, II, V4–V6", "Reciprocal ST↑ in aVR (≥ 1 mm) and often V1", "Rule out global supply/demand mismatch (shock, severe anaemia) and get urgent cardiology review"],
    defaultHr: 104,
  },
  {
    id: "hyperacute_t",
    label: "Hyperacute T Waves (Early LAD OMI)",
    shortLabel: "Hyperacute T Waves",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Broad-based, bulky, symmetrical T waves over V2–V4 — the earliest sign of coronary occlusion, appearing minutes before frank ST elevation.",
    keyClues: ["Broad, bulky, symmetrical T waves disproportionate to QRS", "Territorial (V2–V4) rather than diffuse", "Repeat ECG in 10–15 min: rapidly evolves into frank ST elevation"],
    defaultHr: 86,
  },
  {
    id: "de_winter",
    label: "de Winter T Waves (Proximal LAD OMI)",
    shortLabel: "de Winter T Waves",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Upsloping J-point ST depression flowing into tall symmetrical precordial T waves (V1–V6) + mild aVR ST↑ — acute proximal LAD occlusion without classic STEMI.",
    keyClues: ["1–3 mm upsloping ST↓ at the J point in V1–V6", "Tall, prominent symmetrical T waves + mild ST↑ in aVR", "STEMI equivalent (~2% of LAD occlusions) — primary PCI"],
    defaultHr: 88,
  },
  {
    id: "wellens_a",
    label: "Wellens Syndrome Type A",
    shortLabel: "Wellens Type A",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Biphasic (positive-then-negative) T waves in V2–V3 recorded AFTER chest pain resolves — critical proximal LAD stenosis at high risk of imminent re-occlusion.",
    keyClues: ["Biphasic (+/−) T waves in V2–V3 with preserved R waves", "Recorded when the patient is pain-free", "Urgent angiography — NEVER stress-test (risk of massive anterior MI)"],
    defaultHr: 70,
  },
  {
    id: "wellens_b",
    label: "Wellens Syndrome Type B",
    shortLabel: "Wellens Type B",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Deep symmetrical T-wave inversions in V2–V4 after resolved ischaemic pain — critical proximal LAD stenosis (75% of Wellens cases).",
    keyClues: ["Deep symmetrical T inversion in V2–V4, little/no ST elevation", "Preserved precordial R waves, minimal/absent Q waves", "Urgent coronary angiography; avoid exercise stress testing"],
    defaultHr: 68,
  },
  {
    id: "lbbb_sgarbossa",
    label: "LBBB with Acute MI (Sgarbossa Positive)",
    shortLabel: "LBBB + Sgarbossa MI",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Wide LBBB with concordant ST elevation (same direction as the positive QRS in lateral leads) — acute coronary occlusion despite LBBB!",
    keyClues: ["LBBB normally has DISCORDANT ST shifts (opposite to QRS)", "Concordant ST↑ ≥ 1 mm in leads with positive QRS (I, aVL, V5–V6) = 5 Sgarbossa points", "Treat as acute STEMI"],
    defaultHr: 90,
  },
  {
    id: "lateral_ischemia",
    label: "Lateral Subendocardial Ischaemia (NSTEMI)",
    shortLabel: "Lateral ST↓ (NSTEMI)",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Horizontal ST depression with T flattening/inversion across V4–V6, I, and aVL consistent with NSTEMI or high-risk demand ischaemia.",
    keyClues: ["Horizontal step-down ST↓ ≥ 1 mm in lateral leads", "Sharp angle at J point (unlike benign Ta wave)", "Serial troponins, ACS protocol, and risk stratification"],
    defaultHr: 96,
  },
  {
    id: "old_inferior_mi",
    label: "Old Inferior Myocardial Infarction",
    shortLabel: "Old Inferior MI",
    category: "ischemia_omi",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Wide pathological Q waves (≥ 40 ms) in II, III, aVF with isoelectric ST segments — healed inferior scar.",
    keyClues: ["Wide pathological Q waves (≥ 1 small box) in II, III, aVF", "Isoelectric ST segments (no acute injury current)", "Compare with prior ECGs"],
    defaultHr: 72,
  },

  // Emergency Mimics, Channelopathies, Pericardial & PE
  {
    id: "pericarditis",
    label: "Acute Pericarditis (Stage 1)",
    shortLabel: "Acute Pericarditis",
    category: "emergency_mimic",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Widespread concave ST elevation across multiple territories with PR depression (and PR↑ / ST↓ in aVR), without territorial reciprocal ST depression.",
    keyClues: ["Diffuse concave ST↑ across both limb and chest leads", "PR segment depression (best in II, V4–V6) + PR↑ & ST↓ in aVR", "No pathological Q waves; pleuritic pain eased sitting forward"],
    defaultHr: 100,
  },
  {
    id: "brugada_1",
    label: "Brugada Pattern Type 1 (Coved)",
    shortLabel: "Brugada Type 1",
    category: "emergency_mimic",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Diagnostic coved ST elevation ≥ 2 mm in V1–V2 descending straight from R' into an inverted T wave — SCN5A sodium channelopathy with sudden death/VF risk.",
    keyClues: ["Coved ST↑ ≥ 2 mm in V1–V2 plunging into a negative T wave", "Unmasked by fever or sodium-channel blockers — treat fever aggressively", "Urgent electrophysiology assessment (ICD if syncope/VF)"],
    defaultHr: 74,
  },
  {
    id: "brugada_2",
    label: "Brugada Pattern Type 2 (Saddleback)",
    shortLabel: "Brugada Type 2",
    category: "emergency_mimic",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "High take-off r' in V1–V2 with saddleback concave ST elevation into an upright/biphasic T wave — suggestive, not diagnostic; repeat with high V1–V2 leads.",
    keyClues: ["Saddleback ST↑ in V1–V2 with upright or biphasic T wave", "Repeat V1–V2 in 2nd/3rd intercostal spaces to check for Type 1 conversion", "Ask about syncope, nocturnal agonal breathing, and family sudden death"],
    defaultHr: 74,
  },
  {
    id: "takotsubo",
    label: "Takotsubo Cardiomyopathy",
    shortLabel: "Takotsubo (Late)",
    category: "emergency_mimic",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Deep widespread precordial & limb T-wave inversions with marked QT prolongation following stress-induced apical ballooning.",
    keyClues: ["Deep symmetrical T inversions across V2–V6 and limb leads", "Markedly prolonged QTc (watch for torsades!)", "Requires angiography/echo to exclude LAD occlusion"],
    defaultHr: 82,
  },
  {
    id: "hypothermia_osborn",
    label: "Hypothermia (Osborn / J Waves)",
    shortLabel: "Hypothermia (Osborn)",
    category: "emergency_mimic",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Bradycardia + prominent positive humps right at the J point (Osborn waves, tallest in inferolateral leads) + long QT + shivering baseline wander.",
    keyClues: ["Prominent positive Osborn J-wave humps in II, III, aVF, V4–V6", "Sinus bradycardia and prolonged QT interval", "Active rewarming and gentle handling (high VF risk < 28 °C)"],
    defaultHr: 44,
  },
  {
    id: "pe_rv_strain",
    label: "Acute Pulmonary Embolism (RV Strain)",
    shortLabel: "PE / RV Strain",
    category: "emergency_mimic",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Sinus tachycardia with S1Q3T3 and anterior-inferior T-wave inversions (V1–V3 + III) — classic acute right ventricular pressure overload.",
    keyClues: ["Sinus tachycardia (most common ECG sign in PE)", "Simultaneous T-wave inversions in V1–V3 AND lead III (highly specific for RV strain)", "S wave in I, Q wave and inverted T in III (S1Q3T3)"],
    defaultHr: 118,
  },
  {
    id: "tamponade_alternans",
    label: "Cardiac Tamponade (Electrical Alternans)",
    shortLabel: "Tamponade Alternans",
    category: "emergency_mimic",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Sinus tachycardia with low QRS voltages and beat-to-beat alternating QRS amplitude as the heart swings inside a large pericardial effusion.",
    keyClues: ["Low limb & precordial QRS voltages + sinus tachycardia", "Alternating tall/short QRS amplitude on every beat in sinus rhythm", "Immediate bedside echo and urgent pericardiocentesis"],
    defaultHr: 116,
  },

  // Electrolytes & Toxicology
  {
    id: "hyperkalemia",
    label: "Hyperkalaemia (Peaked T Waves)",
    shortLabel: "Hyperkalaemia (Moderate)",
    category: "electrolyte_tox",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Tall, narrow-based, symmetrical 'pinched' tented T waves with mild P flattening — distinct from broad-based hyperacute MI T waves.",
    keyClues: ["Tall, narrow-based, pointed symmetrical T waves", "Shortened QT (unlike hyperacute ischaemia)", "Check urgent K+, stabilise myocardium if widening/arrhythmia"],
    defaultHr: 66,
  },
  {
    id: "hyperkalemia_severe",
    label: "Severe Hyperkalaemia (Widened QRS)",
    shortLabel: "Severe HyperK (Peri-Arrest)",
    category: "electrolyte_tox",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Bradycardia, flattened/absent P waves, widened QRS, and razor-sharp tented T waves — imminent sine-wave/VF arrest. Give IV calcium NOW!",
    keyClues: ["Flattened/absent P waves with widened QRS (> 120 ms)", "Tall narrow tented T waves + bradycardia", "IV calcium gluconate immediately, then insulin-dextrose + K+ removal"],
    defaultHr: 48,
  },
  {
    id: "hypokalemia",
    label: "Hypokalaemia (Flat T + U Waves)",
    shortLabel: "Hypokalaemia",
    category: "electrolyte_tox",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Mild ST depression, flattened T waves, and prominent U waves creating an apparently prolonged QU interval (risk of torsades de pointes).",
    keyClues: ["Flattened T waves with prominent positive U waves (best in V2–V3)", "Mild diffuse ST depression", "Replace K+ and Mg2+ promptly"],
    defaultHr: 76,
  },
  {
    id: "hypocalcemia_long_qt",
    label: "Hypocalcaemia (Long Flat ST / QTc)",
    shortLabel: "Hypocalcaemia",
    category: "electrolyte_tox",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Prolonged QTc caused specifically by a long flat isoelectric ST segment with a normal-width T wave arriving late.",
    keyClues: ["Long flat ST segment pushing a normal-shaped T wave late", "Distinct from broad/notched T waves of drug-induced LQTS", "Check ionised/corrected Ca2+, Mg2+, PTH"],
    defaultHr: 74,
  },
  {
    id: "hypercalcemia_short_qt",
    label: "Hypercalcaemia (Short QT)",
    shortLabel: "Hypercalcaemia",
    category: "electrolyte_tox",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Markedly shortened QTc with the T wave taking off almost immediately from the end of the QRS (absent ST segment).",
    keyClues: ["QTc < 340 ms with virtually absent ST segment", "Check serum calcium, PTH, malignancy/myeloma workup", "IV isotonic saline resuscitation"],
    defaultHr: 78,
  },
  {
    id: "drug_long_qt",
    label: "Prolonged QT (Drug / Congenital)",
    shortLabel: "Long QT (TdP Risk)",
    category: "electrolyte_tox",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "QTc > 500 ms with broad T waves (class IA/III antiarrhythmics, macrolides, haloperidol, ondansetron, congenital LQTS) — high risk of torsades de pointes.",
    keyClues: ["QT exceeds half the R–R interval with broad T waves", "Stop QT-prolonging drugs immediately", "Optimise K+ (> 4.0) and Mg2+ (> 2.0 mg/dL / 0.85 mmol/L)"],
    defaultHr: 58,
  },
  {
    id: "tca_toxicity",
    label: "TCA Overdose (Na-Channel Blockade)",
    shortLabel: "TCA Toxicity",
    category: "electrolyte_tox",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Sinus tachycardia, widened QRS (> 100 ms), terminal R wave in aVR > 3 mm, and prolonged QT — treat with IV sodium bicarbonate!",
    keyClues: ["Sinus tachycardia + wide QRS (> 100 ms = seizure risk; > 160 ms = arrhythmia risk)", "Prominent terminal R wave in aVR (> 3 mm, R/S > 0.7)", "IV sodium bicarbonate bolus to narrow QRS and alkalinise serum"],
    defaultHr: 126,
  },

  // Conduction & Chamber Enlargement
  {
    id: "lvh_strain",
    label: "LVH with Secondary Strain",
    shortLabel: "LVH + Strain",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Tall lateral R waves (I, aVL, V5–V6) + deep S in V1–V3 (Sokolow–Lyon ≥ 35 mm) with discordant V1–V3 concave ST↑ and lateral strain ST↓/T↓.",
    keyClues: ["S in V1 + R in V5/V6 ≥ 35 mm", "Asymmetric downsloping ST↓ and T↓ in I, aVL, V5–V6 ('strain')", "Discordant concave ST↑ in V1–V3 scales with S-wave depth (common STEMI mimic)"],
    defaultHr: 72,
  },
  {
    id: "rvh",
    label: "RVH (Pressure Overload)",
    shortLabel: "RVH",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Right axis deviation, dominant tall R wave in V1 (R ≥ S), deep S in V5–V6, and anterior RV strain T inversions.",
    keyClues: ["Right axis deviation (> +90°) + dominant R in V1", "Deep S waves in V5–V6 + T inversion V1–V3", "Consider pulmonary hypertension, mitral stenosis, pulmonary stenosis"],
    defaultHr: 82,
  },
  {
    id: "rvh_copd",
    label: "COPD / Cor Pulmonale Pattern",
    shortLabel: "COPD Pattern",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Low voltages, right axis, peaked P pulmonale in II, and poor R-wave progression in V1–V3 from hyperinflated lungs (don't confuse with old anterior MI!).",
    keyClues: ["Low QRS voltages + right axis deviation", "Peaked P waves in II (P pulmonale ≥ 2.5 mm)", "Poor precordial R-wave progression due to vertical displaced heart"],
    defaultHr: 88,
  },
  {
    id: "rae",
    label: "Right Atrial Enlargement (P Pulmonale)",
    shortLabel: "RAE",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Tall peaked P wave in II (≥ 2.5 mm) with prominent initial positive deflection in V1.",
    keyClues: ["P wave ≥ 2.5 mm tall in II, III, aVF", "Prominent initial positive P component in V1"],
    defaultHr: 80,
  },
  {
    id: "lae",
    label: "Left Atrial Enlargement (P Mitrale)",
    shortLabel: "LAE",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Broad notched P wave in II (≥ 120 ms) and deep wide terminal negative P wave in V1.",
    keyClues: ["Wide bifid P wave in II (≥ 3 small boxes)", "Terminal negative P in V1 ≥ 1 mm deep × 1 mm wide"],
    defaultHr: 72,
  },
  {
    id: "rbbb",
    label: "Right Bundle Branch Block (Complete)",
    shortLabel: "Complete RBBB",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "QRS ≥ 120 ms with rSR' ('rabbit ears') in V1–V2, wide slurred S wave in I & V6, and secondary T inversion in V1–V3.",
    keyClues: ["QRS ≥ 120 ms with rSR' in V1–V2", "Wide slurred S wave in I, aVL, V5–V6", "Note: RBBB does NOT mask STEMI ST changes"],
    defaultHr: 72,
  },
  {
    id: "lbbb",
    label: "Left Bundle Branch Block",
    shortLabel: "LBBB",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "QRS ≥ 120 ms, deep broad QS/rS in V1–V3, broad notched R in I/aVL/V5–V6, and appropriate discordant ST–T shifts.",
    keyClues: ["QRS ≥ 120 ms with broad monophasic R in I, aVL, V5–V6", "Deep QS in V1–V3 with DISCORDANT concave ST↑ (expected in LBBB!)", "Check Sgarbossa criteria if acute ischaemic pain"],
    defaultHr: 72,
  },
  {
    id: "lafb",
    label: "Left Anterior Fascicular Block",
    shortLabel: "LAFB",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Marked left axis deviation (−45° to −90°) with qR in I/aVL and rS in II/III/aVF (QRS < 120 ms).",
    keyClues: ["Left axis deviation (Lead I positive, Lead II negative)", "Small r, deep S in II, III, aVF (unlike old inferior MI Q waves)"],
    defaultHr: 72,
  },
  {
    id: "lpfb",
    label: "Left Posterior Fascicular Block",
    shortLabel: "LPFB",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Right axis deviation (> +90°) with rS in I/aVL and qR in II/III/aVF after excluding RVH/PE/lateral MI.",
    keyClues: ["Right axis deviation with narrow/borderline QRS", "rS in I & aVL, qR in III & aVF"],
    defaultHr: 74,
  },
  {
    id: "bifascicular",
    label: "Bifascicular Block (RBBB + LAFB)",
    shortLabel: "Bifascicular Block",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Complete RBBB combined with left anterior fascicular block — conduction relies solely on the left posterior fascicle.",
    keyClues: ["rSR' in V1 + QRS ≥ 120 ms", "Marked left axis deviation (negative Lead II)"],
    defaultHr: 66,
  },
  {
    id: "wpw",
    label: "Wolff–Parkinson–White (Pre-excitation)",
    shortLabel: "WPW Pattern",
    category: "conduction_chamber",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Short PR (< 120 ms), slurred QRS upstroke (delta wave), and widened QRS from accessory pathway ventricular pre-excitation.",
    keyClues: ["Short PR (< 120 ms) + slurred delta wave upstroke", "Wide QRS with discordant ST–T changes", "Avoid AV nodal blockers if patient develops pre-excited AF"],
    defaultHr: 76,
  },

  // Arrhythmias & AV Blocks
  {
    id: "sinus_tachy",
    label: "Sinus Tachycardia",
    shortLabel: "Sinus Tachycardia",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Regular narrow-complex tachycardia > 100/min with upright P wave before every QRS — always hunt for the underlying driver (sepsis, PE, hypovolaemia, pain, fever).",
    keyClues: ["Rate > 100/min with 1:1 upright sinus P before every QRS", "Treat the underlying physiological cause, not the rate"],
    defaultHr: 126,
  },
  {
    id: "sinus_brady",
    label: "Sinus Bradycardia",
    shortLabel: "Sinus Bradycardia",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Regular sinus rhythm < 60/min with 1:1 AV conduction — evaluate haemodynamics, medications (β-blocker/CCB/digoxin), electrolytes, and thyroid.",
    keyClues: ["Rate < 60/min with normal upright P before each QRS", "Benign in athletes/sleep; treat with atropine if symptomatic/unstable"],
    defaultHr: 48,
  },
  {
    id: "afib",
    label: "Atrial Fibrillation (Controlled)",
    shortLabel: "Atrial Fibrillation",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Irregularly irregular narrow-complex rhythm with absent P waves and fine fibrillatory baseline.",
    keyClues: ["Irregularly irregular R–R intervals", "No discrete P waves; undulating baseline best seen in V1", "Assess rate, reversible triggers, and CHA₂DS₂-VASc anticoagulation"],
    defaultHr: 86,
  },
  {
    id: "afib_rvr",
    label: "Atrial Fibrillation with RVR",
    shortLabel: "AF with RVR",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Rapid irregularly irregular narrow-complex tachycardia (> 120/min) with absent P waves and rate-related mild ST depression.",
    keyClues: ["Irregularly irregular fast ventricular rate (> 120/min)", "Absent P waves; assess haemodynamic stability first", "Unstable → synchronised DC cardioversion; stable → rate control + treat driver (sepsis/PE/thyroid)"],
    defaultHr: 142,
  },
  {
    id: "afib_slow_hyperk",
    label: "Slow AF with Hyperkalaemia",
    shortLabel: "Slow AF + HyperK",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Slow irregular ventricular response with widened QRS and tall tented T waves — check K+ and digoxin immediately!",
    keyClues: ["Absent P waves, slow irregular rate, wide QRS, tall peaked T waves", "Give IV calcium if hyperkalaemic"],
    defaultHr: 48,
  },
  {
    id: "preexcited_afib",
    label: "Pre-Excited AF (WPW + AF)",
    shortLabel: "Pre-Excited AF (WPW)",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "emergency",
    teachingSummary: "Very fast, irregularly irregular, broad-complex polymorphic tachycardia — AV nodal blockers (adenosine, verapamil, diltiazem, digoxin, amiodarone) can precipitate VF!",
    keyClues: ["FBI: Fast, Broad, Irregular with beat-to-beat QRS width variation", "NEVER give AV nodal blockers (adenosine/diltiazem/verapamil/β-blocker/digoxin)", "Urgent synchronised DC cardioversion (or IV procainamide if stable)"],
    defaultHr: 185,
  },
  {
    id: "aflutter_2_1",
    label: "Atrial Flutter (2:1 Block at 150/min)",
    shortLabel: "Atrial Flutter 2:1",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Regular narrow-complex tachycardia at ~150/min with 300/min inferior sawtooth flutter waves — any regular narrow tachycardia at 150 is 2:1 flutter until proven otherwise!",
    keyClues: ["Ventricular rate ≈ 150/min, atrial sawtooth ≈ 300/min (II, III, aVF)", "V1 shows discrete positive flutter deflections at 300/min", "Rate control + anticoagulation per AF guidelines"],
    defaultHr: 150,
  },
  {
    id: "aflutter_4_1",
    label: "Atrial Flutter (4:1 Block)",
    shortLabel: "Atrial Flutter 4:1",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Classic uninterrupted 300/min inferior sawtooth flutter baseline with 4:1 AV conduction (ventricular rate 75/min).",
    keyClues: ["4 sawtooth flutter waves per QRS in Lead II", "No isoelectric baseline between inferior flutter waves"],
    defaultHr: 75,
  },
  {
    id: "aflutter_var",
    label: "Atrial Flutter (Variable Block)",
    shortLabel: "Flutter (Variable)",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Sawtooth 300/min atrial activity conducting irregularly (2:1, 3:1, 4:1) — irregular pulse that is flutter, not AF.",
    keyClues: ["Irregularly grouped beats over a regular 300/min sawtooth baseline"],
    defaultHr: 112,
  },
  {
    id: "svt_avnrt",
    label: "SVT (AVNRT)",
    shortLabel: "SVT (AVNRT)",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Regular narrow-complex tachycardia ~180/min with absent/buried P waves (pseudo-r' in V1, pseudo-S in II). Modified Valsalva → IV adenosine.",
    keyClues: ["Regular narrow QRS at 160–220/min", "Retrograde P buried at end of QRS (pseudo-r' in V1)", "Vagal manoeuvres → IV adenosine (or DC cardioversion if unstable)"],
    defaultHr: 180,
  },
  {
    id: "svt_avrt",
    label: "SVT (Orthodromic AVRT)",
    shortLabel: "SVT (AVRT)",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "emergency",
    teachingSummary: "Regular narrow-complex tachycardia with visible retrograde P waves shortly after each QRS (short RP > 70 ms).",
    keyClues: ["Regular narrow tachycardia ~175/min", "Retrograde inverted P wave visible in early ST segment"],
    defaultHr: 174,
  },
  {
    id: "atach",
    label: "Focal Atrial Tachycardia",
    shortLabel: "Atrial Tachycardia",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Regular narrow tachycardia driven by an ectopic atrial focus (abnormal P axis/morphology before every QRS with isoelectric baseline).",
    keyClues: ["Abnormal P wave before every QRS with flat baseline between P waves"],
    defaultHr: 158,
  },
  {
    id: "mat",
    label: "Multifocal Atrial Tachycardia (MAT)",
    shortLabel: "MAT (COPD)",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Irregular tachycardia > 100/min with ≥ 3 distinct P-wave morphologies and varying PR intervals — classic in severe COPD/hypoxia.",
    keyClues: ["≥ 3 distinct P morphologies on the same lead, irregular R–R", "Treat underlying hypoxia/COPD/electrolytes; avoid cardioversion"],
    defaultHr: 122,
  },
  {
    id: "bigeminy",
    label: "Ventricular Bigeminy",
    shortLabel: "Ventricular Bigeminy",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Every normal sinus beat is paired with a wide premature ventricular complex — check K+, Mg2+, digoxin, and ischaemia.",
    keyClues: ["Alternating normal sinus beat and wide ectopic PVC", "Check electrolytes (K+, Mg2+) and myocardial ischaemia"],
    defaultHr: 74,
  },
  {
    id: "vtach",
    label: "Monomorphic Ventricular Tachycardia",
    shortLabel: "VTach",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Regular broad-complex tachycardia > 150/min with AV dissociation — assume VT in any structural heart disease; NEVER give verapamil!",
    keyClues: ["Regular wide QRS complexes (~175/min)", "Independent P waves marching through (AV dissociation)", "Pulseless → defibrillate; unstable → DC cardioversion; stable → IV amiodarone"],
    defaultHr: 176,
  },
  {
    id: "torsades",
    label: "Torsades de Pointes",
    shortLabel: "Torsades de Pointes",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "emergency",
    teachingSummary: "Polymorphic VT with QRS amplitude waxing and waning ('twisting around the points') in the setting of a prolonged QT — give IV magnesium sulfate!",
    keyClues: ["Fast irregular polymorphic wide QRS twisting around baseline", "IV MgSO₄ 2 g immediately (defibrillate if pulseless/sustained)"],
    defaultHr: 225,
  },
  {
    id: "vfib",
    label: "Ventricular Fibrillation",
    shortLabel: "VFib (Arrest)",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "emergency",
    teachingSummary: "Chaotic, irregular ventricular electrical activity with zero organised QRS complexes — immediate CPR and unsynchronised defibrillation!",
    keyClues: ["Chaotic undulating waves of varying amplitude and frequency", "Immediate high-quality CPR + defibrillation"],
    defaultHr: 0,
  },
  {
    id: "asystole",
    label: "Asystole",
    shortLabel: "Asystole",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "emergency",
    teachingSummary: "Flat line with no ventricular activity — confirm in two leads and check pulse/connections, then start non-shockable arrest algorithm (CPR + adrenaline).",
    keyClues: ["Absent QRS complexes across leads", "Check leads/gain/pulse; CPR + IV adrenaline (do NOT shock)"],
    defaultHr: 0,
  },
  {
    id: "av_block_1",
    label: "First-Degree AV Block",
    shortLabel: "1° AV Block",
    category: "rhythm",
    benign: true,
    defaultLayout: "12_lead",
    triageTier: "benign_variant",
    mimics: "High-Grade AV Block",
    teachingSummary: "Fixed prolonged PR interval > 200 ms with every P wave conducting 1:1 — usually benign (vagal tone, AV nodal drugs, ageing).",
    keyClues: ["PR constant > 200 ms (here 280 ms)", "Every single P wave is followed by a QRS (no dropped beats)"],
    defaultHr: 68,
  },
  {
    id: "mobitz_1",
    label: "2° AV Block — Mobitz I (Wenckebach)",
    shortLabel: "Mobitz I (Wenckebach)",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Progressive PR prolongation until one P wave fails to conduct, producing grouped beats with a pause shorter than 2 × P–P.",
    keyClues: ["PR gets progressively longer before the dropped QRS", "Grouped beating; narrow QRS; usually AV nodal (inferior MI, β-blockers, vagal)"],
    defaultHr: 58,
  },
  {
    id: "mobitz_2",
    label: "2° AV Block — Mobitz II",
    shortLabel: "Mobitz II AV Block",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "emergency",
    teachingSummary: "Rock-steady P–P and PR intervals with sudden unexpected dropped QRS complexes (usually wide QRS) — infranodal His–Purkinje disease needing pacing!",
    keyClues: ["Constant PR interval before and after the dropped beat", "Constant P–P interval (rules out vagal block!) and usually wide QRS", "High risk of sudden progression to complete heart block → pacing"],
    defaultHr: 56,
  },
  {
    id: "av_block_2_1",
    label: "2:1 AV Block",
    shortLabel: "2:1 AV Block",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "emergency",
    teachingSummary: "Every second P wave fails to conduct — cannot distinguish Mobitz I vs II from ratio alone; wide QRS favours infranodal block requiring pacing.",
    keyClues: ["Regular atrial rate with 2 P waves for every 1 QRS", "Evaluate QRS width, symptoms, and reversible causes"],
    defaultHr: 42,
  },
  {
    id: "complete_heart_block",
    label: "3° Complete Heart Block",
    shortLabel: "Complete Heart Block",
    category: "rhythm",
    benign: false,
    defaultLayout: "12_lead",
    triageTier: "emergency",
    teachingSummary: "Complete AV dissociation: regular P waves march through an independent slow regular escape rhythm with zero captured beats.",
    keyClues: ["Regular P–P and regular slow R–R with completely varying PR intervals", "No P wave ever conducts (zero capture beats)", "Transcutaneous/transvenous pacing + senior cardiology"],
    defaultHr: 36,
  },
  {
    id: "paced_vvi",
    label: "Ventricular Paced Rhythm (VVI)",
    shortLabel: "Ventricular Paced",
    category: "rhythm",
    benign: true,
    defaultLayout: "rhythm_strip",
    triageTier: "benign_variant",
    mimics: "Ventricular Tachycardia / LBBB",
    teachingSummary: "Sharp vertical pacing spike preceding every wide LBBB-morphology QRS complex with appropriate 100% capture.",
    keyClues: ["Narrow vertical pacing spike immediately before each wide QRS", "LBBB morphology (RV apical pacing) with discordant ST–T"],
    defaultHr: 70,
  },
  {
    id: "junctional_escape",
    label: "Junctional Escape Rhythm",
    shortLabel: "Junctional Escape",
    category: "rhythm",
    benign: false,
    defaultLayout: "rhythm_strip",
    triageTier: "chronic_or_non_emergent",
    teachingSummary: "Slow regular narrow-complex backup rhythm (40–60/min) with absent or inverted P waves when the sinus node fails.",
    keyClues: ["Regular narrow QRS at 40–60/min without preceding upright sinus P waves"],
    defaultHr: 46,
  },
  {
    id: "aivr",
    label: "Accelerated Idioventricular Rhythm (AIVR)",
    shortLabel: "AIVR (Reperfusion)",
    category: "rhythm",
    benign: true,
    defaultLayout: "rhythm_strip",
    triageTier: "benign_variant",
    mimics: "Ventricular Tachycardia",
    teachingSummary: "Regular wide-complex rhythm at 60–100/min ('slow VT') — classic benign reperfusion rhythm after STEMI PCI; do NOT suppress with antiarrhythmics!",
    keyClues: ["Wide ventricular complexes at 60–100/min (too slow for VT!)", "Benign self-limiting sign of coronary reperfusion — observe only"],
    defaultHr: 72,
  },
];

export const CASCADE_ECG_MAP: Record<CascadeEcgId, CascadeEcgCatalogEntry> = Object.fromEntries(
  CASCADE_ECG_CATALOG.map((e) => [e.id, e]),
) as Record<CascadeEcgId, CascadeEcgCatalogEntry>;

export const BENIGN_NORMAL_VARIANTS: CascadeEcgId[] = CASCADE_ECG_CATALOG.filter(
  (e) => e.category === "normal_variant" && e.id !== "normal_sinus",
).map((e) => e.id);

export const TECHNICAL_TRAPS: CascadeEcgId[] = CASCADE_ECG_CATALOG.filter(
  (e) => e.category === "technical_trap",
).map((e) => e.id);

// ---------------------------------------------------------------------------------------------
// 5. Signal Evaluator (Regular Dipole + Rhythm-Synchronized Dipole + Artefacts)

/** Rhythm events behind a model's tracing, or undefined when it is one regularly repeating beat. */
export function rhythmTrackFor(m: CascadeEcgModel, durMs: number): RhythmTrack | undefined {
  if (m.customRhythm) return m.customRhythm;
  return m.rhythmId ? makeRhythm(m.rhythmId, durMs, 11, m.hr > 0 ? m.hr : undefined) : undefined;
}

/** QRS onset of the first beat when a model has no rhythm track (later beats follow every `rr`). */
export const FIRST_QRS_MS = 140;

/** Rhythms drawn from a strip shape scaled per lead, which no single electrical vector describes. */
function isStripProjected(m: CascadeEcgModel, track: RhythmTrack): boolean {
  return (
    track.base === "vf" ||
    track.base === "vfl" ||
    track.base === "asys" ||
    m.rhythmId === "tdp" ||
    m.rhythmId === "vt" ||
    m.rhythmId === "paced" ||
    m.rhythmId === "aivr" ||
    m.rhythmId === "vesc" ||
    m.customRhythm?.base === "af" // pre-excited AF
  );
}

/**
 * The heart's net electrical vector (mV) over a whole tracing, before any lead sees it. Lead swaps and artefact
 * are recording problems, so they are deliberately absent. Null for the strip-projected rhythms.
 */
export function heartVectorFn(m: CascadeEcgModel, track?: RhythmTrack): ((tMs: number) => Vec3) | null {
  const scale = m.scale ?? 1;
  if (!track) {
    const rr = m.rr;
    return (tMs) => {
      const out: Vec3 = [0, 0, 0];
      const firstK = Math.floor((tMs - 650) / rr) - 1;
      const lastK = Math.ceil((tMs + 250) / rr) + 1;
      for (let k = firstK; k <= lastK; k++) {
        const tt = tMs - FIRST_QRS_MS - k * rr;
        if (tt <= -220 || tt >= rr + 560) continue;
        const amp = (m.alternans && Math.abs(k) % 2 === 1 ? m.alternans : 1) * scale;
        const v = beatDipole(m, tt);
        out[0] += v[0] * amp;
        out[1] += v[1] * amp;
        out[2] += v[2] * amp;
      }
      return out;
    };
  }
  if (isStripProjected(m, track)) return null;

  const pvcModel = buildModel({ cond: ["lbbb"], hr: m.hr });
  pvcModel.qrsd = 148;
  pvcModel.t.v = [-0.45, -0.32, 0.45];
  const noPModel: CascadeEcgModel = { ...m, af: true };
  const pOnlyModel: CascadeEcgModel = {
    ...m,
    af: false,
    qrs: [],
    st: [0, 0, 0],
    t: { v: [0, 0, 0], t: 240, s: 40 },
    t2: undefined,
    j: null,
    u: 0,
    prDep: 0,
    ta: undefined,
  };
  return (tMs) => {
    const out: Vec3 = [0, 0, 0];
    const add = (v: Vec3, k: number) => {
      out[0] += v[0] * k;
      out[1] += v[1] * k;
      out[2] += v[2] * k;
    };
    for (const a of track.A) {
      const dt = tMs - a.t;
      if (a.k === "f" || dt < -60 || dt > 130) continue;
      // `a.t` is the P-wave onset, which sits at -pr in the beat model.
      add(beatDipole(pOnlyModel, dt - pOnlyModel.pr), (a.k === "pe" ? -0.85 : 1) * scale);
    }
    track.V.forEach((q, i) => {
      const dt = tMs - q.t;
      if (dt < -60 || dt > 580) return;
      const amp = q.amp ?? (m.alternans && i % 2 === 1 ? m.alternans : 1);
      const ectopic = q.k === "pvc" || q.k === "pvcq" || q.k === "vt";
      add(beatDipole(ectopic ? pvcModel : noPModel, dt), amp * scale);
    });
    return out;
  };
}

/** The direction a recorded lead really looks along, after any lead swap in the model. */
export function leadAxis(m: CascadeEcgModel, leadName: LeadName): Vec3 {
  const remap = m.leadMap?.[leadName];
  const L = remap?.vec ?? LEADS[remap?.lead ?? leadName];
  return remap?.inv ? [-L[0], -L[1], -L[2]] : L;
}

/** Voltage (mV) drawn for a lead at each moment of the tracing. */
export function leadSignalFn(m: CascadeEcgModel, leadName: LeadName, rhythmTrack?: RhythmTrack): (tMs: number) => number {
  const L = leadAxis(m, leadName);
  const vector = heartVectorFn(m, rhythmTrack);

  if (!vector) {
    const track = rhythmTrack!;
    const remap = m.leadMap?.[leadName];
    const inv = remap?.inv ? -1 : 1;
    // Project lead polarity across all 12 leads so VT/VF/TdP/pre-excited AF look authentic across leads.
    const proj = dot(remap?.vec ?? LEADS[remap?.lead ?? leadName], [0.45, 0.72, -0.35]);
    const leadWeight = Math.abs(proj) < 0.2 ? (leadName === "aVR" ? -0.75 : 0.45) : proj;
    const stripLead: "II" | "V1" = leadName === "V1" || leadName === "V2" ? "V1" : "II";
    return (tMs) => {
      const base = stripSignal(track, stripLead, tMs);
      return (stripLead === "V1" ? base : base * leadWeight) * inv * (m.scale ?? 1);
    };
  }

  if (!rhythmTrack) return (tMs) => addArtefact(dot(vector(tMs), L), m.artefact, leadName, tMs);

  const fibAmp = leadName === "V1" ? 0.085 : leadName === "II" || leadName === "III" || leadName === "aVF" ? 0.05 : 0.032;
  return (tMs) => {
    if (rhythmTrack.blank?.some(([b0, b1]) => tMs >= b0 && tMs <= b1)) return 0;
    let v = dot(vector(tMs), L);
    if (rhythmTrack.wander) {
      v += rhythmTrack.wander * (Math.sin(tMs / 1350) + 0.55 * Math.sin(tMs / 710 + 1.4));
    }
    if (rhythmTrack.base === "af") {
      v += fibAmp * (Math.sin(tMs / 22) + 0.7 * Math.sin(tMs / 15 + 1.7) + 0.4 * Math.sin(tMs / 33 + 0.5));
    } else if (rhythmTrack.base === "flutter") {
      const ph = (((tMs % 200) + 200) % 200) / 200;
      if (leadName === "V1") v += 0.14 * gauss(ph, 0.3, 0.12) - 0.05;
      else v += dot(L, [0.05, 1, 0]) * (-0.17 * (1 - ph) + 0.08 * Math.sin(6.28 * ph));
    }
    // Retrograde P waves in AVNRT / AVRT
    for (const q of rhythmTrack.V) {
      const dt = tMs - q.t;
      if (q.rp && dt >= -60 && dt <= 580) v += (leadName === "V1" ? 0.12 : -0.11 * dot(L, [0.3, 0.9, 0])) * gauss(dt, 62 + q.rp, 17);
    }
    return addArtefact(v, m.artefact, leadName, tMs);
  };
}

/** What the Lead Inspector may state about a tracing: the drawn beats, never the normal beat underneath them. */
export interface TraceIntervals {
  qrs: string;
  pr: string;
  axis: string;
}

export function traceIntervals(m: CascadeEcgModel): TraceIntervals {
  const track = rhythmTrackFor(m, 10500);
  const beatQrs = `${Math.round(m.qrsd)} ms`;
  if (!track) return { qrs: beatQrs, pr: m.af ? "—" : `${Math.round(m.pr)} ms`, axis: `${frontalAxis(m)}°` };
  if (!track.V.length) return { qrs: "not measurable", pr: "—", axis: "not measurable" };
  if (isStripProjected(m, track)) {
    const wide = m.rhythmId === "tdp" ? "wide, twisting" : m.customRhythm ? "wide, varies" : "about 150 ms";
    // These beats lead to no fixed axis in the simulation: the strip shape is only scaled into each lead.
    return { qrs: wide, pr: "—", axis: "not measurable" };
  }
  // PR only counts for beats an atrial wave actually conducted to; dissociated and junctional beats have none.
  const prs = track.V.flatMap((v) => {
    const a = v.a == null ? undefined : track.A[v.a];
    return a && a.k !== "f" && !a.blocked ? [Math.round(v.t - a.t)] : [];
  });
  const lo = Math.min(...prs);
  const hi = Math.max(...prs);
  const pr = !prs.length ? "—" : hi - lo < 10 ? `${lo} ms` : `${lo}–${hi} ms`;
  return { qrs: beatQrs, pr, axis: `${frontalAxis(m)}°` };
}

/** Deflections (mV) for one lead of the tracing as drawn. Null where that wave can't be measured. */
export function measureDrawnLead(m: CascadeEcgModel, leadName: LeadName): { r: number | null; s: number | null; st: number | null; t: number | null } {
  const track = rhythmTrackFor(m, 10500);
  if (!track || !isStripProjected(m, track)) {
    const { r, s, st, t } = measureLead(m, leadName);
    return { r, s, st, t };
  }
  // Fast or chaotic broad rhythms: no isoelectric ST or separate T. Torsades and VF have no steady QRS height either.
  if (!track.V.length || m.rhythmId === "tdp" || m.customRhythm) return { r: null, s: null, st: null, t: null };
  const sig = leadSignalFn(m, leadName, track);
  const start = track.V[Math.min(2, track.V.length - 1)].t;
  let r = 0;
  let s = 0;
  for (let t = start; t <= start + 150; t += 2) {
    const v = sig(t);
    if (v > r) r = v;
    if (v < s) s = v;
  }
  return { r, s, st: null, t: null };
}

function addArtefact(v: number, artefact: CascadeEcgModel["artefact"], leadName: LeadName, tMs: number): number {
  if (!artefact) return v;
  if (artefact === "wander") {
    return v + 0.065 * Math.sin(tMs / 1100) + 0.035 * Math.sin(tMs / 34) * Math.sin(tMs / 420);
  }
  if (artefact === "tremor") {
    const tremorGain = leadName === "II" ? 0.02 : leadName === "V1" || leadName === "I" || leadName === "aVL" ? 0.18 : 0.08;
    return v + tremorGain * Math.sin(tMs / 32) * (0.8 + 0.2 * Math.sin(tMs / 300));
  }
  if (artefact === "movement_vt") {
    const env = tMs > 1800 && tMs < 5600 ? Math.sin((Math.PI * (tMs - 1800)) / 3800) : 0;
    return v + env * 1.05 * Math.sin(tMs / 55 + Math.sin(tMs / 400));
  }
  return v;
}

// ---------------------------------------------------------------------------------------------
// 6. Pure-SVG Paper & Tracing Renderers (Zero DOM!)

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderEcgPaperGrid(x0: number, y0: number, w: number, h: number, pxPerMm: number): string {
  const minor: string[] = [];
  const major: string[] = [];
  const cols = Math.floor(w / pxPerMm);
  const rows = Math.floor(h / pxPerMm);
  for (let i = 0; i <= cols; i++) {
    const x = (x0 + i * pxPerMm).toFixed(1);
    const cmd = `M${x} ${y0.toFixed(1)}V${(y0 + h).toFixed(1)}`;
    if (i % 5 === 0) major.push(cmd);
    else minor.push(cmd);
  }
  for (let j = 0; j <= rows; j++) {
    const y = (y0 + j * pxPerMm).toFixed(1);
    const cmd = `M${x0.toFixed(1)} ${y}H${(x0 + w).toFixed(1)}`;
    if (j % 5 === 0) major.push(cmd);
    else minor.push(cmd);
  }
  return [
    `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fff8f8"/>`,
    minor.length ? `<path d="${minor.join("")}" fill="none" stroke="#f7c8ce" stroke-width="0.6"/>` : "",
    major.length ? `<path d="${major.join("")}" fill="none" stroke="#e88a96" stroke-width="0.95"/>` : "",
  ].join("");
}

function renderCalPulse(x: number, baseY: number, pxPerMm: number, gainMmPerMv: number): string {
  const h = gainMmPerMv * pxPerMm;
  const w = 5 * pxPerMm;
  const d = `M${x.toFixed(1)} ${baseY.toFixed(1)} h${(pxPerMm * 1.4).toFixed(1)} v${(-h).toFixed(1)} h${w.toFixed(1)} v${h.toFixed(1)} h${(pxPerMm * 1.4).toFixed(1)}`;
  return `<path d="${d}" fill="none" stroke="#111827" stroke-width="1.45" stroke-linejoin="miter"/>`;
}

function renderTracePath(
  fn: (tMs: number) => number,
  x0: number,
  baseY: number,
  tStart: number,
  tEnd: number,
  pxPerMs: number,
  pxPerMv: number,
  stepMs = 4,
  strokeWidth = 1.45,
): string {
  const cmds: string[] = [];
  let first = true;
  let previous=0,peakStep=0,low=Infinity,high=-Infinity
  if(!(stepMs>0&&tEnd>tStart&&pxPerMs>0&&pxPerMv>0&&Number.isFinite(tEnd))) throw Error("Invalid ECG timebase")
  for (let t = tStart; t < tEnd + stepMs; t += stepMs) {
    const tc = Math.min(t, tEnd);
    const x = x0 + (tc - tStart) * pxPerMs;
    const raw = fn(tc);
    if(!Number.isFinite(raw)||!Number.isFinite(x)) throw Error("Invalid ECG sample")
    if(!first) peakStep=Math.max(peakStep,Math.abs(raw-previous))
    previous=raw
    const y = baseY - raw * pxPerMv;
    low=Math.min(low,y)
    high=Math.max(high,y)
    cmds.push(`${first ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`);
    first = false;
    if (tc >= tEnd) break;
  }
  if(cmds.length<2||!Number.isFinite(low+high))throw Error("Incomplete ECG segment")
  return `<path data-min="${low}" data-max="${high}" data-jump="${peakStep}" d="${cmds.join(" ")}" fill="none" stroke="#111827" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export interface Render12LeadOptions {
  title?: string;
  speedMmPerSec?: 25 | 50;
  gainMmPerMv?: 5 | 10 | 20;
  rightAndPosterior?: boolean;
  showPaperGrid?: boolean;
  /** Optional rhythm strip lead at bottom (default II). */
  rhythmLead?: LeadName;
  /** Highlight ST shifts (for debrief / educational views ONLY — never in blinded Ward mode!). */
  highlightSt?: boolean;
  /** Selected lead to highlight in interactive viewer. */
  selectedLead?: LeadName | null;
}

export interface LeadCellBox {
  lead: LeadName;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const STANDARD_12_LAYOUT: LeadName[][] = [
  ["I", "aVR", "V1", "V4"],
  ["II", "aVL", "V2", "V5"],
  ["III", "aVF", "V3", "V6"],
];

export const RIGHT_POSTERIOR_12_LAYOUT: LeadName[][] = [
  ["I", "aVR", "V1", "V4R"],
  ["II", "aVL", "V2", "V8"],
  ["III", "aVF", "V3", "V6"],
];

export function compute12LeadCellBoxes(opts: Render12LeadOptions = {}): { width: number; height: number; topY: number; cells: LeadCellBox[] } {
  const width = 960;
  const topY = opts.title ? 30 : 0;
  const rowH = Math.max(112, (opts.gainMmPerMv??10)*16);
  const stripH = rowH;
  const footH = 22;
  const height = topY + rowH * 3 + stripH + footH;
  const calMargin = 34;
  const colW = (width - calMargin) / 4;
  const layout = opts.rightAndPosterior ? RIGHT_POSTERIOR_12_LAYOUT : STANDARD_12_LAYOUT;
  const cells: LeadCellBox[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      cells.push({
        lead: layout[r][c],
        x: calMargin + c * colW,
        y: topY + r * rowH,
        w: colW,
        h: rowH,
      });
    }
  }
  return { width, height, topY, cells };
}

/** Renders a hospital-grade 12-lead ECG (3×4 grid + full-width Lead II rhythm strip) as a pure SVG string. */
export function renderCascade12LeadSvg(
  modelOrId: CascadeEcgModel | CascadeEcgId,
  opts: Render12LeadOptions = {},
): string {
  const m = typeof modelOrId === "string" ? buildNamedCascadeModel(modelOrId) : modelOrId;
  const speed = opts.speedMmPerSec ?? 25;
  const gain = opts.gainMmPerMv ?? 10;
  const rhythmLead = opts.rhythmLead ?? "II";
  const showGrid = opts.showPaperGrid !== false;

  const { width, height, topY } = compute12LeadCellBoxes(opts);
  const rowH = Math.max(112, (opts.gainMmPerMv??10)*16);
  const stripH = rowH;
  const calMargin = 34;
  const colW = (width - calMargin) / 4;
  const gridH = rowH * 3 + stripH;

  // Paper scale: 1 mm = 4 px → 5 mm big box = 20 px.
  // At 25 mm/s: 1 big box = 200 ms → pxPerMs = 20 / 200 = 0.1 px/ms.
  // At 50 mm/s: 1 big box = 100 ms → pxPerMs = 20 / 100 = 0.2 px/ms.
  const pxPerMm = 4;
  const pxPerMs = (speed * pxPerMm) / 1000;
  const pxPerMv = gain * pxPerMm;
  const colDurMs = colW / pxPerMs; // ~2315 ms at 25 mm/s
  const stripDurMs = (width - calMargin - 6) / pxPerMs; // ~9.2 s at 25 mm/s

  // Build synchronized rhythm track if the model has a rhythm template or custom track
  const track = rhythmTrackFor(m, Math.max(10500, stripDurMs + 800));

  const parts: string[] = [];

  if (opts.title) {
    parts.push(`<rect x="0" y="0" width="${width}" height="${topY}" fill="#ffffff"/>`);
    parts.push(
      `<text x="14" y="20" font-size="13" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, sans-serif">${escXml(opts.title)}</text>`,
    );
  }

  if (showGrid) {
    parts.push(renderEcgPaperGrid(0, topY, width, gridH, pxPerMm));
  } else {
    parts.push(`<rect x="0" y="${topY}" width="${width}" height="${gridH}" fill="#ffffff"/>`);
  }

  // Calibration pulses for the 3 lead rows + rhythm strip row
  for (let r = 0; r < 3; r++) {
    const baseY = topY + r * rowH + rowH * 0.54;
    parts.push(renderCalPulse(4, baseY, pxPerMm, gain));
  }
  const stripTopY = topY + rowH * 3;
  const stripBaseY = stripTopY + stripH * 0.54;
  parts.push(renderCalPulse(4, stripBaseY, pxPerMm, gain));

  // Render the 12 lead cells (each column advances synchronously in time, just like a real 12-lead printer!)
  const layout = opts.rightAndPosterior ? RIGHT_POSTERIOR_12_LAYOUT : STANDARD_12_LAYOUT;
  for (let r = 0; r < 3; r++) {
    const rowY = topY + r * rowH;
    const baseY = rowY + rowH * 0.54;
    for (let c = 0; c < 4; c++) {
      const ld = layout[r][c];
      const cellX = calMargin + c * colW;
      const tStart = c * colDurMs;
      const tEnd = tStart + colDurMs;
      const sig = leadSignalFn(m, ld, track);

      if (opts.highlightSt) {
        const me = measureLead(m, ld);
        if (Math.abs(me.st) >= 0.1) {
          parts.push(
            `<rect x="${(cellX + 1).toFixed(1)}" y="${(rowY + 1).toFixed(1)}" width="${(colW - 2).toFixed(1)}" height="${(rowH - 2).toFixed(1)}" fill="${me.st > 0 ? "rgba(220,38,38,0.08)" : "rgba(37,99,235,0.08)"}" stroke="${me.st > 0 ? "#dc2626" : "#2563eb"}" stroke-width="1.4" rx="2"/>`,
          );
        }
      }
      if (opts.selectedLead === ld) {
        parts.push(
          `<rect x="${(cellX + 1).toFixed(1)}" y="${(rowY + 1).toFixed(1)}" width="${(colW - 2).toFixed(1)}" height="${(rowH - 2).toFixed(1)}" fill="rgba(14,165,233,0.11)" stroke="#0284c7" stroke-width="1.8" rx="3"/>`,
        );
      }

      if (c > 0) {
        parts.push(
          `<line x1="${cellX.toFixed(1)}" y1="${(rowY + 10).toFixed(1)}" x2="${cellX.toFixed(1)}" y2="${(rowY + rowH - 8).toFixed(1)}" stroke="#b91c1c" stroke-opacity="0.35" stroke-width="1" stroke-dasharray="3 3"/>`,
        );
      }

      const trace=renderTracePath(sig,cellX,baseY,tStart,tEnd,pxPerMs,pxPerMv,speed===50?2.5:4,1.4);
      parts.push(`<svg x="${cellX}" y="${rowY}" width="${colW}" height="${rowH}" viewBox="${cellX} ${rowY} ${colW} ${rowH}" overflow="hidden">${trace}</svg>`);
      const bounds=trace.match(/data-min="([^"]+)" data-max="([^"]+)" data-jump="([^"]+)"/)
      if(bounds&&(+bounds[1]<rowY||+bounds[2]>rowY+rowH||+bounds[3]>2)){
        parts.push(`<text x="${cellX+colW-5}" y="${rowY+16}" text-anchor="end" font-size="11" fill="#991b1b">Check at lower gain</text>`)
      }
      if(c) parts.push(`<path d="M${cellX} ${baseY-9}v18" stroke="#be123c" stroke-width="2"/>`);
      parts.push(
        `<text x="${(cellX + 6).toFixed(1)}" y="${(rowY + 17).toFixed(1)}" paint-order="stroke" stroke="white" stroke-width="3" font-size="12" font-weight="700" fill="#1e293b" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escXml(ld)}</text>`,
      );
    }
  }

  // Divider above rhythm strip
  parts.push(`<line x1="0" y1="${stripTopY}" x2="${width}" y2="${stripTopY}" stroke="#e11d48" stroke-opacity="0.45" stroke-width="1.1"/>`);

  // Full-width Lead II rhythm strip
  const rhythmSig = leadSignalFn(m, rhythmLead, track);
  parts.push(renderTracePath(rhythmSig, calMargin + 2, stripBaseY, 0, stripDurMs, pxPerMs, pxPerMv, speed === 50 ? 2.5 : 4, 1.45));
  parts.push(
    `<text x="${calMargin + 6}" y="${stripTopY + 17}" font-size="12" font-weight="700" fill="#1e293b" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escXml(rhythmLead)} (Rhythm Strip)</text>`,
  );

  // Clean calibration footer bar (never leaks diagnosis!)
  const footY = topY + gridH;
  parts.push(`<rect x="0" y="${footY}" width="${width}" height="22" fill="#fff1f2"/>`);
  parts.push(`<line x1="0" y1="${footY}" x2="${width}" y2="${footY}" stroke="#fda4af" stroke-width="1"/>`);
  parts.push(
    `<text x="12" y="${footY + 15}" font-size="11" font-weight="600" fill="#475569" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${speed} mm/s · ${gain} mm/mV · 0.05–150 Hz · Standard 12-Lead${opts.rightAndPosterior ? " (V4R/V8)" : ""}</text>`,
  );
  parts.push(
    `<text x="${width - 12}" y="${footY + 15}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">1 large box = ${speed === 50 ? "0.10 s" : "0.20 s"} · ${5/gain} mV</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${parts.join("")}</svg>`;
}

export interface RenderStripOptions {
  title?: string;
  leads?: LeadName[];
  /** Optional display label override for single-lead compatibility (e.g. "Lead II" or "Lead V3"). */
  leadLabel?: string;
  seconds?: number;
  speedMmPerSec?: 25 | 50;
  gainMmPerMv?: 5 | 10 | 20;
  showPaperGrid?: boolean;
  /** Reveal hidden QRS complex vertical markers (for artefact drills). */
  revealQrsMarkers?: boolean;
}

/** Renders a 1-lead or 2-lead Cascade ECG rhythm strip on pink ECG paper as a pure SVG string. */
export function renderCascadeRhythmStripSvg(
  modelOrId: CascadeEcgModel | CascadeEcgId,
  opts: RenderStripOptions = {},
): string {
  const m = typeof modelOrId === "string" ? buildNamedCascadeModel(modelOrId) : modelOrId;
  const leads: LeadName[] = opts.leads && opts.leads.length ? opts.leads : ["II"];
  const speed = opts.speedMmPerSec ?? 25;
  const gain = opts.gainMmPerMv ?? 10;
  const seconds = Math.max(2, Math.min(10, opts.seconds ?? 5));
  const showGrid = opts.showPaperGrid !== false;

  const width = 820;
  const topY = opts.title ? 30 : 0;
  const rowH = Math.max(leads.length > 1 ? 124 : 180, Math.ceil(4.7*gain*774/(seconds*speed)));
  const gridH = rowH * leads.length;
  const footH = 22;
  const height = topY + gridH + footH;

  const calMargin = 38;
  const traceW = width - calMargin - 8;
  const totalMmX = seconds * speed;
  const pxPerMm = traceW / totalMmX;
  const pxPerMs = traceW / (seconds * 1000);
  const pxPerMv = gain * pxPerMm;

  const track = rhythmTrackFor(m, seconds * 1000 + 800);

  const parts: string[] = [];

  if (opts.title) {
    parts.push(`<rect x="0" y="0" width="${width}" height="${topY}" fill="#ffffff"/>`);
    parts.push(
      `<text x="14" y="20" font-size="13" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, sans-serif">${escXml(opts.title)}</text>`,
    );
  }

  if (showGrid) {
    parts.push(renderEcgPaperGrid(0, topY, width, gridH, pxPerMm));
  } else {
    parts.push(`<rect x="0" y="${topY}" width="${width}" height="${gridH}" fill="#ffffff"/>`);
  }

  leads.forEach((ld, idx) => {
    const y0 = topY + idx * rowH;
    const baseY = y0 + rowH * 0.54;
    if (idx > 0) {
      parts.push(`<line x1="0" y1="${y0}" x2="${width}" y2="${y0}" stroke="#e11d48" stroke-opacity="0.4" stroke-width="1"/>`);
    }
    parts.push(renderCalPulse(5, baseY, pxPerMm, gain));
    const sig = leadSignalFn(m, ld, track);
    parts.push(renderTracePath(sig, calMargin, baseY, 0, seconds * 1000, pxPerMs, pxPerMv, 3, 1.55));
    const labelText = leads.length === 1 && opts.leadLabel ? opts.leadLabel : ld;
    parts.push(
      `<text x="${calMargin + 6}" y="${y0 + 18}" font-size="12" font-weight="700" fill="#1e293b" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escXml(labelText)}</text>`,
    );
  });

  // Optional QRS markers (used when revealing hidden normal sinus QRS inside tremor/movement artefact)
  if (opts.revealQrsMarkers) {
    const durMs = seconds * 1000;
    const qrsTimes: number[] = [];
    if (track) {
      for (const v of track.V) {
        if (v.t >= 0 && v.t <= durMs) qrsTimes.push(v.t);
      }
    } else {
      for (let t = FIRST_QRS_MS; t <= durMs; t += m.rr) qrsTimes.push(t);
    }
    for (const qt of qrsTimes) {
      const x = calMargin + qt * pxPerMs;
      if (x >= calMargin && x <= width - 4) {
        parts.push(
          `<line x1="${x.toFixed(1)}" y1="${topY}" x2="${x.toFixed(1)}" y2="${topY + gridH}" stroke="#0284c7" stroke-width="1.2" stroke-dasharray="3 3" stroke-opacity="0.75"/>`,
        );
      }
    }
  }

  const footY = topY + gridH;
  parts.push(`<rect x="0" y="${footY}" width="${width}" height="${footH}" fill="#fff1f2"/>`);
  parts.push(`<line x1="0" y1="${footY}" x2="${width}" y2="${footY}" stroke="#fda4af" stroke-width="1"/>`);
  parts.push(
    `<text x="12" y="${footY + 15}" font-size="11" font-weight="600" fill="#475569" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${speed} mm/s · ${gain} mm/mV · Rhythm Strip (${seconds} s)</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${parts.join("")}</svg>`;
}

// ---------------------------------------------------------------------------------------------
// 7. Offline "Benign Variant, Technical Trap, or True Emergency?" Drill Bank

export interface EcgPretenderChallenge {
  id: string;
  ecgId: CascadeEcgId;
  layout: "12_lead" | "rhythm_strip";
  leads?: LeadName[];
  vignette: string;
  answerTier: "benign_variant" | "technical_trap" | "emergency";
  /** 4 plausible diagnoses (one is the true pattern label). */
  options: string[];
  correctOption: string;
  pearl: string;
  hr?: number;
}

export const ECG_PRETENDER_CHALLENGES: EcgPretenderChallenge[] = [
  {
    id: "p_early_repol",
    ecgId: "early_repol",
    layout: "12_lead",
    vignette: "24-year-old male medical student presents to A&E with sharp left-sided chest pain reproducible on palpation after bench-pressing. Obs: HR 58, BP 118/74, afebrile. Routine triage ECG handed to you.",
    answerTier: "benign_variant",
    options: ["Benign Early Repolarisation", "Anterior STEMI (LAD)", "Acute Pericarditis", "Brugada Type 1"],
    correctOption: "Benign Early Repolarisation",
    pearl: "Concave ST elevation with a classic J-point 'fish-hook' notch (V4–V6), tall asymmetrical T waves, zero PR depression, and zero reciprocal ST depression. Don't activate the cath lab!",
    hr: 58,
  },
  {
    id: "p_la_ra_swap",
    ecgId: "lead_swap_la_ra",
    layout: "12_lead",
    vignette: "52-year-old woman admitted with uncomplicated gallstone colic gets a routine admission ECG. The computer printout flashes '*** EXTREME AXIS / POSSIBLE LATERAL INFARCT ***'. She has no chest pain.",
    answerTier: "technical_trap",
    options: ["LA / RA Arm Lead Reversal", "Dextrocardia", "High Lateral STEMI", "Old Lateral MI"],
    correctOption: "LA / RA Arm Lead Reversal",
    pearl: "Lead I is completely upside-down (negative P, QRS, T) and aVR is upright, YET precordial leads V1–V6 show completely normal R-wave progression (which excludes dextrocardia). Swap the arm leads back and repeat!",
    hr: 74,
  },
  {
    id: "p_ant_stemi",
    ecgId: "anterior_prox",
    layout: "12_lead",
    vignette: "58-year-old smoker presents with 45 minutes of crushing central chest heaviness radiating to his jaw, diaphoretic. HR 88, BP 134/86.",
    answerTier: "emergency",
    options: ["Anterior STEMI (Proximal LAD)", "Normal Male Pattern STE", "Benign Early Repolarisation", "Acute Pericarditis"],
    correctOption: "Anterior STEMI (Proximal LAD)",
    pearl: "Convex ('frowning') ST elevation across V1–V5 and aVL WITH clear reciprocal ST depression in III and aVF. Reciprocal depression rules out benign early repolarisation and pericarditis — activate primary PCI!",
    hr: 88,
  },
  {
    id: "p_male_ste",
    ecgId: "male_ste",
    layout: "12_lead",
    vignette: "27-year-old healthy man attends with gastroenteritis and mild epigastric burning after takeaway food. A junior doctor orders a routine 12-lead ECG and panics over V2–V3 ST elevation.",
    answerTier: "benign_variant",
    options: ["Normal Male Pattern ST Elevation", "Anterior STEMI (Proximal LAD)", "Brugada Type 1", "Wellens Syndrome Type A"],
    correctOption: "Normal Male Pattern ST Elevation",
    pearl: "Up to 90% of healthy young men have 1–2.5 mm of smooth concave ('smiling') ST elevation in V2–V3 with tall upright T waves and zero reciprocal ST depression.",
    hr: 66,
  },
  {
    id: "p_sinus_arr",
    ecgId: "sinus_arrhythmia",
    layout: "12_lead",
    vignette: "21-year-old athletic woman presents for a routine preoperative check before ACL repair. Nurse notes 'irregular pulse on obs' and hands you this ECG.",
    answerTier: "benign_variant",
    options: ["Respiratory Sinus Arrhythmia", "Atrial Fibrillation", "Mobitz Type I (Wenckebach)", "Multifocal Atrial Tachycardia"],
    correctOption: "Respiratory Sinus Arrhythmia",
    pearl: "Every single QRS is preceded by an identical upright sinus P wave with a rock-steady PR interval; the R–R interval gently speeds up and slows down with breathing. Completely normal in young fit hearts!",
    hr: 68,
  },
  {
    id: "p_tremor",
    ecgId: "tremor_artefact",
    layout: "rhythm_strip",
    leads: ["V1", "II"],
    vignette: "74-year-old man with Parkinson's disease admitted with a UTI. Telemetry nurse calls urgently: 'He's gone into atrial flutter!' He feels completely fine, BP 130/78.",
    answerTier: "technical_trap",
    options: ["Tremor Artefact Mimicking Flutter", "Atrial Flutter (2:1 Block)", "Atrial Fibrillation", "Ventricular Flutter"],
    correctOption: "Tremor Artefact Mimicking Flutter",
    pearl: "Lead V1 shows rapid ~300/min waves, but look at Lead II: crisp normal sinus P waves march steadily before every narrow QRS! Move limb leads to the torso and repeat.",
    hr: 76,
  },
  {
    id: "p_de_winter",
    ecgId: "de_winter",
    layout: "12_lead",
    vignette: "54-year-old man with 60 minutes of substernal chest tightness and nausea. The computer reads 'NON-SPECIFIC ST-T CHANGES — NO STEMI'. Look closely at V2–V4 and aVR.",
    answerTier: "emergency",
    options: ["de Winter T Waves (Proximal LAD OMI)", "Hyperkalaemia", "Benign Early Repolarisation", "Ta Wave Pseudo-ST↓"],
    correctOption: "de Winter T Waves (Proximal LAD OMI)",
    pearl: "Upsloping J-point ST depression flowing directly into tall symmetrical precordial T waves (+ mild aVR ST↑) is a STEMI equivalent (~2% of acute LAD occlusions). Never trust the machine 'no STEMI' banner!",
    hr: 88,
  },
  {
    id: "p_ta_wave",
    ecgId: "ta_wave_tachycardia",
    layout: "12_lead",
    vignette: "33-year-old woman with pyelonephritis, Temp 38.9 °C, HR 132, BP 112/70. Routine sepsis-bundle ECG shows apparent J-point depression in inferior leads.",
    answerTier: "benign_variant",
    options: ["Sinus Tachycardia with Ta Wave", "NSTEMI / Subendocardial Ischaemia", "Left Main / Multivessel Ischaemia", "Digoxin Effect"],
    correctOption: "Sinus Tachycardia with Ta Wave",
    pearl: "Look at the PR segment: it slopes downward and curves seamlessly through the J point into an upsloping ST segment (one smooth bowl). That's atrial repolarisation (Ta wave) at fast heart rates, not ischaemia!",
    hr: 132,
  },
  {
    id: "p_brugada_1",
    ecgId: "brugada_1",
    layout: "12_lead",
    vignette: "36-year-old man admitted with influenza (Temp 39.2 °C) had a brief syncopal episode while walking to the bathroom. No chest pain.",
    answerTier: "emergency",
    options: ["Brugada Pattern Type 1 (Coved)", "Incomplete RBBB", "Normal Male Pattern STE", "Acute Pericarditis"],
    correctOption: "Brugada Pattern Type 1 (Coved)",
    pearl: "Fever unmasks Brugada sodium-channel dysfunction: ≥ 2 mm coved ST elevation in V1–V2 plunging straight into an inverted T wave. Treat fever aggressively with antipyretics, monitor on telemetry, and call cardiology!",
    hr: 74,
  },
  {
    id: "p_vagal_block",
    ecgId: "vagal_av_block",
    layout: "rhythm_strip",
    leads: ["II"],
    vignette: "29-year-old man on the surgical ward had a single dropped beat on telemetry right while retching from post-op nausea. Asymptomatic afterwards.",
    answerTier: "benign_variant",
    options: ["Vagally Mediated Dropped Beat", "2° AV Block — Mobitz II", "3° Complete Heart Block", "Lead Disconnect / Signal Loss"],
    correctOption: "Vagally Mediated Dropped Beat",
    pearl: "Measure the P–P interval! The sinus rate slowed markedly right as the P wave blocked (lengthening P–P) — a classic benign vagal surge affecting both SA and AV nodes together. True Mobitz II has rock-steady P–P intervals.",
    hr: 64,
  },
  {
    id: "p_movement_vt",
    ecgId: "movement_vt_artefact",
    layout: "rhythm_strip",
    leads: ["II", "V1"],
    vignette: "Central telemetry alarms 'VTACH!' for a 62-year-old patient admitted with cellulitis. You rush to the bedside and find him brushing his teeth.",
    answerTier: "technical_trap",
    options: ["Movement Artefact Mimicking VT", "Monomorphic Ventricular Tachycardia", "Torsades de Pointes", "Pre-Excited AF (WPW)"],
    correctOption: "Movement Artefact Mimicking VT",
    pearl: "Look inside the wild deflections: sharp native QRS spikes march on exact schedule right through the 'VT'. Real VT cannot have the patient's own sinus QRS firing normally inside it!",
    hr: 76,
  },
  {
    id: "p_posterior_omi",
    ecgId: "posterior_stemi",
    layout: "12_lead",
    vignette: "64-year-old man with diabetes has 90 minutes of severe epigastric/interscapular discomfort and sweating. Triage nurse says 'just mild ST depression in V2–V3, probably NSTEMI'.",
    answerTier: "emergency",
    options: ["Posterior OMI (STEMI Equivalent)", "Lateral Subendocardial Ischaemia", "Hypokalaemia", "Digoxin Effect"],
    correctOption: "Posterior OMI (STEMI Equivalent)",
    pearl: "Horizontal ST depression maximal in V1–V3 with upright T waves is the mirror image of an acute posterior STEMI! Toggle V4R/V8 (posterior leads) — ST↑ ≥ 0.5 mm in V7–V9 confirms occlusion requiring urgent PCI.",
    hr: 84,
  },
  {
    id: "p_septal_q",
    ecgId: "septal_q",
    layout: "12_lead",
    vignette: "31-year-old healthy woman gets a pre-employment ECG. The automated readout flags 'INFERIOR Q WAVE — RULE OUT PRIOR MI'.",
    answerTier: "benign_variant",
    options: ["Normal Septal q Wave in Lead III", "Old Inferior Myocardial Infarction", "Inferior STEMI (Proximal RCA)", "Acute Pulmonary Embolism (S1Q3T3)"],
    correctOption: "Normal Septal q Wave in Lead III",
    pearl: "Width beats depth: this Q wave in III is crisp and narrow (< 30 ms), with normal II/aVF and upright T waves. Pathological infarct Q waves are wide (≥ 40 ms) even when shallow.",
    hr: 70,
  },
  {
    id: "p_signal_loss",
    ecgId: "signal_loss_pause",
    layout: "rhythm_strip",
    leads: ["II"],
    vignette: "Overnight nurse flags a '2.6-second sinus arrest' on a 70-year-old patient's telemetry strip. The patient slept straight through it.",
    answerTier: "technical_trap",
    options: ["Lead Disconnect / Signal Loss", "Sinus Arrest / Sick Sinus", "3° Complete Heart Block", "Vagally Mediated Dropped Beat"],
    correctOption: "Lead Disconnect / Signal Loss",
    pearl: "Compare the baseline: gentle natural baseline wander is present before and after the gap, but the gap itself is mathematically ruler-straight. Biology is never ruler-straight — it's an electrode/telemetry dropout!",
    hr: 70,
  },
  {
    id: "p_hyperk_severe",
    ecgId: "hyperkalemia_severe",
    layout: "12_lead",
    vignette: "61-year-old man on haemodialysis missed two sessions and presents weak with HR 48, BP 98/60.",
    answerTier: "emergency",
    options: ["Severe Hyperkalaemia (Widened QRS)", "Hyperacute T Waves (LAD OMI)", "Athlete Sinus Bradycardia", "Hypothermia (Osborn Waves)"],
    correctOption: "Severe Hyperkalaemia (Widened QRS)",
    pearl: "Flattened P waves, widening QRS, bradycardia, and razor-narrow pinched tented T waves = peri-arrest hyperkalaemia. Give IV calcium gluconate BEFORE the lab potassium even returns!",
    hr: 48,
  },
  {
    id: "p_digoxin",
    ecgId: "digoxin_effect",
    layout: "12_lead",
    vignette: "79-year-old woman on digoxin 62.5 mcg daily for chronic rate control presents with a wrist fracture. Pre-op ECG shows sagging ST segments; serum K+ 4.3, Cr normal, no nausea/visual halos.",
    answerTier: "benign_variant",
    options: ["Digoxin Effect (Scooped ST)", "NSTEMI / Demand Ischaemia", "Hypokalaemia", "Left Main / Multivessel Ischaemia"],
    correctOption: "Digoxin Effect (Scooped ST)",
    pearl: "Smooth, rounded 'scooped' ST depression with a short QT is the normal expected pharmacological effect of therapeutic digoxin — not ischaemia and not digoxin toxicity.",
    hr: 68,
  },
];

// Export clone helper for callers who want to tweak models safely
export { cloneModel };
