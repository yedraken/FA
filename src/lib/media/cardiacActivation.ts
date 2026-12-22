// Where the electrical impulse is in the heart at each moment of a simulated ECG (pure TypeScript, no DOM).
//
// The trace and the net arrow come from the ECG engine's own electrical vector. This file adds the part a surface
// ECG cannot show: the route. The conduction system delivers the impulse to the muscle at set points, and the wave
// then spreads from cell to cell, so a blocked bundle branch produces its slow detour by itself. Each beat is timed
// to the engine's P wave and QRS, which keeps the heart in step with the trace.
//
// The route is a teaching schematic in one flat four-chamber plane, not a patient-specific simulation.

import {
  beatModelFor,
  FIRST_QRS_MS,
  FLUTTER_LAP_MS,
  heartVectorFn,
  RETROGRADE_P_MS,
  retrogradeOnset,
  rhythmTrackFor,
  type CascadeEcgId,
  type CascadeEcgModel,
  type RhythmTrack,
  type RhythmVentricularEvent,
  type Vec3,
} from "./cascadeEcg";
import { HEART_SHAPES } from "./organPlates";

export type Point = [number, number];

/** What makes each ECG different from a normal beat. Everything else follows from how the wave spreads. */
export interface Recipe {
  /** Stretches of the conduction system that never conduct */
  blocked?: PathwayId[];
  /** Where a dropped beat dies: in the AV node, or below it in the bundle branches */
  stopsAt?: "node" | "bundles";
  /** Extra pathway across the fibrous ring on the patient's right, used from atrium to ventricle */
  accessory?: boolean;
  injury?: InjuryId;
  /** The marked wall is not carrying an injury current. Says what it is instead. */
  wallIs?: "Scar" | "Stunned" | "Recovering" | "Under strain" | "Short of blood" | "Affected";
  /** Re-entry circuit that keeps the rhythm going */
  circuit?: "avnrt" | "avrt" | "flutter";
  /** Chamber size or wall thickness */
  shape?: Shape;
  /** Fluid around the heart, which lets it swing */
  effusion?: boolean;
  /** A back-up pacemaker below the AV node runs the ventricles */
  backup?: boolean;
  /** What to call the time between beats, when the heart isn't resting then */
  idle?: Phase;
  /** Which P waves to loop over, as [first, how many] */
  loop?: [number, number];
  /** Which QRS complexes to loop over, for rhythms without a P wave in front of each */
  loopQrs?: [number, number];
  /** Otherwise: part of the tracing to show, in ms */
  span?: [number, number];
}

const LEFT_BUNDLE: PathwayId[] = ["leftBundle", "leftPosterior", "leftAnterior", "leftPurkinjeLow", "leftPurkinjeHigh"];
const RIGHT_BUNDLE: PathwayId[] = ["rightBundle", "rightPurkinje"];
const ANTERIOR_FASCICLE: PathwayId[] = ["leftAnterior", "leftPurkinjeHigh"];

