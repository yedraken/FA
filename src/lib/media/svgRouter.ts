// Right-angled arrow routing for planned diagrams.
//
// Every arrow is a cheapest path over a sparse grid of lines drawn just outside each box. Boxes can't be crossed;
// bends, crossings and running alongside another arrow cost extra, so arrows go round things, keep apart, and cross
// as little as the layout allows. Arrows that share an end may share a trunk (a fan-out drawn as a tree).
// Pure geometry: nothing here knows about medicine or markup.

import type { Pt } from "./svgScene";
import type { Rect } from "./svgShapes";

/** A place an arrow may start or end. `dir` points away from the box for a start, and into it for an end. */
export interface Port {
  p: Pt;
  dir: Pt;
  /** Extra cost for using this port (0 = as good as any) */
  cost?: number;
}

export interface RouteRequest {
  starts: Port[];
  ends: Port[];
  /** Points the arrow has to pass through, vertically */
  via?: Pt[];
  /** Arrows with a key in common may run on top of each other */
  keys: string[];
  /** Boxes this arrow may touch: its own two ends */
  ignore?: Rect[];
}

interface Segment {
  /** 0 = horizontal, 1 = vertical */
  axis: 0 | 1;
  /** The coordinate that stays the same */
  at: number;
  lo: number;
  hi: number;
  keys: string[];
  /** Set while routing: this arrow may run on top of it */
  shared?: boolean;
}

const STUB = 13;
const CLEARANCE = 8;
const BEND = 34;
const CROSSING = 64;
const LANE = 11;

const DIRS: Pt[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const dirIndex = (d: Pt) => DIRS.findIndex((x) => x[0] === d[0] && x[1] === d[1]);
const inflate = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

function segmentInRect(a: Pt, b: Pt, r: Rect): boolean {
  return Math.max(a[0], b[0]) > r.x && Math.min(a[0], b[0]) < r.x + r.w && Math.max(a[1], b[1]) > r.y && Math.min(a[1], b[1]) < r.y + r.h;
}

/** Drops repeated points and points in the middle of a straight run. */
export function simplify(points: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 0.05 && Math.abs(last[1] - p[1]) < 0.05) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((Math.abs(prev[0] - last[0]) < 0.05 && Math.abs(last[0] - p[0]) < 0.05) || (Math.abs(prev[1] - last[1]) < 0.05 && Math.abs(last[1] - p[1]) < 0.05))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/** Smallest-first queue. `pop` leaves the cost of what it returns in `cost`. */
class Queue {
  private costs: number[] = [];
  private states: number[] = [];
  cost = 0;
  get size() {
    return this.costs.length;
  }
  push(cost: number, state: number) {
    const { costs, states } = this;
    let i = costs.length;
    costs.push(cost);
    states.push(state);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (costs[up] <= cost) break;
      costs[i] = costs[up];
      states[i] = states[up];
      i = up;
    }
    costs[i] = cost;
    states[i] = state;
  }
  pop(): number {
    const { costs, states } = this;
    const top = states[0];
    this.cost = costs[0];
    const cost = costs.pop()!;
    const state = states.pop()!;
    const n = costs.length;
    if (n) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= n) break;
        if (k + 1 < n && costs[k + 1] < costs[k]) k++;
        if (costs[k] >= cost) break;
        costs[i] = costs[k];
        states[i] = states[k];
        i = k;
      }
      costs[i] = cost;
      states[i] = state;
    }
    return top;
  }
}

export class Router {
  private segments: Segment[] = [];
  private soft: { rect: Rect; cost: number }[] = [];

  // Working memory of a search, kept between arrows
  private wallH = new Uint8Array(0);
  private wallV = new Uint8Array(0);
  private priceH = new Float64Array(0);
  private priceV = new Float64Array(0);
  private cost = new Float64Array(0);
  private from = new Int32Array(0);

  constructor(private walls: Rect[]) {}

  private clear(cells: number) {
    if (this.wallH.length < cells) {
      const size = Math.ceil(cells * 1.5);
      this.wallH = new Uint8Array(size);
      this.wallV = new Uint8Array(size);
      this.priceH = new Float64Array(size);
      this.priceV = new Float64Array(size);
      this.cost = new Float64Array(size * 4);
      this.from = new Int32Array(size * 4);
    }
    this.wallH.fill(0, 0, cells);
    this.wallV.fill(0, 0, cells);
    this.priceH.fill(NaN, 0, cells);
    this.priceV.fill(NaN, 0, cells);
    this.cost.fill(Infinity, 0, cells * 4);
    this.from.fill(-1, 0, cells * 4);
  }

