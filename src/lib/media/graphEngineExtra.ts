// Extended USMLE parametric SVG medical graph renderers (zero external deps, $0 API image cost):
// Action Potential, Nephron PCT TF/P Ratio, Autonomic BP/HR Tracing, Lung Compliance,
// Spirometry Volume-Time Spirogram, Jugular Venous Pulse (JVP), and Pharmacokinetics Curves.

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
  MetabolicCycleSpec,
  MetabolicCycleStep,
  NephronSoluteId,
  NephronTfpSpec,
  PkCurveSpec,
  PkPatternId,
  SpirogramPatternId,
  SpirogramSpec,
} from "./graphTypes";

const PALETTE = ["#135d8a", "#c0392b", "#1e7e4f", "#b45309", "#0f766e", "#6d28d9", "#374151"];

function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fin(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function wrapSvg(w: number, h: number, body: string, title?: string): string {
  const titleBar = title
    ? `<text x="${w / 2}" y="26" text-anchor="middle" font-size="15" font-weight="700" fill="#0f172a">${escXml(title)}</text>`
    : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#ffffff">`,
    `<rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff"/>`,
    titleBar,
    body,
    `</svg>`,
  ].join("");
}

function polylinePath(pts: [number, number][]): string {
  if (!pts.length) return "";
  return pts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${fin(x, 0).toFixed(1)},${fin(y, 0).toFixed(1)}`)
    .join(" ");
}

// ---------- 13. Cardiac Action Potential (Ventricular & Pacemaker) ----------

function ventricularCurve(overlay: ActionPotentialOverlayId): [number, number][] {
  // x in ms [0..450], y in mV [-100..40]
  let rmp = -90;
  let upstrokeEnd = 58; // phase 0 duration (normal 58ms - 50ms = 8ms)
  let peak = 25;
  let notch = 8;
  let plateauEnd = 240;
  let repolEnd = 310;

  if (overlay === "class_ia") {
    upstrokeEnd = 74;
    peak = 16;
    plateauEnd = 295;
    repolEnd = 375;
  } else if (overlay === "class_ib") {
    upstrokeEnd = 62;
    plateauEnd = 195;
    repolEnd = 255;
  } else if (overlay === "class_ic") {
    upstrokeEnd = 86;
    peak = 10;
    plateauEnd = 245;
    repolEnd = 315;
  } else if (overlay === "class_iii") {
    plateauEnd = 310;
    repolEnd = 395;
  } else if (overlay === "hyperkalemia") {
    rmp = -74;
    upstrokeEnd = 76;
    peak = 12;
    plateauEnd = 215;
    repolEnd = 280;
  } else if (overlay === "hypocalcemia") {
    plateauEnd = 305;
    repolEnd = 375;
  }

  return [
    [0, rmp],
    [50, rmp],
    [upstrokeEnd, peak],
    [upstrokeEnd + 16, notch],
    [upstrokeEnd + 34, notch + 2],
    [plateauEnd, notch - 4],
    [(plateauEnd + repolEnd) / 2, -45],
    [repolEnd, rmp],
    [440, rmp],
  ];
}

function pacemakerCurve(overlay: ActionPotentialOverlayId): [number, number][] {
  // x in ms [0..900], y in mV [-80..20]
  const slowSlope = overlay === "class_ii" || overlay === "class_iv";
  const period = slowSlope ? 520 : 340;
  const thresh = overlay === "class_iv" ? -32 : -40;
  const peak = overlay === "class_iv" ? 4 : 14;
  const pts: [number, number][] = [];
  for (let t = 0; t <= 880; t += 6) {
    const ph = t % period;
    const f = ph / period;
    let v = -62;
    if (f < 0.45) {
      // Phase 4 slow depolarization (If funny current)
      v = -62 + (thresh - -62) * (f / 0.45);
    } else if (f < 0.65) {
      // Phase 0 Ca2+ upstroke
      const u = (f - 0.45) / 0.2;
      v = thresh + (peak - thresh) * Math.sin((u * Math.PI) / 2);
    } else {
      // Phase 3 K+ repolarization
      const u = (f - 0.65) / 0.35;
      v = peak - (peak - -62) * (0.5 - 0.5 * Math.cos(u * Math.PI));
    }
    pts.push([t, v]);
  }
  return pts;
}

export function renderActionPotential(spec: ActionPotentialSpec): string {
  const w = 640;
  const h = 400;
  const pLeft = 72;
  const pRight = 28;
  const pTop = spec.title ? 46 : 26;
  const pBot = 62;
  const pw = w - pLeft - pRight;
  const ph = h - pTop - pBot;

  const isPace = spec.cellType === "pacemaker";
  const xMax = isPace ? 900 : 450;
  const yMin = isPace ? -80 : -100;
  const yMax = isPace ? 25 : 40;
  const sx = (x: number) => pLeft + (x / xMax) * pw;
  const sy = (y: number) => pTop + ph - ((y - yMin) / (yMax - yMin)) * ph;

  const parts: string[] = [];
  const yTicks = isPace ? [-80, -60, -40, -20, 0, 20] : [-100, -80, -60, -40, -20, 0, 20, 40];
  for (const yt of yTicks) {
    const py = sy(yt);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="${yt === 0 ? "#cbd5e1" : "#eef2f6"}" stroke-width="1"/>`);
    parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}</text>`);
  }
  const xTicks = isPace ? [0, 200, 400, 600, 800] : [0, 100, 200, 300, 400];
  for (const xt of xTicks) {
    const px = sx(xt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pTop}" x2="${px.toFixed(1)}" y2="${pTop + ph}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pTop + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${xt}</text>`);
  }
  parts.push(`<line x1="${pLeft}" y1="${pTop}" x2="${pLeft}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<line x1="${pLeft}" y1="${pTop + ph}" x2="${pLeft + pw}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<text x="${pLeft + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">Time (ms)</text>`);
  parts.push(`<text x="20" y="${pTop + ph / 2}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" transform="rotate(-90 20 ${pTop + ph / 2})">Membrane Potential (mV)</text>`);

  // Threshold reference line
  const threshY = sy(isPace ? -40 : -70);
  parts.push(`<line x1="${pLeft}" y1="${threshY.toFixed(1)}" x2="${pLeft + pw}" y2="${threshY.toFixed(1)}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 4"/>`);
  parts.push(`<text x="${pLeft + pw - 4}" y="${(threshY - 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">Threshold</text>`);

  const basePts = (isPace ? pacemakerCurve("none") : ventricularCurve("none")).map(([x, y]): [number, number] => [sx(x), sy(y)]);
  const hasOverlay = spec.overlay && spec.overlay !== "none";
  parts.push(`<path d="${polylinePath(basePts)}" fill="none" stroke="${hasOverlay ? "#64748b" : "#135d8a"}" stroke-width="${hasOverlay ? "2" : "2.8"}" ${hasOverlay ? 'stroke-dasharray="6 4"' : ""}/>`);

  if (hasOverlay) {
    const ovPts = (isPace ? pacemakerCurve(spec.overlay!) : ventricularCurve(spec.overlay!)).map(([x, y]): [number, number] => [sx(x), sy(y)]);
    parts.push(`<path d="${polylinePath(ovPts)}" fill="none" stroke="#c0392b" stroke-width="2.8"/>`);
  }

  if (spec.labelPhases !== false) {
    const phaseMarks: [number, number, string][] = isPace
      ? [
          [75, -57, "Phase 4"],
          [170, -14, "Phase 0"],
          [285, -18, "Phase 3"],
        ]
      : [
          [38, -28, "0"],
          [72, 24, "1"],
          [155, 16, "2"],
          [282, -32, "3"],
          [390, -80, "4"],
        ];
    for (const [x, y, lbl] of phaseMarks) {
      parts.push(`<text x="${sx(x).toFixed(1)}" y="${sy(y).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#135d8a">${lbl}</text>`);
    }
  }

  // Legend
  const lx = pLeft + pw - 190;
  const ly = pTop + 10;
  parts.push(`<rect x="${lx}" y="${ly}" width="182" height="${hasOverlay ? 44 : 24}" rx="6" fill="#ffffff" fill-opacity="0.92" stroke="#cbd5e1"/>`);
  parts.push(`<line x1="${lx + 10}" y1="${ly + 12}" x2="${lx + 30}" y2="${ly + 12}" stroke="${hasOverlay ? "#64748b" : "#135d8a"}" stroke-width="2.2" ${hasOverlay ? 'stroke-dasharray="5 3"' : ""}/>`);
  parts.push(`<text x="${lx + 36}" y="${ly + 16}" font-size="11" fill="#1e293b">Baseline (${isPace ? "SA/AV node" : "Myocyte"})</text>`);
  if (hasOverlay) {
    const ovLabel = spec.overlayLabel || "With intervention";
    parts.push(`<line x1="${lx + 10}" y1="${ly + 31}" x2="${lx + 30}" y2="${ly + 31}" stroke="#c0392b" stroke-width="2.6"/>`);
    parts.push(`<text x="${lx + 36}" y="${ly + 35}" font-size="11" font-weight="600" fill="#c0392b">${escXml(ovLabel)}</text>`);
  }

  return wrapSvg(w, h, parts.join(""), spec.title);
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
  const w = 640;
  const h = 400;
  const pLeft = 72;
  const pRight = 118;
  const pTop = spec.title ? 46 : 26;
  const pBot = 62;
  const pw = w - pLeft - pRight;
  const ph = h - pTop - pBot;

  const solutes: NephronSoluteId[] = spec.solutes?.length ? spec.solutes : ["pah", "inulin", "cl", "na", "hco3", "glucose"];
  const yMax = solutes.includes("pah") ? 4.0 : 3.2;
  const sx = (pct: number) => pLeft + (pct / 100) * pw;
  const sy = (val: number) => pTop + ph - (Math.min(yMax, Math.max(0, val)) / yMax) * ph;

  const parts: string[] = [];
  for (let yt = 0; yt <= Math.ceil(yMax); yt += 1) {
    const py = sy(yt);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="${yt === 1 ? "#94a3b8" : "#eef2f6"}" stroke-width="${yt === 1 ? "1.3" : "1"}" ${yt === 1 ? 'stroke-dasharray="4 4"' : ""}/>`);
    parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt.toFixed(1)}</text>`);
  }
  for (const xt of [0, 25, 50, 75, 100]) {
    const px = sx(xt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pTop}" x2="${px.toFixed(1)}" y2="${pTop + ph}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pTop + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${xt}%</text>`);
  }
  parts.push(`<line x1="${pLeft}" y1="${pTop}" x2="${pLeft}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<line x1="${pLeft}" y1="${pTop + ph}" x2="${pLeft + pw}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<text x="${pLeft + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">Distance Along Proximal Convoluted Tubule (%)</text>`);
  parts.push(`<text x="20" y="${pTop + ph / 2}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" transform="rotate(-90 20 ${pTop + ph / 2})">Tubular Fluid / Plasma [TF/P] Ratio</text>`);

  const labelYUsed: number[] = [];
  solutes.forEach((sol, idx) => {
    const def = SOLUTE_DEFS[sol];
    if (!def) return;
    const pts: [number, number][] = [];
    for (let i = 0; i <= 50; i++) {
      const f = i / 50;
      pts.push([sx(f * 100), sy(def.fn(f))]);
    }
    const color = def.color || PALETTE[idx % PALETTE.length];
    parts.push(`<path d="${polylinePath(pts)}" fill="none" stroke="${color}" stroke-width="2.5"/>`);
    let ly = pts[pts.length - 1][1] + 4;
    for (const prev of labelYUsed) {
      if (Math.abs(ly - prev) < 14) ly = prev + 14;
    }
    labelYUsed.push(ly);
    const lbl = spec.blinded ? `Curve ${String.fromCharCode(65 + idx)}` : def.label;
    parts.push(`<text x="${pLeft + pw + 8}" y="${ly.toFixed(1)}" font-size="11" font-weight="700" fill="${color}">${escXml(lbl)}</text>`);
  });

  return wrapSvg(w, h, parts.join(""), spec.title);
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
  const w = 640;
  const h = spec.showHr !== false ? 420 : 280;
  const pLeft = 68;
  const pRight = 24;
  const pTop = spec.title ? 46 : 26;
  const pw = w - pLeft - pRight;
  const bpH = spec.showHr !== false ? 185 : 195;
  const hrTop = pTop + bpH + 34;
  const hrH = 115;

  const prof = AUTO_PROFILES[spec.drug] ?? AUTO_PROFILES.norepinephrine;
  const sx = (t: number) => pLeft + (t / 100) * pw;
  const syBp = (mmhg: number) => pTop + bpH - ((mmhg - 30) / 160) * bpH;
  const syHr = (bpm: number) => hrTop + hrH - ((bpm - 30) / 130) * hrH;

  // Smooth response envelope: baseline 0..22, drug onset at 22, peak 45..70, decay 70..100
  const env = (t: number) => {
    if (t <= 22) return 0;
    if (t < 42) return 0.5 - 0.5 * Math.cos(((t - 22) / 20) * Math.PI);
    if (t <= 68) return 1;
    return 0.5 + 0.5 * Math.cos(((t - 68) / 32) * Math.PI);
  };

  const parts: string[] = [];
  // BP panel
  for (const yt of [40, 80, 120, 160]) {
    const py = syBp(yt);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}</text>`);
  }
  parts.push(`<rect x="${pLeft}" y="${pTop}" width="${pw}" height="${bpH}" fill="none" stroke="#334155" stroke-width="1.3"/>`);
  parts.push(`<text x="18" y="${pTop + bpH / 2}" text-anchor="middle" font-size="11" font-weight="600" fill="#1e293b" transform="rotate(-90 18 ${pTop + bpH / 2})">Blood Pressure (mm Hg)</text>`);

  // Drug infusion arrow
  const ax = sx(22);
  parts.push(`<line x1="${ax.toFixed(1)}" y1="${pTop}" x2="${ax.toFixed(1)}" y2="${spec.showHr !== false ? hrTop + hrH : pTop + bpH}" stroke="#b45309" stroke-width="1.4" stroke-dasharray="4 3"/>`);
  parts.push(`<rect x="${(ax + 4).toFixed(1)}" y="${pTop + 6}" width="114" height="20" rx="4" fill="#fef3c7" stroke="#f59e0b"/>`);
  parts.push(`<text x="${(ax + 10).toFixed(1)}" y="${pTop + 20}" font-size="11" font-weight="700" fill="#92400e">↑ ${escXml(spec.drugLabel || "Drug given")}</text>`);

  const sbpPts: [number, number][] = [];
  const dbpPts: [number, number][] = [];
  const mapPts: [number, number][] = [];
  const pulsePts: [number, number][] = [];
  for (let i = 0; i <= 160; i++) {
    const t = (i / 160) * 100;
    const e = env(t);
    const s = prof.sbp[0] + (prof.sbp[1] - prof.sbp[0]) * e;
    const d = prof.dbp[0] + (prof.dbp[1] - prof.dbp[0]) * e;
    const m = d + (s - d) / 3;
    const osc = Math.sin(i * 1.45);
    const val = (s + d) / 2 + ((s - d) / 2) * osc;
    sbpPts.push([sx(t), syBp(s)]);
    dbpPts.push([sx(t), syBp(d)]);
    mapPts.push([sx(t), syBp(m)]);
    pulsePts.push([sx(t), syBp(val)]);
  }
  parts.push(`<path d="${polylinePath(pulsePts)}" fill="none" stroke="#93c5fd" stroke-width="1.1"/>`);
  parts.push(`<path d="${polylinePath(sbpPts)}" fill="none" stroke="#135d8a" stroke-width="2.1"/>`);
  parts.push(`<path d="${polylinePath(dbpPts)}" fill="none" stroke="#135d8a" stroke-width="2.1"/>`);
  parts.push(`<path d="${polylinePath(mapPts)}" fill="none" stroke="#c0392b" stroke-width="2.3" stroke-dasharray="5 3"/>`);

  // Mini BP legend
  parts.push(`<text x="${pLeft + pw - 8}" y="${pTop + 16}" text-anchor="end" font-size="10" font-weight="600" fill="#135d8a">SBP / DBP (solid) · <tspan fill="#c0392b">MAP (dashed)</tspan></text>`);

  if (spec.showHr !== false) {
    for (const yt of [40, 80, 120, 150]) {
      const py = syHr(yt);
      parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="#eef2f6" stroke-width="1"/>`);
      parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}</text>`);
    }
    parts.push(`<rect x="${pLeft}" y="${hrTop}" width="${pw}" height="${hrH}" fill="none" stroke="#334155" stroke-width="1.3"/>`);
    parts.push(`<text x="18" y="${hrTop + hrH / 2}" text-anchor="middle" font-size="11" font-weight="600" fill="#1e293b" transform="rotate(-90 18 ${hrTop + hrH / 2})">Heart Rate (bpm)</text>`);
    const hrPts: [number, number][] = [];
    for (let i = 0; i <= 100; i++) {
      const e = env(i);
      const hr = prof.hr[0] + (prof.hr[1] - prof.hr[0]) * e;
      hrPts.push([sx(i), syHr(hr)]);
    }
    parts.push(`<path d="${polylinePath(hrPts)}" fill="none" stroke="#1e7e4f" stroke-width="2.6"/>`);
    parts.push(`<text x="${pLeft + pw / 2}" y="${h - 10}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">Time →</text>`);
  }

  return wrapSvg(w, h, parts.join(""), spec.title);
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
  const w = 640;
  const h = 400;
  const pLeft = 72;
  const pRight = 28;
  const pTop = spec.title ? 46 : 26;
  const pBot = 62;
  const pw = w - pLeft - pRight;
  const ph = h - pTop - pBot;

  const sx = (p: number) => pLeft + (p / 35) * pw;
  const sy = (v: number) => pTop + ph - (v / 8) * ph;

  const parts: string[] = [];
  for (const yt of [0, 2, 4, 6, 8]) {
    const py = sy(yt);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}</text>`);
  }
  for (const xt of [0, 5, 10, 15, 20, 25, 30, 35]) {
    const px = sx(xt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pTop}" x2="${px.toFixed(1)}" y2="${pTop + ph}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pTop + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${xt}</text>`);
  }
  parts.push(`<line x1="${pLeft}" y1="${pTop}" x2="${pLeft}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<line x1="${pLeft}" y1="${pTop + ph}" x2="${pLeft + pw}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<text x="${pLeft + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">Transpulmonary Pressure (cm H₂O)</text>`);
  parts.push(`<text x="20" y="${pTop + ph / 2}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" transform="rotate(-90 20 ${pTop + ph / 2})">Lung Volume (L)</text>`);

  const curves = spec.curves?.length
    ? spec.curves
    : [
        { id: "emphysema" as const, label: "Curve A" },
        { id: "normal" as const, label: "Curve B (Normal)", dashed: true },
        { id: "fibrosis" as const, label: "Curve C" },
      ];

  curves.forEach((c, idx) => {
    const p = COMPLIANCE_PARAMS[c.id] ?? COMPLIANCE_PARAMS.normal;
    const pts: [number, number][] = [];
    for (let i = 0; i <= 60; i++) {
      const pres = (i / 60) * 34;
      const vol = p.base + (p.vMax - p.base) * (1 - Math.exp(-p.k * pres));
      pts.push([sx(pres), sy(vol)]);
    }
    const color = p.color || PALETTE[idx % PALETTE.length];
    parts.push(`<path d="${polylinePath(pts)}" fill="none" stroke="${color}" stroke-width="2.6" ${c.dashed ? 'stroke-dasharray="6 4"' : ""}/>`);
    if (spec.showHysteresis && c.id === "normal") {
      // Inspiration limb lies below expiration limb
      const insp: [number, number][] = [];
      for (let i = 0; i <= 60; i++) {
        const pres = (i / 60) * 34;
        const expV = p.base + (p.vMax - p.base) * (1 - Math.exp(-p.k * pres));
        const lag = Math.sin((pres / 34) * Math.PI) * 0.95;
        insp.push([sx(pres), sy(Math.max(p.base, expV - lag))]);
      }
      parts.push(`<path d="${polylinePath(insp)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-dasharray="3 3"/>`);
    }
  });

  // Legend bottom-right
  const lx = pLeft + pw - 210;
  const ly = pTop + ph - (curves.length * 19 + 14);
  parts.push(`<rect x="${lx}" y="${ly}" width="202" height="${curves.length * 19 + 10}" rx="6" fill="#ffffff" fill-opacity="0.93" stroke="#cbd5e1"/>`);
  curves.forEach((c, i) => {
    const p = COMPLIANCE_PARAMS[c.id] ?? COMPLIANCE_PARAMS.normal;
    const color = p.color || PALETTE[i % PALETTE.length];
    const rowY = ly + 15 + i * 19;
    parts.push(`<line x1="${lx + 10}" y1="${rowY - 4}" x2="${lx + 30}" y2="${rowY - 4}" stroke="${color}" stroke-width="2.5" ${c.dashed ? 'stroke-dasharray="5 3"' : ""}/>`);
    parts.push(`<text x="${lx + 36}" y="${rowY}" font-size="11" fill="#1e293b">${escXml(c.label || p.label)}</text>`);
  });

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 17. Spirometry Volume–Time Spirogram ----------

