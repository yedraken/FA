/**
 * Per-question AI helpers for the import review: "Fix with AI" (re-reads the original pages and rewrites the
 * question, with one-step undo) and "Find image" (online search + vision check), plus their batch versions.
 * Results are written straight into the import session's drafts; only the progress/notes state lives here.
 */
import { useState } from "react";
import { openSettings } from "@/components/AppShell";
import { loadOriginal, type OriginalPageRef } from "@/components/import/OriginalPages";
import { hasKey, imageAiConfig } from "@/lib/ai/client";
import { coerceSystem } from "@/lib/ai/schemas";
import { validateDraft, type DraftQuestion } from "@/lib/import/build";
import { fixQuestionWithAi, type FixFocus } from "@/lib/import/fixQuestion";
import { patchDraft } from "@/lib/import/session";
import { getImportState } from "@/lib/jobs/jobStore";
import { findVerifiedOnlineImageForQuestion } from "@/lib/media/onlineSearch";
import { listMedia } from "@/lib/media/reservoir";
import type { Exam, MediaItem } from "@/lib/types";
import { uid } from "@/lib/util/id";
import { hasRichMarkdown } from "@/lib/util/markdown";
import { withoutKey } from "@/lib/util/withoutKey";

export type DraftAiStatus = { busy?: boolean; note?: string; err?: string };

