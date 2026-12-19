// Syndrome DDx catalog: your Presenting Complaints & Differentials atlas (built in), your own edits/imports, a
// parser for pasted DDx lists (atlas markdown, simple headings + bullets, CSV, JSON) and a topic → DDx matcher that
// copes with UK/US spelling and abbreviations (DKA, PE, SAH…).

import type { OrganSystem } from "../types";
import type { CausalLink, DdxEntry, DdxGroup, SyndromeDdxSchema } from "./types";
import { withoutKey } from "../util/withoutKey";

// ---------------------------------------------------------------------------------------------
// Normalisation

const ABBREVIATIONS: Record<string, string[]> = {
  dka: ["diabetic ketoacidosis"],
  hhs: ["hyperosmolar hyperglycaemic state", "hyperosmolar hyperglycemic state"],
  mi: ["myocardial infarction"],
  stemi: ["st elevation myocardial infarction"],
  nstemi: ["non st elevation myocardial infarction"],
  acs: ["acute coronary syndrome"],
  pe: ["pulmonary embolism"],
  dvt: ["deep vein thrombosis"],
  vte: ["venous thromboembolism"],
  aaa: ["abdominal aortic aneurysm"],
  sah: ["subarachnoid haemorrhage", "subarachnoid hemorrhage"],
  ich: ["intracerebral haemorrhage"],
  tia: ["transient ischaemic attack"],
  ttp: ["thrombotic thrombocytopenic purpura"],
  hus: ["haemolytic uraemic syndrome", "hemolytic uremic syndrome"],
  dic: ["disseminated intravascular coagulation"],
  itp: ["immune thrombocytopenia"],
  hit: ["heparin induced thrombocytopenia"],
  gbs: ["guillain barre syndrome"],
  ms: ["multiple sclerosis"],
  mg: ["myasthenia gravis"],
  mnd: ["motor neurone disease", "amyotrophic lateral sclerosis"],
  als: ["amyotrophic lateral sclerosis", "motor neurone disease"],
  sle: ["systemic lupus erythematosus", "lupus"],
  ra: ["rheumatoid arthritis"],
  ckd: ["chronic kidney disease"],
  aki: ["acute kidney injury"],
  atn: ["acute tubular necrosis"],
  uti: ["urinary tract infection"],
  ibd: ["inflammatory bowel disease"],
  ibs: ["irritable bowel syndrome"],
  pid: ["pelvic inflammatory disease"],
  hcm: ["hypertrophic cardiomyopathy"],
  copd: ["chronic obstructive pulmonary disease"],
  ild: ["interstitial lung disease"],
  ipf: ["idiopathic pulmonary fibrosis"],
  ards: ["acute respiratory distress syndrome"],
  tb: ["tuberculosis"],
  sbp: ["spontaneous bacterial peritonitis"],
  hrs: ["hepatorenal syndrome"],
  gca: ["giant cell arteritis", "temporal arteritis"],
  pmr: ["polymyalgia rheumatica"],
  siadh: ["syndrome of inappropriate antidiuretic hormone"],
  nms: ["neuroleptic malignant syndrome"],
  icp: ["intracranial pressure"],
  cvst: ["cerebral venous sinus thrombosis"],
  rvt: ["renal vein thrombosis"],
  ie: ["infective endocarditis"],
  gord: ["gastro oesophageal reflux disease", "gerd"],
  gerd: ["gastroesophageal reflux disease", "gord"],
  pud: ["peptic ulcer disease"],
  aps: ["antiphospholipid syndrome"],
  af: ["atrial fibrillation"],
  svt: ["supraventricular tachycardia"],
  vt: ["ventricular tachycardia"],
  wpw: ["wolff parkinson white"],
  all: ["acute lymphoblastic leukaemia"],
  aml: ["acute myeloid leukaemia"],
  cll: ["chronic lymphocytic leukaemia"],
  cml: ["chronic myeloid leukaemia"],
  apl: ["acute promyelocytic leukaemia"],
  tls: ["tumour lysis syndrome", "tumor lysis syndrome"],
  pbc: ["primary biliary cholangitis"],
  psc: ["primary sclerosing cholangitis"],
  aip: ["acute intermittent porphyria"],
  scc: ["squamous cell carcinoma"],
  bcc: ["basal cell carcinoma"],
  rcc: ["renal cell carcinoma"],
  hcc: ["hepatocellular carcinoma"],
  sclc: ["small cell lung cancer"],
  nash: ["masld", "fatty liver"],
  masld: ["fatty liver"],
  pcos: ["polycystic ovary syndrome"],
  cah: ["congenital adrenal hyperplasia"],
  men: ["multiple endocrine neoplasia"],
  bppv: ["benign paroxysmal positional vertigo"],
  nph: ["normal pressure hydrocephalus"],
  pres: ["posterior reversible encephalopathy syndrome"],
  rcvs: ["reversible cerebral vasoconstriction syndrome"],
  hlh: ["haemophagocytic lymphohistiocytosis"],
  sjs: ["stevens johnson syndrome"],
  ten: ["toxic epidermal necrolysis"],
  dress: ["drug reaction with eosinophilia"],
  ttn: ["transient tachypnoea of the newborn"],
  nec: ["necrotising enterocolitis"],
  sufe: ["slipped upper femoral epiphysis", "slipped capital femoral epiphysis"],
  scfe: ["slipped capital femoral epiphysis"],
  ddh: ["developmental dysplasia of the hip"],
  hie: ["hypoxic ischaemic encephalopathy"],
  ptsd: ["post traumatic stress disorder"],
  ocd: ["obsessive compulsive disorder"],
  gad: ["generalised anxiety disorder"],
};

