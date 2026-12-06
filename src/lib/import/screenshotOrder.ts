// Capture order for screenshots, whatever the user dropped them in.

export interface OrderableShot {
  name?: string;
  lastModified?: number;
  addedAt?: number;
}

/** A name that carries a capture time: 6+ digits in a row, or a date/time pattern. */
export function hasTimestampName(name: string | undefined): boolean {
  if (!name) return false;
  return /\d{6,}/.test(name.replace(/[-_. :]/g, "")) && /\d{4}[-_. ]?\d{2}[-_. ]?\d{2}|\d{2}[.:_-]?\d{2}[.:_-]?\d{2}/.test(name);
}

export function sortScreenshots<T extends OrderableShot>(shots: T[], note?: (how: string) => void): T[] {
  if (shots.length < 2) return shots;
  const changed = (out: T[]) => out.some((x, i) => x !== shots[i]);
  if (shots.every((s) => hasTimestampName(s.name))) {
    const out = [...shots].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", undefined, { numeric: true }));
    if (changed(out)) note?.(`Screenshots put back in capture order by the time in their file names (${out[0].name} → ${out[out.length - 1].name})`);
    return out;
  }
  const times = shots.map((s) => s.lastModified);
  if (times.every((t) => t != null) && new Set(times).size > shots.length * 0.8) {
    const out = [...shots].sort((a, b) => a.lastModified! - b.lastModified! || (a.addedAt ?? 0) - (b.addedAt ?? 0));
    if (changed(out)) note?.("Screenshots put back in capture order by the files' saved times (names have no timestamp)");
    return out;
  }
  if (shots.every((s) => s.addedAt != null)) {
    const out = [...shots].sort((a, b) => a.addedAt! - b.addedAt!);
    if (changed(out)) note?.("Screenshots kept in the order you added them (no timestamps in names or files)");
    return out;
  }
  note?.("No capture times available — using the order shown; screenshots are matched by their content");
  return shots;
}
