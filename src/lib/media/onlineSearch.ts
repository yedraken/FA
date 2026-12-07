// Free online medical image search via Wikimedia Commons (CORS-friendly everywhere)
// and NIH/NLM Open-i (works natively in Electron & Android; graceful fallback in browser).

import { imageAiConfig } from "../ai/client";
import { fetchImageAsDataUrl, getText } from "../ai/transport";
import type { MediaItem, MediaKind, MediaOrigin, OrganSystem } from "../types";
import { defaultBlindedCaption, downscaleDataUrl, newMediaId, normalizeTags, saveMedia, triageImageForQuestion } from "./reservoir";

export type OnlineSearchCategory =
  | "all"
  | "bioart"
  | "reactome"
  | "histology"
  | "radiology"
  | "ecg"
  | "dermatology"
  | "microbiology"
  | "pathology";

export const ONLINE_CATEGORIES: { id: OnlineSearchCategory; label: string; kind: MediaKind; queryBoost: string }[] = [
  { id: "all", label: "All Medical", kind: "other", queryBoost: "" },
  { id: "bioart", label: "🧬 NIH BioArt", kind: "diagram", queryBoost: "" },
  { id: "reactome", label: "🔬 Reactome Pathways", kind: "diagram", queryBoost: "" },
  { id: "histology", label: "Histology", kind: "histology", queryBoost: "histopathology H&E stain" },
  { id: "radiology", label: "Radiology", kind: "radiology", queryBoost: "radiograph CT MRI" },
  { id: "ecg", label: "ECG", kind: "ecg", queryBoost: "ECG electrocardiogram" },
  { id: "dermatology", label: "Derm / Clinical", kind: "dermatology", queryBoost: "rash lesion skin" },
  { id: "microbiology", label: "Micro / Smears", kind: "microbiology", queryBoost: "gram stain smear microscopy" },
  { id: "pathology", label: "Gross Path", kind: "pathology", queryBoost: "gross pathology specimen" },
];

export interface OnlineImageHit {
  id: string;
  source: "wikimedia" | "openi" | "bioart" | "reactome";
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
  if (/histolog|biopsy|h&e|micrograph|stained section|glomerul|epitheli/.test(s)) return "histology";
  if (/x-ray|radiograph|ct scan|mri|ultrasound|echocardiogram|angiogram/.test(s)) return "radiology";
  if (/gram stain|smear|acid-fast|hyphae|protozoa|parasite|bacteri|fungi/.test(s)) return "microbiology";
  if (/rash|erythema|dermat|lesion|plaque|vesicle|macule|fundus|retina/.test(s)) return "dermatology";
  if (/gross|autopsy|resected|specimen/.test(s)) return "pathology";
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

export function isNonClinicalJunkImage(title: string, description = ""): boolean {
  const hay = `${title} ${description}`;
  return NON_CLINICAL_JUNK_RE.test(hay) || PDB_ID_TITLE_RE.test(hay);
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
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) continue;
    if ((info.width ?? 0) < 160 || (info.height ?? 0) < 120) continue;

