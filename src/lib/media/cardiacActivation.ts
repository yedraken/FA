// Where the electrical impulse is in the heart at each moment of a simulated ECG (pure TypeScript, no DOM).
//
// The trace and the net arrow come from the ECG engine's own electrical vector. This file adds the part a surface
// ECG cannot show: the route. The conduction system delivers the impulse to the muscle at set points, and the wave
// then spreads from cell to cell, so a blocked bundle branch produces its slow detour by itself. Each beat is timed
// to the engine's P wave and QRS, which keeps the heart in step with the trace.
//
// The route is a teaching schematic in one flat four-chamber plane, not a patient-specific simulation.

import {
  FIRST_QRS_MS,
  heartVectorFn,
  rhythmTrackFor,
  type CascadeEcgId,
  type CascadeEcgModel,
  type Vec3,
} from "./cascadeEcg";
import { HEART_SHAPES } from "./organPlates";

export type Point = [number, number];

export const CONDUCTION_ECG_IDS = [
  "normal_sinus",
  "lbbb",
  "rbbb",
  "wpw",
  "mobitz_1",
  "complete_heart_block",
  "inferior_rca",
  "lead_swap_la_ra",
] as const satisfies readonly CascadeEcgId[];
export type ConductionEcgId = (typeof CONDUCTION_ECG_IDS)[number];

export function hasConductionView(id: string): id is ConductionEcgId {
  return (CONDUCTION_ECG_IDS as readonly string[]).includes(id);
}

// ---------------------------------------------------------------------------------------------------------------
// Anatomy: the heart plate cut in the true four-chamber plane, behind the outflow tracts
// ---------------------------------------------------------------------------------------------------------------

/** Visible area, in heart-plate units */
export const VIEW = { x: 270, y: 215, w: 520, h: 460 } as const;
/** Where the net arrow starts */
export const ARROW_ORIGIN: Point = [560, 440];

export const ANATOMY = {
  atria:
    "M352 286 C316 312 298 378 306 430 C310 462 336 476 360 460 L446 403 L560 411 L706 391 C726 356 728 308 702 284 C664 256 560 256 512 282 C480 296 462 296 438 288 C412 264 374 264 352 286 Z",
  ventricles:
    "M346 468 C352 510 404 556 492 592 C552 616 604 644 650 644 C698 644 734 598 744 526 C752 462 742 412 718 392 L560 415 L448 407 L360 465 Z",
  rightAtrium: HEART_SHAPES.rightAtrium,
  leftAtrium: "M506 306 C540 270 664 268 696 292 C720 314 716 354 698 384 L562 401 C520 394 492 350 506 306 Z",
  rightVentricle: "M360 463 L446 406 L452 415 C474 412 500 414 514 426 C518 470 546 534 594 584 C528 578 446 556 402 520 C382 504 368 486 360 463 Z",
  leftVentricle: "M566 421 L598 417 L602 406 L704 392 C717 436 712 514 686 566 C676 592 656 600 642 588 C604 548 574 484 566 421 Z",
  /** Fibrous ring: electrically insulating, so the AV node is normally the only way through */
  ring: "M352 467 L447 405 L560 413 L712 392",
  valves: "M366 460 C380 476 402 476 418 464 M444 408 C450 430 442 450 426 460 M604 408 C604 430 620 446 642 452 M698 396 C700 420 686 442 664 450",
  superiorVenaCava: "M366 215 L410 215 L408 284 L364 284 Z",
  inferiorVenaCava: "M312 452 L352 470 L354 675 L312 675 Z",
  /** Inferior (diaphragmatic) wall in this view */
  inferiorWall: "M424 540 C470 566 540 582 594 586 L642 590 C654 598 664 598 672 592 L686 636 L650 660 L560 650 L420 590 Z",
} as const;

export const SA_NODE: Point = [386, 298];
export const AV_NODE: Point = [466, 387];

