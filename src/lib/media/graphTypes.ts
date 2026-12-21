// Parametric pure-SVG medical graph specifications (zero API image tokens).

export type GraphKind =
  | "xy_curves"
  | "pv_loop"
  | "flow_volume"
  | "ecg"
  | "kaplan_meier"
  | "forest_plot"
  | "roc_curve"
  | "cutoff_distribution"
  | "bar_chart"
  | "pedigree"
  | "acid_base"
  | "wiggers"
  | "action_potential"
  | "nephron_tfp"
  | "autonomic_tracing"
  | "lung_compliance"
  | "spirogram"
  | "jvp_waveform"
  | "pk_curve"
  | "membrane_transport"
  | "metabolic_cycle"
  | "feedback_axis";

export interface GraphBase {
  kind: GraphKind;
  title?: string;
  caption?: string;
}

export interface XyCurveSeries {
  label: string; // e.g. "A", "B", "Baseline", "With inhibitor"
  color?: string;
  dashed?: boolean;
  /** Optional mathematical generator so AI/users only emit 3-5 params instead of 50 points */
  fn?: "sigmoid" | "michaelis" | "lineweaver" | "starling" | "linear";
  /** For sigmoid/hill: { yMax, k50 (half-max x), hill, baseline }; for michaelis: { vmax, km }; for lineweaver: { vmax, km }; for starling: { yMax, k50, baseline }; for linear: { m, b } */
  params?: Record<string, number>;
  /** Or explicit [x, y] coordinate pairs */
  points?: [number, number][];
}

export interface XyReferenceLine {
  axis: "x" | "y";
  value: number;
  label?: string;
  dashed?: boolean;
}

export interface XyPointMarker {
  x: number;
  y: number;
  label: string;
}

export interface XyCurvesSpec extends GraphBase {
  kind: "xy_curves";
  xLabel: string;
  yLabel: string;
  xRange: [number, number];
  yRange: [number, number];
  logX?: boolean;
  series: XyCurveSeries[];
  referenceLines?: XyReferenceLine[];
  markers?: XyPointMarker[];
  arrowNote?: string;
}

export type PvPresetId =
  | "normal"
  | "increased_preload"
  | "increased_afterload"
  | "increased_contractility"
  | "decreased_contractility"
  | "aortic_stenosis"
  | "aortic_regurgitation"
  | "mitral_regurgitation"
  | "mitral_stenosis";

export interface PvLoopConfig {
  label: string;
  preset?: PvPresetId;
  edv?: number; // mL
  esv?: number; // mL
  edp?: number; // mm Hg
  peakSbp?: number; // mm Hg
  esp?: number; // mm Hg
  dashed?: boolean;
  color?: string;
  roundedEjection?: boolean;
  roundedDiastole?: boolean;
}

export interface PvLoopSpec extends GraphBase {
  kind: "pv_loop";
  loops: PvLoopConfig[];
  showEspvr?: boolean;
  showEdpvr?: boolean;
  labelValveEvents?: boolean; // A (MV opens), B (MV closes), C (AV opens), D (AV closes)
}

export type FlowVolumePresetId =
  | "normal"
  | "obstructive"
  | "restrictive"
  | "fixed_upper_airway"
  | "variable_extrathoracic"
  | "variable_intrathoracic";

export interface FlowVolumeSpec extends GraphBase {
  kind: "flow_volume";
  pattern: FlowVolumePresetId;
  showNormalRef?: boolean;
  label?: string;
}

export type EcgPresetId =
  | "normal_sinus"
  | "afib"
  | "aflutter"
  | "svt"
  | "vtach"
  | "torsades"
  | "av_block_1"
  | "av_block_2_mobitz1"
  | "av_block_2_mobitz2"
  | "av_block_3"
  | "stemi"
  | "hyperkalemia"
  | "wpw"
  | "long_qt";

export interface EcgSpec extends GraphBase {
  kind: "ecg";
  preset: EcgPresetId;
  /** Optional Cascade 3-D 12-lead / rhythm catalog ID (supersedes legacy `preset` when set). */
  cascadeId?: import("./cascadeEcg").CascadeEcgId;
  /** Display layout: standard hospital 12-lead (3×4 + rhythm strip) or rhythm strip. */
  layout?: "12_lead" | "rhythm_strip";
  /** Leads to show in rhythm_strip mode (default derived from leadLabel or ["II"]). */
  leads?: import("./cascadeEcg").LeadName[];
  leadLabel?: string; // e.g. "Lead II", "V2–V4"
  heartRate?: number;
  prMs?: number;
  qrsMs?: number;
  stShiftMm?: number; // + elevation, - depression
  tHeightMm?: number;
  seconds?: number; // default 5s
  showPaperGrid?: boolean;
  speedMmPerSec?: 25 | 50;
  gainMmPerMv?: 5 | 10 | 20;
  /** Swap V4–V5 for right-sided V4R and posterior V8 in 12-lead mode. */
  rightAndPosterior?: boolean;
  /** Reveal hidden QRS complex vertical markers (for artefact teaching). */
  revealQrsMarkers?: boolean;
}

