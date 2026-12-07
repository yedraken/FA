// Deep links into the /ward/ workspace.

import type { WardModifier } from "./types";

export interface WardLaunch {
  topic?: string;
  /** question id the case is built from */
  q?: string;
  /** DDx complaint id */
  ddx?: string;
  /** causal link id (found in the chain, the complaint or the curated set) */
  link?: string;
  /** cached clinical bridge id holding the link */
  chain?: string;
  mode?: "disclosure" | "trajectory_48h";
  /** "realistic" = blind-rolled modifier */
  modifier?: WardModifier | "realistic";
  /** Hidden blind-spot training focus engineered from recurring user errors */
  blindspot?: string;
}

export function wardHref(p: WardLaunch): string {
  const base = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/ward/`;
  const qs = new URLSearchParams({ start: "1" });
  for (const [k, v] of Object.entries(p)) if (v) qs.set(k, String(v));
  return `${base}?${qs.toString()}`;
}