const SPIRO_PARAMS: Record<SpirogramPatternId, { rv: number; erv: number; tv: number; irv: number; fev1Ratio: number }> = {
  normal: { rv: 1.2, erv: 1.1, tv: 0.5, irv: 3.0, fev1Ratio: 0.8 },
  obstructive: { rv: 2.8, erv: 1.2, tv: 0.5, irv: 2.5, fev1Ratio: 0.52 },
  restrictive: { rv: 0.8, erv: 0.7, tv: 0.4, irv: 1.6, fev1Ratio: 0.88 },
};

export function renderSpirogram(spec: SpirogramSpec): string {
  const w = 640;
  const h = 400;
  const pLeft = 68;
  const pRight = spec.showVolumeBrackets !== false ? 148 : 30;
  const pTop = spec.title ? 46 : 26;
  const pBot = 58;
  const pw = w - pLeft - pRight;
  const ph = h - pTop - pBot;

  const p = SPIRO_PARAMS[spec.pattern] ?? SPIRO_PARAMS.normal;
  const frc = p.rv + p.erv;
  const tlc = frc + p.tv + p.irv;
  const vc = p.erv + p.tv + p.irv;

  const sx = (t: number) => pLeft + (t / 14) * pw;
  const sy = (v: number) => pTop + ph - (v / 7.5) * ph;

  const parts: string[] = [];
  for (const yt of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const py = sy(yt);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}</text>`);
  }
  parts.push(`<line x1="${pLeft}" y1="${pTop}" x2="${pLeft}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<line x1="${pLeft}" y1="${pTop + ph}" x2="${pLeft + pw}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<text x="${pLeft + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">Time (s)</text>`);
  parts.push(`<text x="18" y="${pTop + ph / 2}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" transform="rotate(-90 18 ${pTop + ph / 2})">Lung Volume (L)</text>`);

  // Horizontal dashed guide lines for RV, FRC, TLC
  for (const [val, lbl] of [
    [p.rv, "RV"],
    [frc, "FRC"],
    [tlc, "TLC"],
  ] as [number, string][]) {
    const py = sy(val);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="4 4"/>`);
    parts.push(`<text x="${pLeft + 6}" y="${(py - 4).toFixed(1)}" font-size="10" font-weight="600" fill="#64748b">${lbl} (${val.toFixed(1)} L)</text>`);
  }

  // Tidal breathing (0..4.5s), maximal inhale to TLC (4.5..6.0s), forced exhale to RV (6.0..10.5s), tidal return (10.5..14s)
  const pts: [number, number][] = [];
  for (let i = 0; i <= 220; i++) {
    const t = (i / 220) * 14;
    let vol = frc;
    if (t < 4.5) {
      vol = frc + (p.tv / 2) * (1 - Math.cos((t / 1.5) * Math.PI * 2));
    } else if (t < 6.0) {
      const u = (t - 4.5) / 1.5;
      vol = frc + (tlc - frc) * (0.5 - 0.5 * Math.cos(u * Math.PI));
    } else if (t < 10.5) {
      const dt = t - 6.0;
      const k = spec.pattern === "obstructive" ? 0.72 : spec.pattern === "restrictive" ? 2.1 : 1.65;
      vol = p.rv + vc * Math.exp(-k * dt);
    } else {
      const u = (t - 10.5) / 3.5;
      vol = p.rv + (frc - p.rv) * Math.min(1, u * 2.5) + (u > 0.4 ? (p.tv / 2) * (1 - Math.cos(((t - 11.9) / 1.5) * Math.PI * 2)) : 0);
    }
    pts.push([sx(t), sy(vol)]);
  }
  parts.push(`<path d="${polylinePath(pts)}" fill="none" stroke="#135d8a" stroke-width="2.6"/>`);

  if (spec.showForcedCurve !== false) {
    const t1 = 7.0; // 1s after forced expiration starts at t=6.0
    const fev1 = vc * p.fev1Ratio;
    const x1 = sx(t1);
    const yTop = sy(tlc);
    const y1 = sy(tlc - fev1);
    parts.push(`<line x1="${x1.toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="#c0392b" stroke-width="2"/>`);
    parts.push(`<circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="3.5" fill="#c0392b"/>`);
    parts.push(`<text x="${(x1 + 6).toFixed(1)}" y="${((yTop + y1) / 2 + 4).toFixed(1)}" font-size="11" font-weight="700" fill="#c0392b">FEV₁/FVC ≈ ${Math.round(p.fev1Ratio * 100)}%</text>`);
  }

  if (spec.showVolumeBrackets !== false) {
    const bx1 = pLeft + pw + 14;
    const bx2 = pLeft + pw + 74;
    const drawBracket = (x: number, vLow: number, vHigh: number, lbl: string, color: string) => {
      const y1 = sy(vHigh);
      const y2 = sy(vLow);
      parts.push(`<path d="M${x},${y1.toFixed(1)} H${x + 6} V${y2.toFixed(1)} H${x}" fill="none" stroke="${color}" stroke-width="1.6"/>`);
      parts.push(`<text x="${x + 11}" y="${((y1 + y2) / 2 + 4).toFixed(1)}" font-size="11" font-weight="700" fill="${color}">${lbl}</text>`);
    };
    drawBracket(bx1, frc + p.tv, tlc, "IRV", "#135d8a");
    drawBracket(bx1, frc, frc + p.tv, "TV", "#0f766e");
    drawBracket(bx1, p.rv, frc, "ERV", "#b45309");
    drawBracket(bx1, 0, p.rv, "RV", "#64748b");
    drawBracket(bx2, p.rv, tlc, "VC", "#c0392b");
    drawBracket(bx2, 0, frc, "FRC", "#475569");
  }

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 18. Jugular Venous Pulse (JVP) Waveform ----------

