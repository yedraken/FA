// Persistent clinical guideline style preference (US vs UK vs Compare Both) + AI Guideline Fact-Checker
// for clinical pearls, notes, flashcards, and Ward debriefs.

import { useSyncExternalStore } from "react";
import { activeAiConfig } from "./ai/client";
import { callJson } from "./ai/providers";
import { JSON_ONLY } from "./ai/prompts/nbmeRules";

export type GuidelineStyle = "us" | "uk" | "both";

export const GUIDELINE_STYLES: { id: GuidelineStyle; label: string; short: string; hint: string }[] = [
  { id: "us", label: "US (AHA / IDSA / ADA / USMLE)", short: "US", hint: "USMLE / NBME, ACC/AHA, IDSA, ADA, USPSTF, ACG" },
  { id: "uk", label: "UK (NICE / BNF / BTS / SIGN)", short: "UK", hint: "NICE, BNF, BTS, SIGN, UK Resus Council, NEWS2" },
  { id: "both", label: "Compare US & UK", short: "US vs UK", hint: "Show both US (AHA/IDSA/USMLE) and UK (NICE/BNF) guidance and highlight any divergences" },
];

const KEY = "fa-qbank:guideline-style";
const EVENT = "fa-qbank:guideline-style-changed";
const SERVER_SNAPSHOT: GuidelineStyle = "both";

let cached: GuidelineStyle | null = null;

export function getGuidelineStyle(): GuidelineStyle {
  if (cached) return cached;
  if (typeof window === "undefined") return SERVER_SNAPSHOT;
  try {
    const v = window.localStorage.getItem(KEY);
    cached = v === "us" || v === "uk" || v === "both" ? v : "both";
  } catch {
    cached = "both";
  }
  return cached;
}

export function setGuidelineStyle(next: GuidelineStyle): void {
  cached = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      /* ignore quota errors */
    }
    window.dispatchEvent(new Event(EVENT));
  }
}

