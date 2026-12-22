// Brain in coronal section at the level of the thalamus, seen from the front (the patient's right is on the left).

import type { OrganPlate, PartOverride, PlatePart, PlateState } from "../organPlates";
import { blob, curve, mirror, path, stroke, type P } from "./shapes";

/** The points below were plotted slightly small: this fills the skull. */
const fit = (pts: readonly P[]): P[] => pts.map(([x, y]) => [500 + (x - 500) * 1.032, 350 + (y - 350) * 1.045]);
const both = (pts: readonly P[]): string => `${blob(fit(pts))} ${blob(mirror(fit(pts)))}`;
const lines = (list: readonly (readonly P[])[]) => list.map((l) => `${curve(fit(l))} ${curve(mirror(fit(l)))}`).join(" ");

const GRAY = "#d79a93";
const GRAY_EDGE = "#8e4a48";
const WHITE = "#fbf0dd";
const CSF = "#a9cbea";

const SKULL_OUT: P[] = [[500, 92], [600, 104], [690, 158], [742, 250], [752, 356], [736, 460], [690, 548], [624, 604], [560, 634], [500, 642]];
const SKULL_IN: P[] = [[500, 116], [592, 127], [674, 176], [720, 260], [729, 356], [714, 450], [670, 530], [608, 582], [552, 610], [500, 617]];
const whole = (half: P[]) => blob([...half, ...mirror(half).slice(1, -1)]);

/** Outer edge of a hemisphere, with a notch where each sulcus opens. */
const CONVEXITY: P[] = [[508, 146], [548, 136], [596, 146], [634, 166], [668, 194], [692, 232], [706, 276], [710, 322], [704, 348]];
const HEMISPHERE: P[] = [...CONVEXITY, [660, 352], [628, 344], [622, 376], [626, 404], [580, 430], [540, 436], [509, 420], [508, 330], [508, 250], [508, 196]];
const TEMPORAL: P[] = [[628, 384], [668, 372], [704, 366], [714, 396], [710, 440], [694, 486], [660, 526], [616, 546], [578, 544], [556, 522], [552, 490], [570, 462], [600, 446], [616, 420]];

const SULCI: P[][] = [
  [[546, 134], [552, 160], [546, 186]],
  [[600, 146], [594, 172], [604, 200]],
  [[650, 178], [632, 200], [630, 226]],
  [[692, 230], [666, 240], [650, 260]],
  [[710, 292], [680, 296], [660, 312]],
  [[508, 206], [526, 210], [540, 220]],
];
const TEMPORAL_SULCI: P[][] = [
  [[714, 416], [688, 420], [664, 432]],
  [[698, 482], [672, 474], [650, 482]],
  [[640, 540], [634, 516], [622, 502]],
  [[584, 546], [590, 528], [602, 520]],
];
const SYLVIAN: P[] = [[714, 358], [676, 360], [642, 362], [624, 350]];
const INSULA: P[] = [[640, 330], [622, 344], [618, 376], [626, 400], [642, 404]];

/** Gray matter follows the surface down into every sulcus, so it is drawn along both. */
function cortex(sulcus: number, ribbon = 15, dark = "#7d4a52"): string {
  const inside = 'clip-path="url(#br-cerebrum)"';
  const folds = lines([...SULCI, ...TEMPORAL_SULCI, SYLVIAN]);
  return (
    `<g ${inside}>` +
    stroke(`${both(HEMISPHERE)} ${both(TEMPORAL)}`, GRAY, ribbon * 2) +
    stroke(folds, GRAY, ribbon * 2 + sulcus) +
    stroke(lines([INSULA]), GRAY, ribbon) +
    // Deep white matter covers the edge where the lobes and the brainstem join
    path(both([[544, 300], [600, 300], [611, 340], [610, 392], [634, 424], [646, 448], [612, 468], [590, 462], [552, 462], [512, 440], [510, 300]]), WHITE) +
    "</g>" +
    stroke(folds, dark, sulcus)
  );
}

