// Archetype-matched golden MedicalDiagramSpec examples for Stage 1 medical diagram planning.
// Injecting ONE concise, archetype-matched golden spec keeps prompt tokens low while giving the LLM
// an exact First Aid blueprint for roles, compartments, rate-limiting markers, drug T-bars, and embedded graphs.

import type { OrganSystem } from "../types";
import type { DiagramArchetype, MedicalDiagramSpec } from "./svgAutoLayout";

export const GOLDEN_EXAMPLES: Record<DiagramArchetype, MedicalDiagramSpec> = {
  pathway: {
    title: "Heme Synthesis & Porphyrias",
    archetype: "pathway",
    compartments: [
      { id: "c1", label: "Mitochondria", style: "double", fill: "#fffbeb", stroke: "#d97706" },
      { id: "c2", label: "Cytosol", style: "region", fill: "#eff6ff", stroke: "#2563eb" },
    ],
    nodes: [
      { id: "n1", text: "Glycine +\nSuccinyl-CoA", role: "substrate", compartment: "c1" },
      { id: "n2", text: "δ-ALA", role: "intermediate", compartment: "c1" },
      { id: "n3", text: "Porphobilinogen", role: "intermediate", compartment: "c2" },
      { id: "n4", text: "Uroporphyrinogen III", role: "intermediate", compartment: "c2" },
      { id: "n5", text: "Protoporphyrin IX", role: "intermediate", compartment: "c1" },
      { id: "n6", text: "Heme", role: "product", compartment: "c1" },
      { id: "n7", text: "ALA Synthase", role: "ratelimiting", compartment: "c1", badge: "RLS" },
      { id: "n8", text: "Vit B₆", role: "cofactor", compartment: "c1" },
      { id: "n9", text: "Lead (Pb²⁺)", role: "toxin", compartment: "c2" },
      { id: "n10", text: "AIP\n(PBG deaminase ↓)", role: "disease", compartment: "c2" },
      { id: "n11", text: "PCT\n(UROD ↓)", role: "disease", compartment: "c2" },
      { id: "n12", text: "Pearl: Heme/hemin & glucose inhibit ALA synthase; AIP = painful abdomen + neuropsych + port-wine urine (no photosensitivity).", role: "pearl" },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n2", type: "arrow", label: "ALA synthase" },
      { id: "e2", from: "n2", to: "n3", type: "arrow", label: "ALA dehydratase" },
      { id: "e3", from: "n3", to: "n4", type: "arrow", label: "PBG deaminase" },
      { id: "e4", from: "n4", to: "n5", type: "arrow", label: "UROD → Copro" },
      { id: "e5", from: "n5", to: "n6", type: "arrow", label: "Ferrochelatase (+Fe²⁺)" },
      { id: "e6", from: "n7", to: "e1", type: "line" },
      { id: "e7", from: "n8", to: "e1", type: "arrow" },
      { id: "e8", from: "n9", to: "e2", type: "inhibit" },
      { id: "e9", from: "n9", to: "e5", type: "inhibit" },
      { id: "e10", from: "n10", to: "e3", type: "inhibit" },
      { id: "e11", from: "n11", to: "e4", type: "inhibit" },
      { id: "e12", from: "n6", to: "e1", type: "inhibit", dashed: true, curve: true, sign: "-" },
    ],
  },

  cycle: {
    title: "Urea Cycle & Hyperammonemia",
    archetype: "cycle",
    compartments: [{ id: "c1", label: "Hepatocyte (Mitochondria ↔ Cytosol)", style: "region", fill: "#fffbeb", stroke: "#d97706" }],
    nodes: [
      { id: "n1", text: "Carbamoyl\nPhosphate", role: "intermediate", placement: "ring" },
      { id: "n2", text: "Citrulline", role: "intermediate", placement: "ring" },
      { id: "n3", text: "Argininosuccinate", role: "intermediate", placement: "ring" },
      { id: "n4", text: "Arginine", role: "intermediate", placement: "ring" },
      { id: "n5", text: "Ornithine", role: "intermediate", placement: "ring" },
      { id: "n6", text: "CO₂ + NH₄⁺", role: "substrate" },
      { id: "n7", text: "N-Acetylglutamate", role: "cofactor" },
      { id: "n8", text: "OTC Deficiency\n(↑ Orotic acid)", role: "disease" },
      { id: "n9", text: "Aspartate", role: "substrate" },
      { id: "n10", text: "Fumarate", role: "product" },
      { id: "n11", text: "Urea (excreted)", role: "product" },
      { id: "n12", text: "Pearl: CPS-I (mitochondria, RLS) requires N-acetylglutamate; OTC deficiency is X-linked recessive with ↑ orotic acid and no megaloblastic anemia.", role: "pearl" },
    ],
    edges: [
      { id: "e1", from: "n6", to: "n1", type: "arrow", label: "CPS-I (RLS)" },
      { id: "e2", from: "n7", to: "e1", type: "dashed", sign: "+" },
      { id: "e3", from: "n1", to: "n2", type: "arrow", label: "OTC" },
      { id: "e4", from: "n5", to: "n2", type: "arrow" },
      { id: "e5", from: "n8", to: "e3", type: "inhibit" },
      { id: "e6", from: "n2", to: "n3", type: "arrow", label: "ASS (+ATP)" },
      { id: "e7", from: "n9", to: "e6", type: "arrow" },
      { id: "e8", from: "n3", to: "n4", type: "arrow", label: "ASL" },
      { id: "e9", from: "n4", to: "n10", type: "arrow" },
      { id: "e10", from: "n4", to: "n5", type: "arrow", label: "Arginase" },
      { id: "e11", from: "n4", to: "n11", type: "arrow" },
    ],
  },

  epithelial_cell: {
    title: "Thick Ascending Limb (TAL) Transport",
    archetype: "epithelial_cell",
    compartments: [
      { id: "c1", label: "Tubular Lumen (Urine)", zone: "lumen", fill: "#eff6ff", stroke: "#2563eb" },
      { id: "c2", label: "TAL Epithelial Cell", zone: "cell", fill: "#fffbeb", stroke: "#d97706" },
      { id: "c3", label: "Blood / Interstitium", zone: "blood", fill: "#fef2f2", stroke: "#dc2626" },
    ],
    nodes: [
      { id: "n1", text: "Na⁺, K⁺, 2Cl⁻", role: "substrate", compartment: "c1", placement: "lumen" },
      { id: "n2", text: "Loop Diuretics\n(Furosemide)", role: "drug", compartment: "c1", placement: "lumen" },
      { id: "n3", text: "Paracellular\nCa²⁺ & Mg²⁺", role: "substrate", compartment: "c1", placement: "lumen" },
      { id: "n4", text: "NKCC2", shape: "transporter", placement: "apical" },
      { id: "n5", text: "ROMK (K⁺)", shape: "channel", placement: "apical" },
      { id: "n6", text: "Intracellular\nNa⁺, K⁺, Cl⁻", role: "intermediate", compartment: "c2" },
      { id: "n7", text: "Na⁺/K⁺-ATPase", shape: "pump", placement: "basolateral" },
      { id: "n8", text: "Cl⁻ Channel", shape: "channel", placement: "basolateral" },
      { id: "n9", text: "Reabsorbed\nNa⁺, Cl⁻, Ca²⁺", role: "product", compartment: "c3", placement: "blood" },
      { id: "n10", text: "Pearl: Impermeable to H₂O (diluting segment); ROMK K⁺ back-diffusion creates lumen-positive potential driving paracellular Ca²⁺/Mg²⁺ reabsorption (Loops Lose Ca²⁺).", role: "pearl" },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n4", type: "arrow" },
      { id: "e2", from: "n4", to: "n6", type: "arrow" },
      { id: "e3", from: "n2", to: "n4", type: "inhibit" },
      { id: "e4", from: "n6", to: "n5", type: "arrow", label: "K⁺ leak" },
      { id: "e5", from: "n5", to: "n1", type: "arrow", label: "+ lumen" },
      { id: "e6", from: "n6", to: "n7", type: "arrow", label: "3Na⁺ out" },
      { id: "e7", from: "n7", to: "n9", type: "arrow" },
      { id: "e8", from: "n6", to: "n8", type: "arrow", label: "Cl⁻" },
      { id: "e9", from: "n8", to: "n9", type: "arrow" },
      { id: "e10", from: "n3", to: "n9", type: "dashed", label: "paracellular" },
    ],
  },

  comparison_panels: {
    title: "Gram-Positive vs Gram-Negative Cell Wall",
    archetype: "comparison_panels",
    compartments: [
      { id: "p1", label: "Gram-Positive (Purple)", style: "solid", fill: "#f5f3ff", stroke: "#7c3aed" },
      { id: "p2", label: "Gram-Negative (Pink)", style: "solid", fill: "#fdf2f8", stroke: "#db2777" },
    ],
    nodes: [
      { id: "n1", text: "Thick Peptidoglycan\n+ Teichoic / Lipoteichoic Acid", role: "substrate", compartment: "p1" },
      { id: "n2", text: "Plasma Membrane\n(No outer membrane)", role: "intermediate", compartment: "p1" },
      { id: "n3", text: "Vancomycin\n(binds D-Ala-D-Ala)", role: "drug", compartment: "p1" },
      { id: "n4", text: "Outer Membrane\n(LPS / Lipid A + Porins)", role: "substrate", compartment: "p2" },
      { id: "n5", text: "Periplasmic Space\n(Thin Peptidoglycan + β-Lactamases)", role: "intermediate", compartment: "p2" },
      { id: "n6", text: "Inner Plasma Membrane", role: "intermediate", compartment: "p2" },
      { id: "n7", text: "Polymyxins / Colistin\n(disrupt outer membrane)", role: "drug", compartment: "p2" },
      { id: "n8", text: "Pearl: Lipid A (endotoxin) triggers TLR4 → TNF-α, IL-1, NO (fever & septic shock); Teichoic acid induces TNF-α & IL-1 in Gram-positives.", role: "pearl" },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n2", type: "line" },
      { id: "e2", from: "n3", to: "n1", type: "inhibit" },
      { id: "e3", from: "n4", to: "n5", type: "line" },
      { id: "e4", from: "n5", to: "n6", type: "line" },
      { id: "e5", from: "n7", to: "n4", type: "inhibit" },
    ],
  },

  synapse: {
    title: "Neuromuscular Junction & Clinical Disorders",
    archetype: "synapse",
    compartments: [
      { id: "c1", label: "Presynaptic Motor Neuron Terminal", style: "region", fill: "#eff6ff", stroke: "#2563eb" },
      { id: "c2", label: "Synaptic Cleft", style: "region", fill: "#f8fafc", stroke: "#64748b" },
      { id: "c3", label: "Postsynaptic Muscle Motor End Plate", style: "region", fill: "#fffbeb", stroke: "#d97706" },
    ],
    nodes: [
      { id: "n1", text: "Voltage-Gated\nCa²⁺ Channel", shape: "channel", compartment: "c1" },
      { id: "n2", text: "Lambert-Eaton\n(Presynaptic Ca²⁺ Ab)", role: "disease", compartment: "c1" },
      { id: "n3", text: "ACh Vesicles\n(SNARE Fusion)", role: "intermediate", compartment: "c1" },
      { id: "n4", text: "Botulinum Toxin\n(Cleaves SNARE)", role: "toxin", compartment: "c1" },
      { id: "n5", text: "ACh in Cleft", role: "signal", compartment: "c2" },
      { id: "n6", text: "AChE Breakdown", role: "enzyme", compartment: "c2" },
      { id: "n7", text: "Neostigmine /\nPyridostigmine", role: "drug", compartment: "c2" },
      { id: "n8", text: "Nicotinic AChR\n(Na⁺/K⁺ Channel)", shape: "receptor", compartment: "c3" },
      { id: "n9", text: "Myasthenia Gravis\n(Postsynaptic nAChR Ab)", role: "disease", compartment: "c3" },
      { id: "n10", text: "End Plate\nDepolarization", role: "product", compartment: "c3" },
      { id: "n11", text: "Pearl: MG worsens with use (ptosis/diplopia, thymoma); LEMS improves with use (proximal weakness, small cell lung cancer).", role: "pearl" },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n3", type: "arrow", label: "Ca²⁺ influx" },
      { id: "e2", from: "n2", to: "n1", type: "inhibit" },
      { id: "e3", from: "n4", to: "n3", type: "inhibit" },
      { id: "e4", from: "n3", to: "n5", type: "arrow", label: "Exocytosis" },
      { id: "e5", from: "n5", to: "n6", type: "arrow" },
      { id: "e6", from: "n7", to: "n6", type: "inhibit" },
      { id: "e7", from: "n5", to: "n8", type: "arrow" },
      { id: "e8", from: "n9", to: "n8", type: "inhibit" },
      { id: "e9", from: "n8", to: "n10", type: "arrow", label: "Na⁺ influx" },
    ],
  },

  composite: {
    title: "Ventricular Action Potential & Antiarrhythmics",
    archetype: "composite",
    compartments: [{ id: "c1", label: "Ion Channels & Class I / III Targets", style: "solid", fill: "#f8fafc", stroke: "#475569" }],
    nodes: [
      {
        id: "g1",
        text: "Ventricular AP (Class IA Effect)",
        shape: "graph",
        graph: {
          kind: "action_potential",
          title: "Ventricular Myocyte AP (Class IA)",
          cellType: "ventricular",
          overlay: "class_ia",
          overlayLabel: "Class IA (Quinidine / Procainamide)",
          labelPhases: true,
        },
      },
      { id: "n1", text: "Phase 0: Fast Na⁺ Influx\n(Upstroke slope)", role: "substrate", compartment: "c1" },
      { id: "n2", text: "Class I Na⁺ Blockers\n(IC > IA > IB slope ↓)", role: "drug", compartment: "c1" },
      { id: "n3", text: "Phase 2: L-Type Ca²⁺ Influx\nvs K⁺ Efflux (Plateau)", role: "intermediate", compartment: "c1" },
      { id: "n4", text: "Phase 3: Delayed K⁺ Efflux\n(Repolarization)", role: "intermediate", compartment: "c1" },
      { id: "n5", text: "Class IA & Class III\n(K⁺ Block → ↑ APD & ↑ QT)", role: "drug", compartment: "c1" },
      { id: "n6", text: "Pearl: Class IA & III prolong APD/ERP and QT interval → risk of Torsades de Pointes (treat with IV MgSO₄).", role: "pearl" },
    ],
    edges: [
      { id: "e1", from: "n1", to: "n3", type: "arrow" },
      { id: "e2", from: "n3", to: "n4", type: "arrow" },
      { id: "e3", from: "n2", to: "n1", type: "inhibit" },
      { id: "e4", from: "n5", to: "n4", type: "inhibit" },
    ],
  },
};

