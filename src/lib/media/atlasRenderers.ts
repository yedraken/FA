// Deterministic zero-overlap 1000x800 SVG renderers for the 22 bespoke textbook pathway & schematic diagrams
// in the Built-In High-Yield Medical Visual Atlas (complementing the 6 parametric GraphSpec atlas entries).

import {escXml} from "./graphEngine";
import {
  arrow,
  compartment,
  curveArrow,
  curveInhibit,
  drugDiamond,
  enzyme,
  inhibit,
  labelPill,
  panelBox,
  substrate,
  svgCanvas,
} from "./svgPrimitives";

/** 1. Urea Cycle spanning Mitochondria & Cytosol with OTC Deficiency highlighted */
export function renderUreaCycleSvg(): string {
  const body = [
    compartment(35, 80, 420, 640, "Mitochondria (Hepatocyte)", "amber"),
    compartment(480, 80, 485, 640, "Cytosol (Hepatocyte)", "blue"),
    // Mitochondrial steps
    substrate(155, 165, 175, 48, ["NH₄⁺ + CO₂ + 2 ATP"], "slate"),
    enzyme(155, 255, 76, 30, ["CPS-I", "(Rate-limiting)"], "green"),
    substrate(355, 255, 140, 44, ["N-Acetylglutamate", "(Obligate activator)"], "teal", 11.5),
    substrate(155, 350, 175, 46, ["Carbamoyl Phosphate"], "blue"),
    enzyme(280, 445, 72, 30, ["OTC", "(X-linked)"], "green"),
    drugDiamond(120, 495, 92, 46, ["OTC Deficiency", "↑ NH₃, ↑ Orotic acid", "No ↑ BUN"], "red", 11),
    substrate(350, 565, 130, 46, ["Ornithine"], "blue"),
    substrate(350, 350, 128, 46, ["Citrulline"], "blue"),
    // Cytosolic steps
    substrate(610, 210, 145, 46, ["Citrulline"], "blue"),
    substrate(855, 210, 135, 44, ["Aspartate + ATP", "(2nd Nitrogen)"], "slate", 11.5),
    enzyme(735, 305, 84, 30, ["Argininosuccinate", "Synthetase"], "green", 11),
    substrate(735, 400, 180, 46, ["Argininosuccinate"], "blue"),
    enzyme(735, 490, 74, 28, ["Argininosuccinate", "Lyase"], "green", 11),
    substrate(900, 490, 108, 40, ["Fumarate", "→ TCA Cycle"], "teal", 11),
    substrate(735, 580, 140, 46, ["Arginine"], "blue"),
    enzyme(575, 580, 58, 28, ["Arginase"], "green"),
    substrate(575, 675, 145, 44, ["UREA → Kidney", "(Excreted)"], "teal"),
    // Arrows
    arrow(155, 189, 155, 223),
    arrow(285, 255, 233, 255, { color: "green", label: "+" }),
    arrow(155, 285, 155, 325),
    arrow(242, 350, 284, 350),
    curveArrow("M350,542 L350,475 L350,375", { color: "slate" }),
    arrow(280, 415, 330, 373, { color: "green" }),
    inhibit(198, 474, 225, 456, "Defect"),
    curveArrow("M414,350 C490,350 490,210 535,210", { color: "blue", label: "Export", lx: 472, ly: 280 }),
    arrow(683, 210, 710, 276),
    arrow(787, 210, 760, 276),
    arrow(735, 335, 735, 375),
    arrow(735, 423, 735, 460),
    arrow(809, 490, 844, 490, { color: "green" }),
    arrow(735, 518, 735, 555),
    arrow(665, 580, 635, 580),
    arrow(575, 608, 575, 651, { color: "blue" }),
    curveArrow("M517,580 C475,580 465,565 417,565", { color: "blue", label: "Import", lx: 468, ly: 605 }),
    curveArrow("M155,373 L155,418 L92,418", { color: "amber", dashed: true, label: "↑ Orotic Acid", lx: 95, ly: 396 }),
  ].join("");
  return svgCanvas("The Urea Cycle (Mitochondria & Cytosol)", "Ammonia detoxification · Highlighting X-linked OTC Deficiency (↑ NH₃ + ↑ Orotic acid)", body);
}

/** 2. Purine & Pyrimidine Synthesis + Antimetabolite Drugs */
export function renderPurinePyrimidineSvg(): string {
  const body = [
    compartment(28, 76, 460, 660, "Pyrimidine Synthesis (De Novo)", "violet"),
    compartment(512, 76, 460, 660, "Purine Synthesis & Salvage", "teal"),
    // Pyrimidine column
    substrate(215, 145, 220, 44, ["Glutamine + CO₂ + 2 ATP", "→ Carbamoyl Phosphate (CPS-II)"], "slate", 11.5),
    enzyme(215, 225, 92, 28, ["Dihydroorotate", "Dehydrogenase"], "green", 11),
    drugDiamond(408, 225, 68, 34, ["Leflunomide"], "red", 11),
    substrate(215, 305, 170, 44, ["Orotic Acid → UMP", "(+ PRPP)"], "blue"),
    enzyme(215, 390, 92, 28, ["Ribonucleotide", "Reductase"], "green", 11),
    drugDiamond(412, 390, 68, 34, ["Hydroxyurea"], "red", 11),
    substrate(215, 470, 145, 42, ["UDP → dUDP → dUMP"], "blue", 12),
    enzyme(215, 555, 92, 28, ["Thymidylate", "Synthase"], "green", 11),
    drugDiamond(410, 545, 66, 32, ["5-FU", "(5-FdUMP)"], "red", 11),
    substrate(215, 645, 130, 42, ["dTMP → DNA"], "teal"),
    enzyme(100, 645, 58, 26, ["DHFR", "(THF)"], "green", 11),
    drugDiamond(100, 555, 68, 36, ["Methotrexate", "TMP / Pyrimeth."], "red", 10.5),
    // Purine column
    substrate(705, 145, 210, 44, ["Ribose-5-P → PRPP", "(PRPP Synthetase)"], "slate", 11.5),
    enzyme(705, 235, 94, 28, ["PRPP", "Amidotransferase"], "green", 11),
    drugDiamond(895, 235, 68, 36, ["6-MP /", "Azathioprine"], "red", 10.5),
    substrate(705, 320, 150, 44, ["IMP (Inosine MP)"], "blue"),
    enzyme(615, 415, 76, 26, ["IMP Dehydrogenase"], "green", 10.5),
    drugDiamond(595, 505, 74, 34, ["Mycophenolate", "Ribavirin"], "red", 10.5),
    substrate(795, 415, 120, 42, ["AMP → dATP"], "blue", 12),
    substrate(615, 615, 125, 42, ["GMP → dGTP"], "teal", 12),
    substrate(820, 520, 155, 44, ["Hypoxanthine →", "Xanthine → Uric Acid"], "amber", 11),
    enzyme(820, 610, 76, 26, ["Xanthine Oxidase"], "green", 10.5),
    drugDiamond(820, 692, 78, 34, ["Allopurinol /", "Febuxostat"], "red", 10.5),
    // Connections
    arrow(215, 167, 215, 195),
    inhibit(338, 225, 309, 225),
    arrow(215, 253, 215, 281),
    arrow(215, 327, 215, 360),
    inhibit(342, 390, 309, 390),
    arrow(215, 418, 215, 447),
    arrow(215, 491, 215, 525),
    inhibit(342, 549, 309, 553),
    arrow(215, 583, 215, 622),
    arrow(158, 635, 185, 580, { color: "green", label: "THF" }),
    inhibit(100, 591, 100, 617),
    // Purine connections
    arrow(705, 167, 705, 205),
    inhibit(825, 235, 801, 235),
    arrow(705, 263, 705, 296),
    arrow(670, 342, 625, 387),
    arrow(740, 342, 785, 392),
    inhibit(603, 471, 611, 443),
    arrow(615, 441, 615, 592, { color: "green" }),
    arrow(750, 342, 815, 496, { color: "amber", dashed: true, label: "Breakdown", lx: 825, ly: 465 }),
    arrow(820, 542, 820, 582),
    inhibit(820, 658, 820, 638),
  ].join("");
  return svgCanvas("Purine & Pyrimidine Synthesis + Drug Targets", "Key antimetabolite, immunosuppressant, and gout drug inhibition sites", body);
}

/** 3. Glycogen & Lysosomal Storage Diseases */
export function renderStorageDiseasesSvg(): string {
  const gsdRows = [
    { y: 155, enz: "Glucose-6-Phosphatase", sub: "G6P (Liver/Kidney)", dis: "Von Gierke (Type I)", note: "Severe fasting hypoglycemia, ↑lactate, ↑uric acid" },
    { y: 245, enz: "Lysosomal α-1,4-Glucosidase", sub: "Lysosomal Glycogen", dis: "Pompe (Type II)", note: "Cardiomegaly, hypotonia, macroglossia" },
    { y: 335, enz: "Debranching (α-1,6)", sub: "Limit Dextrins", dis: "Cori (Type III)", note: "Milder hypoglycemia, normal lactate" },
    { y: 425, enz: "Skeletal Muscle Phosphorylase", sub: "Muscle Glycogen", dis: "McArdle (Type V)", note: "Painful cramps, myoglobinuria, 'second wind'" },
  ];
  const lsdRows = [
    { y: 155, enz: "Hexosaminidase A", sub: "GM2 Ganglioside", dis: "Tay-Sachs", note: "Cherry-red macula, NO hepatosplenomegaly" },
    { y: 245, enz: "Glucocerebrosidase", sub: "Glucocerebroside", dis: "Gaucher (Most common)", note: "Crumpled tissue paper cells, pancytopenia" },
    { y: 335, enz: "Sphingomyelinase", sub: "Sphingomyelin", dis: "Niemann-Pick", note: "Cherry-red macula + hepatosplenomegaly, foam cells" },
    { y: 425, enz: "α-Galactosidase A (XR)", sub: "Ceramide Trihexoside", dis: "Fabry Disease", note: "Acroparesthesias, angiokeratomas, renal failure" },
    { y: 515, enz: "Galactocerebrosidase", sub: "Galactocerebroside", dis: "Krabbe Disease", note: "Optic atrophy, globoid cells, peripheral neuropathy" },
    { y: 605, enz: "Iduronate-2-Sulfatase (XR)", sub: "Heparan / Dermatan SO₄", dis: "Hunter Syndrome", note: "Coarse facies, NO corneal clouding, aggressive" },
  ];

  const renderRows = (rows: typeof gsdRows, xBase: number, colTone: "amber" | "violet") =>
    rows
      .map((r) =>
        [
          enzyme(xBase + 92, r.y, 82, 24, [r.enz], "green", 10),
          arrow(xBase + 174, r.y, xBase + 206, r.y),
          substrate(xBase + 268, r.y, 120, 42, [r.sub], colTone === "amber" ? "blue" : "violet", 10.5),
          arrow(xBase + 328, r.y, xBase + 356, r.y),
          drugDiamond(xBase + 412, r.y, 56, 30, [r.dis.split(" ")[0], r.dis.split(" ").slice(1).join(" ")], "red", 9.5),
          `<text x="${xBase + 235}" y="${r.y + 34}" text-anchor="middle" font-family="sans-serif" font-size="10.5" fill="#475569">${r.note}</text>`,
        ].join(""),
      )
      .join("");

  const body = [
    compartment(20, 74, 472, 665, "Glycogen Storage Diseases (AR)", "amber"),
    compartment(508, 74, 472, 665, "Lysosomal Storage Diseases (AR except Fabry/Hunter XR)", "violet"),
    renderRows(gsdRows, 24, "amber"),
    renderRows(lsdRows, 512, "violet"),
    substrate(256, 565, 410, 120, [
      "HIGH-YIELD EXAM DISCRIMINATORS",
      "• Pompe trashes the Pump (heart, liver, muscle)",
      "• McArdle = Muscle (flat venous lactate with exercise)",
      "• Tay-Sachs vs Niemann-Pick: BOTH cherry-red spot;",
      "  Niemann-Pick has Hepatosplenomegaly!",
    ], "slate", 12),
  ].join("");
  return svgCanvas("Glycogen & Lysosomal Storage Diseases", "Deficient enzyme → Accumulated substrate → Classic clinical presentation", body);
}

