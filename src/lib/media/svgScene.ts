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

import { escXml } from "./graphEngine";

export type Box = [number, number, number, number];
export type Pt = [number, number];

export const BASIC_SHAPES = ["rect", "rounded", "ellipse", "circle", "diamond", "hexagon", "pill", "text"] as const;
export const BIO_SHAPES = [
  "cell",
  "nucleus",
  "mitochondrion",
  "vesicle",
  "golgi",
  "er",
  "receptor",
  "gpcr",
  "channel",
  "transporter",
  "pump",
  "dna",
  "rna",
  "antibody",
  "bacterium",
  "virus",
  "rbc",
  "membrane",
] as const;
export type NodeShape = (typeof BASIC_SHAPES)[number] | (typeof BIO_SHAPES)[number];
export const NODE_SHAPES: readonly NodeShape[] = [...BASIC_SHAPES, ...BIO_SHAPES];

export const EDGE_TYPES = ["arrow", "inhibit", "both", "reversible", "line", "dashed", "dotted"] as const;
export type EdgeType = (typeof EDGE_TYPES)[number];
export type LabelPos = "center" | "below" | "above" | "left" | "right";
export type Side = "top" | "bottom" | "left" | "right";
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
}

export interface DiagramScene {
  title?: string;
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

const LIMITS = { nodes: 160, edges: 220, compartments: 30, shapes: 120, via: 12, points: 80, pathLen: 4000, text: 160 };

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

const compact = (s: string) => s.toLowerCase().replace(/[\s_\-/]+/g, "");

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
  cell: "cell",
  nucleus: "nucleus",
  mitochondrion: "mitochondrion",
  mitochondria: "mitochondrion",
  vesicle: "vesicle",
  granule: "vesicle",
  lysosome: "vesicle",
  endosome: "vesicle",
  golgi: "golgi",
  golgiapparatus: "golgi",
  er: "er",
  roughenoplasmicreticulum: "er",
  endoplasmicreticulum: "er",
  rougher: "er",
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
  antibody: "antibody",
  immunoglobulin: "antibody",
  ig: "antibody",
  bacterium: "bacterium",
  bacteria: "bacterium",
  rod: "bacterium",
  virus: "virus",
  virion: "virus",
  rbc: "rbc",
  erythrocyte: "rbc",
  redbloodcell: "rbc",
  membrane: "membrane",
  bilayer: "membrane",
  lipidbilayer: "membrane",
};

export function toNodeShape(v: unknown): NodeShape {
  const k = compact(str(v));
  return SHAPE_ALIASES[k] ?? "rounded";
}