/** Conduction system, drawn as centre lines. Bundles run just under the inner surface they supply. */
export const PATHWAYS = {
  bachmann: "M386 298 C440 270 520 274 610 304",
  internodalFront: "M386 298 C426 302 452 336 466 387",
  internodalBack: "M386 298 C362 344 396 392 466 387",
  his: "M466 387 C486 396 512 404 538 428",
  rightBundle: "M538 428 C522 466 552 534 602 590",
  rightPurkinje: "M602 590 C528 586 450 565 402 532",
  leftBundle: "M538 428 C548 434 554 440 558 450 C566 500 600 556 640 597",
  leftPurkinje: "M640 597 C662 610 684 598 695 570 C712 532 719 506 718 480",
  /** Runs over the front of the left ventricle, so it crosses the cavity in a flat view */
  leftAnterior: "M558 450 C600 446 664 450 716 472",
  accessory: "M330 440 C326 462 338 480 358 484",
} as const;
export type PathwayId = keyof typeof PATHWAYS;

/** Flattens an absolute M/L/C/Q/Z path into points. */
export function flattenPath(d: string, steps = 24): Point[] {
  const tokens = d.match(/[MLCQZ]|-?\d+(?:\.\d+)?/g) ?? [];
  const out: Point[] = [];
  let i = 0;
  let cmd = "";
  let cur: Point = [0, 0];
  const point = (): Point => [Number(tokens[i++]), Number(tokens[i++])];
  while (i < tokens.length) {
    if (/[MLCQZ]/.test(tokens[i])) cmd = tokens[i++];
    if (cmd === "Z") continue;
    if (cmd === "M" || cmd === "L") {
      cur = point();
      out.push(cur);
      continue;
    }
    const ctrl = cmd === "C" ? [cur, point(), point(), point()] : [cur, point(), point()];
    for (let s = 1; s <= steps; s++) {
      let pts = ctrl;
      const u = s / steps;
      while (pts.length > 1) pts = pts.slice(1).map((p, k): Point => [pts[k][0] + (p[0] - pts[k][0]) * u, pts[k][1] + (p[1] - pts[k][1]) * u]);
      out.push(pts[0]);
    }
    cur = ctrl[ctrl.length - 1];
  }
  return out;
}

function inside(poly: Point[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Point a fraction (0–1) of the way along a flattened line. */
export function pointAlong(line: Point[], u: number): Point {
  const lengths = line.slice(1).map((p, i) => Math.hypot(p[0] - line[i][0], p[1] - line[i][1]));
  let left = Math.max(0, Math.min(1, u)) * lengths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i]) {
      const k = lengths[i] ? left / lengths[i] : 0;
      return [line[i][0] + (line[i + 1][0] - line[i][0]) * k, line[i][1] + (line[i + 1][1] - line[i][1]) * k];
    }
    left -= lengths[i];
  }
  return line[line.length - 1];
}

// ---------------------------------------------------------------------------------------------------------------
// Spread through muscle
// ---------------------------------------------------------------------------------------------------------------

export const GRID = { step: 6, cols: Math.ceil(VIEW.w / 6), rows: Math.ceil(VIEW.h / 6) } as const;

export interface TissueCell {
  /** Index in the GRID (row * cols + col) */
  index: number;
  x: number;
  y: number;
  /** Next to a ventricular cavity, where Purkinje fibres speed the wave up */
  inner: boolean;
}

const cavities = [flattenPath(ANATOMY.rightVentricle), flattenPath(ANATOMY.leftVentricle)];

function cellsWhere(test: (x: number, y: number) => boolean): TissueCell[] {
  const cells: TissueCell[] = [];
  for (let row = 0; row < GRID.rows; row++) {
    for (let col = 0; col < GRID.cols; col++) {
      const x = VIEW.x + (col + 0.5) * GRID.step;
      const y = VIEW.y + (row + 0.5) * GRID.step;
      if (!test(x, y)) continue;
      const inner = [0, 1, 2, 3, 4, 5, 6, 7].some((k) => cavities.some((c) => inside(c, x + 10 * Math.cos((k * Math.PI) / 4), y + 10 * Math.sin((k * Math.PI) / 4))));
      cells.push({ index: row * GRID.cols + col, x, y, inner });
    }
  }
  return cells;
}

const atriaOutline = flattenPath(ANATOMY.atria);
const ventricleOutline = flattenPath(ANATOMY.ventricles);
/** The atria are thin sheets, so the wave is shown sweeping over their back wall as well as their edges. */
export const ATRIAL_CELLS = cellsWhere((x, y) => inside(atriaOutline, x, y));
export const VENTRICULAR_CELLS = cellsWhere((x, y) => inside(ventricleOutline, x, y) && !cavities.some((c) => inside(c, x, y)));

