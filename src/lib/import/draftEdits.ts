/** Pure edits on import review drafts. */
import { coerceSystem } from "@/lib/ai/schemas";
import { defaultBlindedCaption, newMediaId, normalizeTags } from "@/lib/media/reservoir";
import { IMPORT_SOURCE_LABELS, type Exam, type ImportSourceKind, type MediaItem, type SourceRef } from "@/lib/types";
import type { DraftFigure, DraftQuestion } from "./build";

/** Joins a question that was split across pages into the one before it. */
export function mergeIntoPrevious(ds: DraftQuestion[], key: string): DraftQuestion[] {
  const i = ds.findIndex((d) => d.key === key);
  if (i <= 0) return ds;
  const a = ds[i - 1];
  const b = ds[i];
  const merged: DraftQuestion = {
    ...a,
    stem: [a.stem, b.leadIn.trim() ? a.leadIn : "", b.stem].filter(Boolean).join("\n\n"),
    leadIn: b.leadIn || a.leadIn,
    choices: b.choices.length ? b.choices : a.choices,
    correct: b.correct ?? a.correct,
    explanation: [a.explanation, b.explanation].filter(Boolean).join("\n\n") || undefined,
    figures: [...a.figures, ...b.figures],
    sourcePage: a.sourcePage ?? b.sourcePage,
    endPage: Math.max(a.endPage ?? a.sourcePage ?? 0, b.endPage ?? b.sourcePage ?? 0) || undefined,
    sourceImages: a.sourceImages || b.sourceImages ? [...new Set([...(a.sourceImages ?? []), ...(b.sourceImages ?? [])])] : undefined,
    partial: false,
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
