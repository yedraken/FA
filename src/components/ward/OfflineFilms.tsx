"use client";
import { useEffect, useRef, useState } from "react";
import { btn } from "@/components/ui/buttons";
import { FILM_COUNT, saveAllFilms, savedFilmCount } from "@/lib/ward/offlineFilms";

/** Saves the ready-made films on the device, for practising without internet. */
export function OfflineFilms() {
  const [saved, setSaved] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const running = useRef<AbortController | null>(null);
  useEffect(() => {
    let alive = true;
    void savedFilmCount().then((n) => alive && setSaved(n));
    return () => {
      alive = false;
      running.current?.abort();
    };
  }, []);

  const start = async () => {
    const stop = new AbortController();
    running.current = stop;
    setBusy(true);
    setNote("");
    const total = await saveAllFilms(setSaved, stop.signal);
    setSaved(total);
    setBusy(false);
    if (total < FILM_COUNT && !stop.signal.aborted) setNote("Some films couldn't be saved. Check your connection and free space, then try again.");
  };

  if (saved == null) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-app-muted" role="status">
      <span>
        {saved >= FILM_COUNT ? `All ${FILM_COUNT} films are saved on this device, so they work offline.` : busy ? `Saving films: ${saved} of ${FILM_COUNT}` : `${saved} of ${FILM_COUNT} films saved for offline use.`}
      </span>
      {saved < FILM_COUNT && (
        <button type="button" className={btn.secondary} onClick={() => (busy ? running.current?.abort() : void start())}>
          {busy ? "Stop" : "Save all for offline"}
        </button>
      )}
      {note && <span role="alert">{note}</span>}
    </div>
  );
}
