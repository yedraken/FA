// Semantic image retrieval without a network call: a curated medical concept lexicon maps synonyms and
// abbreviations onto one concept ("MI" = "myocardial infarction" = "heart attack"), and concepts that are
// siblings in a family (electron transport chain vs beta-oxidation, Gaucher vs Tay-Sachs) are treated as a
// conflict, so a figure of the neighbouring mechanism is rejected instead of "loosely matching".
// Everything here is pure and deterministic so it can run on every candidate of a large Reservoir.

export interface Concept {
  id: string;
  /** Siblings in one family are mutually exclusive answers; a figure of one never illustrates another. */
  family?: string;
  /** Phrases (case-insensitive, whole words). ALL-CAPS entries of ≤ 6 characters match case-sensitively. */
  terms: string[];
}

const C = (id: string, family: string | undefined, ...terms: string[]): Concept => ({ id, family, terms });

export const CONCEPTS: Concept[] = [
  // Energy metabolism (the classic "same organelle, wrong mechanism" trap)
  C("electron_transport_chain", "energy_pathway", "electron transport chain", "ETC", "oxidative phosphorylation", "OXPHOS", "respiratory chain", "complex I", "complex IV", "ATP synthase", "cytochrome c oxidase"),
  C("beta_oxidation", "energy_pathway", "beta-oxidation", "beta oxidation", "β-oxidation", "fatty acid oxidation", "acyl-CoA dehydrogenase", "MCAD", "carnitine shuttle", "CPT-1", "CPT1"),
  C("tca_cycle", "energy_pathway", "TCA cycle", "citric acid cycle", "Krebs cycle", "tricarboxylic acid cycle"),
  C("glycolysis", "energy_pathway", "glycolysis", "glycolytic", "phosphofructokinase", "PFK-1", "pyruvate kinase"),
  C("gluconeogenesis", "energy_pathway", "gluconeogenesis", "pyruvate carboxylase", "PEP carboxykinase", "PEPCK", "fructose-1,6-bisphosphatase"),
  C("glycogen_metabolism", "energy_pathway", "glycogenolysis", "glycogenesis", "glycogen synthase", "glycogen phosphorylase", "glycogen metabolism"),
  C("hmp_shunt", "energy_pathway", "HMP shunt", "pentose phosphate pathway", "hexose monophosphate shunt", "G6PD pathway"),
  C("urea_cycle", "energy_pathway", "urea cycle", "ornithine transcarbamylase", "OTC deficiency", "carbamoyl phosphate synthetase", "hyperammonemia"),
  C("ketogenesis", "energy_pathway", "ketogenesis", "ketone bodies", "HMG-CoA lyase", "acetoacetate", "beta-hydroxybutyrate"),
  C("fatty_acid_synthesis", "energy_pathway", "fatty acid synthesis", "acetyl-CoA carboxylase", "fatty acid synthase", "citrate shuttle"),
  C("cholesterol_synthesis", "energy_pathway", "cholesterol synthesis", "HMG-CoA reductase", "mevalonate"),
  C("heme_synthesis", "energy_pathway", "heme synthesis", "porphyria", "ALA synthase", "ALA dehydratase", "ferrochelatase"),

  // Lysosomal storage diseases
  C("tay_sachs", "lysosomal_storage", "Tay-Sachs", "Tay Sachs", "hexosaminidase A", "GM2 ganglioside"),
  C("gaucher", "lysosomal_storage", "Gaucher", "glucocerebrosidase", "Gaucher cells"),
  C("niemann_pick", "lysosomal_storage", "Niemann-Pick", "Niemann Pick", "sphingomyelinase"),
  C("fabry", "lysosomal_storage", "Fabry", "alpha-galactosidase A", "α-galactosidase A"),
  C("krabbe", "lysosomal_storage", "Krabbe", "galactocerebrosidase", "globoid cells"),
  C("metachromatic_leukodystrophy", "lysosomal_storage", "metachromatic leukodystrophy", "arylsulfatase A"),
  C("hurler", "lysosomal_storage", "Hurler", "alpha-L-iduronidase", "α-L-iduronidase"),
  C("hunter", "lysosomal_storage", "Hunter syndrome", "iduronate-2-sulfatase", "iduronate sulfatase"),
  C("i_cell", "lysosomal_storage", "I-cell disease", "I cell disease", "mucolipidosis II", "inclusion cell disease", "mannose-6-phosphate", "N-acetylglucosamine-1-phosphotransferase"),

  // Glycogen storage diseases
  C("von_gierke", "glycogen_storage", "von Gierke", "glucose-6-phosphatase", "GSD type I", "GSD I"),
  C("pompe", "glycogen_storage", "Pompe", "acid maltase", "lysosomal alpha-1,4-glucosidase", "GSD type II"),
  C("cori", "glycogen_storage", "Cori disease", "debranching enzyme", "GSD type III"),
  C("mcardle", "glycogen_storage", "McArdle", "myophosphorylase", "GSD type V"),

  // Carbohydrate disorders
  C("hereditary_fructose_intolerance", "carb_disorder", "hereditary fructose intolerance", "aldolase B", "fructose-1-phosphate"),
  C("essential_fructosuria", "carb_disorder", "essential fructosuria", "fructokinase"),
  C("galactosemia", "carb_disorder", "galactosemia", "galactose-1-phosphate uridyltransferase"),

  // Red cell disorders
  C("iron_deficiency_anemia", "anemia", "iron deficiency anemia", "iron-deficiency anaemia", "iron deficiency anaemia", "microcytic hypochromic"),
  C("megaloblastic_anemia", "anemia", "megaloblastic anemia", "megaloblastic anaemia", "pernicious anemia", "B12 deficiency", "folate deficiency", "hypersegmented neutrophils"),
  C("sickle_cell", "anemia", "sickle cell", "HbS", "drepanocyte"),
  C("thalassemia", "anemia", "thalassemia", "thalassaemia", "target cells"),
  C("hereditary_spherocytosis", "anemia", "hereditary spherocytosis", "spherocytes", "spectrin"),
  C("g6pd_deficiency", "anemia", "G6PD deficiency", "Heinz bodies", "bite cells"),

  // Kidney segments and glomerular disease
  C("proximal_tubule", "nephron_segment", "proximal convoluted tubule", "proximal tubule"),
  C("loop_of_henle", "nephron_segment", "loop of Henle", "thick ascending limb", "NKCC2", "Na-K-2Cl"),
  C("distal_tubule", "nephron_segment", "distal convoluted tubule", "distal tubule", "DCT", "NCC"),
  C("collecting_duct", "nephron_segment", "collecting duct", "principal cell", "intercalated cell", "ENaC", "aquaporin-2"),
  C("glomerulus", "nephron_segment", "glomerulus", "glomerular filtration", "Bowman capsule", "podocyte", "glomerular basement membrane"),
  C("minimal_change", "glomerular_disease", "minimal change disease", "foot process effacement"),
  C("fsgs", "glomerular_disease", "focal segmental glomerulosclerosis", "FSGS"),
  C("membranous_nephropathy", "glomerular_disease", "membranous nephropathy", "spike and dome", "PLA2R"),
  C("psgn", "glomerular_disease", "poststreptococcal glomerulonephritis", "post-streptococcal glomerulonephritis", "PSGN"),
  C("iga_nephropathy", "glomerular_disease", "IgA nephropathy", "Berger disease"),
  C("rpgn", "glomerular_disease", "rapidly progressive glomerulonephritis", "RPGN", "crescentic glomerulonephritis", "Goodpasture"),

  // Hypersensitivity
  C("hypersensitivity_1", "hypersensitivity", "type I hypersensitivity", "anaphylaxis", "IgE-mediated", "mast cell degranulation"),
  C("hypersensitivity_2", "hypersensitivity", "type II hypersensitivity", "antibody-mediated cytotoxicity"),
  C("hypersensitivity_3", "hypersensitivity", "type III hypersensitivity", "immune complex", "Arthus reaction", "serum sickness"),
  C("hypersensitivity_4", "hypersensitivity", "type IV hypersensitivity", "delayed-type hypersensitivity", "contact dermatitis"),

  // ECG rhythms
  C("atrial_fibrillation", "rhythm", "atrial fibrillation", "AF", "AFib", "irregularly irregular"),
  C("atrial_flutter", "rhythm", "atrial flutter", "sawtooth flutter waves"),
  C("ventricular_tachycardia", "rhythm", "ventricular tachycardia", "VT", "VTach"),
  C("ventricular_fibrillation", "rhythm", "ventricular fibrillation", "VF", "VFib"),
  C("wpw", "rhythm", "Wolff-Parkinson-White", "WPW", "delta wave"),
  C("complete_heart_block", "rhythm", "third-degree AV block", "complete heart block", "third degree heart block"),
  C("mobitz", "rhythm", "second-degree AV block", "Mobitz", "Wenckebach"),

  // Chest radiograph findings
  C("pneumothorax", "cxr_finding", "pneumothorax", "tension pneumothorax"),
  C("pleural_effusion", "cxr_finding", "pleural effusion", "meniscus sign"),
  C("lobar_pneumonia", "cxr_finding", "lobar pneumonia", "consolidation", "air bronchogram"),
  C("pulmonary_edema", "cxr_finding", "pulmonary edema", "pulmonary oedema", "Kerley B lines", "bat-wing"),

  // Free-standing synonyms (no family: they add matches but never conflict)
  C("myocardial_infarction", undefined, "myocardial infarction", "MI", "STEMI", "NSTEMI", "heart attack"),
  C("heart_failure", undefined, "heart failure", "CHF", "HFrEF", "HFpEF", "congestive heart failure"),
  C("pulmonary_embolism", undefined, "pulmonary embolism", "pulmonary embolus"),
  C("deep_vein_thrombosis", undefined, "deep vein thrombosis", "deep venous thrombosis", "DVT"),
  C("copd", undefined, "chronic obstructive pulmonary disease", "COPD", "emphysema"),
  C("dka", undefined, "diabetic ketoacidosis", "DKA"),
  C("ards", undefined, "acute respiratory distress syndrome", "ARDS", "hyaline membranes"),
  C("sle", undefined, "systemic lupus erythematosus", "SLE", "lupus"),
  C("rheumatoid_arthritis", undefined, "rheumatoid arthritis", "pannus"),
  C("multiple_sclerosis", undefined, "multiple sclerosis", "demyelinating plaques"),
  C("raas", undefined, "renin-angiotensin-aldosterone", "RAAS", "renin angiotensin", "angiotensin II"),
  C("adh", undefined, "antidiuretic hormone", "ADH", "vasopressin", "SIADH"),
  C("pth", undefined, "parathyroid hormone", "PTH", "hyperparathyroidism"),
  C("tuberculosis", undefined, "tuberculosis", "TB", "Mycobacterium tuberculosis", "caseating granuloma"),
];