function sampleJvp(pattern: JvpPatternId, u: number): number {
  // u in [0..1] one cardiac cycle; returns height in cm H2O [2..16]
  const gauss = (center: number, sd: number) => Math.exp(-0.5 * Math.pow((u - center) / sd, 2));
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
  const w = 640;
  const h = 360;
  const pLeft = 68;
  const pRight = 24;
  const pTop = spec.title ? 46 : 26;
  const pBot = 54;
  const pw = w - pLeft - pRight;
  const ph = h - pTop - pBot;

  const sx = (t: number) => pLeft + (t / 2) * pw; // 2 cardiac cycles
  const sy = (v: number) => pTop + ph - ((v - 1) / 17) * ph;

  const parts: string[] = [];
  for (const yt of [4, 8, 12, 16]) {
    const py = sy(yt);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}</text>`);
  }
  parts.push(`<line x1="${pLeft}" y1="${pTop}" x2="${pLeft}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<line x1="${pLeft}" y1="${pTop + ph}" x2="${pLeft + pw}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<text x="${pLeft + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">Cardiac Cycles (Time →)</text>`);
  parts.push(`<text x="18" y="${pTop + ph / 2}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" transform="rotate(-90 18 ${pTop + ph / 2})">Jugular Venous Pressure (cm H₂O)</text>`);

  if (spec.showNormalRef && spec.pattern !== "normal") {
    const refPts: [number, number][] = [];
    for (let i = 0; i <= 200; i++) {
      const t = (i / 200) * 2;
      refPts.push([sx(t), sy(sampleJvp("normal", t % 1))]);
    }
    parts.push(`<path d="${polylinePath(refPts)}" fill="none" stroke="#94a3b8" stroke-width="1.8" stroke-dasharray="5 4"/>`);
  }

  const pts: [number, number][] = [];
  for (let i = 0; i <= 240; i++) {
    const t = (i / 240) * 2;
    pts.push([sx(t), sy(sampleJvp(spec.pattern, t % 1))]);
  }
  parts.push(`<path d="${polylinePath(pts)}" fill="none" stroke="#135d8a" stroke-width="2.8"/>`);

  if (spec.labelWaves !== false) {
    const markers: [number, string, number][] =
      spec.pattern === "tricuspid_regurg"
        ? [
            [0.14, "a", -12],
            [0.48, "c–v", -12],
            [0.8, "y", 16],
          ]
        : [
            ...(spec.pattern === "afib" ? [] : ([[0.14, "a", -12]] as [number, string, number][])),
            [0.28, "c", -10],
            [0.42, "x", 16],
            [0.66, "v", -12],
            [0.82, "y", 16],
          ];
    for (const [u, lbl, dy] of markers) {
      const x = sx(u);
      const y = sy(sampleJvp(spec.pattern, u)) + dy;
      parts.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#c0392b">${lbl}</text>`);
    }
  }

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 19. Pharmacokinetics Concentration–Time Curve ----------