/** 4. Electron Transport Chain & Oxidative Phosphorylation */
export function renderEtcOxPhosSvg(): string {
  const body = [
    compartment(35, 80, 930, 190, "Intermembrane Space (High [H⁺] · Acidic)", "amber"),
    compartment(35, 275, 930, 195, "Inner Mitochondrial Membrane", "blue"),
    compartment(35, 475, 930, 260, "Mitochondrial Matrix (Low [H⁺] · ATP Production)", "teal"),
    // Complexes
    enzyme(150, 375, 62, 46, ["Complex I", "NADH DH"], "green", 12),
    enzyme(290, 415, 55, 34, ["Complex II", "Succinate DH"], "green", 11),
    substrate(385, 355, 44, 34, ["CoQ"], "amber", 12),
    enzyme(495, 375, 62, 46, ["Complex III", "Cyt bc₁"], "green", 12),
    substrate(600, 320, 50, 34, ["Cyt c"], "amber", 11.5),
    enzyme(705, 375, 62, 46, ["Complex IV", "Cyt Oxidase"], "green", 12),
    enzyme(875, 375, 64, 52, ["Complex V", "ATP Synthase"], "violet", 12),
    // Substrates & H+ pumping
    substrate(150, 560, 145, 44, ["NADH → NAD⁺"], "blue", 12),
    substrate(290, 560, 140, 44, ["FADH₂ → FAD"], "blue", 12),
    substrate(705, 560, 140, 44, ["½ O₂ + 2H⁺ → H₂O"], "teal", 12),
    substrate(875, 560, 145, 44, ["ADP + Pi → ATP"], "teal", 12),
    // Electron flow & H+ pumping arrows
    arrow(150, 536, 150, 423, { color: "blue", label: "e⁻" }),
    arrow(290, 536, 290, 451, { color: "blue", label: "e⁻" }),
    arrow(212, 365, 361, 355, { color: "amber" }),
    arrow(342, 395, 367, 370, { color: "amber" }),
    arrow(407, 355, 433, 368, { color: "amber" }),
    arrow(555, 355, 577, 333, { color: "amber" }),
    arrow(625, 333, 647, 355, { color: "amber" }),
    arrow(705, 423, 705, 536, { color: "blue" }),
    // H+ pumps up
    arrow(150, 327, 150, 215, { color: "amber", label: "4 H⁺" }),
    arrow(495, 327, 495, 215, { color: "amber", label: "4 H⁺" }),
    arrow(705, 327, 705, 215, { color: "amber", label: "2 H⁺" }),
    // H+ down through ATP synthase
    arrow(875, 215, 875, 321, { color: "green", label: "H⁺ gradient" }),
    arrow(875, 429, 875, 536, { color: "green" }),
    // Inhibitors (red diamonds)
    drugDiamond(150, 668, 72, 34, ["Rotenone", "MPP+"], "red", 11),
    inhibit(150, 634, 150, 586),
    drugDiamond(495, 668, 74, 34, ["Antimycin A"], "red", 11),
    inhibit(495, 634, 495, 424),
    drugDiamond(705, 668, 86, 36, ["Cyanide / CO", "Azide / H₂S"], "red", 11),
    inhibit(705, 632, 705, 586),
    drugDiamond(875, 668, 74, 34, ["Oligomycin"], "red", 11),
    inhibit(875, 634, 875, 586),
    drugDiamond(785, 160, 128, 42, ["Uncouplers: 2,4-DNP,", "Aspirin, Thermogenin", "(↑ Heat, ↓ ATP)"], "red", 10.5),
    curveArrow("M785,202 C785,295 795,435 795,498", { color: "amber", dashed: true, label: "H⁺ leak", lx: 792, ly: 295 }),
  ].join("");
  return svgCanvas("Electron Transport Chain & Oxidative Phosphorylation", "Complexes I–V, proton-motive force, ETC poisons, and mitochondrial uncouplers", body);
}

/** 5. Autonomic Baroreceptor Reflex */
export function renderBaroreceptorReflexSvg(): string {
  const body = [
    compartment(35, 82, 275, 645, "Sensors (Arterial Baroreceptors)", "amber"),
    compartment(345, 82, 270, 645, "Brainstem Control (Medulla)", "violet"),
    compartment(650, 82, 315, 645, "Effector Organs & Hemodynamics", "blue"),
    // Left
    substrate(172, 180, 220, 66, ["ACUTE DROP IN BP", "(e.g., Hemorrhage,", "Standing, Vasodilator)"], "red", 13),
    enzyme(172, 345, 102, 42, ["Carotid Sinus (CN IX)", "Aortic Arch (CN X)", "↓ Stretch / ↓ Firing"], "green", 11.5),
    substrate(172, 520, 220, 62, ["Hypotension Note:", "Carotid sinus is primary", "for ↓ BP; Aortic for ↑ BP"], "slate", 11.5),
    // Middle
    enzyme(480, 345, 108, 46, ["Nucleus Tractus", "Solitarius (NTS)", "(Medulla)"], "violet", 12),
    substrate(480, 200, 210, 56, ["↑ SYMPATHETIC", "OUTFLOW", "(RVLM → Spinal Cord)"], "amber", 12.5),
    substrate(480, 510, 210, 56, ["↓ PARASYMPATHETIC", "OUTFLOW", "(Nucleus Ambiguus / CN X)"], "teal", 12),
    // Right
    substrate(808, 170, 255, 58, ["SA / AV Node (β₁)", "↑ Heart Rate & Conduction"], "blue", 12),
    substrate(808, 275, 255, 58, ["Ventricular Myocardium (β₁)", "↑ Contractility → ↑ SV"], "blue", 12),
    substrate(808, 385, 255, 58, ["Arterioles (α₁)", "Vasoconstriction → ↑ TPR"], "blue", 12),
    substrate(808, 495, 255, 58, ["Veins (α₁)", "Venoconstriction → ↑ Preload"], "blue", 12),
    substrate(808, 635, 260, 68, ["MAP = CO × TPR", "RESTORED TOWARD NORMAL"], "green", 13),
    // Connections
    arrow(172, 213, 172, 301, { color: "amber", label: "↓ Stretch" }),
    arrow(274, 345, 370, 345, { color: "blue", label: "CN IX / X" }),
    arrow(480, 299, 480, 230, { color: "amber", label: "Disinhibit" }),
    inhibit(480, 391, 480, 480, "↓ Vagal tone"),
    arrow(585, 192, 678, 172, { color: "amber" }),
    arrow(585, 205, 678, 270, { color: "amber" }),
    arrow(585, 215, 678, 380, { color: "amber" }),
    arrow(585, 224, 678, 490, { color: "amber" }),
    curveArrow("M585,510 C645,510 625,180 678,180", { color: "green", dashed: true, label: "↓ ACh (M₂)", lx: 632, ly: 430 }),
    arrow(808, 524, 808, 599, { color: "green" }),
    curveInhibit("M808,670 C808,715 172,715 172,625 L172,560", "Negative Feedback", 480, 710),
  ].join("");
  return svgCanvas("Autonomic Baroreceptor Reflex", "Rapid beat-to-beat blood pressure compensation via Carotid Sinus (CN IX) & Aortic Arch (CN X)", body);
}

