// Turns reviewed parsed questions into Question records + figure assets + blocks.

import type { Asset, Block, BlockSection, Exam, GraphSpec, ImportSourceKind, Question, QuestionImage, SourceRef } from "../types";
import { IMPORT_SOURCE_LABELS } from "../types";
import { uid } from "../util/id";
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
}

export interface DraftQuestion extends Omit<ParsedQuestion, "figures"> {
  key: string;
  figures: DraftFigure[];
  include: boolean;
  partial?: boolean;
}

export function toDraft(p: ParsedQuestion & { partial?: boolean }): DraftQuestion {
  return {
    ...p,
    key: uid("d_"),
    include: !p.partial,
    figures: (p.figures ?? []).map((f) => ({ id: uid("f_"), sourceIndex: f.imageIndex, bbox: f.bbox, caption: f.caption })),
  };
}

/** Re-checks a draft after edits in the review screen. */
export function validateDraft(d: DraftQuestion): string[] {
  const w: string[] = [];
  if (!d.stem.trim() && !d.leadIn.trim()) w.push("Empty question.");
  if (!d.leadIn.trim()) w.push("No lead-in question.");
  if (d.choices.length < 2) w.push("Fewer than 2 options.");
  if (d.choices.some((c) => !c.text.trim())) w.push("An option is empty.");
  if (!d.correct) w.push("No answer key.");
  else if (!d.choices.some((c) => c.id === d.correct)) w.push("Answer key letter isn't an option.");
  if (d.partial) w.push("Cut off at a page/screenshot edge — check or merge.");
  if (d.figures.some((f) => !f.dataUrl && !f.graphSpec && !f.mediaId)) w.push("Figure not cropped yet.");
  return w;
}

export interface ImportMeta {
  source: ImportSourceKind;
  form: string;
  exam: Exam;
  sourceRef?: SourceRef;
}

export function buildImported(drafts: DraftQuestion[], meta: ImportMeta, blockId: string): { questions: Question[]; assets: Asset[] } {
  const now = Date.now();
  const assets: Asset[] = [];
  const questions: Question[] = drafts.map((d, i) => {
    const images: QuestionImage[] = [];
    for (const f of d.figures) {
      if (f.graphSpec) {
        images.push({ id: f.id, graphSpec: f.graphSpec, caption: f.caption || f.graphSpec.caption || f.graphSpec.title });
      } else if (f.mediaId) {
        images.push({ id: f.id, mediaId: f.mediaId, caption: f.caption, attribution: f.attribution, sourceRef: f.sourceRef });
      } else if (f.dataUrl) {
        const asset: Asset = { id: uid("img_"), dataUrl: f.dataUrl, width: f.width ?? 0, height: f.height ?? 0, createdAt: now };
        assets.push(asset);
        images.push({ id: f.id, assetId: asset.id, caption: f.caption, attribution: f.attribution, sourceRef: f.sourceRef });
      }
    }
    const exp = d.explanation?.trim();
    const objective = exp?.match(/educational objective\s*:?\s*\n?([^\n]+(?:\n[^\n]+)?)/i)?.[1]?.trim() ?? "";
    return {
      id: uid("q_"),
      blockId,
      createdAt: now + i,
      style: meta.source === "uworld" || meta.source === "amboss" ? "uworld" : "free120",
      format: "vignette",
      granularity: meta.exam === "step2ck" ? "management" : "big_concept",
      system: "Multisystem",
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
        faFactTag: "",
      },
      sourceFact: {
        title: `${IMPORT_SOURCE_LABELS[meta.source]}${meta.form ? ` · ${meta.form}` : ""}${d.number ? ` #${d.number}` : ""}`,
        fact: "",
        ...(meta.sourceRef ? { ref: meta.sourceRef } : {}),
      },
      qualityFlags: [],
      exam: meta.exam,
      origin: "imported",
      importInfo: { source: meta.source, form: meta.form || undefined, number: d.number, externalId: d.externalId },
      images: images.length ? images : undefined,
      sourceExplanation: exp || undefined,
      explanationStatus: exp ? "official" : "none",
    } as Question;
  });
  return { questions, assets };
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
