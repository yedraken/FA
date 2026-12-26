// Zero-backend Google Drive Sync via Google Identity Services (OAuth 2.0) + Drive REST API v3.
// Uses least-privilege `drive.file` scope: only accesses the app's own "USMLE Studio Sync" folder.
// Study Core (questions, progress, notes, flashcards, media) syncs separately from optional PDFs
// so phones with limited storage never download huge PDFs unless explicitly selected.

import { timeoutSignal } from "../util/abort";
import { getOne, putOne } from "../db/qbankDb";
import { indexPdf } from "../pdf/pdfLibrary";
import type { PdfDoc } from "../types";
import {
  collectCoreSnapshot,
  importSnapshotFromBlob,
  type MergeSummary,
  type PdfManifestEntry,
  type StudySnapshot,
} from "./backup";

export const DRIVE_SYNC_FOLDER = "USMLE Studio Sync";
export const CORE_FILENAME = "usmle-studio-core.json";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export interface DriveUser {
  displayName: string;
  emailAddress: string;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  sha256Checksum?:string;
  size?: number;
  modifiedTime?: string;
}

export interface CloudPdfItem {
  docId: string;
  pdfFileId: string;
  metaFileId?: string;
  name: string;
  size: number;
  pageCount: number;
  pageOffset: number;
  modifiedTime?: string;
}

export interface DriveSyncState {
  folderId: string;
  coreFile?: DriveFileMeta;
  cloudPdfs: CloudPdfItem[];
}

// ---------- Google OAuth 2.0 (Electron System Browser Loopback+PKCE & Web GIS) ----------

export type OAuthEnvironment = "electron_desktop" | "web_browser" | "android_webview" | "unsupported_origin";

interface NativeGoogleOAuthBridge {
  googleOAuthStart?: (opts: {
    clientId: string;
    clientSecret?: string;
    scope?: string;
    prompt?: string;
  }) => Promise<{ accessToken: string; refreshToken?: string; expiresAt: number }>;
  googleOAuthRefresh?: (opts: {
    clientId: string;
    clientSecret?: string;
    refreshToken: string;
  }) => Promise<{ accessToken: string; refreshToken?: string; expiresAt: number }>;
}

function getNativeOAuthBridge(): NativeGoogleOAuthBridge | undefined {
  const g = globalThis as { faNative?: NativeGoogleOAuthBridge };
  return g.faNative?.googleOAuthStart ? g.faNative : undefined;
}

export function detectOAuthEnvironment(
  win: { location?: { protocol?: string; origin?: string }; navigator?: { userAgent?: string }; Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } } | undefined =
    typeof window !== "undefined" ? (window as unknown as { location?: { protocol?: string; origin?: string }; navigator?: { userAgent?: string }; Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }) : undefined,
): OAuthEnvironment {
  if (getNativeOAuthBridge()) return "electron_desktop";
  if (!win) return "unsupported_origin";
  const cap = win.Capacitor;
  if (cap?.isNativePlatform?.() && cap?.getPlatform?.() === "android") return "android_webview";
  const ua = win.navigator?.userAgent || "";
  if (/;\s*wv\)/i.test(ua) && /Android/i.test(ua)) return "android_webview";
  const proto = win.location?.protocol || "";
  if (proto === "http:" || proto === "https:") return "web_browser";
  return "unsupported_origin";
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (cfg: {
          client_id: string;
          scope: string;
          callback: (resp: GisTokenResponse) => void;
          error_callback?: (err: { type?: string; message?: string }) => void;
        }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
      };
    };
  };
}

let gisLoadPromise: Promise<void> | null = null;

export function loadGisScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Google Drive sign-in requires a browser."));
  if ((window as GisWindow).google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;
  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => {
        gisLoadPromise = null;
        reject(new Error("Could not load Google Sign-In script (check your internet connection)."));
      });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error("Could not load Google Sign-In script (check your internet connection)."));
    };
    document.head.appendChild(script);
  });
  return gisLoadPromise;
}

