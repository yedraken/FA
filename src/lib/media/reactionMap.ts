import type { MetabolicCycleSpec } from "./graphTypes";
import { escXml } from "./graphEngine";
export const navy = "#132f49",
  teal = "#087566",
  red = "#a33339",
  blue = "#225fa6",
  muted = "#496176";
export const rect = (
  x: number,
  y: number,
  w: number,
  h: number,
  c: string,
  r = 12,
) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
export const label = (
  x: number,
  y: number,
  s: string,
  size = 18,
  color = navy,
  bold = false,
  center = false,
) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${bold ? 700 : 400}" fill="${color}" text-anchor="${center ? "middle" : "start"}">${escXml(s)}</text>`;
export const path = (d: string, c: string, w = 3) =>
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
export const tip = (x: number, y: number, c: string, angle = 0) =>
  `<path transform="translate(${x} ${y}) rotate(${angle})" d="M0 0l-7 -11h14Z" fill="${c}"/>`;
export const canvas = (h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${h}" viewBox="0 0 1000 ${h}" font-family="Arial, sans-serif">${rect(0, 0, 1000, h, "white", 0)}${body}</svg>`;
// Conservative glyph advances also cover Android's fallback font. Never slice a chemical name.
export function lines(value: string, width: number, size: number) {
  const out: string[] = [];
  const measure = (s: string) =>
    Array.from(s).reduce(
      (a, c) =>
        a +
        (/[il.,:; |!]/.test(c)
          ? 0.36
          : /[mwMW@%→]/.test(c)
            ? 1
            : /[A-Z]/.test(c)
              ? 0.8
              : /[^\x00-\x7F]/.test(c)
                ? 1
                : 0.64),
      0,
    ) * size;
  let row = "";
  for (const word of value.trim().split(/\s+/)) {
    if (row && measure(row + " " + word) > width) {
      out.push(row);
      row = "";
    }
    if (row) row += " ";
    for (const c of word) {
      if (measure(row + c) > width) {
        out.push(row);
        row = "";
      }
      row += c;
    }
  }
  if (row) out.push(row);
  return out;
}
export function isCycle(s: MetabolicCycleSpec) {
  if (s.topology) return s.topology === "cycle";
  const name = [s.title, s.centerLabel, s.caption].join(" ");
  if (
    /tyrosine (catabolism|degradation)|glycolysis|breakdown|degradation pathway/i.test(
      name,
    ) ||
    (/tyrosine/i.test(s.steps[0]?.metabolite) &&
      s.steps.some((a) => /homogentis/i.test(a.metabolite)))
  )
    return false;
  return (
    /\b(cycle|TCA|Krebs)\b/i.test(name) ||
    /ornithine|oxaloacetate/i.test(s.steps[0]?.metabolite)
  );
}
export function renderReactions(s: MetabolicCycleSpec) {
  const cycle = isCycle(s);
  const steps = s.steps.slice(0, 24);
  const name = (i: number) =>
    steps[i].blindedLabel
      ? "Metabolite " + steps[i].blindedLabel
      : steps[i].metabolite;
  let y = 40;
  let body = label(
    38,
    y,
    cycle ? "METABOLISM    /    CYCLE" : "METABOLISM    /    PATHWAY",
    16,
    teal,
    true,
  );
  const heading = s.title || s.centerLabel || s.caption || "Reaction sequence";
  for (const l of lines(heading, 915, 29))
    body += label(38, (y += 37), l, 29, navy, true);
  for (const l of lines(
    [s.centerLabel !== heading ? s.centerLabel : "", s.summary]
      .filter(Boolean)
      .join("   ·   "),
    914,
    19,
  ))
    body += label(38, (y += 27), l, 19, muted);
  y += 24;
  const start = y;
  let rows = "";
  let prevCompartment = "";
  steps.forEach((step, i) => {
    const comp = step.compartment?.trim() ?? "";
    if (comp && comp !== prevCompartment) {
      const isMito = /mito/i.test(comp);
      const bandFill = isMito ? "#fef3c7" : "#e0f2fe";
      const bandText = isMito ? "#92400e" : "#1e40af";
      rows +=
        rect(cycle ? 84 : 36, y, cycle ? 882 : 930, 30, bandFill, 8) +
        label((cycle ? 84 : 36) + 14, y + 20, comp.toUpperCase(), 14, bandText, true);
      y += 38;
      prevCompartment = comp;
    }
    const last = i === steps.length - 1,
      terminal = last && !cycle;
    const title = lines(name(i), 330, 21);
    const details: [string, string, number, boolean][] = [];
    function add(
      value: string | undefined,
      color: string,
      size = 18,
      strong = false,
    ) {
      if (value)
        for (const l of lines(value, 490, size))
          details.push([l, color, size, strong]);
    }
    if (step.enzyme)
      add(
        /^[A-Z]$/.test(step.enzyme) ? "Enzyme " + step.enzyme : step.enzyme,
        blue,
        20,
        true,
      );
    add(step.entry && "In   ·   " + step.entry, teal);
    add(step.exit && "Out   ·   " + step.exit, "#96551a");
    add(step.branch && "Branch   ·   " + step.branch, "#6d28d9", 18, true);
    add(step.defect && "Block   ·   " + step.defect, red, 18, true);
    add(step.reason, muted);
    const bh = title.length * 26 + 26;
    const h = Math.max(bh + (terminal ? 12 : 38), details.length * 25 + 30);
    const left = cycle ? 84 : 36,
      width = 438 - left;
    rows += rect(left, y, width, bh, terminal ? "#dcf5ee" : "#eaf2fc");
    title.forEach(
      (l, j) =>
        (rows += label(
          left + width / 2,
          y + 34 + j * 26,
          l,
          21,
          navy,
          true,
          true,
        )),
    );
    const col = step.defect ? red : teal,
      x = left + width / 2;
    if (!terminal) {
      rows +=
        path(`M${x} ${y + bh + 2} V${y + h - 14}`, col) +
        tip(x, y + h - 4, col);
      if (step.defect) rows += path(`M${x - 11} ${y + bh + 9}h22`, red, 5);
    }
    if (details.length) {
      rows += rect(461, y, 505, h - 10, "#f6f8fb");
      details.forEach(
        ([l, c, size, b], j) =>
          (rows += label(475, y + 27 + 25 * j, l, size, c, b)),
      );
    }
    y += h;
  });
  if (cycle) {
    rows +=
      rect(84, y, 354, 50, "#dcf5ee") +
      label(261, y + 32, "First substrate regenerated", 19, teal, true, true) +
      path(`M84 ${y + 25} H39 V${start + 26} H70`, teal) +
      tip(81, start + 26, teal, -90);
    y += 56;
  }
  return canvas(y + 24, body + rows);
}
