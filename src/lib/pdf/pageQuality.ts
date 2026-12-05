// Local, zero-token check of how well a PDF page's text was extracted, so only the pages that
// need it are re-read by the vision model (First Aid's two-column pages, tables, image-heavy pages…).

export type PageQuality = "good" | "check" | "poor";

export interface QualityReport {
  quality: PageQuality;
  /** 0 (unusable) – 1 (clean) */
  score: number;
  issues: string[];
}

export function assessPageText(raw: string): QualityReport {
  const text = raw ?? "";
  const chars = text.replace(/\s/g, "");
  const issues: string[] = [];
  let score = 1;

  if (chars.length < 120) {
    return {
      quality: "poor",
      score: chars.length < 20 ? 0 : 0.2,
      issues: [chars.length < 20 ? "No text — scanned or image-only page." : "Almost no text — mostly images, diagrams or a scanned page."],
    };
  }

  // Garbled characters: replacement glyphs, private-use (symbol fonts), control chars, mojibake.
  const garbled = (text.match(/[�-\u0000-\u0008\u000B\u000C\u000E-\u001F]/g) ?? []).length + (text.match(/Ã.|â€.|Â./g) ?? []).length * 2;
  if (garbled / chars.length > 0.01) {
    issues.push("Garbled characters (symbol fonts or broken encoding).");
    score -= Math.min(0.8, 0.3 + (garbled / chars.length) * 10);
  }

  const words = text.split(/\s+/).filter(Boolean);
  // Letters spaced apart: "N e p h r o t i c"
  const singles = words.filter((w) => /^[A-Za-z]$/.test(w) && !/^[aAI]$/.test(w)).length;
  if (words.length > 40 && singles / words.length > 0.12) {
    issues.push("Letters spaced apart — words split into single characters.");
    score -= 0.4;
  }
  // Words glued together: "nephroticsyndromecauses"
  const glued = words.filter((w) => w.length > 24 && !/:\/\/|www\./i.test(w) && (w.match(/[A-Za-z]/g)?.length ?? 0) / w.length > 0.8).length;
  if (words.length > 40 && glued / words.length > 0.02) {
    issues.push("Words run together (missing spaces).");
    score -= 0.3;
  }
  // Table / diagram label soup: lots of tiny lines.
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const tiny = lines.filter((l) => l.split(/\s+/).length <= 2).length;
  if (lines.length >= 25 && tiny / lines.length > 0.55) {
    issues.push("Mostly short fragments — a table, flowchart or labelled diagram whose reading order may be jumbled.");
    score -= 0.35;
  }
  // Sentences cut mid-way and continued much later (two columns read across): many lines ending without
  // punctuation followed by a line starting lower-case is normal wrapping; lines starting lower-case
  // right after a heading-like line are a column-merge hint.
  const midJoins = lines.filter((l, i) => i > 0 && /^[a-z]/.test(l) && /[A-Z][A-Z ]{6,}$/.test(lines[i - 1])).length;
  if (midJoins >= 3) {
    issues.push("Possible column mix-up — text from side-by-side columns may be interleaved.");
    score -= 0.25;
  }

  score = Math.max(0, Math.min(1, score));
  return { quality: score >= 0.75 ? "good" : score >= 0.4 ? "check" : "poor", score, issues };
}

/** Quality fields stored with a freshly extracted page. */
export function extractedPageFields(text: string): { textSource: "extracted"; quality: PageQuality; qualityIssues: string[] } {
  const r = assessPageText(text);
  return { textSource: "extracted", quality: r.quality, qualityIssues: r.issues };
}

/** Quality of a stored page: AI-read and hand-edited pages count as good; older records are assessed on the fly. */
export function pageQualityOf(p: { text: string; textSource?: string; quality?: PageQuality; qualityIssues?: string[]; needsCheck?: boolean }): {
  quality: PageQuality;
  issues: string[];
} {
  if (p.textSource === "ai" || p.textSource === "user") return { quality: "good", issues: [] };
  if (p.quality) return { quality: p.quality, issues: p.qualityIssues ?? [] };
  const r = assessPageText(p.text);
  return { quality: r.quality, issues: r.issues };
}
