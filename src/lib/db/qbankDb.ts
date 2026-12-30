// Local persistence on native IndexedDB (no server, no setup).
// Stores: sources (FA input + extracted facts), questions, blocks, sessions (one per block).
// Browser-only: import from client components.

import {linked} from "../conceptStore";
import type { Asset, Block, Flashcard, MediaItem, Note, PdfDoc, PdfHighlight, PdfPageText, Question, ReviewLog, Session, Source, SrsCard, TutorThread } from "../types";
import type { SyndromeDdxSchema, TopicClinicalBridge, WardEncounter } from "../ward/types";
import { clearExplicitDeletion, clearExplicitDeletions, recordExplicitDeletion } from "../sync/explicitDeletions";
import { withoutKey } from "../util/withoutKey";
import { repairAll, repairRecord } from "./repair";
import { yieldToEventLoop } from "../util/yield";

const DB_NAME = "fa-step1-qbank";
const DB_VERSION = 10;
let dbMutationEpoch = 1;
export function getDbMutationEpoch(): number {
  return dbMutationEpoch;
}
export function bumpDbMutationEpoch(): void {
  dbMutationEpoch++;
}
function catalogue(m:MediaItem):MediaItem{
 return {...m,dataUrl:""}
}
export async function mediaCatalogue():Promise<MediaItem[]>{
 const db=await openDb()
 return promisify(db.transaction("mediaMeta").objectStore("mediaMeta").getAll())
}
export async function mediaCount(){
 const db=await openDb()
 return promisify(db.transaction("media").objectStore("media").count())
}

interface StoreMap {
  sources: Source;
  questions: Question;
  blocks: Block;
  sessions: Session;
  pdfDocs: PdfDoc;
  pdfPages: PdfPageText;
  pdfHighlights: PdfHighlight;
  cards: SrsCard;
  reviewLogs: ReviewLog;
  tutorThreads: TutorThread;
  notes: Note;
  flashcards: Flashcard;
  assets: Asset;
  media: MediaItem;
  wardEncounters: WardEncounter;
  ddxSchemas: SyndromeDdxSchema;
  clinicalChains: TopicClinicalBridge;
}
export type StoreName = keyof StoreMap;

export const STUDY_STORES: readonly StoreName[] = [
  "blocks",
  "questions",
  "sessions",
  "sources",
  "cards",
  "reviewLogs",
  "tutorThreads",
  "notes",
  "flashcards",
  "pdfHighlights",
  "assets",
  "media",
  "wardEncounters",
  "ddxSchemas",
  "clinicalChains",
];

