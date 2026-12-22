// Uterus, tubes and ovaries from the front, cut open. The ovary on the left of the picture is sliced to show what is inside.

import type { OrganPlate, PartOverride, PlatePart, PlateState } from "../organPlates";
import { blob, circle, curve, cyst, mirror, path, stroke, tubes, type P } from "./shapes";

const closed = (half: readonly P[]) => blob([...half, ...mirror(half).slice(1, -1)]);
const both = (pts: readonly P[]) => `${blob(pts)} ${blob(mirror(pts))}`;
const lines = (l: readonly P[]) => `${curve(l)} ${curve(mirror(l))}`;

const BODY: P[] = [[500, 148], [556, 154], [600, 176], [618, 208], [610, 256], [588, 318], [562, 376], [552, 418], [560, 466], [552, 510], [526, 528], [500, 524]];
const LINING: P[] = [[500, 206], [548, 200], [586, 206], [584, 224], [560, 262], [534, 316], [518, 356], [511, 380], [500, 384]];
const LINING_THICK: P[] = [[500, 194], [552, 188], [596, 198], [594, 228], [572, 272], [546, 322], [524, 362], [513, 384], [500, 388]];
const CAVITY: P[] = [[500, 224], [540, 217], [566, 216], [562, 226], [540, 264], [520, 308], [507, 348], [503, 372], [500, 376]];
const CANAL = "M497 372 C494 392 488 420 488 446 C488 476 492 500 495 524 L505 524 C508 500 512 476 512 446 C512 420 506 392 503 372 Z";
const VAGINA_OUT: P[] = [[500, 470], [566, 458], [590, 486], [586, 548], [578, 600], [576, 652]];
const vagina = (pts: readonly P[]) => `${curve(pts)} L${2 * 500 - pts[pts.length - 1][0]} ${pts[pts.length - 1][1]} ${curve(mirror(pts)).replace("M", "L")} Z`;
const VAGINA_IN: P[] = [[500, 486], [558, 478], [568, 498], [562, 552], [556, 602], [554, 652]];

const TUBE: P[] = [[606, 206], [640, 184], [680, 174], [716, 186], [738, 220], [738, 258], [722, 284]];
const TUBE_WALL = "#a8545a";
const TUBE_IN = "#f3b8b0";
const FINGERS: [P, P][] = [[[728, 280], [748, 304]], [[724, 284], [736, 318]], [[718, 286], [718, 322]], [[712, 284], [700, 314]], [[708, 280], [686, 300]]];
const fallopian = (flip: boolean) => {
  const at = (pts: readonly P[]) => curve(flip ? mirror(pts) : pts);
  return (
    tubes(FINGERS.map((l) => ({ d: at(l), w: 7 })), TUBE_WALL, "#f0a19b", 1.8) +
    tubes([{ d: at(TUBE.slice(0, 3)), w: 13 }, { d: at([[640, 184], [662, 177], [680, 174]]), w: 17 }, { d: at([[674, 175], [684, 175], [716, 186], [738, 220], [738, 258]]), w: 22 }, { d: at([[738, 236], [738, 258], [722, 284]]), w: 30 }], TUBE_WALL, TUBE_IN, 2.8) +
    stroke(at([[612, 204], [642, 185], [680, 175], [714, 187], [736, 221], [736, 258], [722, 282]]), "#d9827f", 2.2)
  );
};

const OVARY: P[] = [[634, 306], [658, 286], [694, 288], [712, 312], [704, 342], [674, 356], [644, 346], [630, 328]];
const OVARY_FILL = "#f2dfc6";
const OVARY_EDGE = "#a5835a";
const LIGAMENT: P[] = [[600, 262], [616, 284], [638, 306]];

/** What a sliced ovary shows across one cycle, on the left of the picture. */
const follicles =
  cyst(318, 312, 15, "#dcecf7", "#7f98b0") + circle(324, 320, 3.4, "#d9826f", "#8f4a3a", 1) +
  circle(348, 303, 8, "#dcecf7", "#7f98b0", 1.8) + circle(349, 304, 2.6, "#d9826f") +
  ([[363, 316], [360, 330], [304, 330], [312, 340]] as P[]).map(([x, y]) => circle(x, y, 4, "#f7c9b8", "#b07560", 1.3)).join("");
