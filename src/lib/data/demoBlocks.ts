// Ready-to-play demo blocks for both exams (no API key needed).

import type { Block, Question, Stimulus } from "../types";
import { DEMO_BLOCK, DEMO_QUESTIONS } from "./demoBlock";

export const STEP2_DEMO_BLOCK_ID = "demo_step2ck";
const t0 = Date.UTC(2026, 0, 2);

const AD: Stimulus = {
  kind: "drug_ad",
  title: "ORTAVIXAN (ortavixan) tablets — Fewer strokes. One pill a day.",
  markdown: [
    "> **25% fewer strokes and systemic emboli than warfarin\\***",
    "",
    "**Indication:** to reduce the risk of stroke and systemic embolism in adults with nonvalvular atrial fibrillation.",
    "",
    "**No routine coagulation monitoring. No dietary restrictions.**",
    "",
    "**The ORTAVIXAN-AF trial** — randomized, double-blind, active-controlled. 8,000 adults with nonvalvular atrial fibrillation and a CHA₂DS₂-VASc score ≥ 2 were assigned to ortavixan 20 mg once daily or dose-adjusted warfarin (target INR 2–3). Median follow-up 2 years.",
    "",
    "*Key exclusions:* creatinine clearance < 30 mL/min, mechanical heart valve, moderate–severe mitral stenosis, active bleeding, pregnancy.",
    "",
    "| Outcome (2 years) | Ortavixan (n = 4,000) | Warfarin (n = 4,000) | Hazard ratio (95% CI) | p |",
    "|---|---|---|---|---|",
    "| Stroke or systemic embolism | 120 (3.0%) | 160 (4.0%) | 0.75 (0.59–0.95) | 0.02 |",
    "| Major bleeding | 140 (3.5%) | 150 (3.75%) | 0.93 (0.74–1.17) | 0.54 |",
    "| Intracranial hemorrhage | 20 (0.5%) | 40 (1.0%) | 0.50 (0.29–0.86) | 0.01 |",
    "",
    "**Most common adverse reactions (≥ 3%):** dyspepsia (4%), epistaxis (3%).",
    "",
    "**Dosing:** 20 mg once daily with food.",
    "",
    "<small>\\*Relative risk reduction vs warfarin for the primary end point. ORTAVIXAN is contraindicated in patients with active pathological bleeding or creatinine clearance < 30 mL/min. Meridale Pharmaceuticals. Ortavixan, Meridale and the ORTAVIXAN-AF trial are fictional and exist only in this practice item.</small>",
  ].join("\n"),
};

