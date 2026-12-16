import type { OrganSystem } from "../types";
import { escXml } from "./graphEngine";

// Synthetic teaching figures. Numeric axes are generated from the same scales as the traces.
const ink = "#172d49",
  blue = "#245db0",
  teal = "#087d77",
  coral = "#b63c4b",
  grid = "#d8e3ef";
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const text = (
  x: number,
  y: number,
  value: string | number,
  color = ink,
  size = 18,
  anchor = "middle",
) =>
  `<text x="${x}" y="${y}" fill="${color}" text-anchor="${anchor}" font-size="${size}" font-weight="600">${escXml(value)}</text>`;
const line = (x: number, y: number, u: number, v: number, c = grid, w = 1.5) =>
  `<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="${c}" stroke-width="${w}"/>`;
const dot = (
  x: number,
  y: number,
  r: number,
  c: string,
  stroke = "none",
  w = 2,
) =>
  `<circle cx="${x}" cy="${y}" r="${r}" stroke="${stroke}" stroke-width="${w}" fill="${c}"/>`;
const box = (x: number, y: number, w: number, h: number, c: string, r = 6) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
const trace = (
  n: number,
  point: (i: number) => number[],
  c = blue,
  w = 4,
  dash = false,
) =>
  `<polyline fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" ${dash ? 'stroke-dasharray="10 6"' : ""} points="${range(
    n,
  )
    .map((i) =>
      point(i)
        .map((x) => +x.toFixed(2))
        .join(","),
    )
    .join(" ")}"/>`;
