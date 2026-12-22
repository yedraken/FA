// Organ teaching plates: original schematic illustrations of the heart, lungs, liver and GI tract, each with named
// parts and a normal state plus disease states. Every state renders deterministically to SVG (no AI call), so the
// same plate gives the labelled teaching figure, the built-in normal reference for "Compare with normal", and the
// interactive normal-to-disease mechanism viewer. Parts are <g data-part="..."> groups with stable ids.

import type { MediaItem, OrganSystem } from "../types";

export type Pt = [number, number];

export interface PlatePart {
  id: string;
  /** Label text (anatomical name) */
  name: string;
  /** Filled shapes */
  d?: string | string[];
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  /** Tubes drawn as a stroked centre line: wall colour, lumen colour, outer width */
  tube?: { d: string; wall: string; lumen: string; width: number; rings?: string; cap?: "round" | "butt" };
  /** Extra markup drawn inside the part's group (texture, rings) */
  extra?: string;
  /** Where the label's leader line ends */
  anchor: Pt;
  side?: "left" | "right";
  unlabeled?: boolean;
  /** Draw order (low first) */
  z: number;
  transform?: string;
}

export type PartOverride = Partial<Pick<PlatePart, "d" | "fill" | "stroke" | "strokeWidth" | "extra" | "anchor" | "transform" | "z" | "unlabeled">> & {
  tube?: Partial<NonNullable<PlatePart["tube"]>>;
  hidden?: boolean;
};

export interface PlateFinding {
  id: string;
  /** Label for the finding (drawn in red) */
  name?: string;
  svg: string;
  anchor?: Pt;
  side?: "left" | "right";
  z: number;
}

export interface MechanismStep {
  text: string;
  /** Parts or findings to highlight for this step */
  parts?: string[];
}

export interface PlateState {
  id: string;
  name: string;
  kind: "normal" | "disease";
  /** One-line caption */
  summary: string;
  steps: MechanismStep[];
  parts?: Record<string, PartOverride>;
  findings?: PlateFinding[];
  tags: string[];
  matchPhrases: string[];
}

export interface OrganPlate {
  id: string;
  organ: string;
  title: string;
  system: OrganSystem;
  defs?: string;
  parts: PlatePart[];
  states: PlateState[];
  tags: string[];
}

const W = 1000;
const H = 720;
const LEFT_TEXT_X = 236;
const RIGHT_TEXT_X = 764;
const LABEL_TOP = 96;
const LABEL_BOTTOM = 640;
/** Characters per label line: the label columns are about 225 px wide at 17 px Arial */
const LABEL_CHARS = 24;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const SHARED_DEFS =
  '<pattern id="pl-nodules" width="22" height="20" patternUnits="userSpaceOnUse"><rect width="22" height="20" fill="#c98b4e"/><circle cx="6" cy="6" r="5.2" fill="#dba66b" stroke="#8f5a2c" stroke-width="1.4"/><circle cx="17" cy="15" r="5.2" fill="#d79c5f" stroke="#8f5a2c" stroke-width="1.4"/><path d="M0 11 Q6 13 11 10 T22 10" fill="none" stroke="#f3e2c6" stroke-width="1.6"/></pattern>' +
  '<pattern id="pl-consolidation" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="#c4675a"/><circle cx="2.5" cy="2.5" r="1.6" fill="#8e3b33"/><circle cx="7" cy="6.5" r="1.4" fill="#e7a092"/></pattern>' +
  '<pattern id="pl-emphysema" width="26" height="24" patternUnits="userSpaceOnUse"><rect width="26" height="24" fill="#f6d3cf"/><circle cx="7" cy="7" r="4.6" fill="#fff" stroke="#d99b95" stroke-width="1.2"/><circle cx="19" cy="17" r="3.6" fill="#fff" stroke="#d99b95" stroke-width="1.2"/><circle cx="20" cy="5" r="1.8" fill="#fff"/></pattern>' +
  '<pattern id="pl-alveoli" width="12" height="12" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="#f3bcb6"/><circle cx="3" cy="3" r="1.3" fill="#e79e97"/><circle cx="9" cy="9" r="1.3" fill="#f8d4cf"/></pattern>' +
  '<pattern id="pl-fluid" width="18" height="10" patternUnits="userSpaceOnUse"><rect width="18" height="10" fill="#a9cbea"/><path d="M0 5 Q4.5 2 9 5 T18 5" fill="none" stroke="#e6f1fb" stroke-width="1.6"/></pattern>' +
  '<pattern id="pl-cobble" width="16" height="12" patternUnits="userSpaceOnUse"><rect width="16" height="12" fill="#8e2a28"/><rect x="1.5" y="1.5" width="6" height="4" rx="2" fill="#d16b5d"/><rect x="9.5" y="7" width="5.5" height="4" rx="2" fill="#c85f53"/></pattern>' +
  '<pattern id="pl-fat" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#ecc777"/><circle cx="5" cy="5" r="3.4" fill="#f8e3a8"/><circle cx="12" cy="12" r="2.6" fill="#f6dc96"/></pattern>' +
  '<linearGradient id="pl-liver" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b8524a"/><stop offset="1" stop-color="#8a3430"/></linearGradient>' +
  '<linearGradient id="pl-myo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cf5b5f"/><stop offset="1" stop-color="#ad3d45"/></linearGradient>';

function asList(d: string | string[] | undefined): string[] {
  return d == null ? [] : Array.isArray(d) ? d : [d];
}

function partMarkup(p: PlatePart): string {
  const shapes = asList(p.d)
    .map((d) => `<path d="${d}" fill="${p.fill ?? "none"}" stroke="${p.stroke ?? "none"}" stroke-width="${p.strokeWidth ?? 0}" stroke-linejoin="round"/>`)
    .join("");
  // Butt ends let a vessel run into the next one, or into a chamber, without a wall drawn across the opening.
  const cap = p.tube?.cap ?? "round";
  const tube = p.tube
    ? `<path d="${p.tube.d}" fill="none" stroke="${p.tube.wall}" stroke-width="${p.tube.width}" stroke-linecap="${cap}" stroke-linejoin="round"/>` +
      `<path d="${p.tube.d}" fill="none" stroke="${p.tube.lumen}" stroke-width="${Math.max(2, p.tube.width - 7)}" stroke-linecap="${cap}" stroke-linejoin="round"/>` +
      (p.tube.rings ? `<path d="${p.tube.d}" fill="none" stroke="${p.tube.rings}" stroke-width="${Math.max(2, p.tube.width - 9)}" stroke-dasharray="2.5 17" stroke-linejoin="round"/>` : "")
    : "";
  const body = shapes + tube + (p.extra ?? "");
  return `<g id="part-${p.id}" data-part="${p.id}" data-name="${esc(p.name)}"${p.transform ? ` transform="${p.transform}"` : ""}>${body}</g>`;
}

function highlightMarkup(p: PlatePart): string {
  const outline = asList(p.d)
    .map((d) => `<path d="${d}" fill="#fbbf24" fill-opacity=".18" stroke="#f59e0b" stroke-width="6" stroke-linejoin="round"/>`)
    .join("");
  const tube = p.tube ? `<path d="${p.tube.d}" fill="none" stroke="#f59e0b" stroke-opacity=".75" stroke-width="${p.tube.width + 10}" stroke-linecap="round"/>` : "";
  return `<g${p.transform ? ` transform="${p.transform}"` : ""}>${tube}${outline}</g>`;
}

/** Applies a part's own transform to its anchor (translate / scale / matrix only). */
function transformPoint(t: string | undefined, [x, y]: Pt): Pt {
  if (!t) return [x, y];
  let px = x;
  let py = y;
  const ops = [...t.matchAll(/(translate|scale|matrix)\(([^)]*)\)/g)].reverse();
  for (const [, op, args] of ops) {
    const n = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (op === "translate") {
      px += n[0] ?? 0;
      py += n[1] ?? 0;
    } else if (op === "scale") {
      px *= n[0] ?? 1;
      py *= n[1] ?? n[0] ?? 1;
    } else if (op === "matrix") {
      const [a, b, c, d, e, f] = n;
      [px, py] = [a * px + c * py + e, b * px + d * py + f];
    }
  }
  return [px, py];
}

/**
 * Spreads label blocks on one side so neighbours never overlap, staying as near their anchors as possible.
 * `heights` are block heights in px (one line = 19); positions are block centres.
 */
export function spreadLabels(targets: number[], heights: number[] = [], top = LABEL_TOP, bottom = LABEL_BOTTOM): number[] {
  const n = targets.length;
  if (!n) return [];
  const h = targets.map((_, i) => heights[i] ?? 19);
  const need = (i: number) => (h[i - 1] + h[i]) / 2 + 12;
  let total = 0;
  for (let i = 1; i < n; i++) total += need(i);
  const squeeze = total > bottom - top ? (bottom - top) / total : 1;
  const gap = (i: number) => need(i) * squeeze;
  const pos = targets.map((y) => Math.min(bottom, Math.max(top, y)));
  for (let i = 1; i < n; i++) pos[i] = Math.max(pos[i], pos[i - 1] + gap(i));
  if (pos[n - 1] > bottom) {
    pos[n - 1] = bottom;
    for (let i = n - 2; i >= 0; i--) pos[i] = Math.min(pos[i], pos[i + 1] - gap(i + 1));
  }
  if (pos[0] < top) {
    pos[0] = top;
    for (let i = 1; i < n; i++) pos[i] = Math.max(pos[i], pos[i - 1] + gap(i));
  }
  return pos;
}

/** Label text split into lines of at most `max` characters (two lines at most). */
export function labelLines(text: string, max = LABEL_CHARS): string[] {
  if (text.length <= max) return [text];
  const lines = wrap(text, max);
  return lines.length <= 2 ? lines : [lines[0], lines.slice(1).join(" ")];
}

function wrap(text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

function elbowX(side: "left" | "right", ax: number): number {
  return side === "left" ? Math.min(LEFT_TEXT_X + 34, Math.max(LEFT_TEXT_X + 8, ax - 12)) : Math.max(RIGHT_TEXT_X - 34, Math.min(RIGHT_TEXT_X - 8, ax + 12));
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/**
 * Swaps neighbouring labels whose leader lines cross (labels are first ordered by anchor height, which crosses
 * when anchors sit at similar heights but different depths), re-spreading after each swap. Returns positions.
 */
function untangle<T extends { at: Pt }>(list: T[], lines: string[][], side: "left" | "right"): number[] {
  const spread = () => spreadLabels(list.map((i) => i.at[1]), lines.map((l) => l.length * 19));
  let ys = spread();
  for (let iter = 0; iter < 16; iter++) {
    let swapped = false;
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i].at;
      const b = list[i + 1].at;
      if (segmentsCross([elbowX(side, a[0]), ys[i]], a, [elbowX(side, b[0]), ys[i + 1]], b)) {
        [list[i], list[i + 1]] = [list[i + 1], list[i]];
        [lines[i], lines[i + 1]] = [lines[i + 1], lines[i]];
        ys = spread();
        swapped = true;
        break;
      }
    }
    if (!swapped) break;
  }
  return ys;
}

export interface RenderPlateOptions {
  /** Part or finding ids to outline (mechanism steps) */
  highlight?: string[];
  /** Draw labels and leader lines (default true) */
  labels?: boolean;
}

export function getOrganPlate(plateId: string): OrganPlate | undefined {
  return ORGAN_PLATES.find((p) => p.id === plateId);
}

