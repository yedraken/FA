/**
 * Setters for the import session. The session itself lives in jobStore (useImportSession / getImportState), so it
 * survives tab switches and leaving the Import page; these are the only writes the UI and the pipeline make to it.
 */
import type { PastedImage } from "@/components/ingestion/ImageDropzone";
import type { PdfPick } from "@/components/ingestion/PdfRangePicker";
import { updateImportState, type ImportSourceImage } from "@/lib/jobs/jobStore";
import type { ImportSourceKind, SourceRef } from "@/lib/types";
import type { DraftQuestion } from "./build";
import type { ImportManifestDiff, UnassignedMediaItem } from "./v2/types";

export type ImportTab = "text" | "pdf" | "images";

export const setSource = (v: ImportSourceKind) => updateImportState({ source: v });
export const setForm = (v: string) => updateImportState({ form: v });
export const setTab = (v: ImportTab) => updateImportState({ tab: v });
export const setText = (v: string) => updateImportState({ text: v });
export const setPick = (v: PdfPick | ((p: PdfPick) => PdfPick)) =>
  updateImportState((p) => ({ ...p, pick: typeof v === "function" ? v(p.pick) : v }));
export const setExpPagesText = (v: string) => updateImportState({ expPagesText: v });
export const setExpText = (v: string) => updateImportState({ expText: v });
export const setUseAiAssemble = (v: boolean) => updateImportState({ useAiAssemble: v });
export const setShots = (v: PastedImage[]) => updateImportState({ shots: v });
export const setKeyText = (v: string) => updateImportState({ keyText: v });
export const setSources = (v: ImportSourceImage[]) => updateImportState({ sources: v });
export const setDrafts = (v: DraftQuestion[] | ((p: DraftQuestion[]) => DraftQuestion[])) =>
  updateImportState((p) => ({ ...p, drafts: typeof v === "function" ? v(p.drafts) : v }));
export const setUnassignedFigures = (v: UnassignedMediaItem[] | ((p: UnassignedMediaItem[]) => UnassignedMediaItem[])) =>
  updateImportState((p) => ({ ...p, unassignedFigures: typeof v === "function" ? v(p.unassignedFigures) : v }));
export const setComparisonDiff = (v: ImportManifestDiff | null) => updateImportState({ comparisonDiff: v });
export const setBusy = (v: string | null) => updateImportState({ busy: v });
export const setErr = (v: string | null) => updateImportState({ err: v });
export const setImportNote = (v: string | null) => updateImportState({ importNote: v });
export const setPdfSourceRef = (v: SourceRef | undefined) => updateImportState({ pdfSourceRef: v });
export const setPdfPageOffset = (v: number) => updateImportState({ pdfPageOffset: v });
export const setExtractPdfFigs = (v: boolean) => updateImportState({ extractPdfFigs: v });
export const setSaveFigsToReservoir = (v: boolean) => updateImportState({ saveFigsToReservoir: v });
export const setExtractedFigCount = (v: number) => updateImportState({ extractedFigCount: v });
export const setStitchedExpCount = (v: number) => updateImportState({ stitchedExpCount: v });
export const setPresetId = (v: string) => updateImportState({ presetId: v });
export const setPerSection = (v: number) => updateImportState({ perSection: v });
export const setMinutes = (v: number) => updateImportState({ minutes: v });
export const setCombine = (v: boolean) => updateImportState({ combine: v });
export const setTitle = (v: string) => updateImportState({ title: v });
export const setDoTag = (v: boolean) => updateImportState({ doTag: v });
export const setDoExplain = (v: boolean) => updateImportState({ doExplain: v });
export const setSaved = (v: { blocks: { id: string; title: string }[]; reservoirCount: number } | null) => updateImportState({ saved: v });

/** Edit one draft in place. */
export const patchDraft = (key: string, fn: (d: DraftQuestion) => DraftQuestion) =>
  setDrafts((ds) => ds.map((d) => (d.key === key ? fn(d) : d)));
