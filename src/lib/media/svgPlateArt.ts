// How each box of a planned diagram looks and how big it needs to be. The layout asks for sizes before placing
// anything and the renderer draws with the same numbers, so text always fits the space kept for it.
// Colours and type come from the biochemistry plates (pathwayStyle.ts), so every diagram in the app matches.

import { escXml } from "./svgText";
import { AMBER, CARD_STYLES, INK, lineWidth, measureStr, METAB_STYLES, richText, splitDetail, wrapLines, wrapRich, type CardKind, type RichLine, type Run } from "./pathwayStyle";
import { ANATOMY_STAMP_SET } from "./svgAnatomyStamps";
import { contrastRatio } from "./svgReview";
import type { SceneNode } from "./svgScene";
import { basicShapeSvg, bioShapeSvg, embedGraphSvg, f, type Rect } from "./svgShapes";

export type PlateNode = Pick<SceneNode, "id" | "text" | "shape"> & Partial<SceneNode>;

export interface PlateOptions {
  /** An enzyme standing beside the reaction it runs: drawn as a name, not a box */
  docked?: boolean;
  /** A drug or hormone that switches its target on */
  activates?: boolean;
  /** Widest the text may make it */
  maxW?: number;
}

type Kind = "title" | "subtitle" | "text" | "pearl" | "node" | "card" | "pill" | "enzyme" | "icon" | "graph";

export interface PlateArt {
  kind: Kind;
  /** Size of the box itself (for icons, without the name under it) */
  w: number;
  h: number;
  lines: RichLine[];
  /** Icons and graphs: the name printed under them */
  name?: { w: number; h: number };
}

const DRUGS = new Set(["drug", "inhibitor", "toxin", "antagonist"]);
const DISEASES = new Set(["disease", "deficiency", "pathology"]);
const COFACTORS = new Set(["cofactor", "vitamin", "coenzyme"]);
export const isDrug = (role?: string) => DRUGS.has(role ?? "");
export const isDisease = (role?: string) => DISEASES.has(role ?? "");
export const isCofactor = (role?: string) => COFACTORS.has(role ?? "");
export const isEnzyme = (role?: string) => role === "enzyme" || role === "ratelimiting";

const PLAIN_SHAPES = new Set(["rect", "rounded", "ellipse", "circle", "diamond", "hexagon", "pill"]);
/** Icon sizes that read well at normal text size; anything not listed uses the default. */
const ICON_SIZE: Record<string, [number, number]> = {
  channel: [58, 38],
  transporter: [60, 40],
  pump: [48, 48],
  gpcr: [64, 50],
  receptor: [54, 54],
  mhc: [58, 58],
  tcr: [50, 58],
  antibody: [52, 54],
  cell: [116, 84],
  synapse: [100, 86],
  cross: [30, 30],
  star: [30, 30],
  brace: [24, 110],
};

const SIZE = { node: 14.5, card: 13, pill: 13, enzyme: 14.5, icon: 13, soft: 12.5 };

const ROLE_STYLES: Record<string, { fill: string; stroke: string; text: string; soft: string }> = {
  ...METAB_STYLES,
  metabolite: METAB_STYLES.intermediate,
  enzyme: { fill: "#eaf2fb", stroke: "#2f6db0", text: "#16406f", soft: "#3a6283" },
  ratelimiting: { fill: "#fdf3e4", stroke: AMBER, text: "#7a3f04", soft: "#8a5a1c" },
  cofactor: { fill: "#e8f5f3", stroke: "#5fa9a2", text: "#0f5f57", soft: "#2f746d" },
  hormone: { fill: "#fff5dd", stroke: "#d6a13c", text: "#6b4304", soft: "#825f22" },
  signal: { fill: "#fff5dd", stroke: "#d6a13c", text: "#6b4304", soft: "#825f22" },
  receptor: { fill: "#e6f6f4", stroke: "#2b8d84", text: "#0f4f49", soft: "#2f746d" },
  cell: { fill: "#fbeef5", stroke: "#cf7aa6", text: "#7a2450", soft: "#944d72" },
  gene: { fill: "#eef0fc", stroke: "#7d8ad8", text: "#2f3a8f", soft: "#525ca6" },
  process: { fill: "#f3f6f9", stroke: "#8b9bb0", text: INK, soft: "#526071" },
  outcome: { fill: "#e5f5ec", stroke: "#4fa377", text: "#144a2f", soft: "#33694c" },
};
for (const k of ["vitamin", "coenzyme"]) ROLE_STYLES[k] = ROLE_STYLES.cofactor;
const ICON_STYLE = { fill: "#d5efec", stroke: "#17756c" };
const GREY = { fill: "#ffffff", stroke: "#8b9bb0", text: INK, soft: "#526071" };

