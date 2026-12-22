// Draws a planned diagram (scene.look === "plate") in the same style as the biochemistry plates.
// The layout decides where boxes go; this file routes every arrow around them at right angles, puts each label where
// nothing else is, and reports anything it could not solve. Moving a box in the editor simply routes again.

import { escXml } from "./svgText";
import { AMBER, arrowMarker, CARD_STYLES, COMP_STYLES, cristae, drawCompartmentLabel, compartmentLabel, LINE, measureStr, roundedPath, wrapLines } from "./pathwayStyle";
import type { CompartmentKind } from "./biochemPathway";
import { cardKind, balanced, drawPlateNode, fitPlateBox, isDisease, isDrug, isEnzyme, plateRects, type PlateOptions } from "./svgPlateArt";
import { Router, simplify, type Port } from "./svgRouter";
import type { DiagramScene, Pt, RenderResult, SceneAuditIssue, SceneCompartment, SceneEdge, SceneNode } from "./svgScene";
import { basicShapeSvg, f, pointAlong, polyLength, polylineHitsRect, rectsOverlap, type Rect } from "./svgShapes";

const LABEL_SIZE = 13;
export const LABEL_WRAP = 150;
const ENZYME_NAME = /ase\b(?!\s*[+−-])|\b(?:DH|LPL|COX|ACE|RNR|PNMT|COMT|MAO)\b/;

/** Drug, disease and regulator behaviour that depends on a node's arrows, for layout and drawing alike. */
export function plateOptions(n: Pick<SceneNode, "id" | "role">, edges: readonly Pick<SceneEdge, "id" | "from" | "to" | "type">[], edgeIds: ReadonlySet<string>): PlateOptions {
  const mine = edges.filter((e) => e.from === n.id || e.to === n.id);
  const acts = mine.filter((e) => e.from === n.id);
  return {
    docked: isEnzyme(n.role) && mine.some((e) => edgeIds.has(e.from) || edgeIds.has(e.to)) && mine.every((e) => edgeIds.has(e.from) || edgeIds.has(e.to) || (e.to === n.id && e.type === "inhibit")),
    activates: isDrug(n.role) && acts.length > 0 && acts.every((e) => e.type !== "inhibit"),
  };
}

export interface LegendItem {
  label: string;
  kind: "limiting" | "inhibitor" | "activator" | "deficiency";
}
/** Only the symbols this diagram uses. */
export function plateLegend(nodes: readonly Pick<SceneNode, "id" | "role" | "text" | "shape">[], edges: readonly SceneEdge[]): LegendItem[] {
  const edgeIds = new Set(edges.map((e) => e.id));
  const kinds = new Set(nodes.filter((n) => n.shape !== "text" && (isDrug(n.role) || isDisease(n.role))).map((n) => cardKind({ ...n, text: n.text }, plateOptions(n, edges, edgeIds))));
  return [
    ...(nodes.some((n) => n.role === "ratelimiting") ? [{ label: "Rate-limiting step", kind: "limiting" as const }] : []),
    ...(kinds.has("inhibitor") ? [{ label: "Inhibitor or drug", kind: "inhibitor" as const }] : []),
    ...(kinds.has("activator") ? [{ label: "Activating drug", kind: "activator" as const }] : []),
    ...(kinds.has("deficiency") ? [{ label: "Disease or deficiency", kind: "deficiency" as const }] : []),
  ];
}
export const LEGEND_H = 32;

/** Colours follow what the compartment is, from its name. */
export function compartmentKind(label: string): CompartmentKind | undefined {
  const rules: [RegExp, CompartmentKind][] = [
    [/mitochond|matrix/i, "mitochondria"],
    [/nucle(?:us|ar)/i, "nucleus"],
    [/blood|plasma\b(?! mem)|serum|capillar|interstiti|vascul/i, "blood"],
    [/cytosol|cytoplasm/i, "cytosol"],
    [/liver|hepat/i, "liver"],
    [/muscle|myocyte|end plate/i, "muscle"],
    [/glomerulosa/i, "zona_g"],
    [/fasciculata/i, "zona_f"],
    [/reticularis/i, "zona_r"],
    [/endoplasmic|\bER\b/, "er"],
    [/lysosom/i, "lysosome"],
    [/peroxisom/i, "peroxisome"],
    [/lumen|urine|cleft|synapse/i, "cytosol"],
  ];
  return rules.find(([re]) => re.test(label))?.[1];
}

export function labelSize(text: string, maxW = LABEL_WRAP): { lines: string[]; w: number; h: number; bold: boolean } {
  const bold = ENZYME_NAME.test(text);
  const lines = text.split("\n").flatMap((p) => balanced(maxW, (w) => wrapLines(p, w, LABEL_SIZE, true)));
  return { lines, bold, w: Math.ceil(Math.max(...lines.map((l) => measureStr(l, LABEL_SIZE, true)))) + 8, h: lines.length * 16.5 + 4 };
}

interface Placed {
  n: SceneNode;
  opts: PlateOptions & { onMembrane?: boolean };
  box: Rect;
  name?: Rect;
  /** Box and name together */
  all: Rect;
}
interface Drawn {
  e: SceneEdge;
  pts: Pt[];
  d: string;
  label?: { rect: Rect; lines: string[]; bold: boolean; clash: boolean };
}

