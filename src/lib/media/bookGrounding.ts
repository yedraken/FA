import { getByIndex, listPdfDocs } from "../db/qbankDb";
import { getPdfDoc } from "../pdf/pdfLibrary";
import {
  openPdf,
  renderPagePng,
  extractPositionedTextInNormalizedRect,
} from "../pdf/pdfProcessor";
import { buildFirstAidQuery } from "./svgReference";

export type PageHit = {
  docId: string;
  name: string;
  page: number;
  score: number;
  excerpt: string;
};
const normal = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u2010-\u2015-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const generic =
  /^(?:the|please|illustrate|labelled|labeled|label|labels|detailed|human|normal|gross|anatomical|anatomy|cutaway|structure|structures|view|section|cross|coronal|sagittal|axial|transverse|through|image|diagram|medical|show|me|full|explain|illustration|textbook|using|reference|create|svg|include|recreate|exactly|this|draw|depict|clearly|colour|color|accurate|make|like|render|simple|and|its|by|in|of|with|for|from|on|to|at|an|as|or|a)$/i;
const views =
  /\b(coronal|axial|sagittal|transverse|cross section|cutaway|longitudinal)\b/i;
const features = /\b(cortex|medulla|pyramids?|calyces|pelvis|hilum|ureter)\b/gi;
export function pageScorer(topic: string) {
  const q = normal(topic);
  const view = q.match(views)?.[0];
  const terms = Array.from(
    new Set(
      buildFirstAidQuery(q, undefined, 40)
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w && !generic.test(w)),
    ),
  ).slice(0, 8);
  const renal = terms.some((w) => /^(kidneys?|renal)$/.test(w));
  const imaging =
    /\b(ct|mri|radiograph|ultrasound|radiology|x ray|cxr)\b/i.test(q);
  return (raw: string) => {
    if (!terms.length || !raw.trim()) return null;
    const s = normal(raw);
    const tokens = new Set(s.split(/[^a-z0-9α-ω]+/));
    const hits = terms.filter(
      (t) =>
        tokens.has(t) ||
        tokens.has(t + "s") ||
        (/^(kidneys?|renal)$/.test(t) && /\b(renal|kidneys?)\b/.test(s)),
    );
    if (!hits.length || hits.length < Math.ceil(terms.length * 0.55))
      return null;
    if (
      view &&
      !s.includes(view) &&
      !/\b(section|plane|anatomy|cutaway|gross)\b/.test(s)
    )
      return null;
    const landmarks = new Set(s.match(features) || []).size;
    if (renal && view && landmarks < 2 && !s.includes(view)) return null;
    const centre = Math.max(
      0,
      s.indexOf(
        view && s.includes(view) ? view : hits.find((t) => s.includes(t)) || "",
      ),
    );
    const excerpt =
      s.length < 1700
        ? raw.trim()
        : raw
            .replace(/\s+/g, " ")
            .slice(Math.max(0, centre - 550), centre + 1150);
    const score =
      hits.length * 10 +
      (view && s.includes(view) ? 30 : 0) +
      (renal && view ? landmarks * 3 : 0) +
      (imaging &&
      /\b(ct|mri|radiograph|ultrasound|radiology|x ray|cxr)\b/.test(s)
        ? 8
        : 0) +
      (s.includes(terms.join(" ")) ? 6 : 0);
    return { score, excerpt };
  };
}
export async function findBookPages(
  topic: string,
  docId?: string,
  signal?: AbortSignal,
) {
  const score = pageScorer(topic);
  const best: PageHit[] = [];
  // Keep only a few excerpts per book. Do not populate the full PDF text cache on mobile.
  for (const doc of await listPdfDocs()) {
    if (docId && doc.id !== docId) continue;
    signal?.throwIfAborted();
    const pages = await getByIndex("pdfPages", "docId", doc.id);
    const local: PageHit[] = [];
    for (const page of pages) {
      const hit = score(page.text);
      if (hit)
        local.push({ docId: doc.id, name: doc.name, page: page.page, ...hit });
    }
    best.push(...local.sort((a, b) => b.score - a.score).slice(0, 5));
  }
  return best.sort((a, b) => b.score - a.score).slice(0, 16);
}
export async function pageImage(docId: string, page: number) {
  const doc = await getPdfDoc(docId);
  if (!doc || !Number.isInteger(page) || page < 1 || page > doc.pageCount)
    throw Error("Choose a valid PDF page from a book stored on this device.");
  const pdf = await openPdf(doc.id, doc.blob);
  const data =
    "data:image/png;base64," + (await renderPagePng(pdf, page, 1600));
  const labels = await extractPositionedTextInNormalizedRect(pdf, page, {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  }).catch(() => []);
  return { data, labels };
}
