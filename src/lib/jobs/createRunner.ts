// The Create Block run outside React: each slot's question is written (adaptive writer limit that drops to one at a
// time when the provider is busy), saved, its explanation queued, and a verified explanation figure looked up in the
// background. The page supplies the AI, database and figure functions and mirrors the events into the create
// session store, so the whole pipeline runs in unit tests with a fake provider (tests/create-runner.test.ts).

import type { BlueprintPlan } from "../ai/schemas";
import { isQuarantinedQuestion } from "../ai/quality";
import type { Block, BlockSettings, ExtractedFact, GraphSpec, MediaItem, Question, QuestionImage } from "../types";
import { uid } from "../util/id";
import { explanationFigure, type FigureProgress } from "../media/figurePicker";
import type { CreateSlotStatus } from "./jobStore";

/** Semaphore whose limit can be lowered while it runs. */
export function createLimiter(initial: number) {
  const state = { max: Math.max(1, initial), active: 0 };
  const q: (() => void)[] = [];
  const next = () => {
    while (state.active < state.max && q.length) q.shift()!();
  };
  const run = <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      q.push(() => {
        state.active++;
        let p: Promise<T>;
        try {
          p = fn();
        } catch (e) {
          p = Promise.reject(e);
        }
        p.then(resolve, reject).finally(() => {
          state.active--;
          next();
        });
      });
      next();
    });
  return Object.assign(run, { state });
}

export interface WriteOptions {
  llmReview: boolean;
  attachedMedia?: MediaItem;
  allowGraphs: boolean;
  avoidBlock?: string;
  signal: AbortSignal;
  onStatus: (msg: string) => void;
}

/** What the core writer returns (pipeline.writeCoreItem) */
export interface CoreWriteResult {
  question: Omit<Question, "blockId">;
  plan: BlueprintPlan;
  gate: { repaired: boolean; criticRan: boolean; criticProblems: string[] };
}

export type FigurePick = (plan: BlueprintPlan, question?: Question, onChecked?: () => void) => Promise<MediaItem | undefined>;

export interface CreateRunDeps {
  writeCore: (plan: BlueprintPlan, fact: ExtractedFact, opts: WriteOptions) => Promise<CoreWriteResult>;
  /** Linked sets (abstracts) are written whole, explanations included */
  writeLinked: (plan: BlueprintPlan, fact: ExtractedFact, opts: WriteOptions) => Promise<{ questions: Omit<Question, "blockId">[]; repaired: boolean }>;
  saveBlock: (block: Block, questions: Question[]) => Promise<void>;
  enqueueExplanations?: (questionIds: string[]) => void;
  /** Saves an AI-made graph to the Reservoir; returns its media id (undefined = not saved or a duplicate) */
  saveGeneratedGraph?: (spec: GraphSpec, fact: ExtractedFact, question: Question) => Promise<string | undefined>;
  /** Raw figure lookup (stem exhibit without a question, explanation figure with one) */
  pickFigure?: (index: number, plan: BlueprintPlan, question: Question | undefined, signal: AbortSignal, onChecked?: () => void) => Promise<MediaItem | undefined>;
  /** Atomically adds the figure to the stored question; returns the updated question (undefined = not added) */
  attachFigure?: (questionId: string, figure: QuestionImage) => Promise<Question | undefined>;
  /** A Vision-capable model is configured */
  figuresAvailable?: () => boolean;
  /** Provider "busy" notifications (rate limits); returns an unsubscribe function */
  subscribeBusy?: (fn: (e: { provider: string; label: string }) => void) => () => void;
}

export interface CreateRunEvents {
  slot: (index: number, patch: Partial<CreateSlotStatus>) => void;
  /** Short line for the on-screen activity list */
  activity: (msg: string) => void;
  /** Questions written or updated (the page's generated map) */
  questions: (qs: Question[]) => void;
  /** A slot's questions were saved */
  saved?: (block: Block, questions: Question[]) => void;
  figureProgress?: (delta: Partial<FigureProgress>) => void;
  /** The run was cancelled while figure lookups were still going */
  figuresStopped?: () => void;
}