const mid = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const union = (a: Rect, b?: Rect): Rect => {
  if (!b) return { ...a };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const isWeak = (e: SceneEdge) => !!e.dashed || e.type === "dashed" || e.type === "dotted";

/** The stretch of a side arrows may use: most of a box, but only the middle of an icon. */
function usable(p: Placed, axis: 0 | 1): [number, number] {
  const [at, size] = axis ? [p.box.y, p.box.h] : [p.box.x, p.box.w];
  const inset = p.name || p.n.shape === "graph" ? Math.max(size * 0.2, size / 2 - 17) : Math.min(13, size * 0.24);
  return [at + inset, at + size - inset];
}

/** Every point on the outline of a node where an arrow may attach, with the sides facing `other` cheapest. */
function ports(p: Placed, target: Placed | Rect, sideways: boolean, leaving: boolean, aim: number[] = []): Port[] {
  const other = "box" in target ? target.box : target;
  const { box, name } = p;
  const [cx, cy] = mid(box);
  const [ox, oy] = mid(other);
  const bottom = Math.max(box.y + box.h, name ? name.y + name.h : 0);
  const below = other.y > bottom - 2;
  const above = other.y + other.h < box.y + 2;
  const right = other.x > box.x + box.w - 2;
  const left = other.x + other.w < box.x + 2;
  const flat = !below && !above;
  const across = sideways && (left || right);
  const cost = (side: "t" | "b" | "l" | "r"): number => {
    if (side === "t" || side === "b") {
      if (flat) return sideways ? 130 : 46;
      const facing = side === "b" ? below : above;
      return facing ? (across ? 130 : above ? 12 : 0) : 90;
    }
    const facing = side === "r" ? right : left;
    if (flat || across) return facing ? 0 : 70;
    // Feedback leaves and returns by the side; forward steps prefer top and bottom
    return above === leaving ? (facing || (!left && !right) ? 6 : 26) : facing ? 30 : 44;
  };
  const gap = leaving ? 1.5 : 4;
  const out: Port[] = [];
  const round = p.n.shape === "ellipse" || p.n.shape === "circle" || p.n.shape === "diamond" || p.n.shape === "hexagon";
  const add = (side: "t" | "b" | "l" | "r", at: number, extra: number) => {
    const dir: Pt = side === "t" ? [0, -1] : side === "b" ? [0, 1] : side === "l" ? [-1, 0] : [1, 0];
    const pt: Pt = side === "t" ? [at, box.y - gap] : side === "b" ? [at, bottom + gap] : side === "l" ? [box.x - gap, at] : [box.x + box.w + gap, at];
    out.push({ p: pt, dir: leaving ? dir : ([-dir[0], -dir[1]] as Pt), cost: cost(side) + extra });
  };
  const span = (axis: 0 | 1, c: number, size: number, wanted: number[]): [number, number][] => {
    const list: [number, number][] = [[c, 0]];
    if (round) return list;
    const [lo, hi] = usable(p, axis);
    // Where both boxes can be reached by one straight line
    const [a, b] = "box" in target ? usable(target, axis) : [wanted[0], wanted[0]];
    const [from, to] = [Math.max(lo, a), Math.min(hi, b)];
    for (const v of [...wanted, (from + to) / 2]) if (from <= to + 0.01 && v >= lo && v <= hi && Math.abs(v - c) > 0.05) list.push([v, Math.min(5, Math.abs(v - c))]);
    if (to - from > 24) for (const t of [0, 0.2, 0.8, 1]) list.push([from + (to - from) * t, 14]);
    if (icon && axis === 0) return list;
    for (const t of size >= 90 ? [0.13, 0.26, 0.37] : size >= 34 ? [0.24] : []) for (const s of [-1, 1]) list.push([c + s * size * t, 9 + 30 * t]);
    return list;
  };
  const icon = !!name || p.n.shape === "graph";
  const xs = span(0, cx, box.w, [ox, ...aim]);
  const ys = span(1, cy, box.h, [oy]);
  for (const [x, c] of xs) {
    add("t", x, c);
    add("b", x, c);
  }
  for (const [y, c] of ys) {
    add("l", y, c);
    add("r", y, c);
  }
  return out;
}

function spline(pts: Pt[]): { d: string; samples: Pt[] } {
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  const samples: Pt[] = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [p0, p1, p2, p3] = [pts[i - 1] ?? pts[i], pts[i], pts[i + 1], pts[i + 2] ?? pts[i + 1]];
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(p2[0])},${f(p2[1])}`;
    for (let k = 1; k <= 24; k++) {
      const t = k / 24;
      const u = 1 - t;
      samples.push([0, 1].map((j) => u ** 3 * p1[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t ** 3 * p2[j]) as Pt);
    }
  }
  return { d, samples };
}

/** Where the outline of a box is crossed on the way from its centre to `to`. */
function outline(r: Rect, to: Pt, gap: number): Pt {
  const [cx, cy] = mid(r);
  const dx = to[0] - cx;
  const dy = to[1] - cy;
  const len = Math.hypot(dx, dy) || 1;
  const t = Math.min(dx ? (r.w / 2 + gap) / Math.abs(dx) : Infinity, dy ? (r.h / 2 + gap) / Math.abs(dy) : Infinity);
  return [cx + dx * Math.min(t, 1e6 / len), cy + dy * Math.min(t, 1e6 / len)];
}

export function renderPlateScene(scene: DiagramScene): RenderResult {
  const issues: SceneAuditIssue[] = [];
  const warnings: string[] = [];
  const sx = scene.canvas.w / scene.grid.w;
  const sy = scene.canvas.h / scene.grid.h;
  const px = (p: Pt): Pt => [p[0] * sx, p[1] * sy];
  const rectOf = (b: readonly number[]): Rect => ({ x: b[0] * sx, y: b[1] * sy, w: (b[2] - b[0]) * sx, h: (b[3] - b[1]) * sy });
  const edgeIds = new Set(scene.edges.map((e) => e.id));

  // ---- boxes
  const membranes = scene.nodes.filter((n) => n.shape === "membrane").map((n) => rectOf(n.box));
  const placed: Placed[] = scene.nodes.map((n) => {
    const raw = rectOf(n.box);
    const onMembrane = n.shape !== "membrane" && n.shape !== "text" && membranes.some((m) => rectsOverlap(m, raw));
    const opts = { ...plateOptions(n, scene.edges, edgeIds), onMembrane };
    const box = n.shape === "membrane" ? raw : fitPlateBox(n, raw, opts);
    return { n, opts, box, all: box };
  });
  const settle = (p: Placed) => {
    const r = p.n.shape === "membrane" ? { box: p.box, name: undefined } : plateRects(p.n, p.box, p.opts);
    p.name = r.name;
    p.all = union(p.box, r.name);
  };
  placed.forEach(settle);
  const solid = placed.filter((p) => p.n.shape !== "membrane" && p.n.shape !== "cross" && p.n.shape !== "brace" && p.all.w > 0);
  separate(solid, settle);
  for (let i = 0; i < solid.length; i++)
    for (let j = i + 1; j < solid.length; j++) {
      const [a, b] = [solid[i].all, solid[j].all];
      if (nested(a, b)) continue;
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (w > 3 && h > 3) issues.push({ kind: "node_overlap", severity: "high", ids: [solid[i].n.id, solid[j].n.id], message: `Nodes ${solid[i].n.id} and ${solid[j].n.id} overlap — give them more space.` });
    }
  const byId = new Map(placed.map((p) => [p.n.id, p]));

  // ---- compartments
  const comps = scene.compartments.map((c) => compartment(c, rectOf(c.box)));

  // ---- arrows between boxes
  const router = new Router(solid.flatMap((p) => (p.name ? [p.box, p.name] : [p.box])));
  comps.forEach((c) => c.heading && router.addSoft(c.heading, 130));
  const sideways = scene.nodes.some((n) => n.shape === "membrane" && n.orient === "vertical");
  const drawn = new Map<string, Drawn>();
  const direct = scene.edges.filter((e) => byId.has(e.from) && byId.has(e.to));
  const attached = scene.edges.filter((e) => !byId.has(e.from) || !byId.has(e.to));
  const labels = new Map<string, NonNullable<Drawn["label"]>>();
  // Keep the space the layout set aside for each label
  for (const e of direct) if (e.label && e.labelAt) router.addSoft(labelRect(labelSize(e.label), px(e.labelAt)), 60);

  const reach = (e: SceneEdge): number => {
    const [a, b] = [mid(byId.get(e.from)!.box), mid(byId.get(e.to)!.box)];
    // Steps with a kept column first, then short arrows
    return Math.hypot(a[0] - b[0], a[1] - b[1]) + (e.via ? -2000 : 0);
  };
  const keysOf = (e: SceneEdge) => {
    const look = `${e.type === "inhibit" ? "stop" : "go"}${isWeak(e) ? "~" : ""}${e.color ?? ""}`;
    return [`from ${e.from} ${look}`, `to ${e.to} ${look}`];
  };
  const connect = (e: SceneEdge) => {
    const a = byId.get(e.from)!;
    const b = byId.get(e.to)!;
    const via = (e.via ?? []).map(px);
    let pts: Pt[] | null = null;
    let d = "";
    if (a === b) {
      const x = a.box.x + a.box.w;
      pts = [[x + 2, a.box.y + a.box.h * 0.3], [x + 30, a.box.y + a.box.h * 0.3], [x + 30, a.box.y + a.box.h * 0.75], [x + 4, a.box.y + a.box.h * 0.75]];
    } else if (e.curve && via.length) {
      // Centre to centre along the curve, then only the part between the two boxes
      const whole = spline([mid(a.box), ...via, mid(b.box)]).samples;
      const outside = (p: Pt, r: Rect, by: number) => p[0] < r.x - by || p[0] > r.x + r.w + by || p[1] < r.y - by || p[1] > r.y + r.h + by;
      const start = whole.findIndex((p) => outside(p, a.all, 2));
      const end = whole.findIndex((p, i) => i > start && !outside(p, b.all, 5));
      const cut = whole.slice(Math.max(0, start), end < 0 ? undefined : end);
      pts = cut.length > 1 ? cut : [outline(a.all, mid(b.box), 3), outline(b.all, mid(a.box), 5)];
      d = spline(pts.filter((_p, i) => i % 6 === 0 || i === pts!.length - 1)).d;
    } else {
      const ignore = [a, b].flatMap((p) => (p.name ? [p.box, p.name] : [p.box]));
      const aim = via.map((v) => v[0]);
      pts = router.route({ starts: ports(a, b, sideways, true, aim), ends: ports(b, a, sideways, false, aim), via, keys: keysOf(e), ignore });
      if (!pts) {
        pts = [outline(a.all, mid(b.box), 2), outline(b.all, mid(a.box), 4)];
        issues.push({ kind: "edge_crosses_node", severity: "high", ids: [e.id], message: `Edge ${e.id} (${e.from} → ${e.to}) has no clear way round — spread the boxes out.` });
      }
    }
    if (!d) router.commit(pts, keysOf(e));
    drawn.set(e.id, { e, pts, d });
  };

  // ---- labels
  /** How much a label here would cover. Stops counting at `enough`. */
  const busy = (r: Rect, own: Drawn, enough = Infinity): number => {
    let score = 0;
    for (const p of solid) if (rectsOverlap(r, p.box) || (p.name && rectsOverlap(r, p.name))) score += 200;
    for (const [id, l] of labels) if (id !== own.e.id && rectsOverlap(r, l.rect)) score += 200;
    for (const c of comps) if (c.heading && rectsOverlap(r, c.heading)) score += 60;
    for (const g of drawn.values()) {
      if (score >= enough) break;
      if (polylineHitsRect(g.pts, r, g === own ? -2 : 1)) score += 90;
    }
    return score;
  };
  const place = (g: Drawn) => {
    if (!g.e.label) return;
    const size = labelSize(g.e.label);
    const spots: { c: Pt; cost: number; on?: Pt }[] = [];
    if (g.e.labelAt) spots.push({ c: px(g.e.labelAt), cost: -40 });
    const half: Pt = [size.w / 2, size.h / 2];
    const total = polyLength(g.pts) || 1;
    let before = 0;
    for (let i = 1; i < g.pts.length; i++) {
      const [a, b] = [g.pts[i - 1], g.pts[i]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const flat = Math.abs(b[1] - a[1]) < Math.abs(b[0] - a[0]);
      for (const t of g.d ? [0.5] : [0.5, 0.3, 0.7, 0.15, 0.85]) {
        const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const along = Math.abs((before + len * t) / total - 0.5) * 30;
        // Text longer than a level arrow would hang over its ends
        const tight = flat && !g.d ? Math.max(0, size.w - len + 14) * 0.6 : 0;
        for (const side of [1, -1]) {
          const off = 5;
          const c: Pt = flat ? [p[0], p[1] - side * (half[1] + off)] : [p[0] + side * (half[0] + off), p[1]];
          spots.push({ c, cost: along + tight + (side < 0 ? 3 : 0), on: p });
        }
      }
      before += len;
    }
    let best: { rect: Rect; score: number; clash: number } | null = null;
    const others = [...drawn.values()].filter((o) => o !== g);
    for (const s of spots.sort((a, b) => a.cost - b.cost)) {
      if (best && s.cost >= best.score) break;
      const rect = labelRect(size, s.c);
      const clash = busy(rect, g, best ? best.score - s.cost : undefined);
      // Beside a stretch two arrows share, a label could belong to either
      const { on } = s;
      const shared = on && others.some((o) => polylineHitsRect(o.pts, { x: on[0] - 1, y: on[1] - 1, w: 2, h: 2 }, 0)) ? 45 : 0;
      const score = clash + s.cost + shared;
      if (!best || score < best.score) best = { rect, score, clash };
    }
    if (!best) return;
    if (best.clash >= 90) issues.push({ kind: "edge_label_overlap", severity: "medium", ids: [g.e.id], message: `Label "${g.e.label.slice(0, 32)}" on edge ${g.e.id} overlaps another element — add more spacing around ${g.e.from} → ${g.e.to}.` });
    const label = { rect: best.rect, lines: size.lines, bold: size.bold, clash: best.clash > 0 };
    labels.set(g.e.id, label);
    g.label = label;
    router.addWall(best.rect);
  };

  // ---- arrows that act on another arrow (a drug on a step, a cofactor feeding a reaction)
  const used: Pt[] = [];
  const actsOnName = (e: SceneEdge) => e.type === "inhibit" || isDrug(byId.get(e.from)?.n.role);
  const hooks = (target: Drawn, from: Pt, leaving: boolean, act: SceneEdge): Port[] => {
    const out: Port[] = [];
    const add = (p: Pt, inward: Pt, cost: number) => {
      const crowd = used.reduce((s, u) => s + Math.max(0, 15 - Math.hypot(u[0] - p[0], u[1] - p[1])) * 9, 0);
      out.push({ p, dir: leaving ? ([-inward[0], -inward[1]] as Pt) : inward, cost: cost + crowd });
    };
    const onto = (r: Rect, gap: number, cost: number) => {
      for (const t of [0.5, 0.25, 0.75, clamp((from[1] - r.y) / r.h, 0.12, 0.88)]) {
        const y = r.y + r.h * t;
        add([r.x - gap, y], [1, 0], cost + Math.abs(t - 0.5) * 8);
        add([r.x + r.w + gap, y], [-1, 0], cost + Math.abs(t - 0.5) * 8);
      }
      add([r.x + r.w / 2, r.y - gap], [0, 1], cost + 24);
      add([r.x + r.w / 2, r.y + r.h + gap], [0, -1], cost + 24);
    };
    // A drug may stop at the enzyme's printed name, which is what it really acts on
    if (!leaving && actsOnName(act)) {
      if (target.label) onto(target.label.rect, 4, 0);
      for (const p of placed) if (p.opts.docked && p.n.id !== act.from && scene.edges.some((x) => x.from === p.n.id && x.to === target.e.id)) onto(p.box, 4, 0);
    }
    const gap = leaving ? 0 : 3;
    if (target.d) {
      for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
        const { p } = pointAlong(target.pts, t);
        for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Pt[]) add([p[0] - dir[0] * gap, p[1] - dir[1] * gap], dir, Math.abs(t - 0.5) * 60);
      }
      return out;
    }
    for (let i = 1; i < target.pts.length; i++) {
      const [a, b] = [target.pts[i - 1], target.pts[i]];
      const axis = Math.abs(a[1] - b[1]) < 0.1 ? 0 : 1;
      const lo = Math.min(a[axis], b[axis]);
      const hi = Math.max(a[axis], b[axis]);
      const tip = i === target.pts.length - 1 ? b[axis] : NaN;
      const [from0, to0] = [lo + (Math.abs(tip - lo) < 0.1 ? 17 : 9), hi - (Math.abs(tip - hi) < 0.1 ? 17 : 9)];
      if (to0 < from0) continue;
      const spots = new Set([(from0 + to0) / 2, clamp(from[axis], from0, to0), from0 + (to0 - from0) * 0.25, from0 + (to0 - from0) * 0.75]);
      for (const v of spots)
        for (const s of [1, -1]) {
          const p: Pt = axis ? [a[0] - s * gap, v] : [v, a[1] - s * gap];
          add(p, axis ? [s, 0] : [0, s], 6 + Math.abs(v - (from0 + to0) / 2) * 0.1);
        }
    }
    return out;
  };
  const anchorY = (id: string) => mid(byId.get(id)?.box ?? { x: 0, y: 0, w: 0, h: 0 })[1];
  const attach = (e: SceneEdge) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    const target = drawn.get(a ? e.to : e.from);
    if (!target || (!a && !b)) {
      warnings.push(`Arrow ${e.id} could not be drawn.`);
      return;
    }
    const middle = target.label && actsOnName(e) ? mid(target.label.rect) : pointAlong(target.pts, 0.5).p;
    const spot: Rect = { x: middle[0] - 1, y: middle[1] - 1, w: 2, h: 2 };
    const node = (a ?? b)!;
    const ignore = node.name ? [node.box, node.name] : [node.box];
    if (target.label && actsOnName(e)) ignore.push(target.label.rect);
    for (const p of placed) if (p.opts.docked && p !== node && scene.edges.some((x) => x.from === p.n.id && x.to === target.e.id)) ignore.push(p.box);
    const level = sideways || Math.abs(mid(node.box)[1] - middle[1]) < 60;
    const nodePorts = ports(node, spot, level, !!a);
    const edgePorts = hooks(target, mid(node.box), !a, e);
    const keys = [`${e.id}`, `${a ? "from" : "to"} ${node.n.id} act`];
    let pts = router.route({ starts: a ? nodePorts : edgePorts, ends: a ? edgePorts : nodePorts, keys, ignore });
    if (!pts) {
      pts = [outline(node.all, middle, 3), middle];
      if (!a) pts.reverse();
      issues.push({ kind: "edge_crosses_node", severity: "medium", ids: [e.id], message: `Edge ${e.id} (${e.from} → ${e.to}) has no clear way round — spread the boxes out.` });
    }
    used.push(a ? pts[pts.length - 1] : pts[0]);
    router.commit(pts, keys);
    const g: Drawn = { e, pts, d: "" };
    drawn.set(e.id, g);
    place(g);
  };

  // Main steps first, then what is docked to them, and feedback last: it has the whole page to find a way round
  const returns = (e: SceneEdge) => !(e.curve && e.via) && (isWeak(e) || (!sideways && mid(byId.get(e.to)!.box)[1] < mid(byId.get(e.from)!.box)[1] - 30));
  const later = new Set(direct.filter(returns).map((e) => e.id));
  for (const second of [false, true]) {
    const steps = direct.filter((e) => later.has(e.id) === second).sort((a, b) => reach(a) - reach(b));
    steps.forEach(connect);
    steps.map((e) => drawn.get(e.id)!).sort((a, b) => Number(!!b.e.labelAt) - Number(!!a.e.labelAt)).forEach(place);
    const target = (e: SceneEdge) => (byId.has(e.from) ? e.to : e.from);
    attached
      .filter((e) => (isWeak(e) || later.has(target(e))) === second)
      .sort((a, b) => anchorY(a.from) - anchorY(b.from))
      .forEach(attach);
  }

  // ---- checks
  for (const g of drawn.values()) {
    if (polyLength(g.pts) < 7) issues.push({ kind: "degenerate_edge", severity: "medium", ids: [g.e.id], message: `Edge ${g.e.id} (${g.e.from} → ${g.e.to}) is almost zero-length — separate its endpoints.` });
    const hit = solid.find((p) => p.n.id !== g.e.from && p.n.id !== g.e.to && polylineHitsRect(g.pts, { x: p.all.x + 3, y: p.all.y + 3, w: Math.max(0, p.all.w - 6), h: Math.max(0, p.all.h - 6) }, 0) && polylineHitsRect(g.pts, p.box, -3));
    if (hit) issues.push({ kind: "edge_crosses_node", severity: "high", ids: [g.e.id, hit.n.id], message: `Edge ${g.e.id} (${g.e.from} → ${g.e.to}) crosses node ${hit.n.id} — move one of them.` });
  }

  // ---- drawing
  const markers = new Map<string, string>();
  const marker = (kind: "arrow" | "block", color: string, size: number): string => {
    const id = `pl-${kind}-${size}-${color.replace(/[^a-z0-9]/gi, "")}`;
    markers.set(
      id,
      kind === "arrow"
        ? arrowMarker(id, color, size)
        : `<marker id="${id}" viewBox="0 0 6 16" refX="3" refY="8" markerWidth="6" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto"><path d="M3 1.4 V14.6" stroke="${color}" stroke-width="2.8" stroke-linecap="round"/></marker>`,
    );
    return `url(#${id})`;
  };
  const limitingEdges = new Set(scene.nodes.filter((n) => n.role === "ratelimiting").flatMap((n) => scene.edges.filter((e) => e.from === n.id && edgeIds.has(e.to) && e.type !== "inhibit").map((e) => e.to)));
  const marks: string[] = [];
  const strokes = new Map<string, { under: string; over: string }>();
  for (const g of drawn.values()) {
    const { e } = g;
    const from = byId.get(e.from)?.n;
    const color =
      e.color ??
      (e.type === "inhibit"
        ? isDisease(from?.role)
          ? CARD_STYLES.deficiency.stroke
          : CARD_STYLES.inhibitor.stroke
        : e.sign === "+" || (from && plateOptions(from, scene.edges, edgeIds).activates)
          ? CARD_STYLES.activator.stroke
          : limitingEdges.has(e.id)
            ? AMBER
            : LINE);
    const width = e.width ?? (e.type === "inhibit" || !byId.has(e.to) || isWeak(e) ? 2 : limitingEdges.has(e.id) ? 3.4 : 2.4);
    const d = g.d || roundedPath(simplify(g.pts), 11);
    const dash = e.type === "dotted" ? ' stroke-dasharray="1.5 5"' : isWeak(e) ? ' stroke-dasharray="7 5"' : "";
    const head = e.type === "line" || (e.type === "dotted" && !e.sign) ? "" : ` marker-end="${marker(e.type === "inhibit" ? "block" : "arrow", color, e.type === "inhibit" ? 16 : limitingEdges.has(e.id) ? 16 : 12)}"`;
    const tail = e.type === "both" || e.type === "reversible" ? ` marker-start="${marker("arrow", color, 12)}"` : "";
    const key = `${e.from} ${color}`;
    const group = strokes.get(key) ?? { under: "", over: "" };
    // A pale edge under each arrow shows which one passes over the other where they cross
    group.under += `<path d="${d}" fill="none" stroke="#ffffff" stroke-opacity="0.9" stroke-width="${f(width + 4.5)}" stroke-linejoin="round"/>`;
    group.over += `<path data-id="${escXml(e.id)}" d="${d}" fill="none" stroke="${color}" stroke-width="${f(width)}" stroke-linejoin="round" stroke-linecap="${e.type === "dotted" ? "round" : "butt"}"${dash}${tail}${head}/>`;
    strokes.set(key, group);
    if (g.label) {
      const { rect, lines, bold, clash } = g.label;
      const ink = e.color ?? (e.type === "inhibit" ? CARD_STYLES.inhibitor.text : bold ? "#1d4f91" : "#3b4a5c");
      marks.push(
        (clash ? `<rect x="${f(rect.x)}" y="${f(rect.y)}" width="${f(rect.w)}" height="${f(rect.h)}" rx="4" fill="#ffffff" fill-opacity="0.92"/>` : "") +
          `<text font-size="${LABEL_SIZE}" font-weight="${bold ? 700 : 600}" text-anchor="middle" fill="${ink}"${e.italic ? ' font-style="italic"' : ""}>${lines.map((l, i) => `<tspan x="${f(rect.x + rect.w / 2)}" y="${f(rect.y + 2 + (i + 0.5) * 16.5 + LABEL_SIZE * 0.35)}">${escXml(l)}</tspan>`).join("")}</text>`,
      );
    }
    if (e.sign) {
      const spot = [0.5, 0.62, 0.38, 0.75, 0.25].map((t) => pointAlong(g.pts, t).p).find(([x, y]) => {
        const r = { x: x - 9, y: y - 9, w: 18, h: 18 };
        return !solid.some((p) => rectsOverlap(r, p.all)) && ![...labels.values()].some((l) => rectsOverlap(r, l.rect)) && ![...drawn.values()].some((o) => o !== g && polylineHitsRect(o.pts, r, 0));
      });
      if (spot) marks.push(`<circle cx="${f(spot[0])}" cy="${f(spot[1])}" r="8" fill="#ffffff" stroke="${color}" stroke-width="1.6"/><path d="${e.sign === "+" ? "M-4,0 H4 M0,-4 V4" : "M-4,0 H4"}" transform="translate(${f(spot[0])} ${f(spot[1])})" stroke="${color}" stroke-width="2" stroke-linecap="round" fill="none"/>`);
    }
  }

  const legend = legendSvg(scene, placed);
  const back: string[] = [];
  const front: string[] = [];
  const extents: Rect[] = [...placed.map((p) => p.all), ...comps.map((c) => c.rect), ...[...labels.values()].map((l) => l.rect), ...(legend ? [legend.rect] : [])];
  for (const g of drawn.values()) for (const p of g.pts) extents.push({ x: p[0], y: p[1], w: 0, h: 0 });
  for (const s of scene.shapes) {
    if (!s.box || (s.kind !== "rect" && s.kind !== "ellipse")) continue;
    const r = rectOf(s.box);
    extents.push(r);
    (s.layer === "front" ? front : back).push(basicShapeSvg(s.kind, r, s.fill ?? "none", s.stroke ?? "#8b9bb0", s.width ?? 1.6));
  }
  if (!extents.length) extents.push({ x: 0, y: 0, w: scene.canvas.w, h: scene.canvas.h });
  const M = 26;
  const x0 = Math.floor(Math.min(...extents.map((r) => r.x)) - M);
  const y0 = Math.floor(Math.min(...extents.map((r) => r.y)) - M + 6);
  const width = Math.ceil(Math.max(...extents.map((r) => r.x + r.w)) + M - x0);
  const height = Math.ceil(Math.max(...extents.map((r) => r.y + r.h)) + M - y0);

  const groups = [...strokes.values()];
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${width} ${height}" width="${width}" height="${height}" font-family="Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif">`,
    scene.title ? `<title>${escXml(scene.title)}</title>` : "",
    `<defs>${[...markers.values()].join("")}</defs>`,
    `<rect x="${x0}" y="${y0}" width="${width}" height="${height}" fill="#ffffff"/>`,
    `<g>${comps.map((c) => c.svg).join("")}</g>`,
    back.length ? `<g>${back.join("")}</g>` : "",
    `<g>${placed.filter((p) => p.n.shape === "membrane").map((p) => membraneSvg(p.n, p.box)).join("")}</g>`,
    `<g>${groups.map((g) => g.under + g.over).join("")}</g>`,
    `<g>${placed.filter((p) => p.n.shape !== "membrane").map((p) => drawPlateNode(p.n, p.box, p.opts)).join("")}</g>`,
    front.length ? `<g>${front.join("")}</g>` : "",
    `<g>${comps.map((c) => c.label).join("")}${marks.join("")}${legend?.svg ?? ""}</g>`,
    `</svg>`,
  ].join("");
  return { svg, width, height, warnings, audit: { issues, ok: !issues.some((i) => i.severity === "high") } };
}

