// Structured "scene" for AI-drawn medical diagrams (biochemistry pathways, cell & membrane biology,
// physiology flowcharts, immunology/microbiology cartoons).
//
// The AI only describes WHAT is in the diagram and WHERE (boxes on a grid, exact text, arrow types).
// This module draws it deterministically, so the classic LLM-SVG failures can't happen:
//  - text is measured, wrapped and sized to fit its shape (shapes grow instead of letting text spill out)
//  - arrows and inhibition T-bars are anchored on shape borders, can point at another arrow (a drug blocking
//    a reaction step), and parallel arrows between the same two boxes are separated
//  - boxes that collide are pushed apart; nested items (a nucleus inside a cell) are left alone
//  - biology icons (cell, nucleus, mitochondrion, membrane bilayer, receptor, GPCR, channel, transporter, pump,
//    DNA, RNA, antibody, bacterium, virus, RBC, Golgi, ER) come from a fixed library
//  - every string is XML-escaped, colours and path data are whitelisted: no model-written markup reaches the page
// Pure TypeScript (no DOM), so it is unit-tested in Node.

import { escXml, normalizeGraphSpec } from "./graphEngine";
import { renderPlateScene } from "./svgPlate";
import { reviewAndRepairSvg } from "./svgReview";
import type { GraphSpec } from "./graphTypes";
import {
  ANATOMY_STAMP_ALIASES,
  ANATOMY_STAMP_COLORS,
  ANATOMY_STAMP_NAMES,
} from "./svgAnatomyStamps";
import {
  basicShapeSvg,
  bioShapeSvg,
  embedGraphSvg,
  f,
  fitText,
  innerSize,
  Markers,
  measureText,
  pointAlong,
  polyLength,
  polylineHitsRect,
  rectsOverlap,
  segmentHitsRect,
  textSvg,
  wrapText,
  LINE_HEIGHT as LH,
  type Rect,
} from "./svgShapes";

export { fitText, measureText, wrapText } from "./svgShapes";

export type Box = [number, number, number, number];
export type Pt = [number, number];

export const BASIC_SHAPES = ["rect", "rounded", "ellipse", "circle", "diamond", "hexagon", "pill", "text", "brace", "cross", "star", "graph"] as const;
export const BIO_SHAPES = [
  "cell",
  "nucleus",
  "mitochondrion",
  "vesicle",
  "lysosome",
  "golgi",
  "er",
  "ribosome",
  "receptor",
  "gpcr",
  "channel",
  "transporter",
  "pump",
  "dna",
  "rna",
  "chromosome",
  "plasmid",
  "antibody",
  "mhc",
  "tcr",
  "bacterium",
  "virus",
  "rbc",
  "neutrophil",
  "macrophage",
  "lymphocyte",
  "platelet",
  "synapse",
  "membrane",
  "heart",
  "kidney",
  "lung",
  "liver",
  "brain",
  "vessel",
  "alveolus",
  "nephron",
  ...ANATOMY_STAMP_NAMES,
] as const;
export type NodeShape = (typeof BASIC_SHAPES)[number] | (typeof BIO_SHAPES)[number];
export const NODE_SHAPES: readonly NodeShape[] = [...BASIC_SHAPES, ...BIO_SHAPES];

export const EDGE_TYPES = ["arrow", "inhibit", "both", "reversible", "line", "dashed", "dotted"] as const;
export type EdgeType = (typeof EDGE_TYPES)[number];
export type LabelPos = "center" | "below" | "above" | "left" | "right";
export type Side = "top" | "bottom" | "left" | "right";
export type TextAlign = "left" | "center" | "right";
export type NodeBorder = "solid" | "dashed" | "double";
export type NodeOrient = "horizontal" | "vertical";
export type CompartmentStyle = "region" | "solid" | "membrane" | "double" | "none";
export type CompartmentLabelPos = "top-left" | "top" | "top-right" | "bottom-left" | "bottom" | "bottom-right";

export interface SceneNode {
  id: string;
  text: string;
  /** [x0, y0, x1, y1] in grid units */
  box: Box;
  shape: NodeShape;
  role?: string;
  fill?: string;
  stroke?: string;
  /** text colour */
  color?: string;
  bold?: boolean;
  italic?: boolean;
  /** preferred font size in canvas px */
  size?: number;
  pos?: LabelPos;
  /** text alignment inside the node (defaults to left for bullet lists, center otherwise) */
  align?: TextAlign;
  /** border style: "double" for rate-limiting enzymes/checkpoints, "dashed" for absent/deficient steps */
  border?: NodeBorder;
  /** short corner badge pill (e.g. "RLS", "★", "B6", "①") */
  badge?: string;
  /** icon rotation in degrees (rotates icon body only; text stays upright) */
  rotate?: number;
  /** explicit orientation for membranes, channels, transporters, DNA/RNA, vessels, braces */
  orient?: NodeOrient;
  /** optional embedded quantitative medical graph rendered via graphEngine.ts (when shape === "graph") */
  graph?: GraphSpec;
}

export interface SceneEdge {
  id: string;
  /** node id, or edge id (an arrow/T-bar that points at another arrow) */
  from: string;
  to: string;
  type: EdgeType;
  label?: string;
  color?: string;
  /** waypoints in grid units for bent / curved arrows */
  via?: Pt[];
  curve?: boolean;
  fromSide?: Side;
  toSide?: Side;
  /** ⊕ / ⊖ drawn on the arrow */
  sign?: "+" | "-";
  italic?: boolean;
  width?: number;
  /** render any edge type (including "inhibit" feedback T-bars) with a dashed stroke */
  dashed?: boolean;
  /** fractional position (0.15–0.85) along a target edge when pointing at another arrow */
  at?: number;
  /** centre of the space the layout kept for this arrow's label, in grid units (planned diagrams) */
  labelAt?: Pt;
}

export interface SceneCompartment {
  id: string;
  label?: string;
  box: Box;
  shape: "rect" | "rounded" | "ellipse";
  style: CompartmentStyle;
  fill?: string;
  stroke?: string;
  color?: string;
  labelPos?: CompartmentLabelPos;
}

export interface SceneShape {
  id: string;
  kind: "path" | "line" | "polyline" | "polygon" | "rect" | "ellipse";
  d?: string;
  points?: Pt[];
  box?: Box;
  fill?: string;
  stroke?: string;
  width?: number;
  dash?: boolean;
  opacity?: number;
  head?: "arrow" | "inhibit";
  /** "back" (default, behind arrows/nodes) or "front" (above nodes for X marks / highlights) */
  layer?: "back" | "front";
}

export interface DiagramScene {
  title?: string;
  /** "plate": placed by svgAutoLayout and drawn by svgPlate.ts. Copies of a reference keep the plain look. */
  look?: "plate";
  /** coordinate system the boxes are written in (reference copies: 0–1000 on both axes) */
  grid: { w: number; h: number };
  /** drawing size in px */
  canvas: { w: number; h: number };
  /** when set, every node starts at this font size (text-only plans); otherwise sizes follow the boxes (copies) */
  fontSize?: number;
  compartments: SceneCompartment[];
  shapes: SceneShape[];
  nodes: SceneNode[];
  edges: SceneEdge[];
}

export interface SceneOp {
  op: "add" | "update" | "remove";
  type?: "node" | "edge" | "compartment" | "shape";
  id?: string;
  data?: Record<string, unknown>;
}

const LIMITS = { nodes: 160, edges: 220, compartments: 30, shapes: 120, via: 12, points: 80, pathLen: 4000, text: 320 };

// ---------------------------------------------------------------- parsing helpers

function num(v: unknown, d = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : d;
}