const RECIPES: Record<CascadeEcgId, Recipe> = {
  // Sinus rhythm and harmless variants
  normal_sinus: {},
  sinus_tachy: {},
  sinus_brady: {},
  sinus_arrhythmia: { loop: [0, 7] },
  athlete_bradycardia: {},
  early_repol: {},
  male_ste: {},
  incomplete_rbbb: {},
  benign_pac: { loop: [1, 4] },
  benign_pvc: { loop: [1, 4] },
  septal_q: {},
  short_pr_normal: {},
  ta_wave_tachycardia: {},
  digoxin_effect: {},
  // AV blocks
  av_block_1: { loop: [1, 4] },
  mobitz_1: { stopsAt: "node", loop: [0, 4] },
  mobitz_2: { blocked: LEFT_BUNDLE, stopsAt: "bundles", loop: [0, 4] },
  av_block_2_1: { stopsAt: "node", loop: [0, 4] },
  vagal_av_block: { stopsAt: "node", loop: [3, 5] },
  complete_heart_block: { stopsAt: "node", backup: true },
  junctional_escape: { backup: true, loopQrs: [0, 3] },
  // Bundle branches, fascicles and pre-excitation
  lbbb: { blocked: LEFT_BUNDLE },
  rbbb: { blocked: RIGHT_BUNDLE },
  lafb: { blocked: ANTERIOR_FASCICLE },
  lpfb: { blocked: ["leftPosterior", "leftPurkinjeLow"] },
  bifascicular: { blocked: [...RIGHT_BUNDLE, ...ANTERIOR_FASCICLE] },
  wpw: { accessory: true },
  // Fast atrial rhythms
  afib: { idle: "Fib", loopQrs: [1, 5] },
  afib_rvr: { idle: "Fib", loopQrs: [1, 7] },
  afib_slow_hyperk: { idle: "Fib", loopQrs: [1, 3] },
  preexcited_afib: { accessory: true, idle: "Fib", loopQrs: [1, 8] },
  aflutter_2_1: { circuit: "flutter", idle: "Flutter", loopQrs: [1, 6] },
  aflutter_4_1: { circuit: "flutter", idle: "Flutter", loopQrs: [1, 3] },
  aflutter_var: { circuit: "flutter", idle: "Flutter", loopQrs: [1, 5] },
  svt_avnrt: { circuit: "avnrt", idle: "Circuit", loopQrs: [2, 6] },
  svt_avrt: { circuit: "avrt", idle: "Circuit", loopQrs: [2, 6] },
  atach: { loop: [1, 6] },
  mat: { loop: [1, 6] },
  // Beats that start in the ventricles
  bigeminy: { loop: [1, 2] },
  vtach: { loopQrs: [1, 8] },
  aivr: { loopQrs: [0, 3] },
  torsades: { loopQrs: [1, 17] },
  paced_vvi: { loopQrs: [0, 3] },
  vfib: { idle: "VFib", span: [300, 3300] },
  asystole: { idle: "Flat", span: [300, 3300] },
  // Occlusion and ischaemia
  inferior_rca: { injury: "inferior" },
  inferior_lcx: { injury: "inferolateral" },
  anterior_prox: { injury: "anterior" },
  anterior_wrap: { injury: "wraparound" },
  hyperacute_t: { injury: "anterior" },
  de_winter: { injury: "anterior", wallIs: "Short of blood" },
  wellens_a: { injury: "anterior", wallIs: "Recovering" },
  wellens_b: { injury: "anterior", wallIs: "Recovering" },
  lateral_stemi: { injury: "lateral" },
  high_lateral_stemi: { injury: "highLateral" },
  posterior_stemi: { injury: "posterior" },
  left_main: { injury: "innerLayer" },
  lateral_ischemia: { injury: "innerLayer" },
  lbbb_sgarbossa: { blocked: LEFT_BUNDLE, injury: "lateral" },
  old_inferior_mi: { injury: "inferior", wallIs: "Scar" },
  // Other heart muscle and pericardial disease
  pericarditis: { injury: "outerLayer" },
  takotsubo: { injury: "apex", wallIs: "Stunned" },
  brugada_1: { injury: "outflow", wallIs: "Affected" },
  brugada_2: { injury: "outflow", wallIs: "Affected" },
  tamponade_alternans: { effusion: true, loop: [1, 6] },
  pe_rv_strain: { injury: "rightVentricle", wallIs: "Under strain" },
  lvh_strain: { shape: "lvh" },
  rvh: { shape: "rvh" },
  rvh_copd: { shape: "rvh" },
  rae: { shape: "rae" },
  lae: { shape: "lae" },
  // Salts, drugs and temperature
  hyperkalemia: {},
  hyperkalemia_severe: {},
  hypokalemia: {},
  hypocalcemia_long_qt: {},
  hypercalcemia_short_qt: {},
  drug_long_qt: {},
  tca_toxicity: {},
  hypothermia_osborn: {},
  // Recording faults
  lead_swap_la_ra: {},
  lead_swap_v1_v3: {},
  right_sided_chest: {},
  tremor_artefact: {},
  movement_vt_artefact: { span: [900, 6000] },
  signal_loss_pause: { loop: [1, 6] },
};

export type ConductionEcgId = CascadeEcgId;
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

export type Shape = "normal" | "lvh" | "rvh" | "rae" | "lae";
export type Anatomy = Record<keyof typeof ANATOMY, string>;

/** Moves every point of an absolute M/L/C/Z path. */
const warp = (d: string, move: (x: number, y: number) => Point) =>
  d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => move(Number(x), Number(y)).map((n) => n.toFixed(1)).join(" "));
/** Height of the fibrous ring, where the valves sit and nothing may move */
const ringAt = (x: number) => (x < 447 ? 467 - (x - 352) * 0.65 : x < 560 ? 405 + (x - 447) * 0.07 : 413 - (x - 560) * 0.14);
/** Pulls a point towards (or, above 1, away from) a centre, easing in with distance from the ring. */
const pull = ([cx, cy]: Point, k: number, only: (x: number) => boolean = () => true) => (x: number, y: number): Point => {
  if (!only(x)) return [x, y];
  const u = 1 + (k - 1) * Math.min(1, Math.max(0, Math.abs(y - ringAt(x)) - 4) / 60);
  return [cx + (x - cx) * u, cy + (y - cy) * u];
};
const reshape = (parts: (keyof Anatomy)[], move: (x: number, y: number) => Point): Anatomy => ({
  ...ANATOMY,
  ...Object.fromEntries(parts.map((part) => [part, warp(ANATOMY[part], move)])),
});