const VENTRICLE: P[] = [[508, 266], [536, 256], [566, 262], [572, 276], [556, 284], [544, 298], [524, 304], [510, 300]];
const VENTRICLE_WIDE: P[] = [[506, 250], [548, 226], [604, 236], [626, 268], [610, 300], [576, 322], [532, 330], [508, 318]];
const HORN: P[] = [[616, 482], [630, 476], [634, 490], [622, 498]];
const HORN_WIDE: P[] = [[598, 470], [634, 456], [654, 480], [640, 512], [608, 514], [600, 492]];
const THIRD = "M500 332 C507 346 507 404 500 424 C493 404 493 346 500 332 Z";
const THIRD_WIDE = "M500 326 C522 344 522 404 500 428 C478 404 478 344 500 326 Z";

const CAUDATE: P[] = [[572, 262], [590, 270], [594, 292], [580, 308], [566, 300], [560, 286], [574, 278]];
const THALAMUS: P[] = [[510, 316], [540, 306], [566, 318], [572, 348], [558, 378], [530, 388], [510, 378]];
const PUTAMEN: P[] = [[596, 318], [612, 330], [614, 366], [606, 396], [594, 404], [590, 376], [588, 344]];
const PALLIDUS: P[] = [[584, 346], [588, 376], [590, 400], [574, 392], [566, 376], [574, 358]];
const HIPPOCAMPUS: P[] = [[566, 494], [586, 480], [608, 482], [616, 498], [604, 512], [586, 508], [580, 518], [566, 512]];

