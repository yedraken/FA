// Kidney in coronal section, hilum to the right of the picture.

import type { OrganPlate, PartOverride, PlatePart, PlateState } from "../organPlates";
import { blob, circle, curve, cyst, path, stone, stroke, tubes, type P } from "./shapes";

const OUTLINE = blob([[466, 98], [556, 112], [614, 166], [626, 238], [598, 292], [578, 326], [576, 392], [598, 430], [624, 486], [608, 560], [550, 606], [468, 614], [384, 584], [322, 506], [294, 404], [294, 300], [322, 200], [384, 126]]);
const SINUS = blob([[494, 214], [534, 228], [562, 276], [588, 318], [588, 398], [566, 440], [542, 496], [498, 508], [456, 482], [430, 428], [420, 362], [428, 300], [454, 244]]);
const CORTEX = "#cf7f70";
const CORTEX_EDGE = "#7f352d";
const WALL = "#a9803f";
const URINE = "#f7edc4";

/** Papilla (tip), middle of the base, half-width of the base */
const PYRAMIDS: [P, P, number][] = [
  [[526, 240], [562, 172], 33],
  [[490, 228], [470, 146], 41],
  [[458, 256], [384, 188], 41],
  [[434, 308], [342, 276], 41],
  [[426, 364], [330, 368], 40],
  [[436, 420], [346, 460], 41],
  [[462, 470], [402, 538], 40],
  [[498, 496], [488, 566], 39],
  [[536, 484], [570, 540], 33],
];
function pyramid([[ax, ay], [bx, by], half]: [P, P, number], fill = "url(#kd-medulla)"): string {
  const len = Math.hypot(bx - ax, by - ay);
  const [ux, uy] = [(bx - ax) / len, (by - ay) / len];
  const at = (along: number, across: number): P => [ax + ux * along - uy * across, ay + uy * along + ux * across];
  const s = (p: P) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  const body = `M${s(at(-6, 0))} C${s(at(-6, 9))} ${s(at(len * 0.45, half * 0.62))} ${s(at(len * 0.92, half))} C${s(at(len + 13, half * 0.55))} ${s(at(len + 13, -half * 0.55))} ${s(at(len * 0.92, -half))} C${s(at(len * 0.45, -half * 0.62))} ${s(at(-6, -9))} ${s(at(-6, 0))} Z`;
  const rays = [-0.72, -0.44, -0.16, 0.16, 0.44, 0.72].map((k) => `M${s(at(12, k * 7))} Q${s(at(len * 0.5, k * half * 0.72))} ${s(at(len * (1.02 - Math.abs(k) * 0.08), k * half))}`).join(" ");
  return path(body, fill, "#7a2b2f", 2) + stroke(rays, "#e9a79a", 1.6, 'stroke-opacity=".6"');
}
const pyramids = PYRAMIDS.map((p) => pyramid(p)).join("");

/** Vessels run up the columns between the pyramids and arch over their bases. */
const interlobar = [
  [[540, 262], [516, 200], [512, 142]],
  [[508, 250], [444, 212], [424, 158]],
  [[492, 288], [410, 274], [356, 226]],
  [[478, 338], [390, 330], [326, 322]],
  [[478, 392], [392, 402], [330, 414]],
  [[492, 436], [414, 462], [366, 506]],
  [[506, 462], [452, 516], [444, 562]],
  [[540, 460], [528, 520], [532, 566]],
] as P[][];