export function getPlateState(plate: OrganPlate, stateId: string): PlateState | undefined {
  return plate.states.find((s) => s.id === stateId);
}

/** Parts with the state's overrides applied (hidden parts removed), in draw order. */
export function resolveParts(plate: OrganPlate, state: PlateState): PlatePart[] {
  return plate.parts
    .map((p) => {
      const o = state.parts?.[p.id];
      if (!o) return p;
      if (o.hidden) return null;
      const { tube, hidden: _h, ...rest } = o;
      void _h;
      return { ...p, ...rest, ...(tube && p.tube ? { tube: { ...p.tube, ...tube } } : {}) } as PlatePart;
    })
    .filter((p): p is PlatePart => !!p)
    .sort((a, b) => a.z - b.z);
}

export function renderOrganPlate(plateId: string, stateId = "normal", opts: RenderPlateOptions = {}): string {
  const plate = getOrganPlate(plateId);
  if (!plate) throw new Error(`Unknown organ plate: ${plateId}`);
  const state = getPlateState(plate, stateId) ?? plate.states[0];
  const parts = resolveParts(plate, state);
  const findings = [...(state.findings ?? [])];
  const layers: { z: number; svg: string }[] = [
    ...parts.map((p) => ({ z: p.z, svg: partMarkup(p) })),
    ...findings.map((f) => ({ z: f.z, svg: `<g id="finding-${f.id}" data-finding="${f.id}">${f.svg}</g>` })),
  ].sort((a, b) => a.z - b.z);
  const hl = new Set(opts.highlight ?? []);
  const highlights =
    parts.filter((p) => hl.has(p.id)).map(highlightMarkup).join("") +
    findings
      .filter((f) => hl.has(f.id) && f.anchor)
      .map((f) => `<circle cx="${f.anchor![0]}" cy="${f.anchor![1]}" r="26" fill="#fbbf24" fill-opacity=".22" stroke="#f59e0b" stroke-width="5"/>`)
      .join("");

  let labelSvg = "";
  if (opts.labels !== false) {
    type L = { id: string; text: string; at: Pt; side: "left" | "right"; finding: boolean };
    const items: L[] = [
      ...parts
        .filter((p) => !p.unlabeled)
        .map((p): L => {
          const at = transformPoint(p.transform, p.anchor);
          return { id: p.id, text: p.name, at, side: p.side ?? (at[0] < W / 2 ? "left" : "right"), finding: false };
        }),
      ...findings
        .filter((f) => f.name && f.anchor)
        .map((f): L => ({ id: f.id, text: f.name!, at: f.anchor!, side: f.side ?? (f.anchor![0] < W / 2 ? "left" : "right"), finding: true })),
    ];
    for (const side of ["left", "right"] as const) {
      const list = items.filter((i) => i.side === side).sort((a, b) => a.at[1] - b.at[1]);
      const lines = list.map((i) => labelLines(i.text));
      const ys = untangle(list, lines, side);
      list.forEach((item, i) => {
        const y = ys[i];
        const textX = side === "left" ? LEFT_TEXT_X : RIGHT_TEXT_X;
        const [ax, ay] = item.at;
        // The elbow sits between the text and the anchor; anchors close to the column get a direct line.
        const elbow = elbowX(side, ax);
        const start = side === "left" ? textX + 6 : textX - 6;
        const color = item.finding ? "#b42318" : "#2b3d4f";
        const first = y - ((lines[i].length - 1) * 19) / 2 + 6;
        labelSvg +=
          `<path d="M${start} ${y.toFixed(1)} H${elbow.toFixed(1)} L${ax.toFixed(1)} ${ay.toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.5" stroke-opacity=".9"/>` +
          `<circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="3.6" fill="${color}" stroke="#fff" stroke-width="1.2"/>` +
          `<text x="${textX}" y="${first.toFixed(1)}" text-anchor="${side === "left" ? "end" : "start"}" font-size="17"${item.finding ? ' font-weight="bold"' : ""} fill="${color}" data-label="${item.id}">` +
          lines[i].map((line, k) => `<tspan x="${textX}" dy="${k ? 19 : 0}">${esc(line)}</tspan>`).join("") +
          `</text>`;
      });
    }
  }

  const badgeColor = state.kind === "normal" ? "#15803d" : "#b42318";
  const caption = wrap(state.summary, 112).slice(0, 2);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial, Helvetica, sans-serif" data-plate="${plate.id}" data-state="${state.id}">` +
    `<title>${esc(`${plate.title} · ${state.name}`)}</title>` +
    `<defs>${SHARED_DEFS}${plate.defs ?? ""}</defs>` +
    `<rect width="${W}" height="${H}" fill="#ffffff"/>` +
    `<text x="36" y="44" font-size="25" font-weight="bold" fill="#18364b">${esc(plate.title)}</text>` +
    `<rect x="36" y="58" width="${Math.round(state.name.length * 8.6 + 22)}" height="26" rx="13" fill="${badgeColor}" fill-opacity=".12" stroke="${badgeColor}" stroke-width="1.2"/>` +
    `<text x="47" y="76" font-size="15" font-weight="bold" fill="${badgeColor}">${esc(state.name)}</text>` +
    layers.map((l) => l.svg).join("") +
    highlights +
    labelSvg +
    caption.map((line, i) => `<text x="36" y="${H - 22 - (caption.length - 1 - i) * 19}" font-size="15" fill="#4d5f71">${esc(line)}</text>`).join("") +
    `</svg>`
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Heart · four-chamber section (patient's right on the viewer's left)
// ---------------------------------------------------------------------------------------------------------------

const BLUE_BLOOD = "#c9d8f2";
const RED_BLOOD = "#f7c6bf";
const VESSEL_RED = "#d8433b";
const VESSEL_RED_WALL = "#8f2621";
const VESSEL_BLUE = "#4a6fc4";
const VESSEL_BLUE_WALL = "#2e4f99";
const LEAFLET = "#fbf3e4";
const ATRIAL_WALL = "#b9525a";
const MUSCLE_EDGE = "#74202b";

/**
 * Chamber outlines, shared with the ECG conduction view so both show the same heart. The ventricles form a cone
 * tilted down and to the patient's left (viewer's right) with the left ventricle at the apex.
 */
export const HEART_SHAPES = {
  ventricles:
    "M344 460 C350 508 404 556 492 592 C552 616 604 644 650 644 C698 644 734 598 744 526 C752 462 742 406 716 372 C680 366 612 372 560 382 L520 366 L470 366 L446 388 L354 450 Z",
  rightAtrium: "M352 292 C320 316 304 378 312 428 C316 458 338 470 360 454 L444 398 C452 360 450 318 432 294 C410 272 374 272 352 292 Z",
  rightVentricle: "M362 456 L446 400 C462 392 472 384 476 370 L518 370 C512 438 538 526 594 584 C528 578 446 556 402 520 C380 502 366 482 362 456 Z",
  leftAtrium: "M564 292 C592 268 664 266 696 290 C720 312 716 352 698 388 L604 398 C570 380 546 326 564 292 Z",
  leftVentricle: "M562 408 L700 388 C716 436 712 514 686 566 C676 592 656 600 642 588 C604 548 572 478 562 408 Z",
} as const;

const VENTRICLES_DCM =
  "M336 460 C340 514 396 566 486 602 C548 626 604 652 654 652 C712 652 752 600 760 522 C764 456 750 402 720 370 C680 366 612 372 560 382 L520 366 L470 366 L446 388 L346 450 Z";
const AORTA_BULGE = "M430 252 C396 212 402 138 450 100 C470 84 492 73 514 71";
const AORTIC_ROOT = "M580 402 C566 340 462 318 452 232";
const AORTA_ARCH = "M452.6 237 L452 232 C446 128 500 92 572 92 C648 92 688 124 690 190";
const ARCH_BRANCHES = "M508 88 C500 72 494 58 490 40 M570 75 L570 32 M632 86 C640 70 646 58 650 40";
const branchMarkup = (d: string) =>
  `<path d="${d}" fill="none" stroke="${VESSEL_RED_WALL}" stroke-width="22"/><path d="${d}" fill="none" stroke="${VESSEL_RED}" stroke-width="16"/>`;
/** Leaflets with their chordae: leaflet curves are drawn as a pale band with a darker edge. */
const leafletMarkup = (leaflets: string, chordae = "") =>
  (chordae ? `<path d="${chordae}" fill="none" stroke="#b79f78" stroke-width="1.8" stroke-linecap="round"/>` : "") +
  `<path d="${leaflets}" fill="none" stroke="#8a7350" stroke-width="8" stroke-linecap="round"/><path d="${leaflets}" fill="none" stroke="${LEAFLET}" stroke-width="5" stroke-linecap="round"/>`;
/** Papillary muscle: outlined where it stands in the cavity, open where it joins the wall. */
const papillary = (d: string) => `<path d="${d}" fill="#bf4c54" stroke="#8d2f39" stroke-width="1.6" stroke-linejoin="round"/>`;
const RV_PAPILLARY = papillary("M448 545 C452 528 460 514 466 512 C476 514 480 538 488 563");
const LV_PAPILLARY = papillary("M709 466 C696 474 684 486 685 494 C688 502 698 506 705 518") + papillary("M583 498 C600 498 616 500 621 508 C622 518 614 530 611 550");
const MITRAL_CHORDAE = "M644 446 L621 509 M628 436 L618 508 M664 444 L686 492 M684 432 L690 486";
const MITRAL_LEAFLETS = "M606 400 C606 424 622 440 644 446 M698 390 C700 414 686 436 664 444";

const heartParts: PlatePart[] = [
  {
    id: "descending_aorta",
    name: "Descending aorta",
    z: 1,
    tube: { d: "M690 176 L690 300", wall: VESSEL_RED_WALL, lumen: VESSEL_RED, width: 40, cap: "butt" },
    anchor: [700, 250],
    unlabeled: true,
  },
  {
    id: "right_pulmonary_artery",
    name: "Right pulmonary artery",
    z: 2,
    tube: { d: "M540 204 C480 192 410 194 346 208", wall: VESSEL_BLUE_WALL, lumen: VESSEL_BLUE, width: 34, cap: "butt" },
    anchor: [418, 198],
    side: "left",
  },
  {
    id: "aorta",
    name: "Aortic arch",
    z: 3,
    tube: { d: AORTA_ARCH, wall: VESSEL_RED_WALL, lumen: VESSEL_RED, width: 48, cap: "butt" },
    anchor: [612, 96],
    side: "right",
    extra: branchMarkup(ARCH_BRANCHES),
  },
  {
    id: "inferior_vena_cava",
    name: "Inferior vena cava",
    z: 5,
    tube: { d: "M334 632 C332 570 330 510 334 440", wall: VESSEL_BLUE_WALL, lumen: VESSEL_BLUE, width: 42, cap: "butt" },
    anchor: [328, 590],
    side: "left",
  },
  { id: "myocardium", name: "Left ventricular wall", z: 10, d: HEART_SHAPES.ventricles, fill: "url(#pl-myo)", stroke: MUSCLE_EDGE, strokeWidth: 3.5, anchor: [730, 500], side: "right" },
  {
    id: "superior_vena_cava",
    name: "Superior vena cava",
    z: 18,
    tube: { d: "M388 104 C390 170 390 230 386 300", wall: VESSEL_BLUE_WALL, lumen: VESSEL_BLUE, width: 44, cap: "butt" },
    anchor: [389, 150],
    side: "left",
  },
  { id: "right_atrium", name: "Right atrium", z: 20, d: HEART_SHAPES.rightAtrium, fill: BLUE_BLOOD, stroke: ATRIAL_WALL, strokeWidth: 10, anchor: [376, 360] },
  { id: "left_atrium", name: "Left atrium", z: 20, d: HEART_SHAPES.leftAtrium, fill: RED_BLOOD, stroke: ATRIAL_WALL, strokeWidth: 10, anchor: [656, 318], side: "right" },
  { id: "right_ventricle", name: "Right ventricle", z: 21, d: HEART_SHAPES.rightVentricle, fill: BLUE_BLOOD, stroke: "#8d3b52", strokeWidth: 2, anchor: [440, 482], extra: RV_PAPILLARY },
  { id: "left_ventricle", name: "Left ventricle", z: 21, d: HEART_SHAPES.leftVentricle, fill: RED_BLOOD, stroke: "#9b3a42", strokeWidth: 2, anchor: [654, 550], side: "right", extra: LV_PAPILLARY },
  { id: "septum", name: "Interventricular septum", z: 22, d: "M520 374 L560 408 C570 478 602 548 642 588 C628 602 610 598 594 584 C538 526 514 438 520 374 Z", fill: "none", anchor: [566, 500], side: "right" },
  {
    id: "aortic_root",
    name: "Aortic root",
    z: 23,
    tube: { d: AORTIC_ROOT, wall: VESSEL_RED_WALL, lumen: VESSEL_RED, width: 48, cap: "butt" },
    anchor: [462, 284],
    side: "left",
  },
  {
    id: "tricuspid_valve",
    name: "Tricuspid valve",
    z: 24,
    d: "M364 442 L436 394 L446 410 L374 458 Z",
    fill: BLUE_BLOOD,
    extra: leafletMarkup("M364 452 C378 468 400 468 416 456 M444 398 C450 420 442 442 424 452", "M416 456 L464 514 M400 464 L460 516 M424 452 L468 513 M440 434 L470 515"),
    anchor: [368, 455],
    side: "left",
  },
  {
    id: "mitral_valve",
    name: "Mitral valve",
    z: 24,
    d: "M603 389 L692 377 L694 397 L605 409 Z",
    fill: RED_BLOOD,
    extra: leafletMarkup(MITRAL_LEAFLETS, MITRAL_CHORDAE),
    anchor: [697, 398],
    side: "right",
  },
  {
    id: "aortic_valve",
    name: "Aortic valve",
    z: 25,
    extra: `<path d="M560 402 Q570 418 580 402 Q590 418 600 398" fill="none" stroke="#8a7350" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M560 402 Q570 418 580 402 Q590 418 600 398" fill="none" stroke="${LEAFLET}" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    anchor: [582, 404],
    side: "right",
  },
  {
    id: "left_pulmonary_artery",
    name: "Left pulmonary artery",
    z: 30,
    tube: { d: "M516 204 C574 182 652 186 734 214", wall: VESSEL_BLUE_WALL, lumen: VESSEL_BLUE, width: 34, cap: "butt" },
    anchor: [708, 205],
    side: "right",
  },
  {
    id: "pulmonary_trunk",
    name: "Pulmonary trunk",
    z: 31,
    tube: { d: "M497 374 C496 318 524 272 528 212", wall: VESSEL_BLUE_WALL, lumen: VESSEL_BLUE, width: 46, cap: "butt" },
    extra: `<path d="M548 199 L484 199" fill="none" stroke="${VESSEL_BLUE}" stroke-width="27"/><path d="M477 372 Q487 386 497 373 Q507 386 517 372" fill="none" stroke="#8a7350" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M477 372 Q487 386 497 373 Q507 386 517 372" fill="none" stroke="${LEAFLET}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    anchor: [520, 268],
    side: "right",
  },
  {
    id: "pulmonary_veins",
    name: "Pulmonary veins",
    z: 19,
    tube: { d: "M748 288 C730 290 716 296 698 304 M750 342 C734 342 718 342 700 340", wall: VESSEL_RED_WALL, lumen: VESSEL_RED, width: 26, cap: "butt" },
    anchor: [738, 342],
    side: "right",
  },
];

const HEART_STATES: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal heart: thin-walled right ventricle, left ventricular wall about 1 cm thick, chambers of normal size.",
    steps: [
      { text: "Deoxygenated blood enters the right atrium through the venae cavae.", parts: ["superior_vena_cava", "inferior_vena_cava", "right_atrium"] },
      { text: "It crosses the tricuspid valve to the right ventricle, which pumps it to the lungs.", parts: ["tricuspid_valve", "right_ventricle", "pulmonary_trunk"] },
      { text: "Oxygenated blood returns through the pulmonary veins to the left atrium and crosses the mitral valve.", parts: ["pulmonary_veins", "left_atrium", "mitral_valve"] },
      { text: "The thick-walled left ventricle ejects it through the aortic valve into the aorta.", parts: ["left_ventricle", "myocardium", "aortic_valve", "aorta"] },
    ],
    tags: ["normal heart", "cardiac anatomy", "four-chamber view", "heart chambers", "heart valves"],
    matchPhrases: ["cardiac anatomy", "heart anatomy", "chambers of the heart", "four chamber"],
  },
  {
    id: "dcm",
    name: "Dilated cardiomyopathy",
    kind: "disease",
    summary: "Dilated cardiomyopathy: all four chambers enlarged with thin walls (eccentric hypertrophy) and reduced ejection fraction.",
    steps: [
      { text: "Myocyte injury or loss: genetic (titin) variants, alcohol, doxorubicin, myocarditis (coxsackie B), peripartum, Chagas, hemochromatosis.", parts: ["myocardium"] },
      { text: "Sarcomeres are added in series (eccentric hypertrophy), so the ventricles dilate and the walls thin.", parts: ["left_ventricle", "right_ventricle", "lv_thin_wall"] },
      { text: "Contractility falls: systolic heart failure with reduced ejection fraction and an S3.", parts: ["left_ventricle"] },
      { text: "The mitral annulus stretches, the leaflets no longer meet and functional mitral regurgitation enlarges the left atrium.", parts: ["mitral_valve", "functional_mr", "left_atrium"] },
    ],
    parts: {
      myocardium: { d: VENTRICLES_DCM, anchor: [752, 470] },
      left_ventricle: {
        d: "M556 410 L704 386 C746 440 748 530 716 592 C700 624 660 632 636 612 C590 566 562 486 556 410 Z",
        anchor: [664, 566],
        extra: papillary("M734 476 C722 486 708 496 709 504 C712 512 724 518 738 532") + papillary("M574 498 C590 504 608 512 614 522 C614 534 606 546 604 566"),
      },
      right_ventricle: { d: "M354 456 L446 400 C462 392 472 384 476 370 L518 370 C510 444 536 540 590 604 C520 596 436 570 392 532 C370 512 358 486 354 456 Z", extra: papillary("M448 566 C450 538 458 514 466 512 C476 514 480 546 490 584") },
      left_atrium: { d: "M558 286 C590 256 676 254 708 284 C732 310 726 354 700 388 L604 398 C564 380 538 324 558 286 Z" },
      right_atrium: { d: "M346 288 C312 314 294 378 304 430 C308 462 334 472 356 456 L444 398 C454 360 452 314 434 288 C410 264 370 266 346 288 Z" },
      mitral_valve: { extra: leafletMarkup("M606 400 C600 420 606 440 616 454 M698 390 C710 408 708 430 696 446", "M616 454 L612 520 M610 440 L606 520 M696 446 L710 500 M704 430 L716 494") },
    },
    findings: [
      { id: "lv_thin_wall", name: "Thin, dilated walls", z: 40, svg: "", anchor: [742, 580], side: "right" },
      {
        id: "functional_mr",
        name: "Functional mitral regurgitation",
        z: 41,
        svg: '<path d="M656 470 C652 430 646 398 642 362" fill="none" stroke="#b42318" stroke-width="5" stroke-dasharray="7 6" stroke-linecap="round"/><path d="M631 364 L640 342 L653 361 Z" fill="#b42318"/>',
        anchor: [645, 384],
        side: "right",
      },
    ],
    tags: ["dilated cardiomyopathy", "dcm", "eccentric hypertrophy", "systolic heart failure", "reduced ejection fraction", "cardiomegaly"],
    matchPhrases: ["dilated cardiomyopathy", "eccentric hypertrophy", "heart failure with reduced ejection fraction", "hfref", "doxorubicin cardiotoxicity", "peripartum cardiomyopathy"],
  },
  {
    id: "hcm",
    name: "Hypertrophic cardiomyopathy",
    kind: "disease",
    summary: "Hypertrophic cardiomyopathy: asymmetric septal hypertrophy, a small left ventricular cavity and dynamic outflow obstruction.",
    steps: [
      { text: "Autosomal dominant sarcomere gene variant (β-myosin heavy chain, myosin-binding protein C).", parts: ["myocardium"] },
      { text: "Disordered myocytes thicken the septum more than the free wall (asymmetric septal hypertrophy).", parts: ["septal_hypertrophy", "septum"] },
      { text: "The stiff ventricle fills poorly: diastolic dysfunction, S4 and an enlarged left atrium.", parts: ["left_ventricle", "left_atrium"] },
      { text: "In systole the anterior mitral leaflet is drawn into the outflow tract (SAM), obstructing it; murmur louder with Valsalva or standing.", parts: ["sam", "mitral_valve"] },
      { text: "Risks: sudden cardiac death in young athletes from ventricular arrhythmia. Avoid dehydration, vasodilators and inotropes.", parts: ["septal_hypertrophy"] },
    ],
    parts: {
      right_ventricle: { d: "M362 456 L446 400 C460 392 470 384 476 370 L510 370 C486 434 494 508 536 566 C486 560 436 546 402 520 C380 502 366 482 362 456 Z" },
      left_ventricle: { d: "M601 409 L700 388 C708 436 700 510 678 556 C670 574 656 578 648 564 C628 524 610 470 601 409 Z", anchor: [664, 538], extra: papillary("M617 484 C632 492 646 498 648 506 C648 514 640 522 636 536") + papillary("M702 468 C692 476 682 484 682 492 C684 500 690 506 695 514") },
      left_atrium: { d: "M558 286 C590 256 676 254 708 284 C732 310 726 354 700 388 L604 398 C564 380 538 324 558 286 Z" },
      septum: { d: "M512 374 L560 404 L606 412 C612 470 628 524 648 564 C650 584 640 596 620 598 C590 596 560 582 536 566 C494 508 486 434 512 374 Z", unlabeled: true },
      mitral_valve: { extra: leafletMarkup("M612 398 C604 412 602 424 608 436 M698 390 C698 414 684 434 662 442", "M608 436 L647 503 M650 438 L648 503 M664 442 L683 490 M682 428 L684 486") },
    },
    findings: [
      {
        id: "septal_hypertrophy",
        name: "Asymmetric septal hypertrophy",
        z: 40,
        svg: '<path d="M508 412 C500 470 512 526 546 566 M596 424 C602 480 618 532 638 572" fill="none" stroke="#6b151d" stroke-width="3" stroke-dasharray="5 6"/>',
        anchor: [562, 490],
        side: "right",
      },
      {
        id: "sam",
        name: "SAM: outflow obstruction",
        z: 41,
        svg: '<path d="M632 470 C626 452 616 436 606 424" fill="none" stroke="#b42318" stroke-width="5" stroke-linecap="round"/><path d="M596 430 L597 410 L615 420 Z" fill="#b42318"/>',
        anchor: [612, 432],
        side: "right",
      },
    ],
    tags: ["hypertrophic cardiomyopathy", "hcm", "asymmetric septal hypertrophy", "lvot obstruction", "systolic anterior motion", "sudden cardiac death", "diastolic dysfunction"],
    matchPhrases: ["hypertrophic cardiomyopathy", "hypertrophic obstructive cardiomyopathy", "asymmetric septal hypertrophy", "systolic anterior motion", "lvot obstruction", "sudden cardiac death in athlete"],
  },
  {
    id: "anterior_mi",
    name: "Anterior myocardial infarction",
    kind: "disease",
    summary: "Anterior (LAD) myocardial infarction: transmural necrosis of the apex and anterior septum; ventricular geometry otherwise preserved early.",
    steps: [
      { text: "An atherosclerotic plaque in the left anterior descending artery ruptures and an occlusive thrombus forms.", parts: ["infarct"] },
      { text: "Myocardium supplied by the LAD (anterior wall, apex, anterior two-thirds of the septum) becomes ischemic within minutes.", parts: ["infarct", "septum"] },
      { text: "Coagulative necrosis begins after 20–40 minutes and is visible at 4–24 hours; ST elevation in V1–V4.", parts: ["infarct"] },
      { text: "Complications follow a timeline: arrhythmia first day, free wall or septal rupture and papillary muscle rupture days 3–14, ventricular aneurysm and mural thrombus weeks later.", parts: ["infarct", "left_ventricle"] },
    ],
    findings: [
      {
        id: "infarct",
        name: "Infarcted myocardium (LAD territory)",
        z: 15,
        svg: '<path d="M531 470 C544 516 566 554 594 584 C580 584 566 582 552 579 C570 606 612 642 650 642 C690 642 720 612 734 568 L690 556 C678 590 658 602 642 588 C616 560 594 520 579 476 Z" fill="#e6d6a8" stroke="#9c6b1f" stroke-width="3" stroke-dasharray="8 5" stroke-linejoin="round"/><path d="M560 512 L574 520 M590 560 L602 570 M628 610 L636 622 M690 596 L702 606" stroke="#9c6b1f" stroke-width="3" stroke-linecap="round"/>',
        anchor: [694, 612],
        side: "right",
      },
    ],
    tags: ["myocardial infarction", "stemi", "anterior wall infarction", "lad occlusion", "coagulative necrosis", "ischemic heart disease"],
    matchPhrases: ["anterior myocardial infarction", "anterior wall mi", "lad occlusion", "left anterior descending", "anterior stemi", "anteroseptal infarction"],
  },
  {
    id: "aortic_stenosis",
    name: "Aortic stenosis",
    kind: "disease",
    summary: "Aortic stenosis: calcified, narrowed aortic valve with concentric left ventricular hypertrophy and post-stenotic aortic dilation.",
    steps: [
      { text: "Age-related calcification (or an earlier-calcifying bicuspid valve) stiffens and narrows the aortic valve.", parts: ["calcified_valve", "aortic_valve"] },
      { text: "Pressure overload: sarcomeres are added in parallel, so the left ventricular wall thickens concentrically and the cavity stays small.", parts: ["myocardium", "concentric_lvh", "left_ventricle"] },
      { text: "Turbulent jet: crescendo-decrescendo systolic murmur at the right upper sternal border radiating to the carotids; post-stenotic dilation.", parts: ["aorta", "aortic_root"] },
      { text: "Symptoms (syncope, angina, dyspnea) mean fixed outflow obstruction and limited survival without valve replacement; pulsus parvus et tardus.", parts: ["calcified_valve"] },
    ],
    parts: {
      left_ventricle: { d: "M584 410 L694 391 C700 440 694 506 674 550 C666 568 652 572 643 558 C616 516 594 464 584 410 Z", anchor: [656, 540], extra: papillary("M600 474 C616 484 632 494 635 502 C636 510 628 518 625 532") + papillary("M698 462 C688 470 676 480 676 488 C678 496 686 502 691 512") },
      mitral_valve: { extra: leafletMarkup(MITRAL_LEAFLETS, "M644 446 L636 502 M628 436 L632 498 M664 444 L677 487 M684 432 L681 482") },
      aorta: { extra: `<path d="${AORTA_BULGE} L522 96 C478 104 450 140 453 232 L456 258 Z" fill="${VESSEL_RED}"/><path d="${AORTA_BULGE}" fill="none" stroke="${VESSEL_RED_WALL}" stroke-width="3.5"/>` + branchMarkup(ARCH_BRANCHES) },
      aortic_valve: {
        unlabeled: true,
        extra:
          '<path d="M560 402 Q568 414 578 400 M582 400 Q592 414 600 398" fill="none" stroke="#6b5a45" stroke-width="12" stroke-linecap="round"/><path d="M560 402 Q568 414 578 400 M582 400 Q592 414 600 398" fill="none" stroke="#e7dccb" stroke-width="8" stroke-linecap="round"/>',
      },
    },
    findings: [
      {
        id: "calcified_valve",
        name: "Calcified, narrowed aortic valve",
        z: 42,
        svg: '<circle cx="567" cy="409" r="5" fill="#f1efe9" stroke="#6b5a45" stroke-width="1.5"/><circle cx="580" cy="400" r="4" fill="#f1efe9" stroke="#6b5a45" stroke-width="1.5"/><circle cx="593" cy="407" r="4.5" fill="#f1efe9" stroke="#6b5a45" stroke-width="1.5"/>',
        anchor: [594, 405],
        side: "right",
      },
      { id: "poststenotic", name: "Post-stenotic dilation", z: 40, svg: "", anchor: [418, 176], side: "left" },
      {
        id: "concentric_lvh",
        name: "Concentric left ventricular hypertrophy",
        z: 40,
        svg: '<path d="M716 424 C726 486 714 566 676 606" fill="none" stroke="#6b151d" stroke-width="3" stroke-dasharray="5 6"/>',
        anchor: [710, 556],
        side: "right",
      },
    ],
    tags: ["aortic stenosis", "calcific aortic valve", "concentric hypertrophy", "pressure overload", "bicuspid aortic valve", "crescendo decrescendo murmur"],
    matchPhrases: ["aortic stenosis", "calcific aortic stenosis", "bicuspid aortic valve", "concentric left ventricular hypertrophy", "pulsus parvus et tardus"],
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Lungs · anterior view
// ---------------------------------------------------------------------------------------------------------------

const LUNG_FILL = "url(#pl-alveoli)";
const LUNG_STROKE = "#b55d58";
// Shared boundary points keep the lobes watertight: the fissures are the common edges.
const RUL = "M404 116 C344 128 300 220 288 330 C340 336 410 334 466 344 C462 260 448 160 404 116 Z";
const RML = "M466 344 C410 334 340 336 288 330 C287 344 286 358 286 372 C320 440 372 520 414 572 C436 572 456 580 470 592 C478 520 478 420 466 344 Z";
const RLL = "M286 372 C278 450 276 540 284 612 C320 586 370 572 414 572 C372 520 320 440 286 372 Z";
const LUL =
  "M596 116 C656 128 700 210 712 300 C690 400 644 500 600 584 C584 586 568 592 556 600 C548 570 552 540 568 520 C590 494 604 470 596 448 C586 420 548 410 540 380 C536 300 552 160 596 116 Z";
const LLL = "M712 300 C726 400 728 520 716 616 C680 588 636 578 600 584 C644 500 690 400 712 300 Z";
const lungTransformEmph = "matrix(1.04 0 0 1.1 -20 -14)";

const lungParts: PlatePart[] = [
  {
    id: "parietal_pleura",
    name: "Parietal pleura",
    z: 5,
    d: [
      "M404 104 C334 118 288 214 276 330 C266 440 266 546 276 628 C330 600 420 590 478 606 L478 118 C462 108 432 100 404 104 Z",
      "M596 104 C666 118 712 214 724 330 C736 440 736 546 724 632 C670 604 600 600 548 614 L522 118 C538 108 568 100 596 104 Z",
    ],
    fill: "#fbf3f2",
    stroke: "#c79a96",
    strokeWidth: 2,
    anchor: [270, 480],
    side: "left",
  },
  { id: "right_upper_lobe", name: "Right upper lobe", z: 10, d: RUL, fill: LUNG_FILL, stroke: LUNG_STROKE, strokeWidth: 3, anchor: [370, 220] },
  { id: "right_middle_lobe", name: "Right middle lobe", z: 10, d: RML, fill: LUNG_FILL, stroke: LUNG_STROKE, strokeWidth: 3, anchor: [420, 430] },
  { id: "right_lower_lobe", name: "Right lower lobe", z: 10, d: RLL, fill: LUNG_FILL, stroke: LUNG_STROKE, strokeWidth: 3, anchor: [318, 540] },
  { id: "left_upper_lobe", name: "Left upper lobe", z: 10, d: LUL, fill: LUNG_FILL, stroke: LUNG_STROKE, strokeWidth: 3, anchor: [612, 250], side: "right" },
  { id: "left_lower_lobe", name: "Left lower lobe", z: 10, d: LLL, fill: LUNG_FILL, stroke: LUNG_STROKE, strokeWidth: 3, anchor: [682, 520], side: "right" },
  { id: "lingula", name: "Lingula", z: 11, d: "M556 600 C548 570 552 540 568 520 C590 494 604 470 596 448 C620 480 624 540 600 584 C584 586 568 592 556 600 Z", fill: "none", anchor: [576, 548], side: "right" },
  { id: "horizontal_fissure", name: "Horizontal fissure", z: 12, d: "M288 330 C340 336 410 334 466 344", stroke: "#7d3532", strokeWidth: 2.5, anchor: [330, 334], side: "left" },
  { id: "oblique_fissure", name: "Oblique fissure", z: 12, d: ["M286 372 C320 440 372 520 414 572", "M712 300 C690 400 644 500 600 584"], stroke: "#7d3532", strokeWidth: 2.5, anchor: [668, 440], side: "right" },
  {
    id: "trachea",
    name: "Trachea",
    z: 20,
    tube: { d: "M500 90 L500 262", wall: "#8796a6", lumen: "#e3e9ef", width: 40, rings: "#b9c5d1" },
    anchor: [500, 140],
    side: "left",
  },
  {
    id: "right_main_bronchus",
    name: "Right main bronchus",
    z: 21,
    tube: { d: "M500 262 C484 284 466 306 452 334", wall: "#8796a6", lumen: "#e3e9ef", width: 30, rings: "#b9c5d1" },
    anchor: [470, 302],
    side: "left",
  },
  {
    id: "left_main_bronchus",
    name: "Left main bronchus",
    z: 21,
    tube: { d: "M500 262 C526 280 556 296 582 318", wall: "#8796a6", lumen: "#e3e9ef", width: 26, rings: "#b9c5d1" },
    anchor: [552, 294],
    side: "right",
  },
  { id: "carina", name: "Carina", z: 22, d: "M496 262 L504 262", stroke: "none", anchor: [500, 268], side: "right" },
  {
    id: "diaphragm",
    name: "Diaphragm",
    z: 25,
    d: ["M272 642 C320 586 420 572 484 608", "M516 616 C580 588 670 592 728 646"],
    stroke: "#a5544c",
    strokeWidth: 9,
    extra: '<path d="M484 608 Q500 618 516 616" fill="none" stroke="#d6b07a" stroke-width="7"/>',
    anchor: [664, 600],
    side: "right",
  },
];

const LUNG_STATES: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal lungs: three right lobes and two left lobes, sharp costophrenic angles and domed hemidiaphragms (right slightly higher).",
    steps: [
      { text: "Air passes down the trachea to the carina, then into the wider, more vertical right main bronchus or the left main bronchus.", parts: ["trachea", "carina", "right_main_bronchus", "left_main_bronchus"] },
      { text: "The right lung has upper, middle and lower lobes (horizontal and oblique fissures); the left has upper (with lingula) and lower lobes.", parts: ["horizontal_fissure", "oblique_fissure", "lingula"] },
      { text: "Visceral and parietal pleura enclose a thin fluid-filled space with negative pressure that keeps the lungs expanded.", parts: ["parietal_pleura"] },
      { text: "Contraction of the domed diaphragm enlarges the chest and draws air in.", parts: ["diaphragm"] },
    ],
    tags: ["normal lungs", "lung anatomy", "lobes of the lung", "bronchial tree", "pleura", "normal chest"],
    matchPhrases: ["lung anatomy", "lobes of the lung", "bronchial anatomy", "right main bronchus aspiration", "lung lobes"],
  },
  {
    id: "lobar_pneumonia",
    name: "Lobar pneumonia",
    kind: "disease",
    summary: "Lobar pneumonia: the right lower lobe is consolidated (alveoli filled with exudate) with air bronchograms; the other lobes are aerated.",
    steps: [
      { text: "Inhaled organisms (most often Streptococcus pneumoniae) reach the alveoli; the right lower lobe is favored by aspiration.", parts: ["right_lower_lobe", "right_main_bronchus"] },
      { text: "Neutrophils, fibrin and fluid fill the alveoli of a whole lobe: congestion, red then gray hepatization, then resolution.", parts: ["consolidation"] },
      { text: "Air-filled bronchi stand out against the airless lobe (air bronchograms).", parts: ["air_bronchograms"] },
      { text: "Exam: dullness to percussion, bronchial breath sounds, egophony and increased tactile fremitus over the lobe.", parts: ["consolidation"] },
    ],
    parts: { right_lower_lobe: { fill: "url(#pl-consolidation)", stroke: "#8e3b33", unlabeled: true } },
    findings: [
      { id: "consolidation", name: "Consolidated right lower lobe", z: 13, svg: "", anchor: [312, 560], side: "left" },
      {
        id: "air_bronchograms",
        name: "Air bronchograms",
        z: 14,
        svg: '<path d="M332 432 C330 470 334 510 344 552 M334 470 L314 506 M338 500 L364 536 M344 552 L330 580" fill="none" stroke="#fbe8e4" stroke-width="5" stroke-linecap="round"/><path d="M332 432 C330 470 334 510 344 552 M334 470 L314 506 M338 500 L364 536 M344 552 L330 580" fill="none" stroke="#5c2722" stroke-width="1.2" stroke-linecap="round"/>',
        anchor: [334, 480],
        side: "left",
      },
    ],
    tags: ["lobar pneumonia", "consolidation", "streptococcus pneumoniae", "air bronchogram", "community-acquired pneumonia"],
    matchPhrases: ["lobar pneumonia", "streptococcus pneumoniae pneumonia", "pneumococcal pneumonia", "lobar consolidation", "red hepatization", "gray hepatization", "air bronchogram"],
  },
  {
    id: "emphysema",
    name: "Emphysema",
    kind: "disease",
    summary: "Centriacinar emphysema: hyperinflated lungs with destroyed alveolar walls, apical bullae and flattened hemidiaphragms.",
    steps: [
      { text: "Smoking recruits neutrophils and macrophages that release elastase; protease activity outstrips α1-antitrypsin.", parts: ["right_upper_lobe", "left_upper_lobe"] },
      { text: "Alveolar walls are destroyed, merging airspaces into bullae (upper lobes in smokers; lower lobes in α1-antitrypsin deficiency).", parts: ["bullae"] },
      { text: "Lost elastic recoil lets small airways collapse on expiration: air trapping and hyperinflation, increased compliance.", parts: ["right_middle_lobe", "left_lower_lobe"] },
      { text: "The diaphragm is pushed down and flattened; FEV1/FVC falls, total lung capacity rises and DLCO falls.", parts: ["diaphragm"] },
    ],
    parts: {
      right_upper_lobe: { fill: "url(#pl-emphysema)", transform: lungTransformEmph },
      right_middle_lobe: { fill: "url(#pl-emphysema)", transform: lungTransformEmph },
      right_lower_lobe: { fill: "url(#pl-emphysema)", transform: lungTransformEmph },
      left_upper_lobe: { fill: "url(#pl-emphysema)", transform: lungTransformEmph },
      left_lower_lobe: { fill: "url(#pl-emphysema)", transform: lungTransformEmph },
      horizontal_fissure: { transform: lungTransformEmph },
      oblique_fissure: { transform: lungTransformEmph },
      lingula: { transform: lungTransformEmph },
      parietal_pleura: { transform: lungTransformEmph },
      diaphragm: { d: ["M268 664 C330 648 430 646 486 656", "M514 658 C576 648 664 650 732 666"], extra: '<path d="M486 656 Q500 662 514 658" fill="none" stroke="#d6b07a" stroke-width="7"/>', anchor: [664, 652] },
    },
    findings: [
      {
        id: "bullae",
        name: "Apical bullae (centriacinar)",
        z: 15,
        svg: '<circle cx="392" cy="168" r="22" fill="#fff" stroke="#b55d58" stroke-width="2"/><circle cx="360" cy="200" r="14" fill="#fff" stroke="#b55d58" stroke-width="2"/><circle cx="604" cy="164" r="20" fill="#fff" stroke="#b55d58" stroke-width="2"/><circle cx="636" cy="196" r="12" fill="#fff" stroke="#b55d58" stroke-width="2"/>',
        anchor: [392, 168],
        side: "left",
      },
      { id: "flat_diaphragm", name: "Flattened hemidiaphragm", z: 26, svg: "", anchor: [360, 650], side: "left" },
    ],
    tags: ["emphysema", "copd", "centriacinar emphysema", "panacinar emphysema", "alpha-1 antitrypsin deficiency", "hyperinflation", "bullae"],
    matchPhrases: ["emphysema", "centriacinar emphysema", "panacinar emphysema", "alpha-1 antitrypsin", "chronic obstructive pulmonary disease", "copd", "hyperinflation"],
  },
  {
    id: "tension_pneumothorax",
    name: "Tension pneumothorax",
    kind: "disease",
    summary: "Right tension pneumothorax: air under pressure fills the right pleural space, the lung collapses and the trachea shifts to the left.",
    steps: [
      { text: "A tear in the pleura (trauma, ventilation, ruptured bleb) acts as a one-way valve.", parts: ["pleural_air"] },
      { text: "Air enters the pleural space with each breath but cannot leave; pressure rises and the right lung collapses toward the hilum.", parts: ["pleural_air", "visceral_pleural_line", "right_upper_lobe", "right_lower_lobe"] },
      { text: "The mediastinum and trachea are pushed to the opposite side, kinking the venae cavae and reducing venous return.", parts: ["tracheal_shift", "trachea"] },
      { text: "Hypotension, absent breath sounds and hyperresonance on the right; treat at once with needle decompression, then a chest tube.", parts: ["pleural_air"] },
    ],
    parts: {
      right_upper_lobe: { transform: "matrix(.42 0 0 .42 285 210)" },
      right_middle_lobe: { transform: "matrix(.42 0 0 .42 285 210)" },
      right_lower_lobe: { transform: "matrix(.42 0 0 .42 285 210)" },
      horizontal_fissure: { transform: "matrix(.42 0 0 .42 285 210)", unlabeled: true },
      oblique_fissure: { d: "M712 300 C690 400 644 500 600 584" },
      trachea: { transform: "translate(26 0)" },
      right_main_bronchus: { transform: "translate(26 0)" },
      left_main_bronchus: { transform: "translate(26 0)" },
      carina: { transform: "translate(26 0)" },
      diaphragm: { d: ["M272 652 C320 628 420 620 484 632", "M516 616 C580 588 670 592 728 646"], extra: '<path d="M484 632 Q500 628 516 616" fill="none" stroke="#d6b07a" stroke-width="7"/>' },
    },
    findings: [
      {
        id: "pleural_air",
        name: "Air in right pleural space",
        z: 8,
        svg: '<path d="M404 104 C334 118 288 214 276 330 C266 440 266 546 276 644 C330 624 420 616 478 628 L478 118 C462 108 432 100 404 104 Z" fill="#eef5fb" stroke="#9db8d3" stroke-width="2"/>',
        anchor: [320, 300],
        side: "left",
      },
      {
        id: "visceral_pleural_line",
        name: "Collapsed lung (visceral pleural edge)",
        z: 13,
        svg: '<path d="M456 256 C424 268 404 320 404 380 C404 424 414 462 446 470" fill="none" stroke="#5f7d99" stroke-width="2.5" stroke-dasharray="6 5"/>',
        anchor: [408, 390],
        side: "left",
      },
      {
        id: "tracheal_shift",
        name: "Trachea pushed to the left",
        z: 30,
        svg: '<path d="M548 120 L590 120" stroke="#b42318" stroke-width="4" stroke-linecap="round"/><path d="M588 110 L604 120 L588 130 Z" fill="#b42318"/>',
        anchor: [590, 120],
        side: "right",
      },
    ],
    tags: ["tension pneumothorax", "pneumothorax", "tracheal deviation", "mediastinal shift", "needle decompression", "collapsed lung"],
    matchPhrases: ["tension pneumothorax", "pneumothorax", "tracheal deviation", "needle decompression", "spontaneous pneumothorax", "ruptured apical bleb"],
  },
  {
    id: "pleural_effusion",
    name: "Pleural effusion",
    kind: "disease",
    summary: "Left pleural effusion: fluid collects at the base with a meniscus rising laterally, blunting the costophrenic angle and compressing the lower lobe.",
    steps: [
      { text: "Transudate from high hydrostatic or low oncotic pressure (heart failure, nephrotic syndrome, cirrhosis) or exudate from inflammation, infection or cancer.", parts: ["fluid"] },
      { text: "Fluid gathers in the most dependent part of the pleural space, first blunting the costophrenic angle.", parts: ["fluid", "blunted_angle"] },
      { text: "The meniscus rises along the lateral chest wall; the underlying lower lobe is compressed (passive atelectasis).", parts: ["fluid", "left_lower_lobe"] },
      { text: "Exam: dullness, reduced breath sounds and reduced fremitus; Light criteria on thoracentesis separate transudate from exudate.", parts: ["fluid"] },
    ],
    parts: { left_lower_lobe: { fill: "#e9a8a0" } },
    findings: [
      {
        id: "fluid",
        name: "Pleural fluid (meniscus sign)",
        z: 18,
        svg: '<path d="M550 614 L552 520 C600 502 664 474 724 428 C734 500 734 560 724 632 C670 604 600 600 550 614 Z" fill="url(#pl-fluid)" stroke="#5d8fbf" stroke-width="2.5"/>',
        anchor: [636, 520],
        side: "right",
      },
      { id: "blunted_angle", name: "Blunted costophrenic angle", z: 19, svg: "", anchor: [716, 610], side: "right" },
    ],
    tags: ["pleural effusion", "meniscus sign", "blunted costophrenic angle", "transudate", "exudate", "thoracentesis", "light criteria"],
    matchPhrases: ["pleural effusion", "meniscus sign", "blunted costophrenic angle", "light criteria", "thoracentesis", "transudative effusion", "exudative effusion"],
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Liver, gallbladder and bile ducts · anterior view
// ---------------------------------------------------------------------------------------------------------------

const RIGHT_LOBE =
  "M262 250 C280 190 360 160 460 162 C500 163 535 164 560 166 C552 230 552 300 560 360 C520 392 470 440 420 470 C370 498 300 500 270 460 C246 420 246 320 262 250 Z";
const LEFT_LOBE = "M560 166 C620 168 690 184 740 214 C760 226 756 246 732 256 C680 280 610 320 560 360 C552 300 552 230 560 166 Z";
const GALLBLADDER = "M400 470 C392 500 412 528 440 526 C468 524 486 496 486 466 C486 440 478 418 470 402 C460 396 440 400 430 410 C414 426 404 446 400 470 Z";
const GALLBLADDER_DISTENDED = "M392 472 C380 512 410 548 446 546 C482 544 504 506 502 468 C500 440 488 414 474 398 C460 390 436 394 422 408 C404 428 396 448 392 472 Z";
// The lobes are drawn at 90% about the plate centre; disease states compose their own scale with it.
const liverTransform = "matrix(.9 0 0 .9 50 33)";
const cirrhosisTransform = "matrix(.756 0 0 .756 122 80.5)";
const steatosisTransform = "matrix(.963 0 0 .963 18.5 12.2)";
const LEFT_LOBE_BLUNT = "M560 166 C620 168 690 184 740 214 C772 234 766 266 734 276 C680 294 610 330 560 366 C552 300 552 230 560 166 Z";

const liverParts: PlatePart[] = [
  { id: "ivc", name: "Inferior vena cava", z: 1, d: "M500 104 L540 104 L540 200 L500 200 Z", fill: VESSEL_BLUE, stroke: "#2e4f99", strokeWidth: 2, anchor: [520, 124], side: "right" },
  { id: "right_lobe", name: "Right lobe", z: 10, d: RIGHT_LOBE, fill: "url(#pl-liver)", stroke: "#6b2622", strokeWidth: 3.5, anchor: [340, 300], transform: liverTransform },
  { id: "left_lobe", name: "Left lobe", z: 10, d: LEFT_LOBE, fill: "url(#pl-liver)", stroke: "#6b2622", strokeWidth: 3.5, anchor: [660, 236], side: "right", transform: liverTransform },
  {
    id: "falciform_ligament",
    name: "Falciform ligament",
    z: 12,
    d: "M560 140 L560 166 C552 230 552 300 560 360",
    stroke: "#f3dcc2",
    strokeWidth: 5,
    extra: '<path d="M560 360 C562 378 566 392 572 404" fill="none" stroke="#e8c9a5" stroke-width="6" stroke-linecap="round"/>',
    anchor: [556, 280],
    side: "right",
    transform: liverTransform,
  },
  { id: "portal_vein", name: "Portal vein", z: 14, d: "M530 660 L568 660 L566 470 C566 430 560 400 552 378 L522 386 C530 410 532 440 532 472 Z", fill: "#6a5bb5", stroke: "#3e3380", strokeWidth: 2.5, anchor: [552, 600], side: "right" },
  {
    id: "hepatic_artery",
    name: "Proper hepatic artery",
    z: 15,
    tube: { d: "M640 660 C626 600 600 540 586 480 C578 440 560 410 540 392", wall: "#8f2621", lumen: VESSEL_RED, width: 14 },
    anchor: [606, 540],
    side: "right",
  },
  {
    id: "common_hepatic_duct",
    name: "Common hepatic duct",
    z: 16,
    tube: { d: "M520 372 C516 398 514 424 512 452", wall: "#4f7a33", lumen: "#9fcf7c", width: 16 },
    extra: '<path d="M520 372 L494 350 M520 372 L548 352" stroke="#4f7a33" stroke-width="10" stroke-linecap="round"/><path d="M520 372 L494 350 M520 372 L548 352" stroke="#9fcf7c" stroke-width="5" stroke-linecap="round"/>',
    anchor: [508, 398],
    side: "left",
  },
  {
    id: "cystic_duct",
    name: "Cystic duct",
    z: 16,
    tube: { d: "M470 404 C486 418 500 434 512 452", wall: "#4f7a33", lumen: "#9fcf7c", width: 12 },
    anchor: [488, 424],
    side: "left",
  },
  {
    id: "common_bile_duct",
    name: "Common bile duct",
    z: 17,
    tube: { d: "M512 452 C512 520 510 590 506 660", wall: "#4f7a33", lumen: "#9fcf7c", width: 18 },
    anchor: [510, 580],
    side: "left",
  },
  { id: "gallbladder", name: "Gallbladder", z: 18, d: GALLBLADDER, fill: "#78b35e", stroke: "#3f6f2b", strokeWidth: 3, anchor: [424, 500], side: "left" },
];

const LIVER_STATES: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal liver: smooth red-brown surface with a sharp inferior edge; the gallbladder and bile ducts drain into the duodenum.",
    steps: [
      { text: "Portal vein (about 75% of flow) and hepatic artery (about 25%) enter at the porta hepatis.", parts: ["portal_vein", "hepatic_artery"] },
      { text: "Blood filters through sinusoids to the central veins, hepatic veins and the inferior vena cava.", parts: ["right_lobe", "left_lobe", "ivc"] },
      { text: "Hepatocytes secrete bile into ducts that join to form the common hepatic duct.", parts: ["common_hepatic_duct"] },
      { text: "Bile is stored in the gallbladder via the cystic duct and released down the common bile duct when CCK rises after a meal.", parts: ["cystic_duct", "gallbladder", "common_bile_duct"] },
    ],
    tags: ["normal liver", "liver anatomy", "gallbladder", "biliary tree", "porta hepatis", "hepatic lobes"],
    matchPhrases: ["liver anatomy", "biliary anatomy", "biliary tree", "porta hepatis", "hepatic lobes"],
  },
  {
    id: "cirrhosis",
    name: "Cirrhosis",
    kind: "disease",
    summary: "Cirrhosis: a shrunken liver replaced by regenerative nodules and fibrous bands, with portal hypertension and ascites.",
    steps: [
      { text: "Chronic injury (alcohol, hepatitis B or C, MASLD, hemochromatosis, Wilson disease) kills hepatocytes repeatedly.", parts: ["right_lobe", "left_lobe"] },
      { text: "Hepatic stellate cells activate and lay down collagen: bridging fibrosis isolates regenerative nodules.", parts: ["nodules"] },
      { text: "Intrahepatic resistance rises: portal hypertension with varices, splenomegaly and caput medusae.", parts: ["portal_vein", "dilated_portal"] },
      { text: "Ascites from portal hypertension and low albumin; synthetic failure (INR rises), jaundice and hepatic encephalopathy.", parts: ["ascites"] },
    ],
    parts: {
      right_lobe: { fill: "url(#pl-nodules)", stroke: "#7c4a22", transform: cirrhosisTransform },
      left_lobe: { fill: "url(#pl-nodules)", stroke: "#7c4a22", transform: cirrhosisTransform },
      falciform_ligament: { transform: cirrhosisTransform },
      portal_vein: { d: "M522 660 L576 660 L574 470 C574 430 566 400 556 378 L516 386 C524 410 524 440 524 472 Z" },
    },
    findings: [
      { id: "nodules", name: "Regenerative nodules and fibrosis", z: 13, svg: "", anchor: [360, 300], side: "left" },
      { id: "dilated_portal", name: "Dilated portal vein (portal hypertension)", z: 20, svg: "", anchor: [570, 620], side: "right" },
      {
        id: "ascites",
        name: "Ascites",
        z: 3,
        svg: '<path d="M262 548 C320 530 400 536 460 548 C560 566 660 534 742 548 C754 600 724 646 672 656 L332 656 C282 646 252 600 262 548 Z" fill="url(#pl-fluid)" stroke="#5d8fbf" stroke-width="2"/>',
        anchor: [300, 600],
        side: "left",
      },
    ],
    tags: ["cirrhosis", "portal hypertension", "regenerative nodules", "fibrosis", "ascites", "alcoholic liver disease", "chronic hepatitis"],
    matchPhrases: ["cirrhosis", "portal hypertension", "regenerative nodules", "bridging fibrosis", "hepatic stellate cell", "ascites", "esophageal varices"],
  },
  {
    id: "steatosis",
    name: "Hepatic steatosis",
    kind: "disease",
    summary: "Hepatic steatosis (fatty liver): an enlarged, pale yellow, greasy liver with a rounded edge; reversible if the cause is removed.",
    steps: [
      { text: "Alcohol raises the NADH/NAD+ ratio, favoring glycerol-3-phosphate and fat synthesis while blocking fatty acid oxidation.", parts: ["right_lobe", "left_lobe"] },
      { text: "In MASLD, insulin resistance increases fatty acid delivery from adipose tissue.", parts: ["right_lobe"] },
      { text: "Triglyceride accumulates in hepatocytes as large droplets (macrovesicular steatosis): the liver enlarges and turns yellow.", parts: ["fatty_change", "round_edge"] },
      { text: "Usually asymptomatic with mild aminotransferase rise (AST:ALT > 2 in alcohol use); may progress to steatohepatitis and fibrosis.", parts: ["fatty_change"] },
    ],
    parts: {
      right_lobe: { fill: "url(#pl-fat)", stroke: "#a8802e", transform: steatosisTransform },
      left_lobe: { d: LEFT_LOBE_BLUNT, fill: "url(#pl-fat)", stroke: "#a8802e", transform: steatosisTransform },
      falciform_ligament: { transform: steatosisTransform },
    },
    findings: [
      { id: "fatty_change", name: "Enlarged, pale yellow liver", z: 13, svg: "", anchor: [320, 330], side: "left" },
      { id: "round_edge", name: "Rounded inferior edge", z: 13, svg: "", anchor: [718, 272], side: "right" },
    ],
    tags: ["hepatic steatosis", "fatty liver", "masld", "nafld", "alcoholic fatty liver", "macrovesicular steatosis"],
    matchPhrases: ["hepatic steatosis", "fatty liver", "fatty change", "macrovesicular steatosis", "nonalcoholic fatty liver", "masld", "nafld"],
  },
  {
    id: "cholecystitis",
    name: "Gallstones and acute cholecystitis",
    kind: "disease",
    summary: "Acute calculous cholecystitis: cholesterol gallstones, one impacted in the cystic duct, with a distended, thick-walled, inflamed gallbladder.",
    steps: [
      { text: "Bile supersaturated with cholesterol (estrogen, obesity, rapid weight loss) or with low bile salts, plus gallbladder stasis, forms stones.", parts: ["stones", "gallbladder"] },
      { text: "A stone impacts in the cystic duct: the gallbladder cannot empty and distends.", parts: ["impacted_stone", "cystic_duct"] },
      { text: "Chemical then bacterial inflammation thickens the wall: RUQ pain, fever, Murphy sign and leukocytosis.", parts: ["inflamed_wall", "gallbladder"] },
      { text: "The common bile duct stays clear, so bilirubin is usually normal (a stone in the duct itself causes obstructive jaundice).", parts: ["common_bile_duct"] },
    ],
    parts: { gallbladder: { d: GALLBLADDER_DISTENDED, fill: "#86b86a", stroke: "#b42318", strokeWidth: 7, anchor: [420, 512], unlabeled: true } },
    findings: [
      {
        id: "stones",
        name: "Cholesterol gallstones",
        z: 19,
        svg: '<path d="M428 500 l12 -6 l10 8 l-4 12 l-14 2 z M452 520 l10 -4 l8 8 l-6 10 l-12 -2 z M420 524 l9 -2 l6 8 l-7 8 l-10 -4 z M448 476 l9 -3 l7 7 l-5 9 l-10 -2 z" fill="#e2c773" stroke="#7f6420" stroke-width="2"/>',
        anchor: [440, 512],
        side: "left",
      },
      {
        id: "impacted_stone",
        name: "Stone impacted in cystic duct",
        z: 20,
        svg: '<path d="M478 406 l9 -4 l7 6 l-3 9 l-10 1 z" fill="#e2c773" stroke="#7f6420" stroke-width="2"/>',
        anchor: [484, 410],
        side: "left",
      },
      { id: "inflamed_wall", name: "Thick, inflamed gallbladder wall", z: 21, svg: "", anchor: [498, 488], side: "left" },
    ],
    tags: ["acute cholecystitis", "cholelithiasis", "gallstones", "cholesterol stones", "cystic duct obstruction", "murphy sign", "biliary colic"],
    matchPhrases: ["acute cholecystitis", "cholelithiasis", "gallstones", "cholesterol gallstones", "cystic duct obstruction", "murphy sign", "biliary colic"],
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Gastrointestinal tract · anterior view
// ---------------------------------------------------------------------------------------------------------------

const GUT_WALL = "#b5624f";
const GUT_LUMEN = "#f0b7a1";
const COLON_WALL = "#a3664a";
const COLON_LUMEN = "#e9c2a2";

const ILEUM_TERMINAL = "M454 566 C424 578 400 572 376 562";
const SMALL_BOWEL =
  "M586 334 C612 360 640 392 620 410 C596 432 540 404 500 414 C452 426 420 452 444 470 C470 490 560 456 606 474 C646 490 640 524 604 530 C560 538 500 506 462 520 C424 534 432 560 460 562 C500 566 540 540 580 548 C612 554 604 578 574 580 C540 582 488 572 454 566";
const ASC_COLON = "M332 556 C324 500 322 400 330 304";
const TRANS_COLON = "M330 304 C334 276 362 268 392 284 C444 330 520 372 580 356 C630 342 672 292 702 274";
const DESC_COLON = "M702 274 C732 262 740 292 732 340 C726 410 726 480 728 540";
const SIGMOID = "M728 540 C732 588 684 610 636 590 C596 574 566 584 540 600";
const RECTUM = "M540 600 C530 616 526 634 526 652";
const HAUSTRA = "#d7a684";

const gutParts: PlatePart[] = [
  {
    id: "esophagus",
    name: "Esophagus",
    z: 5,
    tube: { d: "M520 56 C520 96 524 126 546 160", wall: GUT_WALL, lumen: GUT_LUMEN, width: 26 },
    anchor: [522, 98],
    side: "left",
  },
  {
    id: "stomach",
    name: "Stomach",
    z: 6,
    d: "M546 156 C556 124 618 112 660 140 C706 172 716 234 690 276 C664 316 608 332 560 322 C536 316 518 306 510 294 L522 266 C542 280 580 288 614 276 C644 264 654 232 642 204 C630 178 596 172 574 184 C564 190 556 176 546 156 Z",
    fill: "#e7a28f",
    stroke: GUT_WALL,
    strokeWidth: 4,
    extra: '<path d="M594 212 C612 228 628 246 638 264 M604 196 C628 208 652 228 668 256 M664 172 C684 196 694 222 694 246" fill="none" stroke="#c98370" stroke-width="2"/>',
    anchor: [672, 206],
    side: "right",
  },
  {
    id: "pylorus",
    name: "Pylorus",
    z: 8,
    d: "M508 270 L524 268 L526 296 L510 298 Z",
    fill: "none",
    extra: '<path d="M516 268 L518 298" stroke="#8f3b2b" stroke-width="6" stroke-linecap="round"/>',
    anchor: [514, 284],
    side: "left",
  },
  {
    id: "duodenum",
    name: "Duodenum",
    z: 7,
    tube: { d: "M516 282 C488 280 456 278 442 296 C428 316 428 350 444 368 C462 388 528 386 562 376 C580 370 586 354 586 334", wall: GUT_WALL, lumen: GUT_LUMEN, width: 26 },
    anchor: [432, 330],
    side: "left",
  },
  {
    id: "small_intestine",
    name: "Jejunum and ileum",
    z: 6,
    tube: { d: SMALL_BOWEL, wall: GUT_WALL, lumen: GUT_LUMEN, width: 22 },
    anchor: [634, 498],
    side: "right",
  },
  {
    id: "terminal_ileum",
    name: "Terminal ileum",
    z: 9,
    tube: { d: ILEUM_TERMINAL, wall: GUT_WALL, lumen: GUT_LUMEN, width: 22 },
    anchor: [414, 573],
    side: "left",
  },
  {
    id: "cecum",
    name: "Cecum",
    z: 10,
    d: "M306 568 C302 600 318 622 342 622 C366 622 376 602 374 574 C372 552 358 542 338 542 C320 542 308 552 306 568 Z",
    fill: COLON_LUMEN,
    stroke: COLON_WALL,
    strokeWidth: 5,
    anchor: [316, 596],
    side: "left",
  },
  {
    id: "appendix",
    name: "Appendix",
    z: 9,
    tube: { d: "M338 618 C338 632 344 644 360 650", wall: COLON_WALL, lumen: "#e6b294", width: 12 },
    anchor: [356, 648],
    side: "left",
  },
  { id: "ascending_colon", name: "Ascending colon", z: 11, tube: { d: ASC_COLON, wall: COLON_WALL, lumen: COLON_LUMEN, width: 40, rings: HAUSTRA }, anchor: [318, 440], side: "left" },
  { id: "transverse_colon", name: "Transverse colon", z: 12, tube: { d: TRANS_COLON, wall: COLON_WALL, lumen: COLON_LUMEN, width: 38, rings: HAUSTRA }, anchor: [470, 336], side: "left" },
  { id: "descending_colon", name: "Descending colon", z: 11, tube: { d: DESC_COLON, wall: COLON_WALL, lumen: COLON_LUMEN, width: 36, rings: HAUSTRA }, anchor: [736, 420], side: "right" },
  { id: "sigmoid_colon", name: "Sigmoid colon", z: 11, tube: { d: SIGMOID, wall: COLON_WALL, lumen: COLON_LUMEN, width: 34, rings: HAUSTRA }, anchor: [664, 600], side: "right" },
  { id: "rectum", name: "Rectum", z: 11, tube: { d: RECTUM, wall: COLON_WALL, lumen: COLON_LUMEN, width: 34 }, anchor: [532, 640], side: "right" },
];

const inflamed = (d: string, width: number) =>
  `<path d="${d}" fill="none" stroke="#8a1f1c" stroke-width="${width + 6}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="url(#pl-cobble)" stroke-width="${width}" stroke-linecap="round"/>`;
const colitis = (d: string, width: number) =>
  `<path d="${d}" fill="none" stroke="#9b2420" stroke-width="${width + 4}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#d9584b" stroke-width="${width - 4}" stroke-linecap="round"/>`;

const GUT_STATES: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal gastrointestinal tract from esophagus to rectum, with the appendix arising from the cecum in the right lower quadrant.",
    steps: [
      { text: "The esophagus delivers food to the stomach, which stores, mixes and starts protein digestion with acid and pepsin.", parts: ["esophagus", "stomach"] },
      { text: "The pylorus meters chyme into the duodenum, where bile and pancreatic enzymes enter.", parts: ["pylorus", "duodenum"] },
      { text: "The jejunum absorbs most nutrients; the terminal ileum absorbs vitamin B12 and bile acids.", parts: ["small_intestine", "terminal_ileum"] },
      { text: "The colon absorbs water and electrolytes; the rectum stores stool until defecation.", parts: ["ascending_colon", "transverse_colon", "descending_colon", "sigmoid_colon", "rectum"] },
    ],
    tags: ["normal gastrointestinal tract", "gi anatomy", "digestive tract", "colon anatomy", "small intestine", "stomach"],
    matchPhrases: ["gastrointestinal anatomy", "digestive tract", "colon anatomy", "bowel anatomy"],
  },
  {
    id: "crohn",
    name: "Crohn disease",
    kind: "disease",
    summary: "Crohn disease: transmural inflammation with skip lesions, most often the terminal ileum; cobblestone mucosa, strictures and fistulas; rectum spared.",
    steps: [
      { text: "Genetic susceptibility (NOD2) and an abnormal Th1/Th17 response to gut bacteria; smoking worsens it.", parts: ["terminal_ileitis"] },
      { text: "Inflammation is transmural and patchy: any part from mouth to anus, most often the terminal ileum, with normal bowel between (skip lesions).", parts: ["terminal_ileitis", "skip_lesion"] },
      { text: "Linear ulcers between swollen mucosa give a cobblestone pattern; noncaseating granulomas on biopsy.", parts: ["terminal_ileitis"] },
      { text: "Complications: strictures (string sign), fistulas, perianal disease, B12 and bile acid malabsorption with gallstones and oxalate kidney stones.", parts: ["terminal_ileum", "rectal_sparing"] },
    ],
    findings: [
      { id: "terminal_ileitis", name: "Terminal ileitis (cobblestoning)", z: 13, svg: inflamed(ILEUM_TERMINAL, 26), anchor: [430, 574], side: "left" },
      { id: "skip_lesion", name: "Skip lesion in colon", z: 13, svg: inflamed("M580 356 C604 349 628 338 650 320", 38), anchor: [622, 342], side: "right" },
      { id: "rectal_sparing", name: "Rectum spared", z: 13, svg: "", anchor: [530, 630], side: "right" },
    ],
    parts: { rectum: { unlabeled: true } },
    tags: ["crohn disease", "terminal ileitis", "skip lesions", "transmural inflammation", "cobblestone mucosa", "noncaseating granulomas", "inflammatory bowel disease"],
    matchPhrases: ["crohn disease", "crohn's disease", "terminal ileitis", "skip lesions", "cobblestone mucosa", "string sign", "transmural inflammation"],
  },
  {
    id: "ulcerative_colitis",
    name: "Ulcerative colitis",
    kind: "disease",
    summary: "Ulcerative colitis: continuous mucosal inflammation starting in the rectum and extending proximally, with loss of haustra and pseudopolyps.",
    steps: [
      { text: "Abnormal immune response limited to the colonic mucosa and submucosa; associated with p-ANCA and primary sclerosing cholangitis.", parts: ["colitis"] },
      { text: "Inflammation always involves the rectum and spreads proximally without gaps.", parts: ["colitis", "rectum", "sigmoid_colon", "descending_colon"] },
      { text: "Crypt abscesses and ulcers bleed: bloody diarrhea with tenesmus; regenerating mucosa forms pseudopolyps; chronic disease loses haustra (lead-pipe colon).", parts: ["pseudopolyps", "colitis"] },
      { text: "The terminal ileum is spared (except backwash ileitis). Risks: toxic megacolon and colorectal cancer; smoking is protective.", parts: ["terminal_ileum"] },
    ],
    findings: [
      { id: "colitis", name: "Continuous colitis from the rectum", z: 13, svg: colitis(RECTUM, 34) + colitis(SIGMOID, 34) + colitis(DESC_COLON, 36), anchor: [730, 520], side: "right" },
      {
        id: "pseudopolyps",
        name: "Pseudopolyps, loss of haustra",
        z: 14,
        svg: '<circle cx="730" cy="376" r="5" fill="#f2c2b0"/><circle cx="727" cy="436" r="4" fill="#f2c2b0"/><circle cx="729" cy="496" r="5" fill="#f2c2b0"/><circle cx="692" cy="596" r="4" fill="#f2c2b0"/><circle cx="590" cy="584" r="4.5" fill="#f2c2b0"/>',
        anchor: [730, 376],
        side: "right",
      },
    ],
    tags: ["ulcerative colitis", "continuous colitis", "pseudopolyps", "lead pipe colon", "crypt abscesses", "inflammatory bowel disease", "toxic megacolon"],
    matchPhrases: ["ulcerative colitis", "crypt abscesses", "lead pipe colon", "pseudopolyps", "toxic megacolon", "primary sclerosing cholangitis"],
  },
  {
    id: "appendicitis",
    name: "Acute appendicitis",
    kind: "disease",
    summary: "Acute appendicitis: a fecalith obstructs the lumen; the appendix distends and becomes inflamed, with risk of perforation.",
    steps: [
      { text: "The lumen is obstructed: fecalith in adults, lymphoid hyperplasia in children.", parts: ["fecalith"] },
      { text: "Mucus and bacteria build up; pressure rises, venous outflow fails and the wall becomes ischemic and inflamed.", parts: ["appendix", "inflamed_appendix"] },
      { text: "Visceral pain starts periumbilically, then localizes to McBurney point when the parietal peritoneum is irritated.", parts: ["mcburney"] },
      { text: "Without surgery the wall may perforate, causing peritonitis or a periappendiceal abscess.", parts: ["inflamed_appendix"] },
    ],
    parts: { appendix: { tube: { wall: "#8a1f1c", lumen: "#d9584b", width: 22 }, unlabeled: true } },
    findings: [
      { id: "fecalith", name: "Fecalith obstructing the lumen", z: 15, svg: '<ellipse cx="338" cy="626" rx="7" ry="5" fill="#6b4a2a" stroke="#3a2614" stroke-width="1.5"/>', anchor: [338, 626], side: "left" },
      { id: "inflamed_appendix", name: "Distended, inflamed appendix", z: 4, svg: '<path d="M338 618 C338 632 344 644 360 650" fill="none" stroke="#f59e8b" stroke-opacity=".45" stroke-width="30" stroke-linecap="round"/>', anchor: [362, 650], side: "left" },
      { id: "mcburney", name: "McBurney point (RLQ tenderness)", z: 16, svg: '<circle cx="396" cy="612" r="9" fill="none" stroke="#b42318" stroke-width="3"/><path d="M387 612 H405 M396 603 V621" stroke="#b42318" stroke-width="2"/>', anchor: [396, 612], side: "left" },
    ],
    tags: ["acute appendicitis", "fecalith", "mcburney point", "periumbilical pain", "right lower quadrant pain", "appendix"],
    matchPhrases: ["appendicitis", "acute appendicitis", "fecalith", "mcburney point", "psoas sign", "rovsing sign"],
  },
  {
    id: "duodenal_ulcer",
    name: "Duodenal ulcer",
    kind: "disease",
    summary: "Peptic ulcer disease: an ulcer in the duodenal bulb, usually from H. pylori gastritis or NSAIDs; a posterior ulcer can erode the gastroduodenal artery.",
    steps: [
      { text: "H. pylori colonizes the gastric antrum and raises gastrin and acid output (or NSAIDs block protective prostaglandins).", parts: ["antral_gastritis", "stomach"] },
      { text: "Excess acid reaching the duodenal bulb overwhelms mucosal defenses (bicarbonate, mucus).", parts: ["pylorus", "duodenum"] },
      { text: "An ulcer crater forms in the first part of the duodenum; pain eases with meals, then returns hours later.", parts: ["ulcer"] },
      { text: "Complications: bleeding (posterior ulcer into the gastroduodenal artery), perforation (anterior ulcer, free air) and gastric outlet obstruction.", parts: ["ulcer"] },
    ],
    findings: [
      {
        id: "ulcer",
        name: "Duodenal bulb ulcer",
        z: 14,
        svg: '<ellipse cx="482" cy="281" rx="10" ry="7" fill="#f4e1a8" stroke="#8a1f1c" stroke-width="4"/>',
        anchor: [482, 281],
        side: "left",
      },
      {
        id: "antral_gastritis",
        name: "H. pylori antral gastritis",
        z: 14,
        svg: '<path d="M540 302 C562 312 594 314 620 302" fill="none" stroke="#c0392b" stroke-width="7" stroke-dasharray="2 8" stroke-linecap="round"/>',
        anchor: [590, 311],
        side: "right",
      },
    ],
    tags: ["duodenal ulcer", "peptic ulcer disease", "helicobacter pylori", "nsaid ulcer", "gastroduodenal artery", "upper gi bleed"],
    matchPhrases: ["duodenal ulcer", "peptic ulcer disease", "peptic ulcer", "helicobacter pylori", "h. pylori", "gastroduodenal artery bleed", "nsaid-induced ulcer"],
  },
];

