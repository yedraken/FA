// Curated bank of 17 high-yield First Aid USMLE Step 1 biochemical pathways in reaction-centric IR.
// Deterministic, 100% medically verified, zero AI cost, and supports focus-term highlighting & blind study lenses.

import type { BiochemPathwaySpec } from "./biochemPathway";

export interface CanonicalPathwayEntry {
  id: string;
  /** Names of the pathway itself */
  aliases: string[];
  /** Enzymes, drugs and diseases in it. They turn up in other topics too, so on their own they only count when the prompt is about little else. */
  parts: string[];
  spec: BiochemPathwaySpec;
}

export const CANONICAL_PATHWAYS: CanonicalPathwayEntry[] = [
  // 1. Glycolysis & Gluconeogenesis
  {
    id: "glycolysis_gluconeogenesis",
    aliases: ["glycolysis", "gluconeogenesis", "embden-meyerhof"],
    parts: ["pfk-1", "pfk1", "phosphofructokinase", "pyruvate kinase", "hexokinase", "glucokinase", "fructose-2,6-bisphosphate", "pepck", "pyruvate carboxylase"],
    spec: {
      id: "glycolysis_gluconeogenesis",
      title: "Glycolysis & Gluconeogenesis",
      subtitle: "Glycolysis runs down on the right; gluconeogenesis bypasses its three irreversible steps on the left",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "cyto", label: "Cytosol", kind: "cytosol" },
        { id: "mito", label: "Mitochondria (PC Bypass)", kind: "mitochondria" },
      ],
      metabolites: [
        { id: "glc", name: "Glucose", compartment: "cyto", role: "substrate" },
        { id: "g6p", name: "Glucose-6-P", compartment: "cyto", role: "intermediate" },
        { id: "f6p", name: "Fructose-6-P", compartment: "cyto", role: "intermediate" },
        { id: "f16bp", name: "Fructose-1,6-BP", compartment: "cyto", role: "intermediate" },
        { id: "dhap", name: "DHAP / G3P", compartment: "cyto", role: "intermediate" },
        { id: "bpg13", name: "1,3-BPG", compartment: "cyto", role: "intermediate" },
        { id: "pep", name: "Phosphoenolpyruvate (PEP)", compartment: "cyto", role: "intermediate" },
        { id: "pyr", name: "Pyruvate", compartment: "cyto", role: "product" },
        { id: "oaa", name: "Oxaloacetate (OAA)", compartment: "mito", role: "branch" },
      ],
      reactions: [
        {
          id: "r1",
          from: ["glc"],
          to: ["g6p"],
          enzyme: "Hexokinase / Glucokinase",
          compartment: "cyto",
          cofactorsIn: ["ATP"],
          byproductsOut: ["ADP"],
          activators: ["Insulin (Glucokinase)"],
          inhibitors: ["G6P (Hexokinase)", "F6P (Glucokinase)"],
        },
        {
          id: "r2",
          from: ["g6p"],
          to: ["f6p"],
          enzyme: "Phosphoglucose isomerase",
          reversible: true,
          compartment: "cyto",
        },
        {
          id: "r3",
          from: ["f6p"],
          to: ["f16bp"],
          enzyme: "PFK-1",
          rateLimiting: true,
          compartment: "cyto",
          cofactorsIn: ["ATP"],
          byproductsOut: ["ADP"],
          activators: ["AMP", "F-2,6-BP"],
          inhibitors: ["ATP", "Citrate"],
        },
        {
          id: "r4",
          from: ["f16bp"],
          to: ["dhap"],
          enzyme: "Aldolase A",
          reversible: true,
          compartment: "cyto",
        },
        {
          id: "r5",
          from: ["dhap"],
          to: ["bpg13"],
          enzyme: "GAPDH",
          reversible: true,
          compartment: "cyto",
          cofactorsIn: ["NAD⁺", "Pi"],
          byproductsOut: ["NADH"],
        },
        {
          id: "r6",
          from: ["bpg13"],
          to: ["pep"],
          enzyme: "PGK → Enolase",
          reversible: true,
          compartment: "cyto",
          byproductsOut: ["ATP"],
          inhibitors: ["Fluoride (Enolase)"],
        },
        {
          id: "r7",
          from: ["pep"],
          to: ["pyr"],
          enzyme: "Pyruvate Kinase",
          compartment: "cyto",
          cofactorsIn: ["ADP"],
          byproductsOut: ["ATP"],
          activators: ["F-1,6-BP (feed-forward)"],
          inhibitors: ["ATP", "Alanine", "Glucagon"],
          deficiencies: ["PK deficiency (hemolytic anemia)"],
        },
        {
          id: "r8",
          from: ["pyr"],
          to: ["oaa"],
          enzyme: "Pyruvate Carboxylase",
          compartment: "mito",
          cofactorsIn: ["Biotin (B₇)", "ATP", "CO₂"],
          activators: ["Acetyl-CoA"],
        },
        {
          id: "r9",
          from: ["oaa"],
          to: ["pep"],
          enzyme: "PEPCK (Bypass)",
          compartment: "cyto",
          cofactorsIn: ["GTP"],
          byproductsOut: ["GDP", "CO₂"],
        },
        {
          id: "r10",
          from: ["f16bp"],
          to: ["f6p"],
          enzyme: "Fructose-1,6-Bisphosphatase",
          rateLimiting: true,
          compartment: "cyto",
          cofactorsIn: ["H₂O"],
          byproductsOut: ["Pi"],
          inhibitors: ["F-2,6-BP", "AMP"],
        },
        {
          id: "r11",
          from: ["g6p"],
          to: ["glc"],
          enzyme: "Glucose-6-Phosphatase (Liver ER)",
          compartment: "cyto",
          cofactorsIn: ["H₂O"],
          byproductsOut: ["Pi"],
          deficiencies: ["Von Gierke disease (GSD I)"],
          note: "Absent in muscle",
        },
      ],
      pearls: [
        "PFK-1 is the rate-limiting step of glycolysis; Fructose-1,6-bisphosphatase is the reciprocal RLS of gluconeogenesis (inhibited by F-2,6-BP).",
        "Fasting (Glucagon ↑ cAMP ↑ PKA) phosphorylates PFK-2/FBPase-2 → ↓ F-2,6-BP → inhibits glycolysis and stimulates gluconeogenesis.",
        "Gluconeogenesis bypasses Pyruvate Kinase via Pyruvate Carboxylase (Mitochondria, requires Biotin + Acetyl-CoA) → PEPCK (Cytosol, requires GTP).",
      ],
      tags: ["glycolysis", "gluconeogenesis", "pfk-1", "pyruvate kinase", "pepck", "biochemistry"],
    },
  },

  // 2. TCA (Citric Acid / Krebs) Cycle
  {
    id: "tca_cycle",
    aliases: ["tca cycle", "citric acid cycle", "krebs", "tricarboxylic acid"],
    parts: ["isocitrate dehydrogenase", "alpha-ketoglutarate dehydrogenase", "succinate dehydrogenase", "pyruvate dehydrogenase"],
    spec: {
      id: "tca_cycle",
      title: "TCA (Citric Acid / Krebs) Cycle",
      subtitle: "Mitochondrial matrix · Per Acetyl-CoA: 3 NADH, 1 FADH₂, 1 GTP, 2 CO₂ (≈ 10 ATP)",
      system: "Biochemistry",
      layout: "cycle",
      compartments: [{ id: "mito", label: "Mitochondrial Matrix", kind: "mitochondria" }],
      metabolites: [
        { id: "cit", name: "Citrate (6C)", role: "intermediate" },
        { id: "isocit", name: "Isocitrate (6C)", role: "intermediate" },
        { id: "akg", name: "α-Ketoglutarate (5C)", role: "intermediate" },
        { id: "succcoa", name: "Succinyl-CoA (4C)", role: "intermediate" },
        { id: "succ", name: "Succinate (4C)", role: "intermediate" },
        { id: "fum", name: "Fumarate (4C)", role: "intermediate" },
        { id: "mal", name: "Malate (4C)", role: "intermediate" },
        { id: "oaa", name: "Oxaloacetate (4C)", role: "intermediate" },
        { id: "accoa", name: "Acetyl-CoA (2C)", role: "entry", ring: "branch" },
      ],
      reactions: [
        {
          id: "t1",
          from: ["oaa", "accoa"],
          to: ["cit"],
          enzyme: "Citrate synthase",
          inhibitors: ["ATP"],
        },
        { id: "t2", from: ["cit"], to: ["isocit"], enzyme: "Aconitase", inhibitors: ["Fluoroacetate"] },
        {
          id: "t3",
          from: ["isocit"],
          to: ["akg"],
          enzyme: "Isocitrate DH",
          rateLimiting: true,
          byproductsOut: ["NADH", "CO₂"],
          activators: ["ADP", "Ca²⁺"],
          inhibitors: ["ATP", "NADH"],
        },
        {
          id: "t4",
          from: ["akg"],
          to: ["succcoa"],
          enzyme: "α-KG Dehydrogenase",
          cofactorsIn: ["B₁, B₂, B₃, B₅, Lipoate"],
          byproductsOut: ["NADH", "CO₂"],
          inhibitors: ["Arsenic (lipoic acid)", "Succinyl-CoA", "NADH"],
        },
        {
          id: "t5",
          from: ["succcoa"],
          to: ["succ"],
          enzyme: "Succinyl-CoA synthetase",
          byproductsOut: ["GTP (ATP)"],
        },
        {
          id: "t6",
          from: ["succ"],
          to: ["fum"],
          enzyme: "Succinate DH (Complex II)",
          byproductsOut: ["FADH₂"],
        },
        { id: "t7", from: ["fum"], to: ["mal"], enzyme: "Fumarase", cofactorsIn: ["H₂O"] },
        { id: "t8", from: ["mal"], to: ["oaa"], enzyme: "Malate DH", byproductsOut: ["NADH"] },
      ],
      pearls: [
        "Isocitrate dehydrogenase is the primary rate-limiting enzyme of the TCA cycle (activated by ADP/Ca²⁺, inhibited by ATP/NADH).",
        "α-KG dehydrogenase shares the exact same 5 cofactors as PDH and BCKDH: Thiamine (B₁), Lipoic acid, CoA (B₅), FAD (B₂), NAD⁺ (B₃).",
        "Succinate dehydrogenase is embedded in the inner mitochondrial membrane as Complex II of the ETC.",
      ],
      tags: ["tca", "krebs", "citric acid cycle", "mitochondria", "biochemistry"],
    },
  },

  // 3. Urea Cycle & Hyperammonemia (2-compartment Split Cycle!)
  {
    id: "urea_cycle",
    aliases: ["urea cycle"],
    parts: ["hyperammonemia", "ornithine transcarbamylase", "otc deficiency", "carbamoyl phosphate synthetase", "cps-1", "cps1", "n-acetylglutamate", "argininosuccinate", "arginase"],
    spec: {
      id: "urea_cycle",
      title: "Urea Cycle & Hyperammonemia",
      subtitle: "Two-compartment hepatocyte cycle: Mitochondria (CPS-I, OTC) ↔ Cytosol (ASS, ASL, Arginase)",
      system: "Biochemistry",
      layout: "split_cycle",
      compartments: [
        { id: "mito", label: "Mitochondria", kind: "mitochondria" },
        { id: "cyto", label: "Cytosol", kind: "cytosol" },
      ],
      metabolites: [
        { id: "cp", name: "Carbamoyl Phosphate", compartment: "mito", role: "intermediate" },
        { id: "cit", name: "Citrulline", compartment: "cyto", role: "intermediate" },
        { id: "ags", name: "Argininosuccinate", compartment: "cyto", role: "intermediate" },
        { id: "arg", name: "Arginine", compartment: "cyto", role: "intermediate" },
        { id: "orn", name: "Ornithine", compartment: "mito", role: "intermediate" },
        { id: "nh4", name: "CO₂ + NH₄⁺", compartment: "mito", role: "entry", ring: "branch" },
        { id: "asp", name: "Aspartate", compartment: "cyto", role: "entry", ring: "branch" },
        { id: "fum", name: "Fumarate (→ TCA)", compartment: "cyto", role: "exit", ring: "branch" },
        { id: "urea", name: "Urea (Excreted)", compartment: "cyto", role: "exit", ring: "branch" },
      ],
      reactions: [
        {
          id: "u0",
          from: ["nh4"],
          to: ["cp"],
          enzyme: "CPS-I",
          rateLimiting: true,
          compartment: "mito",
          cofactorsIn: ["2 ATP"],
          activators: ["N-Acetylglutamate (obligate)"],
          deficiencies: ["CPS-I def (↑ NH₃, normal orotic acid)"],
        },
        {
          id: "u1",
          from: ["cp", "orn"],
          to: ["cit"],
          enzyme: "Ornithine Transcarbamylase (OTC)",
          compartment: "mito",
          deficiencies: ["OTC def (X-linked, ↑ orotic acid, ↑ NH₃)"],
        },
        {
          id: "u2",
          from: ["cit", "asp"],
          to: ["ags"],
          enzyme: "Argininosuccinate Synthetase",
          compartment: "cyto",
          cofactorsIn: ["ATP"],
          byproductsOut: ["AMP + PPi"],
          deficiencies: ["Citrullinemia"],
        },
        {
          id: "u3",
          from: ["ags"],
          to: ["arg", "fum"],
          enzyme: "Argininosuccinate Lyase",
          compartment: "cyto",
        },
        {
          id: "u4",
          from: ["arg"],
          to: ["orn", "urea"],
          enzyme: "Arginase",
          compartment: "cyto",
          cofactorsIn: ["H₂O"],
          deficiencies: ["Argininemia (mild ↑ NH₃, spastic diplegia)"],
        },
      ],
      pearls: [
        "OTC deficiency (most common urea cycle disorder, X-linked recessive): excess carbamoyl-P shunts to pyrimidine synthesis → ↑↑ orotic acid in blood/urine, ↑ NH₃, ↓ BUN, NO megaloblastic anemia.",
        "N-Acetylglutamate (NAG) is an obligate allosteric activator of CPS-I; NAG synthase deficiency mimics CPS-I deficiency (↑ NH₃, normal orotic acid).",
        "Two nitrogens in urea come from free NH₄⁺ (via CPS-I) and Aspartate (via ASS).",
      ],
      tags: ["urea cycle", "otc deficiency", "hyperammonemia", "cps-1", "orotic acid", "biochemistry"],
    },
  },

  // 4. Heme Synthesis & Porphyrias
  {
    id: "heme_synthesis",
    aliases: ["heme synthesis", "haem synthesis", "porphyria", "acute intermittent porphyria", "porphyria cutanea tarda", "lead poisoning heme"],
    parts: ["ala synthase", "ala dehydratase", "pbg deaminase", "porphobilinogen", "uroporphyrinogen", "ferrochelatase"],
    spec: {
      id: "heme_synthesis",
      title: "Heme Synthesis & Porphyrias",
      subtitle: "Starts & finishes in Mitochondria; intermediate ring assembly in Cytosol",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "mito1", label: "Mitochondria (Initiation)", kind: "mitochondria" },
        { id: "cyto", label: "Cytosol", kind: "cytosol" },
        { id: "mito2", label: "Mitochondria (Completion)", kind: "mitochondria" },
      ],
      metabolites: [
        { id: "gly", name: "Glycine + Succinyl-CoA", compartment: "mito1", role: "substrate" },
        { id: "ala", name: "δ-Aminolevulinic Acid (ALA)", compartment: "mito1", role: "intermediate" },
        { id: "pbg", name: "Porphobilinogen (PBG)", compartment: "cyto", role: "intermediate" },
        { id: "hmb", name: "Hydroxymethylbilane", compartment: "cyto", role: "intermediate" },
        { id: "uro", name: "Uroporphyrinogen III", compartment: "cyto", role: "intermediate" },
        { id: "copro", name: "Coproporphyrinogen III", compartment: "cyto", role: "intermediate" },
        { id: "proto", name: "Protoporphyrin IX", compartment: "mito2", role: "intermediate" },
        { id: "heme", name: "Heme", compartment: "mito2", role: "product" },
      ],
      reactions: [
        {
          id: "h1",
          from: ["gly"],
          to: ["ala"],
          enzyme: "ALA Synthase",
          rateLimiting: true,
          compartment: "mito1",
          cofactorsIn: ["Vitamin B₆ (PLP)"],
          inhibitors: ["Heme / Hemin", "Glucose"],
          deficiencies: ["X-linked sideroblastic anemia (ringed sideroblasts)"],
          feedbackFrom: ["heme"],
          feedbackSign: "-",
        },
        {
          id: "h2",
          from: ["ala"],
          to: ["pbg"],
          enzyme: "ALA Dehydratase",
          compartment: "cyto",
          inhibitors: ["Lead (Pb²⁺)"],
        },
        {
          id: "h3",
          from: ["pbg"],
          to: ["hmb"],
          enzyme: "Porphobilinogen Deaminase",
          compartment: "cyto",
          deficiencies: ["Acute Intermittent Porphyria (AIP: 5 Ps, NO photosensitivity)"],
        },
        {
          id: "h4",
          from: ["hmb"],
          to: ["uro"],
          enzyme: "Uroporphyrinogen III synthase",
          compartment: "cyto",
        },
        {
          id: "h5",
          from: ["uro"],
          to: ["copro"],
          enzyme: "Uroporphyrinogen Decarboxylase",
          compartment: "cyto",
          deficiencies: ["Porphyria Cutanea Tarda (PCT: blistering photosensitivity, tea urine, Hep C)"],
        },
        {
          id: "h6",
          from: ["copro"],
          to: ["proto"],
          enzyme: "Copro → Protoporphyrinogen oxidase",
          compartment: "mito2",
        },
        {
          id: "h7",
          from: ["proto"],
          to: ["heme"],
          enzyme: "Ferrochelatase",
          compartment: "mito2",
          cofactorsIn: ["Fe²⁺"],
          inhibitors: ["Lead (Pb²⁺)"],
        },
      ],
      pearls: [
        "Lead (Pb²⁺) inhibits BOTH ALA dehydratase (↑ ALA) and Ferrochelatase (↑ protoporphyrin) → microcytic anemia with basophilic stippling.",
        "AIP (PBG deaminase ↓) accumulates ALA & PBG → painful abdomen, port-wine urine, polyneuropathy, psychological disturbances; treat with IV hemin + glucose (downregulate ALA synthase).",
        "PCT (UROD ↓, most common porphyria) accumulates uroporphyrin → painless blisters on sun-exposed hands + hypertrichosis; associated with Hepatitis C and alcohol.",
      ],
      tags: ["heme", "porphyria", "ala synthase", "lead", "aip", "pct", "biochemistry"],
    },
  },

  // 5. HMP Shunt (Pentose Phosphate Pathway)
  {
    id: "hmp_shunt",
    aliases: ["hmp shunt", "pentose phosphate", "hexose monophosphate"],
    parts: ["g6pd", "glucose-6-phosphate dehydrogenase", "transketolase", "glutathione reductase", "nadph"],
    spec: {
      id: "hmp_shunt",
      title: "HMP Shunt (Pentose Phosphate Pathway)",
      subtitle: "Cytosolic · No ATP used or produced · Generates NADPH (oxidative) & Ribose-5-P (non-oxidative)",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "ox", label: "Oxidative Phase (Irreversible)", kind: "cytosol" },
        { id: "nonox", label: "Non-Oxidative Phase (Reversible)", kind: "peroxisome" },
        { id: "rbc", label: "RBC Antioxidant Defense", kind: "blood" },
      ],
      metabolites: [
        { id: "g6p", name: "Glucose-6-P", compartment: "ox", role: "substrate" },
        { id: "pgl", name: "6-Phosphogluconolactone", compartment: "ox", role: "intermediate" },
        { id: "rib5", name: "Ribulose-5-P", compartment: "ox", role: "intermediate" },
        { id: "r5p", name: "Ribose-5-P (Nucleotides)", compartment: "nonox", role: "product" },
        { id: "glyc", name: "Fructose-6-P / G3P (→ Glycolysis)", compartment: "nonox", role: "exit" },
        { id: "nadph", name: "NADPH", compartment: "rbc", role: "branch" },
        { id: "gsh", name: "Reduced Glutathione (GSH)", compartment: "rbc", role: "product" },
      ],
      reactions: [
        {
          id: "hm1",
          from: ["g6p"],
          to: ["pgl", "nadph"],
          enzyme: "G6PD",
          rateLimiting: true,
          compartment: "ox",
          cofactorsIn: ["NADP⁺"],
          byproductsOut: ["NADPH"],
          activators: ["NADP⁺", "Insulin"],
          inhibitors: ["NADPH"],
          deficiencies: ["G6PD deficiency (X-linked: Heinz bodies, bite cells, oxidative hemolysis)"],
        },
        {
          id: "hm2",
          from: ["pgl"],
          to: ["rib5"],
          enzyme: "6-Phosphogluconate DH",
          compartment: "ox",
          byproductsOut: ["NADPH", "CO₂"],
        },
        {
          id: "hm3",
          from: ["rib5"],
          to: ["r5p"],
          enzyme: "Phosphopentose isomerase",
          reversible: true,
          compartment: "nonox",
        },
        {
          id: "hm4",
          from: ["r5p"],
          to: ["glyc"],
          enzyme: "Transketolase",
          reversible: true,
          compartment: "nonox",
          cofactorsIn: ["Vitamin B₁ (Thiamine TPP)"],
          deficiencies: ["Wernicke-Korsakoff (↓ RBC transketolase activity)"],
        },
        {
          id: "hm5",
          from: ["nadph"],
          to: ["gsh"],
          enzyme: "Glutathione Reductase",
          compartment: "rbc",
          cofactorsIn: ["GSSG", "FAD (B₂)"],
          byproductsOut: ["Neutralizes H₂O₂ via GPx"],
        },
      ],
      pearls: [
        "NADPH is essential for: (1) Glutathione reduction in RBCs, (2) Respiratory burst (NADPH oxidase in phagocytes), (3) Fatty acid & steroid synthesis, (4) CYP450.",
        "Oxidative stress triggers in G6PD deficiency: fava beans, sulfonamides, primaquine, dapsone, nitrofurantoin, infections (most common).",
        "Transketolase requires Vitamin B₁ (Thiamine); measuring RBC transketolase before/after B₁ diagnoses thiamine deficiency.",
      ],
      tags: ["hmp shunt", "pentose phosphate", "g6pd", "nadph", "transketolase", "biochemistry"],
    },
  },

  // 6. Glycogen Metabolism & Storage Diseases
  {
    id: "glycogen_metabolism",
    aliases: ["glycogen metabolism", "glycogen synthesis", "glycogenolysis", "glycogenesis", "glycogen storage"],
    parts: ["glycogen", "von gierke", "pompe", "cori disease", "mcardle", "glycogen synthase", "glycogen phosphorylase"],
    spec: {
      id: "glycogen_metabolism",
      title: "Glycogen Metabolism & Storage Diseases",
      subtitle: "Synthesis (Insulin ↑) vs Breakdown (Glucagon/Epi ↑) and GSD Types I, II, III, V",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "cyto", label: "Cytosol (Liver & Skeletal Muscle)", kind: "cytosol" },
        { id: "lyso", label: "Lysosome", kind: "lysosome" },
      ],
      metabolites: [
        { id: "glc", name: "Free Glucose (Blood)", compartment: "cyto", role: "substrate" },
        { id: "g6p", name: "Glucose-6-P", compartment: "cyto", role: "intermediate" },
        { id: "g1p", name: "Glucose-1-P", compartment: "cyto", role: "intermediate" },
        { id: "udpg", name: "UDP-Glucose", compartment: "cyto", role: "intermediate" },
        { id: "glyc", name: "Branched Glycogen (α-1,4 & α-1,6)", compartment: "cyto", role: "product" },
        { id: "ldex", name: "Limit Dextrin", compartment: "cyto", role: "branch" },
        { id: "lglc", name: "Lysosomal Glucose", compartment: "lyso", role: "exit" },
      ],
      reactions: [
        {
          id: "g1",
          from: ["g6p"],
          to: ["glc"],
          enzyme: "Glucose-6-Phosphatase (Liver ER)",
          compartment: "cyto",
          deficiencies: ["Von Gierke (GSD I): severe fasting hypoglycemia, ↑ lactate, ↑ uric acid, hepatomegaly"],
        },
        {
          id: "g2",
          from: ["g6p"],
          to: ["g1p"],
          enzyme: "Phosphoglucomutase",
          reversible: true,
          compartment: "cyto",
        },
        {
          id: "g3",
          from: ["g1p"],
          to: ["udpg"],
          enzyme: "UDP-Glucose pyrophosphorylase",
          compartment: "cyto",
          cofactorsIn: ["UTP"],
        },
        {
          id: "g4",
          from: ["udpg"],
          to: ["glyc"],
          enzyme: "Glycogen Synthase (α-1,4) + Branching (α-1,6)",
          rateLimiting: true,
          compartment: "cyto",
          activators: ["Insulin", "Glucose-6-P"],
          inhibitors: ["Glucagon / Epi (via PKA phosphorylation)"],
        },
        {
          id: "g5",
          from: ["glyc"],
          to: ["g1p", "ldex"],
          enzyme: "Glycogen Phosphorylase (α-1,4)",
          rateLimiting: true,
          compartment: "cyto",
          cofactorsIn: ["Vitamin B₆ (PLP)"],
          activators: ["Glucagon (liver)", "Epi / Ca²⁺ / AMP (muscle)"],
          deficiencies: ["McArdle (GSD V): painful muscle cramps, myoglobinuria, flat lactate, second-wind"],
        },
        {
          id: "g6",
          from: ["ldex"],
          to: ["glc"],
          enzyme: "Debranching Enzyme (α-1,6)",
          compartment: "cyto",
          deficiencies: ["Cori (GSD III): milder hypoglycemia, normal blood lactate, limit dextrin"],
        },
        {
          id: "g7",
          from: ["glyc"],
          to: ["lglc"],
          enzyme: "Acid α-1,4-Glucosidase (Acid Maltase)",
          compartment: "lyso",
          deficiencies: ["Pompe (GSD II): cardiomegaly, hypertrophic cardiomyopathy, hypotonia"],
        },
      ],
      pearls: [
        "Skeletal muscle lacks Glucose-6-Phosphatase, so muscle glycogen serves only local contraction (explains normal blood glucose in McArdle disease).",
        "Von Gierke (GSD I) has severe lactic acidosis & hyperuricemia; Cori (GSD III) spares gluconeogenesis so lactate stays normal.",
        "Pompe (GSD II) = Pompe trashes the Pump (lysosomal glycogen accumulation in heart, liver, muscle).",
      ],
      tags: ["glycogen", "von gierke", "pompe", "cori", "mcardle", "gsd", "biochemistry"],
    },
  },

  // 7. Fatty Acid Synthesis & β-Oxidation (Carnitine Shuttle)
  {
    id: "fatty_acid_metabolism",
    aliases: ["fatty acid synthesis", "fatty acid oxidation", "fatty acid metabolism", "beta oxidation", "beta-oxidation", "β-oxidation", "carnitine shuttle", "citrate shuttle"],
    parts: ["cpt-1", "cpt1", "acetyl-coa carboxylase", "malonyl-coa", "mcad"],
    spec: {
      id: "fatty_acid_metabolism",
      title: "Fatty Acid Synthesis & β-Oxidation (Carnitine Shuttle)",
      subtitle: "Reciprocal regulation via Malonyl-CoA: inhibits CPT-I to prevent futile cycling",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "cyto", label: "Cytosol (FA Synthesis)", kind: "cytosol" },
        { id: "mito", label: "Mitochondria (β-Oxidation)", kind: "mitochondria" },
      ],
      metabolites: [
        { id: "cit", name: "Citrate (from Mito)", compartment: "cyto", role: "substrate" },
        { id: "accoa_c", name: "Cytosolic Acetyl-CoA", compartment: "cyto", role: "intermediate" },
        { id: "malcoa", name: "Malonyl-CoA", compartment: "cyto", role: "intermediate" },
        { id: "fa_c", name: "Long-Chain Fatty Acyl-CoA", compartment: "cyto", role: "product" },
        { id: "acylcarn", name: "Fatty Acyl-Carnitine", compartment: "mito", role: "intermediate" },
        { id: "fa_m", name: "Mitochondrial Fatty Acyl-CoA", compartment: "mito", role: "intermediate" },
        { id: "accoa_m", name: "Acetyl-CoA (→ TCA / Ketones)", compartment: "mito", role: "product" },
      ],
      reactions: [
        {
          id: "fa1",
          from: ["cit"],
          to: ["accoa_c"],
          enzyme: "ATP-Citrate Lyase",
          compartment: "cyto",
          cofactorsIn: ["ATP"],
        },
        {
          id: "fa2",
          from: ["accoa_c"],
          to: ["malcoa"],
          enzyme: "Acetyl-CoA Carboxylase (ACC)",
          rateLimiting: true,
          compartment: "cyto",
          cofactorsIn: ["Biotin (B₇)", "ATP", "CO₂"],
          activators: ["Insulin", "Citrate"],
          inhibitors: ["Glucagon", "Palmitoyl-CoA"],
        },
        {
          id: "fa3",
          from: ["malcoa"],
          to: ["fa_c"],
          enzyme: "Fatty Acid Synthase",
          compartment: "cyto",
          cofactorsIn: ["NADPH", "Pantothenate (B₅)"],
        },
        {
          id: "fa4",
          from: ["fa_c"],
          to: ["acylcarn"],
          enzyme: "CPT-I (Carnitine Shuttle)",
          rateLimiting: true,
          compartment: "mito",
          cofactorsIn: ["Carnitine"],
          inhibitors: ["Malonyl-CoA"],
          deficiencies: ["Primary carnitine def (weakness, hypotonia, hypoketotic hypoglycemia)"],
          feedbackFrom: ["malcoa"],
          feedbackSign: "-",
        },
        {
          id: "fa5",
          from: ["acylcarn"],
          to: ["fa_m"],
          enzyme: "Translocase + CPT-II",
          compartment: "mito",
        },
        {
          id: "fa6",
          from: ["fa_m"],
          to: ["accoa_m"],
          enzyme: "Acyl-CoA Dehydrogenase (β-Oxidation)",
          compartment: "mito",
          byproductsOut: ["FADH₂", "NADH"],
          deficiencies: ["MCAD deficiency (hypoketotic hypoglycemia, ↑ C8-C10 dicarboxylic acids)"],
        },
      ],
      pearls: [
        "Malonyl-CoA (product of FA synthesis RLS, ACC) inhibits CPT-I (β-oxidation RLS), ensuring synthesis and breakdown never run simultaneously.",
        "MCAD deficiency presents in fasting infants with severe hypoketotic hypoglycemia, vomiting, lethargy, and ↑ medium-chain acylcarnitines; treat by avoiding fasting.",
        "Odd-chain fatty acids yield 1 Propionyl-CoA → Methylmalonyl-CoA (Biotin) → Succinyl-CoA (Vit B₁₂), which can enter gluconeogenesis.",
      ],
      tags: ["fatty acid synthesis", "beta oxidation", "carnitine", "cpt-1", "mcad", "biochemistry"],
    },
  },

  // 8. Ketogenesis & Ketolysis
  {
    id: "ketogenesis",
    aliases: ["ketogenesis", "ketolysis"],
    parts: ["ketone bodies", "ketone body", "hmg-coa synthase", "hmg-coa lyase", "beta-hydroxybutyrate", "acetoacetate", "scot", "thiophorase"],
    spec: {
      id: "ketogenesis",
      title: "Ketogenesis & Ketolysis",
      subtitle: "Synthesized in Hepatocyte Mitochondria; utilized by Brain, Heart & Muscle (NOT Liver or RBCs)",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "liver", label: "Hepatocyte Mitochondria (Ketogenesis)", kind: "mitochondria" },
        { id: "blood", label: "Bloodstream", kind: "blood" },
        { id: "tissue", label: "Extrahepatic Tissue Mitochondria (Ketolysis)", kind: "muscle" },
      ],
      metabolites: [
        { id: "accoa", name: "2 Acetyl-CoA (from β-Oxidation)", compartment: "liver", role: "substrate" },
        { id: "aa_coa", name: "Acetoacetyl-CoA", compartment: "liver", role: "intermediate" },
        { id: "hmg", name: "HMG-CoA", compartment: "liver", role: "intermediate" },
        { id: "acac", name: "Acetoacetate", compartment: "liver", role: "intermediate" },
        { id: "bhb", name: "β-Hydroxybutyrate + Acetone", compartment: "blood", role: "product" },
        { id: "acac_t", name: "Acetoacetate (Tissue)", compartment: "tissue", role: "intermediate" },
        { id: "aacoa_t", name: "Acetoacetyl-CoA → 2 Acetyl-CoA (TCA)", compartment: "tissue", role: "product" },
      ],
      reactions: [
        { id: "k1", from: ["accoa"], to: ["aa_coa"], enzyme: "Thiolase", compartment: "liver" },
        {
          id: "k2",
          from: ["aa_coa"],
          to: ["hmg"],
          enzyme: "HMG-CoA Synthase (Mito)",
          rateLimiting: true,
          compartment: "liver",
          cofactorsIn: ["Acetyl-CoA"],
        },
        {
          id: "k3",
          from: ["hmg"],
          to: ["acac"],
          enzyme: "HMG-CoA Lyase",
          compartment: "liver",
          byproductsOut: ["Acetyl-CoA"],
        },
        {
          id: "k4",
          from: ["acac"],
          to: ["bhb"],
          enzyme: "β-Hydroxybutyrate DH",
          reversible: true,
          compartment: "liver",
          cofactorsIn: ["NADH"],
          byproductsOut: ["NAD⁺ (spontaneous → Acetone)"],
        },
        { id: "k5", from: ["bhb"], to: ["acac_t"], enzyme: "β-HB DH (Reverse)", compartment: "tissue", byproductsOut: ["NADH"] },
        {
          id: "k6",
          from: ["acac_t"],
          to: ["aacoa_t"],
          enzyme: "Succinyl-CoA Transferase (Thiophorase / SCOT)",
          compartment: "tissue",
          cofactorsIn: ["Succinyl-CoA"],
          note: "Absent in Liver & RBCs",
        },
      ],
      pearls: [
        "Liver makes ketones but CANNOT use them because hepatocytes lack Succinyl-CoA:acetoacetate CoA transferase (thiophorase / SCOT). RBCs lack mitochondria.",
        "In alcoholism & DKA, high NADH/NAD⁺ shifts acetoacetate → β-hydroxybutyrate (urine nitroprusside detects acetoacetate/acetone, NOT β-hydroxybutyrate!).",
      ],
      tags: ["ketogenesis", "ketolysis", "ketone bodies", "hmg-coa synthase", "dka", "biochemistry"],
    },
  },

  // 9. Purine & Pyrimidine Synthesis & Salvage
  {
    id: "nucleotide_metabolism",
    aliases: ["nucleotide synthesis", "nucleotide metabolism", "purine synthesis", "purine salvage", "pyrimidine synthesis"],
    parts: ["purine", "pyrimidine", "lesch-nyhan", "hgprt", "prpp", "orotic aciduria", "dhod", "leflunomide", "methotrexate", "5-fu", "hydroxyurea", "allopurinol", "adenosine deaminase", "xanthine oxidase"],
    spec: {
      id: "nucleotide_metabolism",
      title: "Purine & Pyrimidine Synthesis, Salvage & Drug Targets",
      subtitle: "De novo synthesis, DNA thymidylate loop, and purine salvage / gout",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "pyr", label: "Pyrimidine Synthesis", kind: "cytosol" },
        { id: "pur", label: "Purine De Novo & Salvage", kind: "peroxisome" },
      ],
      metabolites: [
        { id: "gln", name: "Glutamine + CO₂ + 2 ATP", compartment: "pyr", role: "substrate" },
        { id: "oro", name: "Orotic Acid", compartment: "pyr", role: "intermediate" },
        { id: "ump", name: "UMP → UDP", compartment: "pyr", role: "intermediate" },
        { id: "dump", name: "dUMP", compartment: "pyr", role: "intermediate" },
        { id: "dtmp", name: "dTMP (DNA)", compartment: "pyr", role: "product" },
        { id: "r5p", name: "Ribose-5-P → PRPP", compartment: "pur", role: "substrate" },
        { id: "imp", name: "IMP (→ AMP)", compartment: "pur", role: "intermediate" },
        { id: "gmp", name: "GMP (→ dGTP)", compartment: "pur", role: "product" },
        { id: "hx", name: "Hypoxanthine / Guanine", compartment: "pur", role: "intermediate" },
        { id: "ua", name: "Uric Acid", compartment: "pur", role: "exit" },
      ],
      reactions: [
        {
          id: "n1",
          from: ["gln"],
          to: ["oro"],
          enzyme: "CPS-II → DHODH",
          rateLimiting: true,
          compartment: "pyr",
          inhibitors: ["Leflunomide (DHODH)"],
        },
        {
          id: "n2",
          from: ["oro"],
          to: ["ump"],
          enzyme: "UMP Synthase",
          compartment: "pyr",
          cofactorsIn: ["PRPP"],
          deficiencies: ["Orotic aciduria (megaloblastic anemia, NO ↑ NH₃; treat w/ uridine)"],
        },
        {
          id: "n3",
          from: ["ump"],
          to: ["dump"],
          enzyme: "Ribonucleotide Reductase",
          compartment: "pyr",
          inhibitors: ["Hydroxyurea"],
        },
        {
          id: "n4",
          from: ["dump"],
          to: ["dtmp"],
          enzyme: "Thymidylate Synthase + DHFR",
          compartment: "pyr",
          cofactorsIn: ["N⁵,N¹⁰-Methylene-THF"],
          inhibitors: ["5-FU (TS)", "Methotrexate / TMP (DHFR)"],
        },
        {
          id: "n5",
          from: ["r5p"],
          to: ["imp"],
          enzyme: "PRPP Amidotransferase",
          rateLimiting: true,
          compartment: "pur",
          inhibitors: ["6-MP / Azathioprine"],
        },
        {
          id: "n9",
          from: ["imp"],
          to: ["gmp"],
          enzyme: "IMP Dehydrogenase",
          compartment: "pur",
          inhibitors: ["Mycophenolate", "Ribavirin"],
        },
        {
          id: "n6",
          from: ["imp"],
          to: ["hx"],
          enzyme: "ADA (Adenosine → Inosine) → PNP",
          compartment: "pur",
          deficiencies: ["ADA deficiency (AR SCID: ↑ dATP toxic to lymphocytes)"],
        },
        {
          id: "n7",
          from: ["hx"],
          to: ["imp"],
          enzyme: "HGPRT (Purine Salvage)",
          compartment: "pur",
          cofactorsIn: ["PRPP"],
          deficiencies: ["Lesch-Nyhan (X-linked: ↑ uric acid, self-mutilation, gout, dystonia)"],
        },
        {
          id: "n8",
          from: ["hx"],
          to: ["ua"],
          enzyme: "Xanthine Oxidase",
          compartment: "pur",
          inhibitors: ["Allopurinol", "Febuxostat"],
        },
      ],
      pearls: [
        "Orotic aciduria (UMP synthase ↓) vs OTC deficiency: BOTH have ↑ orotic acid, but Orotic Aciduria has megaloblastic anemia unresponsive to B₁₂/folate and NORMAL ammonia (treat with uridine).",
        "Lesch-Nyhan (HGPRT ↓) causes failed purine salvage → excess PRPP drives de novo purine synthesis → severe hyperuricemia + self-mutilation + intellectual disability.",
        "Allopurinol inhibits xanthine oxidase, which also degrades 6-MP/azathioprine → co-administration causes severe myelosuppression.",
      ],
      tags: ["purine", "pyrimidine", "lesch-nyhan", "hgprt", "orotic aciduria", "5-fu", "methotrexate", "biochemistry"],
    },
  },

  // 10. Catecholamine & Phenylalanine/Tyrosine Metabolism
  {
    id: "catecholamine_synthesis",
    aliases: ["catecholamine synthesis", "catecholamine metabolism", "dopamine synthesis", "norepinephrine synthesis", "phenylalanine metabolism", "tyrosine metabolism"],
    parts: ["catecholamine", "phenylalanine", "tyrosine", "pku", "phenylketonuria", "alkaptonuria", "tyrosine hydroxylase", "phenylethanolamine", "comt", "mao"],
    spec: {
      id: "catecholamine_synthesis",
      title: "Phenylalanine, Tyrosine & Catecholamine Synthesis",
      subtitle: "Cofactor sequence: BH₄ → BH₄ → Vit B₆ → Vit C → SAM (cortisol-induced PNMT)",
      system: "Biochemistry",
      layout: "layered",
      metabolites: [
        { id: "phe", name: "Phenylalanine", role: "substrate" },
        { id: "tyr", name: "Tyrosine", role: "intermediate" },
        { id: "dopa", name: "DOPA", role: "intermediate" },
        { id: "da", name: "Dopamine", role: "intermediate" },
        { id: "ne", name: "Norepinephrine", role: "intermediate" },
        { id: "epi", name: "Epinephrine", role: "product" },
        { id: "mel", name: "Melanin", role: "branch" },
        { id: "hga", name: "Homogentisic Acid → Maleylacetoacetate", role: "branch" },
      ],
      reactions: [
        {
          id: "c1",
          from: ["phe"],
          to: ["tyr"],
          enzyme: "Phenylalanine Hydroxylase",
          cofactorsIn: ["BH₄ (Tetrahydrobiopterin)"],
          deficiencies: ["PKU (musty odor, intellectual disability, tyrosine becomes essential)"],
        },
        {
          id: "c2",
          from: ["tyr"],
          to: ["dopa"],
          enzyme: "Tyrosine Hydroxylase",
          rateLimiting: true,
          cofactorsIn: ["BH₄"],
          inhibitors: ["Metyrosine"],
        },
        {
          id: "c3",
          from: ["tyr"],
          to: ["mel"],
          enzyme: "Tyrosinase",
          deficiencies: ["Oculocutaneous Albinism"],
        },
        {
          id: "c4",
          from: ["tyr"],
          to: ["hga"],
          enzyme: "Homogentisate Oxidase",
          deficiencies: ["Alkaptonuria (ochronosis, dark urine on standing, arthralgias)"],
        },
        {
          id: "c5",
          from: ["dopa"],
          to: ["da"],
          enzyme: "DOPA Decarboxylase",
          cofactorsIn: ["Vitamin B₆ (PLP)"],
          inhibitors: ["Carbidopa (peripheral)"],
        },
        {
          id: "c6",
          from: ["da"],
          to: ["ne"],
          enzyme: "Dopamine β-Hydroxylase",
          cofactorsIn: ["Vitamin C (Ascorbate)"],
        },
        {
          id: "c7",
          from: ["ne"],
          to: ["epi"],
          enzyme: "PNMT (Adrenal Medulla)",
          cofactorsIn: ["SAM (Methyl donor)"],
          activators: ["Cortisol (from adrenal cortex)"],
        },
      ],
      pearls: [
        "Malignant PKU (DHPR deficiency → ↓ BH₄) causes hyperphenylalaninemia PLUS ↓ dopamine & serotonin (high prolactin) despite Phe-restricted diet.",
        "Breakdown products: Dopamine → HVA; Norepinephrine → Normetanephrine → VMA; Epinephrine → Metanephrine → VMA (via COMT + MAO).",
        "Carbidopa inhibits peripheral DOPA decarboxylase so more L-DOPA crosses the blood-brain barrier with fewer GI/orthostatic side effects.",
      ],
      tags: ["catecholamines", "pku", "alkaptonuria", "tyrosine", "dopamine", "epinephrine", "biochemistry"],
    },
  },

  // 11. Folate, Vitamin B12 & Homocysteine (Coupled Dual-Ring Figure-8!)
  {
    id: "folate_b12_homocysteine",
    aliases: ["folate cycle", "folate metabolism", "homocysteine metabolism", "methyl trap"],
    parts: ["folate", "vitamin b12", "cobalamin", "homocysteine", "homocystinuria", "methionine synthase", "methylmalonic", "cystathionine", "thf"],
    spec: {
      id: "folate_b12_homocysteine",
      title: "Folate, Vitamin B₁₂ & Homocysteine Metabolism",
      subtitle: "Coupled Folate & Methionine cycles (Methyl Trap) + Transsulfuration & Odd-Chain MMA branch",
      system: "Biochemistry",
      layout: "dual_ring",
      compartments: [
        { id: "fol", label: "Folate Cycle (DNA Synthesis)", kind: "cytosol" },
        { id: "met", label: "Methionine / Homocysteine Cycle", kind: "er" },
        { id: "mito", label: "Mitochondria", kind: "mitochondria" },
      ],
      metabolites: [
        { id: "mthf", name: "N⁵-Methyl-THF", ring: "left", role: "intermediate" },
        { id: "thf", name: "THF", ring: "left", role: "substrate" },
        { id: "m510", name: "N⁵,N¹⁰-Methylene-THF", ring: "left", role: "intermediate" },
        { id: "dhf", name: "DHF (→ dTMP)", ring: "left", role: "product" },
        { id: "hcy", name: "Homocysteine", ring: "right", role: "intermediate" },
        { id: "met", name: "Methionine", ring: "right", role: "intermediate" },
        { id: "sam", name: "SAM (Methyl Donor)", ring: "right", role: "product" },
        { id: "sah", name: "SAH", ring: "right", role: "intermediate" },
        { id: "cys", name: "Cystathionine → Cysteine", ring: "branch", role: "branch" },
        { id: "mma", name: "Methylmalonyl-CoA (odd-chain fats)", ring: "branch", role: "branch" },
        { id: "succ", name: "Succinyl-CoA (→ TCA)", ring: "branch", role: "exit" },
      ],
      reactions: [
        {
          id: "fb1",
          from: ["mthf", "hcy"],
          to: ["thf", "met"],
          enzyme: "Methionine Synthase",
          cofactorsIn: ["Vitamin B₁₂"],
          deficiencies: ["B₁₂ def: Folate Methyl Trap (↑ Hcy + ↑ MMA + subacute combined degeneration)"],
        },
        { id: "fb2", from: ["thf"], to: ["m510"], enzyme: "Serine hydroxymethyltransferase", cofactorsIn: ["Vit B₆"] },
        {
          id: "fb3",
          from: ["m510"],
          to: ["dhf"],
          enzyme: "Thymidylate Synthase",
          inhibitors: ["5-FU"],
        },
        {
          id: "fb4",
          from: ["dhf"],
          to: ["thf"],
          enzyme: "DHFR",
          inhibitors: ["Methotrexate", "TMP"],
        },
        { id: "fb5", from: ["m510"], to: ["mthf"], enzyme: "MTHFR", cofactorsIn: ["NADPH"] },
        { id: "fb6", from: ["met"], to: ["sam"], enzyme: "MAT (+ATP)" },
        { id: "fb7", from: ["sam"], to: ["sah"], enzyme: "Methyltransferases" },
        { id: "fb8", from: ["sah"], to: ["hcy"], enzyme: "SAH Hydrolase" },
        {
          id: "fb9",
          from: ["hcy"],
          to: ["cys"],
          enzyme: "Cystathionine β-Synthase",
          cofactorsIn: ["Vitamin B₆"],
          deficiencies: ["Homocystinuria (Marfanoid, downward lens, thrombosis; Cysteine essential)"],
        },
        {
          id: "fb10",
          from: ["mma"],
          to: ["succ"],
          enzyme: "Methylmalonyl-CoA Mutase",
          cofactorsIn: ["Vitamin B₁₂"],
        },
      ],
      pearls: [
        "B₁₂ deficiency elevates BOTH Homocysteine AND Methylmalonic Acid (MMA), causing myelin damage (subacute combined degeneration of dorsal columns + lateral corticospinal tracts).",
        "Folate deficiency elevates Homocysteine ONLY (normal MMA) and causes NO neurologic symptoms; giving folate alone masks anemia while B₁₂ neuropathy worsens.",
        "Cystathionine β-synthase deficiency (AR homocystinuria): downward/inward lens subluxation, Marfanoid habitus, intellectual disability, thromboembolism; treat with high-dose Vit B₆ + cysteine.",
      ],
      tags: ["folate", "vitamin b12", "homocysteine", "homocystinuria", "methylmalonic acid", "biochemistry"],
    },
  },

  // 12. Cholesterol Synthesis & Lipid Drugs
  {
    id: "cholesterol_synthesis",
    aliases: ["cholesterol synthesis", "mevalonate"],
    parts: ["hmg-coa reductase", "statin", "ezetimibe", "pcsk9"],
    spec: {
      id: "cholesterol_synthesis",
      title: "Cholesterol Synthesis & Lipid-Lowering Targets",
      subtitle: "Cytosolic / Smooth ER mevalonate pathway + hepatocyte LDL receptor recycling",
      system: "Biochemistry",
      layout: "layered",
      compartments: [{ id: "er", label: "Hepatocyte Cytosol / Smooth ER", kind: "er" }],
      metabolites: [
        { id: "accoa", name: "Acetyl-CoA", compartment: "er", role: "substrate" },
        { id: "hmg", name: "HMG-CoA", compartment: "er", role: "intermediate" },
        { id: "mev", name: "Mevalonate", compartment: "er", role: "intermediate" },
        { id: "fpp", name: "Farnesyl-PP → Squalene", compartment: "er", role: "intermediate" },
        { id: "chol", name: "Cholesterol", compartment: "er", role: "product" },
        { id: "ba", name: "Bile Acids", compartment: "er", role: "exit" },
        { id: "ldlr", name: "↑ Hepatic LDL Receptors (↓ Serum LDL)", compartment: "er", role: "branch" },
      ],
      reactions: [
        { id: "ch1", from: ["accoa"], to: ["hmg"], enzyme: "HMG-CoA Synthase (Cytosol)", compartment: "er" },
        {
          id: "ch2",
          from: ["hmg"],
          to: ["mev"],
          enzyme: "HMG-CoA Reductase",
          rateLimiting: true,
          compartment: "er",
          cofactorsIn: ["2 NADPH"],
          activators: ["Insulin", "Thyroxine"],
          inhibitors: ["Statins (Competitive)", "Glucagon", "Cholesterol"],
          feedbackFrom: ["chol"],
          feedbackSign: "-",
        },
        { id: "ch3", from: ["mev"], to: ["fpp"], enzyme: "Isoprenoid Condensation", compartment: "er", byproductsOut: ["CoQ10 branch"] },
        { id: "ch4", from: ["fpp"], to: ["chol"], enzyme: "Squalene Synthase → Cyclase", compartment: "er" },
        {
          id: "ch5",
          from: ["chol"],
          to: ["ba"],
          enzyme: "7α-Hydroxylase",
          rateLimiting: true,
          compartment: "er",
          activators: ["Bile acid resins (Cholestyramine)"],
          inhibitors: ["Bile acids"],
        },
        {
          id: "ch6",
          from: ["chol"],
          to: ["ldlr"],
          enzyme: "SREBP-2 Activation / PCSK9",
          compartment: "er",
          inhibitors: ["Evolocumab / Alirocumab (⊣ PCSK9)"],
        },
      ],
      pearls: [
        "Statins competitively inhibit HMG-CoA reductase → ↓ intracellular hepatocyte cholesterol → SREBP-2 upregulates LDL receptors → clears plasma LDL.",
        "Depletion of mevalonate/isoprenoids (CoQ10) contributes to statin myopathy.",
        "Ezetimibe blocks NPC1L1 cholesterol absorption at the enterocyte brush border; PCSK9 inhibitors prevent LDL-R lysosomal degradation.",
      ],
      tags: ["cholesterol", "statins", "hmg-coa reductase", "pcsk9", "lipids", "biochemistry"],
    },
  },

  // 13. Adrenal Steroidogenesis (3-Zone Branching Grid)
  {
    id: "adrenal_steroidogenesis",
    aliases: ["adrenal steroidogenesis", "steroidogenesis", "congenital adrenal hyperplasia", "cortisol synthesis"],
    parts: ["cah", "21-hydroxylase", "11-beta-hydroxylase", "17-alpha-hydroxylase", "aldosterone synthesis"],
    spec: {
      id: "adrenal_steroidogenesis",
      title: "Adrenal Steroidogenesis & CAH Deficiencies",
      subtitle: "Zona Glomerulosa (Salt) · Zona Fasciculata (Sugar) · Zona Reticularis (Sex)",
      system: "Endocrine",
      layout: "layered",
      compartments: [
        { id: "zg", label: "Zona Glomerulosa (Mineralocorticoids)", kind: "zona_g" },
        { id: "zf", label: "Zona Fasciculata (Glucocorticoids)", kind: "zona_f" },
        { id: "zr", label: "Zona Reticularis (Androgens)", kind: "zona_r" },
      ],
      metabolites: [
        { id: "chol", name: "Cholesterol", compartment: "zg", role: "substrate" },
        { id: "preg", name: "Pregnenolone", compartment: "zg", role: "intermediate" },
        { id: "prog", name: "Progesterone", compartment: "zg", role: "intermediate" },
        { id: "doc", name: "11-Deoxycorticosterone (DOC)", compartment: "zg", role: "intermediate" },
        { id: "aldo", name: "Aldosterone", compartment: "zg", role: "product" },
        { id: "ohp", name: "17-OH-Progesterone", compartment: "zf", role: "intermediate" },
        { id: "dcort", name: "11-Deoxycortisol", compartment: "zf", role: "intermediate" },
        { id: "cort", name: "Cortisol", compartment: "zf", role: "product" },
        { id: "dhea", name: "DHEA → Androstenedione", compartment: "zr", role: "intermediate" },
        { id: "test", name: "Testosterone → DHT / Estradiol", compartment: "zr", role: "product" },
      ],
      reactions: [
        {
          id: "s1",
          from: ["chol"],
          to: ["preg"],
          enzyme: "Cholesterol Desmolase (CYP11A1)",
          rateLimiting: true,
          compartment: "zg",
          activators: ["ACTH"],
          inhibitors: ["Ketoconazole"],
        },
        { id: "s2", from: ["preg"], to: ["prog"], enzyme: "3β-HSD", compartment: "zg" },
        {
          id: "s3",
          from: ["prog"],
          to: ["doc"],
          enzyme: "21-Hydroxylase",
          compartment: "zg",
          deficiencies: ["21-OH def (90% CAH): ↓ BP, ↑ K⁺, ↑ 17-OHP, virilization"],
        },
        {
          id: "s4",
          from: ["doc"],
          to: ["aldo"],
          enzyme: "11β-Hydroxylase → Aldosterone Synthase",
          compartment: "zg",
          activators: ["Angiotensin II", "↑ K⁺"],
          deficiencies: ["11β-OH def: ↑ BP (↑ DOC!), ↓ K⁺, virilization"],
        },
        {
          id: "s5",
          from: ["prog"],
          to: ["ohp"],
          enzyme: "17α-Hydroxylase",
          compartment: "zf",
          deficiencies: ["17α-OH def: ↑ BP (↑ DOC), ↓ K⁺, ↓ sex hormones (46,XY ambiguous)"],
        },
        { id: "s6", from: ["ohp"], to: ["dcort"], enzyme: "21-Hydroxylase", compartment: "zf" },
        {
          id: "s7",
          from: ["dcort"],
          to: ["cort"],
          enzyme: "11β-Hydroxylase",
          compartment: "zf",
          inhibitors: ["Metyrapone"],
        },
        { id: "s8", from: ["ohp"], to: ["dhea"], enzyme: "17,20-Lyase", compartment: "zr" },
        {
          id: "s9",
          from: ["dhea"],
          to: ["test"],
          enzyme: "17β-HSD / 5α-Reductase / Aromatase",
          compartment: "zr",
          inhibitors: ["Finasteride (5α-R)", "Anastrozole (Aromatase)"],
        },
      ],
      pearls: [
        "All 3 CAH blocks lower Cortisol → ↑↑ ACTH → bilateral adrenal hyperplasia.",
        "Mnemonic for BP: blocks starting with '1' (17α-OH & 11β-OH) cause ↑ BP (via mineralocorticoid DOC excess) and ↓ K⁺; 21-OH causes salt-wasting ↓ BP and ↑ K⁺.",
        "Blocks ending in '1' (21-OH & 11β-OH) shunt precursors to androgens → female virilization; 17α-OH blocks androgen synthesis → undervirilized XY.",
      ],
      tags: ["adrenal", "steroidogenesis", "cah", "21-hydroxylase", "11-hydroxylase", "17-hydroxylase", "endocrine"],
    },
  },

  // 14. Arachidonic Acid & Eicosanoid Cascade
  {
    id: "arachidonic_acid",
    aliases: ["arachidonic acid", "eicosanoid"],
    parts: ["prostaglandin", "leukotriene", "cox-1", "cox-2", "lipoxygenase", "nsaid", "zileuton", "montelukast", "phospholipase a2"],
    spec: {
      id: "arachidonic_acid",
      title: "Arachidonic Acid & Eicosanoid Cascade",
      subtitle: "Cyclooxygenase (Prostaglandins / TXA₂) vs 5-Lipoxygenase (Leukotrienes) & Drug Targets",
      system: "Immunology",
      layout: "layered",
      metabolites: [
        { id: "pl", name: "Cell Membrane Phospholipids", role: "substrate" },
        { id: "aa", name: "Arachidonic Acid", role: "intermediate" },
        { id: "pgh2", name: "PGH₂ (Endoperoxides)", role: "intermediate" },
        { id: "txa2", name: "TXA₂ (Platelet aggregation, vasoconstriction)", role: "product" },
        { id: "pgi2", name: "PGI₂ / PGE₂ (Vasodilation, GI mucosa, fever/pain)", role: "product" },
        { id: "lta4", name: "5-HPETE → LTA₄", role: "intermediate" },
        { id: "ltb4", name: "LTB₄ (Neutrophil chemotaxis)", role: "product" },
        { id: "ltc4", name: "LTC₄ / LTD₄ / LTE₄ (Bronchoconstriction)", role: "product" },
      ],
      reactions: [
        {
          id: "aa1",
          from: ["pl"],
          to: ["aa"],
          enzyme: "Phospholipase A₂",
          rateLimiting: true,
          inhibitors: ["Glucocorticoids (via Lipocortin / Annexin-1)"],
        },
        {
          id: "aa2",
          from: ["aa"],
          to: ["pgh2"],
          enzyme: "COX-1 / COX-2",
          inhibitors: ["Aspirin (irreversible)", "NSAIDs (reversible)", "Celecoxib (COX-2)"],
        },
        { id: "aa3", from: ["pgh2"], to: ["txa2"], enzyme: "Thromboxane Synthase (Platelets)" },
        { id: "aa4", from: ["pgh2"], to: ["pgi2"], enzyme: "Prostacyclin / PGE Synthase (Endothelium)" },
        {
          id: "aa5",
          from: ["aa"],
          to: ["lta4"],
          enzyme: "5-Lipoxygenase (5-LOX)",
          inhibitors: ["Zileuton"],
        },
        { id: "aa6", from: ["lta4"], to: ["ltb4"], enzyme: "LTA₄ Hydrolase" },
        {
          id: "aa7",
          from: ["lta4"],
          to: ["ltc4"],
          enzyme: "LTC₄ Synthase → CysLT1 Receptor",
          inhibitors: ["Montelukast / Zafirlukast (block CysLT1)"],
        },
      ],
      pearls: [
        "Aspirin-Exacerbated Respiratory Disease (Samter triad: asthma + nasal polyps + aspirin sensitivity): COX inhibition shunts arachidonic acid down 5-LOX → ↑↑ cysteinyl leukotrienes.",
        "Platelets lack nuclei and cannot resynthesize COX-1, so low-dose aspirin irreversibly blocks TXA₂ for the platelet's ~7–10 day lifespan while endothelium recovers PGI₂.",
      ],
      tags: ["arachidonic acid", "cox", "nsaids", "leukotrienes", "prostaglandins", "immunology"],
    },
  },

  // 15. Electron Transport Chain & Oxidative Phosphorylation
  {
    id: "etc_oxphos",
    aliases: ["electron transport chain", "oxidative phosphorylation", "oxphos"],
    parts: ["atp synthase", "complex i", "complex iv", "cyanide", "rotenone", "oligomycin", "uncoupler", "2,4-dnp"],
    spec: {
      id: "etc_oxphos",
      title: "Electron Transport Chain & Oxidative Phosphorylation",
      subtitle: "Inner Mitochondrial Membrane · H⁺ gradient powers Complex V (ATP Synthase)",
      system: "Biochemistry",
      layout: "layered",
      direction: "RIGHT",
      compartments: [{ id: "imm", label: "Inner Mitochondrial Membrane", kind: "membrane" }],
      metabolites: [
        { id: "nadh", name: "NADH (→ 2.5 ATP)", compartment: "imm", role: "substrate" },
        { id: "fadh2", name: "FADH₂ (→ 1.5 ATP)", compartment: "imm", role: "substrate" },
        { id: "coq", name: "Coenzyme Q (Ubiquinone)", compartment: "imm", role: "intermediate" },
        { id: "cytc", name: "Cytochrome c", compartment: "imm", role: "intermediate" },
        { id: "h2o", name: "O₂ → H₂O", compartment: "imm", role: "product" },
        { id: "hgrad", name: "H⁺ Gradient (Intermembrane Space)", compartment: "imm", role: "branch" },
        { id: "atp", name: "ADP + Pi → ATP", compartment: "imm", role: "product" },
        { id: "heat", name: "Heat (no ATP made)", compartment: "imm", role: "exit" },
      ],
      reactions: [
        {
          id: "e1",
          from: ["nadh"],
          to: ["coq", "hgrad"],
          enzyme: "Complex I (NADH DH · pumps H⁺)",
          compartment: "imm",
          inhibitors: ["Rotenone", "MPP⁺", "Metformin"],
        },
        {
          id: "e2",
          from: ["fadh2"],
          to: ["coq"],
          enzyme: "Complex II (Succinate DH · no H⁺)",
          compartment: "imm",
        },
        {
          id: "e3",
          from: ["coq"],
          to: ["cytc", "hgrad"],
          enzyme: "Complex III (Cytochrome bc₁ · pumps H⁺)",
          compartment: "imm",
          inhibitors: ["Antimycin A"],
        },
        {
          id: "e4",
          from: ["cytc"],
          to: ["h2o", "hgrad"],
          enzyme: "Complex IV (Cytochrome c Oxidase · pumps H⁺)",
          compartment: "imm",
          inhibitors: ["Cyanide (CN⁻)", "CO", "Azide"],
        },
        {
          id: "e5",
          from: ["hgrad"],
          to: ["atp"],
          enzyme: "Complex V (ATP Synthase)",
          compartment: "imm",
          inhibitors: ["Oligomycin (blocks F₀)"],
        },
        {
          id: "e6",
          from: ["hgrad"],
          to: ["heat"],
          enzyme: "Proton leak (uncoupling)",
          compartment: "imm",
          activators: ["2,4-DNP", "Aspirin (overdose)", "Thermogenin (UCP-1)"],
        },
      ],
      pearls: [
        "ETC inhibitors (Complex I–IV, Oligomycin) ↓ O₂ consumption and ↓ ATP synthesis.",
        "Uncouplers (2,4-DNP, high-dose aspirin, brown fat UCP-1 / thermogenin) increase H⁺ permeability → ↓ ATP, ↑↑ O₂ consumption, and ↑↑ Heat (hyperthermia).",
        "Cyanide binds Fe³⁺ in Complex IV → lactic acidosis + bright red venous blood; treat with Hydroxocobalamin or Nitrites (induce methemoglobin to trap CN⁻) + Thiosulfate.",
      ],
      tags: ["etc", "oxidative phosphorylation", "oxphos", "cyanide", "uncouplers", "atp synthase", "biochemistry"],
    },
  },

  // 16. Cori & Cahill (Glucose-Alanine) Cycles
  {
    id: "cori_cahill_cycle",
    aliases: ["cori cycle", "cahill cycle", "glucose-alanine", "alanine cycle", "lactate shuttle"],
    parts: [],
    spec: {
      id: "cori_cahill_cycle",
      title: "Cori (Lactate) & Cahill (Glucose-Alanine) Cycles",
      subtitle: "Inter-organ nitrogen & carbon shuttle between Skeletal Muscle/RBCs and Liver",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "muscle", label: "Skeletal Muscle / RBCs", kind: "muscle" },
        { id: "liver", label: "Liver (Hepatocyte)", kind: "liver" },
      ],
      metabolites: [
        { id: "glc_m", name: "Glucose (Muscle)", compartment: "muscle", role: "substrate" },
        { id: "pyr_m", name: "Pyruvate (Muscle)", compartment: "muscle", role: "intermediate" },
        { id: "lac", name: "Lactate (Cori)", compartment: "muscle", role: "branch" },
        { id: "ala", name: "Alanine (Cahill: carries NH₃)", compartment: "muscle", role: "branch" },
        { id: "pyr_l", name: "Pyruvate (Liver)", compartment: "liver", role: "intermediate" },
        { id: "urea", name: "Urea Cycle (NH₄⁺ Excreted)", compartment: "liver", role: "exit" },
        { id: "glc_l", name: "Glucose (→ Blood)", compartment: "liver", role: "product" },
      ],
      reactions: [
        { id: "cc1", from: ["glc_m"], to: ["pyr_m"], enzyme: "Glycolysis", compartment: "muscle", byproductsOut: ["2 ATP"] },
        { id: "cc2", from: ["pyr_m"], to: ["lac"], enzyme: "LDH (Anaerobic)", compartment: "muscle", cofactorsIn: ["NADH"], byproductsOut: ["NAD⁺"] },
        { id: "cc3", from: ["pyr_m"], to: ["ala"], enzyme: "ALT (Transamination)", compartment: "muscle", cofactorsIn: ["Glutamate", "Vit B₆"] },
        { id: "cc4", from: ["lac"], to: ["pyr_l"], enzyme: "Hepatic LDH", compartment: "liver", byproductsOut: ["NADH"] },
        { id: "cc5", from: ["ala"], to: ["pyr_l", "urea"], enzyme: "Hepatic ALT", compartment: "liver", cofactorsIn: ["α-KG", "Vit B₆"] },
        { id: "cc6", from: ["pyr_l"], to: ["glc_l"], enzyme: "Gluconeogenesis", compartment: "liver", cofactorsIn: ["6 ATP"] },
      ],
      pearls: [
        "Net cost of the Cori cycle is 4 ATP (Muscle gains 2 ATP from glycolysis; Liver spends 6 ATP for gluconeogenesis) — shifts metabolic burden from working muscle/RBCs to liver.",
        "The Cahill (Glucose-Alanine) cycle simultaneously transports muscle amino-acid nitrogen safely to the liver for the Urea Cycle (requiring Vit B₆ for ALT).",
      ],
      tags: ["cori cycle", "cahill cycle", "alanine", "lactate", "gluconeogenesis", "biochemistry"],
    },
  },
  // 17. Lipid Transport (exogenous, endogenous and reverse cholesterol transport)
  {
    id: "lipid_transport",
    aliases: ["lipoprotein metabolism", "lipoprotein transport", "lipid transport", "reverse cholesterol transport"],
    parts: ["lipoprotein lipase", "lipoprotein", "apolipoprotein", "chylomicron", "vldl", "ldl receptor", "familial hypercholesterolemia", "familial dyslipidemia", "abetalipoproteinemia", "dysbetalipoproteinemia", "hyperchylomicronemia", "tangier disease", "apoc-ii", "abca1", "cetp", "lcat"],
    spec: {
      id: "lipid_transport",
      title: "Lipid Transport: Exogenous, Endogenous & Reverse",
      subtitle: "Left to right: dietary fat out of the gut, liver fat out to the tissues, and cholesterol back from the tissues to the liver",
      system: "Biochemistry",
      layout: "layered",
      compartments: [
        { id: "gut", label: "Intestine (enterocyte)", kind: "other" },
        { id: "liver1", label: "Liver (export)", kind: "liver" },
        { id: "tissue", label: "Peripheral tissue", kind: "muscle" },
        { id: "blood", label: "Plasma and capillary endothelium", kind: "blood" },
        { id: "liver2", label: "Liver (uptake)", kind: "liver" },
      ],
      metabolites: [
        { id: "diet", name: "Dietary Lipids", compartment: "gut", role: "entry" },
        { id: "cm", name: "Chylomicron (ApoB-48, C-II, E)", compartment: "blood", role: "intermediate" },
        { id: "cmr", name: "Chylomicron Remnant (ApoB-48, E)", compartment: "blood", role: "intermediate" },
        { id: "ffa", name: "Free Fatty Acids (→ Muscle, adipose)", compartment: "blood", role: "branch" },
        { id: "tg", name: "Hepatic TG + Cholesterol", compartment: "liver1", role: "entry" },
        { id: "vldl", name: "VLDL (ApoB-100, C-II, E)", compartment: "blood", role: "intermediate" },
        { id: "idl", name: "IDL (ApoB-100, E)", compartment: "blood", role: "intermediate" },
        { id: "ldl", name: "LDL (ApoB-100)", compartment: "blood", role: "intermediate" },
        { id: "pc", name: "Peripheral Cholesterol", compartment: "tissue", role: "entry" },
        { id: "nhdl", name: "Nascent HDL (ApoA-I)", compartment: "blood", role: "intermediate" },
        { id: "mhdl", name: "Mature HDL (ApoA-I, C-II, E)", compartment: "blood", role: "intermediate" },
        { id: "hc", name: "Hepatic Cholesterol", compartment: "liver2", role: "substrate" },
        { id: "ba", name: "Bile Acids", compartment: "liver2", role: "exit" },
      ],
      reactions: [
        {
          id: "lt1",
          from: ["diet"],
          to: ["cm"],
          enzyme: "NPC1L1 Uptake → MTP Assembly",
          compartment: "gut",
          cofactorsIn: ["ApoB-48"],
          inhibitors: ["Ezetimibe"],
          deficiencies: ["Abetalipoproteinemia (MTP: no chylomicrons, VLDL or LDL; fat malabsorption, acanthocytes)"],
        },
        {
          id: "lt2",
          from: ["cm"],
          to: ["cmr", "ffa"],
          enzyme: "Lipoprotein Lipase (LPL)",
          compartment: "blood",
          cofactorsIn: ["ApoC-II"],
          activators: ["Fibrates (PPAR-α)"],
          inhibitors: ["ApoC-III"],
          deficiencies: ["Type I hyperchylomicronemia (LPL or ApoC-II: pancreatitis, eruptive xanthomas)"],
        },
        {
          id: "lt3",
          from: ["tg"],
          to: ["vldl"],
          enzyme: "MTP (VLDL assembly)",
          compartment: "liver1",
          cofactorsIn: ["ApoB-100"],
          deficiencies: ["Abetalipoproteinemia (same MTP defect)"],
        },
        {
          id: "lt4",
          from: ["vldl"],
          to: ["idl", "ffa"],
          enzyme: "Lipoprotein Lipase (LPL)",
          compartment: "blood",
          cofactorsIn: ["ApoC-II"],
          activators: ["Fibrates (PPAR-α)"],
          inhibitors: ["ApoC-III"],
          deficiencies: ["Type I hyperchylomicronemia (same LPL or ApoC-II defect)"],
        },
        { id: "lt5", from: ["idl"], to: ["ldl"], enzyme: "Hepatic Lipase", compartment: "blood" },
        {
          id: "lt6",
          from: ["cmr", "idl"],
          to: ["hc"],
          enzyme: "Remnant Receptors (LRP1, LDLR)",
          compartment: "liver2",
          cofactorsIn: ["ApoE"],
          deficiencies: ["Type III dysbetalipoproteinemia (ApoE2/E2: ↑ remnants and IDL, palmar xanthomas)"],
        },
        {
          id: "lt7",
          from: ["ldl"],
          to: ["hc"],
          enzyme: "LDL Receptor (LDLR)",
          compartment: "liver2",
          cofactorsIn: ["ApoB-100"],
          activators: ["Statins (↑ receptors)"],
          inhibitors: ["PCSK9 (degrades receptor)"],
          deficiencies: ["Familial hypercholesterolemia (type II, LDLR or ApoB-100: tendon xanthomas, corneal arcus, early MI)"],
        },
        {
          id: "lt8",
          from: ["pc"],
          to: ["nhdl"],
          enzyme: "ABCA1 (cholesterol efflux)",
          compartment: "tissue",
          cofactorsIn: ["ApoA-I"],
          deficiencies: ["Tangier disease (↓↓ HDL, orange tonsils)"],
        },
        {
          id: "lt9",
          from: ["nhdl"],
          to: ["mhdl"],
          enzyme: "LCAT (esterifies cholesterol)",
          compartment: "blood",
          cofactorsIn: ["ApoA-I"],
          deficiencies: ["LCAT deficiency (corneal opacities, anemia, renal disease)"],
        },
        { id: "lt10", from: ["mhdl"], to: ["vldl"], enzyme: "CETP", note: "CE out, TG in", compartment: "blood" },
        { id: "lt11", from: ["mhdl"], to: ["hc"], enzyme: "SR-BI (selective CE uptake)", compartment: "liver2" },
        {
          id: "lt12",
          from: ["hc"],
          to: ["ba"],
          enzyme: "Cholesterol 7α-Hydroxylase",
          rateLimiting: true,
          compartment: "liver2",
          cofactorsIn: ["NADPH", "O₂"],
          activators: ["Bile acid resins (Cholestyramine)"],
          inhibitors: ["Bile acids"],
        },
      ],
      pearls: [
        "The liver takes up most LDL through the LDL receptor (ligand ApoB-100). Remnants and IDL are cleared through ApoE instead, so ApoE2/E2 raises both.",
        "IDL has two fates: hepatic uptake, or hepatic lipase converting it to LDL.",
        "Statins lower hepatocyte cholesterol → SREBP-2 → more LDL receptors. Evolocumab and alirocumab block PCSK9, which would otherwise send the receptor for degradation.",
        "ApoB-48 comes from the gut and ApoB-100 from the liver. Both need MTP, so abetalipoproteinemia removes chylomicrons, VLDL and LDL together.",
      ],
      tags: ["lipoprotein", "chylomicron", "vldl", "ldl", "hdl", "apolipoprotein", "dyslipidemia", "lipids", "biochemistry"],
    },
  },
];

