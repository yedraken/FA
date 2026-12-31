/** Pure edits on import review drafts. */
import { coerceSystem } from "@/lib/ai/schemas";
import { defaultBlindedCaption, newMediaId, normalizeTags } from "@/lib/media/reservoir";
import { IMPORT_SOURCE_LABELS, type Exam, type ImportSourceKind, type MediaItem, type SourceRef } from "@/lib/types";
import { LETTERS } from "@/lib/util/id";
import type { DraftFigure, DraftQuestion } from "./build";

/** Joins a question that was split across pages into the one before it (reconciling split options & explanations). */
export function mergeIntoPrevious(ds: DraftQuestion[], key: string): DraftQuestion[] {
  const i = ds.findIndex((d) => d.key === key);
  if (i <= 0) return ds;
  const a = ds[i - 1];
  const b = ds[i];
  // Reconcile options by union so merging A–B with C–E keeps A–E instead of dropping A–B!
  const choiceMap = new Map(a.choices.map((c) => [c.id, c.text]));
  for (const c of b.choices) {
    const prev = choiceMap.get(c.id);
    if (!prev || (!prev.trim() && c.text.trim()) || c.text.trim().length > prev.trim().length) {
      choiceMap.set(c.id, c.text);
    }
  }
  const mergedChoices = [...choiceMap.entries()]
    .sort((x, y) => LETTERS.indexOf(x[0]) - LETTERS.indexOf(y[0]))
    .map(([id, text]) => ({ id, text }));
  const merged: DraftQuestion = {
    ...a,
    externalId: a.externalId ?? b.externalId,
    stem: [a.stem, b.leadIn.trim() ? a.leadIn : "", b.stem].filter(Boolean).join("\n\n"),
    leadIn: b.leadIn || a.leadIn,
    choices: mergedChoices,
    correct: a.correct ?? b.correct,
    keySource: a.correct ? a.keySource : b.keySource,
    keyConflicts: undefined,
    explanation: [a.explanation, b.explanation].filter(Boolean).join("\n\n") || undefined,
    figures: [...a.figures, ...b.figures],
    sourcePage: a.sourcePage ?? b.sourcePage,
    endPage: Math.max(a.endPage ?? a.sourcePage ?? 0, b.endPage ?? b.sourcePage ?? 0) || undefined,
    sourcePages: a.sourcePages || b.sourcePages ? [...new Set([...(a.sourcePages ?? []), ...(b.sourcePages ?? [])])].sort((x, y) => x - y) : undefined,
    sourceImages: a.sourceImages || b.sourceImages ? [...new Set([...(a.sourceImages ?? []), ...(b.sourceImages ?? [])])].sort((x, y) => x - y) : undefined,
    userLockedFields: [...new Set([...(a.userLockedFields ?? []), ...(b.userLockedFields ?? [])])],
    missingOptionLabels: undefined,
    optionsComplete: mergedChoices.length >= 2,
    partial: false,
    include: true,
  };
  return [...ds.slice(0, i - 1), merged, ...ds.slice(i + 1)];
}

/** A Media Reservoir item for one figure from the review, tagged and linked back to its PDF page when known. */
export function figureMediaItem(
  draft: DraftQuestion,
  fig: DraftFigure & { dataUrl: string },
  ctx: { exam: Exam; source: ImportSourceKind; form: string; pdfSourceRef?: SourceRef; pdfPageOffset: number },
): MediaItem {
  const { exam, source, form, pdfSourceRef, pdfPageOffset } = ctx;
  const sourceLabel = IMPORT_SOURCE_LABELS[source];
  const figPageNum = fig.pdfPage ?? draft.sourcePage ?? pdfSourceRef?.pdfPage;
  const printedPg = figPageNum != null && pdfPageOffset ? figPageNum + pdfPageOffset : pdfSourceRef?.printedPage;
  const system = draft.systemHint ? coerceSystem(draft.systemHint, exam) : "Multisystem";
  const topicTitle = draft.topicHint || fig.caption || `${sourceLabel}${form.trim() ? ` · ${form.trim()}` : ""}${draft.number ? ` #${draft.number}` : ""}`;
  const item: MediaItem = {
    id: newMediaId(),
    title: topicTitle.slice(0, 120),
    caption: (fig.caption || defaultBlindedCaption("other")).trim().slice(0, 120),
    description: (draft.educationalObjective || draft.topicHint || draft.leadIn || topicTitle).slice(0, 320),
    kind: "other",
    system,
    tags: normalizeTags([
      source,
      ...(form.trim() ? [form.trim()] : []),
      ...(draft.topicHint ? draft.topicHint.split(/[\s,/-]+/) : []),
      ...(draft.systemHint ? [draft.systemHint] : []),
    ]),
    origin: pdfSourceRef?.docId ? "fa_pdf" : "upload",
    sourceRef: fig.sourceRef || pdfSourceRef?.label || topicTitle,
    ...(pdfSourceRef?.docId
      ? {
          pdfDocId: pdfSourceRef.docId,
          pdfDocName: pdfSourceRef.docName,
          pdfPage: figPageNum,
          ...(printedPg != null ? { pdfPrintedPage: printedPg } : {}),
        }
      : {}),
    dataUrl: fig.dataUrl,
    width: fig.width ?? 0,
    height: fig.height ?? 0,
    createdAt: Date.now(),
  };
  return item;
}