const labelRect = (size: { w: number; h: number }, c: Pt): Rect => ({ x: c[0] - size.w / 2, y: c[1] - size.h / 2, w: size.w, h: size.h });

function nested(a: Rect, b: Rect): boolean {
  const inside = (o: Rect, i: Rect) => i.x >= o.x - 2 && i.y >= o.y - 2 && i.x + i.w <= o.x + o.w + 2 && i.y + i.h <= o.y + o.h + 2;
  return inside(a, b) || inside(b, a);
}

/** Moves boxes that collide after an edit apart along the shorter way. A fresh layout has nothing to move. */
function separate(items: Placed[], settle: (p: Placed) => void, gap = 12) {
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const [a, b] = [items[i], items[j]];
        const w = Math.min(a.all.x + a.all.w, b.all.x + b.all.w) - Math.max(a.all.x, b.all.x);
        const h = Math.min(a.all.y + a.all.h, b.all.y + b.all.h) - Math.max(a.all.y, b.all.y);
        if (w <= 1 || h <= 1 || nested(a.all, b.all)) continue;
        moved = true;
        const k = w < h ? 0 : 1;
        const by = ((k ? h : w) + gap) / 2;
        const sign = mid(a.all)[k] <= mid(b.all)[k] ? -1 : 1;
        const axis = k ? "y" : "x";
        a.box = { ...a.box, [axis]: a.box[axis] + sign * by };
        b.box = { ...b.box, [axis]: b.box[axis] - sign * by };
        settle(a);
        settle(b);
      }
    if (!moved) return;
  }
}

