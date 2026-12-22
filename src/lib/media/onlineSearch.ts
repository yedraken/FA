// Free online medical image search: Wikimedia Commons (including SVG→PNG textbook diagrams & CDC PHIL), the pictures
// Wikipedia's own article on the topic uses, Wellcome Collection, and NIH/NLM Open-i. onlineRank.ts puts them in order.

import { imageAiConfig } from "../ai/client";
import { fetchImageAsDataUrl, getText } from "../ai/transport";
import type { MediaItem, MediaKind, MediaOrigin, OrganSystem } from "../types";
import { defaultBlindedCaption, downscaleDataUrl, getMedia, newMediaId, normalizeTags, saveMedia, triageImageForQuestion } from "./reservoir";
import { conceptKey, isBlockedByFeedback } from "./imageFeedback";
import { commonsSearches, kindFromTopics, notEnglish, planSearch, rankForSearch, wordsIn, type SearchPlan } from "./onlineRank";

export type OnlineSearchCategory =
  | "all"
  | "diagrams"
  | "wellcome"
  | "histology"
  | "radiology"
  | "ecg"
  | "dermatology"
  | "microbiology"
  | "pathology";

export const ONLINE_CATEGORIES: { id: OnlineSearchCategory; label: string; kind: MediaKind }[] = [
  { id: "all", label: "All Medical", kind: "other" },
  { id: "diagrams", label: "Diagrams & Anatomy", kind: "diagram" },
  { id: "wellcome", label: "Wellcome Medical", kind: "other" },
  { id: "histology", label: "Histology", kind: "histology" },
  { id: "radiology", label: "Radiology", kind: "radiology" },
  { id: "ecg", label: "ECG", kind: "ecg" },
  { id: "dermatology", label: "Derm / Clinical", kind: "dermatology" },
  { id: "microbiology", label: "Micro / Smears", kind: "microbiology" },
  { id: "pathology", label: "Gross Path", kind: "pathology" },
];

export type OnlineImageSource = "wikimedia" | "wellcome" | "openi";

export const ONLINE_SOURCE_LABELS: Record<OnlineImageSource, string> = {
  wikimedia: "Wikimedia Commons",
  wellcome: "Wellcome Collection",
  openi: "NIH Open-i",
};

