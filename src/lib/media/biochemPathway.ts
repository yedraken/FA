// Reaction-centric biochemical pathway IR: types, parsing of AI JSON, and the choice of how a pathway is drawn.
// Hand-laid plates, simple trees and rings are drawn by pathwayPlates.ts; anything more tangled is laid out by ELKJS here.

import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import type { OrganSystem } from "../types";
import { arrangements, homes, linkId, untidiness, type Arrangement, type LinkKind } from "./pathwayArrange";
import { autoPlan, planFor } from "./pathwayPlans";
import { isEtcPlate, renderEtc, renderLanes, renderRing } from "./pathwayPlates";
import {
  COMP_STYLES,
  compartmentLabel,
  compartmentPad,
  drawCompartment,
  drawCompartmentLabel,
  drawLine,
  drawMetabolite,
  drawReaction,
  measureStr,
  normalizeLens,
  renderPage,
  sizeMetabolite,
  sizeReaction,
  toneFor,
  type ActiveLens,
  type BoxRect,
  type Point,
} from "./pathwayStyle";

export type CompartmentKind =
  | "mitochondria"
  | "cytosol"
  | "er"
  | "lysosome"
  | "nucleus"
  | "blood"
  | "liver"
  | "muscle"
  | "peroxisome"
  | "membrane"
  | "zona_g"
  | "zona_f"
  | "zona_r"
  | "other";

export interface BiochemCompartment {
  id: string;
  label: string;
  kind?: CompartmentKind;
  fill?: string;
  stroke?: string;
}

export interface BiochemMetabolite {
  id: string;
  name: string;
  formula?: string;
  compartment?: string;
  role?: "substrate" | "intermediate" | "product" | "branch" | "entry" | "exit";
  /** For dual_ring or split_cycle placement hints ("left" | "right" | "top" | "bottom" | "branch"). */
  ring?: "left" | "right" | "main" | "branch";
  blindedLabel?: string;
}

export interface BiochemReaction {
  id: string;
  from: string[];
  to: string[];
  enzyme?: string;
  rateLimiting?: boolean;
  reversible?: boolean;
  compartment?: string;
  cofactorsIn?: string[];
  byproductsOut?: string[];
  activators?: string[];
  inhibitors?: string[];
  deficiencies?: string[];
  feedbackFrom?: string[];
  feedbackSign?: "-" | "+";
  blindedEnzyme?: string;
  note?: string;
}

export interface BiochemPathwaySpec {
  id?: string;
  title: string;
  subtitle?: string;
  system?: OrganSystem;
  layout?: "layered" | "cycle" | "split_cycle" | "dual_ring";
  direction?: "DOWN" | "RIGHT";
  compartments?: BiochemCompartment[];
  metabolites: BiochemMetabolite[];
  reactions: BiochemReaction[];
  pearls?: string[];
  tags?: string[];
}

export interface PathwayLens {
  /** Highlight matching metabolites, enzymes, inhibitors, activators, or deficiencies. */
  focusTerms?: string[];
  /** Active-recall blind mode. */
  blind?: "none" | "enzymes" | "metabolites" | "deficiencies" | "all";
  showCofactors?: boolean;
  showRegulators?: boolean;
  showDeficiencies?: boolean;
  showPearls?: boolean;
}

export interface PathwayRenderResult {
  svg: string;
  width: number;
  height: number;
  engineUsed: "elk" | "cycle" | "split_cycle" | "dual_ring" | "layered_sync";
}

// ---------------------------------------------------------------- Parsing & Normalization

