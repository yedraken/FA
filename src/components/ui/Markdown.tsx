"use client";

import { useMemo } from "react";
import { renderMarkdown } from "@/lib/util/markdown";

export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  const html = useMemo(() => (typeof window === "undefined" ? "" : renderMarkdown(text)), [text]);
  return <div className={`md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
