// Official NHS England MSRA Clinical Problem Solving (CPS) blueprint, Band 1–4 scaled scoring,
// and a built-in 5-item demo block (2 SBAs + 1 linked 3-case EMQ set) so users can try MSRA CPS immediately.

import type { Block, MsraDomain, MsraTopicArea, OrganSystem, Question } from "../types";

export const MSRA_PAPER_ITEMS = 86;
export const MSRA_PAPER_MINUTES = 75;
export const MSRA_SECONDS_PER_ITEM = Math.round((MSRA_PAPER_MINUTES * 60) / MSRA_PAPER_ITEMS); // ~52 s
export const MSRA_MEAN = 250;
export const MSRA_SD = 40;

export const MSRA_EMQ_INSTRUCTION =
  "Select one option only from the list. Each option may be selected once, more than once, or not at all.";

export const MSRA_DOMAIN_META: Record<MsraDomain, { short: string; hint: string }> = {
  Diagnosis: { short: "Diagnosis", hint: "Synthesising a tight symptom + sign cluster into the single most likely condition" },
  Investigation: { short: "Investigation", hint: "Single best confirming or rule-out test; radiation-sparing NHS stewardship" },
  Emergency: { short: "Emergency", hint: "Immediate bedside life- or organ-saving action" },
  Prescribing: { short: "Prescribing", hint: "NICE/BNF 1st-line drug, route/formulation precision, contraindications & ADRs" },
  "Management (non-prescribing)": { short: "Management", hint: "Self-management, reassurance, physio, 2WW suspected cancer referral, DVLA" },
};

export interface MsraScoreEstimate {
  scaledScore: number;
  band: 1 | 2 | 3 | 4;
  bandLabel: string;
  tone: "bad" | "amber" | "accent" | "good";
  summary: string;
}

/**
 * Estimates NHS England MSRA CPS scaled score (cohort mean 250, SD 40) and Band 1–4 from raw percentage.
 * Uses a realistic UK FY2 benchmark (~68% raw ≈ mean 250; ±12% raw ≈ ±1 SD = ±40 scaled points).
 * Official NHS England Band 1 cutoff is <= 185 (fail / elimination).
 */
export function estimateMsraScore(pct: number): MsraScoreEstimate {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const scaledScore = Math.max(100, Math.min(370, Math.round(MSRA_MEAN + ((clamped - 68) / 12) * MSRA_SD)));
  if (scaledScore <= 185) {
    return {
      scaledScore,
      band: 1,
      bandLabel: "Band 1 (Fail / Elimination)",
      tone: "bad",
      summary: "Below the NHS England minimum threshold (≤ 185). Focus on high-frequency NICE CKS 1st-line rules, red flags, and BNF prescribing safety.",
    };
  }
  if (scaledScore <= 225) {
    return {
      scaledScore,
      band: 2,
      bandLabel: "Band 2 (Below Average)",
      tone: "amber",
      summary: "Above the elimination floor but below cohort mean (250). Drill EMQ discriminators, UKMEC contraception, and NICE NG12 2WW thresholds.",
    };
  }
  if (scaledScore <= 270) {
    return {
      scaledScore,
      band: 3,
      bandLabel: "Band 3 (Good / Competitive)",
      tone: "accent",
      summary: "Solid FY2 clinical judgement around or above cohort mean (250). Tighten 52-second pacing and route/contraindication traps to reach Band 4.",
    };
  }
  return {
    scaledScore,
    band: 4,
    bandLabel: "Band 4 (Top Band / Direct Offer Range)",
    tone: "good",
    summary: "Strong Band 4 trajectory (> 270) consistent with top-decile GP/specialty direct-offer scores.",
  };
}

