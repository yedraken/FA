// Persistent UK (SI) <-> US (Conventional) lab reference unit preference + bedside unit converter.

import { useSyncExternalStore } from "react";

export type LabUnitSystem = "us" | "uk";

const KEY = "fa-qbank:lab-units";
const EVENT = "fa-qbank:lab-units-changed";

let cached: LabUnitSystem | null = null;

export function getLabUnits(): LabUnitSystem {
  if (cached) return cached;
  if (typeof window === "undefined") return "us";
  try {
    const v = window.localStorage.getItem(KEY);
    cached = v === "uk" ? "uk" : "us";
  } catch {
    cached = "us";
  }
  return cached;
}

export function setLabUnits(next: LabUnitSystem): void {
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

export function useLabUnits(): LabUnitSystem {
  return useSyncExternalStore(subscribe, getLabUnits, () => "us");
}

export interface LabConversion {
  id: string;
  label: string;
  usUnit: string;
  ukUnit: string;
  /** Convert a numeric US value into UK (SI) units. */
  toUk: (us: number) => number;
  /** Convert a numeric UK (SI) value into US conventional units. */
  toUs: (uk: number) => number;
  decimalsUs: number;
  decimalsUk: number;
  usNormal: string;
  ukNormal: string;
}

export const LAB_CONVERSIONS: LabConversion[] = [
  { id: "glucose", label: "Glucose", usUnit: "mg/dL", ukUnit: "mmol/L", toUk: (v) => v / 18.0182, toUs: (v) => v * 18.0182, decimalsUs: 0, decimalsUk: 1, usNormal: "70–100 mg/dL", ukNormal: "3.9–5.6 mmol/L" },
  { id: "hb", label: "Hemoglobin / Hb", usUnit: "g/dL", ukUnit: "g/L", toUk: (v) => v * 10, toUs: (v) => v / 10, decimalsUs: 1, decimalsUk: 0, usNormal: "M 13.5–17.5 / F 12.0–16.0 g/dL", ukNormal: "M 135–175 / F 120–160 g/L" },
  { id: "creatinine", label: "Creatinine", usUnit: "mg/dL", ukUnit: "µmol/L", toUk: (v) => v * 88.42, toUs: (v) => v / 88.42, decimalsUs: 2, decimalsUk: 0, usNormal: "0.6–1.2 mg/dL", ukNormal: "53–106 µmol/L" },
  { id: "urea", label: "BUN / Urea", usUnit: "mg/dL (BUN)", ukUnit: "mmol/L (Urea)", toUk: (v) => v * 0.357, toUs: (v) => v / 0.357, decimalsUs: 0, decimalsUk: 1, usNormal: "7–18 mg/dL", ukNormal: "2.5–6.4 mmol/L" },
  { id: "bilirubin", label: "Total bilirubin", usUnit: "mg/dL", ukUnit: "µmol/L", toUk: (v) => v * 17.104, toUs: (v) => v / 17.104, decimalsUs: 1, decimalsUk: 0, usNormal: "0.1–1.0 mg/dL", ukNormal: "2–17 µmol/L" },
  { id: "calcium", label: "Calcium (total)", usUnit: "mg/dL", ukUnit: "mmol/L", toUk: (v) => v * 0.2495, toUs: (v) => v / 0.2495, decimalsUs: 1, decimalsUk: 2, usNormal: "8.4–10.2 mg/dL", ukNormal: "2.10–2.60 mmol/L" },
  { id: "phosphate", label: "Phosphate", usUnit: "mg/dL", ukUnit: "mmol/L", toUk: (v) => v * 0.3229, toUs: (v) => v / 0.3229, decimalsUs: 1, decimalsUk: 2, usNormal: "3.0–4.5 mg/dL", ukNormal: "1.0–1.5 mmol/L" },
  { id: "magnesium", label: "Magnesium", usUnit: "mg/dL", ukUnit: "mmol/L", toUk: (v) => v * 0.4114, toUs: (v) => v / 0.4114, decimalsUs: 1, decimalsUk: 2, usNormal: "1.5–2.0 mg/dL", ukNormal: "0.75–1.00 mmol/L" },
  { id: "cholesterol", label: "Cholesterol (Total/LDL/HDL)", usUnit: "mg/dL", ukUnit: "mmol/L", toUk: (v) => v / 38.67, toUs: (v) => v * 38.67, decimalsUs: 0, decimalsUk: 2, usNormal: "<200 mg/dL", ukNormal: "<5.2 mmol/L" },
  { id: "triglycerides", label: "Triglycerides", usUnit: "mg/dL", ukUnit: "mmol/L", toUk: (v) => v / 88.57, toUs: (v) => v * 88.57, decimalsUs: 0, decimalsUk: 2, usNormal: "<150 mg/dL", ukNormal: "<1.70 mmol/L" },
  { id: "pco2", label: "PaCO₂ / PaO₂", usUnit: "mm Hg", ukUnit: "kPa", toUk: (v) => v * 0.133322, toUs: (v) => v / 0.133322, decimalsUs: 0, decimalsUk: 1, usNormal: "PaCO₂ 33–45 / PaO₂ 75–105 mm Hg", ukNormal: "PaCO₂ 4.4–5.9 / PaO₂ 10.0–14.0 kPa" },
  { id: "hba1c", label: "HbA1c", usUnit: "% (NGSP)", ukUnit: "mmol/mol (IFCC)", toUk: (v) => (v - 2.152) / 0.09148, toUs: (v) => v * 0.09148 + 2.152, decimalsUs: 1, decimalsUk: 0, usNormal: "≤6.0%", ukNormal: "≤42 mmol/mol" },
  { id: "temp", label: "Temperature", usUnit: "°F", ukUnit: "°C", toUk: (v) => ((v - 32) * 5) / 9, toUs: (v) => (v * 9) / 5 + 32, decimalsUs: 1, decimalsUk: 1, usNormal: "97.7–99.5 °F", ukNormal: "36.5–37.5 °C" },
];

export function convertLabValue(id: string, value: number, from: LabUnitSystem): { result: number; unit: string; formatted: string } | null {
  if (!Number.isFinite(value)) return null;
  const spec = LAB_CONVERSIONS.find((c) => c.id === id);
  if (!spec) return null;
  if (from === "us") {
    const result = spec.toUk(value);
    return { result, unit: spec.ukUnit, formatted: `${result.toFixed(spec.decimalsUk)} ${spec.ukUnit}` };
  }
  const result = spec.toUs(value);
  return { result, unit: spec.usUnit, formatted: `${result.toFixed(spec.decimalsUs)} ${spec.usUnit}` };
}

export function unitSystemPromptHint(units: LabUnitSystem): string {
  return units === "uk"
    ? "LAB UNITS: Use UK / SI units throughout (e.g. Hb g/L, glucose mmol/L, creatinine µmol/L, urea mmol/L, bilirubin µmol/L, calcium mmol/L, ABG PaO₂/PaCO₂ kPa, temp °C)."
    : "LAB UNITS: Use US / USMLE conventional units throughout (e.g. Hb g/dL, glucose mg/dL, creatinine mg/dL, BUN mg/dL, bilirubin mg/dL, calcium mg/dL, ABG PaO₂/PaCO₂ mm Hg, temp °C or °F).";
}
