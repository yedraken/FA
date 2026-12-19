// Picks a Vision-verified figure for one question: Reservoir candidates first (ranked semantically, learner
// feedback honoured), then an optional open-licence online search. Dependencies are injected so the selection
// rules run in unit tests without IndexedDB, a network or an AI model. Used by Create Block (stem exhibits for
// image practice, and explanation figures found in the background after a question is saved).

import type { MediaItem, OrganSystem, Question, QuestionImage } from "../types";
import { defaultBlindedCaption, rankReservoirMedia, type ImageTriageResult } from "./reservoir";
import { VERDICT_LABELS } from "./imageStats";

export const CLINICAL_KINDS = ["histology", "radiology", "ecg", "pathology", "dermatology", "microbiology"];

export interface FigureTarget {
  title: string;
  fact: string;
  system?: OrganSystem;
  hiddenDiagnosis?: string;
  testedConcept?: string;
  stem?: string;
  leadIn?: string;
  correctText?: string;
  imageQuery?: string;
}

export interface FigureContext {
  pool: MediaItem[];
  usedIds: Set<string>;
  usedRefs: Set<string>;
}

export interface OnlineFound {
  media: MediaItem;
  visionChecked: boolean;
}

export interface FigurePickerDeps {
  /** Full item (with pixels) for a catalogue entry */
  loadMedia: (id: string) => Promise<MediaItem | undefined>;
  triage: (dataUrl: string, title: string, target: FigureTarget, signal: AbortSignal) => Promise<ImageTriageResult | null>;
  searchOnline?: (target: FigureTarget, ctx: FigureContext, signal: AbortSignal) => Promise<OnlineFound | null>;
  log?: (message: string) => void;
  /** Called once per Vision check (null verdict = the check itself failed) */
  onVerdict?: (media: MediaItem, verdict: ImageTriageResult | null, accepted: boolean) => void;
  /** Optional semantic re-rank of the lexical shortlist (embeddings); failures fall back to the lexical order */
  rerank?: (target: FigureTarget, shortlist: MediaItem[], signal: AbortSignal) => Promise<MediaItem[]>;
}

export interface FigurePickOptions {
  /** "stem" = shown before answering (clinical exhibits only, strict); "explanation" = after answering */
  placement: "stem" | "explanation";
  useReservoir: boolean;
  searchOnline: boolean;
  /** Extra filter (e.g. the learner's preferred textbooks) */
  allow?: (m: MediaItem) => boolean;
  /** Reservoir candidates checked by Vision per question (each check is an API call) */
  maxChecks?: number;
}

export interface PickedFigure {
  media: MediaItem;
  caption: string;
  via: "reservoir" | "online";
}

const eligible = (ctx: FigureContext, m: MediaItem) => !ctx.usedIds.has(m.id) && (!m.sourceRef || !ctx.usedRefs.has(m.sourceRef));

function markUsed(ctx: FigureContext, m: MediaItem) {
  ctx.usedIds.add(m.id);
  if (m.sourceRef) ctx.usedRefs.add(m.sourceRef);
}

export async function pickVerifiedFigure(
  target: FigureTarget,
  ctx: FigureContext,
  opts: FigurePickOptions,
  deps: FigurePickerDeps,
  signal: AbortSignal,
): Promise<PickedFigure | undefined> {
  const forExplanation = opts.placement === "explanation";
  if (opts.useReservoir) {
    const checks = opts.maxChecks ?? 3;
    const shortlist = rankReservoirMedia(
      { ...target, includeTeaching: forExplanation },
      ctx.pool.filter((m) => eligible(ctx, m) && (opts.allow?.(m) ?? true) && (forExplanation || CLINICAL_KINDS.includes(m.kind))),
      ctx.usedIds,
      deps.rerank ? checks * 4 : checks,
    );
    let candidates = shortlist.slice(0, checks);
    if (deps.rerank && shortlist.length > checks) {
      candidates = (await deps.rerank(target, shortlist, signal).catch(() => shortlist)).slice(0, checks);
      if (signal.aborted) return;
    }
    for (const meta of candidates) {
      if (signal.aborted) return;
      const m = meta.dataUrl ? meta : await deps.loadMedia(meta.id);
      if (!m?.dataUrl || !eligible(ctx, m)) continue;
      const v = await deps.triage(m.dataUrl, m.title, target, signal).catch(() => null);
      if (signal.aborted) return;
      const fits = !!v && (forExplanation ? v.placement !== "reject" : v.placement === "stem") && eligible(ctx, m);
      deps.onVerdict?.(m, v, fits);
      if (v && fits) {
        markUsed(ctx, m);
        // Stem exhibits get a generic NBME-style label: a model-written caption could leak the answer.
        return { media: m, caption: forExplanation ? v.blindedCaption || m.title : defaultBlindedCaption(m.kind), via: "reservoir" };
      }
      const why = v ? `${VERDICT_LABELS[v.code ?? "model_rejected"]}: ${v.reason}` : "verification unavailable";
      deps.log?.(`skipped ${m.title} (${why})`);
    }
  }
  if (opts.searchOnline && forExplanation && deps.searchOnline && !signal.aborted) {
    const found = await deps.searchOnline(target, ctx, signal).catch(() => null);
    if (found?.visionChecked && !signal.aborted && !ctx.usedIds.has(found.media.id)) {
      if (!ctx.pool.some((m) => m.id === found.media.id)) ctx.pool.unshift(found.media);
      markUsed(ctx, found.media);
      return { media: found.media, caption: found.media.caption || found.media.title, via: "online" };
    }
  }
  return undefined;
}

// ---------- Background attach helpers (pure, unit-tested) ----------

export interface FigureProgress {
  /** Questions queued for a figure */
  total: number;
  /** Questions whose lookup finished */
  done: number;
  /** Questions that got a figure */
  attached: number;
  /** Individual images inspected by Vision */
  checked?: number;
}

export function bumpFigureProgress(cur: FigureProgress | null | undefined, d: Partial<FigureProgress>): FigureProgress {
  const base = cur ?? { total: 0, done: 0, attached: 0, checked: 0 };
  return {
    total: base.total + (d.total ?? 0),
    done: base.done + (d.done ?? 0),
    attached: base.attached + (d.attached ?? 0),
    checked: (base.checked ?? 0) + (d.checked ?? 0),
  };
}

export function figureProgressText(fp: FigureProgress): string {
  const checked = fp.checked ? ` · ${fp.checked} image${fp.checked === 1 ? "" : "s"} checked` : "";
  return fp.done < fp.total
    ? `Finding verified explanation figures: ${fp.done}/${fp.total} questions${checked} · ${fp.attached} attached`
    : `${fp.attached} of ${fp.total} questions got a verified figure${checked}`;
}

export function explanationFigure(m: MediaItem, id: string): QuestionImage {
  return {
    id,
    mediaId: m.id,
    ...(m.graphSpec ? { graphSpec: m.graphSpec } : {}),
    caption: m.caption || m.title,
    attribution: m.attribution,
    sourceRef: m.sourceRef,
    placement: "explanation",
  };
}

/** Read-modify-write step for updateOne(): undefined = leave the stored question alone */
export function withFigure(cur: Question | undefined, figure: QuestionImage): Question | undefined {
  if (!cur || cur.images?.some((im) => im.mediaId === figure.mediaId)) return undefined;
  return { ...cur, images: [...(cur.images ?? []), figure] };
}
