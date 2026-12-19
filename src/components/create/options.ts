/** Labels and defaults for the Create page's block configuration. */
import type { Exam, ItemFormat } from "@/lib/types";

export const FORMAT_OPTIONS: Record<Exam, { id: ItemFormat; label: string; hint: string }[]> = {
  step1: [
    { id: "vignette", label: "Standard vignette", hint: "Classic NBME clinical stem" },
    { id: "ehr", label: "Free 120 EHR chart tabs", hint: "H&P / Vitals / Labs tabs (Free 120 style items)" },
    { id: "arrow", label: "Arrow physiology tables", hint: "↑ / ↓ / ↔ rows" },
    { id: "experimental", label: "Experimental bench stems", hint: "Knockouts, infusions, cell culture" },
  ],
  step2ck: [
    { id: "vignette", label: "Standard vignette", hint: "Lean CMS / shelf-style clinical stem" },
    { id: "ehr", label: "Multi-tab EHR chart", hint: "ED triage / vital-sign trend / labs & imaging / home meds" },
    { id: "abstract", label: "Drug ad / abstract sets", hint: "Split-screen stimulus + 2 linked biostats/EBM questions" },
  ],
  msra_cps: [
    { id: "msra_sba", label: "MSRA SBA (5–8 options)", hint: "Single Best Answer, 25–75 words, UK FY2 / NICE / BNF" },
    { id: "msra_emq", label: "MSRA EMQ (7–10 options)", hint: "Extended Matching Question set (2–3 linked stems per theme)" },
  ],
};

export const DEFAULT_FORMATS: Record<Exam, ItemFormat[]> = {
  step1: ["vignette", "ehr", "arrow"],
  step2ck: ["vignette", "ehr", "abstract"],
  msra_cps: ["msra_sba", "msra_emq"],
};

/** Style-blend slider label (Free 120 / NBME ↔ UWorld). */
export function blendLabel(v: number, step2 = false) {
  if (step2) {
    if (v <= 10) return "100% NBME Free 120 / CMS";
    if (v >= 90) return "100% UWorld learning style";
  }
  if (v <= 10) return "100% Free 120 concise";
  if (v >= 90) return "100% UWorld 3rd-order";
  if (v >= 40 && v <= 60) return "Balanced hybrid";
  return v < 50 ? `${100 - v}% Free 120 / ${v}% UWorld` : `${v}% UWorld / ${100 - v}% Free 120`;
}

/** Niche-share slider label. */
export function granLabel(v: number) {
  if (v <= 10) return "Big mechanisms";
  if (v >= 90) return "Heavy niche FA traps";
  if (v >= 40 && v <= 60) return "Balanced";
  return `${100 - v}% big / ${v}% niche`;
}