function kindOf(n: PlateNode, o: PlateOptions): Kind {
  if (n.shape === "text") return n.id === "_title" ? "title" : n.id === "_subtitle" ? "subtitle" : n.role === "pearl" ? "pearl" : "text";
  if (n.shape === "graph" && n.graph) return "graph";
  if (!PLAIN_SHAPES.has(n.shape)) return n.shape === "graph" ? "node" : "icon";
  if (isDrug(n.role) || isDisease(n.role)) return "card";
  if (isEnzyme(n.role) && o.docked) return "enzyme";
  if (isCofactor(n.role)) return "pill";
  return "node";
}

/** Wraps to as few lines as `maxW` allows, then evens them out so no word is left alone on the last one. */
export function balanced<T>(maxW: number, wrap: (w: number) => T[]): T[] {
  let best = wrap(maxW);
  if (best.length < 2 || best.length > 4) return best;
  for (let w = maxW - 6; w > maxW * 0.45; w -= 6) {
    const next = wrap(w);
    if (next.length > best.length) break;
    best = next;
  }
  return best;
}

const wrapped = new Map<string, RichLine[]>();
/** "Lead\n(Pb²⁺)" → a bold name with a lighter detail, wrapped to `maxW`. Layout and drawing ask for the same text many times. */
function richLines(text: string, maxW: number, size: number, allBold = false): RichLine[] {
  const key = `${maxW}|${size}|${allBold}|${text}`;
  let lines = wrapped.get(key);
  if (!lines) {
    if (wrapped.size > 4000) wrapped.clear();
    wrapped.set(key, (lines = wrapNode(text, maxW, size, allBold)));
  }
  return lines;
}
function wrapNode(text: string, maxW: number, size: number, allBold: boolean): RichLine[] {
  let detailed = false;
  return text.split("\n").flatMap((para, i) => {
    if (!para.trim()) return [];
    const even = (runs: Run[], fs: number) => balanced(maxW, (w) => wrapRich(runs, w, fs)).map((l) => (l.length ? l : [{ text: " " }]));
    if (allBold) return even([{ text: para }], size);
    // Lighter: a bracketed line, a bullet, a reaction written out, and whatever continues a detail
    if (/^[•▪‣]/.test(para.trim()) || (i > 0 && (detailed || /^\(.*\)$|[→⇌=]/.test(para.trim())))) return /^[•▪‣]/.test(para.trim()) ? wrapRich([{ text: para, soft: true }], maxW, SIZE.soft) : even([{ text: para, soft: true }], SIZE.soft);
    const { head, detail, colon } = splitDetail(para);
    if (!detail) return even([{ text: para }], size);
    detailed = colon;
    const runs: Run[] = [{ text: colon ? `${head}:` : head }, { text: colon ? detail : `(${detail})`, soft: true }];
    const together = measureStr(runs[0].text, size, true) + measureStr(` ${runs[1].text}`, size);
    return together <= maxW ? wrapRich(runs, maxW, size) : [...even([runs[0]], size), ...even([runs[1]], SIZE.soft)];
  });
}

const allSoft = (l: RichLine) => l.every((r) => r.soft);
const sizeOf = (l: RichLine, size: number) => (allSoft(l) ? SIZE.soft : size);
const lineH = (l: RichLine, size: number) => sizeOf(l, size) * 1.26;
const textH = (lines: RichLine[], size: number) => lines.reduce((h, l) => h + lineH(l, size), 0);
const textW = (lines: RichLine[], size: number) => Math.max(0, ...lines.map((l) => lineWidth(l, sizeOf(l, size))));
const longestWord = (text: string, size: number) => Math.max(0, ...text.split(/(?<![↑↓])[\s/-]+/).map((w) => measureStr(w, size, true)));