export const PDF_STORES: readonly StoreName[] = ["pdfDocs", "pdfPages"];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const upgradeTx = req.transaction!;
      const ensureIndex = (storeName: string, indexName: string, keyPath: string) => {
        const os = upgradeTx.objectStore(storeName);
        if (!os.indexNames.contains(indexName)) os.createIndex(indexName, keyPath, { unique: false });
      };
      if (!db.objectStoreNames.contains("changes")) {
        const changes = db.createObjectStore("changes",{keyPath:"revision",autoIncrement:true});
        changes.createIndex("record",["store","key"]);
        db.createObjectStore("syncState");
        changes.add({store:"blocks",key:null,at:Date.now()});
      }
      if (!db.objectStoreNames.contains("sources")) db.createObjectStore("sources", { keyPath: "id" });
      if (!db.objectStoreNames.contains("questions")) {
        const qs = db.createObjectStore("questions", { keyPath: "id" });
        qs.createIndex("blockId", "blockId", { unique: false });
      }
      if (!db.objectStoreNames.contains("blocks")) db.createObjectStore("blocks", { keyPath: "id" });
      if (!db.objectStoreNames.contains("sessions")) db.createObjectStore("sessions", { keyPath: "blockId" });
      if (!db.objectStoreNames.contains("pdfDocs")) db.createObjectStore("pdfDocs", { keyPath: "id" });
      if (!db.objectStoreNames.contains("pdfPages")) {
        const pp = db.createObjectStore("pdfPages", { keyPath: "id" });
        pp.createIndex("docId", "docId", { unique: false });
      }
      if (!db.objectStoreNames.contains("pdfHighlights")) {
        const ph = db.createObjectStore("pdfHighlights", { keyPath: "id" });
        ph.createIndex("docId", "docId", { unique: false });
      }
      if (!db.objectStoreNames.contains("cards")) db.createObjectStore("cards", { keyPath: "id" });
      if (!db.objectStoreNames.contains("reviewLogs")) {
        const rl = db.createObjectStore("reviewLogs", { keyPath: "id" });
        rl.createIndex("cardId", "cardId", { unique: false });
      }
      if (!db.objectStoreNames.contains("tutorThreads")) db.createObjectStore("tutorThreads", { keyPath: "questionId" });
      if (!db.objectStoreNames.contains("notes")) {
        const ns = db.createObjectStore("notes", { keyPath: "id" });
        ns.createIndex("questionId", "questionId", { unique: false });
      }
      if (!db.objectStoreNames.contains("flashcards")) db.createObjectStore("flashcards", { keyPath: "id" });
      if (!db.objectStoreNames.contains("assets")) db.createObjectStore("assets", { keyPath: "id" });
      if (!db.objectStoreNames.contains("wardEncounters")) {
        const we = db.createObjectStore("wardEncounters", { keyPath: "id" });
        we.createIndex("questionId", "questionId", { unique: false });
      }
      if (!db.objectStoreNames.contains("ddxSchemas")) {
        const dx = db.createObjectStore("ddxSchemas", { keyPath: "id" });
        dx.createIndex("system", "system", { unique: false });
      }
      if (!db.objectStoreNames.contains("clinicalChains")) {
        const cc = db.createObjectStore("clinicalChains", { keyPath: "id" });
        cc.createIndex("system", "system", { unique: false });
      }
      if (!db.objectStoreNames.contains("media")) {
        const ms = db.createObjectStore("media", { keyPath: "id" });
        ms.createIndex("system", "system", { unique: false });
        ms.createIndex("kind", "kind", { unique: false });
      }
      if(!db.objectStoreNames.contains("mediaMeta")){
        const index=db.createObjectStore("mediaMeta",{keyPath:"id"})
        const cursor=upgradeTx.objectStore("media").openCursor()
        cursor.onsuccess=()=>{const c=cursor.result;if(c){index.put(catalogue(c.value));c.continue()}}
      }
      // v10 indexes for faster exam-scoped and status-scoped queries on larger libraries
      ensureIndex("questions", "exam", "exam");
      ensureIndex("blocks", "exam", "exam");
      ensureIndex("wardEncounters", "exam", "exam");
      ensureIndex("cards", "due", "due");
      ensureIndex("reviewLogs", "reviewedAt", "reviewedAt");
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("Database upgrade blocked by another open tab. Please close other tabs of this app and reload."));
    };
    req.onsuccess = () => {req.result.onversionchange=()=>{req.result.close();dbPromise=null}; resolve(req.result)};
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("Could not open IndexedDB"));
    };
  });
  return dbPromise;
}

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<S extends StoreName, R>(
  store: S,
  mode: IDBTransactionMode,
  fn: (os: IDBObjectStore) => Promise<R> | R,
): Promise<R> {
  const db = await openDb();
  const t = mode==="readwrite"?writeTransaction(db,[store]):db.transaction(store,mode);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Transaction aborted"));
  });
  const os = t.objectStore(store);
  try {
    const [result] = await Promise.all([fn(os), done]);
    return result;
  } catch (error) {
    try { t.abort(); } catch { /* already finished */ }
    await done.catch(() => undefined);
    throw error;
  }
}

