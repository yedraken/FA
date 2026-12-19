// Built-In High-Yield Medical Visual Atlas (28 textbook-grade, zero-overlap SVGs at $0 API cost).
// Seamlessly searchable inside Media Reservoir & Visual Lookup, and auto-matched to generated explanations.

import type { MediaItem, MediaKind, OrganSystem } from "../types";
import type { GraphSpec } from "./graphTypes";
import { renderGraphSvg } from "./graphEngine";
import { saveMedia, listMedia } from "./reservoir";
import { allPlateStates, parsePlateMediaId, plateMediaItem } from "./organPlates";
import {
  arrow,
  curveInhibit,
  drugDiamond,
  enzyme,
  panelBox,
  substrate,
  svgCanvas,
  svgToDataUrl,
} from "./svgPrimitives";
import {
  renderAdrenalSteroidogenesisSvg,
  renderAntibioticCellSvg,
  renderArachidonicAcidSvg,
  renderAutonomicReceptorsSvg,
  renderBaroreceptorReflexSvg,
  renderBrachialPlexusSvg,
  renderCoagulationCascadeSvg,
  renderComplementCascadeSvg,
  renderEtcOxPhosSvg,
  renderGramAlgorithmSvg,
  renderHivReplicationSvg,
  renderHypersensitivitySvg,
  renderNephronDiureticsSvg,
  renderO2HbCurveSvg,
  renderPharyngealArchesSvg,
  renderPurinePyrimidineSvg,
  renderRaasPathwaySvg,
  renderStarlingForcesSvg,
  renderStorageDiseasesSvg,
  renderTcellBcellActivationSvg,
  renderUreaCycleSvg,
  renderVqMismatchSvg,
} from "./atlasRenderers";

/** Side-by-side Pacemaker (SA/AV Node) + Ventricular Myocyte Action Potentials with ion channels & antiarrhythmics */
function renderDualCardiacApSvg(): string {
  const body = [
    panelBox(
      26,
      78,
      462,
      655,
      "Pacemaker Action Potential (SA / AV Node)",
      "teal",
      [
        // Axes
        `<line x1="88" y1="430" x2="455" y2="430" stroke="#334155" stroke-width="2"/>`,
        `<line x1="88" y1="430" x2="88" y2="150" stroke="#334155" stroke-width="2"/>`,
        `<text x="78" y="170" text-anchor="end" font-size="11" fill="#475569">+20</text>`,
        `<text x="78" y="250" text-anchor="end" font-size="11" fill="#475569">0 mV</text>`,
        `<text x="78" y="340" text-anchor="end" font-size="11" fill="#475569">−40</text>`,
        `<text x="78" y="405" text-anchor="end" font-size="11" fill="#475569">−60</text>`,
        `<line x1="88" y1="340" x2="450" y2="340" stroke="#94a3b8" stroke-dasharray="5 4" stroke-width="1.3"/>`,
        `<text x="448" y="334" text-anchor="end" font-size="10.5" fill="#64748b">Threshold (−40 mV)</text>`,
        // Pacemaker waveform: Phase 4 slope -> Phase 0 Ca2+ upstroke -> Phase 3 K+ repolarization -> Phase 4
        `<path d="M96,400 L185,340 Q218,225 245,215 Q285,220 325,400 L425,340" fill="none" stroke="#0d9488" stroke-width="3.6"/>`,
        `<text x="135" y="395" font-size="11.5" font-weight="700" fill="#134e4a">Phase 4 (If Na⁺)</text>`,
        `<text x="160" y="268" font-size="11.5" font-weight="700" fill="#2563eb">Phase 0 (Ca²⁺)</text>`,
        `<text x="310" y="280" font-size="11.5" font-weight="700" fill="#b45309">Phase 3 (K⁺ out)</text>`,
        substrate(257, 505, 415, 92, [
          "KEY PACEMAKER FEATURES (No Phase 1 or 2!)",
          "• Phase 4: Funny Na⁺ current (If) → automaticity slope",
          "• Phase 0: L-type Ca²⁺ influx (slow upstroke)",
          "• Phase 3: K⁺ efflux repolarization",
        ], "slate", 11.5),
        drugDiamond(257, 645, 198, 56, [
          "Class II (β-Blockers) & Class IV (Verapamil/Diltiazem)",
          "↓ Phase 4 slope & ↓ Phase 0 Ca²⁺ → ↓ HR & ↑ PR interval",
          "(Ivabradine selectively blocks If channels)",
        ], "red", 10.5),
      ].join(""),
    ),
    panelBox(
      512,
      78,
      462,
      655,
      "Ventricular Myocyte Action Potential (Fast Response)",
      "blue",
      [
        `<line x1="574" y1="430" x2="945" y2="430" stroke="#334155" stroke-width="2"/>`,
        `<line x1="574" y1="430" x2="574" y2="150" stroke="#334155" stroke-width="2"/>`,
        `<text x="564" y="175" text-anchor="end" font-size="11" fill="#475569">+20</text>`,
        `<text x="564" y="220" text-anchor="end" font-size="11" fill="#475569">0 mV</text>`,
        `<text x="564" y="408" text-anchor="end" font-size="11" fill="#475569">−90</text>`,
        // Ventricular AP waveform: Phase 4 (-90) -> Phase 0 rapid Na+ -> Phase 1 K+ notch -> Phase 2 Ca2+/K+ plateau -> Phase 3 K+ -> Phase 4
        `<path d="M582,405 L635,405 L645,172 L660,210 L768,215 L830,405 L930,405" fill="none" stroke="#2563eb" stroke-width="3.6"/>`,
        `<text x="615" y="295" text-anchor="end" font-size="11.5" font-weight="700" fill="#1e3a8a">Ph 0 (Na⁺)</text>`,
        `<text x="676" y="182" font-size="11" font-weight="700" fill="#475569">Ph 1 (K⁺)</text>`,
        `<text x="716" y="242" text-anchor="middle" font-size="11.5" font-weight="700" fill="#16a34a">Ph 2 Plateau (Ca²⁺ in = K⁺ out)</text>`,
        `<text x="845" y="305" font-size="11.5" font-weight="700" fill="#b45309">Ph 3 (K⁺ out)</text>`,
        `<text x="880" y="394" text-anchor="middle" font-size="11" font-weight="700" fill="#475569">Ph 4 (−90)</text>`,
        substrate(743, 505, 415, 92, [
          "KEY VENTRICULAR MYOCYTE FEATURES",
          "• Phase 0: Fast voltage-gated Na⁺ influx (↑ slope = conduction)",
          "• Phase 2 Plateau: L-type Ca²⁺ influx triggers contraction",
          "• Phase 3: Delayed rectifier K⁺ efflux (sets QT interval)",
        ], "slate", 11.5),
        drugDiamond(743, 645, 198, 56, [
          "Class I (Na⁺ blockers: IA/IB/IC) → ↓ Phase 0 slope (↑ QRS)",
          "Class III (Amiodarone, Sotalol, Dofetilide) → Block Ph 3 K⁺",
          "→ Prolong APD & QT interval (watch for Torsades!)",
        ], "red", 10.5),
      ].join(""),
    ),
  ].join("");
  return svgCanvas("Cardiac Action Potentials (Pacemaker vs Ventricular Myocyte)", "Phases 0–4, ionic currents, and Vaughan-Williams Classes I–IV antiarrhythmic targets", body, { showLegend: false });
}

