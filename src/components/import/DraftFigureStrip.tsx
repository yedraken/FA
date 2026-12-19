/** The figures attached to one review draft: preview, question/explanation placement, crop, Reservoir, remove. */
import { MedicalGraph } from "@/components/simulator/MedicalGraph";
import { btn } from "@/components/ui/buttons";
import type { DraftFigure, DraftQuestion } from "@/lib/import/build";
import { patchDraft } from "@/lib/import/session";
import type { ImportSourceImage } from "@/lib/jobs/jobStore";

export function DraftFigureStrip({
  d,
  sources,
  onAdjustCrop,
  onSaveToReservoir,
  onAddFigure,
}: {
  d: DraftQuestion;
  /** Page images / screenshots a figure can be re-cropped from. */
  sources: ImportSourceImage[];
  onAdjustCrop: (f: DraftFigure) => void;
  onSaveToReservoir: (f: DraftFigure) => void;
  onAddFigure: () => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-start gap-3">
      {d.figures.map((f) => (
        <div key={f.id} className="rounded border border-app-border p-1.5 text-xs">
          {f.graphSpec ? (
            <div className="w-60 overflow-hidden rounded bg-white p-1">
              <MedicalGraph spec={f.graphSpec} />
            </div>
          ) : f.dataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f.dataUrl} alt={f.caption || "Figure"} className="max-h-32 max-w-[220px] object-contain" />
          ) : (
            <div className="grid h-20 w-32 place-items-center text-app-muted">Not cropped</div>
          )}
          {f.caption && <div className="mt-1 max-w-[220px] truncate text-[11px] text-app-muted">{f.caption}</div>}
          <div
            className={`mt-1 inline-flex overflow-hidden rounded border text-[11px] ${f.placementSure === false ? "border-app-amber" : "border-app-border"}`}
            role="radiogroup"
            aria-label="Where this figure appears"
            title={f.placementSure === false ? "Couldn't tell for sure — check against the original" : "Question = shown before answering · Explanation = shown after answering"}
          >
            {(["stem", "explanation"] as const).map((pl) => (
              <button
                key={pl}
                type="button"
                role="radio"
                aria-checked={(f.placement ?? "stem") === pl}
                className={`px-2 py-0.5 ${(f.placement ?? "stem") === pl ? "bg-app-accent font-semibold text-white" : "text-app-muted"}`}
                onClick={() => patchDraft(d.key, (x) => ({ ...x, figures: x.figures.map((ff) => (ff.id === f.id ? { ...ff, placement: pl, placementSure: true } : ff)) }))}
              >
                {pl === "stem" ? "Question" : "Explanation"}
              </button>
            ))}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {f.mediaId ? (
              <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[10px] font-semibold text-app-good">✓ In Reservoir</span>
            ) : f.dataUrl ? (
              <button type="button" className={btn.ghost} onClick={() => onSaveToReservoir(f)}>
                + Reservoir
              </button>
            ) : null}
            {sources[f.sourceIndex]?.dataUrl && (
              <button
                type="button"
                className={btn.ghost}
                onClick={() => onAdjustCrop(f)}
              >
                Adjust crop
              </button>
            )}
            <button type="button" className={btn.ghost} onClick={() => patchDraft(d.key, (x) => ({ ...x, figures: x.figures.filter((ff) => ff.id !== f.id) }))}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <button type="button" className={btn.secondary} onClick={onAddFigure}>
        + Figure
      </button>
    </div>
  );
}
