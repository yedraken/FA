"use client";

import { useMemo } from "react";
import { renderGraphSvg } from "@/lib/media/graphEngine";
import type { GraphSpec } from "@/lib/media/graphTypes";

/** Renders a deterministic vector SVG medical exhibit inside a crisp exam-safe white frame. */
export function MedicalGraph({ spec, className = "" }: { spec: GraphSpec; className?: string }) {
  const svg = useMemo(() => renderGraphSvg(spec), [spec]);
  return (
    <div
      className={`overflow-hidden rounded-lg bg-white [&_svg]:block [&_svg]:h-auto [&_svg]:w-full ${className}`}
      role="img"
      aria-label={spec.caption || spec.title || "Medical exhibit graph"}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