export async function getOne<S extends StoreName>(store: S, key: string): Promise<StoreMap[S] | undefined> {
  return repairRecord(store, await tx(store, "readonly", (os) => promisify(os.get(key) as IDBRequest<StoreMap[S] | undefined>)));
}

export async function getAll<S extends StoreName>(store: S): Promise<StoreMap[S][]> {
  return repairAll(store, await tx(store, "readonly", (os) => promisify(os.getAll() as IDBRequest<StoreMap[S][]>)));
}

// Save the foreground decision and its elapsed time across the shift atomically.
// A cursor avoids holding every completed case and all of its images in memory.
export async function saveShiftDecision(next:WardEncounter, tick:(e:WardEncounter,minutes:number)=>WardEncounter){
 await tx("wardEncounters","readwrite",os=>{
  const current=os.get(next.id)
  current.onsuccess=()=>{
   const before=current.result as WardEncounter|undefined
   if(before&&(before.clockMin>next.clockMin||before.turns.length>next.turns.length||before.status==="done"&&next.status!=="done")){
     os.transaction.abort()
     return
   }
   mark(os,next.id);os.put(linked("wardEncounters",next))
   if(!before||next.clockMin===before.clockMin)return
   const cursor=os.openCursor()
   cursor.onsuccess=()=>{
    const row=cursor.result
    if(!row)return
    const other=row.value as WardEncounter
    if(other.id!==next.id&&other.shiftId===next.shiftId&&other.truth&&other.status==="active"){
      mark(os,other.id);row.update({...tick(other,next.clockMin-before.clockMin),updatedAt:Math.max(Date.now(),other.updatedAt+1)})
    }
    row.continue()
   }
  }
 })
}

export async function putOne<S extends StoreName>(store: S, value: StoreMap[S]): Promise<void> {
  let writtenKey = "";
  await tx(store, "readwrite", (os) => {
    writtenKey = String((value as unknown as Record<string, unknown>)[os.keyPath as string] ?? "");
    record(os,value);os.put(linked(store,repairRecord(store,value)));
    if(store==="media")os.transaction.objectStore("mediaMeta").put(catalogue(value as MediaItem));
  });
  if (writtenKey) clearExplicitDeletion(store, writtenKey);
}

/**
 * Atomic read-modify-write in one readwrite transaction: background writers (explanations, figure lookups) that
 * touch the same record can't overwrite each other's changes. `fn` returns the new value, or undefined to skip.
 */
export async function updateOne<S extends StoreName>(
  store: S,
  key: string,
  fn: (current: StoreMap[S] | undefined) => StoreMap[S] | undefined,
): Promise<StoreMap[S] | undefined> {
  let out: StoreMap[S] | undefined;
  await tx(store, "readwrite", (os) =>
    new Promise<void>((resolve, reject) => {
      const req = os.get(key) as IDBRequest<StoreMap[S] | undefined>;
      req.onsuccess = () => {
        try {
          const next = fn(repairRecord(store, req.result));
          if (next) {
            record(os, next);
            os.put(linked(store, next));
            if (store === "media") os.transaction.objectStore("mediaMeta").put(catalogue(next as MediaItem));
          }
          out = next;
          resolve();
        } catch (e) {
          reject(e);
        }
      };
      req.onerror = () => reject(req.error);
    }),
  );
  return out;
}

export async function putMany<S extends StoreName>(store: S, values: StoreMap[S][]): Promise<void> {
  if (!values.length) return;
  await tx(store, "readwrite", (os) => {
    for (const v of values){record(os,v);os.put(linked(store,repairRecord(store,v)));if(store==="media")os.transaction.objectStore("mediaMeta").put(catalogue(v as MediaItem))}
  });
}

