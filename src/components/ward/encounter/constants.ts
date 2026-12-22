/** Fixed content for the Ward encounter: action tabs, turn-signal badges, history/treatment chips and the ROS checklist. */
import type { WardTurnSignal } from "@/lib/ward/types";

export type Tab = "team" | "ask" | "examine" | "order" | "treat" | "clock" | "commit";

export const SIGNAL_BADGE: Record<WardTurnSignal, { label: string; cls: string }> = {
  pivot: { label: "★ Pivot clue", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  rule_out: { label: "✓ Useful rule-out", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  low_yield: { label: "· Low yield", cls: "bg-app-bg text-app-muted" },
  anchoring: { label: "⚠ Anchoring / Risk", cls: "bg-amber-500/20 text-amber-700 dark:text-amber-300" },
};

export const ASK_CHIPS = [
  "Tell me what brought you in today — start from the beginning.",
  "Describe the main symptom (onset, character, radiation, severity).",
  "What makes it better or worse?",
  "Have you had anything like this before?",
  "What are you most worried might be going on?",
];

/** Openers for a relative, carer or witness */
export const COLLATERAL_CHIPS = [
  "What are they normally like? Memory, getting about, looking after themselves?",
  "When were they last completely well, and what changed first?",
  "Did you see it happen? Tell me exactly what you saw.",
  "Which tablets do they take, and do they really take them?",
  "Any alcohol, drugs, falls, recent illness or travel?",
  "What worries you most about them?",
];

export interface RosQuestion {
  id: string;
  label: string;
  prompt: string;
}

export interface RosSystemGroup {
  id: string;
  label: string;
  quickPrompt: string;
  questions: RosQuestion[];
}

export const ROS_SYSTEMS: RosSystemGroup[] = [
  {
    id: "general",
    label: "General",
    quickPrompt: "Brief general screen: have you had fevers, chills, night sweats, or weight loss?",
    questions: [
      { id: "gen_fever", label: "Fevers / chills / rigors?", prompt: "Have you had any fevers, chills, or shaking rigors?" },
      { id: "gen_weight", label: "Weight loss / appetite?", prompt: "Have you noticed any unintended weight loss or change in appetite?" },
      { id: "gen_fatigue", label: "Night sweats / fatigue?", prompt: "Any drenching night sweats or unusual fatigue lately?" },
    ],
  },
  {
    id: "cardioresp",
    label: "Cardioresp",
    quickPrompt: "Brief cardiorespiratory screen: any chest pain, breathlessness, cough, or palpitations?",
    questions: [
      { id: "cr_cp", label: "Chest pain / tightness?", prompt: "Have you had any chest pain, pressure, or tightness?" },
      { id: "cr_sob", label: "Breathlessness / orthopnoea?", prompt: "Any shortness of breath, trouble lying flat, or waking up gasping at night?" },
      { id: "cr_cough", label: "Cough / sputum / haemoptysis?", prompt: "Have you had a cough, phlegm, or coughed up any blood?" },
      { id: "cr_palp", label: "Palpitations / ankle swelling?", prompt: "Any racing/pounding heartbeat or swelling in your ankles or legs?" },
    ],
  },
  {
    id: "gi",
    label: "GI",
    quickPrompt: "Brief GI screen: any nausea/vomiting, abdominal pain, or bowel changes?",
    questions: [
      { id: "gi_nv", label: "Nausea / vomiting?", prompt: "Have you felt nauseated or been vomiting — what does it look like?" },
      { id: "gi_pain", label: "Abdominal pain?", prompt: "Any tummy or abdominal pain — where is it and does it radiate anywhere?" },
      { id: "gi_bowel", label: "Bowels / blood / melaena?", prompt: "Any diarrhoea, constipation, dark tarry stools, or blood when you go?" },
      { id: "gi_jaundice", label: "Jaundice / dark urine?", prompt: "Have you noticed any yellowing of your eyes or skin, or very dark urine?" },
    ],
  },
  {
    id: "neuro",
    label: "Neuro",
    quickPrompt: "Brief neuro screen: any headache, visual changes, weakness, numbness, or blackouts?",
    questions: [
      { id: "neu_ha", label: "Headache / neck stiffness?", prompt: "Have you had any headache, neck stiffness, or sensitivity to light?" },
      { id: "neu_vis", label: "Vision / speech trouble?", prompt: "Any blurred or double vision, vision loss, or trouble speaking?" },
      { id: "neu_weak", label: "Weakness / numbness?", prompt: "Any weakness, heaviness, or pins-and-needles in your face, arms, or legs?" },
      { id: "neu_sync", label: "Dizziness / confusion / faints?", prompt: "Have you felt dizzy, confused, or had any blackouts or fits?" },
    ],
  },
  {
    id: "gu",
    label: "GU / Renal",
    quickPrompt: "Brief urinary/renal screen: any dysuria, haematuria, flank pain, or pregnancy possibility?",
    questions: [
      { id: "gu_dys", label: "Burning / frequency?", prompt: "Any stinging/burning when you pass urine or going much more often?" },
      { id: "gu_blood", label: "Blood in urine / flank pain?", prompt: "Have you noticed blood in your urine, reduced urine output, or pain in your back/flank?" },
      { id: "gu_lmp", label: "Periods / pregnancy?", prompt: "Could there be any chance of pregnancy, or any recent changes in your periods?" },
    ],
  },
  {
    id: "msk",
    label: "MSK / Skin",
    quickPrompt: "Brief MSK & skin screen: any rashes, bruising, joint swelling, or calf pain?",
    questions: [
      { id: "msk_rash", label: "Rashes / bruising?", prompt: "Have you noticed any new rashes, spots, easy bruising, or bleeding?" },
      { id: "msk_joint", label: "Joint pain / swelling?", prompt: "Any hot, swollen, or painful joints?" },
      { id: "msk_calf", label: "Calf pain / leg swelling?", prompt: "Any pain, warmth, or swelling in one calf or thigh?" },
    ],
  },
  {
    id: "bg",
    label: "Background",
    quickPrompt: "Quick background: what are your main medical conditions, regular meds, and allergies?",
    questions: [
      { id: "bg_pmh", label: "Past medical history?", prompt: "What medical conditions or past surgeries do you have?" },
      { id: "bg_meds", label: "Regular meds & missed doses?", prompt: "What regular medications or OTCs do you take, and have you missed any doses lately?" },
      { id: "bg_allergy", label: "Drug allergies?", prompt: "Do you have any allergies to medications, and what happens if you take them?" },
      { id: "bg_soc", label: "Smoking / alcohol / travel / FH?", prompt: "Do you smoke, drink alcohol, use recreational drugs, or have any recent travel or relevant family history?" },
    ],
  },
];

export const TREAT_CHIPS = [
  "IV crystalloid bolus 500 mL",
  "Oxygen to target 94–98%",
  "IV morphine 2 mg",
  "IV ondansetron 4 mg",
  "Start insulin infusion per protocol",
  "IV KCl replacement per protocol",
  "Broad-spectrum IV antibiotics (sepsis protocol)",
];

export function news2BadgeClass(risk: "low" | "low-medium" | "medium" | "high"): string {
  if (risk === "high") return "bg-red-600 text-white";
  if (risk === "medium") return "bg-amber-500/20 text-amber-800 dark:text-amber-300";
  if (risk === "low-medium") return "bg-amber-500/15 text-amber-700";
  return "bg-emerald-500/15 text-emerald-700";
}