export const ORGAN_PLATES: OrganPlate[] = [
  { id: "heart", organ: "Heart", title: "Heart · four-chamber section", system: "Cardiovascular", parts: heartParts, states: HEART_STATES, tags: ["heart", "cardiac"] },
  { id: "lungs", organ: "Lungs", title: "Lungs and airways · anterior view", system: "Respiratory", parts: lungParts, states: LUNG_STATES, tags: ["lung", "lungs", "respiratory"] },
  { id: "liver", organ: "Liver", title: "Liver, gallbladder and bile ducts", system: "Gastrointestinal", parts: liverParts, states: LIVER_STATES, tags: ["liver", "hepatic", "biliary"] },
  { id: "gi", organ: "GI tract", title: "Gastrointestinal tract · anterior view", system: "Gastrointestinal", parts: gutParts, states: GUT_STATES, tags: ["gastrointestinal", "bowel", "gut"] },
];

// ---------------------------------------------------------------------------------------------------------------
// Matching and Reservoir integration
// ---------------------------------------------------------------------------------------------------------------

export const PLATE_ID_PREFIX = "atlas_plate_";

export function plateMediaId(plateId: string, stateId: string): string {
  return `${PLATE_ID_PREFIX}${plateId}_${stateId}`;
}

export function parsePlateMediaId(id: string): { plateId: string; stateId: string } | null {
  if (!id.startsWith(PLATE_ID_PREFIX)) return null;
  const rest = id.slice(PLATE_ID_PREFIX.length);
  for (const plate of ORGAN_PLATES) {
    if (!rest.startsWith(plate.id + "_")) continue;
    const stateId = rest.slice(plate.id.length + 1);
    if (plate.states.some((s) => s.id === stateId)) return { plateId: plate.id, stateId };
  }
  return null;
}