export interface KaplanMeierGroup {
  label: string;
  color?: string;
  dashed?: boolean;
  /** [time, survivalPct (0..100)] step drops */
  steps: [number, number][];
  /** Times where censoring ticks '+' are drawn */
  censoredAt?: number[];
}

export interface KaplanMeierSpec extends GraphBase {
  kind: "kaplan_meier";
  xLabel: string; // e.g. "Time (months)"
  yLabel?: string; // default "Survival (%)"
  xMax: number;
  groups: KaplanMeierGroup[];
  statsNote?: string; // e.g. "HR 0.68 (95% CI 0.51–0.90), p = 0.008"
  showMedianLine?: boolean;
}

export interface ForestStudy {
  study: string;
  estimate: number;
  low: number;
  high: number;
  weight?: number;
  isSummary?: boolean;
}

export interface ForestPlotSpec extends GraphBase {
  kind: "forest_plot";
  metricLabel: string; // e.g. "Odds Ratio (95% CI)" or "Hazard Ratio (95% CI)"
  nullValue?: number; // 1 for OR/HR/RR, 0 for mean diff
  logScale?: boolean;
  leftFavors?: string; // e.g. "Favors Drug A"
  rightFavors?: string; // e.g. "Favors Placebo"
  rows: ForestStudy[];
}

export interface RocCurveSeries {
  label: string;
  auc: number;
  color?: string;
  dashed?: boolean;
  /** Optional explicit [fpr, tpr] points (0..1), otherwise smooth curve derived from AUC */
  points?: [number, number][];
}

export interface RocCurveSpec extends GraphBase {
  kind: "roc_curve";
  curves: RocCurveSeries[];
  markers?: { x: number; y: number; label: string }[];
}

export interface CutoffDistributionSpec extends GraphBase {
  kind: "cutoff_distribution";
  xLabel: string; // e.g. "Serum biomarker concentration (ng/mL)"
  healthyMean: number;
  healthySd: number;
  diseaseMean: number;
  diseaseSd: number;
  healthyLabel?: string;
  diseaseLabel?: string;
  cutoffs: { value: number; label: string }[]; // e.g. X, Y
  shadeRegions?: boolean;
}

export interface BarChartGroup {
  category: string;
  values: { series: string; value: number; sem?: number }[];
}

export interface BarChartSpec extends GraphBase {
  kind: "bar_chart";
  yLabel: string;
  yRange?: [number, number];
  groups: BarChartGroup[];
  sigNote?: string; // e.g. "* p < 0.01 vs control"
}

export type PedigreePresetId =
  | "autosomal_dominant"
  | "autosomal_recessive"
  | "x_linked_recessive"
  | "x_linked_dominant"
  | "mitochondrial";

export interface PedigreeIndividual {
  id: string;
  gen: number; // 1..4
  slot: number; // 1..8 horizontal index
  sex: "M" | "F";
  affected?: boolean;
  carrier?: boolean;
  deceased?: boolean;
  proband?: boolean;
  label?: string;
}

export interface PedigreeMarriage {
  leftId: string;
  rightId: string;
  consanguineous?: boolean;
  childrenIds: string[];
}

export interface PedigreeSpec extends GraphBase {
  kind: "pedigree";
  preset?: PedigreePresetId;
  individuals?: PedigreeIndividual[];
  marriages?: PedigreeMarriage[];
}

export interface AcidBasePoint {
  label: string; // A..E
  ph: number;
  hco3: number;
}

export interface AcidBaseSpec extends GraphBase {
  kind: "acid_base";
  points: AcidBasePoint[];
  highlightRegion?: string;
}

export interface WiggersSpec extends GraphBase {
  kind: "wiggers";
  /** Optional labeled vertical phase markers A..E across 0..0.85s cardiac cycle */
  markers?: { timeSec: number; label: string }[];
  highlightPhase?: string;
}