const calyces = (w: number, cup: number) => {
  const joins: P[] = [[507, 292], [500, 288], [502, 292], [514, 316], [480, 362], [515, 409], [505, 433], [504, 436], [508, 430]];
  const minor = PYRAMIDS.map(([[ax, ay], [bx, by]], i) => {
    const len = Math.hypot(bx - ax, by - ay);
    const [ux, uy] = [(bx - ax) / len, (by - ay) / len];
    const start: P = [ax - ux * 6, ay - uy * 6];
    // The cup is a short trumpet round the papilla
    const lip = (across: number): P => [ax + ux * 5 - uy * across, ay + uy * 5 + ux * across];
    return { tube: { d: curve([start, [(start[0] + joins[i][0]) / 2, (start[1] + joins[i][1]) / 2], joins[i]]), w }, cup: { d: curve([lip(cup), start, lip(-cup)]), w: 9 } };
  });
  return minor.flatMap((m) => [m.tube, m.cup]);
};
const PELVIS = [
  { d: curve([[500, 288], [516, 318], [556, 352]]), w: 19 },
  { d: curve([[480, 362], [520, 360], [556, 360]]), w: 17 },
  { d: curve([[504, 436], [518, 404], [556, 370]]), w: 19 },
  { d: curve([[546, 361], [572, 362]]), w: 42 },
  // Narrowing into the ureter
  { d: curve([[574, 363], [592, 368]]), w: 30 },
  { d: curve([[588, 367], [612, 377]]), w: 20 },
];
const collecting = tubes([...calyces(11, 15), ...PELVIS], WALL, URINE, 2.4);
const URETER = curve([[608, 375], [640, 404], [658, 456], [664, 540], [656, 652]]);

const parts: PlatePart[] = [
  {
    id: "ureter",
    name: "Ureter",
    z: 17,
    tube: { d: URETER, wall: WALL, lumen: URINE, width: 21, cap: "butt" },
    anchor: [663, 560],
    side: "right",
  },
  {
    id: "renal_vein",
    name: "Renal vein",
    z: 4,
    tube: { d: curve([[560, 332], [610, 330], [664, 334], [736, 326]]), wall: "#2e4f99", lumen: "#4a6fc4", width: 32, cap: "butt" },
    anchor: [708, 330],
    side: "right",
  },
  {
    id: "renal_artery",
    name: "Renal artery",
    z: 5,
    tube: { d: curve([[560, 300], [612, 292], [664, 284], [736, 276]]), wall: "#8f2621", lumen: "#d8433b", width: 22, cap: "butt" },
    anchor: [700, 280],
    side: "right",
  },
  {
    id: "cortex",
    name: "Cortex",
    z: 10,
    d: OUTLINE,
    fill: "url(#kd-cortex)",
    stroke: CORTEX_EDGE,
    strokeWidth: 3.5,
    anchor: [306, 352],
    side: "left",
    extra: stroke("M318 262 C326 214 350 172 388 144", "#ffffff", 9, 'stroke-opacity=".22"'),
  },
  { id: "capsule", name: "Fibrous capsule", z: 9, d: OUTLINE, fill: "none", stroke: "#e6c9a6", strokeWidth: 11, anchor: [352, 152], side: "left" },
  { id: "column", name: "Renal column", z: 11, anchor: [372, 414], side: "left" },
  { id: "medulla", name: "Renal pyramid (medulla)", z: 12, extra: pyramids, anchor: [384, 294], side: "left" },
  { id: "sinus", name: "Renal sinus fat", z: 11, d: SINUS, fill: "#f3d58b", stroke: "#cda14e", strokeWidth: 2, anchor: [556, 432], side: "right" },
  { id: "interlobar", name: "Interlobar artery", z: 13, extra: stroke(interlobar.map(curve).join(" "), "#b8322b", 3.4) + stroke(interlobar.map(curve).join(" "), "#e4695f", 1.4), anchor: [512, 160], side: "right" },
  { id: "papilla", name: "Renal papilla", z: 14, anchor: [446, 422], side: "left" },
  { id: "minor_calyx", name: "Minor calyx", z: 15, extra: collecting, anchor: [470, 462], side: "left" },
  { id: "major_calyx", name: "Major calyx", z: 16, anchor: [522, 326], side: "right" },
  { id: "renal_pelvis", name: "Renal pelvis", z: 16, anchor: [566, 364], side: "right" },
];