/** 6. Oxygen-Hemoglobin Dissociation Curve (CADET Right Shift vs Left Shift) */
export function renderO2HbCurveSvg(): string {
  const ox = 110;
  const oy = 640;
  const gw = 540;
  const gh = 510;
  const px = (po2: number) => ox + (po2 / 100) * gw;
  const py = (sat: number) => oy - (sat / 100) * gh;
  const hill = (p50: number, n: number) => {
    const pts: string[] = [];
    for (let p = 0; p <= 100; p += 2) {
      const s = p === 0 ? 0 : (100 * Math.pow(p, n)) / (Math.pow(p, n) + Math.pow(p50, n));
      pts.push(`${p === 0 ? "M" : "L"}${px(p).toFixed(1)},${py(s).toFixed(1)}`);
    }
    return pts.join(" ");
  };

  const grid = [20, 40, 60, 80, 100]
    .map(
      (v) =>
        `<line x1="${px(v)}" y1="${py(0)}" x2="${px(v)}" y2="${py(100)}" stroke="#e2e8f0" stroke-width="1"/>` +
        `<text x="${px(v)}" y="${oy + 22}" text-anchor="middle" font-size="12" fill="#475569">${v}</text>` +
        `<line x1="${ox}" y1="${py(v)}" x2="${px(100)}" y2="${py(v)}" stroke="#e2e8f0" stroke-width="1"/>` +
        `<text x="${ox - 12}" y="${py(v) + 4}" text-anchor="end" font-size="12" fill="#475569">${v}%</text>`,
    )
    .join("");

  const body = [
    `<rect x="${ox}" y="${py(100)}" width="${gw}" height="${gh}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.5"/>`,
    grid,
    `<line x1="${ox}" y1="${oy}" x2="${px(100)}" y2="${oy}" stroke="#0f172a" stroke-width="2"/>`,
    `<line x1="${ox}" y1="${oy}" x2="${ox}" y2="${py(100)}" stroke="#0f172a" stroke-width="2"/>`,
    `<text x="${ox + gw / 2}" y="${oy + 48}" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">Partial Pressure of Oxygen — PaO₂ (mm Hg)</text>`,
    `<text x="42" y="${oy - gh / 2}" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a" transform="rotate(-90 42 ${oy - gh / 2})">Hemoglobin O₂ Saturation (%)</text>`,
    // 50% P50 dashed line
    `<line x1="${ox}" y1="${py(50)}" x2="${px(45)}" y2="${py(50)}" stroke="#64748b" stroke-width="1.4" stroke-dasharray="5 4"/>`,
    `<line x1="${px(27)}" y1="${py(50)}" x2="${px(27)}" y2="${oy}" stroke="#2563eb" stroke-width="1.4" stroke-dasharray="5 4"/>`,
    labelPill(px(27), oy - 16, "P₅₀ ≈ 27", "#1e3a8a", "#dbeafe"),
    // Curves: Myoglobin, Left Shift, Normal, Right Shift
    `<path d="${hill(3.5, 1)}" fill="none" stroke="#7c3aed" stroke-width="2.4" stroke-dasharray="6 4"/>`,
    `<path d="${hill(18, 2.7)}" fill="none" stroke="#0d9488" stroke-width="3"/>`,
    `<path d="${hill(27, 2.7)}" fill="none" stroke="#2563eb" stroke-width="3.6"/>`,
    `<path d="${hill(38, 2.7)}" fill="none" stroke="#dc2626" stroke-width="3"/>`,
    labelPill(px(14), py(86), "Myoglobin (Hyperbolic)", "#4c1d95", "#ede9fe"),
    labelPill(px(30), py(76), "Normal HbA", "#1e3a8a", "#dbeafe"),
    // Shift arrows
    arrow(px(29), py(52), px(40), py(52), { color: "amber", label: "Right Shift" }),
    arrow(px(25), py(58), px(15), py(58), { color: "green", label: "Left Shift" }),
    // Right-side callout panels
    panelBox(
      680,
      115,
      290,
      250,
      "RIGHT SHIFT (↑ O₂ Unloading)",
      "red",
      [
        `<text x="698" y="175" font-size="13" font-weight="700" fill="#991b1b">“CADET, face RIGHT!” (↑ P₅₀)</text>`,
        `<text x="698" y="205" font-size="12.5" fill="#0f172a">• ↑ CO₂ (Bohr effect)</text>`,
        `<text x="698" y="232" font-size="12.5" fill="#0f172a">• ↑ Acid (↓ pH / ↑ H⁺)</text>`,
        `<text x="698" y="259" font-size="12.5" fill="#0f172a">• ↑ 2,3-BPG (High altitude, anemia)</text>`,
        `<text x="698" y="286" font-size="12.5" fill="#0f172a">• Exercise (active muscle)</text>`,
        `<text x="698" y="313" font-size="12.5" fill="#0f172a">• ↑ Temperature (fever)</text>`,
        `<text x="698" y="346" font-size="11.5" font-weight="600" fill="#b91c1c">↓ Affinity → easier O₂ delivery to tissues</text>`,
      ].join(""),
    ),
    panelBox(
      680,
      390,
      290,
      250,
      "LEFT SHIFT (↑ O₂ Affinity)",
      "teal",
      [
        `<text x="698" y="450" font-size="13" font-weight="700" fill="#134e4a">Holds O₂ tightly (↓ P₅₀)</text>`,
        `<text x="698" y="480" font-size="12.5" fill="#0f172a">• ↓ CO₂, ↑ pH (alkalosis), ↓ Temp</text>`,
        `<text x="698" y="507" font-size="12.5" fill="#0f172a">• ↓ 2,3-BPG (stored blood)</text>`,
        `<text x="698" y="534" font-size="12.5" fill="#0f172a">• Fetal Hemoglobin (HbF — α₂γ₂)</text>`,
        `<text x="698" y="561" font-size="12.5" fill="#0f172a">• CO Poisoning (↓ O₂ content too!)</text>`,
        `<text x="698" y="588" font-size="12.5" fill="#0f172a">• Methemoglobinemia (Fe³⁺)</text>`,
        `<text x="698" y="621" font-size="11.5" font-weight="600" fill="#0f766e">↑ Affinity → impaired tissue unloading</text>`,
      ].join(""),
    ),
  ].join("");
  return svgCanvas("Oxygen–Hemoglobin Dissociation Curve", "Sigmoidal cooperative binding (HbA) vs Hyperbolic Myoglobin · Right & Left shifts", body, { showLegend: false });
}

/** 7. Ventilation / Perfusion (V/Q) Mismatch (3-Panel) */
export function renderVqMismatchSvg(): string {
  const drawUnit = (x: number, title: string, tone: "green" | "red" | "amber", vq: string, blockType: "none" | "airway" | "vessel", notes: string[]) => {
    const cx = x + 150;
    const airway = [
      `<rect x="${cx - 18}" y="145" width="36" height="95" fill="#e0f2fe" stroke="#0284c7" stroke-width="2"/>`,
      `<circle cx="${cx}" cy="310" r="82" fill="#f0f9ff" stroke="#0284c7" stroke-width="2.5"/>`,
      blockType === "airway"
        ? `<rect x="${cx - 24}" y="182" width="48" height="30" rx="6" fill="#dc2626" stroke="#7f1d1d" stroke-width="2"/><text x="${cx}" y="201" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff">BLOCK</text>`
        : arrow(cx, 152, cx, 232, { color: "blue", label: "V" }),
    ].join("");
    const capillary = [
      `<path d="M${x + 28},445 Q${cx},415 ${x + 272},445" fill="none" stroke="#991b1b" stroke-width="18" stroke-linecap="round" opacity="0.22"/>`,
      `<path d="M${x + 28},445 Q${cx},415 ${x + 272},445" fill="none" stroke="#dc2626" stroke-width="3" stroke-linecap="round"/>`,
      blockType === "vessel"
        ? `<polygon points="${cx},408 ${cx + 28},430 ${cx},452 ${cx - 28},430" fill="#dc2626" stroke="#7f1d1d" stroke-width="2"/><text x="${cx}" y="434" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">CLOT</text>`
        : arrow(x + 44, 444, x + 252, 444, { color: "amber", label: "Q (Blood)" }),
    ].join("");
    const gas =
      blockType === "none"
        ? `<text x="${cx}" y="305" text-anchor="middle" font-size="12.5" font-weight="700" fill="#0369a1">O₂ ↔ CO₂</text><text x="${cx}" y="326" text-anchor="middle" font-size="11.5" fill="#15803d">Equilibrated</text>`
        : blockType === "airway"
          ? `<text x="${cx}" y="305" text-anchor="middle" font-size="12.5" font-weight="700" fill="#991b1b">No Ventilation</text><text x="${cx}" y="326" text-anchor="middle" font-size="11.5" fill="#991b1b">Deoxygenated blood</text>`
          : `<text x="${cx}" y="305" text-anchor="middle" font-size="12.5" font-weight="700" fill="#92400e">No Perfusion</text><text x="${cx}" y="326" text-anchor="middle" font-size="11.5" fill="#92400e">Wasted ventilation</text>`;
    const lines = notes
      .map(
        (n, i) =>
          `<text x="${x + 18}" y="${520 + i * 30}" font-size="12" font-weight="${i === 0 ? "700" : "500"}" fill="#0f172a">${escXml(n)}</text>`,
      )
      .join("");
    return panelBox(x, 82, 300, 650, title, tone, airway + capillary + gas + labelPill(cx, 480, vq, "#0f172a") + lines);
  };

  const body = [
    drawUnit(26, "1. Normal Gas Exchange", "green", "V/Q ≈ 0.8 (Matched)", "none", [
      "PAO₂ ≈ 100 · PaO₂ ≈ 95 mmHg",
      "• Normal A–a gradient (< 15)",
      "• Apex: V/Q ≈ 3 (high)",
      "• Base: V/Q ≈ 0.6 (low)",
      "• Both V & Q are highest at base",
      "• Exercise makes V/Q uniform",
    ]),
    drawUnit(350, "2. Shunt (Airway Block)", "red", "V/Q = 0 (No Ventilation)", "airway", [
      "Causes: Atelectasis, ARDS, Mucus",
      "• Foreign body, Pulmonary edema",
      "• Right-to-left cardiac shunt",
      "• 100% O₂ does NOT fix PaO₂!",
      "• ↑ A–a gradient",
      "• Hypoxic vasoconstriction helps",
    ]),
    drawUnit(674, "3. Dead Space (PE)", "amber", "V/Q = ∞ (No Perfusion)", "vessel", [
      "Causes: Pulmonary Embolism",
      "• Alveolar gas = Inspired air",
      "• PACO₂ drops, ↑ physiologic VD",
      "• 100% O₂ DOES improve PaO₂",
      "• ↑ A–a gradient",
      "• Bronchoconstriction shifts air",
    ]),
  ].join("");
  return svgCanvas("Ventilation / Perfusion (V/Q) Mismatch", "Comparing Normal Alveolar Exchange vs Physiologic Shunt (V/Q = 0) vs Dead Space (V/Q = ∞)", body, { showLegend: false });
}

/** 8. Starling Capillary Forces & Edema */
export function renderStarlingForcesSvg(): string {
  const body = [
    compartment(35, 82, 930, 175, "Interstitial Space (Pi, πi) & Lymphatic Drainage", "teal"),
    compartment(35, 270, 930, 185, "Capillary Lumen (Arteriolar End → Venular End)", "red"),
    compartment(35, 470, 930, 275, "Clinical Causes of Edema: Jv = Kf [ (Pc − Pi) − σ(πc − πi) ]", "slate"),
    // Capillary flow
    substrate(150, 360, 165, 58, ["Arteriolar End", "Pc = 35 · πc = 25", "Net OUT (+10)"], "red", 12),
    substrate(850, 360, 165, 58, ["Venular End", "Pc = 15 · πc = 25", "Net IN (−10)"], "blue", 12),
    arrow(233, 360, 765, 360, { color: "amber", label: "Capillary Blood Flow (Hydrostatic Pc falls along capillary)" }),
    // Filtration & Reabsorption arrows
    arrow(150, 330, 150, 210, { color: "amber", label: "Pc (Filtration OUT)" }),
    arrow(410, 210, 410, 330, { color: "blue", label: "πc (Oncotic IN — Albumin)" }),
    arrow(850, 210, 850, 330, { color: "blue", label: "Reabsorption IN" }),
    substrate(625, 165, 260, 52, ["Lymphatics Return Excess Fluid", "→ Thoracic Duct → Venous Blood"], "green", 12),
    arrow(265, 165, 493, 165, { color: "green", label: "Excess fluid" }),
    // 4 Causes of Edema
    drugDiamond(155, 595, 102, 52, ["↑ Capillary Pc", "Heart Failure, DVT,", "Cirrhosis (portal)"], "red", 11),
    drugDiamond(385, 595, 102, 52, ["↓ Plasma πc", "Nephrotic Syndrome,", "Cirrhosis, Kwashiorkor"], "amber", 11),
    drugDiamond(615, 595, 102, 52, ["↑ Permeability Kf", "Sepsis, Burns, Toxins,", "Histamine / Bradykinin"], "violet", 11),
    drugDiamond(845, 595, 102, 52, ["Lymphatic Block", "Filariasis (W. bancrofti),", "Post-mastectomy"], "blue", 11),
  ].join("");
  return svgCanvas("Starling Capillary Fluid Exchange & Edema", "Hydrostatic vs Oncotic pressures across the capillary bed and the 4 mechanisms of edema", body);
}

