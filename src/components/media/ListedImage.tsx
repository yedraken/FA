"use client";

// A figure in a long list. Built-in figures are drawn the first time their image is read, so wait until this one is
// about to scroll into view.

import { useEffect, useRef, useState } from "react";
import type { MediaItem } from "@/lib/types";

export function ListedImage({ item, className }: { item: MediaItem; className: string }) {
  const holder = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = holder.current;
    if (near || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        setNear(true);
        io.disconnect();
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  if (!near) return <span ref={holder} className="block h-28 w-full" role="img" aria-label={item.title} />;
  if (!item.dataUrl) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={item.dataUrl} alt={item.title} className={className} />;
}
