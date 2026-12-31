/**
 * Reads pasted/dropped screenshots into questions. Screenshots are first put back in capture order. Then either:
 * - "in pieces" (web QBanks such as AMBOSS/UWorld): each screenshot becomes a fragment and fragments are pieced
 *   together into questions by question number, options and stem; or
 * - whole pages (NBME / Free 120 style): two-pass Vision, copying each screenshot as text and then parsing it.
 */
import { transcribeScreenshotFragments, visionAvailable } from "../aiImport";
import { mergeFragmentsDetailed, type ScreenshotFragment } from "../fragments";
import { localOcrEnabled } from "../localOcr";
import type { ParsedQuestion } from "../parseText";
import { sortScreenshots } from "../screenshotOrder";
import { runTwoPassVision } from "../twoPassVision";
import { hasKey } from "@/lib/ai/client";
import { finishParse } from "./finishParse";
import { compactPages, setImportNote, setPdfPageOffset, setPdfSourceRef, toPart, type ImportRun } from "./shared";

export async function readScreenshots(run: ImportRun): Promise<void> {
  const { snap, log, setStatus, respace } = run;
  setPdfSourceRef(undefined);
  run.placementPdf = null;
  setPdfPageOffset(0);
  if (!snap.shots.length) throw new Error("Paste or drop screenshots first.");
  if (!hasKey()) {
    run.onMissingKey();
    throw new Error("Screenshots are read by your AI model — add an API key first.");
  }
  if (!visionAvailable()) throw new Error("The selected model can't read images. Pick a vision model (Gemini, OpenAI, Anthropic, DeepSeek…) in Settings.");
  // Put screenshots back in capture order so a screenshot with nothing to match on joins the right question:
  // 1. names with a timestamp ("2020-08-09_172125", "Screenshot 2024-05-01 at 10.31.22") sort by name;
  // 2. otherwise by the file's saved time (screenshots saved to disk keep their capture time);
  // 3. otherwise the order they were added (pastes keep their paste order).
  const ordered = sortScreenshots(snap.shots, (how) => log.decision(how));
  const imgs = ordered.map((s, i) => ({ dataUrl: s.dataUrl, label: s.name || `Screenshot ${i + 1}` }));
  if (snap.shotsInPieces ?? (snap.source === "amboss" || snap.source === "uworld")) {
    log.decision("Screenshots are “in pieces” → each screenshot becomes a fragment, then fragments are pieced together");
    // Web QBank screenshots: any order, one question spread over several shots → fragments → questions.
    const frags: ScreenshotFragment[] = [];
    for (let i = 0; i < imgs.length; i += 3) {
      if (run.signal.aborted) return;
      setStatus(`Reading screenshots ${i + 1}–${Math.min(i + 3, imgs.length)} of ${imgs.length}…`);
      frags.push(...(await transcribeScreenshotFragments(imgs.slice(i, i + 3).map((x) => toPart(x.dataUrl)), i, run.signal)));
    }
    if (run.signal.aborted) return;
    setStatus("Piecing screenshots together into questions…");
    const { questions: pieced, unassignedFigures } = mergeFragmentsDetailed(frags);
    log.info(
      `${frags.length} fragment(s) from ${imgs.length} screenshot(s) → ${pieced.length} question(s)${unassignedFigures.length ? `, ${unassignedFigures.length} unlinked figure(s) held in review tray` : ""}`,
      frags.map((f, i) => `#${i + 1}: Q${f.number ?? "?"}${f.externalId ? ` id ${f.externalId}` : ""} · stem ${(f.stem ?? "").length} chars · options ${(f.choices ?? []).map((c) => c.id).join("")}`).join("\n"),
    );
    await finishParse(run, pieced as (ParsedQuestion & { partial?: boolean })[], imgs, undefined, { unassignedFigures });
    return;
  }
  log.decision(`${imgs.length} whole-page screenshot(s) → two-pass Vision (copy each as text, then parse)`);
  const r = await runTwoPassVision(
    imgs.map((x, i) => ({ page: i + 1, label: `screenshot ${i + 1}${x.label && !/^Screenshot \d+$/.test(x.label) ? ` (${x.label})` : ""}`, image: async () => x.dataUrl })),
    { keyText: snap.keyText, log, onStatus: setStatus, signal: run.signal, statusPrefix: "Reading screenshots", localOcr: localOcrEnabled() },
  );
  if (run.signal.aborted) return;
  if (r.failedPages.length) setImportNote(`Screenshot(s) ${compactPages(r.failedPages)} couldn't be read — everything else was imported. (Details in the import log.)`);
  await finishParse(run, await respace(r.questions), imgs, undefined, { unassignedFigures: r.unassignedFigures });
}
