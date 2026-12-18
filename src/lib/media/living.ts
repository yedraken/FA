import {detailFrame,intersection,nearestOnPath,samples,closedForm} from "./spatialRepair"
// Geometry is independent of medical vocabulary. Children live in the parent's frame.
import { settings, type Settings } from "./diagramQuality";
import { arrange } from "./labelLayout";
export type Point = [number, number];
export const forms = [
  "contour",
  "tube",
  "layer",
  "branch","plexus","fenestrated","epithelium",
  "repeat",
  "taper",
  "membrane",
  "section",
  "inset",
] as const;
export const layers = ["Structure", "Region", "Process", "Drug", "Pathology", "Clinical"] as const;
export const relations = [
  "inside",
  "surrounds",
  "branches",
  "continues",
  "along",
  "traverses",
  "attaches",
  "inhibits",
  "magnifies",
] as const;
export type Part = {
  id: string;
  name: string;
  form: (typeof forms)[number];
  layer: (typeof layers)[number];
  parent: string;
  relation: (typeof relations)[number];
  target: string;
  points: Point[];
  width: number;
  endWidth: number;
  count: number;
  fact: string;
  cue: string;
  prediction: string;
  outcome: string;
  uncertain: boolean;
};
export type Living = { options?: Settings; title: string; parts: Part[]; aspect: number; source: string };
const clamp = (x: number, l: number, h: number) => Math.max(l, Math.min(h, x));
const number = (x: unknown, d: number, l: number, h: number) =>
  typeof x === "number" && Number.isFinite(x) ? clamp(x, l, h) : d;
const str = (x: unknown, n = 80) =>
  typeof x === "string"
    ? x
        .trim()
        .replace(/[\u0000-\u001f]/g, " ")
        .slice(0, n)
    : "";