/** 3-Column Hypothalamic-Pituitary Axes (Thyroid · Cortisol/HPA · Gonadal) with Red Negative Feedback */
function renderHpaAxesSvg(): string {
  const drawAxis = (
    x: number,
    title: string,
    tone: "blue" | "amber" | "violet",
    h1: [string, string],
    h2: [string, string],
    h3: [string, string],
    pearls: string[],
  ) => {
    const cx = x + 150;
    return panelBox(
      x,
      82,
      300,
      650,
      title,
      tone,
      [
        substrate(cx, 168, 200, 56, h1, "slate", 12),
        arrow(cx, 196, cx, 250, { color: "green", label: "+" }),
        enzyme(cx, 286, 102, 34, h2, "green", 11.5),
        arrow(cx, 320, cx, 382, { color: "green", label: "+" }),
        substrate(cx, 418, 210, 58, h3, tone, 12),
        // Red negative feedback loops back to Pituitary & Hypothalamus
        curveInhibit(`M${cx + 105},418 C${cx + 138},418 ${cx + 138},286 ${cx + 104},286`, "−", cx + 132, 352),
        curveInhibit(`M${cx - 105},418 C${cx - 138},418 ${cx - 138},168 ${cx - 102},168`, "− Feedback", cx - 108, 295),
        substrate(cx, 590, 268, 195, pearls, "slate", 11),
      ].join(""),
    );
  };

  const body = [
    drawAxis(
      26,
      "1. Thyroid Axis (HPT)",
      "blue",
      ["Hypothalamus", "TRH (+ stimulates Prolactin!)"],
      ["Anterior Pituitary", "TSH"],
      ["Thyroid Gland", "T₄ → T₃ (Peripheral 5'-Deiodinase)"],
      [
        "HIGH-YIELD CLINICAL PATTERNS",
        "• Primary Hypo (Hashimoto):",
        "  ↑ TSH, ↓ Free T₄",
        "• Primary Hyper (Graves):",
        "  ↓ TSH, ↑ Free T₄ (TSHR Ab)",
        "• Central Hypo (Pituitary):",
        "  ↓/Normal TSH, ↓ Free T₄",
        "• PTU blocks TPO + 5'-deiodinase",
      ],
    ),
    drawAxis(
      350,
      "2. Cortisol Axis (HPA)",
      "amber",
      ["Hypothalamus", "CRH (Pulsatile; ↑ stress)"],
      ["Anterior Pituitary", "ACTH (from POMC + MSH)"],
      ["Adrenal Cortex (Fasciculata)", "CORTISOL (Diurnal peak AM)"],
      [
        "HIGH-YIELD CLINICAL PATTERNS",
        "• Primary Adrenal (Addison):",
        "  ↑ ACTH (hyperpigmentation!), ↓ Cortisol",
        "• Cushing Disease (Pituitary):",
        "  ↑ ACTH, ↑ Cortisol (suppresses",
        "  with HIGH-dose dexamethasone)",
        "• Exogenous Steroids:",
        "  ↓ CRH, ↓ ACTH, adrenal atrophy",
      ],
    ),
    drawAxis(
      674,
      "3. Gonadal Axis (HPG)",
      "violet",
      ["Hypothalamus", "Pulsatile GnRH (Tonic = ↓ LH/FSH!)"],
      ["Anterior Pituitary", "LH & FSH"],
      ["Gonads (Testes / Ovaries)", "Testosterone · Estradiol · Inhibin"],
      [
        "HIGH-YIELD CLINICAL PATTERNS",
        "• Primary Hypogonadism (Klinefelter/",
        "  Turner): ↑↑ LH/FSH, ↓ Sex steroids",
        "• Kallmann (Anosmia + ↓ GnRH):",
        "  ↓ LH/FSH, ↓ Sex steroids",
        "• Continuous Leuprolide (GnRH ag.):",
        "  Downregulates pituitary → ↓ LH/FSH",
        "• Inhibin selectively inhibits FSH",
      ],
    ),
  ].join("");
  return svgCanvas("Hypothalamic–Pituitary Endocrine Feedback Axes", "Thyroid (HPT), Adrenal Cortisol (HPA) & Gonadal (HPG) · Red dashed ⊣ = Negative Feedback", body, { showLegend: false });
}

export interface AtlasDiagramEntry {
  id: string;
  title: string;
  caption: string;
  description: string;
  system: OrganSystem;
  kind: MediaKind;
  tags: string[];
  /** "teaching" = labelled explanation visual; "exhibit" = exam-safe blinded graph/diagram usable in stems & explanations */
  usage: "teaching" | "exhibit";
  /** Strong topic phrases that trigger high-confidence automatic matching during generation */
  matchPhrases: string[];
  graphSpec?: GraphSpec;
  renderSvg?: () => string;
}