export async function requestDriveAccessToken(
  clientId: string,
  prompt: "" | "consent" | "select_account" = "select_account",
  opts?: { clientSecret?: string; refreshToken?: string; forceInteractive?: boolean },
): Promise<{ accessToken: string; refreshToken?: string; expiresAt: number }> {
  const cid = clientId.trim();
  const env = detectOAuthEnvironment();

  if (env === "electron_desktop") {
    const bridge = getNativeOAuthBridge()!;
    if (!cid) {
      throw new Error("Enter your Google OAuth Desktop Client ID first (see the 2-minute Desktop setup steps).");
    }
    // Try silent refresh first if we already have a refresh token and user isn't forcing account switch
    if (opts?.refreshToken && !opts?.forceInteractive && bridge.googleOAuthRefresh) {
      try {
        return await bridge.googleOAuthRefresh({
          clientId: cid,
          clientSecret: opts.clientSecret,
          refreshToken: opts.refreshToken,
        });
      } catch {
        // Refresh token expired/revoked — fall through to fresh system-browser login
      }
    }
    return bridge.googleOAuthStart!({
      clientId: cid,
      clientSecret: opts?.clientSecret,
      scope: DRIVE_SCOPE,
      prompt: prompt === "select_account" ? "select_account consent" : prompt || "consent",
    });
  }

  if (env === "android_webview") {
    throw new Error(
      "Google blocks OAuth sign-in inside Android WebViews (Error 400 / disallowed_useragent). Use Simple File / Folder Sync above with Google Drive, OneDrive, or Syncthing instead — no OAuth needed!",
    );
  }

  if (env === "unsupported_origin") {
    throw new Error(
      `Google OAuth popups cannot run from "${typeof window !== "undefined" ? window.location.origin : "this origin"}" (Google secure-response-handling policy). Use Simple File / Folder Sync above, or open MQB in Electron Desktop / a standard http(s) browser.`,
    );
  }

  if (!cid) throw new Error("Enter your Google OAuth Web Client ID first.");
  await loadGisScript();
  const oauth2 = (window as GisWindow).google?.accounts?.oauth2;
  if (!oauth2) throw new Error("Google Identity Services did not initialize.");

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: cid,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || "Google Drive sign-in was cancelled."));
          return;
        }
        const ttl = Number(resp.expires_in) || 3500;
        resolve({ accessToken: resp.access_token, expiresAt: Date.now() + ttl * 1000 });
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || "Google sign-in popup was closed or blocked."));
      },
    });
    client.requestAccessToken({ prompt });
  });
}

// ---------- Google Drive REST API v3 ----------

const transient = (status:number)=>status===429||status>=500;
const backoff = (attempt:number)=>new Promise(resolve=>setTimeout(resolve,500*2**attempt+Math.random()*200));
async function retryRead(request:()=>Promise<Response>){
  for(let attempt=0;;attempt++){
    try{
      const response=await request();
      if(!transient(response.status)||attempt>=3)return response;
      await response.body?.cancel();
    }catch(e){if(attempt>=3)throw e}
    await backoff(attempt);
  }
}

// ---------- Session: keeps long syncs alive past the ~1 hour access-token lifetime ----------

export interface DriveToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

interface DriveSession extends DriveToken {
  /** Gets a new token without user interaction where the platform allows it (Electron refresh token). */
  refresh?: () => Promise<DriveToken>;
  /** Earlier tokens of this session: callers that captured one at the start of a long sync keep working. */
  previous: Set<string>;
  onRefresh?: (t: DriveToken) => void;
}

let session: DriveSession | null = null;
let refreshing: Promise<string> | null = null;
const REFRESH_MARGIN_MS = 5 * 60_000;

/** Registers the connected account's token and how to renew it. Pass null on disconnect. */
export function setDriveSession(
  t: (DriveToken & { refresh?: () => Promise<DriveToken>; onRefresh?: (t: DriveToken) => void }) | null,
): void {
  session = t ? { ...t, previous: new Set() } : null;
  refreshing = null;
}

