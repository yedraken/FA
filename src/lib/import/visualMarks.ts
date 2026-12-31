// Scale-aware, template-aware visual option row & answer-mark detector (pure RGBA pixels + OCR geometry).
// Distinguishes green checkmarks (correct key evidence) from red X marks, filled radio selections,
// strike-throughs, underlines, and popularity percentage bars — even when only 1–2 option rows are visible
// or when an OCR engine mangles a checked row's label.

import { LETTERS } from "../util/id";
import type { BBox } from "./figures";
import type { LocalOcrPage, OcrLine } from "./localOcr";
import type { KeyEvidence } from "./v2/types";

export type LayoutTemplate = "uworld" | "amboss" | "generic";

export interface DetectedOptionRow {
  label: string;
  text: string;
  rawText: string;
  line: OcrLine;
  bbox: BBox;
  gutterBox: BBox;
  hasGreenCheck: boolean;
  greenCheckScore: number;
  hasRedX: boolean;
  isSelectedRadio: boolean;
  isStruckThrough: boolean;
  peerPercent?: number;
  labelCorruptedByMark?: boolean;
}

export interface VisualMarkAnalysis {
  template: LayoutTemplate;
  rows: DetectedOptionRow[];
  /** Verified key evidence derived from a unique, unambiguous green checkmark on a validated row. */
  keyEvidence: KeyEvidence[];
  /** Multiple green checks detected or conflict — requires vision/user review. */
  ambiguousMarks: string[];
  /** Interior labels skipped between the first and last detected row (e.g. A..D missing C). */
  missingInteriorLabels: string[];
  clippedTop: boolean;
  clippedBottom: boolean;
  spuriousRejected: number;
}

const ROW_OPTION_RE =
  /^\s*([✓✔✗✘✕×•○●□■]?)\s*(?:(?:[0Oo©®@]\.?|\(\)|\[\])\s+)?\(?([A-J])\s*([.):])?(?:\s*(.*))?$/;