export function msraTopicToSystem(topic: MsraTopicArea): OrganSystem {
  switch (topic) {
    case "Cardiovascular":
      return "Cardiovascular";
    case "Dermatology / ENT / Eyes":
      return "Dermatology";
    case "Endocrinology / Metabolic":
      return "Endocrine";
    case "Gastroenterology / Nutrition":
      return "Gastrointestinal";
    case "Infectious disease / Haematology / Immunology / Allergies / Genetics":
      return "Immunology";
    case "Musculoskeletal":
      return "Musculoskeletal";
    case "Paediatrics":
      return "Multisystem";
    case "Pharmacology and therapeutics":
      return "Pharmacology";
    case "Psychiatry / Neurology":
      return "Neurology";
    case "Renal / Urology":
      return "Renal";
    case "Reproductive":
      return "Reproductive";
    case "Respiratory":
      return "Respiratory";
  }
}

// ---------- Built-in MSRA CPS Demo Block (2 SBAs + 1 Linked 3-Case EMQ Set) ----------

export const MSRA_DEMO_BLOCK_ID = "demo_msra_cps";
const t0 = Date.UTC(2026, 2, 1);

const EMQ_ANTIBIOTIC_CHOICES = [
  { id: "A", text: "Amoxicillin" },
  { id: "B", text: "Ciprofloxacin" },
  { id: "C", text: "Clarithromycin" },
  { id: "D", text: "Co-amoxiclav" },
  { id: "E", text: "Doxycycline" },
  { id: "F", text: "Gentamicin" },
  { id: "G", text: "Nitrofurantoin" },
  { id: "H", text: "Trimethoprim" },
];

