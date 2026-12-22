"use client";

// The heart behind an ECG: the impulse in the conduction system, the wave through the muscle and the net electrical
// arrow, in step with the trace. Drawn frame by frame outside React; React only hears about a change of phase.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { btn } from "@/components/ui/buttons";
import {
  ANATOMY,
  ARROW_ORIGIN,
  ATRIAL_CELLS,
  AV_NODE,
  buildConductionScene,
  flattenPath,
  GRID,
  INJURIES,
  PATHWAYS,
  phaseAt,
  pointAlong,
  recipeFor,
  SA_NODE,
  VENTRICULAR_CELLS,
  VIEW,
  type ConductionEcgId,
  type ConductionScene,
  type PathwayId,
  type Phase,
  type TissueCell,
} from "@/lib/media/cardiacActivation";
import { CONDUCTION_GUIDE, describeLead, describeMoment, PHASE_LABEL } from "@/lib/media/conductionText";
import { CHEST_LEADS, leadAxis, LEADS, leadSignalFn, LIMB_LEADS, rhythmTrackFor, type CascadeEcgModel, type LeadName, type Vec3 } from "@/lib/media/cascadeEcg";

const SPEEDS = [
  { value: 0.1, label: "1/10 speed" },
  { value: 0.25, label: "1/4 speed" },
  { value: 1, label: "Real time" },
];
const PATHWAY_IDS = Object.keys(PATHWAYS) as PathwayId[];
const viewBox = `${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`;
const STRIP_W = 720;

/** Red bar across a blocked bundle or fascicle, and its label in the cavity beside it. */
const BLOCK_MARKS: Partial<Record<PathwayId, { bar: string; text: string; x: number; y: number; end?: boolean }>> = {
  leftBundle: { bar: "M546 446 L570 440", text: "Left bundle", x: 604, y: 508 },
  rightBundle: { bar: "M518 446 L546 456", text: "Right bundle", x: 516, y: 484, end: true },
  leftAnterior: { bar: "M616 434 L610 462", text: "Anterior fascicle", x: 592, y: 486 },
  leftPosterior: { bar: "M560 502 L588 490", text: "Posterior fascicle", x: 600, y: 500 },
};
/** Where a dropped beat dies when the AV node has let it through */
const BELOW_NODE: [number, number] = [534, 466];

type Rgb = [number, number, number];
const FRONT: Rgb = [255, 226, 104];
const ACTIVE: Rgb = [233, 92, 58];
const INJURED: Rgb = [205, 82, 205];
const RECOVERING: Rgb = [70, 172, 222];

/** Writes the colour of one spot of muscle: `since` ms after it fired, `left` ms before it recovers. */
function tint(out: Uint8ClampedArray, k: number, since: number, left: number, active: Rgb) {
  if (since < 0 || left < -85) return;
  let from = FRONT;
  let to = active;
  let u = Math.max(0, Math.min(1, (since - 7) / 14));
  if (left <= 25) {
    from = active;
    to = RECOVERING;
    u = Math.min(1, (25 - left) / 50);
  }
  out[k] = from[0] + (to[0] - from[0]) * u;
  out[k + 1] = from[1] + (to[1] - from[1]) * u;
  out[k + 2] = from[2] + (to[2] - from[2]) * u;
  // Soft leading edge, then a fade back to resting muscle.
  out[k + 3] = 240 * Math.min(1, (since + 1) / 3) * (left < -25 ? (85 + left) / 60 : 1);
}

/** Paint dots per grid cell. Times are blended between cells, so the front is a smooth curve, not a staircase. */
const FINE = 3;
const PAINT_W = GRID.cols * FINE;
const PAINT_H = GRID.rows * FINE;

interface Blend {
  dot: Uint32Array;
  /** Four cells and their weights for every dot */
  cells: Uint32Array;
  weights: Float32Array;
}

