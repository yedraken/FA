/**
 * The full-viewport reader: open/closed, its size (leaving room for the chapters panel and study drawer), fit
 * mode, the in-reader chapters/search panel, and keyboard shortcuts (Esc, C, ←/→, +/−/0).
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { StudyDrawerTab } from "@/components/pdf/PdfStudyDrawer";
import type { PdfDoc } from "@/lib/types";

export function useExpandedReader({
  doc,
  studyDrawer,
  setPage,
  setPdfZoom,
}: {
  doc: Omit<PdfDoc, "blob"> | null;
  studyDrawer: StudyDrawerTab | null;
  setPage: Dispatch<SetStateAction<number>>;
  setPdfZoom: Dispatch<SetStateAction<number>>;
}) {
  const [expandedReader, setExpandedReader] = useState(false);
  const [expandedW, setExpandedW] = useState(1120);
  const [expandedH, setExpandedH] = useState(680);
  const [expandedFitMode, setExpandedFitMode] = useState<"page" | "width">("page");
  const [expandedNavOpen, setExpandedNavOpen] = useState(false);
  const [expandedNavTab, setExpandedNavTab] = useState<"outline" | "search">("outline");

  useEffect(() => {
    if (!expandedReader) return;
    const updateDims = () => {
      const navReserve = expandedNavOpen && window.innerWidth >= 1024 ? 320 : 0;
      const drawerReserve = studyDrawer && window.innerWidth >= 1024 ? 440 : 0;
      const availW = window.innerWidth - navReserve - drawerReserve - 48;
      const availH = window.innerHeight - 104;
      setExpandedW(Math.max(280, Math.min(1440, availW)));
      setExpandedH(Math.max(260, availH));
    };
    updateDims();
    window.addEventListener("resize", updateDims);
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        if (e.key === "Escape") setExpandedReader(false);
        return;
      }
      if (e.key === "Escape") {
        if (expandedNavOpen && window.innerWidth < 1024) {
          setExpandedNavOpen(false);
        } else {
          setExpandedReader(false);
        }
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        setExpandedNavOpen((v) => !v);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPage((p) => Math.max(1, p - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPage((p) => (doc ? Math.min(doc.pageCount, p + 1) : p));
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setPdfZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100));
      } else if (e.key === "-") {
        e.preventDefault();
        setPdfZoom((z) => Math.max(0.25, Math.round((z - 0.15) * 100) / 100));
      } else if (e.key === "0") {
        e.preventDefault();
        setPdfZoom(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updateDims);
      window.removeEventListener("keydown", onKey);
    };
  }, [expandedReader, expandedNavOpen, studyDrawer, doc, setPage, setPdfZoom]);

  return { expandedReader, setExpandedReader, expandedW, expandedH, expandedFitMode, setExpandedFitMode, expandedNavOpen, setExpandedNavOpen, expandedNavTab, setExpandedNavTab };
}

export type ExpandedReader = ReturnType<typeof useExpandedReader>;
