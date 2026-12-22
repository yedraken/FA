// The ready-made radiology films come from Wikimedia Commons. Each one is kept on the device after its first view, and
// the learner can save them all at once to practise without internet.

import { fetchImageAsDataUrl } from "../ai/transport";
import { cacheGet, cacheKeys, cacheSet, KEEP_PREFIX } from "../db/cacheDb";
import { filmUrl, RADIOLOGY_CASES } from "./radiologyCases";

const PREFIX = `${KEEP_PREFIX}film:`;
const FILES = [...new Set(RADIOLOGY_CASES.map((c) => c.file))];
export const FILM_COUNT = FILES.length;

/** Films already fetched in this visit, so going back to one costs nothing. */
const films = new Map<string, string>();
export const forgetFilm = (file: string) => films.delete(file);

export async function loadCaseFilm(file: string): Promise<string> {
  const known = films.get(file) ?? (await cacheGet<string>(PREFIX + file));
  if (known) {
    films.set(file, known);
    return known;
  }
  const url = await filmUrl(file);
  // A copy works offline and in the full-screen viewer. If the browser refuses to copy it, show it directly.
  const copy = await fetchImageAsDataUrl(url).catch(() => "");
  if (copy) await cacheSet(PREFIX + file, copy);
  films.set(file, copy || url);
  return copy || url;
}

export async function savedFilmCount(): Promise<number> {
  const saved = new Set(await cacheKeys(PREFIX));
  return FILES.filter((f) => saved.has(PREFIX + f)).length;
}

/** Saves every film that isn't on the device yet, one at a time. Returns how many are saved in the end. */
export async function saveAllFilms(onProgress: (saved: number) => void, signal: AbortSignal): Promise<number> {
  const saved = new Set(await cacheKeys(PREFIX));
  let count = FILES.filter((f) => saved.has(PREFIX + f)).length;
  onProgress(count);
  let failedInARow = 0;
  for (const file of FILES) {
    if (signal.aborted || failedInARow >= 3) break; // three in a row means no connection
    if (saved.has(PREFIX + file)) continue;
    try {
      const copy = await fetchImageAsDataUrl(await filmUrl(file), {}, signal);
      await cacheSet(PREFIX + file, copy);
      failedInARow = 0;
      onProgress(++count);
    } catch {
      failedInARow++;
    }
  }
  return savedFilmCount();
}
