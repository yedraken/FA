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
import { AXIS, clamp, dot, fin, fmtTick, INK, keyRow, logTicks, MUTED, niceTicks, page, PALETTE, Panel, pathOf, pill, rule, sample, smooth, text, through, timeTicks, type P } from "./graphKit";
import { escXml, measureStr } from "./svgText";
import {
  buildNamedCascadeModel,
  CASCADE_ECG_MAP,
  LEADS,
  renderCascade12LeadSvg,
  renderCascadeRhythmStripSvg,
  type CascadeEcgId,
  type LeadName,
} from "./cascadeEcg";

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

export { escXml };

// ---------- 1. XY Curves ----------

function sampleXySeries(s: XyCurveSeries, xMin: number, xMax: number, logX: boolean): [number, number][] {
  if (s.points && s.points.length >= 2) {
    return s.points.filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }
  const N = 120;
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
  const xMin = fin(spec.xRange[0], 0);
  const xMax = fin(spec.xRange[1], 100) > xMin ? fin(spec.xRange[1], 100) : xMin + 100;
  let yMin = fin(spec.yRange[0], 0);
  let yMax = fin(spec.yRange[1], 100) > yMin ? fin(spec.yRange[1], 100) : yMin + 100;
  // Typed-in points are data: make room for them rather than cutting them off
  for (const s of spec.series) for (const [x, y] of s.points ?? []) if (x >= xMin && x <= xMax) [yMin, yMax] = [Math.min(yMin, y), Math.max(yMax, y)];
  const logX = !!spec.logX && xMin > 0;
  const g = Panel.full({ title: spec.title, x: [xMin, xMax], y: [yMin, yMax], logX });
  g.axes({ xLabel: spec.xLabel, yLabel: spec.yLabel, x: logX ? logTicks(xMin, xMax) : niceTicks(xMin, xMax, 6), y: niceTicks(yMin, yMax) });
  // The real axes, where zero is inside the graph (Lineweaver–Burk)
  if (xMin < 0 && xMax > 0) g.out.push(rule(g.px(0), g.at.y, g.px(0), g.bottom, AXIS, 1.6));
  if (yMin < 0 && yMax > 0) g.out.push(rule(g.at.x, g.py(0), g.right, g.py(0), AXIS, 1.6));

  for (const ref of spec.referenceLines ?? []) {
    const dash = ref.dashed !== false ? "5 4" : "";
    if (ref.axis === "x") g.out.push(rule(g.px(clamp(ref.value, xMin, xMax)), g.at.y, g.px(clamp(ref.value, xMin, xMax)), g.bottom, "#64748b", 1.3, dash));
    else g.out.push(rule(g.at.x, g.py(clamp(ref.value, yMin, yMax)), g.right, g.py(clamp(ref.value, yMin, yMax)), "#64748b", 1.3, dash));
  }
  const drawn = spec.series.map((s, idx) => {
    const color = s.color || PALETTE[idx % PALETTE.length];
    const px = sampleXySeries(s, xMin, xMax, logX).map(([x, y]): P => [g.px(x), g.py(y)]);
    return { s, color, line: g.curvePx(s.points && s.points.length >= 2 ? smooth(px) : px, { color, dashed: s.dashed }) };
  });
  const marks = (spec.markers ?? []).map((m) => ({ ...m, at: [g.px(m.x), g.py(m.y)] as P }));
  for (const m of marks) g.keep({ x: m.at[0] - 5, y: m.at[1] - 5, w: 10, h: 10 });
  for (const m of marks) g.out.push(dot(...m.at));
  for (const m of marks) g.label(m.label, [m.at]);
  for (const ref of spec.referenceLines ?? []) {
    if (!ref.label) continue;
    const v = ref.axis === "x" ? g.px(clamp(ref.value, xMin, xMax)) : g.py(clamp(ref.value, yMin, yMax));
    const w = measureStr(ref.label, 12, true) / 2;
    const spots: P[] = ref.axis === "x" ? [0.04, 0.12, 0.3, 0.6].map((t) => [v, g.at.y + g.at.h * t + 8]) : [g.right - w - 6, g.at.x + w + 8, g.at.x + g.at.w * 0.5].map((x) => [x, v]);
    g.label(ref.label, spots, { size: 12, color: MUTED, prefer: ref.axis === "x" ? "side" : "above", gap: 5 });
  }
  if (spec.arrowNote) {
    const w = measureStr(spec.arrowNote, 12, true) / 2;
    g.label(spec.arrowNote, [[g.right - w - 8, g.bottom - 8], [g.at.x + w + 8, g.at.y + 24], [g.right - w - 8, g.at.y + 24], [g.at.x + w + 8, g.bottom - 8]], { size: 12, color: MUTED, prefer: "above", gap: 4 });
  }
  g.names(drawn.map((d) => ({ label: d.s.label, line: d.line, color: d.color, dashed: d.s.dashed })));
  return page(640, 420, g.out.join(""), spec.title);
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
  const loops = spec.loops.map((loop, idx) => {
    const base = PV_PRESETS[loop.preset ?? "normal"];
    const edv = clamp(fin(loop.edv, base.edv), 35, 195);
    const esv = clamp(fin(loop.esv, base.esv), 15, edv - 15);
    const edp = clamp(fin(loop.edp, base.edp), 2, 45);
    const peak = clamp(fin(loop.peakSbp, base.peakSbp), 55, 195);
    const esp = clamp(fin(loop.esp, base.esp), 45, peak);
    return { loop, edv, esv, edp, peak, esp, open: Math.min(esp * 0.85, peak * 0.72), color: loop.color || (loop.dashed ? "#475569" : PALETTE[idx % PALETTE.length]) };
  });
  const g = Panel.full({ title: spec.title, x: [0, 200], y: [0, 200] });
  g.axes({ xLabel: "Left Ventricular Volume (mL)", yLabel: "Left Ventricular Pressure (mm Hg)", x: [0, 40, 80, 120, 160, 200], y: [0, 40, 80, 120, 160, 200] });

  // The end-systolic and end-diastolic lines run through the first loop's own corners
  const guide = { color: "#94a3b8", width: 1.6, dashed: true, quiet: true };
  const [first] = loops;
  if (spec.showEspvr && first) {
    const slope = first.esp / (first.esv - 12);
    g.curve([[12, 0], [12 + 200 / slope, 200]], guide);
  }
  const stiff = first ? first.edp / Math.exp(first.edv / 62) : 1.2;
  if (spec.showEdpvr) g.curve(sample((v) => stiff * Math.exp(v / 62), 20, 192, 40), guide);

  const corners: [string, P, P][] = [];
  for (const { loop, edv, esv, edp, peak, esp, open, color } of loops) {
    // A mitral valve opens, B mitral valve closes, C aortic valve opens, D aortic valve closes
    const a: P = [esv, Math.max(2, edp * 0.6)];
    const b: P = [edv, edp];
    const c: P = [edv, open];
    const d: P = [esv, esp];
    const quad = (p0: P, q: P, p1: P): P[] => sample((t) => t, 0, 1, 30).map(([t]) => [(1 - t) ** 2 * p0[0] + 2 * t * (1 - t) * q[0] + t * t * p1[0], (1 - t) ** 2 * p0[1] + 2 * t * (1 - t) * q[1] + t * t * p1[1]]);
    const leaks = loop.preset === "mitral_regurgitation" || loop.preset === "aortic_regurgitation";
    const outline = [
      ...quad(a, [(esv + edv) / 2, Math.max(1, edp * 0.3)], b),
      // With a leaking valve the volume is never quite constant
      ...(leaks ? quad(b, [loop.preset === "mitral_regurgitation" ? edv - 9 : edv + 4, (edp + open) / 2], c) : [c]),
      ...quad(c, [(edv + esv) / 2, 2 * peak - (open + esp) / 2], d),
      ...(leaks ? quad(d, [loop.preset === "mitral_regurgitation" ? esv - 5 : esv + 6, esp * 0.4], a) : [a]),
    ];
    g.curve(outline, { color, dashed: loop.dashed, fill: !loop.dashed });
    if (spec.labelValveEvents && !loop.dashed) corners.push(["A", a, [-15, -4]], ["B", b, [8, -4]], ["C", c, [9, 2]], ["D", d, [-17, -2]]);
  }
  for (const [s, at, [dx, dy]] of corners) {
    const [x, y] = [g.px(at[0]), g.py(at[1])];
    g.out.push(dot(x, y, INK, 4), text(x + dx, y + dy, s, { size: 13, weight: 800, halo: true }));
    g.keep({ x: x + dx - 2, y: y + dy - 12, w: 14, h: 15 });
  }
  if (spec.showEspvr && first) {
    const v = 12 + (182 * (first.esv - 12)) / first.esp;
    g.label("ESPVR", [[g.px(v), g.py(182)], [g.px(12 + (160 * (first.esv - 12)) / first.esp), g.py(160)]], { size: 12, color: "#64748b" });
  }
  if (spec.showEdpvr) g.label("EDPVR", [185, 176, 165].map((v): P => [g.px(v), g.py(stiff * Math.exp(v / 62))]), { size: 12, color: "#64748b", prefer: "above" });
  g.legend(loops.map((l) => ({ label: l.loop.label, color: l.color, dashed: l.loop.dashed })));
  return page(640, 420, g.out.join(""), spec.title);
}

