"use client";

// Interactive disease mechanism on an organ plate: switch between normal and disease states, wipe between them,
// and step through the mechanism with the affected parts outlined. Plates render locally (no AI call).

import { useEffect, useMemo, useRef, useState } from "react";
import { getOrganPlate, plateMediaId, renderOrganPlate, type PlateState } from "@/lib/media/organPlates";
import { svgToDataUrl } from "@/lib/media/svgPrimitives";
import { ensureAtlasInReservoir } from "@/lib/media/atlasDiagrams";
import { WipeCompare } from "@/components/media/WipeCompare";

type View = "disease" | "normal" | "wipe";

export function MechanismViewer({ plateId, initialState, onClose }: { plateId: string; initialState?: string; onClose: () => void }) {
  const plate = getOrganPlate(plateId);
  const diseases = useMemo(() => plate?.states.filter((s) => s.kind === "disease") ?? [], [plate]);
  const normal = plate?.states.find((s) => s.kind === "normal");
  // The chips pick the disease; the view switch shows it, the normal organ, or a wipe between the two.
  const [diseaseId, setDiseaseId] = useState<string | undefined>(() => diseases.find((d) => d.id === initialState)?.id ?? diseases[0]?.id);
  const [view, setView] = useState<View>(() => (initialState && initialState !== "normal" ? "disease" : "normal"));
  const [step, setStep] = useState<number | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const disease: PlateState | undefined = diseases.find((d) => d.id === diseaseId);
  const shown: PlateState | undefined = view === "normal" || !disease ? normal : disease;
  const steps = shown?.steps ?? [];
  const highlight = step != null ? steps[step]?.parts : undefined;

  // Rendering a plate is a few milliseconds of string work, so it is simply redone on each change.
  const normalUrl = plate ? svgToDataUrl(renderOrganPlate(plate.id, "normal", view === "normal" ? { highlight } : {})) : "";
  const diseaseUrl = plate && disease ? svgToDataUrl(renderOrganPlate(plate.id, disease.id, view !== "normal" ? { highlight } : {})) : "";
  const urls = { normal: normalUrl, disease: diseaseUrl, shown: view === "normal" || !disease ? normalUrl : diseaseUrl };

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && steps.length) setStep((s) => (s == null ? 0 : Math.min(steps.length - 1, s + 1)));
      else if (e.key === "ArrowLeft" && steps.length) setStep((s) => (s == null ? 0 : Math.max(0, s - 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, steps.length]);

  if (!plate) return null;

  const choose = (id: string) => {
    setDiseaseId(id);
    setStep(null);
    setSaved(null);
    if (view === "normal") setView("disease");
  };

  const save = async () => {
    const id = plateMediaId(plate.id, view === "normal" || !disease ? "normal" : disease.id);
    const m = await ensureAtlasInReservoir(id).catch(() => null);
    setSaved(m ? `Saved “${m.title}” to your Reservoir` : "Couldn't save this plate");
  };

  return (
    <div className="pt-safe pb-safe fixed inset-0 z-[80] flex flex-col bg-slate-950 text-white" role="dialog" aria-modal="true" aria-label={`${plate.organ} mechanism viewer`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 p-2 text-sm">
        <span className="min-w-0 flex-1 truncate font-semibold">{plate.title}</span>
        <div className="flex overflow-hidden rounded border border-white/20" role="group" aria-label="View">
          {(
            [
              ["normal", "Normal"],
              ["disease", "Disease"],
              ["wipe", "Wipe"],
            ] as [View, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              disabled={v !== "normal" && !disease}
              onClick={() => {
                setView(v);
                setStep(null);
              }}
              className={`min-h-9 px-3 disabled:opacity-40 ${view === v ? "bg-white text-slate-900" : "hover:bg-white/10"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button ref={closeRef} type="button" className="min-h-9 rounded px-3 hover:bg-white/15" onClick={onClose}>
          Close ✕
        </button>
      </div>

      <div className="thin-scroll flex gap-1.5 overflow-x-auto border-b border-white/10 px-2 py-1.5 text-xs" role="radiogroup" aria-label="Disease">
        {diseases.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={diseaseId === s.id}
            onClick={() => choose(s.id)}
            className={`min-h-9 shrink-0 rounded-full border px-3 ${diseaseId === s.id ? "border-rose-400 bg-rose-500/20" : "border-white/20 hover:bg-white/10"}`}
          >
            {s.name}
          </button>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-1">
        <div className="flex min-h-0 flex-col bg-slate-900">
          {view === "wipe" && disease ? (
            <WipeCompare base={urls.disease} overlay={urls.normal} baseLabel={disease.name} overlayLabel="Normal" baseAlt={`${plate.title}: ${disease.name}`} overlayAlt={`${plate.title}: normal`} />
          ) : (
            <div className="thin-scroll min-h-0 flex-1 overflow-auto p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={urls.shown} alt={`${plate.title}: ${shown?.name ?? ""}`} className="mx-auto block w-full max-w-5xl rounded bg-white object-contain" />
            </div>
          )}
        </div>

        <section className="thin-scroll max-h-[40vh] overflow-y-auto border-t border-white/10 p-3 text-sm lg:max-h-none lg:border-l lg:border-t-0" aria-label="Mechanism">
          <h3 className="font-semibold">{shown?.kind === "disease" ? `How ${shown.name.toLowerCase()} develops` : `Normal ${plate.organ.toLowerCase()}`}</h3>
          <p className="mt-1 text-xs text-white/70">{shown?.summary}</p>
          <ol className="mt-3 space-y-1.5">
            {steps.map((st, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-pressed={step === i}
                  onClick={() => setStep((s) => (s === i ? null : i))}
                  className={`flex w-full gap-2 rounded-lg border px-2.5 py-2 text-left ${step === i ? "border-amber-400 bg-amber-400/15" : "border-white/10 hover:bg-white/5"}`}
                >
                  <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white/15 text-[11px] font-bold">{i + 1}</span>
                  <span>{st.text}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <button type="button" className="min-h-9 rounded border border-white/20 px-3 hover:bg-white/10" disabled={!steps.length} onClick={() => setStep((s) => (s == null ? 0 : (s + 1) % steps.length))}>
              {step == null ? "Start steps" : "Next step →"}
            </button>
            <button type="button" className="min-h-9 rounded border border-white/20 px-3 hover:bg-white/10" onClick={() => void save()}>
              Save this plate to Reservoir
            </button>
          </div>
          {saved && (
            <p className="mt-2 text-xs text-emerald-300" role="status">
              {saved}
            </p>
          )}
          <p className="mt-3 text-[11px] text-white/50">Original schematic for teaching; proportions are simplified. Use ← → to move through the steps.</p>
        </section>
      </div>
    </div>
  );
}
