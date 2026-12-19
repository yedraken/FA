// One-tap image inclusion presets for Create Block. Each preset sets every image-related switch, so the
// individual checkboxes below stay the source of truth and a manual change simply shows "Custom".

import type { BlockSettings } from "../types";

export type ImageSettings = Pick<
  BlockSettings,
  "useReservoirImages" | "imagePractice" | "autoSearchOnlineImages" | "faExplanationFigures" | "onlineExplanationImages" | "generateGraphs"
>;

export interface ImagePreset {
  id: "text_only" | "graphs_only" | "verified_explanations" | "image_practice" | "maximum";
  label: string;
  hint: string;
  /** Rough relative API cost so the choice is honest about Vision calls */
  cost: "none" | "low" | "medium" | "high";
  values: Required<ImageSettings>;
}

export const IMAGE_PRESETS: ImagePreset[] = [
  {
    id: "text_only",
    label: "Text only",
    hint: "No figures or graphs. Fastest and cheapest.",
    cost: "none",
    values: { useReservoirImages: false, imagePractice: false, autoSearchOnlineImages: false, faExplanationFigures: false, onlineExplanationImages: false, generateGraphs: false },
  },
  {
    id: "graphs_only",
    label: "Graphs & diagrams",
    hint: "Generated graphs, ECGs and pathways only. No image search or Vision checks.",
    cost: "none",
    values: { useReservoirImages: false, imagePractice: false, autoSearchOnlineImages: false, faExplanationFigures: false, onlineExplanationImages: false, generateGraphs: true },
  },
  {
    id: "verified_explanations",
    label: "Verified explanations",
    hint: "Recommended. Vision-checked Reservoir figures and First Aid pages, shown after answering.",
    cost: "low",
    values: { useReservoirImages: true, imagePractice: false, autoSearchOnlineImages: false, faExplanationFigures: true, onlineExplanationImages: false, generateGraphs: true },
  },
  {
    id: "image_practice",
    label: "Image practice",
    hint: "Adds verified clinical exhibits to vignettes (histology, imaging, ECGs) before you answer.",
    cost: "medium",
    values: { useReservoirImages: true, imagePractice: true, autoSearchOnlineImages: false, faExplanationFigures: true, onlineExplanationImages: false, generateGraphs: true },
  },
  {
    id: "maximum",
    label: "Maximum visuals",
    hint: "Everything above plus open online image search, each checked by Vision AI.",
    cost: "high",
    values: { useReservoirImages: true, imagePractice: true, autoSearchOnlineImages: true, faExplanationFigures: true, onlineExplanationImages: true, generateGraphs: true },
  },
];

/** Current values with the app's defaults filled in (undefined means "on" for the opt-out switches). */
export function effectiveImageSettings(s: Partial<BlockSettings>): Required<ImageSettings> {
  return {
    useReservoirImages: s.useReservoirImages !== false,
    imagePractice: !!s.imagePractice,
    autoSearchOnlineImages: !!s.autoSearchOnlineImages,
    faExplanationFigures: s.faExplanationFigures !== false,
    onlineExplanationImages: !!s.onlineExplanationImages,
    generateGraphs: s.generateGraphs !== false,
  };
}

/** The preset the current switches match, or null when they've been customised. */
export function detectImagePreset(s: Partial<BlockSettings>): ImagePreset["id"] | null {
  const cur = effectiveImageSettings(s);
  const keys = Object.keys(cur) as (keyof ImageSettings)[];
  return IMAGE_PRESETS.find((p) => keys.every((k) => p.values[k] === cur[k]))?.id ?? null;
}

export function applyImagePreset<T extends Partial<BlockSettings>>(settings: T, id: ImagePreset["id"]): T {
  const p = IMAGE_PRESETS.find((x) => x.id === id);
  return p ? { ...settings, ...p.values } : settings;
}
