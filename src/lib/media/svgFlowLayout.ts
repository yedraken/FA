// Layered placement for planned diagrams: which row each step goes in, the left-to-right order inside a row, and the
// final coordinates. Steps flow downwards; compartments are side-by-side lanes. Each arrow can ask for a "block" of
// free space beside it (its enzyme name, drugs, cofactors), and every row and gap is made big enough for its contents.
// Pure numbers in, numbers out. svgAutoLayout.ts turns the result into a scene.

export interface FlowNode {
  id: string;
  lane: number;
  /** Space needed left and right of the node's centre line, including anything docked beside it */
  left: number;
  right: number;
  /** Space needed above and below its centre */
  up: number;
  down: number;
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  /** Feedback and other arrows that must not decide the order of steps unless nothing else does */
  weak?: boolean;
  /** Free space to keep beside the arrow */
  block?: { left: number; right: number; h: number };
}

export interface FlowOptions {
  /** Smallest inner width of each lane (its heading) */
  laneMin?: number[];
  /** Space between a lane's edge and its contents */
  lanePad?: number[];
  laneGap?: number;
  nodeGap?: number;
  rowGap?: number;
  /** Fixed row for some nodes (used for stacked bands) */
  rows?: Map<string, number>;
  /** Extra free height in the gap below a row (row → px), for something drawn across the page there */
  extra?: Map<number, number>;
  /** Put unconnected groups under each other instead of side by side */
  stackGroups?: boolean;
}

export interface FlowResult {
  nodes: Map<string, { x: number; y: number; row: number }>;
  /** Centre of the space kept beside each arrow that asked for a block, on the arrow's own vertical line */
  blocks: Map<string, { x: number; y: number }>;
  lanes: { x0: number; x1: number }[];
  /** Top and bottom of every row of nodes */
  rows: { y0: number; y1: number }[];
  height: number;
  /** For each gap below a row: where the free channel between its blocks starts */
  channels: number[];
  /** Arrows that run against the flow */
  back: Set<string>;
}

/**
 * Closest positions to `want` that keep each pair of neighbours at least `gap[i]` apart (gap[i] is between i and i+1).
 * Weighted least squares, solved exactly by pooling neighbours that would collide.
 */
export function spread(want: number[], gap: number[], weight: number[] = want.map(() => 1)): number[] {
  const offset = [0];
  for (let i = 1; i < want.length; i++) offset[i] = offset[i - 1] + gap[i - 1];
  const pools: { sum: number; w: number; n: number }[] = [];
  want.forEach((v, i) => {
    let pool = { sum: (v - offset[i]) * weight[i], w: weight[i], n: 1 };
    while (pools.length && pools[pools.length - 1].sum / pools[pools.length - 1].w > pool.sum / pool.w) {
      const prev = pools.pop()!;
      pool = { sum: prev.sum + pool.sum, w: prev.w + pool.w, n: prev.n + pool.n };
    }
    pools.push(pool);
  });
  return pools.flatMap((p) => Array<number>(p.n).fill(p.sum / p.w)).map((v, i) => v + offset[i]);
}

/** Longest-path rows. Arrows that would close a loop are left out and reported as running backwards. */
export function rankNodes(ids: string[], edges: FlowEdge[], stackGroups = false): { row: Map<string, number>; back: Set<string> } {
  const next = new Map<string, string[]>(ids.map((id) => [id, []]));
  const back = new Set<string>();
  const kept: FlowEdge[] = [];
  const reaches = (a: string, b: string): boolean => {
    const seen = new Set([a]);
    const todo = [a];
    while (todo.length) {
      const v = todo.pop()!;
      if (v === b) return true;
      for (const w of next.get(v) ?? []) if (!seen.has(w)) {
        seen.add(w);
        todo.push(w);
      }
    }
    return false;
  };
  for (const pass of [false, true])
    for (const e of edges) {
      if (!!e.weak !== pass || !next.has(e.from) || !next.has(e.to)) continue;
      if (e.from === e.to || reaches(e.to, e.from)) back.add(e.id);
      else {
        next.get(e.from)!.push(e.to);
        kept.push(e);
      }
    }
  const row = new Map(ids.map((id) => [id, 0]));
  for (let i = 0; i < ids.length; i++) {
    let moved = false;
    for (const e of kept) {
      const need = row.get(e.from)! + 1;
      if (row.get(e.to)! < need) {
        row.set(e.to, need);
        moved = true;
      }
    }
    if (!moved) break;
  }
  // A step that only feeds something further down starts just above it, not at the very top
  for (let i = 0; i < ids.length; i++)
    for (const id of ids) {
      const outs = kept.filter((e) => e.from === id);
      if (kept.some((e) => e.to === id) || !outs.length) continue;
      row.set(id, Math.min(...outs.map((e) => row.get(e.to)!)) - 1);
    }
  if (stackGroups) {
    const group = new Map<string, number>();
    let count = 0;
    for (const id of ids) {
      if (group.has(id)) continue;
      const todo = [id];
      group.set(id, count);
      while (todo.length) {
        const v = todo.pop()!;
        for (const e of kept) {
          const w = e.from === v ? e.to : e.to === v ? e.from : null;
          if (w && !group.has(w)) {
            group.set(w, count);
            todo.push(w);
          }
        }
      }
      count++;
    }
    let base = 0;
    for (let g = 0; g < count; g++) {
      const members = ids.filter((id) => group.get(id) === g);
      const low = Math.min(...members.map((id) => row.get(id)!));
      const high = Math.max(...members.map((id) => row.get(id)!));
      members.forEach((id) => row.set(id, row.get(id)! - low + base));
      base += high - low + 1;
    }
  }
  const low = Math.min(0, ...row.values());
  if (low < 0) for (const [id, r] of row) row.set(id, r - low);
  return { row, back };
}