const PEER_PERCENT_RE = /\(?(\d{1,3})\s*%\)?\s*$/;

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Classifies the screenshot template from OCR text cues (falls back to "generic"). */
export function detectLayoutTemplate(page: LocalOcrPage): LayoutTemplate {
  const joined = page.lines.map((l) => l.t).join("\n");
  if (/\b(?:item\s+\d+\s+of\s+\d+|question\s*id\s*[:#]?\s*\d+|block\s+time\s+remaining|answered\s+correctly|exhibit\s+display)\b/i.test(joined)) {
    return "uworld";
  }
  if (/\b(?:attending\s+tip|key\s+info|answer\s+statistics|show\s+hint|amboss|see\s+analysis)\b/i.test(joined)) {
    return "amboss";
  }
  return "generic";
}

interface ParsedRowCandidate {
  label: string;
  text: string;
  rawText: string;
  line: OcrLine;
  peerPercent?: number;
  hasTextCheck: boolean;
  hasPunct: boolean;
  hasLeadingGlyph: boolean;
  labelCorruptedByMark?: boolean;
}

/** Extracts candidate option rows from OCR lines, tolerating 1–2 visible rows, radio OCR noise, and letter-only diagram rows. */
export function extractOptionRowCandidates(page: LocalOcrPage): ParsedRowCandidate[] {
  const out: ParsedRowCandidate[] = [];
  const allText = page.lines.map((l) => l.t).join("\n");
  const isDiagramChoiceContext = /\b(?:diagram|labeled|labelled|lettered|figure|image|structure|arrow|pointed|indicated|marked)\b/i.test(allText);

  for (const line of page.lines) {
    const raw = line.t.trim();
    if (!raw) continue;
    // Never treat "(Choice A) ..." explanation bullets as option rows
    if (/^\(\s*choices?\s+[A-J]/i.test(raw)) continue;
    // Normalize Unicode circled letters Ⓐ–Ⓙ
    const normCircled = raw.replace(/[\u24B6-\u24BF]/g, (ch) => `${String.fromCharCode(65 + (ch.charCodeAt(0) - 0x24b6))}. `);
    const m = normCircled.match(ROW_OPTION_RE);
    if (!m) continue;
    const leadSym = m[1] ?? "";
    const label = m[2];
    const punct = m[3] ?? "";
    let body = (m[4] ?? "").trim();

    // Without punctuation (e.g. bare "A  Stasis..." or "A"), only accept if separated by ≥2 spaces/tab,
    // has a leading symbol/circled letter, or is a bare single-letter diagram choice.
    if (!punct && !leadSym && !/[\u24B6-\u24BF]/.test(raw)) {
      const bareLetterOnly = /^[A-J](?:\s*\(\d{1,3}%\))?$/.test(raw);
      const spacedBadge = /^[A-J](?:\t+|\s{2,})\S/.test(raw);
      if (!bareLetterOnly && !spacedBadge) continue;
    }

    let peerPercent: number | undefined;
    const pm = body.match(PEER_PERCENT_RE);
    if (pm) {
      const pct = Number(pm[1]);
      if (pct >= 0 && pct <= 100) {
        peerPercent = pct;
        body = body.replace(PEER_PERCENT_RE, "").trim();
      }
    }
    // Strip trailing strikeout icon (AMBOSS × / ✕)
    body = body.replace(/\s+[×✕✗✘]\s*$/, "").trim();

    // Letter-only diagram option ("A." or "A" when text is empty)
    const cleanText = body || (punct || isDiagramChoiceContext || leadSym ? label : "");
    if (!cleanText) continue;

    out.push({
      label,
      text: cleanText,
      rawText: raw,
      line,
      peerPercent,
      hasTextCheck: /[✓✔]/.test(leadSym) || /[✓✔]\s*$/.test(raw),
      hasPunct: !!punct,
      hasLeadingGlyph: !!leadSym || /^(?:[0Oo©®@]\.?|\(\)|\[\])\s+/.test(raw) || /[\u24B6-\u24BF]/.test(raw),
    });
  }
  return out;
}

/**
 * Validates row candidates using X-alignment, monotonic letter order, and vertical spacing outlier rejection
 * (prevents stray labels or spurious marks like ENT p122 from corrupting option rows).
 */
function filterConsistentOptionRows(candidates: ParsedRowCandidate[], page: LocalOcrPage): { kept: ParsedRowCandidate[]; rejected: number } {
  if (candidates.length === 0) return { kept: [], rejected: 0 };
  if (candidates.length === 1) {
    const c = candidates[0];
    // Single visible option row: require a strong option cue (check/glyph/percent/AMBOSS layout or valid punct)
    const strong = c.hasTextCheck || c.hasLeadingGlyph || c.peerPercent != null || detectLayoutTemplate(page) === "amboss";
    return strong ? { kept: [c], rejected: 0 } : { kept: [], rejected: 1 };
  }

  // Sort top-to-bottom
  const sorted = [...candidates].sort((a, b) => a.line.y - b.line.y);
  // Group into columns by X position (within 8% of page width, or 4 * median line height)
  const mh = median(sorted.map((c) => c.line.h)) || Math.max(12, page.height * 0.02);
  const xTol = Math.max(page.width * 0.08, mh * 4);

  let bestSeq: ParsedRowCandidate[] = [];
  for (let start = 0; start < sorted.length; start++) {
    const seq: ParsedRowCandidate[] = [sorted[start]];
    let lastLetterIdx = LETTERS.indexOf(sorted[start].label);
    let anchorX = sorted[start].line.x;
    for (let k = start + 1; k < sorted.length; k++) {
      const cur = sorted[k];
      const idx = LETTERS.indexOf(cur.label);
      if (idx <= lastLetterIdx) continue;
      if (Math.abs(cur.line.x - anchorX) > xTol) continue;
      // Reject absurdly distant vertical outliers (> 45% of page height without an expanded AMBOSS explanation)
      const prev = seq[seq.length - 1];
      const dy = cur.line.y - prev.line.y;
      if (dy < mh * 0.6) continue; // overlapping duplicate line
      seq.push(cur);
      lastLetterIdx = idx;
      anchorX = median(seq.map((s) => s.line.x));
    }
    if (seq.length > bestSeq.length) bestSeq = seq;
  }

  // Spacing outlier check for 3+ rows (only when not expanded AMBOSS cards which have tall explanation gaps)
  const template = detectLayoutTemplate(page);
  if (bestSeq.length >= 3 && template !== "amboss") {
    const gaps: number[] = [];
    for (let i = 1; i < bestSeq.length; i++) gaps.push(bestSeq[i].line.y - bestSeq[i - 1].line.y);
    const medGap = median(gaps);
    if (medGap > 0) {
      // If the very first or very last row is an extreme spacing outlier (> 4.5× median gap and non-adjacent letter), reject it
      const firstGap = bestSeq[1].line.y - bestSeq[0].line.y;
      const firstLetterStep = LETTERS.indexOf(bestSeq[1].label) - LETTERS.indexOf(bestSeq[0].label);
      if (firstGap > medGap * 4.5 && firstLetterStep > 1) bestSeq = bestSeq.slice(1);
      if (bestSeq.length >= 3) {
        const lastGap = bestSeq[bestSeq.length - 1].line.y - bestSeq[bestSeq.length - 2].line.y;
        const lastStep = LETTERS.indexOf(bestSeq[bestSeq.length - 1].label) - LETTERS.indexOf(bestSeq[bestSeq.length - 2].label);
        if (lastGap > medGap * 4.5 && lastStep > 1) bestSeq = bestSeq.slice(0, -1);
      }
    }
  }

  return { kept: bestSeq, rejected: candidates.length - bestSeq.length };
}

interface GutterMetrics {
  greenRatio: number;
  greenConnected: boolean;
  redRatio: number;
  darkCenterFill: number;
  darkRingRatio: number;
  hasGreenCheck: boolean;
  greenCheckScore: number;
  hasRedX: boolean;
  isSelectedRadio: boolean;
}

/**
 * Inspects the mark gutter to the left of an option row (RGBA buffer) in a scale-aware way.
 * Strictly separates green checkmarks from red X marks, filled radio dots, and hollow radio rings.
 */
function inspectMarkGutter(
  rgba: Uint8ClampedArray,
  W: number,
  H: number,
  gx0: number,
  gy0: number,
  gx1: number,
  gy1: number,
  bg: [number, number, number],
  textStartX?: number,
): GutterMetrics {
  const x0 = Math.max(0, Math.floor(gx0));
  const y0 = Math.max(0, Math.floor(gy0));
  const x1 = Math.min(W, Math.ceil(gx1));
  const y1 = Math.min(H, Math.ceil(gy1));
  const gw = Math.max(1, x1 - x0);
  const gh = Math.max(1, y1 - y0);
  const area = gw * gh;

  let greenCount = 0;
  let greenMinX = x1;
  let greenMaxX = x0;
  let greenMinY = y1;
  let greenMaxY = y0;
  let redCount = 0;
  let darkCount = 0;

  // 2D prefix sum of radio-ink pixels strictly left of the option text start (translation- & scale-invariant)
  const radioLimitX = textStartX != null ? Math.max(x0, Math.min(x1, Math.floor(textStartX) - 1)) : x0 + Math.floor(gw * 0.8);
  const rw = Math.max(0, radioLimitX - x0);
  const radioGrid = rw > 0 ? new Int32Array((gh + 1) * (rw + 1)) : null;

  for (let y = y0; y < y1; y++) {
    const ry = y - y0 + 1;
    let rowSum = 0;
    for (let x = x0; x < x1; x++) {
      const idx = (y * W + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      // Vivid or muted green checkmark stroke (excludes pale row-tint background where g - r < 22)
      const isGreenStroke = g >= 85 && g - r >= 26 && g - b >= 20 && (r < 175 || g - r >= 40);
      if (isGreenStroke) {
        greenCount++;
        if (x < greenMinX) greenMinX = x;
        if (x > greenMaxX) greenMaxX = x;
        if (y < greenMinY) greenMinY = y;
        if (y > greenMaxY) greenMaxY = y;
      }

      // Red X / wrong mark
      const isRedStroke = r >= 130 && r - g >= 40 && r - b >= 40;
      if (isRedStroke) redCount++;

      // Neutral dark or blue radio ink (circle outline or filled dot)
      const bgDist = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]);
      const isNeutralDark = !isGreenStroke && !isRedStroke && bgDist > 120 && Math.max(r, g, b) < 170;
      if (isNeutralDark) darkCount++;

      if (radioGrid && x < radioLimitX) {
        const isRadioInk = isNeutralDark || (!isGreenStroke && !isRedStroke && b > 110 && b - r > 30);
        if (isRadioInk) rowSum++;
        const rx = x - x0 + 1;
        radioGrid[ry * (rw + 1) + rx] = radioGrid[(ry - 1) * (rw + 1) + rx] + rowSum;
      }
    }
  }

  // Sliding-window filled-disc detector: a filled radio dot has a solid dark/blue square core (side ~ 0.24 * gh, min 4px)
  // anywhere strictly left of the option text, whereas a hollow radio ring has a light interior (< 0.40 fill).
  let darkCenterFill = 0;
  if (radioGrid && rw >= 4 && gh >= 4) {
    const win = Math.max(4, Math.min(rw, gh, Math.round(gh * 0.24)));
    const winArea = win * win;
    const stride = rw + 1;
    for (let y = win; y <= gh; y++) {
      for (let x = win; x <= rw; x++) {
        const sum =
          radioGrid[y * stride + x] -
          radioGrid[(y - win) * stride + x] -
          radioGrid[y * stride + (x - win)] +
          radioGrid[(y - win) * stride + (x - win)];
        const fill = sum / winArea;
        if (fill > darkCenterFill) darkCenterFill = fill;
      }
    }
  }

  const greenRatio = greenCount / area;
  const redRatio = redCount / area;
  const darkRingRatio = darkCount / area;

  // A real green checkmark occupies a compact sub-box (not a solid full-height green banner)
  const gSpanW = greenCount > 0 ? greenMaxX - greenMinX + 1 : 0;
  const gSpanH = greenCount > 0 ? greenMaxY - greenMinY + 1 : 0;
  const greenDensityInSpan = gSpanW > 0 && gSpanH > 0 ? greenCount / (gSpanW * gSpanH) : 0;
  // A checkmark stroke fills roughly 12%–80% of its tight bounding box (thin diagonal V/check), not a 1px speck or a solid 98% rectangle
  const greenConnected = greenCount >= Math.max(6, Math.round(gh * 0.45)) && gSpanW >= 4 && gSpanH >= 4 && greenDensityInSpan >= 0.08 && greenDensityInSpan <= 0.92;
  const hasRedX = redCount >= Math.max(6, Math.round(gh * 0.45)) && redRatio >= 0.015;
  const hasGreenCheck = greenConnected && !hasRedX;
  const greenCheckScore = hasGreenCheck ? Math.min(1, 0.55 + Math.min(0.45, greenRatio * 6)) : 0;
  const isSelectedRadio = !hasGreenCheck && !hasRedX && darkCenterFill >= 0.65;

  return {
    greenRatio,
    greenConnected,
    redRatio,
    darkCenterFill,
    darkRingRatio,
    hasGreenCheck,
    greenCheckScore,
    hasRedX,
    isSelectedRadio,
  };
}

/** Detects a horizontal strike-through line drawn across the middle band of an option's text bbox. */
function detectStrikeThrough(rgba: Uint8ClampedArray, W: number, H: number, line: OcrLine, bg: [number, number, number]): boolean {
  const x0 = Math.max(0, Math.floor(line.x + line.w * 0.12));
  const x1 = Math.min(W, Math.ceil(line.x + line.w * 0.88));
  const midY0 = Math.max(0, Math.floor(line.y + line.h * 0.4));
  const midY1 = Math.min(H, Math.ceil(line.y + line.h * 0.62));
  const spanW = x1 - x0;
  if (spanW < 20 || midY1 <= midY0) return false;
  for (let y = midY0; y < midY1; y++) {
    let run = 0;
    let bestRun = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      const dist = Math.abs(rgba[i] - bg[0]) + Math.abs(rgba[i + 1] - bg[1]) + Math.abs(rgba[i + 2] - bg[2]);
      if (dist > 90) {
        run++;
        if (run > bestRun) bestRun = run;
      } else {
        run = 0;
      }
    }
    if (bestRun >= spanW * 0.72) return true;
  }
  return false;
}

function estimateBackground(rgba: Uint8ClampedArray, W: number, H: number): [number, number, number] {
  const hist = new Map<number, number>();
  const stepY = Math.max(1, Math.floor(H / 40));
  const stepX = Math.max(1, Math.floor(W / 40));
  for (let y = 0; y < H; y += stepY) {
    for (let x = 0; x < W; x += stepX) {
      const i = (y * W + x) * 4;
      const k = ((rgba[i] >> 4) << 8) | ((rgba[i + 1] >> 4) << 4) | (rgba[i + 2] >> 4);
      hist.set(k, (hist.get(k) ?? 0) + 1);
    }
  }
  const top = [...hist.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0xfff;
  return [((top >> 8) & 15) * 16 + 8, ((top >> 4) & 15) * 16 + 8, (top & 15) * 16 + 8];
}

/**
 * Full visual mark & option-row analysis from RGBA pixel buffer + OCR lines.
 * Also recovers a missing/corrupted checked row (like ENT p29 row E) if a green check sits at the exact
 * expected vertical pitch below the last recognized option row!
 */
export function analyzeVisualMarksFromPixels(
  rgba: Uint8ClampedArray,
  W: number,
  H: number,
  page: LocalOcrPage,
  opts: { pageNumber?: number; imageIndex?: number } = {},
): VisualMarkAnalysis {
  const template = detectLayoutTemplate(page);
  const scaleX = W / (page.width || W || 1);
  const scaleY = H / (page.height || H || 1);
  const bg = estimateBackground(rgba, W, H);

  const candidates = extractOptionRowCandidates(page);
  const { kept, rejected } = filterConsistentOptionRows(candidates, page);
  const rows: DetectedOptionRow[] = [];
  const mh = median(kept.map((c) => c.line.h)) || Math.max(12, page.height * 0.02);

  for (const c of kept) {
    const lx = c.line.x * scaleX;
    const ly = c.line.y * scaleY;
    const lw = c.line.w * scaleX;
    const lh = Math.max(8, c.line.h * scaleY);
    // Mark gutter sits immediately left of the option letter (width ~ 3.2× line height, also covering the first 1.2×lh for overlapping checkmarks)
    const gutterLeft = Math.max(0, lx - lh * 3.4);
    const gutterRight = Math.min(W, lx + lh * 1.1);
    const gutterTop = Math.max(0, ly - lh * 0.35);
    const gutterBot = Math.min(H, ly + lh * 1.35);

    const g = inspectMarkGutter(rgba, W, H, gutterLeft, gutterTop, gutterRight, gutterBot, bg, lx);
    const struck = detectStrikeThrough(rgba, W, H, { ...c.line, x: lx, y: ly, w: lw, h: lh }, bg);
    const hasGreen = g.hasGreenCheck || c.hasTextCheck;
    const score = g.hasGreenCheck ? g.greenCheckScore : c.hasTextCheck ? 0.9 : 0;

    rows.push({
      label: c.label,
      text: c.text,
      rawText: c.rawText,
      line: c.line,
      bbox: [lx / W, ly / H, Math.min(1, (lx + lw) / W), Math.min(1, (ly + lh) / H)],
      gutterBox: [gutterLeft / W, gutterTop / H, gutterRight / W, gutterBot / H],
      hasGreenCheck: hasGreen,
      greenCheckScore: score,
      hasRedX: g.hasRedX,
      isSelectedRadio: g.isSelectedRadio,
      isStruckThrough: struck,
      peerPercent: c.peerPercent,
    });
  }

  // ENT p29 / p140 recovery: if rows A..D were read, no green check was seen on A..D, and there is a
  // strong green checkmark at the exact predicted next-row vertical pitch (E) where OCR corrupted the letter!
  if (rows.length >= 2 && !rows.some((r) => r.hasGreenCheck)) {
    const gaps: number[] = [];
    for (let i = 1; i < rows.length; i++) {
      const step = LETTERS.indexOf(rows[i].label) - LETTERS.indexOf(rows[i - 1].label);
      if (step === 1) gaps.push((rows[i].line.y - rows[i - 1].line.y) * scaleY);
    }
    const pitch = median(gaps);
    const lastRow = rows[rows.length - 1];
    const nextIdx = LETTERS.indexOf(lastRow.label) + 1;
    if (pitch > 0 && nextIdx < LETTERS.length) {
      const predY = lastRow.line.y * scaleY + pitch;
      const predH = Math.max(8, lastRow.line.h * scaleY);
      const predX = lastRow.line.x * scaleX;
      if (predY + predH < H * 0.94) {
        const gLeft = Math.max(0, predX - predH * 3.4);
        const gRight = Math.min(W, predX + predH * 1.1);
        const gTop = Math.max(0, predY - predH * 0.45);
        const gBot = Math.min(H, predY + predH * 1.45);
        const probe = inspectMarkGutter(rgba, W, H, gLeft, gTop, gRight, gBot, bg, predX);
        if (probe.hasGreenCheck) {
          // Find any OCR line near predY to recover its text (with corrupted prefix stripped)
          const nearLine = page.lines.find((l) => Math.abs(l.y * scaleY - predY) <= predH * 0.8 && Math.abs(l.x * scaleX - predX) <= predH * 5);
          const nextLabel = LETTERS[nextIdx];
          const recoveredText = nearLine ? nearLine.t.replace(/^\s*[^A-Za-z0-9]*[A-J]?[.):]?\s*/, "").trim() : "";
          rows.push({
            label: nextLabel,
            text: recoveredText || nextLabel,
            rawText: nearLine?.t ?? nextLabel,
            line: nearLine ?? { t: nextLabel, x: lastRow.line.x, y: predY / scaleY, w: lastRow.line.w, h: lastRow.line.h },
            bbox: [predX / W, predY / H, Math.min(1, (predX + lastRow.line.w * scaleX) / W), Math.min(1, (predY + predH) / H)],
            gutterBox: [gLeft / W, gTop / H, gRight / W, gBot / H],
            hasGreenCheck: true,
            greenCheckScore: probe.greenCheckScore,
            hasRedX: false,
            isSelectedRadio: false,
            isStruckThrough: false,
            labelCorruptedByMark: true,
          });
        }
      }
    }
  }

  // Missing interior labels & clipped edges
  const missingInteriorLabels: string[] = [];
  if (rows.length >= 2) {
    const firstIdx = LETTERS.indexOf(rows[0].label);
    const lastIdx = LETTERS.indexOf(rows[rows.length - 1].label);
    const seen = new Set(rows.map((r) => r.label));
    for (let i = firstIdx; i <= lastIdx; i++) {
      if (!seen.has(LETTERS[i])) missingInteriorLabels.push(LETTERS[i]);
    }
  }
  const clippedTop = rows.length > 0 && (rows[0].label !== "A" || rows[0].line.y < mh * 1.5);
  const clippedBottom = rows.length > 0 && rows[rows.length - 1].line.y + rows[rows.length - 1].line.h > page.height * 0.9;

  // Build verified key evidence ONLY when green check is unambiguous
  const checkedRows = rows.filter((r) => r.hasGreenCheck && !r.hasRedX);
  const keyEvidence: KeyEvidence[] = [];
  const ambiguousMarks: string[] = [];
  if (checkedRows.length === 1) {
    const r = checkedRows[0];
    keyEvidence.push({
      letter: r.label,
      source: "visual-check",
      verified: true,
      page: opts.pageNumber,
      imageIndex: opts.imageIndex,
      cropBbox: r.gutterBox,
      optionText: r.text,
      confidence: r.greenCheckScore,
      reason: r.labelCorruptedByMark
        ? `green check matched at predicted row ${r.label} (OCR label obscured by mark)`
        : `green check matched to verified row ${r.label}`,
    });
  } else if (checkedRows.length > 1) {
    ambiguousMarks.push(`Multiple green checkmarks detected on rows ${checkedRows.map((r) => r.label).join(", ")}`);
  }

  return {
    template,
    rows,
    keyEvidence,
    ambiguousMarks,
    missingInteriorLabels,
    clippedTop,
    clippedBottom,
    spuriousRejected: rejected,
  };
}
