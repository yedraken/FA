// Bedside visual exhibit builders for Ward orders (Feature 2):
// - Pure-SVG unlabelled ECG / Acid-Base curves via graphEngine.ts (instant, offline-ready, $0 cost)
// - Local Image Reservoir matching via reservoir.ts
// - Optional Wikimedia Commons / Open-i lookup via onlineSearch.ts for CXR / CT / POCUS / Smears

import type { AcidBaseSpec, EcgPresetId, EcgSpec, GraphSpec } from "../media/graphTypes";
import { fetchImageAsDataUrl } from "../ai/transport";
import { searchWikimediaImages, type OnlineSearchCategory } from "../media/onlineSearch";
import { listMedia, rankReservoirMedia } from "../media/reservoir";
import type { BedsideExhibitKind, WardOrder, WardTruthSheet } from "./types";

export function detectBedsideExhibitKind(label: string): BedsideExhibitKind | null {
  const s = label.toLowerCase();
  if (/\becg\b|\bekg\b|electrocardiogram|rhythm strip/.test(s)) return "ecg";
  if (/chest x-?ray|\bcxr\b|chest radiograph/.test(s)) return "cxr";
  if (/\bct\b|ctpa|computed tomography/.test(s)) return "ct";
  if (/pocus|ultrasound|echo|echocardiogram|doppler|fast scan/.test(s)) return "us";
  if (/\babg\b|\bvbg\b|blood gas/.test(s)) return "abg";
  if (/blood smear|peripheral smear|blood film|gram stain/.test(s)) return "smear";
  return null;
}

export function inferEcgPreset(resultText: string, diagnosis = ""): EcgPresetId {
  const s = `${resultText} ${diagnosis}`.toLowerCase();
  if (/torsades|polymorphic vt/.test(s)) return "torsades";
  if (/ventricular tachycardia|\bvtach\b|\bvt\b|wide[- ]complex tachycardia/.test(s)) return "vtach";
  if (/hyperkal|peaked t|tall t|tented t|sine[- ]wave/.test(s)) return "hyperkalemia";
  if (/st[- ]?elevation|stemi|tombston|convex st|inferior mi|anterior mi|lateral mi/.test(s)) return "stemi";
  if (/atrial flutter|sawtooth/.test(s)) return "aflutter";
  if (/atrial fibrillation|a-?fib|irregularly irregular|absent p/.test(s)) return "afib";
  if (/\bsvt\b|supraventricular tachycardia|avnrt|narrow[- ]complex tachycardia/.test(s)) return "svt";
  if (/complete heart block|third[- ]degree|3rd[- ]degree|av dissociation/.test(s)) return "av_block_3";
  if (/mobitz\s*(ii|2)|2:1 av block/.test(s)) return "av_block_2_mobitz2";
  if (/mobitz\s*(i|1)|wenckebach/.test(s)) return "av_block_2_mobitz1";
  if (/first[- ]degree|1st[- ]degree|prolonged pr/.test(s)) return "av_block_1";
  if (/wpw|wolff[- ]parkinson|delta wave/.test(s)) return "wpw";
  if (/long qt|prolonged qtc|qtc\s*[>≥]?\s*(4[789]\d|5\d\d)/.test(s)) return "long_qt";
  return "normal_sinus";
}

