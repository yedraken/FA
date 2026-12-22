// What every graph is built from: axes with round tick values, curves that stop at the edge of the plot instead of
// running along it, and labels and legends that look for a free spot.

import { escXml, measureStr } from "./svgText";

export type P = [number, number];
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const INK = "#0f172a";
export const MUTED = "#475569";
export const GRID = "#e8edf3";
export const AXIS = "#334155";
export const PALETTE = ["#135d8a", "#c0392b", "#1e7e4f", "#b45309", "#6d28d9", "#0f766e"];
const FONT = "Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif";

export function fin(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const r1 = (v: number) => String(Math.round(v * 10) / 10);

// ---------------------------------------------------------------- Numbers

/** Round tick values (1, 2, 2.5 or 5 times a power of ten) inside the range. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min];
  const mag = 10 ** Math.floor(Math.log10((max - min) / count));
  const step = [1, 2, 2.5, 5, 10, 20].map((k) => k * mag).find((s) => (max - min) / s <= count + 1.01)!;
  const out: number[] = [];
  for (let k = Math.ceil(min / step - 1e-6); k * step <= max + step * 1e-6; k++) out.push(Number((k * step).toPrecision(12)) || 0);
  return out;
}

/** Whole weeks, quarters and years read better than tenths on a time axis. */
export function timeTicks(max: number, label: string): number[] {
  if (!/month|week|hour/i.test(label)) return niceTicks(0, max);
  const step = [1, 2, 3, 6, 12, 24, 48, 60, 120].find((s) => max / s <= 8);
  if (!step) return niceTicks(0, max);
  return Array.from({ length: Math.floor(max / step + 1e-6) + 1 }, (_v, i) => i * step);
}

/** Powers of ten; for a narrow range, 2s and 5s as well. */
export function logTicks(min: number, max: number): number[] {
  const decades: number[] = [];
  for (let k = Math.ceil(Math.log10(min) - 1e-9); k <= Math.log10(max) + 1e-9; k++) decades.push(10 ** k);
  const every = Math.ceil(decades.length / 7);
  if (decades.length >= 3) return decades.filter((_d, i) => i % every === 0);
  const fine: number[] = [];
  for (let k = Math.floor(Math.log10(min)); k <= Math.log10(max); k++) for (const m of [1, 2, 5]) if (m * 10 ** k >= min * 0.999 && m * 10 ** k <= max * 1.001) fine.push(m * 10 ** k);
  return fine;
}

export function fmtTick(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const a = Math.abs(n);
  if (a >= 100000 || a < 0.001) {
    const k = Math.floor(Math.log10(a) + 1e-9);
    const m = Number((n / 10 ** k).toPrecision(2));
    const sup = String(k).replace(/./g, (c) => (c === "-" ? "⁻" : "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)]));
    return `${m === 1 ? "" : `${m}×`}10${sup}`;
  }
  return String(Number(n.toPrecision(a < 0.1 ? 2 : 4))).replace("-", "−");
}

// ---------------------------------------------------------------- Curves

/** A smooth curve through the knots that never overshoots them (monotone cubic). */
export function through(knots: readonly P[]): (x: number) => number {
  const n = knots.length;
  const slope = knots.slice(1).map((k, i) => (k[1] - knots[i][1]) / (k[0] - knots[i][0]));
  const m = knots.map((_k, i) => {
    if (i === 0) return slope[0] ?? 0;
    if (i === n - 1) return slope[n - 2];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (x) => {
    if (n === 1 || x <= knots[0][0]) return knots[0][1];
    if (x >= knots[n - 1][0]) return knots[n - 1][1];
    let i = 0;
    while (x > knots[i + 1][0]) i++;
    const h = knots[i + 1][0] - knots[i][0];
    const t = (x - knots[i][0]) / h;
    return (1 + 2 * t) * (1 - t) ** 2 * knots[i][1] + t * (1 - t) ** 2 * h * m[i] + t * t * (3 - 2 * t) * knots[i + 1][1] + t * t * (t - 1) * h * m[i + 1];
  };
}

export function sample(fn: (x: number) => number, from: number, to: number, steps = 120): P[] {
  return Array.from({ length: steps + 1 }, (_v, i): P => {
    const x = from + ((to - from) * i) / steps;
    return [x, fn(x)];
  });
}

/** Rounds off the corners of a hand-typed list of points. Anything that doubles back is left as it is. */
export function smooth(pts: P[]): P[] {
  if (pts.length < 4 || pts.length > 40) return pts;
  const up = pts.every((p, i) => !i || p[0] > pts[i - 1][0]);
  const down = pts.every((p, i) => !i || p[0] < pts[i - 1][0]);
  if (!up && !down) return pts;
  const knots = down ? [...pts].reverse() : pts;
  const fn = through(knots);
  return knots.flatMap((k, i): P[] => (i ? sample(fn, knots[i - 1][0], k[0], 12).slice(1) : [k]));
}

export const pathOf = (pts: readonly P[]) => pts.map(([x, y], i) => `${i ? "L" : "M"}${r1(fin(x, 0))},${r1(fin(y, 0))}`).join(" ");

/** The parts of a line that lie inside the box. */
export function clip(pts: readonly P[], b: Box, by = 0.6): P[][] {
  const runs: P[][] = [];
  let run: P[] = [];
  for (let i = 1; i < pts.length; i++) {
    const [a, c] = [pts[i - 1], pts[i]];
    const d: P = [c[0] - a[0], c[1] - a[1]];
    let [t0, t1] = [0, 1];
    for (const [p, q] of [
      [-d[0], a[0] - (b.x - by)],
      [d[0], b.x + b.w + by - a[0]],
      [-d[1], a[1] - (b.y - by)],
      [d[1], b.y + b.h + by - a[1]],
    ]) {
      if (p === 0) {
        if (q < 0) t1 = -1;
      } else if (p < 0) t0 = Math.max(t0, q / p);
      else t1 = Math.min(t1, q / p);
    }
    if (t0 > t1) {
      if (run.length) runs.push(run);
      run = [];
      continue;
    }
    if (!run.length || t0 > 0) {
      if (run.length) runs.push(run);
      run = [[a[0] + d[0] * t0, a[1] + d[1] * t0]];
    }
    run.push([a[0] + d[0] * t1, a[1] + d[1] * t1]);
  }
  if (run.length) runs.push(run);
  return runs;
}
/** Whether a line passes through the box. */
function crosses(line: readonly P[], b: Box, by: number): boolean {
  const [x0, x1, y0, y1] = [b.x - by, b.x + b.w + by, b.y - by, b.y + b.h + by];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [cx, cy] = line[i];
    if ((ax < x0 && cx < x0) || (ax > x1 && cx > x1) || (ay < y0 && cy < y0) || (ay > y1 && cy > y1)) continue;
    // An end inside, or all four corners not on the same side of the line
    if ((ax >= x0 && ax <= x1 && ay >= y0 && ay <= y1) || (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1)) return true;
    const side = (x: number, y: number) => (cx - ax) * (y - ay) - (cy - ay) * (x - ax);
    const [p, q, r, s] = [side(x0, y0), side(x1, y0), side(x0, y1), side(x1, y1)];
    if (Math.min(p, q, r, s) <= 0 && Math.max(p, q, r, s) >= 0) return true;
  }
  return false;
}
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---------------------------------------------------------------- Drawing

export interface TextStyle {
  size?: number;
  weight?: number;
  fill?: string;
  anchor?: "start" | "middle" | "end";
  /** White edge, for text over a grid or a curve */
  halo?: boolean;
  rotate?: number;
}
export function text(x: number, y: number, s: string, o: TextStyle = {}): string {
  const halo = o.halo ? ' stroke="#ffffff" stroke-width="4" stroke-linejoin="round" paint-order="stroke"' : "";
  const turn = o.rotate ? ` transform="rotate(${o.rotate} ${r1(x)} ${r1(y)})"` : "";
  return `<text x="${r1(x)}" y="${r1(y)}" text-anchor="${o.anchor ?? "start"}" font-size="${o.size ?? 12}" font-weight="${o.weight ?? 500}" fill="${escXml(o.fill ?? INK)}"${halo}${turn}>${escXml(s)}</text>`;
}
export const rule = (x1: number, y1: number, x2: number, y2: number, color = GRID, width = 1, dash = "") =>
  `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" stroke="${escXml(color)}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
export const dot = (x: number, y: number, color = INK, r = 4.5) => `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r}" fill="${escXml(color)}" stroke="#ffffff" stroke-width="1.5"/>`;

/** Text on a filled or outlined tab, as wide as it needs to be. (x, y) is the middle. */
export function pill(x: number, y: number, s: string, o: { fill?: string; stroke?: string; color?: string; size?: number } = {}): { svg: string; box: Box } {
  const size = o.size ?? 12;
  const w = Math.max(size + 11, measureStr(s, size, true) + 16);
  const h = size + 9;
  const box = { x: x - w / 2, y: y - h / 2, w, h };
  return {
    box,
    svg: `<rect x="${r1(box.x)}" y="${r1(box.y)}" width="${r1(w)}" height="${h}" rx="${Math.min(6, h / 2)}" fill="${o.fill ?? INK}"${o.stroke ? ` stroke="${o.stroke}"` : ""}/>` + text(x, y + size * 0.36, s, { size, weight: 700, fill: o.color ?? "#ffffff", anchor: "middle" }),
  };
}

export function page(w: number, h: number, body: string, title?: string): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${FONT}">`,
    `<rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff"/>`,
    title ? fitTitle(title, w) : "",
    body,
    `</svg>`,
  ].join("");
}
function fitTitle(title: string, w: number): string {
  const size = clamp((17 * (w - 48)) / measureStr(title, 17, true), 11, 17);
  return text(24, 31, title, { size: Math.floor(size * 2) / 2, weight: 800 });
}

export interface CurveStyle {
  color: string;
  width?: number;
  dashed?: boolean;
  /** Colour inside a closed loop */
  fill?: boolean;
  /** Faint guides don't count when looking for a free spot for a label */
  quiet?: boolean;
}

/** One set of axes. Coordinates are in the units of the axes unless a name says px. */
export class Panel {
  readonly out: string[] = [];
  private lines: P[][] = [];
  private boxes: Box[] = [];
  /** The last label had to cover something */
  private crowded = false;

  constructor(
    readonly at: Box,
    readonly xr: readonly [number, number],
    readonly yr: readonly [number, number],
    private logX = false,
  ) {}

  /** The usual single graph: room for a title above and labels left and below. */
  static full(o: { title?: string; w?: number; h?: number; right?: number; x: readonly [number, number]; y: readonly [number, number]; logX?: boolean }): Panel {
    const [w, h] = [o.w ?? 640, o.h ?? 420];
    const top = o.title ? 54 : 24;
    return new Panel({ x: 74, y: top, w: w - 74 - (o.right ?? 28), h: h - top - 64 }, o.x, o.y, o.logX);
  }

  px(v: number): number {
    const [a, b] = this.logX ? this.xr.map(Math.log) : this.xr;
    return this.at.x + (((this.logX ? Math.log(Math.max(v, this.xr[0] * 1e-6)) : v) - a) / (b - a)) * this.at.w;
  }
  py(v: number): number {
    return this.at.y + this.at.h - ((v - this.yr[0]) / (this.yr[1] - this.yr[0])) * this.at.h;
  }
  get right() {
    return this.at.x + this.at.w;
  }
  get bottom() {
    return this.at.y + this.at.h;
  }

  axes(o: { xLabel?: string; yLabel?: string; x?: number[]; y?: number[]; xFmt?: (n: number) => string; yFmt?: (n: number) => string; frame?: boolean; size?: number }): this {
    const { at, out, right, bottom } = this;
    const size = o.size ?? 12;
    for (const v of o.y ?? []) out.push(rule(at.x, this.py(v), right, this.py(v)), text(at.x - 9, this.py(v) + 4, (o.yFmt ?? fmtTick)(v), { size, fill: MUTED, anchor: "end" }));
    for (const v of o.x ?? []) out.push(rule(this.px(v), at.y, this.px(v), bottom), text(this.px(v), bottom + 19, (o.xFmt ?? fmtTick)(v), { size, fill: MUTED, anchor: "middle" }));
    if (o.frame) out.push(`<rect x="${r1(at.x)}" y="${r1(at.y)}" width="${r1(at.w)}" height="${r1(at.h)}" fill="none" stroke="#94a3b8" stroke-width="1.2"/>`);
    else out.push(rule(at.x, at.y, at.x, bottom, AXIS, 1.6), rule(at.x, bottom, right, bottom, AXIS, 1.6));
    const label = { size: size + 1.5, weight: 600, anchor: "middle" as const };
    if (o.xLabel) out.push(text(at.x + at.w / 2, bottom + (o.x?.length ? 48 : 28), o.xLabel, label));
    if (o.yLabel) out.push(text(24, at.y + at.h / 2, o.yLabel, { ...label, size: Math.min(label.size, (label.size * at.h) / measureStr(o.yLabel, label.size)), rotate: -90 }));
    return this;
  }

  curve(data: readonly P[], s: CurveStyle): P[] {
    return this.curvePx(data.map(([x, y]): P => [this.px(x), this.py(y)]), s);
  }
  curvePx(pts: P[], s: CurveStyle): P[] {
    const runs = clip(pts, this.at);
    if (!s.quiet) this.lines.push(...runs);
    if (s.fill) this.out.push(`<path d="${pathOf(pts)} Z" fill="${escXml(s.color)}" fill-opacity="0.08"/>`);
    for (const run of runs) this.out.push(`<path d="${pathOf(run)}" fill="none" stroke="${escXml(s.color)}" stroke-width="${s.width ?? 2.6}" stroke-linejoin="round" stroke-linecap="${s.dashed ? "butt" : "round"}"${s.dashed ? ' stroke-dasharray="7 4.5"' : ""}/>`);
    return runs.reduce((a, b) => (b.length > a.length ? b : a), []);
  }

  /** Space that labels have to leave free. */
  keep(...boxes: Box[]): this {
    this.boxes.push(...boxes);
    return this;
  }
  private clash(b: Box): number {
    const { at } = this;
    const outside = b.x < at.x + 2 || b.x + b.w > this.right + 6 || b.y < at.y - 4 || b.y + b.h > this.bottom - 2;
    return this.lines.filter((l) => crosses(l, b, 1)).length * 10 + this.boxes.filter((o) => overlaps(b, o)).length * 25 + (outside ? 30 : 0);
  }

  /** A label beside a point: whichever side is free, trying the points in order. */
  label(s: string, near: readonly P[], o: { color?: string; size?: number; gap?: number; prefer?: "side" | "above" } = {}): this {
    if (!s) return this;
    const size = o.size ?? 13;
    const w = measureStr(s, size, true);
    const h = size * 1.15;
    const g = o.gap ?? 8;
    const above: P[] = [[-w / 2, -g - h], [-w - g * 0.7, -g * 0.7 - h], [g * 0.7, -g * 0.7 - h], [-w / 2, g]];
    const beside: P[] = [[g, -h / 2], [-w - g, -h / 2]];
    const rest: P[] = [[g * 0.7, g * 0.7], [-w - g * 0.7, g * 0.7]];
    const sides = o.prefer === "above" ? [...above, ...rest, ...beside] : [[g * 0.7, -g * 0.7 - h] as P, ...beside, ...above, ...rest];
    let best: { box: Box; score: number } | null = null;
    near.forEach(([x, y], i) =>
      sides.forEach(([dx, dy], k) => {
        const box = { x: x + dx, y: y + dy, w, h };
        const score = this.clash(box) + i * 0.6 + k * 0.4;
        if (!best || score < best.score) best = { box, score };
      }),
    );
    const { box } = best!;
    this.crowded = this.clash(box) >= 10;
    this.boxes.push(box);
    this.out.push(text(box.x + w / 2, box.y + h * 0.82, s, { size, weight: 700, fill: o.color ?? INK, anchor: "middle", halo: true }));
    return this;
  }
  /** Names each curve next to the curve itself, near its end. If one can't fit without covering something, they all go in a key. */
  names(items: { label: string; line: readonly P[]; color: string; dashed?: boolean }[]): this {
    const [out, boxes] = [this.out.length, this.boxes.length];
    const shown = items.filter((i) => i.label && i.line.length);
    for (const { label, line, color } of shown) {
      this.label(label, [0.9, 0.78, 0.66, 0.54, 0.42, 0.34, 0.26, 0.18].map((t) => line[Math.round((line.length - 1) * t)]), { color, prefer: "above", gap: 6 });
      if (this.crowded) {
        this.out.length = out;
        this.boxes.length = boxes;
        return this.legend(shown);
      }
    }
    return this;
  }

  /** The key, in the emptiest corner. */
  legend(items: { label: string; color: string; dashed?: boolean }[]): this {
    if (!items.length) return this;
    const w = Math.max(...items.map((i) => measureStr(i.label, 12, true))) + 54;
    const h = items.length * 20 + 10;
    const { at } = this;
    const xs = [this.right - w - 8, at.x + 10, at.x + (at.w - w) / 2];
    const ys = [at.y + 8, this.bottom - h - 10, at.y + (at.h - h) / 2];
    let best: { box: Box; score: number } | null = null;
    ys.forEach((y, j) =>
      xs.forEach((x, i) => {
        const box = { x, y, w, h };
        const score = this.clash(box) + i + j * 1.5;
        if (!best || score < best.score) best = { box, score };
      }),
    );
    const { box } = best!;
    this.boxes.push(box);
    this.out.push(`<rect x="${r1(box.x)}" y="${r1(box.y)}" width="${r1(w)}" height="${h}" rx="7" fill="#ffffff" fill-opacity="0.94" stroke="#d5dde6"/>`);
    items.forEach((it, i) => {
      const y = box.y + 15 + i * 20;
      this.out.push(rule(box.x + 11, y, box.x + 35, y, it.color, 2.6, it.dashed ? "6 3.5" : ""), text(box.x + 43, y + 4.2, it.label, { size: 12, weight: 600 }));
    });
    return this;
  }
}

/** A key on one line, for graphs with several panels. (x, y) is its left end, on the text's middle. */
export function keyRow(x: number, y: number, items: { label: string; color: string; dashed?: boolean }[]): string {
  let at = x;
  return items
    .map((it) => {
      const svg = rule(at, y, at + 24, y, it.color, 2.6, it.dashed ? "6 3.5" : "") + text(at + 31, y + 4.2, it.label, { size: 12, weight: 600 });
      at += 31 + measureStr(it.label, 12, true) + 20;
      return svg;
    })
    .join("");
}
