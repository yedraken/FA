import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createLimiter,
  runCreateSlots,
  writeCreateSlot,
  type CoreWriteResult,
  type CreateRun,
  type CreateRunDeps,
} from "../src/lib/jobs/createRunner";
import type { BlueprintPlan } from "../src/lib/ai/schemas";
import type { CreateSlotStatus } from "../src/lib/jobs/jobStore";
import type { Block, ExtractedFact, MediaItem, Question, QuestionImage } from "../src/lib/types";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const fact = (id: string): ExtractedFact => ({
  id,
  kind: "big_concept",
  title: `Fact ${id}`,
  fact: `Statement for ${id}`,
  yieldTag: "Pathophys",
  system: "Cardiovascular",
  selected: true,
  starred: false,
});

const plan = (slot: number, over: Partial<BlueprintPlan> = {}): BlueprintPlan => ({
  slot,
  factId: `f${slot}`,
  style: "uworld",
  format: "vignette",
  granularity: "big_concept",
  testedConcept: "",
  hiddenDiagnosis: "",
  clinicalDisguise: "",
  forbiddenBuzzwords: [],
  leadIn: "",
  correctAnswer: "",
  answerCategory: "",
  distractors: [],
  ...over,
});

function question(id: string, over: Partial<Question> = {}): Omit<Question, "blockId"> {
  return {
    id,
    createdAt: 0,
    style: "uworld",
    format: "vignette",
    granularity: "big_concept",
    system: "Cardiovascular",
    yieldTag: "Pathophys",
    stem: "A 54-year-old man…",
    leadIn: "Which of the following is the most likely cause?",
    choices: [
      { id: "A", text: "One" },
      { id: "B", text: "Two" },
    ],
    correctChoiceId: "A",
    explanation: { walkthrough: "", comparisonTable: "", choiceBreakdown: [], educationalObjective: "", faFactTag: "" },
    sourceFact: { title: "t", fact: "f" },
    qualityFlags: [],
    explanationStatus: "pending",
    ...over,
  } as Omit<Question, "blockId">;
}

