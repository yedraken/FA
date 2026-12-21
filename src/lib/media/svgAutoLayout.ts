// Deterministic First Aid medical diagram auto-layout engine.
// Separates medical fact planning (topology, compartments, roles, edges, embedded graphs — zero pixel math)
// from deterministic textbook spatial layout across 6 First Aid archetypes:
//   1. pathway          — multi-compartment biochemical / signaling cascades with docked drugs & cofactors
//   2. cycle            — polar ring layout for metabolic cycles (TCA, Urea, Folate/B12) + radial satellites
//   3. epithelial_cell  — 3-zone Lumen | Apical Membrane | Cell | Basolateral Membrane | Blood transport cells
//   4. comparison_panels — 2–4 side-by-side panels (Gram+/−, Hypersensitivity I–IV, Gs/Gi/Gq, Dual AP)
//   5. synapse          — stacked Presynaptic | Cleft | Postsynaptic or APC | Synapse | T-Cell bands
//   6. composite        — side-by-side Quantitative Graph (graphEngine) + Mechanism/Anatomy Schematic

import { normalizeGraphSpec } from "./graphEngine";
import type { GraphSpec } from "./graphTypes";
import {
  BIO_SHAPES,
  measureText,
  normalizeScene,
  safeColor,
  toEdgeType,
  toNodeShape,
  wrapText,
  type Box,
  type CompartmentStyle,
  type DiagramScene,
  type EdgeType,
  type LabelPos,
  type NodeBorder,
  type NodeOrient,
  type NodeShape,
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
const BIO_SET = new Set<string>(BIO_SHAPES);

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
    case "enzyme":
    case "ratelimiting":
      return "ellipse";
    case "cofactor":
    case "vitamin":
    case "coenzyme":
      return "pill";
    case "drug":
    case "inhibitor":
    case "toxin":
      return "diamond";
    case "disease":
    case "deficiency":
    case "pathology":
      return "rounded";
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
    case "pearl":
      return "rounded";
    case "graph":
      return "graph";
    default:
      return "rounded";
  }
}

const COMP_PALETTE: [string, string][] = [
  ["#eff6ff", "#2563eb"], // blue
  ["#fffbeb", "#d97706"], // amber
  ["#f0fdf4", "#16a34a"], // green
  ["#fdf2f8", "#db2777"], // pink
  ["#f5f3ff", "#7c3aed"], // violet
  ["#f0fdfa", "#0d9488"], // teal
];

function rolePalette(n: MedicalSpecNode): { fill?: string; stroke?: string; color?: string } {
  if (n.fill || n.stroke) return { fill: n.fill, stroke: n.stroke, color: n.color };
  switch (n.role) {
    case "substrate":
    case "metabolite":
    case "intermediate":
    case "product":
      return { fill: "#dbeafe", stroke: "#2563eb", color: "#1e3a8a" };
    case "enzyme":
      return { fill: "#dcfce7", stroke: "#16a34a", color: "#14532d" };
    case "ratelimiting":
      return { fill: "#fef3c7", stroke: "#d97706", color: "#78350f" };
    case "cofactor":
    case "vitamin":
    case "coenzyme":
      return { fill: "#ede9fe", stroke: "#7c3aed", color: "#4c1d95" };
    case "drug":
    case "inhibitor":
    case "toxin":
      return { fill: "#fee2e2", stroke: "#dc2626", color: "#991b1b" };
    case "disease":
    case "deficiency":
    case "pathology":
      return { fill: "#fff1f2", stroke: "#be123c", color: "#9f1239" };
    case "hormone":
    case "signal":
      return { fill: "#fef3c7", stroke: "#d97706", color: "#78350f" };
    case "pearl":
      return { fill: "#fffbeb", stroke: "#d97706", color: "#78350f" };
    default:
      return { fill: n.fill, stroke: n.stroke, color: n.color };
  }
}

/** Deterministic box sizing based on measured text widths so boxes never collide or shrink unreadably. */
function sizeForNode(n: MedicalSpecNode, maxW = 210, fs = 13.5): { w: number; h: number } {
  const shape = n.shape ?? "rounded";
  if (shape === "graph") return { w: Math.max(320, Math.min(460, maxW)), h: 270 };
  if (shape === "membrane") return n.orient === "vertical" ? { w: 22, h: 520 } : { w: 420, h: 22 };
  if (shape === "brace") return n.orient === "horizontal" ? { w: 160, h: 24 } : { w: 24, h: 120 };
  if (shape === "cross" || shape === "star") return { w: 34, h: 34 };
  if (BIO_SET.has(shape)) {
    if (shape === "channel" || shape === "transporter") return { w: 60, h: 40 };
    if (shape === "pump") return { w: 48, h: 48 };
    if (shape === "gpcr" || shape === "receptor") return { w: 62, h: 52 };
    if (shape === "cell") return { w: 120, h: 86 };
    if (shape === "synapse") return { w: 110, h: 92 };
    return { w: 92, h: 74 };
  }
  const innerMax = shape === "diamond" ? Math.min(130, maxW * 0.52) : shape === "ellipse" ? Math.min(165, maxW * 0.72) : Math.min(maxW - 18, 220);
  const lines = wrapText(n.text || " ", Math.max(60, innerMax), fs, !!n.bold);
  const tw = lines.reduce((m, l) => Math.max(m, measureText(l, fs, !!n.bold)), 0);
  const th = Math.max(1, lines.length) * fs * 1.24;
  if (shape === "diamond") {
    return { w: Math.min(maxW + 20, Math.max(104, Math.ceil(tw / 0.52 + 24))), h: Math.max(54, Math.ceil(th / 0.5 + 16)) };
  }
  if (shape === "ellipse") {
    return { w: Math.min(maxW, Math.max(100, Math.ceil(tw / 0.72 + 22))), h: Math.max(44, Math.ceil(th / 0.68 + 14)) };
  }
  if (shape === "pill") {
    return { w: Math.min(maxW, Math.max(72, Math.ceil(tw + 28))), h: Math.max(32, Math.ceil(th + 14)) };
  }
  return {
    w: Math.min(maxW, Math.max(92, Math.ceil(tw + 24))),
    h: Math.max(38, Math.ceil(th + 16)),
  };
}

