/**
 * Setters for the Create session. The session lives in jobStore (useCreateSession / getCreateState), so sources,
 * facts and a running generation survive tab switches and leaving the page.
 */
import type { PastedImage } from "@/components/ingestion/ImageDropzone";
import type { PdfPick } from "@/components/ingestion/PdfRangePicker";
import type { SourceSnippet } from "@/components/ingestion/SourceTray";
import { updateCreateState, type CreateSlotStatus } from "@/lib/jobs/jobStore";
import type { BlockSettings, Discipline, ExtractedFact, MediaItem, Question } from "@/lib/types";

export type CreateTab = "text" | "pdf" | "images" | "topic";
type SlotStatus = CreateSlotStatus;

export const setTab = (v: CreateTab) => updateCreateState({ tab: v });
export const setSnippets = (v: SourceSnippet[] | ((p: SourceSnippet[]) => SourceSnippet[])) =>
  updateCreateState((p) => ({ ...p, snippets: typeof v === "function" ? v(p.snippets) : v }));
export const setTopic = (v: string) => updateCreateState({ topic: v });
export const setTopicDiscipline = (v: Discipline | "") => updateCreateState({ topicDiscipline: v });
export const setPdfPick = (v: PdfPick) => updateCreateState({ pdfPick: v });
export const setImages = (v: PastedImage[]) => updateCreateState({ images: v });
export const setExtracting = (v: { done: number; total: number } | null | ((p: { done: number; total: number } | null) => { done: number; total: number } | null)) =>
  updateCreateState((p) => ({ ...p, extracting: typeof v === "function" ? v(p.extracting) : v }));
export const setExtractErrors = (v: string[]) => updateCreateState({ extractErrors: v });
export const setFacts = (v: ExtractedFact[] | ((p: ExtractedFact[]) => ExtractedFact[])) =>
  updateCreateState((p) => ({ ...p, facts: typeof v === "function" ? v(p.facts) : v }));
export const setSourceTitle = (v: string | ((p: string) => string)) =>
  updateCreateState((p) => ({ ...p, sourceTitle: typeof v === "function" ? v(p.sourceTitle) : v }));
export const setSourceId = (v: string | null) => updateCreateState({ sourceId: v });
export const setPinnedMedia = (v: MediaItem[] | ((p: MediaItem[]) => MediaItem[])) =>
  updateCreateState((p) => ({ ...p, pinnedMedia: typeof v === "function" ? v(p.pinnedMedia) : v }));
export const setSettings = (v: BlockSettings | ((p: BlockSettings) => BlockSettings)) =>
  updateCreateState((p) => ({ ...p, settings: typeof v === "function" ? v(p.settings) : v }));
export const setBlockTitle = (v: string | ((p: string) => string)) =>
  updateCreateState((p) => ({ ...p, blockTitle: typeof v === "function" ? v(p.blockTitle) : v }));
export const setPhase = (v: "idle" | "blueprint" | "writing" | "done") => updateCreateState({ phase: v });
export const setGenError = (v: string | null) => updateCreateState({ genError: v });
export const setGenStatus = (v: string) => updateCreateState({ genStatus: v });
export const setGenLog = (v: { t: string; msg: string }[] | ((p: { t: string; msg: string }[]) => { t: string; msg: string }[])) =>
  updateCreateState((p) => ({ ...p, genLog: typeof v === "function" ? v(p.genLog) : v }));
export const setGenStartedAt = (v: number | null) => updateCreateState({ genStartedAt: v });
export const setBpProgress = (v: { done: number; total: number } | null) => updateCreateState({ bpProgress: v });
export const setSlots = (v: SlotStatus[] | ((p: SlotStatus[]) => SlotStatus[])) =>
  updateCreateState((p) => ({ ...p, slots: typeof v === "function" ? v(p.slots) : v }));
export const setGeneratedMap = (v: Record<string, Question> | ((p: Record<string, Question>) => Record<string, Question>)) =>
  updateCreateState((p) => ({ ...p, generatedMap: typeof v === "function" ? v(p.generatedMap) : v }));
export const setOpenSlots = (v: Set<number> | ((p: Set<number>) => Set<number>)) =>
  updateCreateState((p) => {
    const next = typeof v === "function" ? v(new Set(p.openSlots)) : v;
    return { ...p, openSlots: [...next] };
  });
export const setRevealGenAnswers = (v: boolean) => updateCreateState({ revealGenAnswers: v });
