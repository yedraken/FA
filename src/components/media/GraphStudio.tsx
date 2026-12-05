"use client";

import { useEffect, useState } from "react";
import { MedicalGraph } from "@/components/simulator/MedicalGraph";
import { btn, input, inputBase } from "@/components/ui/buttons";
import { normalizeGraphSpec, renderGraphSvg, svgToDataUrl, svgToPngDataUrl } from "@/lib/media/graphEngine";
import { GRAPH_PRESETS } from "@/lib/media/graphPresets";
import type {
  ActionPotentialOverlayId,
  ActionPotentialSpec,
  AutonomicDrugPresetId,
  AutonomicTracingSpec,
  EcgPresetId,
  EcgSpec,
  FlowVolumePresetId,
  FlowVolumeSpec,
  GraphSpec,
  JvpPatternId,
  JvpWaveformSpec,
  LungComplianceSpec,
  NephronTfpSpec,
  PedigreePresetId,
  PedigreeSpec,
  PkCurveSpec,
  PkPatternId,
  PvLoopSpec,
  PvPresetId,
  SpirogramPatternId,
  SpirogramSpec,
} from "@/lib/media/graphTypes";
import { newMediaId, normalizeTags, saveMedia } from "@/lib/media/reservoir";
import { ORGAN_SYSTEMS, type MediaItem, type OrganSystem } from "@/lib/types";

const ECG_PRESETS: { id: EcgPresetId; label: string }[] = [
  { id: "normal_sinus", label: "Normal Sinus" },
  { id: "afib", label: "Atrial Fibrillation" },
  { id: "aflutter", label: "Atrial Flutter" },
  { id: "svt", label: "SVT" },
  { id: "vtach", label: "Ventricular Tachycardia" },
  { id: "torsades", label: "Torsades de Pointes" },
  { id: "av_block_1", label: "1° AV Block" },
  { id: "av_block_2_mobitz1", label: "2° AV Block (Mobitz I)" },
  { id: "av_block_2_mobitz2", label: "2° AV Block (Mobitz II)" },
  { id: "av_block_3", label: "3° Complete Heart Block" },
  { id: "stemi", label: "STEMI (ST Elevation)" },
  { id: "hyperkalemia", label: "Hyperkalemia (Peaked T)" },
  { id: "wpw", label: "WPW (Delta Wave)" },
  { id: "long_qt", label: "Long QT" },
];

const PV_OPTIONS: { id: PvPresetId; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "increased_preload", label: "Increased Preload" },
  { id: "increased_afterload", label: "Increased Afterload" },
  { id: "increased_contractility", label: "Increased Contractility" },
  { id: "decreased_contractility", label: "Systolic HF (↓ Contractility)" },
  { id: "aortic_stenosis", label: "Aortic Stenosis" },
  { id: "aortic_regurgitation", label: "Aortic Regurgitation" },
  { id: "mitral_regurgitation", label: "Mitral Regurgitation" },
  { id: "mitral_stenosis", label: "Mitral Stenosis" },
];

const FV_OPTIONS: { id: FlowVolumePresetId; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "obstructive", label: "Obstructive (COPD / Asthma)" },
  { id: "restrictive", label: "Restrictive (Fibrosis)" },
  { id: "fixed_upper_airway", label: "Fixed Upper Airway" },
  { id: "variable_extrathoracic", label: "Variable Extrathoracic" },
  { id: "variable_intrathoracic", label: "Variable Intrathoracic" },
];

const PEDIGREE_OPTIONS: { id: PedigreePresetId; label: string }[] = [
  { id: "x_linked_recessive", label: "X-Linked Recessive" },
  { id: "x_linked_dominant", label: "X-Linked Dominant" },
  { id: "autosomal_dominant", label: "Autosomal Dominant" },
  { id: "autosomal_recessive", label: "Autosomal Recessive (Consanguineous)" },
  { id: "mitochondrial", label: "Mitochondrial" },
];