function makeBox(cx: number, cy: number, w: number, h: number): Box {
  return [Math.round(cx - w / 2), Math.round(cy - h / 2), Math.round(cx + w / 2), Math.round(cy + h / 2)];
}

function isSatelliteRole(n: MedicalSpecNode): boolean {
  if (n.placement === "inhibitor" || n.placement === "cofactor" || n.placement === "disease" || n.placement === "satellite") return true;
  return ["drug", "inhibitor", "toxin", "cofactor", "vitamin", "coenzyme", "disease", "deficiency", "pathology"].includes(n.role ?? "");
}

function isPearlNode(n: MedicalSpecNode): boolean {
  return n.placement === "pearl" || n.role === "pearl";
}

function buildRawNode(n: MedicalSpecNode, box: Box, extra: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  const pal = rolePalette(n);
  return {
    id: n.id,
    text: n.text,
    box,
    shape: n.shape ?? "rounded",
    ...(n.role ? { role: n.role } : {}),
    ...(pal.fill ? { fill: pal.fill } : {}),
    ...(pal.stroke ? { stroke: pal.stroke } : {}),
    ...(pal.color ? { color: pal.color } : {}),
    ...(n.bold ? { bold: true } : {}),
    ...(n.italic ? { italic: true } : {}),
    ...(n.align ? { align: n.align } : {}),
    ...(n.border ? { border: n.border } : {}),
    ...(n.badge ? { badge: n.badge } : {}),
    ...(n.rotate != null ? { rotate: n.rotate } : {}),
    ...(n.orient ? { orient: n.orient } : {}),
    ...(n.pos ? { pos: n.pos } : {}),
    ...(n.graph ? { graph: n.graph } : {}),
    ...extra,
  };
}

/** Topological rank for DAGs (ignores back-edges safely via active-stack DFS). */
function computeRanks(nodeIds: string[], edges: MedicalSpecEdge[]): Map<string, number> {
  const idSet = new Set(nodeIds);
  const adj = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const id of nodeIds) {
    adj.set(id, []);
    indeg.set(id, 0);
  }
  for (const e of edges) {
    if (!idSet.has(e.from) || !idSet.has(e.to) || e.from === e.to) continue;
    if (e.type === "inhibit" || e.dashed) continue;
    adj.get(e.from)!.push(e.to);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  // Kahn's algorithm with longest-path rank accumulation; break cycles by lowest remaining indeg
  const rank = new Map<string, number>();
  const remIndeg = new Map(indeg);
  const visited = new Set<string>();
  const queue = nodeIds.filter((id) => (remIndeg.get(id) ?? 0) === 0);
  for (const id of queue) rank.set(id, 0);

  while (visited.size < nodeIds.length) {
    if (!queue.length) {
      const next = nodeIds.find((id) => !visited.has(id));
      if (!next) break;
      if (!rank.has(next)) rank.set(next, 0);
      queue.push(next);
    }
    const u = queue.shift()!;
    if (visited.has(u)) continue;
    visited.add(u);
    const ru = rank.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      if (visited.has(v)) continue;
      rank.set(v, Math.max(rank.get(v) ?? 0, ru + 1));
      const d = (remIndeg.get(v) ?? 1) - 1;
      remIndeg.set(v, d);
      if (d <= 0) queue.push(v);
    }
  }
  return rank;
}

/** Finds a main directed cycle of length >= 3 if present (for metabolic cycles like TCA / Urea). */
function findLongestCycle(nodeIds: string[], edges: MedicalSpecEdge[]): string[] {
  const idSet = new Set(nodeIds);
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of edges) {
    if (!idSet.has(e.from) || !idSet.has(e.to) || e.from === e.to) continue;
    if (e.type === "inhibit") continue;
    adj.get(e.from)!.push(e.to);
  }
  let best: string[] = [];
  for (const start of nodeIds) {
    const path: string[] = [start];
    const seen = new Set<string>([start]);
    const dfs = (u: string, depth: number) => {
      if (depth > 12) return;
      for (const v of adj.get(u) ?? []) {
        if (v === start && path.length >= 3) {
          if (path.length > best.length) best = [...path];
        } else if (!seen.has(v) && v > start) {
          seen.add(v);
          path.push(v);
          dfs(v, depth + 1);
          path.pop();
          seen.delete(v);
        }
      }
    };
    dfs(start, 0);
  }
  return best;
}

/** Prevents vertical collisions within a column of placed centers by pushing overlapping Y boxes apart cleanly. */
function decollideColumn(items: { id: string; cy: number; h: number }[], minY: number, maxY: number, gap = 14) {
  items.sort((a, b) => a.cy - b.cy);
  for (let i = 0; i < items.length; i++) {
    const topMin = i === 0 ? minY + items[i].h / 2 : items[i - 1].cy + items[i - 1].h / 2 + gap + items[i].h / 2;
    if (items[i].cy < topMin) items[i].cy = topMin;
  }
  // If pushed past maxY, compress upward from bottom
  const last = items[items.length - 1];
  if (last && last.cy + last.h / 2 > maxY) {
    const over = last.cy + last.h / 2 - maxY;
    for (const it of items) it.cy -= over;
    for (let i = 0; i < items.length; i++) {
      const topMin = i === 0 ? minY + items[i].h / 2 : items[i - 1].cy + items[i - 1].h / 2 + 8 + items[i].h / 2;
      if (items[i].cy < topMin) items[i].cy = topMin;
    }
  }
}

