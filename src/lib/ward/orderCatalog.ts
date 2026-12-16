// Quick orders for the ward simulator: category and a realistic turnaround (minutes). Free-text orders are allowed too.

export type OrderCategory = "Bedside" | "Bloods" | "Microbiology" | "Imaging" | "Cardiac" | "Treatment" | "Escalation";

export interface OrderDef {
  id: string;
  label: string;
  category: OrderCategory;
  turnaroundMin: number;
  /** other names the AI or the student may use */
  aka?: string[];
}

export const ORDER_CATALOG: OrderDef[] = [
  { id: "obs", label: "Repeat observations", category: "Bedside", turnaroundMin: 5, aka: ["vitals", "obs"] },
  { id: "cbg", label: "Capillary blood glucose", category: "Bedside", turnaroundMin: 2, aka: ["fingerstick glucose", "bm", "cbg"] },
  { id: "ecg", label: "12-lead ECG", category: "Cardiac", turnaroundMin: 10, aka: ["ecg", "ekg"] },
  { id: "telemetry", label: "Telemetry / Rhythm strip", category: "Cardiac", turnaroundMin: 5, aka: ["rhythm strip", "telemetry", "cardiac monitor"] },
  { id: "abg", label: "Arterial blood gas", category: "Bedside", turnaroundMin: 10, aka: ["abg", "blood gas"] },
  {id:"vbg",label:"Venous blood gas",category:"Bedside",turnaroundMin:10,aka:["vbg"]},
  { id: "urinalysis", label: "Urinalysis (dipstick + microscopy)", category: "Bedside", turnaroundMin: 15, aka: ["urine dip", "ua"] },
  { id: "bhcg", label: "Pregnancy test (β-hCG)", category: "Bedside", turnaroundMin: 15, aka: ["hcg", "pregnancy test"] },
  { id: "urine-ketones", label: "Urine / capillary ketones", category: "Bedside", turnaroundMin: 5, aka: ["ketones", "beta-hydroxybutyrate"] },
  { id: "fbc", label: "Full blood count", category: "Bloods", turnaroundMin: 45, aka: ["cbc", "fbc", "complete blood count"] },
  { id: "ue", label: "U&E / BMP (Na, K, urea, creatinine)", category: "Bloods", turnaroundMin: 60, aka: ["bmp", "u&e", "electrolytes", "renal function"] },
  { id: "lft", label: "Liver function tests", category: "Bloods", turnaroundMin: 60, aka: ["lfts", "hepatic panel"] },
  { id: "bone", label: "Calcium, magnesium, phosphate", category: "Bloods", turnaroundMin: 60, aka: ["calcium", "magnesium", "phosphate"] },
  { id: "crp", label: "CRP / ESR", category: "Bloods", turnaroundMin: 60, aka: ["crp", "esr"] },
  { id: "coag", label: "Coagulation screen (PT/INR, aPTT, fibrinogen)", category: "Bloods", turnaroundMin: 60, aka: ["inr", "clotting", "coags"] },
  { id: "group", label: "Group & save / crossmatch", category: "Bloods", turnaroundMin: 45, aka: ["type and screen", "crossmatch"] },
  { id: "lactate", label: "Lactate", category: "Bloods", turnaroundMin: 15, aka: ["lactate"] },
  { id: "lipase", label: "Lipase / amylase", category: "Bloods", turnaroundMin: 60, aka: ["lipase", "amylase"] },
  { id: "troponin", label: "High-sensitivity troponin", category: "Cardiac", turnaroundMin: 60, aka: ["troponin", "trop"] },
  { id: "bnp", label: "BNP / NT-proBNP", category: "Cardiac", turnaroundMin: 60, aka: ["bnp"] },
  { id: "ddimer", label: "D-dimer", category: "Bloods", turnaroundMin: 60, aka: ["d-dimer"] },
  { id: "lipids", label: "Triglycerides / lipid panel", category: "Bloods", turnaroundMin: 90, aka: ["triglycerides", "lipids"] },
  { id: "tsh", label: "TSH / free T4", category: "Bloods", turnaroundMin: 120, aka: ["tsh", "thyroid function"] },
  { id: "cortisol", label: "Random cortisol", category: "Bloods", turnaroundMin: 120, aka: ["cortisol"] },
  { id: "osm", label: "Serum & urine osmolality, urine sodium", category: "Bloods", turnaroundMin: 120, aka: ["osmolality", "urine sodium"] },
  { id: "ck", label: "Creatine kinase", category: "Bloods", turnaroundMin: 60, aka: ["ck", "cpk"] },
  { id: "hba1c", label: "HbA1c", category: "Bloods", turnaroundMin: 240, aka: ["a1c"] },
  { id: "tox", label: "Toxicology (paracetamol, salicylate, ethanol)", category: "Bloods", turnaroundMin: 90, aka: ["tox screen", "acetaminophen level"] },
  { id: "haemolysis", label: "Haemolysis screen (LDH, haptoglobin, film, DAT)", category: "Bloods", turnaroundMin: 120, aka: ["ldh", "haptoglobin", "blood film"] },
  { id: "blood-cultures", label: "Blood cultures ×2", category: "Microbiology", turnaroundMin: 1440, aka: ["cultures"] },
  { id: "urine-culture", label: "Urine culture", category: "Microbiology", turnaroundMin: 1440 },
  { id: "sputum", label: "Sputum culture", category: "Microbiology", turnaroundMin: 1440 },
  { id: "lp", label: "Lumbar puncture (CSF)", category: "Microbiology", turnaroundMin: 90, aka: ["lp", "csf"] },
  { id: "paracentesis", label: "Diagnostic paracentesis (ascitic tap)", category: "Microbiology", turnaroundMin: 90, aka: ["ascitic tap"] },
  { id: "cxr", label: "Chest X-ray", category: "Imaging", turnaroundMin: 45, aka: ["cxr", "chest x-ray", "chest xray", "chest radiograph"] },
  { id: "axr", label: "Abdominal X-ray / erect CXR", category: "Imaging", turnaroundMin: 60 },
  { id: "ct-head", label: "CT head", category: "Imaging", turnaroundMin: 60, aka:["head CT","CT brain"] },
  { id: "ct-ap", label: "CT abdomen/pelvis (contrast)", category: "Imaging", turnaroundMin: 120, aka: ["ct abdomen"] },
  { id: "ctpa", label: "CT pulmonary angiogram", category: "Imaging", turnaroundMin: 120, aka: ["ctpa"] },
  { id: "us-abdo", label: "Ultrasound abdomen (RUQ / renal)", category: "Imaging", turnaroundMin: 180, aka: ["ruq ultrasound"] },
  { id: "echo", label: "Echocardiogram (bedside / formal)", category: "Imaging", turnaroundMin: 240, aka: ["echo"] },
  { id: "pocus", label: "Point-of-care ultrasound", category: "Imaging", turnaroundMin: 10, aka: ["pocus", "fast scan"] },
  { id: "iv-access", label: "IV access ×2 + bloods", category: "Treatment", turnaroundMin: 5 },
  { id: "fluids", label: "IV fluid bolus (crystalloid)", category: "Treatment", turnaroundMin: 15, aka: ["fluid bolus", "normal saline", "plasma-lyte"] },
  { id: "oxygen", label: "Oxygen (titrate to target sats)", category: "Treatment", turnaroundMin: 2 },
  { id: "analgesia", label: "Analgesia", category: "Treatment", turnaroundMin: 15 },
  { id: "antiemetic", label: "Antiemetic", category: "Treatment", turnaroundMin: 15 },
  { id: "catheter", label: "Urinary catheter + fluid balance chart", category: "Treatment", turnaroundMin: 20 },
  { id: "senior", label: "Escalate to senior / registrar", category: "Escalation", turnaroundMin: 15, aka: ["call senior", "registrar"] },
  { id: "icu", label: "ICU / critical care outreach review", category: "Escalation", turnaroundMin: 30, aka: ["icu"] },
];

