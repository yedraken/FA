/**
 * Phone reading in the full-screen reader: pages stacked one under another, scrolled continuously, so a tall
 * screen is filled instead of showing one small page. Only the pages near the screen are drawn (a book can have
 * 900 pages). The current page follows what you're looking at, and jumping to a page (chapters, search, arrow
 * keys) scrolls to it.
 *
 * With "trim margins" on, pages are zoomed to their printed area (the white page margins are cut off), so text is
 * larger. All pages share one zoom so they line up; each is centred on its own printed area (books alternate
 * inner/outer margins), and a page wider than the rest is shrunk to fit rather than cut off.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { PdfPageCanvas } from "@/components/pdf/PdfPageCanvas";
import { pageContentBounds, type PageContentBounds } from "@/lib/pdf/pdfProcessor";
import type { PdfHighlight } from "@/lib/types";
import type { PdfReader } from "./usePdfReader";

const GAP = 10;
/** Pages drawn above and below the screen */
const OVERSCAN = 1;
/** Pages whose printed area is measured to choose the shared zoom */
const SAMPLE_AHEAD = 6;

export function ContinuousPages({
  r,
  pdf,
  scrollRef,
  trimMargins,
}: {
  r: PdfReader;
  pdf: PDFDocumentProxy;
  scrollRef: RefObject<HTMLDivElement | null>;
  trimMargins: boolean;
}) {
  const {
    askTutorAbout,
    docHighlights,
    handleCreateHighlight,
    highlightColor,
    page,
    pageAspect,
    pdfZoom,
    pinchZoom,
    searchForText,
    selectedHighlightId,
    setPage,
    setSelectedHighlightId,
    setStudyDrawer,
    terms,
    total,
  } = r;

  // Width available for a page (the scroll area minus a little breathing room)
  const [areaW, setAreaW] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAreaW(Math.max(200, el.clientWidth - 12)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollRef]);

  // Printed areas of the pages around where you are
  const [bounds, setBounds] = useState<Map<number, PageContentBounds | null>>(new Map());
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(800);

  const slotW = Math.round(Math.max(200, areaW) * pdfZoom);
  const known = useMemo(() => [...bounds.values()].filter((b): b is PageContentBounds => !!b), [bounds]);
  /** Shared fraction of the page width that fills the screen (1 = whole page) */
  const windowFrac = trimMargins && known.length ? Math.min(1, Math.max(0.6, ...known.map((b) => b.x1 - b.x0))) : 1;
  const pageH = Math.round((slotW / windowFrac) / Math.max(0.3, pageAspect));
  const slotH = pageH + GAP;

  const first = Math.max(1, Math.floor(scrollTop / slotH) + 1 - OVERSCAN);
  const last = Math.min(total, Math.floor((scrollTop + viewH) / slotH) + 1 + OVERSCAN);

  // Measure printed areas for the drawn pages and a few ahead
  useEffect(() => {
    if (!trimMargins) return;
    let alive = true;
    for (let p = Math.max(1, first); p <= Math.min(total, last + SAMPLE_AHEAD); p++) {
      if (bounds.has(p)) continue;
      void pageContentBounds(pdf, p).then((b) => {
        if (alive) setBounds((prev) => (prev.has(p) ? prev : new Map(prev).set(p, b)));
      });
    }
    return () => {
      alive = false;
    };
  }, [pdf, first, last, total, trimMargins, bounds]);

  // The current page follows the scroll; a page change from elsewhere scrolls to it
  const fromScroll = useRef(false);
  const pinching = useRef(false);
  /** Where we last scrolled to for a jump: near the end the page can't reach the top, so keep the chosen page until you scroll */
  const jumpedTo = useRef<number | null>(null);
  const anchor = useRef({ page, frac: 0 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setScrollTop(el.scrollTop);
        setViewH(el.clientHeight);
        anchor.current = { page: Math.floor(el.scrollTop / slotH) + 1, frac: (el.scrollTop % slotH) / slotH };
        if (jumpedTo.current !== null) {
          if (Math.abs(el.scrollTop - jumpedTo.current) < 3) return;
          jumpedTo.current = null;
        }
        const pos = el.scrollTop + el.clientHeight * 0.35;
        const p = Math.min(total, Math.max(1, Math.floor(pos / slotH) + 1));
        if (p !== page) {
          fromScroll.current = true;
          setPage(p);
        }
      });
    };
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", onScroll);
    };
  }, [scrollRef, slotH, total, page, setPage]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (fromScroll.current) {
      fromScroll.current = false;
      return;
    }
    el.scrollTop = (page - 1) * slotH;
    jumpedTo.current = el.scrollTop;
    anchor.current = { page, frac: 0 };
    // Only when the page is changed from outside (chapters, search, keys); slotH changes are handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // Zoom (buttons) or margin trim changed the page height: keep the same spot in view
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || pinching.current) return;
    el.scrollTop = (anchor.current.page - 1 + anchor.current.frac) * slotH;
    // Still showing a page you jumped to: keep it chosen at the new size
    if (jumpedTo.current !== null) jumpedTo.current = el.scrollTop;
  }, [slotH, scrollRef]);

  const highlightsByPage = useMemo(() => {
    const m = new Map<number, PdfHighlight[]>();
    for (const h of docHighlights) m.set(h.page, [...(m.get(h.page) ?? []), h]);
    return m;
  }, [docHighlights]);

  const pages: number[] = [];
  for (let p = first; p <= last; p++) pages.push(p);

  return (
    <div className="relative mx-auto" style={{ width: slotW, height: total * slotH }} aria-label="Pages">
      {pages.map((p) => {
        const measured = trimMargins && bounds.has(p);
        const b = measured ? bounds.get(p) : null;
        // Shrink a page whose printed area is wider than the shared window rather than cutting it off; show a page
        // with no text to measure (a scan) whole; until a page is measured, assume it's like its neighbours
        const frac = b ? Math.max(windowFrac, b.x1 - b.x0) : measured ? 1 : windowFrac;
        const renderW = Math.round(slotW / frac);
        const centre = b ? (b.x0 + b.x1) / 2 : 0.5;
        const left = Math.round(Math.min(0, Math.max(slotW - renderW, slotW / 2 - centre * renderW)));
        return (
          <div
            key={p}
            className="absolute left-0 overflow-hidden rounded-lg border border-app-border bg-white shadow-sm"
            style={{ top: (p - 1) * slotH, width: slotW, height: pageH }}
            data-slot={p}
          >
            <div className="absolute top-0" style={{ left }}>
              <PdfPageCanvas
                pdf={pdf}
                page={p}
                width={renderW}
                highlight={terms}
                savedHighlights={highlightsByPage.get(p) ?? []}
                activeHighlightColor={highlightColor}
                selectedHighlightId={selectedHighlightId}
                onCreateHighlight={(rects, txt, color) => void handleCreateHighlight(rects, txt, color, p)}
                onSelectHighlight={(hl) => {
                  setSelectedHighlightId(hl.id);
                  setStudyDrawer("highlights");
                }}
                onSearchText={searchForText}
                onAskTutor={(t) => {
                  if (p !== page) setPage(p);
                  askTutorAbout(t);
                }}
                onPinchZoom={(ratio, phase) => {
                  pinching.current = phase !== "end";
                  pinchZoom(ratio, phase);
                }}
                textLayer
                lazy={false}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
