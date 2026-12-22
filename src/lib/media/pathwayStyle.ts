// Shared look of the biochemistry plates: colours, text measuring, and the pieces every plate is built from
// (metabolites, enzyme blocks, regulator cards, compartments, arrows, header, legend and pearls).

import type { BiochemCompartment, BiochemMetabolite, BiochemPathwaySpec, BiochemReaction, CompartmentKind, PathwayLens } from "./biochemPathway";
import { escXml, measureStr } from "./svgText";

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Point = [number, number];

export const INK = "#0f172a";
export const LINE = "#475569";
export const AMBER = "#c2690a";
const FOCUS = "#f59e0b";
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

// ---------------------------------------------------------------- Colours

export const COMP_STYLES: Record<CompartmentKind, { fill: string; stroke: string; text: string }> = {
  mitochondria: { fill: "#fff8ec", stroke: "#d98a2b", text: "#8a4b08" },
  cytosol: { fill: "#f1f7fd", stroke: "#7fb0dc", text: "#1f5688" },
  er: { fill: "#f6f3fd", stroke: "#a692dd", text: "#54399b" },
  lysosome: { fill: "#fdf1f7", stroke: "#dd8db6", text: "#94255f" },
  nucleus: { fill: "#f0f2fd", stroke: "#8f9be0", text: "#3a469f" },
  blood: { fill: "#fdf2f1", stroke: "#e19a94", text: "#9b2c25" },
  liver: { fill: "#fdf6ee", stroke: "#cf9f6d", text: "#82491a" },
  muscle: { fill: "#fdf2ee", stroke: "#dd9a80", text: "#93391a" },
  peroxisome: { fill: "#effaf9", stroke: "#7cc0bb", text: "#17635e" },
  membrane: { fill: "#fff8ec", stroke: "#d98a2b", text: "#8a4b08" },
  zona_g: { fill: "#f0f9f4", stroke: "#82c2a0", text: "#1d6641" },
  zona_f: { fill: "#fff8ec", stroke: "#dcae62", text: "#83510a" },
  zona_r: { fill: "#fdf1f7", stroke: "#dd8db6", text: "#94255f" },
  other: { fill: "#f7f9fb", stroke: "#aab6c4", text: "#3b4a5c" },
};

export const METAB_STYLES: Record<NonNullable<BiochemMetabolite["role"]>, { fill: string; stroke: string; text: string; soft: string }> = {
  substrate: { fill: "#1f4e79", stroke: "#1f4e79", text: "#ffffff", soft: "#dbe9f6" },
  product: { fill: "#1f6b45", stroke: "#1f6b45", text: "#ffffff", soft: "#d9f0e3" },
  intermediate: { fill: "#ffffff", stroke: "#8b9bb0", text: INK, soft: "#526071" },
  entry: { fill: "#e4f1fb", stroke: "#4a90c4", text: "#123a5a", soft: "#3a6283" },
  exit: { fill: "#e5f5ec", stroke: "#4fa377", text: "#144a2f", soft: "#33694c" },
  branch: { fill: "#f3ecfb", stroke: "#9a77cc", text: "#3f2270", soft: "#664b91" },
};

export type CardKind = "inhibitor" | "activator" | "deficiency";
export const CARD_STYLES: Record<CardKind, { fill: string; stroke: string; text: string; icon: string }> = {
  inhibitor: { fill: "#fdf0ef", stroke: "#cf3a30", text: "#7c1d17", icon: "M-4,0 H2.5 M2.5,-4 V4" },
  activator: { fill: "#edf8f1", stroke: "#23875a", text: "#14532f", icon: "M-4,0 H4 M0,-4 V4" },
  deficiency: { fill: "#fbf0f6", stroke: "#a83279", text: "#6b1a4a", icon: "M-3.2,-3.2 L3.2,3.2 M3.2,-3.2 L-3.2,3.2" },
};

// ---------------------------------------------------------------- Text

export { measureStr };

export interface Run {
  text: string;
  soft?: boolean;
}
export type RichLine = Run[];
const runWidth = (r: Run, size: number) => measureStr(r.text, size, !r.soft);
export const lineWidth = (l: RichLine, size: number) => l.reduce((w, r) => w + runWidth(r, size), 0);

/** Wraps a bold head followed by a lighter detail, keeping both on one line where they fit. */
export function wrapRich(runs: Run[], maxW: number, size: number): RichLine[] {
  const lines: RichLine[] = [];
  let line: RichLine = [];
  let width = 0;
  const push = (text: string, soft?: boolean) => {
    const last = line[line.length - 1];
    if (last && !!last.soft === !!soft) last.text += text;
    else line.push({ text, soft });
  };
  for (const run of runs) {
    // An arrow stays with the word it belongs to
    const words = run.text.split(/(?<![↑↓])\s+/).filter(Boolean);
    for (const raw of words) {
      const parts = measureStr(raw, size, !run.soft) > maxW ? raw.split(/(?<=[-/])/) : [raw];
      parts.forEach((word, i) => {
        const text = line.length && !i ? ` ${word}` : word;
        const w = measureStr(text, size, !run.soft);
        if (line.length && width + w > maxW) {
          lines.push(line);
          line = [{ text: word, soft: run.soft }];
          width = measureStr(word, size, !run.soft);
        } else {
          push(text, run.soft);
          width += w;
        }
      });
    }
  }
  if (line.length) lines.push(line);
  return lines;
}

