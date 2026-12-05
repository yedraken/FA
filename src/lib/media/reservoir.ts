// Local Image Reservoir (IndexedDB "media" store), downscaling, optional AI auto-tagging,
// and zero-token local relevance matching for question generation.

import { activeAiConfig, hasKey } from "../ai/client";
import { callJson, PROVIDERS } from "../ai/providers";
import { coerceSystem } from "../ai/schemas";
import { deleteOne, getAll, getOne, putOne } from "../db/qbankDb";
import { ORGAN_SYSTEMS, type Exam, type MediaItem, type MediaKind, type OrganSystem } from "../types";
import { uid } from "../util/id";

export const MEDIA_KINDS: { id: MediaKind; label: string; blindedCaption: string }[] = [
  { id: "histology", label: "Histology", blindedCaption: "Histopathologic section" },
  { id: "pathology", label: "Gross Pathology", blindedCaption: "Gross specimen" },
  { id: "radiology", label: "Radiology / Imaging", blindedCaption: "Diagnostic imaging study" },
  { id: "dermatology", label: "Dermatology / Clinical", blindedCaption: "Clinical photograph" },
  { id: "ecg", label: "ECG", blindedCaption: "Electrocardiogram tracing" },
  { id: "microbiology", label: "Microbiology / Smear", blindedCaption: "Microscopic smear" },
  { id: "anatomy", label: "Anatomy", blindedCaption: "Anatomic diagram" },
  { id: "graph", label: "Graph / Curve", blindedCaption: "Physiologic / quantitative graph" },
  { id: "diagram", label: "Pathway / Diagram", blindedCaption: "Schematic diagram" },
  { id: "other", label: "Other Exhibit", blindedCaption: "Clinical exhibit" },
];

export function defaultBlindedCaption(kind: MediaKind): string {
  return MEDIA_KINDS.find((k) => k.id === kind)?.blindedCaption ?? "Clinical exhibit";
}

export async function listMedia(): Promise<MediaItem[]> {
  const items = await getAll("media");
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getMedia(id: string): Promise<MediaItem | undefined> {
  return getOne("media", id);
}

export async function saveMedia(item: MediaItem): Promise<MediaItem> {
  await putOne("media", item);
  return item;
}

export async function deleteMedia(id: string): Promise<void> {
  await deleteOne("media", id);
}

export async function downscaleDataUrl(
  dataUrl: string,
  maxSide = 1400,
): Promise<{ dataUrl: string; width: number; height: number }> {
  if (dataUrl.startsWith("data:image/svg+xml")) {
    return { dataUrl, width: 640, height: 420 };
  }
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("Could not decode image"));
    i.src = dataUrl;
  });
  const w0 = img.naturalWidth || 1;
  const h0 = img.naturalHeight || 1;
  const scale = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  if (scale >= 1 && /^data:image\/(jpeg|webp|png)/.test(dataUrl) && dataUrl.length < 400_000) {
    return { dataUrl, width: w, height: h };
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(img, 0, 0, w, h);
  const keepPng = dataUrl.startsWith("data:image/png");
  return {
    dataUrl: canvas.toDataURL(keepPng ? "image/png" : "image/jpeg", 0.86),
    width: w,
    height: h,
  };
}

export function normalizeTags(raw: string | string[]): string[] {
  const arr = Array.isArray(raw) ? raw : raw.split(/[,;\n]+/);
  return Array.from(
    new Set(
      arr
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length >= 2)
        .slice(0, 20),
    ),
  );
}

