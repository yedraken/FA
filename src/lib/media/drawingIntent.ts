import type { Living } from "./living";

export type DrawingChoice = "auto" | "living" | "structured" | "freeform" | "reaction";

// Decide from the requested representation, never the name of the organ.
export function drawingMode(prompt: string, choice: DrawingChoice = "auto", hasReference = false) {
  if (choice !== "auto") return choice;
  const text = prompt.toLowerCase().replace(/[-_‐‑–—]+/g, " ");
  // Preserve the copy workflow when the prompt is just a generated filename.
  if (hasReference && /^recreate this diagram exactly[:.]/.test(text.trim())) return "structured";
  const positive = text.replace(
    /\b(?:no|without|not|avoid|don't use)\s+(?:a\s+)?(?:flow\s*chart|table|mind map|boxes)\b/g,
    "",
  );
  if (
    /\b(flow\s*charts?|concept maps?|mind maps?|comparison tables?|decision trees?|block diagrams?|swimlanes?)\b/.test(
      positive,
    )
  )
    return "structured";
  if (
    /\b(anatom(?:y|ical|ically)|histolog(?:y|ical)|microanatomy|ultrastructure|morphology|cross section(?:al)?|cut ?away|longitudinal section|sagittal|coronal|transverse section|dissection|label(?:led|ed) (?:view|illustration)|internal structures?|structure of|layers of|parts of)\b/.test(
      text,
    )
  )
    return "living";
  if (
    /\b(pathway|cascade|cycle|algorithm|synthesis|metabolism|flow|compare|comparison|sequence|timeline|graph|curve|chart|mechanism|pathogenesis|regulation|transport|signall?ing)\b/.test(
      text,
    )
  )
    return "structured";
  if (
    /\b(labell?ed|labell?ing|outline of|draw (?:a|an|the)|interior of|external view|anterior view|posterior view|gross specimen|micrograph|sagittal|transverse slice|spatial relationships?|cut section|longitudinal slice|organelles|tissue layers?|nerve plexus|branching pattern)\b/.test(
      text,
    )
  )
    return "living";
  if (/\b(glomerulus|glomeruli|renal corpuscle|glomerular filtration barrier|juxtaglomerular apparatus|nephron|alveolus|alveoli|axon|synapse|capillary bed|axial|cross sectional|ct scan|mri|radiograph|chest x ray|ultrasound|x ray|gross anatomy|renal cortex|cut surface|anatomic landmarks)\b/.test(text)) return "living";
  return "structured";
}

// Reject the classic rows-of-boxes result even when encoded as contours.
export function assertIllustration(scene: Living) {
  const boxes = scene.parts.filter(
    (p) =>
      p.form === "contour" &&
      !p.parent &&
      !p.target &&
      new Set(p.points.map((q) => q[0])).size === 2 &&
      new Set(p.points.map((q) => q[1])).size === 2,
  );
  if (boxes.length >= 3 && boxes.length >= scene.parts.length * 0.7) {
    throw Error(
      "The model returned a box diagram instead of physical structures. Retry with a view or attach a reference.",
    );
  }
}