const pick = <T extends string>(a: readonly T[], x: unknown) => a.find((v) => v === x) ?? a[0];
export function parseLiving(value: unknown): Living {
  if (!value || typeof value !== "object") throw Error("Missing structure plan");
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.parts) || !v.parts.length || v.parts.length > 64)
    throw Error("Use 1–64 structures per panel.");
  const ids = new Set<string>();
  const parts = v.parts.map((raw): Part => {
    const r = raw as Record<string, unknown>,
      id = str(r?.id),
      name = str(r?.name, 52);
    if (
      !name ||
      !id ||
      ids.has(id) ||
      !Array.isArray(r.points) ||
      r.points.length < 2 ||
      r.points.length > 64
    )
      throw Error("Each named part needs a unique ID and 2–64 landmarks.");
    ids.add(id);
    const points = r.points.map((p): Point => {
      if (!Array.isArray(p) || p.length !== 2 || p.some((x) => !Number.isFinite(x) || x < 0 || x > 1000))
        throw Error("Landmarks must be [x,y] in 0–1000.");
      return [p[0], p[1]];
    });
    const width = number(r.width, 16, 2, 140);
    const form = pick(forms, r.form);
    if (["contour", "section", "inset", "layer"].includes(form) && points.length < 3)
      throw Error("A boundary needs at least three points.");
    return {
      id,
      name,
      form,
      points,
      parent: str(r.parent),
      relation: pick(relations, r.relation),
      target: str(r.target),
      layer: pick(layers, r.layer),
      width,
      endWidth: number(r.endWidth, width, 2, 140),
      count: Math.round(number(r.count, 5, 2, 24)),
      fact: str(r.fact, 320),
      cue: str(r.cue, 120),
      prediction: str(r.prediction, 150),
      outcome: str(r.outcome, 180),
      uncertain: !!r.uncertain || name.includes("?"),
    };
  });
  const seen = new Set<string>();
  for (const p of parts) {
    if (p.parent && !seen.has(p.parent)) throw Error("Place containers before their children.");
    if (p.target && (!ids.has(p.target) || p.target === p.id))
      throw Error("Unknown or circular connection on " + p.name);
    seen.add(p.id);
  }
  return {
    parts,
    ...(v.options ? { options: settings(v.options) } : {}),
    title: str(v.title, 120) || "Structure study",
    aspect: number(v.aspect, 1, 0.35, 3),
    source: str(v.source, 240),
  };
}
export const escapeXml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
const mid = ([x, y]: Point, [a, b]: Point): Point => [(x + a) / 2, (y + b) / 2];
const xy = (p: Point) => p.map((x) => +x.toFixed(2)).join(",");
export function geometry(s: Living) {
  const map = new Map<string, Point[]>(),
    issues: string[] = [];
  const byId=new Map(s.parts.map(p=>[p.id,p]))
  const panels=s.parts.filter(p=>p.form==="inset"&&p.relation==="magnifies"&&!p.parent)
  const visiting=new Set<string>()
  function resolve(p:Part):void{
    if(map.has(p.id))return
    if(visiting.has(p.id)){issues.push("Circular dependency · "+p.name);return}
    visiting.add(p.id)
    for(const id of [p.parent,p.target]){
      const dependency=byId.get(id)
      if(dependency)resolve(dependency)
    }
    visiting.delete(p.id)
    const box = map.get(p.parent);
    const scale = (v: number, i: number) => {
      if (!box) return v * (i ? 1 : s.aspect);
      const vals = box.map((q) => q[i]);
      return Math.min(...vals) + (v * (Math.max(...vals) - Math.min(...vals))) / 1000;
    };
    const pts = p.points.map(([x, y]): Point => [scale(x, 0), scale(y, 1)]);
    if (pts.every((q) => xy(q) === xy(pts[0]))) issues.push("Collapsed shape · " + p.name);
    if (p.uncertain) issues.push("Verify · " + p.name);
    if (["branches", "continues", "attaches", "inhibits", "magnifies"].includes(p.relation) && !p.target)
      issues.push("Missing connection · " + p.name);
    const panel=panels.indexOf(p)
    map.set(p.id,panel<0?pts:detailFrame(panel,s.aspect));
    const t = map.get(p.target),
      a = map.get(p.id)!;
    if (t) {
      const closed=closedForm(byId.get(p.target)!)
      const nearest = (q: Point)=>nearestOnPath(q,samples(t,closed),closed)
      if (p.relation === "continues") a[0] = t[t.length - 1];
      if (["branches", "attaches"].includes(p.relation)) a[0] = nearest(a[0]);
      if (p.relation === "inhibits") a[a.length - 1] = nearest(a[a.length - 1]);
    }
    // A repeated row can follow an existing centreline. A surrounding layer
    // expands the target contour radially, retaining the target's landmarks.
    if (t && p.relation === "along" && p.form === "repeat")
      map.set(
        p.id,
        t.map((q) => [...q] as Point),
      );
    if (t && p.relation === "surrounds" && p.form === "layer") {
      const cx = t.reduce((sum, q) => sum + q[0], 0) / t.length,
        cy = t.reduce((sum, q) => sum + q[1], 0) / t.length;
      map.set(
        p.id,
        t.map(([x, y]): Point => {
          const r = Math.hypot(x - cx, y - cy) || 1;
          return [x + ((x - cx) * p.width * 0.5) / r, y + ((y - cy) * p.width * 0.5) / r];
        }),
      );
    }
    if (["contour", "section", "layer", "inset"].includes(p.form)) {
      if(intersection(map.get(p.id)!)||intersection(samples(map.get(p.id)!,true)))
        issues.push("Crossed boundary · " + p.name);
    }
    const b = map.get(p.parent);
    if (
      b &&
      p.relation === "inside" &&
      a.some(([x, y]) => {
        let inside = false;
        b.forEach(([u, v], i) => {
          const [h, k] = b[(i + 1) % b.length];
          if (v > y !== k > y && x < ((h - u) * (y - v)) / (k - v) + u) inside = !inside;
        });
        return !inside;
      })
    )
      issues.push("Check containment · " + p.name);
  }
  s.parts.forEach(resolve)
  return { map, issues };
}
function path(a: Point[], closed = false) {
  if (a.length === 2) return "M" + xy(a[0]) + " L" + xy(a[1]);
  let d = "M" + xy(closed ? mid(a.at(-1)!, a[0]) : a[0]);
  for (let i = closed ? 0 : 1; i < a.length - (closed ? 0 : 1); i++)
    d += " Q" + xy(a[i]) + " " + xy(mid(a[i], a[(i + 1) % a.length]));
  return d + (closed ? " Z" : " L" + xy(a.at(-1)!));
}
function sample(a: Point[], t: number) {
  const lengths = a.slice(1).map(([x, y], i) => Math.hypot(x - a[i][0], y - a[i][1]));
  let d = t * lengths.reduce((x, y) => x + y, 0),
    i = 0;
  while (i < lengths.length - 1 && d > lengths[i]) d -= lengths[i++];
  const [x, y] = a[i],
    dx = a[i + 1][0] - x,
    dy = a[i + 1][1] - y,
    len = lengths[i] || 1;
  return { x: x + (dx * d) / len, y: y + (dy * d) / len, nx: -dy / len, ny: dx / len };
}
function draw(p: Part, a: Point[], color: string) {
  const stroke = (d: string, w: number, fill = "none") =>
    '<path d="' +
    d +
    '" stroke="' +
    color +
    '" stroke-width="' +
    w +
    '" fill="' +
    fill +
    '" fill-opacity=".24"/>';
  if(p.form==="plexus"){
    // Parallel beds branch from a common inlet and rejoin at the outlet.
    const count=Math.max(2,Math.min(p.count,8))
    return Array.from({length:count},(_,i)=>{
      const offset=(i/(count-1)-.5)*p.width
      const track=Array.from({length:33},(_,j):Point=>{
        const t=j/32,{x,y,nx,ny}=sample(a,t)
        const bend=Math.sin(Math.PI*t)*(offset+p.width*.07*Math.sin(t*Math.PI*6+i))
        return [x+nx*bend,y+ny*bend]
      })
      return stroke(path(track),Math.max(2,p.width/(count*3)))
    }).join("")
  }
  if(p.form==="epithelium"||p.form==="fenestrated"){
    return Array.from({length:p.count},(_,i)=>{
      const gap=p.form==="epithelium"?.025:.14
      const start=sample(a,(i+gap)/p.count),end=sample(a,(i+1-gap)/p.count)
      const shift=(q:typeof start,w:number):Point=>[q.x+q.nx*w,q.y+q.ny*w]
      const w=p.width/2
      const outline=[shift(start,-w),shift(end,-w),shift(end,w),shift(start,w)]
      const centre=sample(a,(i+.5)/p.count)
      return stroke("M"+outline.map(xy).join(" L")+" Z",2,color)+(p.form==="epithelium"?`<circle cx="${centre.x}" cy="${centre.y}" r="${Math.min(7,w*.35)}" fill="${color}"/>`:"")
    }).join("")
  }
  if (p.form === "repeat")
    return Array.from({ length: p.count }, (_, i) => {
      const { x, y, nx, ny } = sample(a, (i + 0.5) / p.count),
        w = p.width;
      return stroke(
        "M" +
          xy([x - (ny * w) / 3, y + (nx * w) / 3]) +
          " L" +
          xy([x + nx * w, y + ny * w]) +
          " L" +
          xy([x + (ny * w) / 3, y - (nx * w) / 3]) +
          "Z",
        3,
        color,
      );
    }).join("");
  if (p.form === "membrane" || p.form === "layer")
    return (
      stroke(path(a, p.form === "layer"), p.width) +
      '<path d="' +
      path(a, p.form === "layer") +
      '" fill="none" stroke="white" stroke-width="' +
      p.width * 0.56 +
      '"/>'
    );
  if(p.form==="inset"&&p.relation==="magnifies")return stroke("M"+a.map(xy).join(" L")+"Z",4)
  if (["contour", "section", "inset"].includes(p.form)) return stroke(path(a, true), 4, color);
  if (p.width === p.endWidth && p.form !== "taper") return stroke(path(a), p.width);
  const side = (sign: number) =>
    Array.from({ length: 41 }, (_, i): Point => {
      const t = i / 40,
        { x, y, nx, ny } = sample(a, t),
        w = (sign * (p.width * (1 - t) + (p.form === "taper" ? 2 : p.endWidth) * t)) / 2;
      return [x + nx * w, y + ny * w];
    });
  return stroke(path([...side(1), ...side(-1).reverse()], true), 3, color);
}
export type View = {
  visible?: readonly string[];
  focus?: string;
  labels?: boolean;
  reference?: string;
  handles?: string;
  mobile?: boolean;
};
export function renderLiving(s: Living, v: View = {}) {
  const { map } = geometry(s),
    width = 1000 * s.aspect;
  const parts = s.parts.filter((p) => !v.visible || v.visible.includes(p.layer));
  const options = settings(s.options);
  const labels = v.labels !== false && options.annotations !== "None";
  const anchor = (p: Part): Point => {
    const a = map.get(p.id)!,
      i = Math.floor(a.length / 2);
    if (a.length === 2) return mid(a[0], a[1]);
    if (p.form === "repeat") {
      const { x, y } = sample(a, (Math.floor(p.count / 2) + 0.5) / p.count);
      return [x, y];
    }
    return mid(mid(a[i - 1], a[i]), mid(a[i], a[(i + 1) % a.length]));
  };
  const points = (v.handles ? s.parts : parts).flatMap((p) => map.get(p.id)!);
  if (!points.length || v.reference || v.handles) points.push([0, 0], [width, 1000]);
  const pad = Math.max(44, ...parts.map((p) => Math.max(p.width, p.endWidth) + 8));
  const axis = [0, 1].map((i) => points.map((q) => q[i]));
  const x = Math.min(...axis[0]) - pad,
    y = Math.min(...axis[1]) - pad;
  const bounds = {
    x,
    y,
    w: Math.max(180, Math.max(...axis[0]) + pad - x),
    h: Math.max(180, Math.max(...axis[1]) + pad - y),
  };
  const annotated = options.annotations === "Essential" ? parts.slice(0, 6) : parts;
  const layout = arrange(
    bounds,
    labels ? annotated.map((p) => ({ at: anchor(p), name: p.name, id: s.parts.indexOf(p) })) : [],
    options.canvas === "Auto" && v.mobile ? "Mobile" : options.canvas,
    escapeXml,
  );
  const palette =
    options.appearance === "Minimal"
      ? ["#293d54", "#597186", "#24455e", "#5e4666", "#873e45", "#425b70"]
      : options.appearance === "Clinical"
        ? ["#964e57", "#b56d49", "#245593", "#7b409b", "#b42337", "#445368"]
        : ["#22599a", "#008477", "#7744b1", "#b51b44", "#ad4f08", "#38465d"];

  const body = parts
    .map((p) => {
      const a = map.get(p.id)!,
        color = v.focus === p.id ? "#e34a15" : palette[layers.indexOf(p.layer)];
      let content = draw(p, a, color);
      if (options.appearance === "Hand-drawn")
        content += '<g opacity=".28" transform="translate(2 -2)">' + draw(p, a, color) + "</g>";
      if (p.relation === "inhibits") {
        const { x, y, nx, ny } = sample(a, 1);
        content +=
          '<path stroke="' +
          color +
          '" stroke-width="7" d="M' +
          xy([x - nx * 18, y - ny * 18]) +
          " L" +
          xy([x + nx * 18, y + ny * 18]) +
          '"/>';
      }
      if (p.relation === "magnifies" && map.has(p.target))
        content +=
          '<path fill="none" stroke="' +
          color +
          '" stroke-width="3" stroke-dasharray="8 6" d="M' +
          xy(anchor(s.parts.find(q=>q.id===p.target)!)) +
          " L" +
          xy(a[0]) +
          '"/>';
      if (v.focus === p.id)
        content +=
          '<circle cx="' +
          anchor(p)[0] +
          '" cy="' +
          anchor(p)[1] +
          '" r="30" fill="none" stroke="#e34a15" stroke-width="6"/>';
      return (
        '<g data-part="' +
        s.parts.indexOf(p) +
        '" opacity="' +
        (v.focus && v.focus !== p.id ? 0.46 : 1) +
        '">' +
        content +
        "</g>"
      );
    })
    .join("");
  const notes = layout.markup;
  const handles =
    v.handles && map.has(v.handles)
      ? map
          .get(v.handles)!
          .map(
            (q, i) =>
              '<circle data-handle="' +
              i +
              '" cx="' +
              q[0] +
              '" cy="' +
              q[1] +
              '" r="22" fill="#fff" stroke="#075985" stroke-width="6"/>',
          )
          .join("")
      : "";
  const bg =
    v.reference && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(v.reference)
      ? '<image href="' + v.reference + '" width="' + width + '" height="1000" preserveAspectRatio="none"/>'
      : "";
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
    layout.viewBox +
    '" stroke-linejoin="round" stroke-linecap="round"><rect x="' +
    layout.viewBox.split(" ")[0] +
    '" y="' +
    layout.viewBox.split(" ")[1] +
    '" width="100%" height="100%" fill="white"/>' +
    bg +
    body +
    notes +
    handles +
    "</svg>"
  );
}
export function signature(s: Living) {
  return s.parts.map((p) => [
    p.form,
    p.relation,
    p.parent ? s.parts.findIndex((q) => q.id === p.parent) : -1,
    p.points,
    p.width,
    p.count,
  ]);
}
export function exercises(s: Living) {
  return s.parts
    .filter((p) => !p.uncertain)
    .flatMap((p) => {
      const diagram =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(renderLiving(s, { labels: false, focus: p.id }));
      const base = { diagram, back: p.name, mechanismPearl: p.fact, tags: ["structure", p.id] };
      const a: (typeof base & { front: string; locate?: { scene: Living; target: string } })[] = [
        { ...base, front: "Identify the highlighted structure." },
      ];
      if (s.parts.length > 1)
        a.push({
          ...base,
          front: "Locate " + p.name + " on the diagram.",
          back: "Look for the highlighted " + p.name + ".",
          diagram:
            "data:image/svg+xml;charset=utf-8," + encodeURIComponent(renderLiving(s, { labels: false })),
          locate: { scene: s, target: p.id },
        });
      if (p.prediction && p.outcome) a.push({ ...base, front: p.prediction, back: p.outcome });
      const target = s.parts.find((t) => t.id === p.target && !t.uncertain);
      if (target && ["continues", "branches", "inhibits"].includes(p.relation))
        a.push({
          ...base,
          front:
            p.relation === "inhibits"
              ? "What does " + p.name + " inhibit?"
              : p.relation === "branches"
                ? "What does " + p.name + " branch from?"
                : "Which structure comes immediately before " + p.name + "?",
          back: target.name,
          diagram: "",
        });
      if (p.cue && !p.cue.toLowerCase().includes(p.name.toLowerCase()))
        a.push({ ...base, diagram: "", front: p.cue });
      return a;
    });
}
export function locatedDiagram(item: { scene: Living; target: string }, fallback?: string) {
  try {
    return (
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(renderLiving(parseLiving(item.scene), { labels: false, focus: item.target }))
    );
  } catch {
    return fallback;
  }
}
export function reposition(scene: Living, id: string, index: number, world: Point): Living {
  const part = scene.parts.find((p) => p.id === id);
  if (!part || !part.points[index]) return scene;
  const parent = geometry(scene).map.get(part.parent);
  const local = world.map((val, i) => {
    const a = parent?.map((p) => p[i]) ?? [0, i ? 1000 : 1000 * scene.aspect];
    return clamp(
      Math.round(((val - Math.min(...a)) * 1000) / Math.max(0.001, Math.max(...a) - Math.min(...a))),
      0,
      1000,
    );
  }) as Point;
  return {
    ...scene,
    parts: scene.parts.map((p) =>
      p === part ? { ...p, points: p.points.map((q, i) => (i === index ? local : q)) } : p,
    ),
  };
}
