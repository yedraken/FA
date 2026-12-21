/**
 * Stages 2–4 of Create: plan the slots, write the questions and attach figures.
 *
 * generateBlock assigns each slot a fact, style, format and difficulty (no AI call), saves an empty block, then
 * runs the writers through lib/jobs/createRunner (several at a time, backing off when the provider is busy).
 * Questions are saved as they finish; explanations and verified figures follow in the background. Progress and
 * the activity log go to the Create session, so a run keeps going if you leave the page.
 * retryFailedSlots re-runs failed slots of the finished block; startBlock saves the final question order.
 */
import { economy } from "@/lib/ai/economy";
import { loadAntiRepetitionBlock } from "@/lib/ai/antiRepetition";
import { activeAiConfig, helperAiConfig, imageAiConfig } from "@/lib/ai/client";
import { assignDifficultyTiers } from "@/lib/ai/difficulty";
import { detachExplanationLog, enqueueExplanations, explanationQueueStats, explanationsDrained, EXPLANATION_READY_EVENT, setExplanationCap } from "@/lib/ai/explanationQueue";
import { writeCoreItem } from "@/lib/ai/pipeline";
import { addBusyObserver, aiParallelism, getParallelOverride } from "@/lib/ai/providers";
import { slotFact, type BlueprintPlan } from "@/lib/ai/schemas";
import { directBlueprint, write as writeOne } from "@/lib/ai/service";
import { getQuestions, saveBlockWithQuestions, updateOne } from "@/lib/db/qbankDb";
import { startImportLog, type RunLogger } from "@/lib/import/importLog";
import { runCreateSlots, type CreateRun } from "@/lib/jobs/createRunner";
import { getCreateRuntime, getCreateState, updateCreateState, upsertBackgroundJob } from "@/lib/jobs/jobStore";
import { allowed, preferred } from "@/lib/media/clinicalImages";
import { embeddingConfig, embeddingRerank, getEmbeddingRerank } from "@/lib/media/embeddings";
import { bumpFigureProgress, figureProgressText, pickVerifiedFigure, withFigure, type FigureProgress, type FigureTarget } from "@/lib/media/figurePicker";
import { renderGraphSvg } from "@/lib/media/graphEngine";
import { findVerifiedOnlineImageForQuestion } from "@/lib/media/onlineSearch";
import { getMedia, newMediaId, normalizeTags, saveMedia, triageImageForQuestion } from "@/lib/media/reservoir";
import { figureText } from "@/lib/media/semantic";
import { svgToDataUrl } from "@/lib/media/svgPrimitives";
import type { BigIdeasBriefData, Block, BlockSettings, Exam, ExtractedFact, MediaItem, Question } from "@/lib/types";
import { uid } from "@/lib/util/id";
import { setBpProgress, setGeneratedMap, setGenError, setGenLog, setGenStartedAt, setGenStatus, setOpenSlots, setPhase, setSlots } from "./session";

/** The current generation run's log (module-level: generation keeps running if you leave the page). */
const genLogRef: { current: RunLogger | null } = { current: null };

/** The Media Reservoir items the page has loaded; generation reads it and adds what it saves or finds online. */
export interface MediaPool {
  items: () => MediaItem[];
  add: (m: MediaItem) => void;
}

type MediaContext = { pool: MediaItem[]; usedIds: Set<string>; usedRefs: Set<string> };

/** Status line + the last 30 entries of the live activity log. */
const pushLog = (msg: string) => {
  setGenStatus(msg);
  const now = new Date();
  const t = now.toTimeString().slice(0, 8);
  setGenLog((prev) => [...prev.slice(-30), { t, msg }]);
};