const corpusLuteum = path(blob([[330, 326], [344, 320], [354, 330], [350, 344], [336, 348], [326, 340]]), "#efc04a", "#9a6c14", 2) + path(blob([[336, 332], [344, 331], [346, 338], [339, 341]]), "#a43b2f");

const parts: PlatePart[] = [
  { id: "broad_ligament", name: "Broad ligament", z: 1, d: both([[612, 214], [652, 194], [704, 196], [724, 232], [716, 300], [690, 378], [646, 436], [578, 452], [560, 400], [592, 312]]), fill: "#f6dcd3", stroke: "#d8a99c", strokeWidth: 1.8, extra: stroke(lines([[640, 226], [648, 300], [622, 390]]), "#e8bfb3", 1.6) + stroke(lines([[690, 222], [692, 280]]), "#e8bfb3", 1.6), anchor: [664, 386], side: "right" },
  { id: "ureter", name: "Ureter (passes under the artery)", z: 2, extra: tubes([{ d: curve([[704, 352], [678, 410], [644, 458], [612, 494]]), w: 7 }, { d: curve(mirror([[704, 352], [678, 410], [644, 458], [612, 494]])), w: 7 }], "#a9803f", "#f7edc4", 2.4), anchor: [630, 474], side: "right" },
  { id: "uterine_artery", name: "Uterine artery", z: 3, extra: stroke(lines([[704, 444], [650, 440], [596, 430], [574, 416], [584, 392], [578, 374], [596, 354], [592, 334], [608, 314], [606, 294], [620, 272], [618, 248]]), "#8f2621", 8) + stroke(lines([[704, 444], [650, 440], [596, 430], [574, 416], [584, 392], [578, 374], [596, 354], [592, 334], [608, 314], [606, 294], [620, 272], [618, 248]]), "#d8433b", 4.4), anchor: [660, 441], side: "right" },
  { id: "ovarian_ligament", name: "Ovarian ligament", z: 4, extra: stroke(lines(LIGAMENT), "#b98f63", 12) + stroke(lines(LIGAMENT), "#f0d6b2", 7.5), anchor: [616, 284], side: "right" },
  { id: "vagina", name: "Vagina", z: 5, d: vagina(VAGINA_OUT), fill: "#dd8f8b", stroke: "#8f4245", strokeWidth: 2.8, extra: path(vagina(VAGINA_IN), "#f8cfc7", "#b8686a", 1.8) + stroke("M452 566 Q500 580 548 566 M450 590 Q500 604 550 590 M448 614 Q500 628 552 614 M450 636 Q500 648 550 636", "#e39f97", 2.4), anchor: [470, 602], side: "left" },
  { id: "myometrium", name: "Myometrium", z: 8, d: closed(BODY), fill: "url(#ut-muscle)", stroke: "#7c2f38", strokeWidth: 3.2, extra: stroke(`${lines([[604, 212], [586, 264], [562, 320], [540, 372]])} M430 178 Q500 160 570 178`, "#eeb0a8", 2, 'stroke-opacity=".7"'), anchor: [418, 262], side: "left" },
  { id: "fundus", name: "Fundus", z: 9, anchor: [468, 162], side: "left" },
  { id: "endometrium", name: "Endometrium", z: 10, d: closed(LINING), fill: "#d8545a", stroke: "#8f2a33", strokeWidth: 2, anchor: [548, 270], side: "right" },
  { id: "cavity", name: "Uterine cavity", z: 11, d: closed(CAVITY), fill: "#fbe6df", stroke: "#a8434a", strokeWidth: 1.8, anchor: [500, 256], side: "right" },
  { id: "canal", name: "Cervical canal", z: 11, d: CANAL, fill: "#fbe6df", stroke: "#a8434a", strokeWidth: 1.8, unlabeled: true, anchor: [500, 446] },
  { id: "internal_os", name: "Internal os", z: 12, anchor: [499, 374], side: "left" },
  { id: "cervix", name: "Cervix", z: 12, anchor: [464, 446], side: "left" },
  { id: "external_os", name: "External os", z: 12, anchor: [500, 522], side: "left" },
  { id: "fallopian_tube", name: "Fallopian tube (ampulla)", z: 7, extra: fallopian(false) + fallopian(true), anchor: [716, 190], side: "right" },
  { id: "fimbriae", name: "Fimbriae", z: 13, anchor: [282, 312], side: "left" },
  { id: "ovary", name: "Ovary", z: 6, d: both(OVARY), fill: OVARY_FILL, stroke: OVARY_EDGE, strokeWidth: 2.6, extra: stroke("M648 316 Q664 306 684 312 M654 332 Q672 326 692 332", "#d3b78f", 2), anchor: [682, 324], side: "right" },
  { id: "follicles", name: "Ovarian follicles", z: 14, extra: follicles, anchor: [318, 312], side: "left" },
  { id: "corpus_luteum", name: "Corpus luteum", z: 15, extra: corpusLuteum, anchor: [340, 336], side: "left" },
];