// ---------- 3. Spirometry Flow-Volume Loop ----------

const FLOW_VOLUME: Record<FlowVolumePresetId, { tlc: number; rv: number; out: number; in: number; scoop?: number; capOut?: number; capIn?: number }> = {
  normal: { tlc: 6, rv: 1.2, out: 9, in: 6 },
  obstructive: { tlc: 7.4, rv: 2.6, out: 5, in: 4.4, scoop: 0.85 },
  restrictive: { tlc: 4.4, rv: 0.9, out: 7, in: 4.3 },
  fixed_upper_airway: { tlc: 6, rv: 1.2, out: 9, in: 6, capOut: 3.8, capIn: 3.7 },
  variable_extrathoracic: { tlc: 6, rv: 1.2, out: 9, in: 6, capIn: 2.8 },
  variable_intrathoracic: { tlc: 6, rv: 1.2, out: 9, in: 6, capOut: 3.8 },
};
/** One breath as [volume, flow]: out from TLC to RV above the line, back in below it. */
function flowVolumeLoop(pattern: FlowVolumePresetId): P[] {
  const p = FLOW_VOLUME[pattern];
  const under = (flow: number, cap?: number) => (cap ? flow / (1 + (flow / cap) ** 9) ** (1 / 9) : flow);
  const PEAK = 0.11;
  const expired = (s: number) => {
    if (s <= PEAK) return p.out * Math.sin((Math.PI / 2) * (s / PEAK)) ** 0.85;
    const left = 1 - (s - PEAK) / (1 - PEAK);
    // Airway collapse scoops out the second half
    const scoop = p.scoop ?? 0;
    return p.out * ((1 - scoop) * left ** 1.05 + scoop * left ** 3.6) * (1 - 0.04 * Math.sin(Math.PI * left));
  };
  const inspired = (s: number) => p.in * (1 - Math.abs(2 * s - 1) ** 2.3) ** 0.62;
  const vol = (s: number) => p.tlc - (p.tlc - p.rv) * s;
  return [...sample(expired, 0, 1, 90).map(([s, f]): P => [vol(s), under(f, p.capOut)]), ...sample(inspired, 1, 0, 70).map(([s, f]): P => [vol(s), -under(f, p.capIn)])];
}