    const cleanTitle = String(p.title || "")
      .replace(/^File:/i, "")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[_-]+/g, " ")
      .trim();

    const meta = info.extmetadata ?? {};
    const desc = stripHtml(meta.ImageDescription?.value ?? meta.ObjectName?.value ?? "").slice(0, 260);
    if (isNonClinicalJunkImage(cleanTitle, desc)) continue;

    const artist = stripHtml(meta.Artist?.value ?? "Wikimedia Commons contributor").slice(0, 80);
    const license = stripHtml(meta.LicenseShortName?.value ?? "Free license").slice(0, 50);
    const kind = inferKindFromText(`${cleanTitle} ${desc}`, fallbackKind);

    hits.push({
      id: `wm_${p.pageid ?? cleanTitle}`,
      source: "wikimedia",
      title: cleanTitle || "Medical image",
      thumbUrl: info.thumburl || info.url,
      fullUrl: info.url,
      pageUrl: info.descriptionurl || info.url,
      description: desc || cleanTitle,
      attribution: `${artist} (${license}, Wikimedia Commons)`,
      license,
      suggestedKind: kind,
      suggestedCaption: defaultBlindedCaption(kind),
      width: info.width,
      height: info.height,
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

export async function searchWikimediaImages(query: string, category: OnlineSearchCategory = "all"): Promise<OnlineImageHit[]> {
  const q = query.trim();
  if (!q) return [];
  const boost = ONLINE_CATEGORIES.find((c) => c.id === category)?.queryBoost ?? "";
  // Exclude PDB/crystal ribbon renders at search time so Wikimedia returns clinical/educational visuals instead
  const fullQuery = `${q} ${boost} -PDB -crystallography -"ribbon diagram" -"crystal structure" filetype:bitmap`.trim();
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: fullQuery,
    gsrlimit: "18",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "640",
  });
  const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const res = await getText(url);
  if (res.status < 200 || res.status >= 300) throw new Error(`Wikimedia search returned HTTP ${res.status}`);
  return parseWikimediaResponse(JSON.parse(res.text), category);
}

export function parseNihBioArtResponse(rawJson: unknown): OnlineImageHit[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const pages = ((rawJson as { query?: { pages?: Record<string, unknown> } }).query?.pages) ?? {};
  const hits: OnlineImageHit[] = [];
  const seenBioArtIds = new Set<string>();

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
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) continue;
    if ((info.width ?? 0) < 160 || (info.height ?? 0) < 120) continue;

    const rawTitle = String(p.title || "")
      .replace(/^File:/i, "")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[_]+/g, " ")
      .trim();

    // Deduplicate multiple color variants of the exact same NIH BioArt illustration ID (e.g. "(NIH BioArt 111 - 628840)")
    const idMatch = rawTitle.match(/\(\s*NIH\s+BioArt\s+(\d+)(?:\s*[-–]\s*\d+)?\s*\)/i);
    const bioArtId = idMatch?.[1];
    if (bioArtId) {
      if (seenBioArtIds.has(bioArtId)) continue;
      seenBioArtIds.add(bioArtId);
    }

    const cleanTitle = rawTitle
      .replace(/\(\s*NIH\s+BioArt[^)]*\)/gi, "")
      .replace(/\s+/g, " ")
      .trim();

    const meta = info.extmetadata ?? {};
    const desc = stripHtml(meta.ImageDescription?.value ?? meta.ObjectName?.value ?? "").slice(0, 260);
    // Filter out non-medical lab glassware/equipment icons when searching clinical concepts unless explicitly requested
    if (/\b(well plate|flask|beaker|cryotube|pipette|centrifuge|petri dish|eppendorf)\b/i.test(cleanTitle)) continue;

    const pageUrl = bioArtId ? `https://bioart.niaid.nih.gov/bioart/${bioArtId}` : (info.descriptionurl || info.url);
    hits.push({
      id: `ba_${bioArtId ?? p.pageid ?? cleanTitle}`,
      source: "bioart",
      title: `${cleanTitle || "Biomedical illustration"} (NIH BioArt)`,
      thumbUrl: info.thumburl || info.url,
      fullUrl: info.url,
      pageUrl,
      description: desc || `${cleanTitle} — NIAID NIH BioArt Source vector illustration`,
      attribution: `NIAID NIH BioArt Source${bioArtId ? ` (BIOART-${bioArtId.padStart(6, "0")})` : ""} · Public Domain`,
      license: "Public Domain (NIH NIAID)",
      suggestedKind: "diagram",
      suggestedCaption: defaultBlindedCaption("diagram"),
      width: info.width,
      height: info.height,
    });
  }
  return hits;
}