function estimateRecordBytes(v: unknown): number {
  if (!v || typeof v !== "object") return 256;
  const o = v as { dataUrl?: unknown; text?: unknown; stem?: unknown };
  let bytes = 512;
  if (typeof o.dataUrl === "string") bytes += o.dataUrl.length;
  if (typeof o.text === "string") bytes += o.text.length;
  if (typeof o.stem === "string") bytes += o.stem.length;
  return bytes;
}

function yieldEventLoop(ms = 0): Promise<void> {
  return yieldToEventLoop(ms);
}

/**
 * Writes records to IndexedDB in small, byte-budgeted transactions with yields between chunks.
 * Prevents Android WebView OOM / WAL spikes when saving hundreds of MB of figures or questions.
 */
export async function putManyChunked<S extends StoreName>(
  store: S,
  values: StoreMap[S][],
  opts?: {
    chunkSize?: number;
    maxChunkBytes?: number;
    yieldMs?: number;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<void> {
  if (!values.length) return;
  const maxItems = Math.max(1, opts?.chunkSize ?? (store === "media" || store === "assets" ? 8 : 50));
  const maxBytes = Math.max(256 * 1024, opts?.maxChunkBytes ?? 2 * 1024 * 1024);
  const yieldMs = Math.max(0, opts?.yieldMs ?? 4);
  const total = values.length;

  let i = 0;
  while (i < total) {
    const batch: StoreMap[S][] = [];
    let batchBytes = 0;
    while (i < total && batch.length < maxItems) {
      const item = values[i];
      const sz = estimateRecordBytes(item);
      if (batch.length > 0 && batchBytes + sz > maxBytes) break;
      batch.push(item);
      batchBytes += sz;
      i++;
    }
    await putMany(store, batch);
    opts?.onProgress?.(i, total);
    if (i < total) {
      await yieldEventLoop(yieldMs);
    }
  }
}

/** Returns only primary keys for a store (tiny memory footprint even for 500 MB media stores). */
export async function getAllKeys<S extends StoreName>(store: S): Promise<string[]> {
  return tx(store, "readonly", (os) => promisify(os.getAllKeys() as IDBRequest<string[]>));
}

/** Fetches a small batch of records by key inside a single readonly transaction. */
export async function getManyByKeys<S extends StoreName>(store: S, keys: string[]): Promise<StoreMap[S][]> {
  if (!keys.length) return [];
  const rows = await tx(store, "readonly", (os) =>
    Promise.all(keys.map((k) => promisify(os.get(k) as IDBRequest<StoreMap[S] | undefined>))),
  );
  const out: StoreMap[S][] = [];
  for (const r of rows) {
    if (r !== undefined) out.push(repairRecord(store, r as StoreMap[S]));
  }
  return out;
}

/**
 * Streams a store in small key batches so callers (checksum, chunked export/write) never hold
 * the full 500 MB store in RAM at once.
 */
export async function forEachBatchByKeys<S extends StoreName>(
  store: S,
  keys: string[],
  batchSize: number,
  visitor: (batch: StoreMap[S][], done: number, total: number) => Promise<void> | void,
  yieldMs = 0,
): Promise<void> {
  const step = Math.max(1, batchSize);
  const total = keys.length;
  for (let i = 0; i < total; i += step) {
    const slice = keys.slice(i, i + step);
    const batch = await getManyByKeys(store, slice);
    await visitor(batch, Math.min(i + slice.length, total), total);
    if (i + step < total) {
      await yieldEventLoop(yieldMs);
    }
  }
}

/** Measures record count & total dataUrl bytes using a streaming cursor (never loads whole store into RAM). */
export async function measureStoreBytes(store: "media" | "assets"): Promise<{ count: number; bytes: number }> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, "readonly");
    const os = t.objectStore(store);
    let count = 0;
    let bytes = 0;
    const req = os.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      count++;
      const val = cursor.value as { dataUrl?: unknown } | undefined;
      if (val && typeof val.dataUrl === "string") {
        bytes += val.dataUrl.length;
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    t.oncomplete = () => resolve({ count, bytes });
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Cursor measurement aborted"));
  });
}