export function toEdgeType(v: unknown): EdgeType {
  const raw = str(v).trim().toLowerCase();
  if (!raw) return "arrow";
  if (/^(-\||⊣|--\||t-?bar)$/.test(raw)) return "inhibit";
  if (/^(<->|↔|<-->)$/.test(raw)) return "both";
  if (/^(<=>|⇌|⇄|<-\/->)$/.test(raw)) return "reversible";
  if (/^(-->|\.\.>|\.->|-\.->|⇢)$/.test(raw)) return "dashed";
  if (/^(->|→|=>)$/.test(raw)) return "arrow";
  if (raw === "-" || raw === "--" || raw === "—") return "line";
  const k = compact(raw);
  if (/^(inhibit|inhibits|inhibition|inhibitory|block|blocks|blocked|blockade|antagonist|antagonism|negative|repress|represses|repression|tbar)/.test(k)) return "inhibit";
  if (/^(both|bidirectional|twoway|doubleheaded|double)$/.test(k)) return "both";
  if (/^(reversible|equilibrium|equilibria|interconversion)$/.test(k)) return "reversible";
  if (/^(dashed|dash|indirect|feedback|weak)$/.test(k)) return "dashed";
  if (/^(dotted|dots)$/.test(k)) return "dotted";
  if (/^(line|none|plain|connector|link|association)$/.test(k)) return "line";
  return "arrow";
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
    w: Math.round(Math.min(2400, Math.max(300, num(opts.canvas?.w ?? c0?.w, 1000)))),
    h: Math.round(Math.min(3000, Math.max(200, num(opts.canvas?.h ?? c0?.h, 800)))),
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
    const shape = o.shape == null && o.role != null ? toNodeShape(o.role) : toNodeShape(o.shape ?? "rounded");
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
    edges.push({
      id: edgeIds[i],
      from,
      to,
      type: toEdgeType(o.type ?? o.kind ?? o.style),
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

// ---------------------------------------------------------------- text measurement

const LH = 1.2;

// Helvetica / Arial advance widths (em). Roboto (Android) is within a few percent.
const LOWER_EM = [0.556, 0.556, 0.5, 0.556, 0.556, 0.278, 0.556, 0.556, 0.222, 0.222, 0.5, 0.222, 0.833, 0.556, 0.556, 0.556, 0.556, 0.333, 0.5, 0.278, 0.556, 0.5, 0.722, 0.5, 0.5, 0.5];
const UPPER_EM = [0.667, 0.667, 0.722, 0.722, 0.667, 0.611, 0.778, 0.722, 0.278, 0.5, 0.667, 0.556, 0.833, 0.722, 0.778, 0.667, 0.778, 0.722, 0.667, 0.611, 0.722, 0.667, 0.944, 0.667, 0.667, 0.611];
const PUNCT_EM: Record<string, number> = {
  " ": 0.278,
  ".": 0.278,
  ",": 0.278,
  ":": 0.278,
  ";": 0.278,
  "'": 0.191,
  "`": 0.333,
  '"': 0.355,
  "!": 0.278,
  "|": 0.26,
  "-": 0.333,
  "–": 0.556,
  "—": 1,
  "(": 0.333,
  ")": 0.333,
  "[": 0.278,
  "]": 0.278,
  "{": 0.334,
  "}": 0.334,
  "/": 0.278,
  "\\": 0.278,
  "+": 0.584,
  "=": 0.584,
  "<": 0.584,
  ">": 0.584,
  "%": 0.889,
  "&": 0.667,
  "@": 1.015,
  "#": 0.556,
  "*": 0.389,
  "?": 0.556,
  "_": 0.556,
  "~": 0.584,
  "^": 0.469,
  "°": 0.4,
  "±": 0.584,
  "×": 0.584,
};

function charEm(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code >= 97 && code <= 122) return LOWER_EM[code - 97];
  if (code >= 65 && code <= 90) return UPPER_EM[code - 65];
  if (code >= 48 && code <= 57) return 0.556;
  const p = PUNCT_EM[ch];
  if (p != null) return p;
  if (/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉₊₋]/.test(ch)) return 0.4;
  if (/[α-ωΑ-Ω]/.test(ch)) return 0.6;
  if (/[←-⇿]/.test(ch)) return 0.85;
  return 0.7;
}

export function measureText(s: string, fs: number, bold = false): number {
  let em = 0;
  for (const ch of s) em += charEm(ch);
  return em * fs * (bold ? 1.07 : 1);
}

export function wrapText(text: string, maxW: number, fs: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const ws = para.split(/\s+/).filter(Boolean);
    if (!ws.length) continue;
    let line = "";
    for (const w of ws) {
      const cand = line ? `${line} ${w}` : w;
      if (!line || measureText(cand, fs, bold) <= maxW) line = cand;
      else {
        out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

interface Fitted {
  lines: string[];
  fs: number;
  w: number;
  h: number;
  fits: boolean;
}

export function fitText(text: string, maxW: number, maxH: number, prefFs: number, minFs = 8.5, bold = false): Fitted {
  const pref = Math.max(minFs, prefFs);
  for (let fs = pref; fs >= minFs - 1e-6; fs -= 0.5) {
    const lines = wrapText(text, Math.max(8, maxW), fs, bold);
    const w = lines.reduce((m, l) => Math.max(m, measureText(l, fs, bold)), 0);
    const h = lines.length * fs * LH;
    if (w <= maxW + 0.5 && h <= maxH + 0.5) return { lines, fs, w, h, fits: true };
  }
  const lines = wrapText(text, Math.max(8, maxW), minFs, bold);
  return {
    lines,
    fs: minFs,
    w: lines.reduce((m, l) => Math.max(m, measureText(l, minFs, bold)), 0),
    h: lines.length * minFs * LH,
    fits: false,
  };
}

// ---------------------------------------------------------------- render

const f = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 10) / 10) : "0");

const OUTSIDE_LABEL = new Set<NodeShape>([
  "mitochondrion",
  "golgi",
  "er",
  "receptor",
  "gpcr",
  "channel",
  "transporter",
  "pump",
  "dna",
  "rna",
  "antibody",
  "virus",
  "rbc",
  "membrane",
  "bacterium",
]);
const ELLIPTIC = new Set<NodeShape>(["ellipse", "circle", "nucleus", "vesicle", "rbc", "transporter", "pump", "mitochondrion"]);

const ROLE_COLORS: Record<string, [string, string, string]> = {
  metabolite: ["#dbeafe", "#2563eb", "#1e3a8a"],
  substrate: ["#dbeafe", "#2563eb", "#1e3a8a"],
  product: ["#dbeafe", "#2563eb", "#1e3a8a"],
  intermediate: ["#dbeafe", "#2563eb", "#1e3a8a"],
  enzyme: ["#dcfce7", "#16a34a", "#14532d"],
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
};

const BIO_COLORS: Partial<Record<NodeShape, [string, string]>> = {
  cell: ["#fdf2f8", "#db2777"],
  nucleus: ["#ede9fe", "#7c3aed"],
  mitochondrion: ["#ffedd5", "#ea580c"],
  vesicle: ["#fef9c3", "#ca8a04"],
  golgi: ["#fce7f3", "#be185d"],
  er: ["#e0f2fe", "#0284c7"],
  receptor: ["#ccfbf1", "#0f766e"],
  gpcr: ["#ccfbf1", "#0f766e"],
  channel: ["#ccfbf1", "#0f766e"],
  transporter: ["#ccfbf1", "#0f766e"],
  pump: ["#ccfbf1", "#0f766e"],
  dna: ["#dbeafe", "#2563eb"],
  rna: ["#fae8ff", "#a21caf"],
  antibody: ["#e0e7ff", "#4338ca"],
  bacterium: ["#dcfce7", "#15803d"],
  virus: ["#fee2e2", "#b91c1c"],
  rbc: ["#fecaca", "#dc2626"],
  membrane: ["#fef3c7", "#d97706"],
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

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface NodeLayout {
  node: SceneNode;
  /** shape rectangle (px) */
  r: Rect;
  label?: { lines: string[]; fs: number; w: number; h: number; dx: number; dy: number };
  /** rectangle arrows attach to */
  anchorRect: Rect;
}

function innerSize(shape: NodeShape, w: number, h: number): [number, number] {
  switch (shape) {
    case "text":
      return [w * 1.25 + 10, h * 1.35 + 4];
    case "ellipse":
    case "circle":
    case "nucleus":
    case "vesicle":
      return [w * 0.76 - 4, h * 0.74 - 2];
    case "diamond":
      return [w * 0.56, h * 0.56];
    case "hexagon":
      return [w - h * 0.5 - 8, h - 6];
    case "pill":
      return [w - h * 0.45 - 6, h - 6];
    case "cell":
      return [w - 22, h - 14];
    default:
      return [w - 12, h - 6];
  }
}

function contains(a: Rect, b: Rect): boolean {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return cx > a.x && cx < a.x + a.w && cy > a.y && cy < a.y + a.h && a.w * a.h >= 2.2 * b.w * b.h;
}

function footprint(l: NodeLayout): Rect {
  const r = l.node.shape === "text" ? l.anchorRect : l.r;
  if (!l.label || l.node.shape === "text" || (l.label.dx === 0 && l.label.dy === 0)) return r;
  const cx = l.r.x + l.r.w / 2 + l.label.dx;
  const cy = l.r.y + l.r.h / 2 + l.label.dy;
  const lx = cx - l.label.w / 2;
  const ly = cy - l.label.h / 2;
  const x0 = Math.min(r.x, lx);
  const y0 = Math.min(r.y, ly);
  return { x: x0, y: y0, w: Math.max(r.x + r.w, lx + l.label.w) - x0, h: Math.max(r.y + r.h, ly + l.label.h) - y0 };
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
        if (contains(a, b) || contains(b, a)) continue;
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

function layoutNodes(scene: DiagramScene): NodeLayout[] {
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
  return scene.nodes.map((n) => {
    let r: Rect = toRect(n);
    const pos: LabelPos = n.pos ?? (OUTSIDE_LABEL.has(n.shape) ? "below" : "center");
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
          const kx = n.shape === "diamond" ? 1.8 : ELLIPTIC.has(n.shape) ? 1.32 : 1;
          const ky = n.shape === "diamond" ? 1.8 : ELLIPTIC.has(n.shape) ? 1.36 : 1;
          r = { x: r.x - (gw * kx) / 2, y: r.y - (gh * ky) / 2, w: r.w + gw * kx, h: r.h + gh * ky };
          fit = want;
        }
        label = { lines: fit.lines, fs: fit.fs, w: fit.w, h: fit.h, dx: 0, dy: 0 };
        if (n.shape === "text") {
          anchorRect = { x: r.x + r.w / 2 - fit.w / 2 - 3, y: r.y + r.h / 2 - fit.h / 2 - 2, w: fit.w + 6, h: fit.h + 4 };
        }
      } else {
        const fit = fitText(n.text, Math.max(110, r.w * 1.8), 80, n.size ?? Math.min(base ?? 13, 14), 9, bold);
        const g = 5;
        const dx = pos === "left" ? -(r.w / 2 + g + fit.w / 2) : pos === "right" ? r.w / 2 + g + fit.w / 2 : 0;
        const dy = pos === "below" ? r.h / 2 + g + fit.h / 2 : pos === "above" ? -(r.h / 2 + g + fit.h / 2) : 0;
        label = { lines: fit.lines, fs: fit.fs, w: fit.w, h: fit.h, dx, dy };
      }
    }
    if (n.shape !== "text") anchorRect = r;
    const out: NodeLayout = { node: n, r: { ...r }, label, anchorRect: { ...anchorRect } };
    // icons with their name printed beside them: arrows attach to icon + name together, never through the name
    if (label && n.shape !== "text" && (label.dx !== 0 || label.dy !== 0)) out.anchorRect = footprint(out);
    return out;
  });
}

