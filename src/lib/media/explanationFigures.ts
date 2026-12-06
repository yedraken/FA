// Figures for the explanation of a generated question:
//   1. First Aid: the figure(s) on the PDF page the question's fact came from (already-saved Reservoir crops from
//      that page first, otherwise the page's embedded images). With a vision model, several candidates are labelled
//      and the one matching the question's topic wins.
//   2. Optional online search (Wikimedia Commons / NIH Open-i) — labelled diagrams are fine here, because explanation
//      figures are only shown after the student answers.

import type { MediaItem, Question, QuestionImage } from "../types";
import { uid } from "../util/id";
import { getPdfDoc } from "../pdf/pdfLibrary";
import { extractPdfPageImages, filterExtractedPdfImages, openPdf } from "../pdf/pdfProcessor";
import type { RunLogger } from "../import/importLog";
import { canAutoLabel, candidateToMedia, figureSignature, labelCandidate, type FigureCandidate } from "./pdfFigures";
import { findAndCacheBestOnlineMedia } from "./onlineSearch";
import { listMedia, saveMedia } from "./reservoir";

export interface ExplanationFigureOptions {
  firstAid: boolean;
  online: boolean;
}

const pageCache = new Map<string, Promise<FigureCandidate[]>>();

async function pageCandidates(docId: string, page: number): Promise<FigureCandidate[]> {
  const key = `${docId}:${page}`;
  // keep the cache small: each entry holds that page's pictures
  while (!pageCache.has(key) && pageCache.size >= 24) pageCache.delete(pageCache.keys().next().value as string);
  if (!pageCache.has(key)) {
    pageCache.set(
      key,
      (async () => {
        const doc = await getPdfDoc(docId);
        if (!doc) return [];
        const pdf = await openPdf(doc.id, doc.blob);
        const raw = await extractPdfPageImages(pdf, page).catch(() => []);
        return filterExtractedPdfImages(raw, 1)
          .filter((im) => im.width >= 140 && im.height >= 100)
          .map((im) => {
            const signature = figureSignature(im);
            return {
              key: `${page}:${signature}`,
              page,
              dataUrl: im.dataUrl,
              width: im.width,
              height: im.height,
              signature,
              status: "found" as const,
              selected: true,
              label: { title: `Figure from ${doc.name} p. ${page}`, caption: "First Aid figure", description: "", kind: "diagram" as const, system: "Multisystem" as const, tags: [] },
            };
          });
      })(),
    );
  }
  return pageCache.get(key)!;
}

const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).map((w) => w.replace(/s$/, "")).filter((w) => w.length >= 4));
function overlap(a: string, b: string): number {
  const A = words(a);
  let n = 0;
  for (const w of words(b)) if (A.has(w)) n++;
  return n;
}

async function firstAidFigure(q: Question, log?: RunLogger | null): Promise<QuestionImage | null> {
  const ref = q.sourceFact.ref;
  if (!ref?.docId || !ref.pdfPage) return null;
  const topic = `${q.sourceFact.title} ${q.sourceFact.fact} ${q.explanation.faFactTag} ${q.explanation.educationalObjective}`;
  // Already-saved crops from that page (your own labelled figures) come first.
  const saved = (await listMedia()).filter((m) => m.pdfDocId === ref.docId && m.pdfPage === ref.pdfPage && m.dataUrl);
  let media: MediaItem | null = null;
  if (saved.length) {
    media = [...saved].sort((a, b) => overlap(topic, `${b.title} ${b.description} ${b.tags.join(" ")}`) - overlap(topic, `${a.title} ${a.description} ${a.tags.join(" ")}`))[0];
  } else {
    let cands = await pageCandidates(ref.docId, ref.pdfPage);
    if (!cands.length) return null;
    if (cands.length > 1 && canAutoLabel()) {
      cands = await Promise.all(cands.slice(0, 3).map((c) => labelCandidate(ref.docId!, c, q.exam ?? "step1").catch(() => c)));
      cands = cands.filter((c) => c.status !== "not_figure");
      const scored = cands.map((c) => ({ c, s: overlap(topic, `${c.label.title} ${c.label.description} ${c.label.tags.join(" ")}`) })).sort((a, b) => b.s - a.s);
      if (!scored.length || (scored.length > 1 && scored[0].s === 0)) {
        log?.info(`${q.id}: ${cands.length} figure(s) on First Aid p.${ref.pdfPage}, none clearly about “${q.sourceFact.title}” — skipped`);
        return null;
      }
      cands = [scored[0].c];
    } else if (cands.length > 2) {
      log?.info(`${q.id}: ${cands.length} figures on First Aid p.${ref.pdfPage} and no vision model to tell which fits — skipped`);
      return null;
    } else cands = [[...cands].sort((a, b) => b.width * b.height - a.width * a.height)[0]];
    const m = await candidateToMedia(cands[0], ref.docId);
    media = await saveMedia({ ...m, usage: "teaching" });
  }
  if (!media) return null;
  return {
    id: uid("fig"),
    mediaId: media.id,
    caption: media.title || "First Aid figure",
    sourceRef: media.sourceRef,
    placement: "explanation",
  };
}

async function onlineFigure(q: Question, pool: MediaItem[]): Promise<QuestionImage | null> {
  const found = await findAndCacheBestOnlineMedia(
    { title: q.sourceFact.title, fact: q.sourceFact.fact, testedConcept: q.explanation.faFactTag || q.sourceFact.title, system: q.system },
    pool,
    new Set(),
    new Set(),
    undefined,
    "explanation",
  ).catch(() => null);
  if (!found) return null;
  return { id: uid("fig"), mediaId: found.id, caption: found.title, attribution: found.attribution, sourceRef: found.sourceRef, placement: "explanation" };
}

/** Explanation figures for a finished question (never more than one of each kind, never a duplicate). */
export async function findExplanationFigures(q: Question, opts: ExplanationFigureOptions, log?: RunLogger | null): Promise<QuestionImage[]> {
  const out: QuestionImage[] = [];
  const have = new Set((q.images ?? []).map((im) => im.mediaId).filter(Boolean));
  if (opts.firstAid) {
    try {
      const f = await firstAidFigure(q, log);
      if (f && !have.has(f.mediaId)) {
        out.push(f);
        have.add(f.mediaId);
        log?.info(`${q.id}: First Aid figure “${f.caption}” added to the explanation`);
      }
    } catch (e) {
      log?.warn(`${q.id}: couldn't take a figure from First Aid (${(e as Error).message})`);
    }
  }
  if (opts.online) {
    const f = await onlineFigure(q, await listMedia().catch(() => []));
    if (f && !have.has(f.mediaId)) {
      out.push(f);
      log?.info(`${q.id}: online image “${f.caption}” added to the explanation`);
    }
  }
  return out;
}
