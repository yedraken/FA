// Drawing helpers for the organ plates: smooth outlines through a few points, and tubes that join cleanly.

export type P = [number, number];

const n = (v: number) => String(Math.round(v * 10) / 10);
const pt = (p: P) => `${n(p[0])} ${n(p[1])}`;

/** A smooth closed outline through the points. */
export function blob(pts: readonly P[]): string {
  const k = pts.length;
  let d = `M${pt(pts[0])}`;
  for (let i = 0; i < k; i++) {
    const [a, b, c, e] = [pts[(i + k - 1) % k], pts[i], pts[(i + 1) % k], pts[(i + 2) % k]];
    d += ` C${pt([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6])} ${pt([c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6])} ${pt(c)}`;
  }
  return d + " Z";
}

/** A smooth open line through the points. */
export function curve(pts: readonly P[]): string {
  let d = `M${pt(pts[0])}`;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b, c, e] = [pts[i - 1] ?? pts[i], pts[i], pts[i + 1], pts[i + 2] ?? pts[i + 1]];
    d += ` C${pt([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6])} ${pt([c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6])} ${pt(c)}`;
  }
  return d;
}

/** The same points on the other side of a vertical line, in reverse so outlines keep their direction. */
export const mirror = (pts: readonly P[], axis = 500): P[] => pts.map(([x, y]): P => [2 * axis - x, y]).reverse();

/** Tubes of different widths that open into each other: all walls first, then all insides. */
export function tubes(list: readonly { d: string; w: number }[], wall: string, inside: string, edge = 3): string {
  const draw = (extra: number, color: string) => list.map((t) => `<path d="${t.d}" stroke-width="${n(t.w + extra)}" stroke="${color}"/>`).join("");
  return `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${draw(edge * 2, wall)}${draw(0, inside)}</g>`;
}

export const path = (d: string, fill: string, stroke = "none", width = 0, more = "") =>
  `<path d="${d}" fill="${fill}"${width ? ` stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"` : ""}${more ? ` ${more}` : ""}/>`;
export const stroke = (d: string, color: string, width: number, more = "") => path(d, "none", color, width, more);
export const circle = (x: number, y: number, r: number, fill: string, color = "none", width = 0) =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"${width ? ` stroke="${color}" stroke-width="${width}"` : ""}/>`;

/** A fluid-filled cyst with a highlight. */
export const cyst = (x: number, y: number, r: number, fill = "#e9d9a8", edge = "#a9803f") => circle(x, y, r, fill, edge, 2) + `<path d="M${n(x - r * 0.55)} ${n(y - r * 0.1)} A${n(r * 0.6)} ${n(r * 0.6)} 0 0 1 ${n(x - r * 0.05)} ${n(y - r * 0.58)}" fill="none" stroke="#ffffff" stroke-opacity=".75" stroke-width="${n(Math.max(1.6, r * 0.14))}" stroke-linecap="round"/>`;

/** Many-sided stone. */
export const stone = (x: number, y: number, r: number, fill = "#d9b45a", edge = "#7a5a1b") =>
  path(
    [0, 1, 2, 3, 4, 5, 6].map((i) => `${i ? "L" : "M"}${pt([x + r * (i % 2 ? 0.86 : 1.08) * Math.cos((i / 7) * 2 * Math.PI), y + r * (i % 2 ? 1.05 : 0.86) * Math.sin((i / 7) * 2 * Math.PI)])}`).join(" ") + " Z",
    fill,
    edge,
    2,
  );
