// Extended USMLE parametric SVG medical graph renderers (zero external deps, $0 API image cost):
// Action Potential, Nephron PCT TF/P Ratio, Autonomic BP/HR Tracing, Lung Compliance,
// Spirometry Volume-Time Spirogram, Jugular Venous Pulse (JVP), and Pharmacokinetics Curves.

import { renderReactions } from "./reactionMap";
import { dot, keyRow, MUTED, page, PALETTE, Panel, pathOf, pill, rule, sample, text, through, type P } from "./graphKit";
import { measureStr } from "./svgText";
import type {
  ActionPotentialOverlayId,
  ActionPotentialSpec,
  AutonomicDrugPresetId,
  AutonomicTracingSpec,
  FeedbackAxisSpec,
  FeedbackTier,
  GraphKind,
  GraphSpec,
  JvpPatternId,
  JvpWaveformSpec,
  LungComplianceCurveId,
  LungComplianceSpec,
  MembraneTransporter,
  MembraneTransportSpec,

  MetabolicCycleStep,
  NephronSoluteId,
  NephronTfpSpec,
  PkCurveSpec,
  PkPatternId,
  SpirogramPatternId,
  SpirogramSpec,
} from "./graphTypes";

const full = (g: Panel, title?: string, h = 420) => page(640, h, g.out.join(""), title);

// ---------- 13. Cardiac Action Potential (Ventricular & Pacemaker) ----------

interface ApShape {
  rest: number;
  /** End of phase 0, ms */
  up: number;
  peak: number;
  /** End of the plateau, and back at rest, ms */
  plateau: number;
  repol: number;
}
const VENTRICULAR: Record<string, Partial<ApShape>> = {
  class_ia: { up: 74, peak: 16, plateau: 290, repol: 375 },
  class_ib: { up: 62, plateau: 190, repol: 255 },
  class_ic: { up: 86, peak: 10, plateau: 245, repol: 315 },
  class_iii: { plateau: 310, repol: 395 },
  hyperkalemia: { rest: -74, up: 76, peak: 12, plateau: 210, repol: 280 },
  hypocalcemia: { plateau: 305, repol: 375 },
};
function ventricularCurve(overlay: ActionPotentialOverlayId): P[] {
  const c: ApShape = { rest: -90, up: 58, peak: 25, plateau: 235, repol: 310, ...VENTRICULAR[overlay] };
  const mid = (c.plateau + c.repol) / 2;
  const fn = through([
    [0, c.rest], [48, c.rest], [51, c.rest + 5], [c.up - 1, c.peak - 6], [c.up + 3, c.peak], [c.up + 16, 8], [c.up + 34, 9],
    [(c.up + 34 + c.plateau) / 2, 6], [c.plateau, -4], [mid, -45], [c.repol - 10, c.rest + 12], [c.repol + 16, c.rest], [450, c.rest],
  ]);
  return sample(fn, 0, 450, 450);
}

function pacemakerCurve(overlay: ActionPotentialOverlayId): P[] {
  const slowed = overlay === "class_ii" || overlay === "class_iv";
  const calciumBlocked = overlay === "class_iv";
  // Beta blockers flatten phase 4; calcium-channel blockers also slow and lower the upstroke
  const [climb, rise, fall] = [slowed ? 285 : 150, calciumBlocked ? 100 : 62, 135];
  const [threshold, peak] = [calciumBlocked ? -36 : -40, calciumBlocked ? 4 : 14];
  const beat = through([
    [0, -62], [climb * 0.5, -53], [climb, threshold], [climb + rise * 0.55, peak - 14], [climb + rise, peak],
    [climb + rise + fall * 0.25, peak - 13], [climb + rise + fall * 0.62, -40], [climb + rise + fall * 0.9, -60], [climb + rise + fall, -62],
  ]);
  const period = climb + rise + fall;
  return sample((t) => beat(t % period), 0, 900, 600);
}

export function renderActionPotential(spec: ActionPotentialSpec): string {
  const pace = spec.cellType === "pacemaker";
  const g = Panel.full({ title: spec.title, x: [0, pace ? 900 : 450], y: pace ? [-80, 52] : [-100, 45] });
  g.axes({ xLabel: "Time (ms)", yLabel: "Membrane Potential (mV)", x: pace ? [0, 200, 400, 600, 800] : [0, 100, 200, 300, 400], y: pace ? [-80, -60, -40, -20, 0, 20] : [-100, -80, -60, -40, -20, 0, 20, 40] });
  const threshold = pace ? -40 : -70;
  g.out.push(rule(g.at.x, g.py(threshold), g.right, g.py(threshold), "#94a3b8", 1.3, "4 4"));
  const overlay = spec.overlay && spec.overlay !== "none" ? spec.overlay : null;
  const shape = pace ? pacemakerCurve : ventricularCurve;
  const base = shape("none");
  g.curve(base, { color: overlay ? "#64748b" : PALETTE[0], dashed: !!overlay, width: overlay ? 2.2 : 2.8 });
  if (overlay) g.curve(shape(overlay), { color: PALETTE[1], width: 2.8 });
  if (spec.labelPhases !== false) {
    const at = (t: number): P => [g.px(t), g.py(base[Math.round((t / (pace ? 900 : 450)) * (base.length - 1))][1])];
    const phases: [string, number[]][] = pace ? [["Phase 4", [90, 75, 415, 440]], ["Phase 0", [180, 190, 525, 535]], ["Phase 3", [255, 270, 602, 617]]] : [["0", [56, 57]], ["1", [68, 64]], ["2", [160, 140, 185]], ["3", [272, 262, 285]], ["4", [410, 425, 25]]];
    for (const [name, spots] of phases) g.label(name, spots.map(at), { color: PALETTE[0], prefer: name === "Phase 4" || name === "2" || name === "4" || name === "1" ? "above" : "side", gap: name === "2" ? 12 : 9 });
  }
  g.legend([{ label: pace ? "Baseline (SA/AV node)" : "Baseline (Myocyte)", color: overlay ? "#64748b" : PALETTE[0], dashed: !!overlay }, ...(overlay ? [{ label: spec.overlayLabel || "With intervention", color: PALETTE[1] }] : [])]);
  g.label("Threshold", [[g.right - 34, g.py(threshold)], [g.at.x + 40, g.py(threshold)], [g.px(pace ? 460 : 200), g.py(threshold)]], { size: 11.5, color: "#64748b", prefer: "above", gap: 3 });
  return full(g, spec.title);
}

