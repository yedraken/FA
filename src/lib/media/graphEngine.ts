// Deterministic pure-SVG medical graph renderer and AI JSON sanitizer (zero external deps, $0 API image cost).

import type {
  AcidBaseSpec,
  BarChartSpec,
  CutoffDistributionSpec,
  EcgPresetId,
  EcgSpec,
  FlowVolumePresetId,
  FlowVolumeSpec,
  ForestPlotSpec,
  GraphKind,
  GraphSpec,
  KaplanMeierSpec,
  PedigreeIndividual,
  PedigreeMarriage,
  PedigreePresetId,
  PedigreeSpec,
  PvLoopConfig,
  PvLoopSpec,
  PvPresetId,
  RocCurveSpec,
  WiggersSpec,
  XyCurvesSpec,
  XyCurveSeries,
} from "./graphTypes";

import { normalizeExtraGraphSpec, renderExtraGraphSvg } from "./graphEngineExtra";

const PALETTE = ["#135d8a", "#c0392b", "#1e7e4f", "#b45309", "#0f766e", "#374151"];

export const GRAPH_KINDS: readonly GraphKind[] = [
  "xy_curves",
  "pv_loop",
  "flow_volume",
  "ecg",
  "kaplan_meier",
  "forest_plot",
  "roc_curve",
  "cutoff_distribution",
  "bar_chart",
  "pedigree",
  "acid_base",
  "wiggers",
  "action_potential",
  "nephron_tfp",
  "autonomic_tracing",
  "lung_compliance",
  "spirogram",
  "jvp_waveform",
  "pk_curve",
  "membrane_transport",
  "metabolic_cycle",
  "feedback_axis",
];

export function escXml(s: unknown): string {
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

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function fmtTick(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 1000 || (Math.abs(n) > 0 && Math.abs(n) < 0.01)) return n.toPrecision(2);
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function niceTicks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min];
  const out: number[] = [];
  for (let i = 0; i <= count; i++) out.push(min + ((max - min) * i) / count);
  return out;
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

// ---------- 1. XY Curves ----------

function sampleXySeries(s: XyCurveSeries, xMin: number, xMax: number, logX: boolean): [number, number][] {
  if (s.points && s.points.length >= 2) {
    return s.points.filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }
  const N = 80;
  const p = s.params ?? {};
  const pts: [number, number][] = [];
  const fn = s.fn ?? "sigmoid";
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const x =
      logX && xMin > 0 && xMax > xMin
        ? Math.exp(Math.log(xMin) + t * (Math.log(xMax) - Math.log(xMin)))
        : xMin + t * (xMax - xMin);
    let y = 0;
    if (fn === "sigmoid") {
      const yMax = fin(p.yMax ?? p.emax, 100);
      const base = fin(p.baseline, 0);
      const k50 = Math.max(1e-9, fin(p.k50 ?? p.ec50 ?? p.p50, (xMin + xMax) / 2));
      const hill = clamp(fin(p.hill, logX ? 1.2 : 2.6), 0.3, 8);
      const xn = Math.pow(Math.max(0, x), hill);
      const kn = Math.pow(k50, hill);
      y = base + ((yMax - base) * xn) / Math.max(1e-9, xn + kn);
    } else if (fn === "michaelis") {
      const vmax = fin(p.vmax, 100);
      const km = Math.max(1e-9, fin(p.km ?? p.k50, (xMin + xMax) * 0.25));
      const xv = Math.max(0, x);
      y = (vmax * xv) / (km + xv);
    } else if (fn === "lineweaver") {
      const vmax = Math.max(1e-6, fin(p.vmax, 1));
      const km = Math.max(1e-6, fin(p.km, 1));
      y = (km / vmax) * x + 1 / vmax;
    } else if (fn === "starling") {
      const yMax = fin(p.yMax, 10);
      const base = fin(p.baseline, 1);
      const k50 = Math.max(1e-6, fin(p.k50, (xMin + xMax) * 0.35));
      const xn = Math.max(0, x - xMin);
      y = base + (yMax - base) * (1 - Math.exp(-xn / k50));
    } else {
      const m = fin(p.m, 1);
      const b = fin(p.b, 0);
      y = m * x + b;
    }
    if (Number.isFinite(y)) pts.push([x, y]);
  }
  return pts;
}