export interface OnlineImageHit {
  id: string;
  source: OnlineImageSource;
  title: string;
  thumbUrl: string;
  fullUrl: string;
  pageUrl: string;
  description: string;
  attribution: string;
  license: string;
  suggestedKind: MediaKind;
  suggestedCaption: string;
  width?: number;
  height?: number;
  /** Place in its own source's results, best first */
  position?: number;
  /** Commons categories the file is in, such as "CT images of pneumothorax" */
  topics?: string;
  /** Wikipedia article that uses the picture */
  article?: string;
  /** From the article Wikipedia puts first for the search */
  leading?: boolean;
  /** Voted a featured, quality or valued image */
  praised?: boolean;
  /** Set only when the title, description or categories say what kind of picture it is */
  knownKind?: MediaKind;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function inferKindFromText(text: string, fallback: MediaKind): MediaKind {
  const s = text.toLowerCase();
  if (/ecg|ekg|electrocardiogram|rhythm strip/.test(s)) return "ecg";
  if (/histolog|biopsy|h&e|micrograph|stained section|glomerul|epitheli|photomicrograph/.test(s)) return "histology";
  if (/x-ray|radiograph|ct scan|mri|ultrasound|echocardiogram|angiogram|tomograph/.test(s)) return "radiology";
  if (/gram stain|smear|acid-fast|hyphae|protozoa|parasite|bacteri|fungi|electron micrograph|microscop/.test(s)) return "microbiology";
  if (/rash|erythema|dermat|lesion|plaque|vesicle|macule|fundus|retina|clinical photograph/.test(s)) return "dermatology";
  if (/gross|autopsy|resected|specimen|macroscopic/.test(s)) return "pathology";
  if (/diagram|schematic|anatomy|anatomical|physiology|illustration|pathway|cross[- ]section|openstax|servier/.test(s)) return "diagram";
  return fallback;
}

/** What the file's own words say it is, or undefined when they don't */
function kindOf(text: string, topics = "", isSvg = false): MediaKind | undefined {
  if (isSvg) return /ecg|ekg|electrocardiogram/i.test(text) ? "ecg" : "diagram";
  const said = kindFromTopics(topics) ?? inferKindFromText(text, "other");
  return said === "other" ? undefined : said;
}

/**
 * Filters out non-clinical Wikimedia/scientific junk that is useless for medical exam questions:
 * 3D PDB protein crystal structures / ribbon diagrams, PyMOL renders, raw chemical skeletal formulas,
 * logos, portraits, buildings, maps, etc.
 */
const NON_CLINICAL_JUNK_RE =
  /\b(pdb|rcsb|protein structure|ribbon diagram|crystal structure|3d structure|pymol|chimerax|alphafold|ball[- ]and[- ]stick|space[- ]filling|molecular model|cryo[- ]?em|x[- ]ray crystallography|homodimer|heterodimer|quaternary structure|tertiary structure|polypeptide chain|skeletal formula|chemical structure|structural formula|lewis structure|conformational|enantiomer|molecular formula|icon|logo|flag|symbol|commons[- ]logo|wiki|portrait|headshot|hospital building|coat of arms|wordmark|signature|autograph|book cover|map of)\b/i;
const PDB_ID_TITLE_RE = /(?:^|\b)(?:protein\s+[a-z0-9]+\s+pdb|pdb\s+[1-9][a-z0-9]{3}|[1-9][a-z0-9]{3}\s+(?:crystal|ribbon|structure|complex|protein))\b/i;

/**
 * Wellcome Collection contains both 100,000+ modern clinical/biomedical images AND historical archival items
 * (18th-century caricatures, satirical etchings, portraits, book title pages, advertisements, buildings).
 * Filter out non-medical archival items so search results stay focused on clinical & anatomical visuals.
 */
const WELLCOME_NON_CLINICAL_RE =
  /\b(caricature|satire|satirical|cartoon|title[- ]page|frontispiece|advertisement|broadside|playbill|letter from|manuscript|street scene|exterior view|facade|statue of|bust of|medal|coin|postage stamp|ticket|certificate|diploma|menu|recipe book|cookbook|almanac|astrolog|horoscope|tarot|allegory|allegorical|leaflet|3d printed|botanical|flowers?|herbal|woodcut portrait|mezzotint portrait|engraved portrait|oil painting of|photograph of a building|exterior of .* hospital)\b/i;

export function isNonClinicalJunkImage(title: string, description = ""): boolean {
  const hay = `${title} ${description}`;
  return NON_CLINICAL_JUNK_RE.test(hay) || PDB_ID_TITLE_RE.test(hay);
}

export function isWellcomeNonClinical(title: string, description = ""): boolean {
  const hay = `${title} ${description}`;
  return isNonClinicalJunkImage(title, description) || WELLCOME_NON_CLINICAL_RE.test(hay);
}

export function parseWikimediaResponse(rawJson: unknown, category: OnlineSearchCategory = "all"): OnlineImageHit[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const pages = ((rawJson as { query?: { pages?: Record<string, unknown> } }).query?.pages) ?? {};
  const fallbackKind = ONLINE_CATEGORIES.find((c) => c.id === category)?.kind ?? "other";
  const hits: OnlineImageHit[] = [];

  // Keyed by page id, so the search's own order is in "index".
  const inOrder = (Object.values(pages) as { index?: number }[]).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  for (const val of inOrder) {
    const p = val as {
      pageid?: number;
      index?: number;
      title?: string;
      imageinfo?: {
        url?: string;
        thumburl?: string;
        descriptionurl?: string;
        width?: number;
        height?: number;
        mime?: string;
        extmetadata?: Record<string, { value?: string }>;
      }[];
    };
    const info = p.imageinfo?.[0];
    if (!info?.url) continue;
    const mime = (info.mime || "").toLowerCase();
    const isSvg = mime === "image/svg+xml";
    const isRaster = /^image\/(jpeg|png|webp|gif)$/.test(mime);
    if (!isRaster && !isSvg) continue;
    // SVGs must have a Wikimedia-rendered PNG thumburl so <img> & offline canvas downscaling always succeed
    if (isSvg && !info.thumburl) continue;
    if ((info.width ?? 0) < 160 || (info.height ?? 0) < 120) continue;

    const cleanTitle = String(p.title || "")
      .replace(/^File:/i, "")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[_-]+/g, " ")
      .trim();

    const meta = info.extmetadata ?? {};
    const desc = stripHtml(meta.ImageDescription?.value ?? meta.ObjectName?.value ?? "").slice(0, 260);
    if (isNonClinicalJunkImage(cleanTitle, desc)) continue;

    const rawArtist = stripHtml(meta.Artist?.value ?? meta.Credit?.value ?? "Wikimedia Commons contributor").slice(0, 80);
    const license = stripHtml(meta.LicenseShortName?.value ?? "Free license").slice(0, 50);
    const isCdcPhil = /\b(cdc|centers for disease control|public health image library|\bphil\b)\b/i.test(`${cleanTitle} ${desc} ${rawArtist}`);
    const isOpenStax = /\bopenstax\b/i.test(`${cleanTitle} ${desc} ${rawArtist}`);
    const isServier = /\bservier\b/i.test(`${cleanTitle} ${desc} ${rawArtist}`);
    const sourceNote = isCdcPhil
      ? "CDC PHIL · Wikimedia Commons"
      : isOpenStax
        ? "OpenStax · Wikimedia Commons"
        : isServier
          ? "Servier Medical Art · Wikimedia Commons"
          : "Wikimedia Commons";

    const topics = stripHtml(meta.Categories?.value ?? "").replace(/\|/g, "; ").slice(0, 400);
    if (/\b(?:caricatures|book covers|postage stamps|logos)\b/i.test(topics)) continue;
    const knownKind = kindOf(`${cleanTitle} ${desc}`, topics, isSvg);
    const kind = knownKind ?? fallbackKind;
    const thumbUrl = info.thumburl || info.url;
    // For SVGs, use Wikimedia's 960px rendered PNG thumbnail as fullUrl so fetch/downscale works cleanly offline
    const fullUrl = isSvg ? thumbUrl : info.url;

    // "E00031141 (CardioNetworks ECGpedia)" says less than its description does.
    const coded = /^[a-z]{0,4}\s?\d{4,}\b/i.test(cleanTitle) && desc.length > 8;
    hits.push({
      id: `wm_${p.pageid ?? cleanTitle}`,
      source: "wikimedia",
      title: (coded ? desc.split(/(?<=[.;])\s/)[0].slice(0, 120) : cleanTitle) || "Medical image",
      thumbUrl,
      fullUrl,
      pageUrl: info.descriptionurl || info.url,
      description: desc || cleanTitle,
      attribution: `${rawArtist} (${license}, ${sourceNote})`,
      license,
      suggestedKind: kind,
      suggestedCaption: defaultBlindedCaption(kind),
      width: info.width,
      height: info.height,
      position: p.index === undefined ? hits.length : p.index - 1,
      topics,
      praised: /featured|quality|valued/i.test(meta.Assessments?.value ?? ""),
      ...(knownKind ? { knownKind } : {}),
    });
  }

  return hits.sort((a, b) => Number(notEnglish(a)) - Number(notEnglish(b)));
}