function cleanStr(v: unknown, max = 140): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Words for the drawing. The boxes grow to fit, so the limit only stops runaway answers, and it never cuts a word in half. */
function cleanText(v: unknown, max: number): string {
  const text = cleanStr(v, Infinity);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${(/\s/.test(cut) ? cut.replace(/\s+\S*$/, "") : cut).replace(/[\s,;:(–-]+$/, "")}…`;
}

function cleanStrArr(v: unknown, maxItems = 6, maxLen = 90): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => cleanText(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

/** Validates and normalizes raw AI/user JSON into a safe BiochemPathwaySpec. */
export function parseBiochemPathwaySpec(raw: unknown): BiochemPathwaySpec | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const rawMets = Array.isArray(o.metabolites) ? o.metabolites : [];
  const rawRxs = Array.isArray(o.reactions) ? o.reactions : [];
  if (rawMets.length < 2 || rawRxs.length < 1) return null;

  const validKinds = new Set<CompartmentKind>(Object.keys(COMP_STYLES) as CompartmentKind[]);
  const compartments: BiochemCompartment[] = (Array.isArray(o.compartments) ? o.compartments : [])
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
    .slice(0, 6)
    .map((c, idx) => {
      const label = cleanStr(c.label || c.name, 70);
      const id = cleanStr(c.id, 32) || `c${idx + 1}`;
      const rawKind = cleanStr(c.kind, 24).toLowerCase() as CompartmentKind;
      const inferredKind: CompartmentKind = validKinds.has(rawKind)
        ? rawKind
        : /mito/i.test(label)
          ? "mitochondria"
          : /cyto|cytoplasm/i.test(label)
            ? "cytosol"
            : /blood|plasma|serum/i.test(label)
              ? "blood"
              : /liver|hepato/i.test(label)
                ? "liver"
                : /muscle|myocyte/i.test(label)
                  ? "muscle"
                  : /glomerulosa/i.test(label)
                    ? "zona_g"
                    : /fasciculata/i.test(label)
                      ? "zona_f"
                      : /reticularis/i.test(label)
                        ? "zona_r"
                        : /membrane/i.test(label)
                          ? "membrane"
                          : /er|endoplasmic/i.test(label)
                            ? "er"
                            : /lyso/i.test(label)
                              ? "lysosome"
                              : /peroxi/i.test(label)
                                ? "peroxisome"
                                : "other";
      return {
        id,
        label: label || id,
        kind: inferredKind,
        ...(typeof c.fill === "string" && /^#[0-9a-f]{3,8}$/i.test(c.fill) ? { fill: c.fill } : {}),
        ...(typeof c.stroke === "string" && /^#[0-9a-f]{3,8}$/i.test(c.stroke) ? { stroke: c.stroke } : {}),
      };
    });

  const compIds = new Set(compartments.map((c) => c.id));
  const validRoles = new Set(["substrate", "intermediate", "product", "branch", "entry", "exit"]);
  const metabolites: BiochemMetabolite[] = [];
  const metIds = new Set<string>();
  for (let i = 0; i < Math.min(rawMets.length, 32); i++) {
    const m = rawMets[i];
    if (!m || typeof m !== "object") continue;
    const mo = m as Record<string, unknown>;
    const name = cleanText(mo.name || mo.label || mo.text, 90);
    if (!name) continue;
    const id = cleanStr(mo.id, 32) || `m${i + 1}`;
    if (metIds.has(id)) continue;
    metIds.add(id);
    const comp = cleanStr(mo.compartment, 32);
    const role = cleanStr(mo.role, 20) as BiochemMetabolite["role"];
    const ring = cleanStr(mo.ring, 12) as BiochemMetabolite["ring"];
    metabolites.push({
      id,
      name,
      ...(cleanStr(mo.formula, 24) ? { formula: cleanStr(mo.formula, 24) } : {}),
      ...(comp && compIds.has(comp) ? { compartment: comp } : {}),
      ...(role && validRoles.has(role) ? { role } : {}),
      ...(ring && ["left", "right", "main", "branch"].includes(ring) ? { ring } : {}),
      ...(cleanStr(mo.blindedLabel, 8) ? { blindedLabel: cleanStr(mo.blindedLabel, 8) } : {}),
    });
  }
  if (metabolites.length < 2) return null;

  const reactions: BiochemReaction[] = [];
  for (let i = 0; i < Math.min(rawRxs.length, 36); i++) {
    const r = rawRxs[i];
    if (!r || typeof r !== "object") continue;
    const ro = r as Record<string, unknown>;
    const fromRaw = Array.isArray(ro.from) ? ro.from : typeof ro.from === "string" ? [ro.from] : [];
    const toRaw = Array.isArray(ro.to) ? ro.to : typeof ro.to === "string" ? [ro.to] : [];
    const from = fromRaw.map((x) => cleanStr(x, 32)).filter((id) => metIds.has(id));
    const to = toRaw.map((x) => cleanStr(x, 32)).filter((id) => metIds.has(id));
    if (!from.length || !to.length) continue;
    const comp = cleanStr(ro.compartment, 32);
    const feedbackFrom = (Array.isArray(ro.feedbackFrom) ? ro.feedbackFrom : [])
      .map((x) => cleanStr(x, 32))
      .filter((id) => metIds.has(id));
    reactions.push({
      id: cleanStr(ro.id, 32) || `rx${i + 1}`,
      from,
      to,
      ...(cleanText(ro.enzyme, 120) ? { enzyme: cleanText(ro.enzyme, 120) } : {}),
      ...(ro.rateLimiting === true ? { rateLimiting: true } : {}),
      ...(ro.reversible === true ? { reversible: true } : {}),
      ...(comp && compIds.has(comp) ? { compartment: comp } : {}),
      ...(cleanStrArr(ro.cofactorsIn, 5, 42).length ? { cofactorsIn: cleanStrArr(ro.cofactorsIn, 5, 42) } : {}),
      ...(cleanStrArr(ro.byproductsOut, 5, 42).length ? { byproductsOut: cleanStrArr(ro.byproductsOut, 5, 42) } : {}),
      ...(cleanStrArr(ro.activators, 4, 120).length ? { activators: cleanStrArr(ro.activators, 4, 120) } : {}),
      ...(cleanStrArr(ro.inhibitors, 5, 120).length ? { inhibitors: cleanStrArr(ro.inhibitors, 5, 120) } : {}),
      ...(cleanStrArr(ro.deficiencies, 4, 180).length ? { deficiencies: cleanStrArr(ro.deficiencies, 4, 180) } : {}),
      ...(feedbackFrom.length ? { feedbackFrom } : {}),
      ...(ro.feedbackSign === "+" || ro.feedbackSign === "-" ? { feedbackSign: ro.feedbackSign } : {}),
      ...(cleanText(ro.note, 180) ? { note: cleanText(ro.note, 180) } : {}),
    });
  }
  if (!reactions.length) return null;

  const layout =
    o.layout === "cycle" || o.layout === "split_cycle" || o.layout === "dual_ring" || o.layout === "layered"
      ? o.layout
      : "layered";
  const direction = o.direction === "RIGHT" ? "RIGHT" : "DOWN";
  return {
    ...(cleanStr(o.id, 48) ? { id: cleanStr(o.id, 48) } : {}),
    title: cleanText(o.title, 110) || "Biochemical Pathway",
    ...(cleanText(o.subtitle, 160) ? { subtitle: cleanText(o.subtitle, 160) } : {}),
    layout,
    direction,
    ...(compartments.length ? { compartments } : {}),
    metabolites,
    reactions,
    ...(cleanStrArr(o.pearls, 4, 320).length ? { pearls: cleanStrArr(o.pearls, 4, 320) } : {}),
    ...(cleanStrArr(o.tags, 10, 32).length ? { tags: cleanStrArr(o.tags, 10, 32) } : {}),
  };
}

// ---------------------------------------------------------------- ELKJS layout, for pathways that aren't a plate, tree or ring

let elk: Promise<ELK> | undefined;
/** 1.4 MB, and only tangled pathways need it, so it loads on first use. */
const loadElk = () => (elk ??= import("elkjs/lib/elk.bundled.js").then((m) => new m.default()));

type Sizes = ReturnType<typeof measureForElk>;

function measureForElk(spec: BiochemPathwaySpec, lens: ActiveLens) {
  const deficiency = { n: 0 };
  return {
    mets: new Map(spec.metabolites.map((m, i) => [m.id, sizeMetabolite(m, i, lens)])),
    rxs: new Map(
      spec.reactions.map((rx, i) => {
        const art = sizeReaction(rx, i, lens, deficiency);
        // Side arrows need a straight line to touch, so here cofactors are written inside the enzyme's card.
        const cofactors = [...art.cofactors.inLines.map((t) => ({ t, out: false })), ...art.cofactors.outLines.map((t) => ({ t, out: true }))];
        const w = Math.max(art.w, ...cofactors.map((c) => measureStr(c.t, 13, true) + 22)) + 24;
        return [rx.id, { art, cofactors, w, h: art.h + cofactors.length * 16 + 16 }];
      }),
    ),
  };
}

/** Every arrow of the pathway: between a reaction and one of its metabolites */
const linksOf = (spec: BiochemPathwaySpec): { id: string; rx: BiochemReaction; kind: LinkKind; met: string }[] =>
  spec.reactions.flatMap((rx) => {
    const links = (kind: LinkKind, ids: string[] = []) => ids.map((met, i) => ({ id: linkId(rx, kind, i), rx, kind, met }));
    return [...links("in", rx.from), ...links("out", rx.to), ...links("feedback", rx.feedbackFrom)];
  });

async function layOut(spec: BiochemPathwaySpec, { mets, rxs }: Sizes, flip: Arrangement): Promise<ElkNode> {
  const home = homes(spec);
  const comps = (spec.compartments ?? []).map((c) => ({ c, kids: [] as ElkNode[] }));
  const loose: ElkNode[] = [];
  const kidsOf = (id?: string) => comps.find(({ c }) => c.id === id)?.kids ?? loose;
  for (const [id, { w, h }] of mets) kidsOf(home.met.get(id)).push({ id: `m_${id}`, width: w, height: h });
  for (const [id, { w, h }] of rxs) kidsOf(home.rx.get(id)).push({ id: `rx_${id}`, width: w, height: h });
  const spacing = {
    "elk.spacing.nodeNode": "30",
    "elk.layered.spacing.nodeNodeBetweenLayers": "36",
    // The last stretch into a box has to be long enough to carry its arrowhead or bar.
    "elk.layered.spacing.edgeNodeBetweenLayers": "18",
  };
  const edges: ElkExtendedEdge[] = linksOf(spec).map(({ id, rx, kind, met }) => {
    const ends = kind === "out" ? [`rx_${rx.id}`, `m_${met}`] : [`m_${met}`, `rx_${rx.id}`];
    if (flip.has(id)) ends.reverse();
    return { id, sources: [ends[0]], targets: [ends[1]] };
  });
  return (await loadElk()).layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": spec.direction ?? "DOWN",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.spacing.edgeNode": "20",
      "elk.spacing.edgeEdge": "14",
      "elk.padding": "[top=10,left=28,bottom=14,right=28]",
      // Without this an edge inside a compartment is measured from that compartment, and its arrow floats off.
      "org.eclipse.elk.json.edgeCoords": "ROOT",
      ...spacing,
    },
    children: [
      ...loose,
      ...comps
        .filter(({ kids }) => kids.length)
        .map(({ c, kids }) => {
          const pad = compartmentPad(c) + 4;
          return { id: `c_${c.id}`, layoutOptions: { "elk.padding": `[top=${pad + 26},left=${pad},bottom=${pad},right=${pad}]`, ...spacing }, children: kids };
        }),
    ],
    edges,
  });
}

/** Takes out a kink of a few pixels near the start of an arrow by sliding that end along the box it leaves. */
function straighten(pts: Point[], box: BoxRect) {
  if (pts.length < 4) return;
  const [a, b, c] = pts;
  const axis = Math.abs(a[0] - b[0]) < 0.5 ? 0 : 1;
  const [from, size] = axis ? [box.y, box.h] : [box.x, box.w];
  if (Math.abs(c[axis] - b[axis]) > 10 || c[axis] < from + 14 || c[axis] > from + size - 14) return;
  a[axis] = c[axis];
  pts.splice(1, 2);
}

let lastArranged: { key: string; flip: Arrangement } | undefined;
/** The tidiest arrangement. It is judged on the plain drawing, so switching to a quiz or a highlight doesn't move the organs about. */
async function arrange(spec: BiochemPathwaySpec): Promise<Arrangement> {
  const options = arrangements(spec);
  if (options.length === 1) return options[0];
  const key = JSON.stringify([spec.direction, spec.compartments, spec.metabolites, spec.reactions]);
  if (lastArranged?.key === key) return lastArranged.flip;
  const sizes = measureForElk(spec, normalizeLens(spec));
  let best = { flip: options[0], score: Infinity };
  for (const flip of options) {
    const score = untidiness(await layOut(spec, sizes, flip), flip);
    if (score < best.score) best = { flip, score };
  }
  lastArranged = { key, flip: best.flip };
  return best.flip;
}

async function renderWithElk(spec: BiochemPathwaySpec, lens: ActiveLens): Promise<PathwayRenderResult> {
  const sizes = measureForElk(spec, lens);
  const { mets, rxs } = sizes;
  const comps = (spec.compartments ?? []).map((c) => ({ c }));
  const flip = await arrange(spec);
  const about = new Map(linksOf(spec).map((link) => [link.id, link]));
  const laid = await layOut(spec, sizes, flip);

  const boxes = new Map<string, BoxRect>();
  const collect = (nodes: ElkNode[] = [], ox = 0, oy = 0) => {
    for (const node of nodes) {
      const box = { x: ox + (node.x ?? 0), y: oy + (node.y ?? 0), w: node.width ?? 0, h: node.height ?? 0 };
      boxes.set(node.id, box);
      collect(node.children, box.x, box.y);
    }
  };
  collect(laid.children);

  let arrows = "";
  const runs: BoxRect[] = [];
  const drawEdges = (node: ElkNode) => {
    for (const edge of (node.edges ?? []) as ElkExtendedEdge[]) {
      const info = about.get(edge.id);
      if (!info) continue;
      for (const s of edge.sections ?? []) {
        const pts = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p): Point => [p.x, p.y]);
        if (flip.has(edge.id)) pts.reverse();
        const ends = [`m_${info.met}`, `rx_${info.rx.id}`].map((id) => boxes.get(id)!);
        if (info.kind === "out") ends.reverse();
        straighten(pts, ends[0]);
        straighten(pts.reverse(), ends[1]);
        pts.reverse();
        pts.slice(1).forEach(([x, y], i) => runs.push({ x: Math.min(x, pts[i][0]), y: Math.min(y, pts[i][1]), w: Math.abs(x - pts[i][0]), h: Math.abs(y - pts[i][1]) }));
        const { tone, dimmed } = toneFor(info.rx, lens);
        const feedback = info.kind === "feedback";
        // Leave a gap so the arrowhead shows against the box
        const end = pts[pts.length - 1];
        const before = pts[pts.length - 2];
        const len = Math.hypot(end[0] - before[0], end[1] - before[1]) || 1;
        // Once arrows run both up and down, the ones into an enzyme need heads as well to show which way they go.
        const head = info.kind !== "in" || (flip.size > 0 && !info.rx.reversible);
        const gap = head ? Math.min(5, len / 2) : 0;
        pts[pts.length - 1] = [end[0] - ((end[0] - before[0]) / len) * gap, end[1] - ((end[1] - before[1]) / len) * gap];
        arrows += drawLine(pts, {
          tone: feedback ? (info.rx.feedbackSign === "+" ? "activator" : "inhibitor") : tone,
          dimmed,
          both: info.kind === "in" && info.rx.reversible,
          head,
          radius: 10,
          attrs: `${info.kind === "out" ? "data-to" : "data-from"}="${info.met.replace(/[^\w-]/g, "_")}"${feedback ? ' stroke-dasharray="6 5"' : ""}`,
        });
      }
    }
    node.children?.forEach(drawEdges);
  };
  drawEdges(laid);

  let body = "";
  let labels = "";
  for (const { c } of comps) {
    const box = boxes.get(`c_${c.id}`);
    if (!box) continue;
    body += drawCompartment(c, box);
    const w = compartmentLabel(c).w;
    // Slide the name along the top edge until no arrow runs through it, then try the bottom edge.
    const spots = [box.y + 27, box.y + box.h - 9].flatMap((y) => Array.from({ length: Math.max(1, Math.floor((box.w - w - 46) / 10) + 1) }, (_, i) => ({ x: box.x + 24 + i * 10, y })));
    const clear = spots.find(({ x, y }) => !runs.some((r) => r.x < x + w + 6 && r.x + r.w > x - 6 && r.y < y + 5 && r.y + r.h > y - 13));
    const { x, y } = clear ?? spots[0];
    labels += drawCompartmentLabel(c, x, y);
  }
  let nodes = "";
  for (const [id, art] of mets) nodes += drawMetabolite(art, boxes.get(`m_${id}`)!, lens);
  for (const [id, { art, cofactors }] of rxs) {
    const b = boxes.get(`rx_${id}`)!;
    const dim = toneFor(art.rx, lens).dimmed ? ' opacity="0.32"' : "";
    nodes += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="13" fill="#ffffff" stroke="${art.rx.rateLimiting ? "#c2690a" : "#c5d0dc"}" stroke-width="1.5"${dim}/>`;
    nodes += drawReaction(art, { x: b.x + (b.w - art.w) / 2, y: b.y + 8, w: art.w, h: art.h }, "C", lens).svg;
    cofactors.forEach(({ t, out }, i) => {
      nodes += `<text x="${b.x + b.w / 2}" y="${b.y + 8 + art.h + 13 + i * 16}" text-anchor="middle" font-size="13" font-weight="600" fill="${out ? "#86400f" : "#0f5f57"}"${dim}>${(out ? "→ " : "+ ") + t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text>`;
    });
  }
  return { ...renderPage(spec, lens, { svg: body + labels + arrows + nodes, w: laid.width ?? 760, h: laid.height ?? 500 }, EYEBROW[spec.layout ?? "layered"]), engineUsed: "elk" };
}

