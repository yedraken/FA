// Pieces every scene drawing is made of: text measuring and wrapping, basic polyline geometry, and the shape and
// biology-icon library. Used by both scene renderers (svgScene.ts for copies, svgPlate.ts for planned diagrams).

import { escXml, renderGraphSvg } from "./graphEngine";
import type { GraphSpec } from "./graphTypes";
import { ANATOMY_STAMP_SET, renderAnatomyStamp, type AnatomyStampName } from "./svgAnatomyStamps";
import type { NodeBorder, NodeOrient, NodeShape, Pt, TextAlign } from "./svgScene";

// ---------------------------------------------------------------- text measurement

export const LINE_HEIGHT = 1.2;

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
  "′": 0.24,
  "″": 0.42,
  "`": 0.333,
  '"': 0.355,
  "!": 0.278,
  "|": 0.26,
  "-": 0.333,
  "−": 0.584,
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
  "≤": 0.584,
  "≥": 0.584,
  "≠": 0.584,
  "≈": 0.584,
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
  "÷": 0.584,
  "•": 0.36,
  "·": 0.28,
  "⊕": 0.8,
  "⊖": 0.8,
  "★": 0.78,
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

/** Splits an overlong compound medical word after hyphens or slashes (e.g. "Glucose-6-phosphate", "Na⁺/K⁺/2Cl⁻"). */
function splitCompoundWord(word: string, maxW: number, fs: number, bold: boolean): string[] {
  if (measureText(word, fs, bold) <= maxW || !/[-/]/.test(word)) return [word];
  const parts = word.split(/(?<=[-/])/).filter(Boolean);
  if (parts.length <= 1) return [word];
  const lines: string[] = [];
  let cur = "";
  for (const p of parts) {
    if (!cur || measureText(cur + p, fs, bold) <= maxW) cur += p;
    else {
      lines.push(cur);
      cur = p;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function wrapText(text: string, maxW: number, fs: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const ws = para.split(/\s+/).filter(Boolean);
    if (!ws.length) continue;
    let line = "";
    for (const w of ws) {
      const cand = line ? `${line} ${w}` : w;
      if (!line) {
        if (measureText(w, fs, bold) > maxW && /[-/]/.test(w)) {
          const split = splitCompoundWord(w, maxW, fs, bold);
          out.push(...split.slice(0, -1));
          line = split[split.length - 1];
        } else {
          line = w;
        }
      } else if (measureText(cand, fs, bold) <= maxW) {
        line = cand;
      } else {
        out.push(line);
        if (measureText(w, fs, bold) > maxW && /[-/]/.test(w)) {
          const split = splitCompoundWord(w, maxW, fs, bold);
          out.push(...split.slice(0, -1));
          line = split[split.length - 1];
        } else {
          line = w;
        }
      }
    }
    if (line) out.push(line);
  }
  return out;
}

export interface Fitted {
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
    const h = lines.length * fs * LINE_HEIGHT;
    if (w <= maxW + 0.5 && h <= maxH + 0.5) return { lines, fs, w, h, fits: true };
  }
  const lines = wrapText(text, Math.max(8, maxW), minFs, bold);
  return {
    lines,
    fs: minFs,
    w: lines.reduce((m, l) => Math.max(m, measureText(l, minFs, bold)), 0),
    h: lines.length * minFs * LINE_HEIGHT,
    fits: false,
  };
}

export const f = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 10) / 10) : "0");

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function innerSize(shape: NodeShape, w: number, h: number): [number, number] {
  switch (shape) {
    case "text":
      return [w * 1.25 + 10, h * 1.35 + 4];
    case "ellipse":
    case "circle":
    case "nucleus":
    case "vesicle":
      return [w * 0.72 - 4, h * 0.7 - 2];
    case "diamond":
      return [w * 0.5, h * 0.5];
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

export function polyLength(pts: Pt[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

export function pointAlong(pts: Pt[], t: number): { p: Pt; dir: Pt } {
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

/** Liang-Barsky segment-vs-AABB intersection test (used for obstacle avoidance and scene auditing). */
export function segmentHitsRect(a: Pt, b: Pt, r: Rect, pad = 2): boolean {
  const x0 = r.x - pad;
  const y0 = r.y - pad;
  const x1 = r.x + r.w + pad;
  const y1 = r.y + r.h + pad;
  if ((a[0] < x0 && b[0] < x0) || (a[0] > x1 && b[0] > x1) || (a[1] < y0 && b[1] < y0) || (a[1] > y1 && b[1] > y1)) return false;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, a[0] - x0) &&
    clip(dx, x1 - a[0]) &&
    clip(-dy, a[1] - y0) &&
    clip(dy, y1 - a[1]) &&
    t1 >= t0
  );
}

export function polylineHitsRect(samples: Pt[], r: Rect, pad = 1): boolean {
  for (let i = 1; i < samples.length; i++) {
    if (segmentHitsRect(samples[i - 1], samples[i], r, pad)) return true;
  }
  return false;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function textSvg(
  lines: string[],
  cx: number,
  cy: number,
  fs: number,
  color: string,
  opts: { bold?: boolean; italic?: boolean; halo?: boolean; align?: TextAlign; blockW?: number } = {},
): string {
  if (!lines.length) return "";
  const lh = fs * LINE_HEIGHT;
  const top = cy - (lines.length * lh) / 2 + lh / 2;
  const align = opts.align ?? "center";
  const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";
  const tx = align === "left" ? cx - (opts.blockW ?? 0) / 2 : align === "right" ? cx + (opts.blockW ?? 0) / 2 : cx;
  const attrs = [
    `font-size="${f(fs)}"`,
    `fill="${color}"`,
    `text-anchor="${anchor}"`,
    opts.bold ? `font-weight="700"` : "",
    opts.italic ? `font-style="italic"` : "",
    opts.halo ? `stroke="#ffffff" stroke-width="3" stroke-linejoin="round" paint-order="stroke"` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<text ${attrs}>${lines.map((l, i) => `<tspan x="${f(tx)}" y="${f(top + i * lh + fs * 0.36)}">${escXml(l)}</tspan>`).join("")}</text>`;
}

// ---- shape library

export function basicShapeSvg(shape: NodeShape, r: Rect, fill: string, stroke: string, sw = 1.8, opts: { border?: NodeBorder; orient?: NodeOrient; rotate?: number } = {}): string {
  const { x, y, w, h } = r;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const dashAttr = opts.border === "dashed" ? ` stroke-dasharray="6 4"` : "";
  const st = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dashAttr}`;
  const doubleInset = opts.border === "double";
  switch (shape) {
    case "rect": {
      const base = `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" ${st}/>`;
      return doubleInset && w > 12 && h > 12
        ? base + `<rect x="${f(x + 3.5)}" y="${f(y + 3.5)}" width="${f(w - 7)}" height="${f(h - 7)}" fill="none" stroke="${stroke}" stroke-width="1.2"/>`
        : base;
    }
    case "rounded": {
      const rx = Math.min(12, h * 0.3, w * 0.2);
      const base = `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(rx)}" ${st}/>`;
      return doubleInset && w > 14 && h > 14
        ? base + `<rect x="${f(x + 3.5)}" y="${f(y + 3.5)}" width="${f(w - 7)}" height="${f(h - 7)}" rx="${f(Math.max(0, rx - 3))}" fill="none" stroke="${stroke}" stroke-width="1.2"/>`
        : base;
    }
    case "pill": {
      const base = `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(h / 2)}" ${st}/>`;
      return doubleInset && w > 14 && h > 14
        ? base + `<rect x="${f(x + 3.5)}" y="${f(y + 3.5)}" width="${f(w - 7)}" height="${f(h - 7)}" rx="${f(Math.max(0, (h - 7) / 2))}" fill="none" stroke="${stroke}" stroke-width="1.2"/>`
        : base;
    }
    case "ellipse": {
      const base = `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" ${st}/>`;
      return doubleInset && w > 14 && h > 14
        ? base + `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2 - 3.5)}" ry="${f(h / 2 - 3.5)}" fill="none" stroke="${stroke}" stroke-width="1.2"/>`
        : base;
    }
    case "circle": {
      const rr = Math.min(w, h) / 2;
      const rx = Math.max(rr, w / 2 > rr * 1.15 ? w / 2 : rr);
      const ry = Math.max(rr, h / 2 > rr * 1.15 ? h / 2 : rr);
      const base = `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" ${st}/>`;
      return doubleInset && rx > 6 && ry > 6
        ? base + `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx - 3.5)}" ry="${f(ry - 3.5)}" fill="none" stroke="${stroke}" stroke-width="1.2"/>`
        : base;
    }
    case "diamond": {
      const base = `<polygon points="${f(cx)},${f(y)} ${f(x + w)},${f(cy)} ${f(cx)},${f(y + h)} ${f(x)},${f(cy)}" ${st}/>`;
      if (!doubleInset || w < 20 || h < 20) return base;
      const ix = 4.5;
      const iy = 4.5;
      return base + `<polygon points="${f(cx)},${f(y + iy)} ${f(x + w - ix)},${f(cy)} ${f(cx)},${f(y + h - iy)} ${f(x + ix)},${f(cy)}" fill="none" stroke="${stroke}" stroke-width="1.1"/>`;
    }
    case "hexagon": {
      const k = Math.min(h * 0.28, w * 0.2);
      return `<polygon points="${f(x + k)},${f(y)} ${f(x + w - k)},${f(y)} ${f(x + w)},${f(cy)} ${f(x + w - k)},${f(y + h)} ${f(x + k)},${f(y + h)} ${f(x)},${f(cy)}" ${st}/>`;
    }
    case "brace": {
      const horiz = opts.orient ? opts.orient === "horizontal" : w > h * 1.35;
      let d: string;
      if (horiz) {
        const yTop = y + h * 0.15;
        const yMid = y + h * 0.55;
        const yTip = y + h * 0.9;
        const c1 = Math.min(18, w * 0.12);
        d = `M${f(x)},${f(yTop)} Q${f(x)},${f(yMid)} ${f(x + c1)},${f(yMid)} L${f(cx - c1)},${f(yMid)} Q${f(cx)},${f(yMid)} ${f(cx)},${f(yTip)} Q${f(cx)},${f(yMid)} ${f(cx + c1)},${f(yMid)} L${f(x + w - c1)},${f(yMid)} Q${f(x + w)},${f(yMid)} ${f(x + w)},${f(yTop)}`;
      } else {
        const xLeft = x + w * 0.15;
        const xMid = x + w * 0.55;
        const xTip = x + w * 0.9;
        const c1 = Math.min(18, h * 0.12);
        d = `M${f(xLeft)},${f(y)} Q${f(xMid)},${f(y)} ${f(xMid)},${f(y + c1)} L${f(xMid)},${f(cy - c1)} Q${f(xMid)},${f(cy)} ${f(xTip)},${f(cy)} Q${f(xMid)},${f(cy)} ${f(xMid)},${f(cy + c1)} L${f(xMid)},${f(y + h - c1)} Q${f(xMid)},${f(y + h)} ${f(xLeft)},${f(y + h)}`;
      }
      const path = `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
      return opts.rotate ? `<g transform="rotate(${f(opts.rotate)} ${f(cx)} ${f(cy)})">${path}</g>` : path;
    }
    case "cross": {
      const pad = Math.min(w, h) * 0.16;
      const cw = Math.max(2.6, Math.min(w, h) * 0.14);
      return (
        `<line x1="${f(x + pad)}" y1="${f(y + pad)}" x2="${f(x + w - pad)}" y2="${f(y + h - pad)}" stroke="${stroke}" stroke-width="${f(cw)}" stroke-linecap="round"/>` +
        `<line x1="${f(x + w - pad)}" y1="${f(y + pad)}" x2="${f(x + pad)}" y2="${f(y + h - pad)}" stroke="${stroke}" stroke-width="${f(cw)}" stroke-linecap="round"/>`
      );
    }
    case "star": {
      const ro = Math.min(w, h) / 2;
      const ri = ro * 0.48;
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const rad = i % 2 === 0 ? ro : ri;
        pts.push(`${f(cx + rad * Math.cos(a))},${f(cy + rad * Math.sin(a))}`);
      }
      return `<polygon points="${pts.join(" ")}" ${st}/>`;
    }
    default:
      return "";
  }
}

function beadLine(x1: number, y1: number, x2: number, y2: number, color: string, d = 5.2, gap = 6.4): string {
  return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${color}" stroke-width="${f(d)}" stroke-linecap="round" stroke-dasharray="0.01 ${f(gap)}"/>`;
}

export function bioShapeSvg(shape: NodeShape, r: Rect, fill: string, stroke: string, opts: { orient?: NodeOrient; rotate?: number } = {}): string {
  // Handle explicit 90°/270° rotation by drawing into a swapped rect centered on (cx, cy) so the icon fills its exact box
  const rot = opts.rotate ?? 0;
  if (rot) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const isQuarter = Math.abs((rot % 180) - 90) < 1;
    const innerR: Rect = isQuarter ? { x: cx - r.h / 2, y: cy - r.w / 2, w: r.h, h: r.w } : r;
    const inner = bioShapeSvg(shape, innerR, fill, stroke, { orient: opts.orient });
    return `<g transform="rotate(${f(rot)} ${f(cx)} ${f(cy)})">${inner}</g>`;
  }

  const { x, y, w, h } = r;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const vertical = opts.orient ? opts.orient === "vertical" : h > w * 1.35;
  const horizontal = opts.orient ? opts.orient === "horizontal" : w > h * 1.35;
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
    case "lysosome": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="2.1"/>`);
      const dr = Math.max(1.8, Math.min(w, h) * 0.06);
      const dots: Pt[] = [
        [cx - w * 0.18, cy - h * 0.14],
        [cx + w * 0.16, cy - h * 0.16],
        [cx - w * 0.12, cy + h * 0.18],
        [cx + w * 0.2, cy + h * 0.12],
        [cx, cy],
      ];
      for (const [dx, dy] of dots) parts.push(`<circle cx="${f(dx)}" cy="${f(dy)}" r="${f(dr)}" fill="${stroke}" opacity="0.55"/>`);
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
    case "ribosome": {
      // Large subunit (50S/60S dome on top) + small subunit (30S/40S on bottom) with mRNA groove
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(y + h * 0.36)}" rx="${f(w * 0.46)}" ry="${f(h * 0.34)}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(y + h * 0.77)}" rx="${f(w * 0.34)}" ry="${f(h * 0.2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<line x1="${f(x + w * 0.05)}" y1="${f(y + h * 0.61)}" x2="${f(x + w * 0.95)}" y2="${f(y + h * 0.61)}" stroke="${stroke}" stroke-width="1.4" stroke-dasharray="4 3" opacity="0.65"/>`);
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
      if (horizontal) {
        // Horizontal pore for vertical apical/basolateral membranes (e.g. nephron, parietal, thyroid cells)
        const sh = h * 0.32;
        parts.push(`<rect x="${f(x)}" y="${f(y + h * 0.08)}" width="${f(w)}" height="${f(sh)}" rx="${f(Math.min(w, sh) * 0.35)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
        parts.push(`<rect x="${f(x)}" y="${f(y + h * 0.92 - sh)}" width="${f(w)}" height="${f(sh)}" rx="${f(Math.min(w, sh) * 0.35)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      } else {
        const sw = w * 0.32;
        parts.push(`<rect x="${f(x + w * 0.1)}" y="${f(y)}" width="${f(sw)}" height="${f(h)}" rx="${f(Math.min(sw, h) * 0.35)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
        parts.push(`<rect x="${f(x + w * 0.9 - sw)}" y="${f(y)}" width="${f(sw)}" height="${f(h)}" rx="${f(Math.min(sw, h) * 0.35)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      }
      break;
    }
    case "transporter": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      if (horizontal) {
        parts.push(`<rect x="${f(x + w * 0.18)}" y="${f(cy - h * 0.08)}" width="${f(w * 0.64)}" height="${f(h * 0.16)}" rx="${f(h * 0.08)}" fill="#ffffff" stroke="${stroke}" stroke-width="1.2"/>`);
      } else {
        parts.push(`<rect x="${f(cx - w * 0.06)}" y="${f(y + h * 0.18)}" width="${f(w * 0.12)}" height="${f(h * 0.64)}" rx="${f(w * 0.06)}" fill="#ffffff" stroke="${stroke}" stroke-width="1.2"/>`);
      }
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
      const N = 48;
      const s1: string[] = [];
      const s2: string[] = [];
      const rungs: string[] = [];
      if (vertical) {
        const amp = w * 0.36;
        const periods = Math.max(1.5, Math.min(6, (h / Math.max(1, w)) * 0.9));
        for (let i = 0; i <= N; i++) {
          const t = i / N;
          const yy = y + h * t;
          const ph = 2 * Math.PI * periods * t;
          s1.push(`${f(cx + amp * Math.sin(ph))},${f(yy)}`);
          s2.push(`${f(cx - amp * Math.sin(ph))},${f(yy)}`);
          if (i % 3 === 1) {
            if (shape === "dna") rungs.push(`<line x1="${f(cx + amp * Math.sin(ph))}" y1="${f(yy)}" x2="${f(cx - amp * Math.sin(ph))}" y2="${f(yy)}" stroke="#94a3b8" stroke-width="1.4"/>`);
            else rungs.push(`<line x1="${f(cx + amp * Math.sin(ph))}" y1="${f(yy)}" x2="${f(cx + amp * Math.sin(ph) + w * 0.16)}" y2="${f(yy)}" stroke="#94a3b8" stroke-width="1.4"/>`);
          }
        }
      } else {
        const amp = h * 0.36;
        const periods = Math.max(1.5, Math.min(6, (w / Math.max(1, h)) * 0.9));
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
      }
      parts.push(rungs.join(""));
      parts.push(`<polyline points="${s1.join(" ")}" fill="none" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round"/>`);
      if (shape === "dna") parts.push(`<polyline points="${s2.join(" ")}" fill="none" stroke="#db2777" stroke-width="2.6" stroke-linecap="round"/>`);
      break;
    }
    case "chromosome": {
      const sw = Math.max(4, Math.min(w, h) * 0.17);
      parts.push(`<path d="M${f(x + w * 0.25)},${f(y + h * 0.1)} Q${f(cx - w * 0.04)},${f(cy)} ${f(x + w * 0.22)},${f(y + h * 0.9)}" fill="none" stroke="${stroke}" stroke-width="${f(sw)}" stroke-linecap="round"/>`);
      parts.push(`<path d="M${f(x + w * 0.75)},${f(y + h * 0.1)} Q${f(cx + w * 0.04)},${f(cy)} ${f(x + w * 0.78)},${f(y + h * 0.9)}" fill="none" stroke="${stroke}" stroke-width="${f(sw)}" stroke-linecap="round"/>`);
      parts.push(`<path d="M${f(x + w * 0.25)},${f(y + h * 0.1)} Q${f(cx - w * 0.04)},${f(cy)} ${f(x + w * 0.22)},${f(y + h * 0.9)}" fill="none" stroke="${fill}" stroke-width="${f(sw * 0.45)}" stroke-linecap="round"/>`);
      parts.push(`<path d="M${f(x + w * 0.75)},${f(y + h * 0.1)} Q${f(cx + w * 0.04)},${f(cy)} ${f(x + w * 0.78)},${f(y + h * 0.9)}" fill="none" stroke="${fill}" stroke-width="${f(sw * 0.45)}" stroke-linecap="round"/>`);
      parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(Math.max(3, sw * 0.45))}" fill="${stroke}"/>`);
      break;
    }
    case "plasmid": {
      const rr = Math.min(w, h) * 0.44;
      parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(rr)}" fill="none" stroke="${stroke}" stroke-width="2.4"/>`);
      parts.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(Math.max(2, rr - 5))}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="6 3"/>`);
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
    case "mhc": {
      // MHC peptide-presenting cup + transmembrane stalks
      parts.push(`<rect x="${f(cx - w * 0.14)}" y="${f(y + h * 0.45)}" width="${f(w * 0.28)}" height="${f(h * 0.55)}" rx="3" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<path d="M${f(x + w * 0.12)},${f(y + h * 0.12)} L${f(x + w * 0.12)},${f(y + h * 0.42)} Q${f(cx)},${f(y + h * 0.54)} ${f(x + w * 0.88)},${f(y + h * 0.42)} L${f(x + w * 0.88)},${f(y + h * 0.12)} L${f(x + w * 0.72)},${f(y + h * 0.12)} L${f(x + w * 0.72)},${f(y + h * 0.34)} Q${f(cx)},${f(y + h * 0.4)} ${f(x + w * 0.28)},${f(y + h * 0.34)} L${f(x + w * 0.28)},${f(y + h * 0.12)} Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(y + h * 0.22)}" rx="${f(w * 0.16)}" ry="${f(h * 0.08)}" fill="#dc2626" opacity="0.85"/>`);
      break;
    }
    case "tcr": {
      // Paired α/β chains of T-cell receptor
      const bw = w * 0.24;
      parts.push(`<rect x="${f(cx - bw - 3)}" y="${f(y + h * 0.08)}" width="${f(bw)}" height="${f(h * 0.84)}" rx="${f(bw * 0.4)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<rect x="${f(cx + 3)}" y="${f(y + h * 0.08)}" width="${f(bw)}" height="${f(h * 0.84)}" rx="${f(bw * 0.4)}" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<line x1="${f(cx - 3)}" y1="${f(y + h * 0.65)}" x2="${f(cx + 3)}" y2="${f(y + h * 0.65)}" stroke="${stroke}" stroke-width="2"/>`);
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
    case "neutrophil": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);
      // Multilobed PMN nucleus (3 connected lobes)
      const lr = Math.min(w, h) * 0.14;
      const l1: Pt = [cx - w * 0.18, cy - h * 0.08];
      const l2: Pt = [cx + w * 0.02, cy + h * 0.14];
      const l3: Pt = [cx + w * 0.18, cy - h * 0.08];
      parts.push(`<path d="M${f(l1[0])},${f(l1[1])} Q${f(cx - w * 0.08)},${f(cy + h * 0.1)} ${f(l2[0])},${f(l2[1])} Q${f(cx + w * 0.12)},${f(cy + h * 0.1)} ${f(l3[0])},${f(l3[1])}" fill="none" stroke="${stroke}" stroke-width="2.2"/>`);
      for (const [lx, ly] of [l1, l2, l3]) parts.push(`<circle cx="${f(lx)}" cy="${f(ly)}" r="${f(lr)}" fill="${stroke}" opacity="0.72"/>`);
      break;
    }
    case "macrophage": {
      // Irregular phagocyte silhouette with kidney-bean nucleus
      const d = `M${f(cx)},${f(y + h * 0.05)} C${f(x + w * 0.85)},${f(y)} ${f(x + w * 1.02)},${f(y + h * 0.35)} ${f(x + w * 0.88)},${f(y + h * 0.56)} C${f(x + w)},${f(y + h * 0.85)} ${f(x + w * 0.72)},${f(y + h * 0.98)} ${f(cx)},${f(y + h * 0.9)} C${f(x + w * 0.22)},${f(y + h)} ${f(x)},${f(y + h * 0.76)} ${f(x + w * 0.1)},${f(cy)} C${f(x)},${f(y + h * 0.22)} ${f(x + w * 0.25)},${f(y + h * 0.06)} ${f(cx)},${f(y + h * 0.05)} Z`;
      parts.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);
      parts.push(`<path d="M${f(cx - w * 0.18)},${f(cy - h * 0.16)} C${f(cx - w * 0.02)},${f(cy - h * 0.26)} ${f(cx + w * 0.22)},${f(cy - h * 0.12)} ${f(cx + w * 0.16)},${f(cy + h * 0.14)} C${f(cx + w * 0.1)},${f(cy + h * 0.26)} ${f(cx - w * 0.08)},${f(cy + h * 0.2)} ${f(cx - w * 0.06)},${f(cy + h * 0.04)} C${f(cx - w * 0.16)},${f(cy + h * 0.02)} ${f(cx - w * 0.24)},${f(cy - h * 0.06)} ${f(cx - w * 0.18)},${f(cy - h * 0.16)} Z" fill="${stroke}" opacity="0.55"/>`);
      break;
    }
    case "lymphocyte": {
      parts.push(`<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(w / 2)}" ry="${f(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);
      parts.push(`<ellipse cx="${f(cx - w * 0.04)}" cy="${f(cy)}" rx="${f(w * 0.36)}" ry="${f(h * 0.36)}" fill="${stroke}" opacity="0.65"/>`);
      break;
    }
    case "platelet": {
      const ro = Math.min(w, h) * 0.48;
      const ri = ro * 0.56;
      const pts: string[] = [];
      for (let i = 0; i < 14; i++) {
        const a = (Math.PI / 7) * i;
        const rad = i % 2 === 0 ? ro : ri;
        pts.push(`${f(cx + rad * Math.cos(a))},${f(cy + rad * Math.sin(a))}`);
      }
      parts.push(`<polygon points="${pts.join(" ")}" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>`);
      parts.push(`<circle cx="${f(cx - ro * 0.16)}" cy="${f(cy)}" r="${f(Math.max(1.5, ro * 0.12))}" fill="${stroke}" opacity="0.6"/>`);
      parts.push(`<circle cx="${f(cx + ro * 0.18)}" cy="${f(cy + ro * 0.12)}" r="${f(Math.max(1.5, ro * 0.1))}" fill="${stroke}" opacity="0.6"/>`);
      break;
    }
    case "synapse": {
      // Presynaptic axon terminal bulb with synaptic vesicles inside
      const d = `M${f(cx - w * 0.18)},${f(y)} L${f(cx - w * 0.18)},${f(y + h * 0.34)} C${f(x)},${f(y + h * 0.48)} ${f(x)},${f(y + h * 0.96)} ${f(cx)},${f(y + h * 0.96)} C${f(x + w)},${f(y + h * 0.96)} ${f(x + w)},${f(y + h * 0.48)} ${f(cx + w * 0.18)},${f(y + h * 0.34)} L${f(cx + w * 0.18)},${f(y)}`;
      parts.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>`);
      const vr = Math.max(3, Math.min(w, h) * 0.085);
      for (const [vx, vy] of [
        [cx - w * 0.18, y + h * 0.62],
        [cx + w * 0.18, y + h * 0.62],
        [cx, y + h * 0.76],
      ] as Pt[]) {
        parts.push(`<circle cx="${f(vx)}" cy="${f(vy)}" r="${f(vr)}" fill="#ffffff" stroke="${stroke}" stroke-width="1.4"/>`);
      }
      break;
    }
    case "membrane": {
      if (vertical) {
        // Vertical phospholipid bilayer (e.g. apical / basolateral cell membranes)
        const t1 = x + w * 0.2;
        const t2 = x + w * 0.8;
        parts.push(`<rect x="${f(t1)}" y="${f(y)}" width="${f(t2 - t1)}" height="${f(h)}" fill="${fill}" opacity="0.6"/>`);
        const tails: string[] = [];
        for (let yy = y + 3; yy <= y + h - 2; yy += 6.4) {
          tails.push(`M${f(t1)},${f(yy)} L${f(t1 + (t2 - t1) * 0.42)},${f(yy)} M${f(t2)},${f(yy)} L${f(t2 - (t2 - t1) * 0.42)},${f(yy)}`);
        }
        parts.push(`<path d="${tails.join(" ")}" stroke="${stroke}" stroke-width="0.9" opacity="0.55"/>`);
        parts.push(beadLine(t1, y + 3, t1, y + h - 2, stroke), beadLine(t2, y + 3, t2, y + h - 2, stroke));
      } else {
        const t1 = y + h * 0.2;
        const t2 = y + h * 0.8;
        parts.push(`<rect x="${f(x)}" y="${f(t1)}" width="${f(w)}" height="${f(t2 - t1)}" fill="${fill}" opacity="0.6"/>`);
        const tails: string[] = [];
        for (let xx = x + 3; xx <= x + w - 2; xx += 6.4) {
          tails.push(`M${f(xx)},${f(t1)} L${f(xx)},${f(t1 + (t2 - t1) * 0.42)} M${f(xx)},${f(t2)} L${f(xx)},${f(t2 - (t2 - t1) * 0.42)}`);
        }
        parts.push(`<path d="${tails.join(" ")}" stroke="${stroke}" stroke-width="0.9" opacity="0.55"/>`);
        parts.push(beadLine(x + 3, t1, x + w - 2, t1, stroke), beadLine(x + 3, t2, x + w - 2, t2, stroke));
      }
      break;
    }
    case "heart": {
      const d = `M${f(cx)},${f(y + h * 0.26)} C${f(cx - w * 0.14)},${f(y + h * 0.04)} ${f(x + w * 0.06)},${f(y + h * 0.08)} ${f(x + w * 0.08)},${f(y + h * 0.36)} C${f(x + w * 0.1)},${f(y + h * 0.62)} ${f(cx - w * 0.08)},${f(y + h * 0.82)} ${f(cx)},${f(y + h * 0.95)} C${f(cx + w * 0.14)},${f(y + h * 0.82)} ${f(x + w * 0.9)},${f(y + h * 0.62)} ${f(x + w * 0.92)},${f(y + h * 0.36)} C${f(x + w * 0.94)},${f(y + h * 0.08)} ${f(cx + w * 0.14)},${f(y + h * 0.04)} ${f(cx)},${f(y + h * 0.26)} Z`;
      parts.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>`);
      parts.push(`<line x1="${f(cx)}" y1="${f(y + h * 0.28)}" x2="${f(cx)}" y2="${f(y + h * 0.86)}" stroke="${stroke}" stroke-width="1.2" opacity="0.45"/>`);
      parts.push(`<line x1="${f(x + w * 0.16)}" y1="${f(y + h * 0.48)}" x2="${f(x + w * 0.84)}" y2="${f(y + h * 0.48)}" stroke="${stroke}" stroke-width="1.2" opacity="0.45"/>`);
      break;
    }
    case "kidney": {
      const d = `M${f(cx + w * 0.12)},${f(y + h * 0.06)} C${f(x + w * 0.92)},${f(y + h * 0.04)} ${f(x + w * 0.96)},${f(y + h * 0.96)} ${f(cx + w * 0.12)},${f(y + h * 0.94)} C${f(x + w * 0.18)},${f(y + h * 0.92)} ${f(x + w * 0.1)},${f(y + h * 0.72)} ${f(x + w * 0.28)},${f(y + h * 0.6)} C${f(x + w * 0.38)},${f(cy)} ${f(x + w * 0.38)},${f(cy)} ${f(x + w * 0.28)},${f(y + h * 0.4)} C${f(x + w * 0.1)},${f(y + h * 0.28)} ${f(x + w * 0.18)},${f(y + h * 0.08)} ${f(cx + w * 0.12)},${f(y + h * 0.06)} Z`;
      parts.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>`);
      parts.push(`<path d="M${f(x + w * 0.28)},${f(cy)} Q${f(x + w * 0.12)},${f(cy + h * 0.08)} ${f(x + w * 0.1)},${f(y + h * 0.92)}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`);
      break;
    }
    case "lung": {
      // Trachea + bronchi + left/right lung lobes
      parts.push(`<path d="M${f(cx)},${f(y + h * 0.04)} L${f(cx)},${f(y + h * 0.34)} M${f(cx)},${f(y + h * 0.32)} L${f(cx - w * 0.16)},${f(y + h * 0.44)} M${f(cx)},${f(y + h * 0.32)} L${f(cx + w * 0.16)},${f(y + h * 0.44)}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>`);
      parts.push(`<path d="M${f(cx - w * 0.07)},${f(y + h * 0.22)} C${f(x + w * 0.08)},${f(y + h * 0.22)} ${f(x + w * 0.04)},${f(y + h * 0.88)} ${f(x + w * 0.16)},${f(y + h * 0.92)} C${f(cx - w * 0.06)},${f(y + h * 0.94)} ${f(cx - w * 0.07)},${f(y + h * 0.72)} ${f(cx - w * 0.07)},${f(y + h * 0.22)} Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      parts.push(`<path d="M${f(cx + w * 0.07)},${f(y + h * 0.22)} C${f(x + w * 0.92)},${f(y + h * 0.22)} ${f(x + w * 0.96)},${f(y + h * 0.88)} ${f(x + w * 0.84)},${f(y + h * 0.92)} C${f(cx + w * 0.06)},${f(y + h * 0.94)} ${f(cx + w * 0.07)},${f(y + h * 0.72)} ${f(cx + w * 0.07)},${f(y + h * 0.22)} Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`);
      break;
    }
    case "liver": {
      const d = `M${f(x + w * 0.08)},${f(y + h * 0.78)} C${f(x + w * 0.04)},${f(y + h * 0.22)} ${f(x + w * 0.34)},${f(y + h * 0.1)} ${f(x + w * 0.92)},${f(y + h * 0.22)} C${f(x + w * 0.96)},${f(y + h * 0.36)} ${f(x + w * 0.72)},${f(y + h * 0.56)} ${f(x + w * 0.48)},${f(y + h * 0.62)} C${f(x + w * 0.3)},${f(y + h * 0.74)} ${f(x + w * 0.16)},${f(y + h * 0.9)} ${f(x + w * 0.08)},${f(y + h * 0.78)} Z`;
      parts.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>`);
      parts.push(`<line x1="${f(x + w * 0.44)}" y1="${f(y + h * 0.18)}" x2="${f(x + w * 0.48)}" y2="${f(y + h * 0.62)}" stroke="${stroke}" stroke-width="1.3" opacity="0.5"/>`);
      break;
    }
    case "brain": {
      const d = `M${f(x + w * 0.16)},${f(y + h * 0.62)} C${f(x + w * 0.04)},${f(y + h * 0.46)} ${f(x + w * 0.12)},${f(y + h * 0.12)} ${f(cx)},${f(y + h * 0.1)} C${f(x + w * 0.88)},${f(y + h * 0.12)} ${f(x + w * 0.96)},${f(y + h * 0.44)} ${f(x + w * 0.84)},${f(y + h * 0.64)} C${f(x + w * 0.74)},${f(y + h * 0.74)} ${f(cx + w * 0.12)},${f(y + h * 0.72)} ${f(cx + w * 0.06)},${f(y + h * 0.92)} L${f(cx - w * 0.08)},${f(y + h * 0.92)} C${f(cx - w * 0.08)},${f(y + h * 0.74)} ${f(x + w * 0.24)},${f(y + h * 0.72)} ${f(x + w * 0.16)},${f(y + h * 0.62)} Z`;
      parts.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>`);
      parts.push(`<path d="M${f(x + w * 0.26)},${f(y + h * 0.34)} Q${f(cx)},${f(y + h * 0.24)} ${f(x + w * 0.72)},${f(y + h * 0.36)} M${f(x + w * 0.32)},${f(y + h * 0.52)} Q${f(cx)},${f(y + h * 0.42)} ${f(x + w * 0.68)},${f(y + h * 0.52)}" fill="none" stroke="${stroke}" stroke-width="1.3" opacity="0.55"/>`);
      break;
    }
    case "vessel": {
      if (vertical) {
        parts.push(`<rect x="${f(x + w * 0.14)}" y="${f(y)}" width="${f(w * 0.72)}" height="${f(h)}" fill="${fill}" stroke="none"/>`);
        parts.push(`<line x1="${f(x + w * 0.14)}" y1="${f(y)}" x2="${f(x + w * 0.14)}" y2="${f(y + h)}" stroke="${stroke}" stroke-width="2.4"/>`);
        parts.push(`<line x1="${f(x + w * 0.86)}" y1="${f(y)}" x2="${f(x + w * 0.86)}" y2="${f(y + h)}" stroke="${stroke}" stroke-width="2.4"/>`);
      } else {
        parts.push(`<rect x="${f(x)}" y="${f(y + h * 0.14)}" width="${f(w)}" height="${f(h * 0.72)}" fill="${fill}" stroke="none"/>`);
        parts.push(`<line x1="${f(x)}" y1="${f(y + h * 0.14)}" x2="${f(x + w)}" y2="${f(y + h * 0.14)}" stroke="${stroke}" stroke-width="2.4"/>`);
        parts.push(`<line x1="${f(x)}" y1="${f(y + h * 0.86)}" x2="${f(x + w)}" y2="${f(y + h * 0.86)}" stroke="${stroke}" stroke-width="2.4"/>`);
      }
      break;
    }
    case "alveolus": {
      const rr = Math.min(w, h) * 0.22;
      parts.push(`<line x1="${f(cx)}" y1="${f(y + h * 0.04)}" x2="${f(cx)}" y2="${f(y + h * 0.34)}" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round"/>`);
      for (const [ax, ay] of [
        [cx - rr * 0.9, cy + h * 0.04],
        [cx + rr * 0.9, cy + h * 0.04],
        [cx - rr * 0.55, cy + h * 0.24],
        [cx + rr * 0.55, cy + h * 0.24],
        [cx, cy + h * 0.12],
      ] as Pt[]) {
        parts.push(`<circle cx="${f(ax)}" cy="${f(ay)}" r="${f(rr)}" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`);
      }
      break;
    }
    case "nephron": {
      // Stylized glomerulus + PCT + Loop of Henle + DCT + Collecting duct
      const gr = Math.min(w, h) * 0.14;
      const gx = x + w * 0.18;
      const gy = y + h * 0.22;
      parts.push(`<circle cx="${f(gx)}" cy="${f(gy)}" r="${f(gr)}" fill="#fee2e2" stroke="#dc2626" stroke-width="1.6"/>`);
      const d = `M${f(gx + gr)},${f(gy)} Q${f(x + w * 0.36)},${f(y + h * 0.1)} ${f(x + w * 0.42)},${f(y + h * 0.26)} L${f(x + w * 0.42)},${f(y + h * 0.84)} Q${f(x + w * 0.5)},${f(y + h * 0.96)} ${f(x + w * 0.58)},${f(y + h * 0.84)} L${f(x + w * 0.58)},${f(y + h * 0.24)} Q${f(x + w * 0.72)},${f(y + h * 0.14)} ${f(x + w * 0.84)},${f(y + h * 0.26)} L${f(x + w * 0.84)},${f(y + h * 0.92)}`;
      parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${f(Math.max(4, Math.min(w, h) * 0.08))}" stroke-linecap="round" stroke-linejoin="round"/>`);
      parts.push(`<path d="${d}" fill="none" stroke="${fill}" stroke-width="${f(Math.max(2, Math.min(w, h) * 0.04))}" stroke-linecap="round" stroke-linejoin="round"/>`);
      break;
    }
    default:
      if (ANATOMY_STAMP_SET.has(shape)) return renderAnatomyStamp(shape as AnatomyStampName, r, fill, stroke);
      return basicShapeSvg("rounded", r, fill, stroke);
  }
  return parts.join("");
}