/** Optional cheap 1-call AI auto-tagging for a cropped First Aid / uploaded figure. */
export async function autoTagMediaImage(
  dataUrl: string,
  opts?: { hint?: string; exam?: Exam },
): Promise<{
  title: string;
  caption: string;
  description: string;
  kind: MediaKind;
  system: OrganSystem;
  tags: string[];
  /** 0–1: how sure the model is about what the image shows */
  confidence: number;
  /** false for logos, icons, decorative banners, page furniture */
  isMedicalFigure: boolean;
  /** What the model was unsure about */
  uncertainty: string;
}> {
  const cfg = activeAiConfig();
  if (!hasKey() || !PROVIDERS[cfg.provider].vision) {
    throw new Error("Add a vision-capable AI key (Gemini, OpenAI, or Claude) in Settings to auto-tag images.");
  }
  const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.*)$/);
  if (!m) throw new Error("Unsupported image format for auto-tagging.");
  const kinds = MEDIA_KINDS.map((k) => k.id).join(", ");
  const systems = ORGAN_SYSTEMS.join(", ");
  const raw = await callJson<Record<string, unknown>>(cfg, {
    system: `You catalog medical images for a USMLE QBank reservoir.
Return JSON with:
- "title": short descriptive name for the user's library (<= 8 words, can name the condition)
- "caption": BLINDED NBME exhibit label shown to examinees (e.g. "Histology section (H&E)", "Chest radiograph", "12-lead ECG") — MUST NEVER state the diagnosis or pathognomonic buzzword!
- "description": concise 1-2 sentence objective visual description (what cells/structures/findings are visible)
- "kind": one of [${kinds}]
- "system": one of [${systems}]
- "tags": 4-8 lowercase keywords (condition, finding, stain/modality, organ)
- "isMedicalFigure": false if this is a logo, icon, avatar, UI button, decorative banner or page furniture rather than a medical figure/table/diagram
- "confidence": 0-1, how sure you are of the title/kind/system (below 0.6 if the image is low-resolution, cropped, ambiguous, or you are guessing the condition)
- "uncertainty": short note on what you are unsure about (empty if confident)
Use the source context (page text near the figure) when it names the figure, but describe only what is visible.
Return ONLY valid JSON.`,
    prompt: opts?.hint ? `Source context hint: ${opts.hint}` : "Catalog this medical figure.",
    images: [{ mimeType: m[1], base64: m[2] }],
    maxTokens: 700,
  });

  const rawKind = String(raw.kind ?? "other").toLowerCase() as MediaKind;
  const kind = MEDIA_KINDS.some((k) => k.id === rawKind) ? rawKind : "other";
  const system = coerceSystem(raw.system, opts?.exam ?? "step1");
  return {
    title: String(raw.title || "Medical figure").trim().slice(0, 100),
    caption: String(raw.caption || defaultBlindedCaption(kind)).trim().slice(0, 120),
    description: String(raw.description || "").trim().slice(0, 300),
    kind,
    system,
    tags: normalizeTags(Array.isArray(raw.tags) ? raw.tags.map(String) : String(raw.tags ?? "")),
    confidence: Math.min(1, Math.max(0, Number(raw.confidence ?? 0.5) || 0)),
    isMedicalFigure: raw.isMedicalFigure !== false,
    uncertainty: String(raw.uncertainty ?? "").trim().slice(0, 200),
  };
}

/** Labels at or above this confidence are saved as-is; below it they go to the "Needs your label" queue. */
export const LABEL_CONFIDENCE_THRESHOLD = 0.6;

// ---------- Zero-token Local Reservoir Matcher ----------

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "what", "which", "most", "likely",
  "patient", "presents", "shows", "show", "normal", "high", "low", "cells", "cell", "disease", "syndrome",
  "condition", "acute", "chronic", "clinical", "finding", "findings", "history", "treatment", "therapy",
  "first", "line", "management", "step", "cause", "causes", "due", "after", "before", "associated",
]);

export function tokenizeMedicalText(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  );
}

export interface ReservoirMatchQuery {
  title: string;
  fact: string;
  hiddenDiagnosis?: string;
  testedConcept?: string;
  system?: OrganSystem;
}

/**
 * Matches a blueprint slot / fact to the best unused MediaItem in the user's local Reservoir
 * using zero API tokens. Returns null when no item clears a strict relevance threshold.
 */
export function matchReservoirMedia(
  query: ReservoirMatchQuery,
  pool: MediaItem[],
  usedIds: Set<string>,
): MediaItem | null {
  if (!pool.length) return null;
  const qText = [query.hiddenDiagnosis, query.testedConcept, query.title, query.fact].filter(Boolean).join(" ");
  const qTokens = tokenizeMedicalText(qText);
  if (!qTokens.length) return null;
  const qLower = qText.toLowerCase();

  let best: { item: MediaItem; score: number } | null = null;
  for (const item of pool) {
    if (usedIds.has(item.id)) continue;
    let score = 0;

    // Exact multi-word tag hits are strong signals
    for (const tag of item.tags) {
      const tl = tag.toLowerCase();
      if (tl.length >= 3 && qLower.includes(tl)) {
        score += tl.includes(" ") ? 7 : 4;
      }
    }

    const titleTokens = new Set(tokenizeMedicalText(item.title));
    const descTokens = new Set(tokenizeMedicalText(item.description));
    for (const qt of qTokens) {
      if (titleTokens.has(qt)) score += 3;
      else if (descTokens.has(qt)) score += 1.5;
    }

    if (score > 0 && query.system && item.system.toLowerCase() === query.system.toLowerCase()) {
      score += 1.5;
    }

    if (score >= 4.5 && (!best || score > best.score)) {
      best = { item, score };
    }
  }

  return best?.item ?? null;
}

export function newMediaId(): string {
  return uid("med");
}
