// Atlas pages that need a real drawing or a table rather than a flowchart. Same page furniture, colours and type as
// the biochemistry plates.

import type { BiochemPathwaySpec } from "./biochemPathway";
import { escXml } from "./svgText";
import { balanced } from "./svgPlateArt";
import { CARD_STYLES, INK, LINE, normalizeLens, renderPage, wrapLines, type CardKind } from "./pathwayStyle";

const r1 = (v: number) => String(Math.round(v * 10) / 10);

/** Heading, content and high-yield points, laid out like every other plate. */
function page(o: { eyebrow: string; title: string; subtitle: string; pearls?: string[] }, content: { svg: string; w: number; h: number }): string {
  const spec: BiochemPathwaySpec = { title: o.title, subtitle: o.subtitle, metabolites: [], reactions: [], pearls: o.pearls };
  return renderPage(spec, normalizeLens(spec), content, o.eyebrow).svg;
}

interface TextStyle {
  size?: number;
  weight?: number;
  fill?: string;
  anchor?: "start" | "middle" | "end";
}
/** Lines of text; y is the baseline of the first. */
function text(x: number, y: number, lines: string | string[], o: TextStyle = {}): string {
  const size = o.size ?? 13.5;
  const list = typeof lines === "string" ? [lines] : lines;
  return list.map((l, i) => `<text x="${r1(x)}" y="${r1(y + i * size * 1.34)}" text-anchor="${o.anchor ?? "start"}" font-size="${size}" font-weight="${o.weight ?? 500}" fill="${o.fill ?? INK}">${escXml(l)}</text>`).join("");
}

/** An arrow whose head is drawn, not a marker, so it keeps its own colour in every viewer. */
function arrow(x1: number, y1: number, x2: number, y2: number, color: string, width = 2.4): string {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
  const h = 6 + width * 2;
  const w = 2.6 + width * 1.15;
  const [bx, by] = [x2 - ux * h, y2 - uy * h];
  return `<path d="M${r1(x1)},${r1(y1)} L${r1(bx + ux)},${r1(by + uy)}" stroke="${color}" stroke-width="${width}" fill="none"/><path d="M${r1(x2)},${r1(y2)} L${r1(bx - uy * w)},${r1(by + ux * w)} L${r1(bx + uy * w)},${r1(by - ux * w)} z" fill="${color}"/>`;
}
function block(x1: number, y1: number, x2: number, y2: number, color = CARD_STYLES.inhibitor.stroke): string {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
  return `<path d="M${r1(x1)},${r1(y1)} L${r1(x2)},${r1(y2)} M${r1(x2 - uy * 7)},${r1(y2 + ux * 7)} L${r1(x2 + uy * 7)},${r1(y2 - ux * 7)}" stroke="${color}" stroke-width="2.2" stroke-linecap="round" fill="none"/>`;
}
const panel = (x: number, y: number, w: number, h: number, fill: string, stroke: string) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="20" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
const heading = (x: number, y: number, title: string, fill: string, anchor: TextStyle["anchor"] = "start") => `<text x="${r1(x)}" y="${r1(y)}" text-anchor="${anchor}" font-size="12.5" font-weight="800" letter-spacing="0.8" fill="${fill}">${escXml(title)}</text>`;

/** The coloured card with an icon that drugs and diseases use on every plate. */
function card(x: number, y: number, w: number, kind: CardKind, title: string, body: string[]): { svg: string; h: number } {
  const st = CARD_STYLES[kind];
  const head = balanced(w - 44, (m) => wrapLines(title, m, 13.5, true));
  const lines = body.flatMap((b) => balanced(w - 44, (m) => wrapLines(b, m, 13)));
  const h = 14 + head.length * 18 + lines.length * 17.5 + 4;
  return {
    h,
    svg:
      `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="10" fill="${st.fill}" stroke="${st.stroke}" stroke-opacity="0.5" stroke-width="1.2"/>` +
      `<circle cx="${r1(x + 18)}" cy="${r1(y + 17)}" r="8.5" fill="${st.stroke}"/><path d="${st.icon}" transform="translate(${r1(x + 18)} ${r1(y + 17)})" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>` +
      text(x + 34, y + 21.5, head, { size: 13.5, weight: 700, fill: st.text }) +
      lines.map((l, i) => text(x + 34, y + 21.5 + head.length * 18 + i * 17.5, l, { size: 13, fill: st.text })).join(""),
  };
}

/** A plain list with hanging indents. */
function bullets(x: number, y: number, w: number, items: string[]): { svg: string; h: number } {
  let at = y;
  let svg = "";
  for (const item of items) {
    const lines = balanced(w - 16, (m) => wrapLines(item, m, 13.5));
    svg += `<circle cx="${r1(x + 4)}" cy="${r1(at - 4.6)}" r="2.6" fill="#17756c"/>` + lines.map((l, i) => text(x + 15, at + i * 18.5, l, { size: 13.5, fill: "#1e293b" })).join("");
    at += lines.length * 18.5 + 6;
  }
  return { svg, h: at - y };
}

