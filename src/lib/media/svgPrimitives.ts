// Shared zero-overlap SVG drawing primitives for the Built-In High-Yield Medical Visual Atlas.
// Follows the standard textbook medical diagram grammar:
// - 1000x800 white canvas, sans-serif typography
// - Soft-tinted compartments drawn first with top-left labels
// - Rectangles = substrates/states, Ovals = enzymes/receptors, Diamonds = drugs/pathology
// - Solid arrows = activation/conversion, Red flat perpendicular T-bars = inhibition/block

import { escXml } from "./graphEngine";

export type Tone = "blue" | "teal" | "amber" | "red" | "green" | "violet" | "slate" | "pink";

const TONE_MAP: Record<Tone, { bg: string; fill: string; stroke: string; text: string }> = {
  blue: { bg: "#eff6ff", fill: "#dbeafe", stroke: "#2563eb", text: "#1e3a8a" },
  teal: { bg: "#f0fdfa", fill: "#ccfbf1", stroke: "#0d9488", text: "#134e4a" },
  amber: { bg: "#fffbeb", fill: "#fef3c7", stroke: "#d97706", text: "#78350f" },
  red: { bg: "#fef2f2", fill: "#fee2e2", stroke: "#dc2626", text: "#991b1b" },
  green: { bg: "#f0fdf4", fill: "#dcfce7", stroke: "#16a34a", text: "#14532d" },
  violet: { bg: "#f5f3ff", fill: "#ede9fe", stroke: "#7c3aed", text: "#4c1d95" },
  slate: { bg: "#f8fafc", fill: "#f1f5f9", stroke: "#475569", text: "#0f172a" },
  pink: { bg: "#fdf2f8", fill: "#fce7f3", stroke: "#db2777", text: "#831843" },
};

export function svgCanvas(
  title: string,
  subtitle: string,
  body: string,
  opts?: { width?: number; height?: number; showLegend?: boolean },
): string {
  const w = opts?.width ?? 1000;
  const h = opts?.height ?? 800;
  const legend =
    opts?.showLegend === false
      ? ""
      : [
          `<g transform="translate(24, ${h - 34})">`,
          `<rect x="0" y="0" width="18" height="12" rx="3" fill="#dbeafe" stroke="#2563eb" stroke-width="1.5"/>`,
          `<text x="24" y="10" font-family="sans-serif" font-size="11.5" fill="#475569">Substrate / State</text>`,
          `<ellipse cx="152" cy="6" rx="11" ry="6.5" fill="#dcfce7" stroke="#16a34a" stroke-width="1.5"/>`,
          `<text x="169" y="10" font-family="sans-serif" font-size="11.5" fill="#475569">Enzyme / Receptor</text>`,
          `<polygon points="300,0 311,6 300,12 289,6" fill="#fee2e2" stroke="#dc2626" stroke-width="1.5"/>`,
          `<text x="317" y="10" font-family="sans-serif" font-size="11.5" fill="#475569">Drug / Pathology</text>`,
          `<line x1="434" y1="6" x2="460" y2="6" stroke="#dc2626" stroke-width="2.2" marker-end="url(#inhibit)"/>`,
          `<text x="470" y="10" font-family="sans-serif" font-size="11.5" fill="#475569">Inhibition / Block</text>`,
          `<line x1="590" y1="6" x2="616" y2="6" stroke="#334155" stroke-width="2" marker-end="url(#arr)"/>`,
          `<text x="625" y="10" font-family="sans-serif" font-size="11.5" fill="#475569">Pathway / Activation</text>`,
          `</g>`,
        ].join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif">`,
    `<defs>`,
    `<marker id="arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M1,1.5 L9,5 L1,8.5 z" fill="#334155"/></marker>`,
    `<marker id="arr-blue" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M1,1.5 L9,5 L1,8.5 z" fill="#2563eb"/></marker>`,
    `<marker id="arr-green" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M1,1.5 L9,5 L1,8.5 z" fill="#16a34a"/></marker>`,
    `<marker id="arr-amber" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M1,1.5 L9,5 L1,8.5 z" fill="#d97706"/></marker>`,
    `<marker id="inhibit" viewBox="0 0 10 14" refX="5" refY="7" markerWidth="7" markerHeight="10" orient="auto"><line x1="5" y1="1" x2="5" y2="13" stroke="#dc2626" stroke-width="2.6" stroke-linecap="round"/></marker>`,
    `</defs>`,
    `<rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff"/>`,
    `<text x="${w / 2}" y="34" text-anchor="middle" font-family="sans-serif" font-size="21" font-weight="700" fill="#0f172a">${escXml(title)}</text>`,
    subtitle
      ? `<text x="${w / 2}" y="55" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#475569">${escXml(subtitle)}</text>`
      : "",
    body,
    legend,
    `</svg>`,
  ].join("");
}

export function compartment(x: number, y: number, w: number, h: number, label: string, tone: Tone = "slate"): string {
  const t = TONE_MAP[tone];
  return [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${t.bg}" stroke="${t.stroke}" stroke-width="1.8" stroke-dasharray="7 4" opacity="0.92"/>`,
    `<rect x="${x + 12}" y="${y + 10}" width="${Math.max(90, label.length * 7.8 + 20)}" height="24" rx="6" fill="${t.fill}" stroke="${t.stroke}" stroke-width="1"/>`,
    `<text x="${x + 22}" y="${y + 26}" font-family="sans-serif" font-size="12" font-weight="700" fill="${t.text}">${escXml(label.toUpperCase())}</text>`,
  ].join("");
}