export function GraphStudio({
  initialMedia,
  onSaved,
  onAttach,
}: {
  initialMedia?: MediaItem | null;
  onSaved?: (item: MediaItem) => void;
  onAttach?: (spec: GraphSpec, meta: { title: string; caption: string; mediaItem?: MediaItem }) => void;
}) {
  const firstPreset = GRAPH_PRESETS[0];
  const [presetId, setPresetId] = useState(firstPreset.id);
  const [spec, setSpec] = useState<GraphSpec>(() => initialMedia?.graphSpec ?? firstPreset.spec);
  const [title, setTitle] = useState(() => initialMedia?.title ?? firstPreset.label);
  const [caption, setCaption] = useState(() => initialMedia?.caption ?? firstPreset.caption);
  const [system, setSystem] = useState<OrganSystem>(() => initialMedia?.system ?? firstPreset.system);
  const [tagsText, setTagsText] = useState(() => (initialMedia?.tags ?? firstPreset.tags).join(", "));
  const [jsonText, setJsonText] = useState(() => JSON.stringify(initialMedia?.graphSpec ?? firstPreset.spec, null, 2));
  const [jsonErr, setJsonErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialMedia?.graphSpec) {
      setSpec(initialMedia.graphSpec);
      setTitle(initialMedia.title);
      setCaption(initialMedia.caption ?? "");
      setSystem(initialMedia.system);
      setTagsText(initialMedia.tags.join(", "));
      setJsonText(JSON.stringify(initialMedia.graphSpec, null, 2));
    }
  }, [initialMedia]);

  const applySpec = (next: GraphSpec) => {
    setSpec(next);
    setJsonText(JSON.stringify(next, null, 2));
    setJsonErr(null);
  };

  const selectPreset = (id: string) => {
    const p = GRAPH_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    applySpec(p.spec);
    setTitle(p.label);
    setCaption(p.caption);
    setSystem(p.system);
    setTagsText(p.tags.join(", "));
    setMsg(null);
  };

  const applyJson = (raw: string) => {
    setJsonText(raw);
    try {
      const parsed = JSON.parse(raw);
      const norm = normalizeGraphSpec(parsed);
      if (!norm) {
        setJsonErr("Invalid or incomplete graph spec for its kind.");
        return;
      }
      setSpec(norm);
      setJsonErr(null);
    } catch (e) {
      setJsonErr((e as Error).message);
    }
  };

  const buildMediaRecord = (): MediaItem => {
    const svg = renderGraphSvg(spec);
    return {
      id: initialMedia?.id ?? newMediaId(),
      title: title.trim() || "Medical graph",
      caption: caption.trim() || "Quantitative exhibit",
      description: `${title.trim() || spec.kind} — vector medical graph (${spec.kind})`,
      kind: spec.kind === "ecg" ? "ecg" : "graph",
      system,
      tags: normalizeTags(tagsText),
      origin: "generated_graph",
      dataUrl: svgToDataUrl(svg),
      width: 640,
      height: 420,
      graphSpec: { ...spec, caption: caption.trim() || spec.caption },
      createdAt: initialMedia?.createdAt ?? Date.now(),
    };
  };

  const handleSave = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const saved = await saveMedia(buildMediaRecord());
      setMsg("Saved to Reservoir.");
      onSaved?.(saved);
    } finally {
      setBusy(false);
    }
  };

  const handleAttach = async () => {
    setBusy(true);
    try {
      const saved = await saveMedia(buildMediaRecord());
      onSaved?.(saved);
      onAttach?.(saved.graphSpec!, { title: saved.title, caption: saved.caption ?? "", mediaItem: saved });
    } finally {
      setBusy(false);
    }
  };

  const downloadSvg = () => {
    const svg = renderGraphSvg(spec);
    const blob = new Blob([svg], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || spec.kind).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const downloadPng = async () => {
    const svg = renderGraphSvg(spec);
    const png = await svgToPngDataUrl(svg, 1100);
    const a = document.createElement("a");
    a.href = png.dataUrl;
    a.download = `${(title || spec.kind).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    a.click();
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
      {/* Left: Live Exhibit Preview */}
      <div className="space-y-3">
        <div className="rounded-xl border border-app-border bg-white p-3 shadow-sm">
          <MedicalGraph spec={spec} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-app-muted">
          <span>Pure vector SVG · Zero API cost · Sharp at any zoom</span>
          <div className="flex gap-2">
            <button type="button" className={btn.ghost} onClick={downloadSvg}>
              Download SVG
            </button>
            <button type="button" className={btn.ghost} onClick={() => void downloadPng()}>
              Download PNG
            </button>
          </div>
        </div>
      </div>

      {/* Right: Controls */}
      <div className="space-y-4">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">USMLE Template / Preset</span>
          <select className={input} value={presetId} onChange={(e) => selectPreset(e.target.value)}>
            {Array.from(new Set(GRAPH_PRESETS.map((p) => p.category))).map((cat) => (
              <optgroup key={cat} label={cat}>
                {GRAPH_PRESETS.filter((p) => p.category === cat).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        {/* Contextual Controls by Kind */}
        {spec.kind === "ecg" && (
          <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                <span className="mb-1 block text-xs font-medium text-app-muted">Rhythm / Pattern</span>
                <select
                  className={input}
                  value={(spec as EcgSpec).preset}
                  onChange={(e) => applySpec({ ...(spec as EcgSpec), preset: e.target.value as EcgPresetId })}
                >
                  {ECG_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-app-muted">Lead Label</span>
                <input
                  className={input}
                  value={(spec as EcgSpec).leadLabel ?? "Lead II"}
                  onChange={(e) => applySpec({ ...(spec as EcgSpec), leadLabel: e.target.value })}
                />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs">
                <span className="flex justify-between font-medium">
                  Rate (bpm) <span>{(spec as EcgSpec).heartRate ?? "Auto"}</span>
                </span>
                <input
                  type="range"
                  min={30}
                  max={220}
                  value={(spec as EcgSpec).heartRate ?? 75}
                  onChange={(e) => applySpec({ ...(spec as EcgSpec), heartRate: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
              <label className="text-xs">
                <span className="flex justify-between font-medium">
                  ST Shift (mm) <span>{(spec as EcgSpec).stShiftMm ?? 0}</span>
                </span>
                <input
                  type="range"
                  min={-4}
                  max={6}
                  step={0.5}
                  value={(spec as EcgSpec).stShiftMm ?? 0}
                  onChange={(e) => applySpec({ ...(spec as EcgSpec), stShiftMm: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
              <label className="text-xs">
                <span className="flex justify-between font-medium">
                  QRS Width (ms) <span>{(spec as EcgSpec).qrsMs ?? 85}</span>
                </span>
                <input
                  type="range"
                  min={70}
                  max={200}
                  step={5}
                  value={(spec as EcgSpec).qrsMs ?? 85}
                  onChange={(e) => applySpec({ ...(spec as EcgSpec), qrsMs: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
              <label className="text-xs">
                <span className="flex justify-between font-medium">
                  T-Wave Height (mm) <span>{(spec as EcgSpec).tHeightMm ?? 3}</span>
                </span>
                <input
                  type="range"
                  min={-5}
                  max={11}
                  step={0.5}
                  value={(spec as EcgSpec).tHeightMm ?? 3}
                  onChange={(e) => applySpec({ ...(spec as EcgSpec), tHeightMm: Number(e.target.value) })}
                  className="w-full"
                />
              </label>
            </div>
          </div>
        )}

        {spec.kind === "pv_loop" && (
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">Primary Loop State</span>
              <select
                className={input}
                value={(spec as PvLoopSpec).loops[(spec as PvLoopSpec).loops.length - 1]?.preset ?? "normal"}
                onChange={(e) => {
                  const s = spec as PvLoopSpec;
                  const lastIdx = s.loops.length - 1;
                  const loops = s.loops.map((l, i) => (i === lastIdx ? { ...l, preset: e.target.value as PvPresetId } : l));
                  applySpec({ ...s, loops });
                }}
              >
                {PV_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!!(spec as PvLoopSpec).showEspvr}
                  onChange={(e) => applySpec({ ...(spec as PvLoopSpec), showEspvr: e.target.checked })}
                />
                Show ESPVR
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!!(spec as PvLoopSpec).showEdpvr}
                  onChange={(e) => applySpec({ ...(spec as PvLoopSpec), showEdpvr: e.target.checked })}
                />
                Show EDPVR
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!!(spec as PvLoopSpec).labelValveEvents}
                  onChange={(e) => applySpec({ ...(spec as PvLoopSpec), labelValveEvents: e.target.checked })}
                />
                Label A–D valve events
              </label>
            </div>
          </div>
        )}

        {spec.kind === "flow_volume" && (
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">Spirometry Pattern</span>
              <select
                className={input}
                value={(spec as FlowVolumeSpec).pattern}
                onChange={(e) => applySpec({ ...(spec as FlowVolumeSpec), pattern: e.target.value as FlowVolumePresetId })}
              >
                {FV_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={(spec as FlowVolumeSpec).showNormalRef !== false}
                onChange={(e) => applySpec({ ...(spec as FlowVolumeSpec), showNormalRef: e.target.checked })}
              />
              Overlay dashed normal reference loop
            </label>
          </div>
        )}

        {spec.kind === "pedigree" && (
          <div className="rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">Inheritance Pattern</span>
              <select
                className={input}
                value={(spec as PedigreeSpec).preset ?? "x_linked_recessive"}
                onChange={(e) => applySpec({ ...(spec as PedigreeSpec), preset: e.target.value as PedigreePresetId })}
              >
                {PEDIGREE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {spec.kind === "action_potential" && (
          <div className="space-y-2.5 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                <span className="mb-1 block text-xs font-medium text-app-muted">Cell Type</span>
                <select
                  className={input}
                  value={(spec as ActionPotentialSpec).cellType}
                  onChange={(e) => applySpec({ ...(spec as ActionPotentialSpec), cellType: e.target.value as "ventricular" | "pacemaker" })}
                >
                  <option value="ventricular">Ventricular Myocyte (Phases 0–4)</option>
                  <option value="pacemaker">SA/AV Node Pacemaker</option>
                </select>
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-app-muted">Drug / Electrolyte Overlay</span>
                <select
                  className={input}
                  value={(spec as ActionPotentialSpec).overlay ?? "none"}
                  onChange={(e) => applySpec({ ...(spec as ActionPotentialSpec), overlay: e.target.value as ActionPotentialOverlayId })}
                >
                  <option value="none">Baseline only</option>
                  <option value="class_ia">Class IA (Quinidine / Procainamide)</option>
                  <option value="class_ib">Class IB (Lidocaine)</option>
                  <option value="class_ic">Class IC (Flecainide)</option>
                  <option value="class_ii">Class II (β-Blocker — Pacemaker)</option>
                  <option value="class_iii">Class III (Amiodarone / Sotalol)</option>
                  <option value="class_iv">Class IV (Verapamil — Pacemaker)</option>
                  <option value="hyperkalemia">Hyperkalemia</option>
                  <option value="hypocalcemia">Hypocalcemia</option>
                </select>
              </label>
            </div>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={(spec as ActionPotentialSpec).labelPhases !== false}
                onChange={(e) => applySpec({ ...(spec as ActionPotentialSpec), labelPhases: e.target.checked })}
              />
              Label action potential phases
            </label>
          </div>
        )}

        {spec.kind === "nephron_tfp" && (
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={!!(spec as NephronTfpSpec).blinded}
                onChange={(e) => applySpec({ ...(spec as NephronTfpSpec), blinded: e.target.checked })}
              />
              Blinded curve labels (Curve A, B, C… for exam questions)
            </label>
          </div>
        )}

        {spec.kind === "autonomic_tracing" && (
          <div className="space-y-2.5 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                <span className="mb-1 block text-xs font-medium text-app-muted">Autonomic Drug Profile</span>
                <select
                  className={input}
                  value={(spec as AutonomicTracingSpec).drug}
                  onChange={(e) => applySpec({ ...(spec as AutonomicTracingSpec), drug: e.target.value as AutonomicDrugPresetId })}
                >
                  <option value="norepinephrine">Norepinephrine (↑SBP, ↑DBP, ↓HR)</option>
                  <option value="epinephrine">Epinephrine (↑SBP, ↓DBP, ↑HR)</option>
                  <option value="epinephrine_alpha_block">Epinephrine + α-Blocker (Reversal)</option>
                  <option value="isoproterenol">Isoproterenol (↓DBP, ↑↑HR)</option>
                  <option value="phenylephrine">Phenylephrine (Pure α₁, ↓↓HR)</option>
                  <option value="acetylcholine">Acetylcholine (↓BP, reflex ↑HR)</option>
                </select>
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-app-muted">Blinded Drug Label</span>
                <input
                  className={input}
                  value={(spec as AutonomicTracingSpec).drugLabel ?? "Drug X"}
                  onChange={(e) => applySpec({ ...(spec as AutonomicTracingSpec), drugLabel: e.target.value })}
                />
              </label>
            </div>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={(spec as AutonomicTracingSpec).showHr !== false}
                onChange={(e) => applySpec({ ...(spec as AutonomicTracingSpec), showHr: e.target.checked })}
              />
              Include Heart Rate panel below BP tracing
            </label>
          </div>
        )}

        {spec.kind === "lung_compliance" && (
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={!!(spec as LungComplianceSpec).showHysteresis}
                onChange={(e) => applySpec({ ...(spec as LungComplianceSpec), showHysteresis: e.target.checked })}
              />
              Show inspiration/expiration hysteresis loop on normal curve
            </label>
          </div>
        )}

        {spec.kind === "spirogram" && (
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">Ventilatory Pattern</span>
              <select
                className={input}
                value={(spec as SpirogramSpec).pattern}
                onChange={(e) => applySpec({ ...(spec as SpirogramSpec), pattern: e.target.value as SpirogramPatternId })}
              >
                <option value="normal">Normal Lung Volumes</option>
                <option value="obstructive">Obstructive (↑ RV/FRC/TLC, ↓ FEV₁/FVC)</option>
                <option value="restrictive">Restrictive (↓ All Volumes, ↑ FEV₁/FVC)</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={(spec as SpirogramSpec).showVolumeBrackets !== false}
                  onChange={(e) => applySpec({ ...(spec as SpirogramSpec), showVolumeBrackets: e.target.checked })}
                />
                Show IRV/TV/ERV/RV/VC brackets
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={(spec as SpirogramSpec).showForcedCurve !== false}
                  onChange={(e) => applySpec({ ...(spec as SpirogramSpec), showForcedCurve: e.target.checked })}
                />
                Annotate FEV₁/FVC
              </label>
            </div>
          </div>
        )}

        {spec.kind === "jvp_waveform" && (
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">JVP Pathology Pattern</span>
              <select
                className={input}
                value={(spec as JvpWaveformSpec).pattern}
                onChange={(e) => applySpec({ ...(spec as JvpWaveformSpec), pattern: e.target.value as JvpPatternId })}
              >
                <option value="normal">Normal (a, c, x, v, y)</option>
                <option value="tricuspid_regurg">Tricuspid Regurgitation (Giant c–v wave)</option>
                <option value="cannon_a">Cannon a Waves (3° AV Block / VT)</option>
                <option value="constrictive_pericarditis">Constrictive Pericarditis (Steep y descent)</option>
                <option value="cardiac_tamponade">Cardiac Tamponade (Blunted y descent)</option>
                <option value="afib">Atrial Fibrillation (Absent a wave)</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={(spec as JvpWaveformSpec).labelWaves !== false}
                  onChange={(e) => applySpec({ ...(spec as JvpWaveformSpec), labelWaves: e.target.checked })}
                />
                Label a/c/x/v/y waves
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!!(spec as JvpWaveformSpec).showNormalRef}
                  onChange={(e) => applySpec({ ...(spec as JvpWaveformSpec), showNormalRef: e.target.checked })}
                />
                Overlay normal reference
              </label>
            </div>
          </div>
        )}

        {spec.kind === "pk_curve" && (
          <div className="space-y-2 rounded-xl border border-app-border bg-app-bg/50 p-3 text-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-muted">Pharmacokinetics Curve</span>
              <select
                className={input}
                value={(spec as PkCurveSpec).pattern}
                onChange={(e) => applySpec({ ...(spec as PkCurveSpec), pattern: e.target.value as PkPatternId })}
              >
                <option value="loading_vs_maintenance">Loading Dose vs Constant Infusion (Css)</option>
                <option value="first_vs_zero_order">First-Order vs Zero-Order Elimination</option>
                <option value="iv_vs_oral">IV Bolus vs Oral (Bioavailability / Tmax)</option>
                <option value="therapeutic_window">Repeated Dosing in Therapeutic Window</option>
              </select>
            </label>
          </div>
        )}

        {/* Metadata for Reservoir */}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1 block font-medium">Reservoir title</span>
            <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">Organ system</span>
            <select className={input} value={system} onChange={(e) => setSystem(e.target.value as OrganSystem)}>
              {ORGAN_SYSTEMS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block text-sm">
          <span className="mb-1 block font-medium">Blinded exhibit caption (shown in exam)</span>
          <input
            className={input}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="e.g. Left ventricular pressure–volume loop (no diagnosis spoiler)"
          />
        </label>

        <label className="block text-sm">
          <span className="mb-1 block font-medium">Matching tags (comma-separated)</span>
          <input className={input} value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="afterload, pv loop, heart failure" />
        </label>

        <details className="rounded-lg border border-app-border px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium text-app-muted">Customise Graph JSON (axes, points, labels)</summary>
          <textarea
            className={`${inputBase} mt-2 h-44 w-full font-mono text-xs`}
            value={jsonText}
            onChange={(e) => applyJson(e.target.value)}
            spellCheck={false}
          />
          {jsonErr && <p className="mt-1 text-xs text-app-bad">{jsonErr}</p>}
        </details>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {onAttach && (
            <button type="button" className={btn.primary} disabled={busy || !!jsonErr} onClick={() => void handleAttach()}>
              Save & attach to question
            </button>
          )}
          <button type="button" className={onAttach ? btn.secondary : btn.primary} disabled={busy || !!jsonErr} onClick={() => void handleSave()}>
            {initialMedia?.id ? "Update in Reservoir" : "Save to Reservoir"}
          </button>
          {msg && <span className="text-sm font-medium text-app-good">✓ {msg}</span>}
        </div>
      </div>
    </div>
  );
}