// ---------- 14. Nephron PCT [TF/P] Concentration Ratio ----------

const SOLUTE_DEFS: Record<NephronSoluteId, { label: string; fn: (p: number) => number; color: string }> = {
  pah: { label: "PAH", fn: (p) => 1 + 2.8 * Math.pow(p, 0.85), color: "#c0392b" },
  inulin: { label: "Inulin", fn: (p) => 1 + 1.85 * Math.pow(p, 1.05), color: "#135d8a" },
  creatinine: { label: "Creatinine", fn: (p) => 1 + 2.1 * Math.pow(p, 1.05), color: "#0f766e" },
  cl: { label: "Cl⁻", fn: (p) => 1 + 0.32 * (1 - Math.exp(-3.4 * p)), color: "#b45309" },
  na: { label: "Na⁺ / Osm", fn: () => 1.0, color: "#374151" },
  k: { label: "K⁺", fn: (p) => 1 - 0.1 * Math.sin(p * Math.PI * 0.7), color: "#6d28d9" },
  hco3: { label: "HCO₃⁻", fn: (p) => 0.25 + 0.75 * Math.exp(-3.6 * p), color: "#0369a1" },
  glucose: { label: "Glucose / AA", fn: (p) => Math.exp(-7.5 * p), color: "#1e7e4f" },
};

export function renderNephronTfp(spec: NephronTfpSpec): string {
  const solutes: NephronSoluteId[] = spec.solutes?.length ? spec.solutes : ["pah", "inulin", "cl", "na", "hco3", "glucose"];
  const g = Panel.full({ title: spec.title, right: 112, x: [0, 100], y: [0, solutes.includes("pah") ? 4 : 3.4] });
  g.axes({ xLabel: "Distance Along Proximal Convoluted Tubule (%)", yLabel: "Tubular Fluid / Plasma [TF/P] Ratio", x: [0, 25, 50, 75, 100], y: solutes.includes("pah") ? [0, 1, 2, 3, 4] : [0, 1, 2, 3], xFmt: (v) => `${v}%`, yFmt: (v) => v.toFixed(1) });
  g.out.push(rule(g.at.x, g.py(1), g.right, g.py(1), "#94a3b8", 1.4, "4 4"));
  const names = solutes.flatMap((id, i) => {
    const def = SOLUTE_DEFS[id];
    if (!def) return [];
    const line = g.curve(sample((v) => def.fn(v / 100), 0, 100, 80), { color: def.color });
    return [{ label: spec.blinded ? `Curve ${String.fromCharCode(65 + i)}` : def.label, color: def.color, y: line[line.length - 1][1] }];
  });
  // Names line up with the ends of their curves, moved apart where two ends meet
  names.sort((a, b) => a.y - b.y);
  names.forEach((n, i) => (n.y = Math.max(n.y, i ? names[i - 1].y + 17 : 0)));
  for (let i = names.length - 1; i >= 0; i--) names[i].y = Math.min(names[i].y, i + 1 < names.length ? names[i + 1].y - 17 : g.bottom - 2);
  for (const n of names) g.out.push(text(g.right + 10, n.y + 4.5, n.label, { size: 13, weight: 700, fill: n.color }));
  return full(g, spec.title);
}

// ---------- 15. Autonomic BP & HR Drug Tracing ----------

interface AutoProfile {
  sbp: [number, number]; // [base, peak]
  dbp: [number, number];
  hr: [number, number];
}

const AUTO_PROFILES: Record<AutonomicDrugPresetId, AutoProfile> = {
  norepinephrine: { sbp: [120, 168], dbp: [80, 114], hr: [72, 52] },
  epinephrine: { sbp: [120, 158], dbp: [80, 68], hr: [72, 108] },
  epinephrine_alpha_block: { sbp: [118, 92], dbp: [76, 48], hr: [76, 122] },
  isoproterenol: { sbp: [120, 128], dbp: [80, 50], hr: [72, 134] },
  phenylephrine: { sbp: [120, 164], dbp: [80, 112], hr: [72, 48] },
  acetylcholine: { sbp: [120, 82], dbp: [80, 48], hr: [72, 106] },
};

export function renderAutonomicTracing(spec: AutonomicTracingSpec): string {
  const rate = spec.showHr !== false;
  const [w, h] = [640, rate ? 460 : 300];
  const top = spec.title ? 54 : 18;
  const prof = AUTO_PROFILES[spec.drug] ?? AUTO_PROFILES.norepinephrine;
  // Given at 22, full effect from 42 to 68, then wearing off
  const effect = (t: number) => (t <= 22 ? 0 : t < 42 ? 0.5 - 0.5 * Math.cos(((t - 22) / 20) * Math.PI) : t <= 68 ? 1 : 0.5 + 0.5 * Math.cos(((t - 68) / 32) * Math.PI));
  const during = ([from, to]: [number, number]) => (t: number) => from + (to - from) * effect(t);
  const [systolic, diastolic, bpm] = [during(prof.sbp), during(prof.dbp), during(prof.hr)];

  const bp = new Panel({ x: 74, y: top + 58, w: w - 100, h: rate ? 190 : h - top - 58 - 38 }, [0, 100], [30, 185]);
  bp.axes({ y: [40, 80, 120, 160], yLabel: "Blood Pressure (mm Hg)", frame: true });
  // Beats come faster and slower with the heart rate
  const wave = through([[0, 0], [0.06, 0.25], [0.17, 1], [0.3, 0.72], [0.38, 0.5], [0.44, 0.57], [0.7, 0.24], [1, 0]]);
  let phase = 0;
  const pulse = sample((t) => t, 0, 100, 1400).map(([t]): P => {
    phase += (bpm(t) / 72) * (32 / 1400);
    return [t, diastolic(t) + (systolic(t) - diastolic(t)) * wave(phase % 1)];
  });
  bp.curve(pulse, { color: "#7fb0dc", width: 1.4 });
  bp.curve(sample(systolic, 0, 100), { color: PALETTE[0], width: 2.2 });
  bp.curve(sample(diastolic, 0, 100), { color: PALETTE[0], width: 2.2 });
  bp.curve(sample((t) => diastolic(t) + (systolic(t) - diastolic(t)) / 3, 0, 100), { color: PALETTE[1], width: 2.6, dashed: true });

  const body = [keyRow(bp.at.x, top + 10, [{ label: "Systolic and diastolic", color: PALETTE[0] }, { label: "Mean arterial pressure", color: PALETTE[1], dashed: true }]), ...bp.out];
  let low = bp.bottom;
  if (rate) {
    const hr = new Panel({ x: 74, y: bp.bottom + 16, w: w - 100, h: h - bp.bottom - 16 - 38 }, [0, 100], [30, 160]);
    hr.axes({ y: [40, 80, 120], yLabel: "Heart Rate (bpm)", frame: true });
    hr.curve(sample(bpm, 0, 100), { color: PALETTE[2], width: 2.8 });
    body.push(...hr.out);
    low = hr.bottom;
  }
  const x = bp.px(22);
  const label = spec.drugLabel || "Drug given";
  body.push(rule(x, bp.at.y - 8, x, low, "#b45309", 1.6, "5 4"), pill(Math.min(x, w - 20 - measureStr(label, 12, true) / 2), bp.at.y - 19, label, { fill: "#fff4dc", stroke: "#d98a2b", color: "#8a4b08" }).svg);
  body.push(text(bp.at.x + bp.at.w / 2, h - 14, "Time →", { size: 13.5, weight: 600, anchor: "middle" }));
  return page(w, h, body.join(""), spec.title);
}