export function parseWellcomeResponse(rawJson: unknown, category: OnlineSearchCategory = "all"): OnlineImageHit[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const results = Array.isArray((rawJson as { results?: unknown[] }).results)
    ? (rawJson as { results: Record<string, unknown>[] }).results
    : [];
  const fallbackKind = ONLINE_CATEGORIES.find((c) => c.id === category)?.kind ?? "other";
  const hits: OnlineImageHit[] = [];
  const seen = new Set<string>();

  for (const row of results) {
    const id = String(row.id ?? "").trim();
    if (!id || seen.has(id)) continue;

    const sourceObj = (row.source && typeof row.source === "object" ? row.source : {}) as { id?: string; title?: string };
    const locations = Array.isArray(row.locations) ? (row.locations as Record<string, unknown>[]) : [];
    const loc = locations[0] as { url?: string; credit?: string; license?: { label?: string; id?: string } } | undefined;
    const thumbnailObj = (row.thumbnail && typeof row.thumbnail === "object" ? row.thumbnail : {}) as { url?: string };

    const iiifInfoUrl = typeof loc?.url === "string" ? loc.url.trim() : "";
    let thumbUrl = "";
    let fullUrl = "";
    if (iiifInfoUrl && /\/info\.json$/i.test(iiifInfoUrl)) {
      thumbUrl = iiifInfoUrl.replace(/\/info\.json$/i, "/full/640,/0/default.jpg");
      fullUrl = iiifInfoUrl.replace(/\/info\.json$/i, "/full/1200,/0/default.jpg");
    } else if (typeof thumbnailObj.url === "string" && thumbnailObj.url.trim()) {
      thumbUrl = thumbnailObj.url.trim();
      fullUrl = thumbUrl.replace(/\/full\/\d+,\//, "/full/1200,/");
    }
    if (!thumbUrl) continue;

    const title = stripHtml(String(sourceObj.title ?? "Wellcome medical image")).slice(0, 140);
    if (!title) continue;
    const credit = stripHtml(String(loc?.credit ?? "Wellcome Collection")).slice(0, 100);
    if (isWellcomeNonClinical(title, credit)) continue;

    // "In copyright" items are shown on Wellcome's site but aren't free to reuse.
    if (/^(?:inc|in-copyright|all-rights-reserved)$/i.test(String(loc?.license?.id ?? ""))) continue;

    seen.add(id);
    const license = stripHtml(String(loc?.license?.label ?? loc?.license?.id ?? "CC-BY 4.0")).slice(0, 50);
    const workId = String(sourceObj.id ?? "").trim();
    const pageUrl = workId ? `https://wellcomecollection.org/works/${encodeURIComponent(workId)}` : "https://wellcomecollection.org/";
    const knownKind = kindOf(title);
    const kind = knownKind ?? fallbackKind;
    const aspect = typeof row.aspectRatio === "number" && Number.isFinite(row.aspectRatio) && row.aspectRatio > 0 ? row.aspectRatio : 1.33;

    hits.push({
      id: `wc_${id}`,
      source: "wellcome",
      title,
      thumbUrl,
      fullUrl: fullUrl || thumbUrl,
      pageUrl,
      description: credit && credit !== "Wellcome Collection" ? `${title} — ${credit}` : title,
      attribution: `${credit || "Wellcome Collection"} (${license})`,
      license,
      suggestedKind: kind,
      suggestedCaption: defaultBlindedCaption(kind),
      width: 640,
      height: Math.max(240, Math.round(640 / aspect)),
      position: hits.length,
      ...(knownKind ? { knownKind } : {}),
    });
  }

  return hits;
}

/** Open-i's own label for the figure: x-ray, CT, MRI, PET, ultrasound, microscopy, graphic */
const OPENI_MODALITY: Record<string, MediaKind> = { x: "radiology", c: "radiology", m: "radiology", p: "radiology", u: "radiology", mc: "histology", g: "diagram" };

export function parseOpenIResponse(rawJson: unknown, category: OnlineSearchCategory = "all"): OnlineImageHit[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const list = Array.isArray((rawJson as { list?: unknown[] }).list) ? (rawJson as { list: Record<string, unknown>[] }).list : [];
  const fallbackKind = ONLINE_CATEGORIES.find((c) => c.id === category)?.kind ?? "other";
  const hits: OnlineImageHit[] = [];

  for (const row of list) {
    const imgThumb = String(row.imgThumb ?? "");
    const imgLarge = String(row.imgLarge ?? imgThumb);
    if (!imgLarge) continue;
    const abs = (u: string) => (u.startsWith("http") ? u : `https://openi.nlm.nih.gov${u.startsWith("/") ? "" : "/"}${u}`);
    const image = (row.image ?? {}) as { caption?: string; id?: string; modalityMajor?: string };
    const title = stripHtml(String(row.title ?? row.imgCaption ?? "NIH Open-i figure")).slice(0, 120);
    const caption = stripHtml(String(image.caption ?? row.abstract ?? "")).slice(0, 260);
    if (isNonClinicalJunkImage(title, caption)) continue;
    // One article has many figures, so its id alone doesn't tell them apart.
    const pmcid = String(row.pmcid ?? "").replace(/^(?=\d)/, "PMC");
    const figure = String(image.id ?? "").replace(/[^\w-]/g, "");
    const said = kindOf(`${title} ${caption}`);
    const knownKind = image.modalityMajor === "mc" && said === "microbiology" ? said : (OPENI_MODALITY[image.modalityMajor ?? ""] ?? said);
    const kind = knownKind ?? fallbackKind;
    const cc = String(row.ccLicense ?? "");
    hits.push({
      id: `oi_${[String(row.uid ?? (pmcid || hits.length)), figure].filter(Boolean).join("_")}`,
      source: "openi",
      title,
      thumbUrl: abs(imgLarge),
      fullUrl: abs(imgLarge),
      pageUrl: pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/${figure ? `#${figure}` : ""}` : "https://openi.nlm.nih.gov/",
      description: caption || title,
      attribution: `NIH/NLM Open-i${pmcid ? ` (${pmcid})` : ""}`,
      license: cc ? `CC ${cc.toUpperCase().replace(/^BY(?=NC)/, "BY-").replace(/NC(?=ND|SA)/, "NC-")}` : "PubMed Central Open Access",
      suggestedKind: kind,
      suggestedCaption: defaultBlindedCaption(kind),
      position: hits.length,
      ...(knownKind ? { knownKind } : {}),
    });
  }
  return hits;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function getJson(url: string, label: string, ms: number): Promise<unknown> {
  const res = await withTimeout(getText(url), ms, label);
  if (res.status < 200 || res.status >= 300) throw new Error(`${label} returned HTTP ${res.status}`);
  return JSON.parse(res.text);
}

/** Wikimedia answers "search is currently too busy" with a normal 200, so that has to be read and tried again. */
async function wikiApi(host: "commons.wikimedia.org" | "en.wikipedia.org", params: Record<string, string>): Promise<unknown> {
  const url = `https://${host}/w/api.php?${new URLSearchParams({ action: "query", format: "json", origin: "*", ...params })}`;
  for (let attempt = 0; ; attempt++) {
    let problem: Error;
    try {
      const json = await getJson(url, "Wikimedia", 10_000);
      if (!(json as { error?: unknown }).error) return json;
      problem = new Error("Wikimedia is busy right now. Try again in a moment.");
    } catch (e) {
      problem = e as Error;
      if (!/HTTP (?:429|5\d\d)/.test(problem.message)) throw problem;
    }
    if (attempt === 2) throw problem;
    await sleep(500 + 900 * attempt);
  }
}

const FILE_DETAILS = {
  prop: "imageinfo",
  iiprop: "url|size|mime|extmetadata",
  iiurlwidth: "960",
  iiextmetadatalanguage: "en",
  iiextmetadatafilter: "ImageDescription|ObjectName|Artist|Credit|LicenseShortName|Categories|Assessments",
};

async function searchCommons(plan: SearchPlan, category: OnlineSearchCategory): Promise<OnlineImageHit[]> {
  const lists = await Promise.all(
    commonsSearches(plan).map(async (gsrsearch) => parseWikimediaResponse(await wikiApi("commons.wikimedia.org", { generator: "search", gsrnamespace: "6", gsrsearch, gsrlimit: "40", ...FILE_DETAILS }), category)),
  );
  return lists.flat();
}

/** Pictures in Wikipedia's articles on the topic: few, but chosen and captioned by people */
async function searchWikipedia(plan: SearchPlan, category: OnlineSearchCategory): Promise<{ hits: OnlineImageHit[]; suggestion?: string; lead?: string }> {
  const found = (await wikiApi("en.wikipedia.org", { list: "search", srsearch: plan.subject, srnamespace: "0", srlimit: "2", srprop: "", srinfo: "suggestion" })) as {
    query?: { search?: { title: string }[]; searchinfo?: { suggestion?: string } };
  };
  const articles = (found.query?.search ?? []).map((a) => a.title);
  const suggestion = found.query?.searchinfo?.suggestion;
  const uses = new Map<string, { article: string; caption: string; position: number }>();
  const pages = await Promise.all(articles.map((title) => getJson(`https://en.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(title.replace(/ /g, "_"))}`, "Wikipedia", 8_000).catch(() => null)));
  pages.forEach((page, i) => {
    const items = (page as { items?: { type?: string; title?: string; caption?: { text?: string } }[] } | null)?.items ?? [];
    items
      .filter((m) => m.type === "image" && m.title)
      .slice(0, 20)
      .forEach((m, n) => {
        const file = m.title!.replace(/_/g, " ");
        if (!uses.has(file)) uses.set(file, { article: articles[i], caption: stripHtml(m.caption?.text ?? ""), position: i * 15 + n });
      });
  });
  const lead = articles[0];
  if (!uses.size) return { hits: [], suggestion, lead };
  // Asking Commons also leaves out pictures Wikipedia only has permission to use itself.
  const raw = (await wikiApi("commons.wikimedia.org", { titles: [...uses.keys()].join("|"), ...FILE_DETAILS })) as { query?: { pages?: Record<string, { pageid?: number; title?: string }> } };
  const fileOf = new Map(Object.values(raw.query?.pages ?? {}).map((p) => [`wm_${p.pageid}`, p.title ?? ""]));
  const hits = parseWikimediaResponse(raw, category).map((hit) => {
    const use = uses.get(fileOf.get(hit.id) ?? "");
    if (!use) return hit;
    const caption = use.caption.length > 12 ? use.caption : "";
    return { ...hit, article: use.article, leading: use.article === lead, position: use.position, ...(caption ? { title: caption.slice(0, 120), description: caption.slice(0, 260) } : {}) };
  });
  return { hits, suggestion, lead };
}

/**
 * Searches the Wellcome Collection images catalogue (clinical photographs, micrographs and medical illustrations).
 * Only images free to reuse: the rest are mostly old advertisements still in copyright.
 */
export async function searchWellcomeImages(query: string, category: OnlineSearchCategory = "all"): Promise<OnlineImageHit[]> {
  const q = query.trim();
  if (!q) return [];
  const params = new URLSearchParams({ query: q, pageSize: "24", "locations.license": "cc-by,cc-by-nc,cc-0,pdm" });
  return parseWellcomeResponse(await getJson(`https://api.wellcomecollection.org/catalogue/v2/images?${params}`, "Wellcome Collection", 9_000), category);
}

/** Open-i's image types: x x-ray, c CT, m MRI, u ultrasound, mc microscopy, ph photographs, g graphics, xg all but graphics */
const OPENI_IT_MAP: Partial<Record<OnlineSearchCategory, string>> = {
  all: "xg",
  diagrams: "g",
  histology: "mc",
  radiology: "x,c,m,u",
  dermatology: "ph",
  microbiology: "mc",
  pathology: "ph,mc",
};

export async function searchOpenIImages(query: string, category: OnlineSearchCategory = "all"): Promise<OnlineImageHit[]> {
  const q = query.trim();
  if (!q) return [];
  const params = new URLSearchParams({ query: q, m: "1", n: "20" });
  const it = OPENI_IT_MAP[category];
  if (it) params.set("it", it);
  return parseOpenIResponse(await getJson(`https://openi.nlm.nih.gov/api/search?${params}`, "NIH Open-i", 6_000), category);
}

/** A source that can't be reached from here (Open-i often can't) is left alone for a while instead of being waited for every time. */
const restingUntil = new Map<string, number>();
async function ifAwake(source: string, search: () => Promise<OnlineImageHit[]>): Promise<OnlineImageHit[]> {
  if ((restingUntil.get(source) ?? 0) > Date.now()) return [];
  try {
    return await search();
  } catch {
    restingUntil.set(source, Date.now() + 10 * 60_000);
    return [];
  }
}

export interface OnlineSearchResult {
  hits: OnlineImageHit[];
  note?: string;
}
const recent = new Map<string, OnlineSearchResult>();

/**
 * One search across every source, best pictures first. Wikimedia and Wikipedia decide when it is done; the slower
 * archives only get a moment longer, unless Wikimedia has little to show.
 */
export async function searchOnlineMedicalImages(query: string, category: OnlineSearchCategory = "all"): Promise<OnlineSearchResult> {
  const q = query.trim();
  if (!q) return { hits: [] };
  const key = `${category}|${q.toLowerCase()}`;
  const known = recent.get(key);
  if (known) return known;

  const chosen = ONLINE_CATEGORIES.find((c) => c.id === category);
  const plan = planSearch(q, chosen && chosen.kind !== "other" ? chosen.kind : undefined);
  const found: OnlineImageHit[] = [];
  const problems: string[] = [];
  let suggestion: string | undefined;
  let lead: string | undefined;
  const add = (hits: OnlineImageHit[]) => void found.push(...hits);
  const main =
    category === "wellcome"
      ? [searchWellcomeImages(plan.subject, category).then(add)]
      : [
          searchCommons(plan, category).then(add),
          searchWikipedia(plan, category).then((r) => {
            suggestion = r.suggestion;
            lead = r.lead;
            add(r.hits);
          }),
        ];
  const extra = category === "wellcome" ? [] : [ifAwake("wellcome", () => searchWellcomeImages(plan.subject, category)).then(add), ifAwake("openi", () => searchOpenIImages(plan.subject, category)).then(add)];
  await Promise.all(main.map((p) => p.catch((e: Error) => void problems.push(e.message))));
  // Few pictures often means Commons files them under the textbook name: "malar rash", not "butterfly rash lupus".
  if (lead && !suggestion && wordsIn(lead).join() !== plan.words.join() && rankForSearch(found, plan).hits.length < 8) {
    plan.alsoWords = wordsIn(lead.replace(/\([^)]*\)/g, ""));
    await searchCommons({ ...plan, text: lead, subject: lead }, category).then(add, () => {});
  }
  await Promise.race([Promise.all(extra), sleep(rankForSearch(found, plan).hits.length >= 12 ? 1_000 : 6_500)]);

  const { hits, rightKind } = rankForSearch(found, plan);
  // A misspelling finds next to nothing, but Wikipedia usually knows what was meant.
  if (hits.length < 3 && suggestion && suggestion.toLowerCase() !== plan.subject.toLowerCase()) {
    const meant = await searchOnlineMedicalImages(suggestion, category);
    if (meant.hits.length > hits.length) return { ...meant, note: `Showing results for “${suggestion}”.` };
  }
  if (!hits.length) return { hits, note: problems[0] ?? `No free images found for “${q}”. Try the name of the disease, sign or structure on its own.` };
  const result: OnlineSearchResult = {
    hits,
    ...(chosen && plan.kind && category !== "all" && !rightKind ? { note: `No ${chosen.label} images found for “${q}”, so these are other kinds.` } : {}),
  };
  if (!problems.length) {
    recent.set(key, result);
    if (recent.size > 40) recent.delete(recent.keys().next().value!);
  }
  return result;
}

export async function cacheOnlineImageToReservoir(
  hit: OnlineImageHit,
  overrides?: {
    title?: string;
    caption?: string;
    description?: string;
    kind?: MediaKind;
    system?: OrganSystem;
    tags?: string[];
  },
): Promise<MediaItem> {
  let rawDataUrl: string;
  try {
    rawDataUrl = await fetchImageAsDataUrl(hit.thumbUrl || hit.fullUrl);
  } catch {
    rawDataUrl = await fetchImageAsDataUrl(hit.fullUrl);
  }
  const scaled = await downscaleDataUrl(rawDataUrl, 1200);
  const kind = overrides?.kind ?? hit.suggestedKind;
  const origin: MediaOrigin = hit.source === "wellcome" ? "wellcome" : hit.source === "wikimedia" ? "wikimedia" : "openi";
  const item: MediaItem = {
    id: newMediaId(),
    title: (overrides?.title || hit.title).trim().slice(0, 120),
    caption: (overrides?.caption || hit.suggestedCaption || defaultBlindedCaption(kind)).trim().slice(0, 120),
    description: (overrides?.description || hit.description).trim().slice(0, 400),
    kind,
    system: overrides?.system ?? "Multisystem",
    tags: overrides?.tags?.length ? normalizeTags(overrides.tags) : normalizeTags(hit.title.split(/\s+/)),
    origin,
    sourceRef: hit.pageUrl,
    attribution: hit.attribution,
    dataUrl: scaled.dataUrl,
    width: scaled.width,
    height: scaled.height,
    createdAt: Date.now(),
  };
  return saveMedia(item);
}

// ---------- Automated Online Visual Search for Question Generation ----------

const VISUAL_CUES: { re: RegExp; category: OnlineSearchCategory; suffix: string }[] = [
  { re: /\b(histolog|biopsy|h&e|pas stain|silver stain|congo red|granuloma|inclusion bod|reed-sternberg|auer rod|schistocyte|smudge cell|koilocyte|psammoma|negri|mallory|aschoff|crescent|wire loop|glomerul|neoplasm|carcinoma|sarcoma|lymphoma|adenoma|melanoma)\b/i, category: "histology", suffix: "histopathology" },
  { re: /\b(x-ray|radiograph|ct scan|mri|chest film|pneumothorax|consolidation|effusion|fracture|subdural|epidural|subarachnoid|intussusception|volvulus|osteophyte|erosion|cardiomegaly|hilar|cavitary|calcification)\b/i, category: "radiology", suffix: "radiograph" },
  { re: /\b(rash|erythema|plaque|vesicle|bullae|papule|macule|purpura|petechiae|ulcer|chancre|eschar|melanoma|psoriasis|pemphigus|herpes|impetigo|tinea|cellulitis|kaposi|xanthoma|acanthosis|erythema nodosum|target lesion|fundoscop|papilledema|cherry-red)\b/i, category: "dermatology", suffix: "clinical" },
  { re: /\b(gram stain|acid-fast|ziehl|india ink|giemsa|koh|hyphae|pseudohyphae|sporozoite|trophozoite|egg|ova|oocyst|spirochete|diplococci|streptococc|staphylococc|aspergillus|mucor|candida|cryptococc|plasmodium|trypanosoma|babesia|malaria|blood smear)\b/i, category: "microbiology", suffix: "microscopy" },
  { re: /\b(gross|autopsy|infarct|vegetation|aneurysm|cirrhosis|nutmeg liver|polycystic|teratoma|embolus|atherosclerosis|endocarditis|amyloid)\b/i, category: "pathology", suffix: "gross pathology" },
  { re: /\b(nephron|sarcomere|brachial plexus|circle of willis|cranial nerve|coagulation|complement|krebs|urea cycle|glycolysis|embryolog|pharyngeal arch|anatomy|pathway|mechanism)\b/i, category: "diagrams", suffix: "diagram" },
];

const DIAGRAM_SPOILER_RE = /\b(diagram|schematic|flowchart|pathway|chart|graph|table|infographic|algorithm|cycle|map|textbook|summary|mnemonic|labeled|labelled)\b/i;

/**
 * Decides whether a blueprint slot benefits from an external clinical/histology/radiology photo
 * and returns a clean search query + category (or null for verbal/ethics/pure mechanism items).
 */
export function suggestOnlineImageQuery(input: {
  imageQuery?: string;
  title: string;
  fact: string;
  hiddenDiagnosis?: string;
  testedConcept?: string;
  system?: OrganSystem;
}): { query: string; category: OnlineSearchCategory } | null {
  const explicit = input.imageQuery?.trim();
  if (explicit && explicit.length >= 3) {
    const cue = VISUAL_CUES.find((c) => c.re.test(explicit));
    return { query: explicit.slice(0, 80), category: cue?.category ?? "all" };
  }
  const combined = [input.hiddenDiagnosis, input.title, input.testedConcept, input.fact].filter(Boolean).join(" ");
  if (!combined.trim()) return null;
  if (/\b(ethics|informed consent|capacity|surrogate|quality improvement|biostat|sensitivity|specificity|odds ratio|hazard ratio)\b/i.test(combined)) {
    return null;
  }
  const matched = VISUAL_CUES.find((c) => c.re.test(combined));
  if (!matched && input.system !== "Dermatology" && input.system !== "Microbiology" && input.system !== "Hematology/Oncology") {
    return null;
  }
  const anchor = (input.hiddenDiagnosis || input.title || "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join(" ");
  if (anchor.length < 3) return null;
  return {
    query: anchor,
    category: matched?.category ?? (input.system === "Dermatology" ? "dermatology" : input.system === "Microbiology" ? "microbiology" : "histology"),
  };
}

/**
 * Deterministically ranks Wikimedia / Wellcome / Open-i hits. For exhibits, labelled diagrams are penalised (they give the answer
 * away); for explanation images they're welcomed and boosted — the student only sees them after answering.
 */
export function rankOnlineHits(
  hits: OnlineImageHit[],
  query: string,
  usedRefs: Set<string>,
  purpose: "exhibit" | "explanation" = "exhibit",
): OnlineImageHit[] {
  const tokens = Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3),
    ),
  );
  return hits
    .filter((h) => !usedRefs.has(h.pageUrl) && !usedRefs.has(h.fullUrl) && !isNonClinicalJunkImage(h.title, h.description))
    .map((h) => {
      const hay = `${h.title} ${h.description}`.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (h.title.toLowerCase().includes(t)) score += 4;
        else if (hay.includes(t)) score += 2;
      }
      if (purpose === "exhibit" && DIAGRAM_SPOILER_RE.test(h.title)) score -= 5;
      if (purpose === "exhibit" && DIAGRAM_SPOILER_RE.test(h.description)) score -= 2;
      if (purpose === "explanation" && (DIAGRAM_SPOILER_RE.test(`${h.title} ${h.description}`) || h.suggestedKind === "diagram")) {
        score += 3;
      }
      if (h.source === "wellcome") {
        // Wellcome Collection: curated biomedical photography & illustrations
        score += 1.5;
      }
      if (/\b(openstax|servier|cdc phil)\b/i.test(h.attribution)) {
        // High-trust open educational medical publishers on Wikimedia Commons
        score += purpose === "explanation" ? 2.5 : 1.5;
      }
      if (
        h.suggestedKind === "histology" ||
        h.suggestedKind === "radiology" ||
        h.suggestedKind === "dermatology" ||
        h.suggestedKind === "microbiology" ||
        h.suggestedKind === "pathology"
      ) {
        score += 1.5;
      }
      if (h.width && h.height && h.width >= 320 && h.height >= 240) score += 1;
      return { hit: h, score };
    })
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.hit);
}