// ---- geometry helpers

function center(r: Rect): Pt {
  return [r.x + r.w / 2, r.y + r.h / 2];
}

function boundaryPoint(l: NodeLayout, toward: Pt, gap: number, side?: Side): Pt {
  const r = l.anchorRect;
  const [cx, cy] = center(r);
  if (side) {
    if (side === "top") return [cx, r.y - gap];
    if (side === "bottom") return [cx, r.y + r.h + gap];
    if (side === "left") return [r.x - gap, cy];
    return [r.x + r.w + gap, cy];
  }
  let dx = toward[0] - cx;
  let dy = toward[1] - cy;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) dy = 1;
  const hw = Math.max(1, r.w / 2);
  const hh = Math.max(1, r.h / 2);
  let t: number;
  const shape = l.node.shape;
  const labelOutside = !!l.label && (l.label.dx !== 0 || l.label.dy !== 0);
  if (labelOutside) t = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity);
  else if (ELLIPTIC.has(shape)) t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else if (shape === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity);
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  const tl = t * len;
  return [cx + dx * tl + dx * gap, cy + dy * tl + dy * gap];
}

function polyLength(pts: Pt[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

function pointAlong(pts: Pt[], t: number): { p: Pt; dir: Pt } {
  const total = polyLength(pts);
  let target = total * Math.min(1, Math.max(0, t));
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (seg >= target || i === pts.length - 1) {
      const k = seg > 0 ? Math.min(1, target / seg) : 0;
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      const l = Math.hypot(dx, dy) || 1;
      return { p: [pts[i - 1][0] + dx * k, pts[i - 1][1] + dy * k], dir: [dx / l, dy / l] };
    }
    target -= seg;
  }
  return { p: pts[0] ?? [0, 0], dir: [1, 0] };
}

function bezierSamples(pts: Pt[], curve: boolean): { d: string; samples: Pt[] } {
  if (pts.length < 2) return { d: "", samples: pts };
  if (!curve) {
    return { d: `M${f(pts[0][0])},${f(pts[0][1])}` + pts.slice(1).map((p) => ` L${f(p[0])},${f(p[1])}`).join(""), samples: pts };
  }
  if (pts.length === 2) {
    const [a, b] = pts;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const c: Pt = [mx - dy * 0.18, my + dx * 0.18];
    const samples: Pt[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      samples.push([(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]]);
    }
    return { d: `M${f(a[0])},${f(a[1])} Q${f(c[0])},${f(c[1])} ${f(b[0])},${f(b[1])}`, samples };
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

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function textSvg(lines: string[], cx: number, cy: number, fs: number, color: string, opts: { bold?: boolean; italic?: boolean; halo?: boolean } = {}): string {
  if (!lines.length) return "";
  const lh = fs * LH;
  const top = cy - (lines.length * lh) / 2 + lh / 2;
  const attrs = [
    `font-size="${f(fs)}"`,
    `fill="${color}"`,
    `text-anchor="middle"`,
    opts.bold ? `font-weight="700"` : "",
    opts.italic ? `font-style="italic"` : "",
    opts.halo ? `stroke="#ffffff" stroke-width="3" stroke-linejoin="round" paint-order="stroke"` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<text ${attrs}>${lines.map((l, i) => `<tspan x="${f(cx)}" y="${f(top + i * lh + fs * 0.36)}">${escXml(l)}</tspan>`).join("")}</text>`;
}

// ---- shape library

function basicShapeSvg(shape: NodeShape, r: Rect, fill: string, stroke: string, sw = 1.8): string {
  const { x, y, w, h } = r;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const st = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}"`;
  switch (shape) {
    case "rect":
      return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" ${st}/>`;
    case "rounded":
      return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(Math.min(12, h * 0.3, w * 0.2))}" ${st}/>`;
    case "pill":
      return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(h / 2)}" ${st}/>`;
    case "ellipse":
      return `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" ${st}/>`;
    case "circle": {
      const rr = Math.min(w, h) / 2;
      return `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(Math.max(rr, w / 2 > rr * 1.15 ? w / 2 : rr))}" ry="${f(Math.max(rr, h / 2 > rr * 1.15 ? h / 2 : rr))}" ${st}/>`;
    }
    case "diamond":
      return `<polygon points="${f(cx)},${f(y)} ${f(x + w)},${f(cy)} ${f(cx)},${f(y + h)} ${f(x)},${f(cy)}" ${st}/>`;
    case "hexagon": {
      const k = Math.min(h * 0.28, w * 0.2);
      return `<polygon points="${f(x + k)},${f(y)} ${f(x + w - k)},${f(y)} ${f(x + w)},${f(cy)} ${f(x + w - k)},${f(y + h)} ${f(x + k)},${f(y + h)} ${f(x)},${f(cy)}" ${st}/>`;
    }
    default:
      return "";
  }
}

function beadLine(x1: number, y1: number, x2: number, y2: number, color: string, d = 5.2, gap = 6.4): string {
  return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${color}" stroke-width="${f(d)}" stroke-linecap="round" stroke-dasharray="0.01 ${f(gap)}"/>`;
}

function bioShapeSvg(shape: NodeShape, r: Rect, fill: string, stroke: string): string {
  const { x, y, w, h } = r;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const parts: string[] = [];
  switch (shape) {
    case "cell": {
      const rr = Math.min(w, h) * 0.3;
      parts.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(rr)}" fill="${fill}" stroke="${stroke}" stroke-width="2.4"/>`);
      parts.push(`<rect x="${f(x + 4)}" y="${f(y + 4)}" width="${f(Math.max(1, w - 8))}" height="${f(Math.max(1, h - 8))}" rx="${f(Math.max(0, rr - 4))}" fill="none" stroke="${stroke}" stroke-width="1" opacity="0.55"/>`);
      break;
    }
    case "nucleus": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="2.2"/>`);
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(Math.max(1, w / 2 - 4))}" ry="${f(Math.max(1, h / 2 - 4))}" fill="none" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="7 3"/>`);
      parts.push(`<ellipse cx="${f(cx + w * 0.3)}" cy="${f(cy - h * 0.26)}" rx="${f(Math.min(w, h) * 0.07)}" ry="${f(Math.min(w, h) * 0.06)}" fill="${stroke}" opacity="0.3"/>`);
      break;
    }
    case "mitochondrion": {
      const rx = w / 2;
      const ry = h / 2;
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}" stroke="${stroke}" stroke-width="2.2"/>`);
      const irx = Math.max(1, rx - 4);
      const iry = Math.max(1, ry - 4);
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(irx)}" ry="${f(iry)}" fill="none" stroke="${stroke}" stroke-width="1" opacity="0.7"/>`);
      const n = Math.max(3, Math.min(9, Math.round(w / 26)));
      for (let i = 0; i < n; i++) {
        const xi = cx - irx * 0.72 + (i * (irx * 1.44)) / (n - 1);
        const dy = iry * Math.sqrt(Math.max(0, 1 - ((xi - cx) / irx) ** 2));
        const yA = i % 2 === 0 ? cy - dy : cy + dy;
        const yB = i % 2 === 0 ? cy + dy * 0.3 : cy - dy * 0.3;
        parts.push(`<line x1="${f(xi)}" y1="${f(yA)}" x2="${f(xi)}" y2="${f(yB)}" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" opacity="0.8"/>`);
      }
      break;
    }
    case "vesicle": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(Math.max(1, w / 2 - 3))}" ry="${f(Math.max(1, h / 2 - 3))}" fill="none" stroke="${stroke}" stroke-width="0.9" opacity="0.6"/>`);
      break;
    }
    case "golgi": {
      const t = Math.max(3, h * 0.1);
      for (let i = 0; i < 4; i++) {
        const yc = y + h * (0.22 + i * 0.19);
        const span = w * (0.42 - i * 0.04);
        const d = `M${f(cx - span)},${f(yc + h * 0.07)} Q${f(cx)},${f(yc - h * 0.12)} ${f(cx + span)},${f(yc + h * 0.07)}`;
        parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${f(t)}" stroke-linecap="round"/>`);
        parts.push(`<path d="${d}" fill="none" stroke="${fill}" stroke-width="${f(t * 0.45)}" stroke-linecap="round"/>`);
      }
      const vr = Math.max(2.5, Math.min(w, h) * 0.06);
      parts.push(`<circle cx="${f(x + w * 0.92)}" cy="${f(y + h * 0.28)}" r="${f(vr)}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`);
      parts.push(`<circle cx="${f(x + w * 0.95)}" cy="${f(y + h * 0.6)}" r="${f(vr)}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`);
      break;
    }
    case "er": {
      const t = Math.max(3, h * 0.09);
      for (let i = 0; i < 3; i++) {
        const y0 = y + h * (0.25 + i * 0.25);
        const amp = h * 0.06;
        const segs = 4;
        let d = `M${f(x + w * 0.04)},${f(y0)}`;
        for (let k = 0; k < segs; k++) {
          const xa = x + w * 0.04 + (k + 0.5) * ((w * 0.92) / segs);
          const xb = x + w * 0.04 + (k + 1) * ((w * 0.92) / segs);
          d += ` Q${f(xa)},${f(y0 + (k % 2 === 0 ? -amp : amp) * 2)} ${f(xb)},${f(y0)}`;
        }
        parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${f(t)}" stroke-linecap="round"/>`);
        parts.push(`<path d="${d}" fill="none" stroke="${fill}" stroke-width="${f(t * 0.45)}" stroke-linecap="round"/>`);
        if (i === 0) parts.push(beadLine(x + w * 0.08, y0 - t * 1.1, x + w * 0.92, y0 - t * 1.1, stroke, 2.6, 9));
      }
      break;
    }
    case "receptor": {
      const bw = w * 0.2;
      parts.push(`<rect x="${f(cx - bw - 2)}" y="${f(y + h * 0.3)}" width="${f(bw)}" height="${f(h * 0.7)}" rx="${f(bw / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<rect x="${f(cx + 2)}" y="${f(y + h * 0.3)}" width="${f(bw)}" height="${f(h * 0.7)}" rx="${f(bw / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<path d="M${f(cx - bw - 2)},${f(y + h * 0.36)} C${f(x + w * 0.08)},${f(y + h * 0.05)} ${f(cx - 6)},${f(y)} ${f(cx - 4)},${f(y + h * 0.2)}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>`);
      parts.push(`<path d="M${f(cx + bw + 2)},${f(y + h * 0.36)} C${f(x + w * 0.92)},${f(y + h * 0.05)} ${f(cx + 6)},${f(y)} ${f(cx + 4)},${f(y + h * 0.2)}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>`);
      break;
    }
    case "gpcr": {
      const n = 7;
      const hw = Math.max(4, w * 0.075);
      const top = y + h * 0.18;
      const bot = y + h * 0.82;
      const xs = Array.from({ length: n }, (_, i) => x + w * 0.08 + (i * (w * 0.84 - hw)) / (n - 1));
      let loops = "";
      for (let i = 0; i < n - 1; i++) {
        const a = xs[i] + hw / 2;
        const b = xs[i + 1] + hw / 2;
        const yy = i % 2 === 0 ? bot : top;
        const bulge = i % 2 === 0 ? h * 0.16 : -h * 0.16;
        loops += `<path d="M${f(a)},${f(yy)} Q${f((a + b) / 2)},${f(yy + bulge)} ${f(b)},${f(yy)}" fill="none" stroke="${stroke}" stroke-width="2"/>`;
      }
      parts.push(loops);
      for (const xi of xs) parts.push(`<rect x="${f(xi)}" y="${f(top)}" width="${f(hw)}" height="${f(bot - top)}" rx="${f(hw / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`);
      break;
    }
    case "channel": {
      const sw = w * 0.32;
      parts.push(`<rect x="${f(x + w * 0.1)}" y="${f(y)}" width="${f(sw)}" height="${f(h)}" rx="${f(Math.min(sw, h) * 0.35)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<rect x="${f(x + w * 0.9 - sw)}" y="${f(y)}" width="${f(sw)}" height="${f(h)}" rx="${f(Math.min(sw, h) * 0.35)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      break;
    }
    case "transporter": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<rect x="${f(cx - w * 0.06)}" y="${f(y + h * 0.18)}" width="${f(w * 0.12)}" height="${f(h * 0.64)}" rx="${f(w * 0.06)}" fill="#ffffff" stroke="${stroke}" stroke-width="1.2"/>`);
      break;
    }
    case "pump": {
      const rr = Math.min(w, h) / 2;
      parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(rr)}" fill="${fill}" stroke="${stroke}" stroke-width="2.4"/>`);
      const ar = rr * 0.55;
      parts.push(`<path d="M${f(cx + ar)},${f(cy)} A${f(ar)},${f(ar)} 0 1 1 ${f(cx)},${f(cy - ar)}" fill="none" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<path d="M${f(cx - 4)},${f(cy - ar - 4)} L${f(cx + 3)},${f(cy - ar)} L${f(cx - 4)},${f(cy - ar + 4)} z" fill="${stroke}"/>`);
      break;
    }
    case "dna":
    case "rna": {
      const amp = h * 0.36;
      const periods = Math.max(1.5, Math.min(6, (w / Math.max(1, h)) * 0.9));
      const N = 48;
      const s1: string[] = [];
      const s2: string[] = [];
      const rungs: string[] = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const xx = x + w * t;
        const ph = 2 * Math.PI * periods * t;
        s1.push(`${f(xx)},${f(cy + amp * Math.sin(ph))}`);
        s2.push(`${f(xx)},${f(cy - amp * Math.sin(ph))}`);
        if (i % 3 === 1) {
          if (shape === "dna") rungs.push(`<line x1="${f(xx)}" y1="${f(cy + amp * Math.sin(ph))}" x2="${f(xx)}" y2="${f(cy - amp * Math.sin(ph))}" stroke="#94a3b8" stroke-width="1.4"/>`);
          else rungs.push(`<line x1="${f(xx)}" y1="${f(cy + amp * Math.sin(ph))}" x2="${f(xx)}" y2="${f(cy + amp * Math.sin(ph) + h * 0.16)}" stroke="#94a3b8" stroke-width="1.4"/>`);
        }
      }
      parts.push(rungs.join(""));
      parts.push(`<polyline points="${s1.join(" ")}" fill="none" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round"/>`);
      if (shape === "dna") parts.push(`<polyline points="${s2.join(" ")}" fill="none" stroke="#db2777" stroke-width="2.6" stroke-linecap="round"/>`);
      break;
    }
    case "antibody": {
      const t = Math.max(3, w * 0.09);
      const mid: Pt = [cx, y + h * 0.5];
      const la: Pt = [x + w * 0.12, y + h * 0.06];
      const ra: Pt = [x + w * 0.88, y + h * 0.06];
      parts.push(`<path d="M${f(cx)},${f(y + h)} L${f(mid[0])},${f(mid[1])} M${f(mid[0])},${f(mid[1])} L${f(la[0])},${f(la[1])} M${f(mid[0])},${f(mid[1])} L${f(ra[0])},${f(ra[1])}" fill="none" stroke="${stroke}" stroke-width="${f(t)}" stroke-linecap="round"/>`);
      const off = t * 1.15;
      const ln = (a: Pt, b: Pt, s: number) => {
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const l = Math.hypot(dx, dy) || 1;
        const nx = (-dy / l) * off * s;
        const ny = (dx / l) * off * s;
        const p0: Pt = [a[0] + dx * 0.15 + nx, a[1] + dy * 0.15 + ny];
        const p1: Pt = [a[0] + dx * 0.95 + nx, a[1] + dy * 0.95 + ny];
        return `<line x1="${f(p0[0])}" y1="${f(p0[1])}" x2="${f(p1[0])}" y2="${f(p1[1])}" stroke="${fill === "#ffffff" ? "#818cf8" : fill}" stroke-width="${f(t * 0.8)}" stroke-linecap="round"/>`;
      };
      parts.push(ln(mid, la, 1), ln(mid, ra, -1));
      break;
    }
    case "bacterium": {
      parts.push(`<rect x="${f(x)}" y="${f(y + h * 0.1)}" width="${f(w * 0.86)}" height="${f(h * 0.8)}" rx="${f(h * 0.4)}" fill="${fill}" stroke="${stroke}" stroke-width="2.2"/>`);
      parts.push(`<path d="M${f(x + w * 0.25)},${f(cy)} q${f(w * 0.06)},${f(-h * 0.18)} ${f(w * 0.12)},0 t${f(w * 0.12)},0 t${f(w * 0.12)},0" fill="none" stroke="${stroke}" stroke-width="1.4" opacity="0.7"/>`);
      parts.push(`<path d="M${f(x + w * 0.86)},${f(cy)} q${f(w * 0.035)},${f(-h * 0.2)} ${f(w * 0.07)},0 t${f(w * 0.07)},0" fill="none" stroke="${stroke}" stroke-width="1.4"/>`);
      break;
    }
    case "virus": {
      const rr = Math.min(w, h) * 0.34;
      const pts: string[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        pts.push(`${f(cx + rr * Math.cos(a))},${f(cy + rr * Math.sin(a))}`);
      }
      for (let i = 0; i < 12; i++) {
        const a = (Math.PI / 6) * i;
        const x1 = cx + rr * 0.95 * Math.cos(a);
        const y1 = cy + rr * 0.95 * Math.sin(a);
        const x2 = cx + rr * 1.35 * Math.cos(a);
        const y2 = cy + rr * 1.35 * Math.sin(a);
        parts.push(`<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${stroke}" stroke-width="1.6"/><circle cx="${f(x2)}" cy="${f(y2)}" r="${f(Math.max(1.6, rr * 0.08))}" fill="${stroke}"/>`);
      }
      parts.push(`<polygon points="${pts.join(" ")}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);
      break;
    }
    case "rbc": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w * 0.24)}" ry="${f(h * 0.22)}" fill="#fff1f2" opacity="0.85"/>`);
      break;
    }
    case "membrane": {
      const t1 = y + h * 0.2;
      const t2 = y + h * 0.8;
      parts.push(`<rect x="${f(x)}" y="${f(t1)}" width="${f(w)}" height="${f(t2 - t1)}" fill="${fill}" opacity="0.6"/>`);
      const tails: string[] = [];
      for (let xx = x + 3; xx <= x + w - 2; xx += 6.4) {
        tails.push(`M${f(xx)},${f(t1)} L${f(xx)},${f(t1 + (t2 - t1) * 0.42)} M${f(xx)},${f(t2)} L${f(xx)},${f(t2 - (t2 - t1) * 0.42)}`);
      }
      parts.push(`<path d="${tails.join(" ")}" stroke="${stroke}" stroke-width="0.9" opacity="0.55"/>`);
      parts.push(beadLine(x + 3, t1, x + w - 2, t1, stroke), beadLine(x + 3, t2, x + w - 2, t2, stroke));
      break;
    }
    default:
      return basicShapeSvg("rounded", r, fill, stroke);
  }
  return parts.join("");
}