const quiet: PartOverride = { unlabeled: true };
const only = (...keep: string[]): Record<string, PartOverride> => Object.fromEntries(parts.filter((p) => !p.unlabeled && !keep.includes(p.id)).map((p) => [p.id, quiet]));

/** A whorled ball of smooth muscle. */
const fibroid = (x: number, y: number, r: number) =>
  circle(x, y, r, "url(#ut-fibroid)", "#9a7a6a", 2.6) +
  [0.72, 0.46, 0.22].map((k, i) => `<ellipse cx="${x + (i % 2 ? 1.5 : -1.5)}" cy="${y}" rx="${(r * k).toFixed(1)}" ry="${(r * k * 0.8).toFixed(1)}" fill="none" stroke="#c9a898" stroke-width="2" stroke-dasharray="${(r * 0.9).toFixed(0)} 6" transform="rotate(${i * 50 + 20} ${x} ${y})"/>`).join("");

const BIG_OVARY: P[] = [[624, 306], [650, 276], [698, 276], [726, 308], [716, 352], [676, 372], [636, 358], [618, 332]];
/** Small follicles in a ring just under the surface, on both sides. */
const pearls = Array.from({ length: 11 }, (_v, i): P => {
  const a = (i / 11) * 2 * Math.PI;
  return [672 + 39 * Math.cos(a), 324 + 34 * Math.sin(a)];
});