export const wrapLines = (text: string, maxW: number, size: number, bold = false): string[] => {
  const lines = wrapRich([{ text, soft: !bold }], maxW, size).map((l) => l.map((r) => r.text).join(""));
  return lines.length ? lines : [" "];
};

export function richText(line: RichLine, x: number, y: number, size: number, anchor: string, bold: string, soft: string, weight = 700): string {
  const open = `<text x="${n1(x)}" y="${n1(y)}" text-anchor="${anchor}" font-size="${size}"`;
  if (line.length === 1) return `${open} font-weight="${line[0].soft ? 500 : weight}" fill="${line[0].soft ? soft : bold}">${escXml(line[0].text)}</text>`;
  return `${open} xml:space="preserve">${line.map((r) => `<tspan font-weight="${r.soft ? 500 : weight}" fill="${r.soft ? soft : bold}">${escXml(r.text)}</tspan>`).join("")}</text>`;
}

/** "Von Gierke (GSD I): fasting hypoglycemia" → name + detail; "Aspirin (irreversible)" → name + detail */
export function splitDetail(text: string): { head: string; detail: string; colon: boolean } {
  const colon = text.indexOf(": ");
  const open = text.indexOf("(");
  const close = text.indexOf(")", open);
  // A colon inside brackets, as in "Porphyria (AIP: 5 Ps)", belongs to the detail, even if the closing bracket is missing.
  if (colon > 0 && (open < 0 || open > colon || (close > 0 && close < colon))) return { head: text.slice(0, colon), detail: text.slice(colon + 2), colon: true };
  const m = /^(.+?)\s+\((.+)\)$/.exec(text) ?? /^(.+?)\s+\(([^)]+)$/.exec(text);
  return m ? { head: m[1], detail: m[2], colon: false } : { head: text, detail: "", colon: false };
}

// ---------------------------------------------------------------- Study lens

export interface ActiveLens {
  terms: string[];
  blind: NonNullable<PathwayLens["blind"]>;
  showCofactors: boolean;
  showRegulators: boolean;
  showDeficiencies: boolean;
  showPearls: boolean;
  /** Metabolites either side of a highlighted step, which stay readable while the rest fades */
  near: Set<string>;
}

export function normalizeLens(spec: BiochemPathwaySpec, lens?: PathwayLens): ActiveLens {
  const terms = (lens?.focusTerms ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.length >= 2);
  return {
    terms,
    near: new Set(spec.reactions.filter((rx) => reactionMatchesFocus(rx, terms)).flatMap((rx) => [...rx.from, ...rx.to])),
    blind: lens?.blind ?? "none",
    showCofactors: lens?.showCofactors !== false,
    showRegulators: lens?.showRegulators !== false,
    showDeficiencies: lens?.showDeficiencies !== false,
    // The points name the enzymes and diseases a quiz has just hidden.
    showPearls: lens?.showPearls !== false && (lens?.blind ?? "none") === "none",
  };
}

function matchesFocus(text: string, terms: string[]): boolean {
  const low = text.toLowerCase();
  // A term ending in a number stops there: ApoC-II isn't ApoC-III, and type I isn't type III.
  const numbered = (t: string) => /(?:[-\s][ivx]+|\d)$/.test(t);
  return terms.some((t) => {
    for (let at = low.indexOf(t); at >= 0; at = low.indexOf(t, at + 1)) if (!numbered(t) || !/[ivx\d]/.test(low[at + t.length] ?? "")) return true;
    return false;
  });
}

function reactionMatchesFocus(rx: BiochemReaction, terms: string[]): boolean {
  return matchesFocus([rx.enzyme, rx.note, ...(rx.cofactorsIn ?? []), ...(rx.byproductsOut ?? []), ...(rx.activators ?? []), ...(rx.inhibitors ?? []), ...(rx.deficiencies ?? [])].filter(Boolean).join(" "), terms);
}

const blindFor = (lens: ActiveLens, kind: ActiveLens["blind"]) => lens.blind === kind || lens.blind === "all";

interface Emphasis {
  highlighted: boolean;
  dimmed: boolean;
}
const emphasis = (hit: boolean, lens: ActiveLens): Emphasis => ({ highlighted: hit && lens.terms.length > 0, dimmed: lens.terms.length > 0 && !hit });
const metaboliteEmphasis = (m: BiochemMetabolite, lens: ActiveLens): Emphasis => {
  const e = emphasis(matchesFocus(m.name, lens.terms), lens);
  return { ...e, dimmed: e.dimmed && !lens.near.has(m.id) };
};
const reactionEmphasis = (rx: BiochemReaction, lens: ActiveLens) => emphasis(reactionMatchesFocus(rx, lens.terms), lens);
const fade = (e: Emphasis) => (e.dimmed ? ' opacity="0.32"' : "");
const boxAttr = (b: BoxRect) => `data-box="${n1(b.x)} ${n1(b.y)} ${n1(b.w)} ${n1(b.h)}"`;
const halo = (b: BoxRect, r: number) => `<rect x="${n1(b.x - 5)}" y="${n1(b.y - 5)}" width="${n1(b.w + 10)}" height="${n1(b.h + 10)}" rx="${r + 5}" fill="none" stroke="${FOCUS}" stroke-width="3.5"/>`;

