"use client";
import { useCallback, useRef, useState } from "react";
import { searchOnlineMedicalImages, type OnlineImageHit, type OnlineSearchCategory } from "@/lib/media/onlineSearch";

const PAGE = 24;

/** The online image search behind Media Studio, the image picker and the exam side panel. */
export function useOnlineSearch() {
  const [category, setCategory] = useState<OnlineSearchCategory>("all");
  const [found, setFound] = useState<OnlineImageHit[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [note, setNote] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const turn = useRef(0);

  const search = useCallback(async (text: string, cat: OnlineSearchCategory) => {
    setCategory(cat);
    if (!text.trim()) return;
    const mine = ++turn.current;
    setSearching(true);
    setNote(null);
    setFailed(false);
    try {
      const res = await searchOnlineMedicalImages(text, cat);
      // A slower, earlier search must not replace the one asked for last.
      if (mine !== turn.current) return;
      setFound(res.hits);
      setShown(PAGE);
      setNote(res.note ?? null);
    } catch (e) {
      if (mine === turn.current) setNote((e as Error).message);
    } finally {
      if (mine === turn.current) setSearching(false);
    }
  }, []);

  return {
    category,
    hits: found.slice(0, shown),
    more: Math.max(0, found.length - shown),
    showMore: () => setShown((n) => n + PAGE),
    /** Takes out a picture that turns out not to load */
    drop: (id: string) => {
      setFailed(true);
      setFound((list) => list.filter((h) => h.id !== id));
    },
    note: note ?? (failed && !found.length ? "Pictures were found but wouldn't load. Check your connection and search again." : null),
    setNote,
    searching,
    search,
  };
}
