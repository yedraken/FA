// Runtime validation/coercion of model output. Models drift from the requested shape; these
// normalisers accept reasonable variants and throw a clear error when something essential is missing.

import { LETTERS, uid } from "../util/id";
import {
  DISCIPLINES,
  ORGAN_SYSTEMS,
  STEP2_SYSTEMS,
  YIELD_TAGS,
  type Choice,
  type Discipline,
  type Exam,
  type PhysicianTask,
  type Stimulus,
  type EhrTab,
  type ExtractedFact,
  type FactKind,
  type ItemFormat,
  type ItemStyle,
  type OrganSystem,
  type YieldTag,
} from "../types";
import type { DraftItem } from "./quality";
import { normalizeArrowCells } from "./quality";
import { normalizeGraphSpec } from "../media/graphEngine";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown, fallback = ""): string => (typeof x === "string" ? x : x == null ? fallback : String(x));
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

export class SchemaError extends Error {}

export function coerceYieldTag(x: unknown): YieldTag {
  const s = str(x).toLowerCase();
  const hit = YIELD_TAGS.find((t) => t.toLowerCase() === s);
  if (hit) return hit;
  if (/embryo/.test(s)) return "Embryology";
  if (/bioch|genet|metab|nutri|vitamin/.test(s)) return "Biochem/Genetics";
  if (/micro|bact|vir|fung|parasit/.test(s)) return "Micro";
  if (/pharm|drug/.test(s)) return "Pharm";
  if (/physio/.test(s)) return "Physiology";
  if (/anat|histo/.test(s)) return "Anatomy";
  if (/immun/.test(s)) return "Immunology";
  if (/behav|ethic|psych|biostat|epidem/.test(s)) return "Behavioral/Ethics";
  return "Pathophys";
}

function coerceStep1System(s: string): OrganSystem {
  const hit = ORGAN_SYSTEMS.find((t) => t.toLowerCase() === s);
  if (hit) return hit;
  const rules: [RegExp, OrganSystem][] = [
    [/cardi|heart|vascul/, "Cardiovascular"],
    [/renal|kidney|nephr|urin/, "Renal"],
    [/resp|pulm|lung/, "Respiratory"],
    [/gastro|\bgi\b|hepat|liver|pancrea|bowel/, "Gastrointestinal"],
    [/endo|thyro|adrenal|diabet|pituit/, "Endocrine"],
    [/repro|obstet|gyn|breast|testi|ovar|pregnan/, "Reproductive"],
    [/musc|skelet|bone|joint|rheum|connective/, "Musculoskeletal"],
    [/neuro|brain|nerv|ophth|ear/, "Neurology"],
    [/psych|behav/, "Psychiatry"],
    [/hem|onc|blood|lymph/, "Hematology/Oncology"],
    [/derm|skin/, "Dermatology"],
    [/immun/, "Immunology"],
    [/micro|infect/, "Microbiology"],
    [/bioch|genet/, "Biochemistry"],
    [/pharm/, "Pharmacology"],
    [/ethic|stat|epidem|public|safety/, "Public Health/Ethics"],
  ];
  for (const [re, sys] of rules) if (re.test(s)) return sys;
  return "Multisystem";
}

function coerceStep2System(s: string): OrganSystem {
  const hit = STEP2_SYSTEMS.find((t) => t.toLowerCase() === s);
  if (hit) return hit;
  const rules: [RegExp, OrganSystem][] = [
    [/pregnan|obstet|puerper|childbirth|prenatal|labor/, "Pregnancy/Childbirth/Puerperium"],
    [/cardi|heart|vascul/, "Cardiovascular"],
    [/gastro|\bgi\b|hepat|liver|pancrea|bowel|biliar/, "Gastrointestinal"],
    [/resp|pulm|lung/, "Respiratory"],
    [/musc|skelet|bone|joint|rheum|derm|skin|connective/, "Musculoskeletal/Skin"],
    [/psych|behav|substance/, "Behavioral Health"],
    [/neuro|brain|nerv|ophth|eye|\bear\b|ent\b|special sense/, "Nervous System/Special Senses"],
    [/hem|blood|lymph|onc/, "Blood/Lymphoreticular"],
    [/endo|thyro|adrenal|diabet|pituit/, "Endocrine"],
    [/female|gyn|breast|ovar|uter|cervi/, "Female Reproductive/Breast"],
    [/renal|kidney|nephr|urin|male|prostat|testi/, "Renal/Urinary/Male Reproductive"],
    [/immun|allerg/, "Immune"],
  ];
  for (const [re, sys] of rules) if (re.test(s)) return sys;
  return "Multisystem";
}