/** Thick walls grow inwards and stretched atria grow outwards, drawn a little larger than life so they can be seen. */
export const ANATOMIES: Record<Shape, Anatomy> = {
  normal: ANATOMY,
  lvh: reshape(["leftVentricle"], pull([642, 452], 0.66)),
  rvh: reshape(["rightVentricle"], pull([506, 446], 0.7)),
  rae: reshape(["atria", "rightAtrium"], pull([440, 410], 1.18, (x) => x < 470)),
  lae: reshape(["atria", "leftAtrium"], pull([590, 400], 1.2, (x) => x > 520)),
};

export interface Injury {
  /** Short name of the wall for the picture */
  label: string;
  /** Injured muscle that this slice cuts through */
  muscle: string[];
  /** Injured wall that lies in front of or behind the slice, outlined over the left ventricle */
  face?: { side: "front" | "back"; d: string };
  /** Only the layer next to the left ventricular cavity */
  innerLayer?: boolean;
  /** Only the outer surface of both ventricles */
  outerLayer?: boolean;
}
export type InjuryId =
  | "inferior"
  | "inferolateral"
  | "anterior"
  | "wraparound"
  | "lateral"
  | "highLateral"
  | "posterior"
  | "innerLayer"
  | "outerLayer"
  | "apex"
  | "outflow"
  | "rightVentricle";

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
  outerLayer: { label: "outer surface of the heart, all the way round", muscle: [], outerLayer: true },
  apex: {
    label: "apex and the lower half of the left ventricle",
    muscle: ["M566 528 L604 528 C620 566 634 584 646 592 C662 600 678 588 690 554 L704 516 L760 516 L744 606 L650 662 L566 646 L580 594 Z"],
  },
  outflow: { label: "outflow tract of the right ventricle", muscle: [], face: { side: "front", d: "M458 420 C486 402 536 402 562 420 C570 446 560 478 532 482 C492 484 462 458 458 420 Z" } },
  rightVentricle: { label: "wall of the right ventricle", muscle: ["M336 456 L362 461 C372 492 402 526 446 554 C500 576 556 586 596 590 L598 638 L480 612 L386 556 Z"] },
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
  /** Extra pathway on the patient's right, from atrium to ventricle (Wolff-Parkinson-White) */
  accessory: "M330 440 C326 462 338 480 358 484",
  /** Extra pathway on the patient's left, from ventricle back to atrium (AVRT) */
  accessoryLeft: "M734 440 C754 418 742 384 708 364",
  /** The two routes through and beside the AV node that make the AVNRT circuit */
  nodeFast: "M492 408 C512 392 494 364 462 362",
  nodeSlow: "M462 362 C428 366 430 418 492 408",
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

/** Drops specks cut off from the rest of the muscle, which no wave could reach. */
function connected(cells: TissueCell[]): TissueCell[] {
  const at = new Map(cells.map((c) => [c.index, c]));
  let best: TissueCell[] = [];
  for (const start of cells) {
    if (!at.delete(start.index)) continue;
    const group = [start];
    for (const c of group) {
      for (const step of [1, -1, GRID.cols, -GRID.cols]) {
        const next = at.get(c.index + step);
        if (next && at.delete(next.index)) group.push(next);
      }
    }
    if (group.length > best.length) best = group;
  }
  return best.sort((a, b) => a.index - b.index);
}

export interface Tissue {
  atrial: TissueCell[];
  ventricular: TissueCell[];
  cavities: Point[][];
  outline: Point[];
}

const EIGHT = Array.from({ length: 8 }, (_, k): Point => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);

function cellsWhere(cavities: Point[][], test: (x: number, y: number) => boolean): TissueCell[] {
  const cells: TissueCell[] = [];
  for (let row = 0; row < GRID.rows; row++) {
    for (let col = 0; col < GRID.cols; col++) {
      const x = VIEW.x + (col + 0.5) * GRID.step;
      const y = VIEW.y + (row + 0.5) * GRID.step;
      if (!test(x, y)) continue;
      const inner = EIGHT.some(([c, s]) => cavities.some((poly) => inside(poly, x + 10 * c, y + 10 * s)));
      cells.push({ index: row * GRID.cols + col, x, y, inner });
    }
  }
  return cells;
}

