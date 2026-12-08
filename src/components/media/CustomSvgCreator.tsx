"use client";

import { useState } from "react";
import { openSettings } from "@/components/AppShell";
import { btn, input } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import {
  CUSTOM_SVG_PRESETS,
  generateCustomMedicalSvg,
  sanitizeMedicalSvg,
  saveCustomSvgToReservoir,
} from "@/lib/media/customSvgAi";
import { svgToDataUrl } from "@/lib/media/svgPrimitives";
import { ORGAN_SYSTEMS, type MediaItem, type OrganSystem } from "@/lib/types";

/** On-demand AI Custom SVG Medical Diagram studio using the 6-rule textbook SVG specification. */
export function CustomSvgCreator({
  initialPrompt = "",
  initialTitle = "",
  initialSystem = "Biochemistry",
  compact = false,
  attachLabel = "Save & Attach",
  onSaved,
  onAttach,
}: {
  initialPrompt?: string;
  initialTitle?: string;
  initialSystem?: OrganSystem;
  compact?: boolean;
  attachLabel?: string;
  onSaved?: (item: MediaItem) => void;
  onAttach?: (item: MediaItem) => void;
}) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [title, setTitle] = useState(initialTitle);
  const [system, setSystem] = useState<OrganSystem>(initialSystem);
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const runGenerate = async (overridePrompt?: string, overrideTitle?: string, overrideSystem?: OrganSystem) => {
    const p = (overridePrompt ?? prompt).trim();
    if (!p) return;
    if (!hasKey()) {
      openSettings();
      return;
    }
    setBusy(true);
    setErr(null);
    setSavedMsg(null);
    try {
      const res = await generateCustomMedicalSvg(p, { system: overrideSystem ?? system });
      setSvg(res.svg);
      setDataUrl(res.dataUrl);
      if (overrideTitle) setTitle(overrideTitle);
      else if (!title.trim()) setTitle(p.slice(0, 72));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (andAttach = false) => {
    if (!svg) return;
    setErr(null);
    try {
      const saved = await saveCustomSvgToReservoir({
        svg,
        title: title.trim() || prompt.trim().slice(0, 80) || "Custom medical diagram",
        description: prompt.trim().slice(0, 350),
        system,
        tags: tags
          .split(/[,;]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        usage: "teaching",
      });
      setSavedMsg(`Saved “${saved.title}” to your Media Reservoir.`);
      onSaved?.(saved);
      if (andAttach) onAttach?.(saved);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className={compact ? "text-sm font-semibold" : "text-base font-semibold"}>
          AI Custom SVG Diagram Creator (1000×800 Textbook Spec)
        </h3>
        <p className="mt-0.5 text-xs text-app-muted">
          Generates medical pathway &amp; mechanism SVGs using compartments first, rectangles (substrates), ovals (enzymes), diamonds (drugs/pathology), and red inhibition T-bars — saved to your Media Reservoir.
        </p>
      </div>

      {/* 1-Click Presets */}
      {!compact && (
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-app-muted">Quick Step 1 pathway prompts (not already in the 28-diagram Built-In Atlas):</div>
          <div className="flex flex-wrap gap-1.5">
            {CUSTOM_SVG_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setPrompt(p.prompt);
                  setTitle(p.label);
                  setSystem(p.system);
                  setTags(p.label.toLowerCase());
                }}
                className="rounded-full border border-app-border bg-app-bg px-2.5 py-1 text-xs font-medium text-app-text transition hover:border-app-accent hover:text-app-accent"
              >
                + {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={compact ? "space-y-2.5" : "grid gap-3 sm:grid-cols-[1fr_200px]"}>
        <label className="block text-xs">
          <span className="mb-1 block font-medium">Describe the pathway, compartments, enzymes &amp; drug targets</span>
          <textarea
            className={`${input} ${compact ? "min-h-20 text-xs" : "min-h-24 text-sm"}`}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. Heme synthesis across Mitochondria and Cytosol with red inhibition T-bars for Lead (ALA dehydratase, ferrochelatase) and heme feedback on ALA synthase…"
          />
        </label>
        <div className="space-y-2 text-xs">
          <label className="block">
            <span className="mb-1 block font-medium">Organ System</span>
            <select className={input} value={system} onChange={(e) => setSystem(e.target.value as OrganSystem)}>
              {ORGAN_SYSTEMS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`${btn.primary} w-full`}
            disabled={busy || !prompt.trim()}
            onClick={() => void runGenerate()}
          >
            {busy ? "Drawing SVG…" : "Generate SVG Diagram"}
          </button>
        </div>
      </div>

      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-app-bad">{err}</p>}
      {savedMsg && <p className="rounded-lg bg-app-good-soft px-3 py-2 text-xs font-medium text-app-good">✓ {savedMsg}</p>}

      {dataUrl && svg && (
        <div className="space-y-3 rounded-xl border border-app-border bg-app-bg/40 p-3">
          <div className="overflow-auto rounded-lg border border-app-border bg-white p-2 shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={dataUrl} alt={title || "Generated medical SVG"} className="mx-auto max-h-[540px] w-full max-w-[900px] object-contain" />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="mb-1 block font-medium">Reservoir title</span>
              <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Diagram title" />
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-medium">Auto-matching tags (comma-separated)</span>
              <input className={input} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="heme, porphyria, lead, ala synthase" />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onAttach ? (
              <button type="button" className={btn.primary} onClick={() => void handleSave(true)}>
                {attachLabel}
              </button>
            ) : (
              <button type="button" className={btn.primary} onClick={() => void handleSave(false)}>
                Save to Media Reservoir
              </button>
            )}
            {onAttach && (
              <button type="button" className={btn.secondary} onClick={() => void handleSave(false)}>
                Save to Reservoir only
              </button>
            )}
            <button type="button" className={btn.secondary} disabled={busy} onClick={() => void runGenerate()}>
              ↻ Regenerate
            </button>
            <button type="button" className={btn.ghost} onClick={() => setShowCode((v) => !v)}>
              {showCode ? "Hide SVG code" : "Edit SVG code"}
            </button>
          </div>

          {showCode && (
            <div className="space-y-2">
              <textarea
                className={`${input} h-48 font-mono text-[11px]`}
                value={svg}
                onChange={(e) => {
                  const val = e.target.value;
                  setSvg(val);
                  try {
                    const safe = sanitizeMedicalSvg(val);
                    setDataUrl(svgToDataUrl(safe));
                    setErr(null);
                  } catch {
                    /* wait until user completes tag */
                  }
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
