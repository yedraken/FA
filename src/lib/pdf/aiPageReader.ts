// Re-reads PDF pages whose extracted text is poor with the vision model, and keeps track of what still
// needs a human check. The original extraction is always kept so any change can be undone.

import { activeAiConfig, hasKey } from "../ai/client";
import { callJson, PROVIDERS } from "../ai/providers";
import { PAGE_READER_SYSTEM, pageReaderPrompt } from "../ai/prompts/pageReader";
import { putOne } from "../db/qbankDb";
import type { PdfPageText } from "../types";
import { extractedPageFields } from "./pageQuality";
import { clearPdfPageCache, getPageTexts, getPdfDoc, printedPage } from "./pdfLibrary";
import { getPageText, openPdf, renderPagePng } from "./pdfProcessor";

/** AI reads at or above this confidence (with nothing flagged as unsure) don't need a human check. */
export const PAGE_READ_CONFIDENCE = 0.7;

export function canReadPagesWithAi(): boolean {
  return hasKey() && !!PROVIDERS[activeAiConfig().provider]?.vision;
}

async function currentRecord(docId: string, page: number): Promise<PdfPageText> {
  const rec = (await getPageTexts(docId, [page]))[0];
  if (rec) return rec;
  const doc = await getPdfDoc(docId);
  const text = doc ? await getPageText(await openPdf(doc.id, doc.blob), page).catch(() => "") : "";
  return { id: `${docId}:${page}`, docId, page, text, ...extractedPageFields(text) };
}

async function save(rec: PdfPageText): Promise<PdfPageText> {
  await putOne("pdfPages", rec);
  clearPdfPageCache();
  return rec;
}

/** Re-reads one page from its image. Low-confidence reads are saved but flagged "needs your check". */
export async function readPageWithAi(docId: string, page: number, signal?: AbortSignal): Promise<PdfPageText> {
  const cfg = activeAiConfig();
  if (!canReadPagesWithAi()) throw new Error("Add a vision-capable AI key (Gemini, OpenAI, Anthropic…) in Settings to re-read pages.");
  const doc = await getPdfDoc(docId);
  if (!doc) throw new Error("PDF not found.");
  const rec = await currentRecord(docId, page);
  const original = rec.originalText ?? rec.text;
  const pdf = await openPdf(doc.id, doc.blob);
  const png = await renderPagePng(pdf, page, 1700);
  const raw = await callJson<{ text?: unknown; confidence?: unknown; unsure?: unknown }>(cfg, {
    system: PAGE_READER_SYSTEM,
    prompt: pageReaderPrompt(doc.name, page, doc.pageOffset ? printedPage(page, doc.pageOffset) : undefined, original),
    images: [{ mimeType: "image/png", base64: png }],
    maxTokens: 12000,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    timeoutMs: 150_000,
    signal,
  });
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!text) throw new Error(`The AI returned no text for page ${page}.`);
  const confidence = Math.min(1, Math.max(0, Number(raw.confidence ?? 0.5) || 0));
  const unsure = (Array.isArray(raw.unsure) ? raw.unsure : []).map(String).map((x) => x.trim()).filter(Boolean);
  const needsCheck = confidence < PAGE_READ_CONFIDENCE || unsure.length > 0;
  return save({
    ...rec,
    text,
    textSource: "ai",
    originalText: original,
    quality: "good",
    qualityIssues: [],
    aiConfidence: confidence,
    needsCheck: needsCheck || undefined,
    aiNotes: unsure.length ? unsure.join("; ") : needsCheck ? "The AI wasn't confident about this page — compare it with the page image." : undefined,
  });
}

/** Saves your own correction of a page's text (clears any "needs your check" flag). */
export async function savePageTextEdit(docId: string, page: number, text: string): Promise<PdfPageText> {
  const rec = await currentRecord(docId, page);
  return save({ ...rec, text, textSource: "user", originalText: rec.originalText ?? rec.text, quality: "good", qualityIssues: [], needsCheck: undefined, aiNotes: undefined });
}

/** Marks an AI re-read as checked without changing it. */
export async function confirmPageText(docId: string, page: number): Promise<PdfPageText> {
  const rec = await currentRecord(docId, page);
  return save({ ...rec, needsCheck: undefined });
}

/** Goes back to the original extraction. */
export async function restoreOriginalPageText(docId: string, page: number): Promise<PdfPageText> {
  const rec = await currentRecord(docId, page);
  const text = rec.originalText ?? rec.text;
  return save({ id: rec.id, docId, page, text, ...extractedPageFields(text) });
}