/** Lower-case, no accents, UK/US spellings folded together, punctuation as spaces. */
export function normTerm(s: string): string {
  return ` ${s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[⚑✚]/g, " ")
    .replace(/['’]s\b/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/ae/g, "e")
    .replace(/oe/g, "e")
    .replace(/our\b/g, "or")
    .replace(/isation/g, "ization")
    .replace(/ise\b/g, "ize")
    .replace(/yse\b/g, "yze")
    .replace(/\bcentre\b/g, "center")
    .replace(/\bfibre\b/g, "fiber")
    .replace(/\s+/g, " ")
    .trim()} `;
}

export function slug(s: string): string {
  return normTerm(s).trim().replace(/\s+/g, "-").slice(0, 60);
}

// ---------------------------------------------------------------------------------------------
// Parsing

const SECTION_SYSTEM: [RegExp, OrganSystem][] = [
  [/cardio/i, "Cardiovascular"],
  [/respir/i, "Respiratory"],
  [/gastro|hepat/i, "Gastrointestinal"],
  [/renal|urolog/i, "Renal"],
  [/fluid|electrolyte|acid/i, "Renal"],
  [/endocrin|metabol/i, "Endocrine"],
  [/haemat|hemat|oncol/i, "Hematology/Oncology"],
  [/neuro/i, "Neurology"],
  [/eye|ent\b/i, "Neurology"],
  [/musculo|rheumat/i, "Musculoskeletal"],
  [/dermat/i, "Dermatology"],
  [/infect|immun/i, "Microbiology"],
  [/women|obstet|gynae|gyne/i, "Reproductive"],
  [/paediat|pediat|neonat/i, "Multisystem"],
  [/mental|psych/i, "Psychiatry"],
];

function systemFor(section?: string): OrganSystem {
  for (const [re, sys] of SECTION_SYSTEM) if (section && re.test(section)) return sys;
  return "Multisystem";
}

/** Splits "A · B (x · y) · C" on the separators that aren't inside brackets. */
export function splitItems(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === "·" || ch === ";" || ch === "•")) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function cleanDiagnosis(s: string): string {
  return s
    .replace(/\*\*/g, "")
    .replace(/[⚑✚]/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+\)/g, ")")
    .replace(/\(\s+/g, "(")
    .replace(/\s+,/g, ",")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,–-]+|[\s,]+$/g, "")
    .trim();
}

export function parseEntry(raw: string, groupFlag = false): DdxEntry | null {
  const diagnosis = cleanDiagnosis(raw);
  if (!diagnosis || /^see\s/i.test(diagnosis)) return null;
  const abbrs = [...diagnosis.matchAll(/\b([A-Z][A-Z0-9]{1,6})\b/g)].map((m) => m[1].toLowerCase());
  const tags = [...new Set(abbrs.filter((a) => ABBREVIATIONS[a]?.length))];
  return { diagnosis, ...(groupFlag || /⚑/.test(raw) ? { mustNotMiss: true } : {}), ...(tags.length ? { tags } : {}) };
}

const MIMIC_GROUP = /mimic|metabolic|systemic|endocrine|toxic|drugs?\b|medical|not (?:truly|epilepsy|syncope|haematuria|hematuria|dementia)|spurious|pseudo/i;

