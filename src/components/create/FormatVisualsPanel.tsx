/**
 * Right column of Create's block configuration: item formats, tutor vs timed mode, and the advanced quality and
 * visual options (critic, image presets, Reservoir / online figures, graphs, pinned exhibits).
 */
import Link from "next/link";
import { BookPicker } from "@/components/media/BookPicker";
import { ImageCheckStats } from "@/components/media/ImageCheckStats";
import { btn } from "@/components/ui/buttons";
import { imageAiConfig, useAiSettings } from "@/lib/ai/client";
import { setPinnedMedia, setSettings } from "@/lib/create/session";
import { useCreateSession } from "@/lib/jobs/jobStore";
import { IMAGE_PRESETS, applyImagePreset, detectImagePreset } from "@/lib/media/imagePresets";
import type { Exam } from "@/lib/types";
import { FORMAT_OPTIONS } from "./options";

export function FormatVisualsPanel({ exam, reservoirCount, onPinMedia }: { exam: Exam; reservoirCount: number; onPinMedia: () => void }) {
  const ai = useAiSettings();
  const { settings, pinnedMedia } = useCreateSession();
  return (
    <div className="space-y-5">
      <fieldset className="text-sm">
        <legend className="mb-2 font-medium">Format mix</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {FORMAT_OPTIONS[exam].map((f) => (
            <label key={f.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-app-border p-2.5 hover:bg-app-bg">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={settings.formats.includes(f.id)}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    formats: e.target.checked ? [...settings.formats, f.id] : settings.formats.filter((x) => x !== f.id),
                  })
                }
              />
              <span>
                <span className="block font-medium">{f.label}</span>
                <span className="text-xs text-app-muted">{f.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="text-sm">
        <legend className="mb-2 font-medium">Exam mode</legend>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["tutor", "Tutor", "Explanation right after each answer"],
              ["timed", "Timed exam", "90 s per item, explanations at the end"],
            ] as const
          ).map(([id, label, hint]) => (
            <label key={id} className={`cursor-pointer rounded-lg border p-2.5 ${settings.mode === id ? "border-app-accent bg-app-accent-soft" : "border-app-border hover:bg-app-bg"}`}>
              <input type="radio" name="mode" className="sr-only" checked={settings.mode === id} onChange={() => setSettings({ ...settings, mode: id })} />
              <span className="block font-medium">{label}</span>
              <span className="text-xs text-app-muted">{hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <details className="rounded-xl border border-app-border bg-app-bg/40 p-3 text-sm">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-semibold text-app-text">
          <span>Advanced quality &amp; visual options</span>
          <span className="text-xs font-normal text-app-muted">
            {[
              settings.llmReview ? "Critic ON" : "Fast checks",
              settings.useReservoirImages !== false ? `Reservoir (${reservoirCount})` : null,
              settings.generateGraphs !== false ? "SVG Graphs" : null,
              settings.autoSearchOnlineImages ? "Online Visuals" : null,
              pinnedMedia.length ? `${pinnedMedia.length} pinned` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </summary>
        <div className="mt-3 space-y-3 border-t border-app-border/70 pt-3">
          <fieldset className="space-y-1.5">
            <legend className="mb-1 font-medium">Image inclusion</legend>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {IMAGE_PRESETS.map((p) => {
                const on = detectImagePreset(settings) === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSettings(applyImagePreset(settings, p.id))}
                    className={`min-h-11 rounded-lg border px-3 py-2 text-left transition ${on ? "border-app-accent bg-app-accent/10" : "border-app-border hover:border-app-accent/60"}`}
                  >
                    <span className="flex items-center justify-between gap-2 font-medium">
                      {p.label}
                      <span className="text-[10px] font-normal uppercase tracking-wide text-app-muted">
                        {p.cost === "none" ? "no API" : `${p.cost} API`}
                      </span>
                    </span>
                    <span className="block text-xs text-app-muted">{p.hint}</span>
                  </button>
                );
              })}
            </div>
            {!detectImagePreset(settings) && <p className="text-xs text-app-muted">Custom mix: set with the switches below.</p>}
            {!imageAiConfig(ai) && (settings.useReservoirImages !== false || settings.autoSearchOnlineImages) && (
              <p className="text-xs text-amber-700 dark:text-amber-300">No Vision-capable model is set up, so Reservoir and online figures will be skipped. Graphs still work.</p>
            )}
            {(settings.useReservoirImages !== false || settings.autoSearchOnlineImages) && (
              <details className="rounded-lg border border-app-border/70 px-3 py-2">
                <summary className="cursor-pointer select-none text-xs font-medium">Image checks and acceptance rule</summary>
                <div className="mt-2">
                  <ImageCheckStats compact />
                </div>
              </details>
            )}
          </fieldset>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={settings.llmReview} onChange={(e) => setSettings({ ...settings, llmReview: e.target.checked })} />
            <span>
              <span className="font-medium">AI critic reviews every item (recommended)</span>
              <span className="block text-xs text-app-muted">
                Checks medical accuracy and returns compact patches; automated NBME checks + anti-repetition memory always run.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={settings.useReservoirImages !== false}
              onChange={(e) => setSettings({ ...settings, useReservoirImages: e.target.checked })}
            />
            <span>
              <span className="font-medium">Verify Reservoir images ({reservoirCount} saved)</span>
              <span className="block text-xs text-app-muted">Vision checks may incur API costs. Verified matches appear after answering. Without vision, automatic matching is skipped.</span>
            </span>
          </label>
          {settings.useReservoirImages !== false && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={!!settings.imagePractice}
                onChange={e => setSettings({ ...settings, imagePractice: e.target.checked })} />
              Image interpretation practice · allow verified clinical exhibits before writing vignettes
            </label>
          )}
          <BookPicker/>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={settings.generateGraphs !== false}
              onChange={(e) => setSettings({ ...settings, generateGraphs: e.target.checked })}
            />
            <span>
              <span className="font-medium">Auto-generate medical graphs &amp; ECGs (22 SVG engines)</span>
              <span className="block text-xs text-app-muted">P-V loops, ECGs, action potentials, JVP, lung compliance, spirograms, pathways &amp; more.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={settings.faExplanationFigures !== false}
              onChange={(e) => setSettings({ ...settings, faExplanationFigures: e.target.checked })}
            />
            <span>
              <span className="font-medium">Add source PDF figures to explanations</span>
              <span className="block text-xs text-app-muted">Shows the figure from each fact&apos;s source page inside the explanation after answering.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={!!settings.autoSearchOnlineImages}
              onChange={(e) => setSettings({ ...settings, autoSearchOnlineImages: e.target.checked })}
            />
            <span>
              <span className="font-medium">Online explanation search + Vision AI check (Wikimedia, Wellcome &amp; Open-i)</span>
              <span className="block text-xs text-app-muted">Searches open medical images, checks fit with Vision AI, and skips poor matches.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={!!settings.onlineExplanationImages}
              onChange={(e) => setSettings({ ...settings, onlineExplanationImages: e.target.checked })}
            />
            <span>
              <span className="font-medium">Search online for an explanation diagram</span>
              <span className="block text-xs text-app-muted">Saves matching Wikimedia SVG→PNG anatomy diagrams &amp; Wellcome figures to your Reservoir as teaching figures.</span>
            </span>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={btn.secondary} onClick={onPinMedia}>
                Pin Reservoir exhibits
              </button>
              {pinnedMedia.map((m) => (
                <span
                  key={m.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-app-border bg-app-surface px-2.5 py-1 text-xs"
                >
                  <span className="max-w-[140px] truncate font-medium">{m.title}</span>
                  <button
                    type="button"
                    className="text-app-muted hover:text-app-bad"
                    aria-label={`Unpin ${m.title}`}
                    onClick={() => setPinnedMedia((prev) => prev.filter((x) => x.id !== m.id))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <Link href="/media/" prefetch={false} className="text-xs font-medium text-app-accent hover:underline">
              Open Media &amp; Graphs →
            </Link>
          </div>
        </div>
      </details>
    </div>
  );
}
