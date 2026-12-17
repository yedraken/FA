// Local persistence on native IndexedDB (no server, no setup).
// Stores: sources (FA input + extracted facts), questions, blocks, sessions (one per block).
// Browser-only: import from client components.

import {linked} from "../conceptStore";
import type { Asset, Block, Flashcard, MediaItem, Note, PdfDoc, PdfHighlight, PdfPageText, Question, ReviewLog, Session, Source, SrsCard, TutorThread } from "../types";
import type { SyndromeDdxSchema, TopicClinicalBridge, WardEncounter } from "../ward/types";

const DB_NAME = "fa-step1-qbank";
const DB_VERSION = 8;
function catalogue(m:MediaItem):MediaItem{
 const {dataUrl,...meta}=m
 return {...meta,dataUrl:""}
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
        const cursor=req.transaction!.objectStore("media").openCursor()
        cursor.onsuccess=()=>{const c=cursor.result;if(c){index.put(catalogue(c.value));c.continue()}}
      }
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("Database upgrade blocked by another open tab. Please close other tabs of this app and reload."));
    };
    req.onsuccess = () => resolve(req.result);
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
  const t = db.transaction(store==="media"&&mode==="readwrite"?["media","mediaMeta"]:store, mode);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Transaction aborted"));
  });
  const os = t.objectStore(store);
  const result = await fn(os);
  await done;
  return result;
}

export async function getOne<S extends StoreName>(store: S, key: string): Promise<StoreMap[S] | undefined> {
  return tx(store, "readonly", (os) => promisify(os.get(key) as IDBRequest<StoreMap[S] | undefined>));
}

export async function getAll<S extends StoreName>(store: S): Promise<StoreMap[S][]> {
  return tx(store, "readonly", (os) => promisify(os.getAll() as IDBRequest<StoreMap[S][]>));
}

export async function putOne<S extends StoreName>(store: S, value: StoreMap[S]): Promise<void> {
  await tx(store, "readwrite", (os) => {
    os.put(linked(store,value));
    if(store==="media")os.transaction.objectStore("mediaMeta").put(catalogue(value as MediaItem));
  });
}

export async function putMany<S extends StoreName>(store: S, values: StoreMap[S][]): Promise<void> {
  if (!values.length) return;
  await tx(store, "readwrite", (os) => {
    for (const v of values){os.put(linked(store,v));if(store==="media")os.transaction.objectStore("mediaMeta").put(catalogue(v as MediaItem))}
  });
}

export async function deleteOne(store: StoreName, key: string): Promise<void> {
  await tx(store, "readwrite", (os) => {
    os.delete(key);
    if(store==="media")os.transaction.objectStore("mediaMeta").delete(key);
  });
}

export async function deleteMany(store: StoreName, keys: string[]): Promise<void> {
  if (!keys.length) return;
  await tx(store, "readwrite", (os) => {
    for (const k of keys){os.delete(k);if(store==="media")os.transaction.objectStore("mediaMeta").delete(k)}
  });
}

export async function getByIndex<
  S extends "questions" | "pdfPages" | "pdfHighlights" | "reviewLogs" | "notes" | "media" | "wardEncounters" | "ddxSchemas" | "clinicalChains",
>(
  store: S,
  index: string,
  value: string,
): Promise<StoreMap[S][]> {
  return tx(store, "readonly", (os) => promisify(os.index(index).getAll(value) as IDBRequest<StoreMap[S][]>));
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
  return sortPdfDocs(docs.map(({ blob: _blob, ...rest }) => rest));
}

export async function deletePdfDoc(docId: string): Promise<void> {
  const pages = await getByIndex("pdfPages", "docId", docId);
  const db = await openDb();
  const t = db.transaction(["pdfDocs", "pdfPages"], "readwrite");
  t.objectStore("pdfDocs").delete(docId);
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
  return all.filter((q): q is Question => !!q);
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
  const t = db.transaction(["blocks", "sessions", "questions", "cards", "assets"], "readwrite");
  for (const id of assetIds) t.objectStore("assets").delete(id);
  t.objectStore("blocks").delete(blockId);
  t.objectStore("sessions").delete(blockId);
  for (const id of orphanIds) {
    t.objectStore("questions").delete(id);
    // A mistake card is useless once its question is gone.
    t.objectStore("cards").delete(`card_${id}`);
  }
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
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
  const db = await openDb();
  const t = db.transaction(["blocks", "questions"], "readwrite");
  t.objectStore("blocks").put(block);
  for (const q of questions) t.objectStore("questions").put(linked("questions",q));
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

/** Clears all records in the specified IndexedDB object stores in a single transaction. */
export async function clearStores(stores: readonly StoreName[]): Promise<void> {
  if (!stores.length) return;
  const db = await openDb();
  const unique = Array.from(new Set(stores)).filter((s) => db.objectStoreNames.contains(s));
  if (!unique.length) return;
  const t = db.transaction(unique.includes("media")?[...unique,"mediaMeta"]:unique, "readwrite");
  if(unique.includes("media"))t.objectStore("mediaMeta").clear();
  for (const s of unique) t.objectStore(s).clear();
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Clear transaction aborted"));
  });
}

/** Reject stale reviews across windows and commit the whole grade together. */
export async function commitRecall(before:SrsCard|undefined, draft:Flashcard|undefined, card:SrsCard, log:ReviewLog){
 const db=await openDb()
 return new Promise<void>((resolve,reject)=>{
 const t=db.transaction(['flashcards','cards','reviewLogs'],'readwrite')
 t.oncomplete=()=>resolve()
 t.onabort=()=>reject(t.error??Error("Card changed in another session. Reload Quick Recall."))
 const cards=t.objectStore('cards'),req=cards.get(card.id)
 req.onsuccess=()=>{
 const old=req.result as SrsCard|undefined
 if(before?(!old||old.suspended||old.reps!==before.reps||old.due!==before.due):!!old){t.abort();return}
 if(draft)t.objectStore('flashcards').add(linked('flashcards',draft))
 cards.put(linked('cards',card))
 t.objectStore('reviewLogs').add(linked('reviewLogs',log))
 }
 })
}
