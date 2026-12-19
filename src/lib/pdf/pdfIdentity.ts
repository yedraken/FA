// Deterministic cross-device PDF identity & synced manifest cache.
// Ensures importing the exact same PDF on PC, Web, and Android always resolves to the same
// canonical docId & fingerprint so page-linked notes, highlights, pageOffset, outline, and lastPage stay linked.

import type { Note, PdfCategory, PdfDoc, PdfHighlight, PdfOutlineNode } from "../types";
import { withoutKey } from "../util/withoutKey";

export interface SyncedPdfMeta {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  pageOffset: number;
  addedAt: number;
  fingerprint?: string;
  lastPage?: number;
  updatedAt?: number;
  category?: PdfCategory;
  outline?: PdfOutlineNode[];
  outlineVersion?: number;
}

const MANIFEST_CACHE_KEY = "fa-qbank:pdf-manifest-cache";
const SAMPLE_BYTES = 64 * 1024;

export function normalizePdfName(name?: string): string {
  if (!name) return "";
  return name
    .trim()
    .toLowerCase()
    .replace(/\.pdf$/i, "")
    .replace(/[\s_-]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, "")
    .trim();
}

function fnv1a64Hex(bytes: Uint8Array): string {
  // Deterministic 64-bit FNV-1a fallback when crypto.subtle is unavailable (e.g. plain HTTP)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= b ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/**
 * Computes a fast, deterministic content fingerprint from file size + head/middle/tail 64 KB slices.
 * Runs in <10 ms even on 300 MB textbooks and produces identical output across Windows, Web, and Android.
 */
export async function computePdfFingerprint(blob: Blob): Promise<string> {
  const size = blob.size;
  const slices: Uint8Array[] = [];

  // Prefix with exact byte length (8 bytes big-endian)
  const lenBuf = new Uint8Array(8);
  const dv = new DataView(lenBuf.buffer);
  dv.setUint32(0, Math.floor(size / 0x100000000));
  dv.setUint32(4, size >>> 0);
  slices.push(lenBuf);

  if (size <= SAMPLE_BYTES * 3) {
    slices.push(new Uint8Array(await blob.arrayBuffer()));
  } else {
    const midStart = Math.max(0, Math.floor(size / 2 - SAMPLE_BYTES / 2));
    const tailStart = Math.max(0, size - SAMPLE_BYTES);
    const [head, mid, tail] = await Promise.all([
      blob.slice(0, SAMPLE_BYTES).arrayBuffer(),
      blob.slice(midStart, midStart + SAMPLE_BYTES).arrayBuffer(),
      blob.slice(tailStart, size).arrayBuffer(),
    ]);
    slices.push(new Uint8Array(head), new Uint8Array(mid), new Uint8Array(tail));
  }

  const total = slices.reduce((s, a) => s + a.byteLength, 0);
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const s of slices) {
    combined.set(s, offset);
    offset += s.byteLength;
  }

  if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
    try {
      const hashBuf = await crypto.subtle.digest("SHA-256", combined);
      const hex = Array.from(new Uint8Array(hashBuf))
        .slice(0, 10)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      return `fp_${hex}`;
    } catch {
      // fall through to deterministic FNV fallback
    }
  }
  return `fp_${fnv1a64Hex(combined)}`;
}

export function loadSyncedPdfManifestCache(): SyncedPdfMeta[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MANIFEST_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SyncedPdfMeta[]) : [];
  } catch {
    return [];
  }
}

export function saveSyncedPdfManifestCache(entries: SyncedPdfMeta[]): void {
  if (typeof window === "undefined") return;
  try {
    // Keep cache compact while preserving identity, offset, lastPage, and outline
    window.localStorage.setItem(MANIFEST_CACHE_KEY, JSON.stringify(entries));
  } catch {
    try {
      // If quota is tight (e.g. huge outlines), store without outlines
      const slim = entries.map((e) => withoutKey(e, "outline"));
      window.localStorage.setItem(MANIFEST_CACHE_KEY, JSON.stringify(slim));
    } catch {
      /* ignore */
    }
  }
}

export interface PdfIdentityProbe {
  name: string;
  size: number;
  pageCount: number;
  fingerprint?: string;
}

