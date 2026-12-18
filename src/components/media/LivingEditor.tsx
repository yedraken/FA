"use client";
import { useEffect, useState, useRef } from "react";
import {
  reposition,
  geometry,
  layers,
  renderLiving,
  parseLiving,
  exercises,
  type Living,
} from "@/lib/media/living";
import { reasons, rememberDiagram, settings, controls } from "@/lib/media/diagramQuality";
import { addFlashcards, allFlashcards } from "@/lib/notes";
import type { OrganSystem } from "@/lib/types";
import { getExam } from "@/lib/exam";
import { btn, input } from "@/components/ui/buttons";
const modes = [
  "Adjust",
  "Learn",
  "Explore",
  "Recall",
  "Locate",
  "Mechanism",
  "Pharmacology",
  "Pathology",
  "Exam",
];
export function LivingEditor({
  scene,
  topic,
  change,
  system,
  reference, draft,
}: {
  draft?:boolean;
  scene: Living;
  topic: string;
  change: (s: Living) => void;
  system: OrganSystem;
  reference?: string | null;
}) {
  const [mode, setMode] = useState("Learn"),
    [index, setIndex] = useState(0),
    [shown, reveal] = useState(false),
    [answer, choose] = useState(""),
    [hidden, hide] = useState<string[]>([]),
    [overlay, trace] = useState(false),
    [message, note] = useState(""),
    [busy, lock] = useState(false);
  const moving = useRef<number | null>(null);
  const [undo, remember] = useState<Living>();
  const part = scene.parts[index] ?? scene.parts[0],
    test = mode === "Recall" || mode === "Locate",
    exam = mode === "Exam";
  const visible = layers.filter((l) => !hidden.includes(l));
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const resize = () => setMobile(window.innerWidth < 600);
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const [reason, report] = useState<string>(reasons[0]);
  const options = settings(scene.options);
  function vote(reason: string) {
    try {
      rememberDiagram(topic || scene.title, reason, scene);
      note(
        reason === "Approved"
          ? "Saved as a preferred layout on this device."
          : "Feedback saved locally. Generate again to apply it.",
      );
    } catch {
      note("Feedback could not be saved on this device.");
    }
  }
  const flags = geometry(scene).issues;
  function select(i: number) {
    setIndex(i);
    choose("");
    reveal(false);
  }
  function switchMode(m: string) {
    setMode(m);
    select(0);
    const overlay =
      m === "Mechanism" ? "Process" : m === "Pharmacology" ? "Drug" : m === "Pathology" ? "Pathology" : "";
    hide(overlay ? layers.filter((l) => !["Structure", "Region", overlay].includes(l)) : []);
  }
  const svg = renderLiving(scene, {
    mobile,
    handles: mode === "Adjust" ? part.id : undefined,
    visible: test ? layers : visible,
    labels: mode !== "Adjust" && !exam && (!test || shown),
    focus: exam || mode === "Learn" || (mode === "Locate" && !shown) ? undefined : part.id,
    reference: overlay && !test && !exam ? (reference ?? undefined) : undefined,
  });
  async function save() {
    lock(true);
    try {
      const existing = new Set(
        (await allFlashcards())
          .filter((f) => f.exam === getExam())
          .map((f) => [f.front, f.back, f.diagram].join("|")),
      );
      const cards = exercises(scene).filter((c) => !existing.has([c.front, c.back, c.diagram].join("|")));
      const added = await addFlashcards(cards, { system, topic: scene.title, sourceType: "note" });
      note(added.length + " new review cards saved. Uncertain parts skipped.");
    } catch (e) {
      note(String(e));
    } finally {
      lock(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border border-app-border p-3">
      <strong>Structure lab</strong> · {scene.source}
      {!exam && !test && (
        <div className="flex flex-wrap gap-2">
          {(["canvas", "annotations", "appearance"] as const).map((k) => (
            <label key={k} className="text-xs capitalize">
              {k}
              <select
                className={input}
                value={options[k]}
                onChange={(e) => change({ ...scene, options: { ...options, [k]: e.target.value } })}
              >
                {controls[k].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {modes.filter(m=>!draft||["Adjust","Explore","Learn"].includes(m)).map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            className="min-h-11 rounded-lg border px-3 aria-pressed:bg-teal-700 aria-pressed:text-white"
            onClick={() => switchMode(m)}
          >
            {m}
          </button>
        ))}
      </div>
      {!test && (
        <div className="flex flex-wrap gap-3">
          {layers
            .filter((l) => scene.parts.some((p) => p.layer === l))
            .map((l) => (
              <label key={l}>
                <input
                  type="checkbox"
                  checked={visible.includes(l)}
                  onChange={() => hide(hidden.includes(l) ? hidden.filter((x) => x !== l) : [...hidden, l])}
                />{" "}
                {l}
              </label>
            ))}
          {reference && !exam && (
            <label>
              <input type="checkbox" checked={overlay} onChange={() => trace(!overlay)} /> Trace over original
            </label>
          )}
        </div>
      )}
      {test && <p>{mode === "Locate" ? "Find " + part.name : "Name the highlighted structure"}</p>}
      {/* Only our renderer produces markup. All strings escaped, all coordinates validated. */}
      <div className="overflow-auto rounded-xl bg-white">
        <div
          className="mx-auto max-w-2xl cursor-pointer [&_svg]:w-full"
          style={{ touchAction: mode === "Adjust" ? "none" : undefined }}
          onPointerDown={(e) => {
            if (mode !== "Adjust") return;
            const handle = (e.target as Element).getAttribute("data-handle");
            if (handle === null) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            moving.current = Number(handle);
            remember(scene);
          }}
          onPointerMove={(e) => {
            if (moving.current === null) return;
            const svg = e.currentTarget.querySelector("svg"),
              matrix = svg?.getScreenCTM();
            if (!matrix) return;
            const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
            change(reposition(scene, part.id, moving.current, [at.x, at.y]));
          }}
          onLostPointerCapture={() => (moving.current = null)}
          onPointerCancel={() => (moving.current = null)}
          onPointerUp={() => (moving.current = null)}
          dangerouslySetInnerHTML={{ __html: svg }}
          onClick={(e) => {
            if (mode === "Adjust") return;
            const id = (e.target as Element).closest("[data-part]")?.getAttribute("data-part");
            if (id == null || exam) return;
            if (mode === "Locate") {
              choose(+id === index ? "Correct" : "You selected " + scene.parts[+id].name);
              reveal(true);
            } else if (!test) {
              setMode("Explore");
              select(+id);
            }
          }}
        />
      </div>
      {!exam && (
        <div className="flex flex-wrap items-center gap-2">
          {!test && (
            <select
              className={input}
              value={index}
              aria-label="Structure"
              onChange={(e) => {
                if (mode !== "Adjust") setMode("Explore");
                select(+e.target.value);
              }}
            >
              {scene.parts.map((p, i) => (
                <option key={p.id} value={i}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {test && !shown && (
            <button className={btn.primary} onClick={() => reveal(true)}>
              Reveal
            </button>
          )}
          <button className={btn.primary} onClick={() => select((index + 1) % scene.parts.length)}>
            Next structure
          </button>
          {(!test || shown) && (
            <p aria-live="polite">
              {answer} <b>{part.name}</b> · {part.fact || "No explanation supplied."}
            </p>
          )}
        </div>
      )}
      {!test && !exam && (
        <>
          {mode === "Adjust" && (
            <div>
              Drag the white landmarks. Child structures follow their container.{" "}
              {undo && (
                <button
                  className={btn.primary}
                  onClick={() => {
                    change(undo);
                    remember(undefined);
                  }}
                >
                  Undo drag
                </button>
              )}
            </div>
          )}
          <details>
            <summary>Correct geometry, labels and questions</summary>
            <form
              key={JSON.stringify(scene)}
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  change(parseLiving(JSON.parse(String(new FormData(e.currentTarget).get("scene")))));
                  select(0);
                  note("Updated. Save to Reservoir to reuse.");
                } catch (err) {
                  note(String(err));
                }
              }}
            >
              <textarea
                aria-label="Structure plan"
                className="w-full font-mono text-xs"
                rows={14}
                name="scene"
                defaultValue={JSON.stringify(scene, null, 2)}
              />
              <button className={btn.primary}>Apply corrections</button>
            </form>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn.secondary} disabled={draft} onClick={() => vote("Approved")}>
              Prefer this layout
            </button>
            <select
              className={input}
              value={reason}
              aria-label="Reason for rejecting this layout"
              onChange={(e) => report(e.target.value)}
            >
              {reasons.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <button className={btn.secondary} onClick={() => vote(reason)}>
              Reject this layout
            </button>
          </div>
          <p className="text-xs">Compare with the source before saving. {flags.join(" · ")}</p>
          <button
            className={btn.primary}
            disabled={draft || busy || flags.some((x) => !x.startsWith("Verify"))}
            onClick={save}
          >
            Approve and add recall cards
          </button>
          <a
            className="ml-3 underline"
            download="structure.svg"
            href={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)}
          >
            Export current view
          </a>
          <p role="status">{message}</p>
        </>
      )}
    </section>
  );
}