/** Converts a coordinate-free MedicalDiagramSpec into a clean, deterministically laid-out DiagramScene. */
export function layoutMedicalSpec(spec: MedicalDiagramSpec): { scene: DiagramScene; warnings: string[] } {
  const W = 1000;
  const pearls = spec.nodes.filter(isPearlNode);
  const mainNodes = spec.nodes.filter((n) => !isPearlNode(n));
  const titleH = spec.subtitle ? 64 : 48;
  const pearlH = pearls.length ? 115 : 0;
  const contentTop = titleH + 16;

  const rawNodes: Record<string, unknown>[] = [
    { id: "_title", text: spec.title, box: [80, 10, W - 80, 40], shape: "text", bold: true, size: 20, color: "#0f172a" },
  ];
  if (spec.subtitle) {
    rawNodes.push({ id: "_subtitle", text: spec.subtitle, box: [100, 40, W - 100, 62], shape: "text", size: 12.5, color: "#475569" });
  }
  const rawComps: Record<string, unknown>[] = [];
  const rawEdges: Record<string, unknown>[] = spec.edges.map((e) => ({ ...e }));

  let contentBottom = 760 - pearlH;

  if (spec.archetype === "cycle" && findLongestCycle(mainNodes.map(n=>n.id),spec.edges).length>=3) {
    contentBottom = layoutCycle(spec, mainNodes, rawComps, rawNodes, rawEdges, contentTop, contentBottom);
  } else if (spec.archetype === "epithelial_cell") {
    contentBottom = layoutEpithelialCell(spec, mainNodes, rawComps, rawNodes, rawEdges, contentTop, contentBottom);
  } else if (spec.archetype === "comparison_panels") {
    contentBottom = layoutComparisonPanels(spec, mainNodes, rawComps, rawNodes, contentTop, contentBottom);
  } else if (spec.archetype === "synapse") {
    contentBottom = layoutSynapse(spec, mainNodes, rawComps, rawNodes, contentTop, contentBottom);
  } else if (spec.archetype === "composite") {
    contentBottom = layoutComposite(spec, mainNodes, rawComps, rawNodes, rawEdges, contentTop, contentBottom);
  } else {
    contentBottom = layoutPathway(spec, mainNodes, rawComps, rawNodes, rawEdges, contentTop, contentBottom);
  }

  // Bottom clinical pearl callout strip (left-aligned bullets)
  if (pearls.length) {
    const py0 = contentBottom + 18;
    const gap = 16;
    const pw = (W - 48 - gap * (pearls.length - 1)) / pearls.length;
    let maxPBottom = py0 + 90;
    pearls.forEach((p, idx) => {
      const sz = sizeForNode(p, Math.max(240, pw - 8), 12.5);
      const bh = Math.max(76, Math.min(130, sz.h));
      const x0 = 24 + idx * (pw + gap);
      rawNodes.push(buildRawNode(p, [Math.round(x0), Math.round(py0), Math.round(x0 + pw), Math.round(py0 + bh)], { align: p.align ?? "left" }));
      maxPBottom = Math.max(maxPBottom, py0 + bh);
    });
    contentBottom = maxPBottom;
  }

  const canvasH = Math.max(800, Math.min(1500, Math.ceil(contentBottom + 24)));
  return normalizeScene(
    {
      title: spec.title,
      compartments: rawComps,
      nodes: rawNodes,
      edges: rawEdges,
      shapes: [],
    },
    { grid: { w: W, h: canvasH }, canvas: { w: W, h: canvasH }, fontSize: 14 },
  );
}

// ---------------------------------------------------------------- Archetype 1: Pathway / Cascade