export function coerceSystem(x: unknown, exam: Exam = "step1"): OrganSystem {
  const s = str(x).toLowerCase().trim();
  return exam === "step2ck" ? coerceStep2System(s) : coerceStep1System(s);
}

export function coerceDiscipline(x: unknown): Discipline | undefined {
  const s = str(x).toLowerCase();
  if (!s) return undefined;
  const hit = DISCIPLINES.find((d) => d.toLowerCase() === s);
  if (hit) return hit;
  if (/ob|gyn|obstet/.test(s)) return "Obstetrics & Gynecology";
  if (/ped|child|neonat/.test(s)) return "Pediatrics";
  if (/surg/.test(s)) return "Surgery";
  if (/psych/.test(s)) return "Psychiatry";
  if (/med|internal|im\b/.test(s)) return "Medicine";
  return undefined;
}

export interface ExtractionResult {
  sourceTitle: string;
  system: OrganSystem;
  facts: ExtractedFact[];
}

export function normalizeExtraction(raw: unknown, exam: Exam = "step1"): ExtractionResult {
  if (!isObj(raw)) throw new SchemaError("Extraction response is not an object.");
  const system = coerceSystem(raw.system, exam);
  const toFacts = (list: unknown, kind: FactKind): ExtractedFact[] =>
    arr(list)
      .filter(isObj)
      .map((f) => {
        const pg = Math.floor(Number(f.page));
        return {
          id: uid("fact"),
          kind,
          title: str(f.title).trim().slice(0, 140),
          fact: str(f.fact ?? f.detail ?? f.text).trim(),
          yieldTag: coerceYieldTag(f.yieldTag ?? f.yield_tag ?? f.tag),
          system: f.system ? coerceSystem(f.system, exam) : system,
          selected: true,
          starred: false,
          ...(coerceDiscipline(f.discipline) ? { discipline: coerceDiscipline(f.discipline) } : {}),
          ...(Number.isFinite(pg) && pg > 0 ? { sourceRef: { pdfPage: pg } } : {}),
        };
      })
      .filter((f) => f.title && f.fact);
  const facts =
    exam === "step2ck"
      ? [
          ...toFacts(raw.management ?? raw.management_branches ?? raw.algorithms, "management"),
          ...toFacts(raw.mimics ?? raw.differentials ?? raw.close_mimics, "mimic"),
          ...toFacts(raw.contraindications ?? raw.overrides, "contraindication"),
          ...toFacts(raw.thresholds ?? raw.risk_factors ?? raw.screening, "threshold"),
        ]
      : [...toFacts(raw.big_concepts ?? raw.bigConcepts, "big_concept"), ...toFacts(raw.niche_pearls ?? raw.nichePearls, "niche_pearl")];
  if (!facts.length) throw new SchemaError(exam === "step2ck" ? "No clinical decision points were extracted from this input." : "No testable facts were extracted. Is the input First Aid content?");
  return { sourceTitle: str(raw.sourceTitle ?? raw.source_title, exam === "step2ck" ? "Step 2 CK notes" : "First Aid excerpt").slice(0, 120), system, facts };
}

