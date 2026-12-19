// Automated visual review and deterministic repair of SVG source (generated pathways, AI freeform drawings,
// hand-edited markup). It estimates the rendered box of every label and shape without a browser, then:
//   • off-canvas content → grows the viewBox (never crops a drawing)
//   • label wider than its box → condenses it with textLength, or shrinks the font a little (never truncates)
//   • free labels overlapping other labels → nudges them apart
//   • low-contrast label on a filled box → switches to dark or white ink
//   • tiny text, missing viewBox → reported, viewBox added from width/height
// Pure string-in/string-out, so it runs in tests, in the renderer and before saving to the Reservoir.

export type SvgIssueKind = "no_viewbox" | "offcanvas" | "text_overflow" | "text_overlap" | "low_contrast" | "tiny_text";

export interface SvgIssue {
  kind: SvgIssueKind;
  message: string;
  /** Label text involved, when there is one */
  text?: string;
  repaired: boolean;
}

export interface SvgReview {
  svg: string;
  issues: SvgIssue[];
  /** 100 = nothing found; each unrepaired problem costs more than a repaired one */
  score: number;
  changed: boolean;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TextEl {
  start: number;
  end: number;
  /** offset just after "<text" in the source, where attributes can be inserted */
  attrsEnd: number;
  attrs: string;
  content: string;
  box: Box;
  fontSize: number;
  anchor: string;
  hasTextLength: boolean;
  fill?: string;
  container?: RectEl;
  /** x/y attributes are absolute numbers we can rewrite */
  movable: boolean;
}

interface RectEl {
  box: Box;
  fill?: string;
}

interface Ctx {
  tx: number;
  ty: number;
  skip: boolean;
  fontSize?: number;
  anchor?: string;
  fill?: string;
  weight?: string;
}

const num = (v: string | undefined, d = 0) => {
  const n = v == null ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : d;
};

function attr(attrs: string, name: string): string | undefined {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  if (m) return m[2] ?? m[3];
  const st = attrs.match(/(?:^|\s)style\s*=\s*("([^"]*)"|'([^']*)')/i);
  const style = st ? (st[2] ?? st[3]) : "";
  const sm = style.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i"));
  return sm ? sm[1].trim() : undefined;
}

function decode(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

function translateOf(transform: string | undefined): { x: number; y: number } | null {
  if (!transform) return { x: 0, y: 0 };
  const t = transform.trim();
  const m = t.match(/^translate\(\s*([-\d.eE]+)(?:[\s,]+([-\d.eE]+))?\s*\)$/);
  return m ? { x: num(m[1]), y: num(m[2], 0) } : null;
}

function hexToRgb(c: string | undefined): [number, number, number] | null {
  if (!c) return null;
  const s = c.trim().toLowerCase();
  if (s === "white") return [255, 255, 255];
  if (s === "black") return [0, 0, 0];
  let m = s.match(/^#([0-9a-f]{3})$/);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1][i] + m![1][i], 16)) as [number, number, number];
  m = s.match(/^#([0-9a-f]{6})$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as [number, number, number];
  return null;
}

function luminance([r, g, b]: [number, number, number]): number {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(a: string, b: string): number | null {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  if (!A || !B) return null;
  const [l1, l2] = [luminance(A), luminance(B)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Average advance width of a character as a fraction of the font size (Arial / system UI). */
function charWidth(ch: string, bold: boolean): number {
  let w: number;
  if (/[iljtf.,:;'|!]/.test(ch)) w = 0.3;
  else if (/[mwMW@]/.test(ch)) w = 0.85;
  else if (/[A-Z0-9]/.test(ch)) w = 0.66;
  else if (ch === " ") w = 0.28;
  else if (/[\u2190-\u21ff\u2200-\u22ff]/.test(ch)) w = 0.8;
  else w = 0.53;
  return bold ? w * 1.07 : w;
}

export function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, bold);
  return w * fontSize;
}

const area = (b: Box) => Math.max(0, b.w) * Math.max(0, b.h);
function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
const contains = (outer: Box, x: number, y: number) => x >= outer.x && x <= outer.x + outer.w && y >= outer.y && y <= outer.y + outer.h;

interface Parsed {
  viewBox: Box | null;
  svgTag?: { start: number; end: number; attrs: string };
  texts: TextEl[];
  rects: RectEl[];
  shapes: Box[];
}

function parse(svg: string): Parsed {
  const out: Parsed = { viewBox: null, texts: [], rects: [], shapes: [] };
  const stack: Ctx[] = [{ tx: 0, ty: 0, skip: false }];
  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(svg))) {
    const [full, closing, rawName, attrs, selfClose] = m;
    const name = rawName.toLowerCase();
    const top = stack[stack.length - 1];
    if (closing) {
      if (name !== "text" && name !== "tspan" && stack.length > 1) stack.pop();
      continue;
    }
    if (name === "svg" && !out.svgTag) {
      out.svgTag = { start: m.index, end: m.index + full.length, attrs };
      const vb = attr(attrs, "viewBox")?.split(/[\s,]+/).map(Number);
      if (vb && vb.length === 4 && vb.every(Number.isFinite)) out.viewBox = { x: vb[0], y: vb[1], w: vb[2], h: vb[3] };
    }
    const tr = translateOf(attr(attrs, "transform"));
    const ctx: Ctx = {
      tx: top.tx + (tr?.x ?? 0),
      ty: top.ty + (tr?.y ?? 0),
      skip: top.skip || !tr || name === "defs" || name === "marker" || name === "symbol" || name === "clippath" || name === "pattern" || name === "mask",
      fontSize: num(attr(attrs, "font-size"), top.fontSize ?? NaN) || top.fontSize,
      anchor: attr(attrs, "text-anchor") ?? top.anchor,
      fill: name === "g" || name === "svg" ? (attr(attrs, "fill") ?? top.fill) : top.fill,
      weight: attr(attrs, "font-weight") ?? top.weight,
    };
    if (name === "text") {
      const close = svg.indexOf("</text>", m.index + full.length);
      if (close < 0) continue;
      const inner = svg.slice(m.index + full.length, close);
      const content = decode(inner);
      const end = close + "</text>".length;
      tagRe.lastIndex = end;
      if (ctx.skip || !content.trim()) continue;
      const fontSize = ctx.fontSize && Number.isFinite(ctx.fontSize) ? ctx.fontSize : 16;
      const bold = /bold|[6-9]00/.test(ctx.weight ?? "");
      const tl = num(attr(attrs, "textLength"), NaN);
      // Multi-line labels: one <tspan> per line, usually with their own x / y.
      const spans = [...inner.matchAll(/<tspan\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/tspan>/gi)].filter((sp) => decode(sp[2]).trim());
      const lines = spans.length ? spans.map((sp) => decode(sp[2])) : [content];
      const width = Number.isFinite(tl) && !spans.length ? tl : Math.max(...lines.map((l) => estimateTextWidth(l, fontSize, bold)));
      const xRaw = (spans.length && attr(spans[0][1], "x")) || attr(attrs, "x");
      const yRaw = (spans.length && attr(spans[0][1], "y")) || attr(attrs, "y");
      const lastY = spans.length > 1 ? attr(spans[spans.length - 1][1], "y") : undefined;
      const x = num(xRaw?.split(/[\s,]+/)[0]) + ctx.tx;
      const y = num(yRaw?.split(/[\s,]+/)[0]) + ctx.ty;
      const anchor = ctx.anchor ?? "start";
      const left = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
      const baseline = attr(attrs, "dominant-baseline");
      const top2 = /middle|central/.test(baseline ?? "") ? y - fontSize * 0.5 : /hanging|text-before/.test(baseline ?? "") ? y : y - fontSize * 0.78;
      const height = lastY != null ? num(lastY) + ctx.ty - y + fontSize * 1.02 : lines.length * fontSize * 1.2 - fontSize * 0.18;
      out.texts.push({
        start: m.index,
        end,
        attrsEnd: m.index + 5,
        attrs,
        content,
        box: { x: left, y: top2, w: width, h: height },
        fontSize,
        anchor,
        // Condensing multi-line labels with textLength would misplace their lines: report those instead.
        hasTextLength: Number.isFinite(tl) || spans.length > 1,
        fill: attr(attrs, "fill") ?? ctx.fill,
        movable: !spans.length && !!yRaw && /^[-\d.]+$/.test(yRaw.trim()) && !attr(attrs, "transform") && !/\s/.test((xRaw ?? "").trim()),
      });
      continue;
    }
    if (!ctx.skip) {
      if (name === "rect") {
        const box = { x: num(attr(attrs, "x")) + ctx.tx, y: num(attr(attrs, "y")) + ctx.ty, w: num(attr(attrs, "width")), h: num(attr(attrs, "height")) };
        if (box.w > 0 && box.h > 0) {
          out.rects.push({ box, fill: attr(attrs, "fill") });
          out.shapes.push(box);
        }
      } else if (name === "circle" || name === "ellipse") {
        const rx = num(attr(attrs, name === "circle" ? "r" : "rx"));
        const ry = name === "circle" ? rx : num(attr(attrs, "ry"));
        const cx = num(attr(attrs, "cx")) + ctx.tx;
        const cy = num(attr(attrs, "cy")) + ctx.ty;
        if (rx > 0 && ry > 0) out.shapes.push({ x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 });
      } else if (name === "line") {
        const x1 = num(attr(attrs, "x1")) + ctx.tx;
        const y1 = num(attr(attrs, "y1")) + ctx.ty;
        const x2 = num(attr(attrs, "x2")) + ctx.tx;
        const y2 = num(attr(attrs, "y2")) + ctx.ty;
        out.shapes.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
      }
    }
    if (!selfClose && name !== "tspan") stack.push(ctx);
  }
  // Each label belongs to the smallest filled box that holds its anchor point (the node it labels).
  for (const t of out.texts) {
    const cx = t.box.x + t.box.w / 2;
    const cy = t.box.y + t.box.h / 2;
    let best: RectEl | undefined;
    for (const r of out.rects) {
      if (!contains(r.box, cx, cy)) continue;
      if (out.viewBox && r.box.w >= out.viewBox.w * 0.95 && r.box.h >= out.viewBox.h * 0.95) continue; // background
      if (!best || area(r.box) < area(best.box)) best = r;
    }
    t.container = best;
  }
  return out;
}

interface Edit {
  at: number;
  del: number;
  insert: string;
}

function applyEdits(src: string, edits: Edit[]): string {
  let out = src;
  for (const e of [...edits].sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.insert + out.slice(e.at + e.del);
  return out;
}

function setAttr(tagAttrs: string, name: string, value: string): string {
  const re = new RegExp(`(\\s${name}\\s*=\\s*)("[^"]*"|'[^']*')`, "i");
  return re.test(tagAttrs) ? tagAttrs.replace(re, `$1"${value}"`) : `${tagAttrs} ${name}="${value}"`;
}

/** Reviews an SVG and returns a repaired copy plus every issue found. */
export function reviewAndRepairSvg(svg: string, opts: { repair?: boolean; minFont?: number } = {}): SvgReview {
  const repair = opts.repair !== false;
  const minFont = opts.minFont ?? 8;
  const issues: SvgIssue[] = [];
  const p = parse(svg);
  if (!p.svgTag) return { svg, issues: [], score: 100, changed: false };
  const textEdits = new Map<TextEl, string>(); // new opening-tag attributes per label
  const attrsOf = (t: TextEl) => textEdits.get(t) ?? t.attrs;

  // 1. Label wider than the box it labels
  for (const t of p.texts) {
    const box = t.container?.box;
    if (!box || t.hasTextLength) continue;
    const room = box.w - 6;
    if (t.box.w <= room + 1 || room <= 10) continue;
    const ratio = t.box.w / room;
    const label = t.content.slice(0, 40);
    if (!repair) {
      issues.push({ kind: "text_overflow", text: label, message: `“${label}” is wider than its box.`, repaired: false });
      continue;
    }
    let a = attrsOf(t);
    if (ratio > 1.35) {
      const fs = Math.max(minFont + 1, Math.floor((t.fontSize / Math.min(ratio, 1.6)) * 10) / 10);
      a = setAttr(a, "font-size", String(fs));
    }
    a = setAttr(a, "textLength", room.toFixed(1));
    a = setAttr(a, "lengthAdjust", "spacingAndGlyphs");
    textEdits.set(t, a);
    t.box = { ...t.box, x: t.anchor === "middle" ? t.box.x + (t.box.w - room) / 2 : t.anchor === "end" ? t.box.x + t.box.w - room : t.box.x, w: room };
    issues.push({ kind: "text_overflow", text: label, message: `Condensed “${label}” to fit its box.`, repaired: true });
  }

  // 2. Low contrast between a label and the filled box behind it
  for (const t of p.texts) {
    const bg = t.container?.fill;
    const ink = t.fill;
    if (!bg || !ink) continue;
    const ratio = contrastRatio(ink, bg);
    if (ratio == null || ratio >= 3) continue;
    const label = t.content.slice(0, 40);
    if (repair) {
      const dark = contrastRatio("#0f172a", bg) ?? 0;
      const light = contrastRatio("#ffffff", bg) ?? 0;
      textEdits.set(t, setAttr(attrsOf(t), "fill", dark >= light ? "#0f172a" : "#ffffff"));
    }
    issues.push({ kind: "low_contrast", text: label, message: `“${label}” is hard to read on its background (${ratio.toFixed(1)}:1).`, repaired: repair });
  }

  // 3. Overlapping labels: free labels (not inside a node box) are moved down until clear
  const yShift = new Map<TextEl, number>();
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let i = 0; i < p.texts.length; i++) {
      for (let j = i + 1; j < p.texts.length; j++) {
        const a = p.texts[i];
        const b = p.texts[j];
        const hit = intersect(a.box, b.box);
        if (!hit || area(hit) < 0.2 * Math.min(area(a.box), area(b.box))) continue;
        const target = !b.container && b.movable ? b : !a.container && a.movable ? a : null;
        const other = target === b ? a : b;
        if (!repair || !target) {
          if (pass === 0) issues.push({ kind: "text_overlap", text: b.content.slice(0, 40), message: `“${a.content.slice(0, 30)}” overlaps “${b.content.slice(0, 30)}”.`, repaired: false });
          continue;
        }
        const dy = other.box.y + other.box.h - target.box.y + 2;
        target.box = { ...target.box, y: target.box.y + dy };
        yShift.set(target, (yShift.get(target) ?? 0) + dy);
        moved = true;
        if (pass === 0) issues.push({ kind: "text_overlap", text: target.content.slice(0, 40), message: `Moved “${target.content.slice(0, 30)}” clear of “${other.content.slice(0, 30)}”.`, repaired: true });
      }
    }
    if (!moved) break;
  }
  for (const [t, dy] of yShift) {
    const y = num(attr(attrsOf(t), "y"));
    textEdits.set(t, setAttr(attrsOf(t), "y", (y + dy).toFixed(1)));
  }

  // 4. Tiny text (reported only: enlarging could collide with neighbours)
  for (const t of p.texts) {
    if (t.fontSize < minFont) issues.push({ kind: "tiny_text", text: t.content.slice(0, 40), message: `“${t.content.slice(0, 30)}” is ${t.fontSize}px, too small to read on a phone.`, repaired: false });
  }

  // 5. Canvas: viewBox present and large enough for everything drawn
  let svgAttrs = p.svgTag.attrs;
  let vb = p.viewBox;
  if (!vb) {
    const w = num(attr(svgAttrs, "width"), NaN);
    const h = num(attr(svgAttrs, "height"), NaN);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      vb = { x: 0, y: 0, w, h };
      if (repair) svgAttrs = setAttr(svgAttrs, "viewBox", `0 0 ${w} ${h}`);
      issues.push({ kind: "no_viewbox", message: "The drawing had no viewBox, so it couldn't scale on small screens.", repaired: repair });
    } else issues.push({ kind: "no_viewbox", message: "The drawing has no viewBox or size.", repaired: false });
  }
  if (vb) {
    const all = [...p.texts.map((t) => t.box), ...p.shapes];
    if (all.length) {
      const minX = Math.min(...all.map((b) => b.x));
      const minY = Math.min(...all.map((b) => b.y));
      const maxX = Math.max(...all.map((b) => b.x + b.w));
      const maxY = Math.max(...all.map((b) => b.y + b.h));
      const tol = 2;
      if (minX < vb.x - tol || minY < vb.y - tol || maxX > vb.x + vb.w + tol || maxY > vb.y + vb.h + tol) {
        const pad = 6;
        const nx = Math.min(vb.x, Math.floor(minX - pad));
        const ny = Math.min(vb.y, Math.floor(minY - pad));
        const nw = Math.max(vb.x + vb.w, Math.ceil(maxX + pad)) - nx;
        const nh = Math.max(vb.y + vb.h, Math.ceil(maxY + pad)) - ny;
        issues.push({ kind: "offcanvas", message: "Part of the drawing fell outside the canvas.", repaired: repair });
        if (repair) {
          svgAttrs = setAttr(svgAttrs, "viewBox", `${nx} ${ny} ${nw} ${nh}`);
          // Keep the displayed scale: grow width/height in proportion when they're plain numbers.
          const w = attr(svgAttrs, "width");
          const h = attr(svgAttrs, "height");
          if (w && /^[\d.]+$/.test(w)) svgAttrs = setAttr(svgAttrs, "width", String(Math.round((num(w) * nw) / vb.w)));
          if (h && /^[\d.]+$/.test(h)) svgAttrs = setAttr(svgAttrs, "height", String(Math.round((num(h) * nh) / vb.h)));
        }
      }
    }
  }

  const edits: Edit[] = [];
  if (repair) {
    if (svgAttrs !== p.svgTag.attrs) {
      const openLen = p.svgTag.end - p.svgTag.start;
      const original = svg.slice(p.svgTag.start, p.svgTag.end);
      const selfClose = original.endsWith("/>");
      edits.push({ at: p.svgTag.start, del: openLen, insert: `<svg${svgAttrs}${selfClose ? "/>" : ">"}` });
    }
    for (const [t, a] of textEdits) {
      if (a === t.attrs) continue;
      // The opening tag is "<text" + attrs + ">", so the attributes span exactly attrs.length characters.
      edits.push({ at: t.attrsEnd, del: t.attrs.length, insert: a });
    }
  }
  const out = edits.length ? applyEdits(svg, edits) : svg;
  const unrepaired = issues.filter((i) => !i.repaired).length;
  const fixed = issues.length - unrepaired;
  return { svg: out, issues, score: Math.max(0, 100 - unrepaired * 12 - fixed * 3), changed: out !== svg };
}