function layoutPathway(
  spec: MedicalDiagramSpec,
  nodes: MedicalSpecNode[],
  rawComps: Record<string, unknown>[],
  rawNodes: Record<string, unknown>[],
  rawEdges: Record<string, unknown>[],
  topY: number,
  bottomY: number,
): number {
  const comps = spec.compartments.length
    ? spec.compartments
    : [{ id: "_default", label: "", style: "none" as CompartmentStyle }];
  const edgeMap = new Map(spec.edges.map((e) => [e.id, e]));
  const nodeIds = new Set(nodes.map((n) => n.id));

  // Separate backbone nodes from satellite nodes (drugs, inhibitors, cofactors, diseases, or edge-docked enzyme/RLS callouts)
  const satellites = new Set<string>();
  const dockedEdgeIds = new Map<string, string>();
  for (const n of nodes) {
    const touches = spec.edges.filter((e) => e.from === n.id || e.to === n.id);
    const targetsEdge = touches.some((e) => edgeMap.has(e.to) || edgeMap.has(e.from));
    const onlyTargetsEdges = touches.length > 0 && touches.every((e) => edgeMap.has(e.to) || edgeMap.has(e.from));
    const isEdgeEnzyme = onlyTargetsEdges && ["enzyme", "ratelimiting"].includes(n.role ?? "");
    if (isEdgeEnzyme) {
      satellites.add(n.id);
      const targetEdgeId = touches.map((e) => (edgeMap.has(e.to) ? e.to : e.from)).find((id) => edgeMap.has(id));
      if (targetEdgeId) dockedEdgeIds.set(targetEdgeId, n.text.toLowerCase().trim());
      continue;
    }
    if (!isSatelliteRole(n)) continue;
    const isInhibitor = touches.every((e) => e.type === "inhibit" || e.dashed || e.sign != null);
    if (targetsEdge || isInhibitor || touches.length <= 1) satellites.add(n.id);
  }
  // Avoid duplicating the identical enzyme name both on the edge and in an edge-docked enzyme badge
  for (const e of rawEdges) {
    const dockedText = dockedEdgeIds.get(String(e.id));
    if (dockedText && typeof e.label === "string" && e.label.toLowerCase().trim() === dockedText) {
      delete e.label;
    }
  }
  // A standalone vessel stamp puts the label below an empty tube. In a pathway
  // its footprint can consume the whole connector. Keep named steps inside nodes.
  nodes=nodes.map(n=>n.shape==="vessel"&&n.text?.trim()?{...n,shape:"rounded" as const}:n)
  const backbone = nodes.filter((n) => !satellites.has(n.id));
  const satNodes = nodes.filter((n) => satellites.has(n.id));

  const ranks = computeRanks(
    backbone.map((n) => n.id),
    spec.edges,
  );
  const maxRank = Math.max(0, ...backbone.map((n) => ranks.get(n.id) ?? 0));

  // Divide horizontal width across compartments (1..3 columns side-by-side)
  const marginX = 24;
  const compGap = 18;
  const colW = (1000 - marginX * 2 - compGap * (comps.length - 1)) / comps.length;
  const tallest=Math.max(0,...backbone.map(n=>sizeForNode(n,Math.min(205,colW-40)).h))
  const rowStep = Math.max(120,tallest+56, Math.min(148, (bottomY - topY - 70) / Math.max(1, maxRank + 0.5)));
  const finalBottom = Math.max(bottomY, topY + 60 + (maxRank + 1) * rowStep + 26);

  const compBounds = new Map<string, { x0: number; x1: number; cx: number }>();
  comps.forEach((c, idx) => {
    const x0 = marginX + idx * (colW + compGap);
    const x1 = x0 + colW;
    compBounds.set(c.id, { x0, x1, cx: (x0 + x1) / 2 });
    if (c.label || c.style !== "none") {
      const [fill, stroke] = COMP_PALETTE[idx % COMP_PALETTE.length];
      rawComps.push({
        id: c.id,
        label: c.label,
        box: [Math.round(x0), Math.round(topY), Math.round(x1), Math.round(finalBottom)],
        shape: "rounded",
        style: c.style ?? "region",
        fill: c.fill ?? fill,
        stroke: c.stroke ?? stroke,
      });
    }
  });

  // Group backbone nodes by (compartment, rank)
  const posMap = new Map<string, { cx: number; cy: number; w: number; h: number; compId: string }>();
  const defaultComp = comps[0].id;
  const byCompRank = new Map<string, MedicalSpecNode[]>();
  for (const n of backbone) {
    const cid = n.compartment && compBounds.has(n.compartment) ? n.compartment : defaultComp;
    const r = ranks.get(n.id) ?? 0;
    const key = `${cid}::${r}`;
    byCompRank.set(key, [...(byCompRank.get(key) ?? []), n]);
  }

  for (const [key, group] of byCompRank) {
    const [cid, rStr] = key.split("::");
    const r = Number(rStr);
    const b = compBounds.get(cid)!;
    const cy = topY + 58 + tallest/2 + r * rowStep;
    const availW = b.x1 - b.x0 - 28;
    // Leave lateral room for docked satellites when single-column compartment
    const slotW = comps.length === 1 ? Math.min(240, availW * 0.42) : Math.min(205, availW / Math.max(1, group.length) - 12);
    const totalSpan = group.length === 1 ? 0 : Math.min(availW - slotW, (group.length - 1) * (slotW + 24));
    group.forEach((n, i) => {
      const cx = group.length === 1 ? b.cx : b.cx - totalSpan / 2 + (i * totalSpan) / (group.length - 1);
      const sz = sizeForNode(n, slotW);
      posMap.set(n.id, { cx, cy, w: sz.w, h: sz.h, compId: cid });
      rawNodes.push(buildRawNode(n, makeBox(cx, cy, sz.w, sz.h)));
    });
  }

  // Dock satellite nodes (drugs/inhibitors on left, cofactors/diseases on right) next to their target edge or node
  const leftCols = new Map<string, { node: MedicalSpecNode; cx: number; cy: number; w: number; h: number }[]>();
  const rightCols = new Map<string, { node: MedicalSpecNode; cx: number; cy: number; w: number; h: number }[]>();

  for (const s of satNodes) {
    const touches = spec.edges.filter((e) => e.from === s.id || e.to === s.id);
    let targetY = topY + 110;
    let targetComp = s.compartment && compBounds.has(s.compartment) ? s.compartment : defaultComp;
    let targetX = compBounds.get(targetComp)!.cx;

    for (const t of touches) {
      const other = t.from === s.id ? t.to : t.from;
      const te = edgeMap.get(other);
      if (te) {
        const pA = posMap.get(te.from);
        const pB = posMap.get(te.to);
        if (pA && pB) {
          targetY = (pA.cy + pB.cy) / 2;
          targetX = (pA.cx + pB.cx) / 2;
          targetComp = pA.compId;
          break;
        }
      } else if (posMap.has(other)) {
        const p = posMap.get(other)!;
        targetY = p.cy;
        targetX = p.cx;
        targetComp = p.compId;
        break;
      }
    }

    const cb = compBounds.get(targetComp)!;
    const isDrugLike = ["drug", "inhibitor", "toxin"].includes(s.role ?? "") || s.placement === "inhibitor";
    const isLeft = comps.length === 1 ? isDrugLike : targetX - cb.x0 > cb.x1 - targetX ? true : isDrugLike;
    const sz = sizeForNode(s, comps.length === 1 ? 185 : 145, 12.5);
    const colKey = `${targetComp}:${isLeft ? "L" : "R"}`;
    const cx = isLeft
      ? Math.max(cb.x0 + sz.w / 2 + 12, Math.min(targetX - 155, cb.x0 + (cb.x1 - cb.x0) * 0.2))
      : Math.min(cb.x1 - sz.w / 2 - 12, Math.max(targetX + 155, cb.x1 - (cb.x1 - cb.x0) * 0.2));
    const bucket = isLeft ? leftCols : rightCols;
    bucket.set(colKey, [...(bucket.get(colKey) ?? []), { node: s, cx, cy: targetY, w: sz.w, h: sz.h }]);
  }

  for (const map of [leftCols, rightCols]) {
    for (const items of map.values()) {
      const col = items.map((x) => ({ id: x.node.id, cy: x.cy, h: x.h }));
      decollideColumn(col, topY + 46, finalBottom - 16, 14);
      const cyById = new Map(col.map((c) => [c.id, c.cy]));
      for (const it of items) {
        const cy = cyById.get(it.node.id) ?? it.cy;
        rawNodes.push(buildRawNode(it.node, makeBox(it.cx, cy, it.w, it.h)));
        posMap.set(it.node.id, { cx: it.cx, cy, w: it.w, h: it.h, compId: defaultComp });
      }
    }
  }

  // Sweep long upward feedback edges cleanly through a verified box-free gutter so they never cross satellites or spine nodes
  const allBoxes = [...posMap.values()].map((p) => ({
    x0: p.cx - p.w / 2,
    y0: p.cy - p.h / 2,
    x1: p.cx + p.w / 2,
    y1: p.cy + p.h / 2,
  }));
  for (const e of rawEdges) {
    const from = String(e.from);
    const to = String(e.to);
    if (!nodeIds.has(from)) continue;
    const pFrom = posMap.get(from);
    let pTo = posMap.get(to);
    if (!pTo && edgeMap.has(to)) {
      const te = edgeMap.get(to)!;
      const a = posMap.get(te.from);
      const b = posMap.get(te.to);
      if (a && b) pTo = { cx: (a.cx + b.cx) / 2, cy: (a.cy + b.cy) / 2, w: 0, h: 0, compId: a.compId };
    }
    if (pFrom && pTo && pFrom.cy - pTo.cy > rowStep * 1.4 && !e.via) {
      const cb = compBounds.get(pFrom.compId) ?? { x0: 24, x1: 976, cx: 500 };
      const minY = Math.min(pFrom.cy, pTo.cy) + 12;
      const maxY = Math.max(pFrom.cy, pTo.cy) - 12;
      const candidates = [
        Math.max(12, cb.x0 - 8),
        Math.min(988, cb.x1 + 8),
        cb.x0 + 14,
        cb.x1 - 14,
        14,
        986,
      ];
      const hitsAt = (x: number) =>
        allBoxes.filter((b) => x >= b.x0 - 8 && x <= b.x1 + 8 && b.y1 >= minY && b.y0 <= maxY).length;
      const viaX = candidates.reduce((best, x) => (hitsAt(x) < hitsAt(best) ? x : best), candidates[0]);
      e.curve = false;
      e.via = [
        [Math.round(viaX), Math.round(pFrom.cy)],
        [Math.round(viaX), Math.round(pTo.cy)],
      ];
    }
  }

  return finalBottom;
}