  /** A box no later arrow may cross. */
  addWall(rect: Rect) {
    this.walls.push(rect);
  }

  /** An area arrows should avoid if they can (space kept for a label or a heading). */
  addSoft(rect: Rect, cost = 90) {
    this.soft.push({ rect, cost });
  }

  /** Remembers a drawn arrow so later ones keep clear of it. */
  commit(points: Pt[], keys: string[]) {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const axis = Math.abs(a[1] - b[1]) < 0.05 ? 0 : 1;
      this.segments.push({ axis, at: a[1 - axis], lo: Math.min(a[axis], b[axis]), hi: Math.max(a[axis], b[axis]), keys });
    }
  }

  /** Cost of drawing a–b given the arrows already there. */
  private traffic(a: Pt, b: Pt): number {
    const axis = Math.abs(a[1] - b[1]) < 0.05 ? 0 : 1;
    const at = a[1 - axis];
    const lo = Math.min(a[axis], b[axis]);
    const hi = Math.max(a[axis], b[axis]);
    let cost = 0;
    for (const s of this.segments) {
      const { shared } = s;
      if (s.axis === axis) {
        const gap = Math.abs(s.at - at);
        if (gap >= LANE - 1) continue;
        const overlap = Math.min(hi, s.hi) - Math.max(lo, s.lo);
        if (overlap <= 0.5) continue;
        cost += shared ? (gap < 0.5 ? -overlap * 0.25 : 30) : 120 + overlap * 4;
      }
      // Steps start and end on other arrows' lines, so exactly one of two neighbouring steps has to count the crossing
      else if (s.at > lo + 0.05 && s.at <= hi + 0.05 && at > s.lo + 0.05 && at < s.hi - 0.05) cost += shared ? 6 : CROSSING + (at - s.lo < 20 || s.hi - at < 20 ? 40 : 0);
      // Touching the end of another arrow looks like a junction
      else if (!shared && s.at >= lo - 0.05 && s.at <= hi + 0.05 && (Math.abs(at - s.lo) < 0.5 || Math.abs(at - s.hi) < 0.5)) cost += CROSSING;
    }
    for (const { rect, cost: c } of this.soft) if (segmentInRect(a, b, rect)) cost += c;
    return cost;
  }

  private blocked(a: Pt, b: Pt, walls: Rect[]): boolean {
    return walls.some((w) => segmentInRect(a, b, w));
  }

  route(req: RouteRequest): Pt[] | null {
    const own = req.ignore ?? [];
    const isOwn = (w: Rect) => own.some((o) => Math.abs(o.x - w.x) < 0.05 && Math.abs(o.y - w.y) < 0.05 && Math.abs(o.w - w.w) < 0.05 && Math.abs(o.h - w.h) < 0.05);
    const others = this.walls.filter((w) => !isOwn(w));
    const hard = others.map((w) => inflate(w, CLEARANCE));
    // An arrow may leave and enter its own boxes, but not run through them
    const all = [...hard, ...own.map((w) => inflate(w, CLEARANCE - 2))];
    const tight = [...others.map((w) => inflate(w, 3)), ...own.map((w) => inflate(w, -1))];

    if (req.via?.length) {
      // Through each point vertically: route to it from above, then on from it downwards (or the reverse)
      const [first, ...rest] = req.via;
      const down = first[1] >= Math.min(...req.starts.map((s) => s.p[1]));
      const through: Pt = down ? [0, 1] : [0, -1];
      const a = this.route({ ...req, via: undefined, ends: [{ p: first, dir: through }] });
      const b = this.route({ ...req, via: rest, starts: [{ p: first, dir: through }] });
      if (a && b) return simplify([...a, ...b]);
      return this.route({ ...req, via: undefined });
    }

    for (const s of this.segments) s.shared = s.keys.some((k) => req.keys.includes(k));
    const trunks = this.segments.filter((g) => g.shared);
    // Running along a shared trunk earns a discount
    const rate = trunks.length ? 0.74 : 1;
    let best: { cost: number; pts: Pt[] } | null = null;
    // The least that any line with a bend in it could cost
    let bent = Infinity;
    for (const s of req.starts) {
      for (const e of req.ends) {
        const dx = e.p[0] - s.p[0];
        const dy = e.p[1] - s.p[1];
        bent = Math.min(bent, rate * (Math.abs(dx) + Math.abs(dy)) + BEND + (s.cost ?? 0) + (e.cost ?? 0));
        const straight = (Math.abs(dx) < 0.6 && s.dir[0] === 0 && dy * s.dir[1] > 0) || (Math.abs(dy) < 0.6 && s.dir[1] === 0 && dx * s.dir[0] > 0);
        if (!straight || s.dir[0] !== e.dir[0] || s.dir[1] !== e.dir[1] || this.blocked(s.p, e.p, tight)) continue;
        const cost = Math.hypot(dx, dy) + (s.cost ?? 0) + (e.cost ?? 0) + this.traffic(s.p, e.p);
        if (!best || cost < best.cost) best = { cost, pts: [s.p, s.dir[0] ? [e.p[0], s.p[1]] : [s.p[0], e.p[1]]] };
      }
    }

    if (best && best.cost <= bent) return best.pts;

    const stub = (port: Port, sign: 1 | -1): Pt | null => {
      for (const len of [STUB, 8, 4]) {
        const q: Pt = [port.p[0] + port.dir[0] * len * sign, port.p[1] + port.dir[1] * len * sign];
        if (this.blocked(port.p, q, tight.slice(0, others.length))) continue;
        // Join a trunk that already runs past here instead of drawing a second one a few pixels away
        const k = port.dir[0] ? 0 : 1;
        const away = (v: number) => (v - port.p[k]) * port.dir[k] * sign;
        const trunk = trunks.find((g) => g.axis !== k && Math.abs(g.at - q[k]) < 7 && away(g.at) >= 6);
        if (trunk) q[k] = trunk.at;
        return q;
      }
      return null;
    };
    const starts = req.starts.map((s) => ({ port: s, q: stub(s, 1) })).filter((s): s is { port: Port; q: Pt } => !!s.q);
    const ends = req.ends.map((e) => ({ port: e, q: stub(e, -1) })).filter((e): e is { port: Port; q: Pt } => !!e.q);
    if (!starts.length || !ends.length) return best?.pts ?? null;

    const xs = new Set<number>();
    const ys = new Set<number>();
    const round = (v: number) => Math.round(v * 10) / 10;
    for (const w of [...others, ...own]) {
      xs.add(round(w.x - STUB)).add(round(w.x + w.w + STUB));
      ys.add(round(w.y - STUB)).add(round(w.y + w.h + STUB));
    }
    for (const { q } of [...starts, ...ends]) {
      xs.add(round(q[0]));
      ys.add(round(q[1]));
    }
    // Middle of the space between facing ends, and the lanes beside arrows already drawn
    const likely = (list: { port: Port; q: Pt }[]) => [...list].sort((a, b) => (a.port.cost ?? 0) - (b.port.cost ?? 0)).slice(0, 4);
    for (const s of likely(starts))
      for (const e of likely(ends)) {
        xs.add(round((s.q[0] + e.q[0]) / 2));
        ys.add(round((s.q[1] + e.q[1]) / 2));
      }
    for (const s of this.segments) for (const v of [s.at - LANE, s.at, s.at + LANE]) (s.axis === 0 ? ys : xs).add(round(v));
    const X = [...xs].sort((a, b) => a - b);
    const Y = [...ys].sort((a, b) => a - b);
    const nx = X.length;
    const ny = Y.length;
    const xi = new Map(X.map((v, i) => [v, i]));
    const yi = new Map(Y.map((v, i) => [v, i]));

    // Which grid edges run through a box
    this.clear(nx * ny);
    const { wallH, wallV, priceH, priceV, cost, from } = this;
    const firstAbove = (list: number[], v: number) => {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (list[m] > v) hi = m;
        else lo = m + 1;
      }
      return lo;
    };
    for (const w of all) {
      const i0 = firstAbove(X, w.x);
      const j0 = firstAbove(Y, w.y);
      let i1 = i0;
      let j1 = j0;
      while (i1 < nx && X[i1] < w.x + w.w) i1++;
      while (j1 < ny && Y[j1] < w.y + w.h) j1++;
      for (let j = j0; j < j1; j++) for (let i = Math.max(0, i0 - 1); i < i1; i++) wallH[j * nx + i] = 1;
      for (let i = i0; i < i1; i++) for (let j = Math.max(0, j0 - 1); j < j1; j++) wallV[j * nx + i] = 1;
    }
    // What each grid edge costs, worked out once when first needed
    const price = (i: number, j: number, across: boolean): number => {
      const k = j * nx + i;
      const table = across ? priceH : priceV;
      if (Number.isNaN(table[k])) {
        const a: Pt = [X[i], Y[j]];
        const b: Pt = across ? [X[i + 1], Y[j]] : [X[i], Y[j + 1]];
        table[k] = Math.max(0, b[0] - a[0] + b[1] - a[1] + this.traffic(a, b));
      }
      return table[k];
    };
    // Never more than the real remaining cost, so the first arrival is still the cheapest
    const ex = ends.map((e) => e.q[0]);
    const ey = ends.map((e) => e.q[1]);
    const box = [Math.min(...ex), Math.max(...ex), Math.min(...ey), Math.max(...ey)];
    const left = (i: number, j: number) => rate * (Math.max(0, box[0] - X[i], X[i] - box[1]) + Math.max(0, box[2] - Y[j], Y[j] - box[3]));

    const startOf = new Map<number, Port>();
    const queue = new Queue();
    const id = (i: number, j: number, d: number) => (j * nx + i) * 4 + d;
    for (const { port, q } of starts) {
      const [i, j] = [xi.get(round(q[0]))!, yi.get(round(q[1]))!];
      const s = id(i, j, dirIndex(port.dir));
      const c = STUB + (port.cost ?? 0) + this.traffic(port.p, q);
      if (c < cost[s]) {
        cost[s] = c;
        startOf.set(s, port);
        queue.push(c + left(i, j), s);
      }
    }
    const goals = new Map<number, { port: Port; extra: number }[]>();
    for (const { port, q } of ends) {
      const cell = yi.get(round(q[1]))! * nx + xi.get(round(q[0]))!;
      goals.set(cell, [...(goals.get(cell) ?? []), { port, extra: STUB + (port.cost ?? 0) + this.traffic(q, port.p) }]);
    }
    let done: { cost: number; state: number; port: Port } | null = null;
    while (queue.size) {
      const state = queue.pop();
      const total = queue.cost;
      if ((done && total >= done.cost) || (best && total >= best.cost)) break;
      const d = state % 4;
      const cell = (state - d) / 4;
      const i = cell % nx;
      const j = (cell - i) / nx;
      const c = cost[state];
      if (total > c + left(i, j) + 1e-6) continue;
      const here = goals.get(cell);
      if (here)
        for (const g of here) {
          const gd = dirIndex(g.port.dir);
          if ((gd + 2) % 4 === d) continue;
          const whole = c + g.extra + (gd === d ? 0 : BEND);
          if (!done || whole < done.cost) done = { cost: whole, state, port: g.port };
        }
      for (let k = 0; k < 4; k++) {
        if ((k + 2) % 4 === d) continue;
        const across = k % 2 === 0;
        const i2 = across ? i + 1 - k : i;
        const j2 = across ? j : j + 2 - k;
        if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) continue;
        // The grid edge is stored under its left or upper end
        const edge = (j2 < j ? j2 : j) * nx + (i2 < i ? i2 : i);
        if ((across ? wallH : wallV)[edge]) continue;
        const next = id(i2, j2, k);
        const turn = c + (k === d ? 0 : BEND);
        // Already reached for less than any price could add to
        if (cost[next] <= turn) continue;
        const nc = turn + price(i2 < i ? i2 : i, j2 < j ? j2 : j, across);
        if (nc < cost[next] - 1e-6) {
          cost[next] = nc;
          from[next] = state;
          queue.push(nc + left(i2, j2), next);
        }
      }
    }
    if (!done || (best && best.cost <= done.cost)) return best?.pts ?? null;
    const pts: Pt[] = [done.port.p];
    let s = done.state;
    let first = s;
    while (s >= 0) {
      const cell = (s - (s % 4)) / 4;
      pts.push([X[cell % nx], Y[Math.floor(cell / nx)]]);
      first = s;
      s = from[s];
    }
    pts.push(startOf.get(first)!.p);
    return square(simplify(pts.reverse()));
  }
}

/** Grid lines are rounded to 0.1 px: keep each corner exactly in line with the ends it joins. */
function square(points: Pt[]): Pt[] {
  const pts = points.map((p) => [...p] as Pt);
  const align = (fixed: Pt, p: Pt) => {
    for (const k of [0, 1]) if (Math.abs(fixed[k] - p[k]) < 0.11) p[k] = fixed[k];
  };
  if (pts.length > 2) {
    align(pts[0], pts[1]);
    align(pts[pts.length - 1], pts[pts.length - 2]);
  }
  return pts;
}
