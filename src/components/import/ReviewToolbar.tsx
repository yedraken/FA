/** Header of the import review: counts, view filters and the batch AI actions. */
import { btn } from "@/components/ui/buttons";

type Progress = { done: number; total: number } | null;

export function ReviewToolbar({
  total,
  includedCount,
  withIssues,
  missingKey,
  stitchedExpCount,
  extractedFigCount,
  anyWithoutFigures,
  onlyIssues,
  sideBySide,
  fixingAll,
  findingAllImgs,
  onOnlyIssues,
  onSideBySide,
  onFixBatch,
  onFindImagesForAll,
}: {
  total: number;
  includedCount: number;
  withIssues: number;
  missingKey: number;
  stitchedExpCount: number;
  extractedFigCount: number;
  /** Some included question has no figure (offers "Find images"). */
  anyWithoutFigures: boolean;
  onlyIssues: boolean;
  sideBySide: boolean;
  fixingAll: Progress;
  findingAllImgs: Progress;
  onOnlyIssues: (on: boolean) => void;
  onSideBySide: (on: boolean) => void;
  onFixBatch: (mode: "flagged" | "all" | "tables_flowcharts") => void;
  onFindImagesForAll: () => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">Review {total} question(s)</h2>
        <span className="text-sm text-app-muted">
          {includedCount} included · {withIssues} need attention · {missingKey} without key
          {stitchedExpCount > 0 ? ` · ${stitchedExpCount} with explanations` : ""}
          {extractedFigCount > 0 ? ` · ${extractedFigCount} PDF figure(s) extracted` : ""}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={onlyIssues} onChange={(e) => onOnlyIssues(e.target.checked)} /> Show only questions with issues
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={sideBySide} onChange={(e) => onSideBySide(e.target.checked)} /> Original pages side by side
          </label>
          {withIssues > 0 && (
            <button type="button" className={btn.secondary} disabled={!!fixingAll} onClick={() => onFixBatch("flagged")} title="The AI re-reads the original page(s) of every flagged question and fixes it">
              {fixingAll ? `Fixing… ${fixingAll.done}/${fixingAll.total}` : `Fix ${withIssues} flagged with AI`}
            </button>
          )}
          {includedCount > 0 && (
            <>
              <button
                type="button"
                className={btn.secondary}
                disabled={!!fixingAll}
                onClick={() => onFixBatch("all")}
                title="Run Fix with AI across ALL included questions (even those marked 'Looks good') to clean up OCR artifacts, options, tables, and formatting"
              >
                {fixingAll ? `Fixing… ${fixingAll.done}/${fixingAll.total}` : `Fix ALL (${includedCount}) with AI`}
              </button>
              <button
                type="button"
                className={btn.secondary}
                disabled={!!fixingAll}
                onClick={() => onFixBatch("tables_flowcharts")}
                title="Reformat tables into Markdown and pathways into flowcharts across all included questions"
              >
                Fix ALL tables/flowcharts
              </button>
            </>
          )}
          {anyWithoutFigures && (
            <button
              type="button"
              className={btn.secondary}
              disabled={!!findingAllImgs}
              onClick={onFindImagesForAll}
              title="Search Wikimedia & NIH Open-i for questions without figures and check each with Vision AI (stem vs explanation)"
            >
              {findingAllImgs ? `Finding images… ${findingAllImgs.done}/${findingAllImgs.total}` : "Find images (AI)"}
            </button>
          )}
        </span>
      </div>
      <p className="text-xs text-app-muted">Check against the original — parsing is good, not perfect. Fix wording, tables/flowcharts, options and the key here; nothing is saved until you press Save.</p>
    </>
  );
}