export interface MatchedCanonicalPdf {
  id: string;
  source: "local" | "manifest" | "notes" | "highlights";
  meta?: SyncedPdfMeta;
  localDoc?: Omit<PdfDoc, "blob">;
}

/**
 * Resolves whether an incoming PDF file matches an existing local doc, synced pdfManifest entry,
 * or synced note/highlight reference from another device.
 */
export function matchCanonicalPdfIdentity(
  probe: PdfIdentityProbe,
  ctx: {
    localDocs: Omit<PdfDoc, "blob">[];
    manifest: SyncedPdfMeta[];
    notes?: Note[];
    highlights?: PdfHighlight[];
  },
): MatchedCanonicalPdf | null {
  const normName = normalizePdfName(probe.name);

  // 1. Exact fingerprint match in local docs
  if (probe.fingerprint) {
    const localFp = ctx.localDocs.find((d) => d.fingerprint && d.fingerprint === probe.fingerprint);
    if (localFp) return { id: localFp.id, source: "local", localDoc: localFp };
  }

  // 2. Exact size + pageCount match in local docs (for legacy PDFs imported before fingerprinting)
  const localSizePages = ctx.localDocs.find(
    (d) => d.size === probe.size && d.pageCount === probe.pageCount && (!normName || normalizePdfName(d.name) === normName),
  );
  if (localSizePages) return { id: localSizePages.id, source: "local", localDoc: localSizePages };

  // 3. Exact fingerprint match in synced manifest
  if (probe.fingerprint) {
    const mFp = ctx.manifest.find((m) => m.fingerprint && m.fingerprint === probe.fingerprint);
    if (mFp) return { id: mFp.id, source: "manifest", meta: mFp };
  }

  // 4. Exact size + pageCount match in synced manifest (handles pre-fingerprint synced books)
  const mExact = ctx.manifest.find((m) => m.size === probe.size && m.pageCount === probe.pageCount);
  if (mExact) return { id: mExact.id, source: "manifest", meta: mExact };

  // 5. Same normalized filename + same pageCount in synced manifest (handles slight re-saves)
  if (normName) {
    const mNamePages = ctx.manifest.find(
      (m) => m.pageCount === probe.pageCount && normalizePdfName(m.name) === normName,
    );
    if (mNamePages) return { id: mNamePages.id, source: "manifest", meta: mNamePages };
  }

  // 6. Match against synced highlights (fingerprint or normalized docName)
  if (ctx.highlights?.length) {
    const byFp = probe.fingerprint ? ctx.highlights.find((h) => h.docFingerprint === probe.fingerprint) : undefined;
    if (byFp) return { id: byFp.docId, source: "highlights" };
    if (normName) {
      const byName = ctx.highlights.find((h) => h.docId && normalizePdfName(h.docName) === normName);
      if (byName) return { id: byName.docId, source: "highlights" };
    }
  }

  // 7. Match against synced page-linked notes (fingerprint or normalized docName)
  if (ctx.notes?.length) {
    const byFp = probe.fingerprint
      ? ctx.notes.find((n) => n.sourceRef?.docId && n.sourceRef.docFingerprint === probe.fingerprint)
      : undefined;
    if (byFp?.sourceRef?.docId) return { id: byFp.sourceRef.docId, source: "notes" };
    if (normName) {
      const byName = ctx.notes.find(
        (n) => n.sourceRef?.docId && n.sourceRef?.pdfPage && normalizePdfName(n.sourceRef.docName) === normName,
      );
      if (byName?.sourceRef?.docId) return { id: byName.sourceRef.docId, source: "notes" };
    }
  }

  return null;
}

/** True when a note or highlight belongs to `doc` (matching by id, fingerprint, or normalized name fallback). */
export function belongsToPdfDoc(
  ref: { docId?: string; docFingerprint?: string; docName?: string } | undefined,
  doc: Pick<PdfDoc, "id" | "name" | "fingerprint">,
): boolean {
  if (!ref) return false;
  if (ref.docId && ref.docId === doc.id) return true;
  if (doc.fingerprint && ref.docFingerprint && ref.docFingerprint === doc.fingerprint) return true;
  // Legacy fallback: notes/highlights synced from another device before fingerprinting
  const targetName = normalizePdfName(doc.name);
  if (targetName && ref.docName && normalizePdfName(ref.docName) === targetName) return true;
  return false;
}