/** 9. Gram-Positive & Gram-Negative Bacterial Algorithms */
export function renderGramAlgorithmSvg(): string {
  const body = [
    compartment(22, 76, 470, 665, "Gram-Positive Cocci (Purple)", "violet"),
    compartment(508, 76, 470, 665, "Gram-Negative Rods (Pink)", "pink"),
    // Gram Positive
    substrate(255, 138, 175, 40, ["Gram+ Cocci"], "violet"),
    enzyme(135, 220, 68, 24, ["Catalase (+)"], "green", 11.5),
    enzyme(375, 220, 68, 24, ["Catalase (−)"], "amber", 11.5),
    arrow(210, 158, 152, 195),
    arrow(300, 158, 358, 195),
    // Staph
    substrate(135, 300, 145, 38, ["Staphylococcus", "(Clusters)"], "violet", 12),
    arrow(135, 244, 135, 279),
    substrate(78, 415, 102, 54, ["Coagulase (+)", "S. aureus", "(Golden)"], "red", 10.5),
    substrate(196, 415, 114, 54, ["Coagulase (−)", "S. epidermidis (N-S)", "S. saprophyticus (N-R)"], "blue", 10),
    arrow(110, 319, 85, 386),
    arrow(160, 319, 188, 386),
    // Strep
    substrate(375, 300, 150, 38, ["Streptococcus", "(Chains/Pairs)"], "violet", 12),
    arrow(375, 244, 375, 279),
    substrate(305, 425, 118, 66, ["α-Hemolytic", "Optochin-S: S. pneumo", "Optochin-R: Viridans"], "green", 10),
    substrate(432, 425, 108, 66, ["β-Hemolytic", "Bac-S: S. pyogenes", "Bac-R: S. agalactiae"], "amber", 10),
    substrate(370, 560, 195, 62, ["γ-Hemolytic (No hemolysis)", "6.5% NaCl (+): Enterococcus", "6.5% NaCl (−): S. gallolyticus"], "blue", 10.5),
    arrow(345, 319, 312, 390),
    arrow(405, 319, 428, 390),
    arrow(375, 319, 370, 527, { dashed: true }),
    // Gram Negative Rods
    substrate(742, 138, 185, 40, ["Gram− Rods (MacConkey)"], "pink"),
    enzyme(625, 225, 76, 24, ["Lactose (+) Pink"], "pink", 11),
    enzyme(860, 225, 76, 24, ["Lactose (−) Clear"], "slate", 11),
    arrow(695, 158, 642, 199),
    arrow(790, 158, 845, 199),
    substrate(625, 345, 190, 90, ["Fast Fermenters (KEE):", "Klebsiella · E. coli", "Enterobacter", "Slow: Citrobacter, Serratia"], "pink", 11),
    arrow(625, 249, 625, 298),
    enzyme(795, 340, 62, 24, ["Oxidase (+)"], "green", 11),
    enzyme(915, 340, 58, 24, ["Oxidase (−)"], "amber", 11),
    arrow(838, 249, 804, 314),
    arrow(882, 249, 908, 314),
    substrate(795, 465, 118, 72, ["Pseudomonas", "aeruginosa", "(Blue-green,", "grape odor)"], "teal", 10.5),
    substrate(915, 465, 110, 72, ["H₂S (+): Salmonella,", "Proteus", "H₂S (−): Shigella,", "Yersinia"], "amber", 10),
    arrow(795, 364, 795, 427),
    arrow(915, 364, 915, 427),
    // Bottom clinical pearls
    substrate(255, 675, 420, 66, ["Bacilli Reminder: Gram+ Rods = Bacillus, Clostridium, Corynebacterium,", "Listeria (tumbling), Actinomyces (anaerobic), Nocardia (weak acid-fast)"], "slate", 10.5),
    substrate(742, 635, 420, 120, [
      "HIGH-YIELD GRAM− SPECIAL GROUPS",
      "• Gram− Diplococci: Neisseria (Maltose + = N. meningitidis; − = N. gonorrhoeae)",
      "• Curved Oxidase (+): Campylobacter (42°C), Vibrio (alkaline), H. pylori (urease+)",
      "• Coccobacilli: Haemophilus (X & V factors), Bordetella, Brucella, Pasteurella",
    ], "slate", 10.5),
  ].join("");
  return svgCanvas("Gram-Positive & Gram-Negative Bacterial Algorithms", "High-yield microbiology identification decision tree (Catalase, Coagulase, Hemolysis, Lactose, Oxidase)", body, { showLegend: false });
}

/** 10. Bacterial Cell & Antibiotic Mechanisms of Action */
export function renderAntibioticCellSvg(): string {
  const body = [
    // Bacterial cell outer wall + plasma membrane
    `<rect x="260" y="175" width="480" height="430" rx="165" fill="#fef3c7" stroke="#b45309" stroke-width="10"/>`,
    `<rect x="282" y="197" width="436" height="386" rx="145" fill="#f0fdfa" stroke="#0d9488" stroke-width="3.5" stroke-dasharray="8 4"/>`,
    `<text x="500" y="232" text-anchor="middle" font-size="13" font-weight="700" fill="#134e4a">BACTERIAL CYTOPLASM</text>`,
    // Internal targets
    substrate(410, 315, 155, 58, ["Folate Synthesis", "PABA → DHF → THF"], "blue", 12),
    substrate(590, 315, 155, 58, ["DNA & RNA", "DNA Gyrase / RNA Pol"], "violet", 12),
    enzyme(415, 455, 76, 36, ["30S Ribosome", "(Initiation / A-site)"], "green", 11.5),
    enzyme(585, 455, 76, 36, ["50S Ribosome", "(Translocation /", "Peptidyl Transferase)"], "green", 11),
    labelPill(500, 175, "Peptidoglycan Cell Wall", "#78350f", "#fef3c7"),
    labelPill(500, 583, "Plasma Membrane", "#134e4a", "#ccfbf1"),
    // Drug diamonds around perimeter with red inhibition T-bars!
    drugDiamond(145, 160, 108, 48, ["Cell Wall Synthesis", "Penicillins, Cephs,", "Carbapenems, Aztreonam,", "Vancomycin, Bacitracin"], "red", 10),
    inhibit(248, 175, 295, 200),
    drugDiamond(135, 315, 104, 46, ["Folate Inhibitors", "Sulfonamides (DHPS)", "Trimethoprim (DHFR)"], "red", 10.5),
    inhibit(239, 315, 330, 315),
    drugDiamond(135, 485, 104, 46, ["30S Inhibitors", "Aminoglycosides (-cidal)", "Tetracyclines (Doxy)"], "red", 10.5),
    inhibit(239, 472, 337, 458),
    drugDiamond(860, 295, 108, 48, ["DNA / RNA Synthesis", "Fluoroquinolones (Gyrase)", "Rifampin (RNA Pol)", "Metronidazole (Free rad.)"], "red", 10),
    inhibit(752, 305, 670, 314),
    drugDiamond(860, 475, 108, 52, ["50S Inhibitors", "Macrolides, Clindamycin,", "Linezolid, Chloramphenicol,", "Streptogramins"], "red", 10),
    inhibit(752, 465, 663, 458),
    drugDiamond(500, 692, 145, 46, ["Cell Membrane Disruptors", "Daptomycin (Gram+)", "Polymyxins / Colistin (Gram−)"], "red", 10.5),
    inhibit(500, 646, 500, 598),
  ].join("");
  return svgCanvas("Antibiotic Mechanisms of Action", "Bacterial cellular targets and major antimicrobial drug classes (Red ⊣ = Site of Inhibition)", body);
}

/** 11. HIV Replication Cycle & Antiretroviral Targets */
export function renderHivReplicationSvg(): string {
  const body = [
    compartment(35, 78, 930, 650, "Host CD4+ T-Cell (Plasma Membrane → Cytoplasm → Nucleus)", "blue"),
    compartment(460, 260, 250, 215, "Host Nucleus", "violet"),
    // Step 1: Binding & Entry
    substrate(155, 165, 185, 56, ["1. Attachment & Fusion", "gp120→CD4 + CCR5/CXCR4", "gp41 fuses membrane"], "amber", 11),
    drugDiamond(155, 290, 96, 42, ["Maraviroc (CCR5)", "Enfuvirtide (gp41)"], "red", 10.5),
    inhibit(155, 248, 155, 196),
    // Step 2: Reverse Transcription
    enzyme(335, 365, 86, 36, ["2. Reverse", "Transcriptase", "(RNA → dsDNA)"], "green", 11),
    drugDiamond(235, 515, 106, 46, ["NRTIs (Tenofovir, FTC)", "NNRTIs (Efavirenz)", "Block RT elongation"], "red", 10.5),
    inhibit(275, 474, 315, 403),
    // Step 3: Integration
    enzyme(585, 365, 86, 36, ["3. Integrase", "(Viral DNA →", "Host Genome)"], "green", 11),
    drugDiamond(585, 555, 98, 42, ["Integrase Inhibitors", "Dolutegravir, Bictegravir", "Raltegravir (-tegravir)"], "red", 10.5),
    inhibit(585, 513, 585, 404),
    // Step 4: Transcription / Translation
    substrate(585, 165, 210, 52, ["4. Transcription & Translation", "Gag-Pol Polyprotein Synthesis"], "blue", 11.5),
    // Step 5: Assembly, Protease Cleavage & Budding
    enzyme(845, 365, 86, 38, ["5. HIV Protease", "(Cleaves Gag-Pol →", "Mature Virion)"], "green", 11),
    drugDiamond(845, 545, 98, 42, ["Protease Inhibitors", "Darunavir, Atazanavir,", "Ritonavir (-navir)"], "red", 10.5),
    inhibit(845, 503, 845, 406),
    substrate(845, 165, 170, 52, ["6. Budding &", "Mature Infectious HIV"], "teal", 12),
    // Flow arrows
    arrow(248, 165, 335, 326, { color: "blue", label: "Viral RNA" }),
    arrow(421, 365, 497, 365, { color: "blue", label: "dsDNA" }),
    arrow(585, 327, 585, 193, { color: "blue", label: "mRNA" }),
    arrow(690, 165, 795, 330, { color: "blue", label: "Polyprotein" }),
    arrow(845, 325, 845, 193, { color: "green", label: "Maturation" }),
    substrate(500, 665, 860, 46, ["Standard First-Line ART Regimen: 2 NRTIs (e.g., Tenofovir + Emtricitabine) + 1 Integrase Inhibitor (e.g., Dolutegravir / Bictegravir)"], "slate", 12),
  ].join("");
  return svgCanvas("HIV Replication Cycle & Antiretroviral Targets", "CD4/CCR5 entry → Reverse Transcription → Integration → Protease Maturation", body);
}

