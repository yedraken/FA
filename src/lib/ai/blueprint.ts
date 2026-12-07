// Stage 2 (deterministic half): allocate question slots across facts, styles and formats
// from the sliders and checkboxes. The model then plans each slot (prompts/itemWriter.ts).

import { TASK_MIX_PRESETS, TASK_SHORT, apportion } from "../data/step2Blueprint";
import type { BlockSettings, ConceptProgression, Discipline, ExtractedFact, FactKind, ItemFormat, ItemStyle, PhysicianTask } from "../types";
import type { BlueprintSlot, DifficultyTier } from "./schemas";

/** Small seeded PRNG so allocation is reproducible in tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], rnd: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function spread<T>(n: number, aCount: number, a: T, b: T, rnd: () => number): T[] {
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(i < aCount ? a : b);
  return shuffle(out, rnd);
}

export function allocateSlots(
  facts: ExtractedFact[],
  settings: Pick<BlockSettings, "count" | "uworldPercent" | "nichePercent" | "progression" | "formats" | "exam" | "step2">,
  seed = Date.now(),
): BlueprintSlot[] {
  const slots = settings.exam === "step2ck" ? allocateStep2(facts, settings, seed) : allocateStep1(facts, settings, seed);
  return addVariety(slots, mulberry32(seed ^ 0x5bd1e995), settings.exam === "step2ck");
}

// ---------- Variety (no AI) ----------
// A soft patient/setting suggestion per slot so a block doesn't open every stem the same way, and a distinct
// lead-in angle whenever one fact is used more than once.

const PATIENTS = [
  "a newborn or infant brought in by a parent",
  "a toddler or school-age child brought to the pediatric clinic",
  "an adolescent seen at a school or sports physical",
  "a woman in her 20s at an outpatient clinic",
  "a man in his 30s in the emergency department",
  "a pregnant woman at a prenatal visit",
  "a woman in her 40s referred to a specialist",
  "a man in his 50s with a long-term condition at a follow-up visit",
  "a woman in her 60s admitted to the hospital",
  "a man in his 70s brought from a nursing facility",
  "a patient at a rural clinic or after recent travel",
  "a hospitalised patient on day 3 after surgery or a procedure",
];

const ANGLES_STEP1 = [
  "the underlying mechanism at the molecular or cellular level",
  "the most likely finding (lab, histology, imaging or physical sign)",
  "the treatment or the drug's mechanism of action",
  "an adverse effect, complication or contraindication",
  "the cause, risk factor, organism or genetics (inheritance / embryologic origin)",
  "a physiological consequence or compensation (perturbation)",
];

const ANGLES_STEP2 = [
  "the most likely diagnosis among close mimics",
  "the best initial or most accurate test",
  "the most appropriate next step in management now",
  "a complication or what would change the management",
  "prevention, screening or counselling",
];

export function addVariety<T extends BlueprintSlot>(slots: T[], rnd: () => number, step2 = false): T[] {
  const patients = shuffle(PATIENTS, rnd);
  const angles = step2 ? ANGLES_STEP2 : ANGLES_STEP1;
  // Step 2 CK slots already differ by physician task, so a repeat only counts within the same task.
  const keyOf = (sl: BlueprintSlot) => (step2 ? `${sl.factId}|${sl.task ?? ""}` : sl.factId);
  const perKey = new Map<string, number>();
  for (const sl of slots) perKey.set(keyOf(sl), (perKey.get(keyOf(sl)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const start = new Map<string, number>();
  return slots.map((sl, i) => {
    const out: T = { ...sl, patientHint: patients[i % patients.length] };
    const key = keyOf(sl);
    if ((perKey.get(key) ?? 0) > 1) {
      if (!start.has(key)) start.set(key, Math.floor(rnd() * angles.length));
      const k = seen.get(key) ?? 0;
      seen.set(key, k + 1);
      out.angle = angles[(start.get(key)! + k) % angles.length];
    }
    return out;
  });
}

function rampDifficultyTier(index: number, total: number): DifficultyTier {
  if (total <= 1) return "foundation";
  const ratio = index / Math.max(1, total - 1);
  if (ratio < 0.45) return "foundation";
  if (ratio < 0.8) return "clinical";
  return "niche";
}

/**
 * Orders a fact pool so starred / explicitly prioritized facts are ALWAYS tested first in their exact
 * user-defined priority order (`priority` ascending, then list order), while unprioritized facts shuffle for variety.
 */
