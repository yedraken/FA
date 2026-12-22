// Optional folder/Drive protocol. Immutable batches are the commit point. No
// device overwrites another device's files or needs to download old media.
import {
  changesSince,
  getAllKeys,
  getOne,
  mergeIncoming,
  revision,
  STUDY_STORES,
  syncState,
  type StoreName,
} from "../db/qbankDb";
import {
  BACKUP_APP_ID,
  mergeStudySnapshots,
  parseStudySnapshot,
  reconcilePdfManifestToLocalDocs,
  type PdfManifestEntry,
} from "./backup";
import { getOrCreateDeviceId, type SyncProgress } from "./fileSync";

export interface JournalTarget {
  id: string;
  names: Set<string>;
  read: (name: string) => Promise<string>;
  write: (name: string, text: string) => Promise<void>;
}
type Entry = {
  store: StoreName;
  key: string;
  at: number;
  value?: unknown;
  deleted?: boolean;
  image?: string[];
};
type Batch = {
  includesMedia?: boolean;
  device: string;
  seq: number;
  parts: string[];
  media: string[];
  base: boolean;
};
type State = {
  through: number;
  seq: number;
  seen: Record<string, number>;
  digests: Map<string, string>;
  removed: Map<string, number>;
};
type Options = {
  signal?: AbortSignal;
  onProgress?: (p: SyncProgress) => void;
  onCoreSynced?: () => void;
};
const head = /^fa-log-(dev_[a-z0-9-]+)-(\d+)-([a-f0-9]{64})\.json$/;
const blobName = (hash: string) => "fa-part-" + hash + ".json";
export async function digest(text: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
async function readChecked(t: JournalTarget, name: string, hash: string) {
  if (!t.names.has(name))
    throw Error(
      "Incomplete sync. Wait for the folder to finish downloading, then retry or use a full backup.",
    );
  const text = await t.read(name);
  if ((await digest(text)) !== hash)
    throw Error("Sync checksum mismatch. No checkpoint was advanced.");
  return text;
}
export function orderedHeads(names: Set<string>, seen: Record<string, number>) {
  const list = [...names]
    .flatMap((name) => {
      const m = name.match(head);
      return m ? [{ device: m[1], seq: Number(m[2]), hash: m[3], name }] : [];
    })
    .sort((a, b) => a.seq - b.seq || a.device.localeCompare(b.device));
  const next = { ...seen };
  const known = new Set(list.map((x) => x.device + ":" + x.seq));
  for (const [device, seq] of Object.entries(seen))
    if (!known.has(device + ":" + seq))
      throw Error(
        "A previously synced journal is missing. Check the folder or restore the original files.",
      );
  const needed = list.filter((h) => h.seq > (seen[h.device] ?? 0));
  for (const h of needed) {
    if (h.seq !== (next[h.device] ?? 0) + 1)
      throw Error(
        "Missing or conflicting sync batch. Retry after folder sync completes or use full recovery.",
      );
    next[h.device] = h.seq;
  }
  return needed;
}
const idOf = (s: StoreName, k: string) => JSON.stringify([s, k]);
const heavy = (s: StoreName) => s === "assets" || s === "media";
const timestamp = (o: unknown) => {
  const row = o as {
    updatedAt?: number;
    createdAt?: number;
    answeredAt?: number;
    completedAt?: number;
    reviewedAt?: number;
  };
  return (
    row?.updatedAt ??
    row?.completedAt ??
    row?.reviewedAt ??
    row?.answeredAt ??
    row?.createdAt ??
    0
  );
};
function snapshot(store: StoreName, value: unknown) {
  return parseStudySnapshot({
    app: BACKUP_APP_ID,
    [store]: value ? [value] : [],
  });
}
export function combine(store: StoreName, local: unknown, remote: unknown) {
  if (!local) return remote;
  const merged = mergeStudySnapshots(
    snapshot(store, local),
    snapshot(store, remote),
  ).merged;
  return merged[store as keyof typeof merged] instanceof Array
    ? (merged[store as keyof typeof merged] as unknown[])[0]
    : local;
}
export async function exchange(
  target: JournalTarget,
  includeMedia: boolean,
  opts: Options = {},
) {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(
      "fa-journal:" + target.id,
      { ifAvailable: true },
      (lock) => {
        if (!lock) throw Error("Sync already running in another window");
        return exchangeLocked(target, includeMedia, opts);
      },
    );
  }
  return exchangeLocked(target, includeMedia, opts);
}
async function exchangeLocked(
  target: JournalTarget,
  includeMedia: boolean,
  opts: Options,
) {
  const started = Date.now(),
    device = getOrCreateDeviceId();
  if (!/^dev_[a-z0-9-]+$/.test(device) || device === "dev_local")
    throw Error("A persistent device identifier is required for journal sync.");
  const stateKey =
    "journal-v1:" + device + ":" + target.id + ":" + includeMedia;
  const state: State = (await syncState<State>(stateKey)) ?? {
    through: 0,
    seq: 0,
    seen: {},
    digests: new Map(),
    removed: new Map(),
  };
  const heads = orderedHeads(target.names, state.seen);
  const through = await revision();
  if (!heads.length && through === state.through)
    return { pulled: 0, sent: 0, bytes: 0, elapsed: Date.now() - started };
  const changes = await changesSince(state.through, through);
  const dirty = new Map(changes.map((c) => [idOf(c.store, c.key ?? ""), c]));
  const batches: Batch[] = [];
  let pulled = 0,
    sent = 0,
    bytes = 0;
  const put = async (name: string, text: string) => {
    opts.signal?.throwIfAborted();
    if (!target.names.has(name)) {
      await target.write(name, text);
      target.names.add(name);
      bytes += new TextEncoder().encode(text).length;
    }
  };
  const part = async (text: string) => {
    const hash = await digest(text);
    await put(blobName(hash), text);
    return hash;
  };
  const fetchPart = async (hash: string) => {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Bad chunk reference");
    return readChecked(target, blobName(hash), hash);
  };
  for (const h of heads) {
    const batch = JSON.parse(
      await readChecked(target, h.name, h.hash),
    ) as Batch;
    if (
      batch.device !== h.device ||
      batch.seq !== h.seq ||
      !Array.isArray(batch.parts) ||
      !Array.isArray(batch.media)
    )
      throw Error("Invalid sync manifest");
    batches.push(batch);
  }
  // Index newest entries before downloading image bytes. Later checkpoints
  // supersede earlier batches from the same writer.
  const incoming = new Map<string, Entry>();
  const newestBase = new Map<string, number>();
  for (const b of batches)
    if (b.base && (!includeMedia || b.includesMedia))
      newestBase.set(b.device, b.seq);
  const priority = new Set<string>();
  for (const phase of ["parts", "media"] as const) {
    incoming.clear();
    for (const b of batches) {
      if (b.seq < (newestBase.get(b.device) ?? 0)) continue;
      for (const hash of b[phase]) {
        opts.signal?.throwIfAborted();
        const rows = JSON.parse(await fetchPart(hash)) as Entry[];
        for (const e of rows) {
          if (
            !(STUDY_STORES.includes(e.store) || e.store === "pdfDocs") ||
            typeof e.key !== "string" ||
            !Number.isFinite(e.at) ||
            (!e.deleted && (!e.value || typeof e.value !== "object"))
          )
            throw Error("Invalid sync entry");
          if (e.store === "media" && !includeMedia && !e.deleted) continue;
          const id = idOf(e.store, e.key),
            old = incoming.get(id);
          if (
            old &&
            !old.deleted &&
            !e.deleted &&
            !heavy(e.store) &&
            e.store !== "pdfDocs"
          ) {
            e.value = combine(e.store, old.value, e.value);
            e.at = Math.max(e.at, old.at);
          } else if (old && old.at > e.at) continue;
          incoming.set(id, e);
        }
      }
    }
    const pdfs: PdfManifestEntry[] = [];
    let done = 0;
    const work = [...incoming];
    if (phase === "media")
      work.sort(
        (a, b) =>
          Number(priority.has(b[1].key)) - Number(priority.has(a[1].key)),
      );
    for (const [id, e] of work) {
      opts.signal?.throwIfAborted();
      if (e.store === "pdfDocs") {
        if (!e.deleted) pdfs.push(e.value as PdfManifestEntry);
        continue;
      }
      if (e.store === "questions" && !e.deleted) {
        const q = e.value as import("../types").Question;
        if (q.createdAt > Date.now() - 86400000 * 7)
          for (const im of q.images ?? []) {
            if (im.assetId) priority.add(im.assetId);
            if (im.mediaId) priority.add(im.mediaId);
          }
      }
      const localChange = dirty.get(id);
      if (
        (state.removed.get(id) ?? 0) >= e.at ||
        (localChange?.deleted && localChange.at >= e.at)
      )
        continue;
      const hash = await digest(JSON.stringify([e.value, e.image, e.deleted]));
      if (!localChange && state.digests.get(id) === hash) continue;
      if (e.image) {
        let dataUrl = "";
        for (const chunk of e.image) {
          opts.signal?.throwIfAborted();
          const cacheKey = "received:" + chunk;
          const cached = await syncState<string>(cacheKey);
          const text =
            cached && (await digest(cached)) === chunk
              ? cached
              : await fetchPart(chunk);
          if (!cached) await syncState(cacheKey, text);
          dataUrl += JSON.parse(text);
        }
        e.value = { ...(e.value as object), dataUrl };
      }
      if (
        await mergeIncoming(
          e.store,
          e.key,
          (local, latest) => {
            const hasUnsyncedLocal =
              !!latest && !latest.imported && latest.revision > state.through;
            if (hasUnsyncedLocal && latest.deleted && latest.at >= e.at) return local;
            if (e.deleted)
              return e.at > Math.max(timestamp(local), hasUnsyncedLocal ? latest.at : 0)
                ? undefined
                : local;
            return combine(e.store, local, e.value);
          },
          e.at,
        )
      )
        pulled++;
      if (e.image)
        for (const chunk of e.image) await syncState("received:" + chunk, null);
      if (e.deleted) state.removed.set(id, e.at);
      state.digests.set(id, hash);
      opts.onProgress?.({
        stage: phase === "parts" ? "core" : "media",
        label: "Applying " + e.store,
        percent: Math.round((100 * ++done) / incoming.size),
      });
    }
    if (pdfs.length) await reconcilePdfManifestToLocalDocs(pdfs);
    if (phase === "parts") opts.onCoreSynced?.();
  }
  for (const b of batches) state.seen[b.device] = b.seq;
  // Snapshot only keys covered by the initial watermark. Concurrent writes stay
  // dirty for the next exchange. A periodic base bounds replay for new devices.
  const seq = (state.seen[device] ?? 0) + 1;
  if (state.seq > (state.seen[device] ?? 0))
    throw Error(
      "This folder lacks the last published batch. Check the linked target.",
    );
  const base =
    state.through === 0 ||
    (seq % 32 === 0 && changes.length > 0) ||
    changes.some((c) => c.key === null);
  const batch: Batch = {
    device,
    seq,
    includesMedia: includeMedia,
    base,
    parts: [],
    media: [],
  };
  const hasExplicitMediaDeletions =
    !includeMedia &&
    [...dirty.values()].some((c) => c.store === "media" && c.deleted && c.key !== null);
  const stores: StoreName[] = [
    "pdfDocs",
    ...STUDY_STORES.filter((s) => !heavy(s)),
    "assets",
    ...(includeMedia || hasExplicitMediaDeletions ? ["media" as const] : []),
  ];
  for (const store of stores) {
    const mediaDeletesOnly = store === "media" && !includeMedia;
    const keys = base && !mediaDeletesOnly ? new Set(await getAllKeys(store)) : new Set<string>();
    for (const c of dirty.values())
      if (c.store === store && c.key !== null && (!mediaDeletesOnly || c.deleted)) keys.add(c.key);
    if (base)
      for (const id of state.removed.keys()) {
        const [s, k] = JSON.parse(id);
        if (s === store) keys.add(k);
      }
    const list = heavy(store) ? batch.media : batch.parts;
    let buffer: Entry[] = [],
      length = 0;
    const flush = async () => {
      if (buffer.length) list.push(await part(JSON.stringify(buffer)));
      buffer = [];
      length = 0;
    };
    let count = 0;
    for (const key of keys) {
      if (count++ % 20 === 0)
        opts.onProgress?.({
          stage: heavy(store) ? "media" : "writing",
          label: "Sending " + store,
          percent: Math.round((100 * count) / keys.size),
          canPause: true,
        });
      opts.signal?.throwIfAborted();
      const id = idOf(store, key),
        c = dirty.get(id);
      const record = await getOne(store, key);
      if (!record && !c?.deleted && !state.removed.has(id)) continue;
      const e: Entry = {
        store,
        key,
        at: c?.at ?? state.removed.get(id) ?? (timestamp(record) || 1),
      };
      if (!record) {
        e.deleted = true;
        state.removed.set(id, e.at);
      } else {
        state.removed.delete(id);
        if (store === "pdfDocs") {
          const {
            id,
            name,
            size,
            pageCount,
            pageOffset,
            addedAt,
            fingerprint,
            lastPage,
            updatedAt,
            category,
            outline,
            outlineVersion,
          } = record as import("../types").PdfDoc;
          e.value = {
            id,
            name,
            size,
            pageCount,
            pageOffset,
            addedAt,
            fingerprint,
            lastPage,
            updatedAt,
            category,
            outline,
            outlineVersion,
          };
        } else if (heavy(store) && "dataUrl" in record) {
          const { dataUrl, ...meta } = record;
          e.value = meta;
          e.image = [];
          for (let i = 0; i < dataUrl.length; i += 1024 * 1024)
            e.image.push(
              await part(JSON.stringify(dataUrl.slice(i, i + 1024 * 1024))),
            );
        } else e.value = record;
      }
      const hash = await digest(JSON.stringify([e.value, e.image, e.deleted]));
      if (!base && state.digests.get(id) === hash) continue;
      state.digests.set(id, hash);
      sent++;
      buffer.push(e);
      length += JSON.stringify(e).length;
      if (length > 500000 || buffer.length >= 200) await flush();
    }
    await flush();
  }
  if (sent) {
    const text = JSON.stringify(batch);
    await put(
      "fa-log-" + device + "-" + seq + "-" + (await digest(text)) + ".json",
      text,
    );
    state.seq = state.seen[device] = seq;
  }
  state.through = through;
  await syncState(stateKey, state);
  return { pulled, sent, bytes, elapsed: Date.now() - started };
}