/** 12. Hypersensitivity Reactions (Types I–IV 4-Panel) */
export function renderHypersensitivitySvg(): string {
  const body = [
    panelBox(
      30,
      78,
      460,
      320,
      "Type I — Immediate (Anaphylactic / Atopic)",
      "red",
      [
        substrate(135, 168, 165, 44, ["Allergen Cross-Links", "IgE on Mast Cells"], "amber", 11.5),
        arrow(218, 168, 258, 168),
        enzyme(350, 168, 86, 30, ["Degranulation", "Histamine, LT, PG"], "red", 11),
        `<text x="52" y="242" font-size="12.5" font-weight="700" fill="#991b1b">Timing: Minutes (Early) + Hours (Late)</text>`,
        `<text x="52" y="272" font-size="12" fill="#0f172a">• Preformed histamine → vasodilation, bronchospasm</text>`,
        `<text x="52" y="298" font-size="12" fill="#0f172a">• Examples: Anaphylaxis, Allergic Asthma, Urticaria</text>`,
        `<text x="52" y="324" font-size="12" fill="#0f172a">• Test: Skin prick test, ↑ serum tryptase</text>`,
        `<text x="52" y="352" font-size="12" font-weight="600" fill="#b91c1c">First-line emergency: IM Epinephrine!</text>`,
      ].join(""),
    ),
    panelBox(
      510,
      78,
      460,
      320,
      "Type II — Antibody-Mediated (Cytotoxic / Receptor)",
      "blue",
      [
        substrate(620, 168, 175, 44, ["IgG / IgM Bind Fixed", "Cell-Surface Antigen"], "blue", 11.5),
        arrow(708, 168, 748, 168),
        enzyme(845, 168, 92, 30, ["MAC Lysis, ADCC,", "or Receptor Signal"], "green", 11),
        `<text x="532" y="242" font-size="12.5" font-weight="700" fill="#1e3a8a">3 Mechanisms (All Direct Antibody Binding):</text>`,
        `<text x="532" y="272" font-size="12" fill="#0f172a">• Opsonization/Lysis: AIHA, ITP, Transfusion Rxn</text>`,
        `<text x="532" y="298" font-size="12" fill="#0f172a">• Inflammation: Goodpasture (linear IF), Rheumatic Fever</text>`,
        `<text x="532" y="324" font-size="12" fill="#0f172a">• Receptor Dysfunction: Graves (↑TSHR), Myasthenia (↓AChR)</text>`,
        `<text x="532" y="352" font-size="12" font-weight="600" fill="#1e3a8a">Test: Direct / Indirect Coombs (DAT)</text>`,
      ].join(""),
    ),
    panelBox(
      30,
      420,
      460,
      325,
      "Type III — Immune Complex-Mediated",
      "amber",
      [
        substrate(135, 510, 170, 44, ["Soluble Ag–Ab", "Complexes Deposit"], "amber", 11.5),
        arrow(220, 510, 260, 510),
        enzyme(355, 510, 90, 30, ["Complement (C3a/C5a)", "→ Neutrophil Enzymes"], "green", 10.5),
        `<text x="52" y="585" font-size="12.5" font-weight="700" fill="#78350f">Classic Histology: Granular IF + Fibrinoid Necrosis</text>`,
        `<text x="52" y="615" font-size="12" fill="#0f172a">• Systemic: Serum Sickness (5–10d: fever, rash, arthralgia)</text>`,
        `<text x="52" y="641" font-size="12" fill="#0f172a">• Local: Arthus reaction (booster injection site)</text>`,
        `<text x="52" y="667" font-size="12" fill="#0f172a">• Diseases: SLE, PSGN, Polyarteritis Nodosa, IgA Vasculitis</text>`,
        `<text x="52" y="695" font-size="12" font-weight="600" fill="#b45309">Key Lab Clue: ↓ Serum C3 / C4 (consumed!)</text>`,
      ].join(""),
    ),
    panelBox(
      510,
      420,
      460,
      325,
      "Type IV — T-Cell-Mediated (Delayed, NO Antibodies)",
      "violet",
      [
        substrate(620, 510, 175, 44, ["Sensitized T Cells", "(CD4+ Th1 or CD8+)"], "violet", 11.5),
        arrow(708, 510, 748, 510),
        enzyme(845, 510, 92, 30, ["IFN-γ → Macrophages", "or Perforin / Granzyme"], "green", 10.5),
        `<text x="532" y="585" font-size="12.5" font-weight="700" fill="#4c1d95">Timing: 48–72 Hours · Transferable ONLY by T-Cells</text>`,
        `<text x="532" y="615" font-size="12" fill="#0f172a">• CD4+ Th1: PPD/Mantoux test, Sarcoidosis, Poison Ivy</text>`,
        `<text x="532" y="641" font-size="12" fill="#0f172a">• CD8+ Direct Killing: T1DM, MS, Guillain-Barré, GVHD</text>`,
        `<text x="532" y="667" font-size="12" fill="#0f172a">• Drug Reactions: Stevens-Johnson (SJS/TEN), DRESS</text>`,
        `<text x="532" y="695" font-size="12" font-weight="600" fill="#5b21b6">Mnemonic: “4 T's” — T-cells, Transplant, TB, Touching</text>`,
      ].join(""),
    ),
  ].join("");
  return svgCanvas("Hypersensitivity Reactions (Types I–IV)", "4-Panel High-Yield Comparison: Mediators, Mechanisms, Timing & Classic Diseases", body, { showLegend: false });
}

/** 13. The Complement Cascade */
export function renderComplementCascadeSvg(): string {
  const body = [
    compartment(28, 76, 944, 210, "Three Activation Pathways (Converge on C3 Convertase)", "blue"),
    compartment(28, 300, 944, 440, "Terminal Cascade, Effector Functions & Regulatory Defects", "teal"),
    // 3 Pathways
    substrate(175, 165, 225, 62, ["CLASSICAL PATHWAY", "IgG / IgM + C1qrs → C4b2b"], "blue", 11.5),
    substrate(500, 165, 225, 62, ["LECTIN PATHWAY", "Mannose-Binding Lectin → C4b2b"], "violet", 11.5),
    substrate(825, 165, 225, 62, ["ALTERNATIVE PATHWAY", "Microbe Surface → C3bBb"], "amber", 11.5),
    // C1-INH block
    drugDiamond(175, 250, 92, 26, ["C1-INH (↓ = HAE)"], "red", 10.5),
    inhibit(175, 224, 175, 198),
    // Convergence
    enzyme(500, 365, 115, 32, ["C3 Convertase", "(C4b2b or C3bBb)"], "green", 12),
    arrow(255, 196, 415, 342),
    arrow(500, 196, 500, 331),
    arrow(745, 196, 585, 342),
    // DAF regulator
    drugDiamond(175, 365, 108, 38, ["DAF (CD55) / MIRL (CD59)", "Deficiency → PNH"], "red", 10.5),
    inhibit(283, 365, 383, 365, "Protects RBCs"),
    // C3 cleavage -> C3a & C3b
    substrate(310, 470, 175, 50, ["C3a (Anaphylatoxin)", "Mast cell histamine"], "amber", 11.5),
    substrate(500, 470, 165, 50, ["C3b (OPSONIN)", "Tags bacteria for phagocytes"], "blue", 11.5),
    arrow(440, 393, 345, 443),
    arrow(500, 397, 500, 443),
    // C5 Convertase -> C5a + C5b-C9 MAC
    enzyme(500, 565, 118, 30, ["C5 Convertase", "(C4b2b3b or C3bBb3b)"], "green", 11.5),
    arrow(500, 495, 500, 533),
    substrate(260, 665, 210, 54, ["C5a (Chemotaxis +", "Anaphylatoxin)", "Attracts Neutrophils!"], "amber", 11.5),
    substrate(585, 665, 235, 58, ["C5b–C9 (MAC)", "Membrane Attack Complex", "Lyses Gram− (Neisseria!)"], "teal", 12),
    drugDiamond(860, 565, 92, 42, ["Eculizumab", "(Anti-C5 mAb)", "Treats PNH / aHUS"], "red", 10.5),
    inhibit(768, 565, 620, 565),
    drugDiamond(860, 665, 94, 40, ["C5–C9 Defect →", "Recurrent Neisseria!"], "red", 10.5),
    arrow(435, 591, 315, 636),
    arrow(540, 593, 575, 634),
    arrow(702, 665, 764, 665, { color: "amber", dashed: true }),
  ].join("");
  return svgCanvas("The Complement Cascade", "Classical, Lectin & Alternative pathways converging on C3 → Opsonization, Chemotaxis & MAC Lysis", body);
}