export const ORDER_NAMES = ORDER_CATALOG.map((o) => o.label);

const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/ae/g, "e").trim();

const GENERIC_ORDER_WORDS = new Set([
  "blood",
  "urine",
  "serum",
  "plasma",
  "arterial",
  "venous",
  "capillary",
  "level",
  "levels",
  "test",
  "tests",
  "screen",
  "panel",
  "count",
  "function",
  "scan",
  "ultrasound",
  "chest",
  "abdomen",
  "abdominal",
  "pelvis",
  "renal",
  "liver",
  "cardiac",
  "repeat",
  "culture",
  "cultures",
  "diagnostic",
  "point",
  "care",
  "fluid",
  "full",
  "lead",
  "free",
  "high",
  "normal",
  "acute",
  "total",
  "random",
  "dipstick",
  "microscopy",
  "contrast",
  "bedside",
  "formal",
  "sensitivity",
]);

/** The truth-sheet result for an order (by label, alias or loose word match); undefined = not in the sheet. */
export function findResult<T extends { order: string }>(results: T[], label: string, aka: string[] = []): T | undefined {
  const keys = [label, ...aka].map(n).filter(Boolean);
  if (!keys.length) return undefined;
  // Do not transfer results between specimens or between different imaging studies.
  const target=orderDef(label)
  if(target?.category==="Imaging" || target?.id==="abg" || target?.id==="vbg"){
    return results.find(r=>orderDef(r.order)?.id===target.id)
      ?? results.find(r=>!orderDef(r.order) && [target.label,target.id,...(target.aka??[])].some(alias=>n(r.order).startsWith(n(alias)+" ")))
  }
  results=results.filter(r=>{
    const candidate=orderDef(r.order)
    return candidate?.category!=="Imaging" && candidate?.id!=="abg" && candidate?.id!=="vbg"
  })
  return (
    results.find((r) => {
      const ro = n(r.order);
      return ro.length > 0 && keys.includes(ro);
    }) ??
    results.find((r) => {
      const ro = n(r.order);
      return ro.length > 0 && keys.some((k) => ro.includes(k) || k.includes(ro));
    }) ??
    results.find((r) => {
      const rw = new Set(
        n(r.order)
          .split(" ")
          .filter((w) => w.length > 3 && !GENERIC_ORDER_WORDS.has(w)),
      );
      if (!rw.size) return false;
      return keys.some((k) =>
        k
          .split(" ")
          .filter((w) => w.length > 3 && !GENERIC_ORDER_WORDS.has(w))
          .some((w) => rw.has(w)),
      );
    })
  );
}

export function orderDef(labelOrId: string): OrderDef | undefined {
  const k = n(labelOrId);
  if (!k) return undefined;
  return ORDER_CATALOG.find((o) => o.id === labelOrId || n(o.label) === k || (o.aka ?? []).some((a) => n(a) === k));
}
