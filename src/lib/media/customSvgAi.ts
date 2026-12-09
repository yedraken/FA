// On-demand AI Custom SVG Medical Diagram Creator following the 6 textbook rules:
// 1000x800 white canvas, compartments first, rectangles=substrates, ovals=enzymes,
// diamonds=drugs/pathology, arrowheads + red flat inhibition T-bars, centered sans-serif text.
// Includes strict XSS sanitization before rendering or saving to the Media Reservoir.

import { activeAiConfig } from "../ai/client";
import { callText } from "../ai/providers";
import type { MediaItem, OrganSystem } from "../types";
import { newMediaId, normalizeTags, saveMedia } from "./reservoir";
import { svgToDataUrl } from "./svgPrimitives";

export const CUSTOM_SVG_SYSTEM_PROMPT = `You are a medical textbook illustrator who outputs clean, zero-overlap standalone SVG diagrams for USMLE / medical education.

STRICT DESIGN RULES:
1. The Canvas: Output ONLY a valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 800" width="1000" height="800"> with a solid white <rect x="0" y="0" width="1000" height="800" fill="#ffffff"/> background.
2. Compartments First: Draw large, lightly tinted <rect rx="14" stroke-dasharray="6 4"> regions for biological compartments (e.g., Blood, Cytosol, Mitochondria, Nucleus, Tubular Lumen, Interstitium) BEFORE any nodes or arrows. Place each compartment label clearly in its top-left corner.
3. Shapes & Legend: Use standard shapes — rounded <rect> for substrates/metabolites/states, <ellipse> for enzymes/receptors, and <polygon> diamonds for drugs/pathology/deficiencies. Include a small horizontal legend along the bottom (y ≈ 770).
4. Connections: Define <marker id="arrow"> (arrowhead) and <marker id="inhibit"> (red flat perpendicular T-bar) in <defs>. Connect steps with clean <line> or <path>. Use red (#dc2626) lines with marker-end="url(#inhibit)" for drug inhibition, enzyme defects, or negative feedback.
5. Text: Use <text font-family="sans-serif" text-anchor="middle"> centered inside every shape. Keep labels concise (2–4 words per line using <tspan> if needed) so text NEVER overflows its shape or overlaps connector lines.
6. Clean Layout: Use a structured grid, 2–4 column panel layout, or circular layout (for cycles). Leave generous margins (>= 40px between shapes).

SECURITY & OUTPUT RULES:
- Never emit <script>, <foreignObject>, <iframe>, event handlers (onload/onclick), or external image URLs.
- Return ONLY the raw <svg ...>...</svg> markup (no prose before or after).`;

export const CUSTOM_SVG_PRESETS: { label: string; system: OrganSystem; prompt: string }[] = [
  {
    label: "Heme Synthesis & Porphyrias",
    system: "Hematology/Oncology",
    prompt: "Heme synthesis spanning Mitochondria and Cytosol: ALA synthase (B6, inhibited by heme/hemin), ALA dehydratase (inhibited by Lead), Porphobilinogen deaminase (Acute Intermittent Porphyria), Uroporphyrinogen decarboxylase (Porphyria Cutanea Tarda), and Ferrochelatase (inhibited by Lead).",
  },
  {
    label: "Cholesterol & Lipoprotein Transport",
    system: "Biochemistry",
    prompt: "Lipoprotein metabolism across Gut, Liver, Blood, and Peripheral Tissues showing Chylomicrons (LPL, ApoC-II), VLDL → IDL → LDL (LDLR, PCSK9, ApoB-100), HDL (LCAT, CETP), and red drug blocks for Statins (HMG-CoA reductase), Ezetimibe (NPC1L1), PCSK9 inhibitors, and Fibrates.",
  },
  {
    label: "Thyroid Hormone Synthesis & Antithyroid Drugs",
    system: "Endocrine",
    prompt: "Thyroid follicular cell spanning Blood, Follicular Cell, and Colloid Lumen: Na+/I- symporter, Pendrin, Thyroid Peroxidase (oxidation, organification, coupling → MIT/DIT → T3/T4), and red inhibition bars for Methimazole, PTU (also blocks peripheral 5'-deiodinase), and Perchlorate.",
  },
  {
    label: "Insulin Secretion (Pancreatic β-Cell)",
    system: "Endocrine",
    prompt: "Pancreatic β-cell glucose-stimulated insulin release: GLUT2 uptake → Glucokinase → ↑ATP → closes ATP-sensitive K+ channel → depolarization → opens voltage-gated Ca2+ channel → insulin exocytosis, with Sulfonylureas/Meglitinides closing K+ channel and Diazoxide/Somatostatin opening it.",
  },
  {
    label: "Parietal Cell Gastric Acid Secretion",
    system: "Gastrointestinal",
    prompt: "Gastric parietal cell spanning Blood, Cell, and Stomach Lumen: H2 (Gs/cAMP), M3 (Gq/Ca2+), CCK-B/Gastrin (Gq/Ca2+) stimulating apical H+/K+-ATPase proton pump, with red drug blocks for PPIs (Omeprazole), H2 blockers (Famotidine), Atropine, and Misoprostol (PGE2 Gi).",
  },
  {
    label: "Neuromuscular Junction & Myasthenia / Botulinum",
    system: "Neurology",
    prompt: "Presynaptic motor neuron terminal, synaptic cleft, and postsynaptic muscle motor end plate: Ca2+ influx → SNARE ACh release → nicotinic AChR depolarization → AChE breakdown, with red blocks for Lambert-Eaton (Ca2+ channel Ab), Botulinum (SNARE), Myasthenia Gravis (nAChR Ab), and Neostigmine (AChE inhibitor).",
  },
];