const tissues = new Map<Shape, Tissue>();
/** Muscle cells of a heart of this shape */
export function tissueFor(shape: Shape = "normal"): Tissue {
  let tissue = tissues.get(shape);
  if (!tissue) {
    const d = ANATOMIES[shape];
    const cavities = [flattenPath(d.rightVentricle), flattenPath(d.leftVentricle)];
    const atria = flattenPath(d.atria);
    const outline = flattenPath(d.ventricles);
    tissue = {
      // The atria are thin sheets, so the wave is shown sweeping over their back wall as well as their edges.
      atrial: cellsWhere(cavities, (x, y) => inside(atria, x, y)),
      ventricular: connected(cellsWhere(cavities, (x, y) => inside(outline, x, y) && !cavities.some((c) => inside(c, x, y)))),
      cavities,
      outline,
    };
    tissues.set(shape, tissue);
  }
  return tissue;
}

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
  // Binary heap of [time, cell], earliest first. Stale entries are skipped when they surface.
  const heap: [number, number][] = [];
  const push = (entry: [number, number]) => {
    let i = heap.push(entry) - 1;
    for (; i > 0; ) {
      const up = (i - 1) >> 1;
      if (heap[up][0] <= entry[0]) break;
      heap[i] = heap[up];
      i = up;
    }
    heap[i] = entry;
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (!heap.length) return top;
    let i = 0;
    for (;;) {
      let next = 2 * i + 1;
      if (next >= heap.length) break;
      if (next + 1 < heap.length && heap[next + 1][0] < heap[next][0]) next++;
      if (heap[next][0] >= last[0]) break;
      heap[i] = heap[next];
      i = next;
    }
    heap[i] = last;
    return top;
  };
  time.forEach((t, i) => Number.isFinite(t) && push([t, i]));
  while (heap.length) {
    const [, i] = pop();
    if (done[i]) continue;
    done[i] = 1;
    const c = cells[i];
    const col = c.index % GRID.cols;
    for (const [dx, dy] of moves) {
      if (col + dx < 0 || col + dx >= GRID.cols) continue;
      const j = slot.get(c.index + dy * GRID.cols + dx);
      if (j == null || done[j]) continue;
      const t = time[i] + (Math.hypot(dx, dy) * GRID.step * 2) / (speed(c) + speed(cells[j]));
      if (t < time[j]) {
        time[j] = t;
        push([t, j]);
      }
    }
  }
  return time;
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

/** One way the ventricles can be activated. Times are ms from QRS onset. */
export interface VentricularPlan {
  /** Activation / recovery time of each ventricular cell */
  ventricular: Float64Array;
  recovery: Float64Array;
  ventricularRuns: PathwayRun[];
  /** End of the QRS, and of its delta wave if it has one */
  qrsEnd: number;
  deltaEnd: number;
  /** When the normal conduction system reaches the ventricles (late in WPW) */
  via: number;
  /** T wave (and J and U waves, where the ECG has them) */
  tPeak: number;
  tStart: number;
  tEnd: number;
  jWave?: [number, number];
  uWave?: [number, number];
  /** Where the beat starts, if not in the conduction system */
  focus?: Point;
}

/** One way the atria can be activated. Times are ms from P onset. */
export interface AtrialPlan {
  atrial: Float64Array;
  atrialRuns: PathwayRun[];
  /** Length of the P wave */
  length: number;
  /** When the wave reaches the AV node */
  avArrival: number;
  /** Where it starts, if not in the SA node */
  focus?: Point;
}

/** The ordinary beat of an ECG: both plans, plus which muscle is marked */
export interface BeatPlan extends VentricularPlan, AtrialPlan {
  /** PR interval of a conducted beat, which also times how far a dropped beat gets */
  pr: number;
  injured: Uint8Array;
}

/** Where beats that don't come from the SA node start */
export const FOCI = {
  /** Extra beats low in the left atrium, high in the left atrium */
  lowAtrium: [694, 368],
  highAtrium: [650, 288],
  /** Way back into the atria from the left-sided extra pathway */
  leftPathway: [708, 366],
  /** VT and AIVR here: low in the left ventricle */
  leftVentricle: [698, 594],
  /** The PVCs here: wall of the right ventricle */
  rightVentricle: [388, 534],
  /** Tip of the pacing lead */
  pacing: [592, 592],
} satisfies Record<string, Point>;

/** From leaving the AV node to the first ventricular muscle */
const HIS_TO_MUSCLE = 35;

function along(id: PathwayId, t0: number, t1: number, n = 14): Seed[] {
  const line = flattenPath(PATHWAYS[id]);
  return Array.from({ length: n + 1 }, (_, i) => ({ at: pointAlong(line, i / n), t: t0 + ((t1 - t0) * i) / n }));
}

/** Length of the engine's P wave: 100 ms, or longer when the left atrium is stretched. */
const pLength = (m: CascadeEcgModel) => Math.max(100, ...m.p.map((c) => c.t + 160 + 2 * c.s));

export type AtrialWave = "sinus" | "low" | "high" | "node" | "pathway";