/**
 * Searches free open-access medical repositories (Wikimedia Commons incl. SVG→PNG diagrams & CDC PHIL,
 * Wellcome Collection Open Medical Images, and NIH Open-i), picks the best exam-safe image, caches it
 * locally into the Reservoir with a blinded caption, and returns the saved MediaItem (or null gracefully).
 */
export async function findAndCacheBestOnlineMedia(
  input: {
    imageQuery?: string;
    title: string;
    fact: string;
    hiddenDiagnosis?: string;
    testedConcept?: string;
    system?: OrganSystem;
  },
  existingPool: MediaItem[],
  usedMediaIds: Set<string>,
  usedRefs: Set<string>,
  signal?: AbortSignal,
  purpose: "exhibit" | "explanation" = "exhibit",
): Promise<MediaItem | null> {
  if (signal?.aborted) return null;
  const suggestion =
    purpose === "explanation"
      ? {
          query: (input.testedConcept || input.title)
            .replace(/[^\w\s-]/g, " ")
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 6)
            .join(" "),
          category: "diagrams" as OnlineSearchCategory,
        }
      : suggestOnlineImageQuery(input);
  if (!suggestion || !suggestion.query) return null;

  const { hits } = await searchOnlineMedicalImages(suggestion.query, suggestion.category);
  if (signal?.aborted) return null;

  const ranked = rankOnlineHits(hits, suggestion.query, usedRefs, purpose);
  for (const hit of ranked.slice(0, 3)) {
    if (signal?.aborted) return null;
    const existing = existingPool.find((m) => m.sourceRef === hit.pageUrl && !usedMediaIds.has(m.id));
    if (existing) {
      usedRefs.add(hit.pageUrl);
      return existing;
    }
    try {
      const saved = await cacheOnlineImageToReservoir(hit, {
        system: input.system ?? "Multisystem",
        caption: defaultBlindedCaption(hit.suggestedKind),
        tags: normalizeTags([
          ...suggestion.query.split(/\s+/),
          ...hit.title.split(/\s+/),
          ...(input.hiddenDiagnosis ? input.hiddenDiagnosis.split(/\s+/) : []),
        ]),
      });
      usedRefs.add(hit.pageUrl);
      return purpose === "explanation" ? saveMedia({ ...saved, usage: "teaching" }) : saved;
    } catch {
      continue;
    }
  }
  return null;
}

