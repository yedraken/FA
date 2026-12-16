// Curated CC0 high-yield First Aid anatomical & histological vector stamps.
// Each stamp draws inside a normalized 100×100 coordinate frame and scales cleanly to any node box
// without forcing an LLM to hand-author fragile raw SVG path strings.

export const ANATOMY_STAMP_NAMES = [
  "lung_pair", "erythrocyte",
  "spinal_cord",
  "brainstem",
  "brachial_plexus",
  "sarcomere",
  "glomerulus",
  "heart_chambers",
  "gi_tract",
  "lymph_node",
  "eye",
  "ear",
  "pancreas",
  "thyroid",
  "adrenal",
  "bone",
  "skin_layers",
  "vessel_wall",
] as const;

export type AnatomyStampName = (typeof ANATOMY_STAMP_NAMES)[number];

export const ANATOMY_STAMP_SET = new Set<string>(ANATOMY_STAMP_NAMES);

export const ANATOMY_STAMP_COLORS: Record<AnatomyStampName, [string, string]> = {
  lung_pair:["#fecdd3","#be123c"], erythrocyte:["#f87171","#991b1b"],
  spinal_cord: ["#f3e8ff", "#7e22ce"],
  brainstem: ["#ede9fe", "#6d28d9"],
  brachial_plexus: ["#fef3c7", "#b45309"],
  sarcomere: ["#fee2e2", "#b91c1c"],
  glomerulus: ["#fef3c7", "#d97706"],
  heart_chambers: ["#fee2e2", "#dc2626"],
  gi_tract: ["#ffedd5", "#c2410c"],
  lymph_node: ["#dcfce7", "#15803d"],
  eye: ["#e0f2fe", "#0369a1"],
  ear: ["#fef3c7", "#b45309"],
  pancreas: ["#fef9c3", "#a16207"],
  thyroid: ["#fce7f3", "#be185d"],
  adrenal: ["#ffedd5", "#ea580c"],
  bone: ["#f1f5f9", "#475569"],
  skin_layers: ["#ffedd5", "#c2410c"],
  vessel_wall: ["#fee2e2", "#dc2626"],
};

export const ANATOMY_STAMP_ALIASES: Record<string, AnatomyStampName> = {
  lungs:"lung_pair",rbc:"erythrocyte",
  spinalcord: "spinal_cord",
  cord: "spinal_cord",
  spinaltract: "spinal_cord",
  brainstem: "brainstem",
  pons: "brainstem",
  medulla: "brainstem",
  midbrain: "brainstem",
  brachialplexus: "brachial_plexus",
  plexus: "brachial_plexus",
  sarcomere: "sarcomere",
  myofibril: "sarcomere",
  musclefiber: "sarcomere",
  glomerulus: "glomerulus",
  bowmanscapsule: "glomerulus",
  filtrationbarrier: "glomerulus",
  heartchambers: "heart_chambers",
  fourchamberheart: "heart_chambers",
  cardiacchambers: "heart_chambers",
  gitract: "gi_tract",
  stomach: "gi_tract",
  gut: "gi_tract",
  intestine: "gi_tract",
  lymphnode: "lymph_node",
  spleen: "lymph_node",
  eye: "eye",
  retina: "eye",
  eyeball: "eye",
  ear: "ear",
  cochlea: "ear",
  tympanic: "ear",
  pancreas: "pancreas",
  islet: "pancreas",
  thyroid: "thyroid",
  thyroidgland: "thyroid",
  adrenal: "adrenal",
  adrenalgland: "adrenal",
  adrenalcortex: "adrenal",
  bone: "bone",
  longbone: "bone",
  femur: "bone",
  skin: "skin_layers",
  skinlayers: "skin_layers",
  epidermis: "skin_layers",
  dermis: "skin_layers",
  vesselwall: "vessel_wall",
  arterywall: "vessel_wall",
  atherosclerosis: "vessel_wall",
};

const f = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : "0");

