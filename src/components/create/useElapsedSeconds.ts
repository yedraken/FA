/** Whole seconds since startedAt, ticking once a second while running (0 when not running). */
import { useEffect, useState } from "react";

export function useElapsedSeconds(startedAt: number | null, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  return running && startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
}