function nodeSvg(l: NodeLayout): string {
  const n = l.node;
  const c = nodeColors(n);
  const shape = n.shape;
  const body = shape === "text" ? "" : (BIO_SHAPES as readonly string[]).includes(shape) ? bioShapeSvg(shape, l.r, c.fill, c.stroke) : basicShapeSvg(shape, l.r, c.fill, c.stroke);
  let label = "";
  if (l.label) {
    const [cx, cy] = center(l.r);
    const outside = l.label.dx !== 0 || l.label.dy !== 0;
    label = textSvg(l.label.lines, cx + l.label.dx, cy + l.label.dy, l.label.fs, c.text, { bold: n.bold, italic: n.italic, halo: outside });
  }
  return `<g data-id="${escXml(n.id)}">${body}${label}</g>`;
}

function compartmentSvg(c: SceneCompartment, r: Rect, obstacles: Rect[] = []): string {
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
  if (c.label) {
    const fs = 14;
    const lines = wrapText(c.label, Math.max(80, w - 24), fs, true);
    const bh = lines.length * fs * LH;
    const bw = lines.reduce((m, l) => Math.max(m, measureText(l, fs, true)), 0);
    const pad = c.style === "membrane" ? 14 : 10;
    const place = (pos: CompartmentLabelPos) => {
      const top = pos.startsWith("top") ? y + pad + (c.shape === "ellipse" ? h * 0.06 : 0) : y + h - pad - bh - (c.shape === "ellipse" ? h * 0.06 : 0);
      const cx = pos.endsWith("left") ? x + pad + bw / 2 + (c.shape === "ellipse" ? w * 0.12 : 0) : pos.endsWith("right") ? x + w - pad - bw / 2 - (c.shape === "ellipse" ? w * 0.12 : 0) : x + w / 2;
      return { cx, cy: top + bh / 2, rect: { x: cx - bw / 2 - 2, y: top - 2, w: bw + 4, h: bh + 4 } };
    };
    const preferred: CompartmentLabelPos = c.labelPos ?? (c.shape === "ellipse" ? "top" : "top-left");
    // the model's choice first; if a box sits on top of it, try the other corners so the label stays readable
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
    parts.push(textSvg(lines, spot.cx, spot.cy, fs, c.color ?? stroke, { bold: true, halo: true }));
  }
  return `<g data-id="${escXml(c.id)}">${parts.join("")}</g>`;
}