export function bucketsFor(groups: DdxGroup[]): SyndromeDdxSchema["buckets"] {
  const seen = new Set<string>();
  const mustNotMiss: DdxEntry[] = [];
  const common: DdxEntry[] = [];
  const metabolicOrSystemicMimics: DdxEntry[] = [];
  for (const g of groups)
    for (const e of g.entries) {
      const k = normTerm(e.diagnosis);
      if (seen.has(k)) continue;
      seen.add(k);
      if (e.mustNotMiss) mustNotMiss.push(e);
      else if (MIMIC_GROUP.test(g.label)) metabolicOrSystemicMimics.push(e);
      else common.push(e);
    }
  return { mustNotMiss, common, metabolicOrSystemicMimics };
}

function aliasesFor(complaint: string): string[] {
  return [
    ...new Set(
      complaint
        .replace(/[⚑✚]/g, "")
        .split(/\s*(?:,|&|\band\b|\/|\(|\))\s*/i)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length > 2 && !/^the\b/.test(s)),
    ),
  ];
}

function finishSchema(p: { presentingProblem: string; section?: string; groups: DdxGroup[]; origin: "seed" | "user"; system?: OrganSystem }): SyndromeDdxSchema {
  const groups = p.groups.filter((g) => g.entries.length);
  const id = `ddx_${slug(p.presentingProblem)}`;
  return {
    id,
    presentingProblem: p.presentingProblem,
    ...(p.section ? { section: p.section } : {}),
    aliases: aliasesFor(p.presentingProblem),
    system: p.system ?? systemFor(p.section),
    groups,
    buckets: bucketsFor(groups),
    causalLinks: CURATED_LINKS.filter((l) => l.schemaIds.includes(id)).map((l) => withoutKey(l, "schemaIds")),
    keyPivotQuestions: [],
    origin: p.origin,
    updatedAt: Date.now(),
  };
}

/**
 * Atlas markdown: "## Section" → "### Complaint" → "- **Group:** item · ⚑ item · item ✚".
 * Also takes simple lists: any heading (or a line ending in ":") starts a complaint, "- item" bullets are entries,
 * "⚑", "!" or "(must not miss)" mark must-not-miss items.
 */
export function parseDdxMarkdown(md: string, origin: "seed" | "user" = "user"): SyndromeDdxSchema[] {
  const out: SyndromeDdxSchema[] = [];
  let section: string | undefined;
  let cur: { presentingProblem: string; section?: string; groups: DdxGroup[] } | null = null;
  // Atlas layout (### complaints under ## sections): "#"/"##" are the title and chapters, not complaints.
  const atlas = /^###\s/m.test(md);
  const flush = () => {
    if (cur && cur.groups.some((g) => g.entries.length)) out.push(finishSchema({ ...cur, origin }));
    cur = null;
  };
  const group = (label: string): DdxGroup | null => {
    if (!cur) return null;
    let g = cur.groups.find((x) => x.label === label);
    if (!g) {
      g = { label, entries: [] };
      cur.groups.push(g);
    }
    return g;
  };
  const addEntries = (g: DdxGroup | null, text: string, flag: boolean) => {
    if (!g) return;
    for (const it of splitItems(text)) {
      const isFlag = flag || /^!\s*/.test(it) || /\(must[- ]not[- ]miss\)/i.test(it);
      const e = parseEntry(it.replace(/^!\s*/, "").replace(/\(must[- ]not[- ]miss\)/i, ""), isFlag);
      if (e && !g.entries.some((x) => x.diagnosis === e.diagnosis)) g.entries.push(e);
    }
  };
  for (const rawLine of md.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const title = h[2].replace(/[✚*]/g, "").trim();
      if (/^contents$/i.test(title)) {
        flush();
        section = undefined;
        continue;
      }
      if (atlas && level <= 2) {
        flush();
        section = level === 1 ? undefined : title;
        continue;
      }
      flush();
      cur = { presentingProblem: title, section, groups: [] };
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      const body = bullet[1];
      const grp = /^\*\*(.+?):\*\*\s*(.*)$/.exec(body) ?? /^\*\*(.+?)\*\*:\s*(.*)$/.exec(body);
      if (grp) {
        const label = grp[1].replace(/[✚]/g, "").replace(/\(see [^)]*\)/i, "").trim();
        const flag = /⚑/.test(label);
        if (/^see\s/i.test(grp[2].trim())) continue;
        addEntries(group(label.replace(/⚑/g, "").trim()), grp[2], flag);
        continue;
      }
      const single = /^\*\*(.+?)\*\*\s*(.*)$/.exec(body);
      if (single) {
        addEntries(group("Causes"), `${single[1]} ${single[2]}`.replace(/✚/g, ""), /⚑/.test(single[1]));
        continue;
      }
      // "Group: a, b, c" in plain text
      const plainGroup = /^([^:]{2,60}):\s+(.+)$/.exec(body);
      if (plainGroup && /[·,;]/.test(plainGroup[2])) {
        addEntries(group(plainGroup[1].trim()), plainGroup[2].replace(/,\s*/g, " · "), /⚑|!/.test(plainGroup[1]));
        continue;
      }
      addEntries(group("Causes"), body, false);
      continue;
    }
    // "Chest pain:" line in a plain list
    const colon = /^([^:•·]{3,80}):\s*$/.exec(line.trim());
    if (colon) {
      flush();
      cur = { presentingProblem: colon[1].trim(), section, groups: [] };
    }
  }
  flush();
  // de-duplicate ids (same complaint name twice)
  const seen = new Map<string, number>();
  for (const s of out) {
    const n = seen.get(s.id) ?? 0;
    seen.set(s.id, n + 1);
    if (n) s.id = `${s.id}-${n + 1}`;
  }
  return out;
}