/**
 * Scans `media` or `assets` via cursor and returns ONLY `{ id -> { createdAt, bytes } }`,
 * dropping every `dataUrl` immediately so Android never OOMs while checking what is already local.
 */
export async function getRecordMetaMap(
  store: "media" | "assets",
): Promise<Map<string, { createdAt: number; bytes: number }>> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, "readonly");
    const os = t.objectStore(store);
    const map = new Map<string, { createdAt: number; bytes: number }>();
    const req = os.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const val = cursor.value as { id?: string; createdAt?: number; dataUrl?: string } | undefined;
      if (val && typeof val.id === "string") {
        map.set(val.id, {
          createdAt: typeof val.createdAt === "number" ? val.createdAt : 0,
          bytes: typeof val.dataUrl === "string" ? val.dataUrl.length : 0,
        });
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    t.oncomplete = () => resolve(map);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Cursor metadata scan aborted"));
  });
}

function recordTimestamp(rec: unknown): number {
  if (!rec || typeof rec !== "object") return 0;
  const r = rec as Record<string, unknown>;
  let max = 0;
  for (const field of [r.updatedAt, r.createdAt, r.savedAt, r.addedAt]) {
    if (typeof field === "number" && Number.isFinite(field) && field > max) max = field;
  }
  return max;
}

export async function deleteOne(store: StoreName, key: string): Promise<void> {
  let delTs = Date.now();
  await tx(store, "readwrite", (os) =>
    new Promise<void>((resolve, reject) => {
      const metaOs = store === "media" ? os.transaction.objectStore("mediaMeta") : os;
      const req = metaOs.get(key);
      req.onsuccess = () => {
        const prevTs = recordTimestamp(req.result);
        delTs = Math.max(Date.now(), prevTs + 1);
        mark(os, key, true, delTs);
        os.delete(key);
        if (store === "media") os.transaction.objectStore("mediaMeta").delete(key);
        resolve();
      };
      req.onerror = () => reject(req.error);
    }),
  );
  recordExplicitDeletion(store, key, delTs);
}

export async function deleteMany(store: StoreName, keys: string[]): Promise<void> {
  if (!keys.length) return;
  await tx(store, "readwrite", (os) => {
    for (const k of keys){mark(os,k,true);os.delete(k);if(store==="media")os.transaction.objectStore("mediaMeta").delete(k)}
  });
}

export async function getByIndex<
  S extends "questions" | "pdfPages" | "pdfHighlights" | "reviewLogs" | "notes" | "media" | "wardEncounters" | "ddxSchemas" | "clinicalChains",
>(
  store: S,
  index: string,
  value: string,
): Promise<StoreMap[S][]> {
  return repairAll(store, await tx(store, "readonly", (os) => promisify(os.index(index).getAll(value) as IDBRequest<StoreMap[S][]>)));
}

