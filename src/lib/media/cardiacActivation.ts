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

/** What makes each ECG different from a normal beat. Everything else follows from how the wave spreads. */
interface Recipe {
  /** Stretches of the conduction system that never conduct */
  blocked?: PathwayId[];
  /** Where a dropped beat dies: in the AV node, or below it in the bundle branches */
  stopsAt?: "node" | "bundles";
  /** Extra pathway across the fibrous ring */
  accessory?: boolean;
  injury?: InjuryId;
  /** Which P waves to loop over, as [first, how many]. Without it a rhythm shows five seconds. */
  loop?: [number, number];
}

const LEFT_BUNDLE: PathwayId[] = ["leftBundle", "leftPosterior", "leftAnterior", "leftPurkinjeLow", "leftPurkinjeHigh"];
const RIGHT_BUNDLE: PathwayId[] = ["rightBundle", "rightPurkinje"];
const ANTERIOR_FASCICLE: PathwayId[] = ["leftAnterior", "leftPurkinjeHigh"];

const RECIPES = {
  normal_sinus: {},
  // AV blocks
  av_block_1: { loop: [1, 4] },
  mobitz_1: { stopsAt: "node", loop: [0, 4] },
  mobitz_2: { blocked: LEFT_BUNDLE, stopsAt: "bundles", loop: [0, 4] },
  av_block_2_1: { stopsAt: "node", loop: [0, 4] },
  vagal_av_block: { stopsAt: "node", loop: [3, 5] },
  complete_heart_block: { stopsAt: "node" },
  // Bundle branches, fascicles and pre-excitation
  lbbb: { blocked: LEFT_BUNDLE },
  rbbb: { blocked: RIGHT_BUNDLE },
  lafb: { blocked: ANTERIOR_FASCICLE },
  lpfb: { blocked: ["leftPosterior", "leftPurkinjeLow"] },
  bifascicular: { blocked: [...RIGHT_BUNDLE, ...ANTERIOR_FASCICLE] },
  wpw: { accessory: true },
  // Occlusion and ischaemia
  inferior_rca: { injury: "inferior" },
  inferior_lcx: { injury: "inferolateral" },
  anterior_prox: { injury: "anterior" },
  anterior_wrap: { injury: "wraparound" },
  hyperacute_t: { injury: "anterior" },
  lateral_stemi: { injury: "lateral" },
  high_lateral_stemi: { injury: "highLateral" },
  posterior_stemi: { injury: "posterior" },
  left_main: { injury: "innerLayer" },
  lbbb_sgarbossa: { blocked: LEFT_BUNDLE, injury: "lateral" },
  // Recording fault
  lead_swap_la_ra: {},
} satisfies Partial<Record<CascadeEcgId, Recipe>>;

export type ConductionEcgId = keyof typeof RECIPES;
export const CONDUCTION_ECG_IDS = Object.keys(RECIPES) as ConductionEcgId[];

export function hasConductionView(id: string): id is ConductionEcgId {
  return Object.hasOwn(RECIPES, id);
}

export const recipeFor = (id: ConductionEcgId): Recipe => RECIPES[id];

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
} as const;

export interface Injury {
  /** Short name of the wall for the picture */
  label: string;
  /** Injured muscle that this slice cuts through */
  muscle: string[];
  /** Injured wall that lies in front of or behind the slice, outlined over the left ventricle */
  face?: { side: "front" | "back"; d: string };
  /** Only the layer next to the left ventricular cavity */
  innerLayer?: boolean;
}
export type InjuryId = "inferior" | "inferolateral" | "anterior" | "wraparound" | "lateral" | "highLateral" | "posterior" | "innerLayer";

const INFERIOR_WALL = "M424 540 C470 566 540 582 594 586 L642 590 C654 598 664 598 672 592 L686 636 L650 660 L560 650 L420 590 Z";
const SEPTUM_AND_APEX = "M512 462 L578 462 C594 530 620 570 642 588 C656 600 676 592 686 566 L748 556 L736 612 L650 660 L560 640 L536 582 L594 584 C552 548 526 506 512 462 Z";
const FRONT_WALL = "M572 462 C606 446 668 446 708 462 C712 512 696 556 672 578 C652 592 630 570 612 544 C594 518 580 490 572 462 Z";

