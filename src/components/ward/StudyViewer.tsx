"use client";
import { useEffect, useRef, useState } from "react";
import { btn } from "@/components/ui/buttons";
import { imagingSteps, modality } from "@/lib/ward/interpretation";
type Point = { x: number; y: number };
const start = { x: 0, y: 0, z: 1 };
const distance = ([a, b]: Point[]) => Math.hypot(a.x - b.x, a.y - b.y);
export function StudyViewer({
  src,
  label,
  source,
  reference,
  read,
  submit,
}: {
  src: string;
  label: string;
  source: string;
  reference?: { src: string; text: string };
  read?: string;
  submit?: (s: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    stage = useRef<HTMLDivElement>(null),
    img = useRef<HTMLImageElement>(null);
  const touches = useRef(new Map<number, Point>());
  const [view, set] = useState(start),
    [light, L] = useState(100),
    [contrast, C] = useState(100),
    [invert, I] = useState(false),
    [panel, P] = useState(false),
    [compare, B] = useState(false),
    [draft, D] = useState("");
  function reset() {
    set(start);
    L(100);
    C(100);
    I(false);
  }
  function zoom(f: number, x = 0, y = 0, dx = 0, dy = 0) {
    set((v) => {
      const z = Math.max(0.5, Math.min(24, v.z * f));
      return {
        z,
        x: x + ((v.x - x) * z) / v.z + dx,
        y: y + ((v.y - y) * z) / v.z + dy,
      };
    });
  }
  function point(x: number, y: number) {
    const b = stage.current!.getBoundingClientRect();
    return { x: x - b.left - b.width / 2, y: y - b.top - b.height / 2 };
  }
  useEffect(() => {
    const node = stage.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const p = point(e.clientX, e.clientY);
      zoom(Math.exp(-e.deltaY * 0.002), p.x, p.y);
    }
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);
  return (
    <>
      <button
        type="button"
        className={btn.ghost}
        onClick={() => dialog.current?.showModal()}
      >
        {reference ? "Compare with reference" : "Open full screen"}
      </button>
      <dialog
        ref={dialog}
        aria-label={label}
        className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-black text-white"
        onClose={() => touches.current.clear()}
        onKeyDown={(e) => {
          if (/INPUT|TEXTAREA/.test((e.target as Element).tagName)) return;
          if (e.key === "+" || e.key === "=") zoom(1.25);
          if (e.key === "-") zoom(0.8);
          if (e.key === "0") reset();
        }}
      >
        <div
          className="flex h-full flex-col gap-1 p-2 text-sm [&_button]:min-h-11 [&_button]:rounded-lg [&_button]:bg-slate-800 [&_button]:px-3"
          style={{
            paddingTop: "max(8px,env(safe-area-inset-top))",
            paddingBottom: "max(8px,env(safe-area-inset-bottom))",
          }}
        >
          <header className="flex items-center gap-2">
            <div className="min-w-0 flex-1 truncate">
              {label} · {Math.round(view.z * 100)}%
              <div className="truncate text-xs text-slate-300">{source}</div>
            </div>
            <button type="button" onClick={() => P(!panel)}>
              Findings
            </button>
            <button type="button" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </header>
          <div className="relative flex min-h-0 flex-1">
            <div
              ref={stage}
              className="relative min-w-0 flex-1 touch-none overflow-hidden"
              onDoubleClick={reset}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                touches.current.set(e.pointerId, point(e.clientX, e.clientY));
              }}
              onLostPointerCapture={(e) => touches.current.delete(e.pointerId)}
              onPointerMove={(e) => {
                const map = touches.current,
                  old = map.get(e.pointerId);
                if (!old) return;
                const prev = [...map.values()],
                  p = point(e.clientX, e.clientY);
                map.set(e.pointerId, p);
                if (map.size === 1) zoom(1, 0, 0, p.x - old.x, p.y - old.y);
                if (map.size === 2)
                  zoom(
                    distance([...map.values()]) / Math.max(1, distance(prev)),
                    (prev[0].x + prev[1].x) / 2,
                    (prev[0].y + prev[1].y) / 2,
                    (p.x - old.x) / 2,
                    (p.y - old.y) / 2,
                  );
              }}
            >
              <img
                ref={img}
                draggable={false}
                src={src}
                alt={label}
                className="absolute h-full w-full select-none object-contain"
                style={{
                  transform: `translate(${view.x}px,${view.y}px) scale(${view.z})`,
                  filter: `brightness(${light}%) contrast(${contrast}%) invert(${invert ? 1 : 0})`,
                }}
              />
            </div>
            {reference && read && compare && (
              <figure className="flex w-1/2 flex-col overflow-auto border-l border-slate-600">
                <img
                  className="min-h-0 flex-1 object-contain"
                  src={reference.src}
                  alt="Teaching reference"
                />
                <figcaption className="max-h-1/3 overflow-auto p-2">
                  {reference.text}
                  <p>Your read · {read}</p>
                </figcaption>
              </figure>
            )}
            {panel && (
              <aside className="absolute inset-y-0 right-0 w-64 max-w-full space-y-2 overflow-auto bg-slate-900 p-3 lg:static">
                {imagingSteps(modality(label)).map(([s, h]) => (
                  <label className="block" key={s} title={h}>
                    <input type="checkbox" /> {s}
                  </label>
                ))}
                {read || (
                  <>
                    <textarea
                      className="min-h-24 w-full border p-2"
                      placeholder="Your findings"
                      value={draft}
                      onChange={(e) => D(e.target.value)}
                    />
                    {submit && (
                      <button
                        type="button"
                        disabled={!draft.trim()}
                        onClick={() => submit(draft.trim())}
                      >
                        Submit read
                      </button>
                    )}
                  </>
                )}
              </aside>
            )}
          </div>
          <footer className="flex shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap [&>*]:shrink-0">
            <button type="button" onClick={reset}>
              Fit / reset
            </button>
            <button
              type="button"
              onClick={() => {
                const a = img.current!;
                if (a.width && a.height)
                  set({
                    ...start,
                    z: Math.max(
                      a.naturalWidth / a.width,
                      a.naturalHeight / a.height,
                    ),
                  });
              }}
            >
              1:1
            </button>
            <button type="button" onClick={() => zoom(0.8)}>
              −
            </button>
            <button type="button" onClick={() => zoom(1.25)}>
              +
            </button>
            {reference && read && (
              <button
                type="button"
                onClick={() => {
                  B(!compare);
                  set(start);
                }}
              >
                Compare
              </button>
            )}
            <button type="button" onClick={() => I(!invert)}>
              Invert
            </button>
            <label>
              Brightness{" "}
              <input
                type="range"
                min="20"
                max="250"
                value={light}
                onChange={(e) => L(+e.target.value)}
              />
            </label>
            <label>
              Contrast{" "}
              <input
                type="range"
                min="20"
                max="300"
                value={contrast}
                onChange={(e) => C(+e.target.value)}
              />
            </label>
          </footer>
        </div>
      </dialog>
    </>
  );
}