// ---------------------------------------------------------------- Metabolites

export interface MetaboliteArt {
  m: BiochemMetabolite;
  w: number;
  h: number;
  lines: RichLine[];
  carbons: number;
}

export function sizeMetabolite(m: BiochemMetabolite, idx: number, lens: ActiveLens): MetaboliteArt {
  const hidden = m.blindedLabel ?? (blindFor(lens, "metabolites") ? String.fromCharCode(65 + (idx % 26)) : "");
  let name = hidden ? `Metabolite ${hidden}` : m.name;
  const carbons = hidden ? 0 : Number(/\((\d)C\)$/.exec(name)?.[1] ?? 0);
  if (carbons) name = name.replace(/\s*\(\dC\)$/, "");
  const { head, detail } = splitDetail(name);
  // Long single words such as 6-Phosphogluconolactone get a wider box rather than a break.
  const maxW = Math.min(226, Math.max(178, ...head.split(/\s+/).map((w) => measureStr(w, 15, true) + 36)));
  const extra = [detail, hidden ? "" : m.formula].filter(Boolean).join(" · ");
  let lines: RichLine[];
  if (!extra) lines = wrapRich([{ text: head }], maxW - 30, 15);
  else if (extra.length <= 5 && measureStr(`${head}  ${extra}`, 15, true) <= maxW - 30) lines = [[{ text: head }, { text: `  ${extra}`, soft: true }]];
  else lines = [...wrapRich([{ text: head }], maxW - 30, 15), ...wrapRich([{ text: extra, soft: true }], maxW - 26, 12.5)];
  const w = Math.max(96, ...lines.map((l) => lineWidth(l, l.every((r) => r.soft) ? 12.5 : 15) + 32));
  const h = lines.reduce((sum, l) => sum + (l.every((r) => r.soft) ? 15.5 : 18.5), 0) + 18 + (carbons ? 9 : 0);
  return { m, w: Math.ceil(Math.min(maxW, w)), h: Math.ceil(Math.max(40, h)), lines, carbons };
}

export function drawMetabolite(art: MetaboliteArt, box: BoxRect, lens: ActiveLens): string {
  const { m, lines, carbons } = art;
  const st = METAB_STYLES[m.role ?? "intermediate"] ?? METAB_STYLES.intermediate;
  const e = metaboliteEmphasis(m, lens);
  const cx = box.x + box.w / 2;
  const r = Math.min(20, box.h / 2);
  const heights = lines.map((l) => (l.every((x) => x.soft) ? 15.5 : 18.5));
  let y = box.y + (box.h - heights.reduce((a, b) => a + b, 0) - (carbons ? 9 : 0)) / 2;
  let text = "";
  lines.forEach((l, i) => {
    const small = l.every((x) => x.soft);
    text += richText(l, cx, y + (small ? 11.8 : 14.2), small ? 12.5 : 15, "middle", st.text, st.soft);
    y += heights[i];
  });
  for (let i = 0; i < carbons; i++) text += `<circle cx="${n1(cx + (i - (carbons - 1) / 2) * 9)}" cy="${n1(y + 4)}" r="2.7" fill="${st.stroke}"/>`;
  const shape = `x="${n1(box.x)}" width="${n1(box.w)}" height="${n1(box.h)}" rx="${n1(r)}"`;
  return `<g ${boxAttr(box)} data-metabolite="${escXml(m.id)}"${fade(e)}>${e.highlighted ? halo(box, r) : ""}<rect ${shape} y="${n1(box.y + 2.5)}" fill="#0f172a" opacity="0.1"/><rect ${shape} y="${n1(box.y)}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1.6"/>${text}</g>`;
}

// ---------------------------------------------------------------- Enzyme blocks and regulator cards

interface CardArt {
  id: string;
  kind: CardKind;
  w: number;
  h: number;
  lines: RichLine[];
  highlighted: boolean;
}

export interface ReactionArt {
  rx: BiochemReaction;
  /** Enzyme name, rate-limiting tag and note */
  name: { w: number; h: number; lines: RichLine[]; note: string[]; blind: boolean };
  cards: CardArt[];
  /** Cards sit beside the enzyme name, joined by a line, instead of under it */
  beside: boolean;
  w: number;
  h: number;
  cofactors: { inLines: string[]; outLines: string[]; w: number };
}