/** Size and wrapped text of a node at its natural size, or wrapped to `o.maxW`. */
export function plateArt(n: PlateNode, o: PlateOptions = {}): PlateArt {
  const kind = kindOf(n, o);
  const text = n.text || "";
  if (kind === "title" || kind === "subtitle" || kind === "text" || kind === "pearl") {
    const size = kind === "title" ? 26 : kind === "subtitle" ? 14.5 : (n.size ?? 14);
    const bold = kind === "title" || !!n.bold;
    const maxW = o.maxW ?? 900;
    const lines = text.split("\n").flatMap((p) => (p.trim() ? wrapLines(p, maxW, size, bold) : [])).map((t): RichLine => [{ text: t, soft: !bold }]);
    return { kind, lines, w: Math.ceil(Math.max(10, ...lines.map((l) => measureStr(l[0].text, size, bold)))), h: Math.ceil(lines.length * size * 1.36) };
  }
  if (kind === "graph") {
    const lines = text ? richLines(text, (o.maxW ?? 460) - 20, 13.5, true) : [];
    return { kind, lines, w: 470, h: 318, ...(lines.length ? { name: { w: textW(lines, 13.5), h: textH(lines, 13.5) } } : {}) };
  }
  if (kind === "icon") {
    const [w, h] = ICON_SIZE[n.shape] ?? (ANATOMY_STAMP_SET.has(n.shape) ? [120, 92] : [84, 68]);
    const [iw, ih] = n.orient === "vertical" && (n.shape === "channel" || n.shape === "transporter") ? [h, w] : [w, h];
    const lines = text ? richLines(text, Math.max(o.maxW ?? 150, longestWord(text, SIZE.icon)), SIZE.icon) : [];
    return { kind, lines, w: iw, h: ih, ...(lines.length ? { name: { w: Math.ceil(textW(lines, SIZE.icon)), h: Math.ceil(textH(lines, SIZE.icon)) } } : {}) };
  }
  const size = SIZE[kind];
  const padX = kind === "card" ? 43 : kind === "enzyme" ? 6 : kind === "pill" ? 26 : 30;
  // A short list reads better a little wider than a name does
  const list = (text.match(/^[•▪‣]/gm) ?? []).length > 1;
  const inner = Math.max((list ? Math.max(o.maxW ?? 0, 300) : (o.maxW ?? (kind === "node" ? 210 : kind === "card" ? 196 : 180))) - padX, longestWord(text, size) + 1);
  const lines = richLines(text || " ", inner, size);
  const limiting = n.role === "ratelimiting";
  const minW = kind === "node" ? 92 : kind === "pill" ? 58 : kind === "enzyme" ? (limiting ? 104 : 20) : 70;
  const extraH = limiting && kind !== "pill" ? 21 : 0;
  const padY = kind === "enzyme" ? 2 : kind === "card" ? 12 : kind === "pill" ? 12 : 19;
  // Slanted and round outlines need room at the corners
  const [kx, ky] = kind === "node" && n.shape === "diamond" ? [1.7, 1.75] : kind === "node" && (n.shape === "ellipse" || n.shape === "circle") ? [1.2, 1.25] : [1, 1];
  return {
    kind,
    lines,
    w: Math.ceil(Math.max(minW, textW(lines, size) * kx + padX)),
    h: Math.ceil(Math.max(kind === "enzyme" ? 18 : kind === "node" ? 38 : 30, textH(lines, size) * ky + padY + extraH)),
  };
}

const NAME_GAP = 5;

/** The areas a node covers: its box, plus the name under an icon. */
export function plateRects(n: PlateNode, box: Rect, o: PlateOptions = {}): { box: Rect; name?: Rect } {
  const art = plateArt(n, { ...o, maxW: nameWidth(n, box, o) });
  if (!art.name) return { box };
  const w = art.name.w + 8;
  return { box, name: { x: box.x + box.w / 2 - w / 2, y: box.y + box.h + NAME_GAP - 2, w, h: art.name.h + 4 } };
}

const nameWidth = (n: PlateNode, box: Rect, o: PlateOptions) => (n.shape === "graph" ? box.w : o.maxW);

/** Grows a box that is too small for its text (after an edit), around its centre. */
export function fitPlateBox(n: PlateNode, box: Rect, o: PlateOptions = {}): Rect {
  const kind = kindOf(n, o);
  if (kind === "icon" || kind === "graph") return box;
  const loose = kind === "title" || kind === "subtitle" || kind === "text" || kind === "pearl";
  const art = plateArt(n, { ...o, maxW: loose ? Math.max(40, box.w) : box.w });
  if (loose) return { ...box, h: Math.max(box.h, art.h) };
  const w = Math.max(box.w, art.w);
  const h = Math.max(box.h, art.h);
  return { x: box.x - (w - box.w) / 2, y: box.y - (h - box.h) / 2, w, h };
}