interface Cell {
  id: string;
  lane: number;
  left: number;
  right: number;
  /** Bends in an arrow rather than real boxes: kept straighter than boxes are centred */
  dummy: boolean;
}

export function layoutFlow(nodes: FlowNode[], edges: FlowEdge[], opts: FlowOptions = {}): FlowResult {
  const nodeGap = opts.nodeGap ?? 30;
  const minGap = opts.rowGap ?? 46;
  const ids = nodes.map((n) => n.id);
  const ranked = rankNodes(ids, edges, opts.stackGroups);
  const row = opts.rows ?? ranked.row;
  const back = opts.rows ? new Set(edges.filter((e) => (row.get(e.to) ?? 0) <= (row.get(e.from) ?? 0)).map((e) => e.id)) : ranked.back;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const forward = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && !back.has(e.id) && row.get(e.to)! > row.get(e.from)!);
  const outs = new Map<string, number>();
  const ins = new Map<string, number>();
  for (const e of forward) {
    outs.set(e.from, (outs.get(e.from) ?? 0) + 1);
    ins.set(e.to, (ins.get(e.to) ?? 0) + 1);
  }

  // Layers alternate: even = rows of nodes, odd = the gaps between them, where arrows bend and carry their blocks
  const rowCount = Math.max(0, ...ids.map((id) => row.get(id)!)) + 1;
  const layers: Cell[][] = Array.from({ length: rowCount * 2 - 1 }, () => []);
  const links: { layer: number; a: string; b: string; weight: number }[] = [];
  const blockLayer = new Map<string, { layer: number; atSource: boolean }>();
  for (const n of nodes) layers[row.get(n.id)! * 2].push({ id: n.id, lane: n.lane, left: n.left, right: n.right, dummy: false });
  for (const e of forward) {
    const a = row.get(e.from)! * 2;
    const b = row.get(e.to)! * 2;
    const from = byId.get(e.from)!;
    const to = byId.get(e.to)!;
    // Next to whichever end this arrow has to itself, so a shared trunk never carries one arrow's label
    const atSource = outs.get(e.from) === 1 || (ins.get(e.to) !== 1 && from.lane === to.lane);
    const at = atSource ? a + 1 : b - 1;
    if (e.block) blockLayer.set(e.id, { layer: at, atSource });
    // A step with one way in and one way out belongs in a straight line
    const only = outs.get(e.from) === 1 && ins.get(e.to) === 1;
    let prev = e.from;
    for (let l = a + 1; l < b; l++) {
      const id = `${e.id}@${l}`;
      const block = e.block && l === at ? e.block : undefined;
      const lane = l < at || (l === at && atSource) ? from.lane : to.lane;
      const slim = l % 2 ? 3 : 9;
      layers[l].push({ id, lane, left: block?.left ?? slim, right: block?.right ?? slim, dummy: true });
      // An arrow's block hangs straight below (or above) the box it belongs to
      links.push({ layer: l - 1, a: prev, b: id, weight: prev === e.from ? (block && atSource ? 12 : only ? 8 : 2) : 6 });
      prev = id;
    }
    links.push({ layer: b - 1, a: prev, b: e.to, weight: e.block && !atSource ? 12 : only ? 8 : 2 });
  }

  order(layers, links);

  // Horizontal positions, lane by lane: each cell moves towards what it is joined to, neighbours keep their distance
  const x = new Map<string, number>();
  const laneOf = new Map(layers.flat().map((c) => [c.id, c.lane]));
  const laneCount = Math.max(0, ...nodes.map((n) => n.lane)) + 1;
  const joined = new Map<string, { id: string; w: number }[]>();
  for (const l of links) {
    if (laneOf.get(l.a) !== laneOf.get(l.b)) continue;
    joined.set(l.a, [...(joined.get(l.a) ?? []), { id: l.b, w: l.weight }]);
    joined.set(l.b, [...(joined.get(l.b) ?? []), { id: l.a, w: l.weight }]);
  }
  const gapBetween = (a: Cell, b: Cell) => a.right + b.left + (a.dummy && b.dummy ? 16 : a.dummy || b.dummy ? 20 : nodeGap);
  const lanes: { x0: number; x1: number }[] = [];
  let laneX = 0;
  for (let lane = 0; lane < laneCount; lane++) {
    const rows = layers.map((l) => l.filter((c) => c.lane === lane)).filter((l) => l.length);
    for (const cells of rows) {
      const gaps = cells.slice(1).map((c, i) => gapBetween(cells[i], c));
      const total = gaps.reduce((s, g) => s + g, 0);
      let at = -total / 2;
      cells.forEach((c, i) => {
        x.set(c.id, at);
        at += gaps[i] ?? 0;
      });
    }
    for (let pass = 0; pass < 160; pass++) {
      const list = pass % 2 ? [...rows].reverse() : rows;
      for (const cells of list) {
        const want = cells.map((c) => {
          const near = joined.get(c.id);
          if (!near?.length) return x.get(c.id)!;
          const w = near.reduce((s, n) => s + n.w, 0);
          return near.reduce((s, n) => s + x.get(n.id)! * n.w, 0) / w;
        });
        const weight = cells.map((c) => (c.dummy ? 4 : 1) + (joined.get(c.id)?.length ?? 0) * 0.5);
        const at = spread(want, cells.slice(1).map((c, i) => gapBetween(cells[i], c)), weight);
        cells.forEach((c, i) => x.set(c.id, at[i]));
      }
    }
    // Blocks end up exactly in line with their own box wherever their neighbours allow it
    for (const e of forward) {
      const b = blockLayer.get(e.id);
      if (!b) continue;
      const cells = layers[b.layer].filter((c) => c.lane === lane);
      const i = cells.findIndex((c) => c.id === `${e.id}@${b.layer}`);
      const owner = b.atSource ? e.from : e.to;
      if (i < 0 || laneOf.get(owner) !== lane) continue;
      const lo = i ? x.get(cells[i - 1].id)! + cells[i - 1].right + cells[i].left + 6 : -Infinity;
      const hi = i + 1 < cells.length ? x.get(cells[i + 1].id)! - cells[i + 1].left - cells[i].right - 6 : Infinity;
      if (lo <= hi) x.set(cells[i].id, Math.max(lo, Math.min(hi, x.get(owner)!)));
    }
    // Rows with nothing in this lane to line up with sit in the middle of it
    const linked = rows.filter((cells) => cells.some((c) => joined.get(c.id)?.length));
    const extent = (sets: Cell[][]) => [Math.min(...sets.flat().map((c) => x.get(c.id)! - c.left)), Math.max(...sets.flat().map((c) => x.get(c.id)! + c.right))];
    if (linked.length && linked.length < rows.length) {
      const [lo, hi] = extent(linked);
      for (const cells of rows) {
        if (linked.includes(cells)) continue;
        const [a, b] = extent([cells]);
        cells.forEach((c) => x.set(c.id, x.get(c.id)! + (lo + hi) / 2 - (a + b) / 2));
      }
    }
    const [lo, hi] = rows.length ? extent(rows) : [0, 0];
    const pad = opts.lanePad?.[lane] ?? 0;
    const inner = Math.max(hi - lo, opts.laneMin?.[lane] ?? 0);
    const shift = laneX + pad + (inner - (hi - lo)) / 2 - lo;
    for (const c of rows.flat()) x.set(c.id, x.get(c.id)! + shift);
    lanes.push({ x0: laneX, x1: laneX + inner + pad * 2 });
    laneX += inner + pad * 2 + (opts.laneGap ?? 0);
  }

  // Vertical positions: every gap holds the blocks at its top and bottom, and a channel for arrows that change column
  const result: FlowResult = { nodes: new Map(), blocks: new Map(), lanes, rows: [], channels: [], height: 0, back };
  let y = 0;
  for (let r = 0; r < rowCount; r++) {
    const here = layers[r * 2].filter((c) => !c.dummy).map((c) => byId.get(c.id)!);
    const up = Math.max(0, ...here.map((n) => n.up));
    const down = Math.max(0, ...here.map((n) => n.down));
    for (const n of here) result.nodes.set(n.id, { x: x.get(n.id)!, y: y + up, row: r });
    result.rows.push({ y0: y, y1: y + up + down });
    y += up + down;
    if (r === rowCount - 1) break;
    const gapLayer = r * 2 + 1;
    const tops = [0];
    const bottoms = [0];
    for (const e of forward) {
      const b = blockLayer.get(e.id);
      if (b?.layer === gapLayer) (b.atSource ? tops : bottoms).push(e.block!.h);
    }
    const runs = new Set<string>();
    for (const l of links) {
      if (l.layer !== gapLayer - 1 && l.layer !== gapLayer) continue;
      if (Math.abs(x.get(l.a)! - x.get(l.b)!) < 4) continue;
      const owner = l.layer === gapLayer ? l.a : l.b;
      const e = forward.find((v) => owner.startsWith(`${v.id}@`));
      // A fan-out shares one trunk, and a fan-in one merge
      if (e) runs.add(outs.get(e.from)! > 1 ? `from ${e.from}` : ins.get(e.to)! > 1 ? `to ${e.to}` : e.id);
    }
    const top = Math.max(...tops);
    const bottom = Math.max(...bottoms);
    const extra = opts.extra?.get(r) ?? 0;
    const split = runs.size > 0 || extra > 0;
    const channel = (runs.size ? 24 + 12 * (runs.size - 1) : 0) + extra;
    const straight = Math.max(top, bottom);
    const above = top ? top + 12 : 14;
    const height = Math.max(minGap, split ? above + channel + (bottom ? bottom + 16 : 18) : straight ? straight + 26 : 0);
    result.channels.push(y + above);
    for (const e of forward) {
      const b = blockLayer.get(e.id);
      if (b?.layer !== gapLayer) continue;
      const cy = !split ? y + height / 2 - 3 : b.atSource ? y + 10 + top / 2 : y + height - 16 - bottom / 2;
      result.blocks.set(e.id, { x: x.get(`${e.id}@${gapLayer}`)!, y: cy });
    }
    y += height;
  }
  result.height = y;
  return result;
}

