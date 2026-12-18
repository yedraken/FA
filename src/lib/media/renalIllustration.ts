// Schematic views. Reference anatomy: Texas A&M Medical School Histology,
// Urinary System, renal corpuscle and glomerular filtration barrier.
export function renalRequest(prompt: string) {
  const s = prompt.toLowerCase();
  return (
    /\b(glomerulus|glomeruli|renal corpuscle|glomerular (filtration barrier|capillary|tuft|anatomy))\b/.test(
      s,
    ) &&
    !/\b(disease|pathology|syndrome|nephritis|sclerosis|diabetic|pathway|cascade|flowchart|graph|pressure|equation|biopsy|compare|vs|drug|injury|disorder|rate|abnormal|damage|immune|treatment|stain|mutations?)\b/.test(
      s,
    )
  );
}

const path = (d: string, color: string, width: number) =>
  '<path d="' +
  d +
  '" fill="none" stroke="' +
  color +
  '" stroke-width="' +
  width +
  '" stroke-linecap="round" stroke-linejoin="round"/>';
const label = (x: number, y: number, s: string, size = 19, color = "#153348") =>
  '<text x="' +
  x +
  '" y="' +
  y +
  '" font-size="' +
  size +
  '" fill="' +
  color +
  '">' +
  s +
  "</text>";
const row = (n: number, fn: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => fn(i)).join("");
const vessel = (d: string, w: number) =>
  path(d, "#903143", w + 4) +
  path(d, "#ef8583", w) +
  path(d, "#ffc2ad", w * 0.22);
const tube = (d: string) =>
  path(d, "#996424", 60) + path(d, "#f3ce8c", 55) + path(d, "#fff4dc", 28);
const leader = (d: string) => path(d, "#385363", 1.8);
export function tuft() {
  // Every bed shares the same inflow and outflow junctions.
  const courses = [
    "M404 216 C424 113 500 129 516 173 S599 119 628 210 S703 362 600 398 S493 446 404 365",
    "M404 216 C478 141 492 256 553 195 S651 279 589 302 S553 389 486 387 Q438 387 404 365",
    "M404 216 C450 192 460 315 507 257 S602 238 560 286 S478 309 500 344 Q466 367 404 365",
    "M404 216 C354 265 459 248 411 301 S371 352 404 365",
  ];
  return (
    courses
      .map((d, i) => '<g id="capillary-' + i + '">' + vessel(d, 18) + "</g>")
      .join("") +
    vessel("M230 177 Q308 173 404 216", 38) +
    vessel("M404 365 Q323 413 230 406", 26)
  );
}
function overview() {
  return (
    '<rect width="1000" height="545" rx="20" fill="#f2f7f8"/>' +
    label(30, 45, "01   Renal corpuscle", 28) +
    label(755, 43, "OVERVIEW", 16, "#147768") +
    tube("M714 286 Q785 274 834 312 T936 308") +
    '<path d="M345 171 C427 16 697 58 736 257 L736 315 C697 510 426 526 345 401 Q303 282 345 171" fill="#dff1ef"/>' +
    path(
      "M340 169 C427 16 697 58 736 257 M736 315 C697 510 426 526 340 402",
      "#207875",
      7,
    ) +
    tuft() +
    tube("M80 247 C180 223 281 243 281 290 S159 341 77 320") +
    row(
      7,
      (i) =>
        '<ellipse cx="' +
        (306 - Math.abs(i - 3) * 4) +
        '" cy="' +
        (255 + i * 11) +
        '" rx="10" ry="5" fill="#604277"/>',
    ) +
    '<path d="M280 163l23 17-26 8Z M290 390l-22 15 25 9Z" fill="#7e1c36"/>' +
    label(28, 129, "Afferent arteriole") +
    leader("M183 125 L233 125 257 166") +
    label(35, 184, "Distal tubule") +
    leader("M155 181 L181 239") +
    label(26, 376, "Macula densa") +
    leader("M161 370 L231 370 305 293") +
    label(30, 461, "Efferent arteriole") +
    leader("M201 455 L251 455 270 415") +
    label(30, 508, "Vascular pole", 17, "#147768") +
    leader("M158 502 L309 502 346 369") +
    label(760, 103, "Bowman’s capsule") +
    leader("M752 99 L688 99 650 132") +
    label(764, 164, "Capsular space") +
    leader("M754 158 L707 158 677 232") +
    label(765, 226, "Capillary tuft") +
    leader("M755 221 L692 221 635 239") +
    label(751, 398, "Proximal tubule") +
    leader("M833 376 L841 328") +
    label(735, 466, "Urinary pole", 17, "#147768") +
    leader("M729 461 L705 440 733 317") +
    '<circle cx="518" cy="247" r="41" fill="none" stroke="#173b56" stroke-width="3" stroke-dasharray="6 5"/>' +
    leader("M518 288 V530") +
    label(567, 519, "Detail below", 16)
  );
}
export function filtrationWall() {
  return (
    '<rect width="1000" height="490" rx="20" fill="#f6f5fa"/>' +
    label(30, 46, "02   Filtration barrier", 28) +
    label(750, 43, "MAGNIFIED", 16, "#147768") +
    '<rect x="42" y="80" width="552" height="125" fill="#fce3df"/>' +
    '<rect x="42" y="242" width="552" height="195" fill="#e0f1ef"/>' +
    label(62, 119, "Capillary lumen", 20, "#9c3547") +
    row(
      10,
      (i) =>
        '<rect x="' +
        (42 + 56 * i) +
        '" y="176" width="48" height="29" rx="12" fill="#cf5263"/>',
    ) +
    '<rect x="42" y="207" width="552" height="34" fill="#536f9a"/>' +
    row(
      10,
      (i) =>
        '<path fill="#825b9c" d="M' +
        (42 + i * 56) +
        ' 244 h42 v13 q-11 4 -9 38 h-24 q2 -34 -9 -38Z"/>',
    ) +
    row(9, (i) => path("M" + (84 + i * 56) + " 252h14", "#3c274e", 4)) +
    path("M60 298 Q184 322 289 296 M343 296 Q453 322 573 298", "#825b9c", 25) +
    label(62, 410, "Capsular space", 20, "#147768") +
    '<path d="M315 132V365" stroke="#006d69" stroke-width="4" stroke-dasharray="8 7"/><path d="M304 358h22l-11 16Z" fill="#006d69"/>' +
    label(345, 385, "Filtrate", 18, "#006d69") +
    leader("M572 188 L632 130 H659") +
    label(672, 136, "Fenestrated endothelium") +
    leader("M572 221 H626 L648 201 H659") +
    label(672, 207, "Basement membrane") +
    leader("M539 252 L627 270 H659") +
    label(672, 276, "Slit diaphragm") +
    leader("M567 282 L632 338 H659") +
    label(672, 344, "Podocyte foot process") +
    label(
      42,
      470,
      "Schematic views • proportions and magnification are illustrative",
      16,
      "#516474",
    )
  );
}
export function renalPlate() {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1055" width="1000" height="1055" font-family="Arial, sans-serif"><rect width="1000" height="1055" fill="white"/><g id="overview">' +
    overview() +
    '</g><g id="barrier" transform="translate(0 565)">' +
    filtrationWall() +
    "</g></svg>"
  );
}