function str(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const compact = (s: string) => s.toLowerCase().replace(/[\s_\-/'’]+/g, "");

const NAMED_COLORS = new Set(
  (
    "none transparent white black red green blue navy teal orange purple gray grey yellow pink brown maroon olive lime cyan " +
    "magenta gold silver darkred darkgreen darkblue crimson indigo violet salmon tan coral turquoise lightblue lightgreen " +
    "lightgray lightgrey darkgray darkgrey steelblue skyblue tomato orchid khaki beige ivory lavender plum firebrick " +
    "forestgreen royalblue slategray slategrey seagreen chocolate sienna peru goldenrod darkorange deeppink hotpink " +
    "mediumpurple rebeccapurple aqua fuchsia whitesmoke gainsboro lightyellow lightpink lightcyan honeydew mintcream azure"
  ).split(" "),
);

/** Whitelists a colour: #hex, rgb()/rgba() or a CSS colour name. Anything else → undefined (use the default). */
export function safeColor(v: unknown): string | undefined {
  const s = str(v).trim().toLowerCase();
  if (!s) return undefined;
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return s;
  if (/^rgba?\(\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/.test(s)) return s.replace(/\s+/g, "");
  if (NAMED_COLORS.has(s)) return s;
  return undefined;
}

const SHAPE_ALIASES: Record<string, NodeShape> = {
  rect: "rect",
  rectangle: "rect",
  box: "rect",
  square: "rect",
  rounded: "rounded",
  roundrect: "rounded",
  roundedrect: "rounded",
  roundedrectangle: "rounded",
  roundedbox: "rounded",
  substrate: "rounded",
  metabolite: "rounded",
  ellipse: "ellipse",
  oval: "ellipse",
  enzyme: "ellipse",
  circle: "circle",
  dot: "circle",
  diamond: "diamond",
  rhombus: "diamond",
  decision: "diamond",
  drug: "diamond",
  hexagon: "hexagon",
  pill: "pill",
  capsule: "pill",
  stadium: "pill",
  text: "text",
  label: "text",
  none: "text",
  plain: "text",
  note: "text",
  title: "text",
  brace: "brace",
  curlybrace: "brace",
  bracket: "brace",
  cross: "cross",
  blockx: "cross",
  redx: "cross",
  x: "cross",
  star: "star",
  starburst: "star",
  ratelimiting: "star",
  cell: "cell",
  nucleus: "nucleus",
  mitochondrion: "mitochondrion",
  mitochondria: "mitochondrion",
  vesicle: "vesicle",
  granule: "vesicle",
  endosome: "vesicle",
  lysosome: "lysosome",
  peroxisome: "lysosome",
  golgi: "golgi",
  golgiapparatus: "golgi",
  er: "er",
  roughenoplasmicreticulum: "er",
  endoplasmicreticulum: "er",
  rougher: "er",
  ribosome: "ribosome",
  "30s": "ribosome",
  "50s": "ribosome",
  receptor: "receptor",
  rtk: "receptor",
  gpcr: "gpcr",
  gproteincoupledreceptor: "gpcr",
  channel: "channel",
  ionchannel: "channel",
  transporter: "transporter",
  symporter: "transporter",
  antiporter: "transporter",
  cotransporter: "transporter",
  exchanger: "transporter",
  carrier: "transporter",
  pump: "pump",
  atpase: "pump",
  dna: "dna",
  helix: "dna",
  rna: "rna",
  mrna: "rna",
  trna: "rna",
  chromosome: "chromosome",
  chromatid: "chromosome",
  plasmid: "plasmid",
  antibody: "antibody",
  immunoglobulin: "antibody",
  ig: "antibody",
  igg: "antibody",
  igm: "antibody",
  iga: "antibody",
  ige: "antibody",
  mhc: "mhc",
  mhci: "mhc",
  mhcii: "mhc",
  hla: "mhc",
  tcr: "tcr",
  tcellreceptor: "tcr",
  bacterium: "bacterium",
  bacteria: "bacterium",
  rod: "bacterium",
  bacillus: "bacterium",
  virus: "virus",
  virion: "virus",
  rbc: "rbc",
  erythrocyte: "rbc",
  redbloodcell: "rbc",
  neutrophil: "neutrophil",
  pmn: "neutrophil",
  granulocyte: "neutrophil",
  macrophage: "macrophage",
  apc: "macrophage",
  dendriticcell: "macrophage",
  phagocyte: "macrophage",
  lymphocyte: "lymphocyte",
  tcell: "lymphocyte",
  bcell: "lymphocyte",
  nkcell: "lymphocyte",
  platelet: "platelet",
  thrombocyte: "platelet",
  synapse: "synapse",
  neuron: "synapse",
  axon: "synapse",
  axonterminal: "synapse",
  presynaptic: "synapse",
  nmj: "synapse",
  membrane: "membrane",
  bilayer: "membrane",
  lipidbilayer: "membrane",
  heart: "heart",
  cardiac: "heart",
  kidney: "kidney",
  renal: "kidney",
  lung: "lung",
  lungs: "lung",
  pulmonary: "lung",
  liver: "liver",
  hepatic: "liver",
  brain: "brain",
  cns: "brain",
  vessel: "vessel",
  bloodvessel: "vessel",
  capillary: "vessel",
  artery: "vessel",
  vein: "vessel",
  alveolus: "alveolus",
  alveoli: "alveolus",
  nephron: "nephron",
  tubule: "nephron",
  renaltubule: "nephron",
  graph: "graph",
  plot: "graph",
  chart: "graph",
  waveform: "graph",
  curveplot: "graph",
  ...ANATOMY_STAMP_ALIASES,
};

export function toNodeShape(v: unknown): NodeShape {
  const k = compact(str(v));
  return SHAPE_ALIASES[k] ?? "rounded";
}

export function toEdgeType(v: unknown): EdgeType {
  const raw = str(v).trim().toLowerCase();
  if (!raw) return "arrow";
  if (/^(-\||⊣|--\||-\.-\||t-?bar)$/.test(raw)) return "inhibit";
  if (/^(<->|↔|<-->)$/.test(raw)) return "both";
  if (/^(<=>|⇌|⇄|<-\/->)$/.test(raw)) return "reversible";
  if (/^(-->|\.\.>|\.->|-\.->|⇢)$/.test(raw)) return "dashed";
  if (/^(->|→|=>)$/.test(raw)) return "arrow";
  if (raw === "-" || raw === "--" || raw === "—") return "line";
  const k = compact(raw);
  if (/^(dashedinhibit|feedbackinhibit|negativefeedback|inhibit|inhibits|inhibition|inhibitory|block|blocks|blocked|blockade|antagonist|antagonism|negative|repress|represses|repression|tbar)/.test(k)) return "inhibit";
  if (/^(both|bidirectional|twoway|doubleheaded|double)$/.test(k)) return "both";
  if (/^(reversible|equilibrium|equilibria|interconversion)$/.test(k)) return "reversible";
  if (/^(dashed|dash|indirect|feedback|weak)$/.test(k)) return "dashed";
  if (/^(dotted|dots)$/.test(k)) return "dotted";
  if (/^(line|none|plain|connector|link|association)$/.test(k)) return "line";
  return "arrow";
}

function edgeImpliesDashed(v: unknown): boolean {
  const raw = str(v).trim().toLowerCase();
  if (/^(--\||-\.-\|)$/.test(raw)) return true;
  const k = compact(raw);
  return /^(dashedinhibit|feedbackinhibit|negativefeedback|dashedboth|dashedline)/.test(k);
}

function toSide(v: unknown): Side | undefined {
  const k = compact(str(v));
  if (/^(top|up|north|n)$/.test(k)) return "top";
  if (/^(bottom|down|south|s)$/.test(k)) return "bottom";
  if (/^(left|west|w)$/.test(k)) return "left";
  if (/^(right|east|e)$/.test(k)) return "right";
  return undefined;
}

function toLabelPos(v: unknown): LabelPos | undefined {
  const k = compact(str(v));
  if (/^(center|centre|inside|middle|in)$/.test(k)) return "center";
  if (/^(below|bottom|under|down)$/.test(k)) return "below";
  if (/^(above|top|over|up)$/.test(k)) return "above";
  if (k === "left") return "left";
  if (k === "right") return "right";
  return undefined;
}

function toAlign(v: unknown): TextAlign | undefined {
  const k = compact(str(v));
  if (k === "left" || k === "start") return "left";
  if (k === "right" || k === "end") return "right";
  if (k === "center" || k === "centre" || k === "middle") return "center";
  return undefined;
}

function toBorder(v: unknown): NodeBorder | undefined {
  const k = compact(str(v));
  if (k === "dashed" || k === "dash" || k === "dotted") return "dashed";
  if (k === "double" || k === "ratelimiting" || k === "bold") return "double";
  if (k === "solid") return "solid";
  return undefined;
}

function toOrient(v: unknown): NodeOrient | undefined {
  const k = compact(str(v));
  if (k === "vertical" || k === "v" || k === "vert") return "vertical";
  if (k === "horizontal" || k === "h" || k === "horiz") return "horizontal";
  return undefined;
}

function toCompartmentStyle(v: unknown): CompartmentStyle {
  const k = compact(str(v));
  if (/membrane|bilayer|plasma|phospholipid/.test(k)) return "membrane";
  if (/double|envelope/.test(k)) return "double";
  if (/solid|panel|plain|box/.test(k)) return "solid";
  if (/^(none|nooutline|invisible|hidden)$/.test(k)) return "none";
  return "region";
}

function toCompartmentLabelPos(v: unknown): CompartmentLabelPos | undefined {
  const k = compact(str(v));
  const map: Record<string, CompartmentLabelPos> = {
    topleft: "top-left",
    top: "top",
    topcenter: "top",
    topright: "top-right",
    bottomleft: "bottom-left",
    bottom: "bottom",
    bottomcenter: "bottom",
    bottomright: "bottom-right",
  };
  return map[k];
}

function cleanText(v: unknown, max = LIMITS.text): string {
  return str(v)
    .replace(/\\n/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

function cleanId(v: unknown): string {
  return str(v).trim().replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 40);
}

function parseBox(src: Record<string, unknown>, grid: { w: number; h: number }): Box | null {
  let b: number[] | null = null;
  const arr = src.box ?? src.bbox ?? src.rect;
  if (Array.isArray(arr) && arr.length >= 4) b = arr.slice(0, 4).map((n) => num(n, NaN));
  else if (obj(arr)) {
    const o = arr as Record<string, unknown>;
    if (o.x0 != null) b = [num(o.x0, NaN), num(o.y0, NaN), num(o.x1, NaN), num(o.y1, NaN)];
    else b = [num(o.x, NaN), num(o.y, NaN), num(o.x, NaN) + num(o.w ?? o.width, NaN), num(o.y, NaN) + num(o.h ?? o.height, NaN)];
  } else if (src.x0 != null && src.x1 != null) b = [num(src.x0, NaN), num(src.y0, NaN), num(src.x1, NaN), num(src.y1, NaN)];
  else if (src.x != null && (src.w != null || src.width != null)) {
    const x = num(src.x, NaN);
    const y = num(src.y, NaN);
    b = [x, y, x + num(src.w ?? src.width, NaN), y + num(src.h ?? src.height, NaN)];
  }
  if (!b || b.some((n) => !Number.isFinite(n))) return null;
  let [x0, y0, x1, y1] = b;
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  const cx = (lo: number, hi: number) => (v: number) => Math.min(hi, Math.max(lo, v));
  const clx = cx(-0.05 * grid.w, 1.05 * grid.w);
  const cly = cx(-0.05 * grid.h, 1.05 * grid.h);
  x0 = clx(x0);
  x1 = clx(x1);
  y0 = cly(y0);
  y1 = cly(y1);
  const minW = grid.w * 0.006;
  const minH = grid.h * 0.006;
  if (x1 - x0 < minW) {
    const m = (x0 + x1) / 2;
    x0 = m - minW / 2;
    x1 = m + minW / 2;
  }
  if (y1 - y0 < minH) {
    const m = (y0 + y1) / 2;
    y0 = m - minH / 2;
    y1 = m + minH / 2;
  }
  return [x0, y0, x1, y1];
}

function parsePoints(v: unknown, grid: { w: number; h: number }, max: number): Pt[] {
  if (!Array.isArray(v)) return [];
  const out: Pt[] = [];
  for (const p of v) {
    let x: number;
    let y: number;
    if (Array.isArray(p) && p.length >= 2) {
      x = num(p[0], NaN);
      y = num(p[1], NaN);
    } else if (obj(p)) {
      x = num((p as Record<string, unknown>).x, NaN);
      y = num((p as Record<string, unknown>).y, NaN);
    } else continue;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push([Math.min(1.05 * grid.w, Math.max(-0.05 * grid.w, x)), Math.min(1.05 * grid.h, Math.max(-0.05 * grid.h, y))]);
    if (out.length >= max) break;
  }
  return out;
}

const PATH_OK = /^[MmLlHhVvCcSsQqTtAaZz0-9eE\s,.+-]+$/;

/** Path data restricted to plain SVG path commands and numbers (no url(), no entities, no markup). */
export function safePathD(v: unknown): string | undefined {
  const s = str(v).trim().replace(/\s+/g, " ");
  if (!s || s.length > LIMITS.pathLen || !PATH_OK.test(s) || !/^[Mm]/.test(s)) return undefined;
  return s;
}

// ---------------------------------------------------------------- normalize

export interface NormalizeOptions {
  grid?: { w: number; h: number };
  canvas?: { w: number; h: number };
  fontSize?: number;
}

/** Turns loose model JSON into a validated scene. Unknown fields are dropped; broken items are skipped with a warning. */
/** Some models answer in 0–1 fractions despite being asked for the 0–1000 grid: detect that and scale up. */
function scaleFractionalCoords(src: Record<string, unknown>, grid: { w: number; h: number }): Record<string, unknown> {
  const boxesOf = (k: string) => (Array.isArray(src[k]) ? (src[k] as unknown[]) : []).map(obj).filter((o): o is Record<string, unknown> => !!o);
  const items = [...boxesOf("nodes"), ...boxesOf("compartments")];
  const nums: number[] = [];
  for (const o of items) if (Array.isArray(o.box)) for (const v of o.box) if (typeof v === "number") nums.push(v);
  if (nums.length < 8 || Math.max(...nums) > 1.05 || grid.w < 20) return src;
  const sb = (b: unknown) => (Array.isArray(b) && b.length >= 4 ? [num(b[0]) * grid.w, num(b[1]) * grid.h, num(b[2]) * grid.w, num(b[3]) * grid.h] : b);
  const sp = (pts: unknown) => (Array.isArray(pts) ? pts.map((p) => (Array.isArray(p) && p.length >= 2 ? [num(p[0]) * grid.w, num(p[1]) * grid.h] : p)) : pts);
  const mapList = (k: string, fn: (o: Record<string, unknown>) => Record<string, unknown>) => (Array.isArray(src[k]) ? (src[k] as unknown[]).map((x) => (obj(x) ? fn(x as Record<string, unknown>) : x)) : src[k]);
  return {
    ...src,
    nodes: mapList("nodes", (o) => ({ ...o, box: sb(o.box) })),
    compartments: mapList("compartments", (o) => ({ ...o, box: sb(o.box) })),
    edges: mapList("edges", (o) => ({ ...o, via: sp(o.via) })),
    shapes: mapList("shapes", (o) => ({ ...o, box: sb(o.box), points: sp(o.points), d: undefined === o.d ? o.d : typeof o.d === "string" ? scalePathD(o.d, grid.w, grid.h) ?? o.d : o.d })),
  };
}

export function normalizeScene(raw: unknown, opts: NormalizeOptions = {}): { scene: DiagramScene; warnings: string[] } {
  const warnings: string[] = [];
  let src = obj(raw) ?? {};
  const g0 = obj(src.grid);
  const c0 = obj(src.canvas);
  const grid = {
    w: Math.max(10, num(opts.grid?.w ?? g0?.w, 1000)),
    h: Math.max(10, num(opts.grid?.h ?? g0?.h, 1000)),
  };
  const canvas = {
    w: Math.round(Math.min(src.look === "plate" ? 6000 : 2400, Math.max(300, num(opts.canvas?.w ?? c0?.w, 1000)))),
    h: Math.round(Math.min(src.look === "plate" ? 9000 : 3000, Math.max(200, num(opts.canvas?.h ?? c0?.h, 800)))),
  };
  src = scaleFractionalCoords(src, grid);
  const fontSizeRaw = opts.fontSize ?? (src.fontSize != null ? num(src.fontSize, NaN) : undefined);
  const fontSize = fontSizeRaw != null && Number.isFinite(fontSizeRaw) ? Math.min(28, Math.max(9, fontSizeRaw)) : undefined;

  const used = new Set<string>();
  const uniqueId = (want: string, prefix: string, n: number): string => {
    let id = cleanId(want) || `${prefix}${n}`;
    if (used.has(id)) {
      let k = 2;
      while (used.has(`${id}_${k}`)) k++;
      id = `${id}_${k}`;
    }
    used.add(id);
    return id;
  };

  const compartments: SceneCompartment[] = [];
  const rawComps = Array.isArray(src.compartments) ? src.compartments : Array.isArray(src.regions) ? src.regions : [];
  for (const c of rawComps.slice(0, LIMITS.compartments)) {
    const o = obj(c);
    if (!o) continue;
    const box = parseBox(o, grid);
    if (!box) {
      warnings.push(`Compartment "${str(o.label ?? o.id)}" had no position — skipped.`);
      continue;
    }
    const shapeK = compact(str(o.shape));
    compartments.push({
      id: uniqueId(str(o.id), "c", compartments.length + 1),
      label: cleanText(o.label ?? o.text ?? o.name, 80) || undefined,
      box,
      shape: /ellipse|oval|circle/.test(shapeK) ? "ellipse" : /^rect|square|box$/.test(shapeK) && !/round/.test(shapeK) ? "rect" : "rounded",
      style: toCompartmentStyle(o.style ?? o.border),
      fill: safeColor(o.fill),
      stroke: safeColor(o.stroke),
      color: safeColor(o.color ?? o.textColor),
      labelPos: toCompartmentLabelPos(o.labelPos ?? o.labelPosition),
    });
  }

  const shapes: SceneShape[] = [];
  const rawShapes = Array.isArray(src.shapes) ? src.shapes : Array.isArray(src.drawings) ? src.drawings : [];
  for (const s of rawShapes.slice(0, LIMITS.shapes)) {
    const o = obj(s);
    if (!o) continue;
    const k = compact(str(o.kind ?? o.type));
    const kind: SceneShape["kind"] | null =
      k === "path" || k === "curve"
        ? "path"
        : k === "line"
          ? "line"
          : k === "polyline"
            ? "polyline"
            : k === "polygon"
              ? "polygon"
              : k === "rect" || k === "rectangle" || k === "box"
                ? "rect"
                : k === "ellipse" || k === "circle" || k === "oval"
                  ? "ellipse"
                  : o.d
                    ? "path"
                    : o.points
                      ? "polyline"
                      : null;
    if (!kind) continue;
    const item: SceneShape = {
      id: uniqueId(str(o.id), "s", shapes.length + 1),
      kind,
      fill: safeColor(o.fill),
      stroke: safeColor(o.stroke ?? o.color),
      width: o.width != null || o.strokeWidth != null ? Math.min(14, Math.max(0.5, num(o.width ?? o.strokeWidth, 2))) : undefined,
      dash: o.dash === true || /dash|dot/.test(str(o.dash ?? o.style)),
      opacity: o.opacity != null ? Math.min(1, Math.max(0.05, num(o.opacity, 1))) : undefined,
      head: /inhib|bar|block/.test(compact(str(o.head))) ? "inhibit" : /arrow|head|yes|true/.test(compact(str(o.head))) ? "arrow" : undefined,
      layer: compact(str(o.layer)) === "front" || compact(str(o.layer)) === "top" || compact(str(o.layer)) === "above" ? "front" : undefined,
    };
    if (kind === "path") {
      const d = safePathD(o.d);
      if (!d) {
        warnings.push(`Drawing ${item.id} had unusable path data — skipped.`);
        continue;
      }
      item.d = d;
    } else if (kind === "rect" || kind === "ellipse") {
      const box = parseBox(o, grid);
      if (!box) continue;
      item.box = box;
    } else {
      const pts = parsePoints(o.points ?? (kind === "line" && o.x1 != null ? [[o.x1, o.y1], [o.x2, o.y2]] : undefined), grid, LIMITS.points);
      if (pts.length < 2) continue;
      item.points = kind === "line" ? pts.slice(0, 2) : pts;
    }
    shapes.push(item);
  }

  const nodes: SceneNode[] = [];
  const rawNodes = Array.isArray(src.nodes) ? src.nodes : Array.isArray(src.items) ? src.items : [];
  for (const n of rawNodes.slice(0, LIMITS.nodes)) {
    const o = obj(n);
    if (!o) continue;
    const box = parseBox(o, grid);
    const text = cleanText(o.text ?? o.label ?? o.name);
    if (!box) {
      warnings.push(`"${text || str(o.id)}" had no position — skipped.`);
      continue;
    }
    const graph = o.graph != null ? normalizeGraphSpec(o.graph) : null;
    const shape = graph ? "graph" : o.shape == null && o.role != null ? toNodeShape(o.role) : toNodeShape(o.shape ?? "rounded");
    const rotRaw = o.rotate ?? o.rotation ?? o.angle;
    const rot = rotRaw != null && Number.isFinite(num(rotRaw, NaN)) ? ((num(rotRaw, 0) % 360) + 360) % 360 : undefined;
    const badge = cleanText(o.badge ?? o.tag, 18) || undefined;
    nodes.push({
      id: uniqueId(str(o.id), "n", nodes.length + 1),
      text,
      box,
      shape,
      role: compact(str(o.role)).slice(0, 24) || undefined,
      fill: safeColor(o.fill),
      stroke: safeColor(o.stroke),
      color: safeColor(o.color ?? o.textColor),
      bold: o.bold === true || o.bold === "true" || undefined,
      italic: o.italic === true || o.italic === "true" || undefined,
      size: o.size != null && Number.isFinite(num(o.size, NaN)) ? Math.min(40, Math.max(7, num(o.size, 14))) : undefined,
      pos: toLabelPos(o.pos ?? o.labelPos),
      align: toAlign(o.align ?? o.textAlign),
      border: toBorder(o.border ?? o.borderStyle),
      ...(badge ? { badge } : {}),
      ...(rot ? { rotate: rot } : {}),
      orient: toOrient(o.orient ?? o.orientation),
      ...(graph ? { graph } : {}),
    });
  }

  // edges: ids first so arrows can point at other arrows
  const rawEdges = (Array.isArray(src.edges) ? src.edges : Array.isArray(src.arrows) ? src.arrows : []).slice(0, LIMITS.edges);
  const edgeIds = rawEdges.map((e, i) => uniqueId(str(obj(e)?.id), "e", i + 1));
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edgeIdSet = new Set(edgeIds);
  const byText = new Map<string, string>();
  for (const n of nodes) {
    const k = compact(n.text);
    if (k && !byText.has(k)) byText.set(k, n.id);
  }
  const resolve = (v: unknown): string | null => {
    const id = cleanId(v);
    if (id && (nodeIds.has(id) || edgeIdSet.has(id))) return id;
    const k = compact(str(v));
    return (k && byText.get(k)) || null;
  };
  const edges: SceneEdge[] = [];
  rawEdges.forEach((e, i) => {
    const o = obj(e);
    if (!o) return;
    const from = resolve(o.from ?? o.source ?? o.start);
    const to = resolve(o.to ?? o.target ?? o.end);
    if (!from || !to) {
      warnings.push(`Arrow ${edgeIds[i]} (${str(o.from)} → ${str(o.to)}) points at something that isn't drawn — skipped.`);
      return;
    }
    if (from === edgeIds[i] || to === edgeIds[i]) return;
    const sign = str(o.sign).trim();
    const rawType = o.type ?? o.kind ?? o.style;
    const type = toEdgeType(rawType);
    const dashed = o.dashed === true || o.dash === true || edgeImpliesDashed(rawType) || undefined;
    const atRaw = o.at != null ? num(o.at, NaN) : NaN;
    const at = Number.isFinite(atRaw) ? Math.min(0.85, Math.max(0.15, atRaw)) : undefined;
    edges.push({
      id: edgeIds[i],
      from,
      to,
      type,
      label: cleanText(o.label ?? o.text, 120) || undefined,
      color: safeColor(o.color ?? o.stroke),
      via: (() => {
        const v = parsePoints(o.via ?? o.waypoints ?? o.points, grid, LIMITS.via);
        return v.length ? v : undefined;
      })(),
      curve: o.curve === true || o.curved === true || undefined,
      fromSide: toSide(o.fromSide),
      toSide: toSide(o.toSide),
      sign: sign === "+" || sign === "⊕" || /^(plus|positive|stim)/i.test(sign) ? "+" : sign === "-" || sign === "−" || sign === "⊖" || /^(minus|negative)/i.test(sign) ? "-" : undefined,
      italic: o.italic === true || undefined,
      width: o.width != null ? Math.min(8, Math.max(0.8, num(o.width, 2))) : undefined,
      ...(dashed ? { dashed } : {}),
      ...(at != null ? { at } : {}),
      ...(o.labelAt != null ? { labelAt: parsePoints([o.labelAt], grid, 1)[0] } : {}),
    });
  });
  // drop arrows that point at arrows that were themselves dropped, or form arrow→arrow chains deeper than one
  const kept = new Set(edges.map((e) => e.id));
  const isEdge = (id: string) => kept.has(id);
  const finalEdges = edges.filter((e) => {
    for (const end of [e.from, e.to]) {
      if (nodeIds.has(end)) continue;
      if (!isEdge(end)) return false;
      const target = edges.find((x) => x.id === end);
      if (!target || !nodeIds.has(target.from) || !nodeIds.has(target.to)) return false;
    }
    return true;
  });
  if (finalEdges.length < edges.length) warnings.push(`${edges.length - finalEdges.length} arrow(s) pointing at missing arrows were skipped.`);

  return {
    scene: {
      title: cleanText(src.title, 120) || undefined,
      ...(src.look === "plate" ? { look: "plate" as const } : {}),
      grid,
      canvas,
      ...(fontSize != null ? { fontSize } : {}),
      compartments,
      shapes,
      nodes,
      edges: finalEdges,
    },
    warnings,
  };
}

// ---------------------------------------------------------------- edit operations

function sceneToRaw(scene: DiagramScene): Record<string, unknown> {
  return JSON.parse(JSON.stringify(scene)) as Record<string, unknown>;
}

const OP_TYPES = ["node", "edge", "compartment", "shape"] as const;
const COLLECTION: Record<(typeof OP_TYPES)[number], "nodes" | "edges" | "compartments" | "shapes"> = {
  node: "nodes",
  edge: "edges",
  compartment: "compartments",
  shape: "shapes",
};

/** Accepts {ops:[…]}, a bare array, and the common spellings models use ("update_node", "delete", "set_edge"…). */
export function parseSceneOps(raw: unknown): SceneOp[] {
  const list = Array.isArray(raw) ? raw : Array.isArray(obj(raw)?.ops) ? (obj(raw)!.ops as unknown[]) : Array.isArray(obj(raw)?.fixes) ? (obj(raw)!.fixes as unknown[]) : [];
  const out: SceneOp[] = [];
  for (const item of list.slice(0, 120)) {
    const o = obj(item);
    if (!o) continue;
    const opRaw = compact(str(o.op ?? o.action));
    const op: SceneOp["op"] | null = /^(add|create|insert|new)/.test(opRaw)
      ? "add"
      : /^(remove|delete|drop|del)/.test(opRaw)
        ? "remove"
        : /^(update|set|change|edit|modify|move|fix|replace|rename)/.test(opRaw)
          ? "update"
          : null;
    if (!op) continue;
    const typeHint = compact(str(o.type ?? o.kind ?? opRaw.replace(/^(add|create|insert|new|remove|delete|drop|del|update|set|change|edit|modify|move|fix|replace|rename)/, "")));
    const type = OP_TYPES.find((t) => typeHint.startsWith(t) || (t === "edge" && /^(arrow|link|connection)/.test(typeHint)) || (t === "compartment" && /^(region|panel)/.test(typeHint)) || (t === "shape" && /^(drawing|path)/.test(typeHint)));
    const data = obj(o.data) ?? obj(o.node) ?? obj(o.edge) ?? obj(o.compartment) ?? obj(o.shape) ?? obj(o.set) ?? obj(o.changes) ?? undefined;
    const id = cleanId(o.id ?? data?.id);
    out.push({ op, ...(type ? { type } : {}), ...(id ? { id } : {}), ...(data ? { data } : {}) });
  }
  return out;
}

/** Applies add / update / remove operations and re-validates the result. */
export function applySceneOps(scene: DiagramScene, ops: SceneOp[]): { scene: DiagramScene; applied: number; skipped: number; warnings: string[] } {
  const raw = sceneToRaw(scene);
  const cols = {
    nodes: (raw.nodes as Record<string, unknown>[]) ?? [],
    edges: (raw.edges as Record<string, unknown>[]) ?? [],
    compartments: (raw.compartments as Record<string, unknown>[]) ?? [],
    shapes: (raw.shapes as Record<string, unknown>[]) ?? [],
  };
  const find = (id: string) => {
    for (const key of Object.keys(cols) as (keyof typeof cols)[]) {
      const idx = cols[key].findIndex((x) => x.id === id);
      if (idx >= 0) return { key, idx };
    }
    return null;
  };
  let applied = 0;
  let skipped = 0;
  for (const op of ops) {
    if (op.op === "remove") {
      const hit = op.id ? find(op.id) : null;
      if (!hit) {
        skipped++;
        continue;
      }
      cols[hit.key].splice(hit.idx, 1);
      if (hit.key === "nodes" || hit.key === "edges") {
        // arrows touching the removed item go too
        cols.edges = cols.edges.filter((e) => e.from !== op.id && e.to !== op.id);
      }
      applied++;
    } else if (op.op === "update") {
      const hit = op.id ? find(op.id) : null;
      if (!hit || !op.data) {
        skipped++;
        continue;
      }
      const { id: _ignored, ...rest } = op.data;
      void _ignored;
      cols[hit.key][hit.idx] = { ...cols[hit.key][hit.idx], ...rest };
      // A planned diagram's arrows were given their paths for the old position: let them find new ones
      if (scene.look === "plate" && hit.key === "nodes" && (rest.box || rest.text != null || rest.shape || rest.role)) {
        const set = new Set(ops.filter((o) => o.data?.via || o.data?.labelAt).map((o) => o.id));
        cols.edges = cols.edges.map((e) => ((e.from === op.id || e.to === op.id) && !set.has(String(e.id)) ? { ...e, via: undefined, labelAt: undefined, curve: undefined } : e));
      }
      applied++;
    } else {
      const data = op.data;
      if (!data) {
        skipped++;
        continue;
      }
      const type =
        op.type ??
        (data.from != null || data.to != null ? "edge" : data.d != null || data.points != null || data.kind != null ? "shape" : data.style != null && data.text == null ? "compartment" : "node");
      const id = op.id ?? cleanId(data.id);
      const entry = { ...data, ...(id ? { id } : {}) };
      if (id && find(id)) {
        // "add" of something that exists → treat as update
        const hit = find(id)!;
        cols[hit.key][hit.idx] = { ...cols[hit.key][hit.idx], ...entry };
      } else cols[COLLECTION[type]].push(entry);
      applied++;
    }
  }
  const { scene: next, warnings } = normalizeScene(
    { ...raw, ...cols },
    { grid: scene.grid, canvas: scene.canvas, ...(scene.fontSize != null ? { fontSize: scene.fontSize } : {}) },
  );
  return { scene: next, applied, skipped, warnings };
}

/** Compact JSON of a scene for prompts (integers, no defaults). */
export function sceneToPromptJson(scene: DiagramScene): string {
  const r = (n: number) => Math.round(n);
  const clean = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false));
  return JSON.stringify({
    grid: scene.grid,
    compartments: scene.compartments.map((c) => clean({ ...c, box: c.box.map(r) })),
    nodes: scene.nodes.map((n) => clean({ ...n, box: n.box.map(r) })),
    edges: scene.edges.map((e) => clean({ ...e, via: e.via?.map((p) => p.map(r)) })),
    shapes: scene.shapes.map((s) => clean({ ...s, box: s.box?.map(r), points: s.points?.map((p) => p.map(r)) })),
  });
}

/** Every piece of text drawn by the scene (for coverage checks). */
export function sceneTexts(scene: DiagramScene): string[] {
  return [
    ...scene.nodes.map((n) => n.text),
    ...scene.edges.map((e) => e.label ?? ""),
    ...scene.compartments.map((c) => c.label ?? ""),
  ].filter(Boolean);
}

function words(s: string): string[] {
  return (
    s
      .normalize("NFKC")
      .toLowerCase()
      .match(/[a-z0-9α-ωάέήίόύώ][a-z0-9α-ωάέήίόύώ'+-]*/gi) ?? []
  )
    .map((w) => w.replace(/^[-+']+|[-+']+$/g, ""))
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w));
}

/**
 * Words printed in the reference figure (PDF text layer) that the scene doesn't contain anywhere.
 * Used to tell the checker what was missed, and to warn the user.
 */
export function sceneMissingWords(scene: DiagramScene, vocabulary: string, limit = 40): string[] {
  return missingWordsFromTexts(sceneTexts(scene), vocabulary, limit);
}

/** Words of `vocabulary` that appear in none of `texts` (plural / hyphen tolerant). Works for any drawing's labels. */
export function missingWordsFromTexts(texts: string[], vocabulary: string, limit = 40): string[] {
  const have = new Set(words(texts.join(" ")));
  const haveJoined = [...have].join(" ");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words(vocabulary)) {
    if (seen.has(w) || have.has(w)) continue;
    seen.add(w);
    // hyphenation / plural variants: "phosphate" vs "phosphates", "co-a" vs "coa"
    const stem = w.replace(/(es|s)$/, "");
    if (stem.length >= 4 && haveJoined.includes(stem)) continue;
    if (haveJoined.includes(w.replace(/-/g, ""))) continue;
    out.push(w);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------- render

const OUTSIDE_LABEL = new Set<NodeShape>([
  "brace",
  "cross",
  "star",
  "mitochondrion",
  "lysosome",
  "golgi",
  "er",
  "ribosome",
  "receptor",
  "gpcr",
  "channel",
  "transporter",
  "pump",
  "dna",
  "rna",
  "chromosome",
  "plasmid",
  "antibody",
  "mhc",
  "tcr",
  "virus",
  "rbc",
  "neutrophil",
  "macrophage",
  "lymphocyte",
  "platelet",
  "synapse",
  "membrane",
  "bacterium",
  "heart",
  "kidney",
  "lung",
  "liver",
  "brain",
  "vessel",
  "alveolus",
  "nephron",
  "graph",
  ...ANATOMY_STAMP_NAMES,
]);
const ELLIPTIC = new Set<NodeShape>([
  "ellipse",
  "circle",
  "nucleus",
  "vesicle",
  "lysosome",
  "rbc",
  "neutrophil",
  "lymphocyte",
  "transporter",
  "pump",
  "mitochondrion",
  "plasmid",
]);
const MEMBRANE_PROTEINS = new Set<NodeShape>(["receptor", "gpcr", "channel", "transporter", "pump", "mhc", "tcr", "antibody"]);

const ROLE_COLORS: Record<string, [string, string, string]> = {
  metabolite: ["#dbeafe", "#2563eb", "#1e3a8a"],
  substrate: ["#dbeafe", "#2563eb", "#1e3a8a"],
  product: ["#dbeafe", "#2563eb", "#1e3a8a"],
  intermediate: ["#dbeafe", "#2563eb", "#1e3a8a"],
  enzyme: ["#dcfce7", "#16a34a", "#14532d"],
  ratelimiting: ["#fef3c7", "#d97706", "#78350f"],
  cofactor: ["#ede9fe", "#7c3aed", "#4c1d95"],
  vitamin: ["#ede9fe", "#7c3aed", "#4c1d95"],
  coenzyme: ["#ede9fe", "#7c3aed", "#4c1d95"],
  drug: ["#fee2e2", "#dc2626", "#991b1b"],
  inhibitor: ["#fee2e2", "#dc2626", "#991b1b"],
  toxin: ["#fee2e2", "#dc2626", "#991b1b"],
  disease: ["#fff1f2", "#be123c", "#881337"],
  deficiency: ["#fff1f2", "#be123c", "#881337"],
  pathology: ["#fff1f2", "#be123c", "#881337"],
  hormone: ["#fef3c7", "#d97706", "#78350f"],
  signal: ["#fef3c7", "#d97706", "#78350f"],
  receptor: ["#ccfbf1", "#0d9488", "#134e4a"],
  channel: ["#ccfbf1", "#0d9488", "#134e4a"],
  transporter: ["#ccfbf1", "#0d9488", "#134e4a"],
  cell: ["#fce7f3", "#db2777", "#831843"],
  gene: ["#e0e7ff", "#4f46e5", "#312e81"],
  process: ["#f1f5f9", "#475569", "#0f172a"],
  outcome: ["#f1f5f9", "#475569", "#0f172a"],
  pearl: ["#fffbeb", "#d97706", "#78350f"],
};

const BIO_COLORS: Partial<Record<NodeShape, [string, string]>> = {
  brace: ["none", "#475569"],
  cross: ["#fee2e2", "#dc2626"],
  star: ["#fef3c7", "#d97706"],
  graph: ["#ffffff", "#94a3b8"],
  cell: ["#fdf2f8", "#db2777"],
  nucleus: ["#ede9fe", "#7c3aed"],
  mitochondrion: ["#ffedd5", "#ea580c"],
  vesicle: ["#fef9c3", "#ca8a04"],
  lysosome: ["#ffedd5", "#c2410c"],
  golgi: ["#fce7f3", "#be185d"],
  er: ["#e0f2fe", "#0284c7"],
  ribosome: ["#e0e7ff", "#4f46e5"],
  receptor: ["#ccfbf1", "#0f766e"],
  gpcr: ["#ccfbf1", "#0f766e"],
  channel: ["#ccfbf1", "#0f766e"],
  transporter: ["#ccfbf1", "#0f766e"],
  pump: ["#ccfbf1", "#0f766e"],
  dna: ["#dbeafe", "#2563eb"],
  rna: ["#fae8ff", "#a21caf"],
  chromosome: ["#e0e7ff", "#4338ca"],
  plasmid: ["#dcfce7", "#15803d"],
  antibody: ["#e0e7ff", "#4338ca"],
  mhc: ["#dbeafe", "#1d4ed8"],
  tcr: ["#dcfce7", "#15803d"],
  bacterium: ["#dcfce7", "#15803d"],
  virus: ["#fee2e2", "#b91c1c"],
  rbc: ["#fecaca", "#dc2626"],
  neutrophil: ["#f3e8ff", "#7e22ce"],
  macrophage: ["#e0f2fe", "#0369a1"],
  lymphocyte: ["#ede9fe", "#4f46e5"],
  platelet: ["#fef3c7", "#b45309"],
  synapse: ["#fef3c7", "#d97706"],
  membrane: ["#fef3c7", "#d97706"],
  heart: ["#fee2e2", "#dc2626"],
  kidney: ["#ffedd5", "#9a3412"],
  lung: ["#fce7f3", "#be185d"],
  liver: ["#fef3c7", "#92400e"],
  brain: ["#f3e8ff", "#7e22ce"],
  vessel: ["#fee2e2", "#dc2626"],
  alveolus: ["#fdf2f8", "#db2777"],
  nephron: ["#fef9c3", "#b45309"],
  ...ANATOMY_STAMP_COLORS,
};

function nodeColors(n: SceneNode): { fill: string; stroke: string; text: string } {
  const role = n.role ? ROLE_COLORS[n.role] : undefined;
  const bio = BIO_COLORS[n.shape];
  if (n.shape === "text") return { fill: "none", stroke: "none", text: n.color ?? role?.[2] ?? "#0f172a" };
  return {
    fill: n.fill ?? bio?.[0] ?? role?.[0] ?? "#ffffff",
    stroke: n.stroke ?? bio?.[1] ?? role?.[1] ?? "#334155",
    text: n.color ?? role?.[2] ?? "#0f172a",
  };
}

interface NodeLayout {
  node: SceneNode;
  /** shape rectangle (px) */
  r: Rect;
  label?: { lines: string[]; fs: number; w: number; h: number; dx: number; dy: number; align: TextAlign };
  /** rectangle arrows attach to */
  anchorRect: Rect;
}

function contains(a: Rect, b: Rect, minRatio = 2.2): boolean {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return cx > a.x && cx < a.x + a.w && cy > a.y && cy < a.y + a.h && a.w * a.h >= minRatio * b.w * b.h;
}

function shouldSkipOverlap(a: NodeLayout, b: NodeLayout, fpA: Rect, fpB: Rect): boolean {
  if (contains(fpA, fpB) || contains(fpB, fpA)) return true;
  // membrane-embedded proteins (channels, transporters, pumps, GPCRs, receptors) belong ON the membrane strip
  if (a.node.shape === "membrane" && MEMBRANE_PROTEINS.has(b.node.shape)) return true;
  if (b.node.shape === "membrane" && MEMBRANE_PROTEINS.has(a.node.shape)) return true;
  // red X markers intentionally sit over blocked steps or boxes
  if (a.node.shape === "cross" || b.node.shape === "cross") return true;
  // text labels intentionally placed inside a bio icon or organ outline
  if (a.node.shape === "text" && b.node.shape !== "text" && contains(b.r, fpA, 1.35)) return true;
  if (b.node.shape === "text" && a.node.shape !== "text" && contains(a.r, fpB, 1.35)) return true;
  return false;
}

/** The name printed beside an icon (undefined when the text sits inside its shape). */
function outsideLabelRect(l: NodeLayout): Rect | undefined {
  if (!l.label || l.node.shape === "text" || (l.label.dx === 0 && l.label.dy === 0)) return undefined;
  const { w, h, dx, dy } = l.label;
  return { x: l.r.x + l.r.w / 2 + dx - w / 2, y: l.r.y + l.r.h / 2 + dy - h / 2, w, h };
}

/** Everything a node covers. Always a fresh object: callers move footprints around while separating boxes. */
function footprint(l: NodeLayout): Rect {
  const r = l.node.shape === "text" ? l.anchorRect : l.r;
  const name = outsideLabelRect(l);
  if (!name) return { ...r };
  const x = Math.min(r.x, name.x);
  const y = Math.min(r.y, name.y);
  return { x, y, w: Math.max(r.x + r.w, name.x + name.w) - x, h: Math.max(r.y + r.h, name.y + name.h) - y };
}

function moveLayout(l: NodeLayout, dx: number, dy: number) {
  l.r.x += dx;
  l.r.y += dy;
  l.anchorRect.x += dx;
  l.anchorRect.y += dy;
}

/** Pushes colliding (non-nested) nodes apart; returns how many passes were needed. */
function resolveOverlaps(items: NodeLayout[], gap = 6, maxIter = 80): number {
  let iter = 0;
  for (; iter < maxIter; iter++) {
    let moved = false;
    const fps = items.map(footprint);
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = fps[i];
        const b = fps[j];
        if (shouldSkipOverlap(items[i], items[j], a, b)) continue;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + gap;
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + gap;
        if (ox <= gap * 0.5 || oy <= gap * 0.5) continue;
        if (ox <= 0 || oy <= 0) continue;
        const acx = a.x + a.w / 2;
        const bcx = b.x + b.w / 2;
        const acy = a.y + a.h / 2;
        const bcy = b.y + b.h / 2;
        if (ox < oy) {
          const s = acx <= bcx ? -1 : 1;
          moveLayout(items[i], (s * ox) / 2, 0);
          moveLayout(items[j], (-s * ox) / 2, 0);
          a.x += (s * ox) / 2;
          b.x -= (s * ox) / 2;
        } else {
          const s = acy <= bcy ? -1 : 1;
          moveLayout(items[i], 0, (s * oy) / 2);
          moveLayout(items[j], 0, (-s * oy) / 2);
          a.y += (s * oy) / 2;
          b.y -= (s * oy) / 2;
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  return iter;
}

/** Font size a node's box suggests (copies: boxes are drawn around the printed text). */
function fontFromBox(n: SceneNode, r: Rect): number {
  const explicitLines = Math.max(1, n.text.split("\n").length);
  if (n.shape === "text") return (r.h / explicitLines / LH) * 0.9;
  const [, ih] = innerSize(n.shape, r.w, r.h);
  return (Math.max(10, ih) / explicitLines / LH) * 0.78;
}

function inferAlign(n: SceneNode, lines: string[]): TextAlign {
  if (n.align) return n.align;
  const bullets = lines.filter((l) => /^(?:•|▪|‣|-\s|\*\s|\d+[.)]\s)/.test(l)).length;
  return bullets >= 2 ? "left" : "center";
}

function defaultOutsidePos(n: SceneNode, r: Rect): LabelPos {
  if (n.shape === "brace") {
    const horiz = n.orient ? n.orient === "horizontal" : r.w > r.h * 1.35;
    if (horiz) return n.rotate === 180 ? "above" : "below";
    return n.rotate === 180 ? "left" : "right";
  }
  return "below";
}

function layoutNodes(scene: DiagramScene): { layouts: NodeLayout[]; median: number } {
  const sx = scene.canvas.w / scene.grid.w;
  const sy = scene.canvas.h / scene.grid.h;
  const base = scene.fontSize;
  const toRect = (n: SceneNode): Rect => ({ x: n.box[0] * sx, y: n.box[1] * sy, w: (n.box[2] - n.box[0]) * sx, h: (n.box[3] - n.box[1]) * sy });
  // Model boxes are approximate, so a single loose box mustn't produce giant text: keep every label within a
  // band around the diagram's typical text size (titles may still be ~1.5× larger).
  const estimates = scene.nodes
    .filter((n) => n.text && (n.pos ?? (OUTSIDE_LABEL.has(n.shape) ? "below" : "center")) === "center")
    .map((n) => fontFromBox(n, toRect(n)))
    .sort((a, b) => a - b);
  const median = Math.min(19, Math.max(11, estimates.length ? estimates[Math.floor(estimates.length / 2)] : 14));
  const layouts = scene.nodes.map((n) => {
    let r: Rect = toRect(n);
    const pos: LabelPos = n.pos ?? (OUTSIDE_LABEL.has(n.shape) ? defaultOutsidePos(n, r) : "center");
    const bold = !!n.bold;
    let label: NodeLayout["label"];
    let anchorRect: Rect = r;
    if (n.text) {
      if (pos === "center") {
        let [iw, ih] = innerSize(n.shape, r.w, r.h);
        iw = Math.max(16, iw);
        ih = Math.max(10, ih);
        const cap = median * (n.bold ? 1.6 : 1.3);
        const fromBox = Math.min(cap, Math.max(median * 0.8, fontFromBox(n, r)));
        const pref = Math.min(n.shape === "text" ? 30 : 22, Math.max(9, n.size ?? (base != null ? Math.min(base, fromBox * 1.15) : fromBox)));
        if (n.shape === "text") {
          // free text: the largest size that wraps inside (roughly) the box the model drew around it
          iw = r.w * 1.1 + 6;
          ih = r.h * 1.15 + 2;
        }
        // free text keeps a readable size and may run past its (approximate) box; boxed text shrinks, then the box grows
        let fit = fitText(n.text, iw, ih, pref, n.shape === "text" ? Math.min(pref, Math.max(9, median * 0.75)) : 8.5, bold);
        if (n.text.length < 60 && fit.lines.length > n.text.split("\n").length) {
          // keep the line breaks the source had if a slightly smaller size allows it (≤ 25% smaller)
          const asWritten = fitText(n.text, 100_000, 100_000, pref, 8.5, bold);
          const k = Math.min(1, iw / Math.max(1, asWritten.w));
          if (k >= 0.75 && asWritten.fs * k >= 9) fit = fitText(n.text, iw, ih, asWritten.fs * k, asWritten.fs * k, bold);
        }
        if (!fit.fits && n.shape !== "text") {
          // grow the shape around its centre until the text fits at a readable size
          const want = fitText(n.text, Math.max(iw, Math.min(260, iw * 1.6)), 10_000, Math.max(10, Math.min(pref, 13)), 9, bold);
          const [iw0, ih0] = innerSize(n.shape, r.w, r.h);
          const gw = Math.max(0, want.w - iw0 + 2);
          const gh = Math.max(0, want.h - ih0 + 2);
          const kx = n.shape === "diamond" ? 2.0 : ELLIPTIC.has(n.shape) ? 1.4 : 1;
          const ky = n.shape === "diamond" ? 2.0 : ELLIPTIC.has(n.shape) ? 1.44 : 1;
          r = { x: r.x - (gw * kx) / 2, y: r.y - (gh * ky) / 2, w: r.w + gw * kx, h: r.h + gh * ky };
          fit = want;
        }
        const align = inferAlign(n, fit.lines);
        label = { lines: fit.lines, fs: fit.fs, w: fit.w, h: fit.h, dx: 0, dy: 0, align };
        if (n.shape === "text") {
          anchorRect = { x: r.x + r.w / 2 - fit.w / 2 - 3, y: r.y + r.h / 2 - fit.h / 2 - 2, w: fit.w + 6, h: fit.h + 4 };
        }
      } else {
        const fit = fitText(n.text, Math.max(110, r.w * 1.8), 80, n.size ?? Math.min(base ?? 13, 14), 9, bold);
        const g = 6;
        const dx = pos === "left" ? -(r.w / 2 + g + fit.w / 2) : pos === "right" ? r.w / 2 + g + fit.w / 2 : 0;
        const dy = pos === "below" ? r.h / 2 + g + fit.h / 2 : pos === "above" ? -(r.h / 2 + g + fit.h / 2) : 0;
        const align = n.align ?? (pos === "right" ? "left" : pos === "left" ? "right" : inferAlign(n, fit.lines));
        label = { lines: fit.lines, fs: fit.fs, w: fit.w, h: fit.h, dx, dy, align };
      }
    }
    if (n.shape !== "text") anchorRect = r;
    return { node: n, r: { ...r }, label, anchorRect: { ...anchorRect } };
  });
  return { layouts, median };
}

// ---- geometry helpers

function center(r: Rect): Pt {
  return [r.x + r.w / 2, r.y + r.h / 2];
}

/** Where a ray from `c` in direction (dx, dy) leaves a rectangle, as a multiple of that direction. 0 if it misses. */
function rayExit(c: Pt, dx: number, dy: number, r: Rect): number {
  let near = 0;
  let far = Infinity;
  for (const [p, d, lo, hi] of [
    [c[0], dx, r.x, r.x + r.w],
    [c[1], dy, r.y, r.y + r.h],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return 0;
      continue;
    }
    const t0 = (lo - p) / d;
    const t1 = (hi - p) / d;
    near = Math.max(near, Math.min(t0, t1));
    far = Math.min(far, Math.max(t0, t1));
  }
  return far > near && Number.isFinite(far) ? far : 0;
}

/**
 * The point on a node's outline where an arrow towards `toward` starts. An arrow touches the icon itself, and only
 * clears the icon's printed name when it really passes that way: never a box around both, which left arrows hanging.
 */
function boundaryPoint(l: NodeLayout, toward: Pt, gap: number, side?: Side): Pt {
  const r = l.anchorRect;
  const [cx, cy] = center(r);
  const name = outsideLabelRect(l);
  if (side) {
    const over = name && name.x < cx && name.x + name.w > cx ? name : r;
    const beside = name && name.y < cy && name.y + name.h > cy ? name : r;
    if (side === "top") return [cx, Math.min(r.y, over.y) - gap];
    if (side === "bottom") return [cx, Math.max(r.y + r.h, over.y + over.h) + gap];
    if (side === "left") return [Math.min(r.x, beside.x) - gap, cy];
    return [Math.max(r.x + r.w, beside.x + beside.w) + gap, cy];
  }
  let dx = toward[0] - cx;
  let dy = toward[1] - cy;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) dy = 1;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  const hw = Math.max(1, r.w / 2);
  const hh = Math.max(1, r.h / 2);
  const shape = l.node.shape;
  let t: number;
  if (ELLIPTIC.has(shape)) t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else if (shape === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity);
  if (name) t = Math.max(t, rayExit([cx, cy], dx, dy, name));
  return [cx + dx * (t + gap), cy + dy * (t + gap)];
}

function quadCurve(a: Pt, b: Pt, bulge: number): { d: string; samples: Pt[] } {
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const c: Pt = [mx - dy * bulge, my + dx * bulge];
  const samples: Pt[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    samples.push([(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]]);
  }
  return { d: `M${f(a[0])},${f(a[1])} Q${f(c[0])},${f(c[1])} ${f(b[0])},${f(b[1])}`, samples };
}

function bezierSamples(pts: Pt[], curve: boolean, obstacles: Rect[] = []): { d: string; samples: Pt[] } {
  if (pts.length < 2) return { d: "", samples: pts };
  const clearanceBulges = (a: Pt, b: Pt, hitObs: Rect[], defaults: number[]): number[] => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    const nx = -dy / len;
    const ny = dx / len;
    let maxPos = 0;
    let maxNeg = 0;
    for (const o of hitObs) {
      const corners: Pt[] = [
        [o.x, o.y],
        [o.x + o.w, o.y],
        [o.x, o.y + o.h],
        [o.x + o.w, o.y + o.h],
      ];
      for (const [cx, cy] of corners) {
        const proj = (cx - mx) * nx + (cy - my) * ny;
        if (proj > maxPos) maxPos = proj;
        if (-proj > maxNeg) maxNeg = -proj;
      }
    }
    const extra: number[] = [];
    if (maxPos > 0) extra.push(Math.min(1.15, (2 * (maxPos + 16)) / len));
    if (maxNeg > 0) extra.push(-Math.min(1.15, (2 * (maxNeg + 16)) / len));
    // Prefer whichever clearance side is tighter (shorter detour around the obstacle)
    extra.sort((u, v) => Math.abs(u) - Math.abs(v));
    return [...defaults, ...extra, 0.6, -0.6];
  };
  if (!curve) {
    if (pts.length === 2 && obstacles.length) {
      const [a, b] = pts;
      const hitObs = obstacles.filter((o) => segmentHitsRect(a, b, o, 1));
      if (hitObs.length > 0) {
        let best = { hits: hitObs.length, geom: null as { d: string; samples: Pt[] } | null };
        for (const bulge of clearanceBulges(a, b, hitObs, [0.22, -0.22])) {
          const cand = quadCurve(a, b, bulge);
          const hits = obstacles.filter((o) => polylineHitsRect(cand.samples, o, 1)).length;
          if (hits < best.hits) {
            best = { hits, geom: cand };
            if (hits === 0) break;
          }
        }
        if (best.geom) return best.geom;
      }
    }
    return { d: `M${f(pts[0][0])},${f(pts[0][1])}` + pts.slice(1).map((p) => ` L${f(p[0])},${f(p[1])}`).join(""), samples: pts };
  }
  if (pts.length === 2) {
    const [a, b] = pts;
    if (!obstacles.length) return quadCurve(a, b, 0.18);
    const hitObs = obstacles.filter((o) => segmentHitsRect(a, b, o, 1));
    let best = { hits: Infinity, geom: quadCurve(a, b, 0.18) };
    for (const bulge of clearanceBulges(a, b, hitObs.length ? hitObs : obstacles, [0.18, -0.18, 0.32, -0.32])) {
      const cand = quadCurve(a, b, bulge);
      const hits = obstacles.filter((o) => polylineHitsRect(cand.samples, o, 1)).length;
      if (hits < best.hits) {
        best = { hits, geom: cand };
        if (hits === 0) break;
      }
    }
    return best.geom;
  }
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  const samples: Pt[] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(p2[0])},${f(p2[1])}`;
    for (let k = 1; k <= 10; k++) {
      const t = k / 10;
      const u = 1 - t;
      samples.push([
        u ** 3 * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * p2[0],
        u ** 3 * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * p2[1],
      ]);
    }
  }
  return { d, samples };
}

function nodeSvg(l: NodeLayout): string {
  const n = l.node;
  const c = nodeColors(n);
  const shape = n.shape;
  const body =
    shape === "text"
      ? ""
      : shape === "graph" && n.graph
        ? embedGraphSvg(n.graph, l.r, n.id, c.stroke)
        : (BIO_SHAPES as readonly string[]).includes(shape)
          ? bioShapeSvg(shape, l.r, c.fill, c.stroke, { orient: n.orient, rotate: n.rotate })
          : basicShapeSvg(shape, l.r, c.fill, c.stroke, 1.8, { border: n.border, orient: n.orient, rotate: n.rotate });
  let label = "";
  if (l.label) {
    const [cx, cy] = center(l.r);
    const outside = l.label.dx !== 0 || l.label.dy !== 0;
    const blockW = outside ? l.label.w : Math.max(l.label.w, innerSize(n.shape, l.r.w, l.r.h)[0] - 8);
    label = textSvg(l.label.lines, cx + l.label.dx, cy + l.label.dy, l.label.fs, c.text, {
      bold: n.bold,
      italic: n.italic,
      halo: outside,
      align: l.label.align,
      blockW,
    });
  }
  let badge = "";
  if (n.badge) {
    const bfs = 9.5;
    const bw = Math.max(20, measureText(n.badge, bfs, true) + 10);
    const bh = 15;
    const bx = l.r.x + l.r.w - bw * 0.72;
    const by = l.r.y - bh * 0.55;
    badge =
      `<rect x="${f(bx)}" y="${f(by)}" width="${f(bw)}" height="${f(bh)}" rx="7.5" fill="${c.stroke === "none" ? "#d97706" : c.stroke}" stroke="#ffffff" stroke-width="1.2"/>` +
      `<text x="${f(bx + bw / 2)}" y="${f(by + bh * 0.74)}" font-size="${bfs}" font-weight="700" text-anchor="middle" fill="#ffffff">${escXml(n.badge)}</text>`;
  }
  return `<g data-id="${escXml(n.id)}">${body}${label}${badge}</g>`;
}

function compartmentSvg(c: SceneCompartment, r: Rect, obstacles: Rect[] = []): { bg: string; label: string; labelRect?: Rect } {
  const { x, y, w, h } = r;
  const stroke = c.stroke ?? (c.style === "membrane" ? "#d97706" : "#64748b");
  const fill = c.fill ?? (c.style === "membrane" ? "#fffbeb" : c.style === "none" ? "none" : "#f8fafc");
  const rx = c.shape === "rect" ? 0 : Math.min(18, w * 0.08, h * 0.08);
  const shapeAt = (inset: number, attrs: string) =>
    c.shape === "ellipse"
      ? `<ellipse cx="${f(x + w / 2)}" cy="${f(y + h / 2)}" rx="${f(Math.max(1, w / 2 - inset))}" ry="${f(Math.max(1, h / 2 - inset))}" ${attrs}/>`
      : `<rect x="${f(x + inset)}" y="${f(y + inset)}" width="${f(Math.max(1, w - inset * 2))}" height="${f(Math.max(1, h - inset * 2))}" rx="${f(Math.max(0, rx - inset))}" ${attrs}/>`;
  const parts: string[] = [];
  if (c.style === "region") parts.push(shapeAt(0, `fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="8 5"`));
  else if (c.style === "solid") parts.push(shapeAt(0, `fill="${fill}" stroke="${stroke}" stroke-width="1.8"`));
  else if (c.style === "double") {
    parts.push(shapeAt(0, `fill="${fill}" stroke="${stroke}" stroke-width="2"`));
    parts.push(shapeAt(5, `fill="none" stroke="${stroke}" stroke-width="1.3"`));
  } else if (c.style === "membrane") {
    parts.push(shapeAt(0, `fill="${fill}" stroke="#fde68a" stroke-width="9"`));
    parts.push(shapeAt(-4.5, `fill="none" stroke="${stroke}" stroke-width="5" stroke-linecap="round" stroke-dasharray="0.01 6.4"`));
    parts.push(shapeAt(4.5, `fill="none" stroke="${stroke}" stroke-width="5" stroke-linecap="round" stroke-dasharray="0.01 6.4"`));
  } else if (fill !== "none") parts.push(shapeAt(0, `fill="${fill}" stroke="none"`));

  let labelSvg = "";
  let labelRect: Rect | undefined;
  if (c.label) {
    const fs = 13.5;
    const lines = wrapText(c.label, Math.max(80, w - 28), fs, true);
    const bh = lines.length * fs * LH;
    const bw = lines.reduce((m, l) => Math.max(m, measureText(l, fs, true)), 0);
    const pad = c.style === "membrane" ? 14 : 10;
    const place = (pos: CompartmentLabelPos) => {
      const top = pos.startsWith("top") ? y + pad + (c.shape === "ellipse" ? h * 0.06 : 0) : y + h - pad - bh - (c.shape === "ellipse" ? h * 0.06 : 0);
      const cx = pos.endsWith("left") ? x + pad + bw / 2 + (c.shape === "ellipse" ? w * 0.12 : 0) : pos.endsWith("right") ? x + w - pad - bw / 2 - (c.shape === "ellipse" ? w * 0.12 : 0) : x + w / 2;
      return { cx, cy: top + bh / 2, rect: { x: cx - bw / 2 - 5, y: top - 2, w: bw + 10, h: bh + 4 } };
    };
    const preferred: CompartmentLabelPos = c.labelPos ?? (c.shape === "ellipse" ? "top" : "top-left");
    const order = [preferred, ...(["top-left", "top-right", "top", "bottom-left", "bottom-right", "bottom"] as CompartmentLabelPos[]).filter((p) => p !== preferred)];
    let spot = place(preferred);
    if (!c.labelPos) {
      for (const p of order) {
        const s = place(p);
        if (!obstacles.some((o) => rectsOverlap(s.rect, o))) {
          spot = s;
          break;
        }
      }
    }
    labelRect = spot.rect;
    const pillBg = fill === "none" ? "#ffffff" : fill;
    labelSvg =
      `<g data-id="${escXml(c.id)}-label">` +
      `<rect x="${f(spot.rect.x)}" y="${f(spot.rect.y)}" width="${f(spot.rect.w)}" height="${f(spot.rect.h)}" rx="5" fill="${pillBg}" fill-opacity="0.9"/>` +
      textSvg(lines, spot.cx, spot.cy, fs, c.color ?? stroke, { bold: true, halo: true }) +
      `</g>`;
  }
  return { bg: `<g data-id="${escXml(c.id)}">${parts.join("")}</g>`, label: labelSvg, labelRect };
}

/** Scales the numbers of an SVG path written in grid units to canvas px (handles compact arc flags like A5,6 0 0170,80). */
export function scalePathD(d: string, sx: number, sy: number): string | null {
  const pattern: Record<string, ("x" | "y" | "n" | "flag")[]> = {
    m: ["x", "y"],
    l: ["x", "y"],
    t: ["x", "y"],
    h: ["x"],
    v: ["y"],
    c: ["x", "y", "x", "y", "x", "y"],
    s: ["x", "y", "x", "y"],
    q: ["x", "y", "x", "y"],
    a: ["x", "y", "n", "flag", "flag", "x", "y"],
    z: [],
  };
  const out: string[] = [];
  let i = 0;
  let cmd = "";
  let idx = 0;
  const n = d.length;
  const skipSep = () => {
    while (i < n && /[\s,]/.test(d[i])) i++;
  };
  while (i < n) {
    skipSep();
    if (i >= n) break;
    const ch = d[i];
    if (/[A-Za-z]/.test(ch)) {
      cmd = ch;
      idx = 0;
      out.push(ch);
      i++;
      continue;
    }
    const p = pattern[cmd.toLowerCase()];
    if (!p || !p.length) return null;
    const role = p[idx % p.length];
    if (role === "flag") {
      if (ch !== "0" && ch !== "1") return null;
      out.push(ch);
      i++;
      idx++;
      continue;
    }
    const m = d.slice(i).match(/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/);
    if (!m) return null;
    const v = parseFloat(m[0]);
    if (!Number.isFinite(v)) return null;
    out.push(f(role === "x" ? v * sx : role === "y" ? v * sy : v));
    i += m[0].length;
    idx++;
  }
  return out.length ? out.join(" ") : null;
}

/** Approximate bounding box of a scaled SVG path (so custom shapes aren't clipped by the viewBox). */
function pathBounds(d: string): Rect | null {
  const tokens = d.split(/\s+/);
  let cmd = "";
  let idx = 0;
  let cx = 0;
  let cy = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  const nums: number[] = [];
  const flush = () => {
    if (!cmd || !nums.length) {
      nums.length = 0;
      return;
    }
    const rel = cmd === cmd.toLowerCase();
    const lc = cmd.toLowerCase();
    if (lc === "h") {
      for (const v of nums) {
        cx = rel ? cx + v : v;
        add(cx, cy);
      }
    } else if (lc === "v") {
      for (const v of nums) {
        cy = rel ? cy + v : v;
        add(cx, cy);
      }
    } else if (lc === "a") {
      for (let k = 0; k + 6 < nums.length; k += 7) {
        const ex = rel ? cx + nums[k + 5] : nums[k + 5];
        const ey = rel ? cy + nums[k + 6] : nums[k + 6];
        cx = ex;
        cy = ey;
        add(cx, cy);
      }
    } else if (lc === "m" || lc === "l" || lc === "t") {
      for (let k = 0; k + 1 < nums.length; k += 2) {
        cx = rel ? cx + nums[k] : nums[k];
        cy = rel ? cy + nums[k + 1] : nums[k + 1];
        add(cx, cy);
      }
    } else if (lc === "q" || lc === "s") {
      for (let k = 0; k + 3 < nums.length; k += 4) {
        add(rel ? cx + nums[k] : nums[k], rel ? cy + nums[k + 1] : nums[k + 1]);
        cx = rel ? cx + nums[k + 2] : nums[k + 2];
        cy = rel ? cy + nums[k + 3] : nums[k + 3];
        add(cx, cy);
      }
    } else if (lc === "c") {
      for (let k = 0; k + 5 < nums.length; k += 6) {
        add(rel ? cx + nums[k] : nums[k], rel ? cy + nums[k + 1] : nums[k + 1]);
        add(rel ? cx + nums[k + 2] : nums[k + 2], rel ? cy + nums[k + 3] : nums[k + 3]);
        cx = rel ? cx + nums[k + 4] : nums[k + 4];
        cy = rel ? cy + nums[k + 5] : nums[k + 5];
        add(cx, cy);
      }
    }
    nums.length = 0;
  };
  for (const t of tokens) {
    if (/^[A-Za-z]$/.test(t)) {
      flush();
      cmd = t;
      idx = 0;
    } else {
      const v = parseFloat(t);
      if (Number.isFinite(v)) nums.push(v);
      idx++;
    }
  }
  void idx;
  flush();
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
}

interface EdgeGeom {
  edge: SceneEdge;
  pts: Pt[];
  d: string;
  samples: Pt[];
}

export interface SceneAuditIssue {
  kind: "outside" | "node_overlap" | "cramped_text" | "edge_crosses_node" | "edge_label_overlap" | "label_on_edge" | "degenerate_edge" | "missing_words";
  severity: "high" | "medium";
  ids: string[];
  message: string;
}

export interface SceneAudit {
  issues: SceneAuditIssue[];
  /** True when zero high-severity layout or missing-word problems were detected. */
  ok: boolean;
}

export interface RenderResult {
  svg: string;
  width: number;
  height: number;
  warnings: string[];
  audit: SceneAudit;
}

/** Draws a validated scene as a standalone SVG, with deterministic obstacle-aware routing and layout audit. */
export function renderSceneSvg(scene: DiagramScene, fitContent = false): RenderResult {
  if (scene.look === "plate") return renderPlateScene(scene);
  const warnings: string[] = [];
  const auditIssues: SceneAuditIssue[] = [];
  const W = scene.canvas.w;
  const H = scene.canvas.h;
  const sx = W / scene.grid.w;
  const sy = H / scene.grid.h;
  const toPx = (p: Pt): Pt => [p[0] * sx, p[1] * sy];
  const rectOf = (b: Box): Rect => ({ x: b[0] * sx, y: b[1] * sy, w: (b[2] - b[0]) * sx, h: (b[3] - b[1]) * sy });

  const { layouts, median } = layoutNodes(scene);
  const iters = resolveOverlaps(layouts);
  if (iters >= 80) warnings.push("Some boxes were too crowded to separate completely.");
  const byId = new Map(layouts.map((l) => [l.node.id, l]));
  const markers = new Markers();
  const footprints = layouts.map(footprint);

  // Audit remaining node overlaps & cramped text
  for (let i = 0; i < layouts.length; i++) {
    const li = layouts[i];
    if (li.label && li.node.shape !== "text" && li.label.fs <= 9.2 && li.node.text.length > 6) {
      auditIssues.push({
        kind: "cramped_text",
        severity: "medium",
        ids: [li.node.id],
        message: `Node ${li.node.id} ("${li.node.text.slice(0, 32)}") is cramped at ${f(li.label.fs)}px — widen its box.`,
      });
    }
    for (let j = i + 1; j < layouts.length; j++) {
      const a = footprints[i];
      const b = footprints[j];
      if (shouldSkipOverlap(li, layouts[j], a, b)) continue;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 2 && oy > 2) {
        auditIssues.push({
          kind: "node_overlap",
          severity: "high",
          ids: [li.node.id, layouts[j].node.id],
          message: `Nodes ${li.node.id} and ${layouts[j].node.id} still overlap after separation — give them more space.`,
        });
      }
    }
  }

  // parallel arrows between the same pair: spread them out
  const pairCount = new Map<string, string[]>();
  for (const e of scene.edges) {
    if (e.via?.length || !byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
    const k = [e.from, e.to].sort().join("|");
    pairCount.set(k, [...(pairCount.get(k) ?? []), e.id]);
  }

  // node-to-node arrows first, then arrows that point at (or depart from) other arrows
  const ordered = [...scene.edges].sort((a, b) => Number(!byId.has(a.from) || !byId.has(a.to)) - Number(!byId.has(b.from) || !byId.has(b.to)));

  // Pre-compute spread attachment fractions (t along target edge) when multiple arrows target the same reaction arrow
  const edgeAttachmentT = new Map<string, number>();

  const geoms = new Map<string, EdgeGeom>();
  const obstaclesFor = (fromId: string, toId: string): { id: string; rect: Rect }[] => {
    const fL = byId.get(fromId);
    const tL = byId.get(toId);
    const out: { id: string; rect: Rect }[] = [];
    for (let i = 0; i < layouts.length; i++) {
      const l = layouts[i];
      const id = l.node.id;
      if (id === fromId || id === toId) continue;
      if (l.node.shape === "membrane" || l.node.shape === "cross" || l.node.shape === "brace") continue;
      const fp = footprints[i];
      if (fL && contains(fp, fL.r, 1.2)) continue;
      if (tL && contains(fp, tL.r, 1.2)) continue;
      out.push({ id, rect: fp });
    }
    return out;
  };

  const buildGeom = (e: SceneEdge): EdgeGeom | null => {
    const fromL = byId.get(e.from);
    const toL = byId.get(e.to);
    const via = (e.via ?? []).map(toPx);
    const gapEnd = e.type === "inhibit" ? 2 : 3;
    const edgeTarget = (id: string, key: string): Pt | null => {
      const g = geoms.get(id);
      if (!g) return null;
      const frac = e.at ?? edgeAttachmentT.get(key) ?? 0.5;
      return pointAlong(g.samples, frac).p;
    };
    if (fromL && toL && fromL === toL) {
      const r = fromL.anchorRect;
      const [cx] = center(r);
      const a: Pt = [cx - Math.min(16, r.w * 0.25), r.y - 2];
      const b: Pt = [cx + Math.min(16, r.w * 0.25), r.y - 2];
      const d = `M${f(a[0])},${f(a[1])} C${f(a[0] - 26)},${f(r.y - 52)} ${f(b[0] + 26)},${f(r.y - 52)} ${f(b[0])},${f(b[1])}`;
      const samples: Pt[] = [a, [cx, r.y - 40], b];
      return { edge: e, pts: samples, d, samples };
    }
    const fromC: Pt | null = fromL ? center(fromL.anchorRect) : edgeTarget(e.from, `${e.id}:from`);
    const toC: Pt | null = toL ? center(toL.anchorRect) : edgeTarget(e.to, `${e.id}:to`);
    if (!fromC || !toC) return null;
    const firstAim = via[0] ?? toC;
    const lastAim = via[via.length - 1] ?? fromC;
    let start: Pt = fromL ? boundaryPoint(fromL, firstAim, 3, e.fromSide) : fromC;
    let end: Pt = toL
      ? boundaryPoint(toL, lastAim, gapEnd, e.toSide)
      : (() => {
          // stop just short of the arrow being pointed at
          const dx = toC[0] - lastAim[0];
          const dy = toC[1] - lastAim[1];
          const l = Math.hypot(dx, dy) || 1;
          return [toC[0] - (dx / l) * 3, toC[1] - (dy / l) * 3] as Pt;
        })();
    if (!via.length && fromL && toL) {
      const k = [e.from, e.to].sort().join("|");
      const group = pairCount.get(k) ?? [];
      if (group.length > 1) {
        const i = group.indexOf(e.id);
        const off = (i - (group.length - 1) / 2) * 10;
        const [a, b] = e.from < e.to ? [center(fromL.anchorRect), center(toL.anchorRect)] : [center(toL.anchorRect), center(fromL.anchorRect)];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const l = Math.hypot(dx, dy) || 1;
        const nx = (-dy / l) * off;
        const ny = (dx / l) * off;
        start = [start[0] + nx, start[1] + ny];
        end = [end[0] + nx, end[1] + ny];
      }
    }
    const pts = [start, ...via, end];
    const obs = via.length ? [] : obstaclesFor(e.from, e.to).map((o) => o.rect);
    const { d, samples } = bezierSamples(pts, !!e.curve, obs);
    return { edge: e, pts, d, samples };
  };

  // Phase 1: node-to-node edges
  const nodeEdges = ordered.filter((e) => byId.has(e.from) && byId.has(e.to));
  const edgeToEdge = ordered.filter((e) => !byId.has(e.from) || !byId.has(e.to));
  for (const e of nodeEdges) {
    const g = buildGeom(e);
    if (g) geoms.set(e.id, g);
    else warnings.push(`Arrow ${e.id} could not be drawn.`);
  }

  // Spread multiple edge-to-edge attachments along their target edge (sorted by projection along target edge to prevent crossings)
  const attachGroups = new Map<string, { key: string; otherPt: Pt }[]>();
  for (const e of edgeToEdge) {
    if (!byId.has(e.to) && geoms.has(e.to) && e.at == null) {
      const fromL = byId.get(e.from);
      const pt = fromL ? center(fromL.anchorRect) : [0, 0] as Pt;
      attachGroups.set(e.to, [...(attachGroups.get(e.to) ?? []), { key: `${e.id}:to`, otherPt: pt }]);
    }
    if (!byId.has(e.from) && geoms.has(e.from) && e.at == null) {
      const toL = byId.get(e.to);
      const pt = toL ? center(toL.anchorRect) : [0, 0] as Pt;
      attachGroups.set(e.from, [...(attachGroups.get(e.from) ?? []), { key: `${e.id}:from`, otherPt: pt }]);
    }
  }
  for (const [targetId, group] of attachGroups) {
    if (group.length <= 1) continue;
    const tg = geoms.get(targetId)!;
    const p0 = tg.pts[0];
    const p1 = tg.pts[tg.pts.length - 1];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    group.sort((a, b) => (a.otherPt[0] - p0[0]) * ux + (a.otherPt[1] - p0[1]) * uy - ((b.otherPt[0] - p0[0]) * ux + (b.otherPt[1] - p0[1]) * uy));
    group.forEach((item, idx) => {
      const frac = 0.28 + (0.44 * idx) / (group.length - 1);
      edgeAttachmentT.set(item.key, frac);
    });
  }

  // Phase 2: edge-to-edge arrows (drugs, cofactors, feedback pointing at reaction arrows)
  for (const e of edgeToEdge) {
    const g = buildGeom(e);
    if (g) geoms.set(e.id, g);
    else warnings.push(`Arrow ${e.id} could not be drawn.`);
  }

  // Audit edge crossings and degenerate edges
  for (const e of ordered) {
    const g = geoms.get(e.id);
    if (!g) continue;
    if (polyLength(g.samples) < 6) {
      auditIssues.push({
        kind: "degenerate_edge",
        severity: "medium",
        ids: [e.id],
        message: `Edge ${e.id} (${e.from} → ${e.to}) is almost zero-length — separate its endpoints.`,
      });
    }
    const obs = obstaclesFor(e.from, e.to);
    for (const o of obs) {
      // ignore tiny interior nodes with margin; require crossing genuine interior
      const shrunk: Rect = { x: o.rect.x + 3, y: o.rect.y + 3, w: Math.max(0, o.rect.w - 6), h: Math.max(0, o.rect.h - 6) };
      if (shrunk.w > 2 && shrunk.h > 2 && polylineHitsRect(g.samples, shrunk, 0)) {
        auditIssues.push({
          kind: "edge_crosses_node",
          severity: "high",
          ids: [e.id, o.id],
          message: `Edge ${e.id} (${e.from} → ${e.to}) crosses node ${o.id} — add via waypoints or curve around it.`,
        });
        break;
      }
    }
  }

  // Compartments (bg behind everything; labels above edges/shapes so arrows never slash through headers)
  const compRendered = scene.compartments.map((c) => compartmentSvg(c, rectOf(c.box), footprints));
  const compBgParts = compRendered.map((x) => x.bg);
  const compLabelParts = compRendered.map((x) => x.label).filter(Boolean);
  const compLabelRects = compRendered.map((x) => x.labelRect).filter((r): r is Rect => !!r);

  const edgeParts: string[] = [];
  const labelParts: string[] = [];
  const placedLabels: Rect[] = [...compLabelRects];
  const edgeFs = Math.min(14, Math.max(12, median * 0.94));

  for (const e of ordered) {
    const g = geoms.get(e.id);
    if (!g) continue;
    const color = e.color ?? (e.type === "inhibit" ? "#dc2626" : "#334155");
    const sw = e.width ?? (e.type === "inhibit" ? 2.4 : 2);
    const dash =
      e.type === "dotted"
        ? ` stroke-dasharray="1.5 4.5" stroke-linecap="round"`
        : e.type === "dashed" || e.dashed
          ? ` stroke-dasharray="7 5"`
          : "";
    if (e.type === "reversible" && g.pts.length === 2 && !e.curve) {
      const [a, b] = g.pts;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      const nx = (-dy / l) * 3.6;
      const ny = (dx / l) * 3.6;
      const h = markers.id("h", color);
      edgeParts.push(
        `<g data-id="${escXml(e.id)}"><line x1="${f(a[0] - nx)}" y1="${f(a[1] - ny)}" x2="${f(b[0] - nx)}" y2="${f(b[1] - ny)}" stroke="${color}" stroke-width="${f(sw)}"${dash} marker-end="url(#${h})"/>` +
          `<line x1="${f(b[0] + nx)}" y1="${f(b[1] + ny)}" x2="${f(a[0] + nx)}" y2="${f(a[1] + ny)}" stroke="${color}" stroke-width="${f(sw)}"${dash} marker-end="url(#${h})"/></g>`,
      );
    } else {
      const head =
        e.type === "line"
          ? ""
          : e.type === "inhibit"
            ? ` marker-end="url(#${markers.id("t", color)})"`
            : e.type === "both" || e.type === "reversible"
              ? ` marker-start="url(#${markers.id("a", color)})" marker-end="url(#${markers.id("a", color)})"`
              : ` marker-end="url(#${markers.id("a", color)})"`;
      edgeParts.push(`<path data-id="${escXml(e.id)}" d="${g.d}" fill="none" stroke="${color}" stroke-width="${f(sw)}" stroke-linejoin="round"${dash}${head}/>`);
    }
    if (e.sign) {
      const signColor = e.color ? color : e.sign === "+" && e.type !== "inhibit" ? "#16a34a" : e.sign === "-" ? "#dc2626" : color;
      let bestSpot: { cx: number; cy: number; rect: Rect } | null = null;
      for (const t of [0.7, 0.3, 0.55]) {
        const { p, dir } = pointAlong(g.samples, t);
        for (const side of [1, -1]) {
          const cx = p[0] - dir[1] * 13 * side;
          const cy = p[1] + dir[0] * 13 * side;
          const rect: Rect = { x: cx - 9, y: cy - 9, w: 18, h: 18 };
          const hit = footprints.some((fp) => rectsOverlap(rect, fp)) || placedLabels.some((pl) => rectsOverlap(rect, pl));
          if (!hit) {
            bestSpot = { cx, cy, rect };
            break;
          }
          bestSpot ??= { cx, cy, rect };
        }
        if (bestSpot && !footprints.some((fp) => rectsOverlap(bestSpot!.rect, fp)) && !placedLabels.some((pl) => rectsOverlap(bestSpot!.rect, pl))) break;
      }
      const sp = bestSpot!;
      placedLabels.push(sp.rect);
      labelParts.push(
        `<circle cx="${f(sp.cx)}" cy="${f(sp.cy)}" r="8" fill="#ffffff" stroke="${signColor}" stroke-width="1.5"/>` +
          `<text x="${f(sp.cx)}" y="${f(sp.cy + 4.6)}" font-size="14" font-weight="700" text-anchor="middle" fill="${signColor}">${e.sign === "+" ? "+" : "−"}</text>`,
      );
    }
    if (e.label) {
      const lines = wrapText(e.label, 175, edgeFs);
      const bw = lines.reduce((m, l) => Math.max(m, measureText(l, edgeFs)), 0) + 10;
      const bh = lines.length * edgeFs * LH + 5;
      const incoming = ordered.filter((x) => x.to === e.id || x.from === e.id).map((x) => geoms.get(x.id)).filter((x): x is EdgeGeom => !!x);
      const incomingTips: Rect[] = incoming.map((ig) => {
        const tip = ig.edge.to === e.id ? ig.pts[ig.pts.length - 1] : ig.pts[0];
        return { x: tip[0] - 8, y: tip[1] - 8, w: 16, h: 16 };
      });
      // Other arrows: a label box on top of one would hide it (the box is opaque white).
      const crossing = [...geoms.values()].filter((og) => og !== g && og.edge.from !== e.id && og.edge.to !== e.id);
      const candidateAt = (t: number, k: number): { rect: Rect; hit: boolean } => {
        const { p, dir } = pointAlong(g.samples, t);
        const nrm: Pt = [-dir[1], dir[0]];
        const step = Math.abs(nrm[0]) * (bw / 2 + 6) + Math.abs(nrm[1]) * (bh / 2 + 4);
        const cx = p[0] + nrm[0] * step * k;
        const cy = p[1] + nrm[1] * step * k;
        const rect: Rect = { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
        const hit =
          footprints.some((fp) => rectsOverlap(rect, fp)) ||
          placedLabels.some((pl) => rectsOverlap(rect, pl)) ||
          incomingTips.some((tip) => rectsOverlap(rect, tip)) ||
          crossing.some((og) => polylineHitsRect(og.samples, rect, 0));
        return { rect, hit };
      };
      const mid = pointAlong(g.samples, 0.5);
      const midNrm: Pt = [-mid.dir[1], mid.dir[0]];
      // Textbook placement: beside the arrow (above a horizontal one, right of a vertical one), away from incoming T-bars
      let s = midNrm[1] < -0.3 ? 1 : midNrm[1] > 0.3 ? -1 : midNrm[0] >= 0 ? 1 : -1;
      if (incoming.length) {
        let side = 0;
        for (const ig of incoming) {
          const src = ig.edge.to === e.id ? ig.pts[0] : ig.pts[ig.pts.length - 1];
          side += (src[0] - mid.p[0]) * midNrm[0] + (src[1] - mid.p[1]) * midNrm[1];
        }
        if (side !== 0) s = side > 0 ? -1 : 1;
      }
      const attempts: [number, number][] = [
        [0.5, s],
        [0.5, -s],
        [0.36, s],
        [0.64, s],
        [0.36, -s],
        [0.64, -s],
        [0.26, s],
        [0.74, s],
        [0.5, 2 * s],
        [0.5, -2 * s],
        [0.5, 0],
      ];
      let best: { rect: Rect; hit: boolean } | null = null;
      for (const [t, k] of attempts) {
        const cand = candidateAt(t, k);
        if (!cand.hit) {
          best = cand;
          break;
        }
        best ??= cand;
      }
      const chosen = best!;
      if (chosen.hit) {
        auditIssues.push({
          kind: "edge_label_overlap",
          severity: "medium",
          ids: [e.id],
          message: `Label "${e.label.slice(0, 32)}" on edge ${e.id} overlaps another element — add more spacing around ${e.from} → ${e.to}.`,
        });
      }
      placedLabels.push(chosen.rect);
      labelParts.push(
        `<rect x="${f(chosen.rect.x)}" y="${f(chosen.rect.y)}" width="${f(chosen.rect.w)}" height="${f(chosen.rect.h)}" rx="4" fill="#ffffff" fill-opacity="0.92"/>` +
          textSvg(lines, chosen.rect.x + chosen.rect.w / 2, chosen.rect.y + chosen.rect.h / 2, edgeFs, e.color && e.type !== "inhibit" ? e.color : e.type === "inhibit" ? "#b91c1c" : "#1f2937", {
            italic: e.italic,
          }),
      );
    }
  }

  const shapeBackParts: string[] = [];
  const shapeFrontParts: string[] = [];
  const shapeBounds: Rect[] = [];
  for (const s of scene.shapes) {
    const stroke = s.stroke ?? (s.fill ? "none" : "#334155");
    const fill = s.fill ?? "none";
    const attrs = [
      `fill="${fill}"`,
      `stroke="${stroke}"`,
      `stroke-width="${f(s.width ?? 2)}"`,
      s.dash ? `stroke-dasharray="7 5"` : "",
      s.opacity != null ? `opacity="${f(s.opacity)}"` : "",
      `stroke-linejoin="round"`,
      `stroke-linecap="round"`,
      s.head && stroke !== "none" ? `marker-end="url(#${markers.id(s.head === "inhibit" ? "t" : "a", stroke)})"` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const target = s.layer === "front" ? shapeFrontParts : shapeBackParts;
    if (s.kind === "path" && s.d) {
      const d = scalePathD(s.d, sx, sy);
      if (d) {
        target.push(`<path data-id="${escXml(s.id)}" d="${d}" ${attrs}/>`);
        const pb = pathBounds(d);
        if (pb) shapeBounds.push(pb);
      }
    } else if ((s.kind === "rect" || s.kind === "ellipse") && s.box) {
      const r = rectOf(s.box);
      shapeBounds.push(r);
      target.push(
        s.kind === "rect"
          ? `<rect data-id="${escXml(s.id)}" x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" ${attrs}/>`
          : `<ellipse data-id="${escXml(s.id)}" cx="${f(r.x + r.w / 2)}" cy="${f(r.y + r.h / 2)}" rx="${f(r.w / 2)}" ry="${f(r.h / 2)}" ${attrs}/>`,
      );
    } else if (s.points?.length) {
      const pxPts = s.points.map(toPx);
      const xs = pxPts.map((p) => p[0]);
      const ys = pxPts.map((p) => p[1]);
      shapeBounds.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
      const pts = pxPts.map((p) => `${f(p[0])},${f(p[1])}`).join(" ");
      if (s.kind === "line") {
        const [a, b] = pxPts;
        target.push(`<line data-id="${escXml(s.id)}" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}" ${attrs}/>`);
      } else target.push(`<${s.kind} data-id="${escXml(s.id)}" points="${pts}" ${attrs}/>`);
    }
  }

  const nodeParts = layouts.map(nodeSvg);

  // fit the view to everything that was drawn (shapes, labels, badges and boxes pushed past the edge)
  const trim = fitContent && layouts.length > 0;
  let minX = trim ? Infinity : 0;
  let minY = trim ? Infinity : 0;
  let maxX = trim ? -Infinity : W;
  let maxY = trim ? -Infinity : H;
  const grow = (r: Rect) => {
    minX = Math.min(minX, r.x - 8);
    minY = Math.min(minY, r.y - 8);
    maxX = Math.max(maxX, r.x + r.w + 8);
    maxY = Math.max(maxY, r.y + r.h + 8);
  };
  layouts.map(footprint).forEach(grow);
  placedLabels.forEach(grow);
  scene.compartments.forEach((c) => grow(rectOf(c.box)));
  shapeBounds.forEach(grow);
  for (const g of geoms.values()) for (const p of g.samples) grow({ x: p[0], y: p[1], w: 0, h: 0 });
  if (trim) {
    // Leave room for stroke caps, badges and compartment headings.
    const margin = Math.max(18, (scene.fontSize ?? 16) * 1.5);
    minX -= margin; minY -= margin; maxX += margin; maxY += margin;
  }
  const vw = Math.ceil(maxX - minX);
  const vh = Math.ceil(maxY - minY);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(minX)} ${f(minY)} ${vw} ${vh}" width="${vw}" height="${vh}" font-family="Helvetica, Arial, sans-serif">`,
    scene.title ? `<title>${escXml(scene.title)}</title>` : "",
    `<defs>${markers.svg()}</defs>`,
    `<rect x="${f(minX)}" y="${f(minY)}" width="${vw}" height="${vh}" fill="#ffffff"/>`,
    `<g>${compBgParts.join("")}</g>`,
    `<g>${shapeBackParts.join("")}</g>`,
    `<g>${edgeParts.join("")}</g>`,
    `<g>${nodeParts.join("")}</g>`,
    shapeFrontParts.length ? `<g>${shapeFrontParts.join("")}</g>` : "",
    `<g>${compLabelParts.join("")}${labelParts.join("")}</g>`,
    `</svg>`,
  ].join("");
  // Final visual check: any label a connector still runs through (node captions placed outside their shapes,
  // free text) gets moved clear or a halo; what can't be fixed is reported in the audit.
  const reviewed = reviewAndRepairSvg(svg, { checks: ["label_on_edge"] });
  for (const issue of reviewed.issues) {
    if (issue.repaired) continue;
    auditIssues.push({ kind: "label_on_edge", severity: "medium", ids: [], message: `${issue.message} Move the label or route the arrow around it.` });
  }
  const audit: SceneAudit = {
    issues: auditIssues,
    ok: !auditIssues.some((x) => x.severity === "high"),
  };
  return { svg: reviewed.svg, width: vw, height: vh, warnings, audit };
}

/** Deterministic local layout & coverage audit (0 API calls) — feeds concrete diagnostics into AI review & UI. */
export function auditScene(scene: DiagramScene, opts?: { vocabulary?: string; rendered?: RenderResult }): SceneAudit {
  const rendered = opts?.rendered ?? renderSceneSvg(scene);
  const issues: SceneAuditIssue[] = [...rendered.audit.issues];
  for(const n of scene.nodes){
    const [x,y,r,b]=n.box
    if(x<0||y<0||r>scene.grid.w||b>scene.grid.h||r<=x||b<=y) issues.push({kind:"outside",severity:"high",ids:[n.id],message:n.id+" extends beyond the canvas or has no area."})
  }
  if (opts?.vocabulary) {
    const missing = sceneMissingWords(scene, opts.vocabulary, 25);
    if (missing.length) {
      issues.push({
        kind: "missing_words",
        severity: "high",
        ids: [],
        message: `Missing printed terms from reference: ${missing.join(", ")}`,
      });
    }
  }
  return { issues, ok: !issues.some((x) => x.severity === "high") };
}

/** Canvas size (px) that keeps a reference image's proportions at 1000 px wide. */
export function canvasForAspect(width: number, height: number): { w: number; h: number } {
  const aspect = width > 0 && height > 0 ? width / height : 1.25;
  return { w: 1000, h: Math.round(Math.min(2400, Math.max(320, 1000 / aspect))) };
}