function renderFlowVolume(spec: FlowVolumeSpec): string {
  // Exam convention: total lung capacity on the left, residual volume on the right
  const g = Panel.full({ title: spec.title, x: [8, 0], y: [-8, 10] });
  g.axes({ xLabel: "Lung Volume (L)", yLabel: "Flow (L/s)", x: [8, 7, 6, 5, 4, 3, 2, 1, 0], y: [-8, -4, 0, 4, 8] });
  g.out.push(rule(g.at.x, g.py(0), g.right, g.py(0), AXIS, 1.6));
  const compare = spec.showNormalRef !== false && spec.pattern !== "normal";
  if (compare) g.curve(flowVolumeLoop("normal"), { color: "#64748b", dashed: true, width: 2.2 });
  g.curve(flowVolumeLoop(spec.pattern), { color: PALETTE[0], fill: true });
  g.out.push(text(g.at.x + 12, g.at.y + 20, "Expiration", { weight: 600, fill: MUTED }), text(g.at.x + 12, g.bottom - 12, "Inspiration", { weight: 600, fill: MUTED }));
  g.keep({ x: g.at.x, y: g.at.y, w: 90, h: 28 }, { x: g.at.x, y: g.bottom - 28, w: 90, h: 28 });
  if (compare) g.legend([{ label: "Patient", color: PALETTE[0] }, { label: "Normal", color: "#64748b", dashed: true }]);
  return page(640, 420, g.out.join(""), spec.title);
}

// ---------- 4. ECG Rhythm Strip ----------

const LEGACY_PRESET_TO_CASCADE: Record<EcgPresetId, CascadeEcgId> = {
  normal_sinus: "normal_sinus",
  afib: "afib_rvr",
  aflutter: "aflutter_2_1",
  svt: "svt_avnrt",
  vtach: "vtach",
  torsades: "torsades",
  av_block_1: "av_block_1",
  av_block_2_mobitz1: "mobitz_1",
  av_block_2_mobitz2: "mobitz_2",
  av_block_3: "complete_heart_block",
  stemi: "anterior_prox",
  hyperkalemia: "hyperkalemia_severe",
  wpw: "wpw",
  long_qt: "drug_long_qt",
};

function parseLeadFromLabel(label?: string): LeadName {
  if (!label) return "II";
  const m = label.match(/\b(V4R|V8|V[1-6]|aVR|aVL|aVF|III|II|I)\b/i);
  if (!m) return "II";
  const key = Object.keys(LEADS).find((k) => k.toLowerCase() === m[1].toLowerCase()) as LeadName | undefined;
  return key ?? "II";
}

