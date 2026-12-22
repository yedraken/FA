// Turns a plan (what is in the diagram and what acts on what, no coordinates) into a placed scene.
//   1. pathway           cascades and flowcharts, with compartments as lanes
//   2. cycle             a ring of steps, with everything else around it
//   3. epithelial_cell   lumen | apical membrane | cell | basolateral membrane | blood
//   4. comparison_panels side-by-side panels
//   5. synapse           stacked bands with the flow running down through them
//   6. composite         a quantitative graph beside its mechanism
// Drugs, cofactors, diseases and enzyme names are docked beside the exact step they act on, and svgFlowLayout.ts
// keeps room for them. svgPlate.ts then routes the arrows and draws the result.

import { normalizeGraphSpec } from "./graphEngine";
import type { GraphSpec } from "./graphTypes";
import { compartmentLabel } from "./pathwayStyle";
import { layoutFlow, rankNodes, spread, type FlowEdge, type FlowNode, type FlowOptions, type FlowResult } from "./svgFlowLayout";
import { compartmentKind, labelSize, LEGEND_H, plateLegend, plateOptions } from "./svgPlate";
import { isCofactor, isDisease, isDrug, isEnzyme, plateArt } from "./svgPlateArt";
import {
  normalizeScene,
  safeColor,
  toEdgeType,
  toNodeShape,
  type Box,
  type CompartmentStyle,
  type DiagramScene,
  type EdgeType,
  type LabelPos,
  type NodeBorder,
  type NodeOrient,
  type NodeShape,
  type Pt,
  type SceneEdge,
  type TextAlign,
} from "./svgScene";

export const DIAGRAM_ARCHETYPES = ["pathway", "cycle", "epithelial_cell", "comparison_panels", "synapse", "composite"] as const;
export type DiagramArchetype = (typeof DIAGRAM_ARCHETYPES)[number];

export interface MedicalSpecCompartment {
  id: string;
  label: string;
  style?: CompartmentStyle;
  fill?: string;
  stroke?: string;
  zone?: "lumen" | "cell" | "blood" | "left" | "right" | "top" | "bottom" | "middle";
}

export interface MedicalSpecNode {
  id: string;
  text: string;
  role?: string;
  shape?: NodeShape;
  compartment?: string;
  placement?: string;
  border?: NodeBorder;
  badge?: string;
  fill?: string;
  stroke?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  align?: TextAlign;
  rotate?: number;
  orient?: NodeOrient;
  pos?: LabelPos;
  graph?: GraphSpec;
}

export interface MedicalSpecEdge {
  id: string;
  from: string;
  to: string;
  type?: EdgeType;
  label?: string;
  sign?: "+" | "-";
  dashed?: boolean;
  curve?: boolean;
  color?: string;
  at?: number;
}

export interface MedicalDiagramSpec {
  title: string;
  subtitle?: string;
  archetype: DiagramArchetype;
  compartments: MedicalSpecCompartment[];
  nodes: MedicalSpecNode[];
  edges: MedicalSpecEdge[];
}

const COMPACT = (s: string) => s.toLowerCase().replace(/[\s_\-/]+/g, "");

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
}

function toArchetype(v: unknown): DiagramArchetype {
  const k = COMPACT(str(v));
  if (/cycle|ring|loop/.test(k)) return "cycle";
  if (/epithelial|membrane|transport|nephron|parietal|thyroid|tubul/.test(k)) return "epithelial_cell";
  if (/comparison|panel|sidebyside|table|column|versus|vs/.test(k)) return "comparison_panels";
  if (/synapse|nmj|cleft|junction|immun/.test(k)) return "synapse";
  if (/composite|graph|curve|plot|waveform/.test(k)) return "composite";
  return "pathway";
}

/**
 * Parses a coordinate-free MedicalDiagramSpec returned by Stage 1 planning.
 * Returns null if the object already has explicit coordinate boxes (so direct DiagramScene JSON still works).
 */
export function parseMedicalDiagramSpec(raw: unknown): MedicalDiagramSpec | null {
  const src = obj(raw);
  if (!src) return null;
  const rawNodes = Array.isArray(src.nodes) ? src.nodes : [];
  if (!rawNodes.length) return null;
  // If most nodes already carry explicit [x0, y0, x1, y1] boxes and no archetype is specified, treat as raw DiagramScene
  const boxedCount = rawNodes.filter((n) => {
    const o = obj(n);
    return o && (Array.isArray(o.box) || Array.isArray(o.bbox) || (o.x0 != null && o.x1 != null));
  }).length;
  if (boxedCount > rawNodes.length * 0.5 && src.archetype == null) return null;

  const compartments: MedicalSpecCompartment[] = (Array.isArray(src.compartments) ? src.compartments : [])
    .map((c, i): MedicalSpecCompartment | null => {
      const o = obj(c);
      if (!o) return null;
      const id = str(o.id).trim() || `c${i + 1}`;
      const label = str(o.label ?? o.name ?? o.text).trim();
      const zoneK = COMPACT(str(o.zone));
      const zone: MedicalSpecCompartment["zone"] =
        zoneK === "lumen" || zoneK === "apical"
          ? "lumen"
          : zoneK === "blood" || zoneK === "interstitium" || zoneK === "capillary" || zoneK === "basolateral"
            ? "blood"
            : zoneK === "cell" || zoneK === "cytosol" || zoneK === "intracellular"
              ? "cell"
              : zoneK === "left" || zoneK === "right" || zoneK === "top" || zoneK === "bottom" || zoneK === "middle"
                ? zoneK
                : undefined;
      return {
        id,
        label: label || id,
        style: str(o.style) ? (str(o.style) as CompartmentStyle) : undefined,
        fill: safeColor(o.fill),
        stroke: safeColor(o.stroke),
        ...(zone ? { zone } : {}),
      };
    })
    .filter((x): x is MedicalSpecCompartment => !!x);

  const nodes: MedicalSpecNode[] = rawNodes
    .map((n, i): MedicalSpecNode | null => {
      const o = obj(n);
      if (!o) return null;
      const id = str(o.id).trim() || `n${i + 1}`;
      const text = str(o.text ?? o.label ?? o.name).replace(/\\n/g, "\n").trim();
      const graph = o.graph != null ? normalizeGraphSpec(o.graph) : null;
      if (!text && !graph && !o.shape) return null;
      const role = COMPACT(str(o.role)) || undefined;
      const shape = graph ? "graph" : o.shape != null ? toNodeShape(o.shape) : defaultShapeForRole(role);
      const borderK = COMPACT(str(o.border ?? o.borderStyle));
      const border: NodeBorder | undefined =
        borderK === "double" || role === "ratelimiting" ? "double" : borderK === "dashed" ? "dashed" : borderK === "solid" ? "solid" : undefined;
      const badge = str(o.badge ?? o.tag).trim().slice(0, 18) || (role === "ratelimiting" ? "RLS" : undefined);
      return {
        id,
        text,
        role,
        shape,
        compartment: str(o.compartment ?? o.region ?? o.panel).trim() || undefined,
        placement: COMPACT(str(o.placement ?? o.zone ?? o.slot)) || undefined,
        border,
        badge,
        fill: safeColor(o.fill),
        stroke: safeColor(o.stroke),
        color: safeColor(o.color ?? o.textColor),
        bold: o.bold === true || undefined,
        italic: o.italic === true || role === "disease" || role === "deficiency" || undefined,
        align: str(o.align) === "left" || str(o.align) === "right" || str(o.align) === "center" ? (str(o.align) as TextAlign) : undefined,
        rotate: typeof o.rotate === "number" ? o.rotate : undefined,
        orient: str(o.orient) === "vertical" || str(o.orient) === "horizontal" ? (str(o.orient) as NodeOrient) : undefined,
        pos: str(o.pos) ? (str(o.pos) as LabelPos) : undefined,
        ...(graph ? { graph } : {}),
      };
    })
    .filter((x): x is MedicalSpecNode => !!x);

  if (!nodes.length) return null;
  // Models sometimes name the compartment instead of giving its id
  const compId = new Map(compartments.flatMap((c) => [[COMPACT(c.label), c.id], [COMPACT(c.id), c.id]]));
  for (const n of nodes) if (n.compartment) n.compartment = compId.get(COMPACT(n.compartment)) ?? n.compartment;

  const edges: MedicalSpecEdge[] = (Array.isArray(src.edges) ? src.edges : Array.isArray(src.arrows) ? src.arrows : [])
    .map((e, i): MedicalSpecEdge | null => {
      const o = obj(e);
      if (!o) return null;
      const from = str(o.from ?? o.source ?? o.start).trim();
      const to = str(o.to ?? o.target ?? o.end).trim();
      if (!from || !to) return null;
      const rawType = o.type ?? o.kind ?? o.style;
      const type = toEdgeType(rawType);
      const dashed = o.dashed === true || /^(--\||-\.-\|)$/.test(str(rawType).trim()) || /feedbackinhibit|dashedinhibit/i.test(COMPACT(str(rawType))) || undefined;
      const signRaw = str(o.sign).trim();
      const sign: "+" | "-" | undefined =
        signRaw === "+" || signRaw === "⊕" || /^pos|stim|act/i.test(signRaw)
          ? "+"
          : signRaw === "-" || signRaw === "−" || signRaw === "⊖" || /^neg|inhib/i.test(signRaw)
            ? "-"
            : undefined;
      return {
        id: str(o.id).trim() || `e${i + 1}`,
        from,
        to,
        type,
        label: str(o.label ?? o.text).trim() || undefined,
        sign,
        dashed,
        curve: o.curve === true || o.curved === true || undefined,
        color: safeColor(o.color ?? o.stroke),
        at: typeof o.at === "number" ? o.at : undefined,
      };
    })
    .filter((x): x is MedicalSpecEdge => !!x);

  // Infer composite if any node carries a GraphSpec and archetype wasn't explicitly set
  const hasGraph = nodes.some((n) => n.shape === "graph" && n.graph);
  const archetype = src.archetype != null ? toArchetype(src.archetype) : hasGraph ? "composite" : "pathway";

  return {
    title: str(src.title).trim() || "Medical Diagram",
    subtitle: str(src.subtitle).trim() || undefined,
    archetype,
    compartments,
    nodes,
    edges,
  };
}

