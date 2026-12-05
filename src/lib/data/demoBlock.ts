// Built-in demo block (Cardiology/Renal excerpt) so every simulator feature can be tried before adding an API key.
// Options are already in Prometric order (alphabetical / arrow order).

import type { Block, Question } from "../types";

export const DEMO_BLOCK_ID = "demo_cardio_renal";

const t0 = Date.UTC(2026, 0, 1);

export const DEMO_QUESTIONS: Question[] = [
  {
    id: "demo_q1",
    blockId: DEMO_BLOCK_ID,
    createdAt: t0,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system: "Cardiovascular",
    yieldTag: "Pharm",
    stem: [
      "A 64-year-old man comes to the physician for a follow-up examination 4 months after an anterior wall myocardial infarction. Since discharge, he has had shortness of breath when climbing one flight of stairs and must sleep propped up on two pillows. Echocardiography performed 1 month ago showed a left ventricular ejection fraction of 30% (pressure–volume tracing shown). His medications are aspirin, atorvastatin, lisinopril, and metoprolol succinate. At that visit, an additional drug was added that has been shown to reduce mortality in patients with his condition.",
      "Today, he reports tender enlargement beneath both nipples that began 6 weeks after the new drug was started. Temperature is 36.8°C (98.2°F), pulse is 64/min, respirations are 16/min, and blood pressure is 112/70 mm Hg. Examination shows a 2-cm, rubbery, tender subareolar disc of tissue bilaterally. There is no jugular venous distention. The lungs are clear to auscultation. There is trace pitting edema of the ankles.",
      "Serum studies show:\nNa⁺ 136 mEq/L\nK⁺ 5.3 mEq/L\nCl⁻ 102 mEq/L\nHCO₃⁻ 24 mEq/L\nCreatinine 1.1 mg/dL",
    ].join("\n\n"),
    images: [
      {
        id: "demo_fig_pv",
        caption: "Left ventricular pressure–volume loop",
        graphSpec: {
          kind: "pv_loop",
          caption: "Left ventricular pressure–volume loop",
          showEspvr: true,
          showEdpvr: true,
          loops: [
            { label: "Normal baseline", preset: "normal", dashed: true },
            { label: "Patient (LVEF 30%)", preset: "decreased_contractility" },
          ],
        },
      },
    ],
    leadIn: "The drug most likely responsible for this patient's new finding acts by which of the following mechanisms?",
    choices: [
      { id: "A", text: "Blockade of the epithelial Na⁺ channel in principal cells" },
      { id: "B", text: "Competitive antagonism of the cytosolic aldosterone receptor" },
      { id: "C", text: "Inhibition of neprilysin-mediated natriuretic peptide breakdown" },
      { id: "D", text: "Inhibition of the Na⁺/K⁺-ATPase in cardiac myocytes" },
      { id: "E", text: "Inhibition of the Na⁺-glucose cotransporter 2 in the proximal tubule" },
    ],
    correctChoiceId: "B",
    explanation: {
      walkthrough: [
        "This patient has **heart failure with reduced ejection fraction (HFrEF)** after an anterior MI and is already on an ACE inhibitor and an evidence-based β-blocker. The added mortality-reducing drug that later caused **bilateral tender gynecomastia** and mild **hyperkalemia** is **spironolactone**.",
        "Spironolactone is a **competitive antagonist of the mineralocorticoid (aldosterone) receptor**, a cytosolic/nuclear receptor in the principal cells of the collecting duct. Blocking it reduces ENaC and Na⁺/K⁺-ATPase expression → natriuresis with **K⁺ retention**. In HFrEF it also blunts aldosterone-driven myocardial fibrosis, which is why it lowers mortality (RALES trial).",
        "Spironolactone's steroid structure gives it **antiandrogen activity** (androgen-receptor antagonism and ↓ testosterone synthesis), causing **gynecomastia**, decreased libido and erectile dysfunction. **Eplerenone** is more selective for the mineralocorticoid receptor and is the usual switch when gynecomastia develops.",
      ].join("\n\n"),
      comparisonTable: [
        "| Drug | Mechanism | Mortality benefit in HFrEF | Classic adverse effect |",
        "|---|---|---|---|",
        "| **Spironolactone** | Mineralocorticoid receptor antagonist | Yes | Gynecomastia, hyperkalemia |",
        "| Amiloride | ENaC blocker | No | Hyperkalemia |",
        "| Sacubitril | Neprilysin inhibitor (with valsartan) | Yes | Hypotension, angioedema, hyperkalemia |",
        "| Digoxin | Na⁺/K⁺-ATPase inhibitor | No (↓ hospitalizations only) | Arrhythmias, yellow-tinted vision |",
        "| Dapagliflozin | SGLT2 inhibitor | Yes | Genital mycotic infection, euglycemic DKA |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) ENaC blockers (amiloride, triamterene) are K⁺-sparing but do not bind steroid receptors, so they do not cause gynecomastia and have no mortality benefit in HFrEF. Amiloride is the answer for lithium-induced nephrogenic diabetes insipidus or Liddle syndrome." },
        { choiceId: "B", text: "(Choice B) Correct — spironolactone competitively antagonizes the aldosterone (mineralocorticoid) receptor; its antiandrogen activity causes gynecomastia." },
        { choiceId: "C", text: "(Choice C) Sacubitril inhibits neprilysin and reduces HFrEF mortality, but it does not cause gynecomastia, and it is contraindicated with an ACE inhibitor (angioedema risk) — this patient remains on lisinopril." },
        { choiceId: "D", text: "(Choice D) Digoxin inhibits myocyte Na⁺/K⁺-ATPase and improves symptoms without reducing mortality. It can rarely cause gynecomastia, but it is not a mortality-reducing drug, and its toxicity classically causes nausea, visual color changes and arrhythmias." },
        { choiceId: "E", text: "(Choice E) SGLT2 inhibitors reduce HFrEF mortality but cause glucosuria-related genital infections and volume depletion, not gynecomastia." },
      ],
      educationalObjective:
        "Spironolactone reduces mortality in HFrEF by competitively antagonizing the mineralocorticoid receptor. Its antiandrogenic effects cause gynecomastia; eplerenone is the more selective alternative.",
      faFactTag: "Spironolactone/eplerenone — K⁺-sparing aldosterone antagonists; spironolactone causes gynecomastia (antiandrogen)",
    },
    sourceFact: {
      title: "Spironolactone: aldosterone antagonist, gynecomastia",
      fact: "Spironolactone and eplerenone are competitive aldosterone receptor antagonists in the cortical collecting duct, used in HFrEF (↓ mortality), hyperaldosteronism and K⁺ depletion. Toxicity: hyperkalemia; spironolactone has antiandrogen effects (gynecomastia).",
    },
    qualityFlags: [],
  },
  {
    id: "demo_q2",
    blockId: DEMO_BLOCK_ID,
    createdAt: t0,
    style: "free120",
    format: "ehr",
    granularity: "big_concept",
    system: "Renal",
    yieldTag: "Pathophys",
    stem: "A 6-year-old boy is brought to the clinic by his mother. Review the chart below.",
    ehrTabs: [
      {
        label: "History & Physical",
        text: "Chief complaint: Puffy eyes for 5 days.\nHPI: Mother noticed swelling around both eyes on waking, now also involving the legs. He had an upper respiratory tract infection 10 days ago. Urine appears foamy. No gross hematuria. No joint pain or rash.\nPMH: Unremarkable. Immunizations up to date.\nExam: Periorbital edema bilaterally. 2+ pitting edema of the lower extremities to the knees. Shifting dullness on abdominal percussion. Lungs clear. No rash.",
      },
      {
        label: "Vital Signs",
        table: [
          ["Temperature", "Pulse", "Respirations", "Blood pressure"],
          ["36.9°C (98.4°F)", "96/min", "20/min", "98/60 mm Hg"],
        ],
      },
      {
        label: "Diagnostic Results",
        table: [
          ["Test", "Result"],
          ["Serum albumin", "1.8 g/dL"],
          ["Serum total cholesterol", "340 mg/dL"],
          ["Serum creatinine", "0.4 mg/dL"],
          ["Serum C3", "Within reference range"],
          ["Urine protein", "4+"],
          ["Urine blood", "Negative"],
          ["Urine microscopy", "Oval fat bodies; no RBC casts"],
          ["Spot urine protein:creatinine ratio", "6.2 mg/mg"],
        ],
      },
    ],
    leadIn: "Electron microscopy of a renal biopsy specimen from this patient would most likely show which of the following?",
    choices: [
      { id: "A", text: "Effacement of podocyte foot processes" },
      { id: "B", text: "Mesangial electron-dense deposits" },
      { id: "C", text: "Splitting of the glomerular basement membrane" },
      { id: "D", text: "Subendothelial electron-dense deposits" },
      { id: "E", text: "Subepithelial electron-dense humps" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: [
        "A young child with **periorbital and dependent edema, nephrotic-range proteinuria (UPCR > 2 mg/mg), hypoalbuminemia and hyperlipidemia**, with a **bland sediment** (no hematuria or RBC casts), normal complement and normal creatinine, most likely has **minimal change disease** — the most common cause of nephrotic syndrome in children. It often follows a viral infection or immune stimulus.",
        "Light microscopy is normal. **Electron microscopy shows diffuse effacement (fusion) of podocyte foot processes**, and immunofluorescence is negative. Cytokine-mediated podocyte injury causes loss of the GBM's negative charge → **selective albuminuria**. Minimal change disease responds to corticosteroids.",
      ].join("\n\n"),
      comparisonTable: [
        "| Disease | Classic EM finding | Syndrome |",
        "|---|---|---|",
        "| **Minimal change disease** | Podocyte foot-process effacement only | Nephrotic (child) |",
        "| Poststreptococcal GN | Subepithelial humps | Nephritic, ↓ C3 |",
        "| Membranous nephropathy | Subepithelial deposits (spike and dome on silver stain) | Nephrotic (adult) |",
        "| Lupus nephritis (diffuse proliferative) / MPGN | Subendothelial deposits | Nephritic ± nephrotic |",
        "| Alport syndrome | Split, laminated GBM | Nephritic, hearing loss |",
        "| IgA nephropathy | Mesangial deposits | Nephritic, synpharyngitic hematuria |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) Correct — foot-process effacement is the only abnormality in minimal change disease." },
        { choiceId: "B", text: "(Choice B) Mesangial deposits occur in IgA nephropathy, which presents with episodic gross hematuria 1–2 days after a mucosal infection, not with nephrotic syndrome and a bland sediment." },
        { choiceId: "C", text: "(Choice C) GBM splitting (basket-weave) is seen in Alport syndrome (type IV collagen defect), which causes hematuria, sensorineural hearing loss and ocular findings." },
        { choiceId: "D", text: "(Choice D) Subendothelial deposits are typical of diffuse proliferative lupus nephritis and type I MPGN, which have an active sediment and low complement." },
        { choiceId: "E", text: "(Choice E) Subepithelial humps are seen in poststreptococcal GN, which follows pharyngitis by 1–3 weeks with cola-colored urine, hypertension, RBC casts and low C3." },
      ],
      educationalObjective:
        "Minimal change disease is the most common cause of nephrotic syndrome in children. Light microscopy and immunofluorescence are normal; electron microscopy shows effacement of podocyte foot processes. It responds to corticosteroids.",
      faFactTag: "Minimal change disease — normal LM, effaced podocyte foot processes on EM, selective albuminuria, steroid-responsive",
    },
    sourceFact: {
      title: "Minimal change disease: effaced foot processes on EM",
      fact: "Minimal change disease: most common cause of nephrotic syndrome in children; may follow infection or immune stimulus. LM normal, IF negative, EM effacement of podocyte foot processes. Selective albuminuria. Excellent response to corticosteroids.",
    },
    qualityFlags: [],
  },
  {
    id: "demo_q3",
    blockId: DEMO_BLOCK_ID,
    createdAt: t0,
    style: "uworld",
    format: "arrow",
    granularity: "big_concept",
    system: "Renal",
    yieldTag: "Physiology",
    stem: [
      "A 52-year-old woman with type 2 diabetes mellitus comes to the physician for a follow-up examination. One year ago she developed a persistent dry cough after starting an antihypertensive medication, and the drug was discontinued. Her blood pressure has remained elevated since then. Temperature is 36.7°C (98.1°F), pulse is 76/min, respirations are 14/min, and blood pressure is 152/94 mm Hg. Physical examination shows no abnormalities. Her urine albumin-to-creatinine ratio is 110 mg/g.",
      "She is started on a drug that selectively blocks the type 1 angiotensin II receptor.",
    ].join("\n\n"),
    leadIn: "Which of the following sets of changes is most likely 2 weeks after this drug is started?",
    arrowHeaders: ["Plasma renin activity", "Plasma angiotensin II", "Plasma aldosterone"],
    choices: [
      { id: "A", text: "↑ / ↑ / ↓", cells: ["↑", "↑", "↓"] },
      { id: "B", text: "↑ / ↑ / ↑", cells: ["↑", "↑", "↑"] },
      { id: "C", text: "↑ / ↓ / ↓", cells: ["↑", "↓", "↓"] },
      { id: "D", text: "↓ / ↓ / ↑", cells: ["↓", "↓", "↑"] },
      { id: "E", text: "↓ / ↓ / ↓", cells: ["↓", "↓", "↓"] },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: [
        "This patient developed an ACE-inhibitor cough (bradykinin accumulation) and now needs RAAS blockade for hypertension with **diabetic albuminuria**, so she is started on an **angiotensin II receptor blocker (ARB)** such as losartan.",
        "ARBs block the **AT₁ receptor**. Angiotensin II normally provides **negative feedback** on renin release from juxtaglomerular cells; removing that signal → **↑ renin activity**. More renin → more angiotensin I → ACE (still active) produces **↑ angiotensin II**. But angiotensin II cannot act on AT₁ receptors in the zona glomerulosa → **↓ aldosterone**.",
        "Contrast **ACE inhibitors**: renin ↑ but angiotensin II ↓ (conversion blocked), aldosterone ↓, and bradykinin ↑ (cough, angioedema). ARBs do not raise bradykinin, which is why they are used after ACE-inhibitor cough.",
      ].join("\n\n"),
      comparisonTable: [
        "| Condition / drug | Renin | Angiotensin II | Aldosterone |",
        "|---|---|---|---|",
        "| **ARB (losartan)** | ↑ | ↑ | ↓ |",
        "| ACE inhibitor | ↑ | ↓ | ↓ |",
        "| β-blocker | ↓ | ↓ | ↓ |",
        "| Primary hyperaldosteronism | ↓ | ↓ | ↑ |",
        "| Volume depletion / loop diuretic / renal artery stenosis | ↑ | ↑ | ↑ |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) Correct — loss of AT₁-mediated feedback raises renin and angiotensin II while aldosterone secretion falls." },
        { choiceId: "B", text: "(Choice B) All three rise when the RAAS is physiologically activated (volume depletion, diuretics, renal artery stenosis); aldosterone cannot rise when its AT₁-mediated stimulus is blocked." },
        { choiceId: "C", text: "(Choice C) This is the ACE-inhibitor pattern: renin rises but angiotensin II falls because conversion is blocked." },
        { choiceId: "D", text: "(Choice D) Autonomous aldosterone secretion (Conn syndrome) suppresses renin and angiotensin II through volume expansion." },
        { choiceId: "E", text: "(Choice E) β₁-blockers suppress juxtaglomerular renin release, lowering the whole cascade (aliskiren lowers renin activity similarly)." },
      ],
      educationalObjective:
        "ARBs block AT₁ receptors, removing angiotensin II's negative feedback on renin: renin and angiotensin II rise while aldosterone falls. ACE inhibitors instead lower angiotensin II and raise bradykinin (cough, angioedema).",
      faFactTag: "Angiotensin II receptor blockers — ↑ renin, ↑ angiotensin II, ↓ aldosterone; no ↑ bradykinin",
    },
    sourceFact: {
      title: "ARBs vs ACE inhibitors: RAAS lab pattern",
      fact: "Losartan/valsartan selectively block AT₁ receptors. Unlike ACE inhibitors, they do not increase bradykinin (no cough/less angioedema). ARBs: ↑ renin, ↑ angiotensin II, ↓ aldosterone. ACE inhibitors: ↑ renin, ↓ angiotensin II.",
    },
    qualityFlags: [],
  },
  {
    id: "demo_q4",
    blockId: DEMO_BLOCK_ID,
    createdAt: t0,
    style: "uworld",
    format: "vignette",
    granularity: "niche_pearl",
    system: "Cardiovascular",
    yieldTag: "Embryology",
    stem: [
      "A 4-month-old boy is brought to the physician because of recurrent episodes of bluish discoloration of the lips during feeding and crying. During these episodes he breathes rapidly and becomes limp; his mother has found that the episodes resolve when she holds him against her shoulder with his knees pressed to his chest. He was born at term after an uncomplicated pregnancy.",
      "Temperature is 36.8°C (98.2°F), pulse is 140/min, respirations are 38/min, and blood pressure is 82/50 mm Hg. Pulse oximetry on room air shows an oxygen saturation of 84%. Examination shows a right ventricular heave. There is a grade 3/6, harsh, crescendo-decrescendo systolic murmur heard best at the left upper sternal border, and the second heart sound is single. A chest x-ray shows an upturned cardiac apex, a concave main pulmonary artery segment, and decreased pulmonary vascular markings.",
    ].join("\n\n"),
    leadIn: "This patient's condition is most likely caused by which of the following embryologic abnormalities?",
    choices: [
      { id: "A", text: "Anterosuperior displacement of the infundibular septum" },
      { id: "B", text: "Failure of the aorticopulmonary septum to spiral" },
      { id: "C", text: "Failure of the truncal ridges to fuse and divide the truncus" },
      { id: "D", text: "Incomplete fusion of the endocardial cushions" },
      { id: "E", text: "Persistence of the sixth aortic arch connection after birth" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: [
        "Cyanotic spells relieved by **knee–chest positioning (squatting)**, a harsh systolic ejection murmur at the left upper sternal border from **right ventricular outflow obstruction**, a **single S2**, RV heave, and an x-ray showing an **upturned apex with a concave pulmonary segment** and oligemic lung fields indicate **tetralogy of Fallot**.",
        "All four features of tetralogy result from **anterosuperior displacement of the infundibular (conotruncal) septum**: (1) pulmonary infundibular stenosis, (2) right ventricular hypertrophy, (3) an overriding aorta and (4) a ventricular septal defect. This is a neural-crest–derived conotruncal defect (associated with 22q11.2 deletion).",
        "Squatting **increases systemic vascular resistance**, decreasing the right-to-left shunt across the VSD and improving pulmonary blood flow — the physiology behind relief of the hypercyanotic spell.",
      ].join("\n\n"),
      comparisonTable: [
        "| Defect | Embryologic error | Key clinical clue |",
        "|---|---|---|",
        "| **Tetralogy of Fallot** | Anterosuperior displacement of infundibular septum | Hypercyanotic spells relieved by squatting |",
        "| Transposition of the great arteries | AP septum fails to spiral | Profound cyanosis at birth, ductal dependence |",
        "| Persistent truncus arteriosus | Truncal ridges fail to fuse/divide | Single great vessel, early heart failure |",
        "| AV septal defect | Endocardial cushion defect | Down syndrome |",
        "| Patent ductus arteriosus | 6th arch connection persists | Continuous murmur, prematurity, congenital rubella |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) Correct — displacement of the infundibular septum produces pulmonary stenosis, RVH, an overriding aorta and a VSD (tetralogy of Fallot)." },
        { choiceId: "B", text: "(Choice B) A non-spiraling aorticopulmonary septum causes D-transposition of the great arteries, with severe cyanosis in the first hours of life that requires a PDA/ASD for survival; it is common in infants of mothers with diabetes." },
        { choiceId: "C", text: "(Choice C) Failure of the truncal ridges to fuse and divide the truncus gives persistent truncus arteriosus: one great vessel with a VSD and torrential pulmonary flow (increased, not decreased, vascular markings)." },
        { choiceId: "D", text: "(Choice D) Endocardial cushion defects cause AV septal defects (associated with Down syndrome), producing left-to-right shunting and heart failure rather than cyanotic spells." },
        { choiceId: "E", text: "(Choice E) A persistent ductus arteriosus (derived from the 6th arch) causes a continuous machine-like murmur and left-to-right shunting; it is not the primary defect here." },
      ],
      educationalObjective:
        "Tetralogy of Fallot results from anterosuperior displacement of the infundibular septum, producing pulmonary infundibular stenosis, RVH, an overriding aorta and a VSD. Squatting raises SVR and reduces the right-to-left shunt.",
      faFactTag: "Tetralogy of Fallot — anterosuperior displacement of the infundibular septum (PROVe); squatting ↑ SVR",
    },
    sourceFact: {
      title: "Tetralogy of Fallot: anterosuperior infundibular septum displacement",
      fact: "Tetralogy of Fallot is caused by anterosuperior displacement of the infundibular septum: pulmonary infundibular stenosis, RVH, overriding aorta, VSD. Tet spells relieved by squatting (↑ SVR, ↓ right-to-left shunt). Boot-shaped heart on x-ray.",
    },
    qualityFlags: [],
  },
  {
    id: "demo_q5",
    blockId: DEMO_BLOCK_ID,
    createdAt: t0,
    style: "free120",
    format: "vignette",
    granularity: "niche_pearl",
    system: "Renal",
    yieldTag: "Pharm",
    stem: [
      "A 38-year-old woman comes to the physician because of a 3-month history of excessive thirst and urinating large volumes, including several times nightly. She has bipolar I disorder that has been well controlled with the same medication for 6 years. Temperature is 37.0°C (98.6°F), pulse is 84/min, respirations are 14/min, and blood pressure is 118/76 mm Hg. Physical examination shows dry mucous membranes.",
      "Serum sodium is 147 mEq/L and urine osmolality is 110 mOsmol/kg H₂O. After 6 hours of water deprivation, urine osmolality is 140 mOsmol/kg H₂O; after subcutaneous administration of desmopressin, it is 155 mOsmol/kg H₂O.",
    ].join("\n\n"),
    leadIn: "Which of the following is the most appropriate pharmacotherapy to reduce this patient's urine output?",
    choices: [
      { id: "A", text: "Amiloride" },
      { id: "B", text: "Conivaptan" },
      { id: "C", text: "Demeclocycline" },
      { id: "D", text: "Desmopressin" },
      { id: "E", text: "Furosemide" },
    ],
    correctChoiceId: "A",
    explanation: {
      walkthrough: [
        "Polyuria with hypernatremia and dilute urine that **does not concentrate after desmopressin** (< 50% rise) indicates **nephrogenic diabetes insipidus**. In a patient with long-standing bipolar disorder, the cause is **lithium**.",
        "Lithium enters collecting-duct **principal cells through the epithelial Na⁺ channel (ENaC)**, where it inhibits GSK-3β signalling and downregulates **aquaporin-2** expression, making the cell resistant to ADH.",
        "**Amiloride blocks ENaC**, preventing lithium entry into principal cells, and is the preferred diuretic for **lithium-induced** nephrogenic DI. Thiazides also paradoxically reduce urine volume in nephrogenic DI (mild volume contraction → ↑ proximal reabsorption), but they raise lithium levels.",
      ].join("\n\n"),
      comparisonTable: [
        "| Drug | Mechanism | Use relevant here |",
        "|---|---|---|",
        "| **Amiloride** | ENaC blocker | Lithium-induced nephrogenic DI |",
        "| Desmopressin | V₂ agonist | Central DI |",
        "| Demeclocycline | ADH antagonism (causes nephrogenic DI) | SIADH |",
        "| Conivaptan / tolvaptan | V₂ (± V₁a) receptor antagonist | SIADH / euvolemic hyponatremia |",
        "| Furosemide | NKCC2 inhibitor (abolishes medullary gradient) | Edema, hypercalcemia — worsens concentrating ability |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) Correct — amiloride blocks ENaC, limiting lithium entry into principal cells and decreasing polyuria." },
        { choiceId: "B", text: "(Choice B) Conivaptan antagonizes V₁a/V₂ receptors and is used for euvolemic hyponatremia (SIADH); it would worsen water loss." },
        { choiceId: "C", text: "(Choice C) Demeclocycline causes nephrogenic DI and is used to treat SIADH; it would worsen this patient's polyuria." },
        { choiceId: "D", text: "(Choice D) Desmopressin treats central DI; this patient's kidneys did not respond to it." },
        { choiceId: "E", text: "(Choice E) Loop diuretics wash out the medullary concentration gradient and increase free-water loss." },
      ],
      educationalObjective:
        "Lithium causes nephrogenic diabetes insipidus by entering principal cells through ENaC and downregulating aquaporin-2. Amiloride blocks this entry and is the treatment of choice for lithium-induced nephrogenic DI.",
      faFactTag: "Lithium-induced nephrogenic DI — treat with amiloride (blocks ENaC entry of Li⁺)",
    },
    sourceFact: {
      title: "Lithium nephrogenic DI → amiloride",
      fact: "Nephrogenic DI may be caused by lithium or demeclocycline. Treatment: HCTZ, indomethacin, amiloride; amiloride is used for lithium-induced nephrogenic DI because it blocks Li⁺ entry through ENaC in principal cells.",
    },
    qualityFlags: [],
  },
];

export const DEMO_BLOCK: Block = {
  id: DEMO_BLOCK_ID,
  title: "Demo — FA Cardiology & Renal (5 items)",
  createdAt: t0,
  questionIds: DEMO_QUESTIONS.map((q) => q.id),
  settings: { count: 5, uworldPercent: 60, nichePercent: 40, formats: ["vignette", "ehr", "arrow"], mode: "tutor", llmReview: false },
  kind: "demo",
};
