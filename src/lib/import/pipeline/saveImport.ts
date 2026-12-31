/**
 * Saves the included review drafts as exam blocks (one call to the import runner, which writes all questions,
 * figures and blocks in one transaction). Optional AI tagging and explanations run after the save and can only
 * add to it. Saving an already-saved import again needs copyConfirmed, so duplicates are always deliberate.
 */
import { hasKey } from "@/lib/ai/client";
import { putMany, putOne, saveQuestionBlocks } from "@/lib/db/qbankDb";
import { EXAM_PRESETS, makeSections } from "@/lib/examSections";
import { saveImportedDrafts } from "@/lib/jobs/importRunner";
import { getImportState, updateImportState } from "@/lib/jobs/jobStore";
import { setPdfCategory } from "@/lib/pdf/pdfLibrary";
import { IMPORT_SOURCE_LABELS, type Exam, type Question } from "@/lib/types";
import { uid } from "@/lib/util/id";
import { explainImported, tagQuestions } from "../aiImport";
import { buildImported, evaluateDraft, importedBlock } from "../build";
import { setBusy, setImportNote, setSaved } from "../session";
import { reportImportJob } from "./shared";

export async function saveImport(exam: Exam, copyConfirmed = false): Promise<void> {
  const current = getImportState();
  if (current.busy || Boolean(current.saved) !== copyConfirmed) return;
  updateImportState({ saveError: null });
  const included = current.drafts.filter((d) => d.include);
  const blocked = included.filter((d) => !evaluateDraft(d).eligibleForSave);
  const list = included.filter((d) => evaluateDraft(d).eligibleForSave);
  if (!list.length) {
    const firstReason = blocked[0] ? evaluateDraft(blocked[0]).blockingIssues[0]?.message : undefined;
    updateImportState({
      saveError: firstReason
        ? `Nothing eligible to save yet — resolve blocking issues first (e.g. ${firstReason})`
        : "Nothing to save. Each question needs verified options and a confirmed answer key.",
    });
    return;
  }
  if (blocked.length) {
    updateImportState({
      saveError: `${blocked.length} included question(s) have unresolved blocking issues (unverified/conflicting key, missing options, or unconfirmed figure placement). Fix or uncheck them before saving.`,
    });
    return;
  }
  const { source, form, title, pdfSourceRef, pdfPageOffset, saveFigsToReservoir, perSection, minutes, combine, tab, pick, doTag, doExplain } = current;
  const preset = EXAM_PRESETS.find((p) => p.id === current.presetId) ?? EXAM_PRESETS[0];
  const meta = {
    source,
    form: form.trim(),
    exam,
    ...(pdfSourceRef ? { sourceRef: pdfSourceRef } : {}),
    pageOffset: pdfPageOffset,
    saveFiguresToReservoir: saveFigsToReservoir,
  };
  const baseTitle = title.trim() || `${IMPORT_SOURCE_LABELS[source]}${form.trim() ? ` ${form.trim()}` : ""}`;
  try {
    updateImportState({ busy: "Saving…", saving: true });
    const ai = hasKey();
    const r = await saveImportedDrafts(
      list,
      {
        meta,
        baseTitle,
        perSection,
        minutes,
        combine,
        breakMinutes: preset.breakMinutes ?? 45,
        pdfDocId: pdfSourceRef?.docId ?? (tab === "pdf" ? pick.docId : null),
      },
      {
        newBlockId: () => uid("blk"),
        build: buildImported,
        sections: makeSections,
        block: importedBlock,
        saveBlocks: saveQuestionBlocks,
        putQuestions: (qs) => putMany("questions", qs),
        putQuestion: (q) => putOne("questions", q),
        markPdf: (docId) => setPdfCategory(docId, "qbank"),
        ...(doTag && ai ? { tag: (qs: Question[], onProgress: (n: number) => void, onBatchFailure: () => void) => tagQuestions(qs, exam, onProgress, onBatchFailure) } : {}),
        ...(doExplain && ai ? { explain: explainImported } : {}),
      },
      {
        status: (msg) => {
          setBusy(msg);
          reportImportJob(msg, "running");
        },
        saved: (result) => setSaved(result),
      },
    );
    const warnings = [
      r.taggingIncomplete ? "Some optional AI tags were not applied" : "",
      r.explanationFailures ? `${r.explanationFailures} optional explanation(s) unavailable; generate them from review` : "",
    ].filter(Boolean).join(". ");
    if (warnings) setImportNote(`Questions saved. ${warnings}.`);
    reportImportJob(`Saved ${r.questions.length} question(s) in ${r.blocks.length} block(s)${warnings ? ` · ${warnings}` : ""}`, "done");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not save the import.";
    updateImportState({ saveError: msg });
    reportImportJob(msg, "error");
  } finally {
    updateImportState({ busy: null, saving: false });
  }
}