function buildAtrialPlan(tissue: Tissue, wave: AtrialWave, m: CascadeEcgModel): AtrialPlan {
  const at: Point = { sinus: SA_NODE, low: FOCI.lowAtrium, high: FOCI.highAtrium, node: AV_NODE, pathway: FOCI.leftPathway }[wave] as Point;
  const length = wave === "node" || wave === "pathway" ? RETROGRADE_P_MS : pLength(m);
  const atrial = fitTo(
    spread(tissue.atrial, [{ at, t: 0 }], () => 3.6),
    0,
    length,
  );
  let nearest = 0;
  const d = (k: TissueCell) => Math.hypot(k.x - AV_NODE[0], k.y - AV_NODE[1]);
  tissue.atrial.forEach((c, i) => {
    if (d(c) < d(tissue.atrial[nearest])) nearest = i;
  });
  const avArrival = atrial[nearest];
  if (wave !== "sinus") return { atrial, atrialRuns: [], length, avArrival, focus: wave === "low" || wave === "high" ? at : undefined };
  const atrialRuns: PathwayRun[] = [
    { id: "bachmann", from: 0, to: 55 },
    { id: "internodalFront", from: 0, to: avArrival },
    { id: "internodalBack", from: 0, to: avArrival },
  ];
  return { atrial, atrialRuns, length, avArrival };
}

/** T, J and U wave timing of a beat model, as the engine draws them */
function wavesOf(m: CascadeEcgModel) {
  const { t, s } = m.t;
  const u = t + s * 2.1 + 45;
  const late = m.t2 ? m.t2.t + m.t2.s * 1.6 : 0;
  return {
    tPeak: t,
    tStart: Math.max(m.qrsd + 12, t - s * 1.22 * 1.9),
    tEnd: Math.max(t + s * 0.78 * 1.9, late),
    jWave: m.j ? ([m.j.t - 0.7 * m.j.s, m.j.t + 1.9 * m.j.s] as [number, number]) : undefined,
    uWave: m.u ? ([u - 52, u + 60] as [number, number]) : undefined,
  };
}

/**
 * Recovery times, centred on the T wave. Normally the last muscle to depolarise recovers first, which keeps the T wave
 * upright. When the wave takes an abnormal route, recovery follows that same route and T points away from the QRS.
 */
const recoveryOf = (fire: Float64Array, m: CascadeEcgModel, sameOrder: 1 | -1) => fire.map((t) => Math.max(t + 42, m.t.t + sameOrder * 45 * ((2 * t) / m.qrsd - 1)));

/** A beat that arrives through the AV node (and through the extra pathway in WPW). */
function buildConductedPlan(tissue: Tissue, recipe: Recipe, m: CascadeEcgModel): VentricularPlan {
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
  if (preexcited) ventricularRuns.push({ id: "accessory", from: -12, to: 0 });

  const ventricular = fitTo(
    spread(tissue.ventricular, seeds, (c) => (c.inner ? 2.4 : 0.45)),
    0,
    m.qrsd,
  );
  // A thick, strained wall also recovers from the inside out.
  const abnormal = !open("leftBundle") || !open("rightBundle") || preexcited || recipe.shape === "lvh" || (recipe.shape === "rvh" && m.t.v[2] < 0);
  return {
    ventricular,
    recovery: recoveryOf(ventricular, m, abnormal ? 1 : -1),
    ventricularRuns,
    qrsEnd: m.qrsd,
    deltaEnd: preexcited ? 45 : 0,
    via,
    ...wavesOf(m),
  };
}

const focalTimes = new Map<string, Float64Array>();
/** A beat that starts in the muscle itself and spreads from cell to cell. */
function buildFocalPlan(tissue: Tissue, focus: Point, m: CascadeEcgModel): VentricularPlan {
  const key = `${tissue.ventricular.length}:${focus}`;
  let unit = focalTimes.get(key);
  if (!unit) {
    unit = fitTo(
      spread(tissue.ventricular, [{ at: focus, t: 0 }], (c) => (c.inner ? 1.1 : 0.55)),
      0,
      1,
    );
    focalTimes.set(key, unit);
  }
  const ventricular = unit.map((t) => t * m.qrsd);
  return { ventricular, recovery: recoveryOf(ventricular, m, 1), ventricularRuns: [], qrsEnd: m.qrsd, deltaEnd: 0, via: 0, focus, ...wavesOf(m) };
}

/** Torsades: each beat starts from the side its arrow points away from. Eight starting points are enough to see it turn. */
function torsadesFocus(tissue: Tissue, [x, y]: Vec3): Point {
  const a = (Math.round(Math.atan2(-y, -x) / (Math.PI / 4)) * Math.PI) / 4;
  const aim: Point = [550 + 175 * Math.cos(a), 510 + 95 * Math.sin(a)];
  const off = (c: TissueCell) => Math.hypot(c.x - aim[0], c.y - aim[1]);
  const spot = tissue.ventricular.reduce((best, c) => (off(c) < off(best) ? c : best));
  return [spot.x, spot.y];
}