function blendFor(cells: TissueCell[]): Blend {
  // Every grid square near the muscle borrows its nearest cell, so the paint runs right up to the drawn edge.
  const nearest = new Int32Array(GRID.cols * GRID.rows).fill(-1);
  const best = new Float64Array(nearest.length).fill(Infinity);
  cells.forEach((c, i) => {
    const col = c.index % GRID.cols;
    const row = Math.floor(c.index / GRID.cols);
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (col + dx < 0 || col + dx >= GRID.cols || row + dy < 0 || row + dy >= GRID.rows) continue;
        const k = (row + dy) * GRID.cols + col + dx;
        const d = dx * dx + dy * dy;
        if (d < best[k]) {
          best[k] = d;
          nearest[k] = i;
        }
      }
    }
  });
  const dots: number[] = [];
  const four: number[] = [];
  const weights: number[] = [];
  for (let y = 0; y < PAINT_H; y++) {
    for (let x = 0; x < PAINT_W; x++) {
      const gx = (x + 0.5) / FINE - 0.5;
      const gy = (y + 0.5) / FINE - 0.5;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      const centre = nearest[Math.max(0, Math.round(gy)) * GRID.cols + Math.max(0, Math.round(gx))] ?? -1;
      if (centre < 0) continue;
      dots.push(y * PAINT_W + x);
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const col = cx + dx;
        const row = cy + dy;
        const cell = col < 0 || row < 0 || col >= GRID.cols || row >= GRID.rows ? -1 : nearest[row * GRID.cols + col];
        four.push(cell < 0 ? centre : cell);
        weights.push((dx ? gx - cx : 1 - gx + cx) * (dy ? gy - cy : 1 - gy + cy));
      }
    }
  }
  return { dot: Uint32Array.from(dots), cells: Uint32Array.from(four), weights: Float32Array.from(weights) };
}

const blendTimes = (b: Blend, times: ArrayLike<number>): Float32Array =>
  Float32Array.from(b.dot, (_, i) => {
    let v = 0;
    for (let k = i * 4; k < i * 4 + 4; k++) v += times[b.cells[k]] * b.weights[k];
    return v;
  });

let blends: { atria: Blend; ventricles: Blend } | null = null;
const getBlends = () => (blends ??= { atria: blendFor(ATRIAL_CELLS), ventricles: blendFor(VENTRICULAR_CELLS) });

interface Paint {
  tile: HTMLCanvasElement;
  image: ImageData;
  atria: Blend;
  ventricles: Blend;
  atrialFire: Float32Array;
  fire: Float32Array;
  recover: Float32Array;
  injured: Float32Array;
  atrialShape: Path2D;
  muscleShape: Path2D;
}

function preparePaint(scene: ConductionScene): Paint {
  const { atria, ventricles } = getBlends();
  const muscleShape = new Path2D(ANATOMY.ventricles);
  muscleShape.addPath(new Path2D(ANATOMY.rightVentricle));
  muscleShape.addPath(new Path2D(ANATOMY.leftVentricle));
  return {
    tile: Object.assign(document.createElement("canvas"), { width: PAINT_W, height: PAINT_H }),
    image: new ImageData(PAINT_W, PAINT_H),
    atria,
    ventricles,
    atrialFire: blendTimes(atria, scene.plan.atrial),
    fire: blendTimes(ventricles, scene.plan.ventricular),
    recover: blendTimes(ventricles, scene.plan.recovery),
    injured: blendTimes(ventricles, scene.plan.injured),
    atrialShape: new Path2D(ANATOMY.atria),
    muscleShape,
  };
}

function paintMuscle(canvas: HTMLCanvasElement, paint: Paint, scene: ConductionScene, t: number) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const scale = canvas.width / VIEW.w;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  const { image, tile } = paint;

  const layer = (shape: Path2D, rule: CanvasFillRule, fill: (out: Uint8ClampedArray) => void) => {
    image.data.fill(0);
    fill(image.data);
    tile.getContext("2d")!.putImageData(image, 0, 0);
    g.save();
    g.setTransform(scale, 0, 0, scale, -VIEW.x * scale, -VIEW.y * scale);
    g.clip(shape, rule);
    g.drawImage(tile, VIEW.x, VIEW.y, GRID.cols * GRID.step, GRID.rows * GRID.step);
    g.restore();
  };

  const a = scene.atrial.findLast((b) => t >= b.t);
  if (a && t - a.t < 420) {
    const rel = t - a.t;
    layer(paint.atrialShape, "nonzero", (out) => {
      const { dot: dots } = paint.atria;
      for (let i = 0; i < dots.length; i++) tint(out, dots[i] * 4, rel - paint.atrialFire[i], 170 + paint.atrialFire[i] - rel, ACTIVE);
    });
  }
  const v = scene.ventricular.findLast((b) => t >= b.t);
  if (v && t - v.t < 800) {
    const rel = t - v.t;
    layer(paint.muscleShape, "evenodd", (out) => {
      const { dot: dots } = paint.ventricles;
      for (let i = 0; i < dots.length; i++) tint(out, dots[i] * 4, rel - paint.fire[i], paint.recover[i] - rel, paint.injured[i] > 0.5 ? INJURED : ACTIVE);
    });
  }
}

const LINES = Object.fromEntries(PATHWAY_IDS.map((id) => [id, flattenPath(PATHWAYS[id])])) as Record<PathwayId, [number, number][]>;