// Without a completed question only explicit image-interpretation practice is eligible.
const pickMedia = async (
  plan: BlueprintPlan, index: number, signal: AbortSignal, ctx: MediaContext, settings: BlockSettings, pool: MediaPool, question?: Question, onChecked?: () => void,
): Promise<MediaItem | undefined> => {
  const { facts } = getCreateState();
  const fact = slotFact(plan, facts);
  if (!fact || signal.aborted || !imageAiConfig()) return;
  const target = {
    title: fact.title, fact: fact.fact, system: fact.system,
    hiddenDiagnosis: plan.hiddenDiagnosis, testedConcept: plan.testedConcept || fact.title,
    stem: question?.stem, leadIn: question?.leadIn,
    correctText: question?.choices.find(c => c.id === question.correctChoiceId)?.text,
  };
  const books = preferred();
  const embedding = getEmbeddingRerank() ? embeddingConfig() : null;
  const picked = await pickVerifiedFigure(
    { ...target, imageQuery: plan.imageQuery },
    ctx,
    {
      placement: question ? "explanation" : "stem",
      useReservoir: settings.useReservoirImages !== false,
      searchOnline: !!settings.autoSearchOnlineImages,
      allow: (m) => allowed(m, books),
    },
    {
      loadMedia: (id) => getMedia(id),
      triage: (dataUrl, title, t, sig) => triageImageForQuestion(dataUrl, title, t, sig, { source: "create" }),
      searchOnline: (t, c, sig) =>
        findVerifiedOnlineImageForQuestion(t, {
          existingPool: c.pool, usedMediaIds: c.usedIds, usedRefs: c.usedRefs,
          preferStem: false, verifyWithVision: true, signal: sig,
        }),
      log: (msg) => pushLog(`Slot ${index + 1}: ${msg}`),
      ...(embedding
        ? {
            rerank: (t: FigureTarget, shortlist: MediaItem[], sig: AbortSignal) =>
              embeddingRerank([t.hiddenDiagnosis, t.testedConcept, t.title, t.fact].filter(Boolean).join(" · "), shortlist, figureText, { cfg: embedding, signal: sig }),
          }
        : {}),
      onVerdict: (m, v, ok) => {
        onChecked?.();
        if (ok && v) pushLog(`Slot ${index + 1}: accepted ${m.title} (${v.placement}${typeof v.total === "number" ? `, ${v.total}/100` : ""})`);
      },
    },
    signal,
  );
  if (!picked || signal.aborted) return;
  if (picked.via === "online") pool.add(picked.media);
  const title = question ? "Explanation: " + picked.media.title : picked.media.title;
  setSlots(prev => prev.map((x, i) => i === index ? { ...x, mediaTitle: title } : x));
  return { ...picked.media, caption: picked.caption };
};

/** Verified explanation figures found in the background: session progress plus the app-wide job entry. */
const bumpFigures = (d: Partial<FigureProgress>) => {
  updateCreateState((p) => ({ ...p, figureProgress: bumpFigureProgress(p.figureProgress, d) }));
  const fp = getCreateState().figureProgress;
  if (fp)
    upsertBackgroundJob({
      id: "create:figures",
      kind: "create",
      title: "Verified explanation figures",
      detail: figureProgressText(fp),
      status: fp.done < fp.total ? "running" : "done",
      href: "/create/",
      done: fp.done,
      total: fp.total,
    });
};

/**
 * The run itself lives in lib/jobs/createRunner.ts; this wires it to the AI writers, the database and the create
 * session store (so progress survives switching tabs). Figure lookups need the run's media context.
 */
