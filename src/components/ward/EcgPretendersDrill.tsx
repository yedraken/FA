"use client";

import { useMemo, useState } from "react";
import { btn, card, input } from "@/components/ui/buttons";
import {
  CASCADE_ECG_CATALOG,
  CASCADE_ECG_MAP,
  ECG_PRETENDER_CHALLENGES,
  type CascadeEcgCategory,
  type CascadeEcgId,
} from "@/lib/media/cascadeEcg";
import type { EcgSpec } from "@/lib/media/graphTypes";
import { EcgBasics } from "./EcgBasics";
import { InteractiveCascadeEcg } from "./EcgViewerModal";

type FilterTier = "all" | "benign_variant" | "technical_trap" | "emergency";
type DrillTab = "basics" | "pretenders" | "sandbox";

const TIER_LABEL: Record<"benign_variant" | "technical_trap" | "emergency", string> = {
  benign_variant: "Benign Variant (Reassure)",
  technical_trap: "Technical Trap (Repeat ECG)",
  emergency: "True Emergency (Act Now)",
};

const TIER_BADGE: Record<"benign_variant" | "technical_trap" | "emergency", string> = {
  benign_variant: "bg-emerald-500/15 text-emerald-700 border-emerald-500/35",
  technical_trap: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35",
  emergency: "bg-red-500/15 text-red-700 border-red-500/35",
};

/**
 * Offline, zero-API-cost Ward ECG Drill powered by the Cascade 3-D 12-Lead Engine:
 * 1) "The Great Pretenders": Distinguish benign normal variants & technical traps from true cardiac emergencies.
 * 2) "12-Lead Sandbox": Explore all 60+ Cascade ECG models with V4R/V8, speed/gain, ST overlay, and lead calipers.
 */
