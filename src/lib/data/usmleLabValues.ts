// USMLE/NBME laboratory reference values (conventional + SI), grouped the way the exam drawer shows them.
// Mirrors the NBME "Laboratory Reference Values" sheet. Official source to double-check against:
// https://www.nbme.org/sites/default/files/2024-12/Laboratory_Reference_Values.pdf

export interface LabValue {
  test: string;
  conventional: string;
  si: string;
  /** Extra search keywords (abbreviations, synonyms) */
  aliases?: string;
}

export interface LabSection {
  id: string;
  title: string;
  groups: { title?: string; values: LabValue[] }[];
}

export const USMLE_LAB_SECTIONS: LabSection[] = [
  {
    id: "serum",
    title: "Serum / Electrolytes",
    groups: [
      {
        title: "Electrolytes",
        values: [
          { test: "Sodium (Na⁺)", conventional: "136–146 mEq/L", si: "136–146 mmol/L", aliases: "na sodium" },
          { test: "Potassium (K⁺)", conventional: "3.5–5.0 mEq/L", si: "3.5–5.0 mmol/L", aliases: "k potassium" },
          { test: "Chloride (Cl⁻)", conventional: "95–105 mEq/L", si: "95–105 mmol/L", aliases: "cl chloride" },
          { test: "Bicarbonate (HCO₃⁻)", conventional: "22–28 mEq/L", si: "22–28 mmol/L", aliases: "hco3 bicarb co2" },
          { test: "Magnesium (Mg²⁺)", conventional: "1.5–2.0 mg/dL", si: "0.75–1.0 mmol/L", aliases: "mg magnesium" },
        ],
      },
      {
        title: "General chemistry",
        values: [
          { test: "Urea nitrogen", conventional: "7–18 mg/dL", si: "2.5–6.4 mmol/L", aliases: "bun urea" },
          { test: "Creatinine", conventional: "0.6–1.2 mg/dL", si: "53–106 µmol/L", aliases: "cr creatinine" },
          { test: "Glucose (fasting)", conventional: "70–100 mg/dL", si: "3.8–5.6 mmol/L", aliases: "glucose sugar" },
          { test: "Calcium (total)", conventional: "8.4–10.2 mg/dL", si: "2.1–2.6 mmol/L", aliases: "ca calcium" },
          { test: "Phosphorus (inorganic)", conventional: "3.0–4.5 mg/dL", si: "1.0–1.5 mmol/L", aliases: "phosphate po4" },
          { test: "Osmolality", conventional: "275–295 mOsmol/kg H₂O", si: "275–295 mOsmol/kg H₂O", aliases: "osm osmolality" },
          { test: "Uric acid", conventional: "3.0–8.2 mg/dL", si: "0.18–0.48 mmol/L", aliases: "urate" },
          { test: "Creatine kinase", conventional: "Male: 25–90 U/L; Female: 10–70 U/L", si: "Male: 25–90 U/L; Female: 10–70 U/L", aliases: "ck cpk" },
          { test: "Lactate dehydrogenase", conventional: "45–200 U/L", si: "45–200 U/L", aliases: "ldh" },
          { test: "Creatinine clearance", conventional: "Male: 97–137 mL/min; Female: 88–128 mL/min", si: "Male: 97–137 mL/min; Female: 88–128 mL/min", aliases: "crcl gfr" },
        ],
      },
      {
        title: "Immunoglobulins",
        values: [
          { test: "IgA", conventional: "76–390 mg/dL", si: "0.76–3.90 g/L" },
          { test: "IgE", conventional: "0–380 IU/mL", si: "0–380 kIU/L" },
          { test: "IgG", conventional: "650–1500 mg/dL", si: "6.5–15.0 g/L" },
          { test: "IgM", conventional: "50–300 mg/dL", si: "0.5–3.0 g/L" },
        ],
      },
    ],
  },
  {
    id: "hepatic",
    title: "Hepatic / Lipids / Iron",
    groups: [
      {
        title: "Hepatic",
        values: [
          { test: "Alanine aminotransferase (ALT)", conventional: "10–40 U/L", si: "10–40 U/L", aliases: "alt sgpt" },
          { test: "Aspartate aminotransferase (AST)", conventional: "12–38 U/L", si: "12–38 U/L", aliases: "ast sgot" },
          { test: "Alkaline phosphatase", conventional: "25–100 U/L", si: "25–100 U/L", aliases: "alp alk phos" },
          { test: "Amylase", conventional: "25–125 U/L", si: "25–125 U/L" },
          { test: "Bilirubin, total", conventional: "0.1–1.0 mg/dL", si: "2–17 µmol/L", aliases: "tbili" },
          { test: "Bilirubin, direct", conventional: "0.0–0.3 mg/dL", si: "0–5 µmol/L", aliases: "dbili conjugated" },
          { test: "Proteins, total", conventional: "6.0–7.8 g/dL", si: "60–78 g/L" },
          { test: "Albumin", conventional: "3.5–5.5 g/dL", si: "35–55 g/L" },
          { test: "Globulin", conventional: "2.3–3.5 g/dL", si: "23–35 g/L" },
        ],
      },
      {
        title: "Lipids",
        values: [
          { test: "Cholesterol, total", conventional: "Normal: <200 mg/dL", si: "<5.2 mmol/L" },
          { test: "HDL cholesterol", conventional: "40–60 mg/dL", si: "1.0–1.6 mmol/L", aliases: "hdl" },
          { test: "LDL cholesterol", conventional: "<160 mg/dL", si: "<4.2 mmol/L", aliases: "ldl" },
          { test: "Triglycerides", conventional: "Normal: <150 mg/dL", si: "<1.70 mmol/L", aliases: "tg" },
        ],
      },
      {
        title: "Iron studies",
        values: [
          { test: "Ferritin", conventional: "Male: 20–250 ng/mL; Female: 10–120 ng/mL", si: "Male: 20–250 µg/L; Female: 10–120 µg/L" },
          { test: "Iron", conventional: "Male: 65–175 µg/dL; Female: 50–170 µg/dL", si: "Male: 11.6–31.3 µmol/L; Female: 9.0–30.4 µmol/L", aliases: "fe" },
          { test: "Total iron-binding capacity", conventional: "250–400 µg/dL", si: "44.8–71.6 µmol/L", aliases: "tibc" },
          { test: "Transferrin", conventional: "200–360 mg/dL", si: "2.0–3.6 g/L" },
        ],
      },
      {
        title: "Endocrine",
        values: [
          { test: "Thyroid-stimulating hormone", conventional: "0.4–4.0 µU/mL", si: "0.4–4.0 mIU/L", aliases: "tsh" },
          { test: "Thyroxine (T₄), total", conventional: "5–12 µg/dL", si: "64–155 nmol/L", aliases: "t4" },
          { test: "Free T₄", conventional: "0.9–1.7 ng/dL", si: "12.0–21.9 pmol/L", aliases: "ft4" },
          { test: "Triiodothyronine (T₃), total", conventional: "100–200 ng/dL", si: "1.8–2.9 nmol/L", aliases: "t3" },
          { test: "T₃ resin uptake", conventional: "25%–35%", si: "0.25–0.35" },
          { test: "Thyroidal iodine (¹²³I) uptake", conventional: "8%–30% of administered dose/24 h", si: "0.08–0.30/24 h", aliases: "raiu" },
          { test: "Intact PTH", conventional: "10–60 pg/mL", si: "10–60 ng/L", aliases: "parathyroid" },
          { test: "Cortisol (0800 h)", conventional: "5–23 µg/dL", si: "138–635 nmol/L" },
          { test: "Cortisol (1600 h)", conventional: "3–15 µg/dL", si: "82–413 nmol/L" },
          { test: "Cortisol (2000 h)", conventional: "<50% of 0800 h", si: "Fraction of 0800 h: <0.50" },
          { test: "Growth hormone (fasting)", conventional: "<5 ng/mL", si: "<5 µg/L", aliases: "gh" },
          { test: "Growth hormone (provocative stimuli)", conventional: ">7 ng/mL", si: ">7 µg/L", aliases: "gh" },
          { test: "Prolactin", conventional: "Male: <17 ng/mL; Female: <25 ng/mL", si: "Male: <17 µg/L; Female: <25 µg/L", aliases: "prl" },
          { test: "FSH", conventional: "Male: 4–25 mIU/mL; Female premenopause 4–30, midcycle peak 10–90, postmenopause 40–250 mIU/mL", si: "Same values in IU/L" },
          { test: "LH", conventional: "Male: 6–23 mIU/mL; Female follicular 5–30, midcycle 75–150, postmenopause 30–200 mIU/mL", si: "Same values in IU/L" },
          { test: "17-Hydroxycorticosteroids (urine)", conventional: "Male: 3.0–10.0 mg/24 h; Female: 2.0–8.0 mg/24 h", si: "Male: 8.2–27.6 µmol/24 h; Female: 5.5–22.0 µmol/24 h" },
          { test: "17-Ketosteroids, total (urine)", conventional: "Male: 8–20 mg/24 h; Female: 6–15 mg/24 h", si: "Male: 28–70 µmol/24 h; Female: 21–52 µmol/24 h" },
        ],
      },
    ],
  },
  {
    id: "heme",
    title: "Hematology / Coagulation",
    groups: [
      {
        title: "Complete blood count",
        values: [
          { test: "Hematocrit", conventional: "Male: 41%–53%; Female: 36%–46%", si: "Male: 0.41–0.53; Female: 0.36–0.46", aliases: "hct" },
          { test: "Hemoglobin", conventional: "Male: 13.5–17.5 g/dL; Female: 12.0–16.0 g/dL", si: "Male: 135–175 g/L; Female: 120–160 g/L", aliases: "hgb hb" },
          { test: "Erythrocyte count", conventional: "Male: 4.3–5.9 million/mm³; Female: 3.5–5.5 million/mm³", si: "Male: 4.3–5.9 × 10¹²/L; Female: 3.5–5.5 × 10¹²/L", aliases: "rbc" },
          { test: "Reticulocyte count", conventional: "0.5%–1.5% of RBCs", si: "0.005–0.015", aliases: "retic" },
          { test: "Mean corpuscular volume", conventional: "80–100 µm³", si: "80–100 fL", aliases: "mcv" },
          { test: "Mean corpuscular hemoglobin", conventional: "25–35 pg/cell", si: "0.39–0.54 fmol/cell", aliases: "mch" },
          { test: "Mean corpuscular hemoglobin concentration", conventional: "31%–36% Hb/cell", si: "4.8–5.6 mmol Hb/L", aliases: "mchc" },
          { test: "Leukocyte count", conventional: "4500–11,000/mm³", si: "4.5–11.0 × 10⁹/L", aliases: "wbc white" },
          { test: "Neutrophils, segmented", conventional: "54%–62%", si: "0.54–0.62", aliases: "pmn" },
          { test: "Neutrophils, bands", conventional: "3%–5%", si: "0.03–0.05" },
          { test: "Eosinophils", conventional: "1%–3%", si: "0.01–0.03", aliases: "eos" },
          { test: "Basophils", conventional: "0%–0.75%", si: "0.00–0.0075" },
          { test: "Lymphocytes", conventional: "25%–33%", si: "0.25–0.33" },
          { test: "Monocytes", conventional: "3%–7%", si: "0.03–0.07" },
          { test: "CD4⁺ T-lymphocyte count", conventional: "≥500/mm³", si: "≥0.5 × 10⁹/L", aliases: "cd4" },
          { test: "Platelet count", conventional: "150,000–400,000/mm³", si: "150–400 × 10⁹/L", aliases: "plt" },
          { test: "Erythrocyte sedimentation rate (Westergren)", conventional: "Male: 0–15 mm/h; Female: 0–20 mm/h", si: "Male: 0–15 mm/h; Female: 0–20 mm/h", aliases: "esr" },
          { test: "Hemoglobin A1c", conventional: "≤6%", si: "≤42 mmol/mol", aliases: "a1c hba1c" },
        ],
      },
      {
        title: "Coagulation",
        values: [
          { test: "Prothrombin time", conventional: "11–15 seconds", si: "11–15 seconds", aliases: "pt inr" },
          { test: "Partial thromboplastin time (activated)", conventional: "25–40 seconds", si: "25–40 seconds", aliases: "ptt aptt" },
          { test: "Bleeding time (template)", conventional: "2–7 minutes", si: "2–7 minutes" },
          { test: "D-dimer", conventional: "≤250 ng/mL", si: "≤1.4 nmol/L" },
          { test: "Troponin I", conventional: "≤0.04 ng/mL", si: "≤0.04 µg/L", aliases: "trop" },
        ],
      },
    ],
  },
  {
    id: "abg",
    title: "Arterial Blood Gases",
    groups: [
      {
        title: "Room air",
        values: [
          { test: "pH", conventional: "7.35–7.45", si: "[H⁺] 36–44 nmol/L" },
          { test: "PCO₂", conventional: "33–45 mm Hg", si: "4.4–5.9 kPa", aliases: "pco2 paco2" },
          { test: "PO₂", conventional: "75–105 mm Hg", si: "10.0–14.0 kPa", aliases: "po2 pao2" },
        ],
      },
    ],
  },
  {
    id: "csf",
    title: "Cerebrospinal Fluid",
    groups: [
      {
        values: [
          { test: "Cell count", conventional: "0–5/mm³", si: "0–5 × 10⁶/L" },
          { test: "Chloride", conventional: "118–132 mEq/L", si: "118–132 mmol/L" },
          { test: "Gamma globulin", conventional: "3%–12% total proteins", si: "0.03–0.12" },
          { test: "Glucose", conventional: "40–70 mg/dL", si: "2.2–3.9 mmol/L" },
          { test: "Pressure", conventional: "70–180 mm H₂O", si: "70–180 mm H₂O", aliases: "opening" },
          { test: "Proteins, total", conventional: "<40 mg/dL", si: "<0.40 g/L" },
        ],
      },
    ],
  },
  {
    id: "urine",
    title: "Urine / Sweat / BMI",
    groups: [
      {
        title: "Urine",
        values: [
          { test: "Calcium", conventional: "100–300 mg/24 h", si: "2.5–7.5 mmol/24 h" },
          { test: "Osmolality", conventional: "50–1200 mOsmol/kg H₂O", si: "50–1200 mOsmol/kg H₂O" },
          { test: "Oxalate", conventional: "8–40 µg/mL", si: "90–445 µmol/L" },
          { test: "Proteins, total", conventional: "<150 mg/24 h", si: "<0.15 g/24 h", aliases: "proteinuria" },
        ],
      },
      {
        title: "Sweat",
        values: [{ test: "Chloride", conventional: "0–35 mmol/L", si: "0–35 mmol/L", aliases: "sweat test cystic fibrosis" }],
      },
      {
        title: "Body mass index",
        values: [{ test: "BMI (adult)", conventional: "19–25 kg/m²", si: "19–25 kg/m²" }],
      },
    ],
  },
];

export function searchLabs(query: string): LabSection[] {
  const q = query.trim().toLowerCase();
  if (!q) return USMLE_LAB_SECTIONS;
  return USMLE_LAB_SECTIONS.map((s) => ({
    ...s,
    groups: s.groups
      .map((g) => ({
        ...g,
        values: g.values.filter((v) =>
          `${v.test} ${v.aliases ?? ""} ${g.title ?? ""} ${s.title}`.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.values.length > 0),
  })).filter((s) => s.groups.length > 0);
}
