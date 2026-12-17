import type { WardOrder } from "./types";
export const quartets = [
  ["Context", "Rate", "Rhythm", "Axis"],
  ["P wave", "QRS shape", "T wave", "U wave"],
  ["PR", "QRS duration", "ST segment", "QT"],
];
export function paper(speed: number, gain: number) {
  return { smallMs: 1000 / speed, largeMs: 5000 / speed, smallMv: 1 / gain, rateFactor: (60 * speed) / 5 };
}
export function voltage(mv: number, gain: number) {
  const mm = Number((mv * gain).toFixed(2));
  return (mm > 0 ? "+" : "") + mm + " mm";
}
export function reportReady(order: WardOrder, clock: number, done: boolean) {
  return done || clock >= Math.max(order.readyAtMin, order.formalReadyAtMin ?? 0);
}
export function modality(label: string, kind?: string) {
  if (kind === "cxr" || /\b(cxr|chest (x[- ]?ray|radiograph))\b/i.test(label)) return "Chest X-ray";
  if (kind === "ct" || /\b(ct\w*|computed tomography)\b/i.test(label)) return "CT";
  if (kind === "us" || /\b(us|uss|ultrasound|sonography|doppler|fast|echo\w*)\b/i.test(label))
    return "Ultrasound";
  if (/\b(mri|mr|mrcp|mra)\b/i.test(label)) return "MRI";
  return "Imaging";
}
export function imagingSteps(type: string) {
  const common = [
    "Confirm the study",
    "Check the patient, date, side and indication. What is visible and what lies outside the frame?",
  ];
  const close = [
    "Write the impression",
    "Describe the location, appearance and extent. What alternative fits? Name one limitation and one comparison that would help.",
  ];
  const routes: Record<string, string[][]> = {
    "Chest X-ray": [
      [
        "Quality",
        "Check projection, rotation, inspiration, exposure and whether the apices and costophrenic angles are included. Could technique explain apparent asymmetry?",
      ],
      [
        "Airway and lungs",
        "Follow the trachea and main bronchi. Compare matching lung zones, including the apices and behind the heart. Trace the pleural margins.",
      ],
      [
        "Heart and diaphragm",
        "Trace the mediastinum and heart borders. Check the projection before judging size. Compare both hemidiaphragms and angles.",
      ],
      ["Everything else", "Check bones, soft tissues, visible upper abdomen and any tubes or devices."],
    ],
    CT: [
      [
        "Orient",
        "Identify the plane, side markers, contrast phase and displayed window. What is this window suited to showing?",
      ],
      [
        "Trace the anatomy",
        "Compare paired structures. Trace borders, vessels and spaces through adjacent slices when available. Describe density relative to nearby tissue.",
      ],
      [
        "Challenge the finding",
        "Could partial volume, motion or contrast timing explain it? A single frame cannot establish the full extent.",
      ],
    ],
    MRI: [
      [
        "Identify the sequence",
        "Read the sequence label, plane and contrast status. Compare fluid and fat signals.",
      ],
      [
        "Localise",
        "Describe the compartment, margins, signal relative to nearby tissue and any displacement. Compare another plane or sequence if available.",
      ],
    ],
    Ultrasound: [
      ["Orient", "Identify the probe marker, plane, depth and the near and far fields."],
      [
        "Compare echoes",
        "Describe borders and echogenicity. Look behind the finding for shadowing or enhancement. What could be artefact?",
      ],
      [
        "Check what is missing",
        "Would another plane, movement or Doppler help? Do not assume a still image demonstrates flow or compressibility.",
      ],
    ],
    Imaging: [
      ["Technique", "Check projection, side, coverage and artefacts. Are other views available?"],
      [
        "Describe",
        "Follow the borders systematically. Compare like with like and describe any asymmetry before naming a diagnosis.",
      ],
    ],
  };
  return [common, ...(routes[type] ?? routes.Imaging), close];
}
export function radiopaedia(query: string) {
  return "https://radiopaedia.org/search?q=" + encodeURIComponent(query.trim().slice(0, 120));
}
