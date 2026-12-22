// Right eye in horizontal section, seen from above: the front of the eye is on the left and the nose is at the bottom.

import type { OrganPlate, PartOverride, PlatePart, PlateState } from "../organPlates";
import { blob, circle, curve, path, stroke, type P } from "./shapes";

const f = (v: number) => v.toFixed(1);
// The front of the eye was plotted on a circle of 222 round (500, 356). Shrinking it towards the cornea leaves room for the nerve.
const K = 0.874;
const zp = ([x, y]: P): P => [242 + (x - 242) * K, 356 + (y - 356) * K];
const z = (d: string) => d.replace(/([-\d.]+) ([-\d.]+)/g, (_m, x: string, y: string) => zp([Number(x), Number(y)]).map(f).join(" "));
const C: P = zp([500, 356]);
const R = 222 * K;
/** A point on a circle round the middle of the eye. 0° is the front (left); positive angles go down the page. */
const at = (deg: number, r: number): P => [C[0] - r * Math.cos((deg * Math.PI) / 180), C[1] + r * Math.sin((deg * Math.PI) / 180)];
const s = (p: P) => `${f(p[0])} ${f(p[1])}`;
/** The coat of the eye between two angles, going round the back (or the front, for a small span). */
function coat(from: number, to: number, outer: number, inner: number): string {
  const big = Math.abs(to - from) > 180 ? 1 : 0;
  // Downwards from the front is anticlockwise on the page
  return `M${s(at(from, outer))} A${outer} ${outer} 0 ${big} 0 ${s(at(to, outer))} L${s(at(to, inner))} A${inner} ${inner} 0 ${big} 1 ${s(at(from, inner))} Z`;
}

const DISC = 160;
const LIMBUS = 33;
const [TOP, LOW] = ([at(-LIMBUS, R - 5), at(LIMBUS, R - 5)] as P[]).map(([x, y]): P => [242 + (x - 242) / K, 356 + (y - 356) / K]);
const CORNEA = z(`M${s([TOP[0] - 3, TOP[1] - 6])} C262 292 242 322 242 356 C242 390 262 420 ${s([LOW[0] - 3, LOW[1] + 6])} L${s([LOW[0] + 9, LOW[1] - 5])} C276 408 258 382 258 356 C258 330 276 304 ${s([TOP[0] + 9, TOP[1] + 5])} Z`);
const LENS = z("M376 278 C398 300 412 328 412 356 C412 384 398 412 376 434 C356 414 345 386 345 356 C345 326 356 298 376 278 Z");
const IRIS_TOP = z("M318 252 C326 268 334 292 338 320 C339 328 332 330 329 323 C322 300 312 276 303 260 Z");
const IRIS_BOWED = z("M318 252 C306 276 312 300 340 316 C347 320 344 328 336 325 C306 316 292 288 300 258 Z");
const flip = (d: string) => d.replace(/([-\d.]+) ([-\d.]+)/g, (_m, x: string, y: string) => `${x} ${f(712 - Number(y))}`);
const CILIARY_TOP = z(blob([[318, 236], [344, 222], [376, 212], [400, 206], [388, 218], [372, 230], [366, 246], [352, 256], [334, 256], [322, 248]]));
const PROCESSES = z("M334 256 L338 266 M344 257 L349 267 M354 254 L361 263 M362 248 L370 256 M367 240 L376 247");
const ZONULES = z("M350 264 L370 284 M358 262 L374 282 M366 256 L379 281 M372 246 L382 283");
const MESH = z("M312 249 L320 253 M309 253 L317 258");
const DRAIN: P[] = [zp([309, 240]), zp([309, 472])];

const NERVE_ANGLE = 180 - DISC;
/** The optic nerve leaves toward the nose, so it is drawn along x and turned into place. */
const nerve = (inner: string) => `<g transform="translate(${f(at(DISC, R - 6)[0])} ${f(at(DISC, R - 6)[1])}) rotate(${NERVE_ANGLE})">${inner}</g>`;
const NERVE_BODY =
  path("M-6 -34 C10 -30 20 -26 40 -25 L104 -25 L104 25 L40 25 C20 26 10 30 -6 34 Z", "#e6d3a6", "#8b6f3a", 3) +
  path("M-22 -17 C-4 -17 6 -17 20 -17 L104 -17 L104 17 L20 17 C6 17 -4 17 -22 17 Z", "#f6d98c", "#c39a45", 1.6) +
  stroke("M22 -11 H104 M22 11 H104 M22 -6 H104 M22 6 H104", "#d6b25f", 1.3) +
  stroke("M-20 -2.8 H104", "#d8433b", 4.4) +
  stroke("M-20 3.6 H104", "#4a6fc4", 5);