export function renderPkCurve(spec: PkCurveSpec): string {
  const w = 640;
  const h = 400;
  const pLeft = 72;
  const pRight = 28;
  const pTop = spec.title ? 46 : 26;
  const pBot = 62;
  const pw = w - pLeft - pRight;
  const ph = h - pTop - pBot;

  const sx = (t: number, tMax = 6) => pLeft + (t / tMax) * pw;
  const sy = (c: number) => pTop + ph - (Math.min(105, Math.max(0, c)) / 105) * ph;

  const parts: string[] = [];
  for (const yt of [0, 25, 50, 75, 100]) {
    const py = sy(yt);
    parts.push(`<line x1="${pLeft}" y1="${py.toFixed(1)}" x2="${pLeft + pw}" y2="${py.toFixed(1)}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${pLeft - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}</text>`);
  }
  for (const xt of [0, 1, 2, 3, 4, 5, 6]) {
    const px = sx(xt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pTop}" x2="${px.toFixed(1)}" y2="${pTop + ph}" stroke="#eef2f6" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pTop + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${xt} t½</text>`);
  }
  parts.push(`<line x1="${pLeft}" y1="${pTop}" x2="${pLeft}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<line x1="${pLeft}" y1="${pTop + ph}" x2="${pLeft + pw}" y2="${pTop + ph}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<text x="${pLeft + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">Time (Half-Lives)</text>`);
  parts.push(`<text x="20" y="${pTop + ph / 2}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" transform="rotate(-90 20 ${pTop + ph / 2})">Plasma Concentration (% Css or Cmax)</text>`);

  const lbls = spec.labelCurves ?? [];
  const legend: { label: string; color: string; dashed?: boolean }[] = [];

  if (spec.pattern === "loading_vs_maintenance") {
    const cssY = sy(80);
    parts.push(`<line x1="${pLeft}" y1="${cssY.toFixed(1)}" x2="${pLeft + pw}" y2="${cssY.toFixed(1)}" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 4"/>`);
    parts.push(`<text x="${pLeft + pw - 4}" y="${(cssY - 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">Steady State (Css)</text>`);
    const maint: [number, number][] = [];
    const load: [number, number][] = [];
    for (let i = 0; i <= 120; i++) {
      const t = (i / 120) * 6;
      const cMaint = 80 * (1 - Math.pow(0.5, t));
      const cLoad = 80 + 8 * Math.sin(t * Math.PI * 2) * Math.exp(-0.25 * t);
      maint.push([sx(t), sy(cMaint)]);
      load.push([sx(t), sy(t === 0 ? 88 : cLoad)]);
    }
    parts.push(`<path d="${polylinePath(load)}" fill="none" stroke="#c0392b" stroke-width="2.6"/>`);
    parts.push(`<path d="${polylinePath(maint)}" fill="none" stroke="#135d8a" stroke-width="2.6" stroke-dasharray="6 4"/>`);
    legend.push({ label: lbls[0] || "Loading dose + maintenance", color: "#c0392b" });
    legend.push({ label: lbls[1] || "Constant infusion (4–5 t½)", color: "#135d8a", dashed: true });
  } else if (spec.pattern === "first_vs_zero_order") {
    const first: [number, number][] = [];
    const zero: [number, number][] = [];
    for (let i = 0; i <= 100; i++) {
      const t = (i / 100) * 6;
      first.push([sx(t), sy(100 * Math.pow(0.5, t))]);
      zero.push([sx(t), sy(Math.max(0, 100 - 20 * t))]);
    }
    parts.push(`<path d="${polylinePath(first)}" fill="none" stroke="#135d8a" stroke-width="2.7"/>`);
    parts.push(`<path d="${polylinePath(zero)}" fill="none" stroke="#c0392b" stroke-width="2.7" stroke-dasharray="6 4"/>`);
    legend.push({ label: lbls[0] || "First-order (constant fraction)", color: "#135d8a" });
    legend.push({ label: lbls[1] || "Zero-order (constant amount)", color: "#c0392b", dashed: true });
  } else if (spec.pattern === "iv_vs_oral") {
    const iv: [number, number][] = [];
    const oral: [number, number][] = [];
    for (let i = 0; i <= 120; i++) {
      const t = (i / 120) * 6;
      iv.push([sx(t), sy(98 * Math.exp(-0.693 * t))]);
      const cOral = 118 * (Math.exp(-0.693 * t) - Math.exp(-2.6 * t));
      oral.push([sx(t), sy(Math.max(0, cOral))]);
    }
    parts.push(`<path d="${polylinePath(iv)}" fill="none" stroke="#135d8a" stroke-width="2.7"/>`);
    parts.push(`<path d="${polylinePath(oral)}" fill="none" stroke="#1e7e4f" stroke-width="2.7"/>`);
    legend.push({ label: lbls[0] || "IV bolus (F = 100%)", color: "#135d8a" });
    legend.push({ label: lbls[1] || "Oral dose (F < 100%, Tmax)", color: "#1e7e4f" });
  } else {
    // Therapeutic window
    const yMtc = sy(82);
    const yMec = sy(35);
    parts.push(`<rect x="${pLeft}" y="${yMtc.toFixed(1)}" width="${pw}" height="${(yMec - yMtc).toFixed(1)}" fill="#dcfce7" fill-opacity="0.65"/>`);
    parts.push(`<line x1="${pLeft}" y1="${yMtc.toFixed(1)}" x2="${pLeft + pw}" y2="${yMtc.toFixed(1)}" stroke="#c0392b" stroke-width="1.5" stroke-dasharray="5 3"/>`);
    parts.push(`<text x="${pLeft + 6}" y="${(yMtc - 4).toFixed(1)}" font-size="10" font-weight="700" fill="#c0392b">Minimum Toxic Concentration (MTC)</text>`);
    parts.push(`<line x1="${pLeft}" y1="${yMec.toFixed(1)}" x2="${pLeft + pw}" y2="${yMec.toFixed(1)}" stroke="#1e7e4f" stroke-width="1.5" stroke-dasharray="5 3"/>`);
    parts.push(`<text x="${pLeft + 6}" y="${(yMec + 12).toFixed(1)}" font-size="10" font-weight="700" fill="#1e7e4f">Minimum Effective Concentration (MEC)</text>`);
    const curve: [number, number][] = [];
    for (let i = 0; i <= 140; i++) {
      const t = (i / 140) * 6;
      const doseIdx = Math.floor(t);
      const dt = t - doseIdx;
      const peak = Math.min(72, 48 + doseIdx * 8);
      const val = peak * Math.exp(-0.52 * dt);
      curve.push([sx(t), sy(val)]);
    }
    parts.push(`<path d="${polylinePath(curve)}" fill="none" stroke="#135d8a" stroke-width="2.5"/>`);
    legend.push({ label: lbls[0] || "Repeated dosing in window", color: "#135d8a" });
  }

  if (legend.length) {
    const lx = pLeft + pw - 215;
    const ly = pTop + 10;
    parts.push(`<rect x="${lx}" y="${ly}" width="206" height="${legend.length * 19 + 10}" rx="6" fill="#ffffff" fill-opacity="0.92" stroke="#cbd5e1"/>`);
    legend.forEach((item, i) => {
      const ry = ly + 15 + i * 19;
      parts.push(`<line x1="${lx + 10}" y1="${ry - 4}" x2="${lx + 30}" y2="${ry - 4}" stroke="${item.color}" stroke-width="2.5" ${item.dashed ? 'stroke-dasharray="5 3"' : ""}/>`);
      parts.push(`<text x="${lx + 36}" y="${ry}" font-size="11" fill="#1e293b">${escXml(item.label)}</text>`);
    });
  }

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 8. Epithelial / Cell Membrane Transport ----------

function renderMembraneTransport(spec: MembraneTransportSpec): string {
  const w = 680;
  const h = 390;
  const parts: string[] = [];

  const lumenLabel = spec.lumenLabel || "Apical Lumen";
  const cellLabel = spec.cellLabel || "Epithelial Cell";
  const bloodLabel = spec.bloodLabel || "Interstitium / Blood";

  // 3 compartments: Lumen (left), Cell (center with bilayer walls), Blood (right)
  parts.push(`<rect x="18" y="48" width="166" height="296" rx="10" fill="#e0f2fe" stroke="#7dd3fc" stroke-width="1.4"/>`);
  parts.push(`<rect x="196" y="48" width="288" height="296" rx="12" fill="#fefce8" stroke="#eab308" stroke-width="2.6"/>`);
  parts.push(`<rect x="496" y="48" width="166" height="296" rx="10" fill="#ffe4e6" stroke="#fda4af" stroke-width="1.4"/>`);

  // Subtle lipid bilayer double-lines on apical (x=196) & basolateral (x=484) borders
  parts.push(`<line x1="201" y1="54" x2="201" y2="338" stroke="#ca8a04" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.55"/>`);
  parts.push(`<line x1="479" y1="54" x2="479" y2="338" stroke="#ca8a04" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.55"/>`);

  parts.push(`<text x="101" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="#0369a1">${escXml(lumenLabel)}</text>`);
  parts.push(`<text x="340" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="#854d0e">${escXml(cellLabel)}</text>`);
  parts.push(`<text x="579" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="#be123c">${escXml(bloodLabel)}</text>`);

  const apical = (spec.transporters || []).filter((t) => t.side !== "basolateral").slice(0, 3);
  const baso = (spec.transporters || []).filter((t) => t.side === "basolateral").slice(0, 3);

  const drawChannel = (t: MembraneTransporter, idx: number, total: number, isBaso: boolean) => {
    const cx = isBaso ? 484 : 196;
    const span = 232;
    const cy = 96 + ((idx + 0.5) * span) / Math.max(1, total);
    const label = t.blindedLabel ? `Transporter ${t.blindedLabel}` : t.name;

    // Channel protein oval sitting across the lipid bilayer
    parts.push(`<ellipse cx="${cx}" cy="${cy.toFixed(1)}" rx="30" ry="20" fill="${t.atp ? "#ede9fe" : "#ffffff"}" stroke="${t.atp ? "#7c3aed" : "#0284c7"}" stroke-width="2.2"/>`);
    parts.push(`<text x="${cx}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#0f172a">${escXml(label.slice(0, 14))}</text>`);
    if (t.atp) {
      parts.push(`<rect x="${cx - 16}" y="${(cy + 16).toFixed(1)}" width="32" height="14" rx="7" fill="#7c3aed"/>`);
      parts.push(`<text x="${cx}" y="${(cy + 26).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#ffffff">ATP</text>`);
    }

    // Draw solute flux arrows crossing the membrane
    const solutes = (t.solutes || []).slice(0, 3);
    solutes.forEach((sol, si) => {
      const oy = cy + (si - (solutes.length - 1) / 2) * 18;
      // "in" = into cell: apical goes left->right, basolateral goes right->left
      const leftToRight = isBaso ? sol.dir === "out" : sol.dir === "in";
      const xStart = leftToRight ? cx - 72 : cx + 72;
      const xEnd = leftToRight ? cx + 72 : cx - 72;
      const col = sol.dir === "in" ? "#0369a1" : "#b45309";
      parts.push(`<line x1="${xStart}" y1="${oy.toFixed(1)}" x2="${xEnd}" y2="${oy.toFixed(1)}" stroke="${col}" stroke-width="2" opacity="0.85"/>`);
      const tipDir = leftToRight ? 1 : -1;
      parts.push(`<polygon points="${xEnd},${oy.toFixed(1)} ${xEnd - tipDir * 7},${(oy - 4).toFixed(1)} ${xEnd - tipDir * 7},${(oy + 4).toFixed(1)}" fill="${col}"/>`);
      const lblX = leftToRight ? xStart - 4 : xStart + 4;
      const anchor = leftToRight ? "end" : "start";
      parts.push(`<text x="${lblX}" y="${(oy + 4).toFixed(1)}" text-anchor="${anchor}" font-size="10.5" font-weight="600" fill="#0f172a">${escXml(sol.label)}</text>`);
    });

    // Optional drug / genetic inhibition T-bar
    if (t.inhibitedBy) {
      const ix = isBaso ? cx + 36 : cx - 36;
      const iy = cy - 34;
      parts.push(`<line x1="${ix}" y1="${iy.toFixed(1)}" x2="${cx}" y2="${(cy - 21).toFixed(1)}" stroke="#dc2626" stroke-width="2"/>`);
      parts.push(`<line x1="${cx - 7}" y1="${(cy - 21).toFixed(1)}" x2="${cx + 7}" y2="${(cy - 21).toFixed(1)}" stroke="#dc2626" stroke-width="2.5"/>`);
      parts.push(`<text x="${ix}" y="${(iy - 3).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#dc2626">⊖ ${escXml(t.inhibitedBy.slice(0, 22))}</text>`);
    }
  };

  apical.forEach((t, i) => drawChannel(t, i, apical.length, false));
  baso.forEach((t, i) => drawChannel(t, i, baso.length, true));

  if (spec.note) {
    parts.push(`<text x="${w / 2}" y="${h - 14}" text-anchor="middle" font-size="11" fill="#475569">${escXml(spec.note)}</text>`);
  }

  return wrapSvg(w, h, parts.join(""), spec.title || spec.caption);
}

// ---------- 9. Circular Metabolic / Organ Cycle Wheel ----------

function renderMetabolicCycle(spec: MetabolicCycleSpec): string {
  const w = 680;
  const h = 420;
  const cx = w / 2;
  const cy = 222;
  const R = 122;
  const steps = (spec.steps || []).slice(0, 8);
  if (steps.length < 3) return wrapSvg(w, h, `<text x="${cx}" y="${cy}" text-anchor="middle" font-size="12" fill="#475569">Need at least 3 cycle steps</text>`, spec.title);

  const parts: string[] = [];

  // Subtle cycle ring guide + center hub title
  parts.push(`<circle cx="${cx}" cy="${cy}" r="${R}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="5 4"/>`);
  if (spec.centerLabel) {
    parts.push(`<circle cx="${cx}" cy="${cy}" r="48" fill="#ecfeff" stroke="#0891b2" stroke-width="1.6"/>`);
    parts.push(`<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#164e63">${escXml(spec.centerLabel.slice(0, 18))}</text>`);
  }

  const pts = steps.map((_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / steps.length;
    return { a, x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) };
  });

  // Draw clockwise arcs between consecutive metabolites
  for (let i = 0; i < steps.length; i++) {
    const cur = steps[i];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % steps.length];
    const midA = p1.a + Math.PI / steps.length;
    const ctrlR = R + 22;
    const ctrlX = cx + ctrlR * Math.cos(midA);
    const ctrlY = cy + ctrlR * Math.sin(midA);
    const col = cur.defect ? "#dc2626" : "#0284c7";
    parts.push(
      `<path d="M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}" fill="none" stroke="${col}" stroke-width="2.2" ${cur.defect ? 'stroke-dasharray="4 3"' : ""}/>`,
    );

    // Midpoint label for enzyme or defect
    const mx = 0.25 * p1.x + 0.5 * ctrlX + 0.25 * p2.x;
    const my = 0.25 * p1.y + 0.5 * ctrlY + 0.25 * p2.y;
    // Arrowhead at ~65% along arc
    const tangAngle = Math.atan2(p2.y - ctrlY, p2.x - ctrlX);
    parts.push(
      `<polygon points="${(mx + 4 * Math.cos(tangAngle)).toFixed(1)},${(my + 4 * Math.sin(tangAngle)).toFixed(1)} ${(mx - 6 * Math.cos(tangAngle) + 4 * Math.sin(tangAngle)).toFixed(1)},${(my - 6 * Math.sin(tangAngle) - 4 * Math.cos(tangAngle)).toFixed(1)} ${(mx - 6 * Math.cos(tangAngle) - 4 * Math.sin(tangAngle)).toFixed(1)},${(my - 6 * Math.sin(tangAngle) + 4 * Math.cos(tangAngle)).toFixed(1)}" fill="${col}"/>`,
    );

    if (cur.defect) {
      parts.push(`<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="9" fill="#dc2626"/>`);
      parts.push(`<text x="${mx.toFixed(1)}" y="${(my + 3.5).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">✕</text>`);
      const dx = cx + (R + 58) * Math.cos(midA);
      const dy = cy + (R + 52) * Math.sin(midA);
      parts.push(`<text x="${dx.toFixed(1)}" y="${dy.toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#b91c1c">${escXml(cur.defect.slice(0, 26))}</text>`);
    } else if (cur.enzyme) {
      const ex = cx + (R + 48) * Math.cos(midA);
      const ey = cy + (R + 42) * Math.sin(midA);
      parts.push(`<text x="${ex.toFixed(1)}" y="${ey.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#475569">${escXml(cur.enzyme.slice(0, 22))}</text>`);
    }
  }

  // Draw metabolite nodes & entry/exit side-branches
  steps.forEach((st, i) => {
    const p = pts[i];
    const lbl = st.blindedLabel ? `Metabolite ${st.blindedLabel}` : st.metabolite;
    const bw = Math.max(88, Math.min(148, lbl.length * 6.8 + 20));
    const bh = 28;
    parts.push(`<rect x="${(p.x - bw / 2).toFixed(1)}" y="${(p.y - bh / 2).toFixed(1)}" width="${bw}" height="${bh}" rx="14" fill="#ffffff" stroke="${st.defect ? "#e11d48" : "#334155"}" stroke-width="1.8"/>`);
    parts.push(`<text x="${p.x.toFixed(1)}" y="${(p.y + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#0f172a">${escXml(lbl.slice(0, 20))}</text>`);

    if (st.entry) {
      const ix = cx + (R + 72) * Math.cos(p.a - 0.14);
      const iy = cy + (R + 62) * Math.sin(p.a - 0.14);
      parts.push(`<text x="${ix.toFixed(1)}" y="${iy.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#047857">+ ${escXml(st.entry.slice(0, 18))}</text>`);
    }
    if (st.exit) {
      const ox = cx + (R + 72) * Math.cos(p.a + 0.14);
      const oy = cy + (R + 62) * Math.sin(p.a + 0.14);
      parts.push(`<text x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#b45309">→ ${escXml(st.exit.slice(0, 18))}</text>`);
    }
  });

  return wrapSvg(w, h, parts.join(""), spec.title || spec.caption);
}