const makeRun = (runSettings: BlockSettings, pool: MediaPool, mediaCtx?: MediaContext | null): CreateRun => ({
  deps: {
    writeCore: (plan, fact, o) => writeCoreItem(activeAiConfig(), plan, fact, { ...o, blindCfg: helperAiConfig() }),
    writeLinked: (plan, fact, o) => writeOne(plan, fact, o.llmReview, o),
    saveBlock: (b, qs) => saveBlockWithQuestions(b, qs),
    enqueueExplanations: (ids) => {
      if (economy()) {
        if (ids.length) pushLog("Economy mode: explanations will generate on demand when you submit each question.");
        return;
      }
      enqueueExplanations(ids, genLogRef.current, { firstAid: runSettings.faExplanationFigures !== false, online: !!runSettings.onlineExplanationImages });
    },
    saveGeneratedGraph: async (gSpec, fact, q) => {
      const gTitle = (gSpec.title || gSpec.caption || `${fact.title} (${gSpec.kind})`).slice(0, 110);
      if (pool.items().some((m) => m.graphSpec?.kind === gSpec.kind && m.title.toLowerCase() === gTitle.toLowerCase())) return undefined;
      const savedGraph = await saveMedia({
        id: newMediaId(),
        title: gTitle,
        caption: gSpec.caption || gSpec.title || "Quantitative exhibit",
        description: `${fact.title} — auto-generated ${gSpec.kind} vector exhibit`,
        kind: gSpec.kind === "ecg" ? "ecg" : gSpec.kind === "membrane_transport" || gSpec.kind === "metabolic_cycle" || gSpec.kind === "feedback_axis" ? "diagram" : "graph",
        system: q.system,
        tags: normalizeTags([gSpec.kind, ...fact.title.split(/\s+/), q.system]),
        origin: "generated_graph",
        sourceRef: "Auto-generated during block creation",
        dataUrl: svgToDataUrl(renderGraphSvg(gSpec)),
        width: 640,
        height: 420,
        graphSpec: gSpec,
        createdAt: Date.now(),
      });
      pool.add(savedGraph);
      return savedGraph.id;
    },
    ...(mediaCtx ? { pickFigure: (index: number, plan: BlueprintPlan, question: Question | undefined, signal: AbortSignal, onChecked?: () => void) => pickMedia(plan, index, signal, mediaCtx, runSettings, pool, question, onChecked) } : {}),
    attachFigure: async (questionId, figure) => {
      const next = await updateOne("questions", questionId, (cur) => withFigure(cur, figure));
      // Open exam screens merge question updates from this event (same path as background explanations).
      if (next) window.dispatchEvent(new CustomEvent(EXPLANATION_READY_EVENT, { detail: next }));
      return next;
    },
    figuresAvailable: () => !!imageAiConfig(),
    subscribeBusy: addBusyObserver,
  },
  events: {
    slot: (index, patch) => setSlots((prev) => prev.map((x, i) => (i === index ? { ...x, ...patch } : x))),
    activity: pushLog,
    questions: (qs) =>
      setGeneratedMap((prev) => {
        const next = { ...prev };
        for (const q of qs) next[q.id] = q;
        return next;
      }),
    saved: (block) => {
      const after = getCreateState();
      const readyNow = after.slots.reduce((n, s) => n + (s.questionIds?.length ?? 0), 0);
      upsertBackgroundJob({
        id: "create",
        kind: "create",
        title: `Generating ${block.title}`,
        detail: `${readyNow}/${after.slots.length} Qs ready…`,
        status: "running",
        href: "/create/",
        done: readyNow,
        total: after.slots.length,
      });
    },
    figureProgress: bumpFigures,
    figuresStopped: () => upsertBackgroundJob({ id: "create:figures", kind: "create", title: "Verified explanation figures", detail: "Stopped", status: "done", href: "/create/" }),
  },
  getBlock: () => getCreateState().block!,
  setBlock: (b) => updateCreateState({ block: b }),
  getFact: (plan) => slotFact(plan, getCreateState().facts),
  settings: runSettings,
  slotMedia: getCreateRuntime().slotMedia,
  log: genLogRef.current,
});

export interface GenerateInput {
  exam: Exam;
  /** Facts after the Big Ideas brief (if any) was applied. */
  plannedFacts: ExtractedFact[];
  bigIdeasBrief: BigIdeasBriefData | null;
  reviewFirst: boolean;
  pool: MediaPool;
}