const branch = (degs: number[], r: number) => curve(degs.map((d, i) => at(d, r - (i % 2 ? 1.5 : 0))));
const VESSELS = stroke(`${branch([DISC - 5, 140, 118, 96, 78], R - 26)} ${branch([DISC + 5, 176, 196, 220, 246, 268], R - 26)}`, "#d8433b", 3);

/** The retina thins out to a pit where vision is sharpest. */
const PIT = `M${s(at(169, R - 30))} C${s(at(174, R - 30))} ${s(at(176, R - 23.5))} ${s(at(180, R - 23.5))} C${s(at(184, R - 23.5))} ${s(at(186, R - 30))} ${s(at(191, R - 30))}`;

const parts: PlatePart[] = [
  {
    id: "muscles",
    name: "Rectus muscle",
    z: 1,
    d: [z("M372 150 C430 96 560 92 716 176 L712 206 C570 134 452 134 390 164 Z"), z("M372 562 C430 616 540 630 660 596 L650 568 C552 594 452 582 390 548 Z")],
    fill: "#c4645c",
    stroke: "#7c2f2b",
    strokeWidth: 2.4,
    extra: stroke(z("M400 148 C470 108 580 112 706 186 M396 154 C468 122 578 126 708 196 M400 564 C460 604 550 612 650 586"), "#e7a39b", 1.8),
    anchor: zp([612, 128]),
    side: "right",
  },
  { id: "optic_nerve", name: "Optic nerve", z: 4, extra: nerve(NERVE_BODY), anchor: [714, 446], side: "right" },
  { id: "sclera", name: "Sclera", z: 5, d: coat(LIMBUS, 360 - LIMBUS, R, R - 13), fill: "#fbf6ea", stroke: "#8d8672", strokeWidth: 2.4, anchor: at(300, R - 6), side: "right" },
  { id: "choroid", name: "Choroid", z: 6, d: coat(46, 314, R - 13, R - 21), fill: "#a4433d", stroke: "#6c2622", strokeWidth: 1.4, anchor: at(244, R - 17), side: "right" },
  { id: "vitreous", name: "Vitreous body", z: 2, d: `M${s(at(0, 0))} m-${R - 8} 0 a${R - 8} ${R - 8} 0 1 0 ${2 * (R - 8)} 0 a${R - 8} ${R - 8} 0 1 0 -${2 * (R - 8)} 0 Z`, fill: "#eaf4fb", stroke: "none", anchor: zp([520, 300]), side: "right" },
  { id: "retina", name: "Retina", z: 7, d: coat(62, 298, R - 21, R - 30), fill: "#f3c765", stroke: "#a87a22", strokeWidth: 1.6, anchor: at(214, R - 26), side: "right" },
  { id: "retinal_vessels", name: "Retinal vessels", z: 9, extra: VESSELS, anchor: at(112, R - 26), side: "left" },
  {
    id: "optic_disc",
    name: "Optic disc (blind spot)",
    z: 10,
    extra: nerve(path("M-17 -17 C-10 -9 -10 9 -17 17 L6 17 L6 -17 Z", "#fbe4a6", "#c39a45", 1.6) + stroke("M-14 -2.6 H8", "#d8433b", 4) + stroke("M-13 3.4 H8", "#4a6fc4", 4.4)),
    anchor: at(DISC - 3, R - 22),
    side: "right",
  },
  { id: "fovea", name: "Fovea (center of the macula)", z: 11, extra: path(`${PIT} Z`, "#eaf4fb") + stroke(PIT, "#a87a22", 1.8), anchor: at(180, R - 26), side: "right" },
  { id: "aqueous", name: "Anterior chamber (aqueous humor)", z: 3, d: z(`M${s([TOP[0] + 8, TOP[1] + 6])} C276 304 258 330 258 356 C258 382 276 408 ${s([LOW[0] + 8, LOW[1] - 6])} C340 430 348 390 345 356 C348 322 340 282 ${s([TOP[0] + 8, TOP[1] + 6])} Z`), fill: "#cfe6f7", stroke: "none", anchor: zp([292, 340]), side: "left" },
  { id: "cornea", name: "Cornea", z: 8, d: CORNEA, fill: "#dcecf5", stroke: "#5f87a3", strokeWidth: 2.4, anchor: zp([250, 372]), side: "left" },
  { id: "zonules", name: "Zonular fibers", z: 12, extra: stroke(`${ZONULES} ${flip(ZONULES)}`, "#8d99a8", 1.7), anchor: zp([373, 436]), side: "left" },
  { id: "lens", name: "Lens", z: 13, d: LENS, fill: "url(#ey-lens)", stroke: "#6f93ad", strokeWidth: 2.6, extra: stroke(z("M378 300 C390 318 396 336 396 356 M364 322 C360 334 359 344 359 356"), "#ffffff", 3, 'stroke-opacity=".8"'), anchor: zp([382, 366]), side: "left" },
  { id: "ciliary_body", name: "Ciliary body", z: 14, d: [CILIARY_TOP, flip(CILIARY_TOP)], fill: "#9c5a4a", stroke: "#5e2f26", strokeWidth: 2, extra: stroke(`${PROCESSES} ${flip(PROCESSES)}`, "#7f4437", 4.5), anchor: zp([350, 236]), side: "left" },
  { id: "iris", name: "Iris", z: 15, d: [IRIS_TOP, flip(IRIS_TOP)], fill: "#5b8a72", stroke: "#2f5342", strokeWidth: 2, anchor: zp([327, 296]), side: "left" },
  { id: "angle", name: "Trabecular meshwork and canal of Schlemm", z: 16, extra: DRAIN.map((d) => circle(...d, 5, "#7fb0dc", "#2f5f8f", 1.8)).join("") + stroke(`${MESH} ${flip(MESH)}`, "#b08a4a", 2.4), anchor: DRAIN[1], side: "left" },
];