/** Embeds a deterministic graphEngine.ts SVG plot cleanly inside a scene node box without nesting <svg> tags. */
export function embedGraphSvg(spec: GraphSpec, r: Rect, nodeId: string, stroke: string): string {
  const frame = `<rect x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" rx="10" fill="#ffffff" stroke="${stroke}" stroke-width="1.6"/>`;
  try {
    const raw = renderGraphSvg(spec);
    const open = raw.match(/<svg\b[^>]*>/i)?.[0] ?? "";
    const vb = open.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
    const gw = vb ? Number(vb[1]) : 640;
    const gh = vb ? Number(vb[2]) : 420;
    let inner = raw.replace(/^[\s\S]*?<svg\b[^>]*>/i, "").replace(/<\/svg>\s*$/i, "");
    // Scope internal defs IDs per embedded graph so multiple plots never collide
    const prefix = `eg_${nodeId.replace(/[^A-Za-z0-9_]/g, "_")}_`;
    const ids = new Set<string>();
    for (const m of inner.matchAll(/\bid="([^"]+)"/g)) ids.add(m[1]);
    for (const id of ids) {
      const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      inner = inner.replace(new RegExp(`\\bid="${esc}"`, "g"), `id="${prefix}${id}"`).replace(new RegExp(`url\\(#${esc}\\)`, "g"), `url(#${prefix}${id})`);
    }
    const pad = 6;
    const availW = Math.max(20, r.w - pad * 2);
    const availH = Math.max(20, r.h - pad * 2);
    const s = Math.min(availW / Math.max(1, gw), availH / Math.max(1, gh));
    const ox = r.x + (r.w - gw * s) / 2;
    const oy = r.y + (r.h - gh * s) / 2;
    return `${frame}<g data-embedded-graph="${escXml(spec.kind)}" transform="translate(${f(ox)} ${f(oy)}) scale(${f(s)})">${inner}</g>`;
  } catch {
    return frame;
  }
}

export class Markers {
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
