/**
 * Shared pieces of the "Find questions" import pipeline: the per-run context, small formatting helpers and the
 * import-session setters. The session lives in jobStore (not in the page), so a run keeps going and its results
 * survive if the user leaves the Import page.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ImagePart } from "@/lib/ai/providers";
import type { RunLogger } from "@/lib/import/importLog";
import type { ParsedQuestion } from "@/lib/import/parseText";
import { upsertBackgroundJob, type ImportSessionState, type ImportSourceImage } from "@/lib/jobs/jobStore";

export type SourceImage = ImportSourceImage;

/** Everything one "Find questions" run shares between its steps. */
export interface ImportRun {
  /** The import settings as they were when the run started. */
  snap: ImportSessionState;
  log: RunLogger;
  signal: AbortSignal;
  /** Shows progress on the button and in the background-jobs list; logs each new kind of step. */
  setStatus: (message: string) => void;
  /** Fixes words still glued together after the local pass (one AI call when a key is set). */
  respace: <T extends ParsedQuestion>(qs: T[]) => Promise<T[]>;
  /** The PDF being imported (set by the PDF reader); used to place figures relative to the answer options. */
  placementPdf: PDFDocumentProxy | null;
  /** Called before failing because an AI key is needed (opens Settings). */
  onMissingKey: () => void;
}

/** Question numbers missing from 1…highest found (only when most questions carry numbers). */
export function missingItemNumbers(nums: (number | undefined)[]): number[] {
  const have = nums.filter((n): n is number => n != null && n > 0 && n < 1000);
  if (have.length < 3 || have.length < nums.length * 0.6) return [];
  const set = new Set(have);
  const max = Math.max(...have);
  const out: number[] = [];
  for (let i = 1; i <= max; i++) if (!set.has(i)) out.push(i);
  return out.length <= max / 2 ? out : [];
}

/** "3, 4, 5, 9" → "3–5, 9" */
export function compactPages(pages: number[]): string {
  const ps = [...new Set(pages)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < ps.length; i++) {
    let j = i;
    while (j + 1 < ps.length && ps[j + 1] === ps[j] + 1) j++;
    out.push(j > i ? `${ps[i]}–${ps[j]}` : String(ps[i]));
    i = j;
  }
  return out.join(", ");
}

export function toPart(dataUrl: string): ImagePart {
  const m = dataUrl.match(/^data:(image\/[a-z+]+);base64,(.*)$/);
  return { mimeType: m?.[1] ?? "image/png", base64: m?.[2] ?? "" };
}

/** Mirrors the import's progress in the app-wide background-jobs list. */
export function reportImportJob(detail: string, status: "running" | "done" | "error" = "running") {
  upsertBackgroundJob({
    id: "import",
    kind: "import",
    title: status === "done" ? "Import ready for review" : status === "error" ? "Import error" : "Importing questions",
    detail,
    status,
    href: "/import/",
  });
}

export {
  setBusy,
  setErr,
  setExtractedFigCount,
  setImportNote,
  setPdfPageOffset,
  setPdfSourceRef,
  setSources,
  setStitchedExpCount,
} from "../session";