const parts: PlatePart[] = [
  { id: "skull", name: "Skull", z: 1, d: whole(SKULL_OUT), fill: "#efe3c9", stroke: "#a58d62", strokeWidth: 3, extra: stroke(whole([[500, 104], [596, 115], [682, 167], [731, 255], [740, 356], [725, 455], [680, 539], [616, 593], [556, 622], [500, 630]]), "#d9c69d", 7, 'stroke-dasharray="3 5"'), anchor: [702, 172], side: "right" },
  { id: "csf", name: "Subarachnoid space (CSF)", z: 2, d: whole(SKULL_IN), fill: "#d7e7f6", stroke: "none", anchor: [277, 300], side: "left" },
  { id: "dura", name: "Dura mater", z: 3, extra: stroke(whole(SKULL_IN), "#7f8fa8", 5) + stroke("M500 118 V214", "#7f8fa8", 5), anchor: [660, 169], side: "right" },
  { id: "sagittal_sinus", name: "Superior sagittal sinus", z: 4, d: "M486 119 L514 119 L500 142 Z", fill: "#4a6fc4", stroke: "#2e4f99", strokeWidth: 2.5, anchor: [494, 125], side: "left" },
  { id: "brainstem", name: "Brainstem (pons)", z: 5, d: blob([[500, 424], [534, 434], [546, 470], [556, 516], [548, 566], [526, 596], [500, 604], [474, 596], [452, 566], [444, 516], [454, 470], [466, 434]]), fill: "#f3ddc0", stroke: "#a8794f", strokeWidth: 2.6, extra: stroke("M458 520 Q500 506 542 520 M456 540 Q500 528 544 540 M462 560 Q500 550 538 560", "#d9b48c", 3), anchor: [476, 560], side: "left" },
  { id: "white_matter", name: "White matter", z: 6, d: `${both(HEMISPHERE)} ${both(TEMPORAL)}`, fill: WHITE, stroke: GRAY_EDGE, strokeWidth: 5, extra: path(`${both(HEMISPHERE)} ${both(TEMPORAL)}`, WHITE), anchor: [386, 268], side: "left" },
  { id: "cortex", name: "Cerebral cortex (gray matter)", z: 8, extra: cortex(3.2), anchor: [316, 214], side: "left" },
  { id: "corpus_callosum", name: "Corpus callosum", z: 9, d: "M500 226 C530 224 562 230 584 246 C592 254 586 262 576 258 C552 248 526 246 500 248 C474 246 448 248 424 258 C414 262 408 254 416 246 C438 230 470 224 500 226 Z", fill: "#fffaf0", stroke: "#b99768", strokeWidth: 2.2, anchor: [548, 238], side: "right" },
  { id: "ventricles", name: "Lateral ventricle", z: 10, d: both(VENTRICLE), fill: CSF, stroke: "#4f7fb0", strokeWidth: 2.2, anchor: [532, 278], side: "right" },
  { id: "temporal_horn", name: "Temporal horn of lateral ventricle", z: 12, d: both(HORN), fill: CSF, stroke: "#4f7fb0", strokeWidth: 2, unlabeled: true, anchor: [625, 487] },
  { id: "third_ventricle", name: "Third ventricle", z: 13, d: THIRD, fill: CSF, stroke: "#4f7fb0", strokeWidth: 2.2, anchor: [500, 402], side: "left" },
  { id: "caudate", name: "Caudate nucleus", z: 11, d: both(CAUDATE), fill: "#c58ab0", stroke: "#7d4470", strokeWidth: 2, anchor: [584, 288], side: "right" },
  { id: "thalamus", name: "Thalamus", z: 11, d: both(THALAMUS), fill: "#b79ad0", stroke: "#694a86", strokeWidth: 2, anchor: [462, 346], side: "left" },
  { id: "internal_capsule", name: "Internal capsule", z: 11, extra: stroke(`${curve([[596, 296], [580, 330], [566, 372], [552, 410]])} ${curve(mirror([[596, 296], [580, 330], [566, 372], [552, 410]]))}`, "#fffaf0", 12) + stroke(`${curve([[596, 296], [580, 330], [566, 372], [552, 410]])} ${curve(mirror([[596, 296], [580, 330], [566, 372], [552, 410]]))}`, "#d9bb8c", 1.8, 'stroke-dasharray="9 5"'), anchor: [577, 338], side: "right" },
  { id: "putamen", name: "Putamen", z: 12, d: both(PUTAMEN), fill: "#dd9f7a", stroke: "#8f5532", strokeWidth: 2, anchor: [604, 352], side: "right" },
  { id: "globus_pallidus", name: "Globus pallidus", z: 12, d: both(PALLIDUS), fill: "#f0c9a0", stroke: "#8f5532", strokeWidth: 2, anchor: [581, 382], side: "right" },
  { id: "insula", name: "Insula", z: 12, anchor: [630, 378], side: "right" },
  { id: "hippocampus", name: "Hippocampus", z: 13, d: both(HIPPOCAMPUS), fill: "#c97d76", stroke: "#7f3f3c", strokeWidth: 2.2, extra: stroke(`${curve([[574, 502], [588, 494], [604, 498]])} ${curve(mirror([[574, 502], [588, 494], [604, 498]]))}`, "#f3d0c4", 2.6), anchor: [408, 494], side: "left" },
  { id: "temporal_lobe", name: "Temporal lobe", z: 14, anchor: [676, 452], side: "right" },
];

const quiet: PartOverride = { unlabeled: true };
/** Labels a disease state doesn't need, so the ones that matter stand out. */
const only = (...keep: string[]): Record<string, PartOverride> => Object.fromEntries(parts.filter((p) => !p.unlabeled && !keep.includes(p.id)).map((p) => [p.id, quiet]));
const merge = (a: Record<string, PartOverride>, b: Record<string, PartOverride>) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, { ...a[k], ...b[k] }]));
/** Everything inside the skull pushed across the midline. */
const shifted = (dx: number): Record<string, PartOverride> => Object.fromEntries(["white_matter", "cortex", "corpus_callosum", "ventricles", "temporal_horn", "third_ventricle", "caudate", "thalamus", "internal_capsule", "putamen", "globus_pallidus", "insula", "hippocampus", "temporal_lobe"].map((id) => [id, { transform: `matrix(.965 0 0 1 ${17.5 + dx} 0)` }]));

