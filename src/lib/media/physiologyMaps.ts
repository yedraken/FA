import {
  navy,
  blue,
  teal,
  muted,
  red,
  label as t,
  rect,
  path,
  tip,
  canvas,
} from "./reactionMap";
const amber = "#a85510";
function heading(title: string, sub: string) {
  return t(36, 48, title, 31, navy, true) + t(36, 81, sub, 19, muted);
}
function node(
  x: number,
  y: number,
  w: number,
  title: string,
  sub: string,
  c: string,
) {
  return (
    rect(x - w / 2, y - 39, w, 78, c, 15) +
    t(x, y - 4, title, 21, "white", true, true) +
    t(x, y + 20, sub, 16, "white", false, true)
  );
}
function note(
  x: number,
  y: number,
  w: number,
  name: string,
  lines: string[],
  color = teal,
) {
  return (
    rect(x, y, w, 50 + lines.length * 24, "#f2f6fa") +
    rect(x, y, 5, 50 + lines.length * 24, color, 3) +
    t(x + 18, y + 28, name, 19, color, true) +
    lines.map((l, i) => t(x + 18, y + 55 + i * 24, l, 17)).join("")
  );
}
export function renderEtcOxPhosSvg() {
  let body = heading(
    "How electron transfer powers ATP synthesis",
    "Follow electrons from left to right. The pumps move H⁺ up, and ATP synthase lets H⁺ flow back.",
  );
  body +=
    rect(32, 108, 936, 163, "#fff4dc") +
    rect(32, 271, 936, 97, "#e4edf6", 0) +
    rect(32, 368, 936, 146, "#e6f6f3");
  body +=
    t(
      49,
      139,
      "INTERMEMBRANE SPACE     /     Higher H⁺ concentration",
      16,
      amber,
      true,
    ) +
    t(48, 498, "MATRIX", 16, teal, true) +
    t(700, 498, "Inner membrane shown in blue", 16, muted, false);
  // A single Q pool receives both entry routes. Cytochrome c sits on the outer face.
  body +=
    path(
      "M156 319H214 M276 319H342 M466 319L500 265 M560 265L597 319",
      blue,
      4,
    ) +
    tip(225, 319, blue, -90) +
    tip(353, 319, blue, -90) +
    tip(506, 256, blue, -145) +
    tip(603, 327, blue, -35);
  body +=
    node(100, 319, 118, "I", "NADH DH", navy) +
    node(411, 319, 114, "III", "bc₁", navy) +
    node(664, 319, 120, "IV", "Oxidase", navy) +
    node(846, 319, 144, "V", "ATP synthase", teal);
  body +=
    rect(225, 294, 56, 50, blue, 24) +
    t(253, 326, "Q", 21, "white", true, true) +
    rect(498, 220, 68, 44, blue, 21) +
    t(532, 248, "Cyt c", 17, "white", true, true);
  body +=
    rect(163, 353, 180, 77, "#e4edf6") +
    node(253, 391, 150, "II", "Succinate DH", navy) +
    tip(253, 343, blue, 180);
  body +=
    t(253, 467, "Succinate → fumarate", 17, navy, true, true) +
    t(253, 491, "FAD transfers electrons to Q", 16, muted, false, true);
  body +=
    t(100, 421, "NADH", 19, blue, true, true) +
    path("M100 395V369", blue) +
    tip(100, 359, blue, 180);
  for (const [x, n] of [
    [100, 4],
    [411, 4],
    [664, 2],
  ]) {
    body +=
      path(`M${x} 279V203`, amber, 4) +
      tip(x, 191, amber, 180) +
      t(x, 177, n + " H⁺", 20, amber, true, true);
  }
  body += t(253, 244, "No H⁺ pump at II", 16, muted, true, true);
  body +=
    path("M664 360V398", blue) +
    tip(664, 409, blue) +
    t(664, 437, "O₂ → H₂O", 20, blue, true, true) +
    t(664, 463, "Oxygen accepts e⁻", 16, muted, false, true);
  body +=
    path("M846 192V268 M846 360V398", teal, 5) +
    tip(846, 279, teal) +
    tip(846, 409, teal) +
    t(846, 177, "H⁺ return", 20, teal, true, true) +
    t(846, 437, "ADP + Pᵢ → ATP", 18, teal, true, true);
  body += note(
    32,
    536,
    450,
    "1   Build the gradient",
    [
      "I, III and IV use electron transfer to pump H⁺.",
      "Per electron pair, NADH drives 10 H⁺ across.",
      "Entry through II skips I, so only 6 H⁺ cross.",
    ],
    blue,
  );
  body += note(498, 536, 470, "2   Use the gradient", [
    "H⁺ returning through V drives ATP synthesis.",
    "Oligomycin blocks this route. A proton leak",
    "bypasses V, releasing energy as heat.",
  ]);
  body += note(
    32,
    676,
    936,
    "3   Predict the effect of a block",
    [
      "Rotenone blocks I, antimycin A blocks III, and cyanide blocks IV. A block at IV stops both",
      "entry routes from passing electrons to oxygen. The pumps lose their energy supply.",
    ],
    red,
  );
  return canvas(800, body);
}
export function renderNephronDiureticsSvg() {
  const colors = [blue, "#117769", "#6447a1", "#b25517", "#226475"];
  let body = heading(
    "The nephron and diuretic targets",
    "Follow the filtrate from 1 to 5. Each number connects a segment to its transport mechanism.",
  );
  body +=
    rect(30, 110, 350, 260, "#fff4e0") +
    rect(30, 370, 350, 399, "#eaf3fd") +
    t(48, 140, "CORTEX", 16, amber, true) +
    t(48, 747, "MEDULLA", 16, blue, true);
  const tube = (d: string, c: string) => path(d, c, 19) + path(d, "white", 8);
  body += tube(
    "M109 208C152 208 154 172 185 192C216 213 194 267 153 270Q89 270 89 326",
    colors[0],
  );
  body += tube("M89 326V626Q89 682 145 682H158", colors[1]);
  body += tube("M158 682Q224 682 224 626V287", colors[2]);
  body += tube(
    "M224 287C224 240 271 294 271 248S226 194 256 175Q299 151 324 222",
    colors[3],
  );
  body += tube("M324 222V692", colors[4]);
  body +=
    '<circle cx="80" cy="208" r="34" fill="#fbe3dc" stroke="#bd5354" stroke-width="4"/>';
  for (let i = 0; i < 4; i++)
    body += `<ellipse cx="80" cy="208" rx="23" ry="11" transform="rotate(${i * 42} 80 208)" fill="none" stroke="#b94d58" stroke-width="3"/>`;
  body +=
    t(49, 166, "Glomerulus", 15, red, true) +
    t(324, 733, "Urine", 18, navy, true, true);
  for (const [x, y, a] of [
    [89, 387, 0],
    [89, 601, 0],
    [224, 588, 180],
    [224, 338, 180],
    [324, 430, 0],
    [324, 704, 0],
  ])
    body += tip(x, y, navy, a);
  const data = [
    [
      "Proximal tubule",
      "Acetazolamide inhibits carbonic anhydrase.",
      "Less bicarbonate is reclaimed, so more Na⁺ and",
      "bicarbonate leave in urine.",
    ],
    [
      "Thin descending limb",
      "Water leaves as the medulla becomes saltier.",
      "Mannitol retains water in the lumen here and in",
      "the proximal tubule.",
    ],
    [
      "Thick ascending limb",
      "NKCC2 moves salt out while water stays behind.",
      "Furosemide blocks NKCC2, weakening the gradient",
      "that normally helps concentrate urine.",
    ],
    [
      "Early distal tubule",
      "Thiazides block the Na⁺/Cl⁻ cotransporter NCC.",
      "More Na⁺ reaches the collecting duct, where its",
      "uptake can increase K⁺ secretion.",
    ],
    [
      "Collecting duct",
      "Amiloride blocks ENaC. Spironolactone blocks",
      "aldosterone signalling. Both reduce the electrical",
      "drive for K⁺ secretion, sparing potassium.",
    ],
  ];
  data.forEach(([title, ...rows], i) => {
    const [x, y] = [
        [175, 265],
        [89, 495],
        [224, 462],
        [268, 202],
        [324, 565],
      ][i],
      c = colors[i];
    body +=
      rect(x - 19, y - 19, 38, 38, c, 19) +
      t(x, y + 7, String(i + 1), 20, "white", true, true);
    body += note(398, 110 + i * 135, 572, i + 1 + "    " + title, rows, c);
  });
  return canvas(800, body);
}