export const BUILTIN_ATLAS: AtlasDiagramEntry[] = [
  // --- Biochemistry & Genetics ---
  {
    id: "atlas_urea_cycle",
    title: "Urea Cycle (Mitochondria & Cytosol · OTC Deficiency)",
    caption: "Urea cycle pathway (mitochondria and cytosol)",
    description: "Mitochondrial CPS-I and OTC (X-linked deficiency causing hyperammonemia + orotic aciduria) linked to cytosolic argininosuccinate synthetase, lyase, and arginase.",
    system: "Biochemistry",
    kind: "diagram",
    usage: "teaching",
    tags: ["urea cycle", "otc", "ornithine transcarbamylase", "carbamoyl phosphate", "cps1", "ammonia", "hyperammonemia", "orotic acid", "citrulline", "arginine", "n-acetylglutamate"],
    matchPhrases: ["urea cycle", "ornithine transcarbamylase", "otc deficiency", "carbamoyl phosphate synthetase", "hyperammonemia", "orotic aciduria", "argininosuccinate", "n-acetylglutamate"],
    renderSvg: renderUreaCycleSvg,
  },
  {
    id: "atlas_purine_pyrimidine",
    title: "Purine & Pyrimidine Synthesis + Antimetabolite Drugs",
    caption: "Nucleotide synthesis and antimetabolite targets",
    description: "De novo pyrimidine and purine synthesis pathways mapping red inhibition targets for Leflunomide, Hydroxyurea, 5-FU, Methotrexate/TMP, 6-MP/Azathioprine, Mycophenolate, and Allopurinol.",
    system: "Biochemistry",
    kind: "diagram",
    usage: "teaching",
    tags: ["purine", "pyrimidine", "methotrexate", "5-fu", "fluorouracil", "hydroxyurea", "6-mp", "azathioprine", "mycophenolate", "ribavirin", "leflunomide", "allopurinol", "febuxostat", "thymidylate synthase", "dhfr", "xanthine oxidase", "prpp"],
    matchPhrases: ["purine synthesis", "pyrimidine synthesis", "thymidylate synthase", "ribonucleotide reductase", "dihydroorotate dehydrogenase", "imp dehydrogenase", "leflunomide", "5-fluorouracil", "5-fu", "hydroxyurea", "6-mercaptopurine", "mycophenolate", "allopurinol", "xanthine oxidase"],
    renderSvg: renderPurinePyrimidineSvg,
  },
  {
    id: "atlas_storage_diseases",
    title: "Glycogen & Lysosomal Storage Diseases Map",
    caption: "Glycogen and lysosomal storage disease pathways",
    description: "Branched enzyme → accumulated substrate → disease reference covering Von Gierke, Pompe, Cori, McArdle, Tay-Sachs, Gaucher, Niemann-Pick, Fabry, Krabbe, and Hunter syndromes.",
    system: "Biochemistry",
    kind: "diagram",
    usage: "teaching",
    tags: ["glycogen storage", "lysosomal storage", "von gierke", "pompe", "cori", "mcardle", "tay-sachs", "gaucher", "niemann-pick", "fabry", "krabbe", "hunter", "hexosaminidase", "glucocerebrosidase", "sphingomyelinase", "gm2"],
    matchPhrases: ["von gierke", "pompe disease", "cori disease", "mcardle", "tay-sachs", "hexosaminidase", "gaucher", "glucocerebrosidase", "niemann-pick", "sphingomyelinase", "fabry disease", "krabbe disease", "hunter syndrome", "lysosomal storage", "glycogen storage"],
    renderSvg: renderStorageDiseasesSvg,
  },
  {
    id: "atlas_etc_oxphos",
    title: "Electron Transport Chain & Oxidative Phosphorylation",
    caption: "Mitochondrial electron transport chain and inhibitors",
    description: "Mitochondrial complexes I–IV, ATP synthase (V), proton gradient, ETC poisons (Rotenone, Antimycin A, Cyanide, CO, Oligomycin), and uncouplers (2,4-DNP, Aspirin, Thermogenin).",
    system: "Biochemistry",
    kind: "diagram",
    usage: "teaching",
    tags: ["electron transport chain", "oxidative phosphorylation", "complex iv", "cytochrome oxidase", "cyanide", "carbon monoxide", "rotenone", "antimycin", "oligomycin", "uncoupler", "2,4-dnp", "thermogenin", "atp synthase"],
    matchPhrases: ["electron transport chain", "oxidative phosphorylation", "cytochrome c oxidase", "cyanide poisoning", "oligomycin", "rotenone", "antimycin", "2,4-dnp", "dinitrophenol", "uncoupling agent", "thermogenin"],
    renderSvg: renderEtcOxPhosSvg,
  },
  {
    id: "atlas_pedigree_xr",
    title: "3-Generation Inheritance Pedigree (X-Linked Recessive)",
    caption: "Three-generation family pedigree",
    description: "Classic 3-generation X-linked recessive pedigree showing carrier females, affected males, and absence of male-to-male transmission.",
    system: "Biochemistry",
    kind: "graph",
    usage: "exhibit",
    tags: ["pedigree", "x-linked recessive", "inheritance", "genetics", "carrier", "hemophilia", "duchenne", "g6pd", "fabry", "hunter", "otc"],
    matchPhrases: ["x-linked recessive", "family pedigree", "inheritance pattern", "autosomal dominant", "autosomal recessive", "mitochondrial inheritance"],
    graphSpec: {
      kind: "pedigree",
      title: "Family Pedigree (X-Linked Recessive Pattern)",
      caption: "Three-generation family pedigree",
      preset: "x_linked_recessive",
    },
  },
  // --- Cardiovascular ---
  {
    id: "atlas_pv_loops",
    title: "Left Ventricular Pressure–Volume (PV) Loops (Normal vs AS & HF)",
    caption: "Left ventricular pressure–volume loop",
    description: "Overlay comparing Normal LV pressure–volume loop with increased afterload (Aortic Stenosis) and decreased contractility (Systolic Heart Failure), including ESPVR and valve events.",
    system: "Cardiovascular",
    kind: "graph",
    usage: "exhibit",
    tags: ["pv loop", "pressure-volume loop", "aortic stenosis", "mitral regurgitation", "preload", "afterload", "contractility", "espvr", "heart failure", "stroke volume"],
    matchPhrases: ["pressure-volume loop", "pressure volume loop", "pv loop", "espvr", "edpvr", "isovolumetric contraction", "aortic stenosis loop", "systolic heart failure"],
    graphSpec: {
      kind: "pv_loop",
      title: "Left Ventricular Pressure–Volume Loops",
      caption: "Left ventricular pressure–volume loop",
      showEspvr: true,
      showEdpvr: true,
      labelValveEvents: true,
      loops: [
        { label: "Normal", preset: "normal", dashed: true },
        { label: "↑ Afterload (AS)", preset: "aortic_stenosis" },
        { label: "↓ Contractility (HFrEF)", preset: "decreased_contractility" },
      ],
    },
  },
  {
    id: "atlas_wiggers",
    title: "The Wiggers Diagram (Cardiac Cycle · ECG · Pressures · Heart Sounds)",
    caption: "Cardiac cycle hemodynamic tracing",
    description: "Synchronized mapping of aortic pressure, LV pressure, LA pressure, LV volume, ECG (P-QRS-T), and S1/S2 heart sounds across systole and diastole.",
    system: "Cardiovascular",
    kind: "graph",
    usage: "exhibit",
    tags: ["wiggers", "cardiac cycle", "isovolumetric", "dicrotic notch", "s1", "s2", "s3", "s4", "aortic pressure", "ventricular pressure", "mitral valve", "aortic valve"],
    matchPhrases: ["wiggers", "cardiac cycle", "dicrotic notch", "isovolumetric relaxation", "isovolumetric contraction", "aortic valve closure", "mitral valve closure"],
    graphSpec: {
      kind: "wiggers",
      title: "Wiggers Cardiac Cycle Diagram",
      caption: "Cardiac cycle hemodynamic tracing",
      markers: [
        { timeSec: 0.14, label: "S1 (MV closes)" },
        { timeSec: 0.42, label: "S2 (AV closes)" },
      ],
    },
  },
  {
    id: "atlas_cardiac_ap",
    title: "Cardiac Action Potentials (Pacemaker vs Ventricular Myocyte)",
    caption: "Cardiac action potentials and antiarrhythmic targets",
    description: "Side-by-side comparison of SA/AV nodal pacemaker action potential (If Na+, Ca2+ Phase 0, K+ Phase 3) and ventricular myocyte fast-response potential (Phases 0–4) with Class I–IV drug sites.",
    system: "Cardiovascular",
    kind: "diagram",
    usage: "teaching",
    tags: ["action potential", "pacemaker", "sa node", "ventricular myocyte", "funny current", "antiarrhythmic", "class i", "class ii", "class iii", "class iv", "amiodarone", "lidocaine", "verapamil", "phase 0", "phase 2", "phase 4"],
    matchPhrases: ["cardiac action potential", "pacemaker action potential", "ventricular action potential", "funny current", "class i antiarrhythmic", "class iii antiarrhythmic", "phase 0 depolarization", "phase 2 plateau", "phase 4 slope"],
    renderSvg: renderDualCardiacApSvg,
  },
  {
    id: "atlas_baroreceptor",
    title: "Autonomic Baroreceptor Reflex (Drop in BP Compensation)",
    caption: "Arterial baroreceptor reflex pathway",
    description: "Carotid sinus (CN IX) and aortic arch (CN X) signaling to medullary NTS → ↑ Sympathetic / ↓ Parasympathetic outflow → ↑ HR, ↑ Contractility, ↑ TPR, ↑ Preload restoring MAP.",
    system: "Cardiovascular",
    kind: "diagram",
    usage: "teaching",
    tags: ["baroreceptor", "carotid sinus", "aortic arch", "cn ix", "cn x", "medulla", "nts", "sympathetic", "reflex tachycardia", "orthostatic hypotension", "hemorrhage", "map"],
    matchPhrases: ["baroreceptor reflex", "carotid sinus", "reflex tachycardia", "reflex bradycardia", "orthostatic hypotension", "nucleus tractus solitarius", "hemorrhagic shock compensation"],
    renderSvg: renderBaroreceptorReflexSvg,
  },
  {
    id: "atlas_starling_edema",
    title: "Starling Capillary Fluid Exchange & Causes of Edema",
    caption: "Starling capillary forces and edema mechanisms",
    description: "Capillary hydrostatic (Pc) vs plasma oncotic (πc) pressures from arteriolar to venular end, lymphatic drainage, and the 4 mechanisms of edema.",
    system: "Cardiovascular",
    kind: "diagram",
    usage: "teaching",
    tags: ["starling", "capillary", "edema", "hydrostatic pressure", "oncotic pressure", "albumin", "lymphatic", "nephrotic", "cirrhosis", "filariasis", "permeability"],
    matchPhrases: ["starling forces", "starling equation", "capillary hydrostatic", "plasma oncotic", "causes of edema", "pitting edema mechanism", "lymphedema"],
    renderSvg: renderStarlingForcesSvg,
  },
  // --- Respiratory ---
  {
    id: "atlas_flow_volume",
    title: "Spirometry Flow–Volume Loops (Normal vs Obstructive & Restrictive)",
    caption: "Spirometry flow–volume loop",
    description: "Comparison of normal spirometry flow–volume loop with classic concave 'scooped-out' obstructive curve (COPD/Asthma, ↑ TLC/RV) and narrowed restrictive pattern (Fibrosis).",
    system: "Respiratory",
    kind: "graph",
    usage: "exhibit",
    tags: ["flow-volume loop", "spirometry", "obstructive", "restrictive", "copd", "asthma", "pulmonary fibrosis", "fev1", "fvc", "emphysema"],
    matchPhrases: ["flow-volume loop", "flow volume loop", "obstructive lung disease", "restrictive lung disease", "fev1/fvc", "spirometry pattern"],
    graphSpec: {
      kind: "flow_volume",
      title: "Flow–Volume Loop (Obstructive vs Normal Reference)",
      caption: "Spirometry flow–volume loop",
      pattern: "obstructive",
      showNormalRef: true,
    },
  },
  {
    id: "atlas_o2_hb_curve",
    title: "Oxygen–Hemoglobin Dissociation Curve (CADET Right & Left Shifts)",
    caption: "Oxygen–hemoglobin dissociation curve",
    description: "Sigmoidal HbA vs hyperbolic myoglobin O2 binding curves illustrating Right Shift (CADET: CO2, Acid, 2,3-BPG, Exercise, Temp) and Left Shift (HbF, CO, MetHb, Alkalosis).",
    system: "Respiratory",
    kind: "diagram",
    usage: "teaching",
    tags: ["oxygen hemoglobin", "dissociation curve", "p50", "right shift", "left shift", "cadet", "2,3-bpg", "bohr effect", "hbf", "myoglobin", "carbon monoxide", "methemoglobinemia"],
    matchPhrases: ["oxygen-hemoglobin", "oxygen hemoglobin dissociation", "dissociation curve", "2,3-bpg", "bohr effect", "right shift", "left shift", "methemoglobinemia", "fetal hemoglobin"],
    renderSvg: renderO2HbCurveSvg,
  },
  {
    id: "atlas_vq_mismatch",
    title: "Ventilation / Perfusion (V/Q) Mismatch: Normal vs Shunt vs Dead Space",
    caption: "Ventilation–perfusion mismatch comparison",
    description: "3-panel alveolar-capillary diagram comparing Normal V/Q (0.8), Physiologic Shunt (V/Q = 0, airway obstruction — unresponsive to 100% O2), and Dead Space (V/Q = ∞, pulmonary embolism).",
    system: "Respiratory",
    kind: "diagram",
    usage: "teaching",
    tags: ["v/q mismatch", "ventilation perfusion", "shunt", "dead space", "pulmonary embolism", "atelectasis", "ards", "a-a gradient", "hypoxemia", "100% oxygen"],
    matchPhrases: ["v/q mismatch", "ventilation-perfusion", "ventilation perfusion", "physiologic shunt", "alveolar dead space", "physiologic dead space", "a-a gradient"],
    renderSvg: renderVqMismatchSvg,
  },
  // --- Microbiology ---
  {
    id: "atlas_gram_algorithm",
    title: "Gram-Positive & Gram-Negative Bacterial Algorithms",
    caption: "Microbiology bacterial identification flowchart",
    description: "Decision tree branching Gram+ cocci (Catalase, Coagulase, α/β/γ hemolysis, Optochin/Bacitracin) and Gram− rods (MacConkey Lactose fermentation, Oxidase, H2S).",
    system: "Microbiology",
    kind: "diagram",
    usage: "teaching",
    tags: ["gram positive", "gram negative", "catalase", "coagulase", "hemolysis", "staphylococcus", "streptococcus", "optochin", "bacitracin", "lactose fermenter", "oxidase", "pseudomonas", "salmonella", "shigella", "enterococcus"],
    matchPhrases: ["gram-positive cocci", "gram positive cocci", "catalase-positive", "coagulase-positive", "beta-hemolytic", "alpha-hemolytic", "lactose fermenter", "oxidase-positive", "macconkey agar"],
    renderSvg: renderGramAlgorithmSvg,
  },
  {
    id: "atlas_antibiotic_cell",
    title: "Bacterial Cell & Antibiotic Mechanisms of Action",
    caption: "Bacterial cell antibiotic target map",
    description: "Bacterial cell schematic placing β-lactams/Vancomycin (cell wall), Daptomycin/Polymyxins (membrane), 30S/50S ribosome inhibitors, Fluoroquinolones/Rifampin (DNA/RNA), and TMP-SMX (folate).",
    system: "Pharmacology",
    kind: "diagram",
    usage: "teaching",
    tags: ["antibiotic", "antimicrobial", "cell wall", "beta-lactam", "vancomycin", "30s", "50s", "aminoglycoside", "tetracycline", "macrolide", "clindamycin", "linezolid", "fluoroquinolone", "rifampin", "sulfonamide", "trimethoprim", "daptomycin"],
    matchPhrases: ["antibiotic mechanism", "50s ribosomal", "30s ribosomal", "peptidoglycan synthesis", "dna gyrase", "penicillin-binding protein", "vancomycin mechanism", "macrolide mechanism", "aminoglycoside mechanism", "daptomycin"],
    renderSvg: renderAntibioticCellSvg,
  },
  {
    id: "atlas_hiv_replication",
    title: "HIV Replication Cycle & Antiretroviral (ART) Drug Targets",
    caption: "HIV viral replication cycle and ART sites",
    description: "Host CD4+ T-cell replication map showing gp120/CCR5/gp41 entry (Maraviroc, Enfuvirtide), Reverse Transcriptase (NRTIs/NNRTIs), Integrase (-tegravir), and Protease (-navir).",
    system: "Microbiology",
    kind: "diagram",
    usage: "teaching",
    tags: ["hiv", "antiretroviral", "art", "nrti", "nnrti", "protease inhibitor", "integrase inhibitor", "maraviroc", "enfuvirtide", "tenofovir", "dolutegravir", "gp120", "gp41", "ccr5", "cd4"],
    matchPhrases: ["hiv replication", "antiretroviral", "reverse transcriptase", "integrase inhibitor", "protease inhibitor", "maraviroc", "enfuvirtide", "dolutegravir", "tenofovir", "gp120", "gp41"],
    renderSvg: renderHivReplicationSvg,
  },
  // --- Immunology ---
  {
    id: "atlas_hypersensitivity",
    title: "Hypersensitivity Reactions (Types I–IV · 4-Panel Comparison)",
    caption: "Types I–IV hypersensitivity comparison",
    description: "4-panel comparison of Type I (IgE/Mast Cell), Type II (IgG/IgM Cytotoxic & Receptor), Type III (Immune Complex/Complement), and Type IV (CD4/CD8 T-Cell Delayed).",
    system: "Immunology",
    kind: "diagram",
    usage: "teaching",
    tags: ["hypersensitivity", "type i", "type ii", "type iii", "type iv", "anaphylaxis", "ige", "mast cell", "goodpasture", "serum sickness", "arthus", "contact dermatitis", "ppd", "delayed type"],
    matchPhrases: ["type i hypersensitivity", "type ii hypersensitivity", "type iii hypersensitivity", "type iv hypersensitivity", "hypersensitivity reaction", "serum sickness", "arthus reaction", "delayed-type hypersensitivity"],
    renderSvg: renderHypersensitivitySvg,
  },
  {
    id: "atlas_complement",
    title: "The Complement Cascade (Classical · Lectin · Alternative → MAC)",
    caption: "Complement cascade and regulatory defects",
    description: "Classical, Lectin, and Alternative pathways converging on C3 convertase → C3b opsonization, C5a chemotaxis, and C5b–C9 MAC lysis, with C1-INH (HAE), DAF/CD55 (PNH), Eculizumab, and Neisseria.",
    system: "Immunology",
    kind: "diagram",
    usage: "teaching",
    tags: ["complement", "c3", "c3b", "c5a", "mac", "membrane attack complex", "c1-inh", "hereditary angioedema", "daf", "cd55", "cd59", "pnh", "eculizumab", "neisseria", "opsonization"],
    matchPhrases: ["complement cascade", "membrane attack complex", "c3 convertase", "c1 esterase inhibitor", "hereditary angioedema", "paroxysmal nocturnal hemoglobinuria", "eculizumab", "c5-c9 deficiency", "terminal complement"],
    renderSvg: renderComplementCascadeSvg,
  },
  {
    id: "atlas_tcell_bcell",
    title: "T-Cell & B-Cell Two-Signal Activation + Immune Checkpoints",
    caption: "Lymphocyte two-signal activation pathway",
    description: "APC–T-cell activation (MHC–TCR Signal 1 + B7–CD28 Signal 2, CTLA-4/PD-1 checkpoint inhibitors) and Th2–B-cell isotype class switching (CD40–CD40L & Hyper-IgM Syndrome).",
    system: "Immunology",
    kind: "diagram",
    usage: "teaching",
    tags: ["t-cell activation", "b-cell activation", "two-signal", "mhc", "tcr", "cd28", "b7", "cd40", "cd40l", "hyper-igm", "ctla-4", "pd-1", "ipilimumab", "pembrolizumab", "anergy", "class switching"],
    matchPhrases: ["two-signal", "costimulation", "cd28", "cd40l", "hyper-igm", "class switching", "ctla-4", "pd-1", "pembrolizumab", "ipilimumab", "t-cell anergy", "antigen-presenting cell"],
    renderSvg: renderTcellBcellActivationSvg,
  },
  // --- Renal, Endocrine, Heme, Pharm, Neuro, Embryo ---
  {
    id: "atlas_nephron_diuretics",
    title: "Whole Nephron & Diuretic Sites of Action",
    caption: "Nephron segments and diuretic targets",
    description: "Numbered nephron map linking segment function to PCT (Acetazolamide), Thin Descending (Mannitol), TAL NKCC2 (Loop diuretics), DCT NCC (Thiazides), and Collecting Duct ENaC/Aldo (Spironolactone/Amiloride).",
    system: "Renal",
    kind: "diagram",
    usage: "teaching",
    tags: ["nephron", "diuretic", "furosemide", "loop diuretic", "nkcc2", "thiazide", "hctz", "ncc", "acetazolamide", "carbonic anhydrase", "spironolactone", "amiloride", "enac", "mannitol", "pct", "tal", "dct", "collecting duct"],
    matchPhrases: ["loop diuretic", "furosemide", "nkcc2", "thiazide", "hydrochlorothiazide", "acetazolamide", "spironolactone", "amiloride", "nephron transport", "thick ascending limb", "distal convoluted tubule", "potassium-sparing diuretic"],
    renderSvg: renderNephronDiureticsSvg,
  },
  {
    id: "atlas_raas",
    title: "Renin–Angiotensin–Aldosterone System (RAAS) & Blockade",
    caption: "RAAS multi-organ pathway and drug targets",
    description: "Liver (Angiotensinogen) → Kidney JG cells (Renin) → Lung (ACE) → Angiotensin II → Adrenal (Aldosterone) → Collecting Duct, with Aliskiren, ACEi, ARBs, and Spironolactone.",
    system: "Renal",
    kind: "diagram",
    usage: "teaching",
    tags: ["raas", "renin", "angiotensin", "aldosterone", "ace inhibitor", "lisinopril", "arb", "losartan", "aliskiren", "spironolactone", "bradykinin", "juxtaglomerular", "efferent arteriole"],
    matchPhrases: ["renin-angiotensin", "raas", "angiotensin ii", "ace inhibitor", "angiotensin receptor blocker", "juxtaglomerular", "aldosterone effect", "aliskiren", "bradykinin cough"],
    renderSvg: renderRaasPathwaySvg,
  },
  {
    id: "atlas_hpa_axes",
    title: "Hypothalamic–Pituitary Endocrine Feedback Axes (HPT · HPA · HPG)",
    caption: "Hypothalamic–pituitary feedback loops",
    description: "Three-column endocrine axis map for Thyroid (TRH–TSH–T3/T4), Cortisol (CRH–ACTH–Cortisol), and Gonadal (GnRH–LH/FSH–Sex Steroids) showing red negative feedback loops & classic disorders.",
    system: "Endocrine",
    kind: "diagram",
    usage: "teaching",
    tags: ["hypothalamus", "pituitary", "thyroid", "trh", "tsh", "cortisol", "crh", "acth", "cushing", "addison", "gnrh", "lh", "fsh", "kallmann", "leuprolide", "negative feedback", "hpa axis"],
    matchPhrases: ["hypothalamic-pituitary", "hpa axis", "negative feedback", "cushing disease", "addison disease", "primary hypothyroidism", "graves disease", "kallmann syndrome", "pulsatile gnrh", "leuprolide"],
    renderSvg: renderHpaAxesSvg,
  },
  {
    id: "atlas_coagulation",
    title: "Coagulation Cascade, Fibrinolysis & Anticoagulant Targets",
    caption: "Coagulation cascade and anticoagulants",
    description: "Intrinsic (aPTT: XII, XI, IX, VIII) and Extrinsic (PT/INR: TF, VII) pathways converging on Common (X, V, II, Fibrin) + tPA fibrinolysis, Heparin, LMWH, Warfarin, DOACs, and Hemophilia A/B.",
    system: "Hematology/Oncology",
    kind: "diagram",
    usage: "teaching",
    tags: ["coagulation", "clotting cascade", "warfarin", "heparin", "lmwh", "enoxaparin", "apixaban", "rivaroxaban", "dabigatran", "tpa", "alteplase", "hemophilia", "factor viii", "factor ix", "aptt", "pt", "inr", "antithrombin"],
    matchPhrases: ["coagulation cascade", "intrinsic pathway", "extrinsic pathway", "warfarin mechanism", "unfractionated heparin", "antithrombin iii", "hemophilia a", "hemophilia b", "factor xa inhibitor", "direct thrombin inhibitor", "fibrinolysis", "tissue plasminogen activator"],
    renderSvg: renderCoagulationCascadeSvg,
  },
  {
    id: "atlas_adrenal_steroids",
    title: "Adrenal Steroidogenesis & CAH Enzyme Deficiencies",
    caption: "Adrenal cortical steroidogenesis pathway",
    description: "Zona Glomerulosa (Aldosterone), Fasciculata (Cortisol), and Reticularis (Androgens) mapping 21-Hydroxylase (↓BP, ↑K+, virilization), 11β-Hydroxylase (↑BP, ↓K+, virilization), and 17α-Hydroxylase blocks.",
    system: "Endocrine",
    kind: "diagram",
    usage: "teaching",
    tags: ["adrenal", "steroidogenesis", "cah", "congenital adrenal hyperplasia", "21-hydroxylase", "11-beta-hydroxylase", "17-alpha-hydroxylase", "aldosterone", "cortisol", "zona glomerulosa", "zona fasciculata", "17-oh progesterone"],
    matchPhrases: ["congenital adrenal hyperplasia", "21-hydroxylase", "11-beta-hydroxylase", "11β-hydroxylase", "17-alpha-hydroxylase", "17α-hydroxylase", "adrenal steroidogenesis", "zona glomerulosa", "11-deoxycorticosterone"],
    renderSvg: renderAdrenalSteroidogenesisSvg,
  },
  {
    id: "atlas_arachidonic_acid",
    title: "Arachidonic Acid / Eicosanoid Pathway (PLA₂ · COX · 5-LOX)",
    caption: "Arachidonic acid and eicosanoid pathway",
    description: "Membrane phospholipids → PLA2 (Glucocorticoids) → Arachidonic acid → COX-1/2 (Aspirin/NSAIDs/Celecoxib → TXA2 & PGI2/PGE2) and 5-LOX (Zileuton → Leukotrienes / Montelukast).",
    system: "Pharmacology",
    kind: "diagram",
    usage: "teaching",
    tags: ["arachidonic acid", "eicosanoid", "prostaglandin", "thromboxane", "txa2", "pgi2", "leukotriene", "cox-1", "cox-2", "pla2", "phospholipase a2", "aspirin", "nsaid", "celecoxib", "zileuton", "montelukast"],
    matchPhrases: ["arachidonic acid", "phospholipase a2", "cyclooxygenase", "thromboxane a2", "prostacyclin", "5-lipoxygenase", "leukotriene", "zileuton", "montelukast", "celecoxib", "aspirin-exacerbated"],
    renderSvg: renderArachidonicAcidSvg,
  },
  {
    id: "atlas_brachial_plexus",
    title: "Brachial Plexus & Classic Upper Extremity Nerve Injuries",
    caption: "Brachial plexus roots, trunks, cords and branches",
    description: "C5–T1 roots → trunks → cords → Musculocutaneous, Axillary, Radial, Median, and Ulnar branches mapped to Erb-Duchenne, Klumpke, Wrist Drop, Winged Scapula, and Ulnar Claw.",
    system: "Neurology",
    kind: "diagram",
    usage: "teaching",
    tags: ["brachial plexus", "erb-duchenne", "klumpke", "waiter's tip", "wrist drop", "radial nerve", "median nerve", "ulnar nerve", "axillary nerve", "long thoracic", "winged scapula", "carpal tunnel", "claw hand"],
    matchPhrases: ["brachial plexus", "erb-duchenne", "erb palsy", "klumpke", "waiter's tip", "winged scapula", "long thoracic nerve", "saturday night palsy", "wrist drop", "ulnar claw", "carpal tunnel syndrome"],
    renderSvg: renderBrachialPlexusSvg,
  },
  {
    id: "atlas_autonomic_gpcr",
    title: "Autonomic & Endocrine GPCR Signaling (Gq · Gs · Gi)",
    caption: "GPCR second messenger pathways",
    description: "3-column comparison of Gq (α1, M1, M3, H1, V1 → IP3/DAG/Ca2+), Gs (β1, β2, D1, H2, V2 → ↑cAMP), and Gi (α2, M2, D2 → ↓cAMP), plus Cholera & Pertussis toxin effects.",
    system: "Pharmacology",
    kind: "diagram",
    usage: "teaching",
    tags: ["gpcr", "g-protein", "gq", "gs", "gi", "ip3", "dag", "camp", "adenylyl cyclase", "phospholipase c", "alpha-1", "beta-1", "beta-2", "muscarinic", "cholera toxin", "pertussis toxin"],
    matchPhrases: ["second messenger", "g-protein coupled", "gpcr", "ip3 and dag", "phospholipase c", "adenylyl cyclase", "gq receptor", "gs receptor", "gi receptor", "pertussis toxin", "cholera toxin"],
    renderSvg: renderAutonomicReceptorsSvg,
  },
  {
    id: "atlas_pharyngeal_arches",
    title: "Pharyngeal Arches & Pouches (Embryology & DiGeorge)",
    caption: "Pharyngeal arch and pouch derivatives",
    description: "Arches 1–4/6 (CN V, VII, IX, X, cartilage, muscles) and Pouches 1–4 (Middle ear, Tonsil, Thymus & Parathyroids) highlighting 22q11.2 DiGeorge Syndrome.",
    system: "Multisystem",
    kind: "diagram",
    usage: "teaching",
    tags: ["pharyngeal arch", "pharyngeal pouch", "branchial arch", "digeorge", "22q11", "thymus", "parathyroid", "treacher collins", "pierre robin", "embryology", "first arch", "third pouch", "fourth pouch"],
    matchPhrases: ["pharyngeal arch", "pharyngeal pouch", "branchial arch", "digeorge syndrome", "22q11", "treacher collins", "pierre robin", "3rd and 4th pharyngeal"],
    renderSvg: renderPharyngealArchesSvg,
  },
];