export interface VerifiedOnlineImageResult {
  media: MediaItem;
  placement: "stem" | "explanation";
  reason: string;
  visionChecked: boolean;
}

/**
 * Searches Wikimedia Commons + Wellcome Collection + NIH Open-i for a medical figure matching a generated OR imported question,
 * then runs a fast Vision AI triage pass (when a vision model is configured) to decide whether the image
 * is exam-safe for the question stem, better placed in the explanation (labelled diagram/pathway), or should
 * be rejected. Caches the accepted image locally into the Media Reservoir.
 */
export async function findVerifiedOnlineImageForQuestion(
  input: {
    imageQuery?: string;
    title?: string;
    fact?: string;
    stem?: string;
    leadIn?: string;
    hiddenDiagnosis?: string;
    testedConcept?: string;
    correctText?: string;
    system?: OrganSystem;
  },
  opts?: {
    existingPool?: MediaItem[];
    usedMediaIds?: Set<string>;
    usedRefs?: Set<string>;
    preferStem?: boolean;
    allowGenericFallback?: boolean;
    verifyWithVision?: boolean;
    maxCheck?: number;
    signal?: AbortSignal;
    onStatus?: (msg: string) => void;
  },
): Promise<VerifiedOnlineImageResult | null> {
  const signal = opts?.signal;
  if (signal?.aborted) return null;

  const existingPool = opts?.existingPool ?? [];
  const usedMediaIds = opts?.usedMediaIds ?? new Set<string>();
  const usedRefs = opts?.usedRefs ?? new Set<string>();
  const preferStem = opts?.preferStem !== false;
  const maxCheck = opts?.maxCheck ?? 3;

  let suggestion = suggestOnlineImageQuery({
    imageQuery: input.imageQuery,
    title: input.title || input.correctText || "",
    fact: input.fact || input.stem?.slice(0, 350) || "",
    hiddenDiagnosis: input.hiddenDiagnosis || input.correctText,
    testedConcept: input.testedConcept || input.title,
    system: input.system,
  });

  if (!suggestion && opts?.allowGenericFallback) {
    const rawAnchor = (input.imageQuery || input.correctText || input.hiddenDiagnosis || input.testedConcept || input.title || "")
      .replace(/\([^)]*\)/g, " ")
      .replace(/[^a-zA-Z0-9\s-]/g, " ")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 5)
      .join(" ");
    if (rawAnchor.length >= 3) {
      const cue = VISUAL_CUES.find((c) => c.re.test(`${rawAnchor} ${input.stem ?? ""}`));
      suggestion = { query: rawAnchor, category: cue?.category ?? "all" };
    }
  }
  if (!suggestion || !suggestion.query) return null;

  opts?.onStatus?.(`Searching Wikimedia, Wellcome Collection & Open-i for “${suggestion.query}”…`);
  const { hits } = await searchOnlineMedicalImages(suggestion.query, suggestion.category);
  if (signal?.aborted) return null;

  const ranked = rankOnlineHits(hits, suggestion.query, usedRefs, preferStem ? "exhibit" : "explanation");
  if (!ranked.length) return null;

  const hasVision = opts?.verifyWithVision !== false && !!imageAiConfig();
  const feedbackKey = conceptKey([input.hiddenDiagnosis, input.testedConcept, input.title]);
  let bestExplanation: VerifiedOnlineImageResult | null = null;

  for (let i = 0; i < Math.min(maxCheck, ranked.length); i++) {
    if (signal?.aborted) return null;
    const hit = ranked[i];

    let dataUrl: string;
    let width = hit.width ?? 640;
    let height = hit.height ?? 480;
    // Never re-download a figure the learner already marked wrong for this concept (or blocked everywhere).
    if (existingPool.some((m) => m.sourceRef === hit.pageUrl && isBlockedByFeedback(m, feedbackKey, preferStem ? "stem" : "explanation"))) {
      usedRefs.add(hit.pageUrl);
      continue;
    }
    let existing = existingPool.find((m) => m.sourceRef === hit.pageUrl && !usedMediaIds.has(m.id));
    // Pools loaded from the catalogue carry metadata only; fetch the pixels before checking them.
    if (existing && !existing.dataUrl) existing = (await getMedia(existing.id).catch(() => undefined)) ?? undefined;
    if (existing) {
      dataUrl = existing.dataUrl;
      width = existing.width;
      height = existing.height;
    } else {
      try {
        let rawUrl: string;
        try {
          rawUrl = await fetchImageAsDataUrl(hit.thumbUrl || hit.fullUrl);
        } catch {
          rawUrl = await fetchImageAsDataUrl(hit.fullUrl);
        }
        const scaled = await downscaleDataUrl(rawUrl, 1200);
        dataUrl = scaled.dataUrl;
        width = scaled.width;
        height = scaled.height;
      } catch {
        continue;
      }
    }
    if (signal?.aborted) return null;

    let placement: "stem" | "explanation" =
      hit.suggestedKind === "diagram" || DIAGRAM_SPOILER_RE.test(`${hit.title} ${hit.description}`) ? "explanation" : "stem";
    let reason = placement === "explanation" ? "labelled diagram / teaching figure" : "matched clinical image";
    let blindedCaption = defaultBlindedCaption(hit.suggestedKind);
    let visionChecked = false;

    if (hasVision) {
      opts?.onStatus?.(`Vision AI checking candidate ${i + 1}/${Math.min(maxCheck, ranked.length)}…`);
      try {
        const verdict = await triageImageForQuestion(
          dataUrl,
          hit.title,
          {
            stem: input.stem,
            leadIn: input.leadIn,
            hiddenDiagnosis: input.hiddenDiagnosis,
            testedConcept: input.testedConcept || input.title,
            correctText: input.correctText,
          },
          signal,
          { source: "online" },
        );
        if (signal?.aborted) return null;
        visionChecked = true;
        if (verdict.placement === "reject") {
          usedRefs.add(hit.pageUrl);
          continue;
        }
        placement = verdict.placement;
        reason = verdict.reason;
        if (verdict.blindedCaption) blindedCaption = verdict.blindedCaption;
      } catch {
        visionChecked = false;
      }
    }

    if (!visionChecked && opts?.verifyWithVision !== false) continue;
    if (!preferStem && placement === "stem") placement = "explanation";
    const saveAccepted = async (): Promise<MediaItem> => {
      if (existing) {
        const updated =
          existing.usage !== (placement === "explanation" ? "teaching" : "exhibit")
            ? await saveMedia({
                ...existing,
                usage: placement === "explanation" ? "teaching" : "exhibit",
                caption: blindedCaption || existing.caption,
              })
            : existing;
        usedRefs.add(hit.pageUrl);
        return updated;
      }
      const item: MediaItem = {
        id: newMediaId(),
        title: hit.title.trim().slice(0, 120),
        caption: (blindedCaption || defaultBlindedCaption(hit.suggestedKind)).trim().slice(0, 120),
        description: hit.description.trim().slice(0, 400),
        kind: hit.suggestedKind,
        system: input.system ?? "Multisystem",
        tags: normalizeTags([
          ...suggestion!.query.split(/\s+/),
          ...hit.title.split(/\s+/),
          ...(input.hiddenDiagnosis ? input.hiddenDiagnosis.split(/\s+/) : []),
          ...(input.correctText ? input.correctText.split(/\s+/) : []),
        ]),
        origin: hit.source === "wellcome" ? "wellcome" : hit.source === "wikimedia" ? "wikimedia" : "openi",
        sourceRef: hit.pageUrl,
        attribution: hit.attribution,
        dataUrl,
        width,
        height,
        usage: placement === "explanation" ? "teaching" : "exhibit",
        createdAt: Date.now(),
      };
      usedRefs.add(hit.pageUrl);
      return saveMedia(item);
    };

    if (placement === "stem" || !preferStem) {
      const saved = await saveAccepted();
      return { media: saved, placement, reason, visionChecked };
    }

    if (!bestExplanation) {
      const saved = await saveAccepted();
      bestExplanation = { media: saved, placement: "explanation", reason, visionChecked };
    }
  }

  return bestExplanation;
}