// ---------------------------------------------------------------------------------------------------------------
// Muscle that never rests: fibrillation and flutter
// ---------------------------------------------------------------------------------------------------------------

/** A wave that keeps turning through the muscle instead of coming and going with each beat */
export interface Swirl {
  /** Time for one lap, ms */
  lap: number;
  /** How long a spot stays depolarised, ms */
  active: number;
  /** Restlessness: how far the wavelets drift. 0 for a fixed circuit. */
  drift: number;
  /** How far through its lap a spot is at t = 0, in laps */
  phase: (x: number, y: number) => number;
}

/** Several small circuits turning opposite ways round fixed cores. Their collisions make the broken wavelets. */
const wavelets = (cores: [number, number, 1 | -1][]) => (x: number, y: number) => cores.reduce((sum, [cx, cy, turn]) => sum + (turn * Math.atan2(y - cy, x - cx)) / (2 * Math.PI), 0) + 10;

const TURN = 2 * Math.PI;
export const SWIRLS = {
  /** Atrial flutter: up the septum, over the roof, down the side wall and back along the floor of the right atrium.
      The left atrium only follows, from the septum outwards. */
  flutter: {
    lap: FLUTTER_LAP_MS,
    active: 95,
    drift: 0,
    phase: (x: number, y: number) => {
      const lap = x > 484 ? 0.05 + Math.hypot(x - 480, y - 400) / 470 : ((Math.atan2(372 - y, x - 400) / TURN + 0.122) % 1 + 1) % 1;
      return 10 - lap;
    },
  },
  atrialFib: { lap: 160, active: 70, drift: 0.24, phase: wavelets([[372, 340, 1], [424, 424, -1], [470, 330, 1], [560, 360, -1], [640, 300, 1], [668, 366, -1]]) },
  ventricularFib: { lap: 190, active: 85, drift: 0.22, phase: wavelets([[546, 500, 1], [730, 470, -1], [660, 618, 1], [402, 546, -1], [500, 584, 1], [716, 560, -1]]) },
} satisfies Record<string, Swirl>;

// ---------------------------------------------------------------------------------------------------------------
// The tracing as a sequence of beats
// ---------------------------------------------------------------------------------------------------------------

export type Phase = "P" | "Retro" | "PR" | "Blocked" | "Delta" | "QRS" | "J" | "ST" | "T" | "U" | "Rest" | "Circuit" | "Fib" | "Flutter" | "VFib" | "Flat";

export interface AtrialBeat {
  /** P onset, ms on the tracing */
  t: number;
  /** QRS this P wave produced, if it got through */
  qrs: number | null;
  wave: AtrialWave;
  plan: AtrialPlan;
}

export interface VentricularBeat {
  /** QRS onset, ms on the tracing */
  t: number;
  /** "av": conducted from the atria. "escape": a back-up pacemaker below the block. "focus": ventricular muscle.
      "paced": a pacing lead. "pathway": only the extra pathway. */
  from: "av" | "escape" | "focus" | "paced" | "pathway";
  plan: VentricularPlan;
}

/** A flutter or fibrillation wave arriving at the AV node */
export interface NodeArrival {
  t: number;
  /** QRS it produces, if it gets through */
  qrs: number | null;
}

export interface KeyMoment {
  t: number;
  phase: Phase;
}

export interface ConductionScene {
  id: ConductionEcgId;
  recipe: Recipe;
  model: CascadeEcgModel;
  tissue: Tissue;
  anatomy: Anatomy;
  plan: BeatPlan;
  atrial: AtrialBeat[];
  ventricular: VentricularBeat[];
  arrivals: NodeArrival[];
  atrialSwirl?: Swirl;
  ventricularSwirl?: Swirl;
  /** Part of the tracing shown and looped */
  start: number;
  end: number;
  vector: (t: number) => Vec3;
  moments: KeyMoment[];
}

const FROM: Partial<Record<RhythmVentricularEvent["k"], VentricularBeat["from"]>> = { pvc: "focus", pvcq: "focus", vt: "focus", tdp: "focus", paced: "paced" };

function buildVentricularBeats(tissue: Tissue, recipe: Recipe, m: CascadeEcgModel, track: RhythmTrack, normal: VentricularPlan): VentricularBeat[] {
  const plans = new Map<string, VentricularPlan>();
  const shared = (key: string, make: () => VentricularPlan) => plans.get(key) ?? plans.set(key, make()).get(key)!;
  return track.V.map((q) => {
    const model = beatModelFor(m, q);
    if (q.k === "vt" && track.base === "af") {
      const w = q.w ?? 1;
      const plan = shared(`w${w.toFixed(2)}`, () => ({
        ...buildFocalPlan(tissue, [358, 484], model),
        focus: undefined,
        deltaEnd: 45,
        ventricularRuns: [{ id: "accessory" as const, from: -12, to: 0 }],
      }));
      return { t: q.t, from: "pathway", plan };
    }
    const from = FROM[q.k];
    if (!from) return { t: q.t, from: q.a == null && recipe.backup ? "escape" : "av", plan: normal };
    const focus = q.k === "paced" ? FOCI.pacing : q.k === "vt" ? FOCI.leftVentricle : q.k === "tdp" ? torsadesFocus(tissue, model.qrs[0].v) : FOCI.rightVentricle;
    return { t: q.t, from, plan: shared(`${q.k}:${focus}`, () => buildFocalPlan(tissue, focus as Point, model)) };
  });
}