function renew(): Promise<string> {
  const s = session!;
  refreshing ??= s.refresh!()
    .then((t) => {
      if (session === s) {
        s.previous.add(s.accessToken);
        s.accessToken = t.accessToken;
        s.expiresAt = t.expiresAt;
        if (t.refreshToken) s.refreshToken = t.refreshToken;
        s.onRefresh?.(t);
      }
      return t.accessToken;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** The current token for `token`'s session, renewed first when it expires within the margin (or `force`). */
async function liveToken(token: string, opts: { force?: boolean; marginMs?: number } = {}): Promise<string> {
  const s = session;
  if (!s || (s.accessToken !== token && !s.previous.has(token))) return token;
  const soon = s.expiresAt - Date.now() < (opts.marginMs ?? REFRESH_MARGIN_MS);
  if ((opts.force || soon) && s.refresh) {
    try {
      return await renew();
    } catch {
      return s.accessToken;
    }
  }
  return s.accessToken;
}

/**
 * Call at the start of a sync, while the click that started it still counts as a user gesture (browsers only
 * allow the Google sign-in popup then): renews the token if it would expire within `minValidMs`.
 * Returns the token to use for the whole sync.
 */
export async function ensureFreshDriveToken(token: string, minValidMs = 20 * 60_000): Promise<string> {
  return liveToken(token, { marginMs: minValidMs });
}

async function driveFetch(token: string, url: string, init?: RequestInit): Promise<Response> {
  const send = async (t: string) => {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${t}`);
    const request = () => fetch(url, { ...init, headers });
    // Retry reads only. A lost POST response may already have created a file.
    return !init?.method || init.method === "GET" ? retryRead(request) : request();
  };
  let res = await send(await liveToken(token));
  // A 401 is rejected before Drive acts on the request, so one retry with a renewed token is safe.
  if (res.status === 401 && session?.refresh && (session.accessToken === token || session.previous.has(token))) {
    await res.body?.cancel().catch(() => {});
    res = await send(await liveToken(token, { force: true }));
  }
  if (res.status === 401) {
    throw new Error("Google Drive session expired — click Connect Google Drive to sign in again.");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let detail = body.slice(0, 200);
    try {
      const parsed = JSON.parse(body) as { error?: { message?: string } };
      if (parsed.error?.message) detail = parsed.error.message;
    } catch {
      /* keep raw */
    }
    throw new Error(`Google Drive error (${res.status}): ${detail || res.statusText}`);
  }
  return res;
}

export async function fetchDriveUser(token: string): Promise<DriveUser> {
  const res = await driveFetch(token, "https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)");
  const data = (await res.json()) as { user?: Partial<DriveUser> };
  return {
    displayName: data.user?.displayName || "Google Account",
    emailAddress: data.user?.emailAddress || "",
  };
}

export async function findOrCreateSyncFolder(token: string): Promise<string> {
  const q = `name='${DRIVE_SYNC_FOLDER.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const listUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`;
  const res = await driveFetch(token, listUrl);
  const data = (await res.json()) as { files?: { id: string; name: string }[] };
  if ((data.files?.length??0)>1) throw Error("Multiple USMLE Studio Sync folders found in Drive. Check which copy contains your data before continuing.");
  if (data.files?.length) return data.files[0].id;

  const createRes = await driveFetch(token, "https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: DRIVE_SYNC_FOLDER,
      mimeType: "application/vnd.google-apps.folder",
    }),
  });
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function listDriveSyncFiles(token: string, folderId: string): Promise<DriveFileMeta[]> {
  const q = `'${folderId}' in parents and trashed=false`;
  const files:DriveFileMeta[]=[];
  let cursor="";
  const tokens=new Set<string>();
  do {
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,mimeType,size,modifiedTime,sha256Checksum)&pageSize=1000${cursor?"&pageToken="+encodeURIComponent(cursor):""}`;
  const res = await driveFetch(token, url);
  const data = (await res.json()) as { files?: { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string;sha256Checksum?:string }[] };
  cursor=(data as {nextPageToken?:string}).nextPageToken??"";
  if(cursor&&tokens.has(cursor))throw Error("Drive returned a repeated page. Retry before syncing.");
  tokens.add(cursor);
  files.push(...(data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    sha256Checksum:f.sha256Checksum,
    size: f.size ? Number(f.size) : undefined,
    modifiedTime: f.modifiedTime,
  })));
  }while(cursor);
  return files;
}

async function uploadMultipart(
  token: string,
  folderId: string,
  name: string,
  mimeType: string,
  bodyBlob: Blob,
  existingFileId?: string,
): Promise<DriveFileMeta> {
  const meta = existingFileId ? { name } : { name, parents: [folderId] };
  // Drive expects RFC 2387 multipart/related with metadata first.
  const boundary="fa_"+crypto.randomUUID().toLowerCase();
  const form=new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify(meta),
    `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    bodyBlob,
    `\r\n--${boundary}--\r\n`
  ],{type:"multipart/related; boundary="+boundary});
  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,sha256Checksum`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,sha256Checksum`;
  const res = await driveFetch(token, url, {
    method: existingFileId ? "PATCH" : "POST",
    headers:{"Content-Type":form.type},
    body: form,
  });
  return uploadReceipt(res,bodyBlob.size,existingFileId);
}

async function uploadReceipt(res:Response,expected:number,existing?:string):Promise<DriveFileMeta>{
  const f=await res.json() as DriveFileMeta;
  if(!f.id || (existing && f.id!==existing) || (f.size!=null && Number(f.size)!==expected)){
    throw Error("Drive returned an unexpected file ID or byte count. Check the file before retrying.");
  }
  return {...f,size:expected};
}