function centeredLines(cx: number, cy: number, lines: string[], fontSize: number, fill: string, boldFirst = true): string {
  const lh = fontSize * 1.24;
  const startY = cy - ((lines.length - 1) * lh) / 2 + fontSize * 0.35;
  return lines
    .map(
      (line, i) =>
        `<text x="${cx}" y="${(startY + i * lh).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="${i === 0 ? fontSize : Math.max(10.5, fontSize - 1.5)}" font-weight="${boldFirst && i === 0 ? "700" : "500"}" fill="${fill}">${escXml(line)}</text>`,
    )
    .join("");
}

export function substrate(
  cx: number,
  cy: number,
  w: number,
  h: number,
  lines: string[],
  tone: Tone = "blue",
  fontSize = 13,
): string {
  const t = TONE_MAP[tone];
  return [
    `<rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="9" fill="${t.fill}" stroke="${t.stroke}" stroke-width="1.8"/>`,
    centeredLines(cx, cy, lines, fontSize, t.text, true),
  ].join("");
}

export function enzyme(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  lines: string[],
  tone: Tone = "green",
  fontSize = 12,
): string {
  const t = TONE_MAP[tone];
  return [
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${t.fill}" stroke="${t.stroke}" stroke-width="1.8"/>`,
    centeredLines(cx, cy, lines, fontSize, t.text, true),
  ].join("");
}

export function drugDiamond(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  lines: string[],
  tone: Tone = "red",
  fontSize = 11.5,
): string {
  const t = TONE_MAP[tone];
  const pts = `${cx},${cy - ry} ${cx + rx},${cy} ${cx},${cy + ry} ${cx - rx},${cy}`;
  return [
    `<polygon points="${pts}" fill="${t.fill}" stroke="${t.stroke}" stroke-width="1.8"/>`,
    centeredLines(cx, cy, lines, fontSize, t.text, true),
  ].join("");
}

export function labelPill(cx: number, cy: number, text: string, color = "#334155", bg = "#ffffff"): string {
  const w = Math.max(36, text.length * 6.8 + 14);
  return [
    `<rect x="${cx - w / 2}" y="${cy - 10}" width="${w}" height="20" rx="5" fill="${bg}" stroke="#e2e8f0" stroke-width="1"/>`,
    `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="sans-serif" font-size="11.5" font-weight="600" fill="${color}">${escXml(text)}</text>`,
  ].join("");
}

export function arrow(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts?: { color?: "slate" | "blue" | "green" | "amber"; dashed?: boolean; label?: string; lx?: number; ly?: number },
): string {
  const colorMap = { slate: "#334155", blue: "#2563eb", green: "#16a34a", amber: "#d97706" };
  const markerMap = { slate: "arr", blue: "arr-blue", green: "arr-green", amber: "arr-amber" };
  const c = opts?.color ?? "slate";
  const line = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${colorMap[c]}" stroke-width="2.2"${opts?.dashed ? ' stroke-dasharray="6 4"' : ""} marker-end="url(#${markerMap[c]})"/>`;
  if (!opts?.label) return line;
  const mx = opts.lx ?? (x1 + x2) / 2;
  const my = opts.ly ?? (y1 + y2) / 2;
  return line + labelPill(mx, my, opts.label, colorMap[c]);
}

export function curveArrow(
  d: string,
  opts?: { color?: "slate" | "blue" | "green" | "amber"; dashed?: boolean; label?: string; lx?: number; ly?: number },
): string {
  const colorMap = { slate: "#334155", blue: "#2563eb", green: "#16a34a", amber: "#d97706" };
  const markerMap = { slate: "arr", blue: "arr-blue", green: "arr-green", amber: "arr-amber" };
  const c = opts?.color ?? "slate";
  const path = `<path d="${d}" fill="none" stroke="${colorMap[c]}" stroke-width="2.2"${opts?.dashed ? ' stroke-dasharray="6 4"' : ""} marker-end="url(#${markerMap[c]})"/>`;
  if (!opts?.label || opts.lx == null || opts.ly == null) return path;
  return path + labelPill(opts.lx, opts.ly, opts.label, colorMap[c]);
}

export function inhibit(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  label?: string,
  lx?: number,
  ly?: number,
): string {
  const line = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#dc2626" stroke-width="2.4" marker-end="url(#inhibit)"/>`;
  if (!label) return line;
  return line + labelPill(lx ?? (x1 + x2) / 2, ly ?? (y1 + y2) / 2, label, "#b91c1c", "#fef2f2");
}

export function curveInhibit(d: string, label?: string, lx?: number, ly?: number): string {
  const path = `<path d="${d}" fill="none" stroke="#dc2626" stroke-width="2.4" stroke-dasharray="6 3" marker-end="url(#inhibit)"/>`;
  if (!label || lx == null || ly == null) return path;
  return path + labelPill(lx, ly, label, "#b91c1c", "#fef2f2");
}

export function panelBox(x: number, y: number, w: number, h: number, title: string, tone: Tone, content: string): string {
  const t = TONE_MAP[tone];
  return [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${t.bg}" stroke="${t.stroke}" stroke-width="1.8"/>`,
    `<rect x="${x}" y="${y}" width="${w}" height="34" rx="12" fill="${t.fill}" stroke="${t.stroke}" stroke-width="1.5"/>`,
    `<rect x="${x + 1}" y="${y + 22}" width="${w - 2}" height="13" fill="${t.fill}"/>`,
    `<text x="${x + w / 2}" y="${y + 22}" text-anchor="middle" font-family="sans-serif" font-size="13.5" font-weight="700" fill="${t.text}">${escXml(title)}</text>`,
    content,
  ].join("");
}

export function svgToDataUrl(svg: string): string {
  if (typeof Buffer !== "undefined") {
    return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
  }
  const bytes = new TextEncoder().encode(svg);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}