function compartment(c: SceneCompartment, rect: Rect): { svg: string; label: string; rect: Rect; heading?: Rect } {
  if (c.id === "_pearls") {
    const label = `<text x="${f(rect.x + 20)}" y="${f(rect.y + 27)}" font-size="12" font-weight="800" letter-spacing="1.4" fill="#17756c">${escXml((c.label ?? "").toUpperCase())}</text>`;
    return { svg: `<g data-id="${escXml(c.id)}"><rect x="${f(rect.x)}" y="${f(rect.y)}" width="${f(rect.w)}" height="${f(rect.h)}" rx="16" fill="#f5f8fa"/></g>`, label, rect };
  }
  const kind = compartmentKind(c.label ?? "");
  const st = COMP_STYLES[kind ?? "other"];
  const fill = c.fill ?? st.fill;
  const stroke = c.stroke ?? st.stroke;
  const attrs = `fill="${c.style === "none" ? "none" : fill}" stroke="${c.style === "none" ? "none" : stroke}"`;
  const folds = kind === "mitochondria" && rect.w > 150 && rect.h > 150;
  let svg =
    c.shape === "ellipse"
      ? `<ellipse cx="${f(rect.x + rect.w / 2)}" cy="${f(rect.y + rect.h / 2)}" rx="${f(rect.w / 2)}" ry="${f(rect.h / 2)}" ${attrs} stroke-width="1.7"/>`
      : `<rect x="${f(rect.x)}" y="${f(rect.y)}" width="${f(rect.w)}" height="${f(rect.h)}" rx="22" ${attrs} stroke-width="${folds || c.style === "double" ? 2.2 : 1.7}"/>`;
  if (folds) svg += cristae(rect, stroke);
  if (!c.label) return { svg: `<g data-id="${escXml(c.id)}">${svg}</g>`, label: "", rect };
  const data = { id: c.id, label: c.label, kind: kind ?? ("other" as const) };
  const x = rect.x + (folds ? 38 : 18);
  const room = rect.w - (folds ? 76 : 36);
  const w = compartmentLabel(data).w;
  const color = c.color ?? (c.stroke && !kind ? c.stroke : undefined);
  let label = drawCompartmentLabel(data, x, rect.y + 27);
  if (color) label = label.replace(/ fill="[^"]*"/, ` fill="${color}"`);
  // A heading longer than its compartment is condensed rather than left to run into the next one
  if (w > room) label = `<g transform="translate(${f(x)} 0) scale(${f(Math.max(0.6, room / w))} 1) translate(${f(-x)} 0)">${label}</g>`;
  return { svg: `<g data-id="${escXml(c.id)}">${svg}</g>`, label, rect, heading: { x, y: rect.y + 12, w: Math.min(w, room), h: 20 } };
}

