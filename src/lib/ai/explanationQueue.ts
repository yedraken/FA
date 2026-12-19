// Background explanation writer for question-first generation. Questions are saved playable with
// explanationStatus "pending"; this queue writes their explanations (helper model if set) and saves them.
// The exam view can bump the question on screen to the front, or start one that was left pending after a restart.

import { getOne, putOne, updateOne } from "../db/qbankDb";
import type { Question } from "../types";
import { helperAiConfig, hasKey } from "./client";
import { writeExplanationFor } from "./pipeline";
import { aiParallelism } from "./providers";
import type { RunLogger } from "../import/importLog";
import { findExplanationFigures, type ExplanationFigureOptions } from "../media/explanationFigures";

export const EXPLANATION_READY_EVENT = "fa-qbank:explanation-ready";

interface Job {
  id: string;
  waiters: { resolve: (q: Question | undefined) => void }[];
}

/** Explanation-figure options per question (from the block's settings). */
const figureOpts = new Map<string, ExplanationFigureOptions>();

const queue: Job[] = [];
const running = new Map<string, Job>();
const drainWaiters: (() => void)[] = [];
let log: RunLogger | null = null;
let done = 0;
let failed = 0;

function emit(q: Question) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EXPLANATION_READY_EVENT, { detail: q }));
}

let cap: number | null = null;
/** While questions are still being written, explanations are kept to 1 at a time so they don't slow the writers. */
export function setExplanationCap(n: number | null) {
  cap = n;
  pump();
}

function limit(): number {
  const base = Math.max(1, Math.min(3, aiParallelism(helperAiConfig().provider)));
  return cap != null ? Math.min(base, cap) : base;
}

async function run(job: Job) {
  running.set(job.id, job);
  let result: Question | undefined;
  try {
    const q = await getOne("questions", job.id);
    if (!q || q.explanationStatus !== "pending") {
      result = q;
    } else {
      const cfg = helperAiConfig();
      const r = await writeExplanationFor(cfg, q);
      // re-read so edits made meanwhile (notes, tags, flags) aren't lost
      const latest = (await getOne("questions", job.id)) ?? q;
      const { explanationBrief: _b, explanationError: _e, ...rest } = latest;
      void _b;
      void _e;
      // Figures for the explanation (First Aid page / online) — added after the text, never blocking it.
      const settings = figureOpts.has(job.id) ? undefined : (await getOne("blocks",q.blockId))?.settings;
      const fo = figureOpts.get(job.id) ?? (settings ? {firstAid:settings.faExplanationFigures!==false,online:!!settings.onlineExplanationImages && !q.images?.some(i=>i.placement==="explanation")} : undefined);
      let extraImages: Question["images"] = [];
      // A verified figure may have been attached in the background meanwhile; then skip the online search.
      const hasExplFigure = !!latest.images?.some((i) => i.placement === "explanation");
      const effective = fo ? { ...fo, online: fo.online && !hasExplFigure } : undefined;
      if (effective && (effective.firstAid || effective.online)) {
        extraImages = await findExplanationFigures({ ...latest, explanation: r.explanation }, effective, log).catch(() => []);
      }
      figureOpts.delete(job.id);
      const newFlags = [
        ...r.problems.map((p) => `⚠ ${p}`),
        ...(r.keyConcern ? [`⚠ Explanation writer questions the key: ${r.keyConcern}`] : []),
      ];
      // Atomic merge with whatever is stored now (figures attached or removed while this was being written).
      const merged = await updateOne("questions", job.id, (cur) => {
        const base = cur ?? latest;
        const { explanationBrief: _b2, explanationError: _e2, ...restNow } = base;
        void _b2;
        void _e2;
        const have = new Set((base.images ?? []).map((i) => i.mediaId || i.assetId || i.id));
        const add = (extraImages ?? []).filter((i) => !have.has(i.mediaId || i.assetId || i.id));
        return {
          ...restNow,
          ...(add.length ? { images: [...(base.images ?? []), ...add] } : {}),
          explanation: r.explanation,
          explanationStatus: "generated",
          qualityFlags: [...(base.qualityFlags ?? []), ...newFlags],
        };
      });
      result = merged ?? { ...rest, explanation: r.explanation, explanationStatus: "generated", qualityFlags: [...(latest.qualityFlags ?? []), ...newFlags] };
      if (!merged) await putOne("questions", result);
      done++;
      log?.info(`Explanation written for ${q.id} (${q.sourceFact.title.slice(0, 50)}) by ${cfg.provider}/${cfg.model}${r.problems.length ? ` — ${r.problems.join(" ")}` : ""}${r.keyConcern ? ` — key concern: ${r.keyConcern}` : ""}`);
      emit(result);
    }
  } catch (e) {
    failed++;
    const msg = (e as Error).message;
    log?.error(`Explanation for ${job.id} failed: ${msg}`);
    const q = await getOne("questions", job.id).catch(() => undefined);
    if (q && q.explanationStatus === "pending") {
      result = { ...q, explanationError: msg.slice(0, 300) };
      await putOne("questions", result).catch(() => {});
      emit(result);
    }
  } finally {
    running.delete(job.id);
    job.waiters.forEach((w) => w.resolve(result));
    pump();
  }
}

function pump() {
  while (running.size < limit() && queue.length) void run(queue.shift()!);
  if (!running.size && !queue.length) {
    drainWaiters.splice(0).forEach((f) => f());
  }
}

/** Queue explanations for these questions (in order). */
export function enqueueExplanations(ids: string[], logger?: RunLogger | null, figures?: ExplanationFigureOptions) {
  if (logger) log = logger;
  if (figures) for (const id of ids) figureOpts.set(id, figures);
  for (const id of ids) {
    if (running.has(id) || queue.some((j) => j.id === id)) continue;
    queue.push({ id, waiters: [] });
  }
  pump();
}

/** Write this question's explanation now (front of the queue). Resolves with the updated question. */
export function ensureExplanation(id: string): Promise<Question | undefined> {
  if (!hasKey()) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const r = running.get(id);
    if (r) {
      r.waiters.push({ resolve });
      return;
    }
    const i = queue.findIndex((j) => j.id === id);
    const job = i >= 0 ? queue.splice(i, 1)[0] : { id, waiters: [] };
    job.waiters.push({ resolve });
    queue.unshift(job);
    pump();
  });
}

/** Resolves when nothing is queued or running. */
export function explanationsDrained(): Promise<void> {
  if (!running.size && !queue.length) return Promise.resolve();
  return new Promise((r) => drainWaiters.push(r));
}

export function explanationQueueStats() {
  return { queued: queue.length, running: running.size, done, failed };
}

export function detachExplanationLog(l: RunLogger) {
  if (log === l) log = null;
}