// ---------- 16. Pulmonary Compliance (Volume vs Transpulmonary Pressure) ----------

const COMPLIANCE_PARAMS: Record<LungComplianceCurveId, { label: string; vMax: number; k: number; base: number; color: string }> = {
  emphysema: { label: "Emphysema (↑ compliance)", vMax: 7.4, k: 0.14, base: 1.5, color: "#c0392b" },
  aging: { label: "Normal aging", vMax: 6.4, k: 0.11, base: 1.1, color: "#b45309" },
  normal: { label: "Normal", vMax: 5.8, k: 0.095, base: 0.8, color: "#135d8a" },
  fibrosis: { label: "Pulmonary fibrosis (↓ compliance)", vMax: 3.7, k: 0.075, base: 0.5, color: "#1e7e4f" },
  ards: { label: "ARDS / ↓ surfactant", vMax: 3.1, k: 0.06, base: 0.3, color: "#6d28d9" },
};

export function renderLungCompliance(spec: LungComplianceSpec): string {
  const curves = spec.curves?.length
    ? spec.curves
    : [
        { id: "emphysema" as const, label: "Curve A" },
        { id: "normal" as const, label: "Curve B (Normal)", dashed: true },
        { id: "fibrosis" as const, label: "Curve C" },
      ];
  const g = Panel.full({ title: spec.title, x: [0, 35], y: [0, 8] });
  g.axes({ xLabel: "Transpulmonary Pressure (cm H₂O)", yLabel: "Lung Volume (L)", x: [0, 5, 10, 15, 20, 25, 30, 35], y: [0, 2, 4, 6, 8] });
  const items = curves.map((c) => {
    const p = COMPLIANCE_PARAMS[c.id] ?? COMPLIANCE_PARAMS.normal;
    const volume = (v: number) => p.base + (p.vMax - p.base) * (1 - Math.exp(-p.k * v));
    g.curve(sample(volume, 0, 34), { color: p.color, dashed: c.dashed });
    // Breathing in needs more pressure for the same volume than breathing out
    if (spec.showHysteresis && c.id === "normal") g.curve(sample((v) => Math.max(p.base, volume(v) - Math.sin((v / 34) * Math.PI) * 0.95), 0, 34), { color: p.color, dashed: true, width: 1.9 });
    return { label: c.label || p.label, color: p.color, dashed: c.dashed };
  });
  g.legend(items);
  return full(g, spec.title);
}

// ---------- 17. Spirometry Volume–Time Spirogram ----------

const SPIRO_PARAMS: Record<SpirogramPatternId, { rv: number; erv: number; tv: number; irv: number; fev1Ratio: number }> = {
  normal: { rv: 1.2, erv: 1.1, tv: 0.5, irv: 3.0, fev1Ratio: 0.8 },
  obstructive: { rv: 2.8, erv: 1.2, tv: 0.5, irv: 2.5, fev1Ratio: 0.52 },
  restrictive: { rv: 0.8, erv: 0.7, tv: 0.4, irv: 1.6, fev1Ratio: 0.88 },
};