function stampInner(name: AnatomyStampName, fill: string, stroke: string): string {
  switch (name) {
    case "lung_pair": return `<g fill="${fill}" stroke="${stroke}" stroke-width="3"><path d="M43 23Q28 8 13 54T42 82Z M57 23Q72 8 87 54T58 82Z"/><path d="M50 4V42L28 62M50 42L72 62" fill="none" stroke-width="6"/></g>`
    case "erythrocyte": return `<ellipse cx="50" cy="50" rx="45" ry="34" fill="${fill}" stroke="${stroke}" stroke-width="3"/><ellipse cx="50" cy="50" rx="22" ry="14" fill="#fff" opacity=".5"/>`
    case "spinal_cord":
      // Oval white matter + butterfly H-shaped gray matter + central canal + dorsal/ventral root stubs
      return [
        `<ellipse cx="50" cy="50" rx="44" ry="34" fill="${fill}" stroke="${stroke}" stroke-width="2.4"/>`,
        `<path d="M50,16 L50,36 M50,64 L50,84" stroke="${stroke}" stroke-width="1.3" opacity="0.5"/>`,
        // Gray matter butterfly
        `<path d="M32,26 C38,26 42,40 46,44 L54,44 C58,40 62,26 68,26 C73,26 71,38 65,48 C72,56 76,72 68,74 C60,76 56,62 54,56 L46,56 C44,62 40,76 32,74 C24,72 28,56 35,48 C29,38 27,26 32,26 Z" fill="${stroke}" fill-opacity="0.32" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>`,
        `<circle cx="50" cy="50" r="2.2" fill="#ffffff" stroke="${stroke}" stroke-width="1.2"/>`,
        // Tract region hints (dorsal columns, lateral CST, spinothalamic)
        `<ellipse cx="44" cy="25" rx="4" ry="3" fill="#2563eb" opacity="0.45"/>`,
        `<ellipse cx="56" cy="25" rx="4" ry="3" fill="#2563eb" opacity="0.45"/>`,
        `<ellipse cx="22" cy="48" rx="5" ry="6" fill="#dc2626" opacity="0.38"/>`,
        `<ellipse cx="78" cy="48" rx="5" ry="6" fill="#dc2626" opacity="0.38"/>`,
        `<ellipse cx="25" cy="64" rx="5" ry="4" fill="#16a34a" opacity="0.42"/>`,
        `<ellipse cx="75" cy="64" rx="5" ry="4" fill="#16a34a" opacity="0.42"/>`,
      ].join("");

    case "brainstem":
      // Axial brainstem cross-section (posterior 4th ventricle / aqueduct + medial lemniscus + pyramids)
      return [
        `<path d="M22,30 C28,16 42,14 50,22 C58,14 72,16 78,30 C92,42 90,68 74,78 C64,84 58,86 50,80 C42,86 36,84 26,78 C10,68 8,42 22,30 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round"/>`,
        // 4th ventricle / aqueduct notch
        `<path d="M40,22 Q50,32 60,22" fill="#ffffff" stroke="${stroke}" stroke-width="1.6"/>`,
        // Midline & medial/lateral zones
        `<line x1="50" y1="28" x2="50" y2="79" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.55"/>`,
        `<ellipse cx="38" cy="70" rx="8" ry="5" fill="#dc2626" opacity="0.28" stroke="#dc2626" stroke-width="1.1"/>`,
        `<ellipse cx="62" cy="70" rx="8" ry="5" fill="#dc2626" opacity="0.28" stroke="#dc2626" stroke-width="1.1"/>`,
        `<ellipse cx="43" cy="52" rx="4" ry="8" fill="#2563eb" opacity="0.28" stroke="#2563eb" stroke-width="1.1"/>`,
        `<ellipse cx="57" cy="52" rx="4" ry="8" fill="#2563eb" opacity="0.28" stroke="#2563eb" stroke-width="1.1"/>`,
        `<circle cx="24" cy="54" r="7" fill="#16a34a" opacity="0.24" stroke="#16a34a" stroke-width="1.1"/>`,
        `<circle cx="76" cy="54" r="7" fill="#16a34a" opacity="0.24" stroke="#16a34a" stroke-width="1.1"/>`,
      ].join("");

    case "brachial_plexus":
      // Roots (C5-T1) → Trunks (Upper/Middle/Lower) → Divisions → Cords → Terminal nerves (MARMU)
      return [
        `<rect x="2" y="4" width="96" height="92" rx="8" fill="${fill}" fill-opacity="0.35" stroke="none"/>`,
        // Roots to trunks
        `<path d="M8,16 L24,24 M8,32 L24,24 M8,50 L26,50 M8,68 L24,76 M8,84 L24,76" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>`,
        // Trunks
        `<path d="M24,24 L42,24 M26,50 L42,50 M24,76 L42,76" fill="none" stroke="${stroke}" stroke-width="2.8" stroke-linecap="round"/>`,
        // Anterior & posterior divisions
        `<path d="M42,24 L62,24 M42,50 L62,24 M42,24 L62,50 M42,50 L62,50 M42,76 L62,50 M42,76 L62,76" fill="none" stroke="${stroke}" stroke-width="1.9" stroke-linecap="round"/>`,
        // Cords (Lateral, Posterior, Medial) to terminal M-shape (Musculocutaneous, Axillary, Radial, Median, Ulnar)
        `<path d="M62,24 L76,24 L92,16 M76,24 L84,42 L92,42 M62,50 L78,50 L92,34 M78,50 L92,58 M62,76 L76,76 L84,42 M76,76 L92,84" fill="none" stroke="${stroke}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>`,
        // Vertical dashed zone dividers (R T D C B)
        `<path d="M24,8 L24,92 M42,8 L42,92 M62,8 L62,92 M78,8 L78,92" stroke="${stroke}" stroke-width="0.9" stroke-dasharray="3 3" opacity="0.4"/>`,
      ].join("");

    case "sarcomere":
      // Z-discs on left & right, thin actin filaments inward, thick myosin filaments with M-line center
      return [
        `<rect x="6" y="10" width="88" height="80" rx="5" fill="${fill}" fill-opacity="0.3" stroke="none"/>`,
        // Z-discs
        `<path d="M10,12 L13,22 L10,32 L13,42 L10,52 L13,62 L10,72 L13,82 L10,88" fill="none" stroke="${stroke}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
        `<path d="M90,12 L87,22 L90,32 L87,42 L90,52 L87,62 L90,72 L87,82 L90,88" fill="none" stroke="${stroke}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
        // M-line
        `<line x1="50" y1="14" x2="50" y2="86" stroke="${stroke}" stroke-width="1.6" stroke-dasharray="3 2" opacity="0.7"/>`,
        // Thin actin filaments (blue) from both Z-discs
        `<path d="M12,22 L42,22 M58,22 L88,22 M12,42 L42,42 M58,42 L88,42 M12,62 L42,62 M58,62 L88,62 M12,80 L42,80 M58,80 L88,80" stroke="#2563eb" stroke-width="2" stroke-linecap="round"/>`,
        // Thick myosin filaments (red) in center A-band
        `<path d="M26,32 L74,32 M26,52 L74,52 M26,71 L74,71" stroke="${stroke}" stroke-width="4.4" stroke-linecap="round"/>`,
      ].join("");

    case "glomerulus":
      // Bowman's capsule C-cup + afferent/efferent arterioles + capillary tuft + PCT exit
      return [
        // Bowman's capsule outer & inner wall opening into PCT on right
        `<path d="M74,36 C68,14 26,10 18,38 C12,58 26,86 54,84 C66,83 72,74 74,64 L94,64 M74,36 L94,36" fill="${fill}" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
        // Afferent (wider, top-left) & efferent (narrower, bottom-left) arterioles
        `<path d="M4,34 L30,42" fill="none" stroke="#dc2626" stroke-width="5.2" stroke-linecap="round"/>`,
        `<path d="M30,58 L4,68" fill="none" stroke="#dc2626" stroke-width="3.2" stroke-linecap="round"/>`,
        // Glomerular capillary tuft loops
        `<path d="M30,42 C36,24 58,26 56,42 C54,50 40,46 42,54 C44,62 62,56 58,68 C52,76 34,74 30,58 C26,50 46,34 62,48" fill="none" stroke="#dc2626" stroke-width="2.8" stroke-linecap="round"/>`,
      ].join("");

    case "heart_chambers":
      // Detailed 4-chamber schematic heart with blue right heart, red left heart, valves & great vessels
      return [
        // Great vessel stubs (SVC, PA, Aorta)
        `<rect x="24" y="6" width="11" height="18" rx="3" fill="#dbeafe" stroke="#2563eb" stroke-width="1.8"/>`,
        `<path d="M46,24 L46,10 Q56,4 66,12 L66,24" fill="none" stroke="#dc2626" stroke-width="6" stroke-linecap="round"/>`,
        // Right atrium + ventricle (deoxygenated blue tint)
        `<path d="M50,24 L26,24 C14,24 12,42 18,54 C24,70 38,84 50,92 Z" fill="#dbeafe" stroke="#2563eb" stroke-width="2.1" stroke-linejoin="round"/>`,
        // Left atrium + thicker left ventricle (oxygenated red tint)
        `<path d="M50,24 L74,24 C86,24 88,42 82,54 C76,70 62,84 50,92 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round"/>`,
        // Interatrial / interventricular septum + AV valve plane
        `<line x1="50" y1="24" x2="50" y2="91" stroke="#334155" stroke-width="2.4"/>`,
        `<line x1="16" y1="48" x2="46" y2="48" stroke="#2563eb" stroke-width="1.8" stroke-dasharray="5 3"/>`,
        `<line x1="54" y1="48" x2="84" y2="48" stroke="${stroke}" stroke-width="1.8" stroke-dasharray="5 3"/>`,
      ].join("");

    case "gi_tract":
      // Esophagus → J-shaped stomach → duodenal C-loop → colonic frame
      return [
        // Esophagus + J-shaped stomach
        `<path d="M44,6 L44,24 C32,26 24,38 30,50 C36,58 54,56 58,46 C60,40 54,32 50,26 L50,6" fill="${fill}" stroke="${stroke}" stroke-width="2.1" stroke-linejoin="round"/>`,
        // Small intestine coils
        `<path d="M58,48 C68,52 66,62 54,62 L38,62 C30,62 30,72 40,72 L58,72 C66,72 66,80 56,82" fill="none" stroke="${stroke}" stroke-width="4" stroke-linecap="round"/>`,
        // Colon outer frame (ascending, transverse, descending, rectum)
        `<path d="M22,84 L22,58 Q22,52 30,52 M72,54 Q78,54 78,62 L78,82 Q78,88 54,88 L50,94" fill="none" stroke="${stroke}" stroke-width="5.2" stroke-linecap="round" opacity="0.5"/>`,
      ].join("");

    case "lymph_node":
      // Bean capsule + cortical lymphoid follicles + paracortex + medullary cords + afferent/efferent vessels
      return [
        `<path d="M52,12 C80,10 90,34 86,58 C82,82 64,90 46,88 C28,86 16,74 18,56 C24,52 24,44 18,40 C16,24 30,13 52,12 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.4"/>`,
        // Cortical B-cell follicles (germinal centers)
        `<circle cx="42" cy="24" r="7" fill="#ffffff" stroke="${stroke}" stroke-width="1.5"/><circle cx="42" cy="24" r="3.2" fill="${stroke}" opacity="0.35"/>`,
        `<circle cx="64" cy="26" r="7" fill="#ffffff" stroke="${stroke}" stroke-width="1.5"/><circle cx="64" cy="26" r="3.2" fill="${stroke}" opacity="0.35"/>`,
        `<circle cx="76" cy="48" r="7" fill="#ffffff" stroke="${stroke}" stroke-width="1.5"/><circle cx="76" cy="48" r="3.2" fill="${stroke}" opacity="0.35"/>`,
        `<circle cx="64" cy="72" r="7" fill="#ffffff" stroke="${stroke}" stroke-width="1.5"/><circle cx="64" cy="72" r="3.2" fill="${stroke}" opacity="0.35"/>`,
        // Medulla inner zone + efferent lymphatic exiting hilum
        `<ellipse cx="44" cy="50" rx="14" ry="18" fill="${stroke}" fill-opacity="0.16" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="4 3"/>`,
        `<line x1="20" y1="48" x2="4" y2="48" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>`,
        `<line x1="78" y1="18" x2="92" y2="10" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
        `<line x1="88" y1="54" x2="98" y2="54" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`,
      ].join("");

    case "eye":
      // Sagittal eyeball cross-section: cornea bulge on left, iris, lens, retina arc, optic nerve exiting right
      return [
        // Globe + optic nerve
        `<circle cx="52" cy="50" r="34" fill="${fill}" stroke="${stroke}" stroke-width="2.4"/>`,
        // Cornea anterior bulge
        `<path d="M22,34 C10,42 10,58 22,66" fill="#ffffff" stroke="${stroke}" stroke-width="2.4"/>`,
        // Iris & biconvex lens
        `<line x1="25" y1="30" x2="25" y2="42" stroke="${stroke}" stroke-width="2.8" stroke-linecap="round"/>`,
        `<line x1="25" y1="58" x2="25" y2="70" stroke="${stroke}" stroke-width="2.8" stroke-linecap="round"/>`,
        `<ellipse cx="34" cy="50" rx="5.5" ry="13" fill="#ffffff" stroke="${stroke}" stroke-width="1.8"/>`,
        // Retina inner arc + optic nerve
        `<path d="M56,20 A30,30 0 0 1 56,80" fill="none" stroke="#d97706" stroke-width="2.4"/>`,
        `<rect x="84" y="44" width="14" height="12" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`,
      ].join("");

    case "ear":
      // Auditory canal → tympanic membrane → ossicles → spiral cochlea + semicircular loops
      return [
        // External canal
        `<path d="M4,42 L34,42 M4,58 L34,58" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"/>`,
        // Tympanic membrane
        `<ellipse cx="36" cy="50" rx="3.5" ry="12" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`,
        // Ossicles chain
        `<path d="M38,48 L48,42 L56,50 L62,50" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
        // Semicircular canals
        `<path d="M64,44 C58,24 76,20 74,40 M72,42 C82,24 94,36 80,48" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>`,
        // Spiral cochlea
        `<path d="M64,54 C64,72 86,74 88,58 C90,46 72,44 72,56 C72,62 80,62 80,56" fill="${fill}" stroke="${stroke}" stroke-width="2.3" stroke-linecap="round"/>`,
      ].join("");

    case "pancreas":
      // Elongated lobulated head/body/tail + main pancreatic duct
      return [
        `<path d="M18,74 C8,68 10,46 24,42 C38,38 56,30 78,24 C90,22 94,30 86,38 C72,48 56,54 42,60 C34,64 34,78 22,78 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round"/>`,
        `<path d="M22,62 C36,52 56,42 84,30" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-dasharray="4 2"/>`,
        `<circle cx="38" cy="48" r="3" fill="${stroke}" opacity="0.45"/>`,
        `<circle cx="56" cy="42" r="3" fill="${stroke}" opacity="0.45"/>`,
        `<circle cx="72" cy="34" r="3" fill="${stroke}" opacity="0.45"/>`,
      ].join("");

    case "thyroid":
      // Trachea rings + butterfly right/left thyroid lobes joined by isthmus
      return [
        `<rect x="42" y="8" width="16" height="84" rx="4" fill="#f1f5f9" stroke="#64748b" stroke-width="1.6"/>`,
        `<path d="M43,18 L57,18 M43,28 L57,28 M43,72 L57,72 M43,82 L57,82" stroke="#94a3b8" stroke-width="1.4"/>`,
        `<path d="M40,42 C38,24 22,18 16,32 C10,48 14,76 28,80 C36,82 40,68 42,58 L58,58 C60,68 64,82 72,80 C86,76 90,48 84,32 C78,18 62,24 60,42 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round"/>`,
      ].join("");

    case "adrenal":
      // Triangular adrenal gland cross-section with distinct cortex (G/F/R) + central medulla
      return [
        `<path d="M50,10 L90,82 Q92,88 84,88 L16,88 Q8,88 10,82 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round"/>`,
        `<path d="M50,24 L78,78 L22,78 Z" fill="#fef3c7" stroke="${stroke}" stroke-width="1.4" stroke-dasharray="5 3"/>`,
        `<path d="M50,42 L66,72 L34,72 Z" fill="#fee2e2" stroke="#dc2626" stroke-width="1.6"/>`,
      ].join("");

    case "bone":
      // Long bone: proximal epiphysis, metaphysis, diaphysis shaft, distal epiphysis
      return [
        `<path d="M38,14 C28,8 22,20 30,26 C35,30 38,34 38,42 L38,58 C38,66 35,70 30,74 C22,80 28,92 38,86 C44,82 46,84 50,84 C54,84 56,82 62,86 C72,92 78,80 70,74 C65,70 62,66 62,58 L62,42 C62,34 65,30 70,26 C78,20 72,8 62,14 C56,18 54,16 50,16 C46,16 44,18 38,14 Z" fill="${fill}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round"/>`,
        `<path d="M40,28 L60,28 M40,72 L60,72" stroke="${stroke}" stroke-width="1.3" stroke-dasharray="3 2" opacity="0.6"/>`,
      ].join("");

    case "skin_layers":
      // Three distinct horizontal tissue strata: Epidermis (wavy rete ridges), Dermis, Subcutis adipose lobules
      return [
        `<rect x="6" y="8" width="88" height="84" rx="6" fill="#fef9c3" stroke="${stroke}" stroke-width="2"/>`,
        // Epidermis
        `<path d="M6,8 L94,8 L94,30 Q84,38 74,30 Q64,22 54,30 Q44,38 34,30 Q24,22 14,30 L6,30 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`,
        // Dermis
        `<path d="M6,30 L14,30 Q24,22 34,30 Q44,38 54,30 Q64,22 74,30 Q84,38 94,30 L94,66 L6,66 Z" fill="#fee2e2" fill-opacity="0.7" stroke="${stroke}" stroke-width="1.4"/>`,
        // Subcutaneous fat lobules
        `<circle cx="22" cy="79" r="8" fill="#fde047" stroke="#ca8a04" stroke-width="1.2"/>`,
        `<circle cx="41" cy="79" r="8" fill="#fde047" stroke="#ca8a04" stroke-width="1.2"/>`,
        `<circle cx="60" cy="79" r="8" fill="#fde047" stroke="#ca8a04" stroke-width="1.2"/>`,
        `<circle cx="79" cy="79" r="8" fill="#fde047" stroke="#ca8a04" stroke-width="1.2"/>`,
      ].join("");

    case "vessel_wall":
      // Cross-sectional artery/vessel with tunica adventitia, tunica media, intima & lumen
      return [
        `<circle cx="50" cy="50" r="44" fill="#fef3c7" stroke="#b45309" stroke-width="2"/>`,
        `<circle cx="50" cy="50" r="34" fill="${fill}" stroke="${stroke}" stroke-width="2.2"/>`,
        `<circle cx="50" cy="50" r="22" fill="#ffffff" stroke="${stroke}" stroke-width="1.8" stroke-dasharray="4 2"/>`,
      ].join("");
  }
}

/** Renders a curated anatomical stamp scaled cleanly into rectangle `r`. */
export function renderAnatomyStamp(
  name: AnatomyStampName,
  r: { x: number; y: number; w: number; h: number },
  fill: string,
  stroke: string,
): string {
  const sx = r.w / 100;
  const sy = r.h / 100;
  return `<g transform="translate(${f(r.x)} ${f(r.y)}) scale(${f(sx)} ${f(sy)})">${stampInner(name, fill, stroke)}</g>`;
}
