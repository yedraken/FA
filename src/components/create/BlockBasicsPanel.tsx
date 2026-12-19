/**
 * Left column of Create's block configuration: title, question count, style blend, difficulty, Step 2 CK task mix
 * and shelf, concept progression and niche share, and (Step 1) how the planned block covers the selected facts.
 */
import { btn, input } from "@/components/ui/buttons";
import { difficultyPlan, tierNames, tiers } from "@/lib/ai/difficulty";
import { setBlockTitle, setSettings } from "@/lib/create/session";
import { STEP2_DISCIPLINES, TASK_MIX_PRESETS } from "@/lib/data/step2Blueprint";
import { useCreateSession } from "@/lib/jobs/jobStore";
import type { depthMix } from "@/lib/readiness";
import { CONCEPT_PROGRESSION_OPTIONS, type ConceptProgression, type Discipline, type Exam, type TaskMixPreset } from "@/lib/types";
import { blendLabel, granLabel } from "./options";

type DepthMix = ReturnType<typeof depthMix>;

export function BlockBasicsPanel({
  exam,
  selectedCount,
  mix,
  broaderMix,
  missingCore,
}: {
  exam: Exam;
  selectedCount: number;
  /** How the block's slots split between core and niche facts. */
  mix: DepthMix;
  /** A niche share that would revisit fewer facts, if there is one. */
  broaderMix: (DepthMix & { n: number }) | null | undefined;
  /** "Foundations only" was chosen but no core fact is selected. */
  missingCore: boolean;
}) {
  const { settings, blockTitle, sourceTitle } = useCreateSession();
  const step2 = exam === "step2ck";
  const difficulty = difficultyPlan(settings.count, settings);
  return (
    <div className="space-y-5">
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Block title</span>
        <input className={input} value={blockTitle} onChange={(e) => setBlockTitle(e.target.value)} placeholder={sourceTitle} />
      </label>
      <label className="block text-sm">
        <span className="mb-1 flex justify-between font-medium">
          Questions <span className="text-app-muted">{settings.count}</span>
        </span>
        <input type="range" min={1} max={40} value={settings.count} onChange={(e) => setSettings({ ...settings, count: Number(e.target.value) })} className="w-full" />
      </label>
      <div className="block text-sm space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
          <span>Style blend</span>
          <span className="text-app-muted">{blendLabel(settings.uworldPercent, step2)}</span>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              [100, "100% UWorld style"],
              [50, "Balanced hybrid"],
              [0, step2 ? "NBME / CMS style" : "Free 120 concise"],
            ] as [number, string][]
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setSettings({ ...settings, uworldPercent: val })}
              className={`rounded-full border px-2.5 py-0.5 font-medium transition ${
                settings.uworldPercent === val
                  ? "border-app-accent bg-app-accent text-white"
                  : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <input type="range" min={0} max={100} step={10} value={settings.uworldPercent} onChange={(e) => setSettings({ ...settings, uworldPercent: Number(e.target.value) })} className="w-full" />
        <span className="flex justify-between text-xs text-app-muted">
          <span>{step2 ? "NBME Free 120 / CMS exam sim" : "Free 120 concise"}</span>
          <span>{step2 ? "UWorld learning style" : "UWorld 3rd-order"}</span>
        </span>
      </div>
      <fieldset className="space-y-2 text-sm">
        <legend className="font-medium">Question difficulty</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([...tiers, "mixed"] as const).map((mode, i) => {
            const selected = (settings.reasoningMode ?? "mixed") === mode;
            return <button key={mode} type="button" aria-pressed={selected}
              onClick={() => setSettings({ ...settings, reasoningMode: mode })}
              className={selected ? btn.primary : btn.secondary}>{tierNames[i] ?? "Mixed"}</button>;
          })}
        </div>
        <p className="text-xs text-app-muted">Foundation uses clear clues. Standard tests clinical reasoning. Challenge adds close alternatives and multiple steps.</p>
        {(settings.reasoningMode ?? "mixed") === "mixed" && (
          <details>
            <summary className="cursor-pointer">Adjust mix · {difficulty.weights.join(" / ")}%</summary>
            {[0, 2].map(i => <label key={i} className="block">
              {tierNames[i]} · {difficulty.weights[i]}%
              <input type="range" className="w-full" min={0} max={100 - difficulty.weights[2 - i]}
                value={difficulty.weights[i]} onChange={e => setSettings({ ...settings,
                  [i === 0 ? "foundationShare" : "challengeShare"]: Number(e.target.value) })} />
            </label>)}
            Standard · {difficulty.weights[1]}%
          </details>
        )}
        <p>{difficulty.counts.map((n, i) => n + " " + tierNames[i]).join(" · ")}</p>
        {settings.formats.includes("abstract") && <p className="text-xs text-app-muted">Linked questions share one difficulty target. Final counts may vary.</p>}
      </fieldset>
      {step2 && (
        <>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Physician task mix</span>
            <select
              className={input}
              value={settings.step2!.taskMix}
              onChange={(e) => setSettings({ ...settings, step2: { ...settings.step2!, taskMix: e.target.value as TaskMixPreset } })}
            >
              {(Object.keys(TASK_MIX_PRESETS) as TaskMixPreset[]).map((k) => (
                <option key={k} value={k}>
                  {TASK_MIX_PRESETS[k].label}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-app-muted">{TASK_MIX_PRESETS[settings.step2!.taskMix].hint}</span>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Shelf discipline</span>
            <select
              className={input}
              value={settings.step2!.discipline}
              onChange={(e) => setSettings({ ...settings, step2: { ...settings.step2!, discipline: e.target.value as Discipline | "all" } })}
            >
              <option value="all">All — full Step 2 CK mixed mode</option>
              {STEP2_DISCIPLINES.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label} shelf (CMS style) · {d.range[0]}–{d.range[1]}% of Step 2 CK
                </option>
              ))}
            </select>
          </label>
          <label className={`flex items-start gap-2 text-sm ${settings.step2!.taskMix !== "official" ? "opacity-50" : ""}`}>
            <input
              type="checkbox"
              className="mt-0.5"
              disabled={settings.step2!.taskMix !== "official"}
              checked={settings.step2!.injectEthicsQI}
              onChange={(e) => setSettings({ ...settings, step2: { ...settings.step2!, injectEthicsQI: e.target.checked } })}
            />
            <span>
              <span className="font-medium">Auto-inject blueprint Ethics, Patient Safety/QI & screening (≈20%)</span>
              <span className="block text-xs text-app-muted">Adds items your notes don&apos;t cover so the block matches real Step 2 CK proportions.</span>
            </span>
          </label>
        </>
      )}
      <fieldset className="text-sm">
        <legend className="mb-1.5 flex w-full items-center justify-between gap-2 font-medium">
          <span>Concept progression &amp; depth</span>
          <span className="text-xs font-normal text-app-muted">
            {CONCEPT_PROGRESSION_OPTIONS.find((o) => o.id === (settings.progression ?? "big_first"))?.short}
          </span>
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {CONCEPT_PROGRESSION_OPTIONS.map((opt) => {
            const active = (settings.progression ?? "big_first") === opt.id;
            return (
              <label
                key={opt.id}
                className={`cursor-pointer rounded-lg border p-2.5 transition ${
                  active ? "border-app-accent bg-app-accent-soft" : "border-app-border hover:bg-app-bg"
                }`}
              >
                <input
                  type="radio"
                  name="progression"
                  className="sr-only"
                  checked={active}
                  onChange={() => {
                    const nextProg: ConceptProgression = opt.id;
                    let nextNiche = settings.nichePercent;
                    if (nextProg === "foundations_only") nextNiche = 0;
                    else if (nextProg === "niche_drill" && nextNiche < 75) nextNiche = 80;
                    else if (nextProg === "big_first" && (nextNiche === 0 || nextNiche === 100)) nextNiche = 10;
                    setSettings({ ...settings, progression: nextProg, nichePercent: nextNiche });
                  }}
                />
                <span className="block text-xs font-semibold leading-tight">{opt.label}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-app-muted">{opt.hint}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <label className={`block text-sm ${step2 ? "hidden" : ""} ${(settings.progression ?? "big_first") === "foundations_only" ? "opacity-55" : ""}`}>
        <span className="mb-1 flex justify-between font-medium">
          Niche share{" "}
          <span className="text-app-muted">
            {(settings.progression ?? "big_first") === "foundations_only" ? "0% (Core Big Ideas only)" : granLabel(Math.max(settings.progression==="niche_drill"?75:0,settings.nichePercent))}
          </span>
        </span>
        <input
          type="range"
          min={settings.progression==="niche_drill"?75:0}
          max={100}
          step={5}
          disabled={(settings.progression ?? "big_first") === "foundations_only"}
          value={(settings.progression ?? "big_first") === "foundations_only" ? 0 : Math.max(settings.progression==="niche_drill"?75:0,settings.nichePercent)}
          onChange={(e) => setSettings({ ...settings, nichePercent: Number(e.target.value) })}
          className="w-full"
        />
        <span className="flex justify-between text-xs text-app-muted">
          <span>{settings.progression==="niche_drill"?"75% niche":"Big mechanisms"}</span>
          <span>100% niche</span>
        </span>
      </label>
      {exam==="step1" && !!selectedCount && <div className="space-y-1 rounded-lg bg-app-bg p-3 text-sm" aria-live="polite">
       {missingCore?<p>Select a core fact or switch to mixed practice.</p>:<>
       <strong>Planned block · {mix.bigCount} core · {mix.nicheCount} niche</strong>
       <p>{mix.core} core and {mix.niche} niche facts available. Stars take priority within the mix.</p>
       {!!mix.repeats && <p>{mix.repeats} slots revisit a fact. Select more facts or change the mix for broader coverage.</p>}
       {broaderMix && <button type="button" className={btn.secondary} onClick={()=>setSettings({...settings,nichePercent:broaderMix.n})}>Cover more facts · {broaderMix.bigCount} core / {broaderMix.nicheCount} niche</button>}
       {mix.conflict && <p>Some stars cannot fit. Increase the block size or adjust the progression.</p>}
       </>}
      </div>}
    </div>
  );
}