export function renderSpirogram(spec: SpirogramSpec): string {
  const p = SPIRO_PARAMS[spec.pattern] ?? SPIRO_PARAMS.normal;
  const frc = p.rv + p.erv;
  const tlc = frc + p.tv + p.irv;
  const vc = p.erv + p.tv + p.irv;
  const brackets = spec.showVolumeBrackets !== false;
  const g = Panel.full({ title: spec.title, right: brackets ? 184 : 28, x: [0, 14], y: [0, 7.6] });
  g.axes({ xLabel: "Time (s)", yLabel: "Lung Volume (L)", x: [0, 2, 4, 6, 8, 10, 12, 14], y: [0, 1, 2, 3, 4, 5, 6, 7] });
  const levels: [string, number][] = [["TLC", tlc], ["FRC", frc], ["RV", p.rv]];
  for (const [, v] of levels) g.out.push(rule(g.at.x, g.py(v), g.right, g.py(v), "#94a3b8", 1.3, "4 4"));

  // Quiet breathing, a full breath in, everything out as fast as possible, then quiet breathing again
  const quiet = (t: number) => frc + (p.tv / 2) * (1 - Math.cos((t / 1.5) * Math.PI * 2));
  const k = -Math.log(1 - p.fev1Ratio);
  const forced = (t: number) => p.rv + vc * Math.exp(-k * t);
  const back = through([[10.4, forced(4.4)], [10.6, forced(4.6)], [11.9, frc]]);
  const volume = (t: number) => (t < 4.5 ? quiet(t) : t < 6 ? frc + (tlc - frc) * (0.5 - 0.5 * Math.cos(((t - 4.5) / 1.5) * Math.PI)) : t < 10.5 ? forced(t - 6) : t < 11.9 ? back(t) : quiet(t - 11.9));
  g.curve(sample(volume, 0, 14, 420), { color: PALETTE[0], width: 2.8 });

  if (spec.showForcedCurve !== false) {
    const [x, y0, y1] = [g.px(7), g.py(tlc), g.py(forced(1))];
    g.out.push(rule(x, y0, x, y1, PALETTE[1], 2.2), rule(x - 5, y0, x + 5, y0, PALETTE[1], 2.2), dot(x, y1, PALETTE[1]));
    g.keep({ x: x - 3, y: y0, w: 6, h: y1 - y0 + 6 });
    g.label(`FEV₁/FVC ≈ ${Math.round(p.fev1Ratio * 100)}%`, [[x + 4, (y0 + y1) / 2], [x + 4, y0 + 20]], { color: PALETTE[1] });
  }
  for (const [name, v] of levels) g.label(`${name} (${v.toFixed(1)} L)`, [g.px(1.6), g.px(12.6), g.px(10.2), g.px(8.5)].map((x): P => [x, g.py(v)]), { size: 12, color: "#526071", prefer: "above", gap: 3 });

  if (brackets) {
    const bracket = (x: number, lo: number, hi: number, name: string, color: string) => {
      const [y1, y2] = [g.py(hi) + 1.5, g.py(lo) - 1.5];
      g.out.push(`<path d="${pathOf([[x, y1], [x + 7, y1], [x + 7, y2], [x, y2]])}" fill="none" stroke="${color}" stroke-width="1.8"/>`, text(x + 13, (y1 + y2) / 2 + 4.5, name, { size: 12.5, weight: 700, fill: color }));
    };
    // The four volumes, then the capacities they add up to
    const [a, b, c] = [14, 72, 128].map((x) => g.right + x);
    bracket(a, frc + p.tv, tlc, "IRV", PALETTE[0]);
    bracket(a, frc, frc + p.tv, "TV", PALETTE[5]);
    bracket(a, p.rv, frc, "ERV", PALETTE[3]);
    bracket(a, 0, p.rv, "RV", "#64748b");
    bracket(b, frc, tlc, "IC", PALETTE[4]);
    bracket(b, 0, frc, "FRC", "#475569");
    bracket(c, p.rv, tlc, "VC", PALETTE[1]);
  }
  return full(g, spec.title);
}

// ---------- 18. Jugular Venous Pulse (JVP) Waveform ----------

function sampleJvp(pattern: JvpPatternId, u: number): number {
  // u in [0..1] one cardiac cycle; returns height in cm H2O [2..16]
  // Summed over the beats before and after, so one beat runs smoothly into the next
  const gauss = (center: number, sd: number) => [-1, 0, 1].reduce((sum, k) => sum + Math.exp(-0.5 * ((u + k - center) / sd) ** 2), 0);
  let base = 6.0;
  let a = 3.2 * gauss(0.14, 0.055);
  let c = 1.6 * gauss(0.28, 0.04);
  let x = -2.4 * gauss(0.42, 0.07);
  let v = 2.6 * gauss(0.66, 0.065);
  let y = -2.1 * gauss(0.82, 0.07);

  if (pattern === "tricuspid_regurg") {
    base = 8.5;
    c = 0;
    x = 0;
    v = 6.8 * gauss(0.48, 0.14); // giant c-v wave
    y = -3.4 * gauss(0.8, 0.08);
  } else if (pattern === "cannon_a") {
    a = 8.4 * gauss(0.16, 0.055);
  } else if (pattern === "constrictive_pericarditis") {
    base = 10.5;
    x = -4.2 * gauss(0.42, 0.055);
    y = -5.2 * gauss(0.8, 0.05); // steep Friedreich y descent
  } else if (pattern === "cardiac_tamponade") {
    base = 11.5;
    x = -3.8 * gauss(0.42, 0.06);
    y = -0.25 * gauss(0.82, 0.07); // blunted / absent y descent
  } else if (pattern === "afib") {
    a = 0; // absent a wave
  }
  return base + a + c + x + v + y;
}

export function renderJvpWaveform(spec: JvpWaveformSpec): string {
  const heights = (pattern: JvpPatternId) => sample((t) => sampleJvp(pattern, t % 1), 0, 2, 300);
  const g = Panel.full({ title: spec.title, h: 380, x: [0, 2], y: [1, 18] });
  g.axes({ yLabel: "Jugular Venous Pressure (cm H₂O)", xLabel: "Time (two cardiac cycles)", y: [4, 8, 12, 16] });
  const compare = !!spec.showNormalRef && spec.pattern !== "normal";
  if (compare) g.curve(heights("normal"), { color: "#94a3b8", dashed: true, width: 2 });
  g.curve(heights(spec.pattern), { color: PALETTE[0], width: 2.8 });
  if (spec.labelWaves !== false) {
    const waves: [string, number, 1 | -1][] =
      spec.pattern === "tricuspid_regurg"
        ? [["a", 0.14, 1], ["c–v", 0.48, 1], ["y", 0.8, -1]]
        : [...(spec.pattern === "afib" ? [] : ([["a", 0.14, 1]] as [string, number, 1 | -1][])), ["c", 0.28, 1], ["x", 0.42, -1], ["v", 0.66, 1], ["y", 0.82, -1]];
    for (const [name, u, up] of waves) {
      // On the real top or bottom of the wave, wherever its neighbours have moved it
      const near = sample((v) => sampleJvp(spec.pattern, v), u - 0.05, u + 0.05, 40);
      const [x, y] = near.reduce((a, b) => (up * b[1] > up * a[1] ? b : a));
      const [px, py] = [g.px(x), g.py(y) + (up > 0 ? -9 : 18)];
      g.keep({ x: px - 9, y: py - 11, w: 18, h: 14 }).out.push(text(px, py, name, { size: 14, weight: 700, fill: PALETTE[1], anchor: "middle", halo: true }));
    }
  }
  if (compare) g.legend([{ label: "Patient", color: PALETTE[0] }, { label: "Normal", color: "#94a3b8", dashed: true }]);
  return full(g, spec.title, 380);
}

// ---------- 19. Pharmacokinetics Concentration–Time Curve ----------