interface Seed {
  at: Point;
  t: number;
}

/** Earliest arrival time in every cell, spreading outwards from the seeds (Dijkstra on the grid). */
function spread(cells: TissueCell[], seeds: Seed[], speed: (cell: TissueCell) => number): Float64Array {
  const slot = new Map(cells.map((c, i) => [c.index, i]));
  const time = new Float64Array(cells.length).fill(Infinity);
  const done = new Uint8Array(cells.length);
  for (const seed of seeds) {
    let best = 0;
    let bestD = Infinity;
    cells.forEach((c, i) => {
      const d = Math.hypot(c.x - seed.at[0], c.y - seed.at[1]);
      if (d < bestD) [best, bestD] = [i, d];
    });
    time[best] = Math.min(time[best], seed.t);
  }
  // Knight's moves as well as the eight neighbours, so the front stays round rather than octagonal.
  const moves: Point[] = [];
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) if ((dx || dy) && Math.abs(dx) + Math.abs(dy) !== 4 && !(dx % 2 === 0 && dy % 2 === 0)) moves.push([dx, dy]);
  for (;;) {
    let i = -1;
    for (let k = 0; k < cells.length; k++) if (!done[k] && (i < 0 || time[k] < time[i])) i = k;
    if (i < 0 || !Number.isFinite(time[i])) return time;
    done[i] = 1;
    const c = cells[i];
    const col = c.index % GRID.cols;
    for (const [dx, dy] of moves) {
      if (col + dx < 0 || col + dx >= GRID.cols) continue;
      const j = slot.get(c.index + dy * GRID.cols + dx);
      if (j == null || done[j]) continue;
      const t = time[i] + (Math.hypot(dx, dy) * GRID.step * 2) / (speed(c) + speed(cells[j]));
      if (t < time[j]) time[j] = t;
    }
  }
}

/** Stretches times so the wave starts and ends with the wave the ECG engine draws. */
function fitTo(times: Float64Array, start: number, end: number): Float64Array {
  let max = -Infinity;
  for (const t of times) if (t > max) max = t;
  return times.map((t) => start + ((t - start) * (end - start)) / (max - start));
}

// ---------------------------------------------------------------------------------------------------------------
// One beat
// ---------------------------------------------------------------------------------------------------------------

export interface PathwayRun {
  id: PathwayId;
  /** ms from P onset (atrial) or QRS onset (ventricular) */
  from: number;
  to: number;
}

export interface BeatPlan {
  /** Activation time of each ATRIAL_CELLS entry, ms from P onset */
  atrial: Float64Array;
  /** Activation / recovery time of each VENTRICULAR_CELLS entry, ms from QRS onset */
  ventricular: Float64Array;
  recovery: Float64Array;
  atrialRuns: PathwayRun[];
  ventricularRuns: PathwayRun[];
  /** End of the QRS, and of its delta wave if it has one, ms from QRS onset */
  qrsEnd: number;
  deltaEnd: number;
  /** When the normal conduction system reaches the ventricles, ms from QRS onset (late in WPW) */
  via: number;
  /** When the atrial wave reaches the AV node, ms from P onset */
  avArrival: number;
  blockedPathways: PathwayId[];
  injured: Uint8Array;
}

/** Length of the engine's P wave (its two atrial peaks sit 30 and 62 ms after onset). */
export const P_MS = 100;
/** From leaving the AV node to the first ventricular muscle */
const HIS_TO_MUSCLE = 35;

function along(id: PathwayId, t0: number, t1: number, n = 14): Seed[] {
  const line = flattenPath(PATHWAYS[id]);
  return Array.from({ length: n + 1 }, (_, i) => ({ at: pointAlong(line, i / n), t: t0 + ((t1 - t0) * i) / n }));
}