/** Scales the numbers of an SVG path written in grid units to canvas px. Returns null if the path can't be read. */
export function scalePathD(d: string, sx: number, sy: number): string | null {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return null;
  const out: string[] = [];
  let cmd = "";
  let idx = 0;
  const pattern: Record<string, ("x" | "y" | "n")[]> = {
    m: ["x", "y"],
    l: ["x", "y"],
    t: ["x", "y"],
    h: ["x"],
    v: ["y"],
    c: ["x", "y", "x", "y", "x", "y"],
    s: ["x", "y", "x", "y"],
    q: ["x", "y", "x", "y"],
    a: ["x", "y", "n", "n", "n", "x", "y"],
    z: [],
  };
  for (const t of tokens) {
    if (/^[A-Za-z]$/.test(t)) {
      cmd = t;
      idx = 0;
      out.push(t);
      continue;
    }
    const p = pattern[cmd.toLowerCase()];
    if (!p || !p.length) return null;
    const role = p[idx % p.length];
    const v = parseFloat(t);
    if (!Number.isFinite(v)) return null;
    out.push(f(role === "x" ? v * sx : role === "y" ? v * sy : v));
    idx++;
  }
  return out.join(" ");
}

class Markers {
  private defs = new Map<string, string>();
  id(kind: "a" | "t" | "h", color: string): string {
    const id = `m${kind}_${color.replace(/[^a-z0-9]/gi, "")}`;
    if (!this.defs.has(id)) {
      if (kind === "a")
        this.defs.set(id, `<marker id="${id}" viewBox="0 0 10 10" refX="9.2" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M0,0.6 L10,5 L0,9.4 z" fill="${color}"/></marker>`);
      else if (kind === "t")
        this.defs.set(id, `<marker id="${id}" viewBox="0 0 6 20" refX="3" refY="10" markerUnits="userSpaceOnUse" markerWidth="6" markerHeight="20" orient="auto"><path d="M3,1.5 L3,18.5" stroke="${color}" stroke-width="3.6" stroke-linecap="round"/></marker>`);
      else
        this.defs.set(id, `<marker id="${id}" viewBox="0 0 10 10" refX="9.2" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto"><path d="M0,0.6 L10,5 L1.4,5 z" fill="${color}"/></marker>`);
    }
    return id;
  }
  svg(): string {
    return [...this.defs.values()].join("");
  }
}

