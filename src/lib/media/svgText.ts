// Escaping and text widths. Imports nothing, so every drawing module can use it.

export function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function charWidth(c: string): number {
  if (/[il.,:;|!'()[\]·]/.test(c)) return 0.32;
  if (/[\sfjrtI/-]/.test(c)) return 0.4;
  if (/[mwMW@%→⇌]/.test(c)) return 0.92;
  if (/[A-Z]/.test(c)) return 0.71;
  if (/[₀-₉⁰¹²³⁴-⁹⁺⁻]/.test(c)) return 0.45;
  if (/[^\x00-\x7F]/.test(c)) return 0.78;
  return 0.58;
}

const widths = new Map<string, number>();
/** Close to the real width of Inter, erring wide, without needing a browser. */
export function measureStr(s: string, size: number, bold = false): number {
  let sum = 0;
  for (const c of s) {
    let w = widths.get(c);
    if (w === undefined) widths.set(c, (w = charWidth(c)));
    sum += w;
  }
  return sum * size * (bold ? 1.06 : 1);
}