// ---------------------------------------------------------------- Archetype 2: Metabolic Cycle

function layoutCycle(
  spec: MedicalDiagramSpec,
  nodes: MedicalSpecNode[],
  rawComps: Record<string, unknown>[],
  rawNodes: Record<string, unknown>[],
  rawEdges: Record<string, unknown>[],
  topY: number,
  bottomY: number,
): number {
  const edgeMap = new Map(spec.edges.map((e) => [e.id, e]));
  const explicitRing = nodes.filter((n) => n.placement === "ring");
  let ringIds = explicitRing.map((n) => n.id);
  if (ringIds.length < 3) {
    const detected = findLongestCycle(
      nodes.filter((n) => !isSatelliteRole(n)).map((n) => n.id),
      spec.edges,
    );
    ringIds = detected.length >= 3 ? detected : nodes.filter((n) => !isSatelliteRole(n)).slice(0, 8).map((n) => n.id);
  }
  const ringSet = new Set(ringIds);
  const ringNodes = ringIds.map((id) => nodes.find((n) => n.id === id)!).filter(Boolean);
  const outerNodes = nodes.filter((n) => !ringSet.has(n.id));

  const cx = 500;
  const cy = (topY + bottomY) / 2;
  const R = Math.min(235, Math.max(175, ringNodes.length * 34));

  // Optional single central compartment (e.g. Mitochondrial matrix)
  if (spec.compartments.length) {
    const c = spec.compartments[0];
    rawComps.push({
      id: c.id,
      label: c.label,
      box: [36, Math.round(topY), 964, Math.round(bottomY)],
      shape: "rounded",
      style: c.style ?? "region",
      fill: c.fill ?? "#fffbeb",
      stroke: c.stroke ?? "#d97706",
    });
  }

  const ringAngles = new Map<string, number>();
  ringNodes.forEach((n, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / ringNodes.length;
    ringAngles.set(n.id, angle);
    const nx = cx + R * Math.cos(angle);
    const ny = cy + R * Math.sin(angle);
    const sz = sizeForNode(n, 155, 13);
    rawNodes.push(buildRawNode(n, makeBox(nx, ny, sz.w, sz.h)));
  });

  // Curve consecutive ring edges smoothly
  for (const e of rawEdges) {
    if (ringSet.has(String(e.from)) && ringSet.has(String(e.to)) && e.curve == null) {
      e.curve = true;
    }
  }

  // Place outer nodes (entry/exit metabolites, cofactors, drugs) radially at their connected angle
  const outerPlaced: { node: MedicalSpecNode; angle: number }[] = [];
  outerNodes.forEach((n, idx) => {
    const touch = spec.edges.find((e) => e.from === n.id || e.to === n.id);
    let angle = -Math.PI / 2 + (2 * Math.PI * idx) / Math.max(1, outerNodes.length);
    if (touch) {
      const other = touch.from === n.id ? touch.to : touch.from;
      if (ringAngles.has(other)) {
        angle = ringAngles.get(other)!;
      } else if (edgeMap.has(other)) {
        const te = edgeMap.get(other)!;
        const a1 = ringAngles.get(te.from);
        const a2 = ringAngles.get(te.to);
        if (a1 != null && a2 != null) {
          // Circular midpoint angle
          angle = Math.atan2(Math.sin(a1) + Math.sin(a2), Math.cos(a1) + Math.cos(a2));
        }
      }
    }
    outerPlaced.push({ node: n, angle });
  });

  // Spread outer nodes that share nearly identical angles
  outerPlaced.sort((a, b) => a.angle - b.angle);
  const minAngularGap = 0.34;
  for (let i = 1; i < outerPlaced.length; i++) {
    if (outerPlaced[i].angle - outerPlaced[i - 1].angle < minAngularGap) {
      outerPlaced[i].angle = outerPlaced[i - 1].angle + minAngularGap;
    }
  }

  const outerRx = Math.min(410, R + 165);
  const outerRy = Math.min((bottomY - topY) / 2 - 36, R + 110);
  for (const item of outerPlaced) {
    const sz = sizeForNode(item.node, 155, 12.5);
    const ox = Math.max(sz.w / 2 + 24, Math.min(1000 - sz.w / 2 - 24, cx + outerRx * Math.cos(item.angle)));
    const oy = Math.max(topY + sz.h / 2 + 20, Math.min(bottomY - sz.h / 2 - 12, cy + outerRy * Math.sin(item.angle)));
    rawNodes.push(buildRawNode(item.node, makeBox(ox, oy, sz.w, sz.h)));
  }

  return bottomY;
}