/** Deterministic PDF library order: Default PDF first, then custom sortOrder ascending, then newest addedAt first. */
export function sortPdfDocs<T extends Pick<PdfDoc, "id" | "addedAt" | "sortOrder" | "isDefault">>(docs: T[]): T[] {
  return [...docs].sort((a, b) => {
    const defDiff = (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
    if (defDiff !== 0) return defDiff;
    const aHasOrder = typeof a.sortOrder === "number" && Number.isFinite(a.sortOrder);
    const bHasOrder = typeof b.sortOrder === "number" && Number.isFinite(b.sortOrder);
    if (aHasOrder && bHasOrder && a.sortOrder !== b.sortOrder) return (a.sortOrder as number) - (b.sortOrder as number);
    if (aHasOrder !== bHasOrder) return aHasOrder ? -1 : 1;
    const addedDiff = b.addedAt - a.addedAt;
    if (addedDiff !== 0) return addedDiff;
    return a.id.localeCompare(b.id);
  });
}

/** PDF docs without their (large) blob, for listings. */
export async function listPdfDocs(): Promise<Omit<PdfDoc, "blob">[]> {
  const docs = await getAll("pdfDocs");
  return sortPdfDocs(docs.map((d) => withoutKey(d, "blob")));
}

export async function deletePdfDoc(docId: string): Promise<void> {
  const pages = await getByIndex("pdfPages", "docId", docId);
  const db = await openDb();
  const t = writeTransaction(db,["pdfDocs", "pdfPages"]);
  mark(t.objectStore("pdfDocs"),docId,true);t.objectStore("pdfDocs").delete(docId);
  for (const p of pages) t.objectStore("pdfPages").delete(p.id);
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function getQuestions(ids: string[]): Promise<Question[]> {
  const all = await tx("questions", "readonly", (os) =>
    Promise.all(ids.map((id) => promisify(os.get(id) as IDBRequest<Question | undefined>))),
  );
  return repairAll("questions", all.filter((q): q is Question => !!q));
}

/** Deletes a block, its session, and any questions no other block still references. Permanent Reservoir media items are preserved. */
export async function deleteBlock(blockId: string): Promise<void> {
  const [block, blocks] = await Promise.all([getOne("blocks", blockId), getAll("blocks")]);
  if (!block) return;
  const stillUsed = new Set<string>();
  for (const b of blocks) if (b.id !== blockId) b.questionIds.forEach((id) => stillUsed.add(id));
  const orphanIds = block.questionIds.filter((id) => !stillUsed.has(id));
  const assetIds = (await getQuestions(orphanIds))
    .flatMap((q) => (q.images ?? []).map((i) => i.assetId))
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  const db = await openDb();
  const t = writeTransaction(db,["blocks", "sessions", "questions", "cards", "assets"]);
  for(const id of assetIds) mark(t.objectStore("assets"),id,true);
  for(const name of ["blocks","sessions"])mark(t.objectStore(name),blockId,true);
  for (const id of assetIds) t.objectStore("assets").delete(id);
  t.objectStore("blocks").delete(blockId);
  t.objectStore("sessions").delete(blockId);
  for (const id of orphanIds) {
    mark(t.objectStore("questions"),id,true);
    mark(t.objectStore("cards"),"card_"+id,true);
    t.objectStore("questions").delete(id);
    // A mistake card is useless once its question is gone.
    t.objectStore("cards").delete(`card_${id}`);
  }
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  recordExplicitDeletion("blocks", blockId);
  for (const id of orphanIds) recordExplicitDeletion("questions", id);
}

/** Renames a saved block without touching its questions or exam session progress. */
export async function renameBlock(blockId: string, newTitle: string): Promise<Block | undefined> {
  const clean = newTitle.trim().slice(0, 160);
  if (!clean) return undefined;
  const block = await getOne("blocks", blockId);
  if (!block) return undefined;
  const updated: Block = { ...block, title: clean, updatedAt: Date.now() };
  await putOne("blocks", updated);
  return updated;
}

export async function saveBlockWithQuestions(block: Block, questions: Question[]): Promise<void> {
  await saveQuestionBlocks([{ block, questions }]);
}

export interface QuestionBlockWrite {
  block: Block;
  questions: Question[];
  assets?: Asset[];
  mediaItems?: MediaItem[];
}

/** Commit the entire import, including its figure records and sync metadata, or leave all stores unchanged. */
export async function saveQuestionBlocks(groups: readonly QuestionBlockWrite[]): Promise<void> {
  if (!groups.length) return;
  const db = await openDb();
  const stores: StoreName[] = ["blocks", "questions"];
  if (groups.some((g) => g.assets?.length)) stores.push("assets");
  if (groups.some((g) => g.mediaItems?.length)) stores.push("media");
  await new Promise<void>((resolve, reject) => {
    const t = writeTransaction(db, stores);
    let queueError: unknown;
    t.oncomplete = () => resolve();
    t.onabort = () => reject(queueError ?? t.error ?? new Error("Question save was aborted."));
    const write = <S extends StoreName>(store: S, value: StoreMap[S]) => {
      const os = t.objectStore(store);
      record(os, value);
      os.put(linked(store, value));
    };
    try {
      for (const { block, questions, assets = [], mediaItems = [] } of groups) {
        write("blocks", block);
        for (const q of questions) write("questions", q);
        for (const asset of assets) write("assets", asset);
        for (const media of mediaItems) {
          write("media", media);
          t.objectStore("mediaMeta").put(catalogue(media));
        }
      }
    } catch (error) {
      // IDB can throw synchronously (e.g. an unclonable record). Explicitly
      // abort so previously queued writes cannot commit after the rejection.
      queueError = error;
      t.abort();
    }
  });
}

/** Clears all records in the specified IndexedDB object stores in a single transaction. */
export async function clearStores(stores: readonly StoreName[]): Promise<void> {
  if (!stores.length) return;
  const db = await openDb();
  const unique = Array.from(new Set(stores)).filter((s) => db.objectStoreNames.contains(s));
  if (!unique.length) return;
  const t = db.transaction([...unique,"changes","syncState",...(unique.includes("media")?["mediaMeta"]:[])],"readwrite");
  t.objectStore("syncState").clear();
  if(STUDY_STORES.every(name=>unique.includes(name)))t.objectStore("changes").clear();
  if(unique.includes("media"))t.objectStore("mediaMeta").clear();
  for (const s of unique) { mark(t.objectStore(s),null);t.objectStore(s).clear(); }
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Clear transaction aborted"));
  });
  clearExplicitDeletions(unique);
}

