// In-app self-test (Settings → Diagnostics). Runs the pieces every feature depends on, inside whatever runtime the
// user has (Windows app, Android app, browser), and produces a copyable report.

import { activeAiConfig, hasKey, imageAiConfig, imageReaderProblem, loadAiSettings } from "./ai/client";
import { callModel, modelSupportsVision, PROVIDERS } from "./ai/providers";
import { runtimeName } from "./ai/transport";
import { deleteOne, getOne, listPdfDocs, putOne } from "./db/qbankDb";
import { cropDataUrl } from "./import/figures";
import { getPdfDoc } from "./pdf/pdfLibrary";
import { closePdf, getPageText, loadPdfJs, openPdf, renderPagePng } from "./pdf/pdfProcessor";
import { getXbergStatus } from "./pdf/xbergClient";

export interface DiagResult {
  name: string;
  ok: boolean | null; // null = skipped / info
  detail: string;
  ms?: number;
}

/** A tiny valid one-page PDF with the text "Hello QBank" (built with correct xref offsets). */
export function tinyPdf(): Uint8Array {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "", // stream filled below
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const content = "BT /F1 24 Tf 40 100 Td (Hello QBank) Tj ET";
  objs[3] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

const ONE_PX_RED =
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC";

async function step(name: string, fn: () => Promise<string>): Promise<DiagResult> {
  const t0 = performance.now();
  try {
    const detail = await fn();
    return { name, ok: true, detail, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    const err = e as Error;
    return { name, ok: false, detail: `${err.name && err.name !== "Error" ? err.name + ": " : ""}${err.message || String(e)}`, ms: Math.round(performance.now() - t0) };
  }
}

export async function runDiagnostics(onResult: (r: DiagResult) => void): Promise<DiagResult[]> {
  const results: DiagResult[] = [];
  const push = (r: DiagResult) => {
    results.push(r);
    onResult(r);
  };
  const chrome = navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? "?";
  const electron = navigator.userAgent.match(/Electron\/([\d.]+)/)?.[1];
  push({ name: "Runtime", ok: null, detail: `${runtimeName()} · Chromium ${chrome}${electron ? ` · Electron ${electron}` : ""} · ${location.protocol}//${location.host}` });

  push(
    await step("Storage (IndexedDB)", async () => {
      const id = "diag_probe";
      await putOne("assets", { id, dataUrl: "data:,", width: 1, height: 1, createdAt: Date.now() });
      const back = await getOne("assets", id);
      await deleteOne("assets", id);
      if (!back) throw new Error("wrote a record but couldn't read it back");
      return "read/write OK";
    }),
  );

  push(
    await step("PDF engine loads (pdf.js)", async () => {
      const m = await loadPdfJs();
      const src = m.GlobalWorkerOptions.workerSrc;
      let worker = "worker file not checked";
      try {
        const r = await fetch(src, { method: "GET" });
        worker = `worker ${src} → HTTP ${r.status} ${r.headers.get("content-type") ?? ""}`;
        if (!r.ok) throw new Error(worker);
      } catch (e) {
        throw new Error(`pdf.js loaded (v${m.version}) but its worker can't be fetched: ${(e as Error).message}`);
      }
      return `pdf.js v${m.version} · ${worker}`;
    }),
  );

  const blob = new Blob([tinyPdf().slice().buffer as ArrayBuffer], { type: "application/pdf" });
  let rendered = "";
  push(
    await step("PDF open + read text", async () => {
      closePdf("diag_tiny");
      const pdf = await openPdf("diag_tiny", blob);
      const t = await getPageText(pdf, 1);
      if (!/Hello\s*QBank/.test(t)) throw new Error(`expected "Hello QBank", got ${JSON.stringify(t.slice(0, 60))}`);
      return `${pdf.numPages} page, text OK`;
    }),
  );
  push(
    await step("PDF page → image (needed for crop, Vision, figures)", async () => {
      const pdf = await openPdf("diag_tiny", blob);
      const b64 = await renderPagePng(pdf, 1, 600);
      if (!b64 || b64.length < 200) throw new Error("rendered an empty image");
      rendered = `data:image/png;base64,${b64}`;
      return `${Math.round((b64.length * 3) / 4 / 1024)} KB PNG`;
    }),
  );
  push(
    await step("Crop an image", async () => {
      if (!rendered) throw new Error("skipped — page rendering failed");
      const c = await cropDataUrl(rendered, [0.1, 0.3, 0.7, 0.7]);
      if (!c.width || !c.height || c.dataUrl.length < 100) throw new Error("crop produced an empty image");
      return `${c.width}×${c.height} crop OK`;
    }),
  );
  closePdf("diag_tiny");

  const docs = await listPdfDocs().catch(() => []);
  if (docs.length) {
    const d = docs[0];
    push(
      await step(`Your PDF "${d.name}" (page 1)`, async () => {
        const full = await getPdfDoc(d.id);
        if (!full) throw new Error("PDF record missing");
        const pdf = await openPdf(full.id, full.blob);
        const text = await getPageText(pdf, 1).catch((e) => `<<text failed: ${(e as Error).message}>>`);
        const b64 = await renderPagePng(pdf, 1, 900);
        return `${d.pageCount} pages · ${(d.size / 1024 / 1024).toFixed(1)} MB · indexed ${d.indexedPages}/${d.pageCount} · page 1: ${text.replace(/\s+/g, "").length} chars of text, image ${Math.round((b64.length * 3) / 4 / 1024)} KB`;
      }),
    );
  } else push({ name: "Your PDFs", ok: null, detail: "none in the library" });

  push(
    await step("Xberg fast PDF engine", async () => {
      const s = await getXbergStatus(true);
      if (!s.available) return `not available (${s.detail}) — pdf.js is used instead`;
      return `${s.backend}${s.version ? ` v${s.version}` : ""} · ${s.detail}`;
    }),
  );

  const cfg = activeAiConfig();
  const spec = PROVIDERS[cfg.provider];
  const imgCfg = imageAiConfig();
  const vision = !!imgCfg;
  const settings = loadAiSettings();
  const readerIssue = imageReaderProblem(settings);
  const readerNote = settings.imageReader
    ? readerIssue
      ? `image reader ${PROVIDERS[settings.imageReader.provider]?.label} NOT READY (${readerIssue})`
      : `images read by ${PROVIDERS[imgCfg!.provider].label} "${imgCfg!.model}"`
    : modelSupportsVision(cfg.provider, cfg.model)
      ? "main model reads images"
      : "nothing can read images (Vision mode, screenshots and figure labelling fall back or are unavailable)";
  push({ name: "AI settings", ok: hasKey() && !readerIssue, detail: `${spec?.label ?? cfg.provider} · model "${cfg.model}" · ${hasKey() ? "key set" : "NO KEY"} · ${readerNote}` });
  if (hasKey()) {
    push(
      await step("AI text call", async () => {
        const out = await callModel(cfg, { system: "Reply with the single word OK.", prompt: "Say OK.", maxTokens: 50, timeoutMs: 45_000, busyRetries: 0 });
        return `replied ${JSON.stringify(out.trim().slice(0, 20))}`;
      }),
    );
    if (vision) {
      push(
        await step(`AI image call (${PROVIDERS[imgCfg!.provider].label} ${imgCfg!.model})`, async () => {
          const out = await callModel(cfg, {
            system: "Answer with one word.",
            prompt: "What colour is this image?",
            images: [{ mimeType: "image/png", base64: ONE_PX_RED }],
            maxTokens: 50,
            timeoutMs: 45_000,
            busyRetries: 0,
          });
          return `replied ${JSON.stringify(out.trim().slice(0, 20))}`;
        }),
      );
    }
  }
  return results;
}

export function formatReport(results: DiagResult[]): string {
  return [
    `Medical Question Bank (MQB) diagnostics — ${new Date().toISOString()}`,
    ...results.map((r) => `${r.ok === null ? "•" : r.ok ? "✓" : "✗"} ${r.name}${r.ms != null ? ` (${r.ms} ms)` : ""}: ${r.detail}`),
  ].join("\n");
}