function renderEcg(spec: EcgSpec): string {
  const cascadeId: CascadeEcgId =
    spec.cascadeId && spec.cascadeId in CASCADE_ECG_MAP
      ? spec.cascadeId
      : LEGACY_PRESET_TO_CASCADE[spec.preset] ?? "normal_sinus";

  const model = buildNamedCascadeModel(cascadeId, spec.heartRate);

  if (spec.prMs != null && Number.isFinite(spec.prMs)) {
    model.pr = clamp(spec.prMs, 80, 380);
  }
  if (spec.qrsMs != null && Number.isFinite(spec.qrsMs) && Math.abs(spec.qrsMs - model.qrsd) >= 10) {
    const ratio = clamp(spec.qrsMs / Math.max(60, model.qrsd), 0.75, 2.2);
    model.qrsd = clamp(spec.qrsMs, 65, 220);
    model.qrs.forEach((c) => {
      c.s *= ratio;
      c.t *= ratio;
    });
  }
  if (spec.stShiftMm != null && Number.isFinite(spec.stShiftMm) && Math.abs(spec.stShiftMm) >= 0.25) {
    const mv = clamp(spec.stShiftMm / 10, -0.5, 0.7);
    model.st = [model.st[0] + mv * 0.35, model.st[1] + mv * 0.35, model.st[2] + mv * 0.65];
    if (mv > 0 && model.stShape === "flat") model.stShape = "convex";
  }
  if (spec.tHeightMm != null && Number.isFinite(spec.tHeightMm) && Math.abs(spec.tHeightMm - 3) >= 0.5) {
    const scaleT = clamp(spec.tHeightMm / 3, -2.5, 3.2);
    model.t.v = [model.t.v[0] * scaleT, model.t.v[1] * scaleT, model.t.v[2] * scaleT];
  }

  const layout = spec.layout ?? (spec.cascadeId ? CASCADE_ECG_MAP[cascadeId].defaultLayout : "rhythm_strip");

  if (layout === "12_lead") {
    return renderCascade12LeadSvg(model, {
      title: spec.title,
      speedMmPerSec: spec.speedMmPerSec ?? 25,
      gainMmPerMv: spec.gainMmPerMv ?? 10,
      rightAndPosterior: spec.rightAndPosterior,
      showPaperGrid: spec.showPaperGrid !== false,
    });
  }

  const leads: LeadName[] =
    spec.leads && spec.leads.length > 0
      ? spec.leads
      : [parseLeadFromLabel(spec.leadLabel)];

  return renderCascadeRhythmStripSvg(model, {
    title: spec.title,
    leads,
    leadLabel: leads.length === 1 ? spec.leadLabel || `Lead ${leads[0]}` : undefined,
    seconds: clamp(fin(spec.seconds, 5), 2, 10),
    speedMmPerSec: spec.speedMmPerSec ?? 25,
    gainMmPerMv: spec.gainMmPerMv ?? 10,
    showPaperGrid: spec.showPaperGrid !== false,
    revealQrsMarkers: spec.revealQrsMarkers,
  });
}

// ---------- 5. Kaplan-Meier Survival ----------

function renderKaplanMeier(spec: KaplanMeierSpec): string {
  const xMax = Math.max(1, fin(spec.xMax, 60));
  // A little room past the end, so a drop at the last visit can be seen
  const end = xMax * 1.03;
  const g = Panel.full({ title: spec.title, x: [0, end], y: [0, 103] });
  g.axes({ xLabel: spec.xLabel, yLabel: spec.yLabel || "Survival (%)", x: timeTicks(xMax, spec.xLabel), y: [0, 20, 40, 60, 80, 100] });
  if (spec.showMedianLine) g.out.push(rule(g.at.x, g.py(50), g.right, g.py(50), "#94a3b8", 1.3, "4 4"));
  const items = spec.groups.map((group, idx) => {
    const color = group.color || PALETTE[idx % PALETTE.length];
    const steps = group.steps.filter(([t]) => t >= 0 && t <= xMax).sort((a, b) => a[0] - b[0]);
    const at = (t: number) => steps.reduce((y, [when, value]) => (when <= t ? value : y), 100);
    const line: P[] = [[0, at(0)]];
    for (const [t, value] of steps) line.push([t, line[line.length - 1][1]], [t, value]);
    line.push([end, line[line.length - 1][1]]);
    g.curve(line, { color, dashed: group.dashed });
    for (const t of group.censoredAt ?? []) if (t >= 0 && t <= end) g.out.push(rule(g.px(t), g.py(at(t)) - 6, g.px(t), g.py(at(t)) + 6, color, 2));
    return { label: group.label, color, dashed: group.dashed };
  });
  g.legend(items);
  if (spec.statsNote) {
    const w = measureStr(spec.statsNote, 12.5, true) / 2;
    g.label(spec.statsNote, [[g.at.x + w + 10, g.bottom - 12], [g.right - w - 10, g.bottom - 12], [g.at.x + g.at.w / 2, g.bottom - 12]], { size: 12.5, color: "#334155", prefer: "above", gap: 4 });
  }
  return page(640, 420, g.out.join(""), spec.title);
}

// ---------- 6. Forest Plot ----------

function renderForestPlot(spec: ForestPlotSpec): string {
  const rows = spec.rows.slice(0, 12);
  const two = (v: number) => (Math.abs(v) >= 100 ? String(Math.round(v)) : v.toFixed(2)).replace("-", "−");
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
  const span = Math.abs(rawMax - rawMin);
  const minX = log ? Math.max(0.02, rawMin * 0.8) : rawMin - span * 0.12;
  const maxX = log ? Math.min(50, rawMax * 1.25) : rawMax + span * 0.12;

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
    parts.push(`<text x="${numX}" y="${cy + 4}" font-size="12" font-weight="${r.isSummary ? 700 : 500}" fill="#0f172a">${two(r.estimate)} (${two(r.low)}–${two(r.high)})</text>`);
  });

  parts.push(`<line x1="${plotL}" y1="${bottomY}" x2="${plotR}" y2="${bottomY}" stroke="#0f172a" stroke-width="1.4"/>`);
  // On a ratio scale, half and double are the same distance from 1
  const ratios = [0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 0.75, 1, 1.5, 2, 4, 5, 10, 20, 50].filter((t) => t >= minX * 0.999 && t <= maxX * 1.001);
  const ticks = log ? (ratios.length > 5 ? ratios.filter((t) => ![0.25, 0.75, 1.5, 4].includes(t)) : ratios) : niceTicks(minX, maxX, 4);
  for (const t of ticks) parts.push(rule(mx(t), bottomY, mx(t), bottomY + 5, INK, 1.4), text(mx(t), bottomY + 19, fmtTick(t), { fill: MUTED, anchor: "middle" }));
  if (spec.leftFavors) parts.push(`<text x="${plotL}" y="${bottomY + 42}" font-size="12" font-weight="600" fill="#475569">← ${escXml(spec.leftFavors)}</text>`);
  if (spec.rightFavors) parts.push(`<text x="${plotR}" y="${bottomY + 42}" text-anchor="end" font-size="12" font-weight="600" fill="#475569">${escXml(spec.rightFavors)} →</text>`);

  return page(w, h, parts.join(""), spec.title);
}