const CYSTS: [number, number, number][] = [
  // Round the edge, so the outline itself is lumpy
  [440, 100, 27], [508, 98, 24], [580, 122, 26], [626, 176, 22], [634, 238, 18], [344, 156, 25], [306, 216, 26], [286, 292, 25], [278, 366, 26], [292, 446, 27], [322, 522, 26], [372, 580, 25], [436, 612, 25], [506, 618, 23], [572, 598, 25], [620, 546, 23], [632, 484, 19],
  [402, 150, 34], [476, 132, 28], [548, 152, 32], [600, 204, 25], [352, 214, 32], [430, 214, 30], [500, 196, 27], [566, 246, 26], [326, 292, 33], [396, 286, 29], [462, 278, 26], [330, 372, 29], [388, 354, 27], [440, 344, 23],
  [324, 446, 32], [384, 424, 30], [440, 414, 25], [366, 512, 34], [436, 484, 32], [498, 466, 25], [422, 562, 31], [492, 538, 33], [556, 498, 28], [552, 570, 28], [606, 520, 26], [506, 590, 18], [596, 462, 20], [456, 186, 14], [370, 168, 10], [470, 440, 13], [296, 336, 12], [608, 252, 11], [352, 330, 12], [406, 390, 13], [346, 480, 9], [396, 470, 14], [522, 240, 15], [492, 316, 16], [530, 432, 15], [460, 526, 11], [300, 410, 12],
  [410, 240, 24], [478, 236, 22], [530, 196, 20], [354, 420, 22], [410, 454, 22], [466, 446, 22], [470, 372, 21], [494, 404, 18], [498, 346, 16], [400, 520, 22], [470, 506, 20], [530, 470, 18], [366, 254, 20], [440, 158, 16], [508, 154, 18], [384, 390, 14], [420, 384, 16], [362, 306, 14], [428, 320, 14], [300, 260, 10], [352, 470, 14], [396, 182, 14],
];

/** Pelvis and calyces swollen with urine, and the kidney thinned round them. */
const swollenCups = PYRAMIDS.map(([[ax, ay], [bx, by]], i) => {
  const t = 0.44;
  return circle(ax + (bx - ax) * t, ay + (by - ay) * t, i === 0 || i === 8 ? 26 : 32, URINE, WALL, 2.6);
}).join("");
const swollen =
  swollenCups +
  path(blob([[500, 218], [556, 246], [592, 310], [636, 344], [646, 392], [600, 420], [560, 474], [506, 502], [450, 474], [418, 420], [408, 362], [418, 302], [448, 246]]), URINE, WALL, 2.6) +
  // Open necks between the pelvis and each calyx
  PYRAMIDS.map(([[ax, ay], [bx, by]]) => {
    const [dx, dy] = [bx - ax, by - ay];
    return `<path d="M${(ax - dx * 0.24).toFixed(1)} ${(ay - dy * 0.24).toFixed(1)} L${(ax + dx * 0.3).toFixed(1)} ${(ay + dy * 0.3).toFixed(1)}" stroke="${URINE}" stroke-width="30"/>`;
  }).join("") +
  stroke("M440 300 C446 276 462 254 484 242", "#ffffff", 8, 'stroke-opacity=".7"');

const flat: PartOverride = { extra: "", unlabeled: true };