/**
 * Searches the public-domain NIH NIAID BioArt Source collection (6,800+ professional medical illustrator
 * vectors of organs, cells, nephrons, immune cells, microbes, and anatomical structures) via Wikimedia Commons'
 * CORS-enabled index (`intitle:"NIH BioArt"`), deduplicating color variants per BioArt ID.
 */
export async function searchNihBioArtImages(query: string): Promise<OnlineImageHit[]> {
  const q = query.trim();
  if (!q) return [];
  const fullQuery = `intitle:"NIH BioArt" ${q} filetype:bitmap`.trim();
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: fullQuery,
    gsrlimit: "24",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "640",
  });
  const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const res = await getText(url);
  if (res.status < 200 || res.status >= 300) throw new Error(`NIH BioArt search returned HTTP ${res.status}`);
  return parseNihBioArtResponse(JSON.parse(res.text));
}

export function parseReactomeSearchResponse(rawJson: unknown): OnlineImageHit[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const results = Array.isArray((rawJson as { results?: unknown[] }).results)
    ? (rawJson as { results: { typeName?: string; entries?: Record<string, unknown>[] }[] }).results
    : [];
  const hits: OnlineImageHit[] = [];
  const seen = new Set<string>();

  for (const group of results) {
    const entries = Array.isArray(group?.entries) ? group.entries : [];
    for (const entry of entries) {
      const stId = String(entry.stId ?? "").trim();
      if (!stId || !/^R-HSA-\d+$/i.test(stId) || seen.has(stId)) continue;
      seen.add(stId);
      const name = stripHtml(String(entry.name ?? "Human biological pathway")).slice(0, 120);
      const summation = stripHtml(String(entry.summation ?? entry.exactType ?? "")).slice(0, 260);
      if (!name) continue;
      // ehld=true automatically serves Reactome's textbook-style Enhanced High Level Diagram when available, else detailed pathway diagram
      const thumbUrl = `https://reactome.org/ContentService/exporter/diagram/${encodeURIComponent(stId)}.png?quality=5&title=true&ehld=true&diagramProfile=Modern`;
      const fullUrl = `https://reactome.org/ContentService/exporter/diagram/${encodeURIComponent(stId)}.png?quality=8&title=true&ehld=true&diagramProfile=Modern`;
      const pageUrl = `https://reactome.org/PathwayBrowser/#/${encodeURIComponent(stId)}`;
      hits.push({
        id: `rc_${stId}`,
        source: "reactome",
        title: `${name} (Reactome)`,
        thumbUrl,
        fullUrl,
        pageUrl,
        description: summation || `${name} — curated human biological pathway diagram (${stId})`,
        attribution: `Reactome Pathway Knowledgebase (${stId}) · CC0 / CC-BY 4.0`,
        license: "CC0 / CC-BY 4.0 (Reactome)",
        suggestedKind: "diagram",
        suggestedCaption: defaultBlindedCaption("diagram"),
        width: 1000,
        height: 700,
      });
      if (hits.length >= 12) return hits;
    }
  }
  return hits;
}

/**
 * Searches Reactome's open-access human pathway knowledgebase (EMBL-EBI / OICR / NYU)
 * and returns textbook-style EHLD & molecular pathway diagram PNGs via ContentService.
 */
export async function searchReactomePathways(query: string): Promise<OnlineImageHit[]> {
  const q = query.trim();
  if (!q) return [];
  const params = new URLSearchParams({
    query: q,
    species: "Homo sapiens",
    types: "Pathway",
    cluster: "true",
  });
  const url = `https://reactome.org/ContentService/search/query?${params.toString()}`;
  const res = await getText(url);
  if (res.status === 404) return []; // Reactome returns 404 when zero entries match
  if (res.status < 200 || res.status >= 300) throw new Error(`Reactome search returned HTTP ${res.status}`);
  return parseReactomeSearchResponse(JSON.parse(res.text));
}