function membraneSvg(n: SceneNode, r: Rect): string {
  const vertical = n.orient === "vertical";
  const [head, tail] = [n.stroke ?? "#d98a2b", "#ecc58f"];
  const len = vertical ? r.h : r.w;
  const thick = vertical ? r.w : r.h;
  const count = Math.max(2, Math.round(len / 7.4));
  const step = len / count;
  const R = 3.1;
  const at = (along: number, across: number): Pt => (vertical ? [r.x + across, r.y + along] : [r.x + along, r.y + across]);
  let tails = "";
  let heads = "";
  for (let i = 0; i < count; i++) {
    const s = (i + 0.5) * step;
    for (const side of [0, 1]) {
      const y0 = side ? thick - R : R;
      const y1 = side ? thick / 2 + 0.8 : thick / 2 - 0.8;
      for (const k of [-1.3, 1.3]) {
        const [a, b] = [at(s + k, y0), at(s + k, y1)];
        tails += `M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}`;
      }
      const c = at(s, y0);
      heads += `<circle cx="${f(c[0])}" cy="${f(c[1])}" r="${R}"/>`;
    }
  }
  return `<g data-id="${escXml(n.id)}"><rect x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" fill="#fffaf2"/><path d="${tails}" stroke="${tail}" stroke-width="1.1" fill="none"/><g fill="${head}">${heads}</g></g>`;
}