export function sortFactQueue(pool: ExtractedFact[], rnd: () => number): ExtractedFact[] {
  const prioritized = pool
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => f.starred || typeof f.priority === "number")
    .sort((a, b) => {
      const sa = a.f.starred ? 0 : 1;
      const sb = b.f.starred ? 0 : 1;
      if (sa !== sb) return sa - sb;
      const pa = typeof a.f.priority === "number" ? a.f.priority : Number.MAX_SAFE_INTEGER;
      const pb = typeof b.f.priority === "number" ? b.f.priority : Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return a.idx - b.idx;
    })
    .map(({ f }) => f);
  const rest = shuffle(
    pool.filter((f) => !f.starred && typeof f.priority !== "number"),
    rnd,
  );
  return [...prioritized, ...rest];
}

function allocateStep1(
  facts: ExtractedFact[],
  settings: Pick<BlockSettings, "count" | "uworldPercent" | "nichePercent" | "progression" | "formats">,
  seed: number,
): BlueprintSlot[] {
  const rnd = mulberry32(seed);
  const selected = facts.filter((f) => f.selected);
  if (!selected.length) throw new Error("Select at least one fact to test.");
  const n = Math.max(1, Math.min(40, Math.round(settings.count)));
  const progression: ConceptProgression = settings.progression ?? "big_first";

  const pools: Partial<Record<FactKind, ExtractedFact[]>> = {
    big_concept: selected.filter((f) => f.kind === "big_concept"),
    niche_pearl: selected.filter((f) => f.kind === "niche_pearl"),
  };

  let nicheCount = Math.round((n * settings.nichePercent) / 100);
  if (progression === "foundations_only") nicheCount = 0;
  else if (progression === "niche_drill") nicheCount = Math.max(nicheCount, Math.round(n * 0.75));
  if (!pools.niche_pearl!.length) nicheCount = 0;
  if (!pools.big_concept!.length) nicheCount = n;
  nicheCount = Math.max(0, Math.min(n, nicheCount));
  const bigCount = n - nicheCount;

  // Big Ideas First orders ALL big_concept slots strictly before niche_pearl slots so learners build the core mental model first.
  let granularities: FactKind[];
  if (progression === "big_first") {
    granularities = [...Array<FactKind>(bigCount).fill("big_concept"), ...Array<FactKind>(nicheCount).fill("niche_pearl")];
  } else if (progression === "foundations_only") {
    granularities = Array<FactKind>(n).fill(pools.big_concept!.length ? "big_concept" : "niche_pearl");
  } else {
    granularities = spread<FactKind>(n, nicheCount, "niche_pearl", "big_concept", rnd);
  }

  const uworldCount = Math.round((n * settings.uworldPercent) / 100);
  const styles = spread<ItemStyle>(n, uworldCount, "uworld", "free120", rnd);

  const formats: ItemFormat[] = settings.formats.filter((f) => f !== "abstract");
  if (!formats.length) formats.push("vignette");

  // Fact queues: starred / prioritized in exact user order first, then remaining shuffled; recycle when exhausted.
  const queues: Partial<Record<FactKind, ExtractedFact[]>> = {};
  const take = (k: FactKind) => {
    if (!queues[k]?.length) {
      const pool = pools[k] ?? [];
      queues[k] = sortFactQueue(pool, rnd);
    }
    return queues[k]!.shift()!;
  };

  const formatCycle = shuffle(formats, rnd);
  const slots: BlueprintSlot[] = [];
  for (let i = 0; i < n; i++) {
    const g = granularities[i];
    const fact = take(g);
    const style = styles[i];
    let format = formatCycle[i % formatCycle.length];
    // EHR charts are a Free 120 convention; UWorld-style slots render the same case as a full vignette.
    if (format === "ehr" && style === "uworld") format = formats.includes("vignette") ? "vignette" : formats.find((f) => f !== "ehr") ?? "vignette";

    let difficultyTier: DifficultyTier;
    if (progression === "foundations_only") {
      difficultyTier = "foundation";
    } else if (progression === "niche_drill") {
      difficultyTier = "niche";
    } else if (progression === "big_first") {
      if (g === "niche_pearl") {
        // If the entire pool was niche pearls (0 big concepts), still ramp progressively from foundation -> niche.
        difficultyTier = bigCount === 0 ? rampDifficultyTier(i, n) : "niche";
      } else if (nicheCount === 0) {
        // Pure big concepts: start with core foundations, then escalate to clinical & nuanced applications.
        difficultyTier = rampDifficultyTier(i, n);
      } else {
        // Mixed big_concept -> niche_pearl: first half of big concepts are foundation, second half clinical, then niche.
        difficultyTier = i < Math.ceil(bigCount / 2) ? "foundation" : "clinical";
      }
    } else {
      difficultyTier = g === "niche_pearl" ? "niche" : "clinical";
    }

    slots.push({ slot: i + 1, factId: fact.id, style, format, granularity: g, difficultyTier, exam: "step1" });
  }
  return slots;
}