/** Merge chunked extraction results, dropping near-duplicate titles. */
export function mergeFacts(lists: ExtractedFact[][]): ExtractedFact[] {
  const seen = new Set<string>();
  const out: ExtractedFact[] = [];
  for (const f of lists.flat()) {
    const key = f.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

// ---------- Blueprint ----------

export type DifficultyTier = "foundation" | "clinical" | "niche" | "challenge";

export interface BlueprintSlot {
  slot: number;
  factId: string;
  style: ItemStyle;
  format: ItemFormat;
  granularity: FactKind;
  /** Progressive cognitive depth target: build big ideas first before niche traps */
  difficultyTier?: DifficultyTier;
  exam?: Exam;
  /** Step 2 CK physician task this slot must test */
  task?: PhysicianTask;
  discipline?: Discipline;
  /** Blueprint gap-fill / topic slots carry their own fact (not from the user's notes) */
  syntheticFact?: ExtractedFact;
  /** Flip-the-pivot drills: the one variable that changes */
  pivot?: string;
  /** What the lead-in should target, so two slots on one fact test different angles (assigned by the app) */
  angle?: string;
  /** Soft patient/setting suggestion so a block doesn't start every stem the same way (assigned by the app) */
  patientHint?: string;
}

export interface BlueprintPlan extends BlueprintSlot {
  testedConcept: string;
  hiddenDiagnosis: string;
  clinicalDisguise: string;
  forbiddenBuzzwords: string[];
  leadIn: string;
  correctAnswer: string;
  answerCategory: string;
  distractors: { option: string; trap: string }[];
  arrowHeaders?: string[];
  /** Optional concise medical photo/histology/radiology search term when a real image enhances the item */
  imageQuery?: string;
}

export function slotFact(slot: BlueprintSlot, facts: ExtractedFact[] | Map<string, ExtractedFact>): ExtractedFact | undefined {
  if (slot.syntheticFact) return slot.syntheticFact;
  return facts instanceof Map ? facts.get(slot.factId) : facts.find((f) => f.id === slot.factId);
}

export function normalizeBlueprint(raw: unknown, slots: BlueprintSlot[]): BlueprintPlan[] {
  const list = isObj(raw) ? arr(raw.items ?? raw.blueprint ?? raw.plans) : arr(raw);
  const bySlot = new Map<number, Obj>();
  list.filter(isObj).forEach((p, i) => bySlot.set(Number(p.slot ?? i + 1), p));
  return slots.map((slot) => {
    const p = bySlot.get(slot.slot) ?? {};
    const iq = str(p.imageQuery ?? p.image_query).trim();
    return {
      ...slot,
      testedConcept: str(p.testedConcept ?? p.tested_concept),
      hiddenDiagnosis: str(p.hiddenDiagnosis ?? p.hidden_diagnosis),
      clinicalDisguise: str(p.clinicalDisguise ?? p.clinical_disguise),
      forbiddenBuzzwords: arr(p.forbiddenBuzzwords ?? p.forbidden_buzzwords).map((b) => str(b)).filter(Boolean),
      leadIn: str(p.leadIn ?? p.lead_in),
      correctAnswer: str(p.correctAnswer ?? p.correct_answer),
      answerCategory: str(p.answerCategory ?? p.answer_category),
      distractors: arr(p.distractors)
        .map((d) => (isObj(d) ? { option: str(d.option ?? d.text), trap: str(d.trap ?? d.rationale) } : { option: str(d), trap: "" }))
        .filter((d) => d.option),
      arrowHeaders: arr(p.arrowHeaders ?? p.arrow_headers).map((h) => str(h)).filter(Boolean),
      discipline: slot.discipline ?? coerceDiscipline(p.discipline),
      ...(iq && iq.toLowerCase() !== "null" && iq.toLowerCase() !== "none" ? { imageQuery: iq.slice(0, 80) } : {}),
    };
  });
}

// ---------- Item ----------

function normalizeTabs(x: unknown): EhrTab[] | undefined {
  const tabs = arr(x)
    .filter(isObj)
    .map((t) => {
      const table = arr(t.table)
        .map((row) => arr(row).map((c) => str(c)))
        .filter((r) => r.length);
      return {
        label: str(t.label ?? t.title, "Chart"),
        ...(str(t.text ?? t.content) ? { text: str(t.text ?? t.content) } : {}),
        ...(table.length ? { table } : {}),
      };
    })
    .filter((t) => t.text || t.table);
  return tabs.length ? tabs : undefined;
}

export function normalizeDraftItem(raw: unknown, format: ItemFormat): DraftItem {
  const r = isObj(raw) && isObj(raw.item) ? raw.item : raw;
  if (!isObj(r)) throw new SchemaError("Item response is not an object.");
  const rawChoices = arr(r.choices ?? r.options).filter(isObj);
  if (rawChoices.length < 2) throw new SchemaError("Item has no answer options.");
  let choices: Choice[] = rawChoices.map((c, i) => {
    const cells = arr(c.cells ?? c.arrows).map((x) => str(x));
    const text = str(c.text ?? c.option ?? c.label) || cells.join(" / ");
    return { id: str(c.id, LETTERS[i]).trim().toUpperCase().slice(0, 1) || LETTERS[i], text: text.trim(), ...(cells.length ? { cells } : {}) };
  });
  // Ensure unique letters
  if (new Set(choices.map((c) => c.id)).size !== choices.length) choices = choices.map((c, i) => ({ ...c, id: LETTERS[i] }));
  if (format === "arrow") choices = normalizeArrowCells(choices);

  const ex = isObj(r.explanation) ? r.explanation : {};
  const breakdown = arr(ex.choiceBreakdown ?? ex.choice_breakdown)
    .filter(isObj)
    .map((b) => ({ choiceId: str(b.choiceId ?? b.choice_id ?? b.id).trim().toUpperCase().slice(0, 1), text: str(b.text ?? b.explanation) }))
    .filter((b) => b.choiceId && b.text);

  const correct = str(r.correctChoiceId ?? r.correct_choice_id ?? r.answer).trim().toUpperCase().slice(0, 1);
  let stemText = str(r.stem).trim();
  let leadIn = str(r.leadIn ?? r.lead_in ?? r.leadin ?? r.question ?? r.questionText).trim();
  if (!leadIn) {
    // Some models put the question sentence at the end of the stem instead of in "leadIn".
    const m = stemText.match(/(?:^|\n|(?<=[.!]\s))([^\n.!?]*\?)\s*$/);
    if (m) {
      leadIn = m[1].trim();
      stemText = stemText.slice(0, stemText.length - m[0].length).trim();
    }
  }
  if (!leadIn) throw new SchemaError("Item is missing a lead-in question.");

  const figureSpec = normalizeGraphSpec(r.figureSpec ?? r.figure_spec ?? r.graphSpec) ?? undefined;

  return {
    meta: { discipline: coerceDiscipline(r.discipline), system: str(r.system) || undefined },
    stem: stemText,
    ehrTabs: normalizeTabs(r.ehrTabs ?? r.ehr_tabs),
    arrowHeaders: format === "arrow" ? arr(r.arrowHeaders ?? r.arrow_headers).map((h) => str(h)).filter(Boolean) : undefined,
    ...(figureSpec ? { figureSpec } : {}),
    leadIn,
    choices,
    correctChoiceId: correct,
    preserveOrder: r.preserveOrder === true,
    explanation: {
      walkthrough: str(ex.walkthrough ?? ex.main),
      comparisonTable: str(ex.comparisonTable ?? ex.comparison_table),
      choiceBreakdown: breakdown,
      educationalObjective: str(ex.educationalObjective ?? ex.educational_objective),
      faFactTag: str(ex.faFactTag ?? ex.fa_fact_tag),
    },
  };
}

export interface DraftSet {
  stimulus: Stimulus;
  items: DraftItem[];
}

/** Drug-ad / trial-abstract set: one stimulus + 2 (or 3) linked items. */
export function normalizeDraftSet(raw: unknown): DraftSet {
  if (!isObj(raw)) throw new SchemaError("Set response is not an object.");
  const st = isObj(raw.stimulus) ? raw.stimulus : {};
  const markdown = str(st.markdown ?? st.text ?? st.content).trim();
  if (!markdown) throw new SchemaError("The drug ad / abstract is missing.");
  const items = arr(raw.items ?? raw.questions).map((it) => normalizeDraftItem(it, "abstract"));
  if (items.length < 2) throw new SchemaError("A linked set needs at least 2 questions.");
  return {
    stimulus: { kind: str(st.kind) === "abstract" ? "abstract" : "drug_ad", title: str(st.title, "Clinical trial summary"), markdown },
    items: items.slice(0, 3),
  };
}
