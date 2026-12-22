// Which compartment goes above which, for pathways whose compartments feed back into one another (gut → blood → liver →
// blood …). ELK sends every arrow between compartments out of the bottom of one and into the top of the next, so an arrow
// going back up is led right round the outside of the page. Handing ELK that arrow back to front makes it run straight up
// instead; the drawing turns it round again.

import type { ElkNode } from "elkjs/lib/elk.bundled.js";
import type { BiochemPathwaySpec, BiochemReaction } from "./biochemPathway";

export type LinkKind = "in" | "out" | "feedback";
export const linkId = (rx: BiochemReaction, kind: LinkKind, i: number) => `${rx.id}_${kind}_${i}`;

/** Ids of the arrows handed to ELK back to front */
export type Arrangement = Set<string>;

/** Layouts tried per drawing, at roughly 30 ms each */
const MAX_TRIES = 8;

const orders = (ids: string[]): string[][] => (ids.length < 2 ? [ids] : ids.flatMap((id, i) => orders([...ids.slice(0, i), ...ids.slice(i + 1)]).map((rest) => [id, ...rest])));

/** Compartment of every metabolite and reaction; "" for those outside any */
export function homes(spec: BiochemPathwaySpec) {
  const known = new Set((spec.compartments ?? []).map((c) => c.id));
  const home = (id?: string) => (id && known.has(id) ? id : "");
  const met = new Map(spec.metabolites.map((m) => [m.id, home(m.compartment)]));
  return { met, rx: new Map(spec.reactions.map((r) => [r.id, r.compartment ? home(r.compartment) : met.get(r.from[0])!])) };
}

/** The arrangements worth laying out, most promising first. Just the plain one when nothing has to run back up. */
export function arrangements(spec: BiochemPathwaySpec): Arrangement[] {
  const plain: Arrangement = new Set();
  const { met, rx: rxHome } = homes(spec);
  const groups = [...new Set([...met.values(), ...rxHome.values()])];
  if (groups.length < 2) return [plain];

  const found = new Map<string, { flip: Arrangement; cost: number }>();
  for (const order of orders(groups)) {
    const rank = new Map(order.map((id, i) => [id, i]));
    const flip: Arrangement = new Set();
    let cost = 0;
    for (const rx of spec.reactions) {
      const at = rank.get(rxHome.get(rx.id)!)!;
      /** Compartments between the reaction and a metabolite: negative when the metabolite is higher up */
      const step = (id: string) => rank.get(met.get(id)!)! - at;
      rx.to.forEach((id, i) => step(id) < 0 && flip.add(linkId(rx, "out", i)));
      // An enzyme whose products all go up sits above its substrate, not below it.
      const rises = rx.to.every((id) => step(id) < 0);
      rx.from.forEach((id, i) => (step(id) > 0 || (rises && !step(id))) && flip.add(linkId(rx, "in", i)));
      (rx.feedbackFrom ?? []).forEach((id, i) => step(id) > 0 && flip.add(linkId(rx, "feedback", i)));
      for (const id of [...rx.from, ...rx.to, ...(rx.feedbackFrom ?? [])]) cost += Math.abs(step(id));
    }
    if (!flip.size) return [plain];
    cost += flip.size * 0.25;
    const key = [...flip].sort().join();
    if (cost < (found.get(key)?.cost ?? Infinity)) found.set(key, { flip, cost });
  }
  return [plain, ...[...found.values()].sort((a, b) => a.cost - b.cost).slice(0, MAX_TRIES - 1).map((f) => f.flip)];
}

/** How hard a layout is to follow: long arrows, corners, crossings and a sprawling page all count against it. */
export function untidiness(laid: ElkNode, flip: Arrangement): number {
  // Straight stretches as [start, end, position on the other axis]
  const across: [number, number, number][] = [];
  const down: [number, number, number][] = [];
  let length = 0;
  let corners = 0;
  const walk = (node: ElkNode) => {
    for (const edge of node.edges ?? []) {
      for (const s of edge.sections ?? []) {
        const pts = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
        corners += pts.length - 2;
        pts.slice(1).forEach((p, i) => {
          const q = pts[i];
          length += Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
          if (Math.abs(p.y - q.y) < 0.5) across.push([Math.min(p.x, q.x), Math.max(p.x, q.x), p.y]);
          else down.push([Math.min(p.y, q.y), Math.max(p.y, q.y), p.x]);
        });
      }
    }
    node.children?.forEach(walk);
  };
  walk(laid);
  let crossings = 0;
  for (const [x0, x1, y] of across) for (const [y0, y1, x] of down) if (x > x0 + 1 && x < x1 - 1 && y > y0 + 1 && y < y1 - 1) crossings++;
  return length + corners * 40 + crossings * 150 + ((laid.width ?? 0) + (laid.height ?? 0)) * 0.5 + flip.size * 40;
}