function badgeSvg(text: string, x: number, y: number, fill: string): string {
  const w = Math.max(20, measureStr(text, 10, true) + 12);
  return `<rect x="${f(x - w / 2)}" y="${f(y - 8)}" width="${f(w)}" height="16" rx="8" fill="${fill}" stroke="#ffffff" stroke-width="1.2"/><text x="${f(x)}" y="${f(y + 3.6)}" text-anchor="middle" font-size="10" font-weight="800" fill="#ffffff">${escXml(text)}</text>`;
}

function limitingPill(cx: number, y: number, anchor: "start" | "middle"): string {
  const x = anchor === "start" ? cx : cx - 50;
  return `<rect x="${f(x)}" y="${f(y)}" width="100" height="17" rx="8.5" fill="${AMBER}"/><text x="${f(x + 50)}" y="${f(y + 12.2)}" text-anchor="middle" font-size="10" font-weight="800" letter-spacing="0.6" fill="#ffffff">RATE-LIMITING</text>`;
}

export function cardKind(n: PlateNode, o: PlateOptions): CardKind {
  return isDisease(n.role) ? "deficiency" : o.activates ? "activator" : "inhibitor";
}

function stack(lines: RichLine[], x: number, top: number, size: number, anchor: "start" | "middle" | "end", bold: string, soft: string, weight?: number): string {
  let y = top;
  return lines
    .map((l) => {
      const fs = sizeOf(l, size);
      const h = lineH(l, size);
      const out = richText(l, x, y + h / 2 + fs * 0.35, fs, anchor, bold, soft, weight);
      y += h;
      return out;
    })
    .join("");
}