export const INJURIES: Record<InjuryId, Injury> = {
  inferior: { label: "inferior wall", muscle: [INFERIOR_WALL] },
  inferolateral: {
    label: "inferior wall, reaching the side and back",
    muscle: ["M540 580 L594 586 L642 590 C654 598 668 596 678 584 C694 556 706 536 711 508 L752 508 L740 604 L650 660 L540 645 Z"],
    face: { side: "back", d: "M612 530 C642 518 682 512 708 516 C702 546 690 566 676 580 C660 594 640 584 612 530 Z" },
  },
  anterior: { label: "front wall, septum and apex", muscle: [SEPTUM_AND_APEX], face: { side: "front", d: FRONT_WALL } },
  wraparound: { label: "front wall, septum, apex and inferior wall", muscle: [SEPTUM_AND_APEX, INFERIOR_WALL], face: { side: "front", d: FRONT_WALL } },
  lateral: {
    label: "side wall and part of the front",
    muscle: ["M704 392 L760 380 L760 600 L696 620 L676 586 C712 536 717 440 704 392 Z"],
    face: { side: "front", d: "M648 456 C672 452 694 456 709 462 C712 512 696 556 672 578 C656 548 648 500 648 456 Z" },
  },
  highLateral: {
    label: "upper side wall and part of the front",
    muscle: ["M700 384 L760 380 L760 482 L708 482 Z"],
    face: { side: "front", d: "M622 420 C650 412 682 410 706 412 C712 434 713 452 711 470 C682 462 650 462 622 470 Z" },
  },
  posterior: { label: "back wall", muscle: [], face: { side: "back", d: "M578 444 C614 428 672 426 708 440 C714 500 698 552 672 576 C636 570 598 520 578 444 Z" } },
  innerLayer: { label: "inner layer of the left ventricle", muscle: [], innerLayer: true },
};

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
  leftBundle: "M538 428 C548 434 554 440 558 450",
  /** Supplies the lower septum, apex and inferior wall */
  leftPosterior: "M558 450 C566 500 600 556 640 597",
  leftPurkinjeLow: "M640 597 C662 610 684 598 695 570",
  /** Supplies the upper side wall. Runs over the front of the ventricle, so it crosses the cavity in a flat view. */
  leftAnterior: "M558 450 C600 446 664 450 716 472",
  leftPurkinjeHigh: "M716 472 C719 504 712 532 695 570",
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
  /** PR interval of a conducted beat, which also times how far a dropped beat gets */
  pr: number;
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

