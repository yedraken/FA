// Reaction-centric biochemical pathway IR, ELKJS compound-graph layout engine,
// specialized cycle / split-cycle / dual-ring renderers, and First Aid SVG renderer.

import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk.bundled.js";
import type { OrganSystem } from "../types";
import { escXml } from "./graphEngine";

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

// ---------------------------------------------------------------- Palette & Text Sizing

const COMP_STYLES: Record<CompartmentKind, { fill: string; stroke: string; badge: string; double?: boolean }> = {
  mitochondria: { fill: "#fffbeb", stroke: "#d97706", badge: "#92400e", double: true },
  cytosol: { fill: "#f0f9ff", stroke: "#2563eb", badge: "#1e40af" },
  er: { fill: "#f5f3ff", stroke: "#7c3aed", badge: "#5b21b6" },
  lysosome: { fill: "#fdf2f8", stroke: "#db2777", badge: "#9d174d" },
  nucleus: { fill: "#eef2ff", stroke: "#4f46e5", badge: "#3730a3", double: true },
  blood: { fill: "#fef2f2", stroke: "#dc2626", badge: "#991b1b" },
  liver: { fill: "#fefce8", stroke: "#ca8a04", badge: "#854d0e" },
  muscle: { fill: "#fff7ed", stroke: "#ea580c", badge: "#9a3412" },
  peroxisome: { fill: "#ecfeff", stroke: "#0891b2", badge: "#155e75" },
  membrane: { fill: "#fffbeb", stroke: "#b45309", badge: "#78350f", double: true },
  zona_g: { fill: "#ecfdf5", stroke: "#059669", badge: "#065f46" },
  zona_f: { fill: "#fffbeb", stroke: "#d97706", badge: "#92400e" },
  zona_r: { fill: "#fdf2f8", stroke: "#db2777", badge: "#9d174d" },
  other: { fill: "#f8fafc", stroke: "#64748b", badge: "#334155" },
};

const METAB_STYLES: Record<NonNullable<BiochemMetabolite["role"]>, { fill: string; stroke: string; text: string }> = {
  substrate: { fill: "#dbeafe", stroke: "#1d4ed8", text: "#0f172a" },
  entry: { fill: "#e0f2fe", stroke: "#0284c7", text: "#0f172a" },
  intermediate: { fill: "#f8fafc", stroke: "#2563eb", text: "#0f172a" },
  product: { fill: "#dcfce7", stroke: "#15803d", text: "#14532d" },
  exit: { fill: "#ecfdf5", stroke: "#059669", text: "#065f46" },
  branch: { fill: "#f3e8ff", stroke: "#7e22ce", text: "#3b0764" },
};

function charWidth(c: string): number {
  if (/[il.,:; |!'()[\]]/.test(c)) return 0.36;
  if (/[mwMW@%→⇌]/.test(c)) return 0.96;
  if (/[A-Z]/.test(c)) return 0.76;
  if (/[^\x00-\x7F]/.test(c)) return 0.9;
  return 0.6;
}

function measureStr(s: string, fontSize: number, bold = false): number {
  let sum = 0;
  for (const c of s) sum += charWidth(c);
  return sum * fontSize * (bold ? 1.07 : 1);
}

function wrapLines(text: string, maxW: number, fontSize: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of text.trim().split(/\n+/)) {
    let row = "";
    for (const rawWord of para.trim().split(/\s+/)) {
      if (!rawWord) continue;
      const parts = measureStr(rawWord, fontSize, bold) > maxW ? rawWord.split(/(?<=[-/])/) : [rawWord];
      for (const word of parts) {
        const candidate = row ? `${row} ${word}` : word;
        if (row && measureStr(candidate, fontSize, bold) > maxW) {
          out.push(row);
          row = word;
        } else {
          row = candidate;
        }
      }
    }
    if (row) out.push(row);
  }
  return out.length ? out : [" "];
}

function finite(n: number | undefined, fallback = 0): number {
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------- Parsing & Normalization

function cleanStr(v: unknown, max = 140): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function cleanStrArr(v: unknown, maxItems = 6, maxLen = 90): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => cleanStr(x, maxLen))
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
    const name = cleanStr(mo.name || mo.label || mo.text, 90);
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
      ...(cleanStr(ro.enzyme, 90) ? { enzyme: cleanStr(ro.enzyme, 90) } : {}),
      ...(ro.rateLimiting === true ? { rateLimiting: true } : {}),
      ...(ro.reversible === true ? { reversible: true } : {}),
      ...(comp && compIds.has(comp) ? { compartment: comp } : {}),
      ...(cleanStrArr(ro.cofactorsIn, 5, 42).length ? { cofactorsIn: cleanStrArr(ro.cofactorsIn, 5, 42) } : {}),
      ...(cleanStrArr(ro.byproductsOut, 5, 42).length ? { byproductsOut: cleanStrArr(ro.byproductsOut, 5, 42) } : {}),
      ...(cleanStrArr(ro.activators, 4, 52).length ? { activators: cleanStrArr(ro.activators, 4, 52) } : {}),
      ...(cleanStrArr(ro.inhibitors, 5, 64).length ? { inhibitors: cleanStrArr(ro.inhibitors, 5, 64) } : {}),
      ...(cleanStrArr(ro.deficiencies, 4, 72).length ? { deficiencies: cleanStrArr(ro.deficiencies, 4, 72) } : {}),
      ...(feedbackFrom.length ? { feedbackFrom } : {}),
      ...(ro.feedbackSign === "+" || ro.feedbackSign === "-" ? { feedbackSign: ro.feedbackSign } : {}),
      ...(cleanStr(ro.note, 110) ? { note: cleanStr(ro.note, 110) } : {}),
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
    title: cleanStr(o.title, 110) || "Biochemical Pathway",
    ...(cleanStr(o.subtitle, 160) ? { subtitle: cleanStr(o.subtitle, 160) } : {}),
    layout,
    direction,
    ...(compartments.length ? { compartments } : {}),
    metabolites,
    reactions,
    ...(cleanStrArr(o.pearls, 4, 220).length ? { pearls: cleanStrArr(o.pearls, 4, 220) } : {}),
    ...(cleanStrArr(o.tags, 10, 32).length ? { tags: cleanStrArr(o.tags, 10, 32) } : {}),
  };
}

// ---------------------------------------------------------------- Lens Helpers

interface ActiveLens {
  terms: string[];
  blind: NonNullable<PathwayLens["blind"]>;
  showCofactors: boolean;
  showRegulators: boolean;
  showDeficiencies: boolean;
  showPearls: boolean;
}

function normalizeLens(lens?: PathwayLens): ActiveLens {
  return {
    terms: (lens?.focusTerms ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 2),
    blind: lens?.blind ?? "none",
    showCofactors: lens?.showCofactors !== false,
    showRegulators: lens?.showRegulators !== false,
    showDeficiencies: lens?.showDeficiencies !== false,
    showPearls: lens?.showPearls !== false,
  };
}

function matchesFocus(text: string, terms: string[]): boolean {
  if (!terms.length) return false;
  const low = text.toLowerCase();
  return terms.some((t) => low.includes(t));
}

