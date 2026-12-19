import type { Settings } from "./diagramQuality";
import type { Point } from "./living";
type Label = { at: Point; name: string; id: number };
type Bounds = { x: number; y: number; w: number; h: number };
export function arrange(
  bounds: Bounds,
  labels: Label[],
  canvas: Settings["canvas"],
  escape: (s: string) => string,
) {
  let { x, y, w, h } = bounds;
  const mobile = canvas === "Mobile",
    portrait = canvas === "Portrait";
  const sides: Label[][] = [[], [], [], []];
  for (const label of labels) {
    const X = (label.at[0] - x) / w,
      Y = (label.at[1] - y) / h;
    const costs = [X, 1 - X, Y, 1 - Y].map(
      (v, i) =>
        v +
        sides[i].length * 0.13 +
        (canvas === "Landscape" && i >= 2 ? 0.45 : 0) +
        (portrait && i < 2 ? 0.5 : 0),
    );
    sides[costs.indexOf(Math.min(...costs))].push(label);
  }
  let markup = "";
  const routed: [Point, Point][] = [];
  // Text blocks of every label, known before any leader is routed, so leaders steer around other labels' text.
  type Note = { l: Label; tx: number; ty: number; align: "start" | "end" | "middle"; lines: string[]; size: number; leader?: Point };
  const pending: Note[] = [];
  const textBoxes: { id: number; box: [number, number, number, number] }[] = [];
  const boxOf = (n: Note): [number, number, number, number] => {
    const width = Math.max(...n.lines.map((line) => line.length)) * n.size * 0.56;
    const left = n.align === "start" ? n.tx : n.align === "end" ? n.tx - width : n.tx - width / 2;
    return [left - 4, n.ty - n.size * 0.85, width + 8, n.lines.length * n.size * 1.22 + 4];
  };
  /** Does segment p–q pass through box [x, y, w, h]? (Liang–Barsky clip) */
  const throughBox = (p: Point, q: Point, [bx, by, bw, bh]: [number, number, number, number]) => {
    let t0 = 0,
      t1 = 1;
    const dx = q[0] - p[0],
      dy = q[1] - p[1];
    for (const [pp, qq] of [
      [-dx, p[0] - bx],
      [dx, bx + bw - p[0]],
      [-dy, p[1] - by],
      [dy, by + bh - p[1]],
    ] as [number, number][]) {
      if (pp === 0) {
        if (qq < 0) return false;
        continue;
      }
      const r = qq / pp;
      if (pp < 0) {
        if (r > t1) return false;
        t0 = Math.max(t0, r);
      } else {
        if (r < t0) return false;
        t1 = Math.min(t1, r);
      }
    }
    return t1 - t0 > 1e-6;
  };
  function leaderPath(label: Label, end: Point) {
    const [a, b] = label.at,
      dx = end[0] - a,
      dy = end[1] - b;
    const len = Math.hypot(dx, dy) || 1;
    const cross = ([x, y]: Point, [u, v]: Point, [m, n]: Point) => (u - x) * (n - y) - (v - y) * (m - x);
    function cost(start: Point, finish: Point) {
      const [x, y] = start,
        du = finish[0] - x,
        dv = finish[1] - y;
      let penalty = Math.hypot(du, dv);
      for (const other of labels) {
        if (other === label) continue;
        const [ox, oy] = other.at;
        const t = Math.max(0, Math.min(1, ((ox - x) * du + (oy - y) * dv) / (du * du + dv * dv || 1)));
        penalty += Math.max(0, 82 - Math.hypot(ox - x - t * du, oy - y - t * dv)) * 18;
      }
      for (const [u, v] of routed)
        if (
          cross(start, finish, u) * cross(start, finish, v) < 0 &&
          cross(u, v, start) * cross(u, v, finish) < 0
        )
          penalty += 300;
      // A leader drawn through another label's text makes both hard to read.
      for (const t of textBoxes) if (t.id !== label.id && throughBox(start, finish, t.box)) penalty += 2000;
      return penalty;
    }
    let best = cost(label.at, end),
      bend: Point | undefined;
    if (best > len + 10)
      for (const t of [0.25, 0.5, 0.75])
        for (const offset of [70, -70, 145, -145, 220, -220]) {
          const via: Point = [a + t * dx - (dy / len) * offset, b + t * dy + (dx / len) * offset];
          if (via[0] < x || via[1] < y || via[0] > x + w || via[1] > y + h) continue;
          const score = cost(label.at, via) + cost(via, end) + 10;
          if (score < best) {
            best = score;
            bend = via;
          }
        }
    if (bend) routed.push([label.at, bend], [bend, end]);
    else routed.push([label.at, end]);
    return "M" + a + " " + b + (bend ? " L" + bend.join(" ") : "") + " L" + end.join(" ");
  }
  function note(
    l: Label,
    tx: number,
    ty: number,
    align: "start" | "end" | "middle",
    lines: string[],
    size: number,
    leader?: Point,
  ) {
    pending.push({ l, tx, ty, align, lines, size, leader });
  }
  function emit({ l, tx, ty, align, lines, size, leader }: Note) {
    const [a, b] = l.at;
    markup += '<g data-part="' + l.id + '">';
    if (leader)
      markup +=
        '<path d="' +
        leaderPath(l, leader) +
        '" stroke="#506277" stroke-width="2" fill="none" stroke-dasharray="6 4"/><circle cx="' +
        a +
        '" cy="' +
        b +
        '" r="6" fill="#1b3348"/>';
    lines.forEach(
      (line, j) =>
        (markup +=
          '<text x="' +
          tx +
          '" y="' +
          (ty + j * size * 1.22) +
          '" font-size="' +
          size +
          '" font-family="Arial" text-anchor="' +
          align +
          '" fill="#172b46">' +
          escape(line) +
          "</text>"),
    );
    markup += "</g>";
  }
  const wrap = (s: string, n: number) => {
    const lines: string[] = [];
    for (const word of s.split(/\s+/)) {
      if (lines.length && lines.at(-1)!.length + word.length < n) lines[lines.length - 1] += " " + word;
      else for (let i = 0; i < word.length; i += n) lines.push(word.slice(i, i + n));
    }
    return lines;
  };
  if (mobile && labels.length) {
    const size = w / 22,
      r = size * 0.74;
    let at = y + h + size;
    const markers: Point[] = [];
    labels
      .slice()
      .sort((a, b) => a.at[1] - b.at[1])
      .forEach((l, i) => {
        const [a, b] = l.at;
        let u = a,
          v = b;
        for (let k = 0; k < 100 && markers.some(([xx, yy]) => Math.hypot(xx - u, yy - v) < 2.1 * r); k++) {
          u = Math.max(x + r, Math.min(x + w - r, a + Math.cos(k * 2.4) * r * Math.sqrt(k)));
          v = Math.max(y + r, Math.min(y + h - r, b + Math.sin(k * 2.4) * r * Math.sqrt(k)));
        }
        markers.push([u, v]);
        markup +=
          '<g data-part="' +
          l.id +
          '"><path d="M' +
          a +
          " " +
          b +
          " L" +
          u +
          " " +
          v +
          '" stroke="#075985" stroke-width="4"/><circle cx="' +
          u +
          '" cy="' +
          v +
          '" r="' +
          r +
          '" fill="#075985"/><text x="' +
          u +
          '" y="' +
          (v + size * 0.25) +
          '" font-size="' +
          size * 0.86 +
          '" text-anchor="middle" fill="white">' +
          (i + 1) +
          "</text></g>";
        const lines = wrap(i + 1 + ". " + l.name, 21);
        note(l, x + 10, at, "start", lines, size);
        at += size * (1.22 * lines.length + 0.35);
      });
    h = at - y;
  } else if (labels.length) {
    const row = 160,
      col = 440;
    const count = Math.max(sides[2].length, sides[3].length);
    const columns = Math.max(1, Math.min(count, portrait ? 2 : 3));
    const W = Math.max(w, count ? columns * col : 0),
      H = Math.max(h, row * Math.max(sides[0].length, sides[1].length));
    x -= (W - w) / 2;
    y -= (H - h) / 2;
    w = W;
    h = H;
    sides.forEach((list, side) => {
      const axis = side < 2 ? 1 : 0;
      list.sort((a, b) => a.at[axis] - b.at[axis]);
      list.forEach((l, i) => {
        const lines = wrap(l.name, 17),
          size = 25;
        if (side < 2) {
          const ty = y + (h * (i + 0.5)) / list.length,
            tx = side ? x + w + 24 : x - 24;
          note(l, tx, ty + 8 - (lines.length - 1) * 15, side ? "start" : "end", lines, size, [
            tx + (side ? -10 : 10),
            ty,
          ]);
        } else {
          const n = Math.min(columns, list.length),
            tx = x + (w * ((i % n) + 0.5)) / n,
            ty = (side === 2 ? y : y + h) + (side === 2 ? -1 : 1) * (row * (Math.floor(i / n) + 0.5));
          note(l, tx, ty + 8 - (lines.length - 1) * 15, "middle", lines, size, [
            tx,
            ty + (side === 2 ? 1 : -1) * lines.length * 16,
          ]);
        }
      });
    });
    const left = sides[0].length ? col : 0,
      top = Math.ceil(sides[2].length / columns) * row;
    x -= left;
    w += left + (sides[1].length ? col : 0);
    y -= top;
    h += top + Math.ceil(sides[3].length / columns) * row;
  }
  for (const n of pending) textBoxes.push({ id: n.l.id, box: boxOf(n) });
  // Leaders with the most freedom (longest) are routed last, around the shorter ones already placed.
  for (const n of [...pending].sort((p, q) => (p.leader ? Math.hypot(p.leader[0] - p.l.at[0], p.leader[1] - p.l.at[1]) : 0) - (q.leader ? Math.hypot(q.leader[0] - q.l.at[0], q.leader[1] - q.l.at[1]) : 0))) emit(n);
  if (canvas === "Landscape" && h > w) {
    x -= (h - w) / 2;
    w = h;
  }
  if ((portrait || mobile) && w > h) {
    y -= (w - h) / 2;
    h = w;
  }
  return { markup, viewBox: [x - 16, y - 16, w + 32, h + 32].join(" ") };
}