function renderXyCurves(spec: XyCurvesSpec): string {
  const w = 640;
  const h = 420;
  const pad = { l: 74, r: 28, t: spec.title ? 46 : 24, b: 64 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const xMin = fin(spec.xRange[0], 0);
  const xMax = fin(spec.xRange[1], 100) > xMin ? fin(spec.xRange[1], 100) : xMin + 100;
  const yMin = fin(spec.yRange[0], 0);
  const yMax = fin(spec.yRange[1], 100) > yMin ? fin(spec.yRange[1], 100) : yMin + 100;
  const logX = !!spec.logX && xMin > 0;

  const mapX = (x: number) => {
    if (logX) {
      const lx = Math.log(Math.max(xMin, x));
      return pad.l + ((lx - Math.log(xMin)) / (Math.log(xMax) - Math.log(xMin))) * pw;
    }
    return pad.l + ((x - xMin) / (xMax - xMin)) * pw;
  };
  const mapY = (y: number) => pad.t + ph - ((clamp(y, yMin, yMax) - yMin) / (yMax - yMin)) * ph;

  const parts: string[] = [];

  // Grid lines
  const yTicks = niceTicks(yMin, yMax, 5);
  for (const yt of yTicks) {
    const py = mapY(yt);
    parts.push(`<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${pad.l + pw}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${pad.l - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${escXml(fmtTick(yt))}</text>`);
  }
  const xTicks = logX
    ? [xMin, Math.sqrt(xMin * xMax), xMax]
    : niceTicks(xMin, xMax, 5);
  for (const xt of xTicks) {
    const px = mapX(xt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${pad.t + ph}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${escXml(fmtTick(xt))}</text>`);
  }

  // Zero cross-axes if inside range (e.g. Lineweaver-Burk)
  if (xMin < 0 && xMax > 0) {
    const zx = mapX(0);
    parts.push(`<line x1="${zx.toFixed(1)}" y1="${pad.t}" x2="${zx.toFixed(1)}" y2="${pad.t + ph}" stroke="#64748b" stroke-width="1.2"/>`);
  }
  if (yMin < 0 && yMax > 0) {
    const zy = mapY(0);
    parts.push(`<line x1="${pad.l}" y1="${zy.toFixed(1)}" x2="${pad.l + pw}" y2="${zy.toFixed(1)}" stroke="#64748b" stroke-width="1.2"/>`);
  }

  // Axes border
  parts.push(`<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);

  // Reference lines
  for (const ref of spec.referenceLines ?? []) {
    const dash = ref.dashed !== false ? ' stroke-dasharray="5,4"' : "";
    if (ref.axis === "x") {
      const px = mapX(clamp(ref.value, xMin, xMax));
      parts.push(`<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${pad.t + ph}" stroke="#64748b" stroke-width="1.2"${dash}/>`);
      if (ref.label) parts.push(`<text x="${(px + 4).toFixed(1)}" y="${pad.t + 14}" font-size="11" font-weight="600" fill="#334155">${escXml(ref.label)}</text>`);
    } else {
      const py = mapY(ref.value);
      parts.push(`<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${pad.l + pw}" y2="${py.toFixed(1)}" stroke="#64748b" stroke-width="1.2"${dash}/>`);
      if (ref.label) parts.push(`<text x="${pad.l + pw - 6}" y="${(py - 5).toFixed(1)}" text-anchor="end" font-size="11" font-weight="600" fill="#334155">${escXml(ref.label)}</text>`);
    }
  }

  // Curves
  spec.series.forEach((s, idx) => {
    const color = s.color || PALETTE[idx % PALETTE.length];
    const pts = sampleXySeries(s, xMin, xMax, logX).map(([x, y]): [number, number] => [mapX(x), mapY(y)]);
    if (!pts.length) return;
    const dash = s.dashed ? ' stroke-dasharray="7,4"' : "";
    parts.push(`<path d="${polylinePath(pts)}" fill="none" stroke="${escXml(color)}" stroke-width="2.6" stroke-linecap="round"${dash}/>`);
    const labelPt = pts[Math.floor(pts.length * clamp(0.68 - idx * 0.1, 0.25, 0.88))];
    if (s.label) {
      parts.push(`<rect x="${(labelPt[0] - 8).toFixed(1)}" y="${(labelPt[1] - 20).toFixed(1)}" width="${Math.max(18, s.label.length * 7 + 8)}" height="16" rx="3" fill="#ffffff" fill-opacity="0.9" stroke="${escXml(color)}" stroke-width="1"/>`);
      parts.push(`<text x="${(labelPt[0] - 4).toFixed(1)}" y="${(labelPt[1] - 8).toFixed(1)}" font-size="11" font-weight="700" fill="${escXml(color)}">${escXml(s.label)}</text>`);
    }
  });

  // Markers
  for (const m of spec.markers ?? []) {
    const px = mapX(m.x);
    const py = mapY(m.y);
    parts.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4.5" fill="#0f172a" stroke="#ffffff" stroke-width="1.5"/>`);
    parts.push(`<text x="${(px + 8).toFixed(1)}" y="${(py - 6).toFixed(1)}" font-size="12" font-weight="700" fill="#0f172a">${escXml(m.label)}</text>`);
  }

  if (spec.arrowNote) {
    parts.push(`<text x="${pad.l + pw - 8}" y="${pad.t + ph - 10}" text-anchor="end" font-size="12" font-weight="600" fill="#334155">${escXml(spec.arrowNote)}</text>`);
  }

  // Axis labels
  parts.push(`<text x="${pad.l + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">${escXml(spec.xLabel)}</text>`);
  parts.push(`<text x="20" y="${pad.t + ph / 2}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a" transform="rotate(-90 20 ${pad.t + ph / 2})">${escXml(spec.yLabel)}</text>`);

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 2. LV Pressure-Volume Loop ----------

const PV_PRESETS: Record<PvPresetId, Required<Pick<PvLoopConfig, "edv" | "esv" | "edp" | "peakSbp" | "esp">>> = {
  normal: { edv: 120, esv: 50, edp: 8, peakSbp: 120, esp: 100 },
  increased_preload: { edv: 155, esv: 55, edp: 13, peakSbp: 126, esp: 105 },
  increased_afterload: { edv: 128, esv: 68, edp: 11, peakSbp: 168, esp: 145 },
  increased_contractility: { edv: 115, esv: 34, edp: 7, peakSbp: 136, esp: 115 },
  decreased_contractility: { edv: 152, esv: 96, edp: 18, peakSbp: 98, esp: 82 },
  aortic_stenosis: { edv: 132, esv: 66, edp: 16, peakSbp: 178, esp: 148 },
  aortic_regurgitation: { edv: 172, esv: 68, edp: 17, peakSbp: 146, esp: 94 },
  mitral_regurgitation: { edv: 162, esv: 46, edp: 14, peakSbp: 108, esp: 88 },
  mitral_stenosis: { edv: 92, esv: 44, edp: 6, peakSbp: 105, esp: 90 },
};

function renderPvLoop(spec: PvLoopSpec): string {
  const w = 640;
  const h = 420;
  const pad = { l: 74, r: 30, t: spec.title ? 46 : 24, b: 62 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const maxV = 200;
  const maxP = 200;
  const mx = (v: number) => pad.l + (clamp(v, 0, maxV) / maxV) * pw;
  const my = (p: number) => pad.t + ph - (clamp(p, 0, maxP) / maxP) * ph;

  const parts: string[] = [];
  for (const pt of [0, 40, 80, 120, 160, 200]) {
    const py = my(pt);
    parts.push(`<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${pad.l + pw}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${pad.l - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${pt}</text>`);
  }
  for (const vt of [0, 40, 80, 120, 160, 200]) {
    const px = mx(vt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${pad.t + ph}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${vt}</text>`);
  }
  parts.push(`<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);

  if (spec.showEspvr) {
    parts.push(`<line x1="${mx(12).toFixed(1)}" y1="${my(0).toFixed(1)}" x2="${mx(96).toFixed(1)}" y2="${my(195).toFixed(1)}" stroke="#94a3b8" stroke-width="1.4" stroke-dasharray="4,4"/>`);
    parts.push(`<text x="${mx(92).toFixed(1)}" y="${my(188).toFixed(1)}" font-size="11" font-weight="600" fill="#64748b">ESPVR</text>`);
  }
  if (spec.showEdpvr) {
    const edPts: [number, number][] = [];
    for (let v = 20; v <= 190; v += 10) {
      edPts.push([mx(v), my(1.5 * Math.exp(v / 62))]);
    }
    parts.push(`<path d="${polylinePath(edPts)}" fill="none" stroke="#94a3b8" stroke-width="1.4" stroke-dasharray="4,4"/>`);
    parts.push(`<text x="${mx(175).toFixed(1)}" y="${(my(1.5 * Math.exp(175 / 62)) - 6).toFixed(1)}" text-anchor="end" font-size="11" font-weight="600" fill="#64748b">EDPVR</text>`);
  }

  spec.loops.forEach((loop, idx) => {
    const base = PV_PRESETS[loop.preset ?? "normal"];
    const edv = clamp(fin(loop.edv, base.edv), 35, 195);
    const esv = clamp(fin(loop.esv, base.esv), 15, edv - 15);
    const edp = clamp(fin(loop.edp, base.edp), 2, 45);
    const peak = clamp(fin(loop.peakSbp, base.peakSbp), 55, 195);
    const esp = clamp(fin(loop.esp, base.esp), 45, peak);
    const color = loop.color || (loop.dashed ? "#475569" : PALETTE[idx % PALETTE.length]);
    const dash = loop.dashed ? ' stroke-dasharray="6,4"' : "";

    // Build smooth anatomical loop: A(esv, edp*0.7) -> B(edv, edp) -> C(edv, esp*0.8) -> peak -> D(esv, esp) -> A
    const pA: [number, number] = [mx(esv), my(Math.max(2, edp * 0.6))];
    const pB: [number, number] = [mx(edv), my(edp)];
    const avOpenP = Math.min(esp * 0.85, peak * 0.72);
    const pC: [number, number] = [mx(edv), my(avOpenP)];
    const pPeak: [number, number] = [mx((edv + esv) / 2), my(peak)];
    const pD: [number, number] = [mx(esv), my(esp)];

    const d = [
      `M${pA[0].toFixed(1)},${pA[1].toFixed(1)}`,
      `Q${mx((esv + edv) / 2).toFixed(1)},${my(Math.max(1, edp * 0.3)).toFixed(1)} ${pB[0].toFixed(1)},${pB[1].toFixed(1)}`,
      loop.preset === "mitral_regurgitation" || loop.preset === "aortic_regurgitation"
        ? `Q${mx(edv - 4).toFixed(1)},${my((edp + avOpenP) / 2).toFixed(1)} ${pC[0].toFixed(1)},${pC[1].toFixed(1)}`
        : `L${pC[0].toFixed(1)},${pC[1].toFixed(1)}`,
      `Q${pPeak[0].toFixed(1)},${my(peak + (peak - esp) * 0.55).toFixed(1)} ${pD[0].toFixed(1)},${pD[1].toFixed(1)}`,
      `L${pA[0].toFixed(1)},${pA[1].toFixed(1)} Z`,
    ].join(" ");

    parts.push(`<path d="${d}" fill="${loop.dashed ? "none" : color}" fill-opacity="${loop.dashed ? 0 : 0.08}" stroke="${escXml(color)}" stroke-width="2.5"${dash}/>`);
    if (spec.labelValveEvents && !loop.dashed) {
      const pts: [string, [number, number], number, number][] = [
        ["A", pA, -10, 12],
        ["B", pB, 8, 12],
        ["C", pC, 8, -4],
        ["D", pD, -12, -4],
      ];
      for (const [lbl, pt, dx, dy] of pts) {
        parts.push(`<circle cx="${pt[0].toFixed(1)}" cy="${pt[1].toFixed(1)}" r="3.5" fill="#0f172a"/>`);
        parts.push(`<text x="${(pt[0] + dx).toFixed(1)}" y="${(pt[1] + dy).toFixed(1)}" font-size="11" font-weight="700" fill="#0f172a">${lbl}</text>`);
      }
    }
  });

  // Legend
  spec.loops.forEach((l, i) => {
    const color = l.color || (l.dashed ? "#475569" : PALETTE[i % PALETTE.length]);
    const lx = pad.l + 14;
    const ly = pad.t + 16 + i * 20;
    parts.push(`<line x1="${lx}" y1="${ly}" x2="${lx + 24}" y2="${ly}" stroke="${escXml(color)}" stroke-width="2.5"${l.dashed ? ' stroke-dasharray="5,3"' : ""}/>`);
    parts.push(`<text x="${lx + 30}" y="${ly + 4}" font-size="12" font-weight="600" fill="#0f172a">${escXml(l.label)}</text>`);
  });

  parts.push(`<text x="${pad.l + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">Left Ventricular Volume (mL)</text>`);
  parts.push(`<text x="20" y="${pad.t + ph / 2}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a" transform="rotate(-90 20 ${pad.t + ph / 2})">Left Ventricular Pressure (mm Hg)</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 3. Spirometry Flow-Volume Loop ----------

function flowVolumePoints(pattern: FlowVolumePresetId): [number, number][] {
  // [volume_L (TLC=7 down to RV=1), flow_L_s (+expiratory, -inspiratory)]
  if (pattern === "obstructive") {
    return [
      [7.2, 0], [6.6, 5.2], [5.8, 3.0], [4.8, 1.6], [3.6, 0.8], [2.4, 0.3], [1.8, 0],
      [2.6, -2.5], [4.5, -4.0], [6.2, -3.2], [7.2, 0],
    ];
  }
  if (pattern === "restrictive") {
    return [
      [4.4, 0], [4.0, 6.2], [3.3, 4.8], [2.4, 3.0], [1.5, 1.3], [0.9, 0],
      [1.6, -2.8], [2.7, -4.0], [3.8, -3.0], [4.4, 0],
    ];
  }
  if (pattern === "fixed_upper_airway") {
    return [
      [6.0, 0], [5.5, 3.8], [4.2, 3.8], [2.6, 3.5], [1.6, 1.8], [1.2, 0],
      [1.9, -2.9], [3.2, -3.6], [4.9, -3.6], [5.7, -2.2], [6.0, 0],
    ];
  }
  if (pattern === "variable_extrathoracic") {
    return [
      [6.0, 0], [5.4, 8.6], [4.4, 6.4], [3.0, 4.0], [1.8, 1.8], [1.2, 0],
      [1.8, -2.6], [3.0, -3.0], [4.8, -3.0], [5.7, -2.0], [6.0, 0],
    ];
  }
  if (pattern === "variable_intrathoracic") {
    return [
      [6.0, 0], [5.5, 3.8], [4.2, 3.8], [2.5, 3.4], [1.6, 1.6], [1.2, 0],
      [1.9, -3.5], [3.5, -5.8], [5.0, -4.4], [6.0, 0],
    ];
  }
  // normal
  return [
    [6.0, 0], [5.4, 9.0], [4.4, 6.8], [3.2, 4.4], [2.0, 2.2], [1.2, 0],
    [1.9, -3.6], [3.5, -6.0], [5.1, -4.5], [6.0, 0],
  ];
}

function renderFlowVolume(spec: FlowVolumeSpec): string {
  const w = 640;
  const h = 420;
  const pad = { l: 74, r: 30, t: spec.title ? 46 : 24, b: 62 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  // Standard USMLE convention: High volume (TLC = 8 L) on LEFT -> Low volume (RV = 0 L) on RIGHT!
  const vLeft = 8;
  const vRight = 0;
  const fMin = -8;
  const fMax = 10;
  const mx = (v: number) => pad.l + ((vLeft - clamp(v, vRight, vLeft)) / (vLeft - vRight)) * pw;
  const my = (f: number) => pad.t + ph - ((clamp(f, fMin, fMax) - fMin) / (fMax - fMin)) * ph;

  const parts: string[] = [];
  for (const ft of [-8, -6, -4, -2, 0, 2, 4, 6, 8, 10]) {
    const py = my(ft);
    parts.push(`<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${pad.l + pw}" y2="${py.toFixed(1)}" stroke="${ft === 0 ? "#0f172a" : "#e2e8f0"}" stroke-width="${ft === 0 ? 1.5 : 1}"/>`);
    parts.push(`<text x="${pad.l - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${ft}</text>`);
  }
  for (const vt of [8, 7, 6, 5, 4, 3, 2, 1, 0]) {
    const px = mx(vt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${pad.t + ph}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${vt}</text>`);
  }
  parts.push(`<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);

  const drawLoop = (pts: [number, number][], color: string, dashed: boolean) => {
    const mapped = pts.map(([v, f]): [number, number] => [mx(v), my(f)]);
    parts.push(`<path d="${polylinePath(mapped)} Z" fill="${dashed ? "none" : color}" fill-opacity="${dashed ? 0 : 0.08}" stroke="${color}" stroke-width="2.6" stroke-linejoin="round"${dashed ? ' stroke-dasharray="6,4"' : ""}/>`);
  };

  if (spec.showNormalRef !== false && spec.pattern !== "normal") {
    drawLoop(flowVolumePoints("normal"), "#64748b", true);
  }
  drawLoop(flowVolumePoints(spec.pattern), "#135d8a", false);

  parts.push(`<text x="${pad.l + 12}" y="${pad.t + 16}" font-size="11" font-weight="600" fill="#475569">Expiration (+)</text>`);
  parts.push(`<text x="${pad.l + 12}" y="${pad.t + ph - 10}" font-size="11" font-weight="600" fill="#475569">Inspiration (−)</text>`);
  parts.push(`<text x="${pad.l + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">Lung Volume (L) — TLC → RV</text>`);
  parts.push(`<text x="20" y="${pad.t + ph / 2}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a" transform="rotate(-90 20 ${pad.t + ph / 2})">Flow (L/sec)</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 4. ECG Rhythm Strip ----------

function gauss(t: number, center: number, sigma: number, amp: number): number {
  const z = (t - center) / Math.max(0.002, sigma);
  return amp * Math.exp(-0.5 * z * z);
}

function synthesizeEcg(spec: EcgSpec, durationSec: number): [number, number][] {
  const preset = spec.preset;
  const defaultHr: Record<EcgPresetId, number> = {
    normal_sinus: 72,
    afib: 118,
    aflutter: 150,
    svt: 176,
    vtach: 168,
    torsades: 210,
    av_block_1: 68,
    av_block_2_mobitz1: 72,
    av_block_2_mobitz2: 64,
    av_block_3: 38,
    stemi: 86,
    hyperkalemia: 62,
    wpw: 84,
    long_qt: 64,
  };
  const hr = clamp(fin(spec.heartRate, defaultHr[preset] ?? 75), 25, 250);
  const prSec = clamp(fin(spec.prMs, preset === "av_block_1" ? 280 : preset === "wpw" ? 100 : 160), 70, 420) / 1000;
  const qrsScale = clamp(fin(spec.qrsMs, preset === "vtach" || preset === "hyperkalemia" ? 160 : 85), 60, 240) / 85;
  const stShift = clamp(fin(spec.stShiftMm, preset === "stemi" ? 4.0 : 0), -5, 7) * 0.1; // mV
  const tAmp = clamp(fin(spec.tHeightMm, preset === "hyperkalemia" ? 8.5 : 3.0), -6, 12) * 0.1;

  // Build beat timestamps
  const beats: { t: number; pr: number; dropped?: boolean }[] = [];
  if (preset === "afib") {
    const factors = [0.68, 1.15, 0.78, 1.32, 0.85, 0.72, 1.24, 0.91, 0.76, 1.18];
    let cur = 0.25;
    let i = 0;
    const baseRr = 60 / hr;
    while (cur < durationSec - 0.1) {
      beats.push({ t: cur, pr: prSec });
      cur += baseRr * factors[i % factors.length];
      i++;
    }
  } else if (preset === "av_block_2_mobitz1") {
    const cyclePr = [0.16, 0.23, 0.31];
    let cur = 0.3;
    let i = 0;
    while (cur < durationSec - 0.1) {
      const step = i % 4;
      beats.push({ t: cur, pr: step === 3 ? 0.2 : cyclePr[step], dropped: step === 3 });
      cur += 0.78;
      i++;
    }
  } else if (preset === "av_block_2_mobitz2") {
    let cur = 0.3;
    let i = 0;
    while (cur < durationSec - 0.1) {
      const dropped = i % 3 === 2;
      beats.push({ t: cur, pr: prSec, dropped });
      cur += 0.78;
      i++;
    }
  } else if (preset === "av_block_3") {
    const vRr = 60 / hr;
    for (let t = 0.35; t < durationSec - 0.1; t += vRr) beats.push({ t, pr: 0.16 });
  } else {
    const rr = 60 / hr;
    for (let t = 0.25; t < durationSec - 0.08; t += rr) beats.push({ t, pr: prSec });
  }

  const dt = 0.004;
  const pts: [number, number][] = [];
  for (let t = 0; t <= durationSec; t += dt) {
    let mv = 0;

    if (preset === "vtach") {
      const period = 60 / hr;
      const ph = ((t % period) / period) * 2 * Math.PI;
      mv = 0.9 * Math.sin(ph) + 0.35 * Math.sin(2 * ph - 0.4);
      pts.push([t, mv]);
      continue;
    }
    if (preset === "torsades") {
      const env = 0.55 + 0.55 * Math.sin(2 * Math.PI * 0.35 * t);
      mv = env * Math.sin(2 * Math.PI * (hr / 60) * t);
      pts.push([t, mv]);
      continue;
    }

    // Baseline atrial waves
    if (preset === "afib") {
      mv += 0.04 * Math.sin(2 * Math.PI * 6.3 * t) + 0.03 * Math.cos(2 * Math.PI * 8.7 * t);
    } else if (preset === "aflutter") {
      const sawPeriod = 0.2; // 300 bpm flutter
      const saw = ((t % sawPeriod) / sawPeriod);
      mv += -0.18 + 0.26 * saw - 0.06 * Math.sin(2 * Math.PI * saw);
    } else if (preset === "av_block_3") {
      for (let tp = 0.15; tp < durationSec; tp += 0.68) {
        mv += gauss(t, tp, 0.025, 0.16);
      }
    }

    for (const b of beats) {
      const qrsT = b.t;
      if (preset !== "afib" && preset !== "aflutter" && preset !== "av_block_3" && preset !== "svt" && preset !== "hyperkalemia") {
        mv += gauss(t, qrsT - b.pr, 0.024, 0.16);
      }
      if (b.dropped) continue;
      if (preset === "wpw") {
        // Delta wave slurring into R
        mv += gauss(t, qrsT - 0.03, 0.018, 0.35);
      }
      const w = qrsScale;
      mv += gauss(t, qrsT - 0.02 * w, 0.007 * w, -0.14);
      mv += gauss(t, qrsT, 0.011 * w, 1.05);
      mv += gauss(t, qrsT + 0.022 * w, 0.008 * w, -0.24);

      if (Math.abs(stShift) > 0.01) {
        const stStart = qrsT + 0.03 * w;
        const stEnd = qrsT + 0.18;
        if (t > stStart && t < stEnd) {
          const u = (t - stStart) / (stEnd - stStart);
          mv += stShift * Math.sin(Math.PI * Math.pow(u, 0.65));
        }
      }

      const tCenter = qrsT + (preset === "long_qt" ? 0.34 : 0.24);
      const tWidth = preset === "hyperkalemia" ? 0.028 : preset === "long_qt" ? 0.07 : 0.048;
      mv += gauss(t, tCenter, tWidth, tAmp);
    }
    pts.push([t, clamp(mv, -1.6, 2.0)]);
  }
  return pts;
}

function renderEcg(spec: EcgSpec): string {
  const w = 720;
  const h = 280;
  const durationSec = clamp(fin(spec.seconds, 5), 3, 10);
  const pad = { l: 18, r: 18, t: spec.title ? 44 : 18, b: 26 };
  const gw = w - pad.l - pad.r;
  const gh = h - pad.t - pad.b;

  const totalSmallBoxesX = durationSec / 0.04; // 25 mm/s -> 25 small boxes per sec
  const pxPerMm = gw / totalSmallBoxesX;
  const midY = pad.t + gh * 0.56;

  const parts: string[] = [];
  parts.push(`<rect x="${pad.l}" y="${pad.t}" width="${gw}" height="${gh}" fill="#fff8f8" stroke="#e11d48" stroke-opacity="0.45"/>`);

  if (spec.showPaperGrid !== false) {
    for (let i = 0; i <= totalSmallBoxesX; i++) {
      const x = pad.l + i * pxPerMm;
      const major = i % 5 === 0;
      parts.push(`<line x1="${x.toFixed(1)}" y1="${pad.t}" x2="${x.toFixed(1)}" y2="${pad.t + gh}" stroke="${major ? "#f43f5e" : "#fecdd3"}" stroke-opacity="${major ? 0.55 : 0.65}" stroke-width="${major ? 1 : 0.6}"/>`);
    }
    const minYBoxes = Math.floor((pad.t - midY) / pxPerMm);
    const maxYBoxes = Math.ceil((pad.t + gh - midY) / pxPerMm);
    for (let j = minYBoxes; j <= maxYBoxes; j++) {
      const y = midY + j * pxPerMm;
      if (y < pad.t || y > pad.t + gh) continue;
      const major = j % 5 === 0;
      parts.push(`<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${pad.l + gw}" y2="${y.toFixed(1)}" stroke="${major ? "#f43f5e" : "#fecdd3"}" stroke-opacity="${major ? 0.55 : 0.65}" stroke-width="${major ? 1 : 0.6}"/>`);
    }
  }

  // Calibration pulse (10 mm = 1 mV, 0.2 s wide) on left
  const calW = 5 * pxPerMm;
  const calH = 10 * pxPerMm;
  const calX0 = pad.l + 4;
  const calPath = `M${calX0},${midY.toFixed(1)} L${(calX0 + 4).toFixed(1)},${midY.toFixed(1)} L${(calX0 + 4).toFixed(1)},${(midY - calH).toFixed(1)} L${(calX0 + 4 + calW).toFixed(1)},${(midY - calH).toFixed(1)} L${(calX0 + 4 + calW).toFixed(1)},${midY.toFixed(1)} L${(calX0 + 8 + calW).toFixed(1)},${midY.toFixed(1)}`;
  parts.push(`<path d="${calPath}" fill="none" stroke="#111827" stroke-width="1.6"/>`);

  const traceStart = calX0 + 10 + calW;
  const traceW = pad.l + gw - traceStart - 4;
  const samples = synthesizeEcg(spec, durationSec).map(([t, mv]): [number, number] => [
    traceStart + (t / durationSec) * traceW,
    clamp(midY - mv * 10 * pxPerMm, pad.t + 4, pad.t + gh - 4),
  ]);
  parts.push(`<path d="${polylinePath(samples)}" fill="none" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`);

  const lead = spec.leadLabel || "Lead II";
  parts.push(`<text x="${pad.l + 8}" y="${pad.t + 18}" font-size="12" font-weight="700" fill="#0f172a">${escXml(lead)}</text>`);
  parts.push(`<text x="${pad.l + gw}" y="${h - 7}" text-anchor="end" font-size="11" fill="#475569">25 mm/s · 10 mm/mV</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 5. Kaplan-Meier Survival ----------

function renderKaplanMeier(spec: KaplanMeierSpec): string {
  const w = 640;
  const h = 420;
  const pad = { l: 72, r: 30, t: spec.title ? 46 : 24, b: 64 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const xMax = Math.max(1, fin(spec.xMax, 60));

  const mx = (t: number) => pad.l + (clamp(t, 0, xMax) / xMax) * pw;
  const my = (s: number) => pad.t + ph - (clamp(s, 0, 100) / 100) * ph;

  const parts: string[] = [];
  for (const yt of [0, 20, 40, 60, 80, 100]) {
    const py = my(yt);
    parts.push(`<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${pad.l + pw}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${pad.l - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${yt}%</text>`);
  }
  for (const xt of niceTicks(0, xMax, 5)) {
    const px = mx(xt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pad.t}" x2="${px.toFixed(1)}" y2="${pad.t + ph}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${escXml(fmtTick(xt))}</text>`);
  }
  parts.push(`<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);

  if (spec.showMedianLine) {
    const py50 = my(50);
    parts.push(`<line x1="${pad.l}" y1="${py50.toFixed(1)}" x2="${pad.l + pw}" y2="${py50.toFixed(1)}" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4,4"/>`);
  }

  spec.groups.forEach((g, idx) => {
    const color = g.color || PALETTE[idx % PALETTE.length];
    const sorted = [...g.steps].sort((a, b) => a[0] - b[0]);
    const stepPts: [number, number][] = [];
    let curY = sorted[0]?.[0] === 0 ? sorted[0][1] : 100;
    stepPts.push([mx(0), my(curY)]);
    for (const [t, val] of sorted) {
      stepPts.push([mx(t), my(curY)]);
      curY = val;
      stepPts.push([mx(t), my(curY)]);
    }
    if ((sorted[sorted.length - 1]?.[0] ?? 0) < xMax) {
      stepPts.push([mx(xMax), my(curY)]);
    }
    parts.push(`<path d="${polylinePath(stepPts)}" fill="none" stroke="${escXml(color)}" stroke-width="2.5"${g.dashed ? ' stroke-dasharray="6,4"' : ""}/>`);

    for (const ct of g.censoredAt ?? []) {
      let yAt = 100;
      for (const [t, val] of sorted) if (t <= ct) yAt = val;
      const cx = mx(ct);
      const cy = my(yAt);
      parts.push(`<line x1="${cx.toFixed(1)}" y1="${(cy - 4).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + 4).toFixed(1)}" stroke="${escXml(color)}" stroke-width="1.6"/>`);
    }

    const ly = pad.t + 16 + idx * 20;
    parts.push(`<line x1="${pad.l + pw - 170}" y1="${ly}" x2="${pad.l + pw - 146}" y2="${ly}" stroke="${escXml(color)}" stroke-width="2.5"${g.dashed ? ' stroke-dasharray="5,3"' : ""}/>`);
    parts.push(`<text x="${pad.l + pw - 140}" y="${ly + 4}" font-size="12" font-weight="600" fill="#0f172a">${escXml(g.label)}</text>`);
  });

  if (spec.statsNote) {
    parts.push(`<text x="${pad.l + 12}" y="${pad.t + ph - 12}" font-size="12" font-weight="600" fill="#334155">${escXml(spec.statsNote)}</text>`);
  }
  parts.push(`<text x="${pad.l + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">${escXml(spec.xLabel)}</text>`);
  parts.push(`<text x="20" y="${pad.t + ph / 2}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a" transform="rotate(-90 20 ${pad.t + ph / 2})">${escXml(spec.yLabel || "Survival (%)")}</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 6. Forest Plot ----------

function renderForestPlot(spec: ForestPlotSpec): string {
  const rows = spec.rows.slice(0, 12);
  const w = 680;
  const rowH = 30;
  const topPad = spec.title ? 54 : 30;
  const h = Math.max(260, topPad + rows.length * rowH + 74);
  const studyX = 16;
  const plotL = 195;
  const plotR = 490;
  const numX = 508;
  const pw = plotR - plotL;

  const nullV = fin(spec.nullValue, 1);
  const log = spec.logScale ?? nullV > 0;
  const vals = rows.flatMap((r) => [r.low, r.high, r.estimate]).filter((v) => Number.isFinite(v) && (!log || v > 0));
  const rawMin = Math.min(nullV, ...(vals.length ? vals : [0.25]));
  const rawMax = Math.max(nullV, ...(vals.length ? vals : [4]));
  const minX = log ? Math.max(0.05, rawMin * 0.8) : rawMin - Math.abs(rawMax - rawMin) * 0.15;
  const maxX = log ? Math.min(20, rawMax * 1.25) : rawMax + Math.abs(rawMax - rawMin) * 0.15;

  const mx = (v: number) => {
    if (log) {
      const a = Math.log(minX);
      const b = Math.log(maxX);
      return plotL + ((Math.log(clamp(v, minX, maxX)) - a) / Math.max(1e-6, b - a)) * pw;
    }
    return plotL + ((clamp(v, minX, maxX) - minX) / Math.max(1e-6, maxX - minX)) * pw;
  };

  const parts: string[] = [];
  parts.push(`<text x="${studyX}" y="${topPad - 10}" font-size="12" font-weight="700" fill="#334155">Study</text>`);
  parts.push(`<text x="${plotL + pw / 2}" y="${topPad - 10}" text-anchor="middle" font-size="12" font-weight="700" fill="#334155">${escXml(spec.metricLabel)}</text>`);
  parts.push(`<text x="${numX}" y="${topPad - 10}" font-size="12" font-weight="700" fill="#334155">Estimate (95% CI)</text>`);
  parts.push(`<line x1="${studyX}" y1="${topPad}" x2="${w - 16}" y2="${topPad}" stroke="#cbd5e1" stroke-width="1"/>`);

  const bottomY = topPad + rows.length * rowH;
  const nullPx = mx(nullV);
  parts.push(`<line x1="${nullPx.toFixed(1)}" y1="${topPad}" x2="${nullPx.toFixed(1)}" y2="${bottomY}" stroke="#0f172a" stroke-width="1.5" stroke-dasharray="4,3"/>`);

  rows.forEach((r, i) => {
    const cy = topPad + i * rowH + rowH / 2;
    const xL = mx(r.low);
    const xH = mx(r.high);
    const xE = mx(r.estimate);
    if (r.isSummary) {
      parts.push(`<line x1="${studyX}" y1="${cy - rowH / 2}" x2="${w - 16}" y2="${cy - rowH / 2}" stroke="#cbd5e1" stroke-width="1"/>`);
      parts.push(`<polygon points="${xL.toFixed(1)},${cy} ${xE.toFixed(1)},${cy - 7} ${xH.toFixed(1)},${cy} ${xE.toFixed(1)},${cy + 7}" fill="#135d8a"/>`);
    } else {
      parts.push(`<line x1="${xL.toFixed(1)}" y1="${cy}" x2="${xH.toFixed(1)}" y2="${cy}" stroke="#334155" stroke-width="1.8"/>`);
      const sz = clamp(fin(r.weight, 10) * 0.45, 5, 11);
      parts.push(`<rect x="${(xE - sz / 2).toFixed(1)}" y="${(cy - sz / 2).toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" fill="#135d8a"/>`);
    }
    parts.push(`<text x="${studyX}" y="${cy + 4}" font-size="12" font-weight="${r.isSummary ? 700 : 500}" fill="#0f172a">${escXml(r.study)}</text>`);
    parts.push(`<text x="${numX}" y="${cy + 4}" font-size="12" font-weight="${r.isSummary ? 700 : 500}" fill="#0f172a">${fmtTick(r.estimate)} (${fmtTick(r.low)}–${fmtTick(r.high)})</text>`);
  });

  parts.push(`<line x1="${plotL}" y1="${bottomY}" x2="${plotR}" y2="${bottomY}" stroke="#0f172a" stroke-width="1.4"/>`);
  const ticks = log ? [minX, nullV, maxX] : niceTicks(minX, maxX, 4);
  for (const t of ticks) {
    const tx = mx(t);
    parts.push(`<text x="${tx.toFixed(1)}" y="${bottomY + 16}" text-anchor="middle" font-size="11" fill="#475569">${fmtTick(t)}</text>`);
  }
  if (spec.leftFavors) parts.push(`<text x="${plotL}" y="${bottomY + 38}" font-size="11" font-weight="600" fill="#475569">← ${escXml(spec.leftFavors)}</text>`);
  if (spec.rightFavors) parts.push(`<text x="${plotR}" y="${bottomY + 38}" text-anchor="end" font-size="11" font-weight="600" fill="#475569">${escXml(spec.rightFavors)} →</text>`);

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 7. ROC Curve ----------

function renderRocCurve(spec: RocCurveSpec): string {
  const w = 520;
  const h = 440;
  const pad = { l: 74, r: 30, t: spec.title ? 46 : 24, b: 64 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const mx = (x: number) => pad.l + clamp(x, 0, 1) * pw;
  const my = (y: number) => pad.t + ph - clamp(y, 0, 1) * ph;

  const parts: string[] = [];
  for (const t of [0, 0.2, 0.4, 0.6, 0.8, 1.0]) {
    parts.push(`<line x1="${pad.l}" y1="${my(t).toFixed(1)}" x2="${pad.l + pw}" y2="${my(t).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${pad.l - 8}" y="${(my(t) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${t.toFixed(1)}</text>`);
    parts.push(`<line x1="${mx(t).toFixed(1)}" y1="${pad.t}" x2="${mx(t).toFixed(1)}" y2="${pad.t + ph}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${mx(t).toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${t.toFixed(1)}</text>`);
  }
  parts.push(`<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${mx(0).toFixed(1)}" y1="${my(0).toFixed(1)}" x2="${mx(1).toFixed(1)}" y2="${my(1).toFixed(1)}" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="5,4"/>`);

  spec.curves.forEach((c, idx) => {
    const color = c.color || PALETTE[idx % PALETTE.length];
    let pts: [number, number][];
    if (c.points && c.points.length >= 2) {
      pts = c.points.map(([x, y]) => [mx(x), my(y)]);
    } else {
      const auc = clamp(fin(c.auc, 0.8), 0.51, 0.99);
      const power = (1 - auc) / auc; // y = x^power gives exact AUC = 1 / (1 + power) = auc
      pts = [];
      for (let i = 0; i <= 60; i++) {
        const x = i / 60;
        const y = Math.pow(x, power);
        pts.push([mx(x), my(y)]);
      }
    }
    parts.push(`<path d="${polylinePath(pts)}" fill="none" stroke="${escXml(color)}" stroke-width="2.6"${c.dashed ? ' stroke-dasharray="6,4"' : ""}/>`);
    const ly = pad.t + ph - 18 - (spec.curves.length - 1 - idx) * 20;
    parts.push(`<line x1="${pad.l + pw - 190}" y1="${ly}" x2="${pad.l + pw - 168}" y2="${ly}" stroke="${escXml(color)}" stroke-width="2.5"${c.dashed ? ' stroke-dasharray="5,3"' : ""}/>`);
    parts.push(`<text x="${pad.l + pw - 162}" y="${ly + 4}" font-size="12" font-weight="600" fill="#0f172a">${escXml(c.label)} (AUC ${c.auc.toFixed(2)})</text>`);
  });

  for (const m of spec.markers ?? []) {
    parts.push(`<circle cx="${mx(m.x).toFixed(1)}" cy="${my(m.y).toFixed(1)}" r="4.5" fill="#0f172a"/>`);
    parts.push(`<text x="${(mx(m.x) + 8).toFixed(1)}" y="${(my(m.y) + 4).toFixed(1)}" font-size="12" font-weight="700" fill="#0f172a">${escXml(m.label)}</text>`);
  }

  parts.push(`<text x="${pad.l + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">1 − Specificity (False Positive Rate)</text>`);
  parts.push(`<text x="20" y="${pad.t + ph / 2}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a" transform="rotate(-90 20 ${pad.t + ph / 2})">Sensitivity (True Positive Rate)</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 8. Cutoff Distribution (Sensitivity / Specificity Bell Curves) ----------

function renderCutoffDistribution(spec: CutoffDistributionSpec): string {
  const w = 640;
  const h = 380;
  const pad = { l: 48, r: 30, t: spec.title ? 46 : 24, b: 64 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const hSd = Math.max(0.1, fin(spec.healthySd, 10));
  const dSd = Math.max(0.1, fin(spec.diseaseSd, 10));
  const hMean = fin(spec.healthyMean, 40);
  const dMean = fin(spec.diseaseMean, 70);

  const xMin = Math.min(hMean - 3.3 * hSd, dMean - 3.3 * dSd);
  const xMax = Math.max(hMean + 3.3 * hSd, dMean + 3.3 * dSd);
  const pdf = (x: number, mu: number, sd: number) => Math.exp(-0.5 * Math.pow((x - mu) / sd, 2)) / (sd * Math.sqrt(2 * Math.PI));
  const yMax = Math.max(pdf(hMean, hMean, hSd), pdf(dMean, dMean, dSd)) * 1.15;

  const mx = (x: number) => pad.l + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * pw;
  const my = (y: number) => pad.t + ph - (y / Math.max(1e-6, yMax)) * ph;

  const parts: string[] = [];
  for (const xt of niceTicks(xMin, xMax, 6)) {
    const px = mx(xt);
    parts.push(`<line x1="${px.toFixed(1)}" y1="${pad.t + ph}" x2="${px.toFixed(1)}" y2="${pad.t + ph + 5}" stroke="#0f172a" stroke-width="1"/>`);
    parts.push(`<text x="${px.toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${escXml(fmtTick(xt))}</text>`);
  }
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);

  const hPts: [number, number][] = [];
  const dPts: [number, number][] = [];
  for (let i = 0; i <= 100; i++) {
    const x = xMin + (i / 100) * (xMax - xMin);
    hPts.push([mx(x), my(pdf(x, hMean, hSd))]);
    dPts.push([mx(x), my(pdf(x, dMean, dSd))]);
  }
  const hFill = `${polylinePath(hPts)} L${mx(xMax).toFixed(1)},${pad.t + ph} L${mx(xMin).toFixed(1)},${pad.t + ph} Z`;
  const dFill = `${polylinePath(dPts)} L${mx(xMax).toFixed(1)},${pad.t + ph} L${mx(xMin).toFixed(1)},${pad.t + ph} Z`;
  parts.push(`<path d="${hFill}" fill="#135d8a" fill-opacity="0.12" stroke="none"/>`);
  parts.push(`<path d="${dFill}" fill="#c0392b" fill-opacity="0.12" stroke="none"/>`);
  parts.push(`<path d="${polylinePath(hPts)}" fill="none" stroke="#135d8a" stroke-width="2.5"/>`);
  parts.push(`<path d="${polylinePath(dPts)}" fill="none" stroke="#c0392b" stroke-width="2.5"/>`);

  parts.push(`<text x="${mx(hMean).toFixed(1)}" y="${(my(pdf(hMean, hMean, hSd)) - 8).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#135d8a">${escXml(spec.healthyLabel || "Without Disease")}</text>`);
  parts.push(`<text x="${mx(dMean).toFixed(1)}" y="${(my(pdf(dMean, dMean, dSd)) - 8).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#c0392b">${escXml(spec.diseaseLabel || "With Disease")}</text>`);

  for (const c of spec.cutoffs) {
    const cx = mx(clamp(c.value, xMin, xMax));
    parts.push(`<line x1="${cx.toFixed(1)}" y1="${pad.t + 16}" x2="${cx.toFixed(1)}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="2" stroke-dasharray="5,4"/>`);
    parts.push(`<rect x="${(cx - 12).toFixed(1)}" y="${pad.t}" width="24" height="20" rx="4" fill="#0f172a"/>`);
    parts.push(`<text x="${cx.toFixed(1)}" y="${pad.t + 14}" text-anchor="middle" font-size="12" font-weight="700" fill="#ffffff">${escXml(c.label)}</text>`);
  }

  parts.push(`<text x="${pad.l + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">${escXml(spec.xLabel)}</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 9. Grouped Bar Chart with ±SEM ----------

function renderBarChart(spec: BarChartSpec): string {
  const w = 640;
  const h = 400;
  const pad = { l: 74, r: 28, t: spec.title ? 52 : 28, b: 68 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const allVals = spec.groups.flatMap((g) => g.values.map((v) => v.value + (v.sem ?? 0)));
  const yMin = fin(spec.yRange?.[0], 0);
  const yMax = Math.max(yMin + 1, fin(spec.yRange?.[1], Math.max(1, ...allVals) * 1.18));
  const my = (v: number) => pad.t + ph - ((clamp(v, yMin, yMax) - yMin) / (yMax - yMin)) * ph;

  const parts: string[] = [];
  for (const yt of niceTicks(yMin, yMax, 5)) {
    const py = my(yt);
    parts.push(`<line x1="${pad.l}" y1="${py.toFixed(1)}" x2="${pad.l + pw}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${pad.l - 8}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${escXml(fmtTick(yt))}</text>`);
  }
  parts.push(`<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);

  const nGroups = Math.max(1, spec.groups.length);
  const groupSlot = pw / nGroups;
  const seriesNames = Array.from(new Set(spec.groups.flatMap((g) => g.values.map((v) => v.series))));

  spec.groups.forEach((g, gi) => {
    const nBars = Math.max(1, g.values.length);
    const barW = Math.min(46, (groupSlot * 0.72) / nBars);
    const totalW = nBars * barW + (nBars - 1) * 4;
    const startX = pad.l + gi * groupSlot + (groupSlot - totalW) / 2;
    g.values.forEach((v, bi) => {
      const sIdx = Math.max(0, seriesNames.indexOf(v.series));
      const color = PALETTE[sIdx % PALETTE.length];
      const bx = startX + bi * (barW + 4);
      const by = my(v.value);
      const bh = Math.max(0, my(yMin) - by);
      parts.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${color}" rx="2"/>`);
      if (v.sem && v.sem > 0) {
        const yTop = my(v.value + v.sem);
        const yBot = my(Math.max(yMin, v.value - v.sem));
        const cx = bx + barW / 2;
        parts.push(`<line x1="${cx.toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yBot.toFixed(1)}" stroke="#0f172a" stroke-width="1.5"/>`);
        parts.push(`<line x1="${(cx - 4).toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${(cx + 4).toFixed(1)}" y2="${yTop.toFixed(1)}" stroke="#0f172a" stroke-width="1.5"/>`);
      }
    });
    parts.push(`<text x="${(pad.l + (gi + 0.5) * groupSlot).toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a">${escXml(g.category)}</text>`);
  });

  if (seriesNames.length > 1) {
    seriesNames.forEach((name, i) => {
      const lx = pad.l + 10 + i * 130;
      const ly = pad.t - 12;
      parts.push(`<rect x="${lx}" y="${ly - 9}" width="10" height="10" fill="${PALETTE[i % PALETTE.length]}" rx="2"/>`);
      parts.push(`<text x="${lx + 14}" y="${ly}" font-size="11" font-weight="600" fill="#334155">${escXml(name)}</text>`);
    });
  }
  if (spec.sigNote) parts.push(`<text x="${pad.l + pw}" y="${h - 14}" text-anchor="end" font-size="11" fill="#475569">${escXml(spec.sigNote)}</text>`);
  parts.push(`<text x="20" y="${pad.t + ph / 2}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a" transform="rotate(-90 20 ${pad.t + ph / 2})">${escXml(spec.yLabel)}</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 10. Genetics Pedigree ----------

const PEDIGREE_PRESETS: Record<PedigreePresetId, { individuals: PedigreeIndividual[]; marriages: PedigreeMarriage[] }> = {
  autosomal_dominant: {
    individuals: [
      { id: "I1", gen: 1, slot: 2, sex: "M", affected: true },
      { id: "I2", gen: 1, slot: 3, sex: "F" },
      { id: "II1", gen: 2, slot: 1, sex: "F" },
      { id: "II2", gen: 2, slot: 2, sex: "M", affected: true },
      { id: "II3", gen: 2, slot: 3, sex: "F" },
      { id: "II4", gen: 2, slot: 4, sex: "M", affected: true },
      { id: "II5", gen: 2, slot: 5, sex: "F" },
      { id: "III1", gen: 3, slot: 2, sex: "F", affected: true, proband: true },
      { id: "III2", gen: 3, slot: 3, sex: "M" },
      { id: "III3", gen: 3, slot: 4, sex: "F" },
      { id: "III4", gen: 3, slot: 5, sex: "M", affected: true },
    ],
    marriages: [
      { leftId: "I1", rightId: "I2", childrenIds: ["II1", "II2", "II4"] },
      { leftId: "II2", rightId: "II3", childrenIds: ["III1", "III2"] },
      { leftId: "II4", rightId: "II5", childrenIds: ["III3", "III4"] },
    ],
  },
  autosomal_recessive: {
    individuals: [
      { id: "I1", gen: 1, slot: 2, sex: "M" },
      { id: "I2", gen: 1, slot: 3, sex: "F" },
      { id: "I3", gen: 1, slot: 5, sex: "M" },
      { id: "I4", gen: 1, slot: 6, sex: "F" },
      { id: "II1", gen: 2, slot: 2, sex: "M" },
      { id: "II2", gen: 2, slot: 3, sex: "F" },
      { id: "II3", gen: 2, slot: 5, sex: "M" },
      { id: "II4", gen: 2, slot: 6, sex: "F" },
      { id: "III1", gen: 3, slot: 3, sex: "M" },
      { id: "III2", gen: 3, slot: 4, sex: "F", affected: true, proband: true },
      { id: "III3", gen: 3, slot: 5, sex: "M", affected: true },
    ],
    marriages: [
      { leftId: "I1", rightId: "I2", childrenIds: ["II1", "II2"] },
      { leftId: "I3", rightId: "I4", childrenIds: ["II3", "II4"] },
      { leftId: "II2", rightId: "II3", consanguineous: true, childrenIds: ["III1", "III2", "III3"] },
    ],
  },
  x_linked_recessive: {
    individuals: [
      { id: "I1", gen: 1, slot: 2, sex: "M", affected: true },
      { id: "I2", gen: 1, slot: 3, sex: "F" },
      { id: "II1", gen: 2, slot: 1, sex: "M" },
      { id: "II2", gen: 2, slot: 2, sex: "F" },
      { id: "II3", gen: 2, slot: 3, sex: "M" },
      { id: "II4", gen: 2, slot: 4, sex: "F" },
      { id: "II5", gen: 2, slot: 5, sex: "M" },
      { id: "III1", gen: 3, slot: 2, sex: "M", affected: true, proband: true },
      { id: "III2", gen: 3, slot: 3, sex: "F" },
      { id: "III3", gen: 3, slot: 4, sex: "M", affected: true },
      { id: "III4", gen: 3, slot: 5, sex: "M" },
    ],
    marriages: [
      { leftId: "I1", rightId: "I2", childrenIds: ["II1", "II2", "II4"] },
      { leftId: "II2", rightId: "II3", childrenIds: ["III1", "III2"] },
      { leftId: "II4", rightId: "II5", childrenIds: ["III3", "III4"] },
    ],
  },
  x_linked_dominant: {
    individuals: [
      { id: "I1", gen: 1, slot: 2, sex: "M", affected: true },
      { id: "I2", gen: 1, slot: 3, sex: "F" },
      { id: "II1", gen: 2, slot: 1, sex: "M" },
      { id: "II2", gen: 2, slot: 2, sex: "F", affected: true },
      { id: "II3", gen: 2, slot: 3, sex: "M" },
      { id: "II4", gen: 2, slot: 4, sex: "F", affected: true },
      { id: "II5", gen: 2, slot: 5, sex: "M" },
      { id: "III1", gen: 3, slot: 2, sex: "M", affected: true, proband: true },
      { id: "III2", gen: 3, slot: 3, sex: "F" },
      { id: "III3", gen: 3, slot: 4, sex: "F", affected: true },
      { id: "III4", gen: 3, slot: 5, sex: "M" },
    ],
    marriages: [
      { leftId: "I1", rightId: "I2", childrenIds: ["II1", "II2", "II4"] },
      { leftId: "II2", rightId: "II3", childrenIds: ["III1", "III2"] },
      { leftId: "II4", rightId: "II5", childrenIds: ["III3", "III4"] },
    ],
  },
  mitochondrial: {
    individuals: [
      { id: "I1", gen: 1, slot: 2, sex: "M" },
      { id: "I2", gen: 1, slot: 3, sex: "F", affected: true },
      { id: "II1", gen: 2, slot: 1, sex: "M", affected: true },
      { id: "II2", gen: 2, slot: 2, sex: "F" },
      { id: "II3", gen: 2, slot: 4, sex: "F", affected: true },
      { id: "II4", gen: 2, slot: 5, sex: "M" },
      { id: "III1", gen: 3, slot: 1, sex: "M" },
      { id: "III2", gen: 3, slot: 2, sex: "F" },
      { id: "III3", gen: 3, slot: 4, sex: "M", affected: true, proband: true },
      { id: "III4", gen: 3, slot: 5, sex: "F", affected: true },
    ],
    marriages: [
      { leftId: "I1", rightId: "I2", childrenIds: ["II1", "II3"] },
      { leftId: "II1", rightId: "II2", childrenIds: ["III1", "III2"] },
      { leftId: "II3", rightId: "II4", childrenIds: ["III3", "III4"] },
    ],
  },
};

function renderPedigree(spec: PedigreeSpec): string {
  const data = spec.individuals?.length && spec.marriages?.length
    ? { individuals: spec.individuals, marriages: spec.marriages }
    : PEDIGREE_PRESETS[spec.preset ?? "x_linked_recessive"];

  const maxGen = Math.max(3, ...data.individuals.map((i) => i.gen));
  const maxSlot = Math.max(6, ...data.individuals.map((i) => i.slot));
  const w = 640;
  const h = maxGen > 3 ? 420 : 340;
  const padL = 70;
  const padT = spec.title ? 58 : 34;
  const dx = (w - padL - 40) / maxSlot;
  const dy = (h - padT - 44) / Math.max(1, maxGen - 1);
  const r = 15;

  const posMap = new Map<string, [number, number]>();
  for (const ind of data.individuals) {
    posMap.set(ind.id, [padL + (ind.slot - 0.5) * dx, padT + (ind.gen - 1) * dy]);
  }

  const parts: string[] = [];
  const romans = ["I", "II", "III", "IV", "V"];
  for (let g = 1; g <= maxGen; g++) {
    parts.push(`<text x="26" y="${(padT + (g - 1) * dy + 5).toFixed(1)}" font-size="14" font-weight="700" fill="#475569">${romans[g - 1] ?? g}</text>`);
  }

  for (const m of data.marriages) {
    const a = posMap.get(m.leftId);
    const b = posMap.get(m.rightId);
    if (!a || !b) continue;
    const midX = (a[0] + b[0]) / 2;
    const y = a[1];
    parts.push(`<line x1="${a[0].toFixed(1)}" y1="${y.toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${y.toFixed(1)}" stroke="#0f172a" stroke-width="1.8"/>`);
    if (m.consanguineous) {
      parts.push(`<line x1="${a[0].toFixed(1)}" y1="${(y + 4).toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${(y + 4).toFixed(1)}" stroke="#0f172a" stroke-width="1.4"/>`);
    }
    const kids = m.childrenIds.map((id) => posMap.get(id)).filter((p): p is [number, number] => !!p);
    if (kids.length) {
      const sibY = y + dy * 0.5;
      parts.push(`<line x1="${midX.toFixed(1)}" y1="${y.toFixed(1)}" x2="${midX.toFixed(1)}" y2="${sibY.toFixed(1)}" stroke="#0f172a" stroke-width="1.8"/>`);
      const minKx = Math.min(midX, ...kids.map((k) => k[0]));
      const maxKx = Math.max(midX, ...kids.map((k) => k[0]));
      parts.push(`<line x1="${minKx.toFixed(1)}" y1="${sibY.toFixed(1)}" x2="${maxKx.toFixed(1)}" y2="${sibY.toFixed(1)}" stroke="#0f172a" stroke-width="1.8"/>`);
      for (const k of kids) {
        parts.push(`<line x1="${k[0].toFixed(1)}" y1="${sibY.toFixed(1)}" x2="${k[0].toFixed(1)}" y2="${k[1].toFixed(1)}" stroke="#0f172a" stroke-width="1.8"/>`);
      }
    }
  }

  for (const ind of data.individuals) {
    const p = posMap.get(ind.id);
    if (!p) continue;
    const [cx, cy] = p;
    const fill = ind.affected ? "#0f172a" : "#ffffff";
    if (ind.sex === "M") {
      parts.push(`<rect x="${(cx - r).toFixed(1)}" y="${(cy - r).toFixed(1)}" width="${r * 2}" height="${r * 2}" fill="${fill}" stroke="#0f172a" stroke-width="2"/>`);
    } else {
      parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${fill}" stroke="#0f172a" stroke-width="2"/>`);
    }
    if (ind.carrier && !ind.affected) {
      parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="#0f172a"/>`);
    }
    if (ind.deceased) {
      parts.push(`<line x1="${(cx - r - 4).toFixed(1)}" y1="${(cy + r + 4).toFixed(1)}" x2="${(cx + r + 4).toFixed(1)}" y2="${(cy - r - 4).toFixed(1)}" stroke="#0f172a" stroke-width="1.8"/>`);
    }
    if (ind.proband) {
      parts.push(`<line x1="${(cx - r - 18).toFixed(1)}" y1="${(cy + r + 14).toFixed(1)}" x2="${(cx - r - 3).toFixed(1)}" y2="${(cy + r + 2).toFixed(1)}" stroke="#135d8a" stroke-width="2"/>`);
      parts.push(`<polygon points="${(cx - r - 2).toFixed(1)},${(cy + r + 1).toFixed(1)} ${(cx - r - 10).toFixed(1)},${(cy + r + 2).toFixed(1)} ${(cx - r - 5).toFixed(1)},${(cy + r + 9).toFixed(1)}" fill="#135d8a"/>`);
    }
    if (ind.label) {
      parts.push(`<text x="${cx.toFixed(1)}" y="${(cy + r + 14).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${escXml(ind.label)}</text>`);
    }
  }

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 11. Davenport Acid-Base Diagram ----------