export function renderPkCurve(spec: PkCurveSpec): string {
  const g = Panel.full({ title: spec.title, x: [0, 6], y: [0, 108] });
  g.axes({ xLabel: "Time (Half-Lives)", yLabel: "Plasma Concentration (%)", x: [0, 1, 2, 3, 4, 5, 6], y: [0, 25, 50, 75, 100] });
  const names = spec.labelCurves ?? [];
  const items: { label: string; color: string; dashed?: boolean }[] = [];
  const draw = (label: string, color: string, points: P[], dashed = false) => {
    g.curve(points, { color, dashed, width: 2.8 });
    items.push({ label: names[items.length] || label, color, dashed });
  };
  const level = (v: number, label: string, color: string, above: boolean) => {
    g.out.push(rule(g.at.x, g.py(v), g.right, g.py(v), color, 1.5, "5 4"));
    const y = g.py(v) + (above ? -6 : 15);
    g.keep({ x: g.at.x + 8, y: y - 12, w: measureStr(label, 12, true), h: 15 }).out.push(text(g.at.x + 10, y, label, { size: 12, weight: 700, fill: color, halo: true }));
  };

  if (spec.pattern === "loading_vs_maintenance") {
    level(80, "Steady state (Css)", "#64748b", false);
    draw("Loading dose + maintenance", PALETTE[1], sample((t) => 80 + 14 * 0.5 ** (t * 2.6), 0, 6));
    draw("Constant infusion (4–5 t½)", PALETTE[0], sample((t) => 80 * (1 - 0.5 ** t), 0, 6), true);
  } else if (spec.pattern === "first_vs_zero_order") {
    draw("First-order (constant fraction)", PALETTE[0], sample((t) => 100 * 0.5 ** t, 0, 6));
    draw("Zero-order (constant amount)", PALETTE[1], [[0, 100], [5, 0], [6, 0]], true);
  } else if (spec.pattern === "iv_vs_oral") {
    draw("IV bolus (F = 100%)", PALETTE[0], sample((t) => 98 * Math.exp(-0.693 * t), 0, 6));
    draw("Oral dose (F < 100%, Tmax)", PALETTE[2], sample((t) => 118 * (Math.exp(-0.693 * t) - Math.exp(-2.6 * t)), 0, 6));
  } else {
    // A dose every half-life: each peak is the new dose plus what is left of the earlier ones
    const [toxic, effective, dose] = [88, 33, 38];
    g.out.push(`<rect x="${g.at.x}" y="${g.py(toxic).toFixed(1)}" width="${g.at.w}" height="${(g.py(effective) - g.py(toxic)).toFixed(1)}" fill="#1e7e4f" fill-opacity="0.09"/>`);
    level(toxic, "Minimum toxic concentration", PALETTE[1], true);
    level(effective, "Minimum effective concentration", PALETTE[2], false);
    const line: P[] = [[0, 0]];
    for (let i = 0, left = 0; i < 6; i++) {
      const peak = left + dose;
      line.push(...sample((t) => peak * 0.5 ** (t - i), i, i + 1, 20));
      left = peak / 2;
    }
    draw("Repeated doses", PALETTE[0], line);
  }
  g.legend(items);
  return full(g, spec.title);
}

// ---------- 20. Epithelial / Cell Membrane Transport ----------