/** 14. T-Cell & B-Cell Two-Signal Activation */
export function renderTcellBcellActivationSvg(): string {
  const body = [
    compartment(28, 78, 455, 650, "T-Cell Activation (APC ↔ Naive T-Cell)", "blue"),
    compartment(517, 78, 455, 650, "B-Cell Activation & Class Switching", "violet"),
    // Left: APC + Naive T
    substrate(255, 165, 360, 62, ["Antigen-Presenting Cell (Dendritic / Macrophage)", "Presents processed peptide on MHC Class II (or I)"], "amber", 11.5),
    substrate(255, 455, 360, 62, ["Naive CD4+ (or CD8+) T-Cell", "Requires BOTH Signal 1 + Signal 2 (else ANERGY!)"], "blue", 11.5),
    // Signal 1 & Signal 2
    enzyme(155, 310, 82, 36, ["SIGNAL 1", "MHC II ↔ TCR", "(+ CD4)"], "green", 11.5),
    enzyme(355, 310, 82, 36, ["SIGNAL 2", "B7 (CD80/86)", "↔ CD28"], "green", 11.5),
    arrow(155, 196, 155, 272),
    arrow(155, 346, 155, 422),
    arrow(355, 196, 355, 272),
    arrow(355, 346, 355, 422),
    // Checkpoints
    drugDiamond(255, 615, 185, 58, ["Immune Checkpoints & Cancer Drugs", "CTLA-4 blocks B7 (Ipilimumab blocks CTLA-4)", "PD-1/PD-L1 (Pembrolizumab / Nivolumab)"], "red", 10.5),
    inhibit(345, 570, 355, 488, "Checkpoints"),
    // Right: Th2 + B-cell
    substrate(745, 165, 360, 62, ["Activated CD4+ Helper T-Cell (Th2 / Tfh)", "Recognizes same antigen presented by B-Cell"], "teal", 11.5),
    substrate(745, 455, 360, 62, ["Mature B-Cell (IgM / IgD)", "Endocytoses Ag via BCR → presents on MHC II"], "violet", 11.5),
    enzyme(645, 310, 82, 36, ["SIGNAL 1", "TCR ↔ MHC II", "(Ag Peptide)"], "green", 11.5),
    enzyme(845, 310, 84, 36, ["SIGNAL 2", "CD40L ↔ CD40", "(+ IL-4/5/IFN-γ)"], "green", 11.5),
    arrow(645, 196, 645, 272),
    arrow(645, 346, 645, 422),
    arrow(845, 196, 845, 272),
    arrow(845, 346, 845, 422),
    substrate(665, 615, 215, 64, ["Isotype Switching &", "Affinity Maturation", "→ IgG, IgA, IgE Plasma Cells"], "teal", 11.5),
    drugDiamond(875, 615, 84, 46, ["CD40L Defect", "Hyper-IgM", "(X-linked)"], "red", 10.5),
    arrow(715, 486, 680, 581, { color: "green" }),
    inhibit(860, 569, 848, 348),
  ].join("");
  return svgCanvas("T-Cell & B-Cell Two-Signal Activation", "Signal 1 (MHC–TCR) + Signal 2 (B7–CD28 / CD40L–CD40), Checkpoints & Hyper-IgM Syndrome", body);
}

/** 15. Stretched-Out Whole Nephron & Diuretics */
export function renderNephronDiureticsSvg(): string {
  const body = [
    compartment(28, 76, 944, 245, "Renal Cortex (Glomerulus · PCT · DCT · Cortical CD)", "amber"),
    compartment(28, 330, 944, 220, "Renal Medulla (Loop of Henle · Hypertonic Interstitium)", "blue"),
    compartment(28, 560, 944, 180, "Diuretic Classes, Ion Transporters & Electrolyte Side Effects", "slate"),
    // Stretched nephron tubular segments
    `<circle cx="92" cy="188" r="36" fill="#fee2e2" stroke="#dc2626" stroke-width="2.5"/>`,
    `<text x="92" y="185" text-anchor="middle" font-size="11" font-weight="700" fill="#991b1b">Glomer-</text><text x="92" y="200" text-anchor="middle" font-size="11" font-weight="700" fill="#991b1b">ulus</text>`,
    substrate(248, 188, 175, 66, ["1. PCT (65% Na⁺)", "Na⁺/H⁺ · SGLT2 · CA", "Reabsorbs Glucose, AA, HCO₃⁻"], "blue", 11),
    substrate(385, 425, 165, 66, ["2. Thin Descending", "Permeable to H₂O ONLY", "(Concentrates urine)"], "teal", 11),
    substrate(585, 425, 175, 66, ["3. Thick Ascending (TAL)", "NKCC2 (25% Na⁺)", "Impermeable to H₂O · Ca²⁺/Mg²⁺"], "blue", 11),
    substrate(685, 188, 165, 66, ["4. Early DCT (5% Na⁺)", "NCC Symporter", "PTH ↑ Ca²⁺ reabsorption"], "violet", 11),
    substrate(882, 295, 145, 92, ["5. Collecting Duct", "Principal: ENaC (Aldo)", "AQP2 (ADH / V₂)", "α-Intercalated: H⁺"], "teal", 10.5),
    // Tubular flow path
    arrow(128, 188, 158, 188, { color: "blue" }),
    curveArrow("M335,188 L385,188 L385,390", { color: "blue" }),
    arrow(468, 425, 496, 425, { color: "blue" }),
    curveArrow("M672,425 L685,425 L685,223", { color: "blue" }),
    curveArrow("M768,188 L882,188 L882,247", { color: "blue" }),
    arrow(882, 342, 882, 535, { color: "blue", label: "Urine" }),
    // Diuretic drug diamonds + inhibition bars
    drugDiamond(128, 650, 88, 44, ["Acetazolamide", "Blocks CA (PCT)", "→ Normal AG Met. Acid."], "red", 10),
    inhibit(175, 610, 225, 223),
    drugDiamond(315, 650, 88, 44, ["Mannitol (Osmotic)", "PCT & Thin Desc.", "→ ↑ ICP / Glaucoma"], "amber", 10),
    inhibit(335, 608, 365, 460),
    drugDiamond(505, 650, 92, 46, ["Loop Diuretics", "Furosemide · NKCC2", "“Loops Lose Ca²⁺” ↓K⁺"], "red", 10),
    inhibit(535, 605, 575, 460),
    drugDiamond(698, 650, 90, 46, ["Thiazides (HCTZ)", "Blocks NCC (DCT)", "↑Ca²⁺, ↓K⁺, HyperGLUC"], "red", 10),
    inhibit(698, 604, 688, 223),
    drugDiamond(882, 650, 88, 46, ["K⁺-Sparing", "Spironolactone / Amiloride", "→ ↑K⁺, Met. Acidosis"], "red", 10),
    inhibit(882, 604, 882, 345),
  ].join("");
  return svgCanvas("The Nephron & Diuretic Sites of Action", "Segmental ion transport (PCT → Loop → TAL → DCT → Collecting Duct) and diuretic targets", body);
}

/** 16. The RAAS Pathway */
export function renderRaasPathwaySvg(): string {
  const body = [
    compartment(30, 80, 210, 190, "Liver", "amber"),
    compartment(270, 80, 250, 190, "Kidney (JG Cells)", "teal"),
    compartment(555, 80, 200, 190, "Lung Endothelium", "blue"),
    compartment(785, 80, 185, 190, "Adrenal Cortex", "violet"),
    compartment(30, 310, 940, 425, "Angiotensin II & Aldosterone Effects + Pharmacologic Blockade", "slate"),
    // Organ nodes
    substrate(135, 180, 165, 52, ["Angiotensinogen"], "amber", 13),
    enzyme(395, 180, 96, 38, ["RENIN", "(↑ by ↓BP, ↓NaCl", "at MD, ↑β₁)"], "green", 11.5),
    substrate(430, 370, 165, 46, ["Angiotensin I"], "blue", 13),
    enzyme(655, 180, 74, 34, ["ACE", "(also degrades", "Bradykinin!)"], "green", 11),
    substrate(655, 370, 180, 52, ["ANGIOTENSIN II", "(AT₁ Receptor)"], "red", 13),
    substrate(878, 180, 145, 52, ["Aldosterone", "(Zona Glom.)"], "violet", 12.5),
    // Organ connections
    arrow(135, 206, 345, 370, { color: "slate" }),
    arrow(395, 218, 395, 345, { color: "green", label: "Cleaves" }),
    arrow(513, 370, 563, 370, { color: "blue" }),
    arrow(655, 214, 655, 342, { color: "green", label: "Converts" }),
    arrow(745, 345, 860, 208, { color: "blue", label: "Stimulates" }),
    // Ang II + Aldo downstream effects
    substrate(155, 540, 210, 72, ["Arterioles (AT₁)", "Vasoconstriction → ↑ TPR", "Efferent arteriole → ↑ GFR"], "blue", 11.5),
    substrate(405, 540, 210, 72, ["Posterior Pituitary & PCT", "↑ ADH (↑ H₂O) · ↑ Thirst", "↑ PCT Na⁺/H⁺ Exchange"], "blue", 11.5),
    substrate(660, 540, 210, 72, ["Collecting Duct (Principal)", "↑ ENaC & Na⁺/K⁺-ATPase", "↑ Na⁺/H₂O Retention"], "teal", 11.5),
    substrate(878, 540, 155, 72, ["α-Intercalated", "↑ H⁺ & K⁺", "Excretion (Met. Alk)"], "teal", 11.5),
    arrow(585, 396, 195, 502),
    arrow(625, 396, 435, 502),
    curveArrow("M878,206 L878,430 L680,502", { color: "blue" }),
    arrow(878, 206, 878, 502, { color: "blue" }),
    // Drug blockade diamonds
    drugDiamond(175, 672, 88, 38, ["Aliskiren", "(Direct Renin Inh.)", "β-Blockers ↓ Renin"], "red", 10.5),
    inhibit(175, 634, 360, 222),
    drugDiamond(410, 672, 92, 38, ["ACE Inhibitors", "Lisinopril (-pril)", "↑ Bradykinin → Cough"], "red", 10.5),
    inhibit(445, 638, 635, 216),
    drugDiamond(645, 672, 86, 38, ["ARBs (-sartan)", "Losartan, Valsartan", "Blocks AT₁ (No cough)"], "red", 10.5),
    inhibit(645, 634, 652, 398),
    drugDiamond(865, 672, 92, 38, ["Spironolactone /", "Eplerenone", "Blocks Aldo Receptor"], "red", 10.5),
    inhibit(835, 638, 725, 578),
  ].join("");
  return svgCanvas("Renin–Angiotensin–Aldosterone System (RAAS)", "Multi-organ BP & volume homeostasis (Liver → Kidney → Lung → Adrenal) with pharmacologic blocks", body);
}