// ---------- 7. ROC Curve ----------

function renderRocCurve(spec: RocCurveSpec): string {
  const [w, h] = [540, 480];
  const g = Panel.full({ title: spec.title, w, h, x: [0, 1], y: [0, 1.02] });
  const fifths = [0, 0.2, 0.4, 0.6, 0.8, 1];
  g.axes({ xLabel: "1 − Specificity (False Positive Rate)", yLabel: "Sensitivity (True Positive Rate)", x: fifths, y: fifths, xFmt: (v) => v.toFixed(1), yFmt: (v) => v.toFixed(1) });
  g.curve([[0, 0], [1, 1]], { color: "#94a3b8", width: 1.6, dashed: true, quiet: true });
  const items = spec.curves.map((c, idx) => {
    const color = c.color || PALETTE[idx % PALETTE.length];
    const auc = clamp(fin(c.auc, 0.8), 0.51, 0.99);
    // y = x^k has an area of 1 / (1 + k); points are packed near zero, where it climbs fastest
    const line = c.points && c.points.length >= 2 ? c.points : sample((t) => t, 0, 1, 90).map(([t]): P => [t ** 4, t ** ((4 * (1 - auc)) / auc)]);
    g.curve(line, { color, dashed: c.dashed });
    return { label: `${c.label} (AUC ${c.auc.toFixed(2)})`, color, dashed: c.dashed };
  });
  const marks = (spec.markers ?? []).map((m) => ({ label: m.label, at: [g.px(clamp(m.x, 0, 1)), g.py(clamp(m.y, 0, 1))] as P }));
  for (const m of marks) g.keep({ x: m.at[0] - 5, y: m.at[1] - 5, w: 10, h: 10 }).out.push(dot(...m.at));
  for (const m of marks) g.label(m.label, [m.at]);
  // Below the diagonal is always empty
  g.keep({ x: g.at.x, y: g.at.y, w: g.at.w, h: g.at.h * 0.45 }).legend(items);
  return page(w, h, g.out.join(""), spec.title);
}

// ---------- 8. Cutoff Distribution (Sensitivity / Specificity Bell Curves) ----------

function renderCutoffDistribution(spec: CutoffDistributionSpec): string {
  const [w, h] = [640, 400];
  const groups = [
    { mean: fin(spec.healthyMean, 40), sd: Math.max(0.1, fin(spec.healthySd, 10)), label: spec.healthyLabel || "Without Disease", color: PALETTE[0] },
    { mean: fin(spec.diseaseMean, 70), sd: Math.max(0.1, fin(spec.diseaseSd, 10)), label: spec.diseaseLabel || "With Disease", color: PALETTE[1] },
  ];
  const density = (x: number, m: number, sd: number) => Math.exp(-0.5 * ((x - m) / sd) ** 2) / (sd * Math.sqrt(2 * Math.PI));
  const xr: [number, number] = [Math.min(...groups.map((d) => d.mean - 3.4 * d.sd)), Math.max(...groups.map((d) => d.mean + 3.4 * d.sd))];
  const top = Math.max(...groups.map((d) => density(d.mean, d.mean, d.sd)));
  const y = spec.title ? 76 : 48;
  const g = new Panel({ x: 34, y, w: w - 68, h: h - y - 64 }, xr, [0, top * 1.16]);
  for (const d of groups) {
    const line = sample((x) => density(x, d.mean, d.sd), ...xr, 140);
    g.out.push(`<path d="${pathOf([[g.px(xr[0]), g.bottom], ...line.map(([a, b]): P => [g.px(a), g.py(b)]), [g.px(xr[1]), g.bottom]])} Z" fill="${d.color}" fill-opacity="0.13"/>`);
    g.curve(line, { color: d.color });
  }
  g.out.push(rule(g.at.x, g.bottom, g.right, g.bottom, AXIS, 1.6));
  for (const t of niceTicks(...xr, 7)) g.out.push(rule(g.px(t), g.bottom, g.px(t), g.bottom + 5, AXIS, 1.4), text(g.px(t), g.bottom + 20, fmtTick(t), { fill: MUTED, anchor: "middle" }));
  g.out.push(text(g.at.x + g.at.w / 2, g.bottom + 48, spec.xLabel, { size: 13.5, weight: 600, anchor: "middle" }));
  for (const c of spec.cutoffs) {
    const x = g.px(clamp(c.value, ...xr));
    g.out.push(rule(x, g.at.y - 12, x, g.bottom, INK, 2, "6 4"), pill(x, g.at.y - 18, c.label, { size: 13 }).svg);
    g.keep({ x: x - 3, y: g.at.y, w: 6, h: g.at.h });
  }
  for (const d of groups) {
    const half = measureStr(d.label, 13, true) / 2;
    const peak = g.py(density(d.mean, d.mean, d.sd));
    // Over its own peak, or slid outwards when a cutoff runs through there
    const out = d.mean <= (groups[0].mean + groups[1].mean) / 2 ? -1 : 1;
    g.label(d.label, [0, 0.35, 0.7, 1].map((k): P => [clamp(g.px(d.mean) + out * k * (half + 10), g.at.x + half + 2, g.right - half - 2), peak]), { color: d.color, prefer: "above", gap: 6 });
  }
  return page(w, h, g.out.join(""), spec.title);
}

