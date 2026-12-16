"use client";
import { useEffect, useState } from "react";
import { usage, economy, clearCache } from "@/lib/ai/economy";
import { btn } from "./ui/buttons";
export function Usage() {
  const [rows, set] = useState<ReturnType<typeof usage>>([]);
  const [on, toggle] = useState(false);
  const [rates, price] = useState<Record<string, string[]>>({});
  useEffect(() => {
    set(usage());
    toggle(economy());
    try {
      price(JSON.parse(localStorage.getItem("fa:rates") || "{}"));
    } catch {}
  }, []);
  return (
    <details
      className="space-y-3 rounded-lg border border-app-border p-4 text-sm"
      onToggle={() => set(usage())}
    >
      <summary className="cursor-pointer font-semibold">
        AI usage & token saver
      </summary>
      <label>
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            localStorage.setItem("fa:economy", e.target.checked ? "on" : "off");
            toggle(e.target.checked);
          }}
        />{" "}
        Save tokens on this device
      </label>
      <p>
        Reuses matching extractions, explanations and diagram plans for up to 7
        days. Uses the configured helper model for flashcards. Shortens older Ward replies, skips the critic for clean single
        items and waits for a miss or request before writing queued
        explanations.
      </p>
      <button className={btn.secondary} onClick={clearCache}>
        Clear generation cache
      </button>
      {Array.from(new Set(rows.map((r) => r.model))).map((model) => {
        const values = rates[model] || ["", ""];
        return (
          <section key={model} className="space-y-2">
            <strong className="break-all">{model}</strong>
            <p>Estimated USD per million tokens</p>
            {["Input", "Output"].map((label, i) => (
              <input
                key={label}
                className="w-1/2 border p-2"
                aria-label={label}
                placeholder={label}
                type="number"
                min="0"
                value={values[i]}
                onChange={(e) => {
                  const next = {
                    ...rates,
                    [model]: values.map((v, j) =>
                      j === i ? e.target.value : v,
                    ),
                  };
                  price(next);
                  localStorage.setItem("fa:rates", JSON.stringify(next));
                }}
              />
            ))}
            {rows
              .filter((r) => r.model === model)
              .map((r) => (
                <p key={r.stage}>
                  <b>{r.stage}</b> · {r.input} in ({r.cached} cached) ·{" "}
                  {r.output} out · {r.attempts} requests · {r.retries} retries ·{" "}
                  {r.hits} local hits · {r.unknown} unmetered{" "}
                  {values.every(Boolean) &&
                    " · $" +
                      (
                        (+values[0] * r.input + +values[1] * r.output) /
                        1e6
                      ).toFixed(4)}
                </p>
              ))}
          </section>
        );
      })}
      <p>
        Provider totals only. Estimates exclude unmetered requests and use
        standard rates for cached input.
      </p>
    </details>
  );
}
