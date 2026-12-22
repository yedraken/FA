"use client";

import { useMemo, useState } from "react";
import { btn } from "@/components/ui/buttons";
import { EcgBasics } from "./EcgBasics";
import { ReadingGuide } from "./ReadingGuide";
import { voltage } from "@/lib/ward/interpretation";
import { Modal } from "@/components/ui/Modal";
import {
  buildNamedCascadeModel,
  CASCADE_ECG_MAP,
  compute12LeadCellBoxes,
  LEAD_FACES,
  measureDrawnLead,
  renderCascade12LeadSvg,
  renderCascadeRhythmStripSvg,
  traceIntervals,
  type CascadeEcgId,
  type LeadName,
} from "@/lib/media/cascadeEcg";
import type { EcgSpec } from "@/lib/media/graphTypes";
import { hasConductionView } from "@/lib/media/cardiacActivation";
import { ConductionViewer } from "./ConductionViewer";

function resolveCascadeId(spec: EcgSpec): CascadeEcgId {
  if (spec.cascadeId && spec.cascadeId in CASCADE_ECG_MAP) return spec.cascadeId;
  switch (spec.preset) {
    case "afib":
      return "afib_rvr";
    case "aflutter":
      return "aflutter_2_1";
    case "svt":
      return "svt_avnrt";
    case "vtach":
      return "vtach";
    case "torsades":
      return "torsades";
    case "av_block_1":
      return "av_block_1";
    case "av_block_2_mobitz1":
      return "mobitz_1";
    case "av_block_2_mobitz2":
      return "mobitz_2";
    case "av_block_3":
      return "complete_heart_block";
    case "stemi":
      return "anterior_prox";
    case "hyperkalemia":
      return "hyperkalemia_severe";
    case "wpw":
      return "wpw";
    case "long_qt":
      return "drug_long_qt";
    default:
      return "normal_sinus";
  }
}

const ALL_LEADS: LeadName[] = ["I","II","III","aVR","aVL","aVF","V1","V2","V3","V4","V5","V6"];

/**
 * Interactive 12-lead & rhythm-strip ECG surface powered by the Cascade 3-D vector engine.
 * Supports speed (25/50 mm/s), gain (5/10/20 mm/mV), right/posterior leads (V4R/V8),
 * clickable lead measurements (objective calipers — never spoils diagnosis!),
 * and optional debrief ST-shift highlight or artefact QRS markers.
 */