export function plateStateTitle(plate: OrganPlate, state: PlateState): string {
  return state.kind === "normal" ? `Normal ${plate.organ.toLowerCase()} · ${plate.title.split(" · ")[1] ?? "teaching plate"}` : `${state.name} · ${plate.organ.toLowerCase()} plate`;
}

const mediaCache = new Map<string, MediaItem>();

/** A plate state as a built-in Reservoir item (normal states are recognised as normal references). */
export function plateMediaItem(plateId: string, stateId: string, toDataUrl: (svg: string) => string): MediaItem | undefined {
  const id = plateMediaId(plateId, stateId);
  const hit = mediaCache.get(id);
  if (hit) return hit;
  const plate = getOrganPlate(plateId);
  const state = plate && getPlateState(plate, stateId);
  if (!plate || !state) return undefined;
  const item: MediaItem = {
    id,
    title: plateStateTitle(plate, state),
    caption: state.summary,
    description: `${plate.title}. ${state.summary} Labelled parts: ${resolveParts(plate, state)
      .filter((p) => !p.unlabeled)
      .map((p) => p.name)
      .join(", ")}.`,
    kind: "diagram",
    system: plate.system,
    tags: [...new Set([...plate.tags, ...state.tags, state.kind === "normal" ? "normal" : "pathology", "organ plate"])],
    origin: "generated_graph",
    sourceRef: "MQB Built-in Organ Plates",
    attribution: "MQB built-in organ plate (original schematic, $0 API)",
    dataUrl: toDataUrl(renderOrganPlate(plateId, stateId)),
    width: W,
    height: H,
    usage: "teaching",
    createdAt: 0,
  };
  mediaCache.set(id, item);
  return item;
}