const OPENI_IT_MAP: Record<OnlineSearchCategory, string> = {
  all: "",
  bioart: "",
  reactome: "",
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
  if (!q || category === "bioart" || category === "reactome") return { hits: [] };
  const params = new URLSearchParams({ query: q, m: "1", n: "16" });
  const it = OPENI_IT_MAP[category];
  if (it) params.set("it", it);
  const url = `https://openi.nlm.nih.gov/api/search?${params.toString()}`;
  try {
    const res = await getText(url);
    if (res.status < 200 || res.status >= 300) {
      return { hits: [], error: `Open-i returned HTTP ${res.status}` };
    }
    return { hits: parseOpenIResponse(JSON.parse(res.text), category) };
  } catch (e) {
    return {
      hits: [],
      error: `NIH Open-i blocked browser CORS (${(e as Error).message}). Wikimedia Commons, NIH BioArt & Reactome results still work in browser, or use the Windows/Android app for Open-i.`,
    };
  }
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
  // Prefer thumbUrl (max ~640px) if fullUrl fails or is huge; try thumbUrl if >= 400px or fullUrl first.
  let rawDataUrl: string;
  try {
    rawDataUrl = await fetchImageAsDataUrl(hit.thumbUrl || hit.fullUrl);
  } catch {
    rawDataUrl = await fetchImageAsDataUrl(hit.fullUrl);
  }
  const scaled = await downscaleDataUrl(rawDataUrl, 1200);
  const kind = overrides?.kind ?? hit.suggestedKind;
  const origin: MediaOrigin =
    hit.source === "bioart"
      ? "bioart"
      : hit.source === "reactome"
        ? "reactome"
        : hit.source === "wikimedia"
          ? "wikimedia"
          : "openi";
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
 * Deterministically ranks Wikimedia / Open-i hits. For exhibits, labelled diagrams are penalised (they give the answer
 * away); for explanation images they're welcome — the student only sees them after answering.
 */
export function rankOnlineHits(hits: OnlineImageHit[], query: string, usedRefs: Set<string>, purpose: "exhibit" | "explanation" = "exhibit"): OnlineImageHit[] {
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
      if (purpose === "explanation" && DIAGRAM_SPOILER_RE.test(`${h.title} ${h.description}`)) score += 2;
      if (h.source === "bioart") {
        // NIH BioArt Source: vetted public-domain medical illustrator art — great for explanations and clean unlabelled biological exhibits
        score += purpose === "explanation" ? 3 : 1.5;
      }
      if (h.source === "reactome") {
        // Reactome Knowledgebase: curated human biological pathway & EHLD textbook diagrams — great for explanations
        score += purpose === "explanation" ? 3 : -1;
      }
      if (h.suggestedKind === "histology" || h.suggestedKind === "radiology" || h.suggestedKind === "dermatology" || h.suggestedKind === "microbiology" || h.suggestedKind === "pathology") {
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
 * Searches free open-access medical repositories (NIH BioArt Source + Reactome Pathways + Wikimedia Commons + NIH Open-i),
 * picks the best exam-safe image, caches it locally into the Reservoir with a blinded caption,
 * and returns the saved MediaItem (or null gracefully if none match or offline).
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
      ? { query: (input.testedConcept || input.title).replace(/[^\w\s-]/g, " ").split(/\s+/).filter(Boolean).slice(0, 6).join(" "), category: "all" as OnlineSearchCategory }
      : suggestOnlineImageQuery(input);
  if (!suggestion || !suggestion.query) return null;

  const [ba, rc, wm, oi] = await Promise.all([
    searchNihBioArtImages(suggestion.query).catch(() => [] as OnlineImageHit[]),
    purpose === "explanation" || suggestion.category === "reactome"
      ? searchReactomePathways(suggestion.query).catch(() => [] as OnlineImageHit[])
      : Promise.resolve([] as OnlineImageHit[]),
    suggestion.category === "bioart" || suggestion.category === "reactome"
      ? Promise.resolve([] as OnlineImageHit[])
      : searchWikimediaImages(suggestion.query, suggestion.category).catch(() => [] as OnlineImageHit[]),
    searchOpenIImages(suggestion.query, suggestion.category).then((r) => r.hits).catch(() => [] as OnlineImageHit[]),
  ]);
  if (signal?.aborted) return null;

  const ranked = rankOnlineHits([...ba, ...rc, ...wm, ...oi], suggestion.query, usedRefs, purpose);
  for (const hit of ranked.slice(0, 3)) {
    if (signal?.aborted) return null;
    // Reuse already-cached Reservoir item if same pageUrl exists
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
      // explanation images (often labelled diagrams) must never be picked later as a new question's exhibit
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
 * Searches NIH BioArt Source + Reactome Pathways + Wikimedia Commons + NIH Open-i for a medical figure matching a generated OR imported question,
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

  // Build search query: try structured visual suggestion first; for imported questions or explicit search, fall back to answer/title/topic.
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

  opts?.onStatus?.(`Searching NIH BioArt, Reactome, Wikimedia & Open-i for “${suggestion.query}”…`);
  const [ba, rc, wm, oi] = await Promise.all([
    searchNihBioArtImages(suggestion.query).catch(() => [] as OnlineImageHit[]),
    searchReactomePathways(suggestion.query).catch(() => [] as OnlineImageHit[]),
    suggestion.category === "bioart" || suggestion.category === "reactome"
      ? Promise.resolve([] as OnlineImageHit[])
      : searchWikimediaImages(suggestion.query, suggestion.category).catch(() => [] as OnlineImageHit[]),
    searchOpenIImages(suggestion.query, suggestion.category).then((r) => r.hits).catch(() => [] as OnlineImageHit[]),
  ]);
  if (signal?.aborted) return null;

  // Rank with exhibit scoring first so clean clinical images rise to the top, while still keeping NIH BioArt, Reactome & diagrams as fallbacks
  const ranked = rankOnlineHits([...ba, ...rc, ...wm, ...oi], suggestion.query, usedRefs, preferStem ? "exhibit" : "explanation");
  if (!ranked.length) return null;

  const hasVision = opts?.verifyWithVision !== false && !!imageAiConfig();
  let bestExplanation: VerifiedOnlineImageResult | null = null;

  for (let i = 0; i < Math.min(maxCheck, ranked.length); i++) {
    if (signal?.aborted) return null;
    const hit = ranked[i];

    // Download & downscale candidate before saving so rejected hits never pollute the Reservoir
    let dataUrl: string;
    let width = hit.width ?? 640;
    let height = hit.height ?? 480;
    const existing = existingPool.find((m) => m.sourceRef === hit.pageUrl && !usedMediaIds.has(m.id));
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
      hit.source === "reactome" || DIAGRAM_SPOILER_RE.test(`${hit.title} ${hit.description}`) ? "explanation" : "stem";
    let reason = placement === "explanation" ? "labelled diagram / pathway teaching figure" : "matched clinical image";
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
        // Vision check errored — fall back to heuristic only if we don't have a verified hit
        visionChecked = false;
      }
    }

    const saveAccepted = async (): Promise<MediaItem> => {
      if (existing) {
        const updated = existing.usage !== (placement === "explanation" ? "teaching" : "exhibit")
          ? await saveMedia({ ...existing, usage: placement === "explanation" ? "teaching" : "exhibit", caption: blindedCaption || existing.caption })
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
        origin:
          hit.source === "bioart"
            ? "bioart"
            : hit.source === "reactome"
              ? "reactome"
              : hit.source === "wikimedia"
                ? "wikimedia"
                : "openi",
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

    // Found a good explanation image — keep it as our fallback while checking if a later candidate is an unlabelled stem exhibit
    if (!bestExplanation) {
      const saved = await saveAccepted();
      bestExplanation = { media: saved, placement: "explanation", reason, visionChecked };
    }
  }

  return bestExplanation;
}