function renderAcidBase(spec: AcidBaseSpec): string {
  const w = 640;
  const h = 420;
  const pad = { l: 74, r: 30, t: spec.title ? 46 : 24, b: 64 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const phMin = 7.0;
  const phMax = 7.8;
  const hcMin = 0;
  const hcMax = 50;
  const mx = (v: number) => pad.l + ((clamp(v, phMin, phMax) - phMin) / (phMax - phMin)) * pw;
  const my = (v: number) => pad.t + ph - ((clamp(v, hcMin, hcMax) - hcMin) / (hcMax - hcMin)) * ph;

  const parts: string[] = [];
  for (const ht of [0, 10, 20, 30, 40, 50]) {
    parts.push(`<line x1="${pad.l}" y1="${my(ht).toFixed(1)}" x2="${pad.l + pw}" y2="${my(ht).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${pad.l - 8}" y="${(my(ht) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#475569">${ht}</text>`);
  }
  for (const pt of [7.0, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8]) {
    parts.push(`<line x1="${mx(pt).toFixed(1)}" y1="${pad.t}" x2="${mx(pt).toFixed(1)}" y2="${pad.t + ph}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${mx(pt).toFixed(1)}" y="${pad.t + ph + 18}" text-anchor="middle" font-size="11" fill="#475569">${pt.toFixed(1)}</text>`);
  }
  parts.push(`<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);
  parts.push(`<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="#0f172a" stroke-width="1.8"/>`);

  // PCO2 isobars via Henderson-Hasselbalch: [HCO3-] = 0.03 * PCO2 * 10^(pH - 6.1)
  for (const pco2 of [20, 40, 60, 80]) {
    const pts: [number, number][] = [];
    for (let phVal = phMin; phVal <= phMax; phVal += 0.02) {
      const hco3 = 0.03 * pco2 * Math.pow(10, phVal - 6.1);
      if (hco3 <= hcMax + 5) pts.push([mx(phVal), my(hco3)]);
    }
    if (pts.length >= 2) {
      parts.push(`<path d="${polylinePath(pts)}" fill="none" stroke="${pco2 === 40 ? "#475569" : "#94a3b8"}" stroke-width="${pco2 === 40 ? 1.8 : 1.2}" stroke-dasharray="${pco2 === 40 ? "none" : "4,3"}"/>`);
      const last = pts[pts.length - 1];
      parts.push(`<text x="${Math.min(pad.l + pw - 42, last[0] - 4).toFixed(1)}" y="${Math.max(pad.t + 14, last[1] - 4).toFixed(1)}" font-size="10" font-weight="600" fill="#475569">Pco₂ ${pco2}</text>`);
    }
  }

  // Normal buffer line & normal ellipse (pH 7.40, HCO3- 24)
  parts.push(`<line x1="${mx(7.15).toFixed(1)}" y1="${my(30).toFixed(1)}" x2="${mx(7.65).toFixed(1)}" y2="${my(18).toFixed(1)}" stroke="#64748b" stroke-width="1.4" stroke-dasharray="5,4"/>`);
  parts.push(`<ellipse cx="${mx(7.4).toFixed(1)}" cy="${my(24).toFixed(1)}" rx="16" ry="12" fill="#1e7e4f" fill-opacity="0.16" stroke="#1e7e4f" stroke-width="1.5"/>`);

  for (const pt of spec.points) {
    const px = mx(pt.ph);
    const py = my(pt.hco3);
    parts.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5" fill="#c0392b" stroke="#ffffff" stroke-width="1.5"/>`);
    parts.push(`<text x="${(px + 8).toFixed(1)}" y="${(py - 6).toFixed(1)}" font-size="13" font-weight="700" fill="#0f172a">${escXml(pt.label)}</text>`);
  }

  parts.push(`<text x="${pad.l + pw / 2}" y="${h - 14}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">Arterial pH</text>`);
  parts.push(`<text x="20" y="${pad.t + ph / 2}" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a" transform="rotate(-90 20 ${pad.t + ph / 2})">Plasma [HCO₃⁻] (mEq/L)</text>`);
  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- 12. Wiggers Cardiac Cycle Diagram ----------

function renderWiggers(spec: WiggersSpec): string {
  const w = 680;
  const h = 440;
  const pad = { l: 74, r: 24, t: spec.title ? 46 : 24, b: 44 };
  const pw = w - pad.l - pad.r;
  const duration = 0.8;
  const mx = (t: number) => pad.l + (clamp(t, 0, duration) / duration) * pw;

  const pTop = pad.t;
  const pH = 170;
  const vTop = pTop + pH + 18;
  const vH = 90;
  const eTop = vTop + vH + 18;
  const eH = 56;

  const myP = (mm: number) => pTop + pH - (clamp(mm, 0, 140) / 140) * pH;
  const myV = (ml: number) => vTop + vH - ((clamp(ml, 40, 140) - 40) / 100) * vH;

  const parts: string[] = [];
  // Pressure panel
  for (const pt of [0, 40, 80, 120]) {
    parts.push(`<line x1="${pad.l}" y1="${myP(pt).toFixed(1)}" x2="${pad.l + pw}" y2="${myP(pt).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`);
    parts.push(`<text x="${pad.l - 6}" y="${(myP(pt) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#475569">${pt}</text>`);
  }
  parts.push(`<rect x="${pad.l}" y="${pTop}" width="${pw}" height="${pH}" fill="none" stroke="#94a3b8" stroke-width="1"/>`);
  parts.push(`<text x="16" y="${pTop + pH / 2}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a" transform="rotate(-90 16 ${pTop + pH / 2})">Pressure (mm Hg)</text>`);

  const aorticPts: [number, number][] = [];
  const lvPts: [number, number][] = [];
  const laPts: [number, number][] = [];
  const volPts: [number, number][] = [];
  const ecgPts: [number, number][] = [];

  for (let i = 0; i <= 120; i++) {
    const t = (i / 120) * duration;
    // LV pressure
    let lvp = 6 + 4 * (t / 0.14);
    if (t >= 0.14 && t < 0.21) lvp = 10 + 72 * ((t - 0.14) / 0.07);
    else if (t >= 0.21 && t < 0.42) lvp = 82 + 40 * Math.sin(((t - 0.21) / 0.21) * Math.PI);
    else if (t >= 0.42 && t < 0.50) lvp = 96 - 88 * ((t - 0.42) / 0.08);
    else if (t >= 0.50) lvp = 5 + 4 * ((t - 0.50) / 0.30);

    // Aortic pressure
    let aop = 98 - 20 * (t / 0.21);
    if (t >= 0.21 && t < 0.42) aop = 82 + 40 * Math.sin(((t - 0.21) / 0.21) * Math.PI);
    else if (t >= 0.42 && t < 0.45) aop = 96 + 8 * Math.sin(((t - 0.42) / 0.03) * Math.PI); // dicrotic notch
    else if (t >= 0.45) aop = 102 - 22 * ((t - 0.45) / 0.35);

    // LA pressure (a, c, v waves)
    const lap = 7 + gauss(t, 0.09, 0.03, 5) + gauss(t, 0.19, 0.02, 3.5) + gauss(t, 0.50, 0.04, 6.5);

    // LV volume
    let lvv = 120;
    if (t < 0.14) lvv = 112 + 8 * Math.sin((t / 0.14) * (Math.PI / 2));
    else if (t >= 0.14 && t < 0.21) lvv = 120;
    else if (t >= 0.21 && t < 0.42) lvv = 120 - 70 * Math.sin(((t - 0.21) / 0.21) * (Math.PI / 2));
    else if (t >= 0.42 && t < 0.50) lvv = 50;
    else lvv = 50 + 62 * Math.pow((t - 0.50) / 0.30, 0.6);

    // ECG
    const ecgMv = gauss(t, 0.06, 0.018, 0.22) + gauss(t, 0.14, 0.01, 0.9) + gauss(t, 0.16, 0.008, -0.22) + gauss(t, 0.38, 0.04, 0.28);

    aorticPts.push([mx(t), myP(aop)]);
    lvPts.push([mx(t), myP(lvp)]);
    laPts.push([mx(t), myP(lap)]);
    volPts.push([mx(t), myV(lvv)]);
    ecgPts.push([mx(t), eTop + eH * 0.65 - ecgMv * 28]);
  }

  parts.push(`<path d="${polylinePath(aorticPts)}" fill="none" stroke="#c0392b" stroke-width="2" stroke-dasharray="5,3"/>`);
  parts.push(`<path d="${polylinePath(lvPts)}" fill="none" stroke="#135d8a" stroke-width="2.5"/>`);
  parts.push(`<path d="${polylinePath(laPts)}" fill="none" stroke="#1e7e4f" stroke-width="1.8"/>`);

  // Volume panel
  parts.push(`<rect x="${pad.l}" y="${vTop}" width="${pw}" height="${vH}" fill="none" stroke="#94a3b8" stroke-width="1"/>`);
  parts.push(`<path d="${polylinePath(volPts)}" fill="none" stroke="#b45309" stroke-width="2.4"/>`);
  parts.push(`<text x="16" y="${vTop + vH / 2}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a" transform="rotate(-90 16 ${vTop + vH / 2})">LV Vol (mL)</text>`);
  parts.push(`<text x="${pad.l - 6}" y="${myV(120) + 4}" text-anchor="end" font-size="10" fill="#475569">120</text>`);
  parts.push(`<text x="${pad.l - 6}" y="${myV(50) + 4}" text-anchor="end" font-size="10" fill="#475569">50</text>`);

  // ECG & Heart sounds strip
  parts.push(`<rect x="${pad.l}" y="${eTop}" width="${pw}" height="${eH}" fill="none" stroke="#94a3b8" stroke-width="1"/>`);
  parts.push(`<path d="${polylinePath(ecgPts)}" fill="none" stroke="#0f172a" stroke-width="1.6"/>`);
  parts.push(`<text x="16" y="${eTop + eH / 2}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f172a" transform="rotate(-90 16 ${eTop + eH / 2})">ECG</text>`);
  parts.push(`<text x="${mx(0.14).toFixed(1)}" y="${eTop + eH + 14}" text-anchor="middle" font-size="11" font-weight="700" fill="#334155">S1</text>`);
  parts.push(`<text x="${mx(0.42).toFixed(1)}" y="${eTop + eH + 14}" text-anchor="middle" font-size="11" font-weight="700" fill="#334155">S2</text>`);

  // Legend
  parts.push(`<text x="${pad.l + pw - 10}" y="${pTop + 15}" text-anchor="end" font-size="10" font-weight="600" fill="#135d8a">― LV Pressure   <tspan fill="#c0392b">- - Aortic Pressure</tspan>   <tspan fill="#1e7e4f">― LA Pressure</tspan></text>`);

  for (const m of spec.markers ?? []) {
    const x = mx(m.timeSec);
    parts.push(`<line x1="${x.toFixed(1)}" y1="${pTop}" x2="${x.toFixed(1)}" y2="${eTop + eH}" stroke="#0f172a" stroke-width="1.5" stroke-dasharray="4,3"/>`);
    parts.push(`<rect x="${(x - 10).toFixed(1)}" y="${pTop + 2}" width="20" height="18" rx="4" fill="#0f172a"/>`);
    parts.push(`<text x="${x.toFixed(1)}" y="${pTop + 15}" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">${escXml(m.label)}</text>`);
  }

  return wrapSvg(w, h, parts.join(""), spec.title);
}

// ---------- Public Render & Normalization API ----------

export function renderGraphSvg(spec: GraphSpec): string {
  switch (spec.kind) {
    case "xy_curves":
      return renderXyCurves(spec);
    case "pv_loop":
      return renderPvLoop(spec);
    case "flow_volume":
      return renderFlowVolume(spec);
    case "ecg":
      return renderEcg(spec);
    case "kaplan_meier":
      return renderKaplanMeier(spec);
    case "forest_plot":
      return renderForestPlot(spec);
    case "roc_curve":
      return renderRocCurve(spec);
    case "cutoff_distribution":
      return renderCutoffDistribution(spec);
    case "bar_chart":
      return renderBarChart(spec);
    case "pedigree":
      return renderPedigree(spec);
    case "acid_base":
      return renderAcidBase(spec);
    case "wiggers":
      return renderWiggers(spec);
    default: {
      const extra = renderExtraGraphSvg(spec);
      if (extra) return extra;
      return wrapSvg(640, 360, "", spec.title);
    }
  }
}

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Validates and coerces untrusted AI-emitted JSON into a safe GraphSpec, or returns null. */
export function normalizeGraphSpec(raw: unknown): GraphSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const kind = String(o.kind ?? "") as GraphKind;
  if (!GRAPH_KINDS.includes(kind)) return null;
  const title = typeof o.title === "string" && o.title.trim() ? o.title.trim().slice(0, 90) : undefined;
  const caption = typeof o.caption === "string" && o.caption.trim() ? o.caption.trim().slice(0, 140) : undefined;

  try {
    if (kind === "xy_curves") {
      const series = Array.isArray(o.series) ? o.series.filter((x) => x && typeof x === "object") : [];
      if (!series.length) return null;
      const xr = Array.isArray(o.xRange) && o.xRange.length >= 2 ? [fin(o.xRange[0], 0), fin(o.xRange[1], 100)] : [0, 100];
      const yr = Array.isArray(o.yRange) && o.yRange.length >= 2 ? [fin(o.yRange[0], 0), fin(o.yRange[1], 100)] : [0, 100];
      if (!(xr[1] > xr[0]) || !(yr[1] > yr[0])) return null;
      return {
        kind,
        title,
        caption,
        xLabel: String(o.xLabel || "X").slice(0, 60),
        yLabel: String(o.yLabel || "Y").slice(0, 60),
        xRange: [xr[0], xr[1]],
        yRange: [yr[0], yr[1]],
        logX: o.logX === true,
        series: series.slice(0, 6).map((s, idx) => {
          const sr = s as Record<string, unknown>;
          return {
            label: String(sr.label || String.fromCharCode(65 + idx)).slice(0, 40),
            dashed: sr.dashed === true,
            color: typeof sr.color === "string" ? sr.color : undefined,
            fn: typeof sr.fn === "string" ? (sr.fn as XyCurveSeries["fn"]) : undefined,
            params: sr.params && typeof sr.params === "object" ? (sr.params as Record<string, number>) : undefined,
            points: Array.isArray(sr.points)
              ? (sr.points as unknown[])
                  .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
                  .map(([a, b]) => [Number(a), Number(b)])
              : undefined,
          };
        }),
        referenceLines: Array.isArray(o.referenceLines)
          ? (o.referenceLines as Record<string, unknown>[])
              .filter((r) => r && (r.axis === "x" || r.axis === "y") && Number.isFinite(Number(r.value)))
              .map((r) => ({ axis: r.axis as "x" | "y", value: Number(r.value), label: r.label ? String(r.label) : undefined, dashed: r.dashed !== false }))
          : undefined,
        markers: Array.isArray(o.markers)
          ? (o.markers as Record<string, unknown>[])
              .filter((m) => m && Number.isFinite(Number(m.x)) && Number.isFinite(Number(m.y)))
              .map((m) => ({ x: Number(m.x), y: Number(m.y), label: String(m.label || "") }))
          : undefined,
        arrowNote: typeof o.arrowNote === "string" ? o.arrowNote.slice(0, 60) : undefined,
      };
    }

    if (kind === "pv_loop") {
      const loops = Array.isArray(o.loops) ? o.loops.filter((x) => x && typeof x === "object") : [];
      if (!loops.length) return null;
      return {
        kind,
        title,
        caption,
        showEspvr: o.showEspvr === true,
        showEdpvr: o.showEdpvr === true,
        labelValveEvents: o.labelValveEvents === true,
        loops: loops.slice(0, 4).map((l, idx) => {
          const lr = l as Record<string, unknown>;
          const preset = typeof lr.preset === "string" && lr.preset in PV_PRESETS ? (lr.preset as PvPresetId) : undefined;
          return {
            label: String(lr.label || (idx === 0 ? "Baseline" : "Condition")).slice(0, 40),
            preset,
            edv: lr.edv != null ? fin(lr.edv, 120) : undefined,
            esv: lr.esv != null ? fin(lr.esv, 50) : undefined,
            edp: lr.edp != null ? fin(lr.edp, 8) : undefined,
            peakSbp: lr.peakSbp != null ? fin(lr.peakSbp, 120) : undefined,
            esp: lr.esp != null ? fin(lr.esp, 100) : undefined,
            dashed: lr.dashed === true,
            color: typeof lr.color === "string" ? lr.color : undefined,
          };
        }),
      };
    }

    if (kind === "flow_volume") {
      const valid: FlowVolumePresetId[] = ["normal", "obstructive", "restrictive", "fixed_upper_airway", "variable_extrathoracic", "variable_intrathoracic"];
      const pat = valid.includes(o.pattern as FlowVolumePresetId) ? (o.pattern as FlowVolumePresetId) : "obstructive";
      return { kind, title, caption, pattern: pat, showNormalRef: o.showNormalRef !== false };
    }

    if (kind === "ecg") {
      const valid: EcgPresetId[] = ["normal_sinus", "afib", "aflutter", "svt", "vtach", "torsades", "av_block_1", "av_block_2_mobitz1", "av_block_2_mobitz2", "av_block_3", "stemi", "hyperkalemia", "wpw", "long_qt"];
      const preset = valid.includes(o.preset as EcgPresetId) ? (o.preset as EcgPresetId) : "normal_sinus";
      return {
        kind,
        title,
        caption,
        preset,
        leadLabel: typeof o.leadLabel === "string" ? o.leadLabel.slice(0, 20) : "Lead II",
        heartRate: o.heartRate != null ? fin(o.heartRate, 75) : undefined,
        prMs: o.prMs != null ? fin(o.prMs, 160) : undefined,
        qrsMs: o.qrsMs != null ? fin(o.qrsMs, 85) : undefined,
        stShiftMm: o.stShiftMm != null ? fin(o.stShiftMm, 0) : undefined,
        tHeightMm: o.tHeightMm != null ? fin(o.tHeightMm, 3) : undefined,
        seconds: o.seconds != null ? fin(o.seconds, 5) : 5,
        showPaperGrid: o.showPaperGrid !== false,
      };
    }

    if (kind === "kaplan_meier") {
      const groups = Array.isArray(o.groups) ? o.groups.filter((x) => x && typeof x === "object") : [];
      if (!groups.length) return null;
      return {
        kind,
        title,
        caption,
        xLabel: String(o.xLabel || "Time (months)").slice(0, 40),
        yLabel: typeof o.yLabel === "string" ? o.yLabel.slice(0, 40) : "Survival (%)",
        xMax: Math.max(1, fin(o.xMax, 60)),
        statsNote: typeof o.statsNote === "string" ? o.statsNote.slice(0, 80) : undefined,
        showMedianLine: o.showMedianLine === true,
        groups: groups.slice(0, 4).map((g, idx) => {
          const gr = g as Record<string, unknown>;
          const steps = Array.isArray(gr.steps)
            ? (gr.steps as unknown[])
                .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
                .map(([t, s]): [number, number] => [Number(t), clamp(Number(s), 0, 100)])
            : [[0, 100], [30, 70], [60, 50]] as [number, number][];
          return {
            label: String(gr.label || `Group ${idx + 1}`).slice(0, 36),
            dashed: gr.dashed === true,
            steps,
            censoredAt: Array.isArray(gr.censoredAt) ? gr.censoredAt.map(Number).filter(Number.isFinite) : undefined,
          };
        }),
      };
    }

    if (kind === "forest_plot") {
      const rows = Array.isArray(o.rows) ? o.rows.filter((x) => x && typeof x === "object") : [];
      if (!rows.length) return null;
      return {
        kind,
        title,
        caption,
        metricLabel: String(o.metricLabel || "Odds Ratio (95% CI)").slice(0, 40),
        nullValue: fin(o.nullValue, 1),
        logScale: o.logScale !== false,
        leftFavors: typeof o.leftFavors === "string" ? o.leftFavors.slice(0, 30) : undefined,
        rightFavors: typeof o.rightFavors === "string" ? o.rightFavors.slice(0, 30) : undefined,
        rows: rows.slice(0, 10).map((r, i) => {
          const rr = r as Record<string, unknown>;
          return {
            study: String(rr.study || `Study ${i + 1}`).slice(0, 30),
            estimate: fin(rr.estimate, 1),
            low: fin(rr.low, 0.7),
            high: fin(rr.high, 1.4),
            weight: rr.weight != null ? fin(rr.weight, 10) : 10,
            isSummary: rr.isSummary === true,
          };
        }),
      };
    }

    if (kind === "roc_curve") {
      const curves = Array.isArray(o.curves) ? o.curves.filter((x) => x && typeof x === "object") : [];
      if (!curves.length) return null;
      return {
        kind,
        title,
        caption,
        curves: curves.slice(0, 4).map((c, i) => {
          const cr = c as Record<string, unknown>;
          return {
            label: String(cr.label || `Test ${String.fromCharCode(65 + i)}`).slice(0, 30),
            auc: clamp(fin(cr.auc, 0.8), 0.51, 0.99),
            dashed: cr.dashed === true,
          };
        }),
        markers: Array.isArray(o.markers)
          ? (o.markers as Record<string, unknown>[])
              .filter((m) => m && Number.isFinite(Number(m.x)) && Number.isFinite(Number(m.y)))
              .map((m) => ({ x: clamp(Number(m.x), 0, 1), y: clamp(Number(m.y), 0, 1), label: String(m.label || "") }))
          : undefined,
      };
    }

    if (kind === "cutoff_distribution") {
      const cutoffs = Array.isArray(o.cutoffs) ? o.cutoffs.filter((x) => x && typeof x === "object") : [];
      return {
        kind,
        title,
        caption,
        xLabel: String(o.xLabel || "Biomarker concentration").slice(0, 50),
        healthyMean: fin(o.healthyMean, 40),
        healthySd: Math.max(0.1, fin(o.healthySd, 10)),
        diseaseMean: fin(o.diseaseMean, 70),
        diseaseSd: Math.max(0.1, fin(o.diseaseSd, 10)),
        healthyLabel: typeof o.healthyLabel === "string" ? o.healthyLabel.slice(0, 30) : undefined,
        diseaseLabel: typeof o.diseaseLabel === "string" ? o.diseaseLabel.slice(0, 30) : undefined,
        cutoffs: cutoffs.length
          ? cutoffs.slice(0, 4).map((c, i) => {
              const cr = c as Record<string, unknown>;
              return { value: fin(cr.value, 55), label: String(cr.label || String.fromCharCode(88 + i)).slice(0, 8) };
            })
          : [{ value: 55, label: "X" }],
      };
    }

    if (kind === "bar_chart") {
      const groups = Array.isArray(o.groups) ? o.groups.filter((x) => x && typeof x === "object") : [];
      if (!groups.length) return null;
      return {
        kind,
        title,
        caption,
        yLabel: String(o.yLabel || "Response (%)").slice(0, 40),
        sigNote: typeof o.sigNote === "string" ? o.sigNote.slice(0, 60) : undefined,
        groups: groups.slice(0, 6).map((g, gi) => {
          const gr = g as Record<string, unknown>;
          const vals = Array.isArray(gr.values) ? gr.values : [];
          return {
            category: String(gr.category || `Group ${gi + 1}`).slice(0, 24),
            values: vals.slice(0, 4).map((v, vi) => {
              const vr = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
              return {
                series: String(vr.series || `Arm ${vi + 1}`).slice(0, 24),
                value: fin(vr.value, 0),
                sem: vr.sem != null ? Math.max(0, fin(vr.sem, 0)) : undefined,
              };
            }),
          };
        }),
      };
    }

    if (kind === "pedigree") {
      const valid: PedigreePresetId[] = ["autosomal_dominant", "autosomal_recessive", "x_linked_recessive", "x_linked_dominant", "mitochondrial"];
      const preset = valid.includes(o.preset as PedigreePresetId) ? (o.preset as PedigreePresetId) : "x_linked_recessive";
      return { kind, title, caption, preset };
    }

    if (kind === "acid_base") {
      const pts = Array.isArray(o.points) ? o.points.filter((x) => x && typeof x === "object") : [];
      if (!pts.length) return null;
      return {
        kind,
        title,
        caption,
        points: pts.slice(0, 6).map((p, i) => {
          const pr = p as Record<string, unknown>;
          return { label: String(pr.label || String.fromCharCode(65 + i)).slice(0, 4), ph: clamp(fin(pr.ph, 7.4), 7.0, 7.8), hco3: clamp(fin(pr.hco3, 24), 2, 48) };
        }),
      };
    }

    if (kind === "wiggers") {
      const markers = Array.isArray(o.markers)
        ? (o.markers as Record<string, unknown>[])
            .filter((m) => m && Number.isFinite(Number(m.timeSec)))
            .slice(0, 6)
            .map((m, i) => ({ timeSec: clamp(Number(m.timeSec), 0.02, 0.78), label: String(m.label || String.fromCharCode(65 + i)).slice(0, 4) }))
        : undefined;
      return { kind, title, caption, markers };
    }

    return normalizeExtraGraphSpec(kind, o, title, caption);
  } catch {
    return null;
  }
}

export async function svgToPngDataUrl(svg: string, width = 960): Promise<{ dataUrl: string; width: number; height: number }> {
  const vb = svg.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
  const vw = vb ? Number(vb[1]) : 640;
  const vh = vb ? Number(vb[2]) : 420;
  const height = Math.round((width / vw) * vh);
  const imgUrl = svgToDataUrl(svg);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("Could not rasterise SVG"));
    i.src = imgUrl;
  });
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return { dataUrl: c.toDataURL("image/png"), width, height };
}