export function allPlateStates(): { plate: OrganPlate; state: PlateState }[] {
  return ORGAN_PLATES.flatMap((plate) => plate.states.map((state) => ({ plate, state })));
}

/**
 * Best plate state for a question or figure: the disease whose match phrases appear in the text (diagnosis and
 * concept weigh most). Normal states match only anatomy phrases. Returns null without a clear match.
 */
export function matchPlateState(input: { title?: string; testedConcept?: string; hiddenDiagnosis?: string; fact?: string; stem?: string }): { plate: OrganPlate; state: PlateState; score: number } | null {
  const primary = [input.hiddenDiagnosis, input.testedConcept, input.title].filter(Boolean).join(" ").toLowerCase();
  const secondary = [input.fact, (input.stem ?? "").slice(0, 600)].filter(Boolean).join(" ").toLowerCase();
  if (!primary && !secondary) return null;
  let best: { plate: OrganPlate; state: PlateState; score: number } | null = null;
  for (const { plate, state } of allPlateStates()) {
    let score = 0;
    for (const phrase of state.matchPhrases) {
      const re = new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      if (re.test(primary)) score += 10;
      else if (re.test(secondary)) score += 4;
    }
    if (state.kind === "normal") score *= 0.5;
    if (score >= 8 && (!best || score > best.score)) best = { plate, state, score };
  }
  return best;
}