const states: PlateState[] = [
  {
    id: "normal",
    name: "Normal",
    kind: "normal",
    summary: "Normal brain: gray matter lines the folds, white matter lies beneath, and small ventricles sit beside the deep nuclei.",
    steps: [
      { text: "The cortex is gray matter: cell bodies and synapses. Folding it into gyri and sulci fits more surface into the skull.", parts: ["cortex"] },
      { text: "White matter carries myelinated axons. The corpus callosum joins the two sides, and the internal capsule carries motor and sensory fibers.", parts: ["white_matter", "corpus_callosum", "internal_capsule"] },
      { text: "The thalamus relays sensation to the cortex, and the caudate, putamen and globus pallidus start and scale movement.", parts: ["thalamus", "caudate", "putamen", "globus_pallidus"] },
      { text: "Choroid plexus makes CSF in the ventricles. It leaves through the fourth ventricle, bathes the brain and drains into the superior sagittal sinus.", parts: ["ventricles", "third_ventricle", "csf", "sagittal_sinus"] },
    ],
    tags: ["normal brain", "brain anatomy", "coronal brain", "basal ganglia", "internal capsule", "thalamus", "ventricles"],
    matchPhrases: ["brain anatomy", "basal ganglia anatomy", "internal capsule anatomy", "ventricular system", "coronal section of the brain"],
  },
  {
    id: "epidural",
    name: "Epidural hematoma",
    kind: "disease",
    summary: "Epidural hematoma: arterial blood strips the dura off the skull in a lens shape that stops at the sutures and pushes the brain across.",
    steps: [
      { text: "A blow to the temple breaks the thin bone at the pterion and tears the middle meningeal artery.", parts: ["fracture"] },
      { text: "Arterial pressure peels the dura off the bone. It is held down at the sutures, so the blood bulges inwards as a lens.", parts: ["hematoma", "dura"] },
      { text: "Many patients wake up, then worsen within hours as the clot grows: the lucid interval.", parts: ["hematoma"] },
      { text: "The brain shifts across the midline and the uncus herniates, compressing CN III: a dilated pupil on the same side. It needs urgent surgery.", parts: ["shift", "temporal_lobe"] },
    ],
    parts: merge(shifted(14), only("skull", "dura", "ventricles", "temporal_lobe")),
    findings: [
      { id: "hematoma", name: "Lens-shaped arterial blood outside the dura", z: 20, svg: path("M272 312 C276 236 306 186 352 158 C392 196 398 270 376 326 C358 372 320 404 288 410 C274 382 270 348 272 312 Z", "url(#br-blood)", "#5e100d", 2.6) + stroke("M352 158 C392 196 398 270 376 326 C358 372 320 404 288 410", "#7f8fa8", 5.5) + stroke("M300 240 C312 214 326 198 342 186", "#ffffff", 6, 'stroke-opacity=".25"'), anchor: [326, 292], side: "left" },
      { id: "fracture", name: "Fracture across middle meningeal artery", z: 21, svg: stroke("M244 276 L258 288 L252 300 L268 310", "#3b2a1a", 3.4), anchor: [256, 294], side: "left" },
      { id: "shift", name: "Midline shift", z: 22, svg: stroke("M500 150 V430", "#b42318", 2, 'stroke-dasharray="6 5"'), anchor: [514, 360], side: "right" },
    ],
    tags: ["epidural hematoma", "middle meningeal artery", "lucid interval", "pterion", "uncal herniation", "biconvex"],
    matchPhrases: ["epidural hematoma", "extradural hematoma", "middle meningeal artery", "lucid interval", "pterion"],
  },
  {
    id: "subdural",
    name: "Subdural hematoma",
    kind: "disease",
    summary: "Subdural hematoma: torn bridging veins leak under the dura, and the blood spreads in a crescent that crosses sutures.",
    steps: [
      { text: "Bridging veins cross from the cortex to the dural sinuses. Shrunken brains (older age, alcohol use) stretch them, and shaking an infant tears them.", parts: ["bridging_vein", "sagittal_sinus"] },
      { text: "Low-pressure venous blood collects between the dura and arachnoid. Nothing holds it at the sutures, so it spreads as a crescent.", parts: ["hematoma", "dura"] },
      { text: "It grows slowly: headache, confusion and drowsiness build up over days to weeks, often after a fall nobody remembers.", parts: ["hematoma"] },
      { text: "A large clot flattens the sulci and shifts the midline. New blood is bright on CT and old blood is dark.", parts: ["shift", "ventricles"] },
    ],
    parts: merge(shifted(12), only("skull", "dura", "ventricles", "sagittal_sinus")),
    findings: [
      { id: "hematoma", name: "Crescent of venous blood under the dura", z: 20, svg: path("M480 125 C392 118 322 158 288 224 C262 288 266 392 290 452 C306 494 330 524 356 546 C334 498 314 452 308 398 C300 320 306 258 336 212 C366 168 414 140 480 125 Z", "url(#br-blood)", "#5e100d", 2.4), anchor: [288, 316], side: "left" },
      { id: "bridging_vein", name: "Torn bridging vein", z: 21, svg: stroke("M486 126 C468 130 458 134 446 136 M428 140 C420 144 414 150 410 158", "#2e4f99", 6) + stroke("M486 126 C468 130 458 134 446 136 M428 140 C420 144 414 150 410 158", "#5f86d8", 3), anchor: [450, 135], side: "left" },
      { id: "shift", name: "Midline shift", z: 22, svg: stroke("M500 150 V430", "#b42318", 2, 'stroke-dasharray="6 5"'), anchor: [512, 360], side: "right" },
    ],
    tags: ["subdural hematoma", "bridging veins", "crescent", "shaken baby", "midline shift"],
    matchPhrases: ["subdural hematoma", "bridging veins", "bridging vein", "shaken baby syndrome", "crescent shaped hemorrhage"],
  },
  {
    id: "mca_stroke",
    name: "Middle cerebral artery stroke",
    kind: "disease",
    summary: "Middle cerebral artery infarct: the lateral cortex, insula and deep nuclei on one side turn pale and soft, then swell.",
    steps: [
      { text: "A clot blocks the middle cerebral artery. It came from the heart (atrial fibrillation) or a carotid plaque, or formed in place.", parts: ["blocked_mca"] },
      { text: "Neurons run out of ATP within minutes. The core dies, and the penumbra around it can be saved if flow returns quickly.", parts: ["infarct"] },
      { text: "The face and arm areas lie on the lateral surface, so the opposite face and arm are weaker than the leg. Expect aphasia on the dominant side and neglect on the other.", parts: ["infarct", "cortex"] },
      { text: "Swelling peaks at 3 to 5 days. Red neurons appear by 12 to 24 hours, then neutrophils, then macrophages, and finally a fluid-filled cavity.", parts: ["infarct", "ventricles"] },
    ],
    parts: only("cortex", "ventricles", "insula", "internal_capsule", "temporal_lobe"),
    findings: [
      {
        id: "infarct",
        name: "Pale, softened infarct in the MCA territory",
        z: 15,
        svg:
          `<g clip-path="url(#br-cerebrum)">${path(blob([[284, 196], [330, 216], [372, 256], [404, 300], [412, 350], [404, 398], [374, 430], [330, 452], [270, 452], [250, 320]]), "#b9b08d", "none", 0, 'fill-opacity=".78"')}${path(blob([[284, 196], [330, 216], [372, 256], [404, 300], [412, 350], [404, 398], [374, 430], [330, 452], [270, 452], [250, 320]]), "url(#br-soft)")}</g>` +
          stroke(curve([[306, 204], [340, 224], [372, 256], [404, 300], [412, 350], [404, 398], [374, 430], [330, 452], [292, 452]]), "#7c6f42", 2.4, 'stroke-dasharray="7 5"'),
        anchor: [330, 300],
        side: "left",
      },
      { id: "blocked_mca", name: "Clot in the middle cerebral artery", z: 21, svg: stroke(curve([[482, 448], [446, 440], [410, 424], [384, 400], [372, 372]]), "#8f2621", 11) + stroke(curve([[482, 448], [446, 440], [410, 424], [384, 400], [372, 372]]), "#e4695f", 6) + stroke(curve([[438, 437], [424, 431], [412, 425]]), "#4a120f", 8), anchor: [424, 431], side: "left" },
    ],
    tags: ["ischemic stroke", "middle cerebral artery", "mca infarct", "liquefactive necrosis", "penumbra", "aphasia", "hemineglect"],
    matchPhrases: ["middle cerebral artery", "mca stroke", "mca infarct", "ischemic stroke", "cerebral infarct", "liquefactive necrosis of the brain", "ischemic penumbra"],
    avoid: ["posterior cerebral artery", "anterior cerebral artery", "lacunar", "basilar", "vertebral artery", "pica", "aica", "watershed"],
  },
  {
    id: "hydrocephalus",
    name: "Hydrocephalus",
    kind: "disease",
    summary: "Hydrocephalus: CSF builds up, the ventricles balloon and the white matter around them is stretched thin.",
    steps: [
      { text: "CSF is made in the choroid plexus and absorbed by arachnoid granulations. Trouble starts when flow is blocked or absorption fails.", parts: ["ventricles", "sagittal_sinus"] },
      { text: "A blockage inside the system, such as aqueductal stenosis or a tumor, swells the ventricles above it (non-communicating).", parts: ["big_third", "big_ventricles"] },
      { text: "Scarred arachnoid after meningitis or subarachnoid hemorrhage slows absorption and swells every ventricle (communicating).", parts: ["big_ventricles", "csf"] },
      { text: "Pressure stretches fibers beside the ventricles. In normal pressure hydrocephalus this gives gait trouble, incontinence and dementia: wobbly, wet and wacky.", parts: ["thin_white"] },
    ],
    parts: merge(only("cortex", "corpus_callosum", "sagittal_sinus", "csf"), {
      ventricles: { d: both(VENTRICLE_WIDE), unlabeled: true },
      temporal_horn: { d: both(HORN_WIDE) },
      third_ventricle: { d: THIRD_WIDE, unlabeled: true },
      corpus_callosum: { d: "M500 206 C536 196 580 204 612 230 C622 240 614 248 604 242 C574 222 534 216 500 222 C466 216 426 222 396 242 C386 248 378 240 388 230 C420 204 464 196 500 206 Z", anchor: [560, 212] },
      caudate: { d: both([[622, 286], [634, 298], [630, 318], [614, 322], [606, 308]]) },
      thalamus: { d: both([[524, 338], [552, 330], [574, 336], [578, 360], [562, 384], [534, 394], [524, 380]]) },
      hippocampus: { d: both([[562, 500], [576, 488], [594, 492], [598, 508], [586, 518], [568, 516]]), extra: "" },
      cortex: { extra: cortex(1.8) },
    }),
    findings: [
      { id: "big_ventricles", name: "Enlarged lateral ventricles", z: 20, svg: stroke("M536 252 C558 240 586 244 604 262", "#ffffff", 5, 'stroke-opacity=".75"'), anchor: [580, 276], side: "right" },
      { id: "big_third", name: "Enlarged third ventricle", z: 21, svg: "", anchor: [502, 380], side: "right" },
      { id: "thin_white", name: "Stretched, thinned white matter", z: 21, svg: "", anchor: [366, 250], side: "left" },
      { id: "big_horn", name: "Enlarged temporal horn", z: 21, svg: "", anchor: [628, 486], side: "right" },
    ],
    tags: ["hydrocephalus", "normal pressure hydrocephalus", "ventriculomegaly", "aqueductal stenosis", "csf"],
    matchPhrases: ["hydrocephalus", "normal pressure hydrocephalus", "ventriculomegaly", "aqueductal stenosis"],
  },
  {
    id: "alzheimer",
    name: "Alzheimer disease",
    kind: "disease",
    summary: "Alzheimer disease: a shrunken hippocampus and cortex, with narrow gyri, wide sulci and ventricles that enlarge to fill the space.",
    steps: [
      { text: "Amyloid precursor protein (chromosome 21) is cut into Aβ, which collects outside neurons as plaques. APOE4 raises the risk and APOE2 lowers it.", parts: ["cortex"] },
      { text: "Tau becomes over-phosphorylated and forms tangles inside neurons. The number of tangles tracks with how severe the dementia is.", parts: ["small_hippocampus"] },
      { text: "The hippocampus and medial temporal lobe go first, so new memories fail before old ones.", parts: ["small_hippocampus", "temporal_lobe"] },
      { text: "Gyri narrow, sulci widen and the ventricles enlarge to fill the space (ex vacuo). Acetylcholine falls, which is why cholinesterase inhibitors help a little.", parts: ["wide_sulci", "ventricles"] },
    ],
    parts: merge(only("cortex", "white_matter", "ventricles", "temporal_lobe"), {
      white_matter: { transform: "matrix(.93 0 0 .93 35 24)" },
      cortex: { extra: cortex(11, 11, "#d7e7f6"), transform: "matrix(.93 0 0 .93 35 24)" },
      ventricles: { d: both([[508, 260], [544, 242], [588, 250], [602, 274], [584, 292], [552, 312], [524, 318], [510, 310]]), anchor: [560, 276] },
      temporal_horn: { d: both(HORN_WIDE) },
      third_ventricle: { d: "M500 330 C514 346 514 404 500 426 C486 404 486 346 500 330 Z" },
      corpus_callosum: { d: "M500 224 C534 218 576 226 602 246 C608 254 602 259 594 254 C566 238 532 234 500 237 C468 234 434 238 406 254 C398 259 392 254 398 246 C424 226 466 218 500 224 Z" },
      caudate: { d: both([[602, 276], [614, 288], [610, 308], [596, 308], [588, 296]]) },
      hippocampus: { d: both([[570, 502], [582, 492], [594, 496], [596, 508], [584, 516], [572, 512]]), extra: "", unlabeled: true },
    }),
    findings: [
      { id: "small_hippocampus", name: "Shrunken hippocampus", z: 20, svg: "", anchor: [416, 504], side: "left" },
      { id: "wide_sulci", name: "Wide sulci, narrow gyri", z: 21, svg: "", anchor: [335, 264], side: "left" },
      { id: "big_horn", name: "Enlarged temporal horn", z: 21, svg: "", anchor: [630, 486], side: "right" },
    ],
    tags: ["alzheimer disease", "dementia", "neurofibrillary tangles", "amyloid plaques", "hippocampal atrophy", "apoe4", "cortical atrophy"],
    matchPhrases: ["alzheimer disease", "alzheimer's disease", "alzheimer", "neurofibrillary tangles", "amyloid plaques", "hippocampal atrophy"],
  },
];

export const BRAIN_PLATE: OrganPlate = {
  id: "brain",
  organ: "Brain",
  title: "Brain · coronal section",
  system: "Neurology",
  defs:
    `<clipPath id="br-cerebrum"><path d="${both(HEMISPHERE)} ${both(TEMPORAL)}"/></clipPath>` +
    '<linearGradient id="br-blood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a3231c"/><stop offset="1" stop-color="#7a1511"/></linearGradient>' +
    '<pattern id="br-soft" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="2.2" fill="#8f8458" fill-opacity=".5"/><circle cx="11" cy="10" r="1.7" fill="#efe8cd" fill-opacity=".7"/></pattern>',
  parts,
  states,
  tags: ["brain", "cerebrum", "neuro"],
};