function legendSvg(scene: DiagramScene, placed: Placed[]): { svg: string; rect: Rect } | null {
  const items = plateLegend(scene.nodes, scene.edges);
  const heading = placed.filter((p) => p.n.id === "_title" || p.n.id === "_subtitle");
  if (!items.length || !heading.length) return null;
  const x0 = Math.min(...heading.map((p) => p.box.x));
  const y = Math.max(...heading.map((p) => p.box.y + p.box.h)) + 22;
  let x = x0;
  let svg = "";
  for (const item of items) {
    if (item.kind === "limiting") svg += `<path d="M${f(x)} ${f(y - 4.5)} h20" stroke="${AMBER}" stroke-width="3.4"/><path d="M${f(x + 17)} ${f(y - 10)} l10 5.5 l-10 5.5 z" fill="${AMBER}"/>`;
    else {
      const st = CARD_STYLES[item.kind];
      svg += `<circle cx="${f(x + 9)}" cy="${f(y - 4.5)}" r="8.5" fill="${st.stroke}"/><path d="${st.icon}" transform="translate(${f(x + 9)} ${f(y - 4.5)})" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>`;
    }
    const tx = x + (item.kind === "limiting" ? 35 : 24);
    svg += `<text x="${f(tx)}" y="${f(y)}" font-size="13" font-weight="500" fill="#3b4a5c">${escXml(item.label)}</text>`;
    x = tx + Math.ceil(measureStr(item.label, 13)) + 24;
  }
  return { svg, rect: { x: x0, y: y - 14, w: x - x0 - 24, h: 20 } };
}
