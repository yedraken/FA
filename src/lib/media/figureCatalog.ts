import { BUILTIN_ATLAS } from "./atlasDiagrams";
import { GRAPH_PRESETS } from "./graphPresets";
import { renderGraphSvg } from "./graphEngine";
import { examFigures, renderExamFigure } from "./examFigures";
import { GOLDEN_EXAMPLES } from "./svgGoldenExamples";
import { layoutMedicalSpec } from "./svgAutoLayout";
import {
  freeformResult,
  sceneResult,
  svgTextRuns,
  replaceSvgTextRun,
  type CustomSvgResult,
} from "./customSvgAi";
import type { OrganSystem } from "../types";
export interface Template {
  name: string;
  group: string;
  system: OrganSystem;
  tags: string[];
  variants?: string[];
  prompt?: string;
  input?: import("./examFigures").FigureInput;
  build: (variant: number, values?: number[]) => CustomSvgResult;
}
const systems: Record<keyof typeof GOLDEN_EXAMPLES, OrganSystem> = {
  pathway: "Biochemistry",
  cycle: "Biochemistry",
  epithelial_cell: "Renal",
  synapse: "Neurology",
  comparison_panels: "Microbiology",
  composite: "Cardiovascular",
};
export const catalog: Template[] = [
  ...examFigures.map((f): Template => ({
    ...f,
    group: "Exam figures",
    build: (v, values) => freeformResult(renderExamFigure(f, v, values)),
  })),
  ...Object.values(GOLDEN_EXAMPLES).map((s): Template => ({
    name: s.title,
    group: "Mechanisms",
    system: systems[s.archetype],
    tags: [
      s.archetype.replaceAll("_", " "),
      ...s.nodes
        .map((n) => n.text)
        .filter(Boolean)
        .slice(0, 4),
    ],
    build: () =>
      sceneResult(layoutMedicalSpec(s).scene, { archetype: s.archetype }),
  })),
  ...BUILTIN_ATLAS.map((a): Template => ({
    name: a.title,
    system: a.system,
    tags: a.tags,
    group: "Atlas",
    build: () =>
      freeformResult(
        a.graphSpec ? renderGraphSvg(a.graphSpec) : a.renderSvg!(),
      ),
  })),
  ...GRAPH_PRESETS.map((g): Template => ({
    name: g.label,
    group: g.category,
    system: g.system,
    tags: g.tags,
    build: () => freeformResult(renderGraphSvg(g.spec)),
  })),
];
const clean = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
export function findTemplates(q: string, group: string) {
  const parts = clean(q).split(" ");
  return catalog.filter((t) => {
    if (group && group !== t.group) return false;
    const hay = clean(
      [t.name, t.group, t.system, ...t.tags, ...(t.variants || [])].join(" "),
    );
    return parts.every((p) => hay.includes(p));
  });
}
export function hideLabels(svg: string, labels: Set<string>) {
  const runs = svgTextRuns(svg);
  for (const r of runs.reverse())
    if (labels.has(r.text)) svg = replaceSvgTextRun(svg, r, "?");
  return svg;
}