const cachedMediaItems = new Map<string, MediaItem>();

export function atlasEntryToMediaItem(entry: AtlasDiagramEntry): MediaItem {
  const hit = cachedMediaItems.get(entry.id);
  if (hit) return hit;

  const svg = entry.graphSpec ? renderGraphSvg(entry.graphSpec) : entry.renderSvg!();
  const item: MediaItem = {
    id: entry.id,
    title: entry.title,
    caption: entry.caption,
    description: entry.description,
    kind: entry.kind,
    system: entry.system,
    tags: entry.tags,
    origin: "generated_graph",
    sourceRef: "MQB Built-in High-Yield Atlas",
    attribution: "MQB Built-in High-Yield Medical Visual Atlas ($0 API)",
    dataUrl: svgToDataUrl(svg),
    width: entry.graphSpec ? 640 : 1000,
    height: entry.graphSpec ? 420 : 800,
    ...(entry.graphSpec ? { graphSpec: entry.graphSpec } : {}),
    usage: entry.usage,
    createdAt: 0,
  };
  cachedMediaItems.set(entry.id, item);
  return item;
}

export function getBuiltInAtlasMedia(id: string): MediaItem | undefined {
  const entry = BUILTIN_ATLAS.find((e) => e.id === id);
  if (entry) return atlasEntryToMediaItem(entry);
  const plate = parsePlateMediaId(id);
  return plate ? plateMediaItem(plate.plateId, plate.stateId, svgToDataUrl) : undefined;
}