// ---------------------------------------------------------------- Tables

type Cell = "name" | "missing" | "rises" | "strong" | "plain";
interface Table {
  columns: { title: string; x: number; kind: Cell }[];
  w: number;
  sections: { title: string; note?: string; fill: string; stroke: string; ink: string; rows: string[][] }[];
}

/** Rows of facts in tinted groups. A "|" in a name cell puts what follows underneath it. */
function table({ columns, w, sections }: Table): { svg: string; w: number; h: number } {
  let svg = columns.map((c) => text(c.x, 14, c.title, { size: 13, weight: 700, fill: "#526071" })).join("");
  let y = 26;
  const widthOf = (i: number) => (columns[i + 1]?.x ?? w - 26) - columns[i].x - (columns[i].kind === "missing" ? 48 : columns[i].kind === "rises" ? 40 : 20);
  for (const s of sections) {
    const top = y;
    let inner = `<text x="${columns[0].x}" y="${y + 27}" font-size="13" font-weight="800" letter-spacing="0.9" fill="${s.ink}" xml:space="preserve">${escXml(s.title)}${s.note ? `<tspan font-weight="500" letter-spacing="0">  ${escXml(s.note)}</tspan>` : ""}</text>`;
    y += 42;
    s.rows.forEach((row, n) => {
      const cells = row.map((cell, i) => {
        const [head, sub] = columns[i].kind === "name" ? cell.split("|") : [cell, ""];
        const size = columns[i].kind === "name" ? 15.5 : 14;
        return { head: balanced(widthOf(i), (m) => wrapLines(head, m, size, columns[i].kind !== "plain")), sub: sub ? wrapLines(sub, widthOf(i), 12.5) : [], size };
      });
      const h = Math.max(50, ...cells.map((c) => c.head.length * 18.5 + c.sub.length * 16 + 20));
      const mid = y + h / 2;
      inner += `<rect x="14" y="${r1(y)}" width="${w - 28}" height="${r1(h)}" rx="12" fill="#ffffff"${n % 2 ? ' fill-opacity="0.62"' : ""}/>`;
      cells.forEach((c, i) => {
        const { x, kind } = columns[i];
        const first = mid - (c.head.length * 18.5 + c.sub.length * 16) / 2 + 14;
        if (kind === "missing") inner += `<circle cx="${x + 9}" cy="${r1(mid)}" r="9" fill="#a83279"/><path d="M${x + 5.6},${r1(mid - 3.4)} l6.8,6.8 m0,-6.8 l-6.8,6.8" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>`;
        if (kind === "rises") inner += `<path d="M${x + 5},${r1(mid + 6)} v-11 m-4.6,4.6 l4.6,-4.8 l4.6,4.8" fill="none" stroke="#c2690a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
        const tx = x + (kind === "missing" ? 28 : kind === "rises" ? 20 : 0);
        const look = { name: { weight: 800, fill: s.ink }, missing: { weight: 700, fill: "#6b1a4a" }, rises: { weight: 600, fill: INK }, strong: { weight: 700, fill: INK }, plain: { weight: 400, fill: "#1e293b" } }[kind];
        c.head.forEach((l, k) => (inner += text(tx, first + k * 18.5, l, { size: c.size, ...look })));
        c.sub.forEach((l, k) => (inner += text(tx, first + c.head.length * 18.5 + k * 16 - 1, l, { size: 12.5, fill: "#526071" })));
      });
      y += h + 7;
    });
    y += 7;
    svg += `<rect x="0" y="${r1(top)}" width="${w}" height="${r1(y - top)}" rx="22" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.7"/>${inner}`;
    y += 18;
  }
  return { svg: `<g transform="translate(26 0)">${svg}</g>`, w: w + 52, h: y - 12 };
}

const AMBER_SECTION = { fill: "#fff8ec", stroke: "#d98a2b", ink: "#8a4b08" };
const VIOLET_SECTION = { fill: "#f6f3fd", stroke: "#a692dd", ink: "#54399b" };
const BLUE_SECTION = { fill: "#f1f7fd", stroke: "#7fb0dc", ink: "#1f5688" };

export function renderStorageDiseasesSvg(): string {
  return page(
    { eyebrow: "BIOCHEMISTRY  ·  STORAGE DISEASES", title: "Glycogen & Lysosomal Storage Diseases", subtitle: "A missing enzyme lets its substrate build up, and where it builds up explains the symptoms" },
    table({
      w: 1028,
      columns: [
        { title: "Disease", x: 26, kind: "name" },
        { title: "Missing enzyme", x: 186, kind: "missing" },
        { title: "What builds up", x: 444, kind: "rises" },
        { title: "Clues", x: 686, kind: "plain" },
      ],
      sections: [
        {
          title: "GLYCOGEN STORAGE DISEASES",
          note: "All autosomal recessive",
          ...AMBER_SECTION,
          rows: [
            ["Von Gierke|Type I", "Glucose-6-phosphatase", "Glycogen and G6P in liver and kidney", "Severe fasting hypoglycemia, ↑ lactate, ↑ uric acid, big liver"],
            ["Pompe|Type II", "Lysosomal acid α-1,4-glucosidase", "Glycogen in lysosomes", "Cardiomegaly, hypotonia, macroglossia. Pompe trashes the pump"],
            ["Cori|Type III", "Debranching enzyme (α-1,6)", "Limit dextrins", "Like Von Gierke but milder, with normal lactate"],
            ["McArdle|Type V", "Skeletal muscle phosphorylase", "Glycogen in muscle", "Painful cramps, myoglobinuria, second wind, flat lactate on exercise"],
          ],
        },
        {
          title: "LYSOSOMAL STORAGE DISEASES",
          note: "Autosomal recessive, except Fabry and Hunter",
          ...VIOLET_SECTION,
          rows: [
            ["Tay-Sachs", "Hexosaminidase A", "GM2 ganglioside", "Cherry-red macula, NO hepatosplenomegaly"],
            ["Niemann-Pick", "Sphingomyelinase", "Sphingomyelin", "Cherry-red macula WITH hepatosplenomegaly, foam cells"],
            ["Gaucher|Most common", "Glucocerebrosidase", "Glucocerebroside", "Crumpled tissue paper cells, pancytopenia, hepatosplenomegaly"],
            ["Krabbe", "Galactocerebrosidase", "Galactocerebroside", "Optic atrophy, globoid cells, peripheral neuropathy"],
            ["Fabry|X-linked", "α-Galactosidase A", "Ceramide trihexoside", "Burning hands and feet, angiokeratomas, renal failure"],
            ["Hunter|X-linked", "Iduronate-2-sulfatase", "Heparan and dermatan sulfate", "Coarse facies, aggressive behavior, NO corneal clouding"],
          ],
        },
      ],
    }),
  );
}

export function renderPharyngealArchesSvg(): string {
  const columns = (second: string, third: string, fourth: string): Table["columns"] => [
    { title: "", x: 26, kind: "name" },
    { title: second, x: 176, kind: "strong" },
    { title: third, x: 372, kind: "plain" },
    { title: fourth, x: 690, kind: "plain" },
  ];
  const arches = table({
    w: 1028,
    columns: columns("Nerve", "Cartilage and bone", "Muscles"),
    sections: [
      {
        title: "ARCHES",
        note: "Mesoderm and neural crest",
        ...BLUE_SECTION,
        rows: [
          ["1st arch|chew", "CN V₂ and V₃", "Maxilla, mandible, malleus, incus", "Mastication, tensor tympani, tensor veli palatini"],
          ["2nd arch|smile", "CN VII", "Stapes, styloid process, lesser horn of hyoid", "Facial expression, stapedius, platysma"],
          ["3rd arch|swallow stylishly", "CN IX", "Greater horn of hyoid", "Stylopharyngeus"],
          ["4th arch|simply swallow", "CN X (superior laryngeal)", "Thyroid and epiglottic cartilages", "Pharyngeal constrictors, cricothyroid, levator veli palatini"],
          ["6th arch|speak", "CN X (recurrent laryngeal)", "Cricoid, arytenoids, corniculates, cuneiforms", "Intrinsic muscles of the larynx, except cricothyroid"],
        ],
      },
    ],
  });
  const pouches = table({
    w: 1028,
    columns: columns("Becomes", "In detail", "If it goes wrong"),
    sections: [
      {
        title: "POUCHES",
        note: "Endoderm",
        ...AMBER_SECTION,
        rows: [
          ["1st pouch|ear", "Middle ear", "Middle ear cavity, eustachian tube, mastoid air cells", "Contributes to the eardrum with the 1st cleft"],
          ["2nd pouch|tonsils", "Palatine tonsil", "Epithelial lining of the tonsil", "2nd to 4th clefts that persist form a lateral neck cyst"],
          ["3rd pouch|bottom", "Inferior parathyroids, thymus", "Dorsal wing: inferior parathyroids. Ventral wing: thymus", "DiGeorge syndrome (22q11): no thymus, few T cells"],
          ["4th pouch|top", "Superior parathyroids, C cells", "Dorsal wing: superior parathyroids. Ventral wing: C cells", "DiGeorge syndrome: low parathyroid hormone, low Ca²⁺"],
        ],
      },
    ],
  });
  return page(
    {
      eyebrow: "EMBRYOLOGY  ·  HEAD AND NECK",
      title: "Pharyngeal Arches & Pouches",
      subtitle: "Each arch keeps its own nerve, so the nerve tells you the arch",
      pearls: ["The 3rd pouch ends up below the 4th, which is why the inferior parathyroids come from the higher pouch.", "Treacher Collins and Pierre Robin affect the 1st arch: small jaw, and airway trouble in the newborn."],
    },
    { svg: `${arches.svg}<g transform="translate(0 ${r1(arches.h + 14)})">${pouches.svg}</g>`, w: arches.w, h: arches.h + 14 + pouches.h },
  );
}

// ---------------------------------------------------------------- Capillary exchange

export function renderStarlingForcesSvg(): string {
  const W = 1080;
  const [x0, x1] = [70, W - 70];
  const [top, bottom] = [196, 278];
  const RED = "#c0392b";
  const BLUE = "#2f6db0";
  let s = `<defs><linearGradient id="ap-blood" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#ef9a93"/><stop offset="0.5" stop-color="#cfa3bd"/><stop offset="1" stop-color="#8fb1de"/></linearGradient></defs>`;
  s += panel(26, 4, W - 52, 372, "#f4faf6", "#9bcfb2") + heading(46, 31, "INTERSTITIUM", "#1d6641");
  // Lymphatic vessel: a blind-ended tube that takes up what is left over
  s += `<path d="M640,118 C640,86 676,84 700,92 C770,112 830,52 ${W - 60},58" fill="none" stroke="#7cc09a" stroke-width="30" stroke-linecap="round"/><path d="M640,118 C640,86 676,84 700,92 C770,112 830,52 ${W - 60},58" fill="none" stroke="#e3f4ea" stroke-width="23" stroke-linecap="round"/>`;
  s += [[720, 97, 8], [812, 78, -24], [906, 56, -6]].map(([x, y, a]) => `<path d="M-5,-9 Q5,-4 6,0 Q5,4 -5,9" transform="translate(${x} ${y}) rotate(${a})" fill="none" stroke="#4fa377" stroke-width="2"/>`).join("");
  s += text(622, 52, ["Lymphatics carry off the", "excess, about 3 L a day"], { size: 13.5, weight: 600, fill: "#144a2f", anchor: "end" });
  // Capillary with endothelial cells along both walls
  s += `<rect x="${x0}" y="${top}" width="${x1 - x0}" height="${bottom - top}" rx="12" fill="url(#ap-blood)"/>`;
  for (const y of [top, bottom])
    for (let x = x0 + 4; x < x1 - 40; x += 93.4) s += `<rect x="${r1(x)}" y="${y - 6}" width="86" height="12" rx="6" fill="#fbe3df" stroke="#b9776f" stroke-width="1.3"/><ellipse cx="${r1(x + 43)}" cy="${y}" rx="11" ry="3.4" fill="#b9776f" opacity="0.7"/>`;
  s += [[250, 226], [372, 248], [478, 222], [606, 250], [716, 226], [838, 246]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="14" ry="9.5" fill="#d3483b" opacity="0.8"/><ellipse cx="${x}" cy="${y}" rx="6" ry="3.6" fill="#f3b0a8" opacity="0.8"/>`).join("");
  s += arrow(500, 237, 582, 237, "#ffffff", 3) + heading(x0 + 16, 241, "ARTERIOLE END", "#7c1d17") + heading(x1 - 16, 241, "VENULE END", "#1f3f6b", "end");
  // Forces
  const force = (x: number, out: boolean, big: boolean, label: string, value: string) => {
    const width = big ? 9 : 5;
    const color = out ? RED : BLUE;
    return (out ? arrow(x, top - 8, x, top - (big ? 76 : 48), color, width) : arrow(x, top - (big ? 80 : 58), x, top - 12, color, width)) + text(x + 17, top - 48, label, { size: 14, weight: 700, fill: color }) + text(x + 17, top - 30, value, { size: 13, fill: "#3b4a5c" });
  };
  s += force(118, true, true, "Pc pushes out", "35 mm Hg") + force(270, false, false, "πc pulls in", "25 mm Hg");
  s += force(700, true, false, "Pc", "15") + force(790, false, true, "πc", "25");
  s += text(190, 316, "Net 10 out: filtration", { size: 15, weight: 800, fill: RED, anchor: "middle" }) + text(W - 190, 316, "Net 10 in: reabsorption", { size: 15, weight: 800, fill: BLUE, anchor: "middle" });
  s += text(W / 2, 316, "Pc falls along the capillary while πc hardly changes", { size: 13.5, weight: 600, fill: "#3b4a5c", anchor: "middle" });
  s += text(W / 2, 354, "Net flow = Kf × [ (Pc − Pi) − σ (πc − πi) ]", { size: 16, weight: 700, fill: INK, anchor: "middle" });
  // Causes of edema
  s += heading(30, 412, "FOUR WAYS TO GET EDEMA", "#17756c");
  const causes: [string, string[]][] = [
    ["↑ Capillary pressure (Pc)", ["Heart failure, DVT,", "portal hypertension"]],
    ["↓ Plasma proteins (πc)", ["Nephrotic syndrome,", "liver failure, malnutrition"]],
    ["↑ Permeability (Kf)", ["Sepsis, burns, allergy,", "infection"]],
    ["Blocked lymphatics (πi)", ["Lymph node removal,", "filariasis"]],
  ];
  const cw = (W - 52 - 3 * 14) / 4;
  const cards = causes.map(([title, body], i) => card(26 + i * (cw + 14), 426, cw, "deficiency", title, body));
  s += cards.map((c) => c.svg).join("");
  return page(
    {
      eyebrow: "PHYSIOLOGY  ·  CAPILLARY EXCHANGE",
      title: "Starling Forces & Edema",
      subtitle: "Hydrostatic pressure pushes fluid out of the capillary and plasma proteins pull it back",
      pearls: ["Blocked lymphatics leave protein in the tissue, so the swelling doesn't pit.", "In the lung, a high Pc means cardiogenic edema with a raised wedge pressure. In ARDS the leak is in the wall, and the wedge pressure is normal."],
    },
    { svg: s, w: W, h: 426 + Math.max(...cards.map((c) => c.h)) + 8 },
  );
}

// ---------------------------------------------------------------- Ventilation and perfusion

export function renderVqMismatchSvg(): string {
  const W = 1080;
  const pw = (W - 52 - 2 * 16) / 3;
  const unit = (i: number, title: string, vq: string, problem: "none" | "airway" | "clot", ink: string, fill: string, stroke: string, list: string[]) => {
    const x = 26 + i * (pw + 16);
    const cx = x + pw / 2;
    const cy = 176;
    const R = 66;
    const flow = problem !== "clot";
    const air = problem !== "airway";
    let s = panel(x, 4, pw, 560, fill, stroke) + heading(x + 20, 31, title, ink);
    // Capillary wrapped round the lower half: blue blood arrives, red blood leaves if it met air
    const wrap = `M${cx - 128},${cy - 6} C${cx - 118},${cy + 112} ${cx + 118},${cy + 112} ${cx + 128},${cy - 6}`;
    const id = `ap-cap${i}`;
    s += `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${cx - 110}" x2="${cx + 110}" y1="0" y2="0"><stop offset="0.15" stop-color="#5b8fd0"/><stop offset="0.8" stop-color="${air && flow ? "#d6483c" : "#5b8fd0"}"/></linearGradient></defs>`;
    s += `<path d="${wrap}" fill="none" stroke="${flow ? `url(#${id})` : "#c9d2dc"}" stroke-width="30"/><path d="${wrap}" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="8" transform="translate(0 -6)"/>`;
    // Airway and air sac
    s += `<path d="M${cx - 17},52 L${cx - 17},${cy - R + 8} A${R},${R} 0 1 0 ${cx + 17},${cy - R + 8} L${cx + 17},52" fill="${air ? "#eaf6fd" : "#eceff3"}" stroke="${air ? "#4a90c4" : "#8b9bb0"}" stroke-width="3"/>`;
    s += air ? arrow(cx, 58, cx, cy - R + 34, "#2f7fb8", 4) : `<path d="M${cx - 16},76 Q${cx},66 ${cx + 16},76 L${cx + 16},104 Q${cx},114 ${cx - 16},104 Z" fill="#b9a13a" stroke="#7c6a1b" stroke-width="1.6"/>` + text(cx + 26, 95, "Mucus plug", { size: 13, weight: 700, fill: "#6b5a12" });
    if (flow) s += arrow(cx - 72, cy + 67, cx - 36, cy + 79, "#ffffff", 3.2) + arrow(cx + 38, cy + 79, cx + 74, cy + 66, "#ffffff", 3.2);
    else s += `<path d="M${cx - 86},${cy + 56} q14,-12 30,2 q16,14 4,28 q-16,10 -32,-6 q-12,-12 -2,-24 z" fill="#8c1d18" stroke="#5e100d" stroke-width="1.6"/>` + text(cx - 92, cy + 118, "Clot", { size: 13, weight: 700, fill: "#7c1d17" });
    if (air && flow) {
      s += arrow(cx - 16, cy + 26, cx - 16, cy + 72, "#d6483c", 2.6) + arrow(cx + 16, cy + 72, cx + 16, cy + 26, "#5b6f86", 2.6);
      s += text(cx - 24, cy + 20, "O₂", { size: 13.5, weight: 700, fill: "#9b2c25", anchor: "middle" }) + text(cx + 24, cy + 20, "CO₂", { size: 13.5, weight: 700, fill: "#3b4a5c", anchor: "middle" });
    } else s += text(cx, cy + 6, air ? ["Air, but", "no blood"] : ["Blood, but", "no air"], { size: 13.5, weight: 700, fill: "#3b4a5c", anchor: "middle" });
    s += `<rect x="${cx - 74}" y="308" width="148" height="36" rx="18" fill="${ink}"/>` + text(cx, 332, vq, { size: 17, weight: 800, fill: "#ffffff", anchor: "middle" });
    return s + bullets(x + 22, 378, pw - 40, list).svg;
  };
  const svg =
    unit(0, "NORMAL", "V/Q ≈ 0.8", "none", "#1d6641", "#f0f9f4", "#82c2a0", ["A–a gradient < 15 mm Hg", "Apex: V/Q about 3 (wasted ventilation)", "Base: V/Q about 0.6 (wasted perfusion)", "V & Q are both greatest at the base", "Exercise evens it out"]) +
    unit(1, "SHUNT", "V/Q = 0", "airway", "#1f5688", "#f1f7fd", "#7fb0dc", ["Blood passes without meeting air", "Atelectasis, pneumonia, ARDS, foreign body", "100% O₂ does NOT correct it", "The lung clamps the vessel (hypoxic vasoconstriction)", "A right-to-left heart shunt behaves the same way"]) +
    unit(2, "DEAD SPACE", "V/Q = ∞", "clot", "#9b2c25", "#fdf2f1", "#e19a94", ["Air reaches alveoli that have no blood flow", "Pulmonary embolism", "100% O₂ improves PaO₂", "Alveolar gas looks like inspired air", "↑ A–a gradient, as in shunt"]);
  return page(
    { eyebrow: "PHYSIOLOGY  ·  LUNG", title: "Ventilation–Perfusion Mismatch", subtitle: "Compare how much air and how much blood reach the same alveolus", pearls: ["Give 100% oxygen: if PaO₂ barely moves, think shunt. If it rises well, think V/Q mismatch or dead space."] },
    { svg, w: W, h: 572 },
  );
}

// ---------------------------------------------------------------- Antibiotics

export function renderAntibioticCellSvg(): string {
  const W = 1120;
  const [cx, y0, y1] = [W / 2, 30, 500];
  const [x0, x1] = [cx - 218, cx + 218];
  let s = "";
  // Envelope: wall outside, membrane inside
  s += `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="150" fill="#ead9b8" stroke="#a9874a" stroke-width="2"/>`;
  s += `<rect x="${x0 + 8}" y="${y0 + 8}" width="${x1 - x0 - 16}" height="${y1 - y0 - 16}" rx="143" fill="none" stroke="#a9874a" stroke-width="2" stroke-dasharray="10 5"/>`;
  s += `<rect x="${x0 + 22}" y="${y0 + 22}" width="${x1 - x0 - 44}" height="${y1 - y0 - 44}" rx="130" fill="#f3fbf7" stroke="#d98a2b" stroke-width="7"/><rect x="${x0 + 22}" y="${y0 + 22}" width="${x1 - x0 - 44}" height="${y1 - y0 - 44}" rx="130" fill="none" stroke="#fff3da" stroke-width="2.4"/>`;
  s += text(cx, y0 - 8, "Peptidoglycan cell wall", { size: 13.5, weight: 700, fill: "#6d5420", anchor: "middle" }) + text(cx, y0 + 47, "Cell membrane", { size: 13, weight: 700, fill: "#8a4b08", anchor: "middle" });
  // Folate
  s += text(cx, 116, "Folate synthesis", { size: 13.5, weight: 800, fill: "#16406f", anchor: "middle" });
  const pills: [string, number][] = [["PABA", cx - 108], ["DHF", cx], ["THF", cx + 104]];
  s += pills.map(([t, x]) => `<rect x="${x - 33}" y="128" width="66" height="30" rx="15" fill="#ffffff" stroke="#4a90c4" stroke-width="1.6"/>${text(x, 148, t, { size: 13.5, weight: 700, fill: "#16406f", anchor: "middle" })}`).join("");
  s += arrow(cx - 73, 143, cx - 36, 143, LINE) + arrow(cx + 35, 143, cx + 69, 143, LINE);
  // DNA loop
  const loop = (rx: number, ry: number, k: number) => {
    let d = "";
    for (let i = 0; i <= 160; i++) {
      const a = (i / 160) * Math.PI * 2;
      const r = 1 + k * Math.sin(a * 13);
      d += `${i ? "L" : "M"}${r1(cx + rx * r * Math.cos(a))},${r1(238 + ry * r * Math.sin(a))} `;
    }
    return d;
  };
  s += `<path d="${loop(112, 38, 0.075)}" fill="none" stroke="#6a5bbd" stroke-width="2.6"/><path d="${loop(112, 38, -0.075)}" fill="none" stroke="#c06aa5" stroke-width="2.6"/>` + text(cx, 236, ["DNA and", "RNA polymerase"], { size: 13, weight: 700, fill: "#3d318c", anchor: "middle" });
  // Ribosome on mRNA
  const ry = 372;
  s += `<path d="M${cx - 158},${ry + 6} q12,-9 24,0 t24,0 t24,0 t24,0 t24,0 t24,0 t24,0 t24,0 t24,0 t24,0 t24,0 t24,0 t24,0" fill="none" stroke="#c06aa5" stroke-width="2.6"/>`;
  s += `<path d="M${cx - 74},${ry} C${cx - 82},${ry - 66} ${cx - 34},${ry - 78} ${cx},${ry - 70} C${cx + 36},${ry - 80} ${cx + 82},${ry - 62} ${cx + 74},${ry} Z" fill="#bfe0d5" stroke="#23796b" stroke-width="2"/>`;
  s += `<path d="M${cx - 62},${ry + 12} C${cx - 66},${ry + 52} ${cx - 26},${ry + 58} ${cx},${ry + 54} C${cx + 28},${ry + 60} ${cx + 66},${ry + 50} ${cx + 62},${ry + 12} Z" fill="#dcefe8" stroke="#23796b" stroke-width="2"/>`;
  s += text(cx, ry - 30, "50S", { size: 16, weight: 800, fill: "#0f4f49", anchor: "middle" }) + text(cx, ry + 38, "30S", { size: 16, weight: 800, fill: "#0f4f49", anchor: "middle" });
  // Drugs
  const cw = 268;
  const put = (side: "L" | "R", y: number, title: string, body: string[], to: [number, number]) => {
    const x = side === "L" ? 26 : W - 26 - cw;
    const c = card(x, y, cw, "inhibitor", title, body);
    const from = side === "L" ? x + cw : x;
    s += c.svg + block(from, to[1], to[0], to[1]);
  };
  put("L", 22, "Cell wall", ["Penicillins, cephalosporins, carbapenems, aztreonam (PBPs); vancomycin (D-Ala-D-Ala)"], [x0 + 34, 74]);
  put("L", 146, "Folate: dihydropteroate synthase", ["Sulfonamides"], [cx - 146, 178]);
  put("L", 228, "Free radicals break DNA", ["Metronidazole"], [cx - 124, 250]);
  put("L", 366, "30S subunit", ["Aminoglycosides, tetracyclines"], [cx - 68, 404]);
  put("R", 22, "Cell membrane", ["Daptomycin (Gram-positive), polymyxins (Gram-negative)"], [x1 - 52, 74]);
  put("R", 146, "Folate: dihydrofolate reductase", ["Trimethoprim"], [cx + 54, 178]);
  put("R", 236, "DNA gyrase and RNA polymerase", ["Fluoroquinolones (gyrase), rifampin (RNA polymerase)"], [cx + 122, 262]);
  put("R", 346, "50S subunit", ["Macrolides, clindamycin, linezolid, chloramphenicol, streptogramins"], [cx + 82, 344 + 12]);
  // Short risers from the folate T-bars to the two conversions they stop
  const stroke = `stroke="${CARD_STYLES.inhibitor.stroke}" stroke-width="2.2" fill="none" stroke-linecap="round"`;
  s = s.replace(block(26 + cw, 178, cx - 146, 178), `<path d="M${26 + cw},178 H${cx - 54} V152 M${cx - 61},152 h14" ${stroke}/>`).replace(block(W - 26 - cw, 178, cx + 54, 178), `<path d="M${W - 26 - cw},178 H${cx + 52} V152 M${cx + 45},152 h14" ${stroke}/>`);
  return page(
    {
      eyebrow: "PHARMACOLOGY  ·  ANTIMICROBIALS",
      title: "Where Antibiotics Act",
      subtitle: "Human cells have no cell wall and different ribosomes, which is what makes these targets safe",
      pearls: ["Buy AT 30, CELL at 50: Aminoglycosides and Tetracyclines at 30S; Chloramphenicol, Clindamycin, Erythromycin and Linezolid at 50S.", "Drugs that break the wall or damage DNA kill. Most ribosome drugs only stop growth, but aminoglycosides kill."],
    },
    { svg: s, w: W, h: 508 },
  );
}

// ---------------------------------------------------------------- Brachial plexus

export function renderBrachialPlexusSvg(): string {
  const W = 1200;
  const POST = "#2f6db0";
  const LAT = "#c2690a";
  const MED = "#23875a";
  const ROOT = "#8a94a3";
  const roots: [string, number][] = [["C5", 70], ["C6", 134], ["C7", 206], ["C8", 278], ["T1", 342]];
  const at = Object.fromEntries(roots) as Record<string, number>;
  const trunk = { upper: 102, middle: 206, lower: 310 };
  const cord = { post: 96, lat: 206, med: 316 };
  const branches: { name: string; from: string; y: number; color: string; loss: string; injury: string }[] = [
    { name: "Axillary", from: "C5–C6", y: 40, color: POST, loss: "Deltoid: weak abduction, numb over deltoid", injury: "Surgical neck fracture, anterior dislocation" },
    { name: "Radial", from: "C5–T1", y: 124, color: POST, loss: "Extensors: wrist drop", injury: "Midshaft humerus fracture, crutches" },
    { name: "Musculocutaneous", from: "C5–C7", y: 208, color: LAT, loss: "Biceps: weak flexion and supination", injury: "Upper trunk compression" },
    { name: "Median", from: "C5–T1", y: 292, color: "#7a5a1e", loss: "Thenar: ape hand, hand of benediction", injury: "Supracondylar fracture, carpal tunnel" },
    { name: "Ulnar", from: "C8–T1", y: 376, color: MED, loss: "Intrinsics: ulnar claw", injury: "Medial epicondyle fracture, hook of hamate" },
  ];
  const X = { root: 92, trunk: 268, cord: 540, branch: 780 };
  const nerve = (xa: number, ya: number, xb: number, yb: number, color: string, w = 8) => {
    const m = (xa + xb) / 2;
    const d = `M${xa},${ya} C${m},${ya} ${m},${yb} ${xb},${yb}`;
    return `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="${w + 4}"/><path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="${w * 0.25}" transform="translate(0 -${w * 0.18})"/>`;
  };
  let s = ["ROOTS", "TRUNKS", "DIVISIONS", "CORDS", "BRANCHES"].map((t, i) => heading([66, 268, 404, 540, 977][i], -12, t, "#526071", "middle")).join("");
  // Roots into trunks
  s += nerve(X.root, at.C5, X.trunk, trunk.upper, ROOT) + nerve(X.root, at.C6, X.trunk, trunk.upper, ROOT) + nerve(X.root, at.C7, X.trunk, trunk.middle, ROOT) + nerve(X.root, at.C8, X.trunk, trunk.lower, ROOT) + nerve(X.root, at.T1, X.trunk, trunk.lower, ROOT);
  // Divisions: every trunk sends one to the posterior cord
  const e = X.trunk + 42;
  s += nerve(e, trunk.lower, X.cord, cord.med, MED) + nerve(e, trunk.middle, X.cord, cord.lat, LAT) + nerve(e, trunk.upper, X.cord, cord.lat, LAT);
  s += nerve(e, trunk.lower, X.cord, cord.post, POST) + nerve(e, trunk.middle, X.cord, cord.post, POST) + nerve(e, trunk.upper, X.cord, cord.post, POST);
  const f = X.cord + 46;
  s += nerve(f, cord.post, X.branch, branches[0].y, POST) + nerve(f, cord.post, X.branch, branches[1].y, POST) + nerve(f, cord.lat, X.branch, branches[2].y, LAT);
  s += nerve(f, cord.lat, X.branch, branches[3].y - 5, LAT) + nerve(f, cord.med, X.branch, branches[3].y + 5, MED) + nerve(f, cord.med, X.branch, branches[4].y, MED);
  const node = (x: number, y: number, w: number, label: string, color: string, sub?: string) =>
    `<rect x="${x - w / 2}" y="${y - (sub ? 23 : 17)}" width="${w}" height="${sub ? 46 : 34}" rx="${sub ? 14 : 17}" fill="#ffffff" stroke="${color}" stroke-width="2.4"/>${text(x, y + (sub ? -2 : 5), label, { size: 14.5, weight: 800, fill: INK, anchor: "middle" })}${sub ? text(x, y + 15, sub, { size: 12.5, fill: "#526071", anchor: "middle" }) : ""}`;
  s += roots.map(([n, y]) => node(X.root - 26, y, 56, n, ROOT)).join("");
  s += node(X.trunk, trunk.upper, 100, "Upper", ROOT, "C5–C6") + node(X.trunk, trunk.middle, 100, "Middle", ROOT, "C7") + node(X.trunk, trunk.lower, 100, "Lower", ROOT, "C8–T1");
  s += node(X.cord, cord.post, 104, "Posterior", POST) + node(X.cord, cord.lat, 104, "Lateral", LAT) + node(X.cord, cord.med, 104, "Medial", MED);
  for (const b of branches) {
    s += `<rect x="${X.branch - 6}" y="${b.y - 36}" width="${W - X.branch - 20}" height="74" rx="14" fill="#ffffff" stroke="${b.color}" stroke-width="2"/>`;
    s += `<text x="${X.branch + 12}" y="${b.y - 14}" font-size="15" font-weight="800" fill="${INK}">${b.name}<tspan font-size="12.5" font-weight="500" fill="#526071">  ${b.from}</tspan></text>`;
    s += text(X.branch + 12, b.y + 6, b.loss, { size: 13, weight: 600, fill: "#1e293b" }) + text(X.branch + 12, b.y + 25, b.injury, { size: 13, fill: "#7c1d17" });
  }
  // Lesion marks on the trunks, keyed to the cards below
  const mark = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="10" fill="#a83279" stroke="#ffffff" stroke-width="2"/><path d="M${x - 3.6},${y - 3.6} l7.2,7.2 m0,-7.2 l-7.2,7.2" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>`;
  s += mark(X.trunk - 62, trunk.upper - 3) + mark(X.trunk - 62, trunk.lower + 3);
  const cw = (W - 52 - 2 * 14) / 3;
  const cards = [
    card(26, 436, cw, "deficiency", "Upper trunk: Erb palsy", ["Arm hangs by the side, turned in, wrist bent (waiter's tip). Birth traction or a fall on the shoulder"]),
    card(26 + cw + 14, 436, cw, "deficiency", "Lower trunk: Klumpke palsy", ["Total claw hand. Arm pulled upwards, or a Pancoast tumor (look for Horner syndrome)"]),
    card(26 + 2 * (cw + 14), 436, cw, "deficiency", "Long thoracic nerve (C5–C7)", ["Winged scapula and no abduction past 90°. Axillary node dissection or a stab wound"]),
  ];
  s += cards.map((c) => c.svg).join("");
  return page(
    { eyebrow: "ANATOMY  ·  UPPER LIMB", title: "Brachial Plexus & Nerve Injuries", subtitle: "Follow the color: posterior cord to the extensors, lateral and medial cords to the flexors and hand", pearls: ["The posterior cord supplies every extensor in the arm. The median nerve is the only branch that takes fibers from two cords."] },
    { svg: `<g transform="translate(0 24)">${s}</g>`, w: W, h: 468 + Math.max(...cards.map((c) => c.h)) },
  );
}