/** 17. Coagulation Cascade & Anticoagulants (Step 1 High-Yield Addition) */
export function renderCoagulationCascadeSvg(): string {
  const body = [
    compartment(28, 76, 435, 340, "Intrinsic Pathway (Measured by aPTT)", "blue"),
    compartment(537, 76, 435, 340, "Extrinsic Pathway (Measured by PT / INR)", "amber"),
    compartment(28, 432, 944, 305, "Common Pathway & Fibrinolysis (Both PT & aPTT)", "teal"),
    // Intrinsic
    substrate(225, 145, 145, 38, ["Factor XII → XIIa"], "blue", 12),
    substrate(225, 215, 145, 38, ["Factor XI → XIa"], "blue", 12),
    substrate(225, 285, 165, 38, ["Factor IX → IXa"], "blue", 12),
    substrate(385, 285, 118, 44, ["+ Factor VIIIa", "(vWF carrier)"], "violet", 11),
    drugDiamond(92, 285, 62, 34, ["Hemophilia", "A (VIII) / B (IX)"], "red", 10),
    arrow(225, 164, 225, 194),
    arrow(225, 234, 225, 264),
    arrow(326, 285, 309, 285, { color: "green" }),
    // Extrinsic
    substrate(745, 175, 185, 44, ["Tissue Factor (III)", "+ Factor VII → VIIa"], "amber", 12),
    drugDiamond(875, 290, 82, 42, ["Warfarin", "Blocks Vit K Epox.", "(II, VII, IX, X, C, S)"], "red", 10),
    inhibit(815, 256, 775, 199),
    // Common
    substrate(500, 495, 185, 44, ["Factor X → Xa (+ Va)"], "teal", 12.5),
    substrate(500, 575, 200, 44, ["Prothrombin (II) → Thrombin (IIa)"], "teal", 12),
    substrate(500, 655, 210, 44, ["Fibrinogen (I) → Fibrin → XIIIa Clot"], "blue", 12),
    arrow(225, 304, 445, 471, { color: "blue" }),
    arrow(745, 197, 555, 471, { color: "amber" }),
    arrow(500, 517, 500, 551),
    arrow(500, 597, 500, 631),
    // Anticoagulant diamonds
    drugDiamond(175, 515, 108, 42, ["Unfractionated Heparin", "(Activates AT-III →", "blocks IIa & Xa; ↑ aPTT)"], "red", 10),
    inhibit(283, 510, 405, 498),
    inhibit(283, 526, 398, 572),
    drugDiamond(175, 645, 106, 40, ["LMWH (Enoxaparin)", "& Fondaparinux (Xa)"], "red", 10),
    inhibit(260, 616, 412, 512),
    drugDiamond(820, 495, 96, 36, ["Direct Xa Inhibitors", "Apixaban, Rivaroxaban"], "red", 10.5),
    inhibit(724, 495, 595, 495),
    drugDiamond(820, 575, 94, 36, ["Direct IIa Inhibitors", "Dabigatran, Argatroban"], "red", 10.5),
    inhibit(726, 575, 602, 575),
    enzyme(825, 665, 102, 34, ["tPA (Alteplase)", "Plasminogen → Plasmin", "(Cleaves Fibrin → D-dimer)"], "green", 10),
    inhibit(723, 660, 608, 655, "Lysis"),
  ].join("");
  return svgCanvas("Coagulation Cascade & Anticoagulant Targets", "Intrinsic (aPTT), Extrinsic (PT/INR), Common pathway, Fibrinolysis & Hemophilia", body);
}

/** 18. Adrenal Steroidogenesis & CAH Deficiencies (Step 1 High-Yield Addition) */
export function renderAdrenalSteroidogenesisSvg(): string {
  const body = [
    compartment(28, 76, 300, 655, "Zona Glomerulosa (Salt)", "teal"),
    compartment(350, 76, 300, 655, "Zona Fasciculata (Sugar)", "amber"),
    compartment(672, 76, 300, 655, "Zona Reticularis (Sex)", "violet"),
    // Top Cholesterol
    substrate(178, 155, 165, 44, ["Cholesterol", "→ Pregnenolone"], "slate", 12),
    // Row 1: Progesterone -> 17-OH -> DHEA
    substrate(178, 250, 155, 42, ["Progesterone"], "teal", 12),
    enzyme(345, 250, 68, 28, ["17α-Hydroxylase"], "green", 10.5),
    substrate(500, 250, 155, 42, ["17-OH Progesterone"], "amber", 11.5),
    substrate(822, 250, 155, 42, ["DHEA / Androstenedione"], "violet", 11),
    // Row 2: 21-Hydroxylase
    enzyme(178, 355, 76, 28, ["21-Hydroxylase"], "green", 11),
    enzyme(500, 355, 76, 28, ["21-Hydroxylase"], "green", 11),
    substrate(178, 445, 175, 44, ["11-Deoxycorticosterone", "(Weak mineralocorticoid!)"], "teal", 10.5),
    substrate(500, 445, 160, 42, ["11-Deoxycortisol"], "amber", 11.5),
    // Row 3: 11β-Hydroxylase
    enzyme(178, 535, 76, 28, ["11β-Hydroxylase"], "green", 11),
    enzyme(500, 535, 76, 28, ["11β-Hydroxylase"], "green", 11),
    // Final products
    substrate(178, 625, 160, 46, ["ALDOSTERONE", "(↑ Na⁺, ↓ K⁺, ↑ BP)"], "teal", 12),
    substrate(500, 625, 160, 46, ["CORTISOL", "(↓ ACTH feedback)"], "amber", 12),
    substrate(822, 445, 165, 48, ["TESTOSTERONE", "→ DHT / Estradiol"], "violet", 12),
    // Arrows
    arrow(178, 177, 178, 227),
    arrow(256, 250, 275, 250),
    arrow(413, 250, 421, 250),
    arrow(578, 250, 742, 250, { label: "17,20-lyase" }),
    arrow(178, 271, 178, 325),
    arrow(178, 383, 178, 421),
    arrow(178, 467, 178, 505),
    arrow(178, 563, 178, 600),
    arrow(500, 271, 500, 325),
    arrow(500, 383, 500, 422),
    arrow(500, 466, 500, 505),
    arrow(500, 563, 500, 600),
    arrow(822, 271, 822, 419),
    // 3 CAH Defect Diamonds
    drugDiamond(822, 565, 128, 44, ["21-Hydroxylase Defect (90%)", "↓ BP, ↑ K⁺, ↑ Virilization", "↑ 17-OH Progesterone"], "red", 10),
    drugDiamond(822, 668, 128, 42, ["11β-Hydroxylase Defect", "↑ BP (↑11-DOC), ↓ K⁺,", "↑ Virilization"], "red", 10),
    drugDiamond(500, 145, 118, 40, ["17α-Hydroxylase Defect", "↑ BP, ↓ K⁺, ↓ Sex Hormones", "(XY phenotypically female)"], "red", 10),
    inhibit(440, 175, 368, 224),
  ].join("");
  return svgCanvas("Adrenal Steroidogenesis & CAH Enzyme Deficiencies", "Zona Glomerulosa (Salt), Fasciculata (Sugar), Reticularis (Sex) · 21-, 11β- & 17α-Hydroxylase blocks", body);
}

/** 19. Arachidonic Acid / Eicosanoid Pathway (Step 1 High-Yield Addition) */
export function renderArachidonicAcidSvg(): string {
  const body = [
    compartment(35, 78, 930, 185, "Cell Membrane & Release", "slate"),
    compartment(35, 280, 450, 455, "Cyclooxygenase (COX) Pathway", "blue"),
    compartment(515, 280, 450, 455, "5-Lipoxygenase (5-LOX) Pathway", "amber"),
    // Top
    substrate(500, 130, 240, 44, ["Membrane Phospholipids"], "slate", 13),
    enzyme(500, 212, 92, 28, ["Phospholipase A₂"], "green", 12),
    drugDiamond(800, 212, 115, 38, ["Glucocorticoids", "(↑ Annexin-1 / Lipocortin)"], "red", 11),
    inhibit(685, 212, 594, 212),
    arrow(500, 152, 500, 182),
    // Arachidonic Acid bridge
    substrate(500, 325, 210, 44, ["Arachidonic Acid"], "blue", 13.5),
    arrow(500, 240, 500, 301),
    // COX branch
    enzyme(260, 415, 86, 30, ["COX-1 & COX-2"], "green", 12),
    drugDiamond(120, 415, 72, 42, ["Aspirin (Irrev.)", "NSAIDs, Celecoxib", "(COX-2 only)"], "red", 10),
    inhibit(192, 415, 176, 415),
    arrow(395, 335, 295, 386),
    substrate(150, 540, 195, 62, ["TXA₂ (Platelets)", "↑ Platelet Aggregation", "Vasoconstriction"], "red", 11.5),
    substrate(365, 540, 195, 62, ["PGI₂ (Endothelium)", "↓ Aggregation · Vasodilation", "PGE₂: Fever, Pain, Mucosa, PDA"], "teal", 11),
    arrow(225, 443, 175, 507),
    arrow(295, 443, 345, 507),
    substrate(260, 668, 395, 58, ["Clinical Pearl: Aspirin irreversibly acetylates platelet COX-1 (no nucleus", "→ lasts 7–10 days!). Celecoxib spares COX-1 (less GI bleed, ↑ thrombosis)."], "slate", 10.5),
    // 5-LOX branch
    enzyme(740, 415, 86, 30, ["5-Lipoxygenase"], "green", 12),
    drugDiamond(885, 415, 66, 34, ["Zileuton"], "red", 11),
    inhibit(819, 415, 828, 415),
    arrow(605, 335, 705, 386),
    substrate(625, 540, 185, 58, ["LTB₄", "Neutrophil Chemotaxis"], "amber", 12),
    substrate(845, 540, 190, 58, ["LTC₄, LTD₄, LTE₄", "Bronchoconstriction,", "↑ Vascular Permeability"], "amber", 11.5),
    arrow(705, 443, 645, 509),
    arrow(775, 443, 825, 509),
    drugDiamond(845, 665, 108, 40, ["Montelukast / Zafirlukast", "(CysLT₁ Receptor Blockers)", "Asthma / AERD"], "red", 10.5),
    inhibit(845, 625, 845, 572),
  ].join("");
  return svgCanvas("Arachidonic Acid & Eicosanoid Pathway", "PLA₂, COX-1/COX-2, 5-LOX, Prostaglandins, Thromboxane A₂, Leukotrienes & Drug Blocks", body);
}

