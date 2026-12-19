/**
 * Step 3 of the import: exam format, title, block size and timing, optional Reservoir/AI extras, the Save button
 * (with the save error, if any) and links to what was saved.
 */
import Link from "next/link";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { EXAM_PRESETS } from "@/lib/examSections";
import { setCombine, setDoExplain, setDoTag, setMinutes, setPerSection, setPresetId, setSaveFigsToReservoir, setTitle } from "@/lib/import/session";
import { useImportSession } from "@/lib/jobs/jobStore";
import { IMPORT_SOURCE_LABELS } from "@/lib/types";

export function SaveImportPanel({ includedCount, totalDraftFigures, onSave }: { includedCount: number; totalDraftFigures: number; onSave: () => void }) {
  const { presetId, title, source, form, perSection, minutes, combine, saveFigsToReservoir, doTag, doExplain, saveError, busy, saved, pdfSourceRef, tab, pick } = useImportSession();
  const sourceLabel = IMPORT_SOURCE_LABELS[source];
  return (
    <section className={`${card} space-y-4 p-5`}>
      <h2 className="text-base font-semibold">Save as exam</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <span className="mb-1 block font-medium">Format</span>
          <select
            className={input}
            value={presetId}
            onChange={(e) => {
              const p = EXAM_PRESETS.find((x) => x.id === e.target.value)!;
              setPresetId(p.id);
              if (p.id !== "custom") {
                setPerSection(p.perSection);
                setMinutes(p.minutes);
                setCombine(p.format === "self_assessment");
              }
            }}
          >
            {EXAM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} — {p.hint}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Title</span>
          <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${sourceLabel}${form ? ` ${form}` : ""}`} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-1.5">
          Questions per block
          <input type="number" min={5} max={60} className={`${inputBase} w-20 px-2 py-1`} value={perSection} onChange={(e) => setPerSection(Math.max(5, Math.min(60, Number(e.target.value) || 40)))} />
        </label>
        <label className="flex items-center gap-1.5">
          Minutes per block
          <input type="number" min={5} max={180} className={`${inputBase} w-20 px-2 py-1`} value={minutes} onChange={(e) => setMinutes(Math.max(5, Math.min(180, Number(e.target.value) || 60)))} />
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={combine} onChange={(e) => setCombine(e.target.checked)} /> One multi-block exam with breaks (vs separate blocks)
        </label>
      </div>
      <p className="text-xs text-app-muted">
        {includedCount} question(s) → {Math.max(1, Math.ceil(includedCount / perSection))} block(s) of up to {perSection}, {minutes} min each
        {combine && includedCount > perSection ? ", taken in one sitting with break screens and no answers until the end" : ""}.
      </p>
      <div className="flex flex-col gap-2 text-sm">
        {totalDraftFigures > 0 && (
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={saveFigsToReservoir} onChange={(e) => setSaveFigsToReservoir(e.target.checked)} />
            <span>
              Save imported/extracted figures ({totalDraftFigures}) into the <strong>Media Reservoir</strong> so they&apos;re searchable across all questions &amp; future AI sets
            </span>
          </label>
        )}
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={doTag} onChange={(e) => setDoTag(e.target.checked)} /> Also refine organ system &amp; topic with AI (optional — UWorld/AMBOSS tags are already parsed offline)
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={doExplain} onChange={(e) => setDoExplain(e.target.checked)} /> Write UWorld-style explanations now (otherwise keep verbatim / generate on demand)
          </label>
        </div>
      </div>
      {!hasKey() && (doTag || doExplain) && <p className="text-xs text-app-amber">No API key set — optional AI tagging/explanations will be skipped. Offline import works completely without AI.</p>}
      <div className="flex flex-wrap items-center gap-3">
        {saveError && <p id="import-save-error" role="alert" className="w-full rounded-lg bg-app-bad-soft p-2 text-sm text-app-bad">{saveError}</p>}
        <button
          className={btn.primary}
          onClick={onSave}
          disabled={!!busy || !includedCount}
          aria-describedby={saveError ? "import-save-error" : undefined}
        >
          {busy ?? (saved ? "Save another copy" : `Save ${includedCount} question(s)`)}
        </button>
        {saved && (
          <span className="text-sm">
            Saved{" "}
            {saved.blocks.map((b, i) => (
              <span key={b.id}>
                {i > 0 && ", "}
                <Link className="font-semibold text-app-accent underline" href={`/exam/?id=${encodeURIComponent(b.id)}`} prefetch={false}>
                  {b.title}
                </Link>
              </span>
            ))}
            {saved.reservoirCount > 0 && (
              <>
                {" · "}
                <Link href="/media/" prefetch={false} className="font-medium text-app-good underline">
                  +{saved.reservoirCount} figure(s) in Media Reservoir
                </Link>
              </>
            )}
            {(pdfSourceRef?.docId || (tab === "pdf" && pick.docId)) && (
              <>
                {" · "}
                <Link
                  href={`/pdf/?doc=${encodeURIComponent((pdfSourceRef?.docId ?? pick.docId)!)}`}
                  prefetch={false}
                  className="font-medium text-app-accent underline"
                >
                  Open QBank PDF
                </Link>
              </>
            )}
            {" · "}
            <Link href="/library/" prefetch={false} className="underline">
              Library
            </Link>
          </span>
        )}
      </div>
    </section>
  );
}
