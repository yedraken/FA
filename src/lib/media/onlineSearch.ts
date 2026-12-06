// Free online medical image search via Wikimedia Commons (CORS-friendly everywhere)
// and NIH/NLM Open-i (works natively in Electron & Android; graceful fallback in browser).

import { fetchImageAsDataUrl, getText } from "../ai/transport";
import type { MediaItem, MediaKind, MediaOrigin, OrganSystem } from "../types";
import { defaultBlindedCaption, downscaleDataUrl, newMediaId, normalizeTags, saveMedia } from "./reservoir";

export type OnlineSearchCategory =
  | "all"
  | "histology"
  | "radiology"
  | "ecg"
  | "dermatology"
  | "microbiology"
  | "pathology";

export const ONLINE_CATEGORIES: { id: OnlineSearchCategory; label: string; kind: MediaKind; queryBoost: string }[] = [
  { id: "all", label: "All Medical", kind: "other", queryBoost: "" },
  { id: "histology", label: "Histology", kind: "histology", queryBoost: "histopathology H&E stain" },
  { id: "radiology", label: "Radiology", kind: "radiology", queryBoost: "radiograph CT MRI" },
  { id: "ecg", label: "ECG", kind: "ecg", queryBoost: "ECG electrocardiogram" },
  { id: "dermatology", label: "Derm / Clinical", kind: "dermatology", queryBoost: "rash lesion skin" },
  { id: "microbiology", label: "Micro / Smears", kind: "microbiology", queryBoost: "gram stain smear microscopy" },
  { id: "pathology", label: "Gross Path", kind: "pathology", queryBoost: "gross pathology specimen" },
];

export interface OnlineImageHit {
  id: string;
  source: "wikimedia" | "openi";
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
    if (/icon|logo|flag|symbol|commons-logo|wiki/i.test(cleanTitle)) continue;

    const meta = info.extmetadata ?? {};
    const desc = stripHtml(meta.ImageDescription?.value ?? meta.ObjectName?.value ?? "").slice(0, 260);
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
  const fullQuery = `${q} ${boost} filetype:bitmap`.trim();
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

const OPENI_IT_MAP: Record<OnlineSearchCategory, string> = {
  all: "",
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
  if (!q) return { hits: [] };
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
      error: `NIH Open-i blocked browser CORS (${(e as Error).message}). Wikimedia Commons results still work in browser, or use the Windows/Android app for Open-i.`,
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
  const origin: MediaOrigin = hit.source === "wikimedia" ? "wikimedia" : "openi";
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
    .filter((h) => !usedRefs.has(h.pageUrl) && !usedRefs.has(h.fullUrl))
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
 * Searches free open-access medical repositories (Wikimedia Commons + NIH Open-i),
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

  const [wm, oi] = await Promise.all([
    searchWikimediaImages(suggestion.query, suggestion.category).catch(() => [] as OnlineImageHit[]),
    searchOpenIImages(suggestion.query, suggestion.category).then((r) => r.hits).catch(() => [] as OnlineImageHit[]),
  ]);
  if (signal?.aborted) return null;

  const ranked = rankOnlineHits([...wm, ...oi], suggestion.query, usedRefs, purpose);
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