const states: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal kidney: an outer cortex, inner pyramids separated by renal columns, and calyces that drain into the pelvis and ureter.",
    steps: [
      { text: "The renal artery takes about 20% of cardiac output. Its branches run between the pyramids and arch over their bases to reach the cortex.", parts: ["renal_artery", "interlobar"] },
      { text: "Glomeruli filter in the cortex, and the proximal tubule there reabsorbs about two thirds of the filtrate.", parts: ["cortex"] },
      { text: "Loops of Henle and collecting ducts in the pyramids build the salt gradient that concentrates urine. Blood flow is lowest here, so the medulla is injured first by ischemia.", parts: ["medulla"] },
      { text: "Urine leaves at the papillae and passes through minor and major calyces, the pelvis and the ureter.", parts: ["papilla", "minor_calyx", "major_calyx", "renal_pelvis", "ureter"] },
    ],
    tags: ["normal kidney", "kidney anatomy", "renal cortex", "renal medulla", "renal pyramid", "calyx", "renal pelvis", "coronal section"],
    matchPhrases: ["kidney anatomy", "renal anatomy", "renal pyramid", "renal column", "minor calyx", "major calyx", "renal sinus"],
  },
  {
    id: "adpkd",
    name: "Polycystic kidney disease (ADPKD)",
    kind: "disease",
    summary: "Autosomal dominant polycystic kidney disease: a hugely enlarged kidney packed with cysts that crowd out the cortex and medulla.",
    steps: [
      { text: "An inherited PKD1 (chromosome 16, most cases) or PKD2 (chromosome 4) mutation disables polycystin on the primary cilia of tubule cells.", parts: ["cysts"] },
      { text: "Cysts bud from tubules in both kidneys and slowly fill with fluid. The kidneys enlarge and flank pain or hematuria begins in adulthood.", parts: ["cysts", "big_kidney"] },
      { text: "Cysts squeeze nearby vessels, renin rises, and hypertension appears early. ACE inhibitors or ARBs treat it.", parts: ["squeezed", "renal_artery"] },
      { text: "About half reach kidney failure by age 60. Look outside the kidney too: berry aneurysms, liver cysts, mitral valve prolapse, diverticulosis.", parts: ["big_kidney"] },
    ],
    parts: {
      cortex: { transform: "matrix(1.06 0 0 1.05 -28 -16)", unlabeled: true },
      capsule: { transform: "matrix(1.06 0 0 1.05 -28 -16)" },
      medulla: flat,
      column: { unlabeled: true },
      papilla: { unlabeled: true },
      interlobar: flat,
      minor_calyx: { extra: tubes(PELVIS.slice(3), WALL, URINE, 2.4), unlabeled: true, z: 21 },
      major_calyx: { unlabeled: true },
      sinus: { d: "", unlabeled: true },
      renal_pelvis: { anchor: [566, 364] },
    },
    findings: [
      { id: "cysts", name: "Fluid-filled cysts in cortex and medulla", z: 20, svg: CYSTS.map(([x, y, r], i) => cyst(x, y, r, i % 5 === 3 ? "#c98a63" : i % 4 === 1 ? "#efe3b9" : "#e6d29a")).join(""), anchor: [326, 292], side: "left" },
      { id: "squeezed", name: "Squeezed normal tissue between cysts", z: 21, svg: "", anchor: [338, 340], side: "left" },
      { id: "big_kidney", name: "Enlarged, bumpy outline", z: 21, svg: "", anchor: [350, 578], side: "left" },
    ],
    tags: ["adpkd", "polycystic kidney disease", "pkd1", "pkd2", "polycystin", "renal cysts", "berry aneurysm"],
    matchPhrases: ["polycystic kidney disease", "polycystic kidneys", "adpkd", "autosomal dominant polycystic kidney disease", "polycystin", "pkd1"],
    avoid: ["autosomal recessive", "arpkd"],
  },
  {
    id: "hydronephrosis",
    name: "Hydronephrosis from a ureteral stone",
    kind: "disease",
    summary: "Obstructive uropathy: a stone in the ureter backs urine up into the pelvis and calyces, which swell and thin the kidney around them.",
    steps: [
      { text: "A stone, most often calcium oxalate, lodges where the ureter is narrow: the junction with the pelvis, the pelvic brim or the bladder wall.", parts: ["ureter_stone", "ureter"] },
      { text: "Urine cannot pass, so pressure rises behind the stone. The ureter, pelvis and calyces dilate and the flank pain comes in waves.", parts: ["dilated_system", "ureter"] },
      { text: "Pressure is passed back to Bowman's space, which opposes filtration, so GFR falls.", parts: ["thin_cortex"] },
      { text: "If it lasts, the pyramids flatten and the cortex thins. Creatinine rises only if both sides, or a single kidney, are blocked. Fever with obstruction is an emergency.", parts: ["thin_cortex", "medulla"] },
    ],
    parts: {
      medulla: { unlabeled: true },
      sinus: { unlabeled: true, d: "" },
      interlobar: flat,
      column: { unlabeled: true },
      papilla: { unlabeled: true },
      minor_calyx: { extra: swollen, anchor: [366, 280] },
      major_calyx: { unlabeled: true },
      renal_pelvis: { anchor: [560, 372] },
      ureter: { tube: { d: curve([[626, 376], [650, 400], [664, 436], [670, 490], [668, 552]]), width: 38 }, z: 14, extra: tubes([{ d: curve([[668, 566], [664, 600], [658, 652]]), w: 9 }], WALL, URINE, 3), anchor: [672, 480] },
    },
    findings: [
      { id: "ureter_stone", name: "Stone blocking the ureter", z: 20, svg: stone(668, 556, 15), anchor: [668, 556], side: "right" },
      { id: "dilated_system", name: "Pelvis and calyces swollen with urine", z: 21, svg: "", anchor: [470, 372], side: "left" },
      { id: "thin_cortex", name: "Thinned cortex", z: 21, svg: "", anchor: [312, 436], side: "left" },
    ],
    tags: ["hydronephrosis", "obstructive uropathy", "nephrolithiasis", "ureteral stone", "kidney stone", "calcium oxalate", "renal colic"],
    matchPhrases: ["hydronephrosis", "obstructive uropathy", "nephrolithiasis", "ureteral stone", "ureteral calculus", "kidney stone", "renal colic", "calcium oxalate stone"],
  },
  {
    id: "rcc",
    name: "Renal cell carcinoma",
    kind: "disease",
    summary: "Clear cell renal cell carcinoma: a golden-yellow upper-pole mass with bleeding and necrosis, growing along the renal vein.",
    steps: [
      { text: "Loss of the VHL gene on chromosome 3p leaves HIF active, so VEGF and other growth signals stay on. Smoking and obesity raise the risk.", parts: ["tumor"] },
      { text: "Proximal tubule cells fill with fat and glycogen. They look clear under the microscope and golden-yellow to the eye, with patches of bleeding.", parts: ["tumor", "necrosis"] },
      { text: "The tumor can make hormones: erythropoietin (polycythemia), PTHrP (hypercalcemia), renin or ACTH. Hematuria, flank pain and a mass are the classic triad.", parts: ["tumor"] },
      { text: "It grows into the renal vein, then the inferior vena cava, and spreads through the blood to lung and bone. On the left, blocking the gonadal vein causes a varicocele.", parts: ["vein_thrombus", "renal_vein"] },
    ],
    parts: { interlobar: { unlabeled: true }, major_calyx: { unlabeled: true }, renal_vein: { anchor: [722, 328] } },
    findings: [
      {
        id: "tumor",
        name: "Golden-yellow tumor in the upper pole",
        z: 20,
        svg:
          path(blob([[430, 76], [512, 66], [582, 92], [622, 148], [612, 214], [556, 252], [478, 254], [412, 226], [384, 172], [394, 112]]), "url(#kd-tumor)", "#8a5a14", 3.5) +
          stroke("M446 104 C470 130 452 160 480 182 M546 92 C530 126 560 150 540 188 M596 148 C566 150 574 186 548 210 M410 170 C440 176 446 206 474 222", "#fdf0c8", 5, 'stroke-opacity=".85"'),
        anchor: [430, 124],
        side: "left",
      },
      { id: "necrosis", name: "Bleeding and necrosis", z: 21, svg: path(blob([[486, 130], [522, 124], [540, 148], [520, 172], [488, 168], [474, 150]]), "#8e2b25", "#5e1613", 1.5) + path(blob([[540, 200], [566, 194], [574, 214], [550, 226]]), "#a2382f") + path(blob([[430, 196], [452, 190], [458, 210], [436, 216]]), "#d8cdb8", "#a59576", 1), anchor: [524, 146], side: "right" },
      { id: "vein_thrombus", name: "Tumor growing along the renal vein", z: 6, svg: stroke(curve([[566, 332], [612, 330], [656, 333], [690, 331]]), "#8a5a14", 19) + stroke(curve([[566, 332], [612, 330], [656, 333], [690, 331]]), "#e8b74a", 14), anchor: [660, 333], side: "right" },
    ],
    tags: ["renal cell carcinoma", "clear cell carcinoma", "vhl", "von hippel-lindau", "kidney cancer", "renal vein invasion", "polycythemia"],
    matchPhrases: ["renal cell carcinoma", "von hippel-lindau", "kidney cancer"],
    avoid: ["wilms", "nephroblastoma", "angiomyolipoma", "oncocytoma"],
  },
  {
    id: "pyelonephritis",
    name: "Acute pyelonephritis",
    kind: "disease",
    summary: "Acute pyelonephritis: bacteria climb from the bladder and form wedge-shaped, pus-filled streaks through the pyramids and cortex.",
    steps: [
      { text: "E. coli climbs from the bladder up the ureter, helped by reflux, pregnancy, a stone, a catheter or diabetes.", parts: ["ureter", "infected_urine"] },
      { text: "Bacteria enter through the papillae and spread out along the tubules in wedges. Areas in between are spared.", parts: ["streaks", "medulla"] },
      { text: "Neutrophils fill the tubules and are washed out as white cell casts: fever, flank pain and costovertebral angle tenderness.", parts: ["streaks"] },
      { text: "Small abscesses can join up or break through the capsule. Diabetes, sickle cell disease and NSAIDs can add papillary necrosis.", parts: ["abscesses", "papilla"] },
    ],
    parts: { interlobar: flat, major_calyx: { unlabeled: true }, sinus: { unlabeled: true }, minor_calyx: { unlabeled: true }, cortex: { fill: "url(#kd-inflamed)" }, renal_pelvis: { anchor: [572, 364] } },
    findings: [
      {
        id: "streaks",
        name: "Wedge-shaped streaks of pus",
        z: 16,
        svg: [PYRAMIDS[2], PYRAMIDS[5], PYRAMIDS[7]]
          .map(([[ax, ay], [bx, by], half]) => {
            const len = Math.hypot(bx - ax, by - ay);
            const [ux, uy] = [(bx - ax) / len, (by - ay) / len];
            return [-0.62, -0.2, 0.2, 0.62].map((k) => stroke(`M${(ax + ux * 14 - uy * k * 7).toFixed(1)} ${(ay + uy * 14 + ux * k * 7).toFixed(1)} L${(ax + ux * (len + 30) - uy * k * half * 1.12).toFixed(1)} ${(ay + uy * (len + 30) + ux * k * half * 1.12).toFixed(1)}`, "#f5e6a4", 6)).join("");
          })
          .join(""),
        anchor: [400, 206],
        side: "left",
      },
      { id: "abscesses", name: "Small cortical abscesses", z: 17, svg: ([[352, 172, 9], [374, 150, 7], [336, 196, 6], [318, 470, 9], [334, 496, 7], [312, 442, 6], [470, 594, 8], [498, 596, 6], [442, 590, 6]] as [number, number, number][]).map(([x, y, r]) => circle(x, y, r, "#f7eab0", "#b8902f", 1.8)).join(""), anchor: [318, 470], side: "left" },
      { id: "infected_urine", name: "Infection climbing the ureter", z: 18, svg: ([[660, 470], [666, 500], [662, 530], [666, 566], [661, 600], [658, 630], [648, 434]] as P[]).map(([x, y]) => stroke(`M${x - 4} ${y - 2} l8 4`, "#7a9a2e", 4.5)).join(""), anchor: [661, 600], side: "right" },
    ],
    tags: ["acute pyelonephritis", "urinary tract infection", "white cell casts", "renal abscess", "costovertebral angle tenderness", "papillary necrosis"],
    matchPhrases: ["pyelonephritis", "white cell casts", "wbc casts", "renal abscess", "costovertebral angle tenderness"],
  },
];

export const KIDNEY_PLATE: OrganPlate = {
  id: "kidney",
  organ: "Kidney",
  title: "Kidney · coronal section",
  system: "Renal",
  defs:
    `<radialGradient id="kd-cortex" cx=".62" cy=".5" r=".72"><stop offset="0" stop-color="#dc9688"/><stop offset=".8" stop-color="${CORTEX}"/><stop offset="1" stop-color="#b9604f"/></radialGradient>` +
    '<radialGradient id="kd-inflamed" cx=".62" cy=".5" r=".72"><stop offset="0" stop-color="#dc8a7d"/><stop offset="1" stop-color="#b94a40"/></radialGradient>' +
    '<linearGradient id="kd-medulla" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b4494b"/><stop offset="1" stop-color="#963a40"/></linearGradient>' +
    '<radialGradient id="kd-tumor" cx=".42" cy=".36" r=".75"><stop offset="0" stop-color="#f7d778"/><stop offset="1" stop-color="#d99b2b"/></radialGradient>',
  parts,
  states,
  tags: ["kidney", "renal"],
};