const quiet: PartOverride = { unlabeled: true };
const only = (...keep: string[]): Record<string, PartOverride> => Object.fromEntries(parts.filter((p) => !keep.includes(p.id)).map((p) => [p.id, quiet]));

const CUPPED = path("M-17 -17 L20 -17 L20 17 L-17 17 Z", "#fbe4a6") + path("M-22 -15 C-6 -15 34 -20 34 0 C34 20 -6 15 -22 15 Z", "#eaf4fb") + stroke("M-14 -15 C2 -16 34 -20 34 0 C34 20 2 16 -14 15", "#a87a22", 2) + stroke("M-15 -12 C6 -14 26 -14 32 -2.6 H60", "#d8433b", 3.4) + stroke("M-15 12 C6 14 26 14 32 3.4 H60", "#4a6fc4", 3.8);
const DETACHED = `M${s(at(204, R - 22))} C${s(zp([660, 440]))} ${s(zp([560, 330]))} ${s(zp([566, 250]))} C${s(zp([570, 208]))} ${s(zp([566, 190]))} ${s(at(298, R - 22))}`;

const CONTACT = z("M302 262 C295 276 296 292 304 304");

const states: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal eye: light is bent by the cornea and lens onto the fovea, and aqueous humor drains at the angle between iris and cornea.",
    steps: [
      { text: "The cornea does about two thirds of the bending. The lens fine-tunes it: the ciliary muscle contracts, the zonules slacken and the lens rounds up for near work.", parts: ["cornea", "lens", "zonules", "ciliary_body"] },
      { text: "Ciliary epithelium makes aqueous humor. It passes through the pupil and leaves through the trabecular meshwork into the canal of Schlemm.", parts: ["ciliary_body", "aqueous", "angle"] },
      { text: "Light is focused on the fovea, which is packed with cones and has no vessels in front of it.", parts: ["fovea", "retina"] },
      { text: "Ganglion cell axons gather at the optic disc and leave as the optic nerve. The disc has no photoreceptors, so it is the blind spot.", parts: ["optic_disc", "optic_nerve"] },
    ],
    tags: ["normal eye", "eye anatomy", "cornea", "retina", "fovea", "aqueous humor", "optic disc"],
    matchPhrases: ["eye anatomy", "ocular anatomy", "aqueous humor pathway", "layers of the eye", "canal of schlemm"],
  },
  {
    id: "open_angle_glaucoma",
    name: "Open-angle glaucoma",
    kind: "disease",
    summary: "Open-angle glaucoma: the angle looks open but drains poorly, and slowly rising pressure hollows out the optic disc.",
    steps: [
      { text: "The trabecular meshwork gradually clogs, although the angle between iris and cornea stays open. Age, family history and African ancestry raise the risk.", parts: ["clogged", "angle"] },
      { text: "Aqueous humor builds up and pressure rises slowly, without pain.", parts: ["aqueous"] },
      { text: "Ganglion cell axons die at the disc, so the cup in its center widens (a cup-to-disc ratio above about 0.5).", parts: ["cupping", "optic_nerve"] },
      { text: "Side vision goes first and central vision last. Prostaglandin drops increase outflow; beta blockers and carbonic anhydrase inhibitors make less aqueous.", parts: ["retina"] },
    ],
    parts: { ...only("aqueous", "iris", "lens", "retina", "optic_nerve"), optic_disc: { extra: nerve(CUPPED), unlabeled: true } },
    findings: [
      { id: "clogged", name: "Clogged drain, open angle", z: 20, svg: DRAIN.map((d) => circle(...d, 6, "#b9a06a", "#6b4f1d", 2)).join("") + stroke(`${MESH} ${flip(MESH)}`, "#6b4f1d", 4), anchor: DRAIN[0], side: "left" },
      { id: "cupping", name: "Deep, widened optic cup", z: 20, svg: "", anchor: at(DISC, R - 2), side: "right" },
      { id: "pressure", name: "High pressure", z: 20, svg: [40, 140, 220, 320].map((d) => { const [x, y] = at(d, 112); return `<path d="M-46 0 H-8 M0 0 L-13 -7 L-13 7 Z" transform="translate(${f(x)} ${f(y)}) rotate(${180 - d})" fill="#b42318" stroke="#b42318" stroke-width="3" stroke-linejoin="round"/>`; }).join(""), anchor: at(220, 112), side: "right" },
    ],
    tags: ["open angle glaucoma", "glaucoma", "intraocular pressure", "optic disc cupping", "trabecular meshwork", "peripheral vision loss"],
    matchPhrases: ["open angle glaucoma", "open-angle glaucoma", "optic disc cupping", "cup to disc ratio", "raised intraocular pressure"],
  },
  {
    id: "angle_closure",
    name: "Acute angle-closure glaucoma",
    kind: "disease",
    summary: "Acute angle-closure glaucoma: the iris is pushed forward against the cornea, drainage stops and pressure climbs within hours.",
    steps: [
      { text: "A wide pupil presses the iris against the lens (pupillary block). Dark rooms, decongestants and anticholinergics can set it off.", parts: ["pupil_block", "lens"] },
      { text: "Aqueous humor is trapped behind the iris and bows it forward until it covers the drain.", parts: ["closed_angle", "iris"] },
      { text: "Pressure rockets: a painful, red, rock-hard eye, halos round lights, a cloudy cornea, and a mid-dilated pupil that doesn't react.", parts: ["cloudy_cornea"] },
      { text: "It is an emergency. Lower the pressure with timolol, pilocarpine and acetazolamide, never give a drug that dilates the pupil, and then make a laser hole in the iris.", parts: ["iris", "ciliary_body"] },
    ],
    parts: {
      ...only("lens", "ciliary_body", "aqueous", "optic_nerve"),
      iris: { d: [IRIS_BOWED, flip(IRIS_BOWED)], unlabeled: true },
      cornea: { fill: "#c3d0d8", unlabeled: true },
    },
    findings: [
      { id: "closed_angle", name: "Iris bowed forward, covering the drain", z: 20, svg: stroke(`${CONTACT} ${flip(CONTACT)}`, "#b42318", 4), anchor: zp([300, 266]), side: "left" },
      { id: "pupil_block", name: "Iris stuck to the lens (pupillary block)", z: 21, svg: circle(...zp([346, 322]), 4.6, "#b42318") + circle(...zp([346, 390]), 4.6, "#b42318"), anchor: zp([346, 390]), side: "left" },
      { id: "cloudy_cornea", name: "Swollen, cloudy cornea", z: 21, svg: path(CORNEA, "url(#ey-haze)"), anchor: zp([250, 340]), side: "left" },
      { id: "trapped", name: "Trapped aqueous humor", z: 21, svg: "", anchor: zp([334, 286]), side: "left" },
    ],
    tags: ["angle closure glaucoma", "acute glaucoma", "pupillary block", "mid-dilated pupil", "pilocarpine", "iridotomy"],
    matchPhrases: ["angle closure glaucoma", "angle-closure glaucoma", "closed angle glaucoma", "pupillary block", "laser iridotomy"],
  },
  {
    id: "cataract",
    name: "Cataract",
    kind: "disease",
    summary: "Cataract: the lens turns cloudy and yellow-brown, which scatters light before it can reach the retina.",
    steps: [
      { text: "Lens proteins (crystallins) clump with age and sunlight. Lens fibers are never replaced, so the damage adds up.", parts: ["cloudy_lens"] },
      { text: "Diabetes and galactosemia speed it up: aldose reductase turns sugar into sorbitol or galactitol, which draws in water.", parts: ["cloudy_lens", "lens"] },
      { text: "Other causes are steroids, injury, uveitis, Wilson disease, myotonic dystrophy and, in babies, congenital rubella.", parts: ["cloudy_lens"] },
      { text: "Vision blurs slowly and painlessly, with glare at night and a weak red reflex. Surgery replaces the lens.", parts: ["scatter", "retina"] },
    ],
    parts: { ...only("cornea", "iris", "retina", "fovea", "zonules"), lens: { fill: "url(#ey-cataract)", stroke: "#7c6230", extra: "", unlabeled: true } },
    findings: [
      { id: "cloudy_lens", name: "Cloudy, yellow-brown lens", z: 20, svg: stroke(z("M379 312 C390 328 396 342 396 356 C396 370 390 384 379 400 M369 330 C364 340 362 348 362 356 C362 364 364 372 369 382 M379 356 L392 338 M379 356 L392 374 M379 356 L364 356"), "#6b4f1d", 2.6, 'stroke-opacity=".75"'), anchor: zp([380, 372]), side: "left" },
      {
        id: "scatter",
        name: "Light scattered on its way to the retina",
        z: 19,
        svg: stroke("M250 338 L334 349 M246 356 L334 356 M250 374 L334 363", "#e0a100", 2.6) + stroke(z("M410 344 L560 262 M412 350 L620 322 M412 360 L616 398 M410 368 L556 452"), "#e0a100", 2.4, 'stroke-dasharray="8 6"'),
        anchor: zp([560, 262]),
        side: "right",
      },
    ],
    tags: ["cataract", "lens opacity", "sorbitol", "galactosemia", "loss of red reflex", "crystallin"],
    matchPhrases: ["cataract", "cataracts", "lens opacity", "lens opacification", "loss of the red reflex"],
  },
  {
    id: "retinal_detachment",
    name: "Retinal detachment",
    kind: "disease",
    summary: "Retinal detachment: fluid slips through a tear and lifts the retina off the pigment layer that feeds it.",
    steps: [
      { text: "With age the vitreous shrinks and pulls on the retina. Severe short sight, injury, cataract surgery or diabetic scars make a tear more likely.", parts: ["tear", "vitreous"] },
      { text: "Fluid passes through the tear and peels the neurosensory retina off the retinal pigment epithelium.", parts: ["lifted_retina", "fluid"] },
      { text: "Photoreceptors lose their supply from the choroid. Patients see flashes and floaters, then a curtain coming across.", parts: ["lifted_retina", "choroid"] },
      { text: "It needs repair before the macula comes off, because central vision may not return after that.", parts: ["fovea", "tear"] },
    ],
    parts: {
      ...only("vitreous", "choroid", "fovea", "optic_nerve"),
      retina: { d: coat(62, 204, R - 21, R - 30), unlabeled: true },
      retinal_vessels: { extra: stroke(branch([DISC - 5, 140, 118, 96, 78], R - 26), "#d8433b", 3), unlabeled: true },
    },
    findings: [
      { id: "fluid", name: "Fluid under the retina", z: 8, svg: `<g clip-path="url(#ey-inside)">${path(`${DETACHED} L${s(at(298, R - 14))} L700 120 L720 300 Z`, "#bfd9ec")}</g>`, anchor: zp([636, 268]), side: "right" },
      { id: "lifted_retina", name: "Detached retina", z: 12, svg: stroke(DETACHED, "#a87a22", 11) + stroke(DETACHED, "#f3c765", 7.5), anchor: zp([596, 326]), side: "right" },
      { id: "tear", name: "Retinal tear", z: 13, svg: stroke(z("M567 236 L563 264"), "#d5e7f4", 13) + stroke(z("M562 234 L549 226 M559 266 L545 272"), "#a87a22", 7) + stroke(z("M562 234 L549 226 M559 266 L545 272"), "#f3c765", 3.6), anchor: zp([565, 250]), side: "right" },
    ],
    tags: ["retinal detachment", "flashes and floaters", "curtain vision loss", "retinal tear", "myopia"],
    matchPhrases: ["retinal detachment", "retinal tear", "flashes and floaters", "curtain drawn down"],
  },
  {
    id: "macular_degeneration",
    name: "Age-related macular degeneration",
    kind: "disease",
    summary: "Age-related macular degeneration: debris (drusen) collects under the macula, and in the wet form fragile new vessels leak there.",
    steps: [
      { text: "With age and smoking, the pigment epithelium cannot clear debris, which settles beneath it as yellow drusen.", parts: ["drusen"] },
      { text: "Dry form (most cases): the macula slowly thins. Antioxidant vitamins and zinc slow it down.", parts: ["drusen", "fovea"] },
      { text: "Wet form: VEGF drives new vessels from the choroid through Bruch's membrane. They bleed and leak, so vision drops quickly.", parts: ["new_vessels", "choroid"] },
      { text: "The center of vision goes and straight lines look bent, but side vision is kept. Wet disease is treated with anti-VEGF injections.", parts: ["fovea", "new_vessels"] },
    ],
    parts: only("retina", "choroid", "fovea", "optic_disc", "optic_nerve"),
    findings: [
      { id: "drusen", name: "Drusen under the macula", z: 20, svg: [172, 176, 181, 185, 190].map((d, i) => circle(...at(d, R - 21), i % 2 ? 6 : 7.5, "#f6e58a", "#9a7a1c", 1.8)).join(""), anchor: at(190, R - 21), side: "right" },
      {
        id: "new_vessels",
        name: "Leaking new vessels (wet form)",
        z: 21,
        svg: path(blob([at(172, R - 33), at(177, R - 42), at(183, R - 44), at(188, R - 35), at(183, R - 27), at(176, R - 27)]), "#a3231c", "#5e100d", 1.6) + stroke(`M${s(at(176, R - 14))} L${s(at(175, R - 34))} M${s(at(181, R - 14))} L${s(at(181, R - 38))} M${s(at(186, R - 14))} L${s(at(185, R - 32))}`, "#d8433b", 3),
        anchor: at(178, R - 36),
        side: "right",
      },
    ],
    tags: ["macular degeneration", "amd", "drusen", "choroidal neovascularization", "anti-vegf", "metamorphopsia"],
    matchPhrases: ["macular degeneration", "drusen", "choroidal neovascularization", "metamorphopsia", "central scotoma"],
  },
];

export const EYE_PLATE: OrganPlate = {
  id: "eye",
  organ: "Eye",
  title: "Eye · horizontal section",
  system: "Neurology",
  defs:
    '<radialGradient id="ey-lens" cx=".45" cy=".45" r=".7"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#c9e0ef"/></radialGradient>' +
    '<radialGradient id="ey-cataract" cx=".5" cy=".5" r=".62"><stop offset="0" stop-color="#b98d3e"/><stop offset="1" stop-color="#e2cd97"/></radialGradient>' +
    '<pattern id="ey-haze" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.5" fill="#ffffff" fill-opacity=".85"/><circle cx="6" cy="6" r="1.3" fill="#7f97a6" fill-opacity=".6"/></pattern>' +
    `<clipPath id="ey-inside"><circle cx="${C[0]}" cy="${C[1]}" r="${R - 21}"/></clipPath>`,
  parts,
  states,
  tags: ["eye", "ophthalmology", "ocular"],
};