/** Arrow length on screen. A square root keeps the small P and T arrows visible beside a large QRS. */
const reach = (mv: number, full: number) => full * Math.sqrt(Math.min(mv, 1.9) / 1.9);

function arrowPath([ox, oy]: [number, number], dx: number, dy: number, full: number, size: number): string {
  const mv = Math.hypot(dx, dy);
  if (mv < 0.025) return "";
  const len = reach(mv, full);
  const [ux, uy] = [dx / mv, dy / mv];
  const head = Math.min(size, len * 0.55);
  const [tx, ty] = [ox + ux * len, oy + uy * len];
  const [bx, by] = [tx - ux * head, ty - uy * head];
  const f = (n: number) => n.toFixed(1);
  const w = head * 0.62;
  const s = Math.min(size * 0.2, head * 0.3);
  return `M${f(ox - uy * s)} ${f(oy + ux * s)}L${f(bx - uy * s)} ${f(by + ux * s)}L${f(bx - uy * w)} ${f(by + ux * w)}L${f(tx)} ${f(ty)}L${f(bx + uy * w)} ${f(by - ux * w)}L${f(bx + uy * s)} ${f(by - ux * s)}L${f(ox + uy * s)} ${f(oy - ux * s)}Z`;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The trace for one lead over the looped window, on ECG paper squares (1 mm = 40 ms = 0.1 mV). */
function useStrip(scene: ConductionScene, model: CascadeEcgModel, lead: LeadName) {
  return useMemo(() => {
    const signal = leadSignalFn(model, lead, rhythmTrackFor(model, 10500));
    const span = scene.end - scene.start;
    const mm = STRIP_W / (span / 40);
    const points: [number, number][] = [];
    for (let t = scene.start; t <= scene.end; t += 3) points.push([((t - scene.start) / span) * STRIP_W, signal(t)]);
    const top = Math.max(0.6, ...points.map((p) => p[1])) + 0.15;
    const bottom = Math.min(-0.3, ...points.map((p) => p[1])) - 0.15;
    const pxPerMv = mm * 10;
    const height = Math.round((top - bottom) * pxPerMv);
    const base = top * pxPerMv;
    const y = (mv: number) => base - mv * pxPerMv;
    return { signal, height, mm, y, d: "M" + points.map(([x, mv]) => `${x.toFixed(1)} ${y(mv).toFixed(1)}`).join("L") };
  }, [scene, model, lead]);
}

export function ConductionViewer({ ecgId, model }: { ecgId: ConductionEcgId; model: CascadeEcgModel }) {
  const guide = CONDUCTION_GUIDE[ecgId];
  const recipe = recipeFor(ecgId);
  const injury = recipe.injury ? INJURIES[recipe.injury] : undefined;
  const stopsBelow = recipe.stopsAt === "bundles";
  const scene = useMemo(() => buildConductionScene(ecgId, model), [ecgId, model]);
  const [lead, setLead] = useState<LeadName>(guide.lead);
  const [speed, setSpeed] = useState(recipe.stopsAt ? 0.25 : 0.1);
  const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [moment, setMoment] = useState(() => describeMoment(scene, scene.start));
  const strip = useStrip(scene, model, lead);
  const axis = useMemo(() => leadAxis(model, lead), [model, lead]);
  const span = scene.end - scene.start;

  const now = useRef(scene.start);
  const canvas = useRef<HTMLCanvasElement>(null);
  const paint = useRef<{ scene: ConductionScene; paint: Paint } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const parts = useRef(new Map<string, SVGElement>());
  const slider = useRef<HTMLInputElement>(null);

  const draw = useCallback(
    (t: number) => {
      const box = root.current;
      if (!box || !canvas.current) return;
      if (paint.current?.scene !== scene) paint.current = { scene, paint: preparePaint(scene) };
      paintMuscle(canvas.current, paint.current.paint, scene, t);
      const part = (name: string) => {
        let el = parts.current.get(name);
        if (!el?.isConnected) {
          el = box.querySelector<SVGElement>(`[data-live="${name}"]`)!;
          parts.current.set(name, el);
        }
        return el;
      };
      const { plan } = scene;

      // Conduction system: each stretch lights up behind the moving impulse, then fades.
      const a = scene.atrial.findLast((b) => t >= b.t);
      const v = scene.ventricular.findLast((b) => t >= b.t - 60);
      const lit = new Map<PathwayId, { u: number; glow: number }>();
      const run = (from: number, to: number, id: PathwayId, rel: number) => {
        if (rel >= from && rel < to + 130) lit.set(id, { u: Math.min(1, (rel - from) / (to - from)), glow: rel <= to ? 1 : 1 - (rel - to) / 130 });
      };
      if (a) for (const r of plan.atrialRuns) run(r.from, r.to, r.id, t - a.t);
      if (v) for (const r of plan.ventricularRuns) if (!(r.id === "his" && v.from === "escape")) run(r.from, r.to, r.id, t - v.t);
      if (a?.qrs == null && a && stopsBelow) {
        // Past the AV node, along the His bundle, and no further than the top of the right bundle.
        const rel = t - a.t - plan.pr;
        run(-35, -20, "his", rel);
        run(-20, 60, "rightBundle", Math.min(rel, -2));
        if (rel > -2 && rel < 128) lit.set("rightBundle", { u: 0.225, glow: 1 - Math.max(0, rel) / 130 });
      }
      for (const id of PATHWAY_IDS) {
        const line = part(`line-${id}`);
        const head = part(`head-${id}`);
        const on = lit.get(id);
        line.setAttribute("opacity", on ? on.glow.toFixed(2) : "0");
        head.setAttribute("opacity", on && on.u < 1 ? "1" : "0");
        if (!on) continue;
        line.setAttribute("stroke-dasharray", `${on.u.toFixed(3)} 2`);
        const [x, y] = pointAlong(LINES[id], on.u);
        head.setAttribute("cx", x.toFixed(1));
        head.setAttribute("cy", y.toFixed(1));
      }

      // Nodes
      const sinceSa = a ? t - a.t : Infinity;
      part("sa").setAttribute("opacity", sinceSa < 120 ? (1 - sinceSa / 120).toFixed(2) : "0");
      const inNode = a ? t - a.t - plan.avArrival : -1;
      const dropped = !!a && a.qrs == null;
      const release = dropped && !stopsBelow ? 190 : (a?.qrs != null ? a.qrs - a.t : plan.pr) + plan.via - 35 - plan.avArrival;
      const held = inNode >= 0 && inNode < release;
      part("av").setAttribute("opacity", held ? "1" : "0");
      part("av").setAttribute("r", (15 + 4 * Math.sin(inNode / 14)).toFixed(1));
      part("av").setAttribute("stroke", held && dropped && !stopsBelow && inNode > 60 ? "#ff5a5a" : "#ffd84d");
      const died = dropped && (stopsBelow ? t - a.t > plan.pr - 4 && t - a.t < plan.pr + 190 : held && inNode > 60);
      part("stopped").setAttribute("opacity", died ? "1" : "0");
      // The hatched wall brightens while injury current is flowing (ST segment and early T wave).
      if (injury?.face && v) {
        const flow = t - v.t > plan.qrsEnd - 15 && t - v.t < scene.model.t.t + 40;
        part("face").setAttribute("opacity", flow ? "0.85" : "0.4");
      }
      part("escape").setAttribute("opacity", v?.from === "escape" && t >= v.t - 40 && t < v.t + 60 ? "1" : "0");

      // Net arrow, its shadow on the lead, and the same arrow seen from the feet
      const vec = scene.vector(t);
      part("arrow").setAttribute("d", arrowPath(ARROW_ORIGIN, vec[0], vec[1], 165, 30));
      part("arrow-flat").setAttribute("d", arrowPath([100, 78], vec[0], -vec[2], 58, 15));
      const mv = dot(vec, axis);
      const along = (Math.sign(mv) * reach(Math.abs(mv), 165)) / (Math.hypot(axis[0], axis[1]) || 1);
      const shadow = part("shadow");
      shadow.setAttribute("x2", (ARROW_ORIGIN[0] + axis[0] * along).toFixed(1));
      shadow.setAttribute("y2", (ARROW_ORIGIN[1] + axis[1] * along).toFixed(1));
      shadow.setAttribute("opacity", axis[2] === 0 && Math.abs(mv) >= 0.04 ? "0.95" : "0");
      shadow.setAttribute("stroke", mv > 0 ? "#4ade80" : "#fb7185");
      const words = describeLead(lead, mv);
      if (part("lead-text").textContent !== words) part("lead-text").textContent = words;

      // Trace cursor
      const x = (((t - scene.start) / span) * STRIP_W).toFixed(1);
      part("cursor").setAttribute("transform", `translate(${x} 0)`);
      part("cursor-dot").setAttribute("cy", strip.y(strip.signal(t)).toFixed(1));
      if (slider.current) {
        slider.current.value = String(Math.round(t - scene.start));
        slider.current.setAttribute("aria-valuetext", `${((t - scene.start) / 1000).toFixed(2)} seconds, ${PHASE_LABEL[phaseAt(scene, t).phase]}`);
      }
      setMoment((was) => {
        const next = describeMoment(scene, t);
        return next.phase === was.phase && next.text === was.text ? was : next;
      });
    },
    [scene, axis, lead, strip, span, stopsBelow, injury],
  );

  const seek = useCallback(
    (t: number) => {
      now.current = Math.max(scene.start, Math.min(scene.end - 1, t));
      draw(now.current);
    },
    [draw, scene],
  );

  useEffect(() => {
    let frame = requestAnimationFrame(() => draw(now.current));
    if (!playing) return () => cancelAnimationFrame(frame);
    let last = performance.now();
    const tick = (at: number) => {
      // A long gap means the tab was hidden or the phone stalled: carry on from here rather than jumping ahead.
      now.current += Math.min(60, Math.max(0, at - last)) * speed;
      last = at;
      if (now.current >= scene.end) now.current = scene.start + ((now.current - scene.end) % span);
      draw(now.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [draw, playing, speed, scene, span]);

  const step = (dir: 1 | -1, phase?: Phase) => {
    setPlaying(false);
    const list = phase ? scene.moments.filter((k) => k.phase === phase) : scene.moments;
    const next = dir > 0 ? (list.find((k) => k.t > now.current + 1) ?? list[0]) : (list.findLast((k) => k.t < now.current - 1) ?? list[list.length - 1]);
    if (next) seek(next.t);
  };

  const phases = (["P", "PR", "Blocked", "Delta", "QRS", "ST", "T"] as Phase[]).filter((p) => scene.moments.some((k) => k.phase === p));
  const chip = (on: boolean) => `min-h-9 rounded-md border px-2.5 text-xs font-medium ${on ? "border-app-accent bg-app-accent text-white" : "border-app-border bg-app-surface text-app-text hover:border-app-accent"}`;
  const swapped = ecgId === "lead_swap_la_ra" && LIMB_LEADS.includes(lead) && lead !== "aVF";
  const frontal = axis[2] === 0;
  const end = (v: Vec3, r: number): [number, number] => [ARROW_ORIGIN[0] + v[0] * r, ARROW_ORIGIN[1] + v[1] * r];
  const [px, py] = end(axis, 196);
  const [qx, qy] = end(axis, -196);
  const [ix, iy] = end(LEADS[lead], 196);
  const blocked = new Set<PathwayId>(recipe.blocked);
  // Blocking a whole bundle silences its fascicles too, so only the highest block is marked.
  const marks = (["leftBundle", "rightBundle", "leftAnterior", "leftPosterior"] as const).flatMap((id) => {
    const mark = BLOCK_MARKS[id];
    const covered = (id === "leftAnterior" || id === "leftPosterior") && blocked.has("leftBundle");
    return mark && blocked.has(id) && !covered ? [{ id, ...mark }] : [];
  });
  const chestLeads: LeadName[] = recipe.injury === "posterior" ? [...CHEST_LEADS, "V8"] : CHEST_LEADS;

  return (
    <section ref={root} aria-label="Electrical activity in the heart" className="space-y-3 rounded-xl border border-app-border bg-app-surface p-3">
      <p className="text-sm">
        <strong>What to watch.</strong> {guide.watch}
      </p>

      {injury && (
        <p className="text-sm">
          <strong>Injured:</strong> {injury.label}.
          {injury.face && ` The ${injury.face.side} wall lies ${injury.face.side === "front" ? "in front of" : "behind"} this slice, so it is outlined over the left ventricle.`}
        </p>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="relative overflow-hidden rounded-lg bg-[#0e1626]" style={{ aspectRatio: `${VIEW.w} / ${VIEW.h}` }}>
          <svg viewBox={viewBox} className="absolute inset-0 h-full w-full" aria-hidden="true">
            <defs>
              <pattern id="cv-injury" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="9" height="9" fill="#5b3a63" />
                <rect width="4" height="9" fill="#a35fae" />
              </pattern>
              <clipPath id="cv-muscle">
                <path d={`${ANATOMY.ventricles} ${ANATOMY.rightVentricle} ${ANATOMY.leftVentricle}`} clipRule="evenodd" />
              </clipPath>
            </defs>
            <path d={ANATOMY.superiorVenaCava} fill="#26375a" />
            <path d={ANATOMY.inferiorVenaCava} fill="#26375a" />
            <path d={ANATOMY.atria} fill="#6d4550" stroke="#a56a75" strokeWidth="3" />
            <path d={ANATOMY.rightAtrium} fill="#5b4152" />
            <path d={ANATOMY.leftAtrium} fill="#64424c" />
            <path d={ANATOMY.ventricles} fill="#7d4a53" stroke="#a56a75" strokeWidth="3" />
            {injury?.muscle.map((d) => <path key={d} d={d} fill="url(#cv-injury)" clipPath="url(#cv-muscle)" />)}
            {injury?.innerLayer && <path d={ANATOMY.leftVentricle} fill="none" stroke="url(#cv-injury)" strokeWidth="28" clipPath="url(#cv-muscle)" />}
            <path d={ANATOMY.rightVentricle} fill="#1d2a45" stroke="#4a5f8c" strokeWidth="1.5" />
            <path d={ANATOMY.leftVentricle} fill="#33222f" stroke="#7c5262" strokeWidth="1.5" />
          </svg>
          <canvas ref={canvas} width={VIEW.w} height={VIEW.h} className="absolute inset-0 h-full w-full" aria-hidden="true" />
          <svg viewBox={viewBox} className="absolute inset-0 h-full w-full" role="img" aria-label={`Heart in four-chamber view with its conduction system. ${guide.watch}`} fontFamily="system-ui, sans-serif">
            <path d={`${ANATOMY.atria} ${ANATOMY.ventricles}`} fill="none" stroke="#a56a75" strokeWidth="3" strokeLinejoin="round" />
            <path d={`${ANATOMY.rightVentricle} ${ANATOMY.leftVentricle}`} fill="none" stroke="#3a2436" strokeWidth="2.5" />
            <path d={`${ANATOMY.rightAtrium} ${ANATOMY.leftAtrium}`} fill="none" stroke="#1a0f18" strokeOpacity="0.35" strokeWidth="2" />
            <path d={ANATOMY.ring} fill="none" stroke="#d9cdb4" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
            <path d={ANATOMY.valves} fill="none" stroke="#d9cdb4" strokeWidth="4" strokeLinecap="round" />
            {recipe.accessory && <path d="M334 452 L348 476" stroke="#0e1626" strokeWidth="13" />}
            {injury?.face && (
              <path data-live="face" d={injury.face.d} fill="url(#cv-injury)" fillOpacity="0.6" stroke="#f0c4f5" strokeWidth="2.5" strokeDasharray={injury.face.side === "back" ? "3 6" : "9 5"} strokeLinejoin="round" opacity="0.4" />
            )}
            <g fill="#ffffff" fillOpacity="0.6" fontSize="19" fontWeight="700" textAnchor="middle" pointerEvents="none">
              <text x="336" y="400">RA</text>
              <text x="664" y="350">LA</text>
              <text x="398" y="502">RV</text>
              <text x="662" y="574">LV</text>
            </g>

            {PATHWAY_IDS.filter((id) => id !== "accessory" || recipe.accessory).map((id) => (
              <path
                key={id}
                d={PATHWAYS[id]}
                fill="none"
                stroke={blocked.has(id) ? "#8b93a5" : "#f1e3b4"}
                strokeOpacity={blocked.has(id) ? 0.55 : 0.6}
                strokeWidth={id === "accessory" ? 5 : 3}
                strokeDasharray={blocked.has(id) ? "3 7" : id === "leftAnterior" || id === "bachmann" || id.startsWith("internodal") ? "7 5" : undefined}
                strokeLinecap="round"
              />
            ))}
            {PATHWAY_IDS.map((id) => (
              <path key={id} data-live={`line-${id}`} d={PATHWAYS[id]} pathLength={1} fill="none" stroke="#ffe45c" strokeWidth="6" strokeLinecap="round" opacity="0" />
            ))}

            {/* Lead direction, with the arrow's shadow on it: the length of the shadow is the height of the trace */}
            {frontal && (
              <g>
                <line x1={qx} y1={qy} x2={px} y2={py} stroke="#93c5fd" strokeWidth="2" strokeDasharray="5 6" />
                {swapped && <circle cx={ix} cy={iy} r="17" fill="none" stroke="#fbbf24" strokeWidth="2" strokeDasharray="4 4" />}
                <circle cx={px} cy={py} r="19" fill="#1d4ed8" stroke="#bfdbfe" strokeWidth="2" />
                <text x={px} y={py + 5.5} textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff">
                  {lead}
                </text>
              </g>
            )}
            <line data-live="shadow" x1={ARROW_ORIGIN[0]} y1={ARROW_ORIGIN[1]} x2={ARROW_ORIGIN[0]} y2={ARROW_ORIGIN[1]} strokeWidth="9" strokeLinecap="round" opacity="0" />
            <path data-live="arrow" d="" fill="#ffffff" stroke="#0b1220" strokeWidth="3" strokeLinejoin="round" paintOrder="stroke" />

            <circle cx={SA_NODE[0]} cy={SA_NODE[1]} r="8" fill="#ffd84d" stroke="#0b1220" strokeWidth="2" />
            <circle data-live="sa" cx={SA_NODE[0]} cy={SA_NODE[1]} r="17" fill="none" stroke="#ffd84d" strokeWidth="5" opacity="0" />
            <circle cx={AV_NODE[0]} cy={AV_NODE[1]} r="8" fill="#ffd84d" stroke="#0b1220" strokeWidth="2" />
            <circle data-live="av" cx={AV_NODE[0]} cy={AV_NODE[1]} r="15" fill="none" stroke="#ffd84d" strokeWidth="5" opacity="0" />
            <circle data-live="escape" cx="512" cy="406" r="14" fill="none" stroke="#7dd3fc" strokeWidth="5" opacity="0" />
            {PATHWAY_IDS.map((id) => (
              <circle key={id} data-live={`head-${id}`} r="7" fill="#fff8d6" stroke="#ffb300" strokeWidth="3" opacity="0" />
            ))}

            {ecgId === "complete_heart_block" && <path d="M494 384 L482 408" stroke="#ff5a5a" strokeWidth="7" strokeLinecap="round" />}
            {marks.map(({ id, bar }) => (
              <path key={id} d={bar} stroke="#ff5a5a" strokeWidth="7" strokeLinecap="round" />
            ))}
            <path data-live="stopped" d="M-10 -10 L10 10 M10 -10 L-10 10" transform={`translate(${(stopsBelow ? BELOW_NODE : AV_NODE).join(" ")})`} stroke="#ff5a5a" strokeWidth="6" strokeLinecap="round" opacity="0" />

            <g fontSize="16" fontWeight="600" fill="#fff" stroke="#0e1626" strokeWidth="4" paintOrder="stroke" strokeLinejoin="round">
              <text x="372" y="326" textAnchor="middle">SA node</text>
              <text x="450" y="378" textAnchor="end">AV node</text>
              {recipe.accessory && (
                <text x="280" y="522">
                  Extra pathway
                </text>
              )}
              {marks.map(({ id, text, x, y, end: right }) => (
                <text key={id} textAnchor={right ? "end" : "start"} fill="#ffb4b4">
                  <tspan x={x} y={y}>
                    {text}
                  </tspan>
                  <tspan x={x} y={y + 19}>
                    blocked
                  </tspan>
                </text>
              ))}
              {ecgId === "complete_heart_block" && (
                <text x="500" y="376" fill="#bae6fd">
                  Back-up pacemaker
                </text>
              )}
            </g>
          </svg>
        </div>

        {/* On a phone the caption moves up under the trace, so heart, trace and explanation share one screen. */}
        <div className="flex min-w-0 flex-col gap-3 max-lg:contents">
          <div className="min-h-[9.5rem] rounded-lg border border-app-border bg-app-bg p-3 max-lg:order-2" aria-live={playing ? "off" : "polite"}>
            <h3 className="text-base font-semibold">{PHASE_LABEL[moment.phase]}</h3>
            <p className="mt-1 text-sm">{moment.text}</p>
          </div>
          <p data-live="lead-text" className="min-h-[2.6rem] text-sm font-medium max-lg:order-4" />
          {swapped && <p className="text-xs text-app-muted max-lg:order-4">The dashed ring is where lead {lead} should look from. The solid marker is where it looks from with the arm wires swapped.</p>}
          <div className="flex items-center gap-3 max-lg:order-5">
            <svg viewBox="0 0 200 156" className="w-40 shrink-0 rounded-lg bg-[#0e1626]" role="img" aria-label="The same arrow seen from the feet, with the chest leads around it">
              <ellipse cx="100" cy="78" rx="70" ry="52" fill="#1b2640" stroke="#52658f" strokeWidth="2" />
              {chestLeads.map((l) => {
                const [x, , z] = LEADS[l];
                const n = Math.hypot(x, z);
                const cx = 100 + (x / n) * 80;
                const cy = 78 - (z / n) * 63;
                return (
                  <g key={l}>
                    <circle cx={cx} cy={cy} r="10.5" fill={l === lead ? "#1d4ed8" : "#2b3a5c"} stroke={l === lead ? "#bfdbfe" : "none"} strokeWidth="1.5" />
                    <text x={cx} y={cy + 3.6} textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
                      {l}
                    </text>
                  </g>
                );
              })}
              <path data-live="arrow-flat" d="" fill="#fff" />
              <text x="100" y="124" textAnchor="middle" fontSize="11" fill="#a9b8d8">
                Back
              </text>
            </svg>
            <p className="text-xs text-app-muted">The same arrow from below, front of the chest at the top. This is the view V1–V6 have, and it shows front-to-back movement the heart picture can&apos;t.</p>
          </div>
          <div className="flex flex-wrap gap-1 max-lg:order-4" role="group" aria-label="Choose a lead">
            {[...LIMB_LEADS, ...chestLeads].map((l) => (
              <button key={l} type="button" aria-pressed={l === lead} className={`${chip(l === lead)} min-w-11`} onClick={() => setLead(l)}>
                {l}
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-1 max-lg:order-1 lg:col-span-2">
          <svg
            viewBox={`0 0 ${STRIP_W} ${strip.height}`}
            className="block w-full cursor-pointer rounded-lg border border-rose-300/70 bg-[#fff8f8]"
            role="img"
            aria-label={`Lead ${lead} trace in step with the heart`}
            onPointerDown={(e) => {
              const { left, width } = e.currentTarget.getBoundingClientRect();
              setPlaying(false);
              seek(scene.start + ((e.clientX - left) / width) * span);
            }}
          >
            <defs>
              <pattern id="cv-paper" width={strip.mm * 5} height={strip.mm * 5} patternUnits="userSpaceOnUse">
                <path d={[1, 2, 3, 4].map((k) => `M${k * strip.mm} 0V${strip.mm * 5}M0 ${k * strip.mm}H${strip.mm * 5}`).join("")} stroke="#f7c8ce" strokeWidth="0.6" />
                <path d={`M0 0V${strip.mm * 5}M0 0H${strip.mm * 5}`} stroke="#e88a96" strokeWidth="1.4" />
              </pattern>
            </defs>
            <rect width={STRIP_W} height={strip.height} fill="url(#cv-paper)" />
            <path d={strip.d} fill="none" stroke="#111827" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <text x="8" y="20" fontSize="16" fontWeight="700" fill="#1e293b" stroke="#fff8f8" strokeWidth="4" paintOrder="stroke">
              {lead}
            </text>
            <g data-live="cursor">
              <line y2={strip.height} stroke="#1d4ed8" strokeWidth="2.5" />
              <circle data-live="cursor-dot" r="6" fill="#1d4ed8" stroke="#fff" strokeWidth="2" />
            </g>
          </svg>
          <input
            ref={slider}
            type="range"
            min={0}
            max={Math.floor(span) - 1}
            step={5}
            defaultValue={0}
            aria-label="Move through the heartbeat"
            className="block h-8 w-full accent-app-accent"
            onChange={(e) => {
              setPlaying(false);
              seek(scene.start + Number(e.target.value));
            }}
          />
        </div>
        <div className="min-w-0 max-lg:order-3 lg:col-span-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={`${btn.primary} min-w-20`} onClick={() => setPlaying((p) => !p)}>
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" className={btn.secondary} aria-label="Back a step" onClick={() => step(-1)}>
              Back
            </button>
            <button type="button" className={btn.secondary} aria-label="Next step" onClick={() => step(1)}>
              Next
            </button>
            <label className="flex items-center gap-1.5 text-xs">
              <span className="sr-only">Playback speed</span>
              <select className="min-h-9 rounded-md border border-app-border bg-app-surface px-2" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Jump to part of the beat">
              {phases.map((p) => (
                <button key={p} type="button" aria-pressed={moment.phase === p} className={chip(moment.phase === p)} onClick={() => step(1, p)}>
                  {PHASE_LABEL[p]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-app-muted" aria-label="Key">
        {(
          [
            ["#ffe268", "Firing now"],
            ["#e95c3a", "Depolarised"],
            ["#46acde", "Recovering"],
            ...(injury ? [["#cd52cd", "Injured"]] : []),
          ] as [string, string][]
        ).map(([colour, name]) => (
          <li key={name} className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-black/20" style={{ background: colour }} />
            {name}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-sm border border-black/40 bg-white" /> Net arrow (small arrows enlarged)
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-1.5 w-4 rounded bg-[#4ade80]" /> towards the lead, <span className="h-1.5 w-4 rounded bg-[#fb7185]" /> away
        </li>
      </ul>
      <p className="text-xs text-app-muted">
        Teaching schematic. The arrow and trace come from the same ECG model. The route through the muscle is simplified to one flat slice, so it won&apos;t match any one patient.
        {recipe.accessory && " This example has a right-sided pathway. Many real ones are on the left, which changes the direction of the delta wave."}
        {recipe.injury && ["inferior", "inferolateral", "wraparound"].includes(recipe.injury) && " The inferior wall faces the diaphragm, so in this view it is drawn along the lower border."}
        {ecgId === "lpfb" && " Left posterior fascicular block is rare on its own. Rule out right ventricular strain, pulmonary embolism and a lateral infarct first."}
      </p>
    </section>
  );
}
