// Guards that keep sync from deleting study data nobody chose to delete:
//   1. Items missing from this device in bulk, with no recorded deletion, count as lost (and come back), not deleted.
//   2. Items restored from a backup outlive deletions made before the restore, on every device.
//   3. A round that would delete a lot from this device stops before changing anything, and asks.

import {
  EXPLICIT_TOMBSTONE_STORES,
  type ExplicitDeletionMap,
  type ExplicitTombstoneStore,
} from "./explicitDeletions";
import type { StudySnapshot } from "./backup";

type Store = ExplicitTombstoneStore;
type IdsByStore = Partial<Record<Store, string[]>>;
type Tombstones = ExplicitDeletionMap;

export const RESTORED_ITEMS_KEY = "fa-qbank:restored-items";
/** Matches how long deletions are remembered. */
const RESTORED_TTL_MS = 180 * 24 * 60 * 60 * 1000;

/** More deletions than this in one round need a yes. Questions that go with their deleted block don't count. */
export const LARGE_DELETION_LIMIT = 20;
/** Emptying a whole section also needs a yes once it holds at least this many items. */
export const EMPTIED_SECTION_MIN = 5;

// ---------- 1. Lost, not deleted ----------

/**
 * `detected` = items that were here after the last sync and are gone now. Deleting something in the app always
 * records it in the explicit ledger, so a large unrecorded gap means the data was lost (a reset, a cleared
 * database, a round that overlapped one). Those items are left out, so the sync file puts them back.
 */
export function trustedBaselineDeletions(
  detected: Tombstones,
  explicit: Tombstones,
  localCount: (store: Store) => number,
): Tombstones {
  let unrecorded = 0;
  let emptied = false;
  for (const store of EXPLICIT_TOMBSTONE_STORES) {
    const missing = Object.keys(detected[store] ?? {}).filter((id) => explicit[store]?.[id] === undefined).length;
    unrecorded += missing;
    if (missing >= EMPTIED_SECTION_MIN && localCount(store) === 0) emptied = true;
  }
  if (unrecorded <= LARGE_DELETION_LIMIT && !emptied) return detected;
  const out: Tombstones = {};
  for (const store of EXPLICIT_TOMBSTONE_STORES) {
    const kept = Object.entries(detected[store] ?? {}).filter(([id]) => explicit[store]?.[id] !== undefined);
    if (kept.length) out[store] = Object.fromEntries(kept);
  }
  return out;
}

// ---------- 2. Restored items stay restored ----------

export function loadRestoredItems(now = Date.now()): Tombstones {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RESTORED_ITEMS_KEY) ?? "{}") as Record<string, unknown> | null;
    const out: Tombstones = {};
    for (const store of EXPLICIT_TOMBSTONE_STORES) {
      const rec = parsed?.[store];
      if (!rec || typeof rec !== "object") continue;
      const kept = Object.entries(rec as Record<string, unknown>).filter(
        (e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] >= now - RESTORED_TTL_MS,
      );
      if (kept.length) out[store] = Object.fromEntries(kept);
    }
    return out;
  } catch {
    return {};
  }
}