const STOPWORDS = new Set([
  "draw",
  "show",
  "diagram",
  "pathway",
  "cycle",
  "flowchart",
  "flow",
  "chart",
  "map",
  "process",
  "biochemical",
  "biochemistry",
  "metabolism",
  "metabolic",
  "synthesis",
  "first",
  "aid",
  "with",
  "and",
  "the",
  "for",
  "from",
  "into",
  "that",
  "this",
  "highlighting",
  "highlight",
  "focus",
  "only",
  "explain",
  "steps",
  "enzymes",
  "regulation",
  "inhibitors",
  "drugs",
  "deficiencies",
  "deficiency",
  "disease",
  "please",
]);

/** Words that say how to draw or study something, not what */
const FILLER =
  /^(?:about|act|across|between|boards?|clear|clinical|compare|create|detailed|does|effects?|exam|high|yield|high-yield|how|important|including|its|key|label+ed|make|mechanisms?|one|overview|showing|shows|simple|spanning|step1?|study|summary|syndrome|textbook|usmle|using|versus|what|where|which|works?|your|biochemistry|cardiovascular|endocrine|gastrointestinal|hematology|oncology|multisystem|neurology)$/;

const mentions = (text: string, alias: string) => new RegExp(`(?<![a-z0-9])${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?(?![a-z0-9])`, "i").test(text);
const wordsOf = (text: string) => (text.match(/[a-z0-9α-ωβγδ][a-z0-9α-ωβγδ,-]{2,}/gi) ?? []).map((w) => w.replace(/[,-]+$/, "")).filter((w) => !STOPWORDS.has(w) && !FILLER.test(w));