function sizeCard(id: string, kind: CardKind, items: string[], maxW: number, lens: ActiveLens): CardArt {
  const inner = maxW - 42;
  const lines = items.flatMap((item) => {
    const { head, detail, colon } = splitDetail(item);
    if (kind !== "deficiency") return wrapRich(detail ? [{ text: colon ? `${head}:` : head }, { text: colon ? detail : `(${detail})`, soft: true }] : [{ text: head }], inner, 13);
    return [...wrapRich([{ text: head }], inner, 13), ...(detail ? wrapRich([{ text: detail, soft: true }], inner, 13) : [])];
  });
  return {
    id,
    kind,
    lines,
    w: Math.ceil(Math.min(maxW, Math.max(...lines.map((l) => lineWidth(l, 13))) + 44)),
    h: lines.length * 17 + 13,
    highlighted: items.some((t) => matchesFocus(t, lens.terms)),
  };
}

export function sizeReaction(rx: BiochemReaction, idx: number, lens: ActiveLens, deficiencyIndex: { n: number }, opts: { beside?: boolean; maxW?: number } = {}): ReactionArt {
  const maxW = opts.maxW ?? 212;
  const blind = !!rx.enzyme && blindFor(lens, "enzymes");
  const label = !rx.enzyme ? "" : rx.blindedEnzyme ? `Enzyme ${rx.blindedEnzyme}` : blind ? `Enzyme ${idx + 1}` : rx.enzyme;
  const { head, detail } = splitDetail(label);
  const lines = label ? wrapRich(detail ? [{ text: head }, { text: `(${detail})`, soft: true }] : [{ text: head }], maxW - 8, 14.5) : [];
  const note = rx.note && !blind ? wrapLines(rx.note, maxW - 8, 12.5) : [];
  const nameW = Math.max(rx.rateLimiting ? 104 : 24, ...lines.map((l) => lineWidth(l, 14.5) + 8), ...note.map((l) => measureStr(l, 12.5) + 8));
  const name = { w: Math.ceil(nameW), h: (rx.rateLimiting ? 22 : 0) + lines.length * 18 + note.length * 15.5 + (lines.length ? 5 : 16), lines, note, blind };

  const cards: CardArt[] = [];
  if (lens.showRegulators && rx.inhibitors?.length) cards.push(sizeCard(`${rx.id}_inh`, "inhibitor", rx.inhibitors, maxW, lens));
  if (lens.showRegulators && rx.activators?.length) cards.push(sizeCard(`${rx.id}_act`, "activator", rx.activators, maxW, lens));
  if (lens.showDeficiencies && rx.deficiencies?.length) {
    const items = rx.deficiencies.map((d) => {
      deficiencyIndex.n++;
      return blindFor(lens, "deficiencies") ? `Deficiency ${deficiencyIndex.n}` : d;
    });
    cards.push(sizeCard(`${rx.id}_def`, "deficiency", items, maxW + 14, lens));
  }
  const cardsH = cards.reduce((h, c) => h + c.h + 7, -7);
  const cardsW = Math.max(0, ...cards.map((c) => c.w));
  const beside = !!opts.beside && cards.length > 0;
  const inLines = lens.showCofactors && rx.cofactorsIn?.length ? wrapLines(rx.cofactorsIn.join(", "), 112, 13, true) : [];
  // A by-product that is also drawn as its own metabolite would only repeat it.
  const outLines = lens.showCofactors && rx.byproductsOut?.length ? wrapLines(rx.byproductsOut.join(", "), 112, 13, true) : [];
  return {
    rx,
    name,
    cards,
    beside,
    w: beside ? name.w + 44 + cardsW : Math.max(name.w, cardsW),
    h: !cards.length ? name.h : beside ? Math.max(name.h, cardsH) : name.h + 5 + cardsH,
    cofactors: { inLines, outLines, w: inLines.length + outLines.length ? 44 + Math.max(...[...inLines, ...outLines].map((l) => measureStr(l, 13, true))) : 0 },
  };
}

function drawCard(c: CardArt, x: number, y: number, e: Emphasis): string {
  const st = CARD_STYLES[c.kind];
  const box = { x, y, w: c.w, h: c.h };
  const text = c.lines.map((l, i) => richText(l, x + 31, y + 18.5 + i * 17, 13, "start", st.text, st.text)).join("");
  return [
    `<g ${boxAttr(box)}${e.dimmed && !c.highlighted ? ' opacity="0.32"' : ""} data-regulator="${escXml(c.id)}">`,
    c.highlighted ? halo(box, 9) : "",
    `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(c.w)}" height="${n1(c.h)}" rx="9" fill="${st.fill}" stroke="${st.stroke}" stroke-opacity="0.45" stroke-width="1.1"/>`,
    `<circle cx="${n1(x + 16)}" cy="${n1(y + 14)}" r="8.5" fill="${st.stroke}"/>`,
    `<path d="${st.icon}" transform="translate(${n1(x + 16)} ${n1(y + 14)})" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>`,
    text,
    `</g>`,
  ].join("");
}