/** Remembers that these items were put back on purpose at `at`. Returns false when it couldn't be saved. */
export function markItemsRestored(ids: IdsByStore, at = Date.now()): boolean {
  if (typeof window === "undefined") return false;
  const map = loadRestoredItems();
  let changed = false;
  for (const store of EXPLICIT_TOMBSTONE_STORES) {
    for (const id of ids[store] ?? []) {
      if (!id) continue;
      const rec = (map[store] ??= {});
      rec[id] = Math.max(rec[id] ?? 0, at);
      changed = true;
    }
  }
  if (!changed) return true;
  try {
    window.localStorage.setItem(RESTORED_ITEMS_KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function clearRestoredItems(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(RESTORED_ITEMS_KEY);
  } catch {
    /* ignore */
  }
}

/** The ids of everything in a snapshot that sync could delete. */
export function restorableIds(snapshot: StudySnapshot): IdsByStore {
  const out: IdsByStore = {};
  for (const store of EXPLICIT_TOMBSTONE_STORES) {
    const ids = ((snapshot[store] ?? []) as { id: string }[]).map((x) => x.id);
    if (ids.length) out[store] = ids;
  }
  return out;
}

function timestampOf(item: { updatedAt?: number; createdAt?: number }): number {
  if (typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)) return item.updatedAt;
  return typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : 0;
}

/**
 * The time a restored item needs so it outlives the deletion that would remove it, or null when nothing has to
 * change. It is one tick past that deletion, not "now": a real edit made after the deletion still wins the merge,
 * and other devices (older app versions too) keep the item because a newer edit already beats a deletion.
 */
function revivedAt(ts: number, deletedAt: number | undefined, restoredAt: number | undefined): number | null {
  if (typeof deletedAt !== "number" || deletedAt <= ts) return null;
  return typeof restoredAt === "number" && restoredAt >= deletedAt ? deletedAt + 1 : null;
}

export function reviveRestoredItems(snapshot: StudySnapshot, tombstones: Tombstones, restored: Tombstones): StudySnapshot {
  let next = snapshot;
  for (const store of EXPLICIT_TOMBSTONE_STORES) {
    const tombs = tombstones[store];
    const back = restored[store];
    const items = (snapshot[store] ?? []) as { id: string; updatedAt?: number; createdAt?: number }[];
    if (!tombs || !back || !items.length) continue;
    // Sources and Reservoir images carry no updatedAt; their merges compare createdAt
    const field = store === "sources" || store === "media" ? "createdAt" : "updatedAt";
    let changed = false;
    const revived = items.map((item) => {
      const at = revivedAt(timestampOf(item), tombs[item.id], back[item.id]);
      if (at === null) return item;
      changed = true;
      return { ...item, [field]: at };
    });
    if (changed) next = { ...next, [store]: revived } as StudySnapshot;
  }
  return next;
}

/** The same for Reservoir images, which stay in the database while a large sync runs. Updates `meta` in place. */
export async function reviveRestoredMedia(
  db: {
    forEachBatch: (keys: string[], visit: (batch: { id: string; createdAt: number }[]) => Promise<void>) => Promise<void>;
    put: (items: { id: string; createdAt: number }[]) => Promise<void>;
  },
  meta: Map<string, { createdAt: number; bytes: number }>,
  tombstones: Tombstones,
  restored: Tombstones,
): Promise<number> {
  const due = new Map<string, number>();
  for (const [id, deletedAt] of Object.entries(tombstones.media ?? {})) {
    const local = meta.get(id);
    const at = local ? revivedAt(local.createdAt, deletedAt, restored.media?.[id]) : null;
    if (at !== null) due.set(id, at);
  }
  if (!due.size) return 0;
  await db.forEachBatch([...due.keys()], async (batch) => {
    await db.put(batch.map((item) => ({ ...item, createdAt: due.get(item.id)! })));
  });
  for (const [id, at] of due) meta.set(id, { ...meta.get(id)!, createdAt: at });
  return due.size;
}

/**
 * Local Reservoir images a round would delete: older than their deletion, and not restored since. `remoteAt` gives
 * the sync file's copy, when it is known: one newer than the deletion means the image was put back elsewhere.
 */
export function mediaDueForDeletion(
  meta: Map<string, { createdAt: number }>,
  tombstones: Tombstones,
  restored: Tombstones,
  remoteAt?: (id: string) => number | undefined,
): string[] {
  const out: string[] = [];
  for (const [id, deletedAt] of Object.entries(tombstones.media ?? {})) {
    const local = meta.get(id);
    if (!local || deletedAt <= local.createdAt) continue;
    if ((restored.media?.[id] ?? 0) >= deletedAt || (remoteAt?.(id) ?? 0) > deletedAt) continue;
    out.push(id);
  }
  return out;
}

// ---------- 3. Ask before a large deletion ----------

export interface DeletionHold {
  /** Everything the round wanted to delete from this device */
  ids: IdsByStore;
  total: number;
  /** For the question on screen, e.g. "4 blocks, 40 questions" */
  detail: string;
  /** Newest of the deletions, so keeping the items beats all of them even if another device's clock runs fast */
  deletedAt: number;
}

export class LargeDeletionError extends Error {
  readonly hold: DeletionHold;
  constructor(hold: DeletionHold) {
    super(
      `Sync stopped: it would delete ${hold.total} items from this device (${hold.detail}). Nothing was deleted. Choose whether to keep them.`,
    );
    this.name = "LargeDeletionError";
    this.hold = hold;
  }
}

export function deletionHoldOf(e: unknown): DeletionHold | null {
  return e instanceof LargeDeletionError ? e.hold : null;
}

const LABELS: Record<Store, [string, string]> = {
  blocks: ["block", "blocks"],
  questions: ["question", "questions"],
  notes: ["note", "notes"],
  flashcards: ["flashcard", "flashcards"],
  pdfHighlights: ["PDF highlight", "PDF highlights"],
  media: ["library image", "library images"],
  sources: ["source", "sources"],
  wardEncounters: ["ward encounter", "ward encounters"],
  ddxSchemas: ["DDx schema", "DDx schemas"],
  clinicalChains: ["clinical chain", "clinical chains"],
};

/** What a round would delete from THIS device, when that is large enough to need a yes; otherwise null. */
export function findLargeDeletion(input: {
  /** This device's data before the round */
  local: StudySnapshot;
  deletedIdsByStore: IdsByStore;
  /** Reservoir images here before the round, and which of them would go (only when `local` leaves images out) */
  localMediaCount?: number;
  deletedMediaIds?: string[];
  tombstones: Tombstones;
}): DeletionHold | null {
  const ids: IdsByStore = {};
  const localCounts: Partial<Record<Store, number>> = {};
  for (const store of EXPLICIT_TOMBSTONE_STORES) {
    const here = new Set(((input.local[store] ?? []) as { id: string }[]).map((x) => x.id));
    localCounts[store] = here.size;
    const gone = (input.deletedIdsByStore[store] ?? []).filter((id) => here.has(id));
    if (gone.length) ids[store] = gone;
  }
  if (input.deletedMediaIds) {
    localCounts.media = input.localMediaCount ?? input.deletedMediaIds.length;
    if (input.deletedMediaIds.length) ids.media = input.deletedMediaIds;
  }

  // Deleting one block of 40 questions is one decision, not 41
  const goneBlocks = new Set(ids.blocks ?? []);
  const withBlock = new Set<string>();
  for (const b of input.local.blocks) if (goneBlocks.has(b.id)) for (const q of b.questionIds) withBlock.add(q);
  const blockOf = new Map(input.local.questions.map((q) => [q.id, q.blockId]));
  const looseQuestions = (ids.questions ?? []).filter((id) => !withBlock.has(id) && !goneBlocks.has(blockOf.get(id) ?? ""));

  let decisions = 0;
  let emptied = false;
  let total = 0;
  let deletedAt = 0;
  const parts: string[] = [];
  for (const store of EXPLICIT_TOMBSTONE_STORES) {
    const gone = ids[store];
    if (!gone?.length) continue;
    const counted = store === "questions" ? looseQuestions.length : gone.length;
    decisions += counted;
    if (counted >= EMPTIED_SECTION_MIN && counted === localCounts[store]) emptied = true;
    total += gone.length;
    parts.push(`${gone.length} ${LABELS[store][gone.length === 1 ? 0 : 1]}`);
    for (const id of gone) deletedAt = Math.max(deletedAt, input.tombstones[store]?.[id] ?? 0);
  }
  if (decisions <= LARGE_DELETION_LIMIT && !emptied) return null;
  return { ids, total, detail: parts.join(", "), deletedAt };
}

/** "Keep my copy": the next round puts these items back in the sync file instead of deleting them here. */
export function keepHeldItems(hold: DeletionHold): boolean {
  return markItemsRestored(hold.ids, Math.max(Date.now(), hold.deletedAt));
}