const plateWords = new WeakMap<CanonicalPathwayEntry, Set<string>>();
const singular = (w: string) => (w.length > 4 ? w.replace(/s$/, "") : w);
/** Share of the words in the text that the plate has something to say about */
function shareAbout(entry: CanonicalPathwayEntry, text: string): number {
  let known = plateWords.get(entry);
  if (!known) {
    const { title, compartments = [], metabolites, reactions, tags } = entry.spec;
    const said = JSON.stringify([entry.aliases, entry.parts, title, compartments.map((c) => c.label), metabolites.map((m) => m.name), reactions.map(({ id: _id, from: _from, to: _to, ...rx }) => rx), tags]).toLowerCase();
    plateWords.set(entry, (known = new Set((said.match(/[a-z0-9α-ωβγδ][a-z0-9α-ωβγδ,-]*/g) ?? []).flatMap((w) => [w, ...w.split(/[,-]/)]).map((w) => singular(w.replace(/[,-]+$/, ""))))));
  }
  const words = wordsOf(text);
  return words.length ? words.filter((w) => known.has(singular(w))).length / words.length : 1;
}

/** Matches a user prompt to a curated First Aid canonical pathway and extracts any specific focus terms (e.g. a drug, enzyme, or deficiency). */
export function matchCanonicalPathway(
  prompt: string,
): { entry: CanonicalPathwayEntry; focusTerms: string[] } | null {
  const low = prompt.toLowerCase().replace(/[‐‑–—]/g, "-");
  if (!low.trim()) return null;

  // Don't hijack explicit anatomy / imaging / graph-only requests
  if (/\b(anatomy|histology|cross[- ]?section|cutaway|ecg|ekg|chest x-?ray|ct scan|mri|nephron|glomerulus|kaplan|forest plot|roc curve|pv loop)\b/i.test(low)) {
    return null;
  }

  // The subject comes first; what follows a colon or full stop is detail ("Insulin release: GLUT2 → glucokinase → ↑ATP").
  const subject = low.split(/[:;.](?=\s)|\n/).find((part) => wordsOf(part).length) ?? low;
  let best: { entry: CanonicalPathwayEntry; score: number; matchedAlias: string } | null = null;
  for (const entry of CANONICAL_PATHWAYS) {
    const names = entry.aliases.filter((a) => mentions(low, a));
    const parts = entry.parts.filter((a) => mentions(low, a));
    const named = names.some((a) => mentions(subject, a));
    if (!named && !names.length && !parts.length) continue;
    const share = shareAbout(entry, named || parts.some((a) => mentions(subject, a)) ? subject : low);
    if (named ? share < 0.34 : share <= 0.5) continue;
    const score = (named ? 20 : names.length ? 10 : 0) + 3 * (names.length + parts.length) + share;
    if (!best || score > best.score) best = { entry, score, matchedAlias: (names.length ? names : parts).sort((x, y) => y.length - x.length)[0] };
  }
  if (!best) return null;

  // Extract optional focus terms from the prompt (specific drugs/diseases/enzymes mentioned alongside the pathway)
  const hayTerms = [
    ...best.entry.spec.metabolites.map((m) => m.name),
    ...best.entry.spec.reactions.flatMap((r) => [
      r.enzyme ?? "",
      ...(r.inhibitors ?? []),
      ...(r.activators ?? []),
      ...(r.deficiencies ?? []),
      ...(r.cofactorsIn ?? []),
    ]),
  ]
    .filter(Boolean)
    .map((s) => s.toLowerCase());

  // Words of the plate's own title name the whole pathway, not a part of it.
  const title = best.entry.spec.title.toLowerCase();
  const tokens = (low.match(/[a-z0-9α-ωβγδ+-]{3,}/gi) ?? []).filter(
    (t) => !STOPWORDS.has(t) && !best!.matchedAlias.split(/\s+/).includes(t) && !title.includes(t),
  );
  const focusTerms: string[] = [];
  for (const tok of tokens) {
    if (hayTerms.some((h) => h.includes(tok)) && !focusTerms.includes(tok)) {
      focusTerms.push(tok);
    }
  }
  // A prompt that names more than a few parts is describing the whole pathway, so nothing is faded out.
  return { entry: best.entry, focusTerms: focusTerms.length > 4 ? [] : focusTerms };
}