export interface CreateRunLog {
  info(msg: string, detail?: unknown): void;
  warn(msg: string, detail?: unknown): void;
  error(msg: string, detail?: unknown): void;
}

export interface CreateRun {
  deps: CreateRunDeps;
  events: CreateRunEvents;
  getBlock: () => Block;
  setBlock: (b: Block) => void;
  getFact: (plan: BlueprintPlan) => ExtractedFact | undefined;
  settings: Pick<BlockSettings, "llmReview" | "generateGraphs" | "imagePractice">;
  /** Stem exhibits per slot (pinned by the learner or found for image practice) */
  slotMedia: Map<number, MediaItem>;
  log?: CreateRunLog | null;
  now?: () => number;
}

const isAbort = (e: unknown, signal: AbortSignal) => signal.aborted || (e as Error)?.name === "AbortError";

// Writers run in parallel, but each commit must start from the last block that
// actually reached storage. A rejected save cannot poison the next writer.
const blockWriters = new WeakMap<CreateRun, ReturnType<typeof createLimiter>>();

function blockWriter(run: CreateRun) {
  let write = blockWriters.get(run);
  if (!write) {
    write = createLimiter(1);
    blockWriters.set(run, write);
  }
  return write;
}

/**
 * Finds a verified explanation figure for a saved question and merges it into the stored question. Never throws;
 * resolves when the lookup is over (the page doesn't wait for it).
 */
export async function startFigureLookup(run: CreateRun, plan: BlueprintPlan, index: number, q: Question, pickFigure: FigurePick, signal: AbortSignal): Promise<void> {
  const { events, deps, log } = run;
  events.figureProgress?.({ total: 1 });
  events.slot(index, { figure: "searching" });
  let attached = false;
  try {
    const m = await pickFigure(plan, q, () => events.figureProgress?.({ checked: 1 }));
    if (!m || signal.aborted || !deps.attachFigure) return;
    const next = await deps.attachFigure(q.id, explanationFigure(m, uid("fig")));
    if (next) {
      attached = true;
      events.questions([next]);
      log?.info(`Slot ${index + 1}: verified explanation figure “${m.title}” attached in the background`);
    }
  } catch (e) {
    if (!signal.aborted) log?.warn(`Slot ${index + 1}: figure lookup failed (${(e as Error).message}); the question stays text-only`);
  } finally {
    if (signal.aborted) {
      // A cancelled or restarted run must not count towards the next run's progress.
      events.figuresStopped?.();
    } else {
      events.figureProgress?.({ done: 1, attached: attached ? 1 : 0 });
      events.slot(index, { figure: attached ? "attached" : "none" });
    }
  }
}

/**
 * Question first: the writer plans inline and writes only the playable item, the gate checks it, it's saved right
 * away and its explanation is queued for the background writer. Linked sets (abstracts) are still written whole.
 * Returns the background figure lookup, if one was started.
 */