export function useDraftAiTools({
  exam,
  originalsFor,
  openPreview,
}: {
  exam: Exam;
  /** The original pages for a draft (sent to the image-reading model when one is set). */
  originalsFor: (d: DraftQuestion) => OriginalPageRef[];
  /** Called when a fix produced tables or flowcharts worth previewing. */
  openPreview: (key: string) => void;
}) {
  const [fixState, setFixState] = useState<Record<string, DraftAiStatus>>({});
  const [imgFindState, setImgFindState] = useState<Record<string, DraftAiStatus>>({});
  const [findingAllImgs, setFindingAllImgs] = useState<{ done: number; total: number } | null>(null);
  const [undoFix, setUndoFix] = useState<Record<string, DraftQuestion>>({});
  const [fixingAll, setFixingAll] = useState<{ done: number; total: number } | null>(null);

  /** AI re-reads the original page(s) for this question and fixes it (including tables & flowcharts). */
  const fixWithAi = async (d: DraftQuestion, focus: FixFocus = "all") => {
    if (!hasKey()) {
      openSettings();
      return;
    }
    setFixState((s) => ({ ...s, [d.key]: { busy: true } }));
    try {
      const refs = imageAiConfig() ? originalsFor(d).slice(0, 5) : [];
      const loaded = await Promise.all(
        refs.map(async (r) => {
          try {
            return { label: r.label, dataUrl: await loadOriginal(r) };
          } catch {
            return null;
          }
        }),
      );
      const pages = loaded.filter((p): p is { label: string; dataUrl: string } => !!p);
      const problems = validateDraft(d);
      const r = await fixQuestionWithAi({ ...d, hasVisualExhibit: d.figures.length > 0 }, problems, pages, undefined, focus);
      const latest = getImportState().drafts.find((x) => x.key === d.key);
      if (!latest) return;
      setUndoFix((u) => ({ ...u, [d.key]: latest }));
      const locked = new Set(latest.userLockedFields ?? []);
      patchDraft(d.key, (x) => ({
        ...x,
        stem: locked.has("stem") ? x.stem : r.stem,
        leadIn: locked.has("leadIn") ? x.leadIn : r.leadIn,
        choices: locked.has("choices") ? x.choices : r.choices,
        correct: locked.has("correct") ? x.correct : r.correct,
        keyConflicts: locked.has("correct") ? x.keyConflicts : undefined,
        keySource: locked.has("correct")
          ? x.keySource
          : r.keyFrom === "explanation"
            ? "inferred-from-explanation"
            : r.keyFrom === "unchanged"
              ? x.keySource
              : r.keyFrom === "mark"
                ? "visual-check"
                : undefined,
        ...(!locked.has("explanation") && r.explanation ? { explanation: r.explanation } : {}),
        partial: false,
      }));
      if (focus === "tables_flowcharts" || hasRichMarkdown(r.stem) || hasRichMarkdown(r.explanation ?? "")) {
        openPreview(d.key);
      }
      const how = r.usedImages ? `read ${r.usedImages} original page(s)` : "worked from the text only (no image-reading model or no original page)";
      setFixState((s) => ({ ...s, [d.key]: { note: `AI ${how}${r.notes ? ` — ${r.notes}` : ""}` } }));
    } catch (e) {
      setFixState((s) => ({ ...s, [d.key]: { err: (e as Error).message } }));
    }
  };

  /** Optional online image search + quick Vision AI check (stem vs explanation vs reject) for an imported question. */
  const findImageForDraft = async (d: DraftQuestion, sharedPool?: MediaItem[], sharedRefs?: Set<string>) => {
    setImgFindState((s) => ({ ...s, [d.key]: { busy: true } }));
    try {
      const pool = sharedPool ?? (await listMedia().catch(() => [] as MediaItem[]));
      const correctText = d.correct ? d.choices.find((c) => c.id === d.correct)?.text : undefined;
      const res = await findVerifiedOnlineImageForQuestion(
        {
          title: d.topicHint || correctText || d.leadIn,
          stem: d.stem,
          leadIn: d.leadIn,
          correctText,
          testedConcept: d.topicHint || correctText,
          system: d.systemHint ? coerceSystem(d.systemHint, exam) : undefined,
        },
        {
          existingPool: pool,
          usedRefs: sharedRefs ?? new Set<string>(),
          preferStem: false,
          allowGenericFallback: true,
          verifyWithVision: true,
        },
      );
      if (!res) {
        setImgFindState((s) => ({
          ...s,
          [d.key]: { err: "No matching open-access image passed the check for this question." },
        }));
        return;
      }
      patchDraft(d.key, (x) => ({
        ...x,
        figures: [
          ...x.figures,
          {
            id: uid("fig"),
            sourceIndex: -1,
            bbox: [0, 0, 1, 1],
            caption: res.media.caption || res.media.title,
            dataUrl: res.media.dataUrl,
            mediaId: res.media.id,
            attribution: res.media.attribution,
            sourceRef: res.media.sourceRef,
            placement: res.placement,
            placementSure: res.visionChecked,
          },
        ],
      }));
      const who = res.visionChecked ? "Vision AI" : "Online search";
      const where = res.placement === "stem" ? "Question exhibit" : "Explanation figure";
      setImgFindState((s) => ({
        ...s,
        [d.key]: { note: `${who} → ${where}: ${res.reason}` },
      }));
    } catch (e) {
      setImgFindState((s) => ({ ...s, [d.key]: { err: (e as Error).message } }));
    }
  };

  const findImagesForAll = async () => {
    const list = getImportState().drafts.filter((d) => d.include && d.figures.length === 0);
    if (!list.length) return;
    setFindingAllImgs({ done: 0, total: list.length });
    const pool = await listMedia().catch(() => [] as MediaItem[]);
    const usedRefs = new Set<string>();
    let next = 0;
    let done = 0;
    await Promise.all(
      [0, 1].map(async () => {
        while (next < list.length) {
          const d = list[next++];
          await findImageForDraft(d, pool, usedRefs);
          setFindingAllImgs({ done: ++done, total: list.length });
        }
      }),
    );
    setFindingAllImgs(null);
  };

  const fixBatchWithAi = async (mode: "flagged" | "all" | "tables_flowcharts") => {
    if (!hasKey()) {
      openSettings();
      return;
    }
    const list = getImportState().drafts.filter((d) => d.include && (mode !== "flagged" || validateDraft(d).length > 0));
    if (!list.length) return;
    const focus: FixFocus = mode === "tables_flowcharts" ? "tables_flowcharts" : "all";
    setFixingAll({ done: 0, total: list.length });
    let next = 0;
    let done = 0;
    await Promise.all(
      [0, 1, 2].map(async () => {
        while (next < list.length) {
          const d = list[next++];
          await fixWithAi(d, focus);
          setFixingAll({ done: ++done, total: list.length });
        }
      }),
    );
    setFixingAll(null);
  };

  /** Puts back the draft as it was before its last AI fix. */
  const undoAiFix = (key: string) => {
    const prev = undoFix[key];
    if (!prev) return;
    patchDraft(key, () => prev);
    setUndoFix((s) => withoutKey(s, key));
    setFixState((s) => withoutKey(s, key));
  };

  /** Forget fix notes and undo history ("Start fresh"). */
  const resetFixes = () => {
    setFixState({});
    setUndoFix({});
  };

  return {
    fixState,
    imgFindState,
    undoFix,
    fixingAll,
    findingAllImgs,
    fixWithAi,
    fixBatchWithAi,
    findImageForDraft,
    findImagesForAll,
    undoAiFix,
    resetFixes,
  };
}