/** Draws the enzyme name and its cards in `box`. On the left of an arrow everything is right-aligned. */
export function drawReaction(art: ReactionArt, box: BoxRect, side: "L" | "R" | "C", lens: ActiveLens): { svg: string; nameBox: BoxRect } {
  const { rx, name, cards } = art;
  const e = reactionEmphasis(rx, lens);
  const cardsH = cards.reduce((h, c) => h + c.h + 7, -7);
  const place = (w: number) => (side === "L" ? box.x + box.w - w : side === "C" ? box.x + (box.w - w) / 2 : box.x);
  const nameBox = { x: place(name.w), y: art.beside ? box.y + (box.h - name.h) / 2 : box.y, w: name.w, h: name.h };
  const anchor = side === "L" ? "end" : side === "C" ? "middle" : "start";
  const tx = side === "L" ? nameBox.x + name.w - 4 : side === "C" ? nameBox.x + name.w / 2 : nameBox.x + 4;
  let y = nameBox.y;
  let out = `<g ${boxAttr(nameBox)} data-reaction="${escXml(rx.id)}"${fade(e)}>`;
  if (e.highlighted) out += `<rect x="${n1(nameBox.x - 4)}" y="${n1(nameBox.y - 4)}" width="${n1(name.w + 8)}" height="${n1(name.h + 8)}" rx="9" fill="#fff7df" stroke="${FOCUS}" stroke-width="2.6"/>`;
  else if (name.blind) out += `<rect x="${n1(nameBox.x)}" y="${n1(nameBox.y + (rx.rateLimiting ? 20 : 0))}" width="${n1(name.w)}" height="${n1(name.h - (rx.rateLimiting ? 20 : 0))}" rx="7" fill="#ffffff" stroke="#8b9bb0" stroke-width="1.3" stroke-dasharray="4 3"/>`;
  if (rx.rateLimiting) {
    const bx = place(100);
    out += `<rect x="${n1(bx)}" y="${n1(y)}" width="100" height="17" rx="8.5" fill="${AMBER}"/><text x="${n1(bx + 50)}" y="${n1(y + 12.2)}" text-anchor="middle" font-size="10" font-weight="800" letter-spacing="0.6" fill="#ffffff">RATE-LIMITING</text>`;
    y += 22;
  }
  for (const l of name.lines) {
    out += richText(l, tx, y + 14.5, 14.5, anchor, rx.rateLimiting ? "#8a4704" : "#1d4f91", "#526071");
    y += 18;
  }
  for (const l of name.note) {
    out += `<text x="${n1(tx)}" y="${n1(y + 12)}" text-anchor="${anchor}" font-size="12.5" font-style="italic" fill="#526071">${escXml(l)}</text>`;
    y += 15.5;
  }
  out += "</g>";
  if (!cards.length) return { svg: out, nameBox };

  let cy = art.beside ? box.y + (box.h - cardsH) / 2 : nameBox.y + name.h + 5;
  cards.forEach((c, i) => {
    if (!art.beside) out += drawCard(c, place(c.w), cy, e);
    else {
      const left = side === "L";
      const x = left ? nameBox.x - 44 - c.w : nameBox.x + name.w + 44;
      const from: Point = [left ? x + c.w : x, cy + c.h / 2];
      const edge = left ? nameBox.x - 5 : nameBox.x + name.w + 5;
      const inset = Math.min(name.h / 2 - 5, 16);
      const target = nameBox.y + name.h / 2 + (cards.length > 1 ? inset * ((2 * i) / (cards.length - 1) - 1) : 0);
      const mid = (from[0] + edge) / 2 + (left ? -4 : 4);
      out += `<g${e.dimmed && !c.highlighted ? ' opacity="0.32"' : ""}>${drawLine(Math.abs(from[1] - target) < 3 ? [[from[0], target], [edge, target]] : [from, [mid, from[1]], [mid, target], [edge, target]], { tone: c.kind, radius: 7 })}</g>`;
      out += drawCard(c, x, cy, e);
    }
    cy += c.h + 7;
  });
  return { svg: out, nameBox };
}

// ---------------------------------------------------------------- Arrows

type Tone = "main" | "limiting" | "focus" | "electron" | "proton" | "blood" | CardKind;
const TONES: Record<Tone, { stroke: string; width: number; end: string; dash?: string }> = {
  main: { stroke: LINE, width: 2.6, end: "pw-arrow" },
  limiting: { stroke: AMBER, width: 3.6, end: "pw-arrow-limiting" },
  focus: { stroke: "#2563eb", width: 3.4, end: "pw-arrow-focus" },
  electron: { stroke: "#1f6fb5", width: 2.8, end: "pw-arrow-electron" },
  proton: { stroke: "#d2691e", width: 2.8, end: "pw-arrow-proton" },
  blood: { stroke: "#b8433a", width: 2.4, end: "pw-arrow-blood", dash: "7 5" },
  inhibitor: { stroke: CARD_STYLES.inhibitor.stroke, width: 1.9, end: "pw-block" },
  activator: { stroke: CARD_STYLES.activator.stroke, width: 1.9, end: "pw-arrow-activator" },
  deficiency: { stroke: CARD_STYLES.deficiency.stroke, width: 1.6, end: "pw-dot", dash: "2 4" },
};