export const generateBlock = async ({ exam, plannedFacts, bigIdeasBrief, reviewFirst, pool }: GenerateInput) => {
  const { settings, blockTitle, sourceTitle, sourceId, pinnedMedia } = getCreateState();
  const rt = getCreateRuntime();
  if (["writing", "blueprint"].includes(getCreateState().phase)) return;
  rt.abortCtrl?.abort();
  rt.avoidBlock = undefined;
  rt.figureContext = null;
  updateCreateState({ figureProgress: null, block: null, slots: [], phase: "writing" });
  setGenError(null);
  setGenLog([]);
  setGeneratedMap({});
  setOpenSlots(new Set());
  const now = Date.now();
  setGenStartedAt(now);
  setBpProgress(null);

  const ctrl = new AbortController();
  rt.abortCtrl = ctrl;

  const selectedFacts = plannedFacts.filter((f) => f.selected);
  const runSettings: BlockSettings = { ...settings, exam };

  // Slots (fact, style, format, patient hint, angle) are assigned by the app — no planning call. The writer plans
  // each item inline as the first part of its reply.
  // Tiers are dealt per knowledge-depth group, so niche pearls aren't automatically the Challenge questions.
  const plans = assignDifficultyTiers(directBlueprint(selectedFacts, runSettings), runSettings);
  const block: Block = {
    id: uid("blk"),
    title: blockTitle.trim() || sourceTitle || "Untitled block",
    createdAt: now,
    questionIds: [],
    settings: runSettings,
    readiness:bigIdeasBrief??undefined,
    reviewFirst:reviewFirst && runSettings.mode==="tutor",
    sourceId: sourceId ?? undefined,
    kind: "generated",
    exam,
  };
  try {
    await saveBlockWithQuestions(block, []);
  } catch (error) {
    if (rt.abortCtrl !== ctrl) return;
    const msg = `Could not save the block: ${(error as Error).message}`;
    setGenError(msg);
    upsertBackgroundJob({ id: "create", kind: "create", title: "Generation error", detail: msg, status: "error", href: "/create/" });
    setPhase("idle");
    return;
  }
  if (rt.abortCtrl !== ctrl) return;
  if (ctrl.signal.aborted) {
    setPhase("idle");
    return;
  }
  updateCreateState({ block });

  const main = activeAiConfig();
  const helper = helperAiConfig();
  const reader = imageAiConfig();
  // Writers: your Settings override if you set one; otherwise start at 3 (even for providers whose safe default is
  // 1, like DeepSeek) and drop to 1 at a time the moment the provider says it's busy.
  const parallelOverride = getParallelOverride();
  const MAX_WRITERS = parallelOverride ?? Math.max(1, Math.min(4, Math.max(3, aiParallelism(main.provider))));
  const log = startImportLog(`${plans.length} question(s) — ${block.title}`, "generate");
  genLogRef.current = log;
  log.info(
    `Models: writer & critic ${main.provider}/${main.model} · explanations ${helper.provider}/${helper.model} · images ${reader ? `${reader.provider}/${reader.model}` : "none"}`,
    {
      exam,
      count: plans.length,
      uworldPercent: runSettings.uworldPercent,
      nichePercent: runSettings.nichePercent,
      progression: runSettings.progression ?? "big_first",
      formats: runSettings.formats,
      criticOnEveryItem: runSettings.llmReview,
      reservoirImages: runSettings.useReservoirImages !== false,
      onlineImages: !!runSettings.autoSearchOnlineImages,
      graphs: runSettings.generateGraphs !== false,
      writersAtOnce: MAX_WRITERS,
    },
  );
  log.info(
    `Slots assigned (no AI): ${plans.length} from ${selectedFacts.length} fact(s)`,
    plans.map((p) => `#${p.slot} ${p.style}/${p.format}/${p.granularity}${p.difficultyTier ? `/${p.difficultyTier}` : ""}${p.task ? `/${p.task}` : ""} · ${slotFact(p, selectedFacts)?.title.slice(0, 60) ?? "?"}${p.angle ? ` · angle: ${p.angle}` : ""}`).join("\n"),
  );

  upsertBackgroundJob({
    id: "create",
    kind: "create",
    title: `Generating ${block.title}`,
    detail: `0/${plans.length} Qs…`,
    status: "running",
    href: "/create/",
    done: 0,
    total: plans.length,
  });

  const mediaMap = new Map<number, MediaItem>();
  const usedIds = new Set<string>();
  const usedRefs = new Set<string>();
  pinnedMedia.forEach((m, idx) => {
    if (idx < plans.length) {
      mediaMap.set(idx, m);
      usedIds.add(m.id);
      if (m.sourceRef) usedRefs.add(m.sourceRef);
    }
  });
  rt.slotMedia = mediaMap;
  const mediaCtx = { pool: [...pool.items()], usedIds, usedRefs };
  rt.figureContext = mediaCtx;

  setSlots(plans.map((plan, idx) => ({ plan, state: "queued", mediaTitle: mediaMap.get(idx)?.title })));

  const failedExplBefore = explanationQueueStats().failed;
  setExplanationCap(1);
  const run = makeRun(runSettings, pool, mediaCtx);

  try {
    setPhase("writing");
    const avoidBlock = await loadAntiRepetitionBlock({
      exam,
      systems: Array.from(new Set(selectedFacts.map((f) => f.system))),
      topicKeywords: selectedFacts.slice(0, 8).map((f) => f.title),
    });
    if (rt.abortCtrl !== ctrl) return;
    rt.avoidBlock = avoidBlock;
    if (avoidBlock) log.info("Anti-repetition memory loaded from existing QBank to keep vignettes fresh.");
    pushLog(`Writing ${plans.length} question(s), ${MAX_WRITERS} at a time — explanations follow in the background…`);
    await runCreateSlots(run, plans, {
      maxWriters: MAX_WRITERS,
      signal: ctrl.signal,
      avoidBlock,
      figures: runSettings.useReservoirImages !== false || !!runSettings.autoSearchOnlineImages,
    });
    if (rt.abortCtrl !== ctrl) return;
    const finalReady = getCreateState().slots.reduce((n, s) => n + (s.questionIds?.length ?? 0), 0);
    const failedN = getCreateState().slots.filter((s) => s.state === "error").length;
    if (!ctrl.signal.aborted) {
      const econ = economy();
      pushLog(
        econ
          ? "All questions written — start the block. Economy mode will generate each explanation when you submit."
          : "All questions written — you can start the block. Explanations are still being written in the background.",
      );
      log.step(`Questions ready: ${finalReady}${failedN ? `, ${failedN} slot(s) failed` : ""} in ${((Date.now() - now) / 1000).toFixed(1)}s${econ ? " (explanations on demand)" : " — explanations continue in the background"}`);
      upsertBackgroundJob({
        id: "create",
        kind: "create",
        title: `Ready: ${block.title}`,
        detail: econ ? `${finalReady} question(s) ready — explanations on demand` : `${finalReady} question(s) ready — explanations being written`,
        status: "done",
        href: "/create/",
        done: finalReady,
        total: plans.length,
      });
    }
    setPhase("done");
    setExplanationCap(null);
    if (!ctrl.signal.aborted) {
      await explanationsDrained();
      const st = explanationQueueStats();
      const runFailed = Math.max(0, st.failed - failedExplBefore);
      detachExplanationLog(log);
      log.end("done", `${finalReady} question(s) in ${((Date.now() - now) / 1000).toFixed(1)}s including explanations${runFailed ? ` · ${runFailed} explanation(s) failed (they retry when you open the question)` : ""}`);
    } else log.end("cancelled");
  } catch (e) {
    if (rt.abortCtrl !== ctrl) return;
    setExplanationCap(null);
    if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
      const msg = (e as Error).message;
      setGenError(msg);
      pushLog(`Error: ${msg}`);
      log.error(msg);
      log.end("error", msg);
      upsertBackgroundJob({ id: "create", kind: "create", title: "Generation error", detail: msg, status: "error", href: "/create/" });
    }
    setPhase(getCreateState().block ? "done" : "idle");
  }
};

