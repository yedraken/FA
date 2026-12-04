// Stage 2 (deterministic half): allocate question slots across facts, styles and formats
// from the sliders and checkboxes. The model then plans each slot (prompts/itemWriter.ts).

import type { BlockSettings, ExtractedFact, FactKind, ItemFormat, ItemStyle } from "../types";
import type { BlueprintSlot } from "./schemas";

/** Small seeded PRNG so allocation is reproducible in tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], rnd: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function spread<T>(n: number, aCount: number, a: T, b: T, rnd: () => number): T[] {
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(i < aCount ? a : b);
  return shuffle(out, rnd);
}

export function allocateSlots(
  facts: ExtractedFact[],
  settings: Pick<BlockSettings, "count" | "uworldPercent" | "nichePercent" | "formats">,
  seed = Date.now(),
): BlueprintSlot[] {
  const rnd = mulberry32(seed);
  const selected = facts.filter((f) => f.selected);
  if (!selected.length) throw new Error("Select at least one fact to test.");
  const n = Math.max(1, Math.min(40, Math.round(settings.count)));

  const pools: Record<FactKind, ExtractedFact[]> = {
    big_concept: selected.filter((f) => f.kind === "big_concept"),
    niche_pearl: selected.filter((f) => f.kind === "niche_pearl"),
  };
  let nicheCount = Math.round((n * settings.nichePercent) / 100);
  if (!pools.niche_pearl.length) nicheCount = 0;
  if (!pools.big_concept.length) nicheCount = n;
  const granularities = spread<FactKind>(n, nicheCount, "niche_pearl", "big_concept", rnd);

  const uworldCount = Math.round((n * settings.uworldPercent) / 100);
  const styles = spread<ItemStyle>(n, uworldCount, "uworld", "free120", rnd);

  const formats: ItemFormat[] = settings.formats.length ? settings.formats : ["vignette"];

  // Fact queues: starred first, then the rest shuffled; recycle when exhausted.
  const queues: Record<FactKind, ExtractedFact[]> = { big_concept: [], niche_pearl: [] };
  const refill = (k: FactKind) => {
    const pool = pools[k];
    queues[k] = [...pool.filter((f) => f.starred), ...shuffle(pool.filter((f) => !f.starred), rnd)];
  };

  const formatCycle = shuffle(formats, rnd);
  const slots: BlueprintSlot[] = [];
  for (let i = 0; i < n; i++) {
    const g = granularities[i];
    if (!queues[g].length) refill(g);
    const fact = queues[g].shift()!;
    const style = styles[i];
    let format = formatCycle[i % formatCycle.length];
    // EHR charts are a Free 120 convention; UWorld-style slots render the same case as a full vignette.
    if (format === "ehr" && style === "uworld") format = formats.includes("vignette") ? "vignette" : formats.find((f) => f !== "ehr") ?? "vignette";
    slots.push({ slot: i + 1, factId: fact.id, style, format, granularity: g });
  }
  return slots;
}
