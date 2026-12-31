/**
 * One question in the import review: include toggle, badges and issues, actions (original pages, preview,
 * AI fix/undo, find image, merge, delete), the editable stem / lead-in / options / key, its figures and the
 * verbatim source explanation, optionally beside the original page(s).
 */
import Link from "next/link";
import OriginalPages, { type OriginalPageRef } from "@/components/import/OriginalPages";
import { Markdown } from "@/components/ui/Markdown";
import { btn, card, input } from "@/components/ui/buttons";
import { evaluateDraft, type DraftFigure, type DraftQuestion } from "@/lib/import/build";
import type { FixFocus } from "@/lib/import/fixQuestion";
import { patchDraft } from "@/lib/import/session";
import type { ImportSourceImage } from "@/lib/jobs/jobStore";
import { LETTERS, uid } from "@/lib/util/id";
import { hasRichMarkdown } from "@/lib/util/markdown";
import { DraftFigureStrip } from "./DraftFigureStrip";
import type { DraftAiStatus } from "./useDraftAiTools";

const lockField = (existing: string[] | undefined, field: string) =>
  existing?.includes(field) ? existing : [...(existing ?? []), field];

export function DraftReviewCard({
  d,
  pos,
  sources,
  showOrig,
  showPreview,
  fx,
  imgFx,
  canUndoFix,
  originals,
  onToggleOriginal,
  onOpenEvidence,
  onTogglePreview,
  onFix,
  onUndoFix,
  onFindImage,
  onMergeUp,
  onDelete,
  onAdjustCrop,
  onSaveToReservoir,
  onAddFigure,
}: {
  d: DraftQuestion;
  /** Position in the full draft list (not the filtered one). */
  pos: number;
  sources: ImportSourceImage[];
  showOrig: boolean;
  showPreview: boolean;
  fx?: DraftAiStatus;
  imgFx?: DraftAiStatus;
  canUndoFix: boolean;
  /** The original page(s); only loaded while they are shown. */
  originals: () => OriginalPageRef[];
  onToggleOriginal: () => void;
  onOpenEvidence?: () => void;
  onTogglePreview: () => void;
  onFix: (focus: FixFocus) => void;
  onUndoFix: () => void;
  onFindImage: () => void;
  onMergeUp: () => void;
  onDelete: () => void;
  onAdjustCrop: (f: DraftFigure) => void;
  onSaveToReservoir: (f: DraftFigure) => void;
  onAddFigure: () => void;
}) {
  const evaluation = evaluateDraft(d);
  const hasRich = hasRichMarkdown(d.stem) || hasRichMarkdown(d.explanation ?? "");
  return (
    <article className={`${card} p-4 ${d.include ? "" : "opacity-55"} ${showOrig ? "lg:grid lg:grid-cols-2 lg:gap-4" : ""}`}>
      <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1.5 font-semibold">
          <input type="checkbox" checked={d.include} onChange={(e) => patchDraft(d.key, (x) => ({ ...x, include: e.target.checked }))} />
          {d.number ? `#${d.number}` : `Item ${pos + 1}`}
        </label>
        {d.externalId && <span className="text-xs text-app-muted">ID {d.externalId}</span>}
        {d.sourcePage != null && (
          <span className="rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted">
            p. {d.sourcePage}{d.endPage && d.endPage !== d.sourcePage ? `–${d.endPage}` : ""}
          </span>
        )}
        {d.systemHint && <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-app-accent">{d.systemHint}</span>}
        {d.topicHint && <span className="max-w-[220px] truncate rounded bg-app-bg px-1.5 py-0.5 text-[11px] text-app-muted" title={d.topicHint}>{d.topicHint}</span>}
        {evaluation.issues.map((iss) => (
          <button
            key={`${iss.code}:${iss.message}`}
            type="button"
            onClick={onOpenEvidence ?? onToggleOriginal}
            title="Click to inspect the original page/screenshot evidence for this issue"
            className={`cursor-pointer rounded px-1.5 py-0.5 text-[11px] underline-offset-2 hover:underline ${
              iss.severity === "blocking"
                ? "bg-app-bad-soft font-medium text-app-bad"
                : "bg-app-amber-soft text-app-amber"
            }`}
          >
            {iss.message}
          </button>
        ))}
        {!evaluation.issues.length && <span className="rounded bg-app-good-soft px-1.5 py-0.5 text-[11px] text-app-good">Looks good</span>}
        <span className="ml-auto flex flex-wrap gap-1">
          <button className={btn.ghost} onClick={onToggleOriginal} title="Show the page(s) this question came from next to it">
            {showOrig ? "Hide original" : "Original"}
          </button>
          <button
            type="button"
            className={btn.ghost}
            onClick={onTogglePreview}
            title="Preview formatted Markdown tables and pathway flowcharts"
          >
            {showPreview ? "Hide preview" : hasRich ? "Preview ●" : "Preview"}
          </button>
          <button
            type="button"
            className={btn.ghost}
            disabled={fx?.busy}
            onClick={() => onFix("all")}
            title="The AI re-reads the original page(s) and fixes wording, options, key, tables and flowcharts"
          >
            {fx?.busy ? "Fixing…" : "Fix with AI"}
          </button>
          <button
            type="button"
            className={btn.ghost}
            disabled={fx?.busy}
            onClick={() => onFix("tables_flowcharts")}
            title="Ask AI to convert garbled lab/comparison tables into Markdown tables and pathway diagrams into ```flowchart blocks"
          >
            Tables/flowcharts (AI)
          </button>
          <Link
            href={`/create/?tab=pdf&uworld=1&topic=${encodeURIComponent(d.topicHint || (d.correct ? d.choices.find((c) => c.id === d.correct)?.text : "") || d.leadIn.slice(0, 70))}`}
            prefetch={false}
            className={btn.ghost}
            title="Generate further UWorld-style questions on this concept from First Aid or any reference PDF in your library"
          >
            More UWorld Qs
          </Link>
          <button
            type="button"
            className={btn.ghost}
            disabled={imgFx?.busy}
            onClick={onFindImage}
            title="Search Wikimedia & NIH Open-i and quickly check with Vision AI whether an image fits the question stem or explanation"
          >
            {imgFx?.busy ? "Finding image…" : "Find image"}
          </button>
          {canUndoFix && !fx?.busy && (
            <button type="button" className={btn.ghost} onClick={onUndoFix}>
              Undo AI fix
            </button>
          )}
          {pos > 0 && (
            <button type="button" className={btn.ghost} onClick={onMergeUp} title="Merge into the previous question (split across pages)">
              Merge ↑
            </button>
          )}
          <button type="button" className={btn.ghost} onClick={onDelete}>
            Delete
          </button>
        </span>
      </div>
      {fx?.note && <p className="mb-2 rounded bg-app-accent-soft/50 px-2 py-1 text-xs text-app-accent">{fx.note} — check it against the original.</p>}
      {fx?.err && <p className="mb-2 rounded bg-app-amber-soft px-2 py-1 text-xs text-app-amber">AI fix failed: {fx.err}</p>}
      {imgFx?.note && <p className="mb-2 rounded bg-app-good-soft px-2 py-1 text-xs text-app-good">✓ {imgFx.note}</p>}
      {imgFx?.err && <p className="mb-2 rounded bg-app-amber-soft px-2 py-1 text-xs text-app-amber">Image search: {imgFx.err}</p>}
      <textarea
        className={`${input} h-28 text-sm`}
        value={d.stem}
        onChange={(e) => patchDraft(d.key, (x) => ({ ...x, stem: e.target.value, userLockedFields: lockField(x.userLockedFields, "stem") }))}
        aria-label="Stem"
      />
      {showPreview && (
        <div className="mt-2 space-y-2 rounded-lg border border-app-border bg-app-bg/50 p-3 text-sm">
          <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Rendered preview (tables &amp; flowcharts)</div>
          <Markdown text={d.stem} />
          {d.explanation && (
            <div className="border-t border-app-border pt-2">
              <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Explanation preview</div>
              <Markdown text={d.explanation} />
            </div>
          )}
        </div>
      )}
      <input
        className={`${input} mt-2 text-sm font-semibold`}
        value={d.leadIn}
        onChange={(e) => patchDraft(d.key, (x) => ({ ...x, leadIn: e.target.value, userLockedFields: lockField(x.userLockedFields, "leadIn") }))}
        aria-label="Lead-in"
        placeholder="Lead-in question"
      />
      <div className="mt-2 space-y-1">
        {d.choices.map((c, ci) => (
          <div key={ci} className="flex items-center gap-2">
            <label className="flex w-12 shrink-0 items-center gap-1 text-sm font-semibold" title="Mark as verified correct answer">
              <input
                type="radio"
                name={`key-${d.key}`}
                checked={d.correct === c.id}
                onChange={() =>
                  patchDraft(d.key, (x) => ({
                    ...x,
                    correct: c.id,
                    keySource: "user-confirmed",
                    keyConflicts: undefined,
                    userLockedFields: lockField(x.userLockedFields, "correct"),
                  }))
                }
                onClick={() =>
                  patchDraft(d.key, (x) => ({
                    ...x,
                    correct: c.id,
                    keySource: "user-confirmed",
                    keyConflicts: undefined,
                    userLockedFields: lockField(x.userLockedFields, "correct"),
                  }))
                }
              />
              {c.id}
            </label>
            <input
              className={`${input} py-1 text-sm`}
              value={c.text}
              onChange={(e) =>
                patchDraft(d.key, (x) => ({
                  ...x,
                  choices: x.choices.map((cc, k) => (k === ci ? { ...cc, text: e.target.value } : cc)),
                  userLockedFields: lockField(x.userLockedFields, "choices"),
                }))
              }
              aria-label={`Option ${c.id}`}
            />
            {ci === d.choices.length - 1 && d.choices.length > 2 && (
              <button
                className={btn.ghost}
                aria-label="Remove last option"
                onClick={() =>
                  patchDraft(d.key, (x) => ({
                    ...x,
                    choices: x.choices.slice(0, -1),
                    correct: x.correct === c.id ? undefined : x.correct,
                    userLockedFields: lockField(x.userLockedFields, "choices"),
                  }))
                }
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {d.choices.length < LETTERS.length && (
          <button
            className={btn.ghost}
            onClick={() =>
              patchDraft(d.key, (x) => ({
                ...x,
                choices: [...x.choices, { id: LETTERS[x.choices.length], text: "" }],
                missingOptionLabels: undefined,
                optionsComplete: true,
                partial: false,
                userLockedFields: lockField(x.userLockedFields, "choices"),
              }))
            }
          >
            + Option {LETTERS[d.choices.length]}
          </button>
        )}
      </div>

      <DraftFigureStrip d={d} sources={sources} onAdjustCrop={onAdjustCrop} onSaveToReservoir={onSaveToReservoir} onAddFigure={onAddFigure} />

      <details className="mt-3 text-sm" open={!!d.explanation && d.explanation.length < 400}>
        <summary className="cursor-pointer text-app-muted">{d.explanation ? "Source explanation (kept verbatim)" : "Add source explanation (optional)"}</summary>
        <textarea
          className={`${input} mt-2 h-28 text-sm`}
          value={d.explanation ?? ""}
          onChange={(e) => patchDraft(d.key, (x) => ({ ...x, explanation: e.target.value || undefined, userLockedFields: lockField(x.userLockedFields, "explanation") }))}
        />
      </details>
      </div>
      {showOrig && (
        <div className="mt-3 min-w-0 lg:sticky lg:top-2 lg:mt-0 lg:self-start">
          <OriginalPages
            refs={originals()}
            onAttachCrop={(crop) => {
              patchDraft(d.key, (x) => ({
                ...x,
                figures: [
                  ...x.figures,
                  {
                    id: uid("fig"),
                    sourceIndex: -1,
                    bbox: crop.bbox,
                    caption: crop.placement === "explanation" ? `Explanation diagram (${crop.label})` : `Figure (${crop.label})`,
                    dataUrl: crop.dataUrl,
                    width: crop.width,
                    height: crop.height,
                    placement: crop.placement,
                    placementSure: true,
                  },
                ],
              }));
            }}
          />
        </div>
      )}
    </article>
  );
}
