// Understands what an online image search is asking for, and puts the pictures that show it first.
// Pure functions, so the whole thing can be tested without a network.

import type { MediaKind } from "../types";
import { CONCEPTS } from "./semantic";
import type { OnlineImageHit } from "./onlineSearch";

export interface SearchPlan {
  /** What to look for, with abbreviations written out: "MI ecg" → "myocardial infarction ecg" */
  text: string;
  /** The subject alone, without words for the kind of picture */
  subject: string;
  words: string[];
  /** Another name for the same thing: "butterfly rash lupus" is "malar rash" */
  alsoWords?: string[];
  /** The kind of picture wanted, from the chosen category or from words like "x-ray" */
  kind?: MediaKind;
}

const FILLER = /\b(?:show me|what does|looks? like|(?:pictures?|photos?|photographs?|images?|examples?|figures?) (?:of|showing)|pictures?|photos?|images?|an?|the|of|with|in|on|and|from|for)\b/gi;

/** Words that ask for a kind of picture, and the words such pictures are described with on Wikimedia Commons */
const KINDS: { kind: MediaKind; asks: RegExp; described: string[] }[] = [
  { kind: "ecg", asks: /\b(?:ecg|ekg|electrocardiogra(?:m|phy)|rhythm strip)\b/gi, described: ["ECG", "electrocardiogram"] },
  { kind: "radiology", asks: /\b(?:chest )?(?:x-?rays?|radiographs?|radiology|cxr)\b|\b(?:ct|mri|ultrasound|angiogra(?:m|phy))(?: scans?)?\b/gi, described: ['"x-ray"', "CT", "MRI", "ultrasound"] },
  { kind: "histology", asks: /\b(?:histolog(?:y|ical)|histopatholog(?:y|ical)|biops(?:y|ies)|micrographs?|h&e|em|electron microscopy)\b/gi, described: ["histopathology", "micrograph", "biopsy"] },
  { kind: "microbiology", asks: /\b(?:gram stain|smears?|culture|microbiology|microscopy)\b/gi, described: ["microscopy", "stain", "smear", "culture"] },
  { kind: "pathology", asks: /\b(?:gross(?: patholog(?:y|ical))?|autopsy|specimens?)\b/gi, described: ['"gross pathology"', "specimen", "autopsy"] },
  { kind: "dermatology", asks: /\b(?:dermatology|clinical photo)\b/gi, described: ["skin", "rash", "lesion"] },
  { kind: "diagram", asks: /\b(?:diagrams?|schematics?|illustrations?|drawings?|flowcharts?)\b/gi, described: ["diagram", "anatomy", "illustration"] },
];

const WORDS_NOT_ABBREVIATIONS = new Set(["ALL", "ETC", "MEN", "CT", "EM"]);
let written: Map<string, string> | undefined;
/** MI → myocardial infarction, using the app's own synonym list */
function writtenOut(word: string): string {
  if (word === "EM") return "electron microscopy";
  if (!written) {
    written = new Map();
    for (const { terms } of CONCEPTS) {
      const full = terms.find((t) => !/^[A-Z0-9]{2,6}$/.test(t));
      for (const t of terms) if (full && /^[A-Z][A-Z0-9]{1,5}$/.test(t) && !WORDS_NOT_ABBREVIATIONS.has(t) && !written.has(t)) written.set(t, full);
    }
  }
  return written.get(word.toUpperCase()) ?? word;
}