// ---------------------------------------------------------------- Archetype 3: Epithelial / Membrane Transport Cell

function layoutEpithelialCell(
  spec: MedicalDiagramSpec,
  nodes: MedicalSpecNode[],
  rawComps: Record<string, unknown>[],
  rawNodes: Record<string, unknown>[],
  _rawEdges: Record<string, unknown>[],
  topY: number,
  bottomY: number,
): number {
  const cLumen = spec.compartments.find((c) => c.zone === "lumen" || /lumen|apical|urine|colloid|stomach/i.test(c.label));
  const cBlood = spec.compartments.find((c) => c.zone === "blood" || /blood|interstiti|capillary|basolateral|plasma/i.test(c.label));
  const cCell =
    spec.compartments.find((c) => c !== cLumen && c !== cBlood) ?? { id: "_cell", label: "Epithelial Cell" };

  rawComps.push(
    {
      id: cLumen?.id ?? "_lumen",
      label: cLumen?.label ?? "Lumen",
      box: [20, Math.round(topY), 268, Math.round(bottomY)],
      shape: "rounded",
      style: cLumen?.style ?? "region",
      fill: cLumen?.fill ?? "#eff6ff",
      stroke: cLumen?.stroke ?? "#2563eb",
    },
    {
      id: cCell.id,
      label: cCell.label,
      box: [292, Math.round(topY), 708, Math.round(bottomY)],
      shape: "rounded",
      style: cCell.style ?? "solid",
      fill: cCell.fill ?? "#fffbeb",
      stroke: cCell.stroke ?? "#d97706",
    },
    {
      id: cBlood?.id ?? "_blood",
      label: cBlood?.label ?? "Blood / Interstitium",
      box: [732, Math.round(topY), 980, Math.round(bottomY)],
      shape: "rounded",
      style: cBlood?.style ?? "region",
      fill: cBlood?.fill ?? "#fef2f2",
      stroke: cBlood?.stroke ?? "#dc2626",
    },
  );

  // Crisp vertical apical & basolateral phospholipid bilayers
  rawNodes.push(
    { id: "_apical_mem", text: "", shape: "membrane", orient: "vertical", box: [269, Math.round(topY + 34), 291, Math.round(bottomY - 12)] },
    { id: "_baso_mem", text: "", shape: "membrane", orient: "vertical", box: [709, Math.round(topY + 34), 731, Math.round(bottomY - 12)] },
  );

  const lumenId = cLumen?.id;
  const bloodId = cBlood?.id;
  const apical: MedicalSpecNode[] = [];
  const baso: MedicalSpecNode[] = [];
  const lumenNodes: MedicalSpecNode[] = [];
  const cellNodes: MedicalSpecNode[] = [];
  const bloodNodes: MedicalSpecNode[] = [];

  for (const n of nodes) {
    if (n.shape === "membrane") continue;
    const pl = n.placement ?? "";
    const isMemProtein = ["channel", "transporter", "pump", "gpcr", "receptor"].includes(n.shape ?? "");
    if (/apical/.test(pl)) apical.push(n);
    else if (/baso/.test(pl)) baso.push(n);
    else if (isMemProtein) {
      const touchesBlood = spec.edges.some(
        (e) =>
          (e.from === n.id || e.to === n.id) &&
          nodes.some((x) => (x.id === e.from || x.id === e.to) && (x.compartment === bloodId || x.placement === "blood")),
      );
      if (touchesBlood || n.compartment === bloodId || n.shape === "gpcr" || n.shape === "pump") baso.push(n);
      else apical.push(n);
    } else if (pl === "lumen" || n.compartment === lumenId) lumenNodes.push(n);
    else if (pl === "blood" || n.compartment === bloodId) bloodNodes.push(n);
    else cellNodes.push(n);
  }

  const placeStack = (
    list: MedicalSpecNode[],
    cx: number,
    maxW: number,
    extraFor: (n: MedicalSpecNode) => Record<string, unknown> = () => ({}),
  ) => {
    if (!list.length) return;
    const usableH = bottomY - topY - 90;
    const step = usableH / Math.max(1, list.length);
    const items = list.map((n, i) => {
      const sz = sizeForNode(n, maxW, 12.5);
      return { node: n, id: n.id, cy: topY + 66 + step * (i + 0.5), w: sz.w, h: sz.h };
    });
    decollideColumn(items, topY + 50, bottomY - 18, 18);
    for (const it of items) {
      rawNodes.push(buildRawNode(it.node, makeBox(cx, it.cy, it.w, it.h), extraFor(it.node)));
    }
  };

  placeStack(apical, 280, 74, (n) => ({
    orient: n.orient ?? "horizontal",
    pos: n.pos ?? "below",
    ...(n.shape === "gpcr" || n.shape === "receptor" ? { rotate: n.rotate ?? 90 } : {}),
  }));
  placeStack(baso, 720, 74, (n) => ({
    orient: n.orient ?? "horizontal",
    pos: n.pos ?? "below",
    ...(n.shape === "gpcr" || n.shape === "receptor" ? { rotate: n.rotate ?? 270 } : {}),
  }));
  placeStack(lumenNodes, 138, 185);
  placeStack(cellNodes, 500, 260);
  placeStack(bloodNodes, 858, 185);

  return bottomY;
}

