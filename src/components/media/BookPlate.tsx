"use client";
import { useEffect, useRef, useState } from "react";
import { btn, input } from "@/components/ui/buttons";
import {
  findBookPages,
  pageImage,
  type PageHit,
} from "@/lib/media/bookGrounding";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { PDF_DOCS_CHANGED_EVENT } from "@/lib/pdf/pdfLibrary";

type Point = { x: number; y: number };
type Pin = Point & { label: string };
type Box = Point & { w: number; h: number };
export function BookPlate({
  topic,
  drawing,
  terms,
}: {
  topic: string;
  drawing?: string;
  terms: string[];
}) {
  const [books, setBooks] = useState<Awaited<ReturnType<typeof listPdfDocs>>>(
    [],
  );
  const [book, select] = useState(""),
    [page, setPage] = useState("1"),
    [hits, setHits] = useState<PageHit[]>([]),
    [message, status] = useState("");
  const [source, setSource] = useState<
    Awaited<ReturnType<typeof pageImage>> & {
      title: string;
      w: number;
      h: number;
    }
  >();
  const [query, Q] = useState("");
  const [printed, showPrinted] = useState(false);
  const [compare, C] = useState(false);
  const used = terms.filter((t) => t && t.trim().length >= 3);
  const matches = source
    ? used.filter((t) =>
        source.labels.some((l) =>
          l.text.toLowerCase().includes(t.trim().toLowerCase()),
        ),
      )
    : [];

  const [pins, setPins] = useState<Pin[]>([]),
    [mask, hide] = useState(false),
    [crop, setCrop] = useState<Box>(),
    [first, corner] = useState<Point>(),
    [cropping, toggle] = useState(false);
  const canvasRef = useRef<SVGSVGElement>(null);
  const job = useRef(0);
  useEffect(() => {
    const refresh = () =>
      void listPdfDocs()
        .then(setBooks)
        .catch(() => status("PDF list unavailable."));
    refresh();
    window.addEventListener(PDF_DOCS_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener(PDF_DOCS_CHANGED_EVENT, refresh);
      job.current++;
    };
  }, []);
  // A freshly drawn diagram can suggest local evidence. Never replace a page
  // the learner is already annotating or send a page to a remote service.
  useEffect(()=>{
    if(!drawing||!topic.trim()||source||query||!books.length)return
    const controller=new AbortController()
    const n=job.current
    const timer=setTimeout(()=>void findBookPages(topic,book,controller.signal).then(result=>{
      if(n===job.current&&!controller.signal.aborted)setHits(result)
    }).catch(()=>{}),400)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[drawing,books.length,book,query,source,topic])
  function reset() {
    job.current++;
    setSource(undefined);
    showPrinted(false);
    setPins([]);
    setCrop(undefined);
    corner(undefined);
    toggle(false);
    status("");
  }
  async function search() {
    reset();
    setHits([]);
    const id = job.current;
    status("Searching indexed pages…");
    try {
      const results = await findBookPages(query || topic, book);
      if (id !== job.current) return;
      setHits(results);
      status(
        results.length
          ? "Choose the page with the right view."
          : "No close text match. Choose a book and PDF page to open a scan.",
      );
    } catch {
      if (id === job.current)
        status("Search failed. You can still open a page directly.");
    }
  }
  async function open(docId: string, n: number) {
    reset();
    const id = job.current;
    const doc = books.find((b) => b.id === docId);
    if (!doc || !Number.isInteger(n) || n < 1 || n > doc.pageCount) {
      status("Select a book and a valid PDF page.");
      return;
    }
    select(docId);
    setPage(String(n));
    status("Rendering page…");
    try {
      const { data, labels } = await pageImage(docId, n);
      const img = new Image();
      img.src = data;
      await img.decode();
      if (id !== job.current) return;
      setSource({
        data,
        labels,
        title: doc.name + " · PDF " + n,
        w: img.naturalWidth,
        h: img.naturalHeight,
      });
      status("");
    } catch {
      if (id === job.current)
        status(
          "Could not render that page. Check that the PDF is on this device.",
        );
    }
  }
  function place(p: Point) {
    if (!cropping) {
      setPins([...pins, { ...p, label: "" }]);
      return;
    }
    if (!first) {
      corner(p);
      return;
    }
    if (Math.abs(first.x - p.x) < 30 || Math.abs(first.y - p.y) < 30) {
      status("Choose two opposite corners further apart.");
      return;
    }
    const box = {
      x: Math.min(first.x, p.x),
      y: Math.min(first.y, p.y),
      w: Math.abs(first.x - p.x),
      h: Math.abs(first.y - p.y),
    };
    setCrop(box);
    corner(undefined);
    toggle(false);
    status("");
  }
  const box = crop || { x: 0, y: 0, w: source?.w || 1, h: source?.h || 1 };
  const visible = pins
    .map((p, i) => ({ ...p, i }))
    .filter(
      (p) =>
        p.x >= box.x &&
        p.x <= box.x + box.w &&
        p.y >= box.y &&
        p.y <= box.y + box.h,
    )
    .sort((a, b) => a.y - b.y);
  const k = 1000 / box.w,
    height = Math.max((1000 * box.h) / box.w, visible.length * 60 + 40);
  const labels =
    source?.labels.filter(
      (l) =>
        l.text.trim() &&
        l.text.length <= 42 &&
        (l.box[0] * source.w) / 1000 >= box.x &&
        (l.box[2] * source.w) / 1000 <= box.x + box.w &&
        (l.box[1] * source.h) / 1000 >= box.y &&
        (l.box[3] * source.h) / 1000 <= box.y + box.h,
    ) || [];
  async function download() {
    const node = canvasRef.current;
    if (!node || !source) return;
    const copy = node.cloneNode(true) as SVGSVGElement;
    // Embed only the visible crop, never the original page outside the selection.
    if (crop) {
      const image = new Image();
      image.src = source.data;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(box.w);
      canvas.height = Math.ceil(box.h);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("Canvas unavailable");
      ctx.drawImage(
        image,
        box.x,
        box.y,
        box.w,
        box.h,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const layer = copy.querySelector("image")!;
      layer.setAttribute("href", canvas.toDataURL());
      layer.setAttribute("x", String(box.x));
      layer.setAttribute("y", String(box.y));
      layer.setAttribute("width", String(box.w));
      layer.setAttribute("height", String(box.h));
    }
    copy.removeAttribute("class");
    copy.setAttribute("width", String(visible.length ? 1400 : 1000));
    copy.setAttribute("height", String(Math.ceil(height)));
    const uri = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(copy)], {
        type: "image/svg+xml",
      }),
    );
    const a = document.createElement("a");
    a.href = uri;
    a.download = "Study-page-" + page + ".svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(uri), 30000);
  }
  return (
    <details className="rounded-xl border border-app-border bg-app-surface p-3 text-sm [&_button]:min-h-11">
      <summary className="cursor-pointer py-2 font-semibold text-app-accent">
        Use a textbook page · anatomy & radiology {hits.length&&!source?" · "+hits.length+" matches":""}
      </summary>
      <p className="my-2 text-xs text-app-muted">
        Search any indexed book using your diagram description, or open a page
        directly, including scans. The page and your SVG annotations stay on
        this device.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-auto">
          Textbook
          <select
            aria-label="Local textbook"
            className={input + " max-w-full"}
            value={book}
            onChange={(e) => {
              select(e.target.value);
              setPage("1");
              reset();
              setHits([]);
            }}
          >
            <option value="">All textbooks</option>
            {books.map((b) => (
              <option value={b.id} key={b.id}>
                {b.name} · {b.pageCount} pages
              </option>
            ))}
          </select>
        </label>
        <input
          aria-label="Search textbooks"
          className={input}
          placeholder={topic || "Search by topic or view"}
          value={query}
          onChange={(e) => {
            Q(e.target.value);
            reset();
            setHits([]);
          }}
        />
        <button
          type="button"
          className={btn.secondary}
          disabled={!(query || topic).trim()}
          onClick={() => void search()}
        >
          Find relevant pages
        </button>
        {book && (
          <>
            <label className="w-24">
              PDF page
              <input
                type="number"
                min="1"
                max={books.find((b) => b.id === book)?.pageCount}
                className={input}
                value={page}
                onChange={(e) => {
                  reset();
                  setPage(e.target.value);
                }}
              />
            </label>
            <button
              type="button"
              className={btn.primary}
              onClick={() => void open(book, Number(page))}
            >
              Open page
            </button>
          </>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {!!hits.length && !source && (
        <div className="mt-2 max-h-64 overflow-y-auto">
          {hits.map((h) => (
            <button
              type="button"
              key={h.docId + ":" + h.page}
              className="block w-full break-words border-t border-app-border p-3 text-left"
              onClick={() => void open(h.docId, h.page)}
            >
              <b>
                {h.name} · PDF {h.page}
              </b>
              <span className="line-clamp-2 text-xs">{h.excerpt}</span>
            </button>
          ))}
        </div>
      )}
      {source && (
        <>
          <h4 className="my-2 break-words font-bold">{source.title}</h4>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                toggle(!cropping);
                corner(undefined);
              }}
            >
              {cropping ? "Cancel crop" : "Crop figure"}
            </button>
            {crop && (
              <button
                type="button"
                className={btn.ghost}
                onClick={() => {
                  setCrop(undefined);
                  corner(undefined);
                }}
              >
                Whole page
              </button>
            )}
            {!!labels.length && (
              <button
                type="button"
                className={btn.secondary}
                onClick={() => showPrinted(!printed)}
              >
                {printed
                  ? "Show original"
                  : "Use printed labels · " + labels.length}
              </button>
            )}
            <button
              type="button"
              className={btn.ghost}
              onClick={() => hide(!mask)}
            >
              {mask ? "Reveal labels" : "Hide labels"}
            </button>
            <button
              type="button"
              className={btn.primary}
              disabled={cropping}
              onClick={() =>
                void download().catch(() =>
                  status("Could not export this page. Try a smaller crop."),
                )
              }
            >
              Download annotated SVG
            </button>
            <button type="button" className={btn.ghost} onClick={reset}>
              Return to results
            </button>
          </div>
          <p className="py-2 text-xs">
            {cropping
              ? first
                ? "Tap the opposite corner."
                : "Tap one corner of the figure."
              : "Tap a landmark, then type its name below. The SVG embeds the selected page area as pixels with vector labels."}
          </p>
          {drawing && (
            <button
              type="button"
              className={btn.secondary}
              onClick={() => C(!compare)}
            >
              {compare ? "Page only" : "Compare with current SVG"}
            </button>
          )}
          {drawing && compare && (
            <p>
              Exact label matches in the page text · {matches.length}/
              {used.length}. {matches.join(" · ")} This checks wording only.
              Check anatomy and arrows against the source.
            </p>
          )}
          <div
            className={drawing && compare ? "grid gap-2 lg:grid-cols-2" : ""}
          >
            {drawing && compare && (
              <img
                src={drawing}
                alt="Current illustration"
                className="w-full rounded-lg bg-white"
              />
            )}
            <div className="overflow-x-auto rounded-lg border border-app-border bg-white">
              <svg
                ref={canvasRef}
                viewBox={"0 0 " + (visible.length ? 1400 : 1000) + " " + height}
                className="block w-full"
                style={{ fontFamily: "Arial, sans-serif" }}
                onClick={(e) => {
                  const matrix = e.currentTarget.getScreenCTM();
                  if (!matrix) return;
                  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
                    matrix.inverse(),
                  );
                  if (p.x >= 0 && p.x <= 1000 && p.y >= 0 && p.y <= box.h * k)
                    place({ x: p.x / k + box.x, y: p.y / k + box.y });
                }}
              >
                <title>{source.title}</title>
                <rect width="100%" height="100%" fill="white" />
                <svg
                  width="1000"
                  height={box.h * k}
                  viewBox={[box.x, box.y, box.w, box.h].join(" ")}
                  overflow="hidden"
                >
                  <image
                    width={source.w}
                    height={source.h}
                    href={source.data}
                  />
                </svg>
                {printed &&
                  labels.map(({ text, box: b }, i) => {
                    const x = ((b[0] * source.w) / 1000 - box.x) * k,
                      y = ((b[1] * source.h) / 1000 - box.y) * k;
                    const w = ((b[2] - b[0]) * source.w * k) / 1000,
                      h = ((b[3] - b[1]) * source.h * k) / 1000;
                    return (
                      <g key={i}>
                        <rect x={x} y={y} width={w} height={h} fill="white" />
                        <text
                          x={x}
                          y={y + h * 0.82}
                          textLength={w}
                          lengthAdjust="spacingAndGlyphs"
                          fontSize={h * 0.84}
                          fill="#12344d"
                        >
                          {mask ? "" : text}
                        </text>
                      </g>
                    );
                  })}
                {first && (
                  <circle
                    cx={(first.x - box.x) * k}
                    cy={(first.y - box.y) * k}
                    r={14}
                    fill="#dc2626"
                  />
                )}
                {visible.map((p, i) => {
                  const x = (p.x - box.x) * k,
                    y = (p.y - box.y) * k,
                    ly = (height * (i + 1)) / (visible.length + 1);
                  return (
                    <g key={p.i}>
                      <path
                        d={"M" + x + " " + y + " L1010 " + ly + " h26"}
                        stroke="#047b83"
                        strokeWidth={3}
                        fill="none"
                      />
                      <circle
                        cx={x}
                        cy={y}
                        r="17"
                        fill="#035461"
                        stroke="#fff"
                        strokeWidth={3}
                      />
                      <text
                        x={x}
                        y={y + 8}
                        fontSize={23}
                        textAnchor="middle"
                        fill="white"
                      >
                        {p.i + 1}
                      </text>
                      <text
                        x="1045"
                        y={ly + 9}
                        fill="#12344d"
                        fontSize={Math.min(
                          28,
                          540 / Math.max(1, p.label.length),
                        )}
                      >
                        {mask ? "?" : p.label || "Label " + (p.i + 1)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
          {pins.map((p, i) => (
            <div className="mt-2 flex items-center gap-2" key={i}>
              {i + 1}
              <input
                className={input}
                maxLength={32}
                aria-label={"Landmark " + (i + 1)}
                value={p.label}
                onChange={(e) =>
                  setPins(
                    pins.map((x, j) =>
                      i === j ? { ...x, label: e.target.value } : x,
                    ),
                  )
                }
              />
              <button
                type="button"
                className={btn.ghost}
                onClick={() => setPins(pins.filter((_, j) => i !== j))}
              >
                Remove
              </button>
            </div>
          ))}
        </>
      )}
    </details>
  );
}