/** Reject stale reviews across windows and commit the whole grade together. */
export async function commitRecall(before:SrsCard|undefined, draft:Flashcard|undefined, card:SrsCard, log:ReviewLog){
 const db=await openDb()
 return new Promise<void>((resolve,reject)=>{
 const t=writeTransaction(db,['flashcards','cards','reviewLogs'])
 t.oncomplete=()=>resolve()
 t.onabort=()=>reject(t.error??Error("Card changed in another session. Reload Quick Recall."))
 const cards=t.objectStore('cards'),req=cards.get(card.id)
 req.onsuccess=()=>{
 const old=req.result as SrsCard|undefined
 if(before?(!old||old.suspended||old.reps!==before.reps||old.due!==before.due):!!old){t.abort();return}
 mark(cards,card.id);mark(t.objectStore("reviewLogs"),log.id);
 if(draft)mark(t.objectStore("flashcards"),draft.id);
 if(draft)t.objectStore('flashcards').add(linked('flashcards',draft))
 cards.put(linked('cards',card))
 t.objectStore('reviewLogs').add(linked('reviewLogs',log))
 }
 })
}

// Changes commit with their records. The monotonically generated key is also the
// idle-check token. Never mark the search index or the PDF text cache for export.
export type Change={revision:number;store:StoreName;key:string|null;deleted?:boolean;at:number;imported?:boolean};
function writeTransaction(db:IDBDatabase,names:StoreName[]){
 const stores:string[]=[...names,"changes"];
 if(names.includes("media"))stores.push("mediaMeta");
 return db.transaction(stores,"readwrite");
}
function record(os:IDBObjectStore,value:unknown){
 mark(os,(value as Record<string,string>)[os.keyPath as string]);
}
function mark(os:IDBObjectStore,key:string|null,deleted=false,at=Date.now(),imported=false){
 dbMutationEpoch++;
 if(os.name==="pdfPages")return;
 const changes=os.transaction.objectStore("changes");
 // Only the latest mutation per primary key is needed, even by a device
 // several checkpoints behind. Never remove store-wide reset markers.
 if(key!==null){
  const previous=changes.index("record").getKey([os.name,key]);
  previous.onsuccess=()=>{if(previous.result!==undefined)changes.delete(previous.result)};
 }
 changes.add(imported?{store:os.name,key,deleted,at,imported:true}:{store:os.name,key,deleted,at});
}