function parseAcidBaseFromText(text: string): { ph: number; hco3: number } | null {
  const phMatch = text.match(/\bph\s*[:=]?\s*(6\.\d+|7\.\d+)/i);
  const hco3Match = text.match(/(?:hco3|bicarb(?:onate)?)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  if (!phMatch && !hco3Match) return null;
  const ph = phMatch ? Math.min(7.8, Math.max(7.0, Number(phMatch[1]))) : 7.35;
  const hco3 = hco3Match ? Math.min(48, Math.max(2, Number(hco3Match[1]))) : 22;
  return { ph, hco3 };
}

/**
 * Deterministically generates an unlabelled pure-SVG GraphSpec for ECG or Blood Gas bedside exhibits.
 * Never reveals the diagnosis in title/caption so the student must interpret the raw trace first.
 */
export function buildBedsideGraphSpec(
  kind: BedsideExhibitKind,
  truth: Pick<WardTruthSheet, "vitals" | "diagnosis">,
  resultText: string,
): { spec: GraphSpec; caption: string } | null {
  if (kind === "ecg") {
    const preset = inferEcgPreset(resultText, truth.diagnosis);
    const hr = Math.max(30, Math.min(220, Math.round(truth.vitals?.hr || 85)));
    const stShiftMm = preset === "stemi" ? 2.5 : /st[- ]?depression/i.test(resultText) ? -1.5 : undefined;
    const spec: EcgSpec = {
      kind: "ecg",
      preset,
      leadLabel: preset === "stemi" ? "V2–V4" : "Lead II",
      heartRate: hr,
      ...(stShiftMm != null ? { stShiftMm } : {}),
      seconds: 5,
      showPaperGrid: true,
      title: "Bedside Rhythm Strip (Unlabelled)",
    };
    return {
      spec,
      caption: "Raw bedside ECG strip — enter your 1-line interpretation before the formal cardiology read arrives.",
    };
  }
  if (kind === "abg") {
    const ab = parseAcidBaseFromText(resultText);
    if (!ab) return null;
    const spec: AcidBaseSpec = {
      kind: "acid_base",
      title: "Bedside Blood Gas — Acid-Base Plot (Unlabelled)",
      points: [{ label: "Pt", ph: ab.ph, hco3: ab.hco3 }],
    };
    return {
      spec,
      caption: `Plotted pH ${ab.ph.toFixed(2)}, HCO₃⁻ ${ab.hco3.toFixed(0)} mEq/L — interpret the primary disorder & compensation.`,
    };
  }
  return null;
}

export function defaultBedsideExhibitCaption(kind: BedsideExhibitKind, label: string): string {
  switch (kind) {
    case "ecg":
      return "Raw bedside ECG strip — record your 1-line read before the formal cardiology report arrives.";
    case "cxr":
      return "Portable bedside chest radiograph — record your 1-line read before the formal radiology report arrives.";
    case "ct":
      return `${label} raw slices — record your bedside impression before the formal radiology report arrives.`;
    case "us":
      return `Bedside ${label} clip — record your 1-line read before the formal report arrives.`;
    case "smear":
      return "Unlabelled peripheral blood film / smear — record your bedside read before formal haematology sign-off.";
    case "abg":
      return "Point-of-care blood gas curve — record your acid-base read.";
  }
}

/**
 * Looks up an unlabelled clinical image exhibit for imaging/smear orders:
 * 1. Local Image Reservoir (zero network, instant)
 * 2. Online medical search (Wikimedia Commons / Open-i) when online
 */
export async function resolveBedsideImageExhibit(
  order: Pick<WardOrder, "label" | "exhibitKind" | "result">,
  truth: Pick<WardTruthSheet, "diagnosis" | "chiefComplaint" | "title">,
): Promise<{ dataUrl: string; attribution?: string } | null> {
  const kind = order.exhibitKind;
  if (!kind || kind === "ecg" || kind === "abg") return null;

  // 1. Check user's local Image Reservoir first
  try {
    const pool = await listMedia();
    const targetKind = kind === "smear" ? "microbiology" : "radiology";
    const filteredPool = pool.filter((m) => m.kind === targetKind || (kind === "smear" && m.kind === "histology"));
    const ranked = rankReservoirMedia(
      {
        title: `${order.label} ${truth.diagnosis}`,
        fact: order.result || truth.chiefComplaint,
        hiddenDiagnosis: truth.diagnosis,
        testedConcept: order.label,
      },
      filteredPool,
      new Set(),
      1,
    );
    if (ranked[0]?.dataUrl) {
      return { dataUrl: ranked[0].dataUrl, attribution: "From your local Image Reservoir" };
    }
  } catch {
    /* ignore IndexedDB errors in non-browser contexts */
  }

  // 2. Fallback to free online medical image search (Wikimedia / Open-i)
  try {
    const cat: OnlineSearchCategory = kind === "smear" ? "microbiology" : "radiology";
    const modality = kind === "cxr" ? "chest X-ray radiograph" : kind === "ct" ? "CT scan" : kind === "us" ? "ultrasound" : "peripheral blood smear";
    const query = `${truth.diagnosis} ${modality}`.trim();
    const hits = await searchWikimediaImages(query, cat);
    const pick = hits.find((h) => h.thumbUrl && !/diagram|schematic|illustration/i.test(h.title)) ?? hits[0];
    if (!pick) return null;
    const dataUrl = await fetchImageAsDataUrl(pick.thumbUrl || pick.fullUrl);
    if (!dataUrl) return null;
    return { dataUrl, attribution: pick.attribution };
  } catch {
    return null;
  }
}