interface EdgeGeom {
  edge: SceneEdge;
  pts: Pt[];
  d: string;
  samples: Pt[];
}

export interface RenderResult {
  svg: string;
  width: number;
  height: number;
  warnings: string[];
}

/** Draws a validated scene as a standalone SVG. */
export function renderSceneSvg(scene: DiagramScene): RenderResult {
  const warnings: string[] = [];
  const W = scene.canvas.w;
  const H = scene.canvas.h;
  const sx = W / scene.grid.w;
  const sy = H / scene.grid.h;
  const toPx = (p: Pt): Pt => [p[0] * sx, p[1] * sy];
  const rectOf = (b: Box): Rect => ({ x: b[0] * sx, y: b[1] * sy, w: (b[2] - b[0]) * sx, h: (b[3] - b[1]) * sy });

  const layouts = layoutNodes(scene);
  const iters = resolveOverlaps(layouts);
  if (iters >= 80) warnings.push("Some boxes were too crowded to separate completely.");
  const byId = new Map(layouts.map((l) => [l.node.id, l]));
  const markers = new Markers();
  const footprints = layouts.map(footprint);

  // parallel arrows between the same pair: spread them out
  const pairCount = new Map<string, string[]>();
  for (const e of scene.edges) {
    if (e.via?.length || !byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
    const k = [e.from, e.to].sort().join("|");
    pairCount.set(k, [...(pairCount.get(k) ?? []), e.id]);
  }

  const geoms = new Map<string, EdgeGeom>();
  const buildGeom = (e: SceneEdge): EdgeGeom | null => {
    const fromL = byId.get(e.from);
    const toL = byId.get(e.to);
    const via = (e.via ?? []).map(toPx);
    const gapEnd = e.type === "inhibit" ? 2 : 3;
    const edgeTarget = (id: string): Pt | null => {
      const g = geoms.get(id);
      return g ? pointAlong(g.samples, 0.5).p : null;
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
    const fromC: Pt | null = fromL ? center(fromL.anchorRect) : edgeTarget(e.from);
    const toC: Pt | null = toL ? center(toL.anchorRect) : edgeTarget(e.to);
    if (!fromC || !toC) return null;
    const firstAim = via[0] ?? toC;
    const lastAim = via[via.length - 1] ?? fromC;
    let start: Pt = fromL ? boundaryPoint(fromL, firstAim, 3, e.fromSide) : fromC;
    let end: Pt = toL ? boundaryPoint(toL, lastAim, gapEnd, e.toSide) : (() => {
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
    const { d, samples } = bezierSamples(pts, !!e.curve);
    return { edge: e, pts, d, samples };
  };

  // node-to-node arrows first, then arrows that point at arrows
  const ordered = [...scene.edges].sort((a, b) => Number(!byId.has(a.from) || !byId.has(a.to)) - Number(!byId.has(b.from) || !byId.has(b.to)));
  for (const e of ordered) {
    const g = buildGeom(e);
    if (g) geoms.set(e.id, g);
    else warnings.push(`Arrow ${e.id} could not be drawn.`);
  }

  const edgeParts: string[] = [];
  const labelParts: string[] = [];
  const placedLabels: Rect[] = [];
  for (const e of ordered) {
    const g = geoms.get(e.id);
    if (!g) continue;
    const color = e.color ?? (e.type === "inhibit" ? "#dc2626" : "#334155");
    const sw = e.width ?? (e.type === "inhibit" ? 2.4 : 2);
    const dash = e.type === "dashed" ? ` stroke-dasharray="7 5"` : e.type === "dotted" ? ` stroke-dasharray="1.5 4.5" stroke-linecap="round"` : "";
    if (e.type === "reversible" && g.pts.length === 2 && !e.curve) {
      const [a, b] = g.pts;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      const nx = (-dy / l) * 3.6;
      const ny = (dx / l) * 3.6;
      const h = markers.id("h", color);
      edgeParts.push(
        `<g data-id="${escXml(e.id)}"><line x1="${f(a[0] - nx)}" y1="${f(a[1] - ny)}" x2="${f(b[0] - nx)}" y2="${f(b[1] - ny)}" stroke="${color}" stroke-width="${f(sw)}" marker-end="url(#${h})"/>` +
          `<line x1="${f(b[0] + nx)}" y1="${f(b[1] + ny)}" x2="${f(a[0] + nx)}" y2="${f(a[1] + ny)}" stroke="${color}" stroke-width="${f(sw)}" marker-end="url(#${h})"/></g>`,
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
      const { p, dir } = pointAlong(g.samples, 0.7);
      const cx = p[0] - dir[1] * 13;
      const cy = p[1] + dir[0] * 13;
      labelParts.push(
        `<circle cx="${f(cx)}" cy="${f(cy)}" r="8" fill="#ffffff" stroke="${color}" stroke-width="1.4"/>` +
          `<text x="${f(cx)}" y="${f(cy + 4.6)}" font-size="14" font-weight="700" text-anchor="middle" fill="${color}">${e.sign === "+" ? "+" : "−"}</text>`,
      );
    }
    if (e.label) {
      const fs = 12.5;
      const lines = wrapText(e.label, 170, fs);
      const bw = lines.reduce((m, l) => Math.max(m, measureText(l, fs)), 0) + 10;
      const bh = lines.length * fs * LH + 5;
      const { p, dir } = pointAlong(g.samples, 0.5);
      const nrm: Pt = [-dir[1], dir[0]];
      const step = Math.abs(nrm[0]) * (bw / 2 + 6) + Math.abs(nrm[1]) * (bh / 2 + 4);
      // Textbook placement: beside the arrow (above a horizontal one, right of a vertical one), never on the
      // spot where a drug's T-bar or another arrow lands on this arrow.
      let s = nrm[1] < -0.3 ? 1 : nrm[1] > 0.3 ? -1 : nrm[0] >= 0 ? 1 : -1;
      const incoming = ordered.filter((x) => x.to === e.id || x.from === e.id).map((x) => geoms.get(x.id)).filter((x): x is EdgeGeom => !!x);
      if (incoming.length) {
        let side = 0;
        for (const ig of incoming) {
          const src = ig.edge.to === e.id ? ig.pts[0] : ig.pts[ig.pts.length - 1];
          side += (src[0] - p[0]) * nrm[0] + (src[1] - p[1]) * nrm[1];
        }
        if (side !== 0) s = side > 0 ? -1 : 1;
      }
      let best: Rect | null = null;
      for (const k of [s, -s, 2 * s, -2 * s, 0]) {
        const cx = p[0] + nrm[0] * step * k;
        const cy = p[1] + nrm[1] * step * k;
        const rect: Rect = { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
        const hit = footprints.some((fp) => rectsOverlap(rect, fp)) || placedLabels.some((pl) => rectsOverlap(rect, pl));
        if (!hit) {
          best = rect;
          break;
        }
        best ??= rect;
      }
      const rect = best!;
      placedLabels.push(rect);
      labelParts.push(
        `<rect x="${f(rect.x)}" y="${f(rect.y)}" width="${f(rect.w)}" height="${f(rect.h)}" rx="4" fill="#ffffff" fill-opacity="0.92"/>` +
          textSvg(lines, rect.x + rect.w / 2, rect.y + rect.h / 2, fs, e.color && e.type !== "inhibit" ? e.color : e.type === "inhibit" ? "#b91c1c" : "#1f2937", { italic: e.italic }),
      );
    }
  }

  const compParts = scene.compartments.map((c) => compartmentSvg(c, rectOf(c.box), footprints));

  const shapeParts: string[] = [];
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
    if (s.kind === "path" && s.d) {
      const d = scalePathD(s.d, sx, sy);
      if (d) shapeParts.push(`<path data-id="${escXml(s.id)}" d="${d}" ${attrs}/>`);
    } else if ((s.kind === "rect" || s.kind === "ellipse") && s.box) {
      const r = rectOf(s.box);
      shapeParts.push(
        s.kind === "rect"
          ? `<rect data-id="${escXml(s.id)}" x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" ${attrs}/>`
          : `<ellipse data-id="${escXml(s.id)}" cx="${f(r.x + r.w / 2)}" cy="${f(r.y + r.h / 2)}" rx="${f(r.w / 2)}" ry="${f(r.h / 2)}" ${attrs}/>`,
      );
    } else if (s.points?.length) {
      const pts = s.points.map(toPx).map((p) => `${f(p[0])},${f(p[1])}`).join(" ");
      if (s.kind === "line") {
        const [a, b] = s.points.map(toPx);
        shapeParts.push(`<line data-id="${escXml(s.id)}" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}" ${attrs}/>`);
      } else shapeParts.push(`<${s.kind} data-id="${escXml(s.id)}" points="${pts}" ${attrs}/>`);
    }
  }

  const nodeParts = layouts.map(nodeSvg);

  // fit the view to everything that was drawn (shapes can grow and boxes can be pushed past the edge)
  let minX = 0;
  let minY = 0;
  let maxX = W;
  let maxY = H;
  const grow = (r: Rect) => {
    minX = Math.min(minX, r.x - 8);
    minY = Math.min(minY, r.y - 8);
    maxX = Math.max(maxX, r.x + r.w + 8);
    maxY = Math.max(maxY, r.y + r.h + 8);
  };
  layouts.map(footprint).forEach(grow);
  placedLabels.forEach(grow);
  scene.compartments.forEach((c) => grow(rectOf(c.box)));
  for (const g of geoms.values()) for (const p of g.samples) grow({ x: p[0], y: p[1], w: 0, h: 0 });
  const vw = Math.ceil(maxX - minX);
  const vh = Math.ceil(maxY - minY);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(minX)} ${f(minY)} ${vw} ${vh}" width="${vw}" height="${vh}" font-family="Helvetica, Arial, sans-serif">`,
    scene.title ? `<title>${escXml(scene.title)}</title>` : "",
    `<defs>${markers.svg()}</defs>`,
    `<rect x="${f(minX)}" y="${f(minY)}" width="${vw}" height="${vh}" fill="#ffffff"/>`,
    `<g>${compParts.join("")}</g>`,
    `<g>${shapeParts.join("")}</g>`,
    `<g>${edgeParts.join("")}</g>`,
    `<g>${nodeParts.join("")}</g>`,
    `<g>${labelParts.join("")}</g>`,
    `</svg>`,
  ].join("");
  return { svg, width: vw, height: vh, warnings };
}

/** Canvas size (px) that keeps a reference image's proportions at 1000 px wide. */
export function canvasForAspect(width: number, height: number): { w: number; h: number } {
  const aspect = width > 0 && height > 0 ? width / height : 1.25;
  return { w: 1000, h: Math.round(Math.min(2400, Math.max(320, 1000 / aspect))) };
}