export async function uploadDriveJson(
  token: string,
  folderId: string,
  name: string,
  payload: unknown,
  existingFileId?: string,
): Promise<DriveFileMeta> {
  const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
  return uploadResumableBlob(token, folderId, name, "application/json", blob, existingFileId);
}

export async function downloadDriveJson<T>(token: string, fileId: string): Promise<T> {
  const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
  return (await res.json()) as T;
}

export async function downloadDriveBlob(token: string, fileId: string): Promise<Blob> {
  const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.blob();
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
}

export function pdfDriveFilename(docId: string): string {
  return `usmle-studio-pdf-${docId}.pdf`;
}

export function pdfMetaDriveFilename(docId: string): string {
  return `usmle-studio-pdf-${docId}.meta.json`;
}

export function parseCloudPdfList(files: DriveFileMeta[], coreManifest: PdfManifestEntry[] = []): CloudPdfItem[] {
  const manifestById = new Map(coreManifest.map((m) => [m.id, m]));
  const metaFileById = new Map<string, DriveFileMeta>();
  for (const f of files) {
    const mm = f.name.match(/^usmle-studio-pdf-(.+)\.meta\.json$/);
    if (mm) metaFileById.set(mm[1], f);
  }
  const out: CloudPdfItem[] = [];
  for (const f of files) {
    const pm = f.name.match(/^usmle-studio-pdf-(.+)\.pdf$/);
    if (!pm) continue;
    const docId = pm[1];
    const man = manifestById.get(docId);
    out.push({
      docId,
      pdfFileId: f.id,
      metaFileId: metaFileById.get(docId)?.id,
      name: man?.name ?? `${docId}.pdf`,
      size: f.size ?? man?.size ?? 0,
      pageCount: man?.pageCount ?? 0,
      pageOffset: man?.pageOffset ?? 0,
      modifiedTime: f.modifiedTime,
    });
  }
  return out;
}

/** Loads Drive folder contents and enriches cloud PDF metadata from .meta.json / core manifest. */
export async function inspectDriveSyncState(token: string, manifestHint: PdfManifestEntry[] = []): Promise<DriveSyncState> {
  const folderId = await findOrCreateSyncFolder(token);
  const files = await listDriveSyncFiles(token, folderId);
  if(files.filter(f=>f.name===CORE_FILENAME).length>1)throw Error("Multiple study snapshots found. Check your Drive folder before merging.");
  const coreFile = files.find((f) => f.name === CORE_FILENAME);
  const cloudPdfs = parseCloudPdfList(files, manifestHint);

  // Enrich any cloud PDF whose name wasn't in local manifest via its tiny .meta.json file
  for (const cp of cloudPdfs) {
    if (cp.metaFileId && (cp.pageCount === 0 || cp.name === `${cp.docId}.pdf`)) {
      try {
        const meta = await downloadDriveJson<Partial<PdfManifestEntry>>(token, cp.metaFileId);
        if (meta.name) cp.name = meta.name;
        if (meta.pageCount) cp.pageCount = meta.pageCount;
        if (typeof meta.pageOffset === "number") cp.pageOffset = meta.pageOffset;
        if (meta.size && !cp.size) cp.size = meta.size;
      } catch {
        /* fallback to filename */
      }
    }
  }
  return { folderId, coreFile, cloudPdfs };
}

function makeDriveBlobSource(blob: Blob): import("./progressiveSync").StreamableSyncSource {
  return {
    size: blob.size,
    mtimeMs: Date.now(),
    openChunks: async function* () {
      const sliceBytes = 2 * 1024 * 1024;
      const decoder = new TextDecoder("utf-8");
      let offset = 0;
      while (offset < blob.size) {
        const end = Math.min(blob.size, offset + sliceBytes);
        const buf = await blob.slice(offset, end).arrayBuffer();
        offset = end;
        yield { text: decoder.decode(buf, { stream: offset < blob.size }), bytesRead: offset };
      }
      const tail = decoder.decode();
      if (tail) yield { text: tail, bytesRead: blob.size };
    },
  };
}