function defaultShapeForRole(role?: string): NodeShape {
  switch (role) {
    case "cofactor":
    case "vitamin":
    case "coenzyme":
      return "pill";
    case "channel":
      return "channel";
    case "transporter":
      return "transporter";
    case "pump":
      return "pump";
    case "receptor":
      return "receptor";
    case "gpcr":
      return "gpcr";
    case "graph":
      return "graph";
    default:
      return "rounded";
  }
}

// ---------------------------------------------------------------- What docks where

type SpecNode = MedicalSpecNode & { shape: NodeShape };
type SpecEdge = MedicalSpecEdge;

/** A drug, cofactor, disease or enzyme name placed beside what it acts on, with anything acting on it in turn. */
interface Dock {
  node: SpecNode;
  w: number;
  h: number;
  /** Space for the connecting line and its label */
  reach: number;
  kids: Dock[];
}
interface Docks {
  left: Dock[];
  right: Dock[];
}
interface Plan {
  nodes: SpecNode[];
  edges: SpecEdge[];
  /** Nodes that make up the flow itself */
  spine: SpecNode[];
  onNode: Map<string, Docks>;
  onEdge: Map<string, Docks & { name?: Dock }>;
}

const STACK = 9;
const REACH = 38;
const total = (d: Dock): number => d.w + d.reach + Math.max(0, ...d.kids.map(total));
const tall = (d: Dock): number => Math.max(d.h, stackHeight(d.kids));
const stackHeight = (list: Dock[]): number => list.reduce((s, d) => s + tall(d) + STACK, list.length ? -STACK : 0);
const stackWidth = (list: Dock[]): number => Math.max(0, ...list.map(total));
const isWeakEdge = (e: SpecEdge) => !!e.dashed || e.type === "dashed" || e.type === "dotted";

