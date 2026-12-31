// Feature flag and staged rollout configuration for Import Bank V2.
// Allows enabling V2 per input family (text, pdf, screenshots) and running side-by-side comparison
// against the legacy importer without doubling provider calls or writing a second bank.

export type ImportInputFamily = "text" | "pdf" | "screenshots";

export interface ImportV2Config {
  /** Master switch for Import Bank V2 reconstruction. */
  enabled: boolean;
  /** Per-family enablement for staged release. */
  families: Record<ImportInputFamily, boolean>;
  /**
   * Side-by-side comparison mode: runs both legacy and V2 on the exact same extracted text/OCR
   * (zero duplicate provider calls, zero extra DB writes) and logs the per-question manifest diff.
   */
  compareMode: boolean;
}

const STORAGE_KEY = "fa_import_v2_config";

const DEFAULT_CONFIG: ImportV2Config = {
  enabled: false,
  families: {
    text: true,
    pdf: true,
    screenshots: true,
  },
  compareMode: false,
};

let memoryOverride: ImportV2Config | null = null;

export function getImportV2Config(): ImportV2Config {
  if (memoryOverride) return { ...memoryOverride, families: { ...memoryOverride.families } };
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return { ...DEFAULT_CONFIG, families: { ...DEFAULT_CONFIG.families } };
    const parsed = JSON.parse(raw) as Partial<ImportV2Config>;
    return {
      enabled: parsed.enabled === true,
      families: {
        text: parsed.families?.text ?? DEFAULT_CONFIG.families.text,
        pdf: parsed.families?.pdf ?? DEFAULT_CONFIG.families.pdf,
        screenshots: parsed.families?.screenshots ?? DEFAULT_CONFIG.families.screenshots,
      },
      compareMode: parsed.compareMode === true,
    };
  } catch {
    return { ...DEFAULT_CONFIG, families: { ...DEFAULT_CONFIG.families } };
  }
}

export function setImportV2Config(next: Partial<ImportV2Config> & { families?: Partial<Record<ImportInputFamily, boolean>> }): ImportV2Config {
  const cur = getImportV2Config();
  const merged: ImportV2Config = {
    enabled: next.enabled ?? cur.enabled,
    families: {
      ...cur.families,
      ...(next.families ?? {}),
    },
    compareMode: next.compareMode ?? cur.compareMode,
  };
  memoryOverride = merged;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    /* ignore storage errors in restricted environments */
  }
  return merged;
}

export function resetImportV2Config(): void {
  memoryOverride = null;
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function isImportV2Active(family: ImportInputFamily): boolean {
  const cfg = getImportV2Config();
  return cfg.enabled && cfg.families[family];
}
