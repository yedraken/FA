/**
 * Hand-offs into Create from other pages, read once per exam: pages sent from the PDF library, ?tab= / ?uworld= /
 * ?topic= links, a Media Reservoir item (?media=) to build a question around, PDF highlights (?highlights=) and
 * "Drill weak topics" from Stats (?weak=1).
 */
import { useEffect, useEffectEvent } from "react";
import { newSnippet } from "@/components/ingestion/SourceTray";
import { setBlockTitle, setFacts, setPdfPick, setPinnedMedia, setSettings, setSnippets, setSourceTitle, setTab, setTopic } from "@/lib/create/session";
import { getBuiltInAtlasMedia } from "@/lib/media/atlasDiagrams";
import { getMedia } from "@/lib/media/reservoir";
import { buildSourceTextFromHighlights, listHighlightsForDoc } from "@/lib/pdf/pdfHighlights";
import { getPdfDoc, takeSelection } from "@/lib/pdf/pdfLibrary";
import { loadStudy, planStudy } from "@/lib/planner";
import type { Exam, ExtractedFact, PdfHighlightColor } from "@/lib/types";
import { uid } from "@/lib/util/id";

export function useCreateHandoff(exam: Exam, onTopic: (topic: string) => void) {
  const topicRequested = useEffectEvent(onTopic);
  useEffect(() => {
    const sel = takeSelection();
    if (sel) {
      setTab("pdf");
      setPdfPick({ docId: sel.docId, pages: sel.pages, vision: true });
    }
    const params = new URLSearchParams(window.location.search);
    const reqTab = params.get("tab");
    if (reqTab === "pdf" || reqTab === "text" || reqTab === "images" || reqTab === "topic") {
      setTab(reqTab);
    }
    if (params.get("uworld") === "1") {
      setSettings((s) => ({ ...s, uworldPercent: 100 }));
    }
    const reqTopic = params.get("topic")?.trim();
    if (reqTopic) {
      topicRequested(reqTopic);
      setTopic(reqTopic);
      setBlockTitle((t) => t || `${reqTopic} — UWorld drill`);
    }
    const mediaId = params.get("media");
    if (mediaId) {
      void (async () => {
        const m = (await getMedia(mediaId)) ?? getBuiltInAtlasMedia(mediaId);
        if (!m) return;
        setPinnedMedia((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        const fact: ExtractedFact = {
          id: uid("fact"),
          kind: exam === "step2ck" ? "mimic" : "big_concept",
          title: m.title.slice(0, 120),
          fact: [m.description || m.title, m.tags.length ? `Keywords: ${m.tags.join(", ")}` : ""].filter(Boolean).join(". "),
          yieldTag: "Pathophys",
          system: m.system,
          selected: true,
          starred: true,
          custom: true,
          sourceLabel: "Media Reservoir",
          ...(m.pdfDocId || m.sourceRef || m.description
            ? {
                sourceRef: {
                  ...(m.pdfDocId ? { docId: m.pdfDocId, docName: m.pdfDocName, pdfPage: m.pdfPage, printedPage: m.pdfPrintedPage } : {}),
                  ...(m.sourceRef ? { label: m.sourceRef } : {}),
                  ...(m.description ? { excerpt: m.description } : {}),
                },
              }
            : {}),
        };
        setFacts((prev) => (prev.length ? prev : [fact]));
        setSourceTitle((t) => t || m.title);
        setBlockTitle((t) => t || m.title);
      })();
    }
    const highlightsDocId = params.get("highlights");
    if (highlightsDocId) {
      const hlColor = (params.get("hlColor") as PdfHighlightColor | null) ?? "all";
      void (async () => {
        const pdfDoc = await getPdfDoc(highlightsDocId);
        const hls = await listHighlightsForDoc(
          pdfDoc
            ? { id: pdfDoc.id, name: pdfDoc.name, fingerprint: pdfDoc.fingerprint }
            : { id: highlightsDocId, name: "" },
        );
        const filtered = hlColor !== "all" ? hls.filter((h) => h.color === hlColor) : hls;
        if (!filtered.length) return;
        const docName = pdfDoc?.name || filtered[0].docName || "PDF";
        const formatted = buildSourceTextFromHighlights(docName, filtered, hlColor);
        const label = `${docName.replace(/\.pdf$/i, "")} — Highlights (${filtered.length})`;
        setTab("text");
        setSnippets([{ ...newSnippet(exam), label, text: formatted }]);
        setSourceTitle(label);
        setBlockTitle(label);
      })();
    }
    if (params.get("weak") === "1") {
      void (async () => {
        const plan=planStudy(await loadStudy(),exam);
        const weak: ExtractedFact[] = plan.rows.filter(t=>t.failed.length||t.fading||t.cases.some(e=>e.evaluation!.score<65)).slice(0,15).flatMap((t)=>{
          const q=t.failed.at(-1)?.q??t.qs[0]
          return q
            ? [
                {
                  id: uid("fact"),
                  kind: q.granularity,
                  title: q.sourceFact.title,
                  fact: q.sourceFact.fact,
                  yieldTag: q.yieldTag,
                  system: q.system,
                  selected: true,
                  starred: true,
                  ...(q.discipline ? { discipline: q.discipline } : {}),
                  ...(q.sourceFact.ref ? { sourceRef: q.sourceFact.ref } : {}),
                },
              ]
            : [];
        });
        if (weak.length) {
          setFacts(weak);
          setSourceTitle("Weak topics drill");
          setBlockTitle("Weak topics drill");
        }
      })();
    }
  }, [exam]);
}