/** Bidirectional Study Core sync (Pull -> Smart Merge with Tombstones -> Apply Local -> Push Merged). Never auto-syncs PDF blobs. */
export async function syncStudyCoreWithDrive(
  token: string,
  opts: {
    direction: "merge" | "push" | "pull";
    includeMedia: boolean;
    /** Go ahead with a deletion that stopped an earlier sync (LargeDeletionError) */
    allowLargeDeletion?: boolean;
    onStatus?: (msg: string) => void;
  },
): Promise<{
  state: DriveSyncState;
  snapshot: StudySnapshot;
  summary: MergeSummary & { deletedLocally?: number };
}> {
  opts.onStatus?.("Checking USMLE Studio Sync folder on Google Drive…");
  const state = await inspectDriveSyncState(token);
  const targetKey = `gdrive:${state.folderId}`;

  let summary: MergeSummary & { deletedLocally?: number } = {
    addedQuestions: 0,
    addedBlocks: 0,
    mergedSessions: 0,
    addedCards: 0,
    addedNotes: 0,
    addedFlashcards: 0,
    addedMedia: 0,
  };

  if (opts.direction === "pull") {
    if (!state.coreFile) throw new Error("No study backup found on Google Drive yet. Push from another device first.");
    opts.onStatus?.("Downloading study data from Google Drive…");
    const remoteBlob = await downloadDriveBlob(token, state.coreFile.id);
    const res = await importSnapshotFromBlob(remoteBlob, "merge", {
      includeMedia: opts.includeMedia,
      applyTombstones: true,
      allowLargeDeletion: opts.allowLargeDeletion,
      onStatus: opts.onStatus,
    });
    summary = res.summary;
    const [{ extractIdBaseline, loadIdBaseline, saveIdBaseline }, { getAllKeys }] = await Promise.all([
      import("./fileSync"),
      import("../db/qbankDb"),
    ]);
    const prevBaseline = loadIdBaseline(targetKey);
    const afterCore = await collectCoreSnapshot({ includeMediaFlag: opts.includeMedia });
    const nextBaseline = extractIdBaseline(afterCore);
    if (opts.includeMedia) nextBaseline.media = await getAllKeys("media");
    else if (prevBaseline?.media?.length) nextBaseline.media = prevBaseline.media;
    saveIdBaseline(targetKey, nextBaseline);
  } else if (opts.direction === "push") {
    const [
      {
        computeStreamingSyncChecksum,
        detectLocalDeletionsFromIdSets,
        extractIdBaseline,
        getOrCreateDeviceId,
        loadIdBaseline,
        mergeTombstones,
        saveIdBaseline,
        TOMBSTONE_STORES,
      },
      { loadExplicitDeletions },
      { loadRestoredItems, reviveRestoredItems, reviveRestoredMedia, trustedBaselineDeletions },
      { streamSerializeSyncEnvelope },
      { forEachBatchByKeys, getAllKeys, getRecordMetaMap, putManyChunked },
    ] = await Promise.all([
      import("./fileSync"),
      import("./explicitDeletions"),
      import("./deletionSafety"),
      import("./streamJson"),
      import("../db/qbankDb"),
    ]);
    const now = Date.now();
    const [storedCore, assetKeys, mediaKeys] = await Promise.all([
      collectCoreSnapshot({ includeMediaFlag: opts.includeMedia }),
      getAllKeys("assets"),
      opts.includeMedia ? getAllKeys("media") : Promise.resolve([] as string[]),
    ]);
    // Push replaces the Drive copy with this device's data; an empty device has nothing to replace it with
    if (
      state.coreFile &&
      !storedCore.blocks.length &&
      !storedCore.questions.length &&
      !storedCore.notes.length &&
      !storedCore.flashcards.length &&
      !mediaKeys.length
    ) {
      throw new Error("This device has no study data, so pushing would empty your Drive copy. Pull from Drive first.");
    }
    assetKeys.sort();
    mediaKeys.sort();
    const prevBaseline = loadIdBaseline(targetKey);
    const idSets: Partial<Record<(typeof TOMBSTONE_STORES)[number], Set<string>>> = {};
    for (const store of TOMBSTONE_STORES) {
      if (store === "media") idSets.media = new Set(mediaKeys);
      else idSets[store] = new Set(((storedCore[store] ?? []) as { id: string }[]).map((x) => x.id));
    }
    const explicit = loadExplicitDeletions(now);
    const tombs = mergeTombstones(
      [
        trustedBaselineDeletions(
          detectLocalDeletionsFromIdSets(idSets, prevBaseline, now, { includeMedia: opts.includeMedia }),
          explicit,
          (store) => idSets[store]?.size ?? 0,
        ),
        explicit,
      ],
      now,
    );
    // Restored items go up newer than their old deletion, so other devices keep them
    const restored = loadRestoredItems(now);
    const localCore = reviveRestoredItems(storedCore, tombs, restored);
    if (opts.includeMedia) {
      await reviveRestoredMedia(
        {
          forEachBatch: (keys, visit) => forEachBatchByKeys("media", keys, 6, (batch) => visit(batch)),
          put: (items) => putManyChunked("media", items as import("../types").MediaItem[], { chunkSize: 5 }),
        },
        await getRecordMetaMap("media"),
        tombs,
        restored,
      );
    }
    const checksum = await computeStreamingSyncChecksum({
      core: localCore,
      tombstones: tombs,
      streamSortedAssets: async (onJson) => {
        await forEachBatchByKeys("assets", assetKeys, 8, (batch) => {
          for (const item of batch) onJson(JSON.stringify(item));
        });
      },
      streamSortedMedia: async (onJson) => {
        if (!opts.includeMedia) return;
        await forEachBatchByKeys("media", mediaKeys, 8, (batch) => {
          for (const item of batch) onJson(JSON.stringify(item));
        });
      },
    });
    const chunks: string[] = [];
    await streamSerializeSyncEnvelope({
      savedAt: now,
      deviceId: getOrCreateDeviceId(),
      checksum,
      includesMedia: opts.includeMedia,
      tombstones: tombs,
      coreSnapshot: localCore,
      chunkTargetBytes: 1024 * 1024,
      writeChunk: async (c) => {
        chunks.push(c);
      },
      writeAssets: async (emitItemJson) => {
        await forEachBatchByKeys("assets", assetKeys, 8, async (batch) => {
          for (const item of batch) await emitItemJson(JSON.stringify(item));
        });
      },
      writeMedia: async (emitItemJson) => {
        if (!opts.includeMedia) return;
        await forEachBatchByKeys("media", mediaKeys, 8, async (batch) => {
          for (const item of batch) await emitItemJson(JSON.stringify(item));
        });
      },
    });
    const blob = new Blob(chunks, { type: "application/json;charset=utf-8" });
    opts.onStatus?.("Uploading local study data to Google Drive…");
    state.coreFile = await uploadResumableBlob(token, state.folderId, CORE_FILENAME, "application/json", blob, state.coreFile?.id);
    const nextBaseline = extractIdBaseline(localCore);
    if (opts.includeMedia) nextBaseline.media = mediaKeys;
    else if (prevBaseline?.media?.length) nextBaseline.media = prevBaseline.media;
    saveIdBaseline(targetKey, nextBaseline);
  } else {
    // Smart bidirectional streaming merge WITH tombstones (propagates Media Reservoir & study deletions!)
    const [{ runChunkedStreamSync }, { loadIdBaseline, saveIdBaseline }, { loadExplicitDeletions }, { loadRestoredItems }] = await Promise.all([
      import("./progressiveSync"),
      import("./fileSync"),
      import("./explicitDeletions"),
      import("./deletionSafety"),
    ]);

    let remoteBlob: Blob | null = null;
    if (state.coreFile) {
      opts.onStatus?.("Downloading remote study data for smart merge…");
      remoteBlob = await downloadDriveBlob(token, state.coreFile.id);
    }

    const chunks: string[] = [];
    let writtenBytes = 0;
    const outcome = await runChunkedStreamSync({
      primary: remoteBlob && remoteBlob.size > 0 ? makeDriveBlobSource(remoteBlob) : null,
      includeMedia: opts.includeMedia,
      baseline: loadIdBaseline(targetKey),
      explicitDeletions: loadExplicitDeletions(),
      restoredItems: loadRestoredItems(),
      allowLargeDeletion: opts.allowLargeDeletion,
      onStatus: opts.onStatus,
      openSink: async () => {
        chunks.length = 0;
        writtenBytes = 0;
        return {
          writeChunk: async (chunk) => {
            chunks.push(chunk);
            writtenBytes += chunk.length;
          },
          commit: async () => ({ size: writtenBytes, mtimeMs: Date.now() }),
          abort: async () => {
            chunks.length = 0;
          },
        };
      },
    });

    saveIdBaseline(targetKey, outcome.baseline);
    summary = outcome.summary;

    if (outcome.summary.pushedFile || !state.coreFile) {
      const uploadBlob = new Blob(chunks, { type: "application/json;charset=utf-8" });
      opts.onStatus?.("Uploading merged study data to Google Drive…");
      state.coreFile = await uploadResumableBlob(token, state.folderId, CORE_FILENAME, "application/json", uploadBlob, state.coreFile?.id);
    }
  }

  const finalCore = await collectCoreSnapshot({ includeMediaFlag: opts.includeMedia });
  const refreshed = await inspectDriveSyncState(token, finalCore.pdfManifest);
  return { state: refreshed, snapshot: finalCore, summary };
}