const states: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal uterus and ovaries: a thick muscular wall round a slim cavity, with tubes that carry the egg from the ovary.",
    steps: [
      { text: "FSH grows a group of follicles each month. One becomes dominant and makes estrogen, which thickens the endometrium.", parts: ["follicles", "endometrium"] },
      { text: "An LH surge triggers ovulation. The fimbriae sweep the egg into the tube, where fertilization happens in the ampulla.", parts: ["fimbriae", "fallopian_tube"] },
      { text: "The empty follicle becomes the corpus luteum. Its progesterone readies the lining for an embryo.", parts: ["corpus_luteum", "endometrium"] },
      { text: "Without a pregnancy the corpus luteum fades, progesterone falls and the lining is shed. The uterine artery crosses over the ureter (water under the bridge), so surgeons take care there.", parts: ["cavity", "uterine_artery", "ureter"] },
    ],
    tags: ["normal uterus", "uterus anatomy", "ovary", "fallopian tube", "endometrium", "myometrium", "cervix", "menstrual cycle"],
    matchPhrases: ["uterus anatomy", "uterine anatomy", "ovarian anatomy", "female reproductive anatomy", "female reproductive tract", "broad ligament"],
  },
  {
    id: "fibroids",
    name: "Uterine fibroids (leiomyomas)",
    kind: "disease",
    summary: "Uterine fibroids: firm, white, whorled balls of smooth muscle. Where they sit decides what symptoms they cause.",
    steps: [
      { text: "Leiomyomas are benign tumors of smooth muscle and the most common tumor in women. They are more frequent in Black women.", parts: ["intramural"] },
      { text: "Estrogen makes them grow, so they enlarge in pregnancy and shrink after menopause.", parts: ["intramural", "subserosal"] },
      { text: "Those under the lining (submucosal) stretch it and cause heavy periods, iron deficiency anemia and miscarriage.", parts: ["submucosal", "endometrium"] },
      { text: "Those on the outside (subserosal) press on the bladder or bowel. They almost never become leiomyosarcoma, which arises on its own.", parts: ["subserosal"] },
    ],
    parts: { ...only("myometrium", "endometrium", "cervix"), myometrium: { anchor: [566, 330] }, endometrium: { anchor: [546, 278] } },
    findings: [
      { id: "submucosal", name: "Submucosal: bulges into the cavity", z: 20, svg: fibroid(541, 246, 27), anchor: [546, 246], side: "right" },
      { id: "intramural", name: "Intramural: within the wall", z: 20, svg: fibroid(428, 266, 34), anchor: [416, 266], side: "left" },
      { id: "subserosal", name: "Subserosal: bulges outwards", z: 20, svg: fibroid(546, 140, 41), anchor: [560, 130], side: "right" },
    ],
    tags: ["leiomyoma", "uterine fibroids", "fibroids", "menorrhagia", "smooth muscle tumor", "submucosal fibroid"],
    matchPhrases: ["uterine fibroid", "uterine fibroids", "fibroids", "leiomyoma", "leiomyomas", "uterine leiomyoma", "submucosal fibroid"],
    avoid: ["esophag", "gastric", "leiomyosarcoma"],
  },
  {
    id: "endometriosis",
    name: "Endometriosis",
    kind: "disease",
    summary: "Endometriosis: endometrial tissue grows outside the uterus and bleeds with each cycle, causing cysts, scars and pain.",
    steps: [
      { text: "Menstrual blood may flow backwards through the tubes and seed the pelvis. Other theories are metaplasia and spread through vessels.", parts: ["fallopian_tube", "implants"] },
      { text: "The ovary is the most common site. Old blood collects there as a chocolate cyst (endometrioma).", parts: ["chocolate_cyst", "ovary"] },
      { text: "Implants respond to hormones and bleed each month: painful periods, painful intercourse and painful bowel movements.", parts: ["implants"] },
      { text: "Scarring sticks organs together and blocks the tubes, so infertility follows. NSAIDs, combined pills or GnRH drugs calm it, and laparoscopy confirms it.", parts: ["adhesions", "implants"] },
    ],
    parts: { ...only("ovary", "fallopian_tube", "endometrium", "broad_ligament"), corpus_luteum: { extra: "", unlabeled: true }, follicles: { extra: "", unlabeled: true } },
    findings: [
      { id: "chocolate_cyst", name: "Chocolate cyst (endometrioma)", z: 20, svg: path(blob([[296, 306], [322, 278], [362, 284], [380, 316], [368, 354], [330, 370], [300, 348]]), "#6b2a18", "#3b140a", 3) + stroke("M312 306 C318 296 328 290 340 290", "#d29a83", 5, 'stroke-opacity=".8"'), anchor: [336, 326], side: "left" },
      {
        id: "implants",
        name: "Endometrial implants",
        z: 21,
        svg: ([[648, 392, 9], [628, 414, 7], [668, 366, 7], [364, 398, 9], [386, 420, 7], [352, 380, 6], [612, 172, 7], [398, 176, 8], [696, 262, 7], [570, 452, 7], [690, 298, 8]] as [number, number, number][]).map(([x, y, r]) => path(blob([[x - r, y], [x - r * 0.3, y - r * 0.9], [x + r, y - r * 0.3], [x + r * 0.6, y + r * 0.8], [x - r * 0.5, y + r * 0.7]]), "#7a1f2b", "#4a0f17", 1.6)).join(""),
        anchor: [648, 392],
        side: "right",
      },
      { id: "adhesions", name: "Scar tissue (adhesions)", z: 19, svg: stroke("M378 330 C396 322 404 314 412 300 M376 344 C396 342 412 334 422 322 M370 356 C394 360 418 352 432 340", "#f7efe2", 6) + stroke("M378 330 C396 322 404 314 412 300 M376 344 C396 342 412 334 422 322 M370 356 C394 360 418 352 432 340", "#b9a58a", 1.8), anchor: [402, 340], side: "left" },
    ],
    tags: ["endometriosis", "endometrioma", "chocolate cyst", "dysmenorrhea", "dyspareunia", "infertility"],
    matchPhrases: ["endometriosis", "endometrioma", "chocolate cyst", "endometrial implants", "retrograde menstruation"],
  },
  {
    id: "pcos",
    name: "Polycystic ovary syndrome",
    kind: "disease",
    summary: "Polycystic ovary syndrome: large ovaries ringed by small stalled follicles, with high androgens and no regular ovulation.",
    steps: [
      { text: "Insulin resistance and fast GnRH pulses raise LH more than FSH.", parts: ["pearls"] },
      { text: "LH drives theca cells to make androgens: acne and extra facial hair. With little FSH, no follicle matures.", parts: ["pearls", "big_ovary"] },
      { text: "Many small follicles stall under a thick capsule, like a string of pearls. Ovulation fails and periods are few.", parts: ["pearls"] },
      { text: "Estrogen without progesterone keeps building the endometrium, which raises the risk of cancer. Weight loss, combined pills or letrozole (for pregnancy) treat it.", parts: ["thick_lining"] },
    ],
    parts: { ...only("ovarian_ligament", "fallopian_tube"), ovary: { d: both(BIG_OVARY), extra: "", stroke: "#8f6d44", strokeWidth: 4.5, unlabeled: true }, follicles: { extra: "", unlabeled: true }, corpus_luteum: { extra: "", unlabeled: true }, endometrium: { d: closed(LINING_THICK), unlabeled: true } },
    findings: [
      { id: "pearls", name: "Many small follicles round the edge", z: 20, svg: [...pearls, ...mirror(pearls)].map(([x, y], i) => cyst(x, y, i % 3 ? 7.6 : 9, "#dcecf7", "#6f8ba8")).join(""), anchor: [289, 324], side: "left" },
      { id: "big_ovary", name: "Enlarged ovary, thick capsule", z: 21, svg: "", anchor: [722, 324], side: "right" },
      { id: "thick_lining", name: "Endometrium thickened by estrogen", z: 21, svg: "", anchor: [564, 262], side: "right" },
    ],
    tags: ["pcos", "polycystic ovary syndrome", "anovulation", "hyperandrogenism", "hirsutism", "insulin resistance", "string of pearls"],
    matchPhrases: ["polycystic ovary syndrome", "polycystic ovarian syndrome", "pcos", "polycystic ovaries", "stein-leventhal"],
  },
  {
    id: "ectopic",
    name: "Ectopic pregnancy",
    kind: "disease",
    summary: "Ectopic pregnancy: the embryo implants in the fallopian tube, most often the ampulla, and can burst it.",
    steps: [
      { text: "A scarred tube slows the embryo. Causes are pelvic inflammatory disease, an earlier ectopic, tubal surgery, endometriosis and smoking.", parts: ["fallopian_tube"] },
      { text: "It implants in the ampulla in most cases. hCG rises more slowly than it should (less than about 50% in two days).", parts: ["embryo", "fallopian_tube"] },
      { text: "Hormones still thicken the lining, but ultrasound shows an empty uterus with hCG above the discriminatory level.", parts: ["empty_uterus", "endometrium"] },
      { text: "The thin tube can rupture: sudden pain, bleeding into the abdomen and shock. Stable cases can have methotrexate, and ruptured ones need surgery.", parts: ["bleeding", "embryo"] },
    ],
    parts: { ...only("ovary", "fimbriae", "corpus_luteum"), endometrium: { d: closed(LINING_THICK), unlabeled: true } },
    findings: [
      {
        id: "embryo",
        name: "Embryo implanted in the ampulla",
        z: 20,
        svg: path(blob([[700, 156], [738, 168], [760, 204], [750, 240], [718, 246], [694, 220], [686, 184]]), "#d8545a", "#7c1f28", 3) + path(blob([[708, 176], [732, 180], [744, 206], [736, 228], [714, 228], [702, 206]]), "#fbe9e2", "#b8686a", 1.8) + path("M716 192 C728 188 736 198 732 210 C728 220 716 220 713 212 C722 212 724 204 716 200 Z", "#eaa79a", "#a8545a", 1.6),
        anchor: [724, 204],
        side: "right",
      },
      { id: "bleeding", name: "Bleeding through the torn tube", z: 19, svg: path("M744 236 C758 262 752 292 742 316 C738 346 718 372 690 392 C704 420 688 446 662 452 C676 420 672 396 690 366 C712 336 728 300 728 262 Z", "#a3231c", "#6b1410", 1.6) + stroke("M730 236 L746 246 L738 254 L754 262", "#3b0f0c", 3), anchor: [716, 356], side: "right" },
      { id: "empty_uterus", name: "Thick lining, empty cavity", z: 21, svg: "", anchor: [470, 238], side: "left" },
    ],
    tags: ["ectopic pregnancy", "tubal pregnancy", "ampulla", "hcg", "methotrexate", "pelvic inflammatory disease", "ruptured ectopic"],
    matchPhrases: ["ectopic pregnancy", "tubal pregnancy", "ruptured ectopic"],
  },
  {
    id: "endometrial_cancer",
    name: "Endometrial carcinoma",
    kind: "disease",
    summary: "Endometrial carcinoma: a gland-forming tumor fills the cavity and grows into the muscle, causing bleeding after menopause.",
    steps: [
      { text: "Estrogen without progesterone drives it: obesity, few ovulations, early periods and late menopause, tamoxifen, or estrogen alone.", parts: ["endometrium"] },
      { text: "The lining passes from hyperplasia, through atypia and PTEN loss, to cancer. Lynch syndrome is an inherited cause.", parts: ["tumor"] },
      { text: "Bleeding after menopause is the warning sign and always needs a biopsy.", parts: ["tumor", "blood"] },
      { text: "How deep it grows into the muscle sets the stage. Most are found early and cured by hysterectomy. Serous types arise in thin linings and behave worse.", parts: ["invasion", "myometrium"] },
    ],
    parts: { ...only("myometrium", "cervix", "ovary", "endometrium"), endometrium: { anchor: [546, 278] } },
    findings: [
      {
        id: "tumor",
        name: "Tumor filling the cavity",
        z: 20,
        svg: path(blob([[446, 206], [476, 196], [508, 204], [540, 212], [548, 236], [530, 258], [522, 290], [502, 316], [484, 296], [466, 268], [444, 246]]), "url(#ut-tumor)", "#7a5a3a", 2.6) + ([[470, 224, 9], [494, 218, 8], [520, 230, 9], [480, 250, 9], [506, 250, 8], [494, 278, 8]] as [number, number, number][]).map(([x, y, r]) => circle(x, y, r, "#f3ddc2", "#a5835a", 1.6)).join(""),
        anchor: [506, 250],
        side: "right",
      },
      { id: "invasion", name: "Growing into the myometrium", z: 21, svg: path(blob([[450, 210], [430, 202], [418, 222], [424, 250], [440, 262], [456, 250]]), "url(#ut-tumor)", "#7a5a3a", 2.4), anchor: [430, 230], side: "left" },
      { id: "blood", name: "Postmenopausal bleeding", z: 22, svg: stroke("M500 330 C496 380 503 430 499 480 C497 520 502 560 499 636", "#a3231c", 6) + stroke("M506 540 C508 570 512 600 508 630", "#a3231c", 4), anchor: [499, 560], side: "left" },
    ],
    tags: ["endometrial carcinoma", "endometrial cancer", "postmenopausal bleeding", "endometrial hyperplasia", "unopposed estrogen", "lynch syndrome"],
    matchPhrases: ["endometrial carcinoma", "endometrial cancer", "endometrial adenocarcinoma", "postmenopausal bleeding", "unopposed estrogen", "endometrial hyperplasia"],
  },
];

export const UTERUS_PLATE: OrganPlate = {
  id: "uterus",
  organ: "Uterus and ovaries",
  title: "Uterus and ovaries · anterior view",
  system: "Reproductive",
  defs:
    '<linearGradient id="ut-muscle" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d98681"/><stop offset="1" stop-color="#c46a69"/></linearGradient>' +
    '<radialGradient id="ut-fibroid" cx=".4" cy=".36" r=".72"><stop offset="0" stop-color="#fffaf3"/><stop offset="1" stop-color="#e6d0c0"/></radialGradient>' +
    '<radialGradient id="ut-tumor" cx=".42" cy=".4" r=".75"><stop offset="0" stop-color="#f0d3ae"/><stop offset="1" stop-color="#c99a68"/></radialGradient>',
  parts,
  states,
  tags: ["uterus", "ovary", "gynecology"],
};
