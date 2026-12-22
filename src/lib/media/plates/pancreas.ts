// Pancreas from the front with the duodenum wrapped round its head and the stomach taken away.

import type { OrganPlate, PartOverride, PlatePart, PlateState } from "../organPlates";
import { blob, circle, curve, path, stone, stroke, tubes, type P } from "./shapes";

const GLAND: P[] = [[404, 232], [440, 216], [482, 226], [528, 236], [580, 218], [630, 192], [672, 172], [698, 182], [698, 208], [664, 234], [612, 262], [560, 288], [524, 308], [508, 340], [514, 384], [552, 410], [556, 436], [522, 452], [484, 456], [440, 448], [396, 432], [368, 396], [360, 340], [364, 284]];
const DUODENUM: P[] = [[470, 168], [420, 162], [364, 176], [328, 220], [318, 300], [318, 390], [340, 462], [400, 498], [480, 504], [566, 494], [612, 462], [628, 420]];
const MAIN_DUCT: P[] = [[684, 194], [634, 216], [580, 246], [524, 270], [476, 286], [446, 318], [420, 356], [386, 376], [352, 382]];
const SIDE: P[][] = [
  [[640, 212], [648, 194]], [[620, 224], [630, 240]], [[592, 240], [588, 222]], [[566, 252], [574, 270]], [[540, 264], [534, 246]], [[512, 274], [520, 292]], [[484, 283], [474, 258]], [[462, 298], [430, 278]], [[446, 320], [474, 346]], [[432, 342], [470, 390]], [[418, 358], [440, 412]], [[398, 370], [402, 406]],
];
const ACCESSORY: P[] = [[460, 298], [420, 306], [384, 314], [350, 316]];
const BILE_DUCT: P[] = [[452, 96], [438, 150], [414, 226], [394, 300], [376, 350], [354, 376]];
const SMV: P[] = [[528, 300], [534, 340], [540, 380], [544, 470], [540, 650]];
const SMA: P[] = [[566, 280], [574, 340], [579, 390], [584, 470], [582, 650]];
/** Behind the neck, then in front of the uncinate process and the third part of the duodenum. */
const inFront = (pts: P[], width: number, wall: string, lumen: string) => {
  const d = curve(pts).replace(/^M[^C]+C[^C]+/, `M${pts[1].join(" ")} `);
  return `<g fill="none"><path d="${d}" stroke="${wall}" stroke-width="${width}"/><path d="${d}" stroke="${lumen}" stroke-width="${width - 7}"/></g>`;
};
const DUCT_WALL = "#8a6420";
const DUCT = "#fdf3cf";
const BILE_WALL = "#4f7a33";
const BILE = "#9fcf7c";

const ducts = (main: number, side: number) => tubes([...SIDE.map((l) => ({ d: curve(l), w: side })), { d: curve(MAIN_DUCT), w: main }], DUCT_WALL, DUCT, 1.8);
/** Lobules: short curved creases all over the gland. */
const creases = stroke(
  "M396 258 q14 -10 28 -2 M436 238 q14 -8 26 2 M388 330 q12 -10 24 0 M392 400 q14 8 26 -2 M426 426 q14 8 28 0 M470 430 q14 6 26 -4 M480 318 q10 10 6 22 M486 372 q12 8 10 22 M496 244 q14 -4 24 6 M556 242 q10 -10 24 -6 M596 212 q14 -2 18 10 M560 274 q12 0 20 -10 M606 250 q12 -2 18 -12 M650 188 q12 -2 18 8 M652 222 q12 -4 16 -14 M440 370 q12 -6 22 2 M410 288 q10 6 8 18 M452 400 q12 -4 20 6",
  "#c98f47",
  2.2,
  'stroke-opacity=".7"',
);