// ---------------------------------------------------------------- Archetype 4: Side-by-Side Comparison Panels

function layoutPanelColumn(
  list: MedicalSpecNode[],
  edges: MedicalSpecEdge[],
  x0: number,
  x1: number,
  topY: number,
  bottomY: number,
): { placed: { node: MedicalSpecNode; cx: number; cy: number; w: number; h: number }[]; maxBottom: number } {
  const pw = x1 - x0;
  const spine = list.filter((n) => !isSatelliteRole(n));
  const sats = list.filter((n) => isSatelliteRole(n));
  const mainList = spine.length ? spine : list;
  const satList = spine.length ? sats : [];

  const ranks = computeRanks(
    mainList.map((n) => n.id),
    edges,
  );
  mainList.sort((a, b) => (ranks.get(a.id) ?? 0) - (ranks.get(b.id) ?? 0));

  const useTwoCol = satList.length > 0 && pw >= 340;
  const spineMaxW = useTwoCol ? Math.max(140, Math.round(pw * 0.52 - 18)) : Math.max(140, Math.round(pw - 32));
  const satMaxW = useTwoCol ? Math.max(120, Math.round(pw * 0.42 - 18)) : spineMaxW;
  const spineCx = useTwoCol ? x0 + pw * 0.30 : (x0 + x1) / 2;
  const satCx = useTwoCol ? x0 + pw * 0.76 : (x0 + x1) / 2;

  const placed: { node: MedicalSpecNode; cx: number; cy: number; w: number; h: number }[] = [];
  const spinePos = new Map<string, number>();

  let y = topY + 62;
  const minStepGap = 28;
  for (const n of mainList) {
    const sz = sizeForNode(n, spineMaxW, 12.5);
    const cy = y + sz.h / 2;
    placed.push({ node: n, cx: spineCx, cy, w: sz.w, h: sz.h });
    spinePos.set(n.id, cy);
    y += sz.h + minStepGap;
  }

  let maxBottom = Math.max(bottomY, y + 10);

  if (satList.length) {
    if (useTwoCol) {
      const satItems = satList.map((s, idx) => {
        const touch = edges.find((e) => e.from === s.id || e.to === s.id);
        const other = touch ? (touch.from === s.id ? touch.to : touch.from) : "";
        const targetY = spinePos.get(other) ?? topY + 72 + idx * 72;
        const sz = sizeForNode(s, satMaxW, 12);
        return { node: s, id: s.id, cy: targetY, w: sz.w, h: sz.h };
      });
      decollideColumn(satItems, topY + 54, maxBottom - 16, 16);
      for (const it of satItems) {
        placed.push({ node: it.node, cx: satCx, cy: it.cy, w: it.w, h: it.h });
        maxBottom = Math.max(maxBottom, it.cy + it.h / 2 + 16);
      }
    } else {
      for (const s of satList) {
        const sz = sizeForNode(s, satMaxW, 12);
        const cy = y + sz.h / 2;
        placed.push({ node: s, cx: satCx, cy, w: sz.w, h: sz.h });
        y += sz.h + 20;
      }
      maxBottom = Math.max(maxBottom, y + 10);
    }
  }

  return { placed, maxBottom };
}

