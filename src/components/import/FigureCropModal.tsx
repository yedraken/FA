/** Crop a figure for a review draft from an uploaded screenshot or a rendered page of the selected PDF. */
import { CropEditor } from "@/components/import/CropEditor";
import { Modal } from "@/components/ui/Modal";
import { btn, inputBase } from "@/components/ui/buttons";
import type { BBox } from "@/lib/import/figures";
import type { ImportSourceImage } from "@/lib/jobs/jobStore";

/** Which draft (and, when re-cropping, which figure) the crop is for, and which source image is shown. */
export type CropTarget = { draft: string; figure?: string; source: number };

export function FigureCropModal({
  cropFor,
  setCropFor,
  cropBox,
  setCropBox,
  sources,
  pdfDocId,
  figPage,
  setFigPage,
  addPageAsSource,
  onSave,
}: {
  cropFor: CropTarget | null;
  setCropFor: (next: CropTarget | null | ((c: CropTarget | null) => CropTarget | null)) => void;
  cropBox: BBox | undefined;
  setCropBox: (box: BBox | undefined) => void;
  sources: ImportSourceImage[];
  pdfDocId: string | null;
  figPage: number;
  setFigPage: (page: number) => void;
  /** Renders a PDF page as a crop source; returns its index in sources. */
  addPageAsSource: (page: number) => Promise<number | null>;
  onSave: () => void;
}) {
  const showPage = async () => {
    const i = await addPageAsSource(figPage);
    if (i !== null) {
      setCropBox(undefined);
      setCropFor((c) => (c ? { ...c, source: i } : c));
    }
  };
  return (
    <Modal open={!!cropFor} onClose={() => setCropFor(null)} title="Crop figure" width="max-w-4xl">
      {cropFor && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {sources.some((s) => s.dataUrl) && (
              <select className={inputBase} value={cropFor.source} onChange={(e) => setCropFor({ ...cropFor, source: Number(e.target.value) })} aria-label="Source image">
                {(!sources[cropFor.source]?.dataUrl || cropFor.source < 0) && <option value={-1}>Choose…</option>}
                {sources.map((s, i) =>
                  s.dataUrl ? (
                    <option key={i} value={i}>
                      {s.label}
                    </option>
                  ) : null,
                )}
              </select>
            )}
            {pdfDocId && (
              <>
                <label className="flex items-center gap-1.5">
                  PDF page
                  <input type="number" min={1} className={`${inputBase} w-20 px-2 py-1`} value={figPage} onChange={(e) => setFigPage(Number(e.target.value) || 1)} />
                </label>
                <button
                  className={btn.secondary}
                  onClick={() => void showPage()}
                >
                  Show page
                </button>
              </>
            )}
          </div>
          {sources[cropFor.source]?.dataUrl ? (
            <CropEditor key={cropFor.source} src={sources[cropFor.source].dataUrl} box={cropBox} onChange={setCropBox} />
          ) : (
            <p className="text-sm text-app-muted">Pick the page that shows the figure (or enter a PDF page number and click Show page).</p>
          )}
          <div className="flex justify-end gap-2">
            <button className={btn.secondary} onClick={() => setCropFor(null)}>
              Cancel
            </button>
            <button className={btn.primary} disabled={!cropBox} onClick={onSave}>
              Save figure
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