/** CSV with columns complaint, diagnosis[, group][, must_not_miss]. */
export function parseDdxCsv(csv: string): SyndromeDdxSchema[] {
  const rows = csv
    .split(/\r?\n/)
    .map((l) => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, "").trim()))
    .filter((r) => r.length >= 2 && r[0] && r[1]);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.toLowerCase());
  const hasHeader = header.includes("complaint") || header.includes("diagnosis");
  const col = (name: RegExp, fallback: number) => {
    const i = header.findIndex((h) => name.test(h));
    return hasHeader && i >= 0 ? i : fallback;
  };
  const ci = col(/complaint|problem|presentation|syndrome/, 0);
  const di = col(/diagnos|cause|ddx/, 1);
  const gi = col(/group|category|bucket/, -1);
  const fi = col(/must|flag|red/, -1);
  const by = new Map<string, Map<string, DdxEntry[]>>();
  for (const r of hasHeader ? rows.slice(1) : rows) {
    const c = r[ci];
    const g = gi >= 0 ? r[gi] || "Causes" : "Causes";
    const flag = fi >= 0 ? /^(1|y|yes|true|⚑|x)$/i.test(r[fi] ?? "") : /⚑|!/.test(r[di]);
    const e = parseEntry(r[di].replace(/^!/, ""), flag);
    if (!e) continue;
    const m = by.get(c) ?? new Map<string, DdxEntry[]>();
    m.set(g, [...(m.get(g) ?? []), e]);
    by.set(c, m);
  }
  return [...by.entries()].map(([c, m]) => finishSchema({ presentingProblem: c, groups: [...m.entries()].map(([label, entries]) => ({ label, entries })), origin: "user" }));
}

/** JSON: an array of schemas (or { presentingProblem, groups | buckets | ddx }). */
export function parseDdxJson(text: string): SyndromeDdxSchema[] {
  const raw = JSON.parse(text) as unknown;
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { schemas?: unknown[] })?.schemas) ? (raw as { schemas: unknown[] }).schemas : [raw];
  const out: SyndromeDdxSchema[] = [];
  for (const it of list as Record<string, unknown>[]) {
    const name = String(it.presentingProblem ?? it.complaint ?? it.name ?? "").trim();
    if (!name) continue;
    let groups: DdxGroup[] = [];
    if (Array.isArray(it.groups)) {
      groups = (it.groups as { label?: string; entries?: unknown[] }[]).map((g) => ({
        label: String(g.label ?? "Causes"),
        entries: (g.entries ?? []).map((e) => (typeof e === "string" ? parseEntry(e) : parseEntry(String((e as DdxEntry).diagnosis ?? ""), !!(e as DdxEntry).mustNotMiss))).filter((e): e is DdxEntry => !!e),
      }));
    } else if (it.buckets && typeof it.buckets === "object") {
      const b = it.buckets as Record<string, unknown[]>;
      const mk = (label: string, arr: unknown[] | undefined, flag = false) => ({
        label,
        entries: (arr ?? []).map((e) => (typeof e === "string" ? parseEntry(e, flag) : parseEntry(String((e as DdxEntry).diagnosis ?? ""), flag || !!(e as DdxEntry).mustNotMiss))).filter((e): e is DdxEntry => !!e),
      });
      groups = [mk("Must not miss", b.mustNotMiss, true), mk("Common", b.common), mk("Metabolic / systemic mimics", b.metabolicOrSystemicMimics)];
    } else if (Array.isArray(it.ddx)) {
      groups = [{ label: "Causes", entries: (it.ddx as unknown[]).map((e) => parseEntry(String(e))).filter((e): e is DdxEntry => !!e) }];
    }
    const s = finishSchema({ presentingProblem: name, groups, origin: "user", ...(typeof it.system === "string" ? { system: it.system as OrganSystem } : {}) });
    if (Array.isArray(it.causalLinks)) s.causalLinks = it.causalLinks as CausalLink[];
    if (Array.isArray(it.keyPivotQuestions)) s.keyPivotQuestions = (it.keyPivotQuestions as unknown[]).map(String);
    if (Array.isArray(it.aliases)) s.aliases = [...new Set([...s.aliases, ...(it.aliases as unknown[]).map((a) => String(a).toLowerCase())])];
    out.push(s);
  }
  return out;
}

