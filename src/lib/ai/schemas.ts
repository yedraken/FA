// Runtime validation/coercion of model output. Models drift from the requested shape; these
// normalisers accept reasonable variants and throw a clear error when something essential is missing.

import { LETTERS, uid } from "../util/id";
import {
  ORGAN_SYSTEMS,
  YIELD_TAGS,
  type Choice,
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

export function coerceSystem(x: unknown): OrganSystem {
  const s = str(x).toLowerCase();
  const hit = ORGAN_SYSTEMS.find((t) => t.toLowerCase() === s);
  if (hit) return hit;
  const rules: [RegExp, OrganSystem][] = [
    [/cardi|heart|vascul/, "Cardiovascular"],
    [/renal|kidney|nephr|urin/, "Renal"],
    [/resp|pulm|lung/, "Respiratory"],
    [/gastro|\bgi\b|hepat|liver|pancrea|bowel/, "Gastrointestinal"],
    [/endo|thyro|adrenal|diabet|pituit/, "Endocrine"],
    [/repro|obstet|gyn|breast|testi|ovar/, "Reproductive"],
    [/musc|skelet|bone|joint|rheum|connective/, "Musculoskeletal"],
    [/neuro|brain|nerv|ophth|ear/, "Neurology"],
    [/psych/, "Psychiatry"],
    [/hem|onc|blood|lymph/, "Hematology/Oncology"],
    [/derm|skin/, "Dermatology"],
    [/immun/, "Immunology"],
    [/micro|infect/, "Microbiology"],
    [/bioch|genet/, "Biochemistry"],
    [/pharm/, "Pharmacology"],
    [/ethic|stat|epidem|public/, "Public Health/Ethics"],
  ];
  for (const [re, sys] of rules) if (re.test(s)) return sys;
  return "Multisystem";
}

export interface ExtractionResult {
  sourceTitle: string;
  system: OrganSystem;
  facts: ExtractedFact[];
}

export function normalizeExtraction(raw: unknown): ExtractionResult {
  if (!isObj(raw)) throw new SchemaError("Extraction response is not an object.");
  const system = coerceSystem(raw.system);
  const toFacts = (list: unknown, kind: FactKind): ExtractedFact[] =>
    arr(list)
      .filter(isObj)
      .map((f) => ({
        id: uid("fact"),
        kind,
        title: str(f.title).trim().slice(0, 140),
        fact: str(f.fact ?? f.detail ?? f.text).trim(),
        yieldTag: coerceYieldTag(f.yieldTag ?? f.yield_tag ?? f.tag),
        system: f.system ? coerceSystem(f.system) : system,
        selected: true,
        starred: false,
      }))
      .filter((f) => f.title && f.fact);
  const facts = [
    ...toFacts(raw.big_concepts ?? raw.bigConcepts, "big_concept"),
    ...toFacts(raw.niche_pearls ?? raw.nichePearls, "niche_pearl"),
  ];
  if (!facts.length) throw new SchemaError("No testable facts were extracted. Is the input First Aid content?");
  return { sourceTitle: str(raw.sourceTitle ?? raw.source_title, "First Aid excerpt").slice(0, 120), system, facts };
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

export interface BlueprintSlot {
  slot: number;
  factId: string;
  style: ItemStyle;
  format: ItemFormat;
  granularity: FactKind;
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
}

export function normalizeBlueprint(raw: unknown, slots: BlueprintSlot[]): BlueprintPlan[] {
  const list = isObj(raw) ? arr(raw.items ?? raw.blueprint ?? raw.plans) : arr(raw);
  const bySlot = new Map<number, Obj>();
  list.filter(isObj).forEach((p, i) => bySlot.set(Number(p.slot ?? i + 1), p));
  return slots.map((slot) => {
    const p = bySlot.get(slot.slot) ?? {};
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
  const leadIn = str(r.leadIn ?? r.lead_in ?? r.question).trim();
  if (!leadIn) throw new SchemaError("Item is missing a lead-in question.");

  return {
    stem: str(r.stem).trim(),
    ehrTabs: normalizeTabs(r.ehrTabs ?? r.ehr_tabs),
    arrowHeaders: format === "arrow" ? arr(r.arrowHeaders ?? r.arrow_headers).map((h) => str(h)).filter(Boolean) : undefined,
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