const WAVE_OF = { p: "sinus", pe: "low", pe2: "high", f: "sinus" } as const;

/** Flutter and fibrillation waves reaching the AV node, and the few that get through */
function nodeArrivals(track: RhythmTrack): NodeArrival[] {
  const flutter = track.base === "flutter";
  const lap = flutter ? FLUTTER_LAP_MS : SWIRLS.atrialFib.lap;
  const first = flutter ? 17 : 40;
  const out: NodeArrival[] = Array.from({ length: Math.ceil(10500 / lap) }, (_, k) => ({ t: first + k * lap, qrs: null }));
  // A flutter wave takes about 200 ms to become a QRS. In fibrillation the node lets one through when it can.
  if (track.base) for (const v of track.V) if (v.k !== "vt") {
    const by = out.findLast((a) => a.t <= v.t - (flutter ? 160 : 90));
    if (by) by.qrs = v.t;
  }
  return out;
}

export function buildConductionScene(id: ConductionEcgId, m: CascadeEcgModel): ConductionScene {
  const recipe = recipeFor(id);
  const shape = recipe.shape ?? "normal";
  const tissue = tissueFor(shape);
  const track = rhythmTrackFor(m, 10500);
  const normal = buildConductedPlan(tissue, recipe, m);

  const atrialPlans = new Map<AtrialWave, AtrialPlan>();
  const atrialPlan = (wave: AtrialWave) => atrialPlans.get(wave) ?? atrialPlans.set(wave, buildAtrialPlan(tissue, wave, m)).get(wave)!;
  const atrialBeat = (t: number, qrs: number | null, wave: AtrialWave): AtrialBeat => ({ t, qrs, wave, plan: atrialPlan(wave) });

  let atrial: AtrialBeat[] = [];
  let ventricular: VentricularBeat[];
  let start: number;
  let end: number;
  if (track) {
    ventricular = buildVentricularBeats(tissue, recipe, m, track, normal);
    if (!track.base) atrial = track.A.map((a, i) => atrialBeat(a.t, a.blocked ? null : (track.V.find((v) => v.a === i)?.t ?? null), WAVE_OF[a.k]));
    for (const v of track.V) if (v.rp) atrial.push(atrialBeat(v.t + retrogradeOnset(v.rp), null, v.rp > 70 ? "pathway" : "node"));
    if (recipe.loopQrs) {
      const [first, count] = recipe.loopQrs;
      start = track.V[first].t - 90;
      end = track.V[first + count].t - 90;
    } else if (recipe.loop) {
      const [first, count] = recipe.loop;
      start = track.A[first].t - 80;
      end = track.A[first + count].t - 80;
    } else {
      [start, end] = recipe.span ?? [track.A[0].t - 80, track.A[0].t + 4920];
    }
  } else {
    const [from, to] = recipe.span ?? [0, 2900];
    const first = Math.max(1, Math.round((from + m.pr) / m.rr));
    const beats = Math.ceil((to - from) / m.rr);
    ventricular = Array.from({ length: first + beats + 2 }, (_, k) => ({ t: FIRST_QRS_MS + k * m.rr, from: "av", plan: normal }));
    atrial = ventricular.map((v) => atrialBeat(v.t - m.pr, v.t, "sinus"));
    start = atrial[first].t - 80;
    end = start + beats * m.rr;
  }

  // Circuits that use the AV node and, in AVRT, an extra pathway back up to the atria
  if (recipe.circuit === "avnrt" || recipe.circuit === "avrt") {
    normal.ventricularRuns.push(
      ...(recipe.circuit === "avrt"
        ? [{ id: "accessoryLeft" as const, from: 108, to: 130 }]
        : [
            { id: "nodeFast" as const, from: -HIS_TO_MUSCLE, to: 52 },
            { id: "nodeSlow" as const, from: 52, to: m.rr - 62 },
          ]),
    );
  }

  const conducted = atrial.find((a) => a.qrs != null);
  const injury = recipe.injury && INJURIES[recipe.injury];
  const walls = injury?.muscle.map((d) => flattenPath(d)) ?? [];
  const near = (c: TissueCell, poly: Point[], reach: number, within: boolean) => EIGHT.some(([x, y]) => inside(poly, c.x + reach * x, c.y + reach * y) === within);
  const marked = (c: TissueCell) =>
    walls.some((w) => inside(w, c.x, c.y)) || (injury?.innerLayer && near(c, tissue.cavities[1], 14, true)) || (injury?.outerLayer && c.y > 440 && near(c, tissue.outline, 13, false));
  const injured = Uint8Array.from(tissue.ventricular, (c) => (marked(c) ? 1 : 0));
  // Stunned or strained muscle is the last to recover, whichever way the wave came.
  if (recipe.wallIs === "Stunned" || recipe.wallIs === "Recovering" || recipe.wallIs === "Under strain") {
    injured.forEach((late, i) => (normal.recovery[i] = late ? normal.tPeak + 48 : Math.max(normal.ventricular[i] + 42, normal.recovery[i] - 30)));
  }
  const plan: BeatPlan = {
    ...normal,
    ...atrialPlan("sinus"),
    pr: conducted?.qrs ? conducted.qrs - conducted.t : m.pr,
    injured,
  };
  const scene: ConductionScene = {
    id,
    recipe,
    model: m,
    tissue,
    anatomy: ANATOMIES[shape],
    plan,
    atrial,
    ventricular,
    arrivals: track?.base === "af" || track?.base === "flutter" ? nodeArrivals(track) : [],
    atrialSwirl: track?.base === "af" ? SWIRLS.atrialFib : track?.base === "flutter" ? SWIRLS.flutter : undefined,
    ventricularSwirl: track?.base === "vf" ? SWIRLS.ventricularFib : undefined,
    start,
    end,
    vector: heartVectorFn(m, track),
    moments: [],
  };

  const mid = ([a, b]: [number, number]) => (a + b) / 2;
  const wanted: KeyMoment[] = [
    ...atrial.flatMap((a): KeyMoment[] => [
      { t: a.t + 45, phase: a.wave === "node" || a.wave === "pathway" ? "Retro" : "P" },
      a.qrs == null ? { t: a.t + (recipe.stopsAt === "bundles" ? plan.pr + 15 : 150), phase: "Blocked" } : { t: (a.t + a.plan.length + a.qrs) / 2, phase: "PR" },
    ]),
    ...ventricular.flatMap(({ t, plan: p }, i): KeyMoment[] => [
      { t: t + (p.deltaEnd ? 27 : 10), phase: p.deltaEnd ? "Delta" : "QRS" },
      { t: t + (p.deltaEnd ? 84 : 44), phase: "QRS" },
      { t: t + (p.deltaEnd ? 108 : p.qrsEnd > 110 ? 98 : 66), phase: "QRS" },
      { t: t + (p.qrsEnd + p.tStart) / 2, phase: "ST" },
      { t: t + p.tPeak, phase: "T" },
      ...(p.jWave ? [{ t: t + mid(p.jWave), phase: "J" as const }] : []),
      ...(p.uWave ? [{ t: t + mid(p.uWave), phase: "U" as const }] : []),
      ...(recipe.idle && ventricular[i + 1] ? [{ t: (t + p.tEnd + ventricular[i + 1].t) / 2, phase: recipe.idle }] : []),
    ]),
    ...(recipe.idle && !ventricular.length ? Array.from({ length: 6 }, (_, k): KeyMoment => ({ t: start + 250 + k * 480, phase: recipe.idle! })) : []),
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
  const { recipe } = scene;
  const ventricular = scene.ventricular.findLast((v) => t >= v.t);
  const rel = ventricular ? t - ventricular.t : Infinity;
  const plan = ventricular?.plan;
  const within = (w?: [number, number]) => !!w && rel >= w[0] && rel < w[1];
  if (plan && rel < plan.deltaEnd) return { phase: "Delta", ventricular };
  if (within(plan?.jWave)) return { phase: "J", ventricular };
  if (plan && rel <= plan.qrsEnd) return { phase: "QRS", ventricular };
  const atrial = scene.atrial.findLast((a) => t >= a.t);
  if (atrial && t - atrial.t <= atrial.plan.length) return { phase: atrial.wave === "node" || atrial.wave === "pathway" ? "Retro" : "P", atrial, ventricular };
  if (atrial && atrial.qrs != null && t < atrial.qrs) return { phase: "PR", atrial, ventricular };
  if (atrial && recipe.stopsAt && atrial.qrs == null && t - atrial.t < (recipe.stopsAt === "bundles" ? 340 : 220)) return { phase: "Blocked", atrial, ventricular };
  if (plan && rel < plan.tStart) return { phase: "ST", ventricular };
  if (plan && rel < plan.tEnd) return { phase: "T", ventricular };
  if (within(plan?.uWave)) return { phase: "U", ventricular };
  return { phase: recipe.idle ?? "Rest", atrial, ventricular };
}
