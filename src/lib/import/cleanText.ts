// Cleans text pulled out of question-bank PDFs before parsing: markdown/HTML from extractors,
// icon-font junk from printed web pages (toolbar buttons read as "r n", "<", "L J"), watermark URLs,
// OCR-mangled "Question Id" lines, and words glued together because the PDF had no space characters.

const OPTION_LINE = /^\s*(?:[✓✔✗✘✕×]\s*)?(?:(?:[0Oo©®@]\.?|\(\)|\[\])\s+)?\(?[A-J]\s*[.):]/;
const CLINICAL_SHORT = /^(?:[A-Za-z]{1,4}\d?[+-]|[<>≤≥±]\s*\d+(?:\.\d+)?%?|[↑↓↔↗↘]+|[+-]\d+(?:\.\d+)?|p[HO]\d?|CO2|O2|PaO2|PaCO2|HCO3-?|FiO2|SpO2|SaO2)$/i;
const UI_GLUED = /\b(end\s*block|suspend|lab\s*values|full\s*screen|text\s*zoom|reverse\s*colou?r|previous|next|mark|tutor|timed|calculator|notes|feedback|settings|tutorial)\b/gi;

/** Removes markdown/HTML formatting that extractors add (keeps the words). */
export function stripFormatting(text: string): string {
  return text
    .replace(/<\/?(sup|sub)[^>]*>/gi, " ") // superscripts/subscripts are separate words in these prints
    .replace(/<\/?(b|i|u|em|strong|span|br|p|div)[^>]*>/gi, (m) => (/^<br/i.test(m) ? "\n" : ""))
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\*\*|__/g, "")
    .replace(/(^|\s)\*(\S[^*\n]*\S|\S)\*(?=\s|$)/g, "$1$2")
    .replace(/\\([<>!*_#[\]()`|.\-+])/g, "$1")
    .replace(/[-]/g, "") // icon-font glyphs (Font Awesome etc.)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "");
}

const MD_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;

/** True for lines that are leftovers of toolbar icons / page chrome rather than question content. */
export function isJunkLine(line: string): boolean {
  const l = line.trim();
  if (!l) return false;
  if (/^```/.test(l)) return false; // fenced code / flowchart markers
  if (MD_TABLE_SEP.test(l) || (/^\|/.test(l) && /\|$/.test(l) && l.split("|").length >= 3)) return false; // real Markdown table rows
  if (OPTION_LINE.test(l)) return false;
  if (CLINICAL_SHORT.test(l)) return false; // ions (Ca2+, HCO3-), directional arrows (↑, ↓), lab inequalities (<7.35, >45)
  if (/^\d{1,3}\s*[.):\-–=]?\s*\(?[A-J]\)?$/.test(l)) return false; // answer-key row "12. C"
  if (/^[A-Z][a-z]{2}\s+\d{1,2},\s*\d{4}\s+\d{1,2}:\d{2}/.test(l)) return true; // print timestamp "Apr 01, 2021 11:58 PM EDT"
  if (/^copyright\b|©\s*(uworld|amboss|nbme)|all rights reserved/i.test(l)) return true;
  if (/^\d{1,3}\s*mins?,?\s*\d{1,2}\s*secs?$/i.test(l)) return true; // "05 mins, 38 secs" (time spent)
  // UWorld answered-screen stats bar: "Correct", "59% Answered correctly", "02 mins Time Spent", "Last Updated…"
  if (/^(?:correct|incorrect|omitted)$/i.test(l)) return true;
  if (/^(?:\d{1,3}\s*%\s*)?answered correctly$/i.test(l) || /^\d{1,3}\s*%$/.test(l)) return true;
  if (/^(?:\d{1,3}\s*(?:mins?|secs?)[,\s]*)*time spent$/i.test(l) || /^\d{1,3}\s*mins?$/i.test(l)) return true;
  if (/^(?:last updated|version)\b.{0,30}$/i.test(l)) return true;
  const compact = l.replace(/\s+/g, "");
  if (/^(https?:\/\/|www\.)\S+$/i.test(compact) || /\bt\.me\/|telegram|@usmle/i.test(compact)) return true; // watermarks
  const alnum = (l.match(/[A-Za-z0-9]/g) ?? []).length;
  // a row of single characters / symbols ("L J © i =*") — icons read as letters; key rows "1 C 2 D" have digits
  const toks = l.split(/\s+/);
  if (toks.length >= 3 && toks.every((t) => t.length <= 2) && !/\d/.test(l) && !toks.every((t) => /^[↑↓↔+-]+$/.test(t))) return true;
  if (alnum <= 2) {
    // "r n", "<", "L J", "© i", "=*", a stray "O" — but keep "pH", "IV", "K+" and a bare option letter "A".
    if (/[^\w\s%+.\/-]/.test(l) || /\s/.test(l) || l.length === 0) return true;
    if (/^[A-Za-z]{1,2}[+-]$/.test(l)) return false; // ions: K+, Cl-
    if (alnum === 1 && !/^[A-J]$/.test(l)) return true;
    return /^[^A-Za-z0-9]/.test(l);
  }
  if (l.length <= 6 && /[^\w\s%.,/+-]/.test(l) && !/^\d/.test(l)) return true; // "CEA)", "i§!" (keep Ca2+, Mg2+, Fe3+)
  // a row made only of app buttons ("Suspend EndBlock", "P' Mark")
  const rest = l.replace(UI_GLUED, "").replace(/[^A-Za-z0-9]/g, "");
  if (rest.length <= 2 && rest.length < alnum) return true;
  return false;
}

/** Normalises OCR variants of "Question Id: 12345" ("Question W:", "Question 1d", "QuestionId"). */
function fixQuestionId(line: string): string {
  return line.replace(/^\s*question\s*(?:id|1d|ld|i\.d\.?|w|lD|1D|Io|i0)\s*[:;#.]?\s*(\d{3,8})\b/i, "Question Id: $1");
}

/**
 * Removes line numbers printed down the page margin (1, 2, 3 … 27 on every page — added by some PDF
 * printers/readers). They hide every marker the parser relies on ("Item 1 of 40", "A.", "Question Id").
 * Only applied to a page when most of its lines start with a small number and the numbers count up.
 */
export function stripMarginLineNumbers(text: string): string {
  return text
    .split(/(?=^\[PDF page \d+\]$)/m)
    .map((seg) => {
      const lines = seg.split("\n");
      const body = lines.filter((l) => l.trim() && !/^\[PDF page \d+\]$/.test(l.trim()));
      const nums: number[] = [];
      for (const l of body) {
        const m = l.match(/^\s*(\d{1,3})(?:\s+|$)/);
        if (m && !/^\s*\d{1,3}\s*[.):]/.test(l)) nums.push(Number(m[1]));
      }
      if (nums.length < 6 || nums.length < body.length * 0.5) return seg;
      let up = 0;
      for (let i = 1; i < nums.length; i++) if (nums[i] === nums[i - 1] + 1 || (nums[i] === 1 && nums[i - 1] > 1)) up++;
      if (up < (nums.length - 1) * 0.6) return seg;
      return lines
        .map((l) => (/^\[PDF page \d+\]$/.test(l.trim()) ? l : l.replace(/^\s*\d{1,3}(?:\s+|$)/, "")))
        .join("\n");
    })
    .join("");
}

/**
 * OCR / layout extractors sometimes collapse a whole screenshot page into one line or fake table rows:
 * "ee 10 11 12 … 27 Item 2 of 40 a V Mark Question id: 1355 Next … Biochemists working for…".
 * Put item headers and question ids back on their own lines, drop inline runs of margin numbers,
 * and flatten collapsed OCR pipe rows (while keeping genuine Markdown tables intact).
 */
export function unflattenOcr(text: string): string {
  const rawLines = text.split("\n");
  // Identify genuine Markdown table blocks (contiguous pipe lines containing a | --- | separator without OCR chrome)
  const realTableLines = new Set<number>();
  let idx = 0;
  while (idx < rawLines.length) {
    if (/^\s*\|/.test(rawLines[idx])) {
      let end = idx;
      while (end < rawLines.length && /^\s*\|/.test(rawLines[end])) end++;
      const block = rawLines.slice(idx, end);
      const hasSep = block.some((b) => MD_TABLE_SEP.test(b));
      const hasCollapsedChrome = block.some((b) => /\bitem\s*\d+\s*of\s*\d+\b|\bquestion\s*(?:id|1d|ld|w)\b/i.test(b));
      if (hasSep && block.length >= 2 && !hasCollapsedChrome) {
        for (let k = idx; k < end; k++) realTableLines.add(k);
      }
      idx = end;
    } else {
      idx++;
    }
  }

  return rawLines
    .map((l, i) => {
      if (realTableLines.has(i)) return l;
      let x = l;
      if (/^\s*\|/.test(x)) x = x.replace(/\|\s*-{3,}\s*/g, " ").replace(/\|/g, " ");
      // 5+ consecutive counting numbers inside a line = a margin column read sideways
      x = x.replace(/(?:^|\s)((?:\d{1,2}\s+(?:[^\w\s]\s+)?){4,}\d{1,2})(?=\s|$)/g, (m, run: string) => {
        const nums = run.split(/\s+/).filter((t) => /^\d+$/.test(t)).map(Number);
        let up = 0;
        for (let k = 1; k < nums.length; k++) if (nums[k] === nums[k - 1] + 1) up++;
        return up >= nums.length - 2 ? " " : m;
      });
      return x;
    })
    .join("\n")
    .replace(/[ \t]+(?=item\s*\d{1,3}\s*of\s*\d{1,3}\b)/gi, "\n")
    .replace(/\bitem\s*(\d{1,3})\s*of\s*(\d{1,3})\b/gi, "Item $1 of $2")
    .replace(/(Item \d{1,3} of \d{1,3})(?:[ \t]+[^\w\s]{0,2}\w{0,2}[^\w\s]{0,2})+[ \t]*$/gm, "$1") // "Item 1 of 1 r n —"
    .replace(/[ \t]+(?=question\s*(?:id|1d|ld|w)\s*[:;#.]?\s*\d{3,8}\b)/gi, "\n")
    .replace(/(\bquestion\s*(?:id|1d|ld|w)\s*[:;#.]?\s*\d{3,8})[ \t]+/gi, "$1\n")
    .replace(/\(\s*choices?\s*([A-J](?:\s*(?:,|and|&)\s*[A-J])*)\s*\)/gi, (_m, l: string) => `(Choice${/[,&]|and/i.test(l) ? "s" : ""} ${l.replace(/\s+/g, " ").trim()})`)
    .replace(/\beducational\s*objective\b/gi, "Educational objective");
}

export function cleanExtractedText(raw: string): string {
  const lines = stripFormatting(unflattenOcr(stripMarginLineNumbers(raw.replace(/\r\n?/g, "\n")))).split("\n");
  const out: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line.trim());
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (isJunkLine(line)) continue;
    out.push(fixQuestionId(line));
  }
  return out
    .join("\n")
    .replace(/ +\n/g, "\n")
    .replace(/\n+[ \t]*([,.;:])(?=\s)/g, "$1") // ", which…" pushed onto its own line
    .replace(/\n{3,}/g, "\n\n")
    .replace(/ +([,.;:!?)])/g, "$1") // "sphingomyelinase ," → "sphingomyelinase,"
    .trim();
}

// ---------------------------------------------------------------------------------------------
// Glued words ("Glycogenstoragediseasescausedefective…")

/** A token that is probably several words without spaces. */
export function isGluedToken(t: string): boolean {
  if (t.length < 16 || /:\/\/|www\./i.test(t)) return false;
  const letters = (t.match(/[A-Za-z]/g) ?? []).length;
  return letters / t.length > 0.85 && /[a-z]{14,}/.test(t);
}

// Short, very common words that may not appear spaced elsewhere in a small document.
const COMMON = `a an the of and or in on at to by for with from as is are was were be been being can may might will would should
not no nor but if than then that this these those which who whom whose what when where why how it its into onto over under
due both each either other such only also most more less least very there their they them he she his her him patient patients
cause causes caused causing result results resulting lead leads leading include includes including occur occurs seen
use used increase increased decrease decreased deficiency disease diseases syndrome feature features finding findings
treatment therapy risk associated characterized presentation present presents typically usually commonly often`.split(/\s+/);

/** Builds a vocabulary (word → count) from correctly spaced words in the same document. */
export function buildVocabulary(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const w of text.toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g) ?? []) {
    if (w.length > 30) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  // Short words are trusted as-is; long ones only if they aren't themselves glued runs of short words
  // ("glycogenintheliverand" must not become a "word").
  const base = new Map<string, number>();
  for (const [w, c] of counts) if (w.length < 12) base.set(w, c);
  for (const w of COMMON) base.set(w, (base.get(w) ?? 0) + 3);
  const vocab = new Map(base);
  for (const [w, c] of counts) {
    if (w.length < 12) continue;
    if (c >= 2 || !segmentGlued(w, base)) vocab.set(w, c);
  }
  return vocab;
}

/**
 * Splits a glued token into known words (dynamic programming: fewest words, then most frequent).
 * Returns null unless the WHOLE token is covered by known words — never guesses.
 */
export function segmentGlued(token: string, vocab: Map<string, number>): string | null {
  const m = token.match(/^([^A-Za-z]*)([A-Za-z][A-Za-z'-]*[A-Za-z])([^A-Za-z]*)$/);
  if (!m) return null;
  const [, pre, core, post] = m;
  const s = core.toLowerCase();
  const n = s.length;
  type Cell = { words: number; score: number; prev: number } | null;
  const best: Cell[] = new Array(n + 1).fill(null);
  best[0] = { words: 0, score: 0, prev: -1 };
  for (let i = 1; i <= n; i++) {
    for (let j = Math.max(0, i - 22); j < i; j++) {
      if (!best[j]) continue;
      const w = s.slice(j, i);
      const c = vocab.get(w);
      if (!c) continue;
      if (w.length === 1 && w !== "a") continue;
      const cand = { words: best[j]!.words + 1, score: best[j]!.score + Math.log(1 + c), prev: j };
      const cur = best[i];
      if (!cur || cand.words < cur.words || (cand.words === cur.words && cand.score > cur.score)) best[i] = cand;
    }
  }
  if (!best[n] || best[n]!.words < 2) return null;
  const cuts: number[] = [];
  for (let i = n; i > 0; i = best[i]!.prev) cuts.unshift(i);
  let at = 0;
  const words = cuts.map((c) => {
    const w = core.slice(at, c); // keep original capitalisation
    at = c;
    return w;
  });
  return pre + words.join(" ") + post;
}

/** Re-spaces glued words using the document's own vocabulary. Returns the text and the tokens it couldn't fix. */
export function deglueText(text: string, vocab: Map<string, number>): { text: string; unresolved: string[] } {
  const unresolved = new Set<string>();
  const known = (w: string) => (vocab.get(w.toLowerCase().replace(/[^a-z-]/g, "")) ?? 0) >= 2;
  // Shorter runs ("deficiencyof", "lacticacidosis,") are only split on lines that clearly have glued words,
  // so an uncommon real word in normal text is never broken up.
  const fixed = text.split("\n").map((line) => {
    const lineIsGlued = line.split(/\s+/).some(isGluedToken);
    if (!lineIsGlued) return line;
    return line.replace(/\S+/g, (tok) => {
      if (isGluedToken(tok)) return fixToken(tok);
      const core = tok.replace(/[^A-Za-z]/g, "");
      if (core.length >= 8 && !known(tok)) return segmentGlued(tok, vocab) ?? tok;
      return tok;
    });
  }).join("\n");
  return { text: fixed, unresolved: [...unresolved] };

  function fixToken(tok: string): string {
    // "glycogenintheliverand/or", "musclefatigue/cramping": split around slashes, fix each side
    const parts = tok.split("/");
    let ok = true;
    const out = parts.map((part) => {
      const core = part.toLowerCase().replace(/[^a-z-]/g, "");
      if (core.length < 8 || vocab.has(core)) return part;
      const seg = segmentGlued(part, vocab);
      if (seg) return seg;
      if (/[a-z]{12,}/.test(part)) ok = false;
      return part;
    });
    if (!ok) unresolved.add(tok);
    return out.join("/");
  }
}

/** Applies AI-supplied fixes, accepting only those that keep exactly the same letters. */
export function applySpacingFixes(text: string, fixes: Record<string, string>): string {
  const safe = Object.entries(fixes).filter(([k, v]) => typeof v === "string" && v.replace(/\s+/g, "") === k.replace(/\s+/g, "") && v.includes(" "));
  if (!safe.length) return text;
  const map = new Map(safe);
  return text.replace(/\S+/g, (tok) => map.get(tok) ?? tok);
}

/** Full local clean-up for an extracted question document. */
export function prepareExtractedText(raw: string): { text: string; unresolved: string[] } {
  const cleaned = cleanExtractedText(raw);
  return deglueText(cleaned, buildVocabulary(cleaned));
}
