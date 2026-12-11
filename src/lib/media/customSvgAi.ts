// AI Custom SVG Medical Diagram Creator.
//
// Default engine ("structured"): the AI never writes SVG markup. It describes the diagram as a scene (exact text,
// boxes on a grid, arrow types, compartments, biology icons) and svgScene.ts draws it, so text always fits, arrows
// land on their boxes and the markup is safe by construction.
//  - Copy a reference: a vision model transcribes the reference (with the PDF's own words as a spelling guide when
//    the figure came from a PDF), the scene is drawn, then the drawing is rendered to an image and compared with the
//    reference side by side; the differences come back as precise edits (fix a label, flip an arrow to a T-bar…).
//  - From a text prompt: the model plans the scene on a 1000×800 canvas, and a checker reviews the drawing.
//  - Plain-language fixes ("PTU also blocks 5'-deiodinase") become the same precise edits.
// Classic engine ("freeform"): the model writes the SVG itself (kept for artistic one-offs).
// Every result passes the XSS sanitizer before it is shown or saved.

import { activeAiConfig, hasKey, imageAiConfig, loadAiSettings } from "../ai/client";
import { callJson, callText, modelSupportsVision, ProviderError } from "../ai/providers";
import type { AiConfig, MediaItem, OrganSystem } from "../types";
import { newMediaId, normalizeTags, saveMedia } from "./reservoir";
import { svgToDataUrl } from "./svgPrimitives";
import {
  applySceneOps,
  BIO_SHAPES,
  canvasForAspect,
  EDGE_TYPES,
  normalizeScene,
  parseSceneOps,
  renderSceneSvg,
  sceneMissingWords,
  sceneToPromptJson,
  type DiagramScene,
} from "./svgScene";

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

/** Appended to the classic prompt when a reference is attached: faithfulness beats the house style. */
const FREEFORM_COPY_OVERRIDE = `

COPY MODE — A REFERENCE DIAGRAM IS ATTACHED. These rules OVERRIDE the design rules above wherever they conflict:
- Reproduce the reference faithfully: same elements, same relative positions, same arrows (direction and type), same colours where meaningful.
- Copy every label EXACTLY as printed (spelling, capitals, abbreviations, Greek letters, ⁺/₂ sub/superscripts). Never paraphrase, never add facts.
- Do NOT add a legend, title or compartments that the reference does not have.
- Use viewBox="0 0 1000 H" where H keeps the reference's proportions.
- Before writing, silently list every text string in the reference and make sure each appears exactly once.`;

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