/** Draws one node in its box. `onMembrane` gives an icon's name a white plate so it reads over the bilayer. */
export function drawPlateNode(n: PlateNode, box: Rect, o: PlateOptions & { onMembrane?: boolean } = {}): string {
  const kind = kindOf(n, o);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let out = "";
  if (kind === "title" || kind === "subtitle" || kind === "text" || kind === "pearl") {
    const art = plateArt(n, { ...o, maxW: Math.max(40, box.w) });
    const size = kind === "title" ? 26 : kind === "subtitle" ? 14.5 : (n.size ?? 14);
    const align = n.align ?? (kind === "text" ? "center" : "left");
    const x = align === "left" ? box.x : align === "right" ? box.x + box.w : cx;
    const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";
    const color = n.color ?? (kind === "title" ? INK : kind === "subtitle" ? "#526071" : "#1e293b");
    const weight = kind === "title" ? 800 : n.bold ? 700 : 400;
    const top = kind === "text" ? cy - art.h / 2 : box.y;
    out = art.lines
      .map((l, i) => `<text x="${f(x)}" y="${f(top + (i + 0.5) * size * 1.36 + size * 0.35)}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}"${kind === "title" ? ' letter-spacing="-0.4"' : ""}${n.italic ? ' font-style="italic"' : ""} fill="${color}">${escXml(l[0].text)}</text>`)
      .join("");
  } else if (kind === "graph") {
    out = embedGraphSvg(n.graph!, box, n.id, n.stroke ?? "#c5d0dc");
    const art = plateArt(n, { ...o, maxW: box.w });
    out += stack(art.lines, cx, box.y + box.h + NAME_GAP, 13.5, "middle", n.color ?? INK, "#526071");
  } else if (kind === "icon") {
    const fill = n.fill ?? ICON_STYLE.fill;
    const stroke = n.stroke ?? (n.shape === "cross" ? CARD_STYLES.inhibitor.stroke : ICON_STYLE.stroke);
    out = n.shape === "brace" || n.shape === "cross" || n.shape === "star" ? basicShapeSvg(n.shape, box, fill, stroke, 1.8, { orient: n.orient, rotate: n.rotate }) : bioShapeSvg(n.shape, box, fill, stroke, { orient: n.orient, rotate: n.rotate });
    const { name } = plateRects(n, box, o);
    if (name) {
      if (o.onMembrane) out += `<rect x="${f(name.x)}" y="${f(name.y)}" width="${f(name.w)}" height="${f(name.h)}" rx="7" fill="#ffffff" stroke="#d9e2ea" stroke-width="1"/>`;
      out += stack(plateArt(n, o).lines, cx, name.y + 2, SIZE.icon, "middle", n.color ?? "#0f4f49", "#3f6f6a");
    }
  } else {
    const art = plateArt(n, { ...o, maxW: box.w });
    const size = SIZE[kind as "node" | "card" | "pill" | "enzyme"];
    const h = textH(art.lines, size);
    const limiting = n.role === "ratelimiting";
    if (kind === "card") {
      const st = CARD_STYLES[cardKind(n, o)];
      const ink = n.color ?? st.text;
      const top = cy - h / 2;
      out =
        `<rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" rx="9" fill="${n.fill ?? st.fill}" stroke="${n.stroke ?? st.stroke}" stroke-opacity="0.55" stroke-width="1.2"${n.border === "dashed" ? ' stroke-dasharray="5 4"' : ""}/>` +
        `<circle cx="${f(box.x + 17)}" cy="${f(top + lineH(art.lines[0], size) / 2)}" r="8.5" fill="${n.stroke ?? st.stroke}"/><path d="${st.icon}" transform="translate(${f(box.x + 17)} ${f(top + lineH(art.lines[0], size) / 2)})" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>` +
        stack(art.lines, box.x + 32, top, size, "start", ink, ink);
    } else if (kind === "enzyme") {
      const top = cy - (h + (limiting ? 21 : 0)) / 2;
      const left = n.align === "right" ? "end" : "start";
      const x = left === "end" ? box.x + box.w - 3 : box.x + 3;
      out = (limiting ? limitingPill(left === "end" ? x - 100 : x, top, "start") : "") + stack(art.lines, x, top + (limiting ? 21 : 0), size, left, n.color ?? (limiting ? "#8a4704" : "#1d4f91"), "#526071");
    } else {
      const st = ROLE_STYLES[n.role ?? ""] ?? GREY;
      const fill = n.fill && n.fill !== "none" ? n.fill : st.fill;
      const stroke = n.stroke && n.stroke !== "none" ? n.stroke : n.fill ? "#8b9bb0" : st.stroke;
      const readable = (c: string) => (contrastRatio(c, fill) ?? 21) >= 4.5;
      const ink = n.color ?? (readable(st.text) ? st.text : readable(INK) ? INK : "#ffffff");
      const soft = n.color ?? (n.fill ? ink : "soft" in st ? st.soft : ink);
      const shape = n.shape === "ellipse" || n.shape === "circle" || n.shape === "diamond" || n.shape === "hexagon" || n.shape === "rect" ? n.shape : "rounded";
      const rx = kind === "pill" || n.shape === "pill" ? box.h / 2 : Math.min(15, box.h * 0.36);
      const dash = n.border === "dashed" ? ' stroke-dasharray="6 4"' : "";
      if (shape === "rounded") {
        const at = (dy: number, attrs: string) => `<rect x="${f(box.x)}" y="${f(box.y + dy)}" width="${f(box.w)}" height="${f(box.h)}" rx="${f(rx)}" ${attrs}/>`;
        out = (kind === "node" ? at(2.5, 'fill="#0f172a" opacity="0.09"') : "") + at(0, `fill="${fill}" stroke="${stroke}" stroke-width="1.6"${dash}`);
        if (n.border === "double" && !limiting) out += `<rect x="${f(box.x + 3.5)}" y="${f(box.y + 3.5)}" width="${f(box.w - 7)}" height="${f(box.h - 7)}" rx="${f(Math.max(2, rx - 3))}" fill="none" stroke="${stroke}" stroke-width="1"/>`;
      } else out = basicShapeSvg(shape, box, fill, stroke, 1.6, { border: limiting ? undefined : n.border });
      const total = h + (limiting ? 21 : 0);
      const top = cy - total / 2;
      const left = n.align === "left" || art.lines.filter((l) => /^[•▪‣]/.test(l[0].text)).length > 1;
      out += (limiting ? limitingPill(cx, top, "middle") : "") + stack(art.lines, left ? box.x + 15 : cx, top + (limiting ? 21 : 0), size, left ? "start" : "middle", ink, soft);
    }
    if (n.badge && !(limiting && /^RLS$/i.test(n.badge))) out += badgeSvg(n.badge, box.x + box.w - 6, box.y, n.stroke ?? "#526071");
  }
  return `<g data-id="${escXml(n.id)}">${out}</g>`;
}