// ---------- Step 2 CK ----------

const TASK_FACT_PREFERENCE: Record<PhysicianTask, FactKind[]> = {
  diagnosis: ["mimic", "management", "threshold", "contraindication"],
  management: ["management", "contraindication", "mimic"],
  prevention: ["threshold"],
  ethics: [],
  safety: [],
  ebm: ["management", "contraindication"],
};

const GAP_FILL_BRIEF: Record<PhysicianTask, string> = {
  diagnosis: "A high-yield Step 2 CK diagnosis item (close clinical mimics; best initial vs most accurate test).",
  management: "A high-yield Step 2 CK next-best-step item with stability and contraindication pivots.",
  prevention:
    "A health-maintenance item: a current USPSTF grade A/B screening recommendation, an ACIP immunization, a surveillance interval, or the most significant modifiable risk factor. State the guideline basis in the explanation.",
  ethics:
    "A clinical ethics/professionalism scenario: decision-making capacity, surrogate hierarchy, adolescent confidentiality, informed consent/refusal, advance directives, or breaking bad news. Options are things the physician says or does.",
  safety:
    "A patient-safety / quality-improvement scenario: root cause analysis, FMEA, PDSA, Swiss cheese model, human-factors forcing functions vs education, near miss vs adverse event, or error disclosure. Options are system actions.",
  ebm: "A pharmaceutical advertisement or trial abstract for a FICTIONAL drug, with numbers that support 2 linked biostatistics/EBM questions.",
};

let synthCounter = 0;
function gapFillFact(task: PhysicianTask, discipline: Discipline | undefined, hint?: ExtractedFact): ExtractedFact {
  synthCounter++;
  const kind: FactKind = task === "prevention" ? "threshold" : task === "diagnosis" ? "mimic" : "management";
  return {
    id: `gap_${task}_${synthCounter}_${Date.now().toString(36)}`,
    kind,
    title: hint && task === "ebm" ? `Drug ad / abstract — ${hint.title}` : `Blueprint gap-fill: ${TASK_SHORT[task]}${discipline ? ` (${discipline})` : ""}`,
    fact: `${GAP_FILL_BRIEF[task]}${hint && task === "ebm" ? ` Clinical context: ${hint.fact}` : ""}${discipline ? ` Discipline: ${discipline}.` : ""} Choose a scenario that is not already covered in this block.`,
    yieldTag: task === "ethics" || task === "safety" || task === "ebm" ? "Behavioral/Ethics" : "Pathophys",
    system: hint?.system ?? "Multisystem",
    selected: true,
    starred: false,
    discipline,
  };
}