/** Re-runs failed slots (all of them, or the given indices) of the finished block. */
export const retryFailedSlots = async (pool: MediaPool, indices?: number[]) => {
  const { block, phase, slots } = getCreateState();
  if (!block || phase !== "done") return;
  const failedIdx = (indices ?? slots.map((_, i) => i)).filter((i) => slots[i]?.state === "error");
  if (!failedIdx.length) return;
  const ctrl = new AbortController();
  const rt = getCreateRuntime();
  rt.abortCtrl = ctrl;
  const runSettings = block.settings;
  setGenStartedAt(Date.now());
  setPhase("writing");
  try {
    const result = await runCreateSlots(makeRun(runSettings, pool, rt.figureContext), failedIdx.map((i) => slots[i].plan), {
      slotIndices: failedIdx,
      signal: ctrl.signal,
      maxWriters: failedIdx.length === 1 ? 1 : Math.max(1, Math.min(3, aiParallelism(activeAiConfig().provider))),
      figures: runSettings.useReservoirImages !== false || !!runSettings.autoSearchOnlineImages,
      avoidBlock: rt.avoidBlock,
    });
    if (rt.abortCtrl === ctrl && !result.aborted) {
      upsertBackgroundJob({ id: "create", kind: "create", title: `Retry: ${block.title}`, detail: `${result.ready} question(s) saved${result.failed ? ` · ${result.failed} slot(s) still failed` : ""}`, status: result.failed ? "error" : "done", href: "/create/" });
    }
  } finally {
    if (rt.abortCtrl === ctrl) setPhase("done");
  }
};

/** Saves the block with its questions in slot order and returns its id (to open it in the exam). */
export const startBlock = async (): Promise<string | null> => {
  const block = getCreateState().block;
  if (!block) return null;
  // Re-read questions so the saved block order matches slot order.
  const done = getCreateState().slots.flatMap((s) => s.questionIds ?? []);
  const qs = await getQuestions(done);
  await saveBlockWithQuestions({ ...block, questionIds: qs.map((q) => q.id) }, []);
  return block.id;
};