// ---------- 10. Endocrine / Homeostatic Multi-Tier Feedback Axis ----------

function renderFeedbackAxis(spec: FeedbackAxisSpec): string {
  const w = 640;
  const tiers = (spec.tiers || []).slice(0, 4);
  const h = Math.max(300, 95 + tiers.length * 78);
  const parts: string[] = [];
  const boxW = 240;
  const boxH = 44;
  const bx = 135;

  const statusBadge = (st?: "high" | "low" | "normal") =>
    st === "high" ? { txt: "↑ HIGH", fill: "#fee2e2", col: "#b91c1c" } : st === "low" ? { txt: "↓ LOW", fill: "#dbeafe", col: "#1d4ed8" } : null;

  const centers: { x: number; y: number }[] = [];
  tiers.forEach((tier, i) => {
    const y = 56 + i * 76;
    centers.push({ x: bx + boxW / 2, y: y + boxH / 2 });
    const bg = i === 0 ? "#f5f3ff" : i === tiers.length - 1 ? "#ecfdf5" : "#eff6ff";
    const stroke = i === 0 ? "#8b5cf6" : i === tiers.length - 1 ? "#10b981" : "#3b82f6";
    parts.push(`<rect x="${bx}" y="${y}" width="${boxW}" height="${boxH}" rx="10" fill="${bg}" stroke="${stroke}" stroke-width="2"/>`);
    parts.push(`<text x="${bx + boxW / 2}" y="${y + (tier.hormone ? 19 : 26)}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#0f172a">${escXml(tier.organ)}</text>`);
    if (tier.hormone) {
      parts.push(`<text x="${bx + boxW / 2}" y="${y + 35}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#475569">${escXml(tier.hormone)}</text>`);
    }
    const badge = statusBadge(tier.status);
    if (badge) {
      parts.push(`<rect x="${bx - 76}" y="${y + 11}" width="64" height="22" rx="11" fill="${badge.fill}"/>`);
      parts.push(`<text x="${bx - 44}" y="${y + 26}" text-anchor="middle" font-size="10" font-weight="700" fill="${badge.col}">${badge.txt}</text>`);
    }
    if (i < tiers.length - 1) {
      const ay1 = y + boxH;
      const ay2 = y + 76;
      parts.push(`<line x1="${bx + boxW / 2}" y1="${ay1}" x2="${bx + boxW / 2}" y2="${ay2 - 6}" stroke="#059669" stroke-width="2.2"/>`);
      parts.push(`<polygon points="${bx + boxW / 2},${ay2} ${bx + boxW / 2 - 5},${ay2 - 9} ${bx + boxW / 2 + 5},${ay2 - 9}" fill="#059669"/>`);
      parts.push(`<text x="${bx + boxW / 2 + 12}" y="${(ay1 + ay2) / 2 + 4}" font-size="11" font-weight="700" fill="#059669">+</text>`);
    }
  });

  // Negative feedback loop curving up the right side from bottom tier back to tier 0 & tier 1
  if (centers.length >= 2) {
    const bot = centers[centers.length - 1];
    const top = centers[0];
    const loopX = bx + boxW + 105;
    parts.push(
      `<path d="M ${bx + boxW} ${bot.y} C ${loopX} ${bot.y}, ${loopX} ${top.y}, ${bx + boxW + 6} ${top.y}" fill="none" stroke="#dc2626" stroke-width="2.2" stroke-dasharray="6 4"/>`,
    );
    // T-bar negative feedback head on top tier
    parts.push(`<line x1="${bx + boxW + 6}" y1="${top.y - 7}" x2="${bx + boxW + 6}" y2="${top.y + 7}" stroke="#dc2626" stroke-width="2.8"/>`);
    if (centers.length >= 3) {
      const mid = centers[1];
      parts.push(`<line x1="${loopX - 24}" y1="${mid.y}" x2="${bx + boxW + 6}" y2="${mid.y}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="5 3"/>`);
      parts.push(`<line x1="${bx + boxW + 6}" y1="${mid.y - 6}" x2="${bx + boxW + 6}" y2="${mid.y + 6}" stroke="#dc2626" stroke-width="2.5"/>`);
    }
    const fbLabel = spec.feedbackLabel || "Negative feedback (−)";
    parts.push(`<text x="${loopX + 10}" y="${(top.y + bot.y) / 2}" font-size="10.5" font-weight="700" fill="#dc2626">${escXml(fbLabel.slice(0, 24))}</text>`);
  }

  if (spec.defectNote) {
    parts.push(`<text x="${w / 2}" y="${h - 14}" text-anchor="middle" font-size="11" font-weight="600" fill="#b91c1c">${escXml(spec.defectNote)}</text>`);
  }

  return wrapSvg(w, h, parts.join(""), spec.title || spec.caption);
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
      return renderMetabolicCycle(spec);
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
      .slice(0, 8)
      .map((s) => ({
        metabolite: String(s.metabolite ?? "Intermediate").slice(0, 24),
        enzyme: typeof s.enzyme === "string" && s.enzyme.trim() ? s.enzyme.trim().slice(0, 28) : undefined,
        entry: typeof s.entry === "string" && s.entry.trim() ? s.entry.trim().slice(0, 24) : undefined,
        exit: typeof s.exit === "string" && s.exit.trim() ? s.exit.trim().slice(0, 24) : undefined,
        defect: typeof s.defect === "string" && s.defect.trim() ? s.defect.trim().slice(0, 32) : undefined,
        blindedLabel: typeof s.blindedLabel === "string" && s.blindedLabel.trim() ? s.blindedLabel.trim().slice(0, 4) : undefined,
      }));
    if (steps.length < 3) return null;
    return {
      kind,
      title,
      caption,
      centerLabel: typeof o.centerLabel === "string" ? o.centerLabel.slice(0, 24) : undefined,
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
