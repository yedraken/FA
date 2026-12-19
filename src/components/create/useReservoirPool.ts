/** The Media Reservoir items (plus built-in atlas diagrams) offered to generation, reloaded when the exam changes. */
import { useEffect, useState } from "react";
import type { MediaPool } from "@/lib/create/generateBlock";
import { listAllMediaWithAtlas } from "@/lib/media/atlasDiagrams";
import type { Exam, MediaItem } from "@/lib/types";

export function useReservoirPool(exam: Exam): { items: MediaItem[]; pool: MediaPool } {
  const [items, setItems] = useState<MediaItem[]>([]);
  useEffect(() => {
    void listAllMediaWithAtlas(true).then(setItems).catch(() => setItems([]));
  }, [exam]);
  const add = (m: MediaItem) => setItems((prev) => (prev.some((x) => x.id === m.id) ? prev : [m, ...prev]));
  return { items, pool: { items: () => items, add } };
}
