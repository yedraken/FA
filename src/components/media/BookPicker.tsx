"use client";
import { useEffect, useState } from "react";
import { listPdfDocs } from "@/lib/db/qbankDb";
import { preferred, BOOKS } from "@/lib/media/clinicalImages";
export function BookPicker() {
  const [books, set] = useState<Awaited<ReturnType<typeof listPdfDocs>>>([]),
    [picked, choose] = useState<string[]>([]);
  useEffect(() => {
    choose(preferred());
    void listPdfDocs().then(set);
  }, []);
  return (
    <details className="my-2 text-xs">
      <summary className="cursor-pointer font-semibold">
        Image sources · {picked.length || "All"} books
      </summary>
      <p>
        Applies to new Ward matches and question generation on this device. Uncheck all to allow every book.
        Standalone images remain eligible.
      </p>
      {books
        .filter((b) => b.category !== "qbank")
        .map((b) => (
          <label key={b.id} className="flex min-h-10 items-center gap-2">
            <input
              type="checkbox"
              checked={picked.includes(b.id)}
              onChange={() => {
                const ids = picked.includes(b.id) ? picked.filter((i) => i !== b.id) : [...picked, b.id];
                localStorage.setItem(BOOKS, JSON.stringify(ids));
                choose(ids);
                window.dispatchEvent(new Event(BOOKS));
              }}
            />
            {b.name}
          </label>
        ))}
    </details>
  );
}
