import { mechanisms } from "./mechanisms";
import { BUILTIN_ATLAS } from "./atlasDiagrams";
import { CANONICAL_PATHWAYS } from "./canonicalPathways";
import { renderBiochemPathwaySync } from "./biochemPathway";
import { GRAPH_PRESETS } from "./graphPresets";
import { renderGraphSvg } from "./graphEngine";
import { examFigures, renderExamFigure } from "./examFigures";
import { GOLDEN_EXAMPLES } from "./svgGoldenExamples";
import { layoutMedicalSpec } from "./svgAutoLayout";
import { ORGAN_PLATES, renderOrganPlate } from "./organPlates";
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
  lesson?: (typeof mechanisms)[number];
  teaching?: string;
  variants?: string[];
  /** Show variant names on the picker buttons (organ plate states) instead of hidden "Case A/B" answers */
  variantNames?: boolean;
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
  ...CANONICAL_PATHWAYS.map((entry): Template => ({
    name: entry.spec.title,
    group: "Biochem pathways",
    system: entry.spec.system ?? "Biochemistry",
    tags: [...(entry.spec.tags ?? []), ...entry.aliases.slice(0, 6)],
    teaching: entry.spec.pearls?.[0],
    variants: ["Full pathway", "Blind enzymes", "Blind metabolites", "Blind deficiencies"],
    variantNames: true,
    build: (v) => {
      const blind = (["none", "enzymes", "metabolites", "deficiencies"] as const)[v] ?? "none";
      const out = renderBiochemPathwaySync(entry.spec, { blind });
      return {
        ...freeformResult(out.svg),
        engine: "structured",
        pathway: entry.spec,
        pathwayLens: { blind },
        reviewSummary: `Curated First Aid pathway · ${entry.spec.reactions.length} reactions · no AI call`,
      };
    },
  })),
  ...examFigures.map((f): Template => ({
    ...f,
    group: "Exam figures",
    build: (v, values) => freeformResult(renderExamFigure(f, v, values)),
  })),
  ...Object.values(GOLDEN_EXAMPLES).map((s): Template => ({
    name: s.title,
    teaching: {
      pathway:
        "Follow the carbon skeleton from glycine and succinyl-CoA to haem. The first and last steps occur in mitochondria. A block causes precursors upstream of it to accumulate.",
      cycle:
        "The liver combines nitrogen from ammonia and aspartate into urea. Arginase releases urea and regenerates ornithine, allowing another turn.",
      epithelial_cell:
        "Read from the tubular lumen towards blood. The sodium gradient drives salt uptake through NKCC2. Recycling potassium into the lumen helps drive calcium and magnesium reabsorption.",
      comparison_panels:
        "Compare each envelope from inside out. A thick peptidoglycan layer distinguishes Gram-positive cells. Gram-negative cells have an additional outer membrane containing lipopolysaccharide.",
      synapse:
        "Calcium entry triggers acetylcholine release. Receptor activation depolarises the muscle membrane. Locate a defect by asking whether release or the response is impaired.",
      composite:
        "Use the rapid sodium upstroke, calcium-supported plateau and potassium-mediated repolarisation as landmarks. Predict which phase changes when a channel is blocked.",
    }[s.archetype],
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
    teaching:
      a.id === "atlas_etc_oxphos"
        ? "Compare electron entry at I and II. Both routes converge on Q, but only entry at I powers the first pump. Follow the returning protons through V to see where the gradient becomes ATP."
        : a.id === "atlas_nephron_diuretics"
          ? "Trace filtrate down the water-permeable limb and back up the salt-transporting limb. Blocking salt removal here also reduces the gradient used downstream to recover water."
          : undefined,
    build: () =>
      freeformResult(
        a.graphSpec ? renderGraphSvg(a.graphSpec) : a.renderSvg!(),
      ),
  })),
  ...ORGAN_PLATES.map((p): Template => ({
    name: `${p.organ}: normal and disease plates`,
    group: "Organ plates",
    system: p.system,
    tags: [...p.tags, ...p.states.flatMap((st) => st.tags)],
    variants: p.states.map((st) => st.name),
    variantNames: true,
    teaching: "Labelled schematic with the normal organ and named diseases. Switch states to compare, or open the mechanism viewer in Media for step-by-step changes.",
    build: (v) => freeformResult(renderOrganPlate(p.id, (p.states[v] ?? p.states[0]).id)),
  })),
  ...GRAPH_PRESETS.map((g): Template => ({
    name: g.label,
    lesson: mechanisms.find((m) => m.title === g.label),
    group: g.category,
    system: g.system,
    tags: g.tags,
    build: () => ({
      ...freeformResult(renderGraphSvg(g.spec)),
      reaction: g.spec.kind === "metabolic_cycle" ? g.spec : undefined,
    }),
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
