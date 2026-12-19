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

  // Cardiomyopathies and valves (the four-chamber plate and echo images look alike at a glance)
  C("dilated_cardiomyopathy", "cardiomyopathy", "dilated cardiomyopathy", "DCM", "eccentric hypertrophy", "peripartum cardiomyopathy"),
  C("hypertrophic_cardiomyopathy", "cardiomyopathy", "hypertrophic cardiomyopathy", "HCM", "HOCM", "hypertrophic obstructive cardiomyopathy", "asymmetric septal hypertrophy", "systolic anterior motion"),
  C("restrictive_cardiomyopathy", "cardiomyopathy", "restrictive cardiomyopathy", "cardiac amyloidosis", "endomyocardial fibrosis", "Loeffler endocarditis"),
  C("takotsubo", "cardiomyopathy", "takotsubo", "stress cardiomyopathy", "apical ballooning"),
  C("arvc", "cardiomyopathy", "arrhythmogenic right ventricular cardiomyopathy", "ARVC", "epsilon wave"),
  C("aortic_stenosis", "valve_lesion", "aortic stenosis", "calcific aortic stenosis", "bicuspid aortic valve", "pulsus parvus et tardus"),
  C("aortic_regurgitation", "valve_lesion", "aortic regurgitation", "aortic insufficiency", "water hammer pulse", "Corrigan pulse"),
  C("mitral_stenosis", "valve_lesion", "mitral stenosis", "opening snap"),
  C("mitral_regurgitation", "valve_lesion", "mitral regurgitation", "mitral insufficiency", "holosystolic murmur at the apex"),
  C("mitral_valve_prolapse", "valve_lesion", "mitral valve prolapse", "MVP", "midsystolic click", "myxomatous degeneration"),
  C("tricuspid_regurgitation", "valve_lesion", "tricuspid regurgitation", "tricuspid insufficiency"),
  C("pulmonic_stenosis", "valve_lesion", "pulmonic stenosis", "pulmonary valve stenosis"),

  // Congenital heart disease
  C("vsd", "congenital_heart", "ventricular septal defect", "VSD"),
  C("asd", "congenital_heart", "atrial septal defect", "ASD", "ostium secundum", "patent foramen ovale"),
  C("pda", "congenital_heart", "patent ductus arteriosus", "PDA", "machine-like murmur"),
  C("tetralogy_of_fallot", "congenital_heart", "tetralogy of Fallot", "boot-shaped heart", "tet spells"),
  C("transposition", "congenital_heart", "transposition of the great arteries", "transposition of great vessels", "egg on a string"),
  C("coarctation", "congenital_heart", "coarctation of the aorta", "aortic coarctation", "rib notching"),
  C("truncus_arteriosus", "congenital_heart", "persistent truncus arteriosus", "truncus arteriosus"),

  // Pericardium, aorta, vasculitis
  C("pericarditis", "pericardial", "acute pericarditis", "pericarditis", "pericardial friction rub", "diffuse ST elevation"),
  C("cardiac_tamponade", "pericardial", "cardiac tamponade", "pericardial tamponade", "Beck triad", "electrical alternans", "pulsus paradoxus"),
  C("constrictive_pericarditis", "pericardial", "constrictive pericarditis", "pericardial knock", "Kussmaul sign"),
  C("aortic_dissection", "aortic_disease", "aortic dissection", "dissecting aneurysm", "intimal flap"),
  C("aortic_aneurysm", "aortic_disease", "abdominal aortic aneurysm", "AAA", "thoracic aortic aneurysm"),
  C("takayasu", "vasculitis", "Takayasu arteritis", "pulseless disease"),
  C("giant_cell_arteritis", "vasculitis", "giant cell arteritis", "temporal arteritis", "GCA"),
  C("kawasaki", "vasculitis", "Kawasaki disease", "mucocutaneous lymph node syndrome", "coronary artery aneurysm"),
  C("polyarteritis_nodosa", "vasculitis", "polyarteritis nodosa"),
  C("gpa", "vasculitis", "granulomatosis with polyangiitis", "Wegener granulomatosis", "c-ANCA", "PR3-ANCA"),
  C("microscopic_polyangiitis", "vasculitis", "microscopic polyangiitis"),
  C("egpa", "vasculitis", "eosinophilic granulomatosis with polyangiitis", "Churg-Strauss", "EGPA"),
  C("iga_vasculitis", "vasculitis", "IgA vasculitis", "Henoch-Schonlein purpura", "Henoch-Schönlein purpura"),
  C("buerger", "vasculitis", "thromboangiitis obliterans", "Buerger disease"),

  // More ECG rhythms and patterns
  C("first_degree_block", "rhythm", "first-degree AV block", "first degree heart block", "prolonged PR interval"),
  C("torsades", "rhythm", "torsades de pointes", "torsade de pointes", "polymorphic ventricular tachycardia"),
  C("svt", "rhythm", "supraventricular tachycardia", "SVT", "AVNRT", "AV nodal reentrant tachycardia"),
  C("multifocal_atrial_tachycardia", "rhythm", "multifocal atrial tachycardia"),
  C("hyperkalemia_ecg", "ecg_pattern", "peaked T waves", "hyperkalemia ECG", "sine wave pattern"),
  C("brugada", "ecg_pattern", "Brugada syndrome", "Brugada pattern", "coved ST elevation"),
  C("long_qt", "ecg_pattern", "long QT syndrome", "prolonged QT interval", "QT prolongation"),
  C("lvh_ecg", "ecg_pattern", "left ventricular hypertrophy voltage criteria", "Sokolow-Lyon"),

  // Lungs
  C("asthma", "obstructive_lung", "asthma", "Curschmann spirals", "Charcot-Leyden crystals", "status asthmaticus"),
  C("bronchiectasis", "obstructive_lung", "bronchiectasis", "tram-track opacities", "signet ring sign"),
  C("cystic_fibrosis", "obstructive_lung", "cystic fibrosis", "CFTR"),
  C("ipf", "interstitial_lung", "idiopathic pulmonary fibrosis", "IPF", "usual interstitial pneumonia", "honeycomb lung"),
  C("sarcoidosis", "interstitial_lung", "sarcoidosis", "bilateral hilar lymphadenopathy", "noncaseating granulomas", "asteroid bodies"),
  C("asbestosis", "interstitial_lung", "asbestosis", "asbestos bodies", "pleural plaques", "ferruginous bodies"),
  C("silicosis", "interstitial_lung", "silicosis", "eggshell calcification"),
  C("coal_workers", "interstitial_lung", "coal workers pneumoconiosis", "coal workers' pneumoconiosis", "black lung"),
  C("hypersensitivity_pneumonitis", "interstitial_lung", "hypersensitivity pneumonitis", "farmer's lung", "bird fancier's lung"),
  C("lung_adenocarcinoma", "lung_tumor", "lung adenocarcinoma", "adenocarcinoma of the lung", "bronchioloalveolar", "adenocarcinoma in situ of the lung"),
  C("lung_squamous", "lung_tumor", "squamous cell carcinoma of the lung", "squamous cell lung cancer", "lung squamous cell carcinoma"),
  C("small_cell_lung", "lung_tumor", "small cell lung cancer", "small cell carcinoma", "SCLC", "oat cell carcinoma"),
  C("bronchial_carcinoid", "lung_tumor", "bronchial carcinoid", "carcinoid tumor of the lung"),
  C("mesothelioma", "lung_tumor", "mesothelioma", "malignant mesothelioma"),
  C("atelectasis", "cxr_finding", "atelectasis", "lobar collapse"),
  C("sarcoid_cxr", undefined, "hilar adenopathy"),

  // Liver, biliary, pancreas
  C("hemochromatosis", "hepatobiliary", "hemochromatosis", "haemochromatosis", "HFE", "bronze diabetes"),
  C("wilson", "hepatobiliary", "Wilson disease", "hepatolenticular degeneration", "Kayser-Fleischer", "ATP7B", "ceruloplasmin"),
  C("pbc", "hepatobiliary", "primary biliary cholangitis", "primary biliary cirrhosis", "PBC", "antimitochondrial antibody"),
  C("psc", "hepatobiliary", "primary sclerosing cholangitis", "PSC", "beading of bile ducts", "onion skin fibrosis"),
  C("hcc", "hepatobiliary", "hepatocellular carcinoma", "HCC", "hepatoma"),
  C("budd_chiari", "hepatobiliary", "Budd-Chiari", "hepatic vein thrombosis", "nutmeg liver"),
  C("hepatic_steatosis", "hepatobiliary", "hepatic steatosis", "fatty liver", "MASLD", "NAFLD", "macrovesicular steatosis", "steatohepatitis"),
  C("cirrhosis", undefined, "cirrhosis", "portal hypertension", "regenerative nodules", "bridging fibrosis", "caput medusae"),
  C("gallstone_disease", undefined, "cholelithiasis", "gallstones", "gallstone", "acute cholecystitis", "cholecystitis", "biliary colic", "Murphy sign", "choledocholithiasis"),
  C("ascending_cholangitis", undefined, "ascending cholangitis", "acute cholangitis", "Charcot triad", "Reynolds pentad"),
  C("acute_pancreatitis", "pancreatic", "acute pancreatitis", "Cullen sign", "Grey Turner sign"),
  C("chronic_pancreatitis", "pancreatic", "chronic pancreatitis", "pancreatic calcifications"),
  C("pancreatic_cancer", "pancreatic", "pancreatic adenocarcinoma", "pancreatic cancer", "Courvoisier sign", "Trousseau sign"),

  // Gut
  C("crohn", "ibd", "Crohn disease", "Crohn's disease", "terminal ileitis", "skip lesions", "cobblestone mucosa", "string sign", "creeping fat"),
  C("ulcerative_colitis", "ibd", "ulcerative colitis", "crypt abscesses", "lead pipe colon", "pseudopolyps"),
  C("achalasia", "esophageal", "achalasia", "bird's beak", "bird beak"),
  C("barrett", "esophageal", "Barrett esophagus", "Barrett's esophagus", "intestinal metaplasia of the esophagus"),
  C("zenker", "esophageal", "Zenker diverticulum", "pharyngoesophageal diverticulum"),
  C("eosinophilic_esophagitis", "esophageal", "eosinophilic esophagitis", "trachealization of the esophagus"),
  C("esophageal_varices", "esophageal", "esophageal varices", "oesophageal varices"),
  C("mallory_weiss", "esophageal", "Mallory-Weiss", "Boerhaave"),
  C("gastric_ulcer", "ulcer_site", "gastric ulcer", "lesser curvature ulcer"),
  C("duodenal_ulcer", "ulcer_site", "duodenal ulcer", "duodenal bulb ulcer"),
  C("peptic_ulcer", undefined, "peptic ulcer disease", "peptic ulcer", "Helicobacter pylori", "H. pylori"),
  C("celiac", undefined, "celiac disease", "coeliac disease", "villous atrophy", "gluten-sensitive enteropathy", "dermatitis herpetiformis"),
  C("appendicitis", undefined, "appendicitis", "fecalith", "McBurney point"),
  C("hirschsprung", "gi_anomaly", "Hirschsprung disease", "congenital aganglionic megacolon"),
  C("pyloric_stenosis", "gi_anomaly", "hypertrophic pyloric stenosis", "pyloric stenosis", "olive-shaped mass"),
  C("duodenal_atresia", "gi_anomaly", "duodenal atresia", "double bubble sign"),
  C("intussusception", "gi_anomaly", "intussusception", "currant jelly stool", "target sign"),
  C("volvulus", "gi_anomaly", "volvulus", "coffee bean sign", "midgut volvulus"),
  C("meckel", "gi_anomaly", "Meckel diverticulum", "Meckel's diverticulum"),
  C("colorectal_cancer", undefined, "colorectal cancer", "colorectal carcinoma", "colon cancer", "apple core lesion", "adenomatous polyp", "familial adenomatous polyposis", "Lynch syndrome"),

  // Kidney (more)
  C("diabetic_nephropathy", "glomerular_disease", "diabetic nephropathy", "Kimmelstiel-Wilson", "nodular glomerulosclerosis"),
  C("lupus_nephritis", "glomerular_disease", "lupus nephritis", "wire loop lesions", "diffuse proliferative glomerulonephritis"),
  C("alport", "glomerular_disease", "Alport syndrome", "basket-weave"),
  C("membranoproliferative", "glomerular_disease", "membranoproliferative glomerulonephritis", "MPGN", "tram-track appearance"),
  C("renal_amyloidosis", "glomerular_disease", "renal amyloidosis", "apple-green birefringence"),
  C("calcium_oxalate_stone", "renal_stone", "calcium oxalate stone", "calcium oxalate crystals", "envelope-shaped crystals"),
  C("uric_acid_stone", "renal_stone", "uric acid stone", "rhomboid crystals"),
  C("struvite_stone", "renal_stone", "struvite stone", "staghorn calculus", "ammonium magnesium phosphate", "coffin lid crystals"),
  C("cystine_stone", "renal_stone", "cystine stone", "hexagonal crystals", "cystinuria"),
  C("adpkd", "renal_mass", "autosomal dominant polycystic kidney disease", "ADPKD", "polycystic kidney disease"),
  C("arpkd", "renal_mass", "autosomal recessive polycystic kidney disease", "ARPKD"),
  C("rcc", "renal_mass", "renal cell carcinoma", "RCC", "clear cell carcinoma of the kidney"),
  C("wilms", "renal_mass", "Wilms tumor", "nephroblastoma"),
  C("angiomyolipoma", "renal_mass", "angiomyolipoma"),
  C("atn", undefined, "acute tubular necrosis", "muddy brown casts"),
  C("pyelonephritis", undefined, "pyelonephritis", "white blood cell casts", "WBC casts"),
  C("hydronephrosis", undefined, "hydronephrosis", "hydroureter"),
  C("rta_1", "rta", "type 1 renal tubular acidosis", "distal renal tubular acidosis", "distal RTA"),
  C("rta_2", "rta", "type 2 renal tubular acidosis", "proximal renal tubular acidosis", "proximal RTA", "Fanconi syndrome"),
  C("rta_4", "rta", "type 4 renal tubular acidosis", "hyperkalemic renal tubular acidosis", "hypoaldosteronism"),

  // Endocrine
  C("graves", "thyroid_disease", "Graves disease", "Graves' disease", "exophthalmos", "pretibial myxedema", "TSH receptor antibodies"),
  C("hashimoto", "thyroid_disease", "Hashimoto thyroiditis", "Hashimoto's thyroiditis", "chronic lymphocytic thyroiditis", "Hurthle cells"),
  C("subacute_thyroiditis", "thyroid_disease", "subacute granulomatous thyroiditis", "de Quervain thyroiditis"),
  C("papillary_thyroid", "thyroid_cancer", "papillary thyroid carcinoma", "Orphan Annie", "psammoma bodies"),
  C("follicular_thyroid", "thyroid_cancer", "follicular thyroid carcinoma"),
  C("medullary_thyroid", "thyroid_cancer", "medullary thyroid carcinoma", "parafollicular C cells", "calcitonin-secreting"),
  C("anaplastic_thyroid", "thyroid_cancer", "anaplastic thyroid carcinoma"),
  C("cushing", "adrenal", "Cushing syndrome", "Cushing's syndrome", "Cushing disease", "hypercortisolism"),
  C("addison", "adrenal", "Addison disease", "primary adrenal insufficiency", "adrenal insufficiency"),
  C("conn", "adrenal", "primary hyperaldosteronism", "Conn syndrome", "aldosterone-secreting adenoma"),
  C("pheochromocytoma", "adrenal", "pheochromocytoma", "phaeochromocytoma", "chromaffin cell tumor"),
  C("cah", "adrenal", "congenital adrenal hyperplasia", "CAH", "21-hydroxylase deficiency", "11β-hydroxylase deficiency", "17α-hydroxylase deficiency"),
  C("prolactinoma", "pituitary", "prolactinoma", "hyperprolactinemia"),
  C("acromegaly", "pituitary", "acromegaly", "gigantism", "growth hormone-secreting adenoma"),
  C("sheehan", "pituitary", "Sheehan syndrome", "postpartum pituitary necrosis"),
  C("men1", "men", "MEN1", "multiple endocrine neoplasia type 1", "Wermer syndrome"),
  C("men2a", "men", "MEN2A", "multiple endocrine neoplasia type 2A", "Sipple syndrome"),
  C("men2b", "men", "MEN2B", "multiple endocrine neoplasia type 2B", "marfanoid habitus with mucosal neuromas"),

  // Blood
  C("aplastic_anemia", "anemia", "aplastic anemia", "aplastic anaemia", "pancytopenia with hypocellular marrow"),
  C("anemia_chronic_disease", "anemia", "anemia of chronic disease", "anaemia of chronic disease", "anemia of inflammation"),
  C("sideroblastic_anemia", "anemia", "sideroblastic anemia", "ringed sideroblasts"),
  C("autoimmune_hemolytic", "anemia", "autoimmune hemolytic anemia", "warm autoimmune hemolytic anemia", "cold agglutinin disease"),
  C("pnh", "anemia", "paroxysmal nocturnal hemoglobinuria", "PNH"),
  C("lead_poisoning", "anemia", "lead poisoning", "basophilic stippling"),
  C("all", "leukemia", "acute lymphoblastic leukemia", "acute lymphoblastic leukaemia", "B-ALL", "T-ALL", "TdT-positive lymphoblasts"),
  C("aml", "leukemia", "acute myeloid leukemia", "acute myeloid leukaemia", "AML", "Auer rods", "acute promyelocytic leukemia"),
  C("cll", "leukemia", "chronic lymphocytic leukemia", "chronic lymphocytic leukaemia", "CLL", "smudge cells"),
  C("cml", "leukemia", "chronic myeloid leukemia", "chronic myelogenous leukemia", "CML", "Philadelphia chromosome", "BCR-ABL"),
  C("hairy_cell", "leukemia", "hairy cell leukemia", "TRAP-positive"),
  C("hodgkin", "lymphoma", "Hodgkin lymphoma", "Hodgkin's lymphoma", "Reed-Sternberg"),
  C("burkitt", "lymphoma", "Burkitt lymphoma", "starry sky", "t(8;14)"),
  C("follicular_lymphoma", "lymphoma", "follicular lymphoma", "t(14;18)"),
  C("dlbcl", "lymphoma", "diffuse large B-cell lymphoma", "DLBCL"),
  C("mantle_cell", "lymphoma", "mantle cell lymphoma", "t(11;14)", "cyclin D1"),
  C("multiple_myeloma", undefined, "multiple myeloma", "plasma cell myeloma", "rouleaux", "Bence Jones", "punched-out lytic lesions"),
  C("hemophilia", "bleeding_disorder", "hemophilia", "haemophilia", "factor VIII deficiency", "factor IX deficiency"),
  C("von_willebrand", "bleeding_disorder", "von Willebrand disease", "vWF deficiency"),
  C("dic", "bleeding_disorder", "disseminated intravascular coagulation", "DIC"),
  C("ttp", "bleeding_disorder", "thrombotic thrombocytopenic purpura", "TTP", "ADAMTS13"),
  C("itp", "bleeding_disorder", "immune thrombocytopenia", "immune thrombocytopenic purpura", "ITP"),
  C("hus", "bleeding_disorder", "hemolytic uremic syndrome", "haemolytic uraemic syndrome", "HUS"),
  C("heparin_thrombocytopenia", "bleeding_disorder", "heparin-induced thrombocytopenia"),

  // Brain
  C("epidural_hematoma", "intracranial_hemorrhage", "epidural hematoma", "extradural haematoma", "lens-shaped hematoma", "middle meningeal artery"),
  C("subdural_hematoma", "intracranial_hemorrhage", "subdural hematoma", "subdural haematoma", "crescent-shaped hematoma", "bridging veins"),
  C("subarachnoid_hemorrhage", "intracranial_hemorrhage", "subarachnoid hemorrhage", "subarachnoid haemorrhage", "SAH", "berry aneurysm", "thunderclap headache"),
  C("intraparenchymal_hemorrhage", "intracranial_hemorrhage", "intraparenchymal hemorrhage", "intracerebral hemorrhage", "hypertensive hemorrhage", "Charcot-Bouchard"),
  C("mca_stroke", "stroke_territory", "middle cerebral artery stroke", "MCA stroke", "MCA infarct"),
  C("aca_stroke", "stroke_territory", "anterior cerebral artery stroke", "ACA stroke", "ACA infarct"),
  C("pca_stroke", "stroke_territory", "posterior cerebral artery stroke", "PCA stroke", "PCA infarct"),
  C("lacunar_stroke", "stroke_territory", "lacunar infarct", "lacunar stroke"),
  C("alzheimer", "dementia", "Alzheimer disease", "Alzheimer's disease", "neurofibrillary tangles", "amyloid plaques"),
  C("frontotemporal_dementia", "dementia", "frontotemporal dementia", "Pick disease", "Pick bodies"),
  C("lewy_body_dementia", "dementia", "Lewy body dementia", "dementia with Lewy bodies"),
  C("vascular_dementia", "dementia", "vascular dementia", "multi-infarct dementia"),
  C("cjd", "dementia", "Creutzfeldt-Jakob", "prion disease", "spongiform encephalopathy"),
  C("nph", "dementia", "normal pressure hydrocephalus", "wet, wobbly and wacky"),
  C("parkinson", "movement_disorder", "Parkinson disease", "Parkinson's disease", "Lewy bodies", "substantia nigra degeneration"),
  C("huntington", "movement_disorder", "Huntington disease", "Huntington's disease", "caudate atrophy", "CAG repeat"),
  C("guillain_barre", "neuromuscular", "Guillain-Barré syndrome", "Guillain-Barre syndrome", "acute inflammatory demyelinating polyneuropathy"),
  C("myasthenia_gravis", "neuromuscular", "myasthenia gravis", "anti-acetylcholine receptor antibodies"),
  C("lambert_eaton", "neuromuscular", "Lambert-Eaton", "LEMS", "voltage-gated calcium channel antibodies"),
  C("als", "neuromuscular", "amyotrophic lateral sclerosis", "ALS", "Lou Gehrig disease"),
  C("muscular_dystrophy", "neuromuscular", "Duchenne muscular dystrophy", "Becker muscular dystrophy", "Gowers sign", "dystrophin"),
  C("glioblastoma", "brain_tumor", "glioblastoma", "glioblastoma multiforme", "pseudopalisading necrosis", "butterfly glioma"),
  C("meningioma", "brain_tumor", "meningioma", "dural tail"),
  C("schwannoma", "brain_tumor", "vestibular schwannoma", "acoustic neuroma", "schwannoma", "Antoni A"),
  C("oligodendroglioma", "brain_tumor", "oligodendroglioma", "fried egg cells"),
  C("pilocytic_astrocytoma", "brain_tumor", "pilocytic astrocytoma", "Rosenthal fibers"),
  C("medulloblastoma", "brain_tumor", "medulloblastoma", "Homer Wright rosettes"),
  C("ependymoma", "brain_tumor", "ependymoma", "perivascular pseudorosettes"),
  C("craniopharyngioma", "brain_tumor", "craniopharyngioma", "Rathke pouch"),
  C("hemangioblastoma", "brain_tumor", "hemangioblastoma"),

  // Bones and joints
  C("osteosarcoma", "bone_tumor", "osteosarcoma", "Codman triangle", "sunburst pattern"),
  C("ewing", "bone_tumor", "Ewing sarcoma", "onion skin periosteal reaction", "t(11;22)"),
  C("giant_cell_tumor", "bone_tumor", "giant cell tumor of bone", "soap bubble appearance"),
  C("osteochondroma", "bone_tumor", "osteochondroma", "exostosis"),
  C("chondrosarcoma", "bone_tumor", "chondrosarcoma"),
  C("osteoid_osteoma", "bone_tumor", "osteoid osteoma"),
  C("osteoarthritis", "arthritis", "osteoarthritis", "Heberden nodes", "Bouchard nodes", "osteophytes"),
  C("gout", "arthritis", "gout", "gouty arthritis", "negatively birefringent", "monosodium urate", "tophi", "podagra"),
  C("pseudogout", "arthritis", "pseudogout", "calcium pyrophosphate deposition", "CPPD", "positively birefringent", "chondrocalcinosis"),
  C("septic_arthritis", "arthritis", "septic arthritis", "infectious arthritis"),
  C("ankylosing_spondylitis", "arthritis", "ankylosing spondylitis", "bamboo spine", "sacroiliitis"),
  C("psoriatic_arthritis", "arthritis", "psoriatic arthritis", "pencil-in-cup", "dactylitis"),
  C("reactive_arthritis", "arthritis", "reactive arthritis", "Reiter syndrome"),
  C("osteoporosis", "bone_disease", "osteoporosis", "vertebral compression fracture"),
  C("osteomalacia", "bone_disease", "osteomalacia", "rickets", "rachitic rosary", "Looser zones"),
  C("paget_bone", "bone_disease", "Paget disease of bone", "osteitis deformans", "mosaic bone"),
  C("osteopetrosis", "bone_disease", "osteopetrosis", "marble bone disease"),

  // Skin
  C("pemphigus", "bullous", "pemphigus vulgaris", "Nikolsky sign", "intraepidermal blister", "desmoglein"),
  C("bullous_pemphigoid", "bullous", "bullous pemphigoid", "subepidermal blister", "hemidesmosome"),
  C("melanoma", "skin_cancer", "melanoma", "malignant melanoma", "Breslow thickness"),
  C("basal_cell", "skin_cancer", "basal cell carcinoma", "rodent ulcer", "palisading nuclei"),
  C("skin_squamous", "skin_cancer", "squamous cell carcinoma of the skin", "cutaneous squamous cell carcinoma", "keratin pearls"),
  C("seborrheic_keratosis", "skin_cancer", "seborrheic keratosis", "stuck-on appearance", "Leser-Trelat"),
  C("actinic_keratosis", "skin_cancer", "actinic keratosis", "solar keratosis"),
  C("psoriasis", "papulosquamous", "psoriasis", "Auspitz sign", "Munro microabscesses", "silvery scales"),
  C("lichen_planus", "papulosquamous", "lichen planus", "Wickham striae", "sawtooth rete ridges"),
  C("atopic_dermatitis", "papulosquamous", "atopic dermatitis", "eczema"),

  // Infections
  C("malaria", "blood_parasite", "malaria", "Plasmodium falciparum", "Plasmodium vivax", "banana-shaped gametocytes", "Schuffner dots"),
  C("babesiosis", "blood_parasite", "babesiosis", "Babesia", "Maltese cross"),
  C("trypanosomiasis", "blood_parasite", "trypanosomiasis", "Trypanosoma", "Chagas disease", "sleeping sickness"),
  C("candida", "fungus", "Candida albicans", "candidiasis", "pseudohyphae", "germ tubes"),
  C("aspergillus", "fungus", "Aspergillus", "aspergillosis", "aspergilloma", "acute-angle branching"),
  C("mucor", "fungus", "Mucor", "mucormycosis", "Rhizopus", "right-angle branching", "nonseptate hyphae"),
  C("cryptococcus", "fungus", "Cryptococcus neoformans", "cryptococcal meningitis", "India ink"),
  C("histoplasma", "fungus", "Histoplasma capsulatum", "histoplasmosis"),
  C("blastomyces", "fungus", "Blastomyces dermatitidis", "blastomycosis", "broad-based budding"),
  C("coccidioides", "fungus", "Coccidioides immitis", "coccidioidomycosis", "spherules", "valley fever"),
  C("pneumocystis", "fungus", "Pneumocystis jirovecii", "Pneumocystis pneumonia", "PCP pneumonia"),
  C("hsv", "herpesvirus", "herpes simplex virus", "HSV-1", "HSV-2", "Tzanck smear", "Cowdry type A"),
  C("vzv", "herpesvirus", "varicella-zoster virus", "varicella", "herpes zoster", "shingles", "chickenpox"),
  C("ebv", "herpesvirus", "Epstein-Barr virus", "EBV", "infectious mononucleosis", "atypical lymphocytes"),
  C("cmv", "herpesvirus", "cytomegalovirus", "CMV", "owl's eye inclusions"),
  C("hiv", undefined, "human immunodeficiency virus", "HIV", "AIDS"),
  C("viral_hepatitis", undefined, "viral hepatitis", "hepatitis B", "hepatitis C", "HBV", "HCV", "ground glass hepatocytes"),
  C("syphilis", undefined, "syphilis", "Treponema pallidum", "chancre", "gumma"),
  C("endocarditis", undefined, "infective endocarditis", "endocarditis", "vegetations", "Janeway lesions", "Osler nodes"),
  C("rheumatic_fever", undefined, "rheumatic fever", "rheumatic heart disease", "Aschoff bodies", "Anitschkow cells"),

  // Genetics and reproduction
  C("down_syndrome", "aneuploidy", "Down syndrome", "trisomy 21"),
  C("edwards", "aneuploidy", "Edwards syndrome", "trisomy 18", "rocker-bottom feet", "clenched fists with overlapping fingers"),
  C("patau", "aneuploidy", "Patau syndrome", "trisomy 13", "holoprosencephaly"),
  C("turner", "aneuploidy", "Turner syndrome", "45,X", "45,XO", "streak ovaries", "webbed neck"),
  C("klinefelter", "aneuploidy", "Klinefelter syndrome", "47,XXY"),
  C("placenta_previa", "placental", "placenta previa", "placenta praevia", "painless vaginal bleeding"),
  C("placental_abruption", "placental", "placental abruption", "abruptio placentae"),
  C("placenta_accreta", "placental", "placenta accreta", "placenta increta", "placenta percreta"),
  C("seminoma", "germ_cell_tumor", "seminoma", "dysgerminoma", "fried egg appearance"),
  C("yolk_sac", "germ_cell_tumor", "yolk sac tumor", "endodermal sinus tumor", "Schiller-Duval bodies"),
  C("choriocarcinoma", "germ_cell_tumor", "choriocarcinoma"),
  C("teratoma", "germ_cell_tumor", "teratoma", "dermoid cyst"),
  C("fibroadenoma", "breast_mass", "fibroadenoma"),
  C("phyllodes", "breast_mass", "phyllodes tumor"),
  C("ductal_carcinoma", "breast_mass", "invasive ductal carcinoma", "ductal carcinoma in situ", "DCIS", "comedocarcinoma"),
  C("lobular_carcinoma", "breast_mass", "invasive lobular carcinoma", "lobular carcinoma in situ", "single-file cells", "E-cadherin loss"),
  C("endometriosis", undefined, "endometriosis", "chocolate cyst", "endometrioma"),
  C("pcos", undefined, "polycystic ovary syndrome", "PCOS", "string of pearls ovary"),

  // Free-standing synonyms (no family: they add matches but never conflict)
  C("myocardial_infarction", undefined, "myocardial infarction", "MI", "STEMI", "NSTEMI", "heart attack", "coagulative necrosis of myocardium", "LAD occlusion"),
  C("hypertension", undefined, "hypertension", "HTN", "high blood pressure"),
  C("atherosclerosis", undefined, "atherosclerosis", "atheroma", "fatty streak", "foam cells"),
  C("angina", undefined, "stable angina", "unstable angina", "Prinzmetal angina", "angina pectoris"),
  C("nephrotic_syndrome", undefined, "nephrotic syndrome"),
  C("nephritic_syndrome", undefined, "nephritic syndrome"),
  C("sepsis", undefined, "sepsis", "septic shock"),
  C("heart_failure", undefined, "heart failure", "CHF", "HFrEF", "HFpEF", "congestive heart failure"),
  C("pulmonary_embolism", undefined, "pulmonary embolism", "pulmonary embolus"),
  C("deep_vein_thrombosis", undefined, "deep vein thrombosis", "deep venous thrombosis", "DVT"),
  C("copd", "obstructive_lung", "chronic obstructive pulmonary disease", "COPD", "emphysema", "chronic bronchitis", "centriacinar emphysema", "panacinar emphysema", "alpha-1 antitrypsin deficiency"),
  C("dka", undefined, "diabetic ketoacidosis", "DKA"),
  C("ards", undefined, "acute respiratory distress syndrome", "ARDS", "hyaline membranes"),
  C("sle", undefined, "systemic lupus erythematosus", "SLE", "lupus"),
  C("rheumatoid_arthritis", "arthritis", "rheumatoid arthritis", "pannus", "ulnar deviation", "swan neck deformity", "rheumatoid nodules"),
  C("multiple_sclerosis", undefined, "multiple sclerosis", "demyelinating plaques"),
  C("raas", undefined, "renin-angiotensin-aldosterone", "RAAS", "renin angiotensin", "angiotensin II"),
  C("adh", undefined, "antidiuretic hormone", "ADH", "vasopressin", "SIADH"),
  C("pth", undefined, "parathyroid hormone", "PTH", "hyperparathyroidism"),
  C("tuberculosis", undefined, "tuberculosis", "TB", "Mycobacterium tuberculosis", "caseating granuloma"),
];

