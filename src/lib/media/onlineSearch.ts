// Free online medical image search via Wikimedia Commons (including SVG→PNG textbook diagrams & CDC PHIL),
// Wellcome Collection Open Medical Images API (CORS-enabled IIIF), and NIH/NLM Open-i (6s timeout fallback).

import { imageAiConfig } from "../ai/client";
import { fetchImageAsDataUrl, getText } from "../ai/transport";
import type { MediaItem, MediaKind, MediaOrigin, OrganSystem } from "../types";
import { defaultBlindedCaption, downscaleDataUrl, getMedia, newMediaId, normalizeTags, saveMedia, triageImageForQuestion } from "./reservoir";
import { conceptKey, isBlockedByFeedback } from "./imageFeedback";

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

export const ONLINE_CATEGORIES: { id: OnlineSearchCategory; label: string; kind: MediaKind; queryBoost: string }[] = [
  { id: "all", label: "All Medical", kind: "other", queryBoost: "" },
  { id: "diagrams", label: "Diagrams & Anatomy", kind: "diagram", queryBoost: "diagram anatomy physiology illustration" },
  { id: "wellcome", label: "Wellcome Medical", kind: "other", queryBoost: "" },
  { id: "histology", label: "Histology", kind: "histology", queryBoost: "histopathology H&E stain" },
  { id: "radiology", label: "Radiology", kind: "radiology", queryBoost: "radiograph CT MRI" },
  { id: "ecg", label: "ECG", kind: "ecg", queryBoost: "ECG electrocardiogram" },
  { id: "dermatology", label: "Derm / Clinical", kind: "dermatology", queryBoost: "rash lesion skin clinical" },
  { id: "microbiology", label: "Micro / Smears", kind: "microbiology", queryBoost: "gram stain smear microscopy" },
  { id: "pathology", label: "Gross Path", kind: "pathology", queryBoost: "gross pathology specimen" },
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
  /\b(caricature|satire|satirical|cartoon|title[- ]page|frontispiece|advertisement|broadside|playbill|letter from|manuscript|street scene|exterior view|facade|statue of|bust of|medal|coin|postage stamp|ticket|certificate|diploma|menu|recipe book|cookbook|almanac|astrolog|horoscope|tarot|allegory|allegorical|woodcut portrait|mezzotint portrait|engraved portrait|oil painting of|photograph of a building|exterior of .* hospital)\b/i;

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

  for (const val of Object.values(pages)) {
    const p = val as {
      pageid?: number;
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

    const kind = inferKindFromText(`${cleanTitle} ${desc}`, isSvg ? "diagram" : fallbackKind);
    const thumbUrl = info.thumburl || info.url;
    // For SVGs, use Wikimedia's 960px rendered PNG thumbnail as fullUrl so fetch/downscale works cleanly offline
    const fullUrl = isSvg ? thumbUrl : info.url;

    hits.push({
      id: `wm_${p.pageid ?? cleanTitle}`,
      source: "wikimedia",
      title: cleanTitle || "Medical image",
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
    });
  }

  const isLikelyNonEnglish = (h: OnlineImageHit): boolean =>
    /(?:^|[\s_-])(pl|de|fr|es|it|pt|ru|nl|cs|hu|tr|uk|ar|ja|ko|zh|sv|fi|da|ro|vi|id|th)$/i.test(h.title) ||
    /[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AFąčćęłńśźżĄČĆĘŁŃŚŹŻäöüßÄÖÜ]/.test(`${h.title} ${h.description}`);

  return hits.sort((a, b) => Number(isLikelyNonEnglish(a)) - Number(isLikelyNonEnglish(b)));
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

    seen.add(id);
    const license = stripHtml(String(loc?.license?.label ?? loc?.license?.id ?? "CC-BY 4.0")).slice(0, 50);
    const workId = String(sourceObj.id ?? "").trim();
    const pageUrl = workId ? `https://wellcomecollection.org/works/${encodeURIComponent(workId)}` : "https://wellcomecollection.org/";
    const kind = inferKindFromText(`${title} ${credit}`, fallbackKind);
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
    });
  }

  return hits;
}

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
    const title = stripHtml(String(row.title ?? row.imgCaption ?? "NIH Open-i figure")).slice(0, 120);
    const caption = stripHtml(String((row.image as { caption?: string } | undefined)?.caption ?? row.abstract ?? "")).slice(0, 260);
    if (isNonClinicalJunkImage(title, caption)) continue;
    const pmcid = String(row.pmcid ?? "");
    const kind = inferKindFromText(`${title} ${caption}`, fallbackKind);
    hits.push({
      id: `oi_${String(row.uid ?? pmcid ?? hits.length)}`,
      source: "openi",
      title,
      thumbUrl: abs(imgThumb || imgLarge),
      fullUrl: abs(imgLarge),
      pageUrl: pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : "https://openi.nlm.nih.gov/",
      description: caption || title,
      attribution: `NIH/NLM Open-i${pmcid ? ` (${pmcid})` : ""}`,
      license: "PubMed Central Open Access",
      suggestedKind: kind,
      suggestedCaption: defaultBlindedCaption(kind),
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

export async function searchWikimediaImages(query: string, category: OnlineSearchCategory = "all"): Promise<OnlineImageHit[]> {
  const q = query.trim();
  if (!q || category === "wellcome") return [];
  const boost = ONLINE_CATEGORIES.find((c) => c.id === category)?.queryBoost ?? "";
  // Do NOT restrict to filetype:bitmap — Wikimedia renders SVG diagrams (OpenStax, Servier, textbook schematics) to 960px PNGs via iiurlwidth!
  // Still exclude PDB protein crystal ribbons and skeletal formulas at search time.
  const fullQuery = `${q} ${boost} -PDB -crystallography -"ribbon diagram" -"crystal structure" -"skeletal formula"`.trim();
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: fullQuery,
    gsrlimit: "20",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "960",
  });
  const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const res = await withTimeout(getText(url), 10_000, "Wikimedia Commons");
  if (res.status < 200 || res.status >= 300) throw new Error(`Wikimedia search returned HTTP ${res.status}`);
  return parseWikimediaResponse(JSON.parse(res.text), category);
}