// ---------------------------------------------------------------- Public Entrypoints

const EYEBROW: Record<NonNullable<BiochemPathwaySpec["layout"]>, string> = {
  layered: "BIOCHEMISTRY  ·  PATHWAY",
  cycle: "BIOCHEMISTRY  ·  METABOLIC CYCLE",
  split_cycle: "BIOCHEMISTRY  ·  TWO-COMPARTMENT CYCLE",
  dual_ring: "BIOCHEMISTRY  ·  COUPLED CYCLES",
};

/** Plates that need no layout engine: the curated ones, plus any simple tree or single ring. */
function renderPlate(spec: BiochemPathwaySpec, lens: ActiveLens): PathwayRenderResult | null {
  const eyebrow = EYEBROW[spec.layout ?? "layered"];
  if (isEtcPlate(spec)) return renderEtc(spec, lens);
  const plan = planFor(spec);
  if (plan) return renderLanes(spec, lens, plan, spec.layout && spec.layout !== "layered" ? spec.layout : "layered_sync", eyebrow);
  const ring = spec.layout === "cycle" ? renderRing(spec, lens, eyebrow) : null;
  if (ring) return ring;
  const auto = autoPlan(spec);
  return auto ? renderLanes(spec, lens, auto, "layered_sync", eyebrow) : null;
}