// ---------- 9. Grouped Bar Chart with ±SEM ----------

function renderBarChart(spec: BarChartSpec): string {
  const [w, h] = [640, 420];
  const names = Array.from(new Set(spec.groups.flatMap((g) => g.values.map((v) => v.series))));
  const highest = Math.max(...spec.groups.flatMap((g) => g.values.map((v) => v.value + (v.sem ?? 0))), 0);
  const yMin = fin(spec.yRange?.[0], 0);
  // The scale ends on a tick just above the tallest bar
  const wanted = Math.max(yMin + 1e-6, fin(spec.yRange?.[1], (highest || 1) * 1.05));
  const ticks = niceTicks(yMin, wanted);
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : wanted - yMin;
  const yMax = spec.yRange?.[1] != null ? wanted : Math.ceil(wanted / step - 1e-6) * step;
  const top = (spec.title ? 54 : 20) + (names.length > 1 ? 26 : 4);
  const g = new Panel({ x: 74, y: top, w: w - 102, h: h - top - (spec.sigNote ? 62 : 44) }, [0, Math.max(1, spec.groups.length)], [yMin, yMax]);
  g.axes({ yLabel: spec.yLabel, y: niceTicks(yMin, yMax) });
  const slot = g.at.w / Math.max(1, spec.groups.length);
  spec.groups.forEach((group, i) => {
    const bar = Math.min(48, (slot * 0.72) / Math.max(1, group.values.length));
    const left = g.at.x + slot * (i + 0.5) - (group.values.length * (bar + 4) - 4) / 2;
    group.values.forEach((v, k) => {
      const color = PALETTE[Math.max(0, names.indexOf(v.series)) % PALETTE.length];
      const x = left + k * (bar + 4);
      const y = g.py(clamp(v.value, yMin, yMax));
      g.out.push(`<path d="${pathOf([[x, g.bottom], [x, y], [x + bar, y], [x + bar, g.bottom]])} Z" fill="${color}"/>`);
      if (!v.sem || v.sem <= 0) return;
      const [hi, lo, c] = [g.py(Math.min(yMax, v.value + v.sem)), g.py(Math.max(yMin, v.value - v.sem)), x + bar / 2];
      g.out.push(rule(c, hi, c, lo, INK, 1.6), rule(c - 6, hi, c + 6, hi, INK, 1.6), rule(c - 6, lo, c + 6, lo, INK, 1.6));
    });
    const size = Math.min(13, (13 * (slot - 6)) / measureStr(group.category, 13, true));
    g.out.push(text(g.at.x + slot * (i + 0.5), g.bottom + 20, group.category, { size, weight: 600, anchor: "middle" }));
  });
  g.out.push(rule(g.at.x, g.bottom, g.right, g.bottom, AXIS, 1.6));
  if (names.length > 1) {
    let x = g.at.x;
    names.forEach((name, i) => {
      g.out.push(`<rect x="${x}" y="${top - 23}" width="13" height="13" rx="2.5" fill="${PALETTE[i % PALETTE.length]}"/>`, text(x + 19, top - 12, name, { size: 12.5, weight: 600 }));
      x += 40 + measureStr(name, 12.5, true);
    });
  }
  if (spec.sigNote) g.out.push(text(g.right, h - 14, spec.sigNote, { fill: MUTED, anchor: "end" }));
  return page(w, h, g.out.join(""), spec.title);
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

  return page(w, h, parts.join(""), spec.title);
}

// ---------- 11. Davenport Acid-Base Diagram ----------

