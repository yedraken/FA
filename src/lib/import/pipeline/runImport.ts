/**
 * "Find questions": turns the chosen source (pasted text, PDF pages or screenshots) into review drafts.
 *
 * Starting a run cancels the previous one. Progress, errors and notes go to the import session in jobStore,
 * so the page only renders them. Each source has its own reader; all of them end in finishParse, which builds
 * the drafts. Everything a run does is written to the import log.
 */
import { activeAiConfig, hasKey, imageAiConfig } from "@/lib/ai/client";
import { getImportRuntime, getImportState } from "@/lib/jobs/jobStore";
import { IMPORT_SOURCE_LABELS } from "@/lib/types";
import { applySpacingToQuestions, gluedTokensIn, repairSpacingWithAi } from "../aiImport";
import { startImportLog } from "../importLog";
import { parseDocument, type ParsedQuestion } from "../parseText";
import { auditQuestion } from "../validate";
import { finishParse } from "./finishParse";
import { readPdfPages } from "./readPdf";
import { readScreenshots } from "./readScreenshots";
import {
  compactPages,
  reportImportJob,
  setBusy,
  setErr,
  setExtractedFigCount,
  setImportNote,
  setPdfPageOffset,
  setPdfSourceRef,
  setStitchedExpCount,
  type ImportRun,
} from "./shared";

export async function findQuestions({ onMissingKey }: { onMissingKey: () => void }): Promise<void> {
  const rt = getImportRuntime();
  rt.abortCtrl?.abort();
  const ctrl = new AbortController();
  rt.abortCtrl = ctrl;

  const snap = getImportState();
  const what = snap.tab === "pdf" ? `PDF pages ${snap.pick.pages.length ? compactPages(snap.pick.pages) : "?"}` : snap.tab === "text" ? "pasted text" : `${snap.shots.length} screenshot(s)`;
  const log = startImportLog(`${IMPORT_SOURCE_LABELS[snap.source]}${snap.form.trim() ? ` ${snap.form.trim()}` : ""} — ${what}`);
  {
    const main = activeAiConfig();
    const reader = imageAiConfig();
    log.info(
      `Settings: main model ${hasKey() ? `${main.provider}/${main.model}` : "none (no API key)"} · images read by ${reader ? `${reader.provider}/${reader.model}` : "nothing"}`,
      {
        vision: snap.pick.vision,
        aiSmartPieceTogether: snap.useAiAssemble,
        autoFixPages: snap.autoFixPages,
        extractFigures: snap.extractPdfFigs,
        screenshotsInPieces: snap.shotsInPieces ?? (snap.source === "amboss" || snap.source === "uworld"),
        answerKeyTyped: !!snap.keyText.trim(),
      },
    );
  }
  setErr(null);
  setImportNote(null);
  setExtractedFigCount(0);
  setStitchedExpCount(0);
  let lastStatus = "";
  const setStatus = (m: string) => {
    setBusy(m);
    reportImportJob(m, "running");
    // progress counters change constantly — log only when the kind of work changes
    const kind = m.replace(/\d+/g, "#");
    if (kind !== lastStatus) log.step(m);
    lastStatus = kind;
  };
  /** Words still glued after the free local pass → one small, letter-checked AI call (if a key is set). */
  const respace = async <T extends ParsedQuestion>(qs: T[]): Promise<T[]> => {
    const tokens = gluedTokensIn(qs);
    if (tokens.length) log.info(`${tokens.length} word(s) still glued together${hasKey() ? " → one letter-checked AI spacing call" : " (no key — left as is)"}`, tokens.slice(0, 40).join(", "));
    if (!tokens.length || !hasKey() || ctrl.signal.aborted) return qs;
    const fixes = await repairSpacingWithAi(tokens, setStatus, ctrl.signal);
    return applySpacingToQuestions(qs, fixes);
  };
  const run: ImportRun = { snap, log, signal: ctrl.signal, setStatus, respace, placementPdf: null, onMissingKey };
  setStatus("Reading…");
  try {
    if (snap.tab === "text") await readPastedText(run);
    else if (snap.tab === "pdf") await readPdfPages(run);
    else await readScreenshots(run);
  } catch (e) {
    if (!ctrl.signal.aborted && (e as Error).name !== "AbortError") {
      const msg = (e as Error).message;
      setErr(msg);
      reportImportJob(msg, "error");
      log.error(msg, (e as Error).stack?.split("\n").slice(0, 6).join("\n"));
      log.end("error", msg);
    }
  } finally {
    if (rt.abortCtrl === ctrl) rt.abortCtrl = null;
    setBusy(null);
    if (ctrl.signal.aborted) log.end("cancelled");
    else {
      const ds = getImportState().drafts;
      log.end("done", `${ds.length} question(s) ready for review, ${ds.filter((d) => d.correct).length} with a key, ${ds.reduce((n, d) => n + d.figures.length, 0)} figure(s)`);
    }
  }
}

/** Pasted text needs no AI: the local parser reads questions, keys and explanations. */
async function readPastedText(run: ImportRun): Promise<void> {
  const { snap, log } = run;
  setPdfSourceRef(undefined);
  run.placementPdf = null;
  setPdfPageOffset(0);
  const { questions, keyCount, explanationCount } = parseDocument(snap.text, snap.keyText, snap.expText);
  log.info(`Local parser: ${questions.length} question(s), ${keyCount} key(s), ${explanationCount} explanation(s) from ${snap.text.length} characters`);
  const bad = questions.map((q, i) => ({ q, i, a: auditQuestion(q) })).filter((x) => !x.a.ok);
  if (bad.length) log.warn(`${bad.length} question(s) look odd — fix them in review`, bad.map((x) => `Q${x.q.number ?? x.i + 1}: ${x.a.problems.join(" ")}`).join("\n"));
  await finishParse(run, questions, []);
}
