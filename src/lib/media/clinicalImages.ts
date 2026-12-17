import type { MediaItem } from "../types";
import { rankReservoirMedia } from "./reservoir";
export const BOOKS = "fa:clinical-books";
export function preferred(): string[] {
  try {
    const a = JSON.parse(localStorage.getItem(BOOKS) || "[]");
    return Array.isArray(a) ? a.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function allowed(m: MediaItem, ids: string[]) {
  return !ids.length || !m.pdfDocId || ids.includes(m.pdfDocId);
}
export function sameStudy(m: MediaItem, kind?: string) {
  const title = [m.title, ...m.tags, m.description].join(" ");
  if (kind === "cxr") return /\b(cxr|chest (x[- ]?ray|radiograph)|chest film)\b/i.test(title);
  if (kind === "ct") return /\b(ct\w*|computed tomography)\b/i.test(title);
  if (kind === "us") return /\b(us|uss|ultrasound|sonogram|sonography|doppler)\b/i.test(title);
  return true;
}
export function teachingMatch(
  items: MediaItem[],
  diagnosis: string,
  fact: string,
  used = new Set<string>(),
  kind?: string,
) {
  const ids = preferred();
  const terms =
    diagnosis
      .toLowerCase()
      .match(/[a-z0-9]{4,}/g)
      ?.filter(
        (t) =>
          ![
            "left",
            "right",
            "acute",
            "chronic",
            "with",
            "chest",
            "pain",
            "severe",
            "mild",
            "head",
            "normal",
            "lung",
            "scan",
            "patient",
            "possible",
          ].includes(t),
      ) ?? [];
  const candidates = items.filter(
    (m) =>
      !m.needsLabel &&
      allowed(m, ids) &&
      ["radiology", "anatomy", "histology", "pathology"].includes(m.kind) &&
      sameStudy(m, kind) &&
      terms.some((t) => [m.title, ...m.tags].join(" ").toLowerCase().includes(t)),
  );
  // Only for released explanations. Never change the original item or its blinding policy.
  const ranked = rankReservoirMedia(
    { title: diagnosis, hiddenDiagnosis: diagnosis, fact },
    candidates.map((m) => ({ ...m, usage: "exhibit" as const })),
    used,
    5,
  );
  const hit =
    ranked.find((m) => ids.includes(m.pdfDocId ?? "")) ??
    ranked[0] ??
    candidates.find((m) => !used.has(m.id) && m.tags.some((t) => terms.includes(t.toLowerCase())));
  return hit ? candidates.find((m) => m.id === hit.id) : undefined;
}