export async function writeCreateSlot(
  run: CreateRun,
  plan: BlueprintPlan,
  index: number,
  signal: AbortSignal,
  opts: { pickFigure?: FigurePick; avoidBlock?: string } = {},
): Promise<{ questions: Question[]; quarantined: Question[]; figure?: Promise<void> } | undefined> {
  const { deps, events, log, settings } = run;
  const now = run.now ?? Date.now;
  const fact = run.getFact(plan);
  if (!fact) {
    events.slot(index, { plan, state: "error", error: "Fact no longer exists" });
    return;
  }
  let attachedMedia = run.slotMedia.get(index);
  // Stem exhibits (image interpretation practice) are found before writing; explanation figures after saving.
  const t0 = now();
  try {
    if (signal.aborted) return;
    if (!attachedMedia && opts.pickFigure && settings.imagePractice && plan.format === "vignette") {
      events.slot(index, { plan, state: "media" });
      attachedMedia = await opts.pickFigure(plan);
      if (signal.aborted) return;
      if (attachedMedia) run.slotMedia.set(index, attachedMedia);
    }
    events.slot(index, { plan, state: "writing", error: undefined, statusNote: undefined, ...(attachedMedia ? { mediaTitle: attachedMedia.title } : {}) });
    const onStatus = (m: string) => {
      events.activity(`Slot ${index + 1}: ${m}`);
      events.slot(index, { statusNote: m });
    };
    const writeOpts: WriteOptions = {
      llmReview: settings.llmReview,
      attachedMedia,
      allowGraphs: settings.generateGraphs !== false,
      avoidBlock: opts.avoidBlock,
      signal,
      onStatus,
    };
    let qs: Question[];
    let repaired = false;
    let figurePlan: BlueprintPlan | undefined;
    if (plan.format === "abstract") {
      const r = await deps.writeLinked(plan, fact, writeOpts);
      qs = r.questions.map((x) => ({ ...x, blockId: run.getBlock().id }) as Question);
      repaired = r.repaired;
      log?.info(`Slot ${index + 1}: linked set of ${qs.length} question(s) written (with explanations)`);
    } else {
      const c = await deps.writeCore(plan, fact, writeOpts);
      const q = { ...c.question, blockId: run.getBlock().id } as Question;
      qs = [q];
      repaired = c.gate.repaired;
      figurePlan = c.plan;
      log?.info(
        `Slot ${index + 1}: question ready in ${((now() - t0) / 1000).toFixed(1)}s — tests “${c.plan.testedConcept}” (hidden: ${c.plan.hiddenDiagnosis || "—"}), ${q.choices.length} options, key ${q.correctChoiceId}${attachedMedia ? `, exhibit “${attachedMedia.title}”` : q.images?.length ? ", generated graph" : ""}`,
        [
          `style ${plan.style} · format ${plan.format}${plan.angle ? ` · angle: ${plan.angle}` : ""}${plan.patientHint ? ` · patient hint: ${plan.patientHint}` : ""}`,
          `forbidden words: ${c.plan.forbiddenBuzzwords.join(", ") || "—"}`,
          c.gate.criticRan ? `critic: ${c.gate.repaired ? "fixed it" : "passed it"}${c.gate.criticProblems.length ? ` — ${c.gate.criticProblems.join("; ")}` : ""}` : "critic: not needed",
          q.qualityFlags.length ? `flags: ${q.qualityFlags.join(" | ")}` : "flags: none",
        ].join("\n"),
      );
      const warnings = q.qualityFlags.filter((f) => f.startsWith("⚠"));
      if (warnings.length) log?.warn(`Slot ${index + 1}: quarantined after quality checks — ${warnings.join(" ")}`);
    }

    // AI-made parametric graphs go into the Reservoir (deduplicated by the page) for reuse.
    if (!attachedMedia && qs.length > 0 && settings.generateGraphs !== false && deps.saveGeneratedGraph) {
      const genFig = qs[0].images?.find((im) => im.graphSpec && !im.mediaId);
      if (genFig?.graphSpec) {
        try {
          const id = await deps.saveGeneratedGraph(genFig.graphSpec, fact, qs[0]);
          if (id) {
            genFig.mediaId = id;
            log?.info(`Slot ${index + 1}: auto-saved generated SVG (${genFig.graphSpec.kind}) to Media Reservoir`);
          }
        } catch {
          /* non-fatal */
        }
      }
    }

    const approvedQs = qs.filter((q) => !isQuarantinedQuestion(q));
    const quarantinedQs = qs.filter((q) => isQuarantinedQuestion(q));

    const nextBlock = await blockWriter(run)(async () => {
      if (signal.aborted) return;
      const block = run.getBlock();
      const nextQuarantined = [
        ...(block.quarantinedQuestionIds ?? []),
        ...quarantinedQs.map((q) => q.id),
      ];
      const next: Block = {
        ...block,
        questionIds: [...block.questionIds, ...approvedQs.map((q) => q.id)],
        ...(nextQuarantined.length ? { quarantinedQuestionIds: nextQuarantined } : {}),
      };
      await deps.saveBlock(next, qs);
      if (run.getBlock()?.id !== block.id) return;
      run.setBlock(next);
      return next;
    });
    if (!nextBlock) return;
    const pending = approvedQs.filter((q) => q.explanationStatus === "pending").map((q) => q.id);
    if (pending.length) deps.enqueueExplanations?.(pending);
    let figure: Promise<void> | undefined;
    if (opts.pickFigure && figurePlan && !attachedMedia && approvedQs.length === 1 && !approvedQs[0].images?.length && (deps.figuresAvailable?.() ?? true) && !signal.aborted)
      figure = startFigureLookup(run, figurePlan, index, approvedQs[0], opts.pickFigure, signal);
    events.questions(qs);
    const slotState = approvedQs.length === 0 && quarantinedQs.length > 0 ? "quarantined" : "done";
    events.slot(index, {
      plan,
      state: slotState,
      questionIds: approvedQs.map((q) => q.id),
      ...(quarantinedQs.length ? { quarantinedIds: quarantinedQs.map((q) => q.id) } : {}),
      repaired,
      statusNote: quarantinedQs.length ? "Held in quarantine (excluded from scored exam)" : undefined,
    });
    events.saved?.(nextBlock, qs);
    events.activity(
      quarantinedQs.length && !approvedQs.length
        ? `Slot ${index + 1}: quarantined for review (${fact.title.slice(0, 44)})`
        : `Slot ${index + 1}: ready (${fact.title.slice(0, 48)})`,
    );
    return { questions: approvedQs, quarantined: quarantinedQs, figure };
  } catch (e) {
    if (isAbort(e, signal)) {
      events.slot(index, { plan, state: "cancelled", statusNote: "Paused — ready to resume" });
      return;
    }
    const msg = (e as Error).message;
    events.activity(`Slot ${index + 1} failed: ${msg}`);
    log?.error(`Slot ${index + 1} failed: ${msg}`);
    events.slot(index, { plan, state: "error", error: msg, statusNote: undefined });
    return;
  }
}