/** 20. Brachial Plexus & Classic Nerve Injuries (Step 1 High-Yield Addition) */
export function renderBrachialPlexusSvg(): string {
  const body = [
    compartment(22, 76, 128, 495, "Roots", "slate"),
    compartment(162, 76, 155, 495, "Trunks", "blue"),
    compartment(330, 76, 165, 495, "Cords", "teal"),
    compartment(508, 76, 470, 495, "Terminal Branches & Classic Lesions", "violet"),
    compartment(22, 585, 956, 155, "High-Yield Proximal Injuries & Exam Clues", "amber"),
    // Roots
    substrate(86, 150, 78, 38, ["C5"], "slate"),
    substrate(86, 225, 78, 38, ["C6"], "slate"),
    substrate(86, 315, 78, 38, ["C7"], "slate"),
    substrate(86, 410, 78, 38, ["C8"], "slate"),
    substrate(86, 485, 78, 38, ["T1"], "slate"),
    // Trunks
    substrate(240, 188, 120, 48, ["Upper Trunk", "(C5–C6)"], "blue", 12),
    substrate(240, 315, 120, 48, ["Middle Trunk", "(C7)"], "blue", 12),
    substrate(240, 448, 120, 48, ["Lower Trunk", "(C8–T1)"], "blue", 12),
    // Cords
    substrate(412, 188, 128, 48, ["Lateral Cord", "(C5–C7)"], "teal", 12),
    substrate(412, 315, 128, 48, ["Posterior Cord", "(C5–T1)"], "teal", 12),
    substrate(412, 448, 128, 48, ["Medial Cord", "(C8–T1)"], "teal", 12),
    // Branches
    substrate(655, 145, 250, 46, ["Musculocutaneous (C5–C7)", "Biceps flexion + lateral forearm"], "violet", 11),
    substrate(655, 232, 250, 46, ["Axillary (C5–C6) · Surgical neck", "Deltoid abduction + regimental badge"], "violet", 11),
    substrate(655, 318, 250, 46, ["Radial (C5–T1) · Midshaft humerus", "Extensors → WRIST DROP"], "red", 11),
    substrate(655, 405, 250, 46, ["Median (C5–T1) · Carpal tunnel", "Thenar / Pope's blessing / Ape hand"], "amber", 11),
    substrate(655, 492, 250, 46, ["Ulnar (C8–T1) · Medial epicondyle", "Intrinsics → ULNAR CLAW"], "blue", 11),
    // Injury badges on right
    drugDiamond(885, 232, 76, 28, ["Ant. Shoulder", "Dislocation"], "red", 10),
    drugDiamond(885, 318, 76, 28, ["Saturday Night", "Palsy / Crutch"], "red", 10),
    drugDiamond(885, 405, 76, 28, ["Supracondylar", "Fx / Tunnel"], "red", 10),
    drugDiamond(885, 492, 76, 28, ["Hook of Hamate", "Guyon Canal"], "red", 10),
    // Connections
    arrow(125, 150, 178, 178),
    arrow(125, 225, 178, 198),
    arrow(125, 315, 178, 315),
    arrow(125, 410, 178, 438),
    arrow(125, 485, 178, 458),
    arrow(300, 188, 346, 188),
    arrow(300, 198, 346, 305),
    arrow(300, 315, 346, 315),
    arrow(300, 305, 346, 198),
    arrow(300, 448, 346, 448),
    arrow(300, 438, 346, 325),
    // Cords -> Branches
    arrow(476, 176, 528, 148),
    arrow(476, 200, 528, 392, { dashed: true }),
    arrow(476, 305, 528, 235),
    arrow(476, 318, 528, 318),
    arrow(476, 438, 528, 412),
    arrow(476, 458, 528, 490),
    // Proximal injuries footer
    drugDiamond(185, 675, 138, 42, ["Erb-Duchenne (C5–C6)", "Upper Trunk · “Waiter's Tip”", "(Add, Int. Rot, Pronated)"], "red", 10.5),
    drugDiamond(500, 675, 138, 42, ["Klumpke Palsy (C8–T1)", "Lower Trunk · Total Claw Hand", "(+ Horner Syndrome if T1)"], "red", 10.5),
    drugDiamond(815, 675, 138, 42, ["Long Thoracic (C5–C7)", "Serratus Anterior · Winged Scapula", "(Axillary node dissection)"], "red", 10.5),
  ].join("");
  return svgCanvas("Brachial Plexus & High-Yield Nerve Injuries", "Roots → Trunks → Cords → Terminal Branches (MARMU) & Classic Lesion Presentations", body, { showLegend: false });
}

/** 21. Autonomic Receptor Signaling (Gq / Gs / Gi) (Step 1 High-Yield Addition) */
export function renderAutonomicReceptorsSvg(): string {
  const body = [
    panelBox(
      26,
      82,
      300,
      645,
      "Gq Pathway (↑ IP₃ / DAG → ↑ Ca²⁺)",
      "amber",
      [
        substrate(176, 165, 250, 56, ["Receptors (“HAV₁ M₁ M₃ α₁”)", "α₁ · M₁ · M₃ · H₁ · V₁ · Ang II"], "amber", 12),
        arrow(176, 193, 176, 235),
        enzyme(176, 272, 105, 32, ["Phospholipase C (PLC)", "PIP₂ → IP₃ + DAG"], "green", 11.5),
        arrow(135, 302, 105, 355),
        arrow(215, 302, 245, 355),
        substrate(102, 392, 118, 52, ["IP₃", "↑ ER Ca²⁺"], "blue", 12),
        substrate(250, 392, 118, 52, ["DAG", "↑ Protein Kinase C"], "blue", 11.5),
        arrow(176, 425, 176, 480),
        substrate(176, 565, 256, 135, [
          "PHYSIOLOGIC EFFECTS",
          "• α₁: Vascular smooth muscle",
          "  constriction, pupil dilation (mydriasis)",
          "• M₃: Bronchoconstriction, ↑ secretions,",
          "  gut peristalsis, bladder contraction",
          "• V₁: Vasoconstriction",
        ], "slate", 11.5),
      ].join(""),
    ),
    panelBox(
      350,
      82,
      300,
      645,
      "Gs Pathway (↑ Adenylyl Cyclase → ↑ cAMP)",
      "blue",
      [
        substrate(500, 165, 250, 56, ["Receptors (“β₁ β₂ D₁ H₂ V₂”)", "β₁ · β₂ · D₁ · H₂ · V₂ · Glucagon"], "blue", 12),
        arrow(500, 193, 500, 235),
        enzyme(500, 272, 105, 32, ["↑ Adenylyl Cyclase", "ATP → ↑ cAMP"], "green", 11.5),
        arrow(500, 304, 500, 355),
        substrate(500, 392, 210, 52, ["↑ Protein Kinase A (PKA)", "Phosphorylates target channels"], "teal", 11.5),
        arrow(500, 418, 500, 480),
        substrate(500, 565, 256, 135, [
          "PHYSIOLOGIC EFFECTS",
          "• β₁: ↑ HR, ↑ Contractility, ↑ Renin",
          "• β₂: Bronchodilation, Vasodilation,",
          "  Uterine relaxation, ↑ K⁺ uptake",
          "• V₂: ↑ Aquaporin-2 in Collecting Duct",
          "• H₂: ↑ Gastric Parietal H⁺ secretion",
        ], "slate", 11.5),
      ].join(""),
    ),
    panelBox(
      674,
      82,
      300,
      645,
      "Gi Pathway (↓ Adenylyl Cyclase → ↓ cAMP)",
      "violet",
      [
        substrate(824, 165, 250, 56, ["Receptors (“MAD₂”)", "M₂ · α₂ · D₂ · Somatostatin · Opioid"], "violet", 12),
        inhibit(824, 193, 824, 237),
        enzyme(824, 272, 105, 32, ["↓ Adenylyl Cyclase", "↓ cAMP → ↓ PKA"], "red", 11.5),
        arrow(824, 304, 824, 355),
        substrate(824, 392, 220, 52, ["↑ K⁺ Efflux / ↓ Ca²⁺ Influx", "Hyperpolarizes cell membrane"], "violet", 11.5),
        arrow(824, 418, 824, 480),
        substrate(824, 565, 256, 135, [
          "PHYSIOLOGIC EFFECTS",
          "• α₂: ↓ Sympathetic outflow (presyn.),",
          "  ↓ Insulin, ↓ Aqueous humor",
          "• M₂: ↓ Heart Rate (SA/AV node)",
          "• D₂: ↓ Prolactin release (Pituitary)",
          "• Pertussis toxin disables Gi → ↑ cAMP!",
        ], "slate", 11.5),
      ].join(""),
    ),
  ].join("");
  return svgCanvas("Autonomic & Endocrine GPCR Signaling (Gq · Gs · Gi)", "Second messengers, receptor mnemonics, and target organ effects (Plus Cholera = ↑Gs, Pertussis = ↓Gi)", body, { showLegend: false });
}

/** 22. Pharyngeal Arches & Pouches Embryology Map (Step 1 High-Yield Addition) */
export function renderPharyngealArchesSvg(): string {
  const arches = [
    { y: 155, arch: "1st Arch", nerve: "CN V₂ / V₃", deriv: "Maxilla, Mandible, Malleus, Incus · Muscles of Mastication · Ant. 2/3 Tongue", defect: "Treacher Collins / Pierre Robin" },
    { y: 265, arch: "2nd Arch", nerve: "CN VII", deriv: "Stapes, Styloid, Hyoid (lesser) · Facial Expression, Stapedius", defect: "CN VII Palsy" },
    { y: 375, arch: "3rd Arch", nerve: "CN IX", deriv: "Greater horn of Hyoid · Stylopharyngeus (swallowing)", defect: "Glossopharyngeal" },
    { y: 485, arch: "4th & 6th Arch", nerve: "CN X (SLN & RLN)", deriv: "Laryngeal cartilages · Pharyngeal constrictors, Cricothyroid (4th), Intrinsics (6th)", defect: "Hoarseness (RLN)" },
  ];

  const rows = arches
    .map((a) =>
      [
        substrate(105, a.y, 125, 58, [a.arch, a.nerve], "blue", 12),
        arrow(168, a.y, 206, a.y),
        substrate(465, a.y, 515, 58, [a.deriv], "slate", 11.5),
        arrow(723, a.y, 758, a.y, { dashed: true }),
        drugDiamond(862, a.y, 102, 34, [a.defect], "red", 10),
      ].join(""),
    )
    .join("");

  const body = [
    compartment(24, 76, 952, 475, "Pharyngeal Arches (Mesoderm + Neural Crest → Cartilage, Muscle, Cranial Nerve)", "blue"),
    rows,
    compartment(24, 565, 952, 180, "Pharyngeal Pouches (Endoderm) — High-Yield Organ Derivatives", "teal"),
    substrate(145, 665, 195, 76, ["1st Pouch", "Middle ear cavity,", "Eustachian tube"], "teal", 11.5),
    substrate(370, 665, 195, 76, ["2nd Pouch", "Palatine tonsil", "epithelial lining"], "teal", 11.5),
    substrate(610, 665, 225, 76, ["3rd Pouch (3 Wings)", "THYMUS & INFERIOR", "Parathyroids"], "green", 11.5),
    substrate(855, 665, 205, 76, ["4th Pouch", "SUPERIOR Parathyroids", "& Parafollicular C cells"], "violet", 11.5),
    drugDiamond(732, 608, 175, 24, ["22q11.2 DiGeorge: Fails 3rd & 4th Pouches → ↓ T-Cells + ↓ Ca²⁺"], "red", 10),
  ].join("");
  return svgCanvas("Pharyngeal Arches & Pouches (Embryology)", "Cranial nerves (V, VII, IX, X), cartilage/muscle derivatives & 22q11.2 DiGeorge Syndrome", body, { showLegend: false });
}