function renderMembraneTransport(spec: MembraneTransportSpec): string {
  const w = 760;
  const ROW = 21;
  const [xa, xb] = [226, 534];
  const top = spec.title || spec.caption ? 50 : 18;
  const parts: string[] = [];
  const body: string[] = [];

  const blocks = (side: "apical" | "basolateral") => (spec.transporters || []).filter((t) => (t.side === "basolateral") === (side === "basolateral")).slice(0, 3).map((t) => ({ t, rows: (t.solutes || []).slice(0, 3), h: 24 + Math.max(2, Math.min(3, t.solutes?.length || 0)) * ROW + (t.atp ? 12 : 0) + (t.inhibitedBy ? 34 : 0) }));
  const sides = [blocks("apical"), blocks("basolateral")];
  const need = Math.max(...sides.map((list) => list.reduce((sum, b) => sum + b.h, 0) + (list.length + 1) * 22));
  const inner = Math.max(210, need);
  const [y0, y1] = [top + 34, top + 34 + inner];

  const area = (x: number, width: number, fill: string, stroke: string, ink: string, name: string) => {
    const size = Math.min(13.5, (13.5 * (width - 20)) / measureStr(name, 13.5, true));
    return `<rect x="${x}" y="${top}" width="${width}" height="${y1 - top}" rx="16" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>` + text(x + width / 2, top + 23, name, { size, weight: 700, fill: ink, anchor: "middle" });
  };
  parts.push(area(18, xa - 18, "#f1f7fd", "#7fb0dc", "#1f5688", spec.lumenLabel || "Apical Lumen"), area(xb, w - 18 - xb, "#fdf2f1", "#e19a94", "#9b2c25", spec.bloodLabel || "Interstitium / Blood"), area(xa, xb - xa, "#fffaf0", "#d98a2b", "#8a4b08", spec.cellLabel || "Epithelial Cell"));
  // The two membranes: a row of lipid heads on each face
  for (const x of [xa, xb]) {
    parts.push(`<rect x="${x - 8}" y="${top + 1}" width="16" height="${y1 - top - 2}" fill="#fbe3bd"/>`);
    for (let y = top + 6; y < y1 - 3; y += 9.5) parts.push(`<circle cx="${x - 7}" cy="${y.toFixed(1)}" r="3.4" fill="#e0a04a"/><circle cx="${x + 7}" cy="${y.toFixed(1)}" r="3.4" fill="#e0a04a"/>`);
  }

  const arrow = (x1: number, x2: number, y: number, color: string) => {
    const d = Math.sign(x2 - x1);
    return rule(x1, y, x2 - d * 8, y, color, 2.4) + `<path d="${pathOf([[x2, y], [x2 - d * 10.5, y - 5], [x2 - d * 8, y], [x2 - d * 10.5, y + 5]])} Z" fill="${color}"/>`;
  };
  sides.forEach((list, s) => {
    const cx = s ? xb : xa;
    const free = (inner - list.reduce((sum, b) => sum + b.h, 0)) / (list.length + 1);
    let y = y0 + free;
    for (const { t, rows, h } of list) {
      const tall = Math.max(2, rows.length) * ROW;
      const yTop = y + 22;
      const name = t.blindedLabel ? `Transporter ${t.blindedLabel}` : t.name;
      const tint = t.atp ? { fill: "#efe9fb", stroke: "#7650b8" } : { fill: "#e0f1ee", stroke: "#23796b" };
      body.push(`<rect x="${cx - 23}" y="${yTop}" width="46" height="${tall}" rx="15" fill="${tint.fill}" stroke="${tint.stroke}" stroke-width="2.2"/>`);
      body.push(text(cx, yTop - 8, name, { size: 13, weight: 700, anchor: "middle", halo: true }));
      rows.forEach((sol, i) => {
        const ry = yTop + tall / 2 + (i - (rows.length - 1) / 2) * ROW;
        // "in" means into the cell: rightwards on the lumen side, leftwards on the blood side
        const right = s ? sol.dir === "out" : sol.dir === "in";
        const [from, to] = right ? [cx - 62, cx + 62] : [cx + 62, cx - 62];
        body.push(arrow(from, to, ry, sol.dir === "in" ? "#1f5c99" : "#b45309"), text(from + (right ? -7 : 7), ry + 4.6, sol.label, { size: 13, weight: 600, anchor: right ? "end" : "start" }));
      });
      let low = yTop + tall;
      if (t.atp) {
        body.push(pill(cx, low + 3, "ATP", { fill: "#7650b8", size: 11 }).svg);
        low += 12;
      }
      if (t.inhibitedBy) {
        // The drug sits outside the cell and points up at what it blocks
        const label = t.inhibitedBy.slice(0, 26);
        const width = Math.min(172, measureStr(label, 12.5, true) + 38);
        const x = s ? Math.min(cx + 26, w - 24 - width) : Math.max(24, cx - 26 - width);
        const cy = low + 24;
        const size = Math.min(12.5, (12.5 * (width - 36)) / measureStr(label, 12.5, true));
        body.push(`<path d="${pathOf([[s ? x : x + width, cy], [cx, cy], [cx, low + 5]])} M${cx - 8},${low + 5} h16" fill="none" stroke="#cf3a30" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`);
        body.push(`<rect x="${x.toFixed(1)}" y="${cy - 13}" width="${width.toFixed(1)}" height="26" rx="9" fill="#fdf0ef" stroke="#cf3a30" stroke-opacity="0.55" stroke-width="1.3"/><circle cx="${(x + 15).toFixed(1)}" cy="${cy}" r="7.5" fill="#cf3a30"/><path d="M-3.6,0 H2 M2,-3.6 V3.6" transform="translate(${(x + 15).toFixed(1)} ${cy})" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round"/>`, text(x + 28, cy + 4.4, label, { size, weight: 700, fill: "#7c1d17" }));
      }
      y += h + free;
    }
  });
  let h = y1 + 18;
  if (spec.note) {
    const size = Math.min(13, (13 * (w - 40)) / measureStr(spec.note, 13));
    body.push(text(w / 2, y1 + 26, spec.note, { size, fill: MUTED, anchor: "middle" }));
    h += 24;
  }
  return page(w, h, [...parts, ...body].join(""), spec.title || spec.caption);
}

// ---------- 21. Endocrine / Homeostatic Multi-Tier Feedback Axis ----------

function renderFeedbackAxis(spec: FeedbackAxisSpec): string {
  const w = 640;
  const tiers = (spec.tiers || []).slice(0, 4);
  const top = spec.title || spec.caption ? 54 : 22;
  const [BH, STEP] = [54, 96];
  const bw = Math.min(300, Math.max(210, ...tiers.map((t) => Math.max(measureStr(t.organ, 15, true), measureStr(t.hormone || "", 13)) + 36)));
  const cx = 292;
  const [left, right] = [cx - bw / 2, cx + bw / 2];
  const parts: string[] = [];
  const TONES = [
    { fill: "#f3ecfb", stroke: "#9a77cc", ink: "#3f2270" },
    { fill: "#e4f1fb", stroke: "#4a90c4", ink: "#123a5a" },
    { fill: "#e5f5ec", stroke: "#4fa377", ink: "#144a2f" },
  ];
  const mid = (i: number) => top + i * STEP + BH / 2;
  tiers.forEach((tier, i) => {
    const y = top + i * STEP;
    const tone = TONES[i === 0 ? 0 : i === tiers.length - 1 ? 2 : 1];
    parts.push(`<rect x="${left}" y="${y}" width="${bw}" height="${BH}" rx="13" fill="${tone.fill}" stroke="${tone.stroke}" stroke-width="1.8"/>`);
    const fit = (s: string, size: number) => Math.min(size, (size * (bw - 20)) / measureStr(s, size, true));
    parts.push(text(cx, y + (tier.hormone ? 24 : 32), tier.organ, { size: fit(tier.organ, 15), weight: 700, fill: tone.ink, anchor: "middle" }));
    if (tier.hormone) parts.push(text(cx, y + 42, tier.hormone, { size: fit(tier.hormone, 13), weight: 600, fill: MUTED, anchor: "middle" }));
    if (tier.status === "high" || tier.status === "low") {
      const high = tier.status === "high";
      parts.push(pill(left - 48, mid(i), high ? "↑ High" : "↓ Low", { fill: high ? "#fbe4e1" : "#dfebf8", color: high ? "#9b2c25" : "#1f4e79", size: 12.5 }).svg);
    }
    if (i < tiers.length - 1) {
      const [y1, y2] = [y + BH, y + STEP - 3];
      parts.push(rule(cx, y1, cx, y2 - 9, "#23875a", 2.6), `<path d="${pathOf([[cx, y2], [cx - 6, y2 - 12], [cx, y2 - 9], [cx + 6, y2 - 12]])} Z" fill="#23875a"/>`);
      const my = (y1 + y2) / 2 - 3;
      parts.push(`<circle cx="${cx + 20}" cy="${my}" r="8.5" fill="#ffffff" stroke="#23875a" stroke-width="1.7"/><path d="M${cx + 16},${my} h8 m-4,-4 v8" stroke="#23875a" stroke-width="2" stroke-linecap="round"/>`);
    }
  });

  // What the last gland makes holds back everything above it
  if (tiers.length >= 2) {
    const last = tiers.length - 1;
    const x = right + 46;
    const red = "#cf3a30";
    const stops = Array.from({ length: Math.min(last, 2) }, (_v, i) => i);
    const curve = `M${right + 2},${mid(last)} H${x - 14} Q${x},${mid(last)} ${x},${mid(last) - 14} V${mid(0) + 14} Q${x},${mid(0)} ${x - 14},${mid(0)} H${right + 6}`;
    parts.push(`<path d="${curve}" fill="none" stroke="${red}" stroke-width="2.4" stroke-dasharray="7 4.5"/>`);
    for (const i of stops) {
      if (i) parts.push(rule(x, mid(i), right + 6, mid(i), red, 2.4, "7 4.5"));
      parts.push(rule(right + 5, mid(i) - 9, right + 5, mid(i) + 9, red, 3));
    }
    const label = (spec.feedbackLabel || "Negative feedback (−)").slice(0, 40);
    const lines = measureStr(label, 13, true) > w - x - 22 ? halves(label) : [label];
    lines.forEach((l, i) => parts.push(text(x + 11, (mid(0) + mid(last)) / 2 + 5 + (i - (lines.length - 1) / 2) * 17, l, { size: Math.min(13, (13 * (w - x - 18)) / measureStr(l, 13, true)), weight: 700, fill: red })));
  }

  let h = top + Math.max(0, tiers.length - 1) * STEP + BH + 24;
  if (spec.defectNote) {
    parts.push(text(w / 2, h + 8, spec.defectNote, { size: Math.min(13, (13 * (w - 40)) / measureStr(spec.defectNote, 13, true)), weight: 600, fill: "#9b2c25", anchor: "middle" }));
    h += 28;
  }
  return page(w, h, parts.join(""), spec.title || spec.caption);
}