/** "Draw the heart", "normal lung anatomy", "dilated cardiomyopathy heart": a plate request answered without AI. */
export function plateRequest(prompt: string): { plateId: string; stateId: string } | null {
  const s = prompt.toLowerCase().replace(/[-·:–—_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s || s.length > 120) return null;
  if (/\b(pathway|cascade|flowchart|graph|curve|loop|equation|ecg|ekg|histology|stain|micrograph|x ray|radiograph|ct|mri|compare|versus|vs)\b/.test(s)) return null;
  const organs: [string, RegExp][] = [
    ["heart", /\b(heart|cardiac)\b/],
    ["lungs", /\b(lungs?|pulmonary lobes?|bronchial tree|airways)\b/],
    ["liver", /\b(liver|hepatic|gallbladder|biliary)\b/],
    ["gi", /\b(gi tract|gastrointestinal tract|digestive (tract|system)|bowel|intestines?|colon)\b/],
  ];
  const disease = matchPlateState({ title: s });
  if (disease && disease.state.kind === "disease" && disease.score >= 10) return { plateId: disease.plate.id, stateId: disease.state.id };
  const organ = organs.find(([, re]) => re.test(s));
  if (!organ) return null;
  // Plain anatomy requests only: "draw the heart", "normal liver anatomy", "labelled lungs".
  const rest = s
    .replace(new RegExp(organ[1].source, "g"), " ")
    .replace(/\b(please|draw|show|me|the|a|an|of|human|gross|labelled|labeled|normal|anatomy|anatomical|diagram|illustration|plate|structure|section|view|four chamber|anterior|frontal|coronal|and|with|its|parts|lobes?|chambers?|ducts?|bile|airways|trachea|bronchi|tract|teaching|picture|image|figure|sketch|schematic)\b/g, " ")
    .trim();
  return rest ? null : { plateId: organ[0], stateId: "normal" };
}