export function planSearch(query: string, wanted?: MediaKind): SearchPlan {
  const text = query
    .replace(/[“”"?!]/g, " ")
    .replace(FILLER, " ")
    .trim()
    .split(/\s+/)
    .map(writtenOut)
    .join(" ");
  const asked = KINDS.find(({ asks }) => text.search(asks) >= 0);
  const subject = KINDS.reduce((s, { asks }) => s.replace(asks, " "), text).replace(/\s+/g, " ").trim() || text;
  return { text: text || query.trim(), subject: subject || query.trim(), words: wordsIn(subject || query), kind: wanted ?? asked?.kind };
}

/** Commons needs every word of a search to match, so each way of describing the picture is offered as an alternative. */
export function commonsSearches({ text, subject, kind }: SearchPlan): string[] {
  // Scanned books, newsletters and slides fill the results otherwise.
  const only = 'filetype:bitmap|drawing -PDB -crystallography -"ribbon diagram" -"crystal structure" -"skeletal formula"';
  const described = KINDS.find((k) => k.kind === kind)?.described;
  const alternatives = [...(text === subject ? [] : [text]), ...(described ?? []).map((d) => `${subject} ${d}`)];
  return [`${subject} ${only}`, ...(alternatives.length ? [`${alternatives.join(" OR ")} ${only}`] : [])];
}

const TOPIC_KINDS: [RegExp, MediaKind][] = [
  [/electrocardiogra|\becgs?\b|ecgpedia/, "ecg"],
  [/x-rays? |x-ray images|ct images|ct scans|computed tomograph|\bmri\b|magnetic resonance|radiolog|radiograph|ultraso|angiogra|echocardiogra/, "radiology"],
  // Photographs are filed under "illustrations of psoriasis" too, so that word alone says nothing.
  [/svg diagrams|smart-servier|blausen|openstax|anatomical (?:diagrams|illustrations)/, "diagram"],
  [/gram stain|gram-(?:positive|negative)|bacteri|mycolog|fungi|parasit|plasmodium|blood smears/, "microbiology"],
  [/histopatholog|histolog|micrographs|cytopatholog|immunohistochem/, "histology"],
  [/gross pathology|macropatholog/, "pathology"],
  [/dermatolog|skin (?:disease|lesion|condition)|rashes/, "dermatology"],
];
/** The kind of picture, from the categories volunteers have filed it under */
export const kindFromTopics = (topics: string): MediaKind | undefined => TOPIC_KINDS.find(([re]) => re.test(topics.toLowerCase()))?.[1];

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const wordsIn = (text: string) => [...new Set(plain(text).split(" ").filter((w) => w.length > 1 || /\d/.test(w)))];

/** Share of the words found in a text, allowing for plurals and endings (pneumothorax, pneumothoraces) */
function share(words: string[], text: string): number {
  if (!words.length) return 0;
  const said = plain(text).split(" ");
  return words.filter((w) => said.some((s) => s === w || (w.length > 4 && s.startsWith(w.slice(0, Math.max(4, w.length - 2)))))).length / words.length;
}

const LANGUAGE = /[\s_-](?:ar|az|bg|bs|ca|cs|cy|da|de|el|eo|es|et|eu|fa|fi|fr|gl|he|hi|hr|hu|hy|id|it|ja|ka|kk|ko|lt|lv|mk|ms|nb|nl|nn|no|pl|pt|ro|ru|sk|sl|sq|sr|sv|ta|te|th|tr|uk|vi|zh)(?:-[a-z]{2,4})?$/i;
export const notEnglish = (h: Pick<OnlineImageHit, "title" | "description">) => LANGUAGE.test(h.title) || /[\u0370-\u03ff\u0400-\u04FF\u0590-\u05ff\u0600-\u06FF\u0900-\u097f\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]{3}|[ąčćęłńśźżäöüßñçãõ]/i.test(h.title);
/** Pages of old books scanned by the thousand: "Studies in cardiac pathology (1911) (14757850846)" */
const SCANNED_PAGE = /\(1[6-9]\d\d\)|\(\d{9,}\)|\bIA [a-z0-9]{6,}|internet archive|\bvol(?:ume)?\.? \d+|, 1[6-9]\d\d\b/i;

const ANIMALS = /\b(?:horses?|equine|canine|dogs?|cats?|feline|bovine|cattle|mouse|mice|murine|rats?|porcine|zebrafish|veterinary)\b/i;
/** Fungi and plants photographed in the wild share their names with what they cause */
const WILDLIFE = /inaturalist|flora of|fungi of|nature of|naturalis|mushroom observer/i;

/** Pictures 1, 2, 3 … of one set, or one diagram in many languages, count as the same thing. */
const series = (title: string) => plain(title.replace(LANGUAGE, "")).replace(/\d+(?:jpe?g|png)?|\b(?:very |extremely )?(?:high|low|intermed(?:iate)?) mag\b/g, "").replace(/\s+/g, " ").trim();

/** Both are seen down a microscope, and a smear or biopsy is often filed as the other. */
const alike = (a?: MediaKind, b?: MediaKind) => (a === "histology" && b === "microbiology") || (a === "microbiology" && b === "histology");

export interface RankedHits {
  hits: OnlineImageHit[];
  /** False when a kind was asked for but nothing of that kind turned up */
  rightKind: boolean;
}

export function rankForSearch(found: OnlineImageHit[], plan: SearchPlan): RankedHits {
  const byFile = new Map<string, OnlineImageHit>();
  for (const h of found) {
    // The same file can come from the search and from an article; the article adds a caption.
    const same = byFile.get(h.pageUrl + h.fullUrl);
    if (!same || (h.article && !same.article)) byFile.set(h.pageUrl + h.fullUrl, { ...h, position: Math.min(h.position ?? 40, same?.position ?? 40) });
  }
  // The other name has to be in the title. In a description it may only be a comparison: dermatomyositis is filed
  // under "malar rash" too, and must not turn up as lupus.
  const matched = (title: string, rest = "") => Math.max(share(plan.words, `${title} ${rest}`), 0.8 * share(plan.alsoWords ?? [], title));
  const scored = [...byFile.values()].flatMap((hit) => {
    const inTitle = matched(hit.title);
    const anywhere = matched(hit.title, `${hit.description} ${hit.topics ?? ""}`);
    // The article Wikipedia puts first is about the topic, even when it goes by another name.
    const onTopic = !!hit.article && (hit.leading || matched(hit.article) >= 0.5);
    if (anywhere < 0.5 && !onTopic) return [];
    let score = inTitle * 7 + anywhere * 6 + 3 * (1 - (hit.position ?? 40) / 40);
    if (hit.article) score += onTopic ? 5 : 2;
    if (/openstax|servier|cdc phil|blausen/i.test(hit.attribution)) score += 1.5;
    if (hit.praised) score += 2;
    if (notEnglish(hit)) score -= 5;
    if (SCANNED_PAGE.test(`${hit.title} ${hit.description}`)) score -= 7;
    if (ANIMALS.test(`${hit.title} ${hit.description}`) && !ANIMALS.test(plan.text)) score -= 5;
    if (WILDLIFE.test(hit.topics ?? "")) score -= 9;
    // "psoriasis plaque hand": a picture showing all of it beats one showing psoriasis.
    if (plan.text !== plan.subject) score += 2 * share(wordsIn(plan.text), `${hit.title} ${hit.description} ${hit.topics ?? ""}`);
    // Photographs of skin rarely say they are photographs of skin.
    const right = !plan.kind || hit.knownKind === plan.kind || (plan.kind === "dermatology" && !hit.knownKind);
    const near = right || !hit.knownKind || alike(plan.kind, hit.knownKind);
    if (plan.kind) score += right ? 6 : alike(plan.kind, hit.knownKind) ? 4 : near ? 0 : -6;
    return [{ hit, score, right, near }];
  });
  scored.sort((a, b) => b.score - a.score);
  const seen = new Map<string, number>();
  for (const s of scored) {
    const key = series(s.hit.title);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n > 2) s.score -= 8;
  }
  scored.sort((a, b) => b.score - a.score);
  // Enough of the kind asked for: leave the plainly different ones out. A few: they lead. None: say so.
  const near = scored.filter((s) => s.near);
  const list = scored.filter((s) => s.right).length >= 6 ? near : scored;
  return { hits: list.filter((s) => s.score > 0).slice(0, 60).map((s) => s.hit), rightKind: near.length > 0 };
}