/**
 * Uploads binary files of ANY size (including 50–400 MB medical textbook PDFs) using Google Drive's
 * official Resumable Upload protocol (`uploadType=resumable`), avoiding the 5 MB ceiling of `uploadType=multipart`.
 */
async function uploadResumableBlob(
  token: string,
  folderId: string,
  name: string,
  mimeType: string,
  bodyBlob: Blob,
  existingFileId?: string,
): Promise<DriveFileMeta> {
  // Small files (< 4 MB) can still use fast 1-request multipart upload
  if (bodyBlob.size < 4 * 1024 * 1024) {
    return uploadMultipart(token, folderId, name, mimeType, bodyBlob, existingFileId);
  }
  const meta = existingFileId ? { name } : { name, parents: [folderId] };
  const initUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime,sha256Checksum`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime,sha256Checksum`;

  const initRes = await driveFetch(token, initUrl, {
    method: existingFileId ? "PATCH" : "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mimeType,
      "X-Upload-Content-Length": String(bodyBlob.size),
    },
    body: JSON.stringify(meta),
  });

  const uploadUrl = initRes.headers.get("Location");
  if (!uploadUrl || new URL(uploadUrl).origin !== "https://www.googleapis.com") {
    throw Error("Google Drive did not return a usable resumable upload URL. Check your connection and retry.");
  }
  const size=bodyBlob.size, chunk=4*1024*1024;
  let offset=0, probe=false, failures=0;
  for(;;){
    const end=Math.min(offset+chunk,size);
    const range=probe ? `bytes */${size}` : `bytes ${offset}-${end-1}/${size}`;
    let response:Response|undefined;
    try{
      response=await fetch(uploadUrl,{
        method:"PUT",headers:{"Content-Type":mimeType,"Content-Range":range},
        body:probe ? new Blob([]) : bodyBlob.slice(offset,end,mimeType),
        signal:timeoutSignal(120000)
      });
    }catch{
      // A timeout can occur after bytes were persisted. Probe before resending.
    }
    if(response?.status===200||response?.status===201)return uploadReceipt(response,size,existingFileId);
    if(response?.status===308){
      const raw=response.headers.get("Range");
      const match=raw?.match(/^bytes=0-(\d+)$/i);
      if(raw&&!match)throw Error("Invalid Drive upload range.");
      const next=match?Number(match[1])+1:0;
      if(next<offset || next>end || next>=size)throw Error("Unexpected Drive upload offset. Reconnect and retry.");
      if(next>offset){offset=next;failures=0;probe=false;continue}
      if(probe){probe=false;continue}
    }else if(response&&!transient(response.status)){
      if(response.status===401)throw Error("Google Drive session expired. Reconnect and retry.");
      if(response.status===404||response.status===410)throw Error("Drive upload expired. Retry to start a new transfer.");
      throw Error("Drive upload failed (HTTP "+response.status+").");
    }
    if(failures>=4)throw Error("Drive upload interrupted. Retry when the connection is stable.");
    await backoff(failures++);
    probe=true;
  }
}