const parts: PlatePart[] = [
  { id: "portal_vein", name: "Portal vein", z: 2, tube: { d: curve([[506, 262], [500, 200], [492, 150], [486, 96]]), wall: "#3e3380", lumen: "#6a5bb5", width: 32, cap: "butt" }, anchor: [491, 130], side: "right" },
  { id: "splenic_artery", name: "Splenic artery", z: 3, tube: { d: curve([[540, 206], [560, 184], [582, 200], [604, 178], [628, 184], [648, 160], [672, 162], [694, 148]]), wall: "#8f2621", lumen: "#d8433b", width: 13 }, anchor: [603, 179], side: "right" },
  { id: "smv", name: "Superior mesenteric vein", z: 3, tube: { d: curve(SMV), wall: "#2e4f99", lumen: "#4a6fc4", width: 28, cap: "butt" }, anchor: [543, 590], side: "left" },
  { id: "sma", name: "Superior mesenteric artery", z: 3, tube: { d: curve(SMA), wall: "#8f2621", lumen: "#d8433b", width: 19, cap: "butt" }, anchor: [583, 590], side: "right" },
  { id: "spleen", name: "Spleen", z: 4, d: blob([[704, 96], [738, 112], [752, 160], [750, 216], [728, 262], [702, 266], [692, 232], [700, 190], [688, 150], [688, 112]]), fill: "url(#pa-spleen)", stroke: "#4f1f38", strokeWidth: 3, extra: stroke("M722 126 C734 148 736 184 730 214", "#ffffff", 7, 'stroke-opacity=".22"'), anchor: [730, 178], side: "right" },
  { id: "pancreas", name: "Pancreas", z: 6, d: blob(GLAND), fill: "url(#pa-gland)", stroke: "#a8742c", strokeWidth: 3, extra: creases, unlabeled: true, anchor: [560, 262] },
  { id: "head", name: "Head", z: 14, anchor: [406, 408], side: "left" },
  { id: "uncinate", name: "Uncinate process", z: 14, anchor: [502, 440], side: "left" },
  { id: "body", name: "Body", z: 14, anchor: [566, 230], side: "right" },
  { id: "tail", name: "Tail", z: 14, anchor: [672, 218], side: "right" },
  { id: "bile_duct", name: "Common bile duct", z: 8, tube: { d: curve(BILE_DUCT), wall: BILE_WALL, lumen: BILE, width: 17, cap: "butt" }, anchor: [446, 122], side: "left" },
  { id: "main_duct", name: "Main pancreatic duct", z: 9, extra: ducts(7, 3), anchor: [534, 266], side: "right" },
  { id: "accessory_duct", name: "Accessory duct", z: 8, extra: tubes([{ d: curve(ACCESSORY), w: 4.5 }], DUCT_WALL, DUCT, 1.7), anchor: [392, 312], side: "left" },
  { id: "duodenum", name: "Duodenum", z: 10, tube: { d: curve(DUODENUM), wall: "#b5624f", lumen: "#f0b7a1", width: 62, cap: "butt" }, extra: stroke(curve(DUODENUM), "#d98f7a", 40, 'stroke-dasharray="2.4 15"').replace('stroke-linecap="round"', ""), anchor: [318, 250], side: "left" },
  { id: "mesenteric_front", name: "Superior mesenteric vessels", z: 11, extra: inFront(SMV, 28, "#2e4f99", "#4a6fc4") + inFront(SMA, 19, "#8f2621", "#d8433b"), unlabeled: true, anchor: [543, 480] },
  { id: "ampulla", name: "Ampulla of Vater", z: 12, extra: path(blob([[342, 368], [360, 366], [366, 380], [358, 394], [340, 392], [332, 380]]), "#e08d78", "#8f3f2f", 2.2) + circle(340, 380, 4, "#5e2418"), anchor: [342, 380], side: "left" },
];

const quiet: PartOverride = { unlabeled: true };
const only = (...keep: string[]): Record<string, PartOverride> => Object.fromEntries(parts.filter((p) => !p.unlabeled && !keep.includes(p.id)).map((p) => [p.id, quiet]));

const chalk = ([[380, 214], [436, 196], [520, 214], [602, 188], [656, 250], [598, 288], [548, 320], [544, 440], [486, 474], [620, 300], [566, 344], [664, 266]] as P[])
  .map(([x, y], i) => path(blob([[x - 9, y], [x - 2, y - 7 - (i % 3)], [x + 9, y - 3], [x + 7, y + 6], [x - 4, y + 7]]), "#fffdf2", "#b9ad86", 1.8))
  .join("");
const LAKES: [number, number, number][] = [[668, 202, 11], [640, 214, 8], [612, 228, 13], [582, 245, 9], [552, 259, 13], [522, 271, 9], [492, 281, 12], [464, 299, 9], [444, 321, 13], [424, 351, 9], [398, 370, 11]];

