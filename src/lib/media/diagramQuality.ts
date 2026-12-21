import type { Living } from "./living";
import type { DiagramScene } from "./svgScene";
import type { MediaItem } from "../types";
export const controls = {
  detail: ["Essential", "Standard", "Comprehensive"],
  appearance: ["Textbook", "Minimal", "Clinical", "Hand-drawn"],
  view: ["Auto", "External", "Cross-section", "Microscopic"],
  annotations: ["None", "Essential", "Complete"],
  canvas: ["Auto", "Landscape", "Portrait", "Mobile"],
  accuracy: ["Auto", "Fast", "Verified", "Reference-guided"],
} as const;
export type Settings = { [K in keyof typeof controls]: (typeof controls)[K][number] } & { clinical: boolean };
export const defaults: Settings = {
  detail: "Standard",
  appearance: "Textbook",
  view: "Auto",
  annotations: "Complete",
  canvas: "Auto",
  accuracy: "Auto",
  clinical: false,
};
export function settings(value: unknown): Settings {
  const out = { ...defaults };
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    for (const [key, values] of Object.entries(controls))
      if (values.some((x) => x === v[key])) Object.assign(out, { [key]: v[key] });
    out.clinical = v.clinical === true;
  }
  return out;
}
export function brief(o: Settings, kind: "anatomy" | "pathway" | "structured" = "anatomy") {
  const isPathway = kind === "pathway";
  const isStructured = kind === "structured";
  return [
    o.detail +
      " detail, " +
      { Essential: "up to 6", Standard: "up to 12", Comprehensive: "up to 24" }[o.detail] +
      " primary elements.",
    isPathway ? "First Aid biochemical pathway schematic." : o.appearance + " illustration.",
    isPathway || isStructured
      ? ""
      : o.view === "Auto"
        ? "Choose an informative view."
        : o.view + " view.",
    o.annotations + " visible annotations. Preserve internal names for editing.",
    o.canvas + " layout.",
    isPathway
      ? "Include compartments, rate-limiting enzymes, key cofactors, and canonical allosteric/drug/deficiency blocks."
      : o.clinical
        ? "Include relevant clinical correlations when supported."
        : "Omit extra clinical correlations, pathology, drugs or obstructions unless specifically requested.",
    "Only connect named endpoints. Check direction, missing intermediate structures and physical continuity. Never use an inhibitory bar for normal flow. Omit unsupported arrows.",
  ]
    .filter(Boolean)
    .join(" ");
}
const tokens = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
export function bestReference(prompt: string, items: MediaItem[]) {
  const terms = [...tokens(prompt)].filter(
    (t) =>
      !/^(draw|show|anatomy|anatomical|with|and|the|structure|diagram|labelled|labeled|image|view|illustration|cross|section|please|internal|external|parts|layers|normal|human)$/.test(
        t,
      ),
  );
  if (!terms.length) return;
  return items
    .filter(
      (m) =>
        !m.needsLabel &&
        m.origin !== "generated_graph" &&
        m.usage !== "exhibit" &&
        ["diagram", "anatomy", "histology"].includes(m.kind),
    )
    .map((item) => {
      const title = tokens(item.title),
        all = tokens([item.title, ...item.tags].join(" "));
      const matches = terms.filter((t) => all.has(t)).length;
      return {
        item,
        score:
          matches / terms.length >= 0.7 && terms.some((t) => title.has(t))
            ? matches * 10 + Number(item.origin === "fa_pdf")
            : 0,
      };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)[0]?.item;
}
const intervention =
  /\b(inhibit\w*|block\w*|obstruct\w*|drug\w*|antagonis\w*|pharmac\w*|treat\w*|feedback|suppres\w*|diuretic\w*)\b/i;
const biochemRequest =
  /\b(pathway|cycle|synthesis|metabolism|glycolysis|gluconeogenesis|porphyria|heme|urea|tca|krebs|ketogenesis|steroidogenesis|shunt|oxidation|cascade|enzyme|allosteric|biochem\w*|deficienc\w*)\b/i;
const BIOCHEM_ROLES = new Set(["substrate", "intermediate", "product", "enzyme", "ratelimiting", "cofactor", "toxin", "disease", "deficiency"]);
function isBiochemScene(scene: DiagramScene, request: string): boolean {
  if (biochemRequest.test(request)) return true;
  return scene.nodes.some((n) => !!n.role && BIOCHEM_ROLES.has(n.role));
}
export function graphFlags(scene: DiagramScene, request: string) {
  const ids = new Set([...scene.nodes, ...scene.edges].map((n) => n.id));
  const allowInhibition = intervention.test(request) || isBiochemScene(scene, request);
  const flags: string[] = [];
  for (const e of scene.edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to || e.id === e.from || e.id === e.to)
      flags.push("Invalid connection " + e.id);
    if ((e.type === "inhibit" || e.sign === "-") && !allowInhibition)
      flags.push("Check unrequested inhibition " + e.from + " → " + e.to);
  }
  return flags;
}
export function quality(s: Living, request: string, issues: string[]) {
  const flags = [...issues],
    byId = new Map(s.parts.map((p) => [p.id, p]));
  const names = new Set<string>();
  for (const p of s.parts) {
    if (p.relation === "inhibits" && !intervention.test(request))
      flags.push("Unrequested inhibition · " + p.name);
    if (p.target && ["continues", "branches"].includes(p.relation)) {
      const chain = new Set([p.id]);
      let next = byId.get(p.target);
      while (next) {
        if (chain.has(next.id)) {
          flags.push("Check circular connection · " + p.name);
          break;
        }
        chain.add(next.id);
        if (!["continues", "branches"].includes(next.relation)) break;
        next = byId.get(next.target);
      }
    }
    const key = JSON.stringify([p.parent, p.form, p.points]);
    if (names.has(key)) flags.push("Coincident geometry · " + p.name);
    names.add(key);
    if (["section", "contour", "inset"].includes(p.form)) {
      const area =
        Math.abs(
          p.points.reduce((n, [x, y], i) => {
            const [a, b] = p.points[(i + 1) % p.points.length];
            return n + x * b - y * a;
          }, 0),
        ) / 2;
      if (area < 100) flags.push("Degenerate outline · " + p.name);
    }
  }
  const points = s.parts.filter((p) => !p.parent).flatMap((p) => p.points);
  const extent = (i: number) => Math.max(...points.map((p) => p[i])) - Math.min(...points.map((p) => p[i]));
  const coverage = (extent(0) * extent(1)) / 1e6;
  const balance = Math.abs(
    (Math.max(...points.map((p) => p[0])) + Math.min(...points.map((p) => p[0]))) / 1000 - 1,
  );
  const score = Math.max(
    0,
    Math.round(100 - 18 * flags.length - 15 * balance - 30 * Math.max(0, 0.5 - coverage)),
  );
  return { score, flags: [...new Set(flags)] };
}
export const reasons = [
  "Wrong connection",
  "Unrecognisable shape",
  "Crowded labels",
  "Too much detail",
  "Missing structure",
] as const;
type Vote = { key: string; reason: string; shape: string };
const storageKey = "fa:diagram-feedback:1";
function key(topic: string) {
  return [...tokens(topic)].sort().join(" ");
}
function history(): Vote[] {
  try {
    const x = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(x)
      ? x.filter(
          (v) =>
            v &&
            typeof v.key === "string" &&
            typeof v.shape === "string" &&
            [...reasons, "Approved"].includes(v.reason),
        )
      : [];
  } catch {
    return [];
  }
}
export function rememberDiagram(topic: string, reason: string, s: Living) {
  const shape = JSON.stringify(
    s.parts.map((p) => [p.form, p.relation, p.points, p.width, p.parent, p.target]),
  );
  localStorage.setItem(
    storageKey,
    JSON.stringify([{ key: key(topic), reason, shape }, ...history()].slice(0, 20)),
  );
}
export function feedback(topic: string) {
  const votes = history().filter((v) => v.key === key(topic));
  const rejected = new Set<string>(),
    approved = new Set<string>();
  for (const v of votes)
    if (!approved.has(v.shape) && !rejected.has(v.shape))
      (v.reason === "Approved" ? approved : rejected).add(v.shape);
  return {
    hint: [
      ...new Set(votes.filter((v) => rejected.has(v.shape) && v.reason !== "Approved").map((v) => v.reason)),
    ].join(", "),
    rank: (s: Living) => {
      const shape = JSON.stringify(
        s.parts.map((p) => [p.form, p.relation, p.points, p.width, p.parent, p.target]),
      );
      return rejected.has(shape) ? -1 : approved.has(shape) ? 1 : 0;
    },
  };
}

export function verdict(raw: unknown, ids: string[], guided: boolean) {
  const r = raw as { issues?: unknown; visual?: unknown; checks?: unknown };
  if (
    !Array.isArray(r?.issues) ||
    !Array.isArray(r.checks) ||
    !r.issues.every((x) => typeof x === "string") ||
    typeof r.visual !== "number" ||
    !Number.isFinite(r.visual) ||
    r.visual < 0 ||
    r.visual > 100
  )
    throw Error("Incomplete diagram review");
  const checks = r.checks;
  const flags: string[] = r.issues.slice(0, 12);
  for (const id of ids) {
    const found = checks.filter((c) => c?.id === id);
    const c = found[0];
    if (
      found.length !== 1 ||
      c.status !== "supported" ||
      typeof c.reason !== "string" ||
      !c.reason.trim() ||
      (guided && !(typeof c.source === "string" && c.source.trim()))
    )
      flags.push(
        "Relationship needs review · " +
          id +
          (typeof c?.reason === "string" ? " · " + c.reason.slice(0, 220) : ""),
      );
  }
  if (r.visual < 65) flags.push("Low visual clarity");
  return { flags, visual: r.visual };
}