function layoutComparisonPanels(
  spec: MedicalDiagramSpec,
  nodes: MedicalSpecNode[],
  rawComps: Record<string, unknown>[],
  rawNodes: Record<string, unknown>[],
  topY: number,
  bottomY: number,
): number {
  const panels = spec.compartments.length
    ? spec.compartments.slice(0, 4)
    : [
        { id: "_p1", label: "Panel A" },
        { id: "_p2", label: "Panel B" },
      ];
  const marginX = 24;
  const gap = 16;
  const pw = (1000 - marginX * 2 - gap * (panels.length - 1)) / panels.length;

  let maxBottom = bottomY;
  const groups = new Map<string, MedicalSpecNode[]>(panels.map((p) => [p.id, []]));
  nodes.forEach((n, idx) => {
    const pid = n.compartment && groups.has(n.compartment) ? n.compartment : panels[idx % panels.length].id;
    groups.get(pid)!.push(n);
  });

  const colLayouts = panels.map((p, idx) => {
    const x0 = marginX + idx * (pw + gap);
    const x1 = x0 + pw;
    const res = layoutPanelColumn(groups.get(p.id) ?? [], spec.edges, x0, x1, topY, bottomY);
    maxBottom = Math.max(maxBottom, res.maxBottom);
    return { x0, x1, placed: res.placed };
  });

  panels.forEach((p, idx) => {
    const { x0, x1, placed } = colLayouts[idx];
    const [fill, stroke] = COMP_PALETTE[idx % COMP_PALETTE.length];
    rawComps.push({
      id: p.id,
      label: p.label,
      box: [Math.round(x0), Math.round(topY), Math.round(x1), Math.round(maxBottom)],
      shape: "rounded",
      style: p.style ?? "solid",
      fill: p.fill ?? fill,
      stroke: p.stroke ?? stroke,
      labelPos: "top",
    });
    for (const it of placed) {
      rawNodes.push(buildRawNode(it.node, makeBox(it.cx, it.cy, it.w, it.h)));
    }
  });

  return maxBottom;
}

// ---------------------------------------------------------------- Archetype 5: Synapse / Stacked Horizontal Bands

function layoutSynapse(
  spec: MedicalDiagramSpec,
  nodes: MedicalSpecNode[],
  rawComps: Record<string, unknown>[],
  rawNodes: Record<string, unknown>[],
  topY: number,
  bottomY: number,
): number {
  const bands = spec.compartments.length
    ? spec.compartments.slice(0, 4)
    : [
        { id: "_pre", label: "Presynaptic / APC" },
        { id: "_cleft", label: "Synaptic Cleft" },
        { id: "_post", label: "Postsynaptic / Target" },
      ];
  const gap = 14;
  const bh = (bottomY - topY - gap * (bands.length - 1)) / bands.length;
  const groups = new Map<string, MedicalSpecNode[]>(bands.map((b) => [b.id, []]));
  nodes.forEach((n, idx) => {
    const bid = n.compartment && groups.has(n.compartment) ? n.compartment : bands[Math.min(bands.length - 1, Math.floor((idx * bands.length) / Math.max(1, nodes.length)))].id;
    groups.get(bid)!.push(n);
  });

  bands.forEach((b, idx) => {
    const y0 = topY + idx * (bh + gap);
    const y1 = y0 + bh;
    const [fill, stroke] = COMP_PALETTE[idx % COMP_PALETTE.length];
    rawComps.push({
      id: b.id,
      label: b.label,
      box: [24, Math.round(y0), 976, Math.round(y1)],
      shape: "rounded",
      style: b.style ?? "region",
      fill: b.fill ?? fill,
      stroke: b.stroke ?? stroke,
    });
    const list = groups.get(b.id) ?? [];
    if (!list.length) return;
    const stepX = 920 / list.length;
    const cy = (y0 + y1) / 2 + 6;
    list.forEach((n, i) => {
      const sz = sizeForNode(n, Math.min(200, stepX - 24), 12.5);
      const cx = 40 + stepX * (i + 0.5);
      rawNodes.push(buildRawNode(n, makeBox(cx, cy, sz.w, sz.h)));
    });
  });

  return bottomY;
}

// ---------------------------------------------------------------- Archetype 6: Composite (Quantitative Graph + Schematic)

function layoutComposite(
  spec: MedicalDiagramSpec,
  nodes: MedicalSpecNode[],
  rawComps: Record<string, unknown>[],
  rawNodes: Record<string, unknown>[],
  rawEdges: Record<string, unknown>[],
  topY: number,
  bottomY: number,
): number {
  const graphs = nodes.filter((n) => n.shape === "graph" && n.graph);
  const others = nodes.filter((n) => !(n.shape === "graph" && n.graph));
  if (!graphs.length) return layoutPathway(spec, nodes, rawComps, rawNodes, rawEdges, topY, bottomY);

  // Left half: embedded quantitative plot(s) from graphEngine.ts; Right half: mechanistic schematic
  const leftW = others.length ? 470 : 940;
  let finalBottom = bottomY;

  if (others.length) {
    const rightX0 = 516;
    const rightX1 = 976;
    const comp = spec.compartments[0];
    const panel = layoutPanelColumn(others, spec.edges, rightX0, rightX1, topY, bottomY);
    finalBottom = Math.max(finalBottom, panel.maxBottom);
    rawComps.push({
      id: comp?.id ?? "_mech",
      label: comp?.label ?? "Mechanism & Clinical Correlations",
      box: [rightX0, Math.round(topY), rightX1, Math.round(finalBottom)],
      shape: "rounded",
      style: comp?.style ?? "solid",
      fill: comp?.fill ?? "#f8fafc",
      stroke: comp?.stroke ?? "#475569",
    });
    for (const it of panel.placed) {
      rawNodes.push(buildRawNode(it.node, makeBox(it.cx, it.cy, it.w, it.h)));
    }
  }

  const gStep = (finalBottom - topY - 24) / graphs.length;
  graphs.forEach((g, i) => {
    const y0 = topY + 12 + i * gStep;
    const y1 = Math.min(finalBottom - 12, y0 + gStep - 16);
    rawNodes.push(buildRawNode(g, [24, Math.round(y0), Math.round(24 + leftW), Math.round(y1)], { pos: "below" }));
  });

  return finalBottom;
}