const states: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal pancreas: the head sits in the curve of the duodenum, and its duct joins the bile duct at the ampulla.",
    steps: [
      { text: "Acinar cells make digestive enzymes and store most of them as inactive forms, such as trypsinogen.", parts: ["pancreas", "head", "body", "tail"] },
      { text: "Secretin draws bicarbonate from the duct cells, and CCK releases enzymes. Both flow down the main duct.", parts: ["main_duct"] },
      { text: "The main duct meets the common bile duct at the ampulla, so a stone there can block both.", parts: ["bile_duct", "ampulla"] },
      { text: "Islets, densest in the tail, release insulin, glucagon and somatostatin into the blood. The superior mesenteric vessels pass behind the neck, then in front of the uncinate process and duodenum.", parts: ["tail", "smv"] },
    ],
    tags: ["normal pancreas", "pancreas anatomy", "pancreatic duct", "ampulla of vater", "duodenum", "uncinate process", "spleen"],
    matchPhrases: ["pancreas anatomy", "pancreatic anatomy", "uncinate process", "ampulla of vater", "pancreatic duct anatomy"],
  },
  {
    id: "acute_pancreatitis",
    name: "Acute pancreatitis",
    kind: "disease",
    summary: "Acute pancreatitis: enzymes switch on inside the gland and digest it, leaving swelling, dead patches and chalky fat.",
    steps: [
      { text: "A gallstone at the ampulla or heavy alcohol use are the main causes. Others are high triglycerides, high calcium, ERCP and drugs.", parts: ["stone", "ampulla"] },
      { text: "Trypsinogen turns into trypsin inside the gland and activates the other enzymes, so the pancreas digests itself.", parts: ["swollen", "necrosis"] },
      { text: "Lipase breaks down nearby fat. The fatty acids bind calcium into chalky soaps, so blood calcium can fall.", parts: ["saponification"] },
      { text: "Pain bores through to the back and lipase rises. Severe cases bring ARDS, shock, infected necrosis and, weeks later, a pseudocyst.", parts: ["necrosis", "fluid"] },
    ],
    parts: { ...only("bile_duct", "main_duct", "duodenum"), pancreas: { fill: "url(#pa-inflamed)", stroke: "#9b2c25", strokeWidth: 4.5 }, bile_duct: { tube: { width: 27 }, z: 8 } },
    findings: [
      { id: "fluid", name: "Fluid round the gland", z: 5, svg: path(blob([[388, 206], [456, 186], [540, 200], [620, 166], [690, 160], [712, 212], [668, 262], [600, 306], [556, 340], [560, 420], [520, 478], [430, 474], [366, 440]]), "url(#pl-fluid)", "#5d8fbf", 1.8, 'fill-opacity=".8"'), anchor: [606, 298], side: "right" },
      { id: "swollen", name: "Swollen, inflamed gland", z: 15, svg: "", anchor: [566, 232], side: "right" },
      { id: "necrosis", name: "Bleeding and dead tissue", z: 13, svg: [[[452, 236], [486, 238], [490, 258], [462, 262]], [[600, 214], [634, 202], [640, 222], [612, 238]], [[464, 400], [498, 396], [506, 424], [474, 430]]].map((l) => path(blob(l as P[]), "#5e1613", "#3b0c0a", 1.6)).join(""), anchor: [622, 220], side: "right" },
      { id: "saponification", name: "Chalky fat (calcium soaps)", z: 16, svg: chalk, anchor: [548, 320], side: "right" },
      { id: "stone", name: "Gallstone stuck at the ampulla", z: 17, svg: stone(358, 376, 12), anchor: [356, 376], side: "left" },
    ],
    tags: ["acute pancreatitis", "gallstone pancreatitis", "fat saponification", "lipase", "autodigestion", "hypocalcemia", "ards"],
    matchPhrases: ["acute pancreatitis", "gallstone pancreatitis", "fat saponification", "pancreatic autodigestion", "necrotizing pancreatitis"],
  },
  {
    id: "chronic_pancreatitis",
    name: "Chronic pancreatitis",
    kind: "disease",
    summary: "Chronic pancreatitis: a shrunken, scarred gland with calcium deposits and a main duct that is wide and beaded.",
    steps: [
      { text: "Years of heavy alcohol use, smoking, or cystic fibrosis in children thicken the secretions, which plug the ducts.", parts: ["beaded_duct"] },
      { text: "Repeated inflammation replaces acini with scar. The duct is pulled wide and narrow in turn: a chain of lakes.", parts: ["beaded_duct", "shrunken"] },
      { text: "The plugs calcify and show up on CT or plain films.", parts: ["calcium"] },
      { text: "Lost enzymes cause greasy stools and low vitamins A, D, E and K. Lost islets cause diabetes. Lipase may be normal because little tissue is left.", parts: ["shrunken", "tail"] },
    ],
    parts: {
      ...only("duodenum", "bile_duct", "spleen"),
      pancreas: { d: blob([[412, 250], [442, 238], [482, 246], [528, 250], [580, 230], [630, 206], [668, 188], [688, 194], [686, 206], [656, 226], [608, 250], [560, 272], [518, 292], [498, 330], [500, 384], [508, 414], [500, 432], [474, 438], [438, 430], [402, 414], [380, 386], [374, 340], [382, 288]]), fill: "#e3d3b4", stroke: "#8f7a52", extra: stroke("M406 282 L470 262 M396 344 L436 400 M470 420 L486 340 M540 256 L596 236 M620 236 L666 204 M420 414 L480 404 M560 262 L520 284", "#fffaf0", 4, 'stroke-opacity=".9"') },
      main_duct: { extra: tubes([{ d: curve(MAIN_DUCT), w: 6 }, ...LAKES.map(([x, y, r]) => ({ d: `M${x} ${y} h0.1`, w: r * 2 }))], DUCT_WALL, DUCT, 1.8), unlabeled: true },
      accessory_duct: { extra: "", unlabeled: true },
    },
    findings: [
      { id: "beaded_duct", name: "Wide, beaded main duct (chain of lakes)", z: 15, svg: "", anchor: [552, 259], side: "right" },
      { id: "calcium", name: "Calcium deposits", z: 16, svg: ([[612, 226, 7], [444, 322, 7], [554, 258, 6], [492, 282, 5], [416, 384, 6], [460, 412, 7], [480, 352, 5], [648, 200, 5], [430, 270, 6], [398, 350, 5], [668, 203, 5], [488, 402, 5]] as [number, number, number][]).map(([x, y, r]) => stone(x, y, r, "#ffffff", "#6b6250")).join(""), anchor: [460, 412], side: "left" },
      { id: "shrunken", name: "Shrunken, scarred gland", z: 15, svg: "", anchor: [634, 206], side: "right" },
    ],
    tags: ["chronic pancreatitis", "pancreatic calcification", "chain of lakes", "steatorrhea", "exocrine insufficiency", "alcohol"],
    matchPhrases: ["chronic pancreatitis", "pancreatic calcification", "pancreatic calcifications", "chain of lakes", "pancreatic insufficiency"],
  },
  {
    id: "pancreatic_cancer",
    name: "Cancer of the pancreatic head",
    kind: "disease",
    summary: "Pancreatic adenocarcinoma in the head: a hard, pale mass squeezes both ducts, which swell behind it (the double duct sign).",
    steps: [
      { text: "Smoking, chronic pancreatitis, long-standing diabetes and age over 50 raise the risk. KRAS is mutated in most tumors.", parts: ["tumor"] },
      { text: "The tumor arises from duct cells, usually in the head, and pulls in dense scar tissue.", parts: ["tumor", "head"] },
      { text: "It pinches the common bile duct: painless jaundice, dark urine, pale stools, and a gallbladder you can feel (Courvoisier sign).", parts: ["wide_bile_duct"] },
      { text: "The pancreatic duct swells too. Weight loss, clots that move from vein to vein (Trousseau syndrome) and growth round nearby vessels are common. CA 19-9 follows treatment.", parts: ["wide_duct", "smv"] },
    ],
    parts: {
      ...only("duodenum", "smv", "tail"),
      bile_duct: { tube: { d: curve([[452, 96], [440, 150], [420, 216], [404, 268], [396, 292]]), width: 34 }, extra: tubes([{ d: curve([[396, 296], [386, 326], [372, 354], [354, 376]]), w: 2.4 }], BILE_WALL, BILE, 1.6), unlabeled: true },
      main_duct: { extra: tubes([...SIDE.slice(0, 7).map((l) => ({ d: curve(l), w: 6 })), { d: curve(MAIN_DUCT.slice(0, 5)), w: 17 }, { d: curve([[476, 286], [446, 318], [420, 356], [386, 376], [352, 382]]), w: 2.4 }], DUCT_WALL, DUCT, 1.8), unlabeled: true },
      accessory_duct: { extra: "", unlabeled: true },
    },
    findings: [
      { id: "tumor", name: "Hard, pale tumor in the head", z: 13, svg: path(blob([[384, 304], [414, 286], [452, 292], [474, 322], [472, 362], [446, 392], [408, 392], [380, 364], [372, 332]]), "url(#pa-tumor)", "#6d5a45", 3) + stroke("M400 318 C416 326 420 344 410 362 M440 308 C432 326 446 344 436 366 M416 378 C430 370 446 372 456 360", "#c9b79c", 3), anchor: [410, 344], side: "left" },
      { id: "wide_bile_duct", name: "Swollen bile duct: painless jaundice", z: 18, svg: "", anchor: [445, 120], side: "left" },
      { id: "wide_duct", name: "Swollen pancreatic duct", z: 18, svg: "", anchor: [580, 246], side: "right" },
    ],
    tags: ["pancreatic cancer", "pancreatic adenocarcinoma", "double duct sign", "courvoisier sign", "ca 19-9", "trousseau syndrome", "obstructive jaundice"],
    matchPhrases: ["pancreatic cancer", "pancreatic adenocarcinoma", "pancreatic head mass", "double duct sign", "courvoisier sign", "carcinoma of the pancreas"],
  },
  {
    id: "pseudocyst",
    name: "Pancreatic pseudocyst",
    kind: "disease",
    summary: "Pancreatic pseudocyst: weeks after pancreatitis, leaked enzyme-rich fluid is walled off by scar tissue with no true lining.",
    steps: [
      { text: "Pancreatitis or an injury tears a duct, and enzyme-rich fluid leaks out.", parts: ["main_duct"] },
      { text: "Over four weeks or more, the body walls it off with granulation and scar tissue. There is no epithelium, hence the name.", parts: ["cyst_wall", "pseudocyst"] },
      { text: "It presses on its neighbors: a fullness in the upper abdomen, early satiety, vomiting, or a lipase that stays high.", parts: ["pseudocyst", "duodenum"] },
      { text: "Many settle without treatment. Bleeding, infection or rupture need drainage, usually into the stomach by endoscopy.", parts: ["pseudocyst"] },
    ],
    parts: { ...only("duodenum", "head", "spleen"), main_duct: { anchor: [492, 281] } },
    findings: [
      {
        id: "pseudocyst",
        name: "Enzyme-rich fluid",
        z: 16,
        svg: path(blob([[534, 196], [586, 170], [644, 182], [676, 226], [670, 284], [624, 322], [562, 318], [522, 280], [512, 234]]), "#c9b48a", "#6f5a35", 11) + path(blob([[540, 206], [588, 182], [638, 192], [664, 230], [658, 278], [620, 310], [568, 306], [534, 274], [524, 238]]), "url(#pa-cyst)") + stroke("M552 220 C566 204 586 198 606 200", "#ffffff", 8, 'stroke-opacity=".6"'),
        anchor: [600, 256],
        side: "right",
      },
      { id: "cyst_wall", name: "Wall of scar tissue, no epithelium", z: 17, svg: "", anchor: [664, 292], side: "right" },
    ],
    tags: ["pancreatic pseudocyst", "pseudocyst", "complication of pancreatitis", "granulation tissue"],
    matchPhrases: ["pancreatic pseudocyst", "pseudocyst of the pancreas"],
  },
];

export const PANCREAS_PLATE: OrganPlate = {
  id: "pancreas",
  organ: "Pancreas",
  title: "Pancreas, duodenum and spleen",
  system: "Gastrointestinal",
  defs:
    '<linearGradient id="pa-gland" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7d79c"/><stop offset="1" stop-color="#e8b567"/></linearGradient>' +
    '<linearGradient id="pa-inflamed" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0a884"/><stop offset="1" stop-color="#d9705a"/></linearGradient>' +
    '<linearGradient id="pa-spleen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9b4a70"/><stop offset="1" stop-color="#70304f"/></linearGradient>' +
    '<radialGradient id="pa-tumor" cx=".42" cy=".38" r=".75"><stop offset="0" stop-color="#f7efdf"/><stop offset="1" stop-color="#cdbb9f"/></radialGradient>' +
    '<radialGradient id="pa-cyst" cx=".42" cy=".38" r=".75"><stop offset="0" stop-color="#e8c98f"/><stop offset="1" stop-color="#b98a4c"/></radialGradient>',
  parts,
  states,
  tags: ["pancreas", "pancreatic"],
};