export function InteractiveCascadeEcg({
  spec,
  allowTeachingOverlays = false,
  compactControls = false,
}: {
  spec: EcgSpec;
  /** Only enable ST highlight / teaching summary AFTER formal report or quiz reveal! */
  allowTeachingOverlays?: boolean;
  compactControls?: boolean;
}) {
  const cascadeId = resolveCascadeId(spec);
  const entry = CASCADE_ECG_MAP[cascadeId];
  const initialLayout = spec.layout ?? entry.defaultLayout;

  const [layout, setLayout] = useState<"12_lead" | "rhythm_strip">(initialLayout);
  const [speed, setSpeed] = useState<25 | 50>(spec.speedMmPerSec ?? 25);
  const [gain, setGain] = useState<5 | 10 | 20>(spec.gainMmPerMv ?? 10);
  const [rightPost, setRightPost] = useState<boolean>(!!spec.rightAndPosterior);
  const [selectedLead, setSelectedLead] = useState<LeadName | null>(null);
  const [showCalipers, setShowCalipers] = useState<boolean>(false);
  const [highlightSt, setHighlightSt] = useState<boolean>(false);
  const [showHeart, setShowHeart] = useState<boolean>(false);
  const [revealMarkers, setRevealMarkers] = useState<boolean>(!!spec.revealQrsMarkers);

  const model = useMemo(() => buildNamedCascadeModel(cascadeId, spec.heartRate), [cascadeId, spec.heartRate]);

  const boxes = useMemo(() => compute12LeadCellBoxes({ rightAndPosterior: rightPost,gainMmPerMv:gain }), [rightPost,gain]);

  const [mode,M]=useState("Rhythm"), [chosen,choose]=useState<LeadName[]>(["II"]), [dots,mark]=useState<number[]>([]),[step,S]=useState(0)
  const seconds=mode==="Rhythm"?spec.seconds??6:mode==="Extended"?10:5
  const ms=dots.length===2?Math.round(Math.abs(dots[1]-dots[0])*820/774*seconds*1000):0
  const svg = useMemo(() => {
    if (layout === "12_lead") {
      return renderCascade12LeadSvg(model, {
        speedMmPerSec: speed,
        gainMmPerMv: gain,
        rightAndPosterior: rightPost,
        showPaperGrid: spec.showPaperGrid !== false,
        highlightSt: allowTeachingOverlays && highlightSt,
        selectedLead: showCalipers ? selectedLead : null,
      });
    }
    const leads:LeadName[]= mode==="12 × 1"?ALL_LEADS:mode==="6 × 2"?ALL_LEADS.slice(0,6):mode==="Selected"?chosen:mode==="Rhythm"?spec.leads??["II","V1"]:[chosen[0]];
    return renderCascadeRhythmStripSvg(model, {
      leads,
      seconds,
      speedMmPerSec: speed,
      gainMmPerMv: gain,
      showPaperGrid: spec.showPaperGrid !== false,
      revealQrsMarkers: allowTeachingOverlays && revealMarkers,
    });
  }, [
    model,mode,chosen,seconds,
    layout,
    speed,
    gain,
    rightPost,
    spec.showPaperGrid,
    spec.leads,
    allowTeachingOverlays,
    highlightSt,
    showCalipers,
    selectedLead,
    revealMarkers,
  ]);

  const measurement = useMemo(() => {
    if (!selectedLead) return null;
    return measureDrawnLead(model, selectedLead);
  }, [model, selectedLead]);

  const intervals = useMemo(() => traceIntervals(model), [model]);
  const deflection = (mv: number | null) => (mv == null ? "—" : voltage(mv, gain));
  const isArtefact = model.artefact === "tremor" || model.artefact === "movement_vt";

  return (
    <div className="space-y-2">
      {/* Paper & Lead Controls */}
      <div className={`flex flex-wrap items-center gap-1.5 ${compactControls ? "text-[11px]" : "text-xs"}`}>
        <div
          className="inline-flex overflow-hidden rounded border border-app-border"
          role="group"
          aria-label="ECG layout"
        >
          <button
            type="button"
            onClick={() => setLayout("12_lead")}
            className={`px-2 py-1 font-medium ${layout === "12_lead" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
          >
            12-Lead
          </button>
          <button
            type="button"
            onClick={() => {M("Rhythm");mark([]);setLayout("rhythm_strip")}}
            className={`px-2 py-1 font-medium ${layout === "rhythm_strip" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
          >
            Rhythm Strip
          </button>
        </div>

        <div
          className="inline-flex overflow-hidden rounded border border-app-border"
          role="group"
          aria-label="Paper speed"
        >
          {([25, 50] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSpeed(s)}
              className={`px-2 py-1 font-medium ${speed === s ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
              title={`Paper speed ${s} mm/s`}
            >
              {s} mm/s
            </button>
          ))}
        </div>

        <div
          className="inline-flex overflow-hidden rounded border border-app-border"
          role="group"
          aria-label="Gain"
        >
          {([5, 10, 20] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGain(g)}
              className={`px-2 py-1 font-medium ${gain === g ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
              title={`Voltage gain ${g} mm/mV`}
            >
              {g} mm/mV
            </button>
          ))}
        </div>

        {layout === "12_lead" && (
          <>
            <button
              type="button"
              onClick={() => {
                setRightPost((v) => !v);
                setSelectedLead(null);
              }}
              className={`rounded border px-2 py-1 font-medium ${rightPost ? "border-sky-600 bg-sky-600 text-white" : "border-app-border bg-app-surface text-app-muted hover:text-app-text"}`}
              title="Swap V4–V5 for right-sided V4R (RV infarct) and posterior V8 (posterior OMI)"
            >
              {rightPost ? "✓ V4R / V8 On" : "Add V4R / V8"}
            </button>
            <button
              type="button"
              onClick={() => setShowCalipers((v) => !v)}
              className={`rounded border px-2 py-1 font-medium ${showCalipers ? "border-app-accent bg-app-accent-soft text-app-accent" : "border-app-border bg-app-surface text-app-muted hover:text-app-text"}`}
              title="Tap any lead to inspect objective R, S, ST, T voltages and anatomical wall"
            >
              {showCalipers ? "✓ Lead Inspector On" : "Lead Inspector"}
            </button>
          </>
        )}

        {allowTeachingOverlays && layout === "12_lead" && (
          <button
            type="button"
            onClick={() => setHighlightSt((v) => !v)}
            className={`rounded border px-2 py-1 font-medium ${highlightSt ? "border-red-600 bg-red-600 text-white" : "border-app-border bg-app-surface text-app-muted hover:text-app-text"}`}
          >
            {highlightSt ? "✓ ST Shifts Marked" : "Mark ST Shifts"}
          </button>
        )}

        {allowTeachingOverlays && layout === "rhythm_strip" && isArtefact && (
          <button
            type="button"
            onClick={() => setRevealMarkers((v) => !v)}
            className={`rounded border px-2 py-1 font-medium ${revealMarkers ? "border-sky-600 bg-sky-600 text-white" : "border-app-border bg-app-surface text-app-muted hover:text-app-text"}`}
          >
            {revealMarkers ? "✓ Hidden QRS Marked" : "Reveal Hidden QRS"}
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1 text-sm">
      {["6 × 2","12 × 1","Single","Extended","Selected"].map(m=><button type="button" key={m} className={layout==="rhythm_strip"&&m===mode?btn.primary:btn.ghost} onClick={()=>{M(m);mark([]);setLayout("rhythm_strip")}}>{m}</button>)}
      </div>
      {layout==="rhythm_strip"&&<div className="space-y-1 text-sm">
      {["Selected","Single","Extended"].includes(mode)&&ALL_LEADS.map(l=><button key={l} type="button" className={(mode==="Selected"?chosen.includes(l):chosen[0]===l)?btn.primary:btn.ghost} onClick={()=>{mark([]);choose(mode!=="Selected"?[l]:chosen.includes(l)?chosen.length>1?chosen.filter(a=>a!==l):chosen:[...chosen,l])}}>{l}</button>)}
      {mode!=="6 × 2"&&<div>Tap twice on one lead to measure · {ms>0?ms+" ms"+(step===0?" · "+Math.round(60000/ms)+" bpm if consecutive R waves":""):"Ruler ready"}
      <div>Step {step+1}/8 · {["Mark consecutive R waves","Mark P onset and QRS onset","Compare I and aVF polarity","Mark QRS onset and end","Inspect morphology across leads","Compare ST levels with baseline","Review T waves","Write your interpretation"][step]}
      <button type="button" className={btn.ghost} onClick={()=>{const i=(step+1)%8;S(i);mark([]);if(i===2){M("Selected");choose(["I","aVF"])}}}>Next</button></div></div>}
      </div>}
      {/* Crisp Pink-Paper ECG Frame with Interactive Clickable Lead Overlay */}
      <div className="relative overflow-x-auto rounded-lg border border-rose-300/70 bg-white shadow-sm">
        <div className={layout==="rhythm_strip"&&mode==="6 × 2"?"grid min-w-[900px] grid-cols-2":"relative min-w-[640px]"}>
          <div
            className="[&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
            onClick={e=>{if(layout!=="rhythm_strip"||mode==="6 × 2")return
            const b=e.currentTarget.getBoundingClientRect(),x=(e.clientX-b.left)/b.width
            if(x*820>=38&&x*820<=812)mark(d=>d.length===1?[d[0],x]:[x])}}
            role="img"
            aria-label={
              layout === "12_lead" ? "Standard 12-lead electrocardiogram" : "Electrocardiogram rhythm strip"
            }
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          {layout==="rhythm_strip"&&(mode==="6 × 2"?<div className="[&>svg]:w-full" dangerouslySetInnerHTML={{__html:renderCascadeRhythmStripSvg(model,{leads:ALL_LEADS.slice(6),seconds,speedMmPerSec:speed,gainMmPerMv:gain})}}/>:dots.map((x,i)=><span key={i} className="pointer-events-none absolute inset-y-0 border-l-2 border-blue-600" style={{left:x*100+"%"}}/>))}
          {layout === "12_lead" && showCalipers && (
            <div className="pointer-events-none absolute inset-0">
              {boxes.cells.map((cell) => {
                const leftPct = (cell.x / boxes.width) * 100;
                const topPct = (cell.y / boxes.height) * 100;
                const widthPct = (cell.w / boxes.width) * 100;
                const heightPct = (cell.h / boxes.height) * 100;
                return (
                  <button
                    key={cell.lead}
                    type="button"
                    onClick={() => setSelectedLead(cell.lead)}
                    aria-label={`Inspect lead ${cell.lead}`}
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      width: `${widthPct}%`,
                      height: `${heightPct}%`,
                    }}
                    className="pointer-events-auto absolute cursor-pointer rounded transition hover:bg-sky-500/10 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* The heart behind the trace gives the diagnosis away, so it only appears once the answer is out. */}
      {allowTeachingOverlays && hasConductionView(cascadeId) && (
        <>
          <button type="button" className={btn.primary} aria-expanded={showHeart} onClick={() => setShowHeart((v) => !v)}>
            {showHeart ? "Hide the heart" : "See this in the heart"}
          </button>
          {showHeart && <ConductionViewer key={cascadeId} ecgId={cascadeId} model={model} />}
        </>
      )}

      <details className="rounded-xl border border-app-border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">New to ECGs? Waves, paper speed and counting the rate</summary>
        <div className="mt-3">
          <EcgBasics />
        </div>
      </details>
      <ReadingGuide
        speed={speed}
        gain={gain}
        strip={layout === "rhythm_strip"}
        pick={(lead) => {
          setLayout("12_lead");
          setShowCalipers(true);
          setSelectedLead(lead);
          requestAnimationFrame(()=>document.querySelector<HTMLElement>('[aria-label="Inspect lead '+lead+'"]')?.scrollIntoView({block:'nearest',inline:'center',behavior:'smooth'}));
        }}
      />
      {/* Objective Lead Caliper Strip (never leaks diagnosis!) */}
      {layout === "12_lead" && showCalipers && (
        <div className="rounded-lg border border-sky-500/35 bg-sky-500/[0.06] px-3 py-2 text-xs">
          {selectedLead && measurement ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono font-bold text-app-text">Lead {selectedLead}</span>{" "}
                <span className="text-app-muted">— {LEAD_FACES[selectedLead]}</span>
              </div>
              <div className="flex flex-wrap gap-3 font-mono text-[11px]">
                <span>
                  R: <strong>{deflection(measurement.r)}</strong>
                </span>
                <span>
                  S: <strong>{deflection(measurement.s)}</strong>
                </span>
                <span>
                  ST (J+50): <strong>{deflection(measurement.st)}</strong>
                </span>
                <span>
                  T: <strong>{deflection(measurement.t)}</strong>
                </span>
                <span>
                  QRS: <strong>{intervals.qrs}</strong>
                </span>
                <span>
                  PR: <strong>{intervals.pr}</strong>
                </span>
                <span>
                  Axis: <strong>{intervals.axis}</strong>
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-app-muted">
              <span>
                Tap any lead box above to view its anatomical wall and objective millimetre measurements.
              </span>
              <span className="font-mono text-[11px]">
                QRS: <strong>{intervals.qrs}</strong> · PR: <strong>{intervals.pr}</strong> · Frontal Axis:{" "}
                <strong>{intervals.axis}</strong>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Full-screen Ward 12-Lead ECG Inspector Modal:
 * Lets the student inspect every lead at full resolution, adjust paper speed/gain,
 * add V4R/V8 right/posterior leads, measure leads objectively, and log their 1-line bedside read.
 */
export function EcgViewerModal({
  open,
  onClose,
  spec,
  orderLabel,
  formalReady,
  formalResult,
  studentRead,
  onSubmitRead,
}: {
  open: boolean;
  onClose: () => void;
  spec: EcgSpec | null;
  orderLabel: string;
  formalReady: boolean;
  formalResult?: string;
  studentRead?: string;
  onSubmitRead?: (read: string) => void;
}) {
  const [draft, setDraft] = useState(studentRead ?? "");
  if (!open || !spec) return null;

  const cascadeId = resolveCascadeId(spec);
  const meta = CASCADE_ECG_MAP[cascadeId];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        formalReady ? `${orderLabel} — Formal Report Available` : `${orderLabel} — Unlabelled Bedside Trace`
      }
      width="max-w-5xl"
    >
      <div className="space-y-3">
        <InteractiveCascadeEcg spec={spec} allowTeachingOverlays={formalReady} />

        {/* Student 1-line bedside read input (when unread or editing before formal read) */}
        {!formalReady && onSubmitRead && (
          <form
            className="flex flex-wrap gap-2 rounded-lg border border-sky-500/35 bg-sky-500/[0.05] p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim()) return;
              onSubmitRead(draft.trim());
              onClose();
            }}
          >
            <input
              className="min-w-[220px] flex-1 rounded-md border border-app-border bg-app-surface px-2.5 py-1.5 text-xs"
              placeholder="Enter your 1-line bedside ECG read (rate, rhythm, axis, intervals, ST–T / variant or trap)…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button type="submit" className={btn.primary} disabled={!draft.trim()}>
              Save bedside read
            </button>
          </form>
        )}

        {studentRead && (
          <div className="rounded-lg border border-app-border bg-app-bg/60 px-3 py-2 text-xs">
            <span className="font-semibold">Your bedside read:</span> {studentRead}
          </div>
        )}

        {/* Formal Cardiology Report & Variant Pearl (only once formal report unlocks!) */}
        {formalReady && (
          <div className="space-y-2 rounded-lg border border-app-border bg-app-surface p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-app-text">Formal Cardiology Report</span>
              {meta.benign && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700">
                  {meta.triageTier === "technical_trap"
                    ? "Technical Trap — Repeat ECG"
                    : "Benign Normal Variant"}
                </span>
              )}
            </div>
            <p className="text-app-text">{formalResult || "No formal description supplied."}</p>
            <div className="rounded border border-app-border bg-app-bg px-3 py-2 text-sm">
              <div className="font-semibold text-app-text">
                How to recognise the simulated pattern · {meta.label}
              </div>
              <p className="mt-0.5 text-app-muted">{meta.teachingSummary}</p>
              {meta.mimics && <p>Compare with {meta.mimics}. Which feature separates them?</p>}
              <p>
                Check each clue against the trace. If the simulated report disagrees, record the discrepancy.
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-app-muted">
                {meta.keyClues.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