/** Sorts every layer to untangle crossings: averages of neighbours first, then swaps that remove what is left. */
function order(layers: Cell[][], links: { layer: number; a: string; b: string }[]) {
  const pos = new Map<string, number>();
  const index = (l: Cell[]) => l.forEach((c, i) => pos.set(c.id, i));
  const byLane = (l: Cell[]) => l.sort((a, b) => a.lane - b.lane);
  layers.forEach((l) => index(byLane(l)));
  const perGap: { a: string; b: string }[][] = layers.map(() => []);
  for (const l of links) perGap[l.layer].push(l);
  const crossingsIn = (gap: number): number => {
    const list = perGap[gap] ?? [];
    let n = 0;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const d = (pos.get(list[i].a)! - pos.get(list[j].a)!) * (pos.get(list[i].b)! - pos.get(list[j].b)!);
        if (d < 0) n++;
      }
    return n;
  };
  const crossings = () => layers.reduce((s, _l, i) => s + crossingsIn(i), 0);
  const sweep = (down: boolean) => {
    const list = layers.map((_l, i) => i);
    if (!down) list.reverse();
    for (const i of list) {
      const gap = down ? i - 1 : i;
      if (gap < 0 || gap >= layers.length) continue;
      const mean = new Map<string, number>();
      layers[i].forEach((c, k) => {
        const near = perGap[gap].filter((l) => (down ? l.b : l.a) === c.id).map((l) => pos.get(down ? l.a : l.b)! / Math.max(1, layers[down ? i - 1 : i + 1].length - 1));
        mean.set(c.id, near.length ? near.reduce((s, v) => s + v, 0) / near.length : k / Math.max(1, layers[i].length - 1));
      });
      layers[i].sort((a, b) => a.lane - b.lane || mean.get(a.id)! - mean.get(b.id)!);
      index(layers[i]);
    }
  };
  let best = layers.map((l) => [...l]);
  let bestN = crossings();
  for (let pass = 0; pass < 10 && bestN > 0; pass++) {
    sweep(pass % 2 === 0);
    const n = crossings();
    if (n < bestN) {
      bestN = n;
      best = layers.map((l) => [...l]);
    }
  }
  layers.forEach((l, i) => {
    l.splice(0, l.length, ...best[i]);
    index(l);
  });
  for (let pass = 0; pass < 6 && bestN > 0; pass++) {
    let improved = false;
    layers.forEach((l, i) => {
      for (let k = 0; k + 1 < l.length; k++) {
        if (l[k].lane !== l[k + 1].lane) continue;
        const before = crossingsIn(i) + (i ? crossingsIn(i - 1) : 0);
        [l[k], l[k + 1]] = [l[k + 1], l[k]];
        index(l);
        if (crossingsIn(i) + (i ? crossingsIn(i - 1) : 0) < before) improved = true;
        else {
          [l[k], l[k + 1]] = [l[k + 1], l[k]];
          index(l);
        }
      }
    });
    if (!improved) break;
  }
}
