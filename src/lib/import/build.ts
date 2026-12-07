// Turns reviewed parsed questions into Question records + figure assets + blocks.

import { coerceSystem } from "../ai/schemas";
import { defaultBlindedCaption, newMediaId, normalizeTags } from "../media/reservoir";
import type { Asset, Block, BlockSection, Exam, GraphSpec, ImportSourceKind, MediaItem, Question, QuestionImage, SourceRef } from "../types";
import { IMPORT_SOURCE_LABELS } from "../types";
import { uid } from "../util/id";
import { normalizeQuestionTags } from "../util/questionSearch";
import { formatSourceRefLabel } from "../util/sourceRef";
import type { ParsedQuestion } from "./parseText";

export interface DraftFigure {
  id: string;
  /** Source image (screenshot / rendered page) data URL */
  sourceIndex: number;
  bbox?: [number, number, number, number];
  caption?: string;
  /** Cropped result, filled in by the review screen */
  dataUrl?: string;
  width?: number;
  height?: number;
  /** Attached directly from Reservoir, online search, or Graph Studio */
  mediaId?: string;
  graphSpec?: GraphSpec;
  attribution?: string;
  sourceRef?: string;
  /** PDF page this figure was extracted from */
  pdfPage?: number;
  /** Shown with the question (default) or only in the explanation after answering */
  placement?: "stem" | "explanation";
  /** false when placement was guessed — flagged in review */
  placementSure?: boolean;
}

export interface DraftQuestion extends Omit<ParsedQuestion, "figures"> {
  key: string;
  figures: DraftFigure[];
  include: boolean;
  partial?: boolean;
}

const OCR_RADIO_CHOICE_RE = /^(?:(?:[0Oo○◯◉●•▪▫☐☑☒]|\(\s*\)|\[\s*\])\s*)+([A-J])\s*[.):\-]\s+/;

/** Strips OCR radio-button artifacts like "0 A. Simple diffusion" or "O B. ..." from option text. */
export function cleanOcrOptionText(text: string): string {
  const cleaned = text.trim().replace(OCR_RADIO_CHOICE_RE, "");
  return cleaned || text.trim();
}

export function toDraft(p: ParsedQuestion & { partial?: boolean }): DraftQuestion {
  return {
    ...p,
    choices: (p.choices ?? []).map((c) => ({ ...c, text: cleanOcrOptionText(c.text) })),
    key: uid("d_"),
    include: !p.partial,
    figures: (p.figures ?? []).map((f) => ({
      id: uid("f_"),
      sourceIndex: f.imageIndex,
      bbox: f.bbox,
      caption: f.caption,
      placement: f.placement ?? "stem",
      placementSure: f.placement != null,
    })),
  };
}

/** Re-checks a draft after edits in the review screen. */
export function validateDraft(d: DraftQuestion): string[] {
  const w: string[] = [];
  if (!d.stem.trim() && !d.leadIn.trim()) w.push("Empty question.");
  if (!d.leadIn.trim()) w.push("No lead-in question.");
  if (d.choices.length < 2) w.push("Fewer than 2 options.");
  if (d.choices.some((c) => !c.text.trim())) w.push("An option is empty.");
  if (d.choices.some((c) => OCR_RADIO_CHOICE_RE.test(c.text.trim()))) w.push("Options have OCR radio/letter artifacts (e.g. '0 A.' / 'O B.').");
  if (/\b0-\s*(?:glucose|galactose|fructose|mannose|ribose|amino|dimer|lactate)\b/i.test(`${d.stem} ${d.leadIn}`)) {
    w.push("Possible OCR typo in stem (e.g. '0-glucose' instead of 'D-glucose').");
  }
  if (!d.correct) w.push("No answer key.");
  else if (d.keySource === "inferred-from-explanation") w.push(`Key ${d.correct} inferred from the explanation — click it to confirm.`);
  else if (!d.choices.some((c) => c.id === d.correct)) w.push("Answer key letter isn't an option.");
  if (d.partial) w.push("Cut off at a page/screenshot edge — check or merge.");
  if (d.figures.some((f) => !f.dataUrl && !f.graphSpec && !f.mediaId)) w.push("Figure not cropped yet.");
  if (d.figures.some((f) => f.placementSure === false)) w.push("Check where each figure belongs (question or explanation).");
  return w;
}

export interface ImportMeta {
  source: ImportSourceKind;
  form: string;
  exam: Exam;
  sourceRef?: SourceRef;
  pageOffset?: number;
  /** Also save extracted/cropped figures into the permanent Media Reservoir */
  saveFiguresToReservoir?: boolean;
}