function buildBeatPlan(recipe: Recipe, m: CascadeEcgModel, pr: number): BeatPlan {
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

  const open = (id: PathwayId) => !recipe.blocked?.includes(id);
  const preexcited = !!recipe.accessory;
  // In WPW the AV node still delays its share of the impulse, which therefore arrives second.
  const via = preexcited ? 56 : 0;
  const seeds: Seed[] = [];
  const ventricularRuns: PathwayRun[] = [{ id: "his", from: via - HIS_TO_MUSCLE, to: via - 20 }];
  const run = (id: PathwayId, from: number, to: number) => ventricularRuns.push({ id, from: via + from, to: via + to });
  if (open("leftBundle")) {
    // The left bundle reaches the septum first, so it depolarises from left to right.
    run("leftBundle", -20, -13);
    seeds.push({ at: [570, 480], t: via });
  }
  if (open("leftPosterior")) {
    run("leftPosterior", -13, 14);
    run("leftPurkinjeLow", 14, 22);
    seeds.push({ at: [582, 516], t: via + 3 }, ...along("leftPurkinjeLow", via + 14, via + 22));
  }
  if (open("leftAnterior")) {
    run("leftAnterior", -13, 22);
    run("leftPurkinjeHigh", 22, 28);
    seeds.push(...along("leftPurkinjeHigh", via + 22, via + 28));
  }
  if (open("rightBundle")) {
    const lag = open("leftBundle") ? 14 : 0;
    run("rightBundle", -20, lag + 2);
    run("rightPurkinje", lag + 2, lag + 24);
    seeds.push({ at: [566, 556], t: via + lag }, ...along("rightPurkinje", via + lag + 2, via + lag + 24));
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
  const sameOrder = !open("leftBundle") || !open("rightBundle") || preexcited ? 1 : -1;
  const recovery = ventricular.map((t) => m.t.t + sameOrder * 45 * ((2 * t) / qrsEnd - 1));

  const atrialRuns: PathwayRun[] = [
    { id: "bachmann", from: 0, to: 55 },
    { id: "internodalFront", from: 0, to: avArrival },
    { id: "internodalBack", from: 0, to: avArrival },
  ];
  if (preexcited) ventricularRuns.push({ id: "accessory", from: -12, to: 0 });

  const injury = recipe.injury && INJURIES[recipe.injury];
  const walls = injury?.muscle.map((d) => flattenPath(d)) ?? [];
  const leftCavity = cavities[1];
  const lines = (c: TissueCell) => [0, 1, 2, 3, 4, 5, 6, 7].some((k) => inside(leftCavity, c.x + 14 * Math.cos((k * Math.PI) / 4), c.y + 14 * Math.sin((k * Math.PI) / 4)));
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
    pr,
    injured: Uint8Array.from(VENTRICULAR_CELLS, (c) => (walls.some((w) => inside(w, c.x, c.y)) || (injury?.innerLayer && lines(c)) ? 1 : 0)),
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
  recipe: Recipe;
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
  const recipe = recipeFor(id);
  const track = rhythmTrackFor(m, 10500);
  let atrial: AtrialBeat[];
  let ventricular: VentricularBeat[];
  let start: number;
  let end: number;
  if (track) {
    ventricular = track.V.map((v) => ({ t: v.t, from: v.a == null ? "escape" : "av" }));
    atrial = track.A.map((a, i) => ({ t: a.t, qrs: a.blocked ? null : (track.V.find((v) => v.a === i)?.t ?? null) }));
    const [first, count] = recipe.loop ?? [0, 0];
    start = track.A[first].t - 80;
    end = count ? track.A[first + count].t - 80 : start + 5000;
  } else {
    const beats = Math.ceil(2900 / m.rr);
    ventricular = Array.from({ length: beats + 3 }, (_, k) => ({ t: FIRST_QRS_MS + k * m.rr, from: "av" }));
    atrial = ventricular.map((v) => ({ t: v.t - m.pr, qrs: v.t }));
    start = atrial[1].t - 80;
    end = start + beats * m.rr;
  }
  const conducted = atrial.find((a) => a.qrs != null);
  const plan = buildBeatPlan(recipe, m, conducted?.qrs ? conducted.qrs - conducted.t : m.pr);
  const scene: ConductionScene = { id, recipe, model: m, plan, atrial, ventricular, start, end, vector: heartVectorFn(m, track)!, moments: [] };

  const { qrsEnd, deltaEnd } = plan;
  const wanted: KeyMoment[] = [
    ...atrial.flatMap((a): KeyMoment[] => [
      { t: a.t + 45, phase: "P" },
      a.qrs == null ? { t: a.t + (recipe.stopsAt === "bundles" ? plan.pr + 15 : 150), phase: "Blocked" } : { t: (a.t + P_MS + a.qrs) / 2, phase: "PR" },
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
  if (atrial && atrial.qrs == null && t - atrial.t < (scene.recipe.stopsAt === "bundles" ? 340 : 220)) return { phase: "Blocked", atrial };
  if (ventricular && rel < tStart(model)) return { phase: "ST", ventricular };
  if (ventricular && rel < tEnd(model)) return { phase: "T", ventricular };
  return { phase: "Rest" };
}