export const STEP2_DEMO_QUESTIONS: Question[] = [
  {
    id: "demo2_q1",
    blockId: STEP2_DEMO_BLOCK_ID,
    createdAt: t0,
    exam: "step2ck",
    physicianTask: "management",
    discipline: "Obstetrics & Gynecology",
    style: "uworld",
    format: "vignette",
    granularity: "management",
    system: "Pregnancy/Childbirth/Puerperium",
    yieldTag: "Pathophys",
    stem: [
      "A 27-year-old woman is brought to the emergency department 40 minutes after the sudden onset of severe lower abdominal pain while at work. She felt lightheaded and nearly fainted on the way. Her last menstrual period was 7 weeks ago; her periods are usually regular. She has a history of chlamydial cervicitis treated 3 years ago. She takes no medications.",
      "Temperature is 37.0°C (98.6°F), pulse is 128/min, respirations are 22/min, and blood pressure is 78/44 mm Hg. She is pale and diaphoretic. The abdomen is distended, with diffuse tenderness, guarding, and rebound tenderness. A urine pregnancy test is positive. Bedside focused assessment with sonography for trauma shows free fluid in the hepatorenal recess and the pelvis.",
      "Two large-bore intravenous catheters are placed, and 2 L of crystalloid and 2 units of O-negative packed red blood cells are infused. Repeat blood pressure is 84/50 mm Hg, and pulse is 122/min.",
    ].join("\n\n"),
    leadIn: "Which of the following is the most appropriate next step in management?",
    choices: [
      { id: "A", text: "CT scan of the abdomen and pelvis" },
      { id: "B", text: "Emergency surgical exploration" },
      { id: "C", text: "Intramuscular methotrexate" },
      { id: "D", text: "Serial serum β-hCG measurement" },
      { id: "E", text: "Transvaginal ultrasonography" },
    ],
    correctChoiceId: "B",
    explanation: {
      walkthrough: [
        "A woman of reproductive age with a **positive pregnancy test**, sudden abdominal pain, **hypotension and tachycardia that persist despite fluids and blood**, peritonitis, and **free intraperitoneal fluid on FAST** has a **ruptured ectopic pregnancy with hemorrhagic shock** (prior chlamydial infection is a classic risk factor).",
        "The decision pivot is **hemodynamic stability**. An **unstable** patient with a positive pregnancy test and hemoperitoneum goes **straight to the operating room** (laparoscopy if feasible, laparotomy if not) while resuscitation continues. Confirming the location of the pregnancy would only delay hemorrhage control.",
        "In a **stable** patient, the algorithm is different: **transvaginal ultrasonography** is the initial test, interpreted with the quantitative β-hCG; **methotrexate** is reserved for stable, unruptured ectopics that meet criteria; and **serial β-hCG** is used for a pregnancy of unknown location.",
      ].join("\n\n"),
      comparisonTable: [
        "| Scenario | Best next step |",
        "|---|---|",
        "| **Unstable** (shock, peritonitis, hemoperitoneum) + positive hCG | **Emergency surgery** (salpingectomy) with ongoing resuscitation |",
        "| Stable, suspected ectopic | Quantitative β-hCG + **transvaginal ultrasound** |",
        "| Stable, unruptured ectopic, β-hCG < 5,000 mIU/mL, no fetal cardiac activity, mass < 3.5–4 cm, reliable follow-up | **Methotrexate** |",
        "| Stable, no intrauterine or adnexal pregnancy seen (pregnancy of unknown location) | **Serial β-hCG** in 48 hours |",
        "| Stable, methotrexate contraindicated or criteria not met | Laparoscopic salpingostomy/salpingectomy |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) CT exposes the pregnancy to radiation and, more importantly, sends an **unstable** patient away from the resuscitation area. It has no role in suspected ectopic pregnancy." },
        { choiceId: "B", text: "(Choice B) Correct — persistent shock with a positive pregnancy test and hemoperitoneum requires immediate operative hemorrhage control." },
        { choiceId: "C", text: "(Choice C) Methotrexate is for **hemodynamically stable** patients with an **unruptured** ectopic who meet criteria and can follow up; rupture with shock is an absolute contraindication." },
        { choiceId: "D", text: "(Choice D) Serial β-hCG (expecting a ≥ ~35–50% rise in 48 hours for a viable intrauterine pregnancy) is used for a stable pregnancy of unknown location." },
        { choiceId: "E", text: "(Choice E) Transvaginal ultrasonography is the best initial test for a **stable** patient with suspected ectopic pregnancy; here it would delay surgery in a patient who is bleeding into her abdomen." },
      ],
      educationalObjective:
        "A hemodynamically unstable patient with a positive pregnancy test and free intraperitoneal fluid has a ruptured ectopic pregnancy and needs emergency surgery. Transvaginal ultrasound, serial β-hCG and methotrexate belong to the stable branch of the algorithm.",
      faFactTag: "Ectopic pregnancy — unstable → surgery; stable → TVUS + β-hCG; methotrexate only if stable and unruptured",
    },
    sourceFact: {
      title: "Ruptured ectopic + instability → straight to surgery",
      fact: "Suspected ectopic pregnancy: if hemodynamically unstable with hemoperitoneum, proceed to emergency surgery. If stable, obtain quantitative β-hCG and transvaginal ultrasound; methotrexate for stable, unruptured ectopics meeting criteria.",
    },
    qualityFlags: [],
  },
  {
    id: "demo2_q2",
    blockId: STEP2_DEMO_BLOCK_ID,
    createdAt: t0,
    exam: "step2ck",
    physicianTask: "diagnosis",
    discipline: "Medicine",
    style: "free120",
    format: "ehr",
    granularity: "mimic",
    system: "Gastrointestinal",
    yieldTag: "Pathophys",
    stem: "A 68-year-old woman is evaluated in the emergency department. Review the chart.",
    ehrTabs: [
      {
        label: "ED Triage / H&P",
        text: "CC: Right upper abdominal pain and fever for 2 days.\nHPI: Constant right upper quadrant pain radiating to the right shoulder, shaking chills, and yellowing of the eyes since yesterday. Two prior episodes of postprandial right upper quadrant pain that resolved within hours. No alcohol use.\nPMH: Type 2 diabetes mellitus, hypertension.\nExam: Alert and oriented. Scleral icterus. Tenderness in the right upper quadrant without guarding or rebound. No abdominal distention.",
      },
      {
        label: "Vital Sign Trend",
        table: [
          ["Time", "Temperature", "Pulse", "Respirations", "Blood pressure"],
          ["14:05", "38.9°C (102.0°F)", "108/min", "18/min", "112/70 mm Hg"],
          ["15:10", "39.1°C (102.4°F)", "112/min", "20/min", "104/66 mm Hg"],
        ],
      },
      {
        label: "Labs & Imaging",
        table: [
          ["Test", "Result"],
          ["Leukocyte count", "17,800/mm³"],
          ["Bilirubin, total", "4.6 mg/dL"],
          ["Bilirubin, direct", "3.5 mg/dL"],
          ["Alkaline phosphatase", "412 U/L"],
          ["AST", "156 U/L"],
          ["ALT", "182 U/L"],
          ["Lipase", "48 U/L"],
          ["Right upper quadrant ultrasound", "Multiple gallstones; gallbladder wall 2 mm, no pericholecystic fluid; common bile duct 11 mm"],
        ],
      },
      { label: "Home Medications", text: "Metformin 1,000 mg twice daily\nLisinopril 20 mg daily" },
    ],
    leadIn: "Which of the following is the most likely diagnosis?",
    choices: [
      { id: "A", text: "Acute calculous cholecystitis" },
      { id: "B", text: "Acute cholangitis" },
      { id: "C", text: "Acute pancreatitis" },
      { id: "D", text: "Biliary colic" },
      { id: "E", text: "Uncomplicated choledocholithiasis" },
    ],
    correctChoiceId: "B",
    explanation: {
      walkthrough: [
        "**Fever with chills, jaundice, and right upper quadrant pain** (Charcot triad) plus **leukocytosis**, a **cholestatic pattern** (direct hyperbilirubinemia, alkaline phosphatase out of proportion to transaminases) and a **dilated common bile duct** indicate **acute cholangitis** — infection of an obstructed biliary tree, usually from a common bile duct stone.",
        "The discriminators among the biliary mimics are **where the obstruction is** (cystic duct vs common bile duct) and **whether there is infection**. A normal-thickness gallbladder wall without pericholecystic fluid argues against cholecystitis; normal lipase rules out pancreatitis.",
        "The vital-sign trend matters: falling blood pressure and confusion would make this **Reynolds pentad** (severe cholangitis). Management is **IV fluids, broad-spectrum antibiotics, and biliary drainage by ERCP** (urgent if the patient does not improve or is severe), followed by cholecystectomy.",
      ].join("\n\n"),
      comparisonTable: [
        "| Condition | Obstruction | Fever / ↑WBC | Bilirubin & ALP | Ultrasound |",
        "|---|---|---|---|---|",
        "| Biliary colic | Transient, cystic duct | No | Normal | Stones only |",
        "| Acute cholecystitis | Persistent, cystic duct | Yes | Normal or mildly ↑ | Wall thickening, pericholecystic fluid, sonographic Murphy |",
        "| Choledocholithiasis | Common bile duct | No | ↑ (cholestatic) | Dilated CBD ± stone |",
        "| **Acute cholangitis** | **Common bile duct + infection** | **Yes** | **↑ (cholestatic)** | **Dilated CBD** |",
        "| Gallstone pancreatitis | Ampulla | ± | ± | Stones; ↑ lipase ≥ 3× normal |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) Cholecystitis causes fever and RUQ pain from **cystic duct** obstruction; bilirubin is usually normal and ultrasound shows wall thickening or pericholecystic fluid — absent here." },
        { choiceId: "B", text: "(Choice B) Correct — fever, jaundice and RUQ pain with leukocytosis, cholestatic labs and a dilated common bile duct." },
        { choiceId: "C", text: "(Choice C) Pancreatitis presents with epigastric pain radiating to the back and lipase ≥ 3 times the upper limit of normal; this patient's lipase is normal." },
        { choiceId: "D", text: "(Choice D) Biliary colic is transient postprandial pain without fever, leukocytosis or jaundice — this patient's earlier episodes." },
        { choiceId: "E", text: "(Choice E) A common duct stone explains the cholestasis and dilated duct, but fever, chills and leukocytosis indicate superimposed infection (cholangitis)." },
      ],
      educationalObjective:
        "Fever, jaundice and right upper quadrant pain with cholestatic labs and a dilated common bile duct indicate acute cholangitis. Treat with fluids and antibiotics and decompress the biliary tree with ERCP.",
      faFactTag: "Biliary mimics — cholangitis = CBD obstruction + infection (Charcot triad); treat with antibiotics + ERCP",
    },
    sourceFact: {
      title: "Biliary colic vs cholecystitis vs cholangitis",
      fact: "Biliary colic: transient pain, normal labs. Cholecystitis: fever, ↑WBC, cystic duct obstruction, US wall thickening. Choledocholithiasis: CBD stone, cholestatic labs, no fever. Cholangitis: CBD obstruction + infection (fever, jaundice, RUQ pain) → antibiotics + ERCP.",
    },
    qualityFlags: [],
  },
  {
    id: "demo2_q3",
    blockId: STEP2_DEMO_BLOCK_ID,
    createdAt: t0,
    exam: "step2ck",
    physicianTask: "safety",
    discipline: "Medicine",
    style: "free120",
    format: "vignette",
    granularity: "management",
    system: "Multisystem",
    yieldTag: "Behavioral/Ethics",
    stem: [
      "A 74-year-old man hospitalized for community-acquired pneumonia develops a large hematoma at a venipuncture site and hematuria. His activated partial thromboplastin time is markedly prolonged. Review shows that a nurse flushed his peripheral intravenous catheter with heparin 10,000 units/mL instead of heparin 10 units/mL. Both products come in vials of the same size with similar blue labels.",
      "A root cause analysis finds that both concentrations are stocked side by side in the same drawer of the unit's automated dispensing cabinet. The nurse was caring for 7 patients during a shift that was short-staffed. The patient's bleeding resolves with protamine, and the error is disclosed to him and his family.",
    ].join("\n\n"),
    leadIn: "Which of the following interventions is most likely to prevent this error from recurring?",
    choices: [
      { id: "A", text: "Counsel the nurse and note the event in her personnel file" },
      { id: "B", text: "Hold a mandatory in-service on heparin safety" },
      { id: "C", text: "Place warning stickers on the high-concentration vials" },
      { id: "D", text: "Remove high-concentration heparin from the unit's stock" },
      { id: "E", text: "Require two nurses to verify every heparin dose" },
    ],
    correctChoiceId: "D",
    explanation: {
      walkthrough: [
        "This is an **adverse event** caused by a **latent system error** — look-alike vials of very different concentrations stored together — that set up the **active error** at the bedside (**Swiss cheese model**). Understaffing is a contributing factor.",
        "Quality improvement follows **Just Culture**: fix the system rather than blame the individual. Interventions differ in strength. **Forcing functions and standardization** (physically removing high-alert concentrations from floor stock so that only the 10 units/mL flush can be dispensed on the unit, with high-dose heparin supplied by pharmacy for individual orders) make the error almost impossible. **Double checks and checklists** are intermediate. **Education, warnings and policies** are the weakest because they depend on human vigilance.",
      ].join("\n\n"),
      comparisonTable: [
        "| Strength | Examples |",
        "|---|---|",
        "| **Strong** | **Forcing functions** (remove look-alikes from stock, connectors that won't fit), automation, standardization, simplification |",
        "| Intermediate | Independent double checks, checklists, barcode verification, redundancy, decreased workload |",
        "| Weak | Education/in-services, warning labels and signs, new policies, counseling or disciplining staff |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) Individual blame does not remove the latent error and discourages reporting; discipline is reserved for reckless behavior under Just Culture." },
        { choiceId: "B", text: "(Choice B) Education is a weak intervention — knowledge was not the problem, and the look-alike vials remain side by side." },
        { choiceId: "C", text: "(Choice C) Warning labels rely on vigilance during a busy shift and are easily overlooked (alert fatigue)." },
        { choiceId: "D", text: "(Choice D) Correct — a forcing function: if the 10,000 units/mL vials are not on the unit, they cannot be picked instead of the flush." },
        { choiceId: "E", text: "(Choice E) An independent double check is a reasonable intermediate safeguard but still depends on two people noticing a look-alike label; it is weaker than removing the hazard." },
      ],
      educationalObjective:
        "Prevent medication errors with system-level fixes. Forcing functions and standardization (such as removing high-concentration look-alike drugs from floor stock) are stronger than double checks, which are stronger than education, warnings or disciplining staff.",
      faFactTag: "Patient safety — hierarchy of interventions: forcing functions > double checks/checklists > education/warnings",
    },
    sourceFact: {
      title: "Strength of QI interventions (forcing functions first)",
      fact: "After an adverse event, a root cause analysis seeks latent system causes. Forcing functions/standardization are strongest, double checks and checklists intermediate, education/warnings/policies weakest. Just Culture: system fixes over blame.",
    },
    qualityFlags: [],
  },
  {
    id: "demo2_q4",
    blockId: STEP2_DEMO_BLOCK_ID,
    createdAt: t0,
    exam: "step2ck",
    physicianTask: "ebm",
    discipline: "Medicine",
    style: "free120",
    format: "abstract",
    granularity: "threshold",
    system: "Cardiovascular",
    yieldTag: "Behavioral/Ethics",
    stimulus: AD,
    setId: "demo2_set1",
    setIndex: 1,
    setSize: 2,
    stem: "Refer to the drug advertisement and trial survival curve.",
    images: [
      {
        id: "demo2_fig_km",
        caption: "Kaplan–Meier curve — freedom from stroke or systemic embolism",
        graphSpec: {
          kind: "kaplan_meier",
          caption: "Kaplan–Meier curve — freedom from stroke or systemic embolism",
          xLabel: "Follow-up (months)",
          yLabel: "Event-free survival (%)",
          xMax: 24,
          statsNote: "HR 0.75 (95% CI 0.59–0.95), p = 0.02",
          groups: [
            { label: "Ortavixan (3.0% events)", steps: [[0, 100], [6, 99.1], [12, 98.3], [18, 97.6], [24, 97.0]], censoredAt: [9, 15, 21] },
            { label: "Warfarin (4.0% events)", dashed: true, steps: [[0, 100], [6, 98.8], [12, 97.7], [18, 96.8], [24, 96.0]], censoredAt: [8, 16, 20] },
          ],
        },
      },
    ],
    leadIn:
      "Based on the trial results, how many patients would need to be treated with ortavixan instead of warfarin for 2 years to prevent 1 additional stroke or systemic embolism?",
    choices: [
      { id: "A", text: "4" },
      { id: "B", text: "25" },
      { id: "C", text: "33" },
      { id: "D", text: "100" },
      { id: "E", text: "200" },
    ],
    correctChoiceId: "D",
    explanation: {
      walkthrough: [
        "**Number needed to treat (NNT) = 1 / absolute risk reduction (ARR).**",
        "ARR = event rate with warfarin − event rate with ortavixan = 4.0% − 3.0% = **1.0% (0.01)** over 2 years. NNT = 1 / 0.01 = **100**.",
        "The ad's headline — **25% fewer strokes** — is the **relative risk reduction** (RRR = ARR / control event rate = 1% / 4% = 25%). Relative figures sound larger than absolute ones; NBME items often test whether you convert them back to absolute terms.",
      ].join("\n\n"),
      comparisonTable: [
        "| Measure | Formula | Value here |",
        "|---|---|---|",
        "| Control event rate (CER) | warfarin events / n | 4.0% |",
        "| Experimental event rate (EER) | ortavixan events / n | 3.0% |",
        "| **ARR** | **CER − EER** | **1.0%** |",
        "| RRR | ARR / CER (= 1 − RR) | 25% |",
        "| **NNT** | **1 / ARR** | **100** |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) 1/0.25 — this wrongly treats the relative risk reduction as if it were the absolute reduction." },
        { choiceId: "B", text: "(Choice B) 25 is the RRR expressed as a whole number, not an NNT." },
        { choiceId: "C", text: "(Choice C) 1/0.03 uses the event rate in the ortavixan arm instead of the difference between arms." },
        { choiceId: "D", text: "(Choice D) Correct — ARR 1% → NNT 100 for 2 years." },
        { choiceId: "E", text: "(Choice E) 200 is the NNT to prevent 1 intracranial hemorrhage (ARR 1.0% − 0.5% = 0.5%), not the primary end point." },
      ],
      educationalObjective: "NNT = 1 / ARR, using absolute event rates in each arm over the trial's time frame. A drug ad's headline percentage is usually the relative risk reduction, which overstates the absolute benefit.",
      faFactTag: "Biostatistics — ARR, RRR, NNT from a drug advertisement",
    },
    sourceFact: { title: "NNT from a drug ad (ARR vs RRR)", fact: "NNT = 1/ARR. RRR = ARR/control event rate. Drug ads headline the RRR." },
    qualityFlags: [],
  },
  {
    id: "demo2_q5",
    blockId: STEP2_DEMO_BLOCK_ID,
    createdAt: t0,
    exam: "step2ck",
    physicianTask: "ebm",
    discipline: "Medicine",
    style: "free120",
    format: "abstract",
    granularity: "contraindication",
    system: "Cardiovascular",
    yieldTag: "Behavioral/Ethics",
    stimulus: AD,
    setId: "demo2_set1",
    setIndex: 2,
    setSize: 2,
    stem: "A 76-year-old man with nonvalvular atrial fibrillation who takes warfarin brings this advertisement to his appointment and asks whether he should switch. His creatinine clearance is 24 mL/min.",
    leadIn: "Which of the following is the most accurate counseling point about ortavixan for this patient?",
    choices: [
      { id: "A", text: "It causes significantly less major bleeding than warfarin" },
      { id: "B", text: "It halves his risk of intracranial hemorrhage" },
      { id: "C", text: "It is contraindicated at his level of kidney function" },
      { id: "D", text: "It reduces his absolute stroke risk by 25%" },
      { id: "E", text: "It requires INR monitoring every 4 weeks" },
    ],
    correctChoiceId: "C",
    explanation: {
      walkthrough: [
        "Before applying any trial result to a patient, check whether he **would have been enrolled**. The ORTAVIXAN-AF trial **excluded creatinine clearance < 30 mL/min**, and the prescribing information lists that level of kidney function as a **contraindication**. This patient's CrCl is 24 mL/min, so the trial results do not apply to him (**external validity / generalizability**) and he should not switch.",
        "The other statements misread the ad: the major-bleeding difference is **not statistically significant** (p = 0.54; CI crosses 1), the intracranial-hemorrhage benefit comes from a population he doesn't belong to, and the 25% is a **relative**, not absolute, reduction.",
      ].join("\n\n"),
      comparisonTable: [
        "| Claim | What the data show |",
        "|---|---|",
        "| Less major bleeding | HR 0.93 (0.74–1.17), p = 0.54 → **no significant difference** |",
        "| Halves ICH risk | True in the trial population (HR 0.50) — **not applicable** to excluded patients |",
        "| 25% stroke reduction | **Relative** risk reduction; ARR = 1% over 2 years |",
        "| Monitoring | Ad states no routine coagulation monitoring |",
        "| CrCl < 30 mL/min | **Excluded and contraindicated** |",
      ].join("\n"),
      choiceBreakdown: [
        { choiceId: "A", text: "(Choice A) The 95% CI for major bleeding includes 1 and p = 0.54, so there is no significant difference." },
        { choiceId: "B", text: "(Choice B) The ICH reduction was seen in trial participants; patients with his kidney function were excluded, so it cannot be applied to him." },
        { choiceId: "C", text: "(Choice C) Correct — CrCl < 30 mL/min was an exclusion criterion and is a listed contraindication." },
        { choiceId: "D", text: "(Choice D) 25% is the relative risk reduction; the absolute reduction was 1% over 2 years — and it does not apply to him anyway." },
        { choiceId: "E", text: "(Choice E) The ad states that no routine coagulation monitoring is required; INR monitoring applies to warfarin." },
      ],
      educationalObjective:
        "Apply trial results only to patients who match the study's inclusion and exclusion criteria (external validity). A non-significant difference (CI crossing 1) is not a benefit, and headline percentages are relative reductions.",
      faFactTag: "EBM — external validity: check exclusion criteria before applying a drug ad to a patient",
    },
    sourceFact: { title: "Applying a drug ad to an excluded patient", fact: "Check inclusion/exclusion criteria and contraindications before applying trial results; CI crossing 1 = not significant." },
    qualityFlags: [],
  },
];