function planDocks(allNodes: SpecNode[], allEdges: SpecEdge[], spineOnly = false): Plan {
  const nodes = [...allNodes];
  let edges = allEdges.map((e) => ({ ...e }));
  const edgeIds = new Set(edges.map((e) => e.id));
  const ids = new Set(nodes.map((n) => n.id));
  const acts = (id: string) => edges.filter((e) => e.from === id && (ids.has(e.to) || edgeIds.has(e.to)));
  const gets = (id: string) => edges.filter((e) => e.to === id && (ids.has(e.from) || edgeIds.has(e.from)));
  const docked = new Set<string>();
  if (!spineOnly) {
    for (const n of nodes) {
      const out = acts(n.id);
      const inn = gets(n.id);
      const asked = ["inhibitor", "cofactor", "satellite", "disease"].includes(n.placement ?? "");
      const helper = asked || isDrug(n.role) || isCofactor(n.role);
      // A receptor that switches something off, and is itself acted on, is a step of its own
      if (inn.length && !helper && !isDisease(n.role) && !isEnzyme(n.role) && out.some((e) => ids.has(e.to))) continue;
      if (out.length ? out.every((e) => edgeIds.has(e.to) || e.type === "inhibit" || helper) : inn.length === 1 && edgeIds.has(inn[0].from)) docked.add(n.id);
    }
    // Something fed by the flow itself is part of the flow; a feedback arrow doesn't count
    for (let changed = true; changed; ) {
      changed = false;
      for (const id of docked) {
        if (acts(id).length && gets(id).some((e) => !docked.has(e.from) && !isWeakEdge(e))) {
          docked.delete(id);
          changed = true;
        }
      }
    }
    if (docked.size === nodes.length) docked.clear();
  }

  // One drug, two targets: print it at each one, as textbooks do, instead of drawing a long line across the page
  for (const n of [...nodes]) {
    if (!docked.has(n.id) || gets(n.id).length) continue;
    acts(n.id)
      .slice(1, 4)
      .forEach((e, i) => {
        const copy = { ...n, id: `${n.id}.${i + 2}` };
        nodes.push(copy);
        docked.add(copy.id);
        edges = edges.map((x) => (x.id === e.id ? { ...x, from: copy.id } : x));
      });
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edgeById = new Map(edges.map((e) => [e.id, e]));
  // An enzyme printed beside its step makes the same name on the arrow a repeat
  for (const e of edges) {
    const target = edgeById.get(e.to);
    const n = byId.get(e.from);
    if (target?.label && n && docked.has(n.id) && isEnzyme(n.role) && COMPACT(target.label) === COMPACT(n.text)) target.label = undefined;
  }

  const plan: Plan = { nodes, edges, spine: nodes.filter((n) => !docked.has(n.id)), onNode: new Map(), onEdge: new Map() };
  const dockOf = new Map<string, Dock>();
  for (const id of docked) {
    const node = byId.get(id)!;
    const art = plateArt(node, { ...plateOptions({ id, role: node.role }, edges as SceneEdge[], edgeIds), maxW: 206 });
    const link = acts(id)[0] ?? gets(id)[0];
    const label = link?.label ? labelSize(link.label, 110) : null;
    dockOf.set(id, { node, w: Math.max(art.w, art.name?.w ?? 0), h: art.h + (art.name ? art.name.h + 8 : 0), reach: Math.max(REACH, label ? label.w + 34 : 0), kids: [] });
  }
  const roots = plan.spine.map((n) => n.id);
  for (const [id, dock] of dockOf) {
    const link = acts(id)[0] ?? gets(id)[0];
    const other = link.from === id ? link.to : link.from;
    const parent = dockOf.get(other);
    if (parent && parent !== dock) {
      parent.kids.push(dock);
      continue;
    }
    const step = edgeById.get(other);
    const helps = link.type !== "inhibit" && !isDisease(dock.node.role) && !isDrug(dock.node.role);
    if (step && roots.includes(step.from) && roots.includes(step.to)) {
      const d = plan.onEdge.get(step.id) ?? { left: [], right: [] };
      if (isEnzyme(dock.node.role) && link.type !== "inhibit" && !d.name && !step.label) d.name = { ...dock, reach: 16 };
      else (helps ? d.left : d.right).push(dock);
      plan.onEdge.set(step.id, d);
      continue;
    }
    // Acting on a step that is itself docked: stand beside whichever end is part of the flow
    const nodeId = step ? (roots.includes(step.to) ? step.to : roots.includes(step.from) ? step.from : roots[0]) : other;
    const d = plan.onNode.get(nodeId) ?? { left: [], right: [] };
    (helps || d.left.length > d.right.length ? d.right : d.left).push(dock);
    plan.onNode.set(nodeId, d);
  }
  return plan;
}

/** Size of the space beside an arrow: name first, then what acts on it, cofactors on the other side. */
function edgeBlock(e: SpecEdge, docks?: Docks & { name?: Dock }): { left: number; right: number; h: number } | undefined {
  const label = e.label ? labelSize(e.label) : null;
  if (!label && !docks) return undefined;
  const nameW = label ? label.w + 10 : docks?.name ? docks.name.w + docks.name.reach : 0;
  const nameH = label?.h ?? (docks?.name ? tall(docks.name) : 0);
  const kids = docks?.name?.kids ?? [];
  const right = [...(docks?.right ?? []), ...kids];
  return {
    left: docks?.left.length ? stackWidth(docks.left) + 4 : 8,
    right: nameW + (right.length ? stackWidth(right) + (nameW ? 0 : 6) : 0) + 4,
    h: Math.max(nameH, stackHeight(right), stackHeight(docks?.left ?? []), 20),
  };
}

// ---------------------------------------------------------------- Building the scene

interface Canvas {
  comps: Record<string, unknown>[];
  nodes: Record<string, unknown>[];
  edges: Map<string, Record<string, unknown>>;
}

const boxAt = (cx: number, cy: number, w: number, h: number): Box => [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2].map((v) => Math.round(v * 10) / 10) as Box;

function putNode(c: Canvas, n: SpecNode, box: Box, extra: Record<string, unknown> = {}) {
  const { compartment: _c, placement: _p, ...rest } = n;
  void _c;
  void _p;
  c.nodes.push({ ...rest, box, ...extra });
}

const optionsFor = (plan: Plan) => {
  const edgeIds = new Set(plan.edges.map((e) => e.id));
  return (n: SpecNode) => plateOptions({ id: n.id, role: n.role }, plan.edges as SceneEdge[], edgeIds);
};

/** Stacks docks beside x, centred on y. dir: 1 = to the right, -1 = to the left. */
function putDocks(c: Canvas, list: Dock[], x: number, y: number, dir: 1 | -1) {
  let top = y - stackHeight(list) / 2;
  for (const d of list) {
    const h = tall(d);
    const cy = top + h / 2;
    const near = x + dir * d.reach;
    const cx = near + (dir * d.w) / 2;
    const art = plateArt(d.node);
    // Icons are placed by their picture; the name hangs below
    const box = art.name ? boxAt(cx, cy - (art.name.h + 8) / 2, art.w, art.h) : boxAt(cx, cy, d.w, d.h);
    putNode(c, d.node, box, dir < 0 && isEnzyme(d.node.role) ? { align: "right" } : {});
    putDocks(c, d.kids, near + dir * d.w, cy, dir);
    top += h + STACK;
  }
}

/** Places everything beside an arrow whose vertical line runs through (x, y). */
function putBlock(c: Canvas, e: SpecEdge, docks: (Docks & { name?: Dock }) | undefined, x: number, y: number) {
  const out = c.edges.get(e.id);
  let right = x + 6;
  if (e.label) {
    const size = labelSize(e.label);
    if (out) out.labelAt = [x + 6 + size.w / 2, y];
    right = x + 10 + size.w;
  }
  if (!docks) return;
  if (docks.name) {
    const { name } = docks;
    putDocks(c, [{ ...name, kids: [] }], x, y, 1);
    right = x + name.reach + name.w;
    putDocks(c, [...docks.right, ...name.kids], right, y, 1);
  } else putDocks(c, docks.right, right, y, 1);
  putDocks(c, docks.left, x - 2, y, -1);
}

interface Flowed {
  flow: FlowResult;
  plan: Plan;
  /** Widest a box in the flow was allowed to be */
  maxNode?: number;
}

/** Runs the layered layout for the flow of a plan, keeping room for everything docked to it. */
function flowPlan(plan: Plan, laneOf: (n: SpecNode) => number, opts: FlowOptions & { maxNode?: number } = {}): Flowed {
  const options = optionsFor(plan);
  const spine = new Set(plan.spine.map((n) => n.id));
  const edgeById = new Map(plan.edges.map((e) => [e.id, e]));
  const flowNodes = plan.spine.map((n): FlowNode => {
    const art = plateArt(n, { ...options(n), maxW: opts.maxNode });
    const docks = plan.onNode.get(n.id);
    const nameW = art.name ? art.name.w / 2 + 4 : 0;
    const [l, r] = [docks?.left ?? [], docks?.right ?? []];
    const beside = Math.max(stackHeight(l), stackHeight(r)) / 2;
    return {
      id: n.id,
      lane: laneOf(n),
      left: Math.max(nameW, art.w / 2 + stackWidth(l)),
      right: Math.max(nameW, art.w / 2 + stackWidth(r)),
      up: Math.max(art.h / 2, beside),
      down: Math.max(art.h / 2 + (art.name ? art.name.h + 9 : 0), beside),
    };
  });
  const flowEdges: FlowEdge[] = [];
  for (const e of plan.edges) {
    const weak = isWeakEdge(e) || e.type === "inhibit";
    if (spine.has(e.from) && spine.has(e.to)) {
      const block = edgeBlock(e, plan.onEdge.get(e.id));
      // Feedback from the flow needs somewhere to land above or below whatever is docked here
      if (block && plan.edges.some((x) => x.to === e.id && spine.has(x.from))) block.h += 44;
      flowEdges.push({ id: e.id, from: e.from, to: e.to, weak, block });
    }
    else if (spine.has(e.from) && edgeById.has(e.to)) {
      // Part of the flow acting on a step: goes on the row where that step starts
      const step = edgeById.get(e.to)!;
      if (spine.has(step.to) && step.to !== e.from) flowEdges.push({ id: e.id, from: e.from, to: step.to, weak });
    } else if (edgeById.has(e.from) && spine.has(e.to)) {
      const step = edgeById.get(e.from)!;
      if (spine.has(step.from) && step.from !== e.to) flowEdges.push({ id: e.id, from: step.from, to: e.to, weak });
    }
  }
  return { flow: layoutFlow(flowNodes, flowEdges, opts), plan, maxNode: opts.maxNode };
}

/** Writes a finished flow to the canvas at (dx, dy). */
function putFlow(c: Canvas, { flow, plan, maxNode }: Flowed, dx: number, dy: number) {
  const options = optionsFor(plan);
  for (const e of plan.edges) if (!c.edges.has(e.id)) c.edges.set(e.id, { ...e });
  for (const n of plan.spine) {
    const at = flow.nodes.get(n.id)!;
    const art = plateArt(n, { ...options(n), maxW: maxNode });
    const [x, y] = [at.x + dx, at.y + dy];
    putNode(c, n, boxAt(x, y, art.w, art.h));
    const docks = plan.onNode.get(n.id);
    if (docks) {
      putDocks(c, docks.left, x - art.w / 2, y, -1);
      putDocks(c, docks.right, x + art.w / 2, y, 1);
    }
  }
  for (const e of plan.edges) {
    const at = flow.blocks.get(e.id);
    const docks = plan.onEdge.get(e.id);
    if (at) {
      c.edges.get(e.id)!.via = [[Math.round((at.x + dx) * 10) / 10, Math.round((at.y + dy) * 10) / 10]];
      putBlock(c, e, docks, at.x + dx, at.y + dy);
    } else if (docks) {
      // A step that runs back up the page: its drugs stand beside the box it leaves
      const from = flow.nodes.get(e.from);
      if (!from) continue;
      const far = Math.max(...[...flow.nodes.values()].map((v) => v.x)) + 170;
      const mid = (from.y + (flow.nodes.get(e.to)?.y ?? from.y)) / 2;
      putDocks(c, [...(docks.name ? [docks.name] : []), ...docks.right, ...docks.left], far + dx, mid + dy, 1);
    }
  }
}

const HEAD = 42;
const PAD = 22;
const MARGIN = 30;

const headingWidth = (label: string) => (label ? compartmentLabel({ id: "", label }).w + 8 : 0);
const lanePad = (label: string) => (compartmentKind(label) === "mitochondria" ? 38 : PAD);

/** Compartment colours come from what they are; the plan's own colours win. */
const TINTS: [string, string, string][] = [
  ["#f1f7fd", "#7fb0dc", "#1f5688"],
  ["#fff8ec", "#dcae62", "#83510a"],
  ["#f0f9f4", "#82c2a0", "#1d6641"],
  ["#fdf1f7", "#dd8db6", "#94255f"],
  ["#f6f3fd", "#a692dd", "#54399b"],
];
function putCompartment(c: Canvas, comp: MedicalSpecCompartment, box: Box, index: number, tint = true) {
  const known = compartmentKind(comp.label);
  const [fill, stroke, color] = TINTS[index % TINTS.length];
  c.comps.push({
    id: comp.id,
    label: comp.label,
    box: box.map((v) => Math.round(v)),
    shape: "rounded",
    style: comp.style ?? "solid",
    ...(comp.fill ? { fill: comp.fill } : known || !tint ? {} : { fill }),
    ...(comp.stroke ? { stroke: comp.stroke } : known || !tint ? {} : { stroke, color }),
  });
}

interface Placed {
  w: number;
  h: number;
}

/** Converts a coordinate-free MedicalDiagramSpec into a placed DiagramScene. */
export function layoutMedicalSpec(spec: MedicalDiagramSpec): { scene: DiagramScene; warnings: string[] } {
  const pearls = spec.nodes.filter((n) => n.placement === "pearl" || n.role === "pearl");
  // An empty tube with its name underneath says less than the name in a box, and eats the space for its arrow
  const main = spec.nodes
    .filter((n) => !pearls.includes(n))
    .map((n): SpecNode => ({ ...n, shape: n.shape === "vessel" && n.text.trim() ? "rounded" : (n.shape ?? defaultShapeForRole(n.role)) }));
  const c: Canvas = { comps: [], nodes: [], edges: new Map() };

  const heading = plateArt({ id: "_title", text: spec.title, shape: "text" });
  const least = Math.max(640, Math.min(900, heading.w + MARGIN * 2 + 4));
  const size = pickLayout(spec, main, least - MARGIN * 2)(c);
  const W = Math.max(least, size.w + MARGIN * 2);

  // Heading
  const title = plateArt({ id: "_title", text: spec.title, shape: "text" }, { maxW: W - MARGIN * 2 });
  let y = 24;
  const top: Record<string, unknown>[] = [{ id: "_title", text: spec.title, box: [MARGIN, y, W - MARGIN, y + title.h], shape: "text", bold: true, align: "left" }];
  y += title.h;
  if (spec.subtitle) {
    const sub = plateArt({ id: "_subtitle", text: spec.subtitle, shape: "text" }, { maxW: W - MARGIN * 2 });
    top.push({ id: "_subtitle", text: spec.subtitle, box: [MARGIN, y + 3, W - MARGIN, y + 3 + sub.h], shape: "text", align: "left" });
    y += sub.h + 3;
  }
  if (plateLegend(main as Parameters<typeof plateLegend>[0], spec.edges as SceneEdge[]).length) y += LEGEND_H;
  y += 16;

  shiftCanvas(c, (W - size.w) / 2, y);
  y += size.h;

  if (pearls.length) {
    y += 20;
    let py = y + 40;
    const pearlNodes = pearls.map((p) => {
      const text = p.text.replace(/^\s*(?:clinical |high-yield )?pearls?\s*:\s*/i, "");
      const art = plateArt({ id: p.id, text, shape: "text", role: "pearl" }, { maxW: W - MARGIN * 2 - 40 });
      const node = { id: p.id, text, role: "pearl", shape: "text", align: "left", box: [MARGIN + 20, py, W - MARGIN - 20, py + art.h] };
      py += art.h + 10;
      return node;
    });
    c.comps.push({ id: "_pearls", label: pearls.length > 1 ? "High-yield points" : "High-yield point", box: [MARGIN, y, W - MARGIN, py + 8], shape: "rounded", style: "none" });
    c.nodes.push(...pearlNodes);
    y = py + 8;
  }
  const canvas = { w: Math.ceil(W), h: Math.ceil(y + 24) };
  return normalizeScene({ title: spec.title, look: "plate", compartments: c.comps, nodes: [...top, ...c.nodes], edges: [...c.edges.values()], shapes: [] }, { grid: canvas, canvas, fontSize: 14 });
}

function shiftCanvas(c: Canvas, dx: number, dy: number) {
  const box = (b: unknown) => (b as Box).map((v, i) => v + (i % 2 ? dy : dx));
  for (const o of [...c.comps, ...c.nodes]) o.box = box(o.box);
  for (const e of c.edges.values()) {
    if (e.via) e.via = (e.via as Pt[]).map(([x, y]) => [x + dx, y + dy]);
    if (e.labelAt) e.labelAt = [(e.labelAt as Pt)[0] + dx, (e.labelAt as Pt)[1] + dy];
  }
}

type Draw = (c: Canvas) => Placed;

function pickLayout(spec: MedicalDiagramSpec, nodes: SpecNode[], minW: number): Draw {
  switch (spec.archetype) {
    case "cycle": {
      const ring = findRing(nodes, spec.edges);
      if (ring.length >= 3) return (c) => layoutCycle(spec, nodes, ring, c);
      break;
    }
    case "epithelial_cell":
      return (c) => layoutEpithelialCell(spec, nodes, c);
    case "comparison_panels":
      return (c) => layoutPanels(spec, nodes, c);
    case "synapse":
      return (c) => layoutBands(spec, nodes, c, minW);
    case "composite":
      if (nodes.some((n) => n.shape === "graph" && n.graph)) return (c) => layoutComposite(spec, nodes, c);
      break;
    default:
  }
  return (c) => layoutPathway(spec, nodes, c);
}

// ---------------------------------------------------------------- 1. Pathway

function permutations(n: number): number[][] {
  if (n <= 1) return [[0]];
  return permutations(n - 1).flatMap((p) => Array.from({ length: n }, (_v, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]));
}

function layoutPathway(spec: MedicalDiagramSpec, nodes: SpecNode[], c: Canvas): Placed {
  const plan = planDocks(nodes, spec.edges);
  const used = spec.compartments.filter((x) => plan.spine.some((n) => n.compartment === x.id));
  const laneIndex = new Map(used.map((x, i) => [x.id, i]));
  // A step without a compartment goes where the steps it is joined to are
  const home = (n: SpecNode): number => {
    const own = laneIndex.get(n.compartment ?? "");
    if (own != null) return own;
    for (const e of spec.edges) {
      const other = e.from === n.id ? e.to : e.to === n.id ? e.from : null;
      const lane = laneIndex.get(plan.spine.find((x) => x.id === other)?.compartment ?? "");
      if (lane != null) return lane;
    }
    return 0;
  };
  let lanes = used.map((_v, i) => i);
  if (used.length > 2 && used.length < 6) {
    // Lanes that exchange most arrows go next to each other; ties keep the plan's own order
    const pairs = spec.edges.flatMap((e) => {
      const a = plan.spine.find((n) => n.id === e.from);
      const b = plan.spine.find((n) => n.id === e.to);
      return a && b && home(a) !== home(b) ? [[home(a), home(b)]] : [];
    });
    const cost = (p: number[]) => pairs.reduce((s, [a, b]) => s + Math.abs(p.indexOf(a) - p.indexOf(b)), 0) + p.reduce((s, v, i) => s + Math.abs(v - i) * 0.05, 0);
    lanes = permutations(used.length).reduce((best, p) => (cost(p) < cost(best) - 1e-9 ? p : best), lanes);
  }
  const drawnLanes = lanes.map((i) => used[i]);
  const boxed = drawnLanes.length > 0;
  const flowed = flowPlan(plan, (n) => (boxed ? lanes.indexOf(home(n)) : 0), {
    laneMin: drawnLanes.map((x) => Math.max(120, headingWidth(x.label))),
    lanePad: drawnLanes.map((x) => lanePad(x.label)),
    laneGap: 20,
  });
  const headH = boxed ? HEAD : 0;
  putFlow(c, flowed, 0, headH);
  const width = Math.max(...flowed.flow.lanes.map((l) => l.x1), 0);
  const height = headH + flowed.flow.height + (boxed ? PAD + 2 : 0);
  drawnLanes.forEach((x, i) => putCompartment(c, x, [flowed.flow.lanes[i].x0, 0, flowed.flow.lanes[i].x1, height], i));
  return { w: width, h: height };
}

// ---------------------------------------------------------------- 2. Cycle

/** The steps that really go round: the longest closed loop, using feedback arrows only if nothing else closes one. */
function findRing(nodes: SpecNode[], edges: SpecEdge[]): string[] {
  const asked = nodes.filter((n) => n.placement === "ring").map((n) => n.id);
  const pool = asked.length >= 3 ? asked : nodes.filter((n) => !isDrug(n.role) && !isDisease(n.role) && !isCofactor(n.role)).map((n) => n.id);
  const plain = longestLoop(pool, edges.filter((e) => e.type !== "inhibit"));
  return plain.length >= 3 ? plain : longestLoop(pool, edges);
}

function longestLoop(ids: string[], edges: SpecEdge[]): string[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  const next = new Map(ids.map((id) => [id, edges.filter((e) => e.from === id && at.has(e.to) && e.to !== id).map((e) => e.to)]));
  let best: string[] = [];
  let budget = 60_000;
  for (const start of ids) {
    const path = [start];
    const seen = new Set(path);
    const walk = (id: string) => {
      if (budget-- < 0 || path.length > 14) return;
      for (const to of next.get(id)!) {
        if (to === start && path.length > best.length && path.length >= 3) best = [...path];
        else if (!seen.has(to) && at.get(to)! > at.get(start)!) {
          seen.add(to);
          path.push(to);
          walk(to);
          path.pop();
          seen.delete(to);
        }
      }
    };
    walk(start);
  }
  return best;
}

interface Item {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function layoutCycle(spec: MedicalDiagramSpec, nodes: SpecNode[], ring: string[], c: Canvas): Placed {
  const plan = planDocks(nodes, spec.edges);
  const options = optionsFor(plan);
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const art = new Map(plan.nodes.map((n) => [n.id, plateArt(n, { ...options(n), maxW: 170 })]));
  const size = (id: string) => {
    const a = art.get(id)!;
    return { w: Math.max(a.w, a.name?.w ?? 0), h: a.h + (a.name ? a.name.h + 8 : 0) };
  };
  const k = ring.length;
  const step = (2 * Math.PI) / k;
  const angle = new Map(ring.map((id, i) => [id, -Math.PI / 2 + step * i]));
  // Every arc needs room for its arrow between two boxes
  const R = Math.max(150, ring.reduce((s, id) => s + Math.max(size(id).h, size(id).w * 0.62) + 78, 0) / (2 * Math.PI));
  for (const e of plan.edges) c.edges.set(e.id, { ...e });

  const items: Item[] = [];
  /** Where something can attach: a box, or the outer side of an arc (its label, if it has one) */
  const spots = new Map<string, Item & { out: number }>();
  for (const id of ring) {
    const a = angle.get(id)!;
    const it = { id, x: R * Math.cos(a), y: R * Math.sin(a), ...size(id) };
    items.push(it);
    spots.set(id, { ...it, out: a });
  }
  for (const e of plan.edges) {
    const i = ring.indexOf(e.from);
    if (i < 0 || ring[(i + 1) % k] !== e.to) continue;
    const a0 = angle.get(e.from)!;
    const out = c.edges.get(e.id)!;
    out.curve = true;
    out.via = [0.25, 0.5, 0.75].map((t) => [R * Math.cos(a0 + step * t), R * Math.sin(a0 + step * t)]);
    const m = a0 + step / 2;
    const [ux, uy] = [Math.cos(m), Math.sin(m)];
    let it: Item = { id: `arc ${e.id}`, x: R * ux, y: R * uy, w: 8, h: 8 };
    if (e.label) {
      const { w, h } = labelSize(e.label, 130);
      // Slide the label outwards until all of it clears the ring
      let r = R;
      const clear = () => Math.hypot(Math.max(0, Math.abs(r * ux) - w / 2), Math.max(0, Math.abs(r * uy) - h / 2));
      while (clear() < R + 9) r += 2;
      it = { ...it, x: r * ux, y: r * uy, w, h };
      out.labelAt = [it.x, it.y];
    }
    items.push(it);
    spots.set(e.id, { ...it, out: m });
  }

  // Everything else: the clearest place around what it touches, preferring straight out from the ring
  const lines: [Pt, Pt][] = [];
  const hits = (a: Pt, b: Pt, it: Item, pad: number) => {
    for (let t = 0.04; t < 1; t += 0.04) {
      const [x, y] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (Math.abs(x - it.x) < it.w / 2 + pad && Math.abs(y - it.y) < it.h / 2 + pad) return true;
    }
    return false;
  };
  const cross = ([a, b]: [Pt, Pt], [p, q]: [Pt, Pt]) => {
    const side = (u: Pt, v: Pt, w: Pt) => Math.sign((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]));
    return side(a, b, p) !== side(a, b, q) && side(p, q, a) !== side(p, q, b);
  };
  const waiting = plan.nodes.map((n) => n.id).filter((id) => !angle.has(id));
  while (waiting.length) {
    const ready = waiting.findIndex((id) => plan.edges.some((e) => (e.from === id && spots.has(e.to)) || (e.to === id && spots.has(e.from))));
    const [id] = waiting.splice(Math.max(0, ready), 1);
    const link = plan.edges.find((e) => (e.from === id && spots.has(e.to)) || (e.to === id && spots.has(e.from)));
    const at = link ? spots.get(link.from === id ? link.to : link.from)! : { id: "", x: 0, y: R + 40, w: 0, h: 0, out: Math.PI / 2 };
    const own = size(id);
    const label = link?.label ? labelSize(link.label, 110) : null;
    let best: { cost: number; it: Item; line: [Pt, Pt]; out: number } | null = null;
    for (let i = 0; i < 32; i++) {
      const a = at.out + (i * Math.PI) / 16;
      // Level and upright directions first: their connecting lines stay straight
      for (const dir of i === 0 ? [a, 0, Math.PI / 2, Math.PI, -Math.PI / 2] : [a]) {
        const [ux, uy] = [Math.cos(dir), Math.sin(dir)];
        const straight = Math.abs(ux) < 0.02 || Math.abs(uy) < 0.02;
        const edge = Math.min(Math.abs(ux) > 1e-6 ? (at.w + own.w) / 2 / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? (at.h + own.h) / 2 / Math.abs(uy) : Infinity);
        const need = 40 + (label ? Math.abs(ux) * label.w + Math.abs(uy) * 6 : 0);
        for (const extra of [0, 34, 80, 140]) {
          const d = edge + need + extra;
          const it: Item = { id, x: at.x + ux * d, y: at.y + uy * d, ...own };
          const line: [Pt, Pt] = [[at.x, at.y], [it.x, it.y]];
          const turn = Math.abs(Math.atan2(Math.sin(dir - at.out), Math.cos(dir - at.out)));
          let cost = extra * 0.8 + turn * 46 - (straight ? 26 : 0);
          for (const o of items) {
            if (Math.abs(o.x - it.x) < (o.w + it.w) / 2 + 16 && Math.abs(o.y - it.y) < (o.h + it.h) / 2 + 14) cost += 1200;
            else if (o.id !== at.id && o.id !== `arc ${at.id}` && hits(line[0], line[1], o, 3)) cost += 260;
          }
          for (const l of lines) if (cross(line, l)) cost += 180;
          // The ring itself is not a place to stand
          const near = Math.hypot(Math.max(0, Math.abs(it.x) - it.w / 2), Math.max(0, Math.abs(it.y) - it.h / 2));
          const far = Math.hypot(Math.abs(it.x) + it.w / 2, Math.abs(it.y) + it.h / 2);
          if (near < R + 12 && far > R - 12) cost += 900;
          else if (far <= R - 12) cost += 120;
          if (!best || cost < best.cost) best = { cost, it, line, out: dir };
        }
      }
    }
    items.push(best!.it);
    if (link) lines.push(best!.line);
    spots.set(id, { ...best!.it, out: best!.out });
    // The free side of an arrow between this and what it touches
    if (link && !spots.has(link.id)) spots.set(link.id, { id: link.id, x: (at.x + best!.it.x) / 2, y: (at.y + best!.it.y) / 2, w: 6, h: 6, out: best!.out + Math.PI / 2 });
  }
  for (const it of items) {
    const n = byId.get(it.id);
    if (!n) continue;
    const a = art.get(it.id)!;
    putNode(c, n, boxAt(it.x, it.y - (a.name ? (a.name.h + 8) / 2 : 0), a.w, a.h));
  }
  const comp = spec.compartments.length === 1 ? spec.compartments[0] : undefined;
  const pad = comp ? lanePad(comp.label) + 6 : 0;
  const x0 = Math.min(...items.map((i) => i.x - i.w / 2), -R - 10) - pad;
  const y0 = Math.min(...items.map((i) => i.y - i.h / 2), -R - 10) - pad - (comp ? 22 : 0);
  const x1 = Math.max(...items.map((i) => i.x + i.w / 2), R + 10) + pad;
  const y1 = Math.max(...items.map((i) => i.y + i.h / 2), R + 10) + pad;
  if (comp) putCompartment(c, comp, [x0, y0, x1, y1], 1);
  shiftCanvas(c, -x0, -y0);
  return { w: x1 - x0, h: y1 - y0 };
}

// ---------------------------------------------------------------- 3. Transport cell

interface Member {
  n: SpecNode;
  w: number;
  up: number;
  down: number;
  y: number;
}

function layoutEpithelialCell(spec: MedicalDiagramSpec, nodes: SpecNode[], c: Canvas): Placed {
  // The plan's own zones come first: "Blood (glucose)" can be the side facing the apical membrane
  const zoned = (zone: "lumen" | "blood" | "cell", re: RegExp, taken: (MedicalSpecCompartment | undefined)[]) =>
    spec.compartments.find((x) => x.zone === zone) ?? spec.compartments.find((x) => !x.zone && !taken.includes(x) && re.test(x.label));
  const cLumen = zoned("lumen", /lumen|apical|urine|colloid|stomach/i, []);
  const cBlood = zoned("blood", /blood|interstiti|capillary|basolateral|plasma/i, [cLumen]);
  const cCell = zoned("cell", /cell|cyto|entero/i, [cLumen, cBlood]) ?? spec.compartments.find((x) => x !== cLumen && x !== cBlood);

  const plan = planDocks(nodes, spec.edges, true);
  const options = optionsFor(plan);
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(plan.edges.map((e) => [e.id, e]));
  for (const e of plan.edges) c.edges.set(e.id, { ...e });
  // An arrow acting on another arrow pulls towards that arrow's end
  const endOf = (id: string): string => (byId.has(id) ? id : (edgeById.get(id)?.to ?? id));
  const links = plan.edges.map((e) => ({ a: endOf(e.from), b: endOf(e.to), e })).filter((l) => byId.has(l.a) && byId.has(l.b) && l.a !== l.b);
  const near = (id: string) => links.flatMap((l) => (l.a === id ? [l.b] : l.b === id ? [l.a] : []));

  type Zone = "lumen" | "apical" | "cell" | "baso" | "blood";
  const zone = new Map<string, Zone>();
  const isProtein = (n: SpecNode) => ["channel", "transporter", "pump", "gpcr", "receptor"].includes(n.shape ?? "");
  for (const n of plan.nodes) {
    const p = n.placement ?? "";
    if (/apical/.test(p)) zone.set(n.id, "apical");
    else if (/baso/.test(p)) zone.set(n.id, "baso");
    else if (isProtein(n)) {
      const blood = near(n.id).some((id) => byId.get(id)?.placement === "blood" || (cBlood && byId.get(id)?.compartment === cBlood.id));
      zone.set(n.id, blood || n.shape === "gpcr" || n.shape === "pump" ? "baso" : "apical");
    } else if (p === "lumen" || (cLumen && n.compartment === cLumen.id)) zone.set(n.id, "lumen");
    else if (p === "blood" || (cBlood && n.compartment === cBlood.id)) zone.set(n.id, "blood");
    else if (n.compartment || p === "cell") zone.set(n.id, "cell");
  }
  // Anything left (usually a drug) stands outside the cell, next to the protein it acts on
  for (const n of plan.nodes) {
    if (zone.has(n.id)) continue;
    const z = near(n.id).map((id) => zone.get(id));
    zone.set(n.id, z.includes("apical") ? "lumen" : z.includes("baso") ? "blood" : "cell");
  }

  const member = (n: SpecNode): Member => {
    const a = plateArt(n, { ...options(n), maxW: isProtein(n) ? 120 : 190 });
    return { n, w: Math.max(a.w, a.name ? a.name.w + 8 : 0), up: a.h / 2, down: a.h / 2 + (a.name ? a.name.h + 9 : 0), y: 0 };
  };
  const inZone = (z: Zone) => plan.nodes.filter((n) => zone.get(n.id) === z).map(member);

  // Inside the cell, steps nearer one membrane go on that side
  const cell = inZone("cell");
  const lean = new Map(cell.map((m) => [m.n.id, 0.5]));
  for (let i = 0; i < 40; i++)
    for (const m of cell) {
      const v = near(m.n.id).map((id) => lean.get(id) ?? (zone.get(id) === "lumen" || zone.get(id) === "apical" ? 0 : 1));
      if (v.length) lean.set(m.n.id, v.reduce((s, x) => s + x, 0) / v.length);
    }
  const values = [...lean.values()].sort((a, b) => a - b);
  let cellCols = [cell];
  if (cell.length > 3 && values[values.length - 1] - values[0] > 0.2) {
    let cut = 1;
    for (let i = 1; i < values.length; i++) if (values[i] - values[i - 1] > values[cut] - values[cut - 1] + 1e-9) cut = i;
    if (Math.min(cut, values.length - cut) < 2) cut = Math.floor(values.length / 2);
    const limit = (values[cut] + values[cut - 1]) / 2;
    const split = [cell.filter((m) => lean.get(m.n.id)! <= limit), cell.filter((m) => lean.get(m.n.id)! > limit)];
    if (split.every((s) => s.length)) cellCols = split;
  }
  const cols = [inZone("lumen"), inZone("apical"), ...cellCols, inZone("baso"), inZone("blood")];
  const colOf = new Map(cols.flatMap((l, i) => l.map((m) => [m.n.id, i])));
  const item = new Map(cols.flat().map((m) => [m.n.id, m]));
  const joined = new Set(links.map((l) => `${l.a}|${l.b}`));
  const gap = (a: Member, b: Member) => a.down + b.up + (joined.has(`${a.n.id}|${b.n.id}`) || joined.has(`${b.n.id}|${a.n.id}`) ? 46 : 28);

  const settle = (passes: number) => {
    for (const l of cols) {
      let y = 0;
      l.forEach((m, i) => (m.y = y += i ? gap(l[i - 1], m) : m.up));
    }
    for (let p = 0; p < passes; p++)
      for (const l of p % 2 ? [...cols].reverse() : cols) {
        if (!l.length) continue;
        const want = l.map((m) => {
          const other = near(m.n.id).filter((id) => colOf.get(id) !== colOf.get(m.n.id));
          return other.length ? other.reduce((s, id) => s + item.get(id)!.y, 0) / other.length : m.y;
        });
        spread(want, l.slice(1).map((m, i) => gap(l[i], m))).forEach((y, i) => (l[i].y = y));
      }
  };
  const cost = (): number => {
    settle(14);
    let s = 0;
    const cross = links.filter((l) => colOf.get(l.a) !== colOf.get(l.b));
    for (const l of cross) s += Math.abs(item.get(l.a)!.y - item.get(l.b)!.y) * (isWeakEdge(l.e) ? 0.4 : 1);
    for (let i = 0; i < cross.length; i++)
      for (let j = i + 1; j < cross.length; j++) {
        const side = (l: (typeof cross)[number]) => (colOf.get(l.a)! < colOf.get(l.b)! ? [l.a, l.b] : [l.b, l.a]);
        const [p, q] = [side(cross[i]), side(cross[j])];
        if (colOf.get(p[0]) !== colOf.get(q[0]) || colOf.get(p[1]) !== colOf.get(q[1])) continue;
        if ((item.get(p[0])!.y - item.get(q[0])!.y) * (item.get(p[1])!.y - item.get(q[1])!.y) < -1) s += 70;
      }
    for (const l of links) {
      if (colOf.get(l.a) !== colOf.get(l.b)) continue;
      const list = cols[colOf.get(l.a)!];
      const d = list.findIndex((m) => m.n.id === l.b) - list.findIndex((m) => m.n.id === l.a);
      s += (Math.abs(d) - 1) * 110 + (d < 0 ? 30 : 0);
    }
    return s;
  };
  let best = cost();
  for (let pass = 0; pass < 5; pass++) {
    let improved = false;
    for (const l of cols)
      for (let i = 0; i < l.length; i++)
        for (let j = i + 1; j < l.length; j++) {
          [l[i], l[j]] = [l[j], l[i]];
          const now = cost();
          if (now < best - 0.5) {
            best = now;
            improved = true;
          } else [l[i], l[j]] = [l[j], l[i]];
        }
    if (!improved) break;
  }
  settle(40);

  // Columns: wide enough for their contents, with a channel for every arrow between them
  const width = cols.map((l) => Math.max(0, ...l.map((m) => m.w)));
  const MEMBRANE = 24;
  const channel = (i: number) => {
    const list = links.filter((l) => {
      const [a, b] = [colOf.get(l.a)!, colOf.get(l.b)!].sort((p, q) => p - q);
      return a <= i && b > i;
    });
    const label = Math.max(0, ...list.filter((l) => l.e.label && Math.abs(colOf.get(l.a)! - colOf.get(l.b)!) === 1).map((l) => labelSize(l.e.label!, 110).w));
    return Math.max(46 + 9 * list.length, label + 34);
  };
  const x: number[] = [];
  const last = cols.length - 1;
  const headW = [headingWidth(cLumen?.label ?? "Lumen"), headingWidth(cCell?.label ?? "Cell"), headingWidth(cBlood?.label ?? "Blood")];
  let at = PAD;
  for (let i = 0; i < cols.length; i++) {
    const w = i === 0 ? Math.max(width[0], headW[0] - 30, 90) : i === last ? Math.max(width[i], headW[2] - 30, 90) : i === 1 || i === last - 1 ? Math.max(width[i], 60) : width[i];
    x[i] = at + w / 2;
    at += w + (i < last ? channel(i) * (i === 1 || i === last - 2 || i === 0 || i === last - 1 ? 0.8 : 1) : PAD);
  }
  const inner = x[last - 1] - x[1] - MEMBRANE;
  if (inner < headW[1] + 40) {
    const extra = headW[1] + 40 - inner;
    for (let i = 2; i < cols.length; i++) x[i] += i < last - 1 ? extra / 2 : extra;
    at += extra;
  }
  const all = cols.flat();
  const y0 = Math.min(...all.map((m) => m.y - m.up));
  const y1 = Math.max(...all.map((m) => m.y + m.down));
  const top = HEAD + 8;
  const height = top + (y1 - y0) + PAD + 10;
  for (const [i, l] of cols.entries())
    for (const m of l) {
      const a = plateArt(m.n, { ...options(m.n), maxW: isProtein(m.n) ? 120 : 190 });
      const turn = m.n.shape === "gpcr" || m.n.shape === "receptor" ? { rotate: m.n.rotate ?? (i === 1 ? 90 : 270) } : {};
      const onMembrane = i === 1 || i === last - 1;
      putNode(c, m.n, boxAt(x[i], m.y - y0 + top, a.w, a.h), onMembrane && isProtein(m.n) ? { orient: m.n.orient ?? "horizontal", ...turn } : {});
    }
  const side = MEMBRANE / 2 + 4;
  putCompartment(c, cLumen ?? { id: "_lumen", label: "Lumen" }, [0, 0, x[1] - side, height], 0, false);
  putCompartment(c, cCell ?? { id: "_cell", label: "Epithelial cell" }, [x[1] + side, 0, x[last - 1] - side, height], 1);
  putCompartment(c, cBlood ?? { id: "_blood", label: "Blood" }, [x[last - 1] + side, 0, at, height], 3, false);
  c.nodes.unshift(
    { id: "_apical_mem", text: "", shape: "membrane", orient: "vertical", box: [x[1] - MEMBRANE / 2, 4, x[1] + MEMBRANE / 2, height - 4] },
    { id: "_baso_mem", text: "", shape: "membrane", orient: "vertical", box: [x[last - 1] - MEMBRANE / 2, 4, x[last - 1] + MEMBRANE / 2, height - 4] },
  );
  return { w: at, h: height };
}

// ---------------------------------------------------------------- 4. Panels

function layoutPanels(spec: MedicalDiagramSpec, nodes: SpecNode[], c: Canvas): Placed {
  const panels = spec.compartments.length ? spec.compartments.slice(0, 5) : [{ id: "_p1", label: "A" }, { id: "_p2", label: "B" }];
  const plan = planDocks(nodes, spec.edges);
  const panelOf = new Map<string, number>();
  plan.nodes.forEach((n, i) => {
    const own = panels.findIndex((p) => p.id === n.compartment);
    panelOf.set(n.id, own >= 0 ? own : i % panels.length);
  });
  const parts = panels.map((p, i) => {
    const here = plan.spine.filter((n) => panelOf.get(n.id) === i);
    const ids = new Set(here.map((n) => n.id));
    const sub: Plan = { ...plan, spine: here, edges: plan.edges };
    const flowed = here.length ? flowPlan({ ...sub, edges: plan.edges }, () => 0, { stackGroups: true, maxNode: panels.length > 2 ? 190 : 230, rowGap: 38 }) : null;
    const lane = flowed?.flow.lanes[0];
    return { flowed, ids, w: Math.max(170, lane ? lane.x1 - lane.x0 : 0, headingWidth(p.label)), h: flowed?.flow.height ?? 0 };
  });
  const wide = Math.max(...parts.map((p) => p.w));
  // Panels of similar width look deliberate; a much narrower one keeps a sensible share
  const inner = parts.map((p) => (p.w > wide * 0.6 ? wide : Math.max(p.w, wide * 0.6)));
  const GAP = 18;
  const rowsOf = (per: number) => Array.from({ length: Math.ceil(panels.length / per) }, (_v, r) => panels.map((_p, i) => i).slice(r * per, (r + 1) * per));
  const widthOf = (row: number[]) => row.reduce((s, i) => s + inner[i] + PAD * 2 + GAP, -GAP);
  // Side by side while that stays readable, then in rows
  let per = panels.length;
  while (per > 1 && Math.max(...rowsOf(per).map(widthOf)) > 1480) per = per === 4 ? 2 : per - 1;
  const rows = rowsOf(per);
  const full = Math.max(...rows.map(widthOf));
  let y = 0;
  for (const row of rows) {
    const height = HEAD + Math.max(...row.map((i) => parts[i].h)) + PAD + 4;
    const spare = (full - widthOf(row)) / row.length;
    let x = 0;
    for (const i of row) {
      const p = parts[i];
      const w = inner[i] + PAD * 2 + spare;
      if (p.flowed) {
        const lane = p.flowed.flow.lanes[0];
        const whole = p.flowed.plan;
        const edges = whole.edges.filter((e) => p.ids.has(e.from) || p.ids.has(e.to) || !plan.spine.some((n) => n.id === e.from || n.id === e.to));
        putFlow(c, { ...p.flowed, plan: { ...whole, edges } }, x + (w - (lane.x1 - lane.x0)) / 2, y + HEAD + 2);
      }
      putCompartment(c, panels[i], [x, y, x + w, y + height], i);
      x += w + GAP;
    }
    y += height + GAP;
  }
  for (const e of plan.edges) if (!c.edges.has(e.id)) c.edges.set(e.id, { ...e });
  return { w: full, h: y - GAP };
}

// ---------------------------------------------------------------- 5. Synapse: stacked bands

function layoutBands(spec: MedicalDiagramSpec, nodes: SpecNode[], c: Canvas, minW: number): Placed {
  if (spec.compartments.length < 2) return layoutPathway(spec, nodes, c);
  const plan = planDocks(nodes, spec.edges);
  const bands = spec.compartments.filter((b) => plan.spine.some((n) => n.compartment === b.id));
  if (bands.length < 2) return layoutPathway(spec, nodes, c);
  const bandOf = (n: SpecNode) => Math.max(0, bands.findIndex((b) => b.id === n.compartment));
  const rows = new Map<string, number>();
  const firstRow: number[] = [];
  let base = 0;
  bands.forEach((_b, i) => {
    const ids = plan.spine.filter((n) => bandOf(n) === i).map((n) => n.id);
    const inside = plan.edges.filter((e) => ids.includes(e.from) && ids.includes(e.to)).map((e): FlowEdge => ({ id: e.id, from: e.from, to: e.to, weak: isWeakEdge(e) || e.type === "inhibit" }));
    const { row } = rankNodes(ids, inside);
    firstRow.push(base);
    ids.forEach((id) => rows.set(id, base + row.get(id)!));
    base += Math.max(0, ...row.values()) + 1;
  });
  const membrane = bands.length === 3 && /cleft|synap/i.test(bands[1].label);
  const between = HEAD + PAD + (membrane ? 34 : 16);
  const flowed = flowPlan(plan, () => 0, { rows, laneMin: [Math.max(minW - 2 * (PAD + 6), ...bands.map((b) => headingWidth(b.label)))], lanePad: [PAD + 6], extra: new Map(firstRow.slice(1).map((r) => [r - 1, between])) });
  putFlow(c, flowed, 0, HEAD);
  const { flow } = flowed;
  const width = flow.lanes[0].x1;
  let y0 = 0;
  bands.forEach((b, i) => {
    const next = firstRow[i + 1];
    const cut = next == null ? HEAD + flow.height + PAD : HEAD + flow.channels[next - 1] + PAD;
    putCompartment(c, b, [0, y0, width, cut], i);
    if (next == null) return;
    if (membrane) c.nodes.unshift({ id: `_mem${i + 1}`, text: "", shape: "membrane", orient: "horizontal", box: [6, cut + 5, width - 6, cut + 27] });
    y0 = cut + (membrane ? 32 : 14);
  });
  return { w: width, h: HEAD + flow.height + PAD };
}

// ---------------------------------------------------------------- 6. Graph beside mechanism

function layoutComposite(spec: MedicalDiagramSpec, nodes: SpecNode[], c: Canvas): Placed {
  const graphs = nodes.filter((n) => n.shape === "graph" && n.graph);
  const rest = nodes.filter((n) => !graphs.includes(n));
  let gy = 0;
  let gw = 0;
  const placedGraphs = graphs.map((g) => {
    const art = plateArt(g);
    const box: Box = [0, gy, art.w, gy + art.h];
    gy += art.h + (art.name ? art.name.h + 10 : 0) + 20;
    gw = Math.max(gw, art.w);
    return { g, box };
  });
  gy -= 20;
  const comp = spec.compartments[0];
  let h = gy;
  let w = gw;
  let shift = 0;
  if (rest.length) {
    const flowed = flowPlan(planDocks(rest, spec.edges), () => 0, { stackGroups: true, laneMin: [headingWidth(comp?.label ?? "Mechanism")], lanePad: [PAD] });
    const x = gw + 24;
    const height = HEAD + flowed.flow.height + PAD;
    h = Math.max(gy, height);
    putFlow(c, flowed, x, HEAD + (h - height) / 2);
    w = x + flowed.flow.lanes[0].x1;
    putCompartment(c, comp ?? { id: "_mech", label: "Mechanism" }, [x, 0, w, h], 0);
    shift = (h - gy) / 2;
  }
  for (const { g, box } of placedGraphs) putNode(c, g, [box[0], box[1] + shift, box[2], box[3] + shift]);
  for (const e of spec.edges) if (!c.edges.has(e.id)) c.edges.set(e.id, { ...e });
  return { w, h };
}