/** Any of the supported formats, auto-detected. */
export function parseCustomDdxList(text: string): SyndromeDdxSchema[] {
  const t = text.trim();
  if (!t) return [];
  if (/^[[{]/.test(t)) {
    try {
      return parseDdxJson(t);
    } catch {
      /* not JSON after all */
    }
  }
  const lines = t.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > 1 && lines.slice(0, 5).every((l) => (l.match(/,/g) ?? []).length >= 1) && !/^[-*#]/.test(lines[0])) {
    const csv = parseDdxCsv(t);
    if (csv.length) return csv;
  }
  return parseDdxMarkdown(t, "user");
}

// ---------------------------------------------------------------------------------------------
// Curated causal dominoes (seed) — Step 1 mechanism → ward complication links

type SeedLink = CausalLink & { schemaIds: string[] };

export const CURATED_LINKS: SeedLink[] = [
  {
    id: "link_dka_hypertg_pancreatitis",
    fromTopic: "Diabetic ketoacidosis (DKA)",
    mechanismHop: "Absolute insulin deficiency → ↓ capillary lipoprotein lipase + unopposed hormone-sensitive lipase → chylomicron/VLDL surge (TG often > 1,000 mg/dL)",
    toCondition: "Hypertriglyceridaemic acute pancreatitis",
    bidirectionalNote: "Pancreatitis (islet injury + stress hormones) can itself precipitate DKA.",
    labOrExamTrap: "Lipaemic serum causes pseudohyponatraemia; DKA abdominal pain (and a mildly raised amylase/lipase) masks pancreatitis.",
    wardActionTrigger: "Epigastric pain that is severe or persists after the anion gap closes → check triglycerides, lipase (> 3× ULN) ± CT.",
    schemaIds: ["ddx_acute-abdominal-pain", "ddx_hyperglycemia-diabetic-emergencies", "ddx_low-sodium", "ddx_acid-base-blood-gases", "ddx_nausea-vomiting"],
  },
  {
    id: "link_nephrotic_rvt",
    fromTopic: "Nephrotic syndrome (esp. membranous)",
    mechanismHop: "Urinary loss of antithrombin III + ↑ hepatic fibrinogen/factor synthesis → hypercoagulable state",
    toCondition: "Renal vein thrombosis / PE",
    labOrExamTrap: "Sudden flank pain, haematuria and a rise in creatinine get blamed on the nephrotic syndrome itself; heparin may under-work with low antithrombin.",
    wardActionTrigger: "New flank pain, haematuria, LDH rise or worsening renal function in nephrotic syndrome → renal vein Doppler/CT venography.",
    schemaIds: ["ddx_hematuria-proteinuria", "ddx_loin-pain-renal-colic", "ddx_acute-kidney-injury", "ddx_leg-swelling-edema"],
  },
  {
    id: "link_ie_splenic_gn",
    fromTopic: "Infective endocarditis",
    mechanismHop: "Vegetation fragments → septic emboli; circulating immune complexes → complement-mediated glomerular injury",
    toCondition: "Splenic infarct/abscess, embolic stroke and immune-complex glomerulonephritis",
    labOrExamTrap: "LUQ pain and persistent fever on 'appropriate' antibiotics look like treatment failure; low C3 + red cell casts look like a new primary GN.",
    wardActionTrigger: "Persistent fever or LUQ pain on antibiotics → CT abdomen for splenic abscess; new haematuria/AKI → urinalysis for casts + complement.",
    schemaIds: ["ddx_fever-rigors", "ddx_murmurs-valve-disease", "ddx_stroke-tia", "ddx_hematuria-proteinuria", "ddx_fever-of-unknown-origin-night-sweats"],
  },
  {
    id: "link_cirrhosis_sbp_hrs",
    fromTopic: "Cirrhosis with ascites",
    mechanismHop: "Bacterial translocation into ascites → SBP → splanchnic vasodilatation + ↓ effective arterial volume → renal vasoconstriction",
    toCondition: "Spontaneous bacterial peritonitis → hepatorenal syndrome",
    labOrExamTrap: "SBP is often painless and afebrile — new confusion or AKI may be the only sign; creatinine underestimates GFR in sarcopenic cirrhotics.",
    wardActionTrigger: "Any decompensation (encephalopathy, AKI, fever) → diagnostic paracentesis (PMN ≥ 250); SBP → antibiotics + IV albumin to prevent HRS.",
    schemaIds: ["ddx_ascites-abdominal-distension", "ddx_acute-kidney-injury", "ddx_confusion-reduced-consciousness", "ddx_jaundice-abnormal-lfts"],
  },
  {
    id: "link_tls_aki",
    fromTopic: "Tumour lysis syndrome",
    mechanismHop: "Massive cell lysis → hyperuricaemia, hyperphosphataemia (→ secondary hypocalcaemia), hyperkalaemia; uric acid/CaPhos crystals in tubules",
    toCondition: "Acute kidney injury, arrhythmia and seizures",
    labOrExamTrap: "Hypocalcaemic tetany/seizure in a chemo patient gets treated with calcium — which precipitates more calcium phosphate in kidneys.",
    wardActionTrigger: "High-burden tumour starting therapy → aggressive IV fluids, allopurinol/rasburicase, 6-hourly K/PO4/Ca/urate/creatinine.",
    schemaIds: ["ddx_acute-kidney-injury", "ddx_potassium-disorders", "ddx_magnesium-phosphate", "ddx_calcium-generalised-bone-pain"],
  },
  {
    id: "link_refeeding",
    fromTopic: "Starvation / anorexia nervosa / alcohol use disorder",
    mechanismHop: "Refeeding → insulin surge → cellular uptake of phosphate, potassium, magnesium + thiamine consumption",
    toCondition: "Refeeding syndrome (hypophosphataemia, heart failure, arrhythmia, Wernicke)",
    labOrExamTrap: "Day 2–4 weakness, breathlessness or oedema after nutrition starts is blamed on the underlying illness.",
    wardActionTrigger: "High-risk patient starting feeds → thiamine first, slow calories, daily PO4/K/Mg for the first week.",
    schemaIds: ["ddx_magnesium-phosphate", "ddx_eating-sleep-problems", "ddx_alcohol-substance-misuse", "ddx_potassium-disorders"],
  },
  {
    id: "link_hypothyroid_hyponatraemia_ck",
    fromTopic: "Hypothyroidism",
    mechanismHop: "↓ cardiac output + ↓ GFR → ADH-mediated free-water retention; myopathy → CK leak",
    toCondition: "Hyponatraemia, raised CK and pericardial effusion",
    labOrExamTrap: "Raised CK with myalgia is labelled statin myopathy; hyponatraemia is labelled SIADH without checking TSH.",
    wardActionTrigger: "Hyponatraemia work-up or raised CK → check TSH (and cortisol) before calling it SIADH or statin myopathy.",
    schemaIds: ["ddx_low-sodium", "ddx_raised-ck", "ddx_muscle-pain-weakness"],
  },
];

// ---------------------------------------------------------------------------------------------
// Matching

export interface DdxMatch {
  schema: SyndromeDdxSchema;
  /** the entry on that DDx that matched the topic (absent when the topic is the presenting problem itself) */
  entry?: DdxEntry;
  group?: string;
  /** "entry": topic is a cause on this list; "complaint": topic is this presenting problem */
  kind: "entry" | "complaint";
  score: number;
}

interface CompiledKey {
  norm: string;
  abbr?: string;
  abbrExactRe?: RegExp;
  abbrInsensitiveRe?: RegExp;
}

interface CompiledSchema {
  complaints: string[];
  entries: { entry: DdxEntry; group: string; keys: CompiledKey[] }[];
}

const NORM_ABBREVIATIONS: { abbr: string; fullNorms: string[] }[] = Object.entries(ABBREVIATIONS)
  .filter(([, fulls]) => fulls.length > 0)
  .map(([abbr, fulls]) => ({ abbr, fullNorms: fulls.map(normTerm) }));

const ABBR_REGEX_CACHE = new Map<string, { exact: RegExp; insensitive: RegExp }>();
function abbrRegexes(abbr: string): { exact: RegExp; insensitive: RegExp } {
  let r = ABBR_REGEX_CACHE.get(abbr);
  if (!r) {
    const escaped = abbr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    r = { exact: new RegExp(`\\b${escaped.toUpperCase()}\\b`), insensitive: new RegExp(`\\b${escaped}\\b`, "i") };
    ABBR_REGEX_CACHE.set(abbr, r);
  }
  return r;
}

function keysFor(diagnosis: string, tags?: string[]): CompiledKey[] {
  const diagNorm = normTerm(diagnosis);
  const core = diagnosis.replace(/\([^)]*\)/g, " ").split(/\s+\/\s+|\s+or\s+/i);
  const seen = new Set<string>();
  const out: CompiledKey[] = [];
  const addPhrase = (norm: string) => {
    const trimmed = norm.trim();
    if (trimmed.length < 4 || seen.has(norm)) return;
    seen.add(norm);
    out.push({ norm });
  };
  const addAbbr = (abbr: string) => {
    const norm = ` ${abbr} `;
    if (seen.has(norm)) return;
    seen.add(norm);
    const { exact, insensitive } = abbrRegexes(abbr);
    out.push({ norm, abbr, abbrExactRe: exact, abbrInsensitiveRe: insensitive });
  };

  for (const c of core) addPhrase(normTerm(c));
  for (const t of tags ?? []) {
    addAbbr(t);
    for (const full of ABBREVIATIONS[t] ?? []) addPhrase(normTerm(full));
  }
  // abbreviations written in the topic as words (e.g. "DKA") map to the full name
  for (const { abbr, fullNorms } of NORM_ABBREVIATIONS) {
    if (fullNorms.some((fn) => diagNorm.includes(fn))) addAbbr(abbr);
  }
  return out;
}

const compiledSchemaCache = new WeakMap<SyndromeDdxSchema, CompiledSchema>();
function compileSchema(s: SyndromeDdxSchema): CompiledSchema {
  let c = compiledSchemaCache.get(s);
  if (!c) {
    const complaints = [s.presentingProblem, ...s.aliases].map(normTerm).filter((k) => k.trim().length >= 5);
    const entries: CompiledSchema["entries"] = [];
    for (const g of s.groups) {
      for (const e of g.entries) {
        entries.push({ entry: e, group: g.label, keys: keysFor(e.diagnosis, e.tags) });
      }
    }
    c = { complaints, entries };
    compiledSchemaCache.set(s, c);
  }
  return c;
}

export function expandTopic(topic: string): string {
  const n = normTerm(topic);
  let extra = "";
  for (const m of topic.matchAll(/\b([A-Z][A-Z0-9]{1,6})\b/g)) {
    const a = m[1].toLowerCase();
    for (const full of ABBREVIATIONS[a] ?? []) extra += normTerm(full);
  }
  return `${n}${extra}`;
}

/** Where a topic (fact title, diagnosis, question answer) appears across the catalog. */
export function matchTopicToDdx(topic: string, catalog: SyndromeDdxSchema[], limit = 12): DdxMatch[] {
  const t = expandTopic(topic);
  // Allow case-insensitive abbreviation lookup when the user types a short standalone query (e.g. "dka", "pe"),
  // but require uppercase in longer prose/vignettes so common English words ("all", "men", "ten", "mg", "hit") don't false-match.
  const shortQuery = topic.trim().length <= 8;
  const out: DdxMatch[] = [];
  for (const s of catalog) {
    if (s.hidden) continue;
    const compiled = compileSchema(s);
    let best: DdxMatch | null = null;
    for (const k of compiled.complaints) {
      if (t.includes(k)) {
        const score = 10 + k.length / 4;
        if (!best || score > best.score) best = { schema: s, kind: "complaint", score };
      }
    }
    for (const { entry: e, group, keys } of compiled.entries) {
      for (const k of keys) {
        if (k.abbr) {
          const hit = shortQuery ? k.abbrInsensitiveRe!.test(topic) : k.abbrExactRe!.test(topic);
          if (!hit) continue;
        } else if (!t.includes(k.norm)) {
          continue;
        }
        const score = k.norm.length / 3 + (e.mustNotMiss ? 1 : 0);
        if (!best || score > best.score) best = { schema: s, entry: e, group, kind: "entry", score };
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Built-in atlas + your edits/imports (yours win for the same id; a hidden copy removes the built-in one). */
export function mergeCatalog(seed: SyndromeDdxSchema[], user: SyndromeDdxSchema[]): SyndromeDdxSchema[] {
  const byId = new Map(seed.map((s) => [s.id, s]));
  for (const u of user) byId.set(u.id, u);
  return [...byId.values()].filter((s) => !s.hidden);
}

/** The compact JSON the build script writes (src/lib/data/ddxAtlas.json). */
export interface CompactSchema {
  id: string;
  p: string;
  sec?: string;
  sys: OrganSystem;
  a: string[];
  g: [string, string[]][];
  l?: CausalLink[];
}

export function expandCompact(c: CompactSchema): SyndromeDdxSchema {
  const groups: DdxGroup[] = c.g.map(([label, items]) => ({
    label,
    entries: items.map((it) => {
      const flag = it.startsWith("!");
      const e = parseEntry(flag ? it.slice(1) : it, flag);
      return e ?? { diagnosis: it };
    }),
  }));
  return {
    id: c.id,
    presentingProblem: c.p,
    ...(c.sec ? { section: c.sec } : {}),
    aliases: c.a,
    system: c.sys,
    groups,
    buckets: bucketsFor(groups),
    causalLinks: c.l ?? [],
    keyPivotQuestions: [],
    origin: "seed",
    updatedAt: 0,
  };
}

/** Curated dominoes that start or end at this topic. */
export function curatedLinksFor(topic: string): CausalLink[] {
  const t = expandTopic(topic);
  const tn = normTerm(topic);
  const hit = (name: string) =>
    name
      .replace(/\([^)]*\)/g, " ")
      .split(/\s*[\/→,]\s*|\s+or\s+/)
      .map((x) => normTerm(x))
      .some((k) => (k.trim().length >= 4 && t.includes(k)) || (tn.trim().includes(" ") && k.includes(tn))) || [...name.matchAll(/\(([A-Z]{2,6})\)/g)].some((m) => new RegExp(`\\b${m[1]}\\b`).test(topic) || t.includes(normTerm(m[1])));
  return CURATED_LINKS.filter((l) => hit(l.fromTopic) || hit(l.toCondition)).map((l) => withoutKey(l, "schemaIds"));
}

/** Editable text form of one complaint (the same layout the parser reads). */
export function schemaToMarkdown(s: SyndromeDdxSchema): string {
  return [
    `### ${s.presentingProblem}`,
    ...s.groups.map((g) => `- **${g.label}:** ${g.entries.map((e) => `${e.mustNotMiss ? "⚑ " : ""}${e.diagnosis}`).join(" · ")}`),
    ...(s.keyPivotQuestions.length ? ["", "Pivot questions:", ...s.keyPivotQuestions.map((k) => `? ${k}`)] : []),
  ].join("\n");
}

/** Reads the editor text back into the same complaint (keeps its id, system and causal links). */
export function markdownToSchema(md: string, base: SyndromeDdxSchema): SyndromeDdxSchema | null {
  const pivots = md
    .split(/\r?\n/)
    .filter((l) => /^\?\s+/.test(l.trim()))
    .map((l) => l.trim().replace(/^\?\s+/, ""));
  const body = md
    .split(/\r?\n/)
    .filter((l) => !/^\?\s+/.test(l.trim()) && !/^pivot questions:?$/i.test(l.trim()))
    .join("\n");
  const parsed = parseDdxMarkdown(/^###\s/m.test(body) ? body : `### ${base.presentingProblem}\n${body}`, "user")[0];
  if (!parsed) return null;
  return {
    ...base,
    presentingProblem: parsed.presentingProblem,
    aliases: [...new Set([...base.aliases, ...parsed.aliases])],
    groups: parsed.groups,
    buckets: parsed.buckets,
    keyPivotQuestions: pivots,
    origin: "user",
    updatedAt: Date.now(),
  };
}