function renderAcidBase(spec: AcidBaseSpec): string {
  const g = Panel.full({ title: spec.title, right: 34, x: [7, 7.8], y: [0, 50] });
  g.axes({ xLabel: "Arterial pH", yLabel: "Plasma [HCO₃⁻] (mEq/L)", x: [7, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8], y: [0, 10, 20, 30, 40, 50], xFmt: (v) => v.toFixed(1) });
  // Lines of equal PCO2 from Henderson–Hasselbalch: [HCO3-] = 0.03 × PCO2 × 10^(pH − 6.1)
  for (const pco2 of [20, 40, 60, 80]) {
    const line = g.curve(sample((v) => 0.03 * pco2 * 10 ** (v - 6.1), 7, 7.8, 60), { color: pco2 === 40 ? "#475569" : "#94a3b8", width: pco2 === 40 ? 2.2 : 1.6, dashed: pco2 !== 40, quiet: true });
    const [x, y] = line[line.length - 1];
    const box = { x: x - 66, y: Math.max(g.at.y + 4, y - 4), w: 58, h: 15 };
    g.keep(box).out.push(text(x - 8, box.y + 12, `Pco₂ ${pco2}`, { size: 11.5, weight: 600, fill: MUTED, anchor: "end", halo: true }));
  }
  g.curve([[7.15, 30], [7.65, 18]], { color: "#64748b", width: 1.6, dashed: true });
  g.out.push(`<ellipse cx="${g.px(7.4).toFixed(1)}" cy="${g.py(24).toFixed(1)}" rx="16" ry="12" fill="#1e7e4f" fill-opacity="0.18" stroke="#1e7e4f" stroke-width="1.6"/>`);
  g.keep({ x: g.px(7.4) - 16, y: g.py(24) - 12, w: 32, h: 24 });
  const marks = spec.points.map((p) => ({ label: p.label, at: [g.px(clamp(p.ph, 7, 7.8)), g.py(clamp(p.hco3, 0, 50))] as P }));
  for (const m of marks) g.keep({ x: m.at[0] - 6, y: m.at[1] - 6, w: 12, h: 12 }).out.push(dot(...m.at, PALETTE[1], 5.5));
  for (const m of marks) g.label(m.label, [m.at], { size: 14 });
  return page(640, 420, g.out.join(""), spec.title);
}

// ---------- 12. Wiggers Cardiac Cycle Diagram ----------

/** One heartbeat of 0.8 s. The mitral valve shuts at 0.14 s, the aortic opens at 0.21 and shuts at 0.42, the mitral opens at 0.50. */
const CYCLE: Record<"lv" | "aorta" | "la" | "volume", (t: number) => number> = {
  lv: through([[0, 6.5], [0.05, 8], [0.09, 11.5], [0.13, 9.5], [0.15, 17], [0.18, 48], [0.21, 80], [0.245, 107], [0.3, 121], [0.35, 116], [0.395, 105], [0.42, 95], [0.445, 58], [0.47, 25], [0.5, 9], [0.54, 4], [0.62, 4.5], [0.8, 6.5]]),
  aorta: through([[0, 87], [0.1, 83], [0.21, 79], [0.25, 103], [0.303, 117.5], [0.35, 113.5], [0.395, 104], [0.425, 94], [0.445, 98.5], [0.475, 100], [0.56, 96.5], [0.8, 87]]),
  la: through([[0, 7], [0.05, 9], [0.088, 13], [0.125, 9], [0.142, 9.5], [0.163, 12], [0.21, 5], [0.3, 7], [0.42, 10.5], [0.495, 14], [0.55, 6], [0.63, 5.5], [0.8, 7]]),
  volume: through([[0, 110], [0.06, 111], [0.11, 118], [0.14, 120], [0.21, 120], [0.25, 102], [0.3, 76], [0.36, 57], [0.42, 50], [0.5, 50], [0.54, 66], [0.59, 88], [0.66, 102], [0.8, 110]]),
};
function ecgMv(t: number): number {
  const wave = (at: number, sd: number, amp: number) => amp * Math.exp(-0.5 * ((t - at) / sd) ** 2);
  return wave(0.045, 0.014, 0.16) + wave(0.113, 0.0045, -0.12) + wave(0.126, 0.0062, 1.15) + wave(0.14, 0.005, -0.3) + wave(0.335, 0.026, 0.3);
}