export type ActionPotentialOverlayId =
  | "none"
  | "class_ia"
  | "class_ib"
  | "class_ic"
  | "class_ii"
  | "class_iii"
  | "class_iv"
  | "hyperkalemia"
  | "hypocalcemia";

export interface ActionPotentialSpec extends GraphBase {
  kind: "action_potential";
  cellType: "ventricular" | "pacemaker";
  overlay?: ActionPotentialOverlayId;
  overlayLabel?: string;
  labelPhases?: boolean;
}

export type NephronSoluteId = "pah" | "inulin" | "creatinine" | "cl" | "na" | "k" | "hco3" | "glucose";

export interface NephronTfpSpec extends GraphBase {
  kind: "nephron_tfp";
  solutes?: NephronSoluteId[];
  /** Blinded mode labels curves A, B, C... so examinees identify the solute */
  blinded?: boolean;
}

export type AutonomicDrugPresetId =
  | "norepinephrine"
  | "epinephrine"
  | "epinephrine_alpha_block"
  | "isoproterenol"
  | "phenylephrine"
  | "acetylcholine";

export interface AutonomicTracingSpec extends GraphBase {
  kind: "autonomic_tracing";
  drug: AutonomicDrugPresetId;
  drugLabel?: string; // e.g. "Drug X" (blinded)
  showHr?: boolean;
}

export type LungComplianceCurveId = "normal" | "emphysema" | "fibrosis" | "ards" | "aging";

export interface LungComplianceSpec extends GraphBase {
  kind: "lung_compliance";
  curves: { id: LungComplianceCurveId; label?: string; dashed?: boolean }[];
  showHysteresis?: boolean;
}

export type SpirogramPatternId = "normal" | "obstructive" | "restrictive";

export interface SpirogramSpec extends GraphBase {
  kind: "spirogram";
  pattern: SpirogramPatternId;
  showVolumeBrackets?: boolean;
  showForcedCurve?: boolean;
}

export type JvpPatternId =
  | "normal"
  | "tricuspid_regurg"
  | "cannon_a"
  | "constrictive_pericarditis"
  | "cardiac_tamponade"
  | "afib";

export interface JvpWaveformSpec extends GraphBase {
  kind: "jvp_waveform";
  pattern: JvpPatternId;
  labelWaves?: boolean;
  showNormalRef?: boolean;
}

export type PkPatternId = "loading_vs_maintenance" | "first_vs_zero_order" | "iv_vs_oral" | "therapeutic_window";

export interface PkCurveSpec extends GraphBase {
  kind: "pk_curve";
  pattern: PkPatternId;
  labelCurves?: string[];
}

export interface MembraneTransporter {
  side: "apical" | "basolateral";
  name: string;
  solutes: { label: string; dir: "in" | "out" }[];
  atp?: boolean;
  inhibitedBy?: string;
  blindedLabel?: string; // e.g. "A", "B" for unlabelled stem mode
}

export interface MembraneTransportSpec extends GraphBase {
  kind: "membrane_transport";
  lumenLabel?: string;
  cellLabel?: string;
  bloodLabel?: string;
  transporters: MembraneTransporter[];
  note?: string;
}

export interface MetabolicCycleStep {
  reason?: string;
  metabolite: string;
  enzyme?: string;
  entry?: string;
  exit?: string;
  defect?: string;
  compartment?: string;
  branch?: string;
  blindedLabel?: string;
}

export interface MetabolicCycleSpec extends GraphBase {
  kind: "metabolic_cycle";
  topology?: "linear" | "cycle";
  summary?: string;
  centerLabel?: string;
  steps: MetabolicCycleStep[];
}

export interface FeedbackTier {
  organ: string;
  hormone?: string;
  status?: "high" | "low" | "normal";
}

export interface FeedbackAxisSpec extends GraphBase {
  kind: "feedback_axis";
  tiers: FeedbackTier[];
  feedbackLabel?: string;
  defectNote?: string;
}

export type GraphSpec =
  | XyCurvesSpec
  | PvLoopSpec
  | FlowVolumeSpec
  | EcgSpec
  | KaplanMeierSpec
  | ForestPlotSpec
  | RocCurveSpec
  | CutoffDistributionSpec
  | BarChartSpec
  | PedigreeSpec
  | AcidBaseSpec
  | WiggersSpec
  | ActionPotentialSpec
  | NephronTfpSpec
  | AutonomicTracingSpec
  | LungComplianceSpec
  | SpirogramSpec
  | JvpWaveformSpec
  | PkCurveSpec
  | MembraneTransportSpec
  | MetabolicCycleSpec
  | FeedbackAxisSpec;
