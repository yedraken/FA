"use client";
import { useEffect, useState } from "react";
import { loadRetention, RETENTION_CHOICES, saveRetention } from "@/lib/srs/deck";

export function RetentionPicker() {
  const [value, setValue] = useState(0.9);
  useEffect(() => setValue(loadRetention()), []);
  return (
    <label className="inline-flex min-h-7 flex-wrap items-center gap-1.5">
      Remember target
      <select
        className="min-h-7 rounded border border-app-border bg-app-surface px-1.5 py-1 text-app-text"
        value={value}
        onChange={(e) => {
          const next = Number(e.target.value);
          setValue(next);
          saveRetention(next);
        }}
      >
        {RETENTION_CHOICES.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
}