/**
 * Heuristically picks the best First Aid layout archetype for a medical diagram prompt.
 * Used both to select the matching golden few-shot example and as a hint for Stage 1 planning.
 */
export function classifyDiagramArchetype(topic: string, system?: OrganSystem): DiagramArchetype {
  const t = `${topic} ${system ?? ""}`.toLowerCase();

  // Quantitative curves/waveforms paired with mechanism → composite
  if (
    /\b(action\s+potential|pv\s*loop|pressure[- ]volume|wiggers|flow[- ]volume|spirom|spirogram|jvp|jugular\s+venous|michaelis|lineweaver|oxygen[- ]?h(?:b|emoglobin)|dissociation\s+curve|starling|compliance\s+curve|antiarrhythmic|pharmacokinetic|pk\s+curve|ecg|ekg|kaplan[- ]?meier|roc\s+curve|forest\s+plot|acid[- ]?base\s+nomogram|davenport|tf\/p|tubular\s+fluid)\b/.test(
      t,
    )
  ) {
    return "composite";
  }

  // Explicit structural comparison topics (Gram+/-, Hypersensitivity I-IV, G-protein subtypes, multi-panel)
  if (
    /\b(gram[- ]?positive|gram[- ]?negative|hypersensitivity|type\s+i\b.*\btype\s+ii|gs\b.*\bgi\b.*\bgq|g[- ]?protein\s+subtypes|nephritic\s+vs\s+nephrotic|crohn|ulcerative\s+colitis|upper\s+vs\s+lower|umn\s+vs\s+lmn|side[- ]by[- ]side|two[- ]panel|four[- ]panel)\b/.test(
      t,
    )
  ) {
    return "comparison_panels";
  }

  // Epithelial / membrane transport cells
  if (
    /\b(parietal\s+cell|thyroid\s+follicular|follicular\s+cell|thick\s+ascending|proximal\s+(?:convoluted\s+)?tubule|distal\s+(?:convoluted\s+)?tubule|collecting\s+duct|principal\s+cell|intercalated\s+cell|nephron\s+tubule|renal\s+tubule|epithelial\s+(?:cell|transport)|enterocyte|pancreatic\s+(?:β|beta)[- ]?cell|insulin\s+secretion|apical|basolateral|nkcc2|ncc|enac|sglt|h\+\/k\+|proton\s+pump)\b/.test(
      t,
    )
  ) {
    return "epithelial_cell";
  }

  // Synapses / neuro-effector junctions / immune cell-to-cell synapses
  if (
    /\b(synapse|synaptic|neuromuscular\s+junction|nmj|myasthenia|lambert[- ]?eaton|botulinum|antigen\s+presentation|immunologic(?:al)?\s+synapse|mhc\b.*\btcr|t[- ]?cell\s+activation|b[- ]?cell\s+activation|co[- ]?stimulation|cd28|b7|cd40|motor\s+end\s+plate)\b/.test(
      t,
    )
  ) {
    return "synapse";
  }

  // Generic side-by-side comparison fallback
  if (/\b(vs\.?|versus|compar(?:e|ison))\b/.test(t)) {
    return "comparison_panels";
  }

  // Cyclic metabolic pathways
  if (
    /\b(tca\s+cycle|citric\s+acid\s+cycle|krebs\s+cycle|urea\s+cycle|cori\s+cycle|cahill\s+cycle|glucose[- ]alanine\s+cycle|folate.*b12|homocysteine\s+methylation|one[- ]carbon|methionine\s+cycle|calvin\s+cycle|cell\s+cycle|menstrual\s+cycle)\b/.test(
      t,
    )
  ) {
    return "cycle";
  }

  return "pathway";
}

export function selectGoldenExample(
  topic: string,
  system?: OrganSystem,
  archetypeHint?: DiagramArchetype,
): { archetype: DiagramArchetype; example: MedicalDiagramSpec } {
  const archetype = archetypeHint ?? classifyDiagramArchetype(topic, system);
  return { archetype, example: GOLDEN_EXAMPLES[archetype] };
}