export const STEP2_DEMO_BLOCK: Block = {
  id: STEP2_DEMO_BLOCK_ID,
  title: "Demo — Step 2 CK (NBSIM, EHR, QI, drug ad set)",
  createdAt: t0,
  exam: "step2ck",
  questionIds: STEP2_DEMO_QUESTIONS.map((q) => q.id),
  settings: {
    count: 5,
    uworldPercent: 30,
    nichePercent: 0,
    formats: ["vignette", "ehr", "abstract"],
    mode: "tutor",
    llmReview: false,
    exam: "step2ck",
    step2: { taskMix: "official", discipline: "all", injectEthicsQI: true },
  },
  kind: "demo",
};

import { MSRA_DEMO_BLOCK, MSRA_DEMO_BLOCK_ID, MSRA_DEMO_QUESTIONS } from "./msraBlueprint";

const STEP1_DEMO_BLOCK: Block = { ...DEMO_BLOCK, exam: "step1" };
const STEP1_DEMO_QUESTIONS: Question[] = DEMO_QUESTIONS.map((q) => ({ ...q, exam: "step1" }));

export { MSRA_DEMO_BLOCK_ID };

export const DEMO_BLOCKS: Record<string, { block: Block; questions: Question[] }> = {
  [DEMO_BLOCK.id]: { block: STEP1_DEMO_BLOCK, questions: STEP1_DEMO_QUESTIONS },
  [STEP2_DEMO_BLOCK_ID]: { block: STEP2_DEMO_BLOCK, questions: STEP2_DEMO_QUESTIONS },
  [MSRA_DEMO_BLOCK_ID]: { block: MSRA_DEMO_BLOCK, questions: MSRA_DEMO_QUESTIONS },
};