/** Extracts and strictly sanitizes an AI-generated SVG string against XSS and broken markup. */
export function sanitizeMedicalSvg(raw: string): string {
  const cleaned = raw
    .replace(/^```(?:svg|xml|html)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();

  const match = cleaned.match(/<svg[\s\S]*<\/svg>/i);
  if (!match) {
    throw new Error("The AI response did not contain a complete <svg>...</svg> diagram. Try regenerating.");
  }

  let svg = match[0]
    // Strip any active/scriptable/embedded elements
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[^>]*\/?>/gi, "")
    .replace(/<image[^>]*\/?>/gi, "")
    // Strip inline event handlers and javascript: URIs
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:xlink:)?href\s*=\s*["']\s*javascript:[^"']*["']/gi, "")
    .replace(/(?:xlink:)?href\s*=\s*["']\s*https?:[^"']*["']/gi, "");

  // Ensure xmlns and viewBox are present on the opening <svg> tag
  svg = svg.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let a = attrs;
    if (!/\bxmlns\s*=/i.test(a)) a += ' xmlns="http://www.w3.org/2000/svg"';
    if (!/\bviewBox\s*=/i.test(a)) a += ' viewBox="0 0 1000 800"';
    return `<svg${a}>`;
  });

  if (svg.length < 120) {
    throw new Error("Generated SVG was too short or empty.");
  }
  return svg;
}

export async function generateCustomMedicalSvg(
  topicPrompt: string,
  opts?: {
    system?: OrganSystem;
    referenceImage?: { mimeType: string; base64: string; title?: string };
    signal?: AbortSignal;
  },
): Promise<{ svg: string; dataUrl: string }> {
  const cfg = activeAiConfig();
  const prompt = [
    `Create a clean, textbook-grade medical diagram SVG for: ${topicPrompt.trim()}`,
    opts?.system ? `Organ system context: ${opts.system}.` : "",
    opts?.referenceImage
      ? `REFERENCE DIAGRAM ATTACHED${opts.referenceImage.title ? ` (${opts.referenceImage.title})` : ""}: Study the attached textbook diagram's spatial layout, compartments, directional arrows, enzyme/drug targets, and clinical labels. Recreate and clarify its structure faithfully as a crisp zero-overlap 1000×800 textbook SVG.`
      : "",
    "Remember: viewBox=\"0 0 1000 800\", white background, compartments first with top-left labels, centered sans-serif text inside shapes, zero overlapping text/arrows, red perpendicular T-bars for inhibition.",
  ]
    .filter(Boolean)
    .join("\n");

  const raw = await callText(cfg, {
    system: CUSTOM_SVG_SYSTEM_PROMPT,
    prompt,
    ...(opts?.referenceImage
      ? { images: [{ mimeType: opts.referenceImage.mimeType, base64: opts.referenceImage.base64 }] }
      : {}),
    maxTokens: 6000,
    thinkingBudget: 1024,
    reasoningEffort: "low",
    timeoutMs: 90_000,
    signal: opts?.signal,
  });

  const svg = sanitizeMedicalSvg(raw);
  return { svg, dataUrl: svgToDataUrl(svg) };
}

export async function saveCustomSvgToReservoir(input: {
  svg: string;
  title: string;
  description: string;
  system: OrganSystem;
  tags: string[];
  usage?: "exhibit" | "teaching";
}): Promise<MediaItem> {
  const safe = sanitizeMedicalSvg(input.svg);
  const item: MediaItem = {
    id: newMediaId(),
    title: input.title.trim().slice(0, 120) || "Custom AI medical diagram",
    caption: "Schematic medical diagram",
    description: input.description.trim().slice(0, 400) || input.title.trim(),
    kind: "diagram",
    system: input.system,
    tags: normalizeTags(input.tags.length ? input.tags : input.title.split(/\s+/)),
    origin: "generated_graph",
    sourceRef: "AI Custom SVG Creator (1000×800)",
    attribution: "Custom AI-generated textbook SVG diagram",
    dataUrl: svgToDataUrl(safe),
    width: 1000,
    height: 800,
    usage: input.usage ?? "teaching",
    createdAt: Date.now(),
  };
  return saveMedia(item);
}
