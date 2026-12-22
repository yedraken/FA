"use client";
import { useState, useRef } from "react";
import type { DiagramScene, SceneOp, Box } from "@/lib/media/svgScene";
import { sceneResult, svgViewBox } from "@/lib/media/customSvgAi";
import { addFlashcards } from "@/lib/notes";
import { btn } from "../ui/buttons";
import type { OrganSystem } from "@/lib/types";
export function SceneTools({
  scene,
  edit,
  title,
  system,
}: {
  scene: DiagramScene;
  edit: (ops: SceneOp[]) => void;
  title: string;
  system: OrganSystem;
}) {
  const [selected, select] = useState("");
  const [target, to] = useState("");
  const [step, set] = useState(0);
  const [msg, status] = useState("");
  const [saving, save] = useState(false);
  const drag = useRef<
    { x: number; y: number; resize: boolean; box: Box; id: string } | undefined
  >(undefined);
  const { w, h } = scene.grid;
  const n = scene.nodes.find((a) => a.id === selected) || scene.nodes[0];
  if (!n) return null;
  const count = Math.min(scene.nodes.length, step || scene.nodes.length);
  const ids = new Set(scene.nodes.slice(0, count).map((a) => a.id));
  const drawing = sceneResult({
    ...scene,
    nodes: scene.nodes.slice(0, count),
    edges: step
      ? scene.edges.filter((e) => ids.has(e.from) && ids.has(e.to))
      : scene.edges,
  });
  const image = drawing.dataUrl;
  // The picture is trimmed to its contents, so handles are placed within what it shows, not within the full grid
  const view = svgViewBox(drawing.svg);
  const kx = scene.canvas.w / w;
  const ky = scene.canvas.h / h;
  async function cards() {
    save(true);
    try {
      const drafts = scene.nodes
        .filter((a) => a.text.trim() && !a.id.startsWith("_") && a.role !== "pearl")
        .slice(0, 24)
        .map((a, i) => ({
          front: "Which label belongs at ? (" + (i + 1) + ")",
          back: a.text,
          diagram: sceneResult({
            ...scene,
            nodes: scene.nodes.map((x) =>
              x.text === a.text ? { ...x, text: "?" } : x,
            ),
          }).dataUrl,
        }));
      const added = await addFlashcards(drafts, {
        topic: title || scene.title,
        system,
        deck: "qbank",
      });
      status(added.length + " labels added to Quick Study");
    } catch (e) {
      status(String(e));
    } finally {
      save(false);
    }
  }
  return (
    <details className="space-y-3 rounded-lg border p-3 text-sm">
      <summary>Move, connect & study labels</summary>
      <p>Drag a label to move it. Drag its lower right corner to resize.</p>
      <div
        className="relative select-none"
        style={{ touchAction: "none" }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const r = e.currentTarget.getBoundingClientRect();
          const dx = ((e.clientX - d.x) * view.w) / r.width / kx,
            dy = ((e.clientY - d.y) * view.h) / r.height / ky;
          const [a, b, c, f] = d.box;
          const x = Math.max(0, Math.min(w - c + a, a + dx)),
            y = Math.max(0, Math.min(h - f + b, b + dy));
          const box = d.resize
            ? [
                a,
                b,
                Math.min(w, Math.max(a + 4, c + dx)),
                Math.min(h, Math.max(b + 4, f + dy)),
              ]
            : [x, y, x + c - a, y + f - b];
          const overlay =
            e.currentTarget.querySelector<HTMLElement>("[data-drag=true]");
          if (overlay) {
            overlay.dataset.box = JSON.stringify(box);
            Object.assign(overlay.style, style(box));
          }
        }}
        onPointerCancel={() => {
          drag.current = undefined;
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = undefined;
          const el =
            e.currentTarget.querySelector<HTMLElement>("[data-drag=true]");
          if (d && el?.dataset.box) {
            edit([
              {
                op: "update",
                id: d.id,
                data: { box: JSON.parse(el.dataset.box) },
              },
            ]);
            delete el.dataset.box;
          }
        }}
      >
        <img
          src={image}
          draggable={false}
          className="w-full"
          alt="Diagram workspace"
        />
        {scene.nodes.slice(0, count).map((a) => (
          <button
            key={a.id}
            type="button"
            data-drag={n.id === a.id}
            aria-label={"Move " + a.text}
            className={
              "absolute border " +
              (a.id === n.id
                ? "border-blue-600"
                : "border-transparent hover:border-blue-400")
            }
            style={style(a.box)}
            onPointerDown={(e) => {
              select(a.id);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                box: a.box,
                id: a.id,
                resize: e.target !== e.currentTarget,
              };
            }}
          >
            <span className="absolute -bottom-1 -right-1 h-3 w-3 rounded-full bg-blue-600" />
          </button>
        ))}
      </div>
      <label>
        Reveal {count} of {scene.nodes.length}
        <input
          className="w-full"
          type="range"
          min={1}
          max={scene.nodes.length}
          value={count}
          onChange={(e) => set(+e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <select
          className="max-w-48"
          aria-label="Connect to"
          value={target}
          onChange={(e) => to(e.target.value)}
        >
          <option value="">Connect to…</option>
          {scene.nodes
            .filter((a) => a.id !== n.id)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.text || a.id}
              </option>
            ))}
        </select>
        <button
          type="button"
          className={btn.secondary}
          disabled={
            !target ||
            target === n.id ||
            !scene.nodes.some((a) => a.id === target)
          }
          onClick={() =>
            edit([
              {
                op: "add",
                type: "edge",
                id: "edge" + Date.now(),
                data: { from: n.id, to: target, type: "arrow" },
              },
            ])
          }
        >
          Add arrow
        </button>
        <button
          type="button"
          className={btn.primary}
          disabled={saving}
          onClick={cards}
        >
          Make label cards (up to 24)
        </button>
      </div>
      <p role="status">{msg}</p>
    </details>
  );
  function style([x, y, r, b]: number[]) {
    return {
      left: ((x * kx - view.x) / view.w) * 100 + "%",
      top: ((y * ky - view.y) / view.h) * 100 + "%",
      width: (((r - x) * kx) / view.w) * 100 + "%",
      height: (((b - y) * ky) / view.h) * 100 + "%",
    };
  }
}