function buildBeatPlan(id: ConductionEcgId, m: CascadeEcgModel): BeatPlan {
  const atrial = fitTo(
    spread(ATRIAL_CELLS, [{ at: SA_NODE, t: 0 }], () => 3.6),
    0,
    P_MS,
  );
  let nearest = 0;
  ATRIAL_CELLS.forEach((c, i) => {
    const d = (k: TissueCell) => Math.hypot(k.x - AV_NODE[0], k.y - AV_NODE[1]);
    if (d(c) < d(ATRIAL_CELLS[nearest])) nearest = i;
  });
  const avArrival = atrial[nearest];

  const left = id !== "lbbb";
  const right = id !== "rbbb";
  const preexcited = id === "wpw";
  // In WPW the AV node still delays its share of the impulse, which therefore arrives second.
  const via = preexcited ? 56 : 0;
  const seeds: Seed[] = [];
  const ventricularRuns: PathwayRun[] = [{ id: "his", from: via - HIS_TO_MUSCLE, to: via - 20 }];
  if (left) {
    // The left bundle reaches the septum first, so it depolarises from left to right.
    seeds.push({ at: [570, 480], t: via }, { at: [582, 516], t: via + 3 }, ...along("leftPurkinje", via + 14, via + 28), { at: [716, 472], t: via + 22 });
    ventricularRuns.push({ id: "leftBundle", from: via - 20, to: via + 14 }, { id: "leftAnterior", from: via - 14, to: via + 22 }, { id: "leftPurkinje", from: via + 14, to: via + 28 });
  }
  if (right) {
    const lag = left ? 14 : 0;
    seeds.push({ at: [566, 556], t: via + lag }, ...along("rightPurkinje", via + lag + 2, via + lag + 24));
    ventricularRuns.push({ id: "rightBundle", from: via - 20, to: via + lag + 2 }, { id: "rightPurkinje", from: via + lag + 2, to: via + lag + 24 });
  }
  if (preexcited) seeds.push({ at: [358, 484], t: 0 });

  const qrsEnd = m.qrsd;
  const ventricular = fitTo(
    spread(VENTRICULAR_CELLS, seeds, (c) => (c.inner ? 2.4 : 0.45)),
    0,
    qrsEnd,
  );
  // Normally the last muscle to depolarise recovers first, which keeps the T wave upright. When the wave takes an
  // abnormal route, recovery follows that same route and the T wave points away from the QRS.
  const sameOrder = !left || !right || preexcited ? 1 : -1;
  const recovery = ventricular.map((t) => m.t.t + sameOrder * 45 * ((2 * t) / qrsEnd - 1));

  const atrialRuns: PathwayRun[] = [
    { id: "bachmann", from: 0, to: 55 },
    { id: "internodalFront", from: 0, to: avArrival },
    { id: "internodalBack", from: 0, to: avArrival },
  ];
  if (preexcited) ventricularRuns.push({ id: "accessory", from: -12, to: 0 });

  const wall = flattenPath(ANATOMY.inferiorWall);
  return {
    atrial,
    ventricular,
    recovery,
    atrialRuns,
    ventricularRuns,
    qrsEnd,
    deltaEnd: preexcited ? 45 : 0,
    via,
    avArrival,
    blockedPathways: left ? (right ? [] : ["rightBundle", "rightPurkinje"]) : ["leftBundle", "leftAnterior", "leftPurkinje"],
    injured: Uint8Array.from(VENTRICULAR_CELLS, (c) => (id === "inferior_rca" && inside(wall, c.x, c.y) ? 1 : 0)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The tracing as a sequence of beats
// ---------------------------------------------------------------------------------------------------------------

export type Phase = "P" | "PR" | "Blocked" | "Delta" | "QRS" | "ST" | "T" | "Rest";

export interface AtrialBeat {
  /** P onset, ms on the tracing */
  t: number;
  /** QRS this P wave produced, if it got through */
  qrs: number | null;
}

export interface VentricularBeat {
  /** QRS onset, ms on the tracing */
  t: number;
  /** "av": conducted from the atria. "escape": a back-up pacemaker below the block. */
  from: "av" | "escape";
}

export interface KeyMoment {
  t: number;
  phase: Phase;
}

export interface ConductionScene {
  id: ConductionEcgId;
  model: CascadeEcgModel;
  plan: BeatPlan;
  atrial: AtrialBeat[];
  ventricular: VentricularBeat[];
  /** Part of the tracing shown and looped */
  start: number;
  end: number;
  vector: (t: number) => Vec3;
  moments: KeyMoment[];
}

const tStart = (m: CascadeEcgModel) => m.t.t - m.t.s * 1.22 * 1.9;
const tEnd = (m: CascadeEcgModel) => m.t.t + m.t.s * 0.78 * 1.9;

export function buildConductionScene(id: ConductionEcgId, m: CascadeEcgModel): ConductionScene {
  const plan = buildBeatPlan(id, m);
  const track = rhythmTrackFor(m, 10500);
  let atrial: AtrialBeat[];
  let ventricular: VentricularBeat[];
  let start: number;
  let end: number;
  if (track) {
    ventricular = track.V.map((v) => ({ t: v.t, from: v.a == null ? "escape" : "av" }));
    atrial = track.A.map((a, i) => ({ t: a.t, qrs: a.blocked ? null : (track.V.find((v) => v.a === i)?.t ?? null) }));
    start = track.A[0].t - 80;
    // A whole Wenckebach group (four P waves), or five seconds when atria and ventricles never line up again.
    end = start + (id === "mobitz_1" ? track.A[4].t - track.A[0].t : 5000);
  } else {
    const beats = Math.ceil(2900 / m.rr);
    ventricular = Array.from({ length: beats + 3 }, (_, k) => ({ t: FIRST_QRS_MS + k * m.rr, from: "av" }));
    atrial = ventricular.map((v) => ({ t: v.t - m.pr, qrs: v.t }));
    start = atrial[1].t - 80;
    end = start + beats * m.rr;
  }
  const scene: ConductionScene = { id, model: m, plan, atrial, ventricular, start, end, vector: heartVectorFn(m, track)!, moments: [] };

  const { qrsEnd, deltaEnd } = plan;
  const wanted: KeyMoment[] = [
    ...atrial.flatMap((a): KeyMoment[] => [
      { t: a.t + 45, phase: "P" },
      a.qrs == null ? { t: a.t + 150, phase: "Blocked" } : { t: (a.t + P_MS + a.qrs) / 2, phase: "PR" },
    ]),
    ...ventricular.flatMap((v): KeyMoment[] => [
      ...(deltaEnd ? [{ t: v.t + 27, phase: "Delta" as const }] : [{ t: v.t + 10, phase: "QRS" as const }]),
      { t: v.t + (deltaEnd ? 84 : 44), phase: "QRS" },
      { t: v.t + (deltaEnd ? 108 : qrsEnd > 110 ? 98 : 66), phase: "QRS" },
      { t: v.t + (qrsEnd + tStart(m)) / 2, phase: "ST" },
      { t: v.t + m.t.t, phase: "T" },
    ]),
  ];
  // Waves can land on top of each other in heart block, so only keep moments that show what they are named after.
  scene.moments = wanted
    .filter((k) => k.t >= start && k.t < end && phaseAt(scene, k.t).phase === k.phase)
    .sort((a, b) => a.t - b.t);
  return scene;
}

export interface PhaseInfo {
  phase: Phase;
  atrial?: AtrialBeat;
  ventricular?: VentricularBeat;
}

/** Names what the trace is doing at a moment. The ventricles win when waves overlap, as they do on paper. */
export function phaseAt(scene: ConductionScene, t: number): PhaseInfo {
  const { plan, model } = scene;
  const ventricular = scene.ventricular.findLast((v) => t >= v.t);
  const rel = ventricular ? t - ventricular.t : Infinity;
  if (ventricular && rel < plan.deltaEnd) return { phase: "Delta", ventricular };
  if (ventricular && rel <= plan.qrsEnd) return { phase: "QRS", ventricular };
  const atrial = scene.atrial.findLast((a) => t >= a.t);
  if (atrial && t - atrial.t <= P_MS) return { phase: "P", atrial };
  if (atrial && atrial.qrs != null && t < atrial.qrs) return { phase: "PR", atrial };
  if (atrial && atrial.qrs == null && t - atrial.t < 220) return { phase: "Blocked", atrial };
  if (ventricular && rel < tStart(model)) return { phase: "ST", ventricular };
  if (ventricular && rel < tEnd(model)) return { phase: "T", ventricular };
  return { phase: "Rest" };
}