function subscribe(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useGuidelineStyle(): GuidelineStyle {
  return useSyncExternalStore(subscribe, getGuidelineStyle, () => SERVER_SNAPSHOT);
}

export function guidelineStylePromptHint(style: GuidelineStyle): string {
  if (style === "uk") {
    return "CLINICAL GUIDELINE STYLE: Follow UK practice (NICE, BNF, BTS, SIGN, UK Resuscitation Council, NEWS2) for first-line management, drug names (paracetamol, salbutamol, adrenaline, furosemide, co-amoxiclav), and escalation thresholds.";
  }
  if (style === "us") {
    return "CLINICAL GUIDELINE STYLE: Follow US / USMLE practice (ACC/AHA, IDSA, ADA, USPSTF, ACG, ACLS/ATLS) for first-line management, drug names (acetaminophen, albuterol, epinephrine, furosemide, amoxicillin-clavulanate), and exam thresholds.";
  }
  return "CLINICAL GUIDELINE STYLE: Teach universal evidence-based medicine, noting key US (ACC/AHA, IDSA, ADA, USMLE) vs UK (NICE, BNF, BTS, NEWS2) differences briefly when first-line drugs, cut-offs, or escalation rules diverge.";
}

export type GuidelineVerdict = "verified" | "nuance" | "caution";

export interface GuidelineCheckResult {
  verdict: GuidelineVerdict;
  summary: string;
  usGuideline: string;
  ukGuideline: string;
  usUkDiff?: string;
  correctedPearl?: string;
  caveats: string[];
  checkedAt: number;
  style: GuidelineStyle;
}

const str = (x: unknown) => (typeof x === "string" ? x.trim() : x == null ? "" : String(x).trim());

export function normalizeGuidelineCheck(raw: unknown, style: GuidelineStyle): GuidelineCheckResult {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const vRaw = str(r.verdict).toLowerCase();
  const verdict: GuidelineVerdict =
    vRaw === "verified" || vRaw === "accurate" || vRaw === "ok"
      ? "verified"
      : vRaw === "caution" || vRaw === "incorrect" || vRaw === "outdated" || vRaw === "unsafe"
        ? "caution"
        : "nuance";
  const caveats = Array.isArray(r.caveats) ? r.caveats.map(str).filter(Boolean).slice(0, 5) : [];
  return {
    verdict,
    summary: str(r.summary) || "Review against current local guidelines before applying clinically.",
    usGuideline: str(r.usGuideline) || "See current US specialty society guidance (ACC/AHA, IDSA, ADA, USPSTF).",
    ukGuideline: str(r.ukGuideline) || "See current UK guidance (NICE, BNF, BTS, SIGN).",
    ...(str(r.usUkDiff) ? { usUkDiff: str(r.usUkDiff) } : {}),
    ...(str(r.correctedPearl) ? { correctedPearl: str(r.correctedPearl) } : {}),
    caveats,
    checkedAt: Date.now(),
    style,
  };
}

const GUIDELINE_CHECK_SYSTEM = `You are a meticulous clinical guideline fact-checker helping a medical student avoid learning outdated, unsafe, or region-confused pearls.
Evaluate the clinical statement / pearl carefully against BOTH:
1. US guidelines & USMLE standards (ACC/AHA, IDSA, ADA, USPSTF, ACG, GOLD, KDIGO, ACLS/ATLS).
2. UK guidelines (NICE, BNF, BTS, SIGN, UK Resuscitation Council, JBDS for DKA, NEWS2).

Choose ONE verdict:
- "verified": medically accurate and aligned with current US & UK guidance (no dangerous error or major regional trap).
- "nuance": mostly right, BUT has an important caveat, threshold/drug-of-choice update, or a meaningful US vs UK divergence the student must know (e.g., DKA fluid/insulin protocol, CAP empiric antibiotics, aspirin/statin primary prevention, asthma SABA-only ban, hypertension first-line by age/ethnicity, screening ages, heparin/DOAC naming).
- "caution": contains a factual error, outdated practice, unsafe management step, or dangerous confusion (e.g., wrong first-line drug, missed contraindication, wrong cut-off).

Rules:
- Never fabricate guideline numbers, NICE NG codes, or drug doses you are not sure of — name the guideline body cleanly if unsure of an exact publication year/number.
- Keep every field crisp, practical, and ≤ 2 sentences.
- If verdict is "nuance" or "caution", ALWAYS provide "correctedPearl": a tight, exam-safe rewritten version of the pearl tailored to the student's preferred style.
- For "verified", omit "correctedPearl" (or leave empty).

Output JSON:
{
  "verdict": "verified" | "nuance" | "caution",
  "summary": "1–2 sentence bottom-line verdict",
  "usGuideline": "Current US / USMLE stance (cite body e.g. ACC/AHA, IDSA, ADA)",
  "ukGuideline": "Current UK stance (cite body e.g. NICE, BNF, BTS, JBDS)",
  "usUkDiff": "Key US vs UK difference if any (or empty string if aligned)",
  "correctedPearl": "Optional rewritten accurate pearl if nuance/caution",
  "caveats": ["up to 3 short clinical/safety caveats or exceptions"]
}
${JSON_ONLY}`;

/** Searches on the official sites, for checking the AI's answer against the real guideline. */
export function guidelineSearchLinks(topic: string, style: GuidelineStyle): { label: string; href: string }[] {
  const q = encodeURIComponent(topic.replace(/[*_`#{}[\]]/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 8).join(" "));
  const uk = [
    { label: "Search NICE", href: `https://www.nice.org.uk/search?q=${q}` },
    { label: "Search BNF", href: `https://bnf.nice.org.uk/search/?q=${q}` },
  ];
  const us = [{ label: "Search practice guidelines (PubMed)", href: `https://pubmed.ncbi.nlm.nih.gov/?term=${q}+AND+practice+guideline%5Bpt%5D` }];
  return style === "uk" ? uk : style === "us" ? us : [...uk, ...us];
}

export async function verifyClinicalPearl(
  input: { text: string; title?: string; topic?: string; context?: string },
  style: GuidelineStyle = getGuidelineStyle(),
  signal?: AbortSignal,
): Promise<GuidelineCheckResult> {
  const prompt = [
    `Preferred style: ${style === "us" ? "US (USMLE / ACC-AHA / IDSA / ADA)" : style === "uk" ? "UK (NICE / BNF / BTS / SIGN)" : "Compare US & UK side-by-side"}`,
    input.topic ? `Topic: ${input.topic}` : "",
    input.title ? `Title: ${input.title}` : "",
    input.context ? `Context: ${input.context.slice(0, 600)}` : "",
    `Clinical pearl / statement to verify:\n${input.text.slice(0, 2200)}`,
    "Verify against US and UK clinical guidelines as JSON.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const raw = await callJson<Record<string, unknown>>(activeAiConfig(), {
    system: GUIDELINE_CHECK_SYSTEM,
    prompt,
    maxTokens: 1600,
    thinkingBudget: 0,
    signal,
    label: "guidelines:check",
  });
  return normalizeGuidelineCheck(raw, style);
}