function renderWiggers(spec: WiggersSpec): string {
  const [w, h] = [680, 558];
  const top = spec.title ? 54 : 18;
  const marks = [...(spec.markers ?? [])].sort((a, b) => a.timeSec - b.timeSec);
  const box = { x: 74, w: w - 100 };
  const pressure = new Panel({ ...box, y: top + (marks.length ? 58 : 30), h: 190 }, [0, 0.8], [0, 130]);
  const volume = new Panel({ ...box, y: pressure.bottom + 14, h: 102 }, [0, 0.8], [40, 130]);
  const ecg = new Panel({ ...box, y: volume.bottom + 14, h: h - volume.bottom - 44 }, [0, 0.8], [-1.35, 1.35]);
  pressure.axes({ y: [0, 40, 80, 120], yLabel: "Pressure (mm Hg)", frame: true, size: 11.5 });
  volume.axes({ y: [50, 120], yLabel: "LV volume (mL)", frame: true, size: 11.5 });
  ecg.axes({ yLabel: "ECG, sounds", frame: true, size: 11.5 });
  const lines = [
    { label: "Left ventricle", color: PALETTE[0], key: "lv" as const, dashed: false },
    { label: "Aorta", color: PALETTE[1], key: "aorta" as const, dashed: true },
    { label: "Left atrium", color: PALETTE[2], key: "la" as const, dashed: false },
  ];
  for (const l of [lines[1], lines[2], lines[0]]) pressure.curve(sample(CYCLE[l.key], 0, 0.8, 260), { color: l.color, dashed: l.dashed, width: l.key === "la" ? 2.1 : 2.6 });
  volume.curve(sample(CYCLE.volume, 0, 0.8, 200), { color: PALETTE[3] });
  ecg.curve(sample((t) => 0.15 + ecgMv(t), 0, 0.8, 420), { color: INK, width: 1.8 });
  // Heart sounds under the trace
  const sound = (at: number, amp: number) => ecg.curve(sample((t) => -0.95 + amp * Math.exp(-0.5 * ((t - at) / 0.009) ** 2) * Math.sin((t - at) * 620), at - 0.035, at + 0.035, 80), { color: "#64748b", width: 1.5 });
  ecg.out.push(rule(ecg.at.x, ecg.py(-0.95), ecg.right, ecg.py(-0.95), "#cbd5e1", 1.2));
  sound(0.148, 0.32);
  sound(0.428, 0.26);
  const labels = [text(ecg.px(0.148), h - 12, "S1", { size: 12.5, weight: 700, anchor: "middle" }), text(ecg.px(0.428), h - 12, "S2", { size: 12.5, weight: 700, anchor: "middle" })];

  // Marker tabs keep clear of each other; each stays joined to its line
  const tabs = marks.map((m) => ({ x: pressure.px(clamp(m.timeSec, 0, 0.8)), at: 0, w: measureStr(m.label, 12, true) + 20, label: m.label }));
  tabs.forEach((t, i) => (t.at = Math.max(t.x, i ? tabs[i - 1].at + (tabs[i - 1].w + t.w) / 2 + 3 : box.x)));
  for (let i = tabs.length - 1; i >= 0; i--) tabs[i].at = Math.min(tabs[i].at, (i + 1 < tabs.length ? tabs[i + 1].at - (tabs[i + 1].w + tabs[i].w) / 2 - 3 : w - 12 - tabs[i].w / 2));
  const tabY = pressure.at.y - 20;
  const tabSvg = tabs.map((t) => `<path d="${pathOf([[t.at, tabY + 8], [t.x, pressure.at.y - 3], [t.x, ecg.bottom]])}" fill="none" stroke="${INK}" stroke-width="1.5" stroke-dasharray="5 4"/>` + pill(t.at, tabY, t.label).svg).join("");
  const body = [keyRow(box.x, top + 10, lines), ...pressure.out, ...volume.out, ...ecg.out, ...labels, tabSvg].join("");
  return page(w, h, body, spec.title);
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
      return page(640, 360, "", spec.title);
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
  const title = typeof o.title === "string" && o.title.trim() ? o.title.trim().slice(0, kind==="metabolic_cycle"?360:90) : undefined;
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
      const cascadeId =
        typeof o.cascadeId === "string" && o.cascadeId in CASCADE_ECG_MAP
          ? (o.cascadeId as CascadeEcgId)
          : undefined;
      const layout = o.layout === "12_lead" || o.layout === "rhythm_strip" ? o.layout : undefined;
      const leads = Array.isArray(o.leads)
        ? (o.leads as unknown[]).filter((l): l is LeadName => typeof l === "string" && l in LEADS).slice(0, 4)
        : undefined;
      const speedMmPerSec = o.speedMmPerSec === 50 ? 50 : o.speedMmPerSec === 25 ? 25 : undefined;
      const gainMmPerMv = o.gainMmPerMv === 5 || o.gainMmPerMv === 10 || o.gainMmPerMv === 20 ? o.gainMmPerMv : undefined;
      return {
        kind,
        title,
        caption,
        preset,
        ...(cascadeId ? { cascadeId } : {}),
        ...(layout ? { layout } : {}),
        ...(leads && leads.length ? { leads } : {}),
        ...(typeof o.leadLabel === "string" ? { leadLabel: o.leadLabel.slice(0, 20) } : !layout || layout === "rhythm_strip" ? { leadLabel: "Lead II" } : {}),
        heartRate: o.heartRate != null ? fin(o.heartRate, 75) : undefined,
        prMs: o.prMs != null ? fin(o.prMs, 160) : undefined,
        qrsMs: o.qrsMs != null ? fin(o.qrsMs, 85) : undefined,
        stShiftMm: o.stShiftMm != null ? fin(o.stShiftMm, 0) : undefined,
        tHeightMm: o.tHeightMm != null ? fin(o.tHeightMm, 3) : undefined,
        seconds: o.seconds != null ? fin(o.seconds, 5) : 5,
        showPaperGrid: o.showPaperGrid !== false,
        ...(speedMmPerSec ? { speedMmPerSec } : {}),
        ...(gainMmPerMv ? { gainMmPerMv } : {}),
        ...(o.rightAndPosterior === true ? { rightAndPosterior: true } : {}),
        ...(o.revealQrsMarkers === true ? { revealQrsMarkers: true } : {}),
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