export function isBuiltInAtlasId(id: string): boolean {
  return (id.startsWith("atlas_") && BUILTIN_ATLAS.some((e) => e.id === id)) || !!parsePlateMediaId(id);
}

/** Every organ plate state (normal and disease) as built-in Reservoir items; normal states are normal references. */
export function organPlateMediaItems(): MediaItem[] {
  return allPlateStates()
    .map(({ plate, state }) => plateMediaItem(plate.id, state.id, svgToDataUrl))
    .filter((m): m is MediaItem => !!m);
}

/** Returns user's saved Reservoir items merged with all 28 Built-In High-Yield Atlas diagrams (no duplicates). */
export async function listAllMediaWithAtlas(metadataOnly=false): Promise<MediaItem[]> {
  const saved = metadataOnly?await (await import("../db/qbankDb")).mediaCatalogue():await listMedia();
  const savedIds = new Set(saved.map((m) => m.id));
  const atlasItems = BUILTIN_ATLAS.filter((e) => !savedIds.has(e.id)).map(atlasEntryToMediaItem);
  const plates = organPlateMediaItems().filter((m) => !savedIds.has(m.id));
  return [...saved, ...atlasItems, ...plates];
}

/** Lazily persists a Built-In Atlas entry into IndexedDB when attached to a question or explicitly saved. */
export async function ensureAtlasInReservoir(entryOrId: AtlasDiagramEntry | string): Promise<MediaItem | null> {
  const entry = typeof entryOrId === "string" ? BUILTIN_ATLAS.find((e) => e.id === entryOrId) : entryOrId;
  if (!entry && typeof entryOrId === "string") {
    const plate = getBuiltInAtlasMedia(entryOrId);
    return plate ? saveMedia({ ...plate, createdAt: Date.now() }) : null;
  }
  if (!entry) return null;
  const item = { ...atlasEntryToMediaItem(entry), createdAt: Date.now() };
  return saveMedia(item);
}