export function EcgPretendersDrill() {
  const [subTab, setSubTab] = useState<DrillTab>("pretenders");
  const [tierFilter, setTierFilter] = useState<FilterTier>("all");
  const [idx, setIdx] = useState(0);
  const [pickedTier, setPickedTier] = useState<"benign_variant" | "technical_trap" | "emergency" | null>(null);
  const [pickedOption, setPickedOption] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [solvedMap, setSolvedMap] = useState<Record<string, boolean>>({});

  // Sandbox state
  const [sandboxId, setSandboxId] = useState<CascadeEcgId>("early_repol");

  const filtered = useMemo(() => {
    if (tierFilter === "all") return ECG_PRETENDER_CHALLENGES;
    return ECG_PRETENDER_CHALLENGES.filter((c) => c.answerTier === tierFilter);
  }, [tierFilter]);

  const safeIdx = Math.min(idx, Math.max(0, filtered.length - 1));
  const current = filtered[safeIdx] ?? ECG_PRETENDER_CHALLENGES[0];

  const currentSpec: EcgSpec = useMemo(
    () => ({
      kind: "ecg",
      preset: "normal_sinus",
      cascadeId: current.ecgId,
      layout: current.layout,
      ...(current.leads ? { leads: current.leads } : {}),
      ...(current.hr ? { heartRate: current.hr } : {}),
      seconds: current.layout === "rhythm_strip" ? 6 : 5,
      showPaperGrid: true,
    }),
    [current],
  );

  const sandboxEntry = CASCADE_ECG_MAP[sandboxId];
  const sandboxSpec: EcgSpec = useMemo(
    () => ({
      kind: "ecg",
      preset: "normal_sinus",
      cascadeId: sandboxId,
      layout: sandboxEntry.defaultLayout,
      heartRate: sandboxEntry.defaultHr || undefined,
      seconds: 6,
      showPaperGrid: true,
    }),
    [sandboxId, sandboxEntry],
  );

  const resetCurrent = (nextIdx: number) => {
    setIdx(nextIdx);
    setPickedTier(null);
    setPickedOption(null);
    setRevealed(false);
  };

  const handleCheck = () => {
    if (!pickedTier && !pickedOption) return;
    setRevealed(true);
    const tierOk = pickedTier === current.answerTier;
    const optOk = pickedOption === current.correctOption;
    if (tierOk && optOk) {
      setSolvedMap((prev) => ({ ...prev, [current.id]: true }));
    }
  };

  const solvedCount = Object.values(solvedMap).filter(Boolean).length;

  const catLabels: [CascadeEcgCategory, string][] = [
    ["normal_variant", "Benign Normal Variants (Actually Fine)"],
    ["technical_trap", "Technical Traps (Repeat ECG)"],
    ["ischemia_omi", "Acute Ischaemia & OMI / STEMI"],
    ["emergency_mimic", "Emergency Mimics & Channelopathies"],
    ["electrolyte_tox", "Electrolytes & Toxicology"],
    ["conduction_chamber", "Conduction & Chamber Enlargement"],
    ["rhythm", "Arrhythmias & AV Blocks"],
  ];

  return (
    <section className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">12-Lead ECG — The Great Pretenders (Benign Variant vs Trap vs Emergency)</h2>
          <p className="text-xs text-app-muted">
            Offline Cascade 3-D vector ECG engine ($0 API). Routine admission ECGs often look alarming while being completely normal variants or lead-placement traps — train your eye before calling the cath lab.
          </p>
        </div>
        <div className="inline-flex max-w-full flex-wrap overflow-hidden rounded-lg border border-app-border text-xs">
          <button
            type="button"
            onClick={() => setSubTab("basics")}
            className={`px-3 py-1.5 font-medium ${subTab === "basics" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
          >
            Start here: ECG basics
          </button>
          <button
            type="button"
            onClick={() => setSubTab("pretenders")}
            className={`px-3 py-1.5 font-medium ${subTab === "pretenders" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
          >
            Pretenders Quiz ({solvedCount}/{ECG_PRETENDER_CHALLENGES.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("sandbox")}
            className={`px-3 py-1.5 font-medium ${subTab === "sandbox" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
          >
            12-Lead Reference Lab ({CASCADE_ECG_CATALOG.length})
          </button>
        </div>
      </div>

      {subTab === "basics" ? (
        <EcgBasics />
      ) : subTab === "pretenders" ? (
        <div className="space-y-3">
          {/* Tier filter + challenge pager */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["all", `All (${ECG_PRETENDER_CHALLENGES.length})`],
                  ["benign_variant", `Benign Variants (${ECG_PRETENDER_CHALLENGES.filter((c) => c.answerTier === "benign_variant").length})`],
                  ["technical_trap", `Technical Traps (${ECG_PRETENDER_CHALLENGES.filter((c) => c.answerTier === "technical_trap").length})`],
                  ["emergency", `True Emergencies (${ECG_PRETENDER_CHALLENGES.filter((c) => c.answerTier === "emergency").length})`],
                ] as [FilterTier, string][]
              ).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTierFilter(t);
                    resetCurrent(0);
                  }}
                  className={`rounded-full border px-2.5 py-0.5 font-medium ${tierFilter === t ? "border-app-accent bg-app-accent text-white" : "border-app-border text-app-muted hover:text-app-text"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {filtered.map((ch, i) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => resetCurrent(i)}
                  className={`h-6 min-w-6 rounded border px-1.5 text-[11px] font-semibold ${
                    i === safeIdx
                      ? "border-app-accent bg-app-accent text-white"
                      : solvedMap[ch.id]
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700"
                        : "border-app-border text-app-muted hover:bg-app-bg"
                  }`}
                >
                  {solvedMap[ch.id] ? "✓" : i + 1}
                </button>
              ))}
            </div>
          </div>

          {/* Vignette */}
          <div className="rounded-lg border border-app-border bg-app-bg/50 px-3 py-2 text-sm">
            <span className="mr-1.5 font-semibold text-app-accent">Case {safeIdx + 1}/{filtered.length}:</span>
            {current.vignette}
          </div>

          {/* Live Cascade 12-Lead / Rhythm Strip */}
          <InteractiveCascadeEcg key={current.id} spec={currentSpec} allowTeachingOverlays={revealed} compactControls />

          {/* Step 1: Triage Call + Step 2: Pattern */}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5 rounded-lg border border-app-border p-3 text-xs">
              <div className="font-semibold">1. Bedside call — what is this?</div>
              <div className="flex flex-col gap-1.5">
                {(["benign_variant", "technical_trap", "emergency"] as const).map((tier) => {
                  const selected = pickedTier === tier;
                  const isAnswer = current.answerTier === tier;
                  let cls = "border-app-border bg-app-surface text-app-text hover:border-app-accent";
                  if (revealed) {
                    if (isAnswer) cls = "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-semibold";
                    else if (selected && !isAnswer) cls = "border-red-500 bg-red-500/10 text-red-700";
                  } else if (selected) {
                    cls = "border-app-accent bg-app-accent-soft text-app-accent font-semibold";
                  }
                  return (
                    <button
                      key={tier}
                      type="button"
                      disabled={revealed}
                      onClick={() => setPickedTier(tier)}
                      className={`rounded-md border px-2.5 py-1.5 text-left transition ${cls}`}
                    >
                      {TIER_LABEL[tier]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 rounded-lg border border-app-border p-3 text-xs">
              <div className="font-semibold">2. Name the specific ECG pattern</div>
              <div className="flex flex-col gap-1.5">
                {current.options.map((opt) => {
                  const selected = pickedOption === opt;
                  const isAnswer = current.correctOption === opt;
                  let cls = "border-app-border bg-app-surface text-app-text hover:border-app-accent";
                  if (revealed) {
                    if (isAnswer) cls = "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-semibold";
                    else if (selected && !isAnswer) cls = "border-red-500 bg-red-500/10 text-red-700";
                  } else if (selected) {
                    cls = "border-app-accent bg-app-accent-soft text-app-accent font-semibold";
                  }
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={revealed}
                      onClick={() => setPickedOption(opt)}
                      className={`rounded-md border px-2.5 py-1.5 text-left transition ${cls}`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Actions & Feedback */}
          <div className="flex flex-wrap items-center gap-2">
            {!revealed ? (
              <button
                type="button"
                className={btn.primary}
                disabled={!pickedTier || !pickedOption}
                onClick={handleCheck}
              >
                Check my read
              </button>
            ) : (
              <button
                type="button"
                className={btn.primary}
                onClick={() => resetCurrent((safeIdx + 1) % filtered.length)}
              >
                Next tracing →
              </button>
            )}
            {!revealed && (
              <span className="text-xs text-app-muted">Tip: toggle Lead Inspector or Add V4R / V8 above before committing.</span>
            )}
          </div>

          {revealed && (
            <div className="space-y-1.5 rounded-lg border border-app-border bg-app-bg/60 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${TIER_BADGE[current.answerTier]}`}>
                  {TIER_LABEL[current.answerTier]}
                </span>
                <span className="font-bold text-app-text">{current.correctOption}</span>
                {pickedTier === current.answerTier && pickedOption === current.correctOption ? (
                  <span className="font-semibold text-emerald-700">✓ Spot on!</span>
                ) : (
                  <span className="font-semibold text-amber-700">Review the distinguishing clues below</span>
                )}
              </div>
              <p className="text-app-text">{current.pearl}</p>
              <ul className="list-disc space-y-0.5 pl-4 text-app-muted">
                {CASCADE_ECG_MAP[current.ecgId].keyClues.map((clue) => (
                  <li key={clue}>{clue}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        /* Interactive 12-Lead Reference Sandbox */
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[260px] flex-1 text-xs">
              <span className="mb-1 block font-medium text-app-muted">Pick any Cascade ECG pattern ({CASCADE_ECG_CATALOG.length} models)</span>
              <select
                className={input}
                value={sandboxId}
                onChange={(e) => setSandboxId(e.target.value as CascadeEcgId)}
              >
                {catLabels.map(([cat, label]) => (
                  <optgroup key={cat} label={label}>
                    {CASCADE_ECG_CATALOG.filter((c) => c.category === cat).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          </div>

          <InteractiveCascadeEcg key={sandboxId} spec={sandboxSpec} allowTeachingOverlays compactControls />

          <div className="space-y-1.5 rounded-lg border border-app-border bg-app-bg/50 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-app-text">{sandboxEntry.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  sandboxEntry.triageTier === "technical_trap"
                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                    : sandboxEntry.benign
                      ? "bg-emerald-500/15 text-emerald-700"
                      : "bg-red-500/15 text-red-700"
                }`}
              >
                {sandboxEntry.triageTier === "technical_trap"
                  ? "Technical Trap"
                  : sandboxEntry.benign
                    ? "Benign Normal Variant"
                    : sandboxEntry.triageTier === "emergency"
                      ? "Emergency"
                      : "Non-Emergent Pathology"}
              </span>
              {sandboxEntry.mimics && <span className="text-app-muted">Often mistaken for: {sandboxEntry.mimics}</span>}
            </div>
            <p className="text-app-text">{sandboxEntry.teachingSummary}</p>
            <ul className="list-disc space-y-0.5 pl-4 text-app-muted">
              {sandboxEntry.keyClues.map((clue) => (
                <li key={clue}>{clue}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