function reactionMatchesFocus(rx: BiochemReaction, terms: string[]): boolean {
  if (!terms.length) return false;
  const hay = [
    rx.enzyme,
    rx.note,
    ...(rx.cofactorsIn ?? []),
    ...(rx.byproductsOut ?? []),
    ...(rx.activators ?? []),
    ...(rx.inhibitors ?? []),
    ...(rx.deficiencies ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  return matchesFocus(hay, terms);
}

function displayMetaboliteName(m: BiochemMetabolite, idx: number, lens: ActiveLens): string {
  if (m.blindedLabel) return `Metabolite ${m.blindedLabel}`;
  if (lens.blind === "metabolites" || lens.blind === "all") {
    return `Metabolite ${String.fromCharCode(65 + (idx % 26))}`;
  }
  return m.formula ? `${m.name} (${m.formula})` : m.name;
}

function displayEnzymeName(rx: BiochemReaction, idx: number, lens: ActiveLens): string {
  if (!rx.enzyme) return "";
  if (rx.blindedEnzyme) return `Enzyme ${rx.blindedEnzyme}`;
  if (lens.blind === "enzymes" || lens.blind === "all") return `Enzyme ${idx + 1}`;
  return rx.enzyme;
}

function displayDeficiency(d: string, idx: number, lens: ActiveLens): string {
  if (lens.blind === "deficiencies" || lens.blind === "all") return `Deficiency ${idx + 1}`;
  return d;
}

// ---------------------------------------------------------------- Box & Card Sizing

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function sizeMetabolite(label: string, maxW = 196): { w: number; h: number; lines: string[] } {
  const lines = wrapLines(label, maxW - 26, 13, true);
  const tw = Math.max(...lines.map((l) => measureStr(l, 13, true)), 64);
  return {
    w: Math.min(maxW, Math.max(108, Math.ceil(tw + 28))),
    h: Math.max(38, Math.ceil(lines.length * 17 + 16)),
    lines,
  };
}

function sizeReaction(
  rx: BiochemReaction,
  enzymeLabel: string,
  lens: ActiveLens,
  maxW = 216,
): {
  w: number;
  h: number;
  enzymeLines: string[];
  cofactorInLine: string;
  cofactorOutLine: string;
} {
  const eLines = enzymeLabel ? wrapLines(enzymeLabel, maxW - (rx.rateLimiting ? 46 : 22), 11.5, true) : [];
  const inLine = lens.showCofactors && rx.cofactorsIn?.length ? `In: ${rx.cofactorsIn.join(", ")}` : "";
  const outLine = lens.showCofactors && rx.byproductsOut?.length ? `Out: ${rx.byproductsOut.join(", ")}` : "";
  const inLines = inLine ? wrapLines(inLine, maxW - 20, 10, false) : [];
  const outLines = outLine ? wrapLines(outLine, maxW - 20, 10, false) : [];
  const maxTextW = Math.max(
    ...eLines.map((l) => measureStr(l, 11.5, true) + (rx.rateLimiting ? 30 : 0)),
    ...inLines.map((l) => measureStr(l, 10, false)),
    ...outLines.map((l) => measureStr(l, 10, false)),
    70,
  );
  const w = Math.min(maxW, Math.max(114, Math.ceil(maxTextW + 24)));
  const h = Math.max(
    32,
    Math.ceil(eLines.length * 14.5 + (inLines.length ? inLines.length * 13 + 3 : 0) + (outLines.length ? outLines.length * 13 + 2 : 0) + 14),
  );
  return { w, h, enzymeLines: eLines, cofactorInLine: inLine, cofactorOutLine: outLine };
}

interface SatelliteBadge {
  id: string;
  rxId: string;
  side: "left" | "right";
  kind: "inhibitor" | "deficiency" | "activator";
  text: string;
  w: number;
  h: number;
  lines: string[];
  x: number;
  y: number;
  highlighted: boolean;
}

function buildSatellitesForReaction(
  rx: BiochemReaction,
  lens: ActiveLens,
  defCounter: { n: number },
): SatelliteBadge[] {
  const out: SatelliteBadge[] = [];
  if (lens.showRegulators && rx.inhibitors?.length) {
    for (let i = 0; i < rx.inhibitors.length; i++) {
      const txt = rx.inhibitors[i];
      const lines = wrapLines(txt, 136, 10.5, true);
      const tw = Math.max(...lines.map((l) => measureStr(l, 10.5, true)), 48);
      out.push({
        id: `${rx.id}_inh_${i}`,
        rxId: rx.id,
        side: "left",
        kind: "inhibitor",
        text: txt,
        w: Math.min(168, Math.max(76, Math.ceil(tw + 32))),
        h: Math.max(26, Math.ceil(lines.length * 13.5 + 10)),
        lines,
        x: 0,
        y: 0,
        highlighted: matchesFocus(txt, lens.terms),
      });
    }
  }
  if (lens.showDeficiencies && rx.deficiencies?.length) {
    for (let i = 0; i < rx.deficiencies.length; i++) {
      const rawTxt = rx.deficiencies[i];
      const txt = displayDeficiency(rawTxt, defCounter.n++, lens);
      const lines = wrapLines(txt, 144, 10.5, true);
      const tw = Math.max(...lines.map((l) => measureStr(l, 10.5, true)), 54);
      out.push({
        id: `${rx.id}_def_${i}`,
        rxId: rx.id,
        side: "right",
        kind: "deficiency",
        text: txt,
        w: Math.min(176, Math.max(84, Math.ceil(tw + 32))),
        h: Math.max(28, Math.ceil(lines.length * 13.5 + 12)),
        lines,
        x: 0,
        y: 0,
        highlighted: matchesFocus(rawTxt, lens.terms),
      });
    }
  }
  if (lens.showRegulators && rx.activators?.length) {
    for (let i = 0; i < rx.activators.length; i++) {
      const txt = rx.activators[i];
      const lines = wrapLines(txt, 128, 10.5, true);
      const tw = Math.max(...lines.map((l) => measureStr(l, 10.5, true)), 48);
      out.push({
        id: `${rx.id}_act_${i}`,
        rxId: rx.id,
        side: rx.deficiencies?.length ? "left" : "right",
        kind: "activator",
        text: txt,
        w: Math.min(160, Math.max(72, Math.ceil(tw + 32))),
        h: Math.max(26, Math.ceil(lines.length * 13.5 + 10)),
        lines,
        x: 0,
        y: 0,
        highlighted: matchesFocus(txt, lens.terms),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- SVG Primitives

const SVG_DEFS = `<defs>
  <marker id="bp-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M1 1.5 L9 5 L1 8.5 z" fill="#334155"/>
  </marker>
  <marker id="bp-arrow-hi" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M1 1.5 L9 5 L1 8.5 z" fill="#2563eb"/>
  </marker>
  <marker id="bp-arrow-act" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M1 1.5 L9 5 L1 8.5 z" fill="#059669"/>
  </marker>
  <marker id="bp-tbar" viewBox="0 0 10 12" refX="8" refY="6" markerWidth="8" markerHeight="9" orient="auto">
    <line x1="8" y1="1" x2="8" y2="11" stroke="#dc2626" stroke-width="2.4" stroke-linecap="round"/>
  </marker>
</defs>`;

function svgCompartment(c: BiochemCompartment, box: BoxRect, centered = false): string {
  const st = COMP_STYLES[c.kind ?? "other"] ?? COMP_STYLES.other;
  const fill = c.fill ?? st.fill;
  const stroke = c.stroke ?? st.stroke;
  const inner = st.double
    ? `<rect x="${(box.x + 5).toFixed(1)}" y="${(box.y + 5).toFixed(1)}" width="${Math.max(10, box.w - 10).toFixed(1)}" height="${Math.max(10, box.h - 10).toFixed(1)}" rx="12" fill="none" stroke="${stroke}" stroke-width="1.4" stroke-dasharray="6 4" opacity="0.65"/>`
    : "";
  const labelW = Math.min(box.w - 24, Math.max(88, Math.ceil(measureStr(c.label.toUpperCase(), 10.5, true) + 22)));
  const labelX = centered ? box.x + (box.w - labelW) / 2 : box.x + 12;
  return [
    `<g data-compartment="${escXml(c.id)}">`,
    `<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(1)}" rx="15" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`,
    inner,
    `<rect x="${labelX.toFixed(1)}" y="${(box.y - 10).toFixed(1)}" width="${labelW.toFixed(1)}" height="21" rx="10" fill="${stroke}"/>`,
    `<text x="${(labelX + labelW / 2).toFixed(1)}" y="${(box.y + 4).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.4" fill="#ffffff">${escXml(c.label.toUpperCase())}</text>`,
    `</g>`,
  ].join("");
}

function svgMetabolite(
  m: BiochemMetabolite,
  box: BoxRect,
  lines: string[],
  opts: { dimmed: boolean; highlighted: boolean },
): string {
  const role = m.role ?? "intermediate";
  const st = METAB_STYLES[role] ?? METAB_STYLES.intermediate;
  const op = opts.dimmed ? ' opacity="0.32"' : "";
  const halo = opts.highlighted
    ? `<rect x="${(box.x - 4).toFixed(1)}" y="${(box.y - 4).toFixed(1)}" width="${(box.w + 8).toFixed(1)}" height="${(box.h + 8).toFixed(1)}" rx="14" fill="none" stroke="#f59e0b" stroke-width="3.2"/>`
    : "";
  const cy = box.y + box.h / 2;
  const startY = cy - ((lines.length - 1) * 16.5) / 2 + 4.5;
  const texts = lines
    .map(
      (l, i) =>
        `<text x="${(box.x + box.w / 2).toFixed(1)}" y="${(startY + i * 16.5).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" fill="${st.text}">${escXml(l)}</text>`,
    )
    .join("");
  return `<g data-metabolite="${escXml(m.id)}"${op}>${halo}<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(1)}" rx="11" fill="${st.fill}" stroke="${st.stroke}" stroke-width="${role === "substrate" || role === "product" ? "2.1" : "1.7"}"/>${texts}</g>`;
}

function svgReactionCard(
  rx: BiochemReaction,
  box: BoxRect,
  enzymeLines: string[],
  cofactorInLine: string,
  cofactorOutLine: string,
  opts: { dimmed: boolean; highlighted: boolean },
): string {
  const rls = !!rx.rateLimiting;
  const op = opts.dimmed ? ' opacity="0.32"' : "";
  const halo = opts.highlighted
    ? `<rect x="${(box.x - 4).toFixed(1)}" y="${(box.y - 4).toFixed(1)}" width="${(box.w + 8).toFixed(1)}" height="${(box.h + 8).toFixed(1)}" rx="12" fill="none" stroke="#f59e0b" stroke-width="3.2"/>`
    : "";
  const fill = rls ? "#fef3c7" : "#ffffff";
  const stroke = rls ? "#d97706" : "#64748b";
  const innerRls = rls
    ? `<rect x="${(box.x + 3).toFixed(1)}" y="${(box.y + 3).toFixed(1)}" width="${Math.max(8, box.w - 6).toFixed(1)}" height="${Math.max(8, box.h - 6).toFixed(1)}" rx="7" fill="none" stroke="#d97706" stroke-width="1"/>`
    : "";
  const rlsBadge = rls
    ? `<rect x="${(box.x + box.w - 31).toFixed(1)}" y="${(box.y - 8).toFixed(1)}" width="30" height="15" rx="7" fill="#d97706"/><text x="${(box.x + box.w - 16).toFixed(1)}" y="${(box.y + 3).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">RLS</text>`
    : "";

  const inLines = cofactorInLine ? wrapLines(cofactorInLine, box.w - 18, 10, false) : [];
  const outLines = cofactorOutLine ? wrapLines(cofactorOutLine, box.w - 18, 10, false) : [];
  const totalLinesH =
    enzymeLines.length * 14.5 +
    (inLines.length ? inLines.length * 13 + 3 : 0) +
    (outLines.length ? outLines.length * 13 + 2 : 0);
  let y = box.y + (box.h - totalLinesH) / 2 + 11;
  const cx = box.x + box.w / 2;
  let body = "";
  for (const l of enzymeLines) {
    body += `<text x="${cx.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${rls ? "#92400e" : "#0f4c81"}">${escXml(l)}</text>`;
    y += 14.5;
  }
  if (inLines.length) {
    y += 2;
    for (const l of inLines) {
      body += `<text x="${cx.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#0f766e">${escXml(l)}</text>`;
      y += 13;
    }
  }
  if (outLines.length) {
    y += 1;
    for (const l of outLines) {
      body += `<text x="${cx.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#9a3412">${escXml(l)}</text>`;
      y += 13;
    }
  }
  return `<g data-reaction="${escXml(rx.id)}"${op}>${halo}<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(1)}" rx="9" fill="${fill}" stroke="${stroke}" stroke-width="${rls ? "1.9" : "1.3"}"/>${innerRls}${body}${rlsBadge}</g>`;
}

function svgSatellite(sat: SatelliteBadge, targetX: number, targetY: number, dimmed: boolean, route?: string): string {
  const op = dimmed ? ' opacity="0.28"' : "";
  const isAct = sat.kind === "activator";
  const isDef = sat.kind === "deficiency";
  const fill = isAct ? "#ecfdf5" : isDef ? "#fff1f2" : "#fef2f2";
  const stroke = isAct ? "#059669" : isDef ? "#be123c" : "#dc2626";
  const textCol = isAct ? "#065f46" : isDef ? "#881337" : "#991b1b";
  const halo = sat.highlighted
    ? `<rect x="${(sat.x - 3).toFixed(1)}" y="${(sat.y - 3).toFixed(1)}" width="${(sat.w + 6).toFixed(1)}" height="${(sat.h + 6).toFixed(1)}" rx="10" fill="none" stroke="#f59e0b" stroke-width="2.8"/>`
    : "";
  const fromX = sat.side === "left" ? sat.x + sat.w : sat.x;
  const fromY = sat.y + sat.h / 2;
  const midX = (fromX + targetX) / 2;
  const connector = route ?? `M${fromX.toFixed(1)},${fromY.toFixed(1)} L${midX.toFixed(1)},${fromY.toFixed(1)} L${midX.toFixed(1)},${targetY.toFixed(1)} L${targetX.toFixed(1)},${targetY.toFixed(1)}`;
  const startY = sat.y + sat.h / 2 - ((sat.lines.length - 1) * 13.5) / 2 + 4;
  const prefix = isAct ? "+ " : isDef ? "✕ " : "⊣ ";
  const texts = sat.lines
    .map(
      (l, i) =>
        `<text x="${(sat.x + sat.w / 2).toFixed(1)}" y="${(startY + i * 13.5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${textCol}">${escXml(i === 0 ? prefix + l : l)}</text>`,
    )
    .join("");
  return [
    `<g data-regulator="${escXml(sat.id)}"${op}>`,
    `<path d="${connector}" fill="none" stroke="${stroke}" stroke-width="1.8" ${isDef ? 'stroke-dasharray="4 3"' : ""} marker-end="url(#${isAct ? "bp-arrow-act" : "bp-tbar"})"/>`,
    halo,
    `<rect x="${sat.x.toFixed(1)}" y="${sat.y.toFixed(1)}" width="${sat.w.toFixed(1)}" height="${sat.h.toFixed(1)}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5" ${isDef ? 'stroke-dasharray="5 3"' : ""}/>`,
    texts,
    `</g>`,
  ].join("");
}

function renderHeaderAndPearls(
  spec: BiochemPathwaySpec,
  lens: ActiveLens,
  contentW: number,
  contentSvg: string,
  contentHeight: number,
  eyebrow: string,
): { svg: string; width: number; height: number } {
  const W = Math.max(760, Math.ceil(contentW));
  let headerY = 28;
  let header = `<text x="28" y="${headerY}" font-size="11.5" font-weight="800" letter-spacing="1.1" fill="#0f766e">${escXml(eyebrow)}</text>`;
  if (lens.terms.length) {
    const focusLabel = `FOCUS: ${lens.terms.join(", ").slice(0, 48)}`;
    const fw = Math.min(340, Math.max(100, Math.ceil(measureStr(focusLabel, 10.5, true) + 22)));
    header += `<rect x="${(W - 28 - fw).toFixed(1)}" y="14" width="${fw.toFixed(1)}" height="22" rx="11" fill="#fef3c7" stroke="#d97706" stroke-width="1.3"/>`;
    header += `<text x="${(W - 28 - fw / 2).toFixed(1)}" y="29" text-anchor="middle" font-size="10.5" font-weight="700" fill="#92400e">${escXml(focusLabel)}</text>`;
  } else if (lens.blind !== "none") {
    const bLabel = `BLIND MODE: ${lens.blind.toUpperCase()}`;
    const bw = Math.ceil(measureStr(bLabel, 10.5, true) + 22);
    header += `<rect x="${(W - 28 - bw).toFixed(1)}" y="14" width="${bw.toFixed(1)}" height="22" rx="11" fill="#ede9fe" stroke="#7c3aed" stroke-width="1.3"/>`;
    header += `<text x="${(W - 28 - bw / 2).toFixed(1)}" y="29" text-anchor="middle" font-size="10.5" font-weight="700" fill="#5b21b6">${escXml(bLabel)}</text>`;
  }
  const titleLines = wrapLines(spec.title, W - 56, 22, true);
  for (const l of titleLines) {
    headerY += 27;
    header += `<text x="28" y="${headerY}" font-size="22" font-weight="800" fill="#0f172a">${escXml(l)}</text>`;
  }
  if (spec.subtitle) {
    for (const l of wrapLines(spec.subtitle, W - 56, 13, false)) {
      headerY += 18;
      header += `<text x="28" y="${headerY}" font-size="13" fill="#475569">${escXml(l)}</text>`;
    }
  }
  // Compact legend strip
  headerY += 16;
  header += `<g font-size="10.5" fill="#475569">`;
  header += `<rect x="28" y="${headerY - 10}" width="12" height="12" rx="3" fill="#fef3c7" stroke="#d97706" stroke-width="1.4"/><text x="45" y="${headerY}" font-weight="600">Rate-limiting (RLS)</text>`;
  header += `<rect x="172" y="${headerY - 10}" width="12" height="12" rx="3" fill="#fef2f2" stroke="#dc2626" stroke-width="1.4"/><text x="189" y="${headerY}" font-weight="600">Inhibitor / Drug (⊣)</text>`;
  header += `<rect x="316" y="${headerY - 10}" width="12" height="12" rx="3" fill="#fff1f2" stroke="#be123c" stroke-width="1.4" stroke-dasharray="3 2"/><text x="333" y="${headerY}" font-weight="600">Enzyme Deficiency (✕)</text>`;
  header += `<rect x="478" y="${headerY - 10}" width="12" height="12" rx="3" fill="#ecfdf5" stroke="#059669" stroke-width="1.4"/><text x="495" y="${headerY}" font-weight="600">Activator (+)</text>`;
  header += `</g>`;
  const bodyTop = headerY + 18;

  let pearlsSvg = "";
  let totalH = bodyTop + contentHeight + 22;
  if (lens.showPearls && spec.pearls?.length) {
    const pY = bodyTop + contentHeight + 14;
    const pearlLines: string[] = [];
    for (const p of spec.pearls.slice(0, 4)) {
      const wrapped = wrapLines(`• ${p}`, W - 84, 12, false);
      pearlLines.push(...wrapped);
    }
    const pH = pearlLines.length * 16.5 + 32;
    pearlsSvg += `<rect x="24" y="${pY.toFixed(1)}" width="${(W - 48).toFixed(1)}" height="${pH.toFixed(1)}" rx="12" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.4"/>`;
    pearlsSvg += `<text x="40" y="${(pY + 19).toFixed(1)}" font-size="11" font-weight="800" letter-spacing="0.6" fill="#0f766e">HIGH-YIELD EXAM PEARLS</text>`;
    pearlLines.forEach((l, i) => {
      pearlsSvg += `<text x="40" y="${(pY + 37 + i * 16.5).toFixed(1)}" font-size="12" fill="#1e293b">${escXml(l)}</text>`;
    });
    totalH = pY + pH + 20;
  }

  const H = Math.ceil(totalH);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif">`,
    SVG_DEFS,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`,
    header,
    `<g transform="translate(0 ${bodyTop.toFixed(1)})">${contentSvg}</g>`,
    pearlsSvg,
    `</svg>`,
  ].join("");
  return { svg, width: W, height: H };
}

function decollideVertical(items: { y: number; h: number }[], gap = 10) {
  items.sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  if (items.length) items[0].y = Math.max(4, items[0].y);
  for (let i = 1; i < items.length; i++) {
    const minY = items[i - 1].y + items[i - 1].h + gap;
    if (items[i].y < minY) items[i].y = minY;
  }
}

// ---------------------------------------------------------------- Layout 1: ELKJS Compound Layered Graph

const elkSingleton = new ELK();

interface ElkPlaced {
  compBoxes: Map<string, BoxRect>;
  metBoxes: Map<string, { box: BoxRect; lines: string[]; m: BiochemMetabolite; idx: number }>;
  rxBoxes: Map<
    string,
    { box: BoxRect; rx: BiochemReaction; idx: number; enzymeLines: string[]; cofactorInLine: string; cofactorOutLine: string }
  >;
  edgePaths: { d: string; reversible?: boolean; highlighted: boolean; dimmed: boolean }[];
  width: number;
  height: number;
}

function collectAbsoluteCoords(
  node: ElkNode,
  ox: number,
  oy: number,
  out: Map<string, BoxRect>,
  edgeList: { edge: ElkExtendedEdge; ox: number; oy: number }[],
) {
  const x = ox + finite(node.x, 0);
  const y = oy + finite(node.y, 0);
  if (node.id !== "root") {
    out.set(node.id, { x, y, w: finite(node.width, 0), h: finite(node.height, 0) });
  }
  if (node.edges) {
    for (const e of node.edges) edgeList.push({ edge: e, ox: x, oy: y });
  }
  if (node.children) {
    for (const ch of node.children) collectAbsoluteCoords(ch, x, y, out, edgeList);
  }
}

async function computeElkLayout(spec: BiochemPathwaySpec, lens: ActiveLens): Promise<ElkPlaced> {
  const comps = spec.compartments ?? [];
  const compSet = new Set(comps.map((c) => c.id));
  const metSizes = new Map<string, { w: number; h: number; lines: string[]; m: BiochemMetabolite; idx: number }>();
  spec.metabolites.forEach((m, idx) => {
    const label = displayMetaboliteName(m, idx, lens);
    metSizes.set(m.id, { ...sizeMetabolite(label), m, idx });
  });

  const rxSizes = new Map<
    string,
    {
      w: number;
      h: number;
      rx: BiochemReaction;
      idx: number;
      enzymeLines: string[];
      cofactorInLine: string;
      cofactorOutLine: string;
    }
  >();
  spec.reactions.forEach((rx, idx) => {
    const hasCard =
      !!rx.enzyme ||
      !!rx.rateLimiting ||
      (lens.showCofactors && !!(rx.cofactorsIn?.length || rx.byproductsOut?.length)) ||
      (lens.showRegulators && !!(rx.inhibitors?.length || rx.activators?.length)) ||
      (lens.showDeficiencies && !!rx.deficiencies?.length) ||
      rx.from.length > 1 ||
      rx.to.length > 1;
    if (!hasCard) return;
    const eLabel = displayEnzymeName(rx, idx, lens) || (rx.reversible ? "⇌" : "→");
    rxSizes.set(rx.id, { ...sizeReaction(rx, eLabel, lens), rx, idx });
  });

  const dir = spec.direction ?? "DOWN";
  const compChildren = new Map<string, ElkNode[]>();
  for (const c of comps) compChildren.set(c.id, []);
  const topChildren: ElkNode[] = [];

  for (const [id, info] of metSizes) {
    const node: ElkNode = { id: `m_${id}`, width: info.w, height: info.h };
    if (info.m.compartment && compSet.has(info.m.compartment)) {
      compChildren.get(info.m.compartment)!.push(node);
    } else {
      topChildren.push(node);
    }
  }
  for (const [id, info] of rxSizes) {
    const node: ElkNode = { id: `rx_${id}`, width: info.w, height: info.h };
    const inferredComp =
      info.rx.compartment && compSet.has(info.rx.compartment)
        ? info.rx.compartment
        : info.rx.from[0]
          ? metSizes.get(info.rx.from[0])?.m.compartment
          : undefined;
    if (inferredComp && compSet.has(inferredComp)) {
      compChildren.get(inferredComp)!.push(node);
    } else {
      topChildren.push(node);
    }
  }

  for (const c of comps) {
    const kids = compChildren.get(c.id) ?? [];
    if (!kids.length) continue;
    topChildren.push({
      id: `comp_${c.id}`,
      layoutOptions: {
        "elk.padding": "[top=32,left=26,bottom=24,right=26]",
        "elk.direction": dir,
        "elk.spacing.nodeNode": "30",
        "elk.layered.spacing.nodeNodeBetweenLayers": "34",
      },
      children: kids,
    });
  }

  const edges: ElkExtendedEdge[] = [];
  const edgeMeta = new Map<string, { reversible?: boolean; rx: BiochemReaction }>();
  for (const rx of spec.reactions) {
    if (rxSizes.has(rx.id)) {
      rx.from.forEach((f, i) => {
        const eid = `e_${rx.id}_in_${i}`;
        edges.push({ id: eid, sources: [`m_${f}`], targets: [`rx_${rx.id}`] });
        edgeMeta.set(eid, { reversible: rx.reversible, rx });
      });
      rx.to.forEach((t, i) => {
        const eid = `e_${rx.id}_out_${i}`;
        edges.push({ id: eid, sources: [`rx_${rx.id}`], targets: [`m_${t}`] });
        edgeMeta.set(eid, { reversible: rx.reversible, rx });
      });
    } else {
      rx.from.forEach((f, fi) => {
        rx.to.forEach((t, ti) => {
          const eid = `e_${rx.id}_d_${fi}_${ti}`;
          edges.push({ id: eid, sources: [`m_${f}`], targets: [`m_${t}`] });
          edgeMeta.set(eid, { reversible: rx.reversible, rx });
        });
      });
    }
  }

  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": dir,
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.spacing.nodeNode": "34",
      "elk.layered.spacing.nodeNodeBetweenLayers": "36",
      "elk.spacing.edgeNode": "20",
      "elk.spacing.edgeEdge": "14",
      "elk.padding": "[top=22,left=28,bottom=24,right=28]",
    },
    children: topChildren,
    edges,
  };

  const laid = await elkSingleton.layout(graph);
  const abs = new Map<string, BoxRect>();
  const elkEdges: { edge: ElkExtendedEdge; ox: number; oy: number }[] = [];
  collectAbsoluteCoords(laid, 0, 0, abs, elkEdges);

  const compBoxes = new Map<string, BoxRect>();
  for (const c of comps) {
    const b = abs.get(`comp_${c.id}`);
    if (b) compBoxes.set(c.id, b);
  }
  const metBoxes = new Map<string, { box: BoxRect; lines: string[]; m: BiochemMetabolite; idx: number }>();
  for (const [id, info] of metSizes) {
    const b = abs.get(`m_${id}`);
    if (b) metBoxes.set(id, { box: b, lines: info.lines, m: info.m, idx: info.idx });
  }
  const rxBoxes = new Map<
    string,
    { box: BoxRect; rx: BiochemReaction; idx: number; enzymeLines: string[]; cofactorInLine: string; cofactorOutLine: string }
  >();
  for (const [id, info] of rxSizes) {
    const b = abs.get(`rx_${id}`);
    if (b) rxBoxes.set(id, { box: b, ...info });
  }

  const hasFocus = lens.terms.length > 0;
  const edgePaths: { d: string; reversible?: boolean; highlighted: boolean; dimmed: boolean }[] = [];
  for (const { edge, ox, oy } of elkEdges) {
    const meta = edgeMeta.get(edge.id);
    const sections = edge.sections ?? [];
    for (const sec of sections) {
      const pts: [number, number][] = [
        [ox + finite(sec.startPoint.x), oy + finite(sec.startPoint.y)],
        ...(sec.bendPoints ?? []).map((bp): [number, number] => [ox + finite(bp.x), oy + finite(bp.y)]),
        [ox + finite(sec.endPoint.x), oy + finite(sec.endPoint.y)],
      ];
      const d = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
      const hi = meta ? reactionMatchesFocus(meta.rx, lens.terms) : false;
      edgePaths.push({ d, reversible: meta?.reversible, highlighted: hi, dimmed: hasFocus && !hi });
    }
  }

  return {
    compBoxes,
    metBoxes,
    rxBoxes,
    edgePaths,
    width: finite(laid.width, 760),
    height: finite(laid.height, 500),
  };
}

function renderLayeredFromPlaced(
  spec: BiochemPathwaySpec,
  lens: ActiveLens,
  placed: ElkPlaced,
  engineUsed: PathwayRenderResult["engineUsed"],
): PathwayRenderResult {
  const plan = planFor(spec);
  // Build & dock regulator/deficiency satellites into left/right margin lanes so they NEVER collide with backbone
  const defCounter = { n: 0 };
  const leftSats: SatelliteBadge[] = [];
  const rightSats: SatelliteBadge[] = [];
  for (const rx of spec.reactions) {
    const rb = placed.rxBoxes.get(rx.id);
    if (!rb) continue;
    const sats = buildSatellitesForReaction(rx, lens, defCounter);
    for (const s of sats) {
      if (plan) s.side = plan.left.includes(rx.id) ? "left" : "right";
      else if (rb.box.x + rb.box.w / 2 < placed.width * 0.4) s.side = "left";
      else if (rb.box.x + rb.box.w / 2 > placed.width * 0.6) s.side = "right";
      s.y = rb.box.y + rb.box.h / 2 - s.h / 2;
      if (s.side === "left") leftSats.push(s);
      else rightSats.push(s);
    }
  }
  for (const lane of [leftSats, rightSats]) {
    // Centre each fan of regulators on its enzyme before resolving nearby groups.
    const groups = new Map<string, SatelliteBadge[]>();
    for (const sat of lane) {
      const siblings = groups.get(sat.rxId) ?? [];
      siblings.push(sat);
      groups.set(sat.rxId, siblings);
    }
    for (const group of groups.values()) {
      const box = placed.rxBoxes.get(group[0].rxId)!.box;
      const height = group.reduce((sum, sat) => sum + sat.h + 10, -10);
      let y = Math.max(4, box.y + (box.h - height) / 2);
      for (const sat of group) {
        sat.y = y;
        y += sat.h + 10;
      }
    }
    decollideVertical(lane, 10);
  }

  const leftLaneW = leftSats.length ? Math.max(...leftSats.map((s) => s.w)) + 44 : 0;
  const rightLaneW = rightSats.length ? Math.max(...rightSats.map((s) => s.w)) + 44 : 0;
  const feedbackCount = spec.reactions.reduce((n, r) => n + (r.feedbackFrom?.length ?? 0), 0);
  const feedbackGutter = feedbackCount ? 22 + feedbackCount * 14 : 0;

  const shiftX = leftLaneW + feedbackGutter + 12 + Math.max(0, (760 - leftLaneW - feedbackGutter - placed.width - rightLaneW - 36) / 2);
  const shiftY = 12;
  const contentW = shiftX + placed.width + rightLaneW + 24;
  const maxSatBottom = Math.max(
    0,
    ...leftSats.map((s) => s.y + s.h + shiftY),
    ...rightSats.map((s) => s.y + s.h + shiftY),
  );
  const contentH = Math.max(placed.height + shiftY + 12, maxSatBottom + 16);

  const hasFocus = lens.terms.length > 0;
  let body = "";

  // 1. Compartments
  for (const c of spec.compartments ?? []) {
    const b = placed.compBoxes.get(c.id);
    if (!b) continue;
    body += svgCompartment(c, { x: b.x + shiftX, y: b.y + shiftY, w: b.w, h: b.h }, engineUsed === "split_cycle");
  }

  // 2. Orthogonal backbone edges
  for (const ep of placed.edgePaths) {
    const shiftedD = ep.d.replace(/([ML])(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, cmd, xs, ys) => {
      return `${cmd}${(Number(xs) + shiftX).toFixed(1)},${(Number(ys) + shiftY).toFixed(1)}`;
    });
    const stroke = ep.highlighted ? "#2563eb" : "#334155";
    const op = ep.dimmed ? ' opacity="0.28"' : "";
    const startMarker = ep.reversible ? ` marker-start="url(#${ep.highlighted ? "bp-arrow-hi" : "bp-arrow"})"` : "";
    body += `<path d="${shiftedD}" fill="none" stroke="${stroke}" stroke-width="${ep.highlighted ? "2.6" : "2"}" stroke-linejoin="round"${startMarker} marker-end="url(#${ep.highlighted ? "bp-arrow-hi" : "bp-arrow"})"${op}/>`;
  }

  // 3. Feedback arcs routed cleanly in outer left gutter
  let fbLane = 0;
  for (const rx of spec.reactions) {
    if (!rx.feedbackFrom?.length) continue;
    const rb = placed.rxBoxes.get(rx.id);
    if (!rb) continue;
    for (const srcId of rx.feedbackFrom) {
      const mb = placed.metBoxes.get(srcId);
      if (!mb) continue;
      const gx = leftLaneW + 16 + fbLane * 14;
      fbLane++;
      const sy = mb.box.y + shiftY + mb.box.h / 2;
      const sx = mb.box.x + shiftX;
      const ty = rb.box.y + shiftY + rb.box.h / 2;
      const tx = rb.box.x + shiftX;
      const isPos = rx.feedbackSign === "+";
      const col = isPos ? "#059669" : "#dc2626";
      const d = `M${sx.toFixed(1)},${sy.toFixed(1)} L${gx.toFixed(1)},${sy.toFixed(1)} L${gx.toFixed(1)},${ty.toFixed(1)} L${(tx - 4).toFixed(1)},${ty.toFixed(1)}`;
      body += `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.8" stroke-dasharray="5 4" stroke-linejoin="round" marker-end="url(#${isPos ? "bp-arrow-act" : "bp-tbar"})"/>`;
    }
  }

  // 4. Metabolites
  for (const [, info] of placed.metBoxes) {
    const hi = matchesFocus(info.m.name, lens.terms);
    body += svgMetabolite(
      info.m,
      { x: info.box.x + shiftX, y: info.box.y + shiftY, w: info.box.w, h: info.box.h },
      info.lines,
      { highlighted: hi, dimmed: hasFocus && !hi },
    );
  }

  // 5. Inline Reaction / Enzyme Cards
  for (const [, info] of placed.rxBoxes) {
    const hi = reactionMatchesFocus(info.rx, lens.terms);
    body += svgReactionCard(
      info.rx,
      { x: info.box.x + shiftX, y: info.box.y + shiftY, w: info.box.w, h: info.box.h },
      info.enzymeLines,
      info.cofactorInLine,
      info.cofactorOutLine,
      { highlighted: hi, dimmed: hasFocus && !hi },
    );
  }

  const obstacles = [...placed.metBoxes.values(), ...placed.rxBoxes.values()].map(n => n.box);
  for (const lane of [leftSats, rightSats]) {
    for (const sat of lane) {
      const rb = placed.rxBoxes.get(sat.rxId)!;
      const box = rb.box;
      const left = sat.side === "left";
      sat.x = left ? shiftX - feedbackGutter - sat.w - 40 : shiftX + placed.width + 24;
      sat.y += shiftY;
      const siblings = lane.filter(s => s.rxId === sat.rxId);
      const fraction = (siblings.indexOf(sat) + 1) / (siblings.length + 1);
      const tx = left ? box.x - 6 : box.x + box.w + 6;
      const ty = box.y + 5 + (box.h - 10) * fraction;
      const hi = sat.highlighted || reactionMatchesFocus(rb.rx, lens.terms);
      const blockers = obstacles.filter(o => o !== box && o.y < ty + 4 && o.y + o.h > ty - 4 &&
        (left ? o.x < tx : o.x + o.w > tx));
      const rail = left ? -16 : placed.width + 12;
      const start = left ? sat.x + sat.w : sat.x;
      const sy = sat.y + sat.h / 2;
      const points = [[start, sy], [rail + shiftX, sy]];
      if (blockers.length) {
        const above = Math.min(box.y, ...blockers.map(o => o.y)) - 14;
        const bend = tx + (left ? -12 : 12);
        points.push([rail + shiftX, above + shiftY], [bend + shiftX, above + shiftY], [bend + shiftX, ty + shiftY]);
      }
      points.push([tx + shiftX, ty + shiftY]);
      const path = points.map(([x, y], i) => (i ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1)).join(" ");
      body += svgSatellite(sat, tx + shiftX, ty + shiftY, hasFocus && !hi, path);
    }
  }

  const kind = engineUsed === "cycle" ? "METABOLIC CYCLE"
    : engineUsed === "split_cycle" ? "TWO-COMPARTMENT CYCLE"
    : engineUsed === "dual_ring" ? "COUPLED CYCLES" : "PATHWAY";
  const out = renderHeaderAndPearls(spec, lens, contentW, body, contentH, "BIOCHEMISTRY  ·  " + kind);
  return { ...out, engineUsed };
}

// ---------------------------------------------------------------- Layout 2: Sync Layered Fallback (instant previews)

// Rows encode topology only. Card dimensions, compartment boundaries and
// regulator lanes are resolved after applying the current study lens.
interface CyclePlan {
  rows: string[][];
  splitAfter?: number;
  gapColumn?: number;
  left: string[];
}

const cyclePlans = new Map<string, CyclePlan>([
  ["tca_cycle", {
    rows: [
      ["accoa", "", ""],
      ["t1", "cit", "t2"],
      ["oaa", "", "isocit"],
      ["t8", "", "t3"],
      ["mal", "", "akg"],
      ["t7", "", "t4"],
      ["fum", "", "succcoa"],
      ["t6", "succ", "t5"],
    ],
    left: ["t1"],
  }],
  ["urea_cycle", {
    rows: [
      ["", "nh4", "u0"],
      ["", "", "cp"],
      ["orn", "", "u1"],
      ["", "", "cit"],
      ["u4", "urea", ""],
      ["", "asp", "u2"],
      ["arg", "u3", "ags"],
      ["", "fum", ""],
    ],
    splitAfter: 2,
    left: ["u4"],
  }],
  ["folate_b12_homocysteine", {
    rows: [
      ["fb4", "", "thf", "", "met", "fb6"],
      ["dhf", "fb2", "", "", "", "sam"],
      ["fb3", "m510", "", "", "", "fb7"],
      ["", "", "", "fb1", "", ""],
      ["", "fb5", "mthf", "", "", "sah"],
      ["", "", "", "", "hcy", "fb8"],
      ["fb10", "mma", "", "", "fb9", ""],
      ["", "", "", "", "cys", ""],
    ],
    gapColumn: 3,
    left: ["fb3", "fb4"],
  }],
]);

function planFor(spec: BiochemPathwaySpec): CyclePlan | undefined {
  const plan = cyclePlans.get(spec.id ?? "");
  if (!plan || !spec.layout || spec.layout === "layered") return;
  // Edited pathways can retain a catalog id but gain or lose steps.
  const ids = new Set(plan.rows.flat().filter(Boolean));
  const nodes = [...spec.metabolites, ...spec.reactions];
  if (ids.size === nodes.length && nodes.every(n => ids.has(n.id))) return plan;
}

function placeCycle(plan: CyclePlan, spec: BiochemPathwaySpec, placed: ElkPlaced) {
  const { rows, splitAfter, gapColumn } = plan;
  const boxes = new Map([...placed.metBoxes, ...placed.rxBoxes].map(([id, node]) => [id, node.box] as const));
  const widths = rows[0].map((_, col) => Math.max(...rows.map(row => boxes.get(row[col])?.w ?? 0)));
  const centers: number[] = [];
  let x = 40;
  for (const w of widths) {
    centers.push(x + w / 2);
    x += w + 44;
  }
  placed.width = x - 4;
  let y = 48;
  let split = 0;
  rows.forEach((row, i) => {
    const h = Math.max(...row.map(id => boxes.get(id)?.h ?? 0));
    row.forEach((id, col) => {
      const box = boxes.get(id);
      if (!box) return;
      box.x = centers[col] - box.w / 2;
      box.y = y + (h - box.h) / 2;
    });
    y += h + 34;
    if (i === splitAfter) {
      split = y;
      y += 42;
    }
  });
  placed.height = y + 8;
  placed.compBoxes.clear();
  const [first, second] = spec.compartments ?? [];
  const full = { x: 12, y: 14, w: placed.width - 24, h: y - 22 };
  if (first && second && split) {
    placed.compBoxes.set(first.id, { ...full, h: split - 26 });
    placed.compBoxes.set(second.id, { ...full, y: split + 12, h: y - split - 20 });
  } else if (first && second && gapColumn !== undefined) {
    const middle = centers[gapColumn];
    const halfGap = widths[gapColumn] / 2 + 20;
    placed.compBoxes.set(first.id, { ...full, w: middle - halfGap - full.x });
    placed.compBoxes.set(second.id, { ...full, x: middle + halfGap, w: placed.width - middle - halfGap - 12 });
  } else if (first) placed.compBoxes.set(first.id, full);
}

// Stop outside both cards so marker heads remain visible even in focus mode.
function connectCards(a: BoxRect, b: BoxRect, offset = 0): string {
  const dx = b.x + b.w / 2 - a.x - a.w / 2;
  const dy = b.y + b.h / 2 - a.y - a.h / 2;
  const port = (box: BoxRect, direction: number) => {
    const scale = direction / Math.max(Math.abs(dx) / (box.w / 2 + 5), Math.abs(dy) / (box.h / 2 + 5), 0.001);
    const x = box.x + box.w / 2 + dx * scale;
    const y = box.y + box.h / 2 + dy * scale + offset;
    return x.toFixed(1) + "," + y.toFixed(1);
  };
  return "M" + port(a, 1) + " L" + port(b, -1);
}

function computeSyncLayeredLayout(spec: BiochemPathwaySpec, lens: ActiveLens): ElkPlaced {
  const metSizes = new Map<string, { w: number; h: number; lines: string[]; m: BiochemMetabolite; idx: number }>();
  spec.metabolites.forEach((m, idx) => {
    const label = displayMetaboliteName(m, idx, lens);
    metSizes.set(m.id, { ...sizeMetabolite(label), m, idx });
  });
  const rxSizes = new Map<
    string,
    { w: number; h: number; rx: BiochemReaction; idx: number; enzymeLines: string[]; cofactorInLine: string; cofactorOutLine: string }
  >();
  spec.reactions.forEach((rx, idx) => {
    const eLabel = displayEnzymeName(rx, idx, lens) || (rx.reversible ? "⇌" : "→");
    rxSizes.set(rx.id, { ...sizeReaction(rx, eLabel, lens), rx, idx });
  });

  // Topological layering on bipartite metabolite -> reaction -> metabolite graph
  const nodeIds = [...spec.metabolites.map((m) => `m_${m.id}`), ...spec.reactions.map((r) => `rx_${r.id}`)];
  const adj = new Map<string, string[]>(nodeIds.map((id) => [id, []]));
  const indeg = new Map<string, number>(nodeIds.map((id) => [id, 0]));
  for (const rx of spec.reactions) {
    for (const f of rx.from) {
      adj.get(`m_${f}`)!.push(`rx_${rx.id}`);
      indeg.set(`rx_${rx.id}`, (indeg.get(`rx_${rx.id}`) ?? 0) + 1);
    }
    for (const t of rx.to) {
      adj.get(`rx_${rx.id}`)!.push(`m_${t}`);
      indeg.set(`m_${t}`, (indeg.get(`m_${t}`) ?? 0) + 1);
    }
  }
  const layer = new Map<string, number>();
  const rem = new Map(indeg);
  const visited = new Set<string>();
  const q = nodeIds.filter((id) => (rem.get(id) ?? 0) === 0);
  q.forEach((id) => layer.set(id, 0));
  while (visited.size < nodeIds.length) {
    if (!q.length) {
      const next = nodeIds.find((id) => !visited.has(id));
      if (!next) break;
      if (!layer.has(next)) layer.set(next, 0);
      q.push(next);
    }
    const u = q.shift()!;
    if (visited.has(u)) continue;
    visited.add(u);
    const lu = layer.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      if (visited.has(v)) continue;
      layer.set(v, Math.max(layer.get(v) ?? 0, lu + 1));
      const d = (rem.get(v) ?? 1) - 1;
      rem.set(v, d);
      if (d <= 0) q.push(v);
    }
  }

  const byLayer = new Map<number, string[]>();
  for (const id of nodeIds) {
    const l = layer.get(id) ?? 0;
    byLayer.set(l, [...(byLayer.get(l) ?? []), id]);
  }
  const maxLayer = Math.max(0, ...byLayer.keys());
  const boxOf = new Map<string, BoxRect>();
  let curY = 62;
  let maxW = 540;
  for (let l = 0; l <= maxLayer; l++) {
    const row = byLayer.get(l) ?? [];
    const widths = row.map((id) => (id.startsWith("m_") ? metSizes.get(id.slice(2))!.w : rxSizes.get(id.slice(3))!.w));
    const heights = row.map((id) => (id.startsWith("m_") ? metSizes.get(id.slice(2))!.h : rxSizes.get(id.slice(3))!.h));
    const rowW = widths.reduce((a, b) => a + b, 0) + Math.max(0, row.length - 1) * 34;
    maxW = Math.max(maxW, rowW + 64);
    const rowH = Math.max(36, ...heights);
    let x = 32;
    row.forEach((id, i) => {
      boxOf.set(id, { x, y: curY + (rowH - heights[i]) / 2, w: widths[i], h: heights[i] });
      x += widths[i] + 34;
    });
    curY += rowH + 44;
  }
  // Center each row horizontally within maxW
  for (let l = 0; l <= maxLayer; l++) {
    const row = byLayer.get(l) ?? [];
    if (!row.length) continue;
    const minX = Math.min(...row.map((id) => boxOf.get(id)!.x));
    const maxX = Math.max(...row.map((id) => boxOf.get(id)!.x + boxOf.get(id)!.w));
    const dx = (maxW - (maxX - minX)) / 2 - minX;
    for (const id of row) boxOf.get(id)!.x += dx;
  }

  // Keep sequential compartments stacked. Parallel or returning branches
  // need distinct columns instead of overlapping bounding rectangles.
  const groups = new Map<string, string[]>();
  for (const id of nodeIds) {
    const info = id.startsWith("m_") ? metSizes.get(id.slice(2))?.m : rxSizes.get(id.slice(3))?.rx;
    const key = info?.compartment ?? "";
    const members = groups.get(key) ?? [];
    members.push(id);
    groups.set(key, members);
  }
  const spans = [...groups].map(([key, members]) => {
    const levels = members.map(id => layer.get(id) ?? 0);
    return { key, members, start: Math.min(...levels), end: Math.max(...levels) };
  }).sort((a, b) => a.start - b.start);
  const parallel = spans.some((span, i) => i && span.start <= spans[i - 1].end);
  const labelWidth = (key: string) => {
    const name = spec.compartments?.find(c => c.id === key)?.label ?? "";
    return Math.ceil(measureStr(name.toUpperCase(), 10.5, true)) + 24;
  };
  if (parallel) {
    let left = 40;
    for (const { key, members } of spans) {
      const rows = [...byLayer.values()].map(row => row.filter(id => members.includes(id)));
      const rowWidths = rows.map(row => row.reduce((w, id) => w + boxOf.get(id)!.w + 38, -38));
      const width = Math.max(labelWidth(key), ...rowWidths);
      rows.forEach((row, i) => {
        let x = left + (width - rowWidths[i]) / 2;
        for (const id of row) {
          const box = boxOf.get(id)!;
          box.x = x;
          x += box.w + 38;
        }
      });
      left += width + 80;
    }
    maxW = left - 40;
  } else {
    spans.forEach(({ members }, i) => {
      for (const id of members) boxOf.get(id)!.y += i * 74;
    });
    curY += Math.max(0, spans.length - 1) * 74;
  }

  const metBoxes = new Map<string, { box: BoxRect; lines: string[]; m: BiochemMetabolite; idx: number }>();
  for (const [id, info] of metSizes) metBoxes.set(id, { ...info, box: boxOf.get(`m_${id}`)! });
  const rxBoxes = new Map<
    string,
    { box: BoxRect; rx: BiochemReaction; idx: number; enzymeLines: string[]; cofactorInLine: string; cofactorOutLine: string }
  >();
  for (const [id, info] of rxSizes) rxBoxes.set(id, { ...info, box: boxOf.get(`rx_${id}`)! });

  const compBoxes = new Map<string, BoxRect>();
  for (const c of spec.compartments ?? []) {
    const members: BoxRect[] = [];
    for (const [, m] of metBoxes) if (m.m.compartment === c.id) members.push(m.box);
    for (const [, r] of rxBoxes) if (r.rx.compartment === c.id) members.push(r.box);
    if (!members.length) continue;
    const x0 = Math.min(...members.map((b) => b.x)) - 22;
    const y0 = Math.min(...members.map((b) => b.y)) - 54;
    const x1 = Math.max(...members.map((b) => b.x + b.w)) + 22;
    const y1 = Math.max(...members.map((b) => b.y + b.h)) + 20;
    const w = Math.min(maxW - 12, Math.max(labelWidth(c.id) + 28, x1 - x0));
    const x = Math.max(6, Math.min(maxW - w - 6, (x0 + x1 - w) / 2));
    compBoxes.set(c.id, { x, y: y0, w, h: y1 - y0 });
  }

  const hasFocus = lens.terms.length > 0;
  const edgePaths: { d: string; reversible?: boolean; highlighted: boolean; dimmed: boolean }[] = [];
  const plan = planFor(spec);
  const placed: ElkPlaced = { compBoxes, metBoxes, rxBoxes, edgePaths, width: maxW, height: curY + 12 };
  if (plan) placeCycle(plan, spec, placed);
  const bounds = new Map<BoxRect, { top: number; bottom: number }>();
  for (const row of byLayer.values()) {
    const boxes = row.map(id => boxOf.get(id)!);
    const top = Math.min(...boxes.map(box => box.y));
    const bottom = Math.max(...boxes.map(box => box.y + box.h));
    for (const box of boxes) bounds.set(box, { top, bottom });
  }
  const pushOrth = (a: BoxRect, b: BoxRect, rx: BiochemReaction, offset = 0) => {
    const x1 = a.x + a.w / 2;
    const y1 = a.y + a.h + 5;
    const x2 = b.x + b.w / 2;
    const y2 = b.y - 5;
    const start = bounds.get(a)!.bottom + 17;
    const end = bounds.get(b)!.top - 17;
    const short = end >= start && end - start <= 84 && ![...bounds.values()].some(row => row.top > start && row.bottom < end);
    const rail = x1 + x2 < maxW ? 4 : maxW - 4;
    // Enter below the compartment title. A stacked boundary needs a
    // short detour along the free strip beside its label.
    const boundary = [...compBoxes.values()].find(c =>
      c.y > y1 && c.y < y2 && x2 > c.x && x2 < c.x + c.w);
    const mid = (start + end) / 2;
    const points = [[x1, y1]];
    if (short && boundary && !parallel) {
      const side = boundary.x + 6;
      points.push([x1, start], [side, start], [side, end], [x2, end]);
    } else if (short) {
      points.push([x1, mid], [x2, mid]);
    } else {
      points.push([x1, start], [rail, start], [rail, end], [x2, end]);
    }
    points.push([x2, y2]);
    const d = plan ? connectCards(a, b, offset) : points
      .map(([x, y], i) => (i ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1)).join(" ");
    const hi = reactionMatchesFocus(rx, lens.terms);
    edgePaths.push({ d, reversible: rx.reversible, highlighted: hi, dimmed: hasFocus && !hi });
  };
  for (const rx of spec.reactions) {
    const rb = rxBoxes.get(rx.id)?.box;
    if (!rb) continue;
    for (const f of rx.from) {
      const mb = metBoxes.get(f)?.box;
      if (mb) pushOrth(mb, rb, rx, rx.to.includes(f) ? -8 : 0);
    }
    for (const t of rx.to) {
      const mb = metBoxes.get(t)?.box;
      if (mb) pushOrth(rb, mb, rx, rx.from.includes(t) ? 8 : 0);
    }
  }

  return placed;
}

// ---------------------------------------------------------------- Layout 3: Metabolic Cycle & Split-Compartment Cycle

function renderCyclePathway(
  spec: BiochemPathwaySpec,
  lens: ActiveLens,
  splitCompartments: boolean,
): PathwayRenderResult {
  const hasFocus = lens.terms.length > 0;
  const W = 1040;
  const cx = W / 2;
  const cy = splitCompartments ? 310 : 300;
  const rxR = splitCompartments ? 255 : 230;
  const ryR = splitCompartments ? 175 : 185;

  // Separate main ring metabolites from entry/exit branches
  const ringMets = spec.metabolites.filter((m) => m.ring !== "branch" && m.role !== "entry" && m.role !== "exit");
  const sideMets = spec.metabolites.filter((m) => !ringMets.includes(m));
  const ringIds = new Set(ringMets.map((m) => m.id));

  let body = "";

  // Compartments
  const comps = spec.compartments ?? [];
  if (splitCompartments && comps.length >= 2) {
    // Classic First Aid 2-compartment split cycle (e.g., Urea Cycle: Mitochondria top + Cytosol bottom)
    body += svgCompartment(comps[0], { x: 40, y: 18, w: W - 80, h: cy - 26 });
    body += svgCompartment(comps[1], { x: 40, y: cy + 8, w: W - 80, h: 318 });
  } else if (comps.length === 1) {
    body += svgCompartment(comps[0], { x: 40, y: 18, w: W - 80, h: 575 });
  }

  // Place ring metabolites clockwise starting at top (-90 deg)
  const metPos = new Map<string, { box: BoxRect; cx: number; cy: number; angle: number; lines: string[]; m: BiochemMetabolite }>();
  const allIdx = new Map(spec.metabolites.map((m, i) => [m.id, i]));
  ringMets.forEach((m, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, ringMets.length);
    const label = displayMetaboliteName(m, allIdx.get(m.id) ?? i, lens);
    const sz = sizeMetabolite(label, 178);
    const mx = cx + rxR * Math.cos(angle);
    const my = cy + ryR * Math.sin(angle);
    metPos.set(m.id, {
      box: { x: mx - sz.w / 2, y: my - sz.h / 2, w: sz.w, h: sz.h },
      cx: mx,
      cy: my,
      angle,
      lines: sz.lines,
      m,
    });
  });

  // Place entry/exit side metabolites radially outside their connected ring metabolite
  sideMets.forEach((m, si) => {
    const label = displayMetaboliteName(m, allIdx.get(m.id) ?? si, lens);
    const sz = sizeMetabolite(label, 162);
    const touch = spec.reactions.find((r) => r.from.includes(m.id) || r.to.includes(m.id));
    const anchorId = touch
      ? [...touch.from, ...touch.to].find((id) => ringIds.has(id))
      : undefined;
    const anchor = anchorId ? metPos.get(anchorId) : undefined;
    let mx = cx;
    let my = 48;
    if (anchor) {
      const outX = Math.cos(anchor.angle);
      const outY = Math.sin(anchor.angle);
      mx = anchor.cx + outX * 190;
      my = anchor.cy + outY * 110;
      // Keep inside canvas nicely
      mx = Math.max(sz.w / 2 + 54, Math.min(W - sz.w / 2 - 54, mx));
      my = Math.max(46, Math.min(585, my));
    } else {
      mx = si % 2 === 0 ? 140 : W - 140;
      my = 70 + si * 70;
    }
    metPos.set(m.id, {
      box: { x: mx - sz.w / 2, y: my - sz.h / 2, w: sz.w, h: sz.h },
      cx: mx,
      cy: my,
      angle: Math.atan2(my - cy, mx - cx),
      lines: sz.lines,
      m,
    });
  });

  // Draw reactions (curved arcs along ring or straight arrows for entries/exits) + enzyme cards + docked regulators
  const defCounter = { n: 0 };
  const leftSats: { sat: SatelliteBadge; tx: number; ty: number; rx: BiochemReaction }[] = [];
  const rightSats: { sat: SatelliteBadge; tx: number; ty: number; rx: BiochemReaction }[] = [];

  spec.reactions.forEach((rx, rxIdx) => {
    const fromId = rx.from.find((id) => ringIds.has(id)) ?? rx.from[0];
    const toId = rx.to.find((id) => ringIds.has(id)) ?? rx.to[0];
    const pA = metPos.get(fromId);
    const pB = metPos.get(toId);
    if (!pA || !pB) return;

    const hi = reactionMatchesFocus(rx, lens.terms);
    const dim = hasFocus && !hi;
    const stroke = hi ? "#2563eb" : "#334155";
    const op = dim ? ' opacity="0.28"' : "";

    // Compute midpoint along ring or line
    let mx = (pA.cx + pB.cx) / 2;
    let my = (pA.cy + pB.cy) / 2;
    if (ringIds.has(fromId) && ringIds.has(toId)) {
      const a1 = pA.angle;
      let a2 = pB.angle;
      while (a2 < a1) a2 += 2 * Math.PI;
      const midA = (a1 + a2) / 2;
      mx = cx + (rxR + 26) * Math.cos(midA);
      my = cy + (ryR + 22) * Math.sin(midA);
      const d = `M${pA.cx.toFixed(1)},${pA.cy.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${pB.cx.toFixed(1)},${pB.cy.toFixed(1)}`;
      body += `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${hi ? "2.6" : "2.1"}" marker-end="url(#${hi ? "bp-arrow-hi" : "bp-arrow"})"${op}/>`;
    } else {
      const d = `M${pA.cx.toFixed(1)},${pA.cy.toFixed(1)} L${pB.cx.toFixed(1)},${pB.cy.toFixed(1)}`;
      body += `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.9" marker-end="url(#${hi ? "bp-arrow-hi" : "bp-arrow"})"${op}/>`;
    }

    // Extra side inputs/outputs on this same reaction
    for (const extraFrom of rx.from) {
      if (extraFrom === fromId) continue;
      const pe = metPos.get(extraFrom);
      if (pe) {
        body += `<path d="M${pe.cx.toFixed(1)},${pe.cy.toFixed(1)} L${mx.toFixed(1)},${my.toFixed(1)}" fill="none" stroke="#0f766e" stroke-width="1.8" marker-end="url(#bp-arrow)"${op}/>`;
      }
    }
    for (const extraTo of rx.to) {
      if (extraTo === toId) continue;
      const pe = metPos.get(extraTo);
      if (pe) {
        body += `<path d="M${mx.toFixed(1)},${my.toFixed(1)} L${pe.cx.toFixed(1)},${pe.cy.toFixed(1)}" fill="none" stroke="#15803d" stroke-width="1.8" marker-end="url(#bp-arrow)"${op}/>`;
      }
    }

    const eLabel = displayEnzymeName(rx, rxIdx, lens);
    if (eLabel || rx.cofactorsIn?.length || rx.byproductsOut?.length) {
      const rsz = sizeReaction(rx, eLabel || "→", lens, 174);
      const rbox: BoxRect = {
        x: Math.max(54, Math.min(W - rsz.w - 54, mx - rsz.w / 2)),
        y: Math.max(36, Math.min(595, my - rsz.h / 2)),
        w: rsz.w,
        h: rsz.h,
      };
      body += svgReactionCard(rx, rbox, rsz.enzymeLines, rsz.cofactorInLine, rsz.cofactorOutLine, {
        highlighted: hi,
        dimmed: dim,
      });

      const sats = buildSatellitesForReaction(rx, lens, defCounter);
      for (const s of sats) {
        const onLeft = rbox.x + rbox.w / 2 < cx;
        s.side = onLeft ? "left" : "right";
        s.y = rbox.y + rbox.h / 2 - s.h / 2;
        if (onLeft) leftSats.push({ sat: s, tx: rbox.x - 2, ty: rbox.y + rbox.h / 2, rx });
        else rightSats.push({ sat: s, tx: rbox.x + rbox.w + 2, ty: rbox.y + rbox.h / 2, rx });
      }
    }
  });

  // Draw metabolites on top of arrows
  for (const [, p] of metPos) {
    const hi = matchesFocus(p.m.name, lens.terms);
    body += svgMetabolite(p.m, p.box, p.lines, { highlighted: hi, dimmed: hasFocus && !hi });
  }

  // Dock satellites in outer gutters if any exist
  const leftExtra = leftSats.length ? Math.max(...leftSats.map((x) => x.sat.w)) + 26 : 0;
  const rightExtra = rightSats.length ? Math.max(...rightSats.map((x) => x.sat.w)) + 26 : 0;
  decollideVertical(leftSats.map((x) => x.sat), 10);
  decollideVertical(rightSats.map((x) => x.sat), 10);

  let satSvg = "";
  for (const item of leftSats) {
    item.sat.x = 16;
    const hi = item.sat.highlighted || reactionMatchesFocus(item.rx, lens.terms);
    satSvg += svgSatellite(item.sat, item.tx + leftExtra, item.ty, hasFocus && !hi);
  }
  for (const item of rightSats) {
    item.sat.x = leftExtra + W + 10;
    const hi = item.sat.highlighted || reactionMatchesFocus(item.rx, lens.terms);
    satSvg += svgSatellite(item.sat, item.tx + leftExtra, item.ty, hasFocus && !hi);
  }

  const totalW = W + leftExtra + rightExtra + (rightExtra ? 16 : 0);
  const contentH = Math.max(
    640,
    ...leftSats.map((x) => x.sat.y + x.sat.h + 24),
    ...rightSats.map((x) => x.sat.y + x.sat.h + 24),
  );
  const wrapped = `<g transform="translate(${leftExtra.toFixed(1)} 0)">${body}</g>${satSvg}`;
  const out = renderHeaderAndPearls(
    spec,
    lens,
    totalW,
    wrapped,
    contentH,
    splitCompartments ? "BIOCHEMISTRY  ·  TWO-COMPARTMENT CYCLE" : "BIOCHEMISTRY  ·  METABOLIC CYCLE",
  );
  return { ...out, engineUsed: splitCompartments ? "split_cycle" : "cycle" };
}

// ---------------------------------------------------------------- Layout 4: Coupled Dual-Ring (Figure-8: Folate + B12/Homocysteine)

function renderDualRingPathway(spec: BiochemPathwaySpec, lens: ActiveLens): PathwayRenderResult {
  const hasFocus = lens.terms.length > 0;
  const W = 1040;
  const cy = 228;
  const leftCx = 278;
  const rightCx = 762;
  const ringRx = 165;
  const ringRy = 138;

  const leftMets = spec.metabolites.filter((m) => m.ring === "left");
  const rightMets = spec.metabolites.filter((m) => m.ring === "right");
  const branchMets = spec.metabolites.filter((m) => m.ring !== "left" && m.ring !== "right");
  const allIdx = new Map(spec.metabolites.map((m, i) => [m.id, i]));

  let body = "";
  const comps = spec.compartments ?? [];
  if (comps.length >= 2) {
    body += svgCompartment(comps[0], { x: 24, y: 16, w: 482, h: 430 });
    body += svgCompartment(comps[1], { x: 534, y: 16, w: 482, h: 430 });
  } else if (comps.length === 1) {
    body += svgCompartment(comps[0], { x: 24, y: 16, w: W - 48, h: 550 });
  }

  const metPos = new Map<string, { box: BoxRect; cx: number; cy: number; lines: string[]; m: BiochemMetabolite }>();

  // Left ring clockwise: right-most tangent node is placed toward center (angle 0)
  leftMets.forEach((m, i) => {
    const angle = (i * 2 * Math.PI) / Math.max(1, leftMets.length);
    const label = displayMetaboliteName(m, allIdx.get(m.id) ?? i, lens);
    const sz = sizeMetabolite(label, 152);
    const mx = leftCx + ringRx * Math.cos(angle);
    const my = cy + ringRy * Math.sin(angle);
    metPos.set(m.id, { box: { x: mx - sz.w / 2, y: my - sz.h / 2, w: sz.w, h: sz.h }, cx: mx, cy: my, lines: sz.lines, m });
  });

  // Right ring counter-clockwise so tangent node sits at angle Math.PI (facing left ring)
  rightMets.forEach((m, i) => {
    const angle = Math.PI - (i * 2 * Math.PI) / Math.max(1, rightMets.length);
    const label = displayMetaboliteName(m, allIdx.get(m.id) ?? i, lens);
    const sz = sizeMetabolite(label, 152);
    const mx = rightCx + ringRx * Math.cos(angle);
    const my = cy + ringRy * Math.sin(angle);
    metPos.set(m.id, { box: { x: mx - sz.w / 2, y: my - sz.h / 2, w: sz.w, h: sz.h }, cx: mx, cy: my, lines: sz.lines, m });
  });

  // Branch metabolites stacked cleanly below the center-right junction
  branchMets.forEach((m, bi) => {
    const label = displayMetaboliteName(m, allIdx.get(m.id) ?? bi, lens);
    const sz = sizeMetabolite(label, 168);
    const mx = bi < 2 ? 520 + (bi === 0 ? 0 : 230) : 280 + (bi - 2) * 240;
    const my = 492 + Math.floor(bi / 2) * 84;
    metPos.set(m.id, { box: { x: mx - sz.w / 2, y: my - sz.h / 2, w: sz.w, h: sz.h }, cx: mx, cy: my, lines: sz.lines, m });
  });

  const defCounter = { n: 0 };
  spec.reactions.forEach((rx, rxIdx) => {
    const pA = metPos.get(rx.from[0]);
    const pB = metPos.get(rx.to[0]);
    if (!pA || !pB) return;
    const hi = reactionMatchesFocus(rx, lens.terms);
    const dim = hasFocus && !hi;
    const stroke = hi ? "#2563eb" : "#334155";
    const op = dim ? ' opacity="0.28"' : "";

    // Check if this is the central coupling reaction (bridges left and right rings)
    const isBridge = rx.from.some((id) => leftMets.some((m) => m.id === id)) && rx.to.some((id) => rightMets.some((m) => m.id === id));
    const mx = isBridge ? W / 2 : (pA.cx + pB.cx) / 2;
    const my = isBridge ? cy : (pA.cy + pB.cy) / 2;

    for (const f of rx.from) {
      const pf = metPos.get(f);
      if (pf) {
        body += `<path d="M${pf.cx.toFixed(1)},${pf.cy.toFixed(1)} L${mx.toFixed(1)},${my.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${hi ? "2.5" : "1.9"}"${op}/>`;
      }
    }
    for (const t of rx.to) {
      const pt = metPos.get(t);
      if (pt) {
        body += `<path d="M${mx.toFixed(1)},${my.toFixed(1)} L${pt.cx.toFixed(1)},${pt.cy.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${hi ? "2.5" : "1.9"}" marker-end="url(#${hi ? "bp-arrow-hi" : "bp-arrow"})"${op}/>`;
      }
    }

    const eLabel = displayEnzymeName(rx, rxIdx, lens);
    if (eLabel) {
      const rsz = sizeReaction(rx, eLabel, lens, isBridge ? 176 : 154);
      const rbox: BoxRect = { x: mx - rsz.w / 2, y: my - rsz.h / 2, w: rsz.w, h: rsz.h };
      body += svgReactionCard(rx, rbox, rsz.enzymeLines, rsz.cofactorInLine, rsz.cofactorOutLine, {
        highlighted: hi,
        dimmed: dim,
      });

      const sats = buildSatellitesForReaction(rx, lens, defCounter);
      sats.forEach((s, si) => {
        s.side = rbox.x < W / 2 ? "left" : "right";
        s.x = isBridge ? W / 2 - s.w / 2 : s.side === "left" ? Math.max(12, rbox.x - s.w - 14) : Math.min(W - s.w - 12, rbox.x + rbox.w + 14);
        s.y = isBridge ? rbox.y - s.h - 14 - si * (s.h + 6) : rbox.y + si * (s.h + 6);
        body += svgSatellite(s, isBridge ? W / 2 : s.side === "left" ? rbox.x : rbox.x + rbox.w, isBridge ? rbox.y : rbox.y + rbox.h / 2, hasFocus && !hi && !s.highlighted);
      });
    }
  });

  for (const [, p] of metPos) {
    const hi = matchesFocus(p.m.name, lens.terms);
    body += svgMetabolite(p.m, p.box, p.lines, { highlighted: hi, dimmed: hasFocus && !hi });
  }

  const maxY = Math.max(545, ...[...metPos.values()].map((p) => p.box.y + p.box.h + 24));
  const out = renderHeaderAndPearls(spec, lens, W, body, maxY, "BIOCHEMISTRY  ·  COUPLED CYCLES");
  return { ...out, engineUsed: "dual_ring" };
}

// ---------------------------------------------------------------- Public Entrypoints

/** Asynchronous deterministic renderer using real ELKJS Sugiyama compound layout for DAG/branching pathways,
 *  and dedicated geometric renderers for metabolic cycles, 2-compartment split cycles, and coupled dual rings. */
export async function renderBiochemPathwayElk(
  spec: BiochemPathwaySpec,
  lens?: PathwayLens,
): Promise<PathwayRenderResult> {
  if (spec.layout && spec.layout !== "layered") return renderBiochemPathwaySync(spec, lens);
  const activeLens = normalizeLens(lens);
  const placed = await computeElkLayout(spec, activeLens);
  return renderLayeredFromPlaced(spec, activeLens, placed, "elk");
}

/** Synchronous renderer for instant catalog previews (uses exact cycle/split-cycle/dual-ring geometry
 *  and fast topological layered orthogonal layout for DAG pathways). */
export function renderBiochemPathwaySync(
  spec: BiochemPathwaySpec,
  lens?: PathwayLens,
): PathwayRenderResult {
  const activeLens = normalizeLens(lens);
  if (spec.layout && spec.layout !== "layered" && planFor(spec)) {
    return renderLayeredFromPlaced(spec, activeLens, computeSyncLayeredLayout(spec, activeLens), spec.layout);
  }
  if (spec.layout === "cycle") return renderCyclePathway(spec, activeLens, false);
  if (spec.layout === "split_cycle") return renderCyclePathway(spec, activeLens, true);
  if (spec.layout === "dual_ring") return renderDualRingPathway(spec, activeLens);
  const placed = computeSyncLayeredLayout(spec, activeLens);
  return renderLayeredFromPlaced(spec, activeLens, placed, "layered_sync");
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
