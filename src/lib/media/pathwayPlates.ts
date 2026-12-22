// Draws the biochemistry plates: grid plates from a plan, metabolic rings, and the electron transport chain.

import type { BiochemCompartment, BiochemPathwaySpec, BiochemReaction, PathwayRenderResult } from "./biochemPathway";
import { escXml } from "./graphEngine";
import type { LanePlan } from "./pathwayPlans";
import {
  cofactorHeights,
  compartmentLabel,
  compartmentPad,
  drawCofactors,
  drawCompartment,
  drawCompartmentLabel,
  drawLine,
  drawMetabolite,
  drawPath,
  drawReaction,
  LABEL_STRIP,
  renderPage,
  roundedPath,
  sizeMetabolite,
  sizeReaction,
  toneFor,
  wrapLines,
  type ActiveLens,
  type BoxRect,
  type Point,
  type ReactionArt,
} from "./pathwayStyle";

const GAP = 5; // between an arrowhead and the box it points at
const f = (v: number) => v.toFixed(1);

/** Sizes every metabolite and reaction of a pathway under the current lens. */
function measure(spec: BiochemPathwaySpec, lens: ActiveLens, opts: { beside?: boolean; maxW?: number } = {}) {
  const deficiency = { n: 0 };
  return {
    mets: new Map(spec.metabolites.map((m, i) => [m.id, sizeMetabolite(m, i, lens)])),
    rxs: new Map(
      spec.reactions.map((rx, i) => {
        // A by-product with a box of its own would only be said twice.
        const boxed = new Set(rx.to.map((id) => spec.metabolites.find((m) => m.id === id)?.name));
        const byproductsOut = rx.byproductsOut?.filter((b) => !boxed.has(b));
        return [rx.id, sizeReaction({ ...rx, byproductsOut }, i, lens, deficiency, opts)];
      }),
    ),
  };
}

const segmentsHit = (paths: Point[][], b: BoxRect) =>
  paths.some((pts) => pts.some((p, i) => i > 0 && Math.max(p[0], pts[i - 1][0]) > b.x && Math.min(p[0], pts[i - 1][0]) < b.x + b.w && Math.max(p[1], pts[i - 1][1]) > b.y && Math.min(p[1], pts[i - 1][1]) < b.y + b.h));