export const MSRA_DEMO_QUESTIONS: Question[] = [
  // SBA 1 — Dermatology / ENT / Eyes · Prescribing (Route/formulation precision)
  {
    id: "demo_msra_q1",
    blockId: MSRA_DEMO_BLOCK_ID,
    createdAt: t0,
    exam: "msra_cps",
    style: "free120",
    format: "msra_sba",
    granularity: "management",
    system: "Dermatology",
    yieldTag: "Pharm",
    msra: {
      format: "SBA",
      topicArea: "Dermatology / ENT / Eyes",
      domain: "Prescribing",
      header: "Ear problem",
      ukGuidelineRef: "NICE CKS: Otitis externa (2024)",
      keyPivot: "Pain on tragal pressure + oedematous canal with intact tympanic membrane and no systemic spread → topical antibiotic + corticosteroid ear drops (never oral antibiotics).",
    },
    stem: "A 29-year-old keen swimmer attends her GP with a 3-day history of right ear pain and itch. She is systemically well and apyrexial. Tragal pressure elicits pain. Otoscopy shows an erythematous, mildly oedematous external auditory canal with scanty debris; the tympanic membrane is visible and intact.",
    leadIn: "Select the single most appropriate treatment from the list below. Select one option only.",
    choices: [
      { id: "A", text: "Oral amoxicillin" },
      { id: "B", text: "Oral ciprofloxacin" },
      { id: "C", text: "Oral flucloxacillin" },
      { id: "D", text: "Reassurance and analgesia alone" },
      { id: "E", text: "Topical antibiotic and corticosteroid ear drops" },
      { id: "F", text: "Topical clotrimazole ear drops" },
    ],
    correctChoiceId: "E",
    explanation: {
      walkthrough: "**Key Pivot:** Tragal tenderness with an erythematous, mildly oedematous ear canal and an intact tympanic membrane in a swimmer is classic **acute otitis externa** (*Pseudomonas aeruginosa* or *Staphylococcus aureus*).\n\nPer **NICE CKS (Otitis externa)**, first-line treatment for uncomplicated acute otitis externa is a **topical antibiotic with or without a topical corticosteroid** (e.g. Otomize — neomycin/dexamethasone/acetic acid — or ciprofloxacin/dexamethasone drops) for 7 days, alongside analgesia and water precautions. Systemic oral antibiotics are reserved for cellulitis extending beyond the ear canal or suspected malignant otitis externa.",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) Oral amoxicillin is ineffective against *Pseudomonas* and oral antibiotics are not indicated for uncomplicated otitis externa." },
        { choiceId: "B", text: "(Choice B) Oral ciprofloxacin is reserved for malignant (necrotising) otitis externa (typically older patients with diabetes and severe unremitting otalgia/granulation tissue)." },
        { choiceId: "C", text: "(Choice C) Oral flucloxacillin is only indicated if spreading cellulitis extends beyond the external ear canal (e.g. pinna/face)." },
        { choiceId: "D", text: "(Choice D) Analgesia alone is insufficient once active bacterial inflammation and canal oedema are established." },
        { choiceId: "E", text: "(Choice E) **Correct** — NICE CKS first-line therapy for uncomplicated acute otitis externa with an intact tympanic membrane." },
        { choiceId: "F", text: "(Choice F) Topical clotrimazole is for fungal otitis externa (otomycosis), typically presenting with black/white 'wet newspaper' debris after prolonged antibiotic drops." },
      ],
      educationalObjective: "Treat uncomplicated acute otitis externa first-line with topical antibiotic + corticosteroid ear drops; avoid oral antibiotics unless cellulitis spreads beyond the canal.",
      faFactTag: "NICE CKS: Otitis externa — Topical therapy first-line",
    },
    sourceFact: { title: "Acute otitis externa (NICE CKS)", fact: "Topical antibiotic + steroid drops first-line; avoid oral antibiotics unless spreading cellulitis." },
    qualityFlags: [],
    tags: ["MSRA CPS", "SBA", "Dermatology / ENT / Eyes", "Prescribing"],
  },

  // SBA 2 — Renal / Urology · Investigation (Contextual timeline red herring + NICE NG12 / renal colic)
  {
    id: "demo_msra_q2",
    blockId: MSRA_DEMO_BLOCK_ID,
    createdAt: t0 + 1,
    exam: "msra_cps",
    style: "free120",
    format: "msra_sba",
    granularity: "mimic",
    system: "Renal",
    yieldTag: "Pathophys",
    msra: {
      format: "SBA",
      topicArea: "Renal / Urology",
      domain: "Investigation",
      header: "Blood in urine",
      ukGuidelineRef: "NICE NG118: Renal and ureteric stones (2019)",
      keyPivot: "Sudden colicky loin-to-groin pain + visible haematuria = ureteric calculus; 'returned from Malawi yesterday' is a timeline red herring (too acute for schistosomiasis incubation). Low-dose non-contrast CT KUB within 24 hours is first-line in non-pregnant adults.",
    },
    stem: "A 38-year-old man presents to the Emergency Department with sudden-onset severe left loin pain radiating to the groin and visible haematuria. He returned from a 1-week trip to Malawi yesterday. Observations: temperature 36.8°C, pulse 94/min, BP 138/84 mmHg. Urine dipstick shows blood 3+ and negative nitrites and leucocytes.",
    leadIn: "Select the single most appropriate investigation from the list below. Select one option only.",
    choices: [
      { id: "A", text: "CT KUB (non-contrast)" },
      { id: "B", text: "Flexible cystoscopy" },
      { id: "C", text: "Midstream urine microscopy for ova and parasites" },
      { id: "D", text: "Plain abdominal X-ray (KUB)" },
      { id: "E", text: "Renal tract ultrasound scan" },
      { id: "F", text: "Urgent contrast-enhanced CT abdomen and pelvis" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: "**Key Pivot:** Acute colicky loin-to-groin pain with visible haematuria and no fever/leucocytes is classic **acute ureteric colic (renal stone)**. Returning from Malawi *yesterday* is a classic MSRA timeline red herring—*Schistosoma haematobium* requires weeks to mature and causes painless terminal haematuria.\n\nPer **NICE NG118 (Renal and ureteric stones)**, offer **urgent (within 24 hours) low-dose non-contrast CT KUB** to all non-pregnant adults with suspected renal colic.",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) **Correct** — NICE NG118 first-line diagnostic imaging within 24 h for suspected ureteric stone in non-pregnant adults." },
        { choiceId: "B", text: "(Choice B) Flexible cystoscopy is used for painless visible haematuria in suspected bladder cancer (NICE NG12 age ≥ 45 without UTI), not acute colic." },
        { choiceId: "C", text: "(Choice C) Terminal urine microscopy for *S. haematobium* ova is appropriate for painless haematuria weeks–months after freshwater exposure, not acute colic the day after travel." },
        { choiceId: "D", text: "(Choice D) Plain KUB X-ray misses radiolucent uric acid stones and has low sensitivity compared with CT KUB." },
        { choiceId: "E", text: "(Choice E) Ultrasound is first-line in **pregnant women** and **children/young people** (radiation-sparing), not non-pregnant adults." },
        { choiceId: "F", text: "(Choice F) IV contrast obscures radiopaque stones and is unnecessary for uncomplicated renal colic." },
      ],
      educationalObjective: "In non-pregnant adults with acute loin-to-groin pain and haematuria, offer urgent low-dose non-contrast CT KUB (use ultrasound first in pregnancy and children).",
      faFactTag: "NICE NG118: Renal & ureteric stones — CT KUB first-line",
    },
    sourceFact: { title: "Renal colic imaging (NICE NG118)", fact: "Low-dose non-contrast CT KUB within 24h for non-pregnant adults; USS first in pregnancy & children." },
    qualityFlags: [],
    tags: ["MSRA CPS", "SBA", "Renal / Urology", "Investigation"],
  },

  // EMQ Set (3 linked cases) — Pharmacology and therapeutics · Prescribing (Side effects of antibiotics)
  {
    id: "demo_msra_q3",
    blockId: MSRA_DEMO_BLOCK_ID,
    createdAt: t0 + 2,
    exam: "msra_cps",
    style: "free120",
    format: "msra_emq",
    granularity: "contraindication",
    system: "Pharmacology",
    yieldTag: "Pharm",
    setId: "emq_abx_adr",
    setIndex: 0,
    setSize: 3,
    msra: {
      format: "EMQ",
      topicArea: "Pharmacology and therapeutics",
      domain: "Prescribing",
      header: "Side effects of antibiotics",
      instruction: MSRA_EMQ_INSTRUCTION,
      ukGuidelineRef: "BNF & MHRA Drug Safety Update: Fluoroquinolones",
      keyPivot: "Acute painful swelling above the heel in an older adult taking prednisolone + antibiotic = Achilles tendonitis / tendon rupture caused by a fluoroquinolone (ciprofloxacin).",
      unusedOptionPearls: "Clarithromycin: CYP450 inhibitor (statin myopathy/warfarin ↑INR) & QT prolongation. Doxycycline: photosensitivity & oesophageal ulceration. Trimethoprim: hyperkalaemia & teratogenic folate antagonism in 1st trimester.",
    },
    stem: "A 68-year-old man with polymyalgia rheumatica taking oral prednisolone develops sudden bilateral posterior ankle pain and swelling 4 days into an oral antibiotic course for acute prostatitis.",
    leadIn: "For each patient, what is the most likely causative drug?",
    choices: EMQ_ANTIBIOTIC_CHOICES,
    correctChoiceId: "B",
    explanation: {
      walkthrough: "**Key Pivot:** Bilateral posterior ankle pain in a patient over 60 taking **corticosteroids** after starting antibiotics for prostatitis is classic **fluoroquinolone-induced Achilles tendinitis/rupture**.\n\nPer the **BNF & MHRA**, **ciprofloxacin** carries a marked risk of tendon damage (especially in patients aged > 60 or co-prescribed corticosteroids) and must be stopped immediately at the first sign of tendon pain.",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "B", text: "(Choice B) **Correct** — Ciprofloxacin causes Achilles tendinitis/rupture, potentiated by age > 60 and oral steroids." },
        { choiceId: "A", text: "(Choice A) Amoxicillin causes maculopapular rash in EBV glandular fever and *C. difficile* diarrhoea, not tendinitis." },
        { choiceId: "D", text: "(Choice D) Co-amoxiclav is classically associated with delayed cholestatic jaundice." },
        { choiceId: "F", text: "(Choice F) Gentamicin causes nephrotoxicity and vestibulo-cochlear ototoxicity." },
      ],
      educationalObjective: "Stop fluoroquinolones (ciprofloxacin) immediately at the first sign of tendon pain; risk is sharply increased by age > 60 and concurrent corticosteroids.",
      faFactTag: "BNF / MHRA: Ciprofloxacin tendinopathy",
    },
    sourceFact: { title: "Antibiotic ADRs — Ciprofloxacin", fact: "Fluoroquinolones cause Achilles tendonitis/rupture, especially with age >60 or steroids." },
    qualityFlags: [],
    tags: ["MSRA CPS", "EMQ", "Pharmacology and therapeutics", "Prescribing"],
  },
  {
    id: "demo_msra_q4",
    blockId: MSRA_DEMO_BLOCK_ID,
    createdAt: t0 + 3,
    exam: "msra_cps",
    style: "free120",
    format: "msra_emq",
    granularity: "contraindication",
    system: "Pharmacology",
    yieldTag: "Pharm",
    setId: "emq_abx_adr",
    setIndex: 1,
    setSize: 3,
    msra: {
      format: "EMQ",
      topicArea: "Pharmacology and therapeutics",
      domain: "Prescribing",
      header: "Side effects of antibiotics",
      instruction: MSRA_EMQ_INSTRUCTION,
      ukGuidelineRef: "BNF: Co-amoxiclav hepatotoxicity",
      keyPivot: "Painless obstructive/cholestatic jaundice (↑↑ ALP, ↑ bilirubin, mild ALT rise) emerging 2–4 weeks AFTER finishing a short course of antibiotics is classic for co-amoxiclav (clavulanic acid).",
      unusedOptionPearls: "Nitrofurantoin: pulmonary fibrosis (chronic prophylaxis) & contraindicated if eGFR < 45 mL/min. Gentamicin: ototoxicity & nephrotoxicity.",
    },
    stem: "A 61-year-old man presents with painless jaundice and dark urine 3 weeks after completing a 7-day antibiotic course for an infected dog bite. Bloods show: bilirubin 92 µmol/L (< 21), ALP 410 U/L (30–130), ALT 68 U/L (< 40). Abdominal ultrasound is normal.",
    leadIn: "For each patient, what is the most likely causative drug?",
    choices: EMQ_ANTIBIOTIC_CHOICES,
    correctChoiceId: "D",
    explanation: {
      walkthrough: "**Key Pivot:** Delayed **cholestatic drug-induced liver injury** (markedly raised ALP + bilirubin with normal biliary tree on ultrasound) appearing **2–6 weeks after** a course of antibiotics for an **animal bite** is classic for **co-amoxiclav** (the clavulanic acid component; flucloxacillin is the other UK classic).",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "D", text: "(Choice D) **Correct** — Co-amoxiclav is first-line for animal bites (NICE NG184) and causes delayed cholestatic jaundice up to 6 weeks post-treatment." },
        { choiceId: "A", text: "(Choice A) Amoxicillin alone rarely causes cholestatic hepatitis; the clavulanic acid in co-amoxiclav drives the cholestatic risk." },
        { choiceId: "C", text: "(Choice C) Clarithromycin can cause hepatotoxicity rarely, but is not standard therapy for dog bites." },
      ],
      educationalObjective: "Co-amoxiclav (and flucloxacillin) characteristically cause delayed cholestatic jaundice up to 6 weeks after completing therapy.",
      faFactTag: "BNF: Co-amoxiclav delayed cholestatic jaundice",
    },
    sourceFact: { title: "Antibiotic ADRs — Co-amoxiclav", fact: "Causes delayed cholestatic hepatitis 2–6 weeks after completion." },
    qualityFlags: [],
    tags: ["MSRA CPS", "EMQ", "Pharmacology and therapeutics", "Prescribing"],
  },
  {
    id: "demo_msra_q5",
    blockId: MSRA_DEMO_BLOCK_ID,
    createdAt: t0 + 4,
    exam: "msra_cps",
    style: "free120",
    format: "msra_emq",
    granularity: "contraindication",
    system: "Pharmacology",
    yieldTag: "Pharm",
    setId: "emq_abx_adr",
    setIndex: 2,
    setSize: 3,
    msra: {
      format: "EMQ",
      topicArea: "Pharmacology and therapeutics",
      domain: "Prescribing",
      header: "Side effects of antibiotics",
      instruction: MSRA_EMQ_INSTRUCTION,
      ukGuidelineRef: "NICE NG112 & BNF: Nitrofurantoin",
      keyPivot: "Progressive dry cough + exertional dyspnoea + bilateral fine end-inspiratory crackles in an older woman on long-term prophylactic UTI antibiotics = nitrofurantoin-induced pulmonary fibrosis.",
      unusedOptionPearls: "Amoxicillin: EBV maculopapular rash. Gentamicin: nephro/ototoxicity. Trimethoprim: hyperkalaemia & ↓eGFR artefactual Cr rise.",
    },
    stem: "A 74-year-old woman taking a nightly prophylactic antibiotic for recurrent UTIs for 14 months presents with a 3-month history of progressive exertional breathlessness and dry cough. Examination reveals fine bibasal inspiratory crackles. Chest X-ray shows bilateral lower-zone reticular shadowing.",
    leadIn: "For each patient, what is the most likely causative drug?",
    choices: EMQ_ANTIBIOTIC_CHOICES,
    correctChoiceId: "G",
    explanation: {
      walkthrough: "**Key Pivot:** Insidious **interstitial lung disease / pulmonary fibrosis** (progressive dyspnoea, dry cough, bibasal fine crackles, reticular shadowing) after > 6 months of **nightly UTI prophylaxis** is a high-yield **BNF / MHRA** adverse effect of **nitrofurantoin**.\n\nRemember also that nitrofurantoin is contraindicated when **eGFR < 45 mL/min** (poor urinary concentration and heightened toxicity).",
      comparisonTable: "",
      choiceBreakdown: [
        { choiceId: "G", text: "(Choice G) **Correct** — Long-term nitrofurantoin causes chronic interstitial pneumonitis / pulmonary fibrosis (as well as acute pneumonitis and peripheral neuropathy)." },
        { choiceId: "H", text: "(Choice H) Trimethoprim is also used for UTI prophylaxis, but causes hyperkalaemia and marrow suppression rather than pulmonary fibrosis." },
        { choiceId: "F", text: "(Choice F) Gentamicin is IV/IM and causes nephrotoxicity/ototoxicity, not chronic UTI-prophylaxis lung fibrosis." },
      ],
      educationalObjective: "Monitor patients on long-term prophylactic nitrofurantoin for pulmonary fibrosis (dry cough, dyspnoea, bibasal crackles) and hepatotoxicity; avoid if eGFR < 45 mL/min.",
      faFactTag: "BNF / MHRA: Nitrofurantoin pulmonary fibrosis",
    },
    sourceFact: { title: "Antibiotic ADRs — Nitrofurantoin", fact: "Chronic UTI prophylaxis causes pulmonary fibrosis; avoid if eGFR < 45." },
    qualityFlags: [],
    tags: ["MSRA CPS", "EMQ", "Pharmacology and therapeutics", "Prescribing"],
  },
];

export const MSRA_DEMO_BLOCK: Block = {
  id: MSRA_DEMO_BLOCK_ID,
  title: "Demo · MSRA CPS (2 SBAs + 3-Case EMQ)",
  createdAt: t0,
  questionIds: MSRA_DEMO_QUESTIONS.map((q) => q.id),
  exam: "msra_cps",
  kind: "demo",
  settings: {
    count: MSRA_DEMO_QUESTIONS.length,
    uworldPercent: 0,
    nichePercent: 0,
    formats: ["msra_sba", "msra_emq"],
    mode: "tutor",
    llmReview: false,
    exam: "msra_cps",
  },
};