/** Query a store by an IDBKeyRange on a secondary index (e.g., due cards <= now or recent reviewLogs). */
export async function getByIndexRange<S extends StoreName>(
 store: S,
 indexName: string,
 range: IDBKeyRange | IDBValidKey | null,
): Promise<StoreMap[S][]> {
 return tx(store, "readonly", async (os) => {
  if (!os.indexNames.contains(indexName)) return repairAll(store, await promisify(os.getAll()));
  return repairAll(store, await promisify(os.index(indexName).getAll(range ?? undefined)));
 });
}
export async function revision(){
 const db=await openDb();
 const row=await promisify(db.transaction("changes").objectStore("changes").openKeyCursor(null,"prev"));
 return Number(row?.primaryKey??0);
}
export async function changesSince(after:number,through:number):Promise<Change[]>{
 if(after>=through)return [];
 const db=await openDb();
 return promisify(db.transaction("changes").objectStore("changes").getAll(IDBKeyRange.bound(after,through,true)));
}
export async function syncState<T>(key:string,value?:T):Promise<T|undefined>{
 const db=await openDb();
 const t=db.transaction("syncState",value===undefined?"readonly":"readwrite");
 const os=t.objectStore("syncState");
 if(value===undefined)return promisify(os.get(key));
 if(value===null)os.delete(key);else os.put(value,key);
 await new Promise<void>((resolve,reject)=>{t.oncomplete=()=>resolve();t.onabort=()=>reject(t.error)});
}

// Re-read the foreground version inside the same transaction as the incoming
// write. A learner can continue grading while the network request is in flight.
export async function mergeIncoming(store:StoreName,key:string,resolve:(current:unknown,latest?:Change)=>unknown,incomingAt?:number){
 const db=await openDb();
 const t=writeTransaction(db,[store]), os=t.objectStore(store);
 const req=os.get(key);
 const latest=t.objectStore("changes").index("record").openCursor([store,key],"prev");
 return new Promise<boolean>((ok,fail)=>{
  let changed=false;
  t.oncomplete=()=>ok(changed);
  t.onabort=()=>fail(t.error??Error("Incoming record was invalid"));
  latest.onsuccess=()=>{
   try{
    const next=resolve(req.result,latest.result?.value as Change|undefined);
    if(next===req.result||JSON.stringify(next)===JSON.stringify(req.result))return;
    changed=true;
    if(next===undefined){os.delete(key);if(store==="media")t.objectStore("mediaMeta").delete(key)}
    else{
     if(!next||(next as Record<string,string>)[os.keyPath as string]!==key)throw Error("Record key mismatch");
     os.put(next);
     if(store==="media")t.objectStore("mediaMeta").put(catalogue(next as MediaItem));
    }
    mark(os,key,next===undefined,incomingAt??Date.now(),true);
   }catch{t.abort()}
  };
 });
}

// Resolve each incoming value against its current version before writing, in
// one transaction per batch, so a slow transfer cannot undo a local grade.
export async function mergeLiveRows<S extends "sessions"|"cards"|"blocks">(store:S,rows:StoreMap[S][],choose:(a:StoreMap[S],b:StoreMap[S])=>StoreMap[S]){
 for(let i=0;i<rows.length;i+=50){
  await tx(store,"readwrite",os=>{
   for(const incoming of rows.slice(i,i+50)){
    const key=String(incoming[os.keyPath as keyof typeof incoming]);
    const req=os.get(key);
    req.onsuccess=()=>{
     const next=req.result?choose(req.result,incoming):incoming;
     if(next!==req.result){mark(os,key);os.put(next)}
    }
   }
  })
 }
}