interface Compiled {
  concept: Concept;
  res: RegExp[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const COMPILED: Compiled[] = CONCEPTS.map((concept) => ({
  concept,
  res: concept.terms.map((t) => {
    const caseSensitive = /^[A-Z0-9-]{2,6}$/.test(t);
    // Word edges that also work for Greek letters and hyphenated phrases.
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t).replace(/\s+/g, "[\\s-]+")}(?![\\p{L}\\p{N}])`, caseSensitive ? "u" : "iu");
  }),
}));

const byId = new Map(CONCEPTS.map((c) => [c.id, c]));

/** Concept ids mentioned anywhere in the text. */
export function expandConcepts(text: string): Set<string> {
  const out = new Set<string>();
  if (!text) return out;
  for (const { concept, res } of COMPILED) if (res.some((re) => re.test(text))) out.add(concept.id);
  return out;
}

export interface SemanticMatch {
  /** Concepts the figure shares with the target */
  shared: string[];
  /** The figure shows a sibling mechanism / disease of the target and not the target itself */
  conflict: boolean;
  conflictWith?: string;
}

/**
 * Compares the target concepts (what the question tests) with the figure's concepts (its title, tags and
 * description). A conflict needs a figure concept in the same family as a target concept while the figure
 * shows none of the target's family members, which keeps multi-pathway overview figures eligible.
 */
export function compareConcepts(target: Set<string>, figure: Set<string>): SemanticMatch {
  const shared = [...target].filter((c) => figure.has(c));
  if (shared.length) return { shared, conflict: false };
  for (const t of target) {
    const fam = byId.get(t)?.family;
    if (!fam) continue;
    for (const f of figure) {
      if (f !== t && byId.get(f)?.family === fam) return { shared, conflict: true, conflictWith: f };
    }
  }
  return { shared, conflict: false };
}

export function conceptLabel(id: string): string {
  return byId.get(id)?.terms[0] ?? id.replace(/_/g, " ");
}

/** Text a figure is judged by. */
export function figureText(m: { title?: string; tags?: string[]; description?: string; caption?: string }): string {
  return [m.title, ...(m.tags ?? []), m.description].filter(Boolean).join(" · ");
}

const NORMAL_RE = /\b(normal|healthy|unremarkable|reference|control)\b/i;

/** True for a figure explicitly showing normal anatomy / histology / a normal study. */
export function isNormalReference(m: { title?: string; tags?: string[]; description?: string }): boolean {
  return NORMAL_RE.test([m.title, ...(m.tags ?? [])].join(" ")) && !/\babnormal\b/i.test(m.title ?? "");
}