const overlaps = (a: BoxRect, b: BoxRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---------------------------------------------------------------- Grid plates

export function renderLanes(spec: BiochemPathwaySpec, lens: ActiveLens, plan: LanePlan, engineUsed: PathwayRenderResult["engineUsed"], eyebrow: string): PathwayRenderResult {
  const { mets, rxs } = measure(spec, lens, { beside: plan.beside, maxW: plan.maxW });
  const cells = Object.values(plan.cells);
  const cols = Math.max(...cells.map((c) => c[0])) + 1;
  const rows = Math.max(...cells.map((c) => c[1])) + 1;
  const leftOf = new Set(plan.left ?? []);
  const feedbacks = spec.reactions.flatMap((rx) => (rx.feedbackFrom ?? []).map((from) => ({ rx, from })));
  const returns = plan.returns ?? [];

  // Room each column needs either side of its arrow, and each row above and below its centre
  const L = new Array<number>(cols).fill(0);
  const R = new Array<number>(cols).fill(0);
  const up = new Array<number>(rows).fill(0);
  const down = new Array<number>(rows).fill(0);
  /** Distance below the centre line at which a reaction's cofactors sit, clear of a branch leaving on the same side */
  const cofactorDrop = new Map<string, number>();
  for (const [id, art] of mets) {
    const [c, r] = plan.cells[id];
    L[c] = Math.max(L[c], art.w / 2);
    R[c] = Math.max(R[c], art.w / 2);
    up[r] = Math.max(up[r], art.h / 2);
    down[r] = Math.max(down[r], art.h / 2);
  }
  for (const [id, art] of rxs) {
    const [c, r] = plan.cells[id];
    const left = leftOf.has(id);
    const name = art.w + 16;
    const cof = art.cofactors.w;
    L[c] = Math.max(L[c], left ? name : cof);
    R[c] = Math.max(R[c], left ? cof : name);
    const branch = [...art.rx.from, ...art.rx.to].some((m) => plan.cells[m][1] === r && (left ? plan.cells[m][0] > c : plan.cells[m][0] < c));
    const h = cofactorHeights(art);
    const drop = branch && h.up + h.down ? h.up + 12 : 0;
    cofactorDrop.set(id, drop);
    const feedback = art.rx.feedbackFrom?.length ? 26 + 9 * art.rx.feedbackFrom.length : 0;
    up[r] = Math.max(up[r], art.h / 2 + 15, drop ? 0 : h.up + 12 + feedback, 32);
    down[r] = Math.max(down[r], art.h / 2 + 15, drop + h.down + 12, 32);
  }
  // A one-column compartment entered from above keeps its name to the right of the arrow, so it needs that much room.
  for (const c of spec.compartments ?? []) {
    const a = plan.areas?.[c.id];
    if (a && a[0] === a[2] && spec.reactions.some((rx) => plan.cells[rx.id][0] === a[0] && plan.cells[rx.id][1] === a[1])) R[a[0]] = Math.max(R[a[0]], compartmentLabel(c).w + 26 - compartmentPad(c));
  }
  const gutterL = feedbacks.length ? 16 + 14 * feedbacks.length : 0;
  const gutterR = returns.length ? 34 : 0;
  L[0] += gutterL;

  // Compartments push rows and columns apart; one nested in another adds to it
  const comps = (spec.compartments ?? []).filter((c) => plan.areas?.[c.id]);
  const area = (c: BiochemCompartment) => plan.areas![c.id];
  const holds = (a: BiochemCompartment, b: BiochemCompartment) => a !== b && area(a)[0] <= area(b)[0] && area(a)[1] <= area(b)[1] && area(a)[2] >= area(b)[2] && area(a)[3] >= area(b)[3];
  /** Padding between a compartment's edge and its content, including any compartment inside that shares the edge */
  const inset = (c: BiochemCompartment, side: 0 | 1 | 2 | 3): number =>
    compartmentPad(c) + (side === 1 ? LABEL_STRIP - 8 : 0) + Math.max(0, ...comps.filter((k) => holds(c, k) && area(k)[side] === area(c)[side]).map((k) => inset(k, side)));
  const edge = (side: 0 | 1 | 2 | 3, at: number) => Math.max(0, ...comps.filter((c) => area(c)[side] === at).map((c) => inset(c, side)));

  let x = 26;
  const axis: number[] = [];
  const colL: number[] = [];
  const colR: number[] = [];
  for (let c = 0; c < cols; c++) {
    x += edge(0, c);
    colL.push(x);
    axis.push(x + L[c]);
    x += L[c] + R[c];
    colR.push(x);
    x += edge(2, c) + (c < cols - 1 ? 34 : 0);
  }
  const width = x + gutterR + 26;
  let y = 6;
  const mid: number[] = [];
  const rowT: number[] = [];
  const rowB: number[] = [];
  for (let r = 0; r < rows; r++) {
    const start = edge(1, r);
    if (start && r) y += 22;
    y += start;
    rowT.push(y);
    mid.push(y + up[r]);
    y += up[r] + down[r];
    rowB.push(y);
    y += edge(3, r);
  }
  const height = y + 10;

  const at = (id: string): Point => [axis[plan.cells[id][0]], mid[plan.cells[id][1]]];
  const metBox = new Map<string, BoxRect>();
  for (const [id, art] of mets) {
    const [cx, cy] = at(id);
    metBox.set(id, { x: cx - art.w / 2, y: cy - art.h / 2, w: art.w, h: art.h });
  }

  // From the edge of a metabolite to a reaction's point on its column, turning once where the columns differ
  const reach = (id: string, p: Point, gap: number): Point[] => {
    const b = metBox.get(id)!;
    const [mx, my] = at(id);
    if (Math.abs(mx - p[0]) < 0.5) return [[mx, p[1] > my ? b.y + b.h + gap : b.y - gap], p];
    const side: Point = [p[0] > mx ? b.x + b.w + gap : b.x - gap, my];
    return Math.abs(my - p[1]) < 0.5 ? [side, p] : [side, [p[0], my], p];
  };
  const lines: Point[][] = [];
  let arrows = "";
  let feedbackSvg = "";
  for (const rx of spec.reactions) {
    const p = at(rx.id);
    const tone = toneFor(rx, lens);
    const own = `data-from="${escXml(rx.from[0])}" data-to="${escXml(rx.to[0])}"`;
    const main = [...reach(rx.from[0], p, rx.reversible ? GAP : 1), ...reach(rx.to[0], p, GAP).reverse().slice(1)];
    // Drop the reaction's own point where the line runs straight through it
    const path = main.filter((q, i) => !(q === p || (q[0] === p[0] && q[1] === p[1])) || !i || i === main.length - 1 || !((main[i - 1][0] === q[0] && main[i + 1][0] === q[0]) || (main[i - 1][1] === q[1] && main[i + 1][1] === q[1])));
    lines.push(path);
    arrows += drawLine(path, { ...tone, both: rx.reversible, attrs: own });
    for (const id of rx.from.slice(1)) {
      const extra = reach(id, p, 1);
      lines.push(extra);
      arrows += drawLine(extra, { ...tone, head: false, attrs: `data-from="${escXml(id)}"` });
    }
    for (const id of rx.to.slice(1)) {
      const extra = reach(id, p, GAP).reverse();
      lines.push(extra);
      arrows += drawLine(extra, { ...tone, attrs: `data-to="${escXml(id)}"` });
    }
  }
  feedbacks.forEach(({ rx, from }, i) => {
    const b = metBox.get(from)!;
    const gx = colL[0] + 8 + i * 14;
    const [px, py] = at(rx.id);
    const own = feedbacks.filter((k) => k.rx === rx).findIndex((k) => k.from === from);
    const ty = py - up[plan.cells[rx.id][1]] + 16 + own * 9;
    // Leave above the middle if a branch already leaves that side
    const shared = lines.some((l) => l.some(([lx, ly]) => ly === b.y + b.h / 2 && lx < b.x));
    const sy = b.y + b.h / 2 - (shared ? 11 : 0);
    const path: Point[] = [[b.x - 1, sy], [gx, sy], [gx, ty], [px - (rx.feedbackSign === "+" ? 6 : 7), ty]];
    lines.push(path);
    feedbackSvg += drawLine(path, { tone: rx.feedbackSign === "+" ? "activator" : "inhibitor", dimmed: toneFor(rx, lens).dimmed, attrs: 'stroke-dasharray="6 5"' });
  });
  returns.forEach(({ from, to, label }) => {
    const a = metBox.get(from)!;
    const b = metBox.get(to)!;
    const gx = width - 26 - 12;
    const path: Point[] = [[a.x + a.w + 1, a.y + a.h / 2], [gx, a.y + a.h / 2], [gx, b.y + b.h / 2], [b.x + b.w + GAP, b.y + b.h / 2]];
    lines.push(path);
    feedbackSvg += drawLine(path, { tone: "blood", radius: 24 });
    const ly = (a.y + b.y) / 2;
    feedbackSvg += `<text transform="translate(${f(gx + 17)} ${f(ly)}) rotate(-90)" text-anchor="middle" font-size="13" font-weight="600" fill="#9b2c25">${escXml(label)}</text>`;
  });

  let body = "";
  let cards = "";
  const taken: BoxRect[] = [...metBox.values()];
  for (const [id, art] of rxs) {
    const [px, py] = at(id);
    const left = leftOf.has(id);
    const box = { x: left ? px - 16 - art.w : px + 16, y: py - art.h / 2, w: art.w, h: art.h };
    taken.push(box);
    cards += drawReaction(art, box, left ? "L" : "R", lens).svg;
    cards += drawCofactors(art, px, py + cofactorDrop.get(id)!, left ? 1 : -1, lens);
  }
  let labels = "";
  for (const c of [...comps].sort((a, b) => Number(holds(b, a)) - Number(holds(a, b)))) {
    const [c0, r0, c1, r1] = area(c);
    const box = { x: colL[c0] - inset(c, 0), y: rowT[r0] - inset(c, 1), w: 0, h: 0 };
    box.w = colR[c1] + inset(c, 2) - box.x;
    box.h = rowB[r1] + inset(c, 3) - box.y;
    body += drawCompartment(c, box);
    // Slide the name along the top strip until no arrow runs through it
    const w = compartmentLabel(c).w;
    const pad = c.kind === "mitochondria" || c.kind === "nucleus" ? 26 : 18;
    const spots: BoxRect[] = [];
    for (let lx = box.x + pad; lx + w <= box.x + box.w - 12; lx += 10) spots.push({ x: lx, y: box.y + 10, w, h: 20 });
    const spot = spots.find((s) => !segmentsHit(lines, { x: s.x - 6, y: s.y, w: s.w + 12, h: s.h }) && !taken.some((t) => overlaps(t, s))) ?? { x: box.x + pad, y: box.y + 10 };
    labels += drawCompartmentLabel(c, spot.x, spot.y + 15);
  }
  let metabolites = "";
  for (const [id, art] of mets) metabolites += drawMetabolite(art, metBox.get(id)!, lens);
  return { ...renderPage(spec, lens, { svg: body + labels + arrows + feedbackSvg + cards + metabolites, w: width, h: height }, eyebrow), engineUsed };
}

// ---------------------------------------------------------------- Metabolic ring

/** The metabolites of a single closed loop in reaction order, or null when the pathway isn't one. */
function ringOrder(spec: BiochemPathwaySpec): { ids: string[]; steps: BiochemReaction[] } | null {
  const side = new Set(spec.metabolites.filter((m) => m.ring === "branch" || m.role === "entry" || m.role === "exit").map((m) => m.id));
  const ring = spec.metabolites.filter((m) => !side.has(m.id));
  if (ring.length < 3 || ring.length > 10) return null;
  const ids: string[] = [];
  const steps: BiochemReaction[] = [];
  let at = ring[0].id;
  for (let i = 0; i < ring.length; i++) {
    const next = spec.reactions.filter((rx) => rx.from.includes(at) && rx.to.some((t) => !side.has(t) && t !== at));
    if (next.length !== 1 || ids.includes(at)) return null;
    ids.push(at);
    steps.push(next[0]);
    at = next[0].to.find((t) => !side.has(t))!;
  }
  if (at !== ids[0] || ids.length !== ring.length || steps.length !== spec.reactions.length) return null;
  // Every side metabolite has to join a step of the ring, one per step.
  const joined = steps.map((rx) => [...rx.from, ...rx.to].filter((id) => side.has(id)));
  return joined.every((j) => j.length <= 1) && joined.flat().length === side.size ? { ids, steps } : null;
}

export function renderRing(spec: BiochemPathwaySpec, lens: ActiveLens, eyebrow: string): PathwayRenderResult | null {
  const order = ringOrder(spec);
  if (!order || (spec.compartments?.length ?? 0) > 1) return null;
  const { ids, steps } = order;
  const n = ids.length;
  const { mets, rxs } = measure(spec, lens, { beside: true, maxW: 208 });
  const sideOf = (rx: BiochemReaction) => [...rx.from, ...rx.to].find((id) => !ids.includes(id));
  // Turn the ring so the first step with something joining it is at the top.
  const lead = Math.max(0, steps.findIndex(sideOf));
  const radius = Math.max(190, n * 32);
  const turn = (2 * Math.PI) / n;
  const nodeAngle = (i: number) => -Math.PI / 2 + (i - lead - 0.5) * turn;
  const blocks = steps.map((rx, i) => ({ rx, art: rxs.get(rx.id)!, angle: nodeAngle(i) + turn / 2, side: sideOf(rx) }));

  const reachOut = (left: boolean) => Math.max(0, ...blocks.filter((b) => (left ? Math.cos(b.angle) < -0.2 : Math.cos(b.angle) >= -0.2)).map((b) => Math.abs(Math.cos(b.angle)) * (radius + 24) + b.art.w));
  const nodeW = Math.max(...ids.map((id) => mets.get(id)!.w)) / 2;
  const comp = spec.compartments?.[0];
  const pad = comp ? compartmentPad(comp) + 26 : 26;
  const leftW = Math.max(reachOut(true), radius + nodeW) + pad;
  const cx = leftW;
  const width = leftW + Math.max(reachOut(false), radius + nodeW) + pad;
  const topRoom = blocks[lead].side ? 128 : 74;
  const cy = (comp ? LABEL_STRIP + 16 : 8) + topRoom + radius;
  const on = (angle: number, r = radius): Point => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];

  const boxes = new Map<string, BoxRect>();
  const centred = (id: string, [px, py]: Point) => {
    const { w, h } = mets.get(id)!;
    boxes.set(id, { x: px - w / 2, y: py - h / 2, w, h });
  };
  ids.forEach((id, i) => centred(id, on(nodeAngle(i))));
  const inside = (b: BoxRect, [px, py]: Point, g: number) => px > b.x - g && px < b.x + b.w + g && py > b.y - g && py < b.y + b.h + g;

  let arcs = "";
  let labels = "";
  const placed: BoxRect[] = [];
  blocks.forEach(({ rx, art, angle, side }, i) => {
    const tone = toneFor(rx, lens);
    let a = nodeAngle(i);
    let b = nodeAngle(i) + turn;
    const from = boxes.get(ids[i])!;
    const to = boxes.get(ids[(i + 1) % n])!;
    while (inside(from, on(a), rx.reversible ? GAP : 1)) a += 0.004;
    while (inside(to, on(b), GAP)) b -= 0.004;
    const k = (4 / 3) * Math.tan((b - a) / 4) * radius;
    const [p, q] = [on(a), on(b)];
    arcs += drawPath(`M${f(p[0])},${f(p[1])} C${f(p[0] - k * Math.sin(a))},${f(p[1] + k * Math.cos(a))} ${f(q[0] + k * Math.sin(b))},${f(q[1] - k * Math.cos(b))} ${f(q[0])},${f(q[1])}`, {
      ...tone,
      both: rx.reversible,
      attrs: `data-from="${escXml(ids[i])}" data-to="${escXml(ids[(i + 1) % n])}"`,
    });

    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const anchor = on(angle, radius + 20);
    let box: BoxRect;
    let place: "L" | "R" | "C";
    if (side) {
      // Something joins here: its line takes the middle, so the enzyme name moves to the right of it.
      const joins = rx.from.includes(side);
      const { h, w } = mets.get(side)!;
      const out = on(angle, radius + 74 + (Math.abs(cos) * w + Math.abs(sin) * h) / 2);
      centred(side, out);
      const rim = on(angle, radius + 74);
      const line: Point[] = joins ? [rim, on(angle, radius + 1)] : [on(angle, radius + 1), on(angle, radius + 74 - GAP)];
      arcs += drawLine(line, { ...tone, head: !joins, attrs: joins ? `data-from="${escXml(side)}"` : `data-to="${escXml(side)}"` });
      place = cos < -0.2 ? "L" : "R";
      const c = on(angle, radius + 38);
      box = { x: place === "L" ? c[0] - 14 - art.w : c[0] + 14, y: c[1] - art.h / 2 - (Math.abs(cos) > 0.3 ? 22 * Math.sign(sin || 1) : 0), w: art.w, h: art.h };
    } else if (Math.abs(cos) < 0.25) {
      place = "C";
      box = { x: anchor[0] - art.w / 2, y: sin < 0 ? anchor[1] - art.h : anchor[1], w: art.w, h: art.h };
    } else {
      place = cos < 0 ? "L" : "R";
      box = { x: cos < 0 ? anchor[0] - art.w : anchor[0], y: anchor[1] - art.h / 2, w: art.w, h: art.h };
    }
    placed.push(box);
    labels += drawReaction(art, box, place, lens).svg;

    // Cofactors go inside the ring, joined to their step by short curved arrows
    const { inLines, outLines } = art.cofactors;
    const rowsIn = inLines.length + outLines.length;
    if (rowsIn) {
      const both = inLines.length && outLines.length;
      const flat = Math.abs(cos) < 0.25;
      const opacity = tone.dimmed ? ' opacity="0.32"' : "";
      // With both, what goes in is written before the middle of the step and what comes out after it.
      const write = (list: string[], turnBy: number, colour: string, entering: boolean) => {
        const foot = on(angle + turnBy, radius - 38);
        const touch = on(angle + (both ? 0 : entering ? 0.09 : -0.09), radius - 3);
        const via = on(angle + (both ? turnBy * 0.35 : 0), radius - 14);
        const [p0, p2] = entering ? [foot, touch] : [touch, foot];
        labels += `<path d="M${f(p0[0])},${f(p0[1])} Q${f(via[0])},${f(via[1])} ${f(p2[0])},${f(p2[1])}" fill="none" stroke="${entering ? "#17756c" : "#9a4a12"}" stroke-width="1.9" stroke-linecap="round"${entering ? "" : ' marker-end="url(#pw-arrow-out)"'}${opacity}/>`;
        const c = on(angle + turnBy, radius - 46);
        const anchorTo = flat ? "middle" : cos > 0 ? "end" : "start";
        const first = flat ? (sin > 0 ? c[1] - (list.length - 1) * 16 : c[1] + 10) : c[1] - ((list.length - 1) * 16) / 2 + 4.5;
        list.forEach((l, j) => (labels += `<text x="${f(flat ? c[0] : c[0] - Math.sign(cos) * 2)}" y="${f(first + j * 16)}" text-anchor="${anchorTo}" font-size="13" font-weight="600" fill="${colour}"${opacity}>${escXml(l)}</text>`));
      };
      const off = (both ? 34 : 0) / radius;
      if (inLines.length) write(inLines, -off * 0.55, "#0f5f57", true);
      if (outLines.length) write(outLines, off, "#86400f", false);
    }
  });

  // The middle of the ring says what one turn is worth
  const yieldText = spec.subtitle?.split("·").map((s) => s.trim()).find((s) => /per |yield|net/i.test(s));
  let centre = "";
  if (yieldText && n >= 6) {
    const [head, ...rest] = yieldText.split(": ");
    const items = rest.join(": ").split(/, | (?=\()/).filter(Boolean);
    const top = cy - (items.length * 19) / 2;
    centre = `<text x="${f(cx)}" y="${f(top)}" text-anchor="middle" font-size="12" font-weight="700" fill="#526071">${escXml(head)}</text>` + items.map((t, i) => `<text x="${f(cx)}" y="${f(top + 21 + i * 19)}" text-anchor="middle" font-size="15" font-weight="700" fill="#1f4e79">${escXml(t)}</text>`).join("");
  }

  const all = [...boxes.values(), ...placed];
  if (all.some((p, i) => all.slice(i + 1).some((q) => overlaps(p, q)))) return null;
  const bottom = Math.max(...all.map((b) => b.y + b.h));
  const height = bottom + (comp ? compartmentPad(comp) + 14 : 14);
  let body = "";
  if (comp) body = drawCompartment(comp, { x: 26, y: 6, w: width - 52, h: height - 12 }) + drawCompartmentLabel(comp, 54, 32);
  body += arcs + centre + labels;
  for (const [id, art] of mets) body += drawMetabolite(art, boxes.get(id)!, lens);
  return { ...renderPage(spec, lens, { svg: body, w: width, h: height }, eyebrow), engineUsed: "cycle" };
}

// ---------------------------------------------------------------- Electron transport chain, drawn in its membrane

const ETC_IDS = ["nadh", "fadh2", "coq", "cytc", "h2o", "hgrad", "atp", "heat", "e1", "e2", "e3", "e4", "e5", "e6"];
export const isEtcPlate = (spec: BiochemPathwaySpec) => spec.id === "etc_oxphos" && spec.metabolites.length + spec.reactions.length === ETC_IDS.length && [...spec.metabolites, ...spec.reactions].every((n) => ETC_IDS.includes(n.id));

export function renderEtc(spec: BiochemPathwaySpec, lens: ActiveLens): PathwayRenderResult {
  const { mets, rxs } = measure(spec, lens, { maxW: 144 });
  const W = 1436;
  const rx = (id: string) => spec.reactions.find((r) => r.id === id)!;
  const cardsH = Math.max(0, ...["e1", "e3", "e4", "e5", "e6"].map((id) => rxs.get(id)!.cards.reduce((h, c) => h + c.h + 7, 0)));
  const barY = 44;
  const cardY = barY + 44 + 24;
  const memTop = Math.max(232, cardY + cardsH + 42);
  const memBot = memTop + 74;
  const bottom = memBot + 238;

  // Space, membrane, matrix
  let s = `<rect x="26" y="6" width="${W - 52}" height="${bottom - 6}" rx="24" fill="#eef6fb"/>`;
  s += `<path d="M26,${memBot - 8} H${W - 26} V${bottom - 24} Q${W - 26},${bottom} ${W - 50},${bottom} H50 Q26,${bottom} 26,${bottom - 24} Z" fill="#fff6e6"/>`;
  s += `<g ${`data-box="26 6 ${W - 52} ${bottom - 6}"`} data-compartment="imm"><rect x="26" y="6" width="${W - 52}" height="${bottom - 6}" rx="24" fill="none" stroke="#d98a2b" stroke-width="2"/></g>`;
  let heads = "";
  let tails = "";
  for (let x = 36; x < W - 30; x += 13.1) {
    heads += `M${f(x - 5)},${memTop} a5,5 0 1,0 10,0 a5,5 0 1,0 -10,0 M${f(x - 5)},${memBot} a5,5 0 1,0 10,0 a5,5 0 1,0 -10,0 `;
    tails += `M${f(x - 2)},${memTop + 6} v26 M${f(x + 2)},${memTop + 6} v26 M${f(x - 2)},${memBot - 6} v-26 M${f(x + 2)},${memBot - 6} v-26 `;
  }
  s += `<rect x="27" y="${memTop - 6}" width="${W - 54}" height="${memBot - memTop + 12}" fill="#fdebc8"/><path d="${tails}" stroke="#e8c07a" stroke-width="1.5" stroke-linecap="round" fill="none"/><path d="${heads}" fill="#d99a3d"/>`;
  s += `<text x="50" y="32" font-size="12.5" font-weight="800" letter-spacing="0.8" fill="#1f5688">INTERMEMBRANE SPACE</text>`;
  s += `<text x="50" y="${bottom - 16}" font-size="12.5" font-weight="800" letter-spacing="0.8" fill="#8a4b08">MITOCHONDRIAL MATRIX</text>`;

  // Complexes: rounded proteins sitting in the membrane
  const X = { e1: 142, e2: 304, coq: 448, e3: 606, cytc: 766, e4: 926, e6: 1096, e5: 1270 };
  const shape: Record<string, BoxRect> = {
    e1: { x: X.e1 - 66, y: memTop - 22, w: 132, h: 150 },
    e2: { x: X.e2 - 58, y: memTop + 22, w: 116, h: 106 },
    e3: { x: X.e3 - 66, y: memTop - 22, w: 132, h: 130 },
    e4: { x: X.e4 - 66, y: memTop - 22, w: 132, h: 130 },
    e5: { x: X.e5 - 72, y: memBot + 26, w: 144, h: 82 },
    e6: { x: X.e6 - 52, y: memTop - 14, w: 104, h: memBot - memTop + 28 },
  };
  const fills: Record<string, string> = { e1: "#35679a", e2: "#5c7fa3", e3: "#35679a", e4: "#35679a", e5: "#b0600c", e6: "#23875a" };
  const boxes = new Map<string, BoxRect>();
  const centre = (id: string, x: number, y: number) => {
    const { w, h } = mets.get(id)!;
    boxes.set(id, { x: x - w / 2, y: y - h / 2, w, h });
  };
  boxes.set("hgrad", { x: 60, y: barY, w: W - 120, h: 40 });
  centre("coq", X.coq, memTop + 52);
  centre("cytc", X.cytc, memTop - 18);
  const low = memBot + 156;
  centre("nadh", X.e1, low);
  centre("fadh2", X.e2, low);
  centre("h2o", X.e4, low);
  centre("atp", X.e5, low + 26);
  centre("heat", X.e6, low);
  const box = (id: string) => boxes.get(id)!;

  let proteins = "";
  let lines = "";
  let cards = "";
  {
    const st = shape.e5;
    // ATP synthase: rotor in the membrane, stalk, head in the matrix
    const e = toneFor(rx("e5"), lens);
    proteins += `<g${e.dimmed ? ' opacity="0.32"' : ""}><rect x="${X.e5 - 34}" y="${memTop - 14}" width="68" height="${memBot - memTop + 24}" rx="16" fill="#cf7d24"/><path d="M${X.e5 - 17},${memTop - 6} v${memBot - memTop + 8} M${X.e5 + 17},${memTop - 6} v${memBot - memTop + 8}" stroke="#ffffff" stroke-opacity="0.35" stroke-width="2"/><rect x="${X.e5 - 10}" y="${memBot + 4}" width="20" height="${st.y - memBot}" fill="#cf7d24"/></g>`;
  }
  spec.reactions.forEach((r) => {
    const b = shape[r.id];
    const art = rxs.get(r.id)!;
    const tone = toneFor(r, lens);
    const dim = tone.dimmed ? ' opacity="0.32"' : "";
    const [head, ...detail] = art.name.lines.map((l) => l.map((run) => run.text).join("")).join(" ").split(/ \(|\)$| · /);
    const text = [...wrapLines(head, b.w - 14, 15, true).map((t) => ({ t, big: true })), ...detail.filter(Boolean).flatMap((d) => wrapLines(d, b.w - 14, 12.5)).map((t) => ({ t, big: false }))];
    const h = text.reduce((sum, l) => sum + (l.big ? 18 : 15.5), 0);
    let ty = b.y + (b.h - h) / 2;
    proteins += `<g data-box="${b.x} ${b.y} ${b.w} ${b.h}" data-reaction="${escXml(r.id)}"${dim}>`;
    if (tone.tone === "focus") proteins += `<rect x="${b.x - 5}" y="${b.y - 5}" width="${b.w + 10}" height="${b.h + 10}" rx="31" fill="none" stroke="#f59e0b" stroke-width="3.5"/>`;
    proteins += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="26" fill="${fills[r.id]}"/><path d="M${b.x + 14},${b.y + 24} Q${b.x + 16},${b.y + 11} ${b.x + 32},${b.y + 9}" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="3" stroke-linecap="round"/>`;
    for (const l of text) {
      proteins += `<text x="${b.x + b.w / 2}" y="${f(ty + (l.big ? 14.5 : 12))}" text-anchor="middle" font-size="${l.big ? 15 : 12.5}" font-weight="${l.big ? 800 : 500}" fill="#ffffff">${escXml(l.t)}</text>`;
      ty += l.big ? 18 : 15.5;
    }
    proteins += "</g>";
    if (r.rateLimiting) proteins += `<rect x="${b.x + b.w / 2 - 50}" y="${b.y - 9}" width="100" height="17" rx="8.5" fill="#ffffff" stroke="#c2690a" stroke-width="1.4"/><text x="${b.x + b.w / 2}" y="${b.y + 3.4}" text-anchor="middle" font-size="10" font-weight="800" letter-spacing="0.6" fill="#8a4704">RATE-LIMITING</text>`;

    // Drug cards hang in the intermembrane space, to the right of the proton arrow, and block the complex below
    if (art.cards.length) {
      const target = r.id === "e5" ? memTop - 14 : b.y;
      const single = r.id === "e5" || r.id === "e6"; // one proton arrow, down the middle
      const cx = b.x + b.w / 2 + (single ? 48 : 24);
      const cw = Math.max(...art.cards.map((c) => c.w));
      const x = Math.min(cx - 32, W - 40 - cw);
      const total = art.cards.reduce((sum, c) => sum + c.h + 7, -7);
      const only: ReactionArt = { ...art, name: { ...art.name, w: 0, h: 0, lines: [], note: [] }, beside: false, w: cw, h: total, rx: { ...r, rateLimiting: false } };
      const drawn = drawReaction(only, { x, y: cardY - 5, w: cw, h: total }, "R", lens).svg;
      cards += drawn.slice(drawn.indexOf("</g>") + 4);
      const lx = single ? b.x + b.w / 2 + 26 : cx;
      lines += drawLine([[lx, cardY + total + 1], [lx, target - 5]], { tone: art.cards[0].kind, dimmed: tone.dimmed });
    }
  });

  // Electrons: NADH/FADH₂ → I/II → CoQ → III → cyt c → IV → O₂
  const e = (pts: Point[], id: string, attrs: string, head = true) => {
    const t = toneFor(rx(id), lens);
    lines += drawPath(roundedPath(pts, 12), { tone: t.tone === "focus" ? "focus" : "electron", dimmed: t.dimmed, head, attrs });
  };
  const coq = box("coq");
  const cytc = box("cytc");
  e([[X.e1, box("nadh").y - 1], [X.e1, shape.e1.y + shape.e1.h + GAP]], "e1", 'data-from="nadh"');
  e([[shape.e1.x + shape.e1.w + 1, memTop + 9], [X.coq, memTop + 9], [X.coq, coq.y - GAP]], "e1", 'data-to="coq"');
  e([[X.e2, box("fadh2").y - 1], [X.e2, shape.e2.y + shape.e2.h + GAP]], "e2", 'data-from="fadh2"');
  e([[shape.e2.x + shape.e2.w + 1, coq.y + coq.h / 2], [coq.x - GAP, coq.y + coq.h / 2]], "e2", 'data-to="coq"');
  e([[coq.x + coq.w + 1, coq.y + coq.h / 2], [shape.e3.x - GAP, coq.y + coq.h / 2]], "e3", 'data-from="coq"');
  e([[shape.e3.x + shape.e3.w + 1, memTop - 4], [cytc.x - GAP, memTop - 4]], "e3", 'data-to="cytc"');
  e([[cytc.x + cytc.w + 1, memTop - 4], [shape.e4.x - GAP, memTop - 4]], "e4", 'data-from="cytc"');
  e([[X.e4, shape.e4.y + shape.e4.h + 1], [X.e4, box("h2o").y - GAP]], "e4", 'data-to="h2o"');

  // Protons: pumped up by I, III and IV, and back down through ATP synthase
  const pump = (id: "e1" | "e3" | "e4") => {
    const t = toneFor(rx(id), lens);
    const x = X[id] - 40;
    lines += drawLine([[x, shape[id].y - 1], [x, barY + 40 + GAP]], { tone: t.tone === "focus" ? "focus" : "proton", dimmed: t.dimmed, attrs: 'data-to="hgrad"' });
    lines += `<g${t.dimmed ? ' opacity="0.32"' : ""}><circle cx="${x}" cy="${f((shape[id].y + barY + 40) / 2 + 6)}" r="13" fill="#fff3e4" stroke="#d2691e" stroke-width="1.6"/><text x="${x}" y="${f((shape[id].y + barY + 40) / 2 + 10.4)}" text-anchor="middle" font-size="12" font-weight="800" fill="#8a4704">H⁺</text></g>`;
  };
  pump("e1");
  pump("e3");
  pump("e4");
  const v = toneFor(rx("e5"), lens);
  lines += drawLine([[X.e5, barY + 41], [X.e5, memTop - 14 - GAP]], { tone: v.tone === "focus" ? "focus" : "proton", dimmed: v.dimmed, attrs: 'data-from="hgrad"' });
  lines += drawLine([[X.e5, shape.e5.y + shape.e5.h + 1], [X.e5, box("atp").y - GAP]], { tone: v.tone, dimmed: v.dimmed, attrs: 'data-to="atp"' });

  const leak = toneFor(rx("e6"), lens);
  lines += drawLine([[X.e6, barY + 41], [X.e6, shape.e6.y - GAP]], { tone: leak.tone === "focus" ? "focus" : "proton", dimmed: leak.dimmed, attrs: 'data-from="hgrad"' });
  lines += drawLine([[X.e6, shape.e6.y + shape.e6.h + 1], [X.e6, box("heat").y - GAP]], { tone: leak.tone, dimmed: leak.dimmed, attrs: 'data-to="heat"' });

  let metabolites = "";
  for (const [id, art] of mets) metabolites += drawMetabolite(art, box(id), lens);
  const key = `<g font-size="13" font-weight="600">${drawPath(`M${X.e3 - 70},${bottom - 42} h30`, { tone: "electron" })}<text x="${X.e3 - 32}" y="${bottom - 37.5}" fill="#17588f">Electrons</text>${drawPath(`M${X.e3 - 70},${bottom - 18} h30`, { tone: "proton" })}<text x="${X.e3 - 32}" y="${bottom - 13.5}" fill="#8a4704">Protons (H⁺)</text></g>`;
  return { ...renderPage(spec, lens, { svg: s + lines + proteins + cards + metabolites + key, w: W, h: bottom + 8 }, "BIOCHEMISTRY  ·  INNER MITOCHONDRIAL MEMBRANE"), engineUsed: "layered_sync" };
}