interface Compiled {
  concept: Concept;
  res: RegExp[];
  /** Cheap substring pre-check per term (its first word); the regex runs only when a needle is present */
  needles: { s: string; cs: boolean }[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isCaseSensitive = (t: string) => /^[A-Z0-9-]{2,6}$/.test(t);

const COMPILED: Compiled[] = CONCEPTS.map((concept) => ({
  concept,
  res: concept.terms.map((t) => {
    // Word edges that also work for Greek letters and hyphenated phrases.
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t).replace(/\s+/g, "[\\s-]+")}(?![\\p{L}\\p{N}])`, isCaseSensitive(t) ? "u" : "iu");
  }),
  needles: concept.terms.map((t) => (isCaseSensitive(t) ? { s: t, cs: true } : { s: t.toLowerCase().split(/[\s-]+/)[0], cs: false })),
}));

const byId = new Map(CONCEPTS.map((c) => [c.id, c]));

/** Concept ids mentioned anywhere in the text. */
export function expandConcepts(text: string): Set<string> {
  const out = new Set<string>();
  if (!text) return out;
  const lower = text.toLowerCase();
  for (const { concept, res, needles } of COMPILED) {
    // Most of the 300+ concepts are absent from any one text: skip their regexes after a substring check.
    if (!needles.some((n) => (n.cs ? text : lower).includes(n.s))) continue;
    if (res.some((re, i) => (needles[i].cs ? text : lower).includes(needles[i].s) && re.test(text))) out.add(concept.id);
  }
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