export function buildImported(
  drafts: DraftQuestion[],
  meta: ImportMeta,
  blockId: string,
): { questions: Question[]; assets: Asset[]; mediaItems: MediaItem[] } {
  const now = Date.now();
  const assets: Asset[] = [];
  const mediaItems: MediaItem[] = [];
  const questions: Question[] = drafts.map((d, i) => {
    const system = d.systemHint ? coerceSystem(d.systemHint, meta.exam) : "Multisystem";
    const topicTitle = `${IMPORT_SOURCE_LABELS[meta.source]}${meta.form ? ` · ${meta.form}` : ""}${d.number ? ` #${d.number}` : ""}`;
    const qRef: SourceRef | undefined = meta.sourceRef
      ? (() => {
          const pdfPage = d.sourcePage ?? meta.sourceRef.pdfPage;
          const printedPage = pdfPage != null && meta.pageOffset ? pdfPage + meta.pageOffset : meta.sourceRef.printedPage;
          const r: SourceRef = {
            ...meta.sourceRef,
            ...(pdfPage != null ? { pdfPage } : {}),
            ...(printedPage != null ? { printedPage } : {}),
          };
          r.label = formatSourceRefLabel(r) || meta.sourceRef.label;
          return r;
        })()
      : undefined;

    const images: QuestionImage[] = [];
    for (const f of d.figures) {
      if (f.graphSpec) {
        images.push({ id: f.id, graphSpec: f.graphSpec, caption: f.caption || f.graphSpec.caption || f.graphSpec.title });
      } else if (f.mediaId) {
        images.push({ id: f.id, mediaId: f.mediaId, caption: f.caption, attribution: f.attribution, sourceRef: f.sourceRef });
      } else if (f.dataUrl) {
        if (meta.saveFiguresToReservoir) {
          const mediaId = newMediaId();
          const figPage = f.pdfPage ?? qRef?.pdfPage;
          const figPrinted = figPage != null && meta.pageOffset ? figPage + meta.pageOffset : qRef?.printedPage;
          const figLabel =
            f.sourceRef ||
            (qRef?.docName && figPage != null ? `${qRef.docName} · PDF p. ${figPage}` : qRef?.label) ||
            topicTitle;
          const caption = f.caption?.trim() || defaultBlindedCaption("other");
          const item: MediaItem = {
            id: mediaId,
            title: (d.topicHint || f.caption || topicTitle).slice(0, 120),
            caption,
            description: (d.educationalObjective || d.topicHint || d.leadIn || topicTitle).slice(0, 320),
            kind: "other",
            system,
            tags: normalizeTags([
              meta.source,
              ...(meta.form ? [meta.form] : []),
              ...(d.topicHint ? d.topicHint.split(/[\s,/-]+/) : []),
              ...(d.systemHint ? [d.systemHint] : []),
            ]),
            origin: qRef?.docId ? "fa_pdf" : "upload",
            // Explanation figures label/annotate the answer — keep them for review, never as a new question's exhibit.
            usage: f.placement === "explanation" ? "teaching" : "exhibit",
            sourceRef: figLabel,
            ...(qRef?.docId
              ? {
                  pdfDocId: qRef.docId,
                  pdfDocName: qRef.docName,
                  pdfPage: figPage,
                  ...(figPrinted != null ? { pdfPrintedPage: figPrinted } : {}),
                }
              : {}),
            dataUrl: f.dataUrl,
            width: f.width ?? 0,
            height: f.height ?? 0,
            createdAt: now + i,
          };
          mediaItems.push(item);
          images.push({ id: f.id, mediaId, caption, attribution: f.attribution, sourceRef: figLabel });
        } else {
          const asset: Asset = { id: uid("img_"), dataUrl: f.dataUrl, width: f.width ?? 0, height: f.height ?? 0, createdAt: now };
          assets.push(asset);
          images.push({ id: f.id, assetId: asset.id, caption: f.caption, attribution: f.attribution, sourceRef: f.sourceRef });
        }
      }
    }

    // Explanation figures stay hidden until the question is answered.
    const placementOf = new Map(d.figures.map((f) => [f.id, f.placement]));
    for (const im of images) if (placementOf.get(im.id) === "explanation") im.placement = "explanation";

    const exp = d.explanation?.trim();
    const objective =
      d.educationalObjective?.trim() ||
      exp?.match(/(?:educational|learning)\s+objective\s*:?\s*\n?([^\n]+(?:\n[^\n]+)?)/i)?.[1]?.trim() ||
      "";
    const initialTags = normalizeQuestionTags([
      meta.source,
      ...(meta.form ? [meta.form] : []),
      ...(d.topicHint ? [d.topicHint] : []),
    ]);

    return {
      id: uid("q_"),
      blockId,
      createdAt: now + i,
      style: meta.source === "uworld" || meta.source === "amboss" ? "uworld" : "free120",
      format: "vignette",
      granularity: meta.exam === "step2ck" ? "management" : "big_concept",
      system,
      yieldTag: "Pathophys",
      stem: d.stem.trim(),
      leadIn: d.leadIn.trim(),
      choices: d.choices.map((c) => ({ id: c.id, text: c.text.trim() })),
      correctChoiceId: d.correct ?? "",
      explanation: {
        walkthrough: exp ?? "",
        comparisonTable: "",
        choiceBreakdown: [],
        educationalObjective: objective,
        faFactTag: d.topicHint ?? "",
      },
      sourceFact: {
        title: topicTitle,
        fact: d.topicHint ?? "",
        ...(qRef ? { ref: qRef } : {}),
      },
      qualityFlags: [],
      exam: meta.exam,
      origin: "imported",
      importInfo: { source: meta.source, form: meta.form || undefined, number: d.number, externalId: d.externalId },
      images: images.length ? images : undefined,
      sourceExplanation: exp || undefined,
      explanationStatus: exp ? "official" : "none",
      ...(initialTags.length ? { tags: initialTags } : {}),
    } as Question;
  });
  return { questions, assets, mediaItems };
}

export function importedBlock(meta: ImportMeta, title: string, questions: Question[], sections: BlockSection[] | undefined, blockId: string, breakMinutes?: number): Block {
  return {
    id: blockId,
    title,
    createdAt: Date.now(),
    questionIds: questions.map((q) => q.id),
    settings: { count: questions.length, uworldPercent: 0, nichePercent: 50, formats: ["vignette"], mode: "timed", llmReview: false, exam: meta.exam },
    kind: "imported",
    exam: meta.exam,
    sections,
    format: sections && sections.length > 1 ? "self_assessment" : "standard",
    breakMinutes,
  };
}