function plot(ticks: number[], xs: string[], title: string) {
  return (
    ticks
      .map(
        (v, i) =>
          line(
            98,
            104 + (270 * i) / (ticks.length - 1),
            732,
            104 + (270 * i) / (ticks.length - 1),
          ) + text(83, 110 + (270 * i) / (ticks.length - 1), v, ink, 16, "end"),
      )
      .join("") +
    xs
      .map(
        (v, i) =>
          line(
            98 + (634 * i) / (xs.length - 1),
            104,
            98 + (634 * i) / (xs.length - 1),
            374,
          ) + text(98 + (634 * i) / (xs.length - 1), 401, v, ink, 16),
      )
      .join("") +
    text(415, 438, title)
  );
}
export type FigureInput = {
  hint: string;
  count: number;
  max: number;
  integers?: boolean;
  example: string;
};
export function parseValues(input: FigureInput, raw: string) {
  const values = raw
    .trim()
    .split(/[,\s]+/)
    .map(Number);
  if (
    !raw.trim() ||
    values.length !== input.count ||
    values.some(
      (n) =>
        !Number.isFinite(n) ||
        n < 0 ||
        n > input.max ||
        (input.integers && !Number.isInteger(n)),
    )
  )
    return null;
  return values;
}
type Figure = {
  input?: FigureInput;
  name: string;
  system: OrganSystem;
  tags: string[];
  variants: string[];
  prompt: string;
  render: (variant: number, values?: number[]) => string;
};
export const examFigures: Figure[] = [
  {
    name: "Visual fields",
    system: "Neurology",
    tags: ["ophthalmology", "hemianopia", "scotoma", "optic pathway"],
    variants: [
      "Both temporal halves",
      "Right half of each",
      "Upper left quadrants",
      "Left central spot",
    ],
    prompt:
      "Which part of each visual field is missing? Localise the interruption.",
    render: (v) =>
      [204, 576]
        .map((x, i) => {
          const right = v === 0 ? !!i : v === 1;
          const shadow =
            v === 3
              ? !i
                ? dot(x, 230, 46, ink)
                : ""
              : v === 2
                ? `<path d="M${x} 230h-138a138 138 0 0 1 138 -138Z" fill="${ink}"/>`
                : `<path d="M${x} 92a138 138 0 0 ${right ? 1 : 0} 0 276Z" fill="${ink}"/>`;
          return (
            dot(x, 230, 138, "#f1f6fa", ink) +
            shadow +
            [46, 92].map((r) => dot(x, 230, r, "none", "#9fb8cb", 1)).join("") +
            line(x - 138, 230, x + 138, 230, "#9fb8cb") +
            line(x, 92, x, 368, "#9fb8cb") +
            dot(x, 230, 5, coral) +
            text(x, 401, i ? "Right eye" : "Left eye")
          );
        })
        .join("") +
      text(390, 441, "Patient view   ·   Dark area = field loss", ink, 16),
  },
  {
    name: "Pure-tone audiogram",
    system: "Neurology",
    tags: ["ENT", "hearing", "air conduction"],
    variants: ["High-frequency slope", "Asymmetric thresholds", "4 kHz notch"],
    prompt:
      "Compare ears and identify the frequencies with the largest threshold change.",
    input: {
      hint: "Right ear then left ear, each at 250, 500, 1k, 2k, 4k and 8k Hz",
      count: 12,
      max: 100,
      example: "10 15 10 20 35 50, 10 15 20 20 30 40",
    },
    render: (v, values) => {
      const data = [
        [10, 10, 15, 25, 50, 70],
        [50, 45, 50, 55, 50, 45],
        [10, 15, 15, 20, 60, 30],
      ][v];
      return (
        plot(
          [0, 20, 40, 60, 80, 100],
          ["250", "500", "1k", "2k", "4k", "8k"],
          "Frequency (Hz)",
        ) +
        text(106, 84, "dB HL", ink, 16) +
        text(441, 84, "○ Right", coral) +
        text(625, 84, "× Left", blue) +
        (values
          ? [values.slice(0, 6), values.slice(6)]
          : [data, v === 1 ? [10, 15, 10, 15, 15, 10] : data.map((n) => n + 5)]
        )
          .map((ds, i) => {
            const at = (j: number) => [98 + (634 * j) / 5, 104 + ds[j] * 2.7];
            return (
              trace(6, at, i ? blue : coral, 2, i === 1) +
              ds
                .map((_, j) => {
                  const [x, y] = at(j);
                  return i
                    ? line(x - 6, y - 6, x + 6, y + 6, blue, 3) +
                        line(x + 6, y - 6, x - 6, y + 6, blue, 3)
                    : dot(x, y, 6, "white", coral, 3);
                })
                .join("")
            );
          })
          .join("")
      );
    },
  },
  {
    name: "Fetal monitoring strip",
    system: "Reproductive",
    tags: ["obstetrics", "CTG", "cardiotocography", "deceleration"],
    variants: ["Delayed dips", "Aligned dips", "Brief accelerations"],
    prompt:
      "Compare each heart rate change with the start, peak and end of the contraction.",
    render: (v) => {
      const bump = (t: number) =>
        Math.pow(Math.max(0, -Math.cos((t * Math.PI * 2) / 3)), 2);
      return (
        text(102, 81, "Heart rate (bpm)", ink, 16, "start") +
        text(102, 285, "Uterine activity (relative)", teal, 16, "start") +
        range(10)
          .map(
            (i) =>
              line(100 + i * 70, 96, 100 + i * 70, 246) +
              line(100 + i * 70, 302, 100 + i * 70, 388) +
              text(100 + i * 70, 412, i, ink, 15),
          )
          .join("") +
        [180, 160, 140, 120, 100, 80]
          .map(
            (n, i) =>
              line(100, 96 + 30 * i, 730, 96 + 30 * i) +
              text(82, 102 + 30 * i, n, ink, 15, "end"),
          )
          .join("") +
        trace(
          721,
          (i) => [
            100 + i * 0.875,
            156 +
              (v === 2 ? -32 : 55) * bump(i / 80 - (v === 0 ? 0.46 : 0)) +
              4 * Math.sin(i * 0.67) +
              3 * Math.sin(i * 1.61) +
              2 * Math.sin(i * 0.13),
          ],
          blue,
          2.3,
        ) +
        trace(721, (i) => [100 + i * 0.875, 382 - 76 * bump(i / 80)], teal) +
        text(420, 442, "Time (min)")
      );
    },
  },
  {
    name: "Capnogram",
    system: "Respiratory",
    tags: ["anaesthesia", "CO2", "ventilation", "waveform"],
    variants: ["Plateau", "Sloping expiration", "Raised baseline"],
    prompt: "Compare the expiratory upstroke, plateau and return to baseline.",
    render: (v) =>
      plot([60, 45, 30, 15, 0], ["0", "5", "10", "15", "20"], "Time (s)") +
      text(163, 84, "CO₂ (mmHg)") +
      trace(
        401,
        (i) => {
          const t = i % 100,
            b = v === 2 ? 9 : 0;
          const y =
            t < 30
              ? b
              : t < 40
                ? b + ((t - 30) * ((v === 1 ? 14 : 35) - b)) / 10
                : t < 84
                  ? (v === 1 ? 14 : 35) + ((t - 40) * (v === 1 ? 26 : 5)) / 44
                  : t < 90
                    ? 40 - ((t - 84) * (40 - b)) / 6
                    : b;
          return [98 + (i * 634) / 400, 374 - y * 4.5];
        },
        teal,
      ),
  },
  {
    name: "Diagnostic test table",
    system: "Public Health/Ethics",
    tags: ["biostatistics", "2x2", "sensitivity", "specificity", "PPV", "NPV"],
    variants: ["Low prevalence", "Higher prevalence", "Balanced groups"],
    prompt:
      "Estimate predictive values. Which denominator changes when prevalence changes?",
    input: {
      hint: "True positives, false positives, false negatives, true negatives",
      count: 4,
      integers: true,
      max: 9999,
      example: "80 90 20 810",
    },
    render: (v, values) => {
      const n = [50, 300, 500][v],
        m = 1000 - n;
      const [a, b, c, d] = values ?? [n * 0.8, m * 0.1, n * 0.2, m * 0.9];
      return (
        text(450, 103, "Reference standard") +
        ["Positive", "Negative", "Total"]
          .map(
            (s, i) =>
              text(285 + 165 * i, 147, s, teal) +
              text(
                184,
                205 + 84 * i,
                i === 2 ? "Total" : "Test " + (i ? "−" : "+"),
                ink,
                19,
                "end",
              ),
          )
          .join("") +
        [
          [a, b, a + b],
          [c, d, c + d],
          [a + c, b + d, a + b + c + d],
        ]
          .map((row, i) =>
            row
              .map(
                (a, j) =>
                  box(
                    207 + j * 165,
                    163 + i * 84,
                    156,
                    75,
                    i === 2 || j === 2 ? "#e8eef5" : "#d8f3ec",
                  ) + text(285 + j * 165, 210 + i * 84, a, ink, 25),
              )
              .join(""),
          )
          .join("")
      );
    },
  },
  {
    name: "Gel electrophoresis",
    system: "Biochemistry",
    tags: ["genetics", "molecular biology", "PCR", "bands", "DNA"],
    variants: ["Two fragments", "Single fragment", "Mixed sample"],
    prompt: "Compare each sample with the size ladder and controls.",
    render: (v) =>
      box(120, 93, 587, 323, ink) +
      text(82, 82, "bp", ink, 16) +
      [1000, 500, 250, 125]
        .map((s, i) => text(89, 144 + 74 * i, s, ink, 16, "end"))
        .join("") +
      [[0, 1, 2, 3], [1], [1.415, 3], [[1.415, 3], [1], [1, 1.415, 3]][v], []]
        .map(
          (bands, i) =>
            text(
              184 + 114 * i,
              81,
              ["Ladder", "A", "B", "Sample", "Blank"][i],
              ink,
              16,
            ) +
            box(152 + 114 * i, 102, 64, 10, "#091928") +
            bands
              .map(
                (j) =>
                  box(146 + 114 * i, 131 + j * 74, 76, 12, "#89f6df", 3) +
                  box(149 + 114 * i, 135 + j * 74, 70, 4, "white", 2),
              )
              .join(""),
        )
        .join("") +
      text(415, 445, "Migration ↓", ink, 16),
  },
  {
    name: "Serum protein fractions",
    system: "Hematology/Oncology",
    tags: ["SPEP", "electrophoresis", "albumin", "gamma"],
    variants: ["Narrow peak", "Broad elevation", "Reduced gamma region"],
    prompt:
      "Which fraction changes? Compare the width and height of the peaks.",
    render: (v) => {
      const gauss = (x: number, w: number) => Math.exp(-(x * x) / (2 * w * w));
      return (
        line(62, 360, 720, 360, ink, 2) +
        [0, 150, 240, 330, 440, 658]
          .map((d) => line(62 + d, 106, 62 + d, 365))
          .join("") +
        ["Albumin", "α₁", "α₂", "β", "γ"]
          .map((s, i) => text([137, 257, 347, 447, 611][i], 395, s))
          .join("") +
        trace(
          659,
          (x) => [
            62 + x,
            357 -
              235 * gauss(x - 75, 22) -
              26 * gauss(x - 195, 15) -
              51 * gauss(x - 285, 20) -
              49 * gauss(x - 389, 25) -
              (v === 0 ? 197 * gauss(x - 546, 9) : 0) -
              [29, 117, 8][v] * gauss(x - 550, 48),
          ],
          blue,
        ) +
        text(388, 440, "Relative signal by fraction", ink, 16)
      );
    },
  },
  {
    name: "Serial laboratory results",
    system: "Renal",
    tags: ["creatinine", "time series", "kidney", "clinical course"],
    variants: ["Rise and recovery", "Progressive rise", "Delayed rise"],
    prompt: "When does the trend change in relation to the event?",
    input: {
      hint: "Creatinine in mg/dL for days −1 through 5",
      count: 7,
      max: 4,
      example: "0.9 1 1.3 2 2.4 1.9 1.3",
    },
    render: (v, values) => {
      const ds =
        values ??
        [
          [0.9, 1, 1.9, 3.2, 2.5, 1.7, 1.1],
          [0.9, 1, 1.4, 1.9, 2.7, 3.3, 3.8],
          [0.9, 1, 1, 1, 1.6, 2.4, 3.1],
        ][v];
      const at = (i: number) => [98 + (i * 634) / 6, 374 - ds[i] * 67.5];
      return (
        plot([4, 3, 2, 1, 0], ["−1", "0", "1", "2", "3", "4", "5"], "Day") +
        text(98, 82, "Creatinine (mg/dL)", ink, 17, "start") +
        line(204, 104, 204, 374, coral, 2) +
        text(217, 126, "Event", coral, 15, "start") +
        trace(7, at) +
        ds.map((_, i) => dot(at(i)[0], at(i)[1], 6, "white", blue, 3)).join("")
      );
    },
  },
  {
    name: "Peripheral blood film",
    system: "Hematology/Oncology",
    tags: ["smear", "erythrocyte", "RBC", "morphology", "histology"],
    variants: ["Variable cell size", "Central staining", "Fragmented forms"],
    prompt:
      "Describe cell size, shape and central staining before naming the pattern.",
    render: (v) =>
      box(34, 72, 712, 345, "#fdf5f0") +
      range(45)
        .map((i) => {
          const x = 72 + (i % 9) * 78 + 10 * Math.sin(i * 17),
            y = 110 + Math.floor(i / 9) * 66 + 4 * Math.cos(i * 16),
            r = v === 0 ? 20 + 8 * Math.cos(i * 6.8) : 24;
          return i === 14
            ? dot(x, y, 30, "#d2c8e9") +
                [-1, 0, 1]
                  .map((j) =>
                    dot(x + 14 * j, y + 7 * Math.cos(3 * j), 10, "#665091"),
                  )
                  .join("")
            : v === 2 && i % 4 === 1
              ? `<path d="M${x - 21} ${y + 17}q13 -14 5 -38l34 25q-20 -3 -39 13Z" fill="#c55c68"/>`
              : dot(x, y, r, "#df8685", "#c9616a", 1) +
                dot(x, y, r * 0.48, "#ffe3ce") +
                (v === 1 && i % 3 === 1 ? dot(x, y, r * 0.26, "#c9616a") : "");
        })
        .join("") +
      text(390, 444, "Illustrated morphology · schematic", ink, 16),
  },
];
export function renderExamFigure(f: Figure, v: number, values?: number[]) {
  if (values && (!f.input || !parseValues(f.input, values.join(" "))))
    throw Error("Invalid plot data");
  const i = Number.isInteger(v) && v >= 0 && v < f.variants.length ? v : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="780" height="470" viewBox="0 0 780 470" font-family="Arial, sans-serif">${box(0, 0, 780, 470, "white", 0)}${box(30, 22, 6, 27, teal, 2)}${text(49, 44, f.name, ink, 24, "start")}${text(744, 43, "SIMULATED", teal, 14, "end")}${f.render(i, values)}</svg>`;
}
