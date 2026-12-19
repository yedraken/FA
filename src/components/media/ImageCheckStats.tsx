"use client";

// "Image checks" card: how often Vision verification accepts a figure, why it rejects the rest, the latest
// verdicts, and the strict/calibrated switch. Calibrated relaxes explanation figures only; stems stay strict.

import { useEffect, useState } from "react";
import { btn, card } from "@/components/ui/buttons";
import {
  IMAGE_VERDICT_EVENT,
  VERDICT_LABELS,
  acceptanceRate,
  getImageStrictness,
  imageVerdictStats,
  resetImageVerdictStats,
  setImageStrictness,
  type VerdictStats,
} from "@/lib/media/imageStats";
import type { ImageStrictness } from "@/lib/media/relevance";
import { embeddingConfig, embeddingLabel, getEmbeddingRerank, setEmbeddingRerank, type EmbeddingConfig } from "@/lib/media/embeddings";

const PLACEMENT_LABEL = { stem: "Stem", explanation: "Explanation", reject: "Rejected" } as const;

function ago(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function ImageCheckStats({ compact = false }: { compact?: boolean }) {
  const [stats, setStats] = useState<VerdictStats | null>(null);
  const [strictness, setStrictness] = useState<ImageStrictness>("strict");
  const [embed, setEmbed] = useState<{ on: boolean; cfg: EmbeddingConfig | null }>({ on: false, cfg: null });

  useEffect(() => {
    const load = () => {
      setStats(imageVerdictStats());
      setStrictness(getImageStrictness());
      setEmbed({ on: getEmbeddingRerank(), cfg: embeddingConfig() });
    };
    load();
    window.addEventListener(IMAGE_VERDICT_EVENT, load);
    window.addEventListener("storage", load);
    return () => {
      window.removeEventListener(IMAGE_VERDICT_EVENT, load);
      window.removeEventListener("storage", load);
    };
  }, []);

  const choose = (s: ImageStrictness) => {
    setImageStrictness(s);
    setStrictness(s);
  };

  const codes = stats
    ? (Object.entries(stats.byCode) as [keyof typeof VERDICT_LABELS, number][])
        .filter(([code, n]) => code !== "accepted" && n > 0)
        .sort((a, b) => b[1] - a[1])
    : [];
  const rate = stats ? acceptanceRate(stats) : 0;

  return (
    <div className={compact ? "space-y-3" : `${card} space-y-3 p-4`} data-testid="image-check-stats">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Image checks</h3>
          <p className="text-xs text-app-muted">
            {stats && stats.checked > 0
              ? `${stats.checked} figure${stats.checked === 1 ? "" : "s"} checked by Vision · ${rate}% accepted (${stats.stem} stem, ${stats.explanation} explanation)`
              : "No figures checked yet. Counts appear here once Create, Replace or online search runs a Vision check."}
          </p>
        </div>
        {stats && stats.checked > 0 && (
          <button type="button" className={btn.ghost} onClick={() => resetImageVerdictStats()}>
            Reset counts
          </button>
        )}
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-xs font-medium">Acceptance rule</legend>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" role="radiogroup" aria-label="Acceptance rule">
          {(
            [
              ["strict", "Strict", "Exact match only, as before. Fewest figures, lowest risk."],
              ["calibrated", "Calibrated", "Explanation figures may show the shared concept (e.g. the same pathway) when scores are high. Stems stay strict."],
            ] as [ImageStrictness, string, string][]
          ).map(([id, label, hint]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={strictness === id}
              onClick={() => choose(id)}
              className={`min-h-11 rounded-lg border px-3 py-2 text-left text-xs transition ${strictness === id ? "border-app-accent bg-app-accent/10" : "border-app-border hover:border-app-accent/60"}`}
            >
              <span className="block text-sm font-medium">{label}</span>
              <span className="block text-app-muted">{hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <label className="flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          className="mt-0.5"
          disabled={!embed.cfg}
          checked={embed.on && !!embed.cfg}
          onChange={(e) => {
            setEmbeddingRerank(e.target.checked);
            setEmbed((x) => ({ ...x, on: e.target.checked }));
          }}
        />
        <span>
          <span className="font-medium">Smarter Reservoir matching (embeddings)</span>
          <span className="block text-app-muted">
            {embed.cfg
              ? `Re-ranks the best Reservoir candidates by meaning with ${embeddingLabel(embed.cfg)} before Vision checks them. Each figure is embedded once and cached on this device; cost is a tiny fraction of a Vision check.`
              : "Add a Gemini, OpenAI or Mistral key in Settings to use this."}
          </span>
        </span>
      </label>

      {codes.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium">Why figures were turned down</p>
          <ul className="space-y-1">
            {codes.map(([code, n]) => (
              <li key={code} className="flex items-center gap-2 text-xs">
                <span className="w-44 shrink-0 truncate text-app-muted sm:w-56">{VERDICT_LABELS[code]}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-app-border/70" aria-hidden>
                  <span className="block h-full rounded-full bg-amber-500" style={{ width: `${Math.round((n / (stats?.checked || 1)) * 100)}%` }} />
                </span>
                <span className="w-8 text-right tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {stats && stats.recent.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer select-none font-medium text-app-muted hover:text-app-text">
            Latest verdicts ({Math.min(stats.recent.length, compact ? 8 : 20)})
          </summary>
          <ul className="mt-2 space-y-1.5">
            {stats.recent.slice(0, compact ? 8 : 20).map((v, i) => (
              <li key={`${v.at}-${i}`} className="rounded-md border border-app-border/70 px-2 py-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2">
                  <span className="min-w-0 flex-1 truncate font-medium" title={v.title}>
                    {v.title}
                  </span>
                  <span className={v.placement === "reject" ? "text-app-bad" : "text-app-good"}>
                    {PLACEMENT_LABEL[v.placement]}
                    {typeof v.total === "number" ? ` · ${v.total}/100` : ""}
                  </span>
                </div>
                <div className="text-app-muted">
                  {VERDICT_LABELS[v.code]} · {v.source} · {ago(v.at)}
                  {v.reason ? ` · ${v.reason}` : ""}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