export const arrowMarker = (id: string, fill: string, size = 13) =>
  `<marker id="${id}" viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="${size}" markerHeight="${size}" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1 1.2 L11 6 L1 10.8 L3.4 6 z" fill="${fill}"/></marker>`;
const DEFS = `<defs>${arrowMarker("pw-arrow", LINE)}${arrowMarker("pw-arrow-limiting", AMBER, 16)}${arrowMarker("pw-arrow-focus", "#2563eb", 15)}${arrowMarker("pw-arrow-electron", "#1f6fb5")}${arrowMarker("pw-arrow-proton", "#d2691e")}${arrowMarker("pw-arrow-blood", "#b8433a")}${arrowMarker("pw-arrow-activator", CARD_STYLES.activator.stroke, 11)}${arrowMarker("pw-arrow-out", "#9a4a12", 9)}<marker id="pw-block" viewBox="0 0 6 14" refX="3" refY="7" markerWidth="6" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M3 1 V13" stroke="${CARD_STYLES.inhibitor.stroke}" stroke-width="2.8" stroke-linecap="round"/></marker><marker id="pw-dot" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse"><circle cx="4" cy="4" r="3" fill="${CARD_STYLES.deficiency.stroke}"/></marker></defs>`;

/** An SVG path through right-angled points, with rounded corners. */
export function roundedPath(points: Point[], radius = 16): string {
  const pts = points.filter((p, i) => !i || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.5);
  let d = `M${n1(pts[0][0])},${n1(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (i === pts.length - 1) {
      d += ` L${n1(x)},${n1(y)}`;
      break;
    }
    const cut = (to: Point): Point => {
      const len = Math.hypot(to[0] - x, to[1] - y);
      const k = Math.min(radius, len / 2) / len;
      return [x + (to[0] - x) * k, y + (to[1] - y) * k];
    };
    const a = cut(pts[i - 1]);
    const b = cut(pts[i + 1]);
    d += ` L${n1(a[0])},${n1(a[1])} Q${n1(x)},${n1(y)} ${n1(b[0])},${n1(b[1])}`;
  }
  return d;
}

export function drawPath(d: string, o: { tone?: Tone; head?: boolean; both?: boolean; dimmed?: boolean; attrs?: string } = {}): string {
  const t = TONES[o.tone ?? "main"];
  return `<path d="${d}" fill="none" stroke="${t.stroke}" stroke-width="${t.width}" stroke-linecap="round" stroke-linejoin="round"${t.dash ? ` stroke-dasharray="${t.dash}"` : ""}${o.both ? ` marker-start="url(#${t.end})"` : ""}${o.head === false ? "" : ` marker-end="url(#${t.end})"`}${o.dimmed ? ' opacity="0.28"' : ""}${o.attrs ? ` ${o.attrs}` : ""}/>`;
}
export const drawLine = (points: Point[], o: Parameters<typeof drawPath>[1] & { radius?: number } = {}) => drawPath(roundedPath(points, o?.radius), o);

export function toneFor(rx: BiochemReaction, lens: ActiveLens): { tone: Tone; dimmed: boolean } {
  const e = reactionEmphasis(rx, lens);
  return { tone: e.highlighted ? "focus" : rx.rateLimiting ? "limiting" : "main", dimmed: e.dimmed };
}

/** The curved "ATP → ADP" side arrow that touches a vertical reaction arrow at (x, y). dir: -1 = left of it, 1 = right. */
export function drawCofactors(art: ReactionArt, x: number, y: number, dir: -1 | 1, lens: ActiveLens): string {
  const { inLines, outLines } = art.cofactors;
  if (!inLines.length && !outLines.length) return "";
  const far = x + dir * 36;
  const near = x + dir * 3;
  const tx = x + dir * 42;
  const anchor = dir < 0 ? "end" : "start";
  let s = `<g${fade(reactionEmphasis(art.rx, lens))}>`;
  if (inLines.length) {
    s += `<path d="M${n1(far)},${n1(y - 17)} C${n1(x + dir * 12)},${n1(y - 17)} ${n1(near)},${n1(y - 12)} ${n1(near)},${n1(y)}" fill="none" stroke="#17756c" stroke-width="1.9" stroke-linecap="round"/>`;
    inLines.forEach((l, i) => (s += `<text x="${n1(tx)}" y="${n1(y - 12.5 - (inLines.length - 1 - i) * 16)}" text-anchor="${anchor}" font-size="13" font-weight="600" fill="#0f5f57">${escXml(l)}</text>`));
  }
  if (outLines.length) {
    s += `<path d="M${n1(near)},${n1(y)} C${n1(near)},${n1(y + 12)} ${n1(x + dir * 12)},${n1(y + 17)} ${n1(far)},${n1(y + 17)}" fill="none" stroke="#9a4a12" stroke-width="1.9" stroke-linecap="round" marker-end="url(#pw-arrow-out)"/>`;
    outLines.forEach((l, i) => (s += `<text x="${n1(tx)}" y="${n1(y + 21.5 + i * 16)}" text-anchor="${anchor}" font-size="13" font-weight="600" fill="#86400f">${escXml(l)}</text>`));
  }
  return s + "</g>";
}
export const cofactorHeights = (art: ReactionArt) => ({
  up: art.cofactors.inLines.length ? 14 + art.cofactors.inLines.length * 16 : 0,
  down: art.cofactors.outLines.length ? 14 + art.cofactors.outLines.length * 16 : 0,
});

// ---------------------------------------------------------------- Compartments

export const compartmentPad = (c: BiochemCompartment) => (c.kind === "mitochondria" || c.kind === "nucleus" ? 36 : 20);
export const LABEL_STRIP = 34;

/** Inner mitochondrial membrane: a rounded outline whose sides fold inwards as cristae. */
export function cristae(b: BoxRect, stroke: string): string {
  const g = 7;
  const [x0, y0, x1, y1] = [b.x + g, b.y + g, b.x + b.w - g, b.y + b.h - g];
  const r = 18;
  const depth = 19;
  const side = (x: number, dir: 1 | -1, from: number, to: number) => {
    const s = Math.sign(to - from);
    const count = Math.max(1, Math.floor(Math.abs(to - from) / 46));
    const step = (to - from) / count;
    let d = "";
    for (let i = 0; i < count; i++) {
      const mid = from + step * (i + 0.5);
      d += ` L${n1(x)},${n1(mid - s * 9)} Q${n1(x)},${n1(mid - s * 4.5)} ${n1(x + dir * 5)},${n1(mid - s * 4.5)} L${n1(x + dir * depth)},${n1(mid - s * 4.5)} Q${n1(x + dir * (depth + 5))},${n1(mid)} ${n1(x + dir * depth)},${n1(mid + s * 4.5)} L${n1(x + dir * 5)},${n1(mid + s * 4.5)} Q${n1(x)},${n1(mid + s * 4.5)} ${n1(x)},${n1(mid + s * 9)}`;
    }
    return d;
  };
  const d = `M${n1(x0 + r)},${n1(y0)} L${n1(x1 - r)},${n1(y0)} Q${n1(x1)},${n1(y0)} ${n1(x1)},${n1(y0 + r)}${side(x1, -1, y0 + r, y1 - r)} L${n1(x1)},${n1(y1 - r)} Q${n1(x1)},${n1(y1)} ${n1(x1 - r)},${n1(y1)} L${n1(x0 + r)},${n1(y1)} Q${n1(x0)},${n1(y1)} ${n1(x0)},${n1(y1 - r)}${side(x0, 1, y1 - r, y0 + r)} L${n1(x0)},${n1(y0 + r)} Q${n1(x0)},${n1(y0)} ${n1(x0 + r)},${n1(y0)} Z`;
  return `<path d="${d}" fill="#ffffff" fill-opacity="0.55" stroke="${stroke}" stroke-width="1.4" stroke-linejoin="round" opacity="0.7"/>`;
}

export function compartmentLabel(c: BiochemCompartment): { head: string; detail: string; w: number } {
  const { head: name, detail } = splitDetail(c.label);
  // Capitals change the meaning of some names: "β-cell" is not "B-CELL", and "Gq" is not "GQ"
  const head = name.replace(/\b(?:G[a-z]|pH|[mt]RNA)\b|[a-z]+/g, (w) => (/^(?:G[a-z]|pH|[mt]RNA)$/.test(w) ? w : w.toUpperCase()));
  return { head, detail, w: Math.ceil(measureStr(head, 12.5, true) * 1.07 + (detail ? measureStr(detail, 12.5) + 12 : 0)) };
}

export function drawCompartment(c: BiochemCompartment, box: BoxRect): string {
  const st = COMP_STYLES[c.kind ?? "other"] ?? COMP_STYLES.other;
  const double = c.kind === "mitochondria" || c.kind === "nucleus";
  return `<g ${boxAttr(box)} data-compartment="${escXml(c.id)}"><rect x="${n1(box.x)}" y="${n1(box.y)}" width="${n1(box.w)}" height="${n1(box.h)}" rx="24" fill="${c.fill ?? st.fill}" stroke="${c.stroke ?? st.stroke}" stroke-width="${double ? 2.2 : 1.7}"/>${double ? cristae(box, c.stroke ?? st.stroke) : ""}</g>`;
}

export function drawCompartmentLabel(c: BiochemCompartment, x: number, y: number): string {
  const st = COMP_STYLES[c.kind ?? "other"] ?? COMP_STYLES.other;
  const { head, detail } = compartmentLabel(c);
  return `<text x="${n1(x)}" y="${n1(y)}" font-size="12.5" fill="${st.text}" xml:space="preserve"><tspan font-weight="800" letter-spacing="0.8">${escXml(head)}</tspan>${detail ? `<tspan font-weight="500">  ${escXml(detail)}</tspan>` : ""}</text>`;
}

// ---------------------------------------------------------------- Page: header, legend, pearls

export function renderPage(spec: BiochemPathwaySpec, lens: ActiveLens, content: { svg: string; w: number; h: number }, eyebrow: string): { svg: string; width: number; height: number } {
  const W = Math.max(760, Math.ceil(content.w));
  const M = 30;
  let y = 34;
  let head = `<text x="${M}" y="${y}" font-size="12" font-weight="800" letter-spacing="1.6" fill="#17756c">${escXml(eyebrow)}</text>`;
  const badge = lens.terms.length ? { text: `FOCUS: ${lens.terms.join(", ").slice(0, 48)}`, fill: "#fff1cc", ink: "#8a4704" } : lens.blind !== "none" ? { text: `BLIND MODE: ${lens.blind.toUpperCase()}`, fill: "#ece6fa", ink: "#54399b" } : null;
  if (badge) {
    const bw = Math.ceil(measureStr(badge.text, 11.5, true) + 28);
    head += `<rect x="${W - M - bw}" y="17" width="${bw}" height="25" rx="12.5" fill="${badge.fill}"/><text x="${W - M - bw / 2}" y="33.7" text-anchor="middle" font-size="11.5" font-weight="700" fill="${badge.ink}">${escXml(badge.text)}</text>`;
  }
  for (const l of wrapLines(spec.title, W - 2 * M, 27, true)) {
    y += 32;
    head += `<text x="${M}" y="${y}" font-size="27" font-weight="800" letter-spacing="-0.4" fill="${INK}">${escXml(l)}</text>`;
  }
  if (spec.subtitle) {
    y += 3;
    for (const l of wrapLines(spec.subtitle, W - 2 * M, 14.5)) {
      y += 20;
      head += `<text x="${M}" y="${y}" font-size="14.5" fill="#526071">${escXml(l)}</text>`;
    }
  }

  // Only the symbols this plate uses
  const some = (pick: (r: BiochemReaction) => unknown) => spec.reactions.some((r) => !!pick(r));
  const legend: { label: string; kind?: CardKind }[] = [
    ...(some((r) => r.rateLimiting) ? [{ label: "Rate-limiting step" }] : []),
    ...(lens.showRegulators && some((r) => r.inhibitors?.length) ? [{ label: "Inhibitor or drug", kind: "inhibitor" as const }] : []),
    ...(lens.showRegulators && some((r) => r.activators?.length) ? [{ label: "Activator", kind: "activator" as const }] : []),
    ...(lens.showDeficiencies && some((r) => r.deficiencies?.length) ? [{ label: "Enzyme deficiency", kind: "deficiency" as const }] : []),
  ];
  if (legend.length) {
    y += 27;
    let x = M;
    for (const item of legend) {
      if (item.kind) {
        const st = CARD_STYLES[item.kind];
        head += `<circle cx="${x + 9}" cy="${y - 4.5}" r="8.5" fill="${st.stroke}"/><path d="${st.icon}" transform="translate(${x + 9} ${y - 4.5})" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>`;
      } else head += drawPath(`M${x},${y - 4.5} L${x + 26},${y - 4.5}`, { tone: "limiting" });
      const tx = x + (item.kind ? 24 : 35);
      head += `<text x="${tx}" y="${y}" font-size="13" font-weight="500" fill="#3b4a5c">${escXml(item.label)}</text>`;
      x = tx + Math.ceil(measureStr(item.label, 13)) + 24;
    }
  }

  const top = y + 20;
  let bottom = top + content.h + 8;
  let pearls = "";
  if (lens.showPearls && spec.pearls?.length) {
    const wrapped = spec.pearls.slice(0, 4).map((p) => wrapLines(p, W - 2 * M - 74, 14));
    const h = wrapped.reduce((sum, l) => sum + l.length * 19.5 + 9, 0) + 46;
    pearls = `<rect x="${M}" y="${n1(bottom)}" width="${W - 2 * M}" height="${n1(h)}" rx="16" fill="#f5f8fa"/><text x="${M + 20}" y="${n1(bottom + 27)}" font-size="12" font-weight="800" letter-spacing="1.4" fill="#17756c">HIGH-YIELD POINTS</text>`;
    let py = bottom + 40;
    wrapped.forEach((lines, i) => {
      pearls += `<circle cx="${M + 31}" cy="${n1(py + 10)}" r="10" fill="#d8ebe8"/><text x="${M + 31}" y="${n1(py + 14.3)}" text-anchor="middle" font-size="12" font-weight="800" fill="#0f5f57">${i + 1}</text>`;
      for (const l of lines) {
        pearls += `<text x="${M + 52}" y="${n1(py + 15)}" font-size="14" fill="#1e293b">${escXml(l)}</text>`;
        py += 19.5;
      }
      py += 9;
    });
    bottom += h + 24;
  }
  const H = Math.ceil(bottom);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif">${DEFS}<rect width="${W}" height="${H}" fill="#ffffff"/>${head}<g transform="translate(${n1((W - content.w) / 2)} ${n1(top)})">${content.svg}</g>${pearls}</svg>`;
  return { svg, width: W, height: H };
}