export async function renderBiochemPathwayElk(spec: BiochemPathwaySpec, lens?: PathwayLens): Promise<PathwayRenderResult> {
  const activeLens = normalizeLens(spec, lens);
  return renderPlate(spec, activeLens) ?? renderWithElk(spec, activeLens);
}

/** For the template catalogue, whose pathways all have a plate. Use renderBiochemPathwayElk for anything else. */
export function renderBiochemPathwaySync(spec: BiochemPathwaySpec, lens?: PathwayLens): PathwayRenderResult {
  const plate = renderPlate(spec, normalizeLens(spec, lens));
  if (!plate) throw new Error(`"${spec.title}" needs renderBiochemPathwayElk`);
  return plate;
}

/** Extracts all searchable biochemical terms (metabolites, enzymes, inhibitors, deficiencies) from a spec. */
export function pathwayTerms(spec: BiochemPathwaySpec): string[] {
  const out: string[] = [spec.title, ...(spec.tags ?? [])];
  for (const m of spec.metabolites) out.push(m.name);
  for (const r of spec.reactions) {
    if (r.enzyme) out.push(r.enzyme);
    out.push(...(r.inhibitors ?? []), ...(r.activators ?? []), ...(r.deficiencies ?? []), ...(r.cofactorsIn ?? []));
  }
  return out.filter(Boolean);
}