/** A fake provider: writes resolve after `delay` ms, tracking how many run at once. */
function harness(opts: { plans: number; delay?: number; fail?: Set<number>; facts?: ExtractedFact[] } = { plans: 3 }) {
  const facts = opts.facts ?? Array.from({ length: opts.plans }, (_, i) => fact(`f${i + 1}`));
  const slots: CreateSlotStatus[] = Array.from({ length: opts.plans }, (_, i) => ({ plan: plan(i + 1), state: "queued" }));
  const activity: string[] = [];
  const logs: { level: string; msg: string }[] = [];
  const saved: Block[] = [];
  const enqueued: string[] = [];
  const questions = new Map<string, Question>();
  const figureProgress = { total: 0, done: 0, attached: 0, checked: 0 };
  let block: Block = { id: "blk1", title: "Test block", createdAt: 0, questionIds: [], settings: {} as Block["settings"], kind: "generated" } as Block;
  let active = 0;
  let peak = 0;
  const writes: number[] = [];
  const deps: CreateRunDeps = {
    writeCore: async (p, f, o): Promise<CoreWriteResult> => {
      writes.push(p.slot);
      active++;
      peak = Math.max(peak, active);
      try {
        await tick(opts.delay ?? 5);
        if (o.signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        if (opts.fail?.has(p.slot)) throw new Error(`provider error on slot ${p.slot}`);
        o.onStatus("Checking…");
        return {
          question: question(`q${p.slot}`, { sourceFact: { title: f.title, fact: f.fact } }),
          plan: { ...p, testedConcept: `concept ${p.slot}`, hiddenDiagnosis: `dx ${p.slot}`, forbiddenBuzzwords: [] },
          gate: { repaired: p.slot === 2, criticRan: true, criticProblems: [] },
        };
      } finally {
        active--;
      }
    },
    writeLinked: async (p) => ({
      questions: [question(`q${p.slot}a`, { explanationStatus: "generated" }), question(`q${p.slot}b`, { explanationStatus: "generated" })],
      repaired: false,
    }),
    saveBlock: async (b) => {
      saved.push(b);
    },
    enqueueExplanations: (ids) => enqueued.push(...ids),
  };
  const run: CreateRun = {
    deps,
    events: {
      slot: (i, patch) => (slots[i] = { ...slots[i], ...patch }),
      activity: (m) => activity.push(m),
      questions: (qs) => qs.forEach((q) => questions.set(q.id, q)),
      figureProgress: (d) => {
        figureProgress.total += d.total ?? 0;
        figureProgress.done += d.done ?? 0;
        figureProgress.attached += d.attached ?? 0;
        figureProgress.checked += d.checked ?? 0;
      },
    },
    getBlock: () => block,
    setBlock: (b) => (block = b),
    getFact: (p) => facts.find((f) => f.id === p.factId),
    settings: { llmReview: true, generateGraphs: true, imagePractice: false },
    slotMedia: new Map(),
    log: {
      info: (msg) => logs.push({ level: "info", msg }),
      warn: (msg) => logs.push({ level: "warn", msg }),
      error: (msg) => logs.push({ level: "error", msg }),
    },
  };
  const plans = slots.map((s) => s.plan);
  return { run, deps, slots, activity, logs, saved, enqueued, questions, figureProgress, plans, writes, block: () => block, peak: () => peak };
}

test("the limiter caps concurrency and can be lowered while it runs", async () => {
  const lim = createLimiter(3);
  let active = 0;
  let peakBefore = 0;
  let peakAfter = 0;
  let lowered = false;
  const job = (i: number) =>
    lim(async () => {
      active++;
      if (lowered) peakAfter = Math.max(peakAfter, active);
      else peakBefore = Math.max(peakBefore, active);
      await tick(3);
      active--;
      return i;
    });
  const first = [0, 1, 2, 3].map(job);
  await tick(1);
  lim.state.max = 1;
  lowered = true;
  const rest = [4, 5, 6].map(job);
  assert.deepEqual(await Promise.all([...first, ...rest]), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(peakBefore, 3);
  assert.ok(peakAfter <= 3, "jobs already running finish");
  // After the running jobs drain, only one runs at a time.
  let concurrent = 0;
  let peak = 0;
  await Promise.all(
    [1, 2, 3].map(() =>
      lim(async () => {
        concurrent++;
        peak = Math.max(peak, concurrent);
        await tick(2);
        concurrent--;
      }),
    ),
  );
  assert.equal(peak, 1);
  // A job that throws synchronously rejects without stalling the queue.
  await assert.rejects(lim(() => { throw new Error("boom"); }), /boom/);
  assert.equal(await lim(async () => "still running"), "still running");
});

test("a run writes every slot, saves in order of completion and queues explanations", async () => {
  const h = harness({ plans: 5 });
  const ctrl = new AbortController();
  const r = await runCreateSlots(h.run, h.plans, { maxWriters: 2, signal: ctrl.signal, figures: false });
  assert.deepEqual([r.ready, r.failed, r.aborted], [5, 0, false]);
  assert.equal(h.peak(), 2, "never more writers than the limit");
  assert.deepEqual([...h.block().questionIds].sort(), ["q1", "q2", "q3", "q4", "q5"]);
  assert.equal(h.saved.length, 5);
  assert.deepEqual(h.saved.at(-1)!.questionIds, h.block().questionIds, "the last save holds every question");
  assert.deepEqual([...h.enqueued].sort(), ["q1", "q2", "q3", "q4", "q5"]);
  assert.ok(h.slots.every((s) => s.state === "done" && s.statusNote === undefined));
  assert.equal(h.slots[1].repaired, true);
  assert.equal(h.questions.get("q3")?.blockId, "blk1");
  assert.ok(h.activity.some((m) => m === "Slot 1: Checking…"));
  assert.ok(h.activity.some((m) => /^Slot 5: ready \(Fact f5\)/.test(m)));
  assert.ok(h.logs.some((l) => l.level === "info" && /Slot 1: question ready .* tests “concept 1” \(hidden: dx 1\), 2 options, key A/.test(l.msg)));
});

test("a busy provider drops the run to one writer at a time", async () => {
  const h = harness({ plans: 6, delay: 8 });
  let notify: ((e: { provider: string; label: string }) => void) | undefined;
  let unsubscribed = false;
  h.deps.subscribeBusy = (fn) => {
    notify = fn;
    return () => {
      unsubscribed = true;
    };
  };
  let busy = false;
  let active = 0;
  const startedWhileBusy: number[] = [];
  const writeCore = h.deps.writeCore;
  h.deps.writeCore = async (p, f, o) => {
    if (busy) startedWhileBusy.push(active + 1);
    active++;
    try {
      return await writeCore(p, f, o);
    } finally {
      active--;
    }
  };
  const ctrl = new AbortController();
  const running = runCreateSlots(h.run, h.plans, { maxWriters: 3, signal: ctrl.signal, figures: false });
  await tick(2);
  assert.equal(active, 3);
  notify!({ provider: "anthropic", label: "explain:q1" }); // not a writer call: ignored
  notify!({ provider: "anthropic", label: "gen:write slot 2" });
  busy = true;
  notify!({ provider: "anthropic", label: "gen:write slot 3" }); // already at one: no second message
  const r = await running;
  assert.equal(r.ready, 6);
  assert.deepEqual(startedWhileBusy, [1, 1, 1], "the remaining three slots are written one at a time");
  assert.equal(h.activity.filter((m) => /busy/.test(m)).length, 1);
  assert.ok(h.logs.some((l) => l.level === "warn" && /writing 1 question at a time/.test(l.msg)));
  assert.ok(unsubscribed, "the busy observer is removed when the run ends");
});

test("a failed slot is reported without stopping the others", async () => {
  const h = harness({ plans: 4, fail: new Set([3]) });
  const r = await runCreateSlots(h.run, h.plans, { maxWriters: 4, signal: new AbortController().signal, figures: false });
  assert.deepEqual([r.ready, r.failed], [3, 1]);
  assert.equal(h.slots[2].state, "error");
  assert.equal(h.slots[2].error, "provider error on slot 3");
  assert.ok(h.activity.includes("Slot 3 failed: provider error on slot 3"));
  assert.ok(h.logs.some((l) => l.level === "error"));
  assert.ok(!h.block().questionIds.includes("q3"));
});

test("cancelling stops new writes and marks nothing as failed", async () => {
  const h = harness({ plans: 6, delay: 10 });
  const ctrl = new AbortController();
  const running = runCreateSlots(h.run, h.plans, { maxWriters: 2, signal: ctrl.signal, figures: false });
  await tick(3);
  ctrl.abort();
  const r = await running;
  assert.equal(r.aborted, true);
  assert.equal(r.failed, 0);
  assert.equal(h.writes.length, 2, "queued slots never start");
  assert.ok(!h.slots.some((s) => s.state === "error"));
  assert.equal(h.saved.length, 0);
});

test("linked sets save every question and a missing fact fails only its slot", async () => {
  const h = harness({ plans: 2, facts: [fact("f1")] });
  h.plans[0] = plan(1, { format: "abstract" });
  const r = await runCreateSlots(h.run, h.plans, { maxWriters: 2, signal: new AbortController().signal, figures: false });
  assert.deepEqual([r.ready, r.failed], [2, 1]);
  assert.deepEqual(h.block().questionIds, ["q1a", "q1b"]);
  assert.equal(h.enqueued.length, 0, "linked sets come with explanations");
  assert.equal(h.slots[1].error, "Fact no longer exists");
});

const media = (id: string, title = `Figure ${id}`): MediaItem =>
  ({ id, title, caption: "", description: "", kind: "radiology", system: "Cardiovascular", tags: [], origin: "upload", dataUrl: "data:image/png;base64,AAAA", width: 1, height: 1, createdAt: 0 }) as MediaItem;

test("explanation figures are looked up after saving and merged into the stored question", async () => {
  const h = harness({ plans: 2 });
  const attachedTo: { id: string; figure: QuestionImage }[] = [];
  const asked: { index: number; hasQuestion: boolean }[] = [];
  h.deps.pickFigure = async (index, _p, q, _s, onChecked) => {
    asked.push({ index, hasQuestion: !!q });
    onChecked?.();
    onChecked?.();
    return index === 0 ? media("m1", "PV loop") : undefined;
  };
  h.deps.attachFigure = async (id, figure) => {
    attachedTo.push({ id, figure });
    return { ...(question(id) as Question), blockId: "blk1", images: [figure] };
  };
  const r = await runCreateSlots(h.run, h.plans, { maxWriters: 2, signal: new AbortController().signal, figures: true });
  assert.equal(r.figures.length, 2, "one lookup per saved question");
  await Promise.all(r.figures);
  assert.deepEqual(asked.map((a) => a.hasQuestion), [true, true], "explanation lookups get the finished question");
  assert.equal(attachedTo.length, 1);
  assert.equal(attachedTo[0].id, "q1");
  assert.equal(attachedTo[0].figure.placement, "explanation");
  assert.equal(attachedTo[0].figure.mediaId, "m1");
  assert.deepEqual(h.figureProgress, { total: 2, done: 2, attached: 1, checked: 4 });
  assert.equal(h.slots[0].figure, "attached");
  assert.equal(h.slots[1].figure, "none");
  assert.equal(h.questions.get("q1")?.images?.length, 1, "the page sees the merged question");
});

test("no figure lookups without a Vision model, and a failing lookup keeps the question", async () => {
  const h = harness({ plans: 1 });
  let calls = 0;
  h.deps.pickFigure = async () => {
    calls++;
    throw new Error("vision down");
  };
  h.deps.figuresAvailable = () => false;
  let r = await runCreateSlots(h.run, h.plans, { maxWriters: 1, signal: new AbortController().signal, figures: true });
  assert.equal(r.figures.length, 0);
  assert.equal(calls, 0);
  const h2 = harness({ plans: 1 });
  h2.deps.pickFigure = h.deps.pickFigure;
  h2.deps.attachFigure = async () => undefined;
  r = await runCreateSlots(h2.run, h2.plans, { maxWriters: 1, signal: new AbortController().signal, figures: true });
  await Promise.all(r.figures);
  assert.equal(r.ready, 1);
  assert.equal(h2.slots[0].figure, "none");
  assert.ok(h2.logs.some((l) => l.level === "warn" && /Image lookup failed/.test(l.msg)));
});

test("image practice finds the stem exhibit first and passes it to the writer", async () => {
  const h = harness({ plans: 1 });
  h.run.settings = { ...h.run.settings, imagePractice: true };
  const exhibit = media("cxr", "Cardiomegaly radiograph");
  const seenStates: string[] = [];
  const origSlot = h.run.events.slot;
  h.run.events.slot = (i, p) => {
    if (p.state) seenStates.push(p.state);
    origSlot(i, p);
  };
  let attachedToWriter: MediaItem | undefined;
  const writeCore = h.deps.writeCore;
  h.deps.writeCore = async (p, f, o) => {
    attachedToWriter = o.attachedMedia;
    return writeCore(p, f, o);
  };
  h.deps.pickFigure = async (_i, _p, q) => (q ? undefined : exhibit);
  h.deps.attachFigure = async () => assert.fail("no explanation lookup when the stem already has an exhibit");
  const r = await runCreateSlots(h.run, h.plans, { maxWriters: 1, signal: new AbortController().signal, figures: true });
  assert.equal(r.figures.length, 0);
  assert.equal(attachedToWriter?.id, "cxr");
  assert.equal(h.run.slotMedia.get(0)?.id, "cxr");
  assert.equal(h.slots[0].mediaTitle, "Cardiomegaly radiograph");
  assert.deepEqual(seenStates, ["media", "writing", "done"]);
});

test("generated graphs are saved to the Reservoir before the question is stored", async () => {
  const h = harness({ plans: 1 });
  const spec = { kind: "pv_loop", title: "Aortic stenosis PV loop" } as unknown as NonNullable<QuestionImage["graphSpec"]>;
  const writeCore = h.deps.writeCore;
  h.deps.writeCore = async (p, f, o) => {
    const c = await writeCore(p, f, o);
    return { ...c, question: { ...c.question, images: [{ id: "img1", graphSpec: spec }] } };
  };
  h.deps.saveGeneratedGraph = async (s) => (s === spec ? "media_graph_1" : undefined);
  await runCreateSlots(h.run, h.plans, { maxWriters: 1, signal: new AbortController().signal, figures: false });
  assert.equal(h.questions.get("q1")?.images?.[0].mediaId, "media_graph_1");
  assert.ok(h.logs.some((l) => /auto-saved generated SVG \(pv_loop\)/.test(l.msg)));
});

test("retrying one slot appends to the existing block", async () => {
  const h = harness({ plans: 2, fail: new Set([2]) });
  await runCreateSlots(h.run, h.plans, { maxWriters: 2, signal: new AbortController().signal, figures: false });
  assert.deepEqual(h.block().questionIds, ["q1"]);
  h.deps.writeCore = async (p) => ({
    question: question(`q${p.slot}-retry`),
    plan: { ...p, testedConcept: "c", forbiddenBuzzwords: [] },
    gate: { repaired: false, criticRan: false, criticProblems: [] },
  });
  const res = await writeCreateSlot(h.run, h.plans[1], 1, new AbortController().signal);
  assert.equal(res?.questions[0].id, "q2-retry");
  assert.deepEqual(h.block().questionIds, ["q1", "q2-retry"]);
  assert.equal(h.slots[1].state, "done");
  assert.equal(h.slots[1].error, undefined);
});

test("concurrent writers only append IDs from successful storage commits", async () => {
  const h = harness({ plans: 3 });
  let activeSaves = 0;
  const persisted = new Map<string, Question>();
  h.deps.saveBlock = async (b, qs) => {
    assert.equal(++activeSaves, 1);
    try {
      await tick(3);
      assert.ok(qs.every(q => !h.block().questionIds.includes(q.id)), "do not publish IDs before commit");
      if (qs[0]?.id === "q2") throw new Error("storage full");
      for (const q of qs) persisted.set(q.id, q);
      assert.deepEqual(b.questionIds, [...persisted.keys()]);
    } finally {
      activeSaves--;
    }
  };
  const r = await runCreateSlots(h.run, h.plans, { maxWriters: 3, signal: new AbortController().signal, figures: false });
  assert.equal(r.ready, 2);
  assert.equal(r.failed, 1);
  assert.equal(h.slots[1].state, "error");
  assert.deepEqual(h.block().questionIds.sort(), ["q1", "q3"]);
  assert.deepEqual(h.enqueued.sort(), ["q1", "q3"]);
});

test("retrying a subset uses the original slot, figure lookup and writer options", async () => {
  const h = harness({ plans: 3 });
  h.run.settings.imagePractice = true;
  const seen: string[] = [];
  const write = h.deps.writeCore;
  h.deps.writeCore = (p, f, o) => {
    assert.equal(o.avoidBlock, "avoid recent vignettes");
    assert.equal(o.llmReview, true);
    assert.equal(o.attachedMedia?.id, "figure");
    return write(p, f, o);
  };
  h.deps.pickFigure = async (index, p) => {
    seen.push(`${index}:${p.slot}`);
    return { id: "figure", title: "Test figure" } as MediaItem;
  };
  const result = await runCreateSlots(h.run, [h.plans[2]], {
    maxWriters: 1, signal: new AbortController().signal, figures: true, slotIndices: [2], avoidBlock: "avoid recent vignettes",
  });
  assert.equal(result.ready, 1);
  assert.deepEqual(seen, ["2:3"]);
  assert.equal(h.slots[0].state, "queued");
  assert.equal(h.slots[2].state, "done");
  assert.equal(h.run.slotMedia.get(2)?.id, "figure");
});