export interface CreateRunResult {
  /** Questions saved into the scored block by this run (linked sets count each question) */
  ready: number;
  /** Questions held in quarantine pending repair or manual approval */
  quarantined: number;
  /** Slots that failed */
  failed: number;
  aborted: boolean;
  /** Background figure lookups still running when the writers finished */
  figures: Promise<void>[];
}

/**
 * Writes every slot, `maxWriters` at a time. When the provider reports it's busy the limit drops to one for the
 * rest of the run. Figure lookups share a separate limit of two so images never hold up writers.
 */
export async function runCreateSlots(
  run: CreateRun,
  plans: BlueprintPlan[],
  opts: { maxWriters: number; signal: AbortSignal; avoidBlock?: string; figures: boolean; slotIndices?: readonly number[] },
): Promise<CreateRunResult> {
  const { deps, events, log } = run;
  const writers = createLimiter(opts.maxWriters);
  const media = createLimiter(2);
  const offBusy = deps.subscribeBusy?.((e) => {
    if (!e.label.startsWith("gen:") || writers.state.max <= 1) return;
    writers.state.max = 1;
    log?.warn(`${e.provider} says it's busy — writing 1 question at a time from now on`);
    events.activity(`${e.provider} is busy — dropping to 1 question at a time`);
  });
  const pickerFor = (index: number): FigurePick | undefined =>
    opts.figures && deps.pickFigure
      ? (plan, question, onChecked) =>
          media(() => deps.pickFigure!(index, plan, question, opts.signal, onChecked)).catch(() => {
            log?.warn("Image lookup failed. Keeping the question text-only.");
            return undefined;
          })
      : undefined;
  let ready = 0;
  let quarantined = 0;
  let failed = 0;
  const figures: Promise<void>[] = [];
  try {
    await Promise.all(
      plans.map((plan, i) =>
        writers(async () => {
          const idx = opts.slotIndices?.[i] ?? i;
          if (opts.signal.aborted) {
            events.slot(idx, { plan, state: "cancelled", statusNote: "Paused — ready to resume" });
            return;
          }
          const r = await writeCreateSlot(run, plan, idx, opts.signal, { pickFigure: pickerFor(idx), avoidBlock: opts.avoidBlock });
          if (r) {
            ready += r.questions.length;
            quarantined += r.quarantined.length;
            if (r.figure) figures.push(r.figure);
          } else if (!opts.signal.aborted) failed++;
        }),
      ),
    );
  } finally {
    offBusy?.();
  }
  return { ready, quarantined, failed, aborted: opts.signal.aborted, figures };
}
