// Ward data on this device: the built-in DDx atlas (lazy-loaded), your DDx edits/imports, cached clinical
// bridges and encounters. Browser-only.

import { deleteOne, getAll, getByIndex, getOne, putOne } from "../db/qbankDb";
import { expandCompact, mergeCatalog, type CompactSchema } from "./ddxCatalog";
import type { SyndromeDdxSchema, TopicClinicalBridge, WardEncounter } from "./types";

export const WARD_CHANGED_EVENT = "fa-qbank:ward-changed";
const changed = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(WARD_CHANGED_EVENT));
};

let seed: Promise<SyndromeDdxSchema[]> | null = null;
/** The built-in atlas (158 presenting complaints), loaded on first use. */
export function loadSeedCatalog(): Promise<SyndromeDdxSchema[]> {
  seed ??= import("../data/ddxAtlas.json").then((m) => ((m.default ?? m) as unknown as CompactSchema[]).map(expandCompact));
  return seed;
}

export async function loadCatalog(): Promise<SyndromeDdxSchema[]> {
  const [s, u] = await Promise.all([loadSeedCatalog(), getAll("ddxSchemas").catch(() => [] as SyndromeDdxSchema[])]);
  return mergeCatalog(s, u);
}

export async function userSchemas(): Promise<SyndromeDdxSchema[]> {
  return getAll("ddxSchemas");
}

export async function saveSchema(s: SyndromeDdxSchema): Promise<SyndromeDdxSchema> {
  const next = { ...s, origin: "user" as const, updatedAt: Date.now() };
  await putOne("ddxSchemas", next);
  changed();
  return next;
}

export async function saveSchemas(list: SyndromeDdxSchema[]): Promise<void> {
  for (const s of list) await putOne("ddxSchemas", { ...s, origin: "user", updatedAt: Date.now() });
  changed();
}

/** Removes your copy; for a built-in complaint that restores the original. */
export async function resetSchema(id: string): Promise<void> {
  await deleteOne("ddxSchemas", id);
  changed();
}

/** Hides a built-in complaint (or deletes one of yours). */
export async function hideSchema(s: SyndromeDdxSchema): Promise<void> {
  const seedIds = new Set((await loadSeedCatalog()).map((x) => x.id));
  if (seedIds.has(s.id)) await putOne("ddxSchemas", { ...s, hidden: true, origin: "user", updatedAt: Date.now() });
  else await deleteOne("ddxSchemas", s.id);
  changed();
}

export async function getBridge(id: string): Promise<TopicClinicalBridge | undefined> {
  return getOne("clinicalChains", id);
}

export async function putBridge(b: TopicClinicalBridge): Promise<void> {
  await putOne("clinicalChains", b);
  changed();
}

export async function allBridges(): Promise<TopicClinicalBridge[]> {
  return (await getAll("clinicalChains")).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function putEncounter(e: WardEncounter): Promise<WardEncounter> {
  const next = { ...e, updatedAt: Date.now() };
  await putOne("wardEncounters", next);
  changed();
  return next;
}

export async function getEncounter(id: string): Promise<WardEncounter | undefined> {
  return getOne("wardEncounters", id);
}

export async function allEncounters(): Promise<WardEncounter[]> {
  return (await getAll("wardEncounters")).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function encountersForQuestion(questionId: string): Promise<WardEncounter[]> {
  return getByIndex("wardEncounters", "questionId", questionId);
}

export async function deleteEncounter(id: string): Promise<void> {
  await deleteOne("wardEncounters", id);
  changed();
}