/**
 * High-precision zero-token topic matcher that pairs a question/fact to the single best
 * Built-In Atlas diagram (or null if nothing is a strong clinical/pathway match).
 */
export function matchBestAtlasDiagram(input: {
  title?: string;
  fact?: string;
  stem?: string;
  testedConcept?: string;
  hiddenDiagnosis?: string;
  system?: OrganSystem;
  purpose: "exhibit" | "explanation";
}): AtlasDiagramEntry | null {
  const primaryText = [input.title, input.testedConcept, input.hiddenDiagnosis, input.fact]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const fullText = `${primaryText} ${(input.stem ?? "").slice(0, 500).toLowerCase()}`;
  if (!fullText.trim()) return null;

  let best: { entry: AtlasDiagramEntry; score: number } | null = null;
  for (const entry of BUILTIN_ATLAS) {
    if (input.purpose === "exhibit" && entry.usage === "teaching") continue;

    let score = 0;
    let phraseHits = 0;
    for (const phrase of entry.matchPhrases) {
      const p = phrase.toLowerCase();
      if (primaryText.includes(p)) {
        score += 10;
        phraseHits++;
      } else if (fullText.includes(p)) {
        score += 6;
        phraseHits++;
      }
    }

    let tagHits = 0;
    for (const tag of entry.tags) {
      const t = tag.toLowerCase();
      if (t.length < 3) continue;
      if (primaryText.includes(t)) {
        score += t.includes(" ") ? 5 : 2.5;
        tagHits++;
      }
    }

    if (input.system && entry.system === input.system && score > 0) {
      score += 2;
    }

    // Strict precision gate: must have at least 1 strong canonical phrase OR 3+ distinct keyword hits
    if ((phraseHits >= 1 && score >= 8) || tagHits >= 3) {
      if (!best || score > best.score) best = { entry, score };
    }
  }

  return best?.entry ?? null;
}
