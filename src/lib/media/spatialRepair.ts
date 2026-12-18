import type { Point, Living, Part } from "./living";
const orientation = ([x, y]: Point, [u, v]: Point, [a, b]: Point) =>
  (u - x) * (b - y) - (v - y) * (a - x);
export function intersection(a: Point[]) {
  for (let i = 0; i < a.length; i++) {
    const p = a[i],
      q = a[(i + 1) % a.length];
    for (let j = i + 2; j < a.length; j++) {
      if (!i && j === a.length - 1) continue;
      const r = a[j],
        s = a[(j + 1) % a.length];
      if (
        orientation(p, q, r) * orientation(p, q, s) < 0 &&
        orientation(r, s, p) * orientation(r, s, q) < 0
      )
        return [i, j];
    }
  }
}
// Uncross a contour by reversing only the intervening run. Never reorder an
// open vessel, or move a point to an invented anatomical position.
export function untangle(points: Point[]) {
  const a = points.filter(
    (p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1],
  );
  if (a.length > 3 && a[0][0] === a.at(-1)![0] && a[0][1] === a.at(-1)![1])
    a.pop();
  if (a.length < 3) return points;
  for (let n = 0; n < 64; n++) {
    const pair = intersection(a);
    if (!pair) return n || a.length !== points.length ? a : points;
    const [i, j] = pair;
    a.splice(i + 1, j - i, ...a.slice(i + 1, j + 1).reverse());
  }
  return points;
}
export function repairContours(scene: Living) {
  const repaired: string[] = [];
  const parts = scene.parts.map((p) => {
    if (
      !["contour", "section", "layer", "inset"].includes(p.form) ||
      p.relation === "surrounds"
    )
      return p;
    const points = untangle(p.points);
    if (points === p.points) return p;
    repaired.push(p.name);
    return { ...p, points };
  });
  return { scene: { ...scene, parts }, repaired };
}
export function nearestOnPath(
  p: Point,
  points: Point[],
  closed: boolean,
): Point {
  let best = points[0],
    distance = Infinity;
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const [x, y] = points[i],
      [u, v] = points[(i + 1) % points.length],
      dx = u - x,
      dy = v - y;
    const t = Math.min(
      1,
      Math.max(
        0,
        ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy || 1),
      ),
    );
    const q: Point = [x + t * dx, y + t * dy];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < distance) {
      distance = d;
      best = q;
    }
  }
  return best;
}
export function closedForm(p: Part) {
  return ["contour", "section", "layer", "inset"].includes(p.form);
}
// Approximate the quadratic segments used by living.path, including the
// rounded closing corner. Raw control polygons are not the rendered shape.
export function samples(points: Point[], closed: boolean) {
  if (points.length < 3) return points;
  const result: Point[] = [];
  for (let i = closed ? 0 : 1; i < points.length - (closed ? 0 : 1); i++) {
    const b = points[i],
      a = points[(i + points.length - 1) % points.length],
      c = points[(i + 1) % points.length];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5;
      const coord = (d: number) =>
        b[d] +
        (1 - t) ** 2 * (a[d] - b[d]) * (i === 1 && !closed ? 1 : 0.5) +
        t * t * (c[d] - b[d]) * 0.5;
      result.push([coord(0), coord(1)]);
    }
  }
  if (!closed) result.push(points.at(-1)!);
  return result;
}
export function affected(scene: Living, issues: string[]) {
  const list = issues.join(" ").toLowerCase();
  return new Set(
    scene.parts
      .filter(
        (p) =>
          list.includes(p.name.toLowerCase()) ||
          issues.some((i) =>
            i.startsWith("Relationship needs review · " + p.id + " · "),
          ),
      )
      .map((p) => p.id),
  );
}
export function patchParts(scene: Living, proposed: Living, ids: Set<string>) {
  const updates = new Map(proposed.parts.map((p) => [p.id, p]));
  return {
    ...scene,
    parts: scene.parts.map((p) => {
      const q = updates.get(p.id);
      return q && ids.has(p.id) ? { ...q, id: p.id, name: p.name } : p;
    }),
  };
}

// Parents are coordinate frames. Sort before parsing so a model can describe
// a detail before its container, without weakening validation of dangling IDs.
export function orderPlan(plan: Living) {
  if (!Array.isArray(plan?.parts) || plan.parts.length > 64) return plan;
  const ordered: Part[] = [],
    pending = new Set(plan.parts),
    seen = new Set<string>();
  while (pending.size) {
    const before = pending.size;
    for (const p of pending) {
      if (p.parent && !seen.has(p.parent)) continue;
      ordered.push(p);
      pending.delete(p);
      seen.add(p.id);
    }
    if (pending.size === before)
      throw Error("Unknown or circular parent in anatomy plan");
  }
  return { ...plan, parts: ordered };
}
export function planDiagnostics(scene: Living) {
  const warnings: string[] = [];
  for (const p of scene.parts) {
    if (
      p.form === "inset" &&
      p.relation === "magnifies" &&
      !scene.parts.some((q) => q.parent === p.id)
    )
      warnings.push("Empty detail panel · " + p.name);
    if (
      p.relation === "branches" &&
      p.target &&
      scene.parts.find((q) => q.id === p.target)?.form === "repeat"
    )
      warnings.push("Branch attached to repeated marks · " + p.name);
  }
  return warnings;
}
export function detailFrame(index: number, aspect: number): Point[] {
  const left = 1000 * aspect + 180;
  const top = index * 880;
  return [
    [left, top],
    [left + 800, top],
    [left + 800, top + 800],
    [left, top + 800],
  ];
}