/** Step 2 CK cognitive depth bucket: 0 = Core Diagnosis/First-Line Mgmt, 1 = Mimics/Thresholds/Screening, 2 = Overrides/Ethics/QI/EBM. */
function step2DepthBucket(slot: BlueprintSlot): 0 | 1 | 2 {
  if (slot.format === "abstract" || slot.task === "ebm") return 2;
  if (slot.granularity === "contraindication") return 2;
  if (slot.task === "ethics" || slot.task === "safety") return 2;
  if (slot.task === "prevention" || slot.granularity === "threshold") return 1;
  if (slot.granularity === "mimic") return 1;
  return 0;
}

function allocateStep2(
  facts: ExtractedFact[],
  settings: Pick<BlockSettings, "count" | "uworldPercent" | "progression" | "formats" | "step2">,
  seed: number,
): BlueprintSlot[] {
  const rnd = mulberry32(seed);
  const cfg = settings.step2 ?? { taskMix: "official", discipline: "all", injectEthicsQI: true };
  const progression: ConceptProgression = settings.progression ?? "big_first";
  const selected = facts.filter((f) => f.selected);
  const n = Math.max(1, Math.min(40, Math.round(settings.count)));
  const fixedDiscipline = cfg.discipline === "all" ? undefined : cfg.discipline;

  // Linked drug-ad / abstract sets take 2 questions each.
  // Drug-ad sets belong to the full-exam mix, not to targeted drills (diagnosis-only, QI/ethics…).
  const wantSets =
    settings.formats.includes("abstract") &&
    n >= 3 &&
    progression !== "foundations_only" &&
    (cfg.taskMix === "official" || cfg.taskMix === "nbsim");
  const sets = wantSets ? Math.max(1, Math.round(n / 10)) : 0;
  const m = n - sets * 2;

  // Task weights
  const preset = TASK_MIX_PRESETS[cfg.taskMix] ?? TASK_MIX_PRESETS.official;
  const weights: Partial<Record<PhysicianTask, number>> = { ...preset.weights };
  const hasThreshold = selected.some((f) => f.kind === "threshold");
  if (cfg.taskMix === "official" && !cfg.injectEthicsQI && selected.length) {
    delete weights.ethics;
    delete weights.safety;
    if (!hasThreshold) delete weights.prevention;
  }
  if (!selected.length && cfg.taskMix !== "qi_ethics" && !Object.keys(weights).length) weights.diagnosis = 1;
  const tasks = shuffle(apportion<PhysicianTask>(m, weights), rnd);

  const pools = new Map<FactKind, ExtractedFact[]>();
  const factById = new Map(selected.map((f) => [f.id, f]));
  const take = (kinds: FactKind[]): ExtractedFact | undefined => {
    for (const k of kinds) {
      const all = selected.filter((f) => f.kind === k);
      if (!all.length) continue;
      if (!pools.get(k)?.length) pools.set(k, sortFactQueue(all, rnd));
      return pools.get(k)!.shift();
    }
    return undefined;
  };
  const anyFact = () =>
    progression === "niche_drill"
      ? take(["contraindication", "mimic", "threshold", "management"])
      : take(["management", "mimic", "threshold", "contraindication"]);

  const uworldCount = Math.round((n * settings.uworldPercent) / 100);
  const styles = spread<ItemStyle>(m + sets, Math.round((uworldCount * (m + sets)) / n), "uworld", "free120", rnd);
  const formats = settings.formats.filter((f) => f === "vignette" || f === "ehr");
  if (!formats.length) formats.push("vignette");
  const formatCycle = shuffle(formats, rnd);

  const slots: BlueprintSlot[] = [];
  tasks.forEach((task, i) => {
    let prefs = TASK_FACT_PREFERENCE[task];
    if (progression === "foundations_only" && (task === "diagnosis" || task === "management")) {
      prefs = task === "management" ? ["management", "mimic", "threshold"] : ["mimic", "management", "threshold"];
    } else if (progression === "niche_drill" && (task === "diagnosis" || task === "management")) {
      prefs = ["contraindication", "mimic", "threshold", "management"];
    }
    let fact = prefs.length ? take(prefs) : undefined;
    // Diagnosis/management slots fall back to any note before inventing content.
    if (!fact && (task === "diagnosis" || task === "management")) fact = anyFact();
    const style = styles[i];
    let format = formatCycle[i % formatCycle.length];
    if (format === "ehr" && style === "uworld" && formats.includes("vignette")) format = "vignette";
    const synthetic = fact ? undefined : gapFillFact(task, fixedDiscipline);
    const f = fact ?? synthetic!;
    slots.push({
      slot: 0,
      factId: f.id,
      style,
      format,
      granularity: f.kind,
      exam: "step2ck",
      task,
      discipline: fixedDiscipline ?? fact?.discipline,
      ...(synthetic ? { syntheticFact: synthetic } : {}),
    });
  });
  for (let k = 0; k < sets; k++) {
    const hint = selected.find((f) => f.kind === "management" || f.kind === "contraindication");
    const synthetic = gapFillFact("ebm", fixedDiscipline, hint);
    slots.push({
      slot: 0,
      factId: synthetic.id,
      style: styles[m + k] ?? "free120",
      format: "abstract",
      granularity: synthetic.kind,
      exam: "step2ck",
      task: "ebm",
      discipline: fixedDiscipline,
      syntheticFact: synthetic,
    });
  }

  const orderBucket = (bucketSlots: BlueprintSlot[]): BlueprintSlot[] => {
    const prio = bucketSlots
      .map((s, idx) => ({ s, idx, f: factById.get(s.factId) }))
      .filter(({ f }) => f && (f.starred || typeof f.priority === "number"))
      .sort((a, b) => {
        const pa = typeof a.f?.priority === "number" ? a.f.priority : Number.MAX_SAFE_INTEGER;
        const pb = typeof b.f?.priority === "number" ? b.f.priority : Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.idx - b.idx;
      })
      .map(({ s }) => s);
    const rest = shuffle(
      bucketSlots.filter((s) => {
        const f = factById.get(s.factId);
        return !f || (!f.starred && typeof f.priority !== "number");
      }),
      rnd,
    );
    return [...prio, ...rest];
  };

  let ordered: BlueprintSlot[];
  if (progression === "big_first" || progression === "foundations_only") {
    // Within each depth tier keep starred/prioritized concepts in exact user order first, then shuffle remaining
    const b0 = orderBucket(slots.filter((s) => step2DepthBucket(s) === 0));
    const b1 = orderBucket(slots.filter((s) => step2DepthBucket(s) === 1));
    const b2 = orderBucket(slots.filter((s) => step2DepthBucket(s) === 2));
    ordered = [...b0, ...b1, ...b2];
  } else {
    ordered = shuffle(slots, rnd);
  }

  const distinctBuckets = new Set(ordered.map((s) => step2DepthBucket(s))).size;
  return ordered.map((s, i) => {
    const bucket = step2DepthBucket(s);
    let difficultyTier: DifficultyTier;
    if (progression === "foundations_only") {
      difficultyTier = "foundation";
    } else if (progression === "niche_drill") {
      difficultyTier = "niche";
    } else if (progression === "big_first") {
      if (distinctBuckets <= 1) {
        difficultyTier = rampDifficultyTier(i, ordered.length);
      } else {
        difficultyTier = bucket === 0 ? "foundation" : bucket === 1 ? "clinical" : "niche";
      }
    } else {
      difficultyTier = bucket === 2 ? "niche" : "clinical";
    }
    return { ...s, slot: i + 1, difficultyTier };
  });
}

/** How many questions a slot produces (linked sets produce 2). */
export function slotQuestionCount(s: BlueprintSlot): number {
  return s.format === "abstract" ? 2 : 1;
}
