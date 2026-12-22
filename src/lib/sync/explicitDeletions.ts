// Persistent ledger of explicit user deletions (e.g. deleting an image from the Media Reservoir,
// deleting a note/flashcard/highlight/block). Unlike baseline diffs, explicit deletions survive
// relinking, first-time Drive merges, and lite-mode (includeMedia=false) without ever falsely
// tombstoning remote items that were simply never downloaded locally.

export const EXPLICIT_DELETIONS_KEY = "fa-qbank:explicit-deletions";
const EXPLICIT_DELETION_TTL_MS = 180 * 24 * 60 * 60 * 1000;

export const EXPLICIT_TOMBSTONE_STORES = [
  "blocks",
  "questions",
  "notes",
  "flashcards",
  "pdfHighlights",
  "media",
  "sources",
  "wardEncounters",
  "ddxSchemas",
  "clinicalChains",
] as const;

export type ExplicitTombstoneStore = (typeof EXPLICIT_TOMBSTONE_STORES)[number];
export type ExplicitDeletionMap = Partial<Record<ExplicitTombstoneStore, Record<string, number>>>;

const STORE_SET = new Set<string>(EXPLICIT_TOMBSTONE_STORES);

function isExplicitStore(store: string): store is ExplicitTombstoneStore {
  return STORE_SET.has(store);
}

function readRaw(now = Date.now()): ExplicitDeletionMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(EXPLICIT_DELETIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const cutoff = now - EXPLICIT_DELETION_TTL_MS;
    const out: ExplicitDeletionMap = {};
    for (const store of EXPLICIT_TOMBSTONE_STORES) {
      const rec = parsed[store];
      if (!rec || typeof rec !== "object") continue;
      const clean: Record<string, number> = {};
      for (const [id, ts] of Object.entries(rec as Record<string, unknown>)) {
        if (id && typeof ts === "number" && Number.isFinite(ts) && ts >= cutoff) {
          clean[id] = ts;
        }
      }
      if (Object.keys(clean).length) out[store] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

function writeRaw(map: ExplicitDeletionMap): void {
  if (typeof window === "undefined") return;
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(EXPLICIT_DELETIONS_KEY);
    } else {
      window.localStorage.setItem(EXPLICIT_DELETIONS_KEY, JSON.stringify(map));
    }
  } catch {
    /* ignore storage quota */
  }
}

export function loadExplicitDeletions(now = Date.now()): ExplicitDeletionMap {
  return readRaw(now);
}

export function recordExplicitDeletion(store: string, id: string, now = Date.now()): void {
  if (!id || !isExplicitStore(store) || typeof window === "undefined") return;
  const map = readRaw(now);
  if (!map[store]) map[store] = {};
  const prev = map[store]![id] ?? 0;
  map[store]![id] = Math.max(prev, now);
  writeRaw(map);
}

export function clearExplicitDeletion(store: string, id: string, now = Date.now()): void {
  if (!id || !isExplicitStore(store) || typeof window === "undefined") return;
  const map = readRaw(now);
  const rec = map[store];
  if (!rec || !(id in rec)) return;
  delete rec[id];
  if (Object.keys(rec).length === 0) delete map[store];
  writeRaw(map);
}

export function clearExplicitDeletions(stores?: readonly string[], now = Date.now()): void {
  if (typeof window === "undefined") return;
  if (!stores) {
    try {
      window.localStorage.removeItem(EXPLICIT_DELETIONS_KEY);
    } catch {
      /* ignore */
    }
    return;
  }
  const map = readRaw(now);
  let changed = false;
  for (const s of stores) {
    if (isExplicitStore(s) && map[s]) {
      delete map[s];
      changed = true;
    }
  }
  if (changed) writeRaw(map);
}