/** Splits a short label at the space nearest its middle. */
function halves(s: string): string[] {
  const cuts = [...s.matchAll(/\s/g)].map((m) => m.index!);
  if (!cuts.length) return [s];
  const at = cuts.reduce((a, b) => (Math.abs(b - s.length / 2) < Math.abs(a - s.length / 2) ? b : a));
  return [s.slice(0, at), s.slice(at + 1)];
}

// ---------- Normalization for Extended Graph Kinds ----------

export function renderExtraGraphSvg(spec: GraphSpec): string | null {
  switch (spec.kind) {
    case "action_potential":
      return renderActionPotential(spec);
    case "nephron_tfp":
      return renderNephronTfp(spec);
    case "autonomic_tracing":
      return renderAutonomicTracing(spec);
    case "lung_compliance":
      return renderLungCompliance(spec);
    case "spirogram":
      return renderSpirogram(spec);
    case "jvp_waveform":
      return renderJvpWaveform(spec);
    case "pk_curve":
      return renderPkCurve(spec);
    case "membrane_transport":
      return renderMembraneTransport(spec);
    case "metabolic_cycle":
      return renderReactions(spec);
    case "feedback_axis":
      return renderFeedbackAxis(spec);
    default:
      return null;
  }
}

export function normalizeExtraGraphSpec(
  kind: GraphKind,
  o: Record<string, unknown>,
  title?: string,
  caption?: string,
): GraphSpec | null {
  if (kind === "action_potential") {
    const cellType = o.cellType === "pacemaker" ? "pacemaker" : "ventricular";
    const validOverlays: ActionPotentialOverlayId[] = [
      "none",
      "class_ia",
      "class_ib",
      "class_ic",
      "class_ii",
      "class_iii",
      "class_iv",
      "hyperkalemia",
      "hypocalcemia",
    ];
    const aliasMap: Record<string, ActionPotentialOverlayId> = {
      class_1a: "class_ia",
      class_1b: "class_ib",
      class_1c: "class_ic",
      class_2: "class_ii",
      class_3: "class_iii",
      class_4: "class_iv",
    };
    const rawOverlay = typeof o.overlay === "string" ? (aliasMap[o.overlay.toLowerCase()] ?? o.overlay.toLowerCase()) : "none";
    const overlay = validOverlays.includes(rawOverlay as ActionPotentialOverlayId) ? (rawOverlay as ActionPotentialOverlayId) : "none";
    return {
      kind,
      title,
      caption,
      cellType,
      overlay,
      overlayLabel: typeof o.overlayLabel === "string" ? o.overlayLabel.slice(0, 40) : undefined,
      labelPhases: o.labelPhases !== false,
    };
  }

  if (kind === "nephron_tfp") {
    const validSolutes: NephronSoluteId[] = ["pah", "inulin", "creatinine", "cl", "na", "k", "hco3", "glucose"];
    const solutes = Array.isArray(o.solutes)
      ? o.solutes.map((s) => String(s).toLowerCase() as NephronSoluteId).filter((s) => validSolutes.includes(s))
      : undefined;
    return {
      kind,
      title,
      caption,
      solutes: solutes?.length ? solutes.slice(0, 7) : undefined,
      blinded: o.blinded === true,
    };
  }

  if (kind === "autonomic_tracing") {
    const validDrugs: AutonomicDrugPresetId[] = [
      "norepinephrine",
      "epinephrine",
      "epinephrine_alpha_block",
      "isoproterenol",
      "phenylephrine",
      "acetylcholine",
    ];
    const drug = validDrugs.includes(o.drug as AutonomicDrugPresetId) ? (o.drug as AutonomicDrugPresetId) : "norepinephrine";
    return {
      kind,
      title,
      caption,
      drug,
      drugLabel: typeof o.drugLabel === "string" ? o.drugLabel.slice(0, 32) : undefined,
      showHr: o.showHr !== false,
    };
  }

  if (kind === "lung_compliance") {
    const validCurves: LungComplianceCurveId[] = ["normal", "emphysema", "fibrosis", "ards", "aging"];
    const rawCurves = Array.isArray(o.curves) ? o.curves.filter((x) => x && typeof x === "object") : [];
    const curves = rawCurves
      .slice(0, 5)
      .map((c) => {
        const cr = c as Record<string, unknown>;
        const id = validCurves.includes(cr.id as LungComplianceCurveId) ? (cr.id as LungComplianceCurveId) : "normal";
        return {
          id,
          label: typeof cr.label === "string" ? cr.label.slice(0, 36) : undefined,
          dashed: cr.dashed === true,
        };
      });
    return {
      kind,
      title,
      caption,
      curves: curves.length ? curves : [{ id: "emphysema", label: "Curve A" }, { id: "normal", label: "Normal", dashed: true }, { id: "fibrosis", label: "Curve B" }],
      showHysteresis: o.showHysteresis === true,
    };
  }

  if (kind === "spirogram") {
    const validPats: SpirogramPatternId[] = ["normal", "obstructive", "restrictive"];
    const pattern = validPats.includes(o.pattern as SpirogramPatternId) ? (o.pattern as SpirogramPatternId) : "normal";
    return {
      kind,
      title,
      caption,
      pattern,
      showVolumeBrackets: o.showVolumeBrackets !== false,
      showForcedCurve: o.showForcedCurve !== false,
    };
  }

  if (kind === "jvp_waveform") {
    const validJvp: JvpPatternId[] = [
      "normal",
      "tricuspid_regurg",
      "cannon_a",
      "constrictive_pericarditis",
      "cardiac_tamponade",
      "afib",
    ];
    const pattern = validJvp.includes(o.pattern as JvpPatternId) ? (o.pattern as JvpPatternId) : "normal";
    return {
      kind,
      title,
      caption,
      pattern,
      labelWaves: o.labelWaves !== false,
      showNormalRef: o.showNormalRef === true,
    };
  }

  if (kind === "pk_curve") {
    const validPk: PkPatternId[] = ["loading_vs_maintenance", "first_vs_zero_order", "iv_vs_oral", "therapeutic_window"];
    const pattern = validPk.includes(o.pattern as PkPatternId) ? (o.pattern as PkPatternId) : "loading_vs_maintenance";
    const labelCurves = Array.isArray(o.labelCurves) ? o.labelCurves.map((s) => String(s).slice(0, 36)).slice(0, 3) : undefined;
    return {
      kind,
      title,
      caption,
      pattern,
      labelCurves,
    };
  }

  if (kind === "membrane_transport") {
    const rawList = Array.isArray(o.transporters) ? o.transporters : [];
    const transporters: MembraneTransporter[] = rawList
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      .slice(0, 6)
      .map((t) => ({
        side: t.side === "basolateral" ? "basolateral" : "apical",
        name: String(t.name ?? "Channel").slice(0, 24),
        solutes: Array.isArray(t.solutes)
          ? t.solutes
              .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
              .slice(0, 3)
              .map((s) => ({
                label: String(s.label ?? "Solute").slice(0, 18),
                dir: s.dir === "out" ? "out" : "in",
              }))
          : [{ label: "Na⁺", dir: "in" }],
        atp: t.atp === true,
        inhibitedBy: typeof t.inhibitedBy === "string" && t.inhibitedBy.trim() ? t.inhibitedBy.trim().slice(0, 28) : undefined,
        blindedLabel: typeof t.blindedLabel === "string" && t.blindedLabel.trim() ? t.blindedLabel.trim().slice(0, 4) : undefined,
      }));
    if (!transporters.length) return null;
    return {
      kind,
      title,
      caption,
      lumenLabel: typeof o.lumenLabel === "string" ? o.lumenLabel.slice(0, 28) : undefined,
      cellLabel: typeof o.cellLabel === "string" ? o.cellLabel.slice(0, 28) : undefined,
      bloodLabel: typeof o.bloodLabel === "string" ? o.bloodLabel.slice(0, 28) : undefined,
      transporters,
      note: typeof o.note === "string" ? o.note.slice(0, 90) : undefined,
    };
  }

  if (kind === "metabolic_cycle") {
    const rawSteps = Array.isArray(o.steps) ? o.steps : [];
    const steps: MetabolicCycleStep[] = rawSteps
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      .slice(0, 24)
      .map((s) => ({
        reason: typeof s.reason==="string"?s.reason.trim().slice(0,300):undefined,
        metabolite: String(s.metabolite ?? "Intermediate").slice(0, 180),
        enzyme: typeof s.enzyme === "string" && s.enzyme.trim() ? s.enzyme.trim().slice(0, 180) : undefined,
        entry: typeof s.entry === "string" && s.entry.trim() ? s.entry.trim().slice(0, 180) : undefined,
        exit: typeof s.exit === "string" && s.exit.trim() ? s.exit.trim().slice(0, 180) : undefined,
        defect: typeof s.defect === "string" && s.defect.trim() ? s.defect.trim().slice(0, 180) : undefined,
        compartment: typeof s.compartment === "string" && s.compartment.trim() ? s.compartment.trim().slice(0, 60) : undefined,
        branch: typeof s.branch === "string" && s.branch.trim() ? s.branch.trim().slice(0, 120) : undefined,
        blindedLabel: typeof s.blindedLabel === "string" && s.blindedLabel.trim() ? s.blindedLabel.trim().slice(0, 4) : undefined,
      }));
    if (steps.length < 2) return null;
    return {
      kind,
      title,
      caption,
      topology:o.topology==="linear"||o.topology==="cycle"?o.topology:undefined,
      summary:typeof o.summary==="string"?o.summary.slice(0,350):undefined,
      centerLabel: typeof o.centerLabel === "string" ? o.centerLabel.slice(0, 180) : undefined,
      steps,
    };
  }

  if (kind === "feedback_axis") {
    const rawTiers = Array.isArray(o.tiers) ? o.tiers : [];
    const tiers: FeedbackTier[] = rawTiers
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      .slice(0, 4)
      .map((t) => ({
        organ: String(t.organ ?? "Gland").slice(0, 32),
        hormone: typeof t.hormone === "string" && t.hormone.trim() ? t.hormone.trim().slice(0, 32) : undefined,
        status: t.status === "high" || t.status === "low" || t.status === "normal" ? t.status : undefined,
      }));
    if (tiers.length < 2) return null;
    return {
      kind,
      title,
      caption,
      tiers,
      feedbackLabel: typeof o.feedbackLabel === "string" ? o.feedbackLabel.slice(0, 30) : undefined,
      defectNote: typeof o.defectNote === "string" ? o.defectNote.slice(0, 80) : undefined,
    };
  }

  return null;
}