/**
 * Searches the Wellcome Collection Open Medical Images Catalogue API (100,000+ CC-BY / Public Domain
 * clinical photographs, histology micrographs, dermatology, anatomy, and medical illustrations via IIIF).
 */
export async function searchWellcomeImages(query: string, category: OnlineSearchCategory = "all"): Promise<OnlineImageHit[]> {
  const q = query.trim();
  if (!q) return [];
  const boost =
    category === "wellcome" || category === "all"
      ? ""
      : category === "diagrams"
        ? "anatomy illustration"
        : category === "histology"
          ? "micrograph histology"
          : category === "radiology"
            ? "radiograph x-ray"
            : category === "dermatology"
              ? "skin clinical"
              : category === "microbiology"
                ? "microscopy"
                : category === "pathology"
                  ? "pathology"
                  : "";
  const params = new URLSearchParams({
    query: `${q} ${boost}`.trim(),
    pageSize: "18",
  });
  const url = `https://api.wellcomecollection.org/catalogue/v2/images?${params.toString()}`;
  const res = await withTimeout(getText(url), 9_000, "Wellcome Collection");
  if (res.status < 200 || res.status >= 300) throw new Error(`Wellcome search returned HTTP ${res.status}`);
  return parseWellcomeResponse(JSON.parse(res.text), category);
}

const OPENI_IT_MAP: Record<OnlineSearchCategory, string> = {
  all: "",
  diagrams: "",
  wellcome: "",
  histology: "mc",
  radiology: "xg,ct,mr",
  ecg: "",
  dermatology: "ph",
  microbiology: "mc",
  pathology: "ph,mc",
};

export async function searchOpenIImages(
  query: string,
  category: OnlineSearchCategory = "all",
): Promise<{ hits: OnlineImageHit[]; error?: string }> {
  const q = query.trim();
  if (!q || category === "wellcome" || category === "diagrams") return { hits: [] };
  const params = new URLSearchParams({ query: q, m: "1", n: "14" });
  const it = OPENI_IT_MAP[category];
  if (it) params.set("it", it);
  const url = `https://openi.nlm.nih.gov/api/search?${params.toString()}`;
  try {
    // 6s timeout so slow NLM responses never stall fast Wikimedia + Wellcome results
    const res = await withTimeout(getText(url), 6_000, "NIH Open-i");
    if (res.status < 200 || res.status >= 300) {
      return { hits: [], error: `Open-i returned HTTP ${res.status}` };
    }
    return { hits: parseOpenIResponse(JSON.parse(res.text), category) };
  } catch (e) {
    return {
      hits: [],
      error: `NIH Open-i unavailable (${(e as Error).message}). Wikimedia Commons & Wellcome Collection results still work everywhere.`,
    };
  }
}

/**
 * Unified multi-source online medical image search used by Media Studio, MediaPickerModal, and VisualLookupDrawer.
 * Interleaves Wikimedia Commons (incl. SVG→PNG diagrams & CDC PHIL), Wellcome Collection, and NIH Open-i cleanly.
 */
export async function searchOnlineMedicalImages(
  query: string,
  category: OnlineSearchCategory = "all",
): Promise<{ hits: OnlineImageHit[]; note?: string }> {
  const q = query.trim();
  if (!q) return { hits: [] };

  const errors: string[] = [];
  const [wm, wc, oi] = await Promise.all([
    category === "wellcome"
      ? Promise.resolve([] as OnlineImageHit[])
      : searchWikimediaImages(q, category).catch((e) => {
          errors.push(`Wikimedia: ${(e as Error).message}`);
          return [] as OnlineImageHit[];
        }),
    searchWellcomeImages(q, category).catch((e) => {
      errors.push(`Wellcome: ${(e as Error).message}`);
      return [] as OnlineImageHit[];
    }),
    searchOpenIImages(q, category),
  ]);

  // Interleave sources so students see a balanced mix of Wikimedia diagrams/clinical photos + Wellcome + Open-i
  const buckets = category === "wellcome" ? [wc] : category === "diagrams" ? [wm, wc] : [wm, wc, oi.hits];
  const merged: OnlineImageHit[] = [];
  const seenUrls = new Set<string>();
  const maxLen = Math.max(0, ...buckets.map((b) => b.length));
  for (let i = 0; i < maxLen; i++) {
    for (const b of buckets) {
      const hit = b[i];
      if (!hit || seenUrls.has(hit.fullUrl)) continue;
      seenUrls.add(hit.fullUrl);
      merged.push(hit);
    }
  }

  let note: string | undefined;
  if (!merged.length) {
    note = errors[0] || oi.error || `No open-access medical images matched “${q}”. Try broader medical terms.`;
  } else if (errors.length && !wm.length && !wc.length) {
    note = errors.join(" · ");
  }
  return { hits: merged, note };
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