/** Detects whether a text prompt is asking for a biochemical pathway / metabolic flowchart (even if not in the 17 canonical entries). */
export function isBiochemPathwayPrompt(prompt: string, system?: string): boolean {
  const low = prompt.toLowerCase();
  if (/\b(anatomy|histology|cutaway|cross[- ]?section|glomerulus|nephron|synapse|cell wall|action potential|ecg|pressure[- ]?volume)\b/i.test(low)) {
    return false;
  }
  if (matchCanonicalPathway(prompt)) return true;
  if (
    /\b(pathway|cycle|synthesis|catabolism|degradation|metabolism|glycolysis|gluconeogenesis|oxidation|ketogenesis|porphyria|steroidogenesis|shunt|salvage|cascade|biosynthesis|enzyme|substrate|metabolite|rate[- ]?limiting|allosteric|cofactor)\b/i.test(
      low,
    ) &&
    (system === "Biochemistry" ||
      /\b(enzyme|atp|nadh|nadph|coa|glucose|pyruvate|amino acid|fatty acid|cholesterol|heme|urea|purine|pyrimidine|folate|homocysteine|catecholamine|arachidonic|steroid|sorbitol|polyol|ethanol|fructose|galactose|glycogen|bile|bilirubin|vitamin|porphyrin|citrate|lactate|ketone|biochem)\b/i.test(
        low,
      ))
  ) {
    return true;
  }
  return false;
}