/** Uploads a single user-selected local PDF to Google Drive (opt-in only; uses resumable upload for >4 MB PDFs). */
export async function uploadSelectedPdfToDrive(
  token: string,
  folderId: string,
  docId: string,
  existing?: CloudPdfItem,
  onStatus?: (msg: string) => void,
): Promise<CloudPdfItem> {
  const doc = await getOne("pdfDocs", docId);
  if (!doc) throw new Error("PDF not found locally.");
  onStatus?.(`Uploading ${doc.name} (${(doc.size / 1024 / 1024).toFixed(1)} MB) to Google Drive…`);
  const uploadedPdf = await uploadResumableBlob(token, folderId, pdfDriveFilename(doc.id), "application/pdf", doc.blob, existing?.pdfFileId);
  const metaPayload: PdfManifestEntry = {
    id: doc.id,
    name: doc.name,
    size: doc.size,
    pageCount: doc.pageCount,
    pageOffset: doc.pageOffset,
    addedAt: doc.addedAt,
  };
  const uploadedMeta = await uploadDriveJson(token, folderId, pdfMetaDriveFilename(doc.id), metaPayload, existing?.metaFileId);
  return {
    docId: doc.id,
    pdfFileId: uploadedPdf.id,
    metaFileId: uploadedMeta.id,
    name: doc.name,
    size: doc.size,
    pageCount: doc.pageCount,
    pageOffset: doc.pageOffset,
    modifiedTime: uploadedPdf.modifiedTime,
  };
}