/** Width/height of an SVG from its viewBox (falls back to width/height attributes, then 1000×800). */
export function svgDimensions(svg: string): { width: number; height: number } {
  const open = svg.match(/<svg\b[^>]*>/i)?.[0] ?? "";
  const vb = open.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  if (vb) {
    const w = Number(vb[1]);
    const h = Number(vb[2]);
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  }
  const w = Number(open.match(/\bwidth\s*=\s*["']([\d.]+)/i)?.[1]);
  const h = Number(open.match(/\bheight\s*=\s*["']([\d.]+)/i)?.[1]);
  return w > 0 && h > 0 ? { width: Math.round(w), height: Math.round(h) } : { width: 1000, height: 800 };
}

// ---------------------------------------------------------------- structured engine prompts

const SHAPE_LIST = `rect, rounded, ellipse, circle, diamond, hexagon, pill, text (no outline). Biology icons: ${BIO_SHAPES.join(", ")}`;

const SCENE_SCHEMA = `JSON SCHEMA (return exactly one object):
{
  "title": "short name of the diagram",
  "compartments": [ { "id": "c1", "label": "Mitochondrial matrix", "box": [x0, y0, x1, y1], "shape": "rounded|rect|ellipse", "style": "region|solid|membrane|double|none", "fill": "#hex", "stroke": "#hex" } ],
  "nodes": [ { "id": "n1", "text": "exact text (\\n for a line break)", "box": [x0, y0, x1, y1], "shape": "<shape>", "fill": "#hex|none", "stroke": "#hex|none", "color": "#hex text colour", "bold": false, "italic": false, "pos": "center|below|above|left|right" } ],
  "edges": [ { "id": "e1", "from": "n1", "to": "n2", "type": "${EDGE_TYPES.join("|")}", "label": "text on/beside the arrow", "color": "#hex", "via": [[x, y]], "curve": false, "sign": "+|-" } ],
  "shapes": [ { "id": "s1", "kind": "path|line|polyline|polygon|rect|ellipse", "d": "M x y L x y …", "points": [[x, y]], "box": [x0, y0, x1, y1], "fill": "#hex|none", "stroke": "#hex", "width": 2, "dash": false, "head": "arrow|inhibit" } ]
}
Shapes for nodes: ${SHAPE_LIST}. "pos" places the text outside an icon (icons default to below).
Edge types: arrow (→ conversion/activation/movement), inhibit (⊣ flat T-bar: inhibition, block, deficiency), both (↔), reversible (⇌), line (no head), dashed (indirect / feedback arrow), dotted.
"from"/"to" are node ids — or an EDGE id when an arrow or T-bar points at another arrow (e.g. a drug blocking one reaction step, a cofactor feeding a step).
"via" = corner points of a bent arrow; "curve": true makes it smooth. "sign": "+" or "-" when a ⊕ / ⊖ is drawn on the arrow.
Text: copy Unicode exactly — Greek (α β γ δ), sub/superscripts (Ca²⁺, H₂O, NAD⁺, CO₂, PO₄³⁻), arrows (↑ ↓). No HTML, no markdown.
"shapes" are only for drawn parts that are not boxes or arrows (organ/tubule outlines, graph curves, brackets, cartoon parts); keep each path under ~40 commands.
Ids: n1… nodes, e1… edges, c1… compartments, s1… shapes — all unique.`;

const SCENE_COPY_SYSTEM = `You copy medical, biochemistry and biology diagrams (First Aid, Pathoma, lecture slides, textbook figures) into a structured drawing plan that a program renders as a clean vector diagram. Faithfulness is everything: the copy must say exactly what the reference says.

COORDINATES: a normalized 0–1000 grid laid over the reference image — x 0 = left edge, 1000 = right edge; y 0 = top edge, 1000 = bottom edge (both axes 0–1000 whatever the image's proportions). Every "box" is [x0, y0, x1, y1] drawn tightly around that element where it is in the reference.

RULES
1. Text EXACTLY as printed: same spelling, capitals, abbreviations, numbers, Greek letters and sub/superscripts. Never paraphrase, translate, expand, shorten, "correct" or add medicine. Unreadable word → your best reading followed by "?".
2. Every separate piece of text appears exactly once: a node's text, an arrow's "label", or a compartment's "label". Free-floating words, titles, enzyme names written beside a pathway and notes are nodes with shape "text". A word written along an arrow is that edge's label.
3. Copy each box's shape as drawn (rectangle vs rounded vs oval vs diamond vs circle; text with no outline → "text"). Use the biology icons for drawn cells, organelles, membranes, receptors, channels, transporters, pumps, DNA/RNA, antibodies, microbes and RBCs.
4. One edge per arrow, following the arrowhead exactly (which end has the head). Flat bar / ⊣ / red block = "inhibit". Double-headed = "both"; ⇌ = "reversible"; no head = "line"; dashed = "dashed". If an arrow or T-bar ends on another arrow, "to" is that arrow's edge id.
5. Compartments = large background regions that contain other elements (cells, organelles, blood vs lumen, panels, "Mitochondria" vs "Cytoplasm"). Lipid bilayer / plasma membrane → style "membrane"; double membrane → "double"; dashed area → "region"; plain panel → "solid".
6. Colours: copy fills, outlines and text colours as hex when they carry meaning (red drugs/diseases, coloured boxes). White/no fill → "none" or "#ffffff".
7. Add NOTHING that is not in the reference: no legend, no title, no extra arrows, no explanations.
8. Before answering, silently list every text string in the reference and check each one is in your JSON once, then check every arrowhead direction.

${SCENE_SCHEMA}
Return ONLY the JSON.`;

const SCENE_PLAN_SYSTEM = `You design textbook-quality medical diagrams for USMLE / First Aid-level study (biochemistry pathways, cell and membrane physiology, pharmacology mechanisms, immunology, microbiology). A program renders your structured plan, so you choose content and layout only.

CANVAS: 1000 px wide × 800 px tall. Coordinates are pixels (x 0–1000, y 0–800). Every "box" is [x0, y0, x1, y1].

CONTENT (accuracy first)
- Use correct, standard, high-yield facts only: right order of intermediates, correct enzyme for each step, cofactors (e.g. B6, B12, BH4), rate-limiting steps, regulation (⊕/⊖ via "sign"), drug targets, and the disease caused by each defect. Never invent a step, enzyme, drug effect or association. If unsure, leave it out.
- Standard names and abbreviations as in First Aid; Unicode for Greek and charges (Ca²⁺, NAD⁺, H₂O).
- Drugs and diseases attach to the STEP they affect: an "inhibit" edge (or "dashed" for "deficient in") whose "to" is the edge id of that reaction arrow.

LAYOUT (legibility)
- One clear flow direction (top→bottom or left→right; cycles in a ring). Compartments first (e.g. Mitochondria | Cytosol, Blood | Cell | Lumen), each containing its nodes with ≥ 20 px padding.
- Box sizes fit their text: ~8.5 px per character at the default 15 px font, 34–48 px tall for one line, +18 px per extra line. ≥ 40 px between boxes; nothing overlaps; no arrow crosses a box.
- Consistent visual grammar: metabolites/substrates "rounded" (fill #dbeafe, stroke #2563eb); enzymes as the arrow "label" (or "ellipse" #dcfce7/#16a34a when they are actors); cofactors "pill" #ede9fe/#7c3aed; drugs "pill" or "diamond" #fee2e2/#dc2626 with red inhibit edges; diseases red "text" (italic). Use biology icons (cell, nucleus, mitochondrion, membrane, receptor, gpcr, channel, transporter, pump, dna, antibody, bacterium, virus, rbc…) for cell-level illustrations.
- A bold "text" title node at the top (y ≈ 10–50). No legend unless asked.

${SCENE_SCHEMA}
Return ONLY the JSON.`;

const SCENE_REVIEW_COPY_SYSTEM = `You proofread a redrawn medical diagram against its reference.
IMAGE 1 = the reference (ground truth). IMAGE 2 = the current redraw, rendered from the JSON scene in the message (same 0–1000 grid over the image).
Find every difference that changes meaning or makes the redraw hard to read, then fix the scene with edit operations.

Check, in order:
1. Text — every label of the reference present once and spelled exactly (Greek letters, ⁺/₂, capitals, abbreviations). Remove text that is not in the reference.
2. Arrows — each arrow present, same start and end, same DIRECTION, same type (arrow vs inhibition T-bar vs ⇌ vs dashed), same label; arrows/T-bars that land on another arrow must target that edge id.
3. Structure — compartments and membranes present; each element in the right compartment and roughly the right place (left/right/above/below).
4. Legibility of IMAGE 2 — overlapping or cut-off text, a box far from where it is in the reference, arrows crossing labels.
Ignore pure style (font, exact shade, line width) unless it changes meaning (red T-bar vs black arrow).

Return JSON: { "issues": ["one short line per problem found"], "ops": [ … ] }
ops:
 { "op": "update", "id": "n3", "data": { "text": "…", "box": [x0, y0, x1, y1], …any field } }
 { "op": "add", "type": "node|edge|compartment|shape", "data": { …full object with a NEW id } }
 { "op": "remove", "id": "e7" }
Use the ids from the scene. If the redraw is already faithful, return { "issues": [], "ops": [] }. Never change things that are already right.`;

const SCENE_REVIEW_PLAN_SYSTEM = `You review a medical teaching diagram for a USMLE student. IMAGE 1 is the current drawing, rendered from the JSON scene in the message (pixel coordinates on a 1000×800 canvas).
Check, in order:
1. Medical accuracy for the requested topic — wrong or missing intermediates, wrong enzyme on a step, wrong arrow direction, inhibition shown as activation (or vice versa), a drug or disease attached to the wrong step, invented facts. Only fix what is definitely wrong at First Aid level.
2. Legibility — overlapping or cut-off text, arrows crossing labels, boxes too close, confusing flow.
Return JSON: { "issues": ["one short line per problem"], "ops": [ … ] } using
 { "op": "update", "id": "n3", "data": { …fields to change } }, { "op": "add", "type": "node|edge|compartment|shape", "data": { …new object with a NEW id } }, { "op": "remove", "id": "e7" }.
If it is correct and readable, return { "issues": [], "ops": [] }.`;

const SCENE_EDIT_SYSTEM = `You edit a medical diagram described as a JSON scene. Apply the user's requested change exactly — and nothing else.
Keep every id that you don't change. New items need new unique ids. Coordinates use the scene's grid.
Return JSON: { "issues": ["what you changed, one short line each"], "ops": [ … ] } using
 { "op": "update", "id": "n3", "data": { …fields to change } }, { "op": "add", "type": "node|edge|compartment|shape", "data": { …new object } }, { "op": "remove", "id": "e7" }.
${SCENE_SCHEMA.split("\n").slice(1).join("\n")}`;

// ---------------------------------------------------------------- engine

export type SvgEngine = "structured" | "freeform";

export interface SvgReferenceImage {
  mimeType: string;
  base64: string;
  title?: string;
  width?: number;
  height?: number;
  /** Words printed in the reference (PDF text layer), used as a spelling guide */
  vocabulary?: string;
  /** "figure": the words come from inside the figure itself; "page": from the whole PDF page */
  vocabularyScope?: "figure" | "page";
}

export interface CustomSvgResult {
  svg: string;
  dataUrl: string;
  engine: SvgEngine;
  /** structured engine only: the editable scene */
  scene?: DiagramScene;
  /** what the checker found and fixed */
  issues: string[];
  warnings: string[];
  /** words printed in the reference figure that the drawing still doesn't contain */
  missingWords?: string[];
}

/**
 * The model that will look at images for diagram work: the main model when it can see (usually the strongest one
 * configured), otherwise the Image reader. null when nothing can read images.
 */
export function diagramVisionConfig(): AiConfig | null {
  const s = loadAiSettings();
  const main = activeAiConfig(s);
  if (hasKey(s) && modelSupportsVision(main.provider, main.model)) return main;
  return imageAiConfig(s);
}

/** Renders an SVG to a PNG (browser only) so a vision model can look at the drawing. null when not possible. */
export async function rasterizeSvgToPng(svg: string, maxSide = 1400): Promise<{ mimeType: string; base64: string } | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  try {
    const { width, height } = svgDimensions(svg);
    const scale = Math.min(2, maxSide / Math.max(width, height));
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG could not be drawn"));
      img.src = svgToDataUrl(svg);
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/png");
    canvas.width = canvas.height = 0;
    const m = url.match(/^data:(image\/png);base64,(.+)$/);
    return m ? { mimeType: m[1], base64: m[2] } : null;
  } catch {
    return null;
  }
}

function vocabularyNote(ref?: SvgReferenceImage): string {
  const v = ref?.vocabulary?.replace(/\s+/g, " ").trim();
  if (!v) return "";
  return ref?.vocabularyScope === "figure"
    ? `WORDS PRINTED IN THIS FIGURE (from the PDF text layer — use these exact spellings; order may be scrambled): ${v.slice(0, 2200)}`
    : `TEXT ON THE SAME PDF PAGE (spelling guide only — most of it is body text outside the figure, do NOT copy it into the diagram): ${v.slice(0, 1800)}`;
}

function isContentFailure(e: unknown): boolean {
  if (e instanceof ProviderError) return e.code === "parse" || e.code === "output_limit";
  return /no (?:boxes|elements)|empty scene|JSON/i.test((e as Error)?.message ?? "");
}

function checkScene(scene: DiagramScene) {
  if (!scene.nodes.length && !scene.shapes.length) throw new Error("The AI returned an empty scene (no elements).");
}

/** Copies a reference image into a scene (vision). */
export async function transcribeReferenceScene(
  ref: SvgReferenceImage,
  opts: { topic?: string; system?: OrganSystem; signal?: AbortSignal } = {},
): Promise<{ scene: DiagramScene; warnings: string[] }> {
  const cfg = diagramVisionConfig();
  if (!cfg) throw new Error("No AI model here can read images. In Settings pick a vision model, or set an Image reader.");
  const canvas = canvasForAspect(ref.width ?? 0, ref.height ?? 0);
  const prompt = [
    `Copy the attached reference diagram${ref.title ? ` ("${ref.title}")` : ""} into the JSON scene.`,
    ref.width && ref.height ? `The reference image is ${ref.width}×${ref.height} px; use the 0–1000 grid on both axes.` : "Use the 0–1000 grid on both axes.",
    opts.topic?.trim() ? `What the user says it shows (context only — copy the image, not this text): ${opts.topic.trim().slice(0, 600)}` : "",
    opts.system ? `Organ system: ${opts.system}.` : "",
    vocabularyNote(ref),
  ]
    .filter(Boolean)
    .join("\n");
  const raw = await callJson<Record<string, unknown>>(cfg, {
    system: SCENE_COPY_SYSTEM,
    prompt,
    images: [{ mimeType: ref.mimeType, base64: ref.base64 }],
    maxTokens: 16000,
    thinkingBudget: 4096,
    reasoningEffort: "medium",
    timeoutMs: 240_000,
    keepModel: true,
    label: "svg:copy",
    signal: opts.signal,
  });
  const res = normalizeScene(raw, { grid: { w: 1000, h: 1000 }, canvas });
  checkScene(res.scene);
  return res;
}

/** Plans a new diagram from a text description. */
export async function planSceneFromTopic(topic: string, opts: { system?: OrganSystem; signal?: AbortSignal } = {}): Promise<{ scene: DiagramScene; warnings: string[] }> {
  const raw = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: SCENE_PLAN_SYSTEM,
    prompt: [`Diagram to draw: ${topic.trim()}`, opts.system ? `Organ system context: ${opts.system}.` : ""].filter(Boolean).join("\n"),
    maxTokens: 12000,
    thinkingBudget: 2048,
    reasoningEffort: "medium",
    timeoutMs: 180_000,
    label: "svg:plan",
    signal: opts.signal,
  });
  const res = normalizeScene(raw, { grid: { w: 1000, h: 800 }, canvas: { w: 1000, h: 800 }, fontSize: 15 });
  checkScene(res.scene);
  return res;
}

/**
 * Renders the scene, shows it to a vision model next to the reference (or alone, for text-prompt diagrams) and
 * applies the corrections it returns.
 */
export async function reviewScene(
  scene: DiagramScene,
  opts: { reference?: SvgReferenceImage; topic?: string; signal?: AbortSignal } = {},
): Promise<{ scene: DiagramScene; issues: string[]; applied: number; checked: boolean }> {
  const cfg = diagramVisionConfig();
  if (!cfg) return { scene, issues: [], applied: 0, checked: false };
  const drawn = await rasterizeSvgToPng(renderSceneSvg(scene).svg, 1400);
  if (!drawn) return { scene, issues: [], applied: 0, checked: false };
  const ref = opts.reference;
  const missing = ref?.vocabulary && ref.vocabularyScope === "figure" ? sceneMissingWords(scene, ref.vocabulary) : [];
  const prompt = [
    ref ? "IMAGE 1 = reference, IMAGE 2 = current redraw." : "IMAGE 1 = current drawing.",
    opts.topic?.trim() ? `Topic: ${opts.topic.trim().slice(0, 600)}` : "",
    missing.length ? `Words printed in the reference figure that the redraw does not contain anywhere (add each where it belongs, if it really is part of the figure): ${missing.join(", ")}` : "",
    `Current scene JSON:\n${sceneToPromptJson(scene)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const raw = await callJson<Record<string, unknown>>(cfg, {
    system: ref ? SCENE_REVIEW_COPY_SYSTEM : SCENE_REVIEW_PLAN_SYSTEM,
    prompt,
    images: ref ? [{ mimeType: ref.mimeType, base64: ref.base64 }, drawn] : [drawn],
    maxTokens: 10000,
    thinkingBudget: 3072,
    reasoningEffort: "medium",
    timeoutMs: 240_000,
    keepModel: true,
    label: "svg:check",
    signal: opts.signal,
  });
  const issues = (Array.isArray(raw.issues) ? raw.issues : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 40);
  const ops = parseSceneOps(raw);
  if (!ops.length) return { scene, issues, applied: 0, checked: true };
  const next = applySceneOps(scene, ops);
  // never let a bad edit wipe the drawing
  if (!next.scene.nodes.length && scene.nodes.length) return { scene, issues, applied: 0, checked: true };
  return { scene: next.scene, issues, applied: next.applied, checked: true };
}

/** Applies a plain-language correction from the user ("make the PTU bar also hit 5'-deiodinase"). */
export async function reviseSceneWithInstruction(
  scene: DiagramScene,
  instruction: string,
  opts: { reference?: SvgReferenceImage; signal?: AbortSignal } = {},
): Promise<{ scene: DiagramScene; issues: string[]; applied: number }> {
  const vision = opts.reference ? diagramVisionConfig() : null;
  const cfg = vision ?? activeAiConfig();
  const raw = await callJson<Record<string, unknown>>(cfg, {
    system: SCENE_EDIT_SYSTEM,
    prompt: [
      vision ? "The attached image is the reference diagram this scene copies." : "",
      `Current scene JSON (grid ${scene.grid.w}×${scene.grid.h}):\n${sceneToPromptJson(scene)}`,
      `Requested change: ${instruction.trim().slice(0, 1200)}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    ...(vision && opts.reference ? { images: [{ mimeType: opts.reference.mimeType, base64: opts.reference.base64 }], keepModel: true } : {}),
    maxTokens: 8000,
    thinkingBudget: 1024,
    reasoningEffort: "medium",
    timeoutMs: 180_000,
    label: "svg:edit",
    signal: opts.signal,
  });
  const ops = parseSceneOps(raw);
  const issues = (Array.isArray(raw.issues) ? raw.issues : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
  if (!ops.length) return { scene, issues: issues.length ? issues : ["The AI didn't suggest any change."], applied: 0 };
  const next = applySceneOps(scene, ops);
  if (!next.scene.nodes.length && scene.nodes.length) return { scene, issues: ["That edit would have removed everything — ignored."], applied: 0 };
  return { scene: next.scene, issues, applied: next.applied };
}

/** Draws a scene and packages it for the UI. */
export function sceneResult(scene: DiagramScene, extra: { issues?: string[]; warnings?: string[]; reference?: SvgReferenceImage } = {}): CustomSvgResult {
  const out = renderSceneSvg(scene);
  const svg = sanitizeMedicalSvg(out.svg);
  const ref = extra.reference;
  return {
    svg,
    dataUrl: svgToDataUrl(svg),
    engine: "structured",
    scene,
    issues: extra.issues ?? [],
    warnings: [...(extra.warnings ?? []), ...out.warnings],
    ...(ref?.vocabulary && ref.vocabularyScope === "figure" ? { missingWords: sceneMissingWords(scene, ref.vocabulary, 25) } : {}),
  };
}

async function generateFreeformSvg(
  topicPrompt: string,
  opts: { system?: OrganSystem; referenceImage?: SvgReferenceImage; signal?: AbortSignal },
): Promise<CustomSvgResult> {
  const ref = opts.referenceImage;
  const vision = ref ? diagramVisionConfig() : null;
  const cfg = vision ?? activeAiConfig();
  const prompt = [
    `Create a clean, textbook-grade medical diagram SVG for: ${topicPrompt.trim()}`,
    opts.system ? `Organ system context: ${opts.system}.` : "",
    ref && vision
      ? `REFERENCE DIAGRAM ATTACHED${ref.title ? ` (${ref.title})` : ""}: Recreate it faithfully as a crisp, zero-overlap SVG — same elements, positions, arrow directions/types and exact labels.`
      : "",
    ref && vision ? vocabularyNote(ref) : "",
    ref && vision
      ? "Remember: copy mode — exact labels, no legend or extra compartments, proportions of the reference."
      : "Remember: viewBox=\"0 0 1000 800\", white background, compartments first with top-left labels, centered sans-serif text inside shapes, zero overlapping text/arrows, red perpendicular T-bars for inhibition.",
  ]
    .filter(Boolean)
    .join("\n");
  const raw = await callText(cfg, {
    system: CUSTOM_SVG_SYSTEM_PROMPT + (ref && vision ? FREEFORM_COPY_OVERRIDE : ""),
    prompt,
    ...(ref && vision ? { images: [{ mimeType: ref.mimeType, base64: ref.base64 }], keepModel: true } : {}),
    maxTokens: 12000,
    thinkingBudget: 2048,
    reasoningEffort: "medium",
    timeoutMs: 180_000,
    label: "svg:freeform",
    signal: opts.signal,
  });
  const svg = sanitizeMedicalSvg(raw);
  return { svg, dataUrl: svgToDataUrl(svg), engine: "freeform", issues: [], warnings: [] };
}

export async function generateCustomMedicalSvg(
  topicPrompt: string,
  opts?: {
    system?: OrganSystem;
    referenceImage?: SvgReferenceImage;
    signal?: AbortSignal;
    /** "structured" (default): the AI describes, the app draws. "freeform": the AI writes the SVG itself. */
    engine?: SvgEngine;
    /** Look at the drawing with a vision model and fix what's wrong (default true). */
    verify?: boolean;
    onStatus?: (msg: string) => void;
  },
): Promise<CustomSvgResult> {
  const engine = opts?.engine ?? "structured";
  const status = opts?.onStatus ?? (() => {});
  const canSee = !!diagramVisionConfig();
  const ref = opts?.referenceImage && canSee ? opts.referenceImage : undefined;
  if (opts?.referenceImage && !canSee) status("No model here can read images — drawing from your text instead of the reference.");
  if (engine === "freeform") {
    status(ref ? "Copying the reference as freehand SVG…" : "Drawing the SVG…");
    return generateFreeformSvg(topicPrompt, { ...opts, referenceImage: ref });
  }
  try {
    status(ref ? "Reading the reference diagram (every label, arrow and box)…" : "Planning the diagram…");
    const first = ref
      ? await transcribeReferenceScene(ref, { topic: topicPrompt, system: opts?.system, signal: opts?.signal })
      : await planSceneFromTopic(topicPrompt, { system: opts?.system, signal: opts?.signal });
    let scene = first.scene;
    const issues: string[] = [];
    if (opts?.verify !== false && canSee && !opts?.signal?.aborted) {
      status(ref ? "Comparing the drawing with the reference…" : "Checking the drawing for errors…");
      try {
        const checked = await reviewScene(scene, { reference: ref, topic: topicPrompt, signal: opts?.signal });
        scene = checked.scene;
        issues.push(...checked.issues);
      } catch (e) {
        if (opts?.signal?.aborted) throw e;
        issues.push(`The check step failed (${(e as Error).message}) — showing the first draft.`);
      }
    }
    return sceneResult(scene, { issues, warnings: first.warnings, reference: ref });
  } catch (e) {
    if (opts?.signal?.aborted || !isContentFailure(e)) throw e;
    status("The structured copy failed — drawing it freehand instead…");
    const res = await generateFreeformSvg(topicPrompt, { ...opts, referenceImage: ref });
    return { ...res, warnings: [`Structured drawing failed (${(e as Error).message}); this one was drawn freehand.`] };
  }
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
  const { width, height } = svgDimensions(safe);
  const item: MediaItem = {
    id: newMediaId(),
    title: input.title.trim().slice(0, 120) || "Custom AI medical diagram",
    caption: "Schematic medical diagram",
    description: input.description.trim().slice(0, 400) || input.title.trim(),
    kind: "diagram",
    system: input.system,
    tags: normalizeTags(input.tags.length ? input.tags : input.title.split(/\s+/)),
    origin: "generated_graph",
    sourceRef: "AI Custom SVG Creator",
    attribution: "Custom AI-generated textbook SVG diagram",
    dataUrl: svgToDataUrl(safe),
    width,
    height,
    usage: input.usage ?? "teaching",
    createdAt: Date.now(),
  };
  return saveMedia(item);
}