/** Downloads a single chosen PDF from Google Drive and restores it with its exact docId & pageOffset. */
export async function downloadCloudPdfToDevice(
  token: string,
  cloudPdf: CloudPdfItem,
  onStatus?: (msg: string) => void,
): Promise<PdfDoc> {
  onStatus?.(`Downloading ${cloudPdf.name} from Google Drive…`);
  const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cloudPdf.pdfFileId)}?alt=media`);
  const blob = await res.blob();
  if(cloudPdf.size && blob.size!==cloudPdf.size)throw Error("Drive returned an incomplete PDF. Retry the download.");
  let meta: Partial<PdfManifestEntry> = {};
  if (cloudPdf.metaFileId) {
    try {
      meta = await downloadDriveJson<Partial<PdfManifestEntry>>(token, cloudPdf.metaFileId);
    } catch {
      /* use cloudPdf metadata */
    }
  }
  const { openPdf } = await import("../pdf/pdfProcessor");
  const pdf = await openPdf(cloudPdf.docId, blob);
  const doc: PdfDoc = {
    id: cloudPdf.docId,
    name: meta.name || cloudPdf.name,
    size: blob.size,
    pageCount: pdf.numPages,
    addedAt: meta.addedAt || Date.now(),
    indexedPages: 0,
    pageOffset: typeof meta.pageOffset === "number" ? meta.pageOffset : cloudPdf.pageOffset,
    blob,
  };
  await putOne("pdfDocs", doc);
  onStatus?.(`Indexing ${doc.name} (0/${doc.pageCount} pages)…`);
  return indexPdf(doc, (done, total) => onStatus?.(`Indexing ${doc.name} (${done}/${total} pages)…`));
}

export async function driveJournal(token:string,includeMedia:boolean,status:(s:string)=>void){
 const {exchange,digest}=await import("./journal");
 const folderId=await findOrCreateSyncFolder(token);
 const ids=new Map<string,string>();
 for(const f of await listDriveSyncFiles(token,folderId)){
   const hash=f.name.match(/^fa-(?:log|part)-.*?([0-9a-f]{64})\.json$/)?.[1];
   if(!hash)continue;
   if(f.sha256Checksum&&f.sha256Checksum.toLowerCase()!==hash)throw Error("A Drive sync file failed its checksum. Check "+f.name+" before continuing.");
   ids.set(f.name,f.id);
 }
 return exchange({id:"drive:"+folderId,names:new Set(ids.keys()),
  read:async name=>(await downloadDriveBlob(token,ids.get(name)!)).text(),
  write:async(name,text)=>{
   const file=await uploadResumableBlob(token,folderId,name,"application/json",new Blob([text],{type:"application/json"}));
   const expected=await digest(text);
   const actual=file.sha256Checksum?.toLowerCase()??await digest(await (await downloadDriveBlob(token,file.id)).text());
   if(expected!==actual)throw Error("Drive upload verification failed for "+name);
   ids.set(name,file.id);
  }},
  includeMedia,{onProgress:p=>status(p.label),onCoreSynced:()=>{
   window.dispatchEvent(new Event("fa:refresh"));
   window.dispatchEvent(new CustomEvent("fa:background",{detail:"Study data ready · finishing Drive sync"}));
   status("Study data ready · finishing media");
  }});
}

/** Only touches fresh, randomly named test files. Never reads the local library. */
export async function testDriveTransfers(token:string,status:(s:string)=>void){
 const folder=await findOrCreateSyncFolder(token);
 const prefix="fa-transfer-test-"+crypto.randomUUID();
 for(const size of [1024,5*1024*1024]){
  const label=size===1024?"1 KiB":"5 MiB";
  status("Testing upload · "+label);
  const sample=new Uint8Array(size);
  for(let i=0;i<size;i++)sample[i]=(i*31+Math.floor(i/65536))%251;
  const name=prefix+"-"+size+".bin";
  const file=await uploadResumableBlob(token,folder,name,"application/octet-stream",new Blob([sample]));
  try{
   status("Checking download · "+label);
   const downloaded=new Uint8Array(await (await downloadDriveBlob(token,file.id)).arrayBuffer());
   if(downloaded.length!==size||!downloaded.every((b,i)=>b===sample[i]))throw Error("Drive test failed. The downloaded bytes did not match.");
  }finally{
   try{await deleteDriveFile(token,file.id)}
   catch{throw Error("Could not remove test file "+name+". Check your Drive folder.")}
  }
 }
}
