"use client";
import { useState } from "react";
import { paper, quartets } from "@/lib/ward/interpretation";
export function ReadingGuide({
  speed,
  gain,
  strip,
  pick,
}: {
  speed: number;
  gain: number;
  strip: boolean;
  pick: (lead: "I" | "II" | "aVF" | "V1" | "V5") => void;
}) {
  const [step, go] = useState(0),
    [completed, mark] = useState<number[]>([]);
  const [boxes, count] = useState("");
  const [beats, tally] = useState("");
  const [observations, record] = useState<Record<number, string>>({});
  const [finish, summary] = useState(false);
  const prompts = [
    "Check the paper settings and clinical question.",
    "Count large boxes between two R peaks.",
    "Are the gaps regular? Can you pair each P with a QRS?",
    "Is the QRS mostly up or down in I and aVF?",
    "Can you identify a repeating P wave?",
    "How does the R wave change across the chest leads?",
    "Which leads have inverted or prominent T waves?",
    "Is there a distinct deflection after T?",
    "Is the PR interval measurable and constant?",
    "How many small squares wide is the QRS?",
    "Where is the J point relative to the baseline?",
    "Where does T end? Can you measure QT confidently?",
  ];
  const navigate = (i: number) => {
    go(i);
    summary(false);
  };
  const scale = paper(speed, gain);
  const hints = [
    "Check identity, symptoms, timing and calibration. Read the paper speed first: at 25 mm/s a large box is 200 ms, at 50 mm/s it is 100 ms. Look for movement, baseline drift or misplaced leads. Compare an older tracing when available.",
    "Measure between consecutive R peaks on the same lead. Are several gaps the same? Then divide using the box below. If the gaps are uneven, count every QRS in 6 seconds and multiply by 10, or in 10 seconds and multiply by 6.",
    "Mark the R peaks first. Then march through the P waves separately. Does each P conduct, and does each QRS have a preceding P? Compare II and V1.",
    "Look at net QRS direction in I and aVF. If I is positive and aVF negative, check II before calling left axis deviation. A single strip cannot establish frontal axis.",
    "Inspect II and V1 for atrial activity. Follow its shape and timing through the strip. Could a P wave be buried in a T wave?",
    "Compare V1 through V6 for R-wave progression and Q waves. Ask whether lead placement could explain an unexpected transition.",
    "Compare T-wave direction and symmetry with neighbouring leads and the preceding QRS. Check for a change from baseline.",
    "Look just after the T wave. Is there a separate smaller deflection? Distinguish a U wave from the next P wave before measuring QT.",
    "From P onset to QRS onset, compare several beats. Is it constant, changing or not measurable? Do not assign a fixed PR without a clear atrial relationship.",
    "Measure earliest QRS onset to the end of depolarisation. Compare the width and morphology across leads and beats.",
    "Locate the J point and compare the ST segment with a stable baseline. Check contiguous leads and look for reciprocal changes. The caliper samples J + 50 ms, not the J point.",
    "Measure QRS onset to the end of T. Avoid including a distinct U wave. State heart rate and correction method if reporting QTc.",
  ];
  const leads = (
    [
      [],
      ["II"],
      ["II", "V1"],
      ["I", "aVF", "II"],
      ["II", "V1"],
      ["V1", "V5"],
      ["V5"],
      ["V5"],
      ["II"],
      ["V1"],
      ["II", "V5"],
      ["II", "V5"],
    ] as const
  )[step];
  return (
    <details className="rounded-xl border border-app-border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">
        Read with me · Rule of Fours · {completed.length}/12
      </summary>
      <p className="my-2 text-xs">
        {speed} mm/s · {gain} mm/mV · one small square = {scale.smallMs} ms horizontally and {scale.smallMv}{" "}
        mV vertically
      </p>
      {quartets.map((row, r) => (
        <div key={r} className="mb-1 grid grid-cols-4 gap-1">
          {row.map((name, c) => {
            const i = r * 4 + c;
            return (
              <button
                type="button"
                aria-pressed={i === step}
                className="min-h-11 rounded-lg border border-app-border px-1 text-xs aria-pressed:bg-teal-700 aria-pressed:text-white"
                key={name}
                onClick={() => navigate(i)}
              >
                {completed.includes(i) ? "✓ " : ""}
                {name}
              </button>
            );
          })}
        </div>
      ))}
      <p className="mt-3 font-medium">
        {step + 1}. {quartets.flat()[step]}
      </p>
      <p className="my-2 font-semibold text-app-accent">
        Step {step + 1} of 12 · {prompts[step]}
      </p>
      <progress aria-label="ECG checks completed" className="w-full" max={12} value={completed.length} />
      <details key={step}>
        <summary className="min-h-10 cursor-pointer">How do I check this?</summary>
        <p>{hints[step]}</p>
      </details>
      <input
        className="my-2 min-h-11 w-full rounded border bg-transparent px-2"
        aria-label="My observation"
        placeholder="Your finding, or unsure"
        value={observations[step] ?? ""}
        onChange={(e) => record({ ...observations, [step]: e.target.value })}
      />
      {finish && (
        <div className="rounded border p-3">
          <b>Your draft report</b>
          <p>
            {quartets
              .flat()
              .map((name, i) => name + " – " + (observations[i] || "unchecked"))
              .join(" · ")}
          </p>
          <p>
            Return to any unchecked item above. Submit your final interpretation in the bedside read field.
          </p>
        </div>
      )}
      {step === 1 && (
        <label className="my-2 block">
          Uneven gaps · QRS complexes in 6 seconds ({6000 / scale.largeMs} large squares at {speed} mm/s){" "}
          <input
            aria-label="QRS complexes in 6 seconds"
            type="number"
            inputMode="numeric"
            min="0"
            className="w-20 rounded border bg-transparent p-2"
            value={beats}
            onChange={(e) => tally(e.target.value)}
          />{" "}
          {+beats > 0 && (
            <>
              ≈ {+beats * 10} bpm ({beats} × 10)
            </>
          )}
        </label>
      )}
      {step === 1 && (
        <label className="my-2 block">
          Even gaps · large squares per R–R{" "}
          <input
            aria-label="Large squares"
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            className="w-20 rounded border bg-transparent p-2"
            value={boxes}
            onChange={(e) => count(e.target.value)}
          />{" "}
          {+boxes > 0 && (
            <>
              ≈ {Math.round(scale.rateFactor / +boxes)} bpm ({scale.rateFactor} ÷ {boxes})
            </>
          )}
        </label>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {step > 0 && (
          <button type="button" onClick={() => navigate(step - 1)}>
            ← Back
          </button>
        )}
        {leads.map((l) => (
          <button type="button" key={l} className="min-h-11 rounded border px-3" onClick={() => pick(l)}>
            {strip ? "12-lead · " : ""}Inspect {l}
          </button>
        ))}
        <button
          type="button"
          className="min-h-11 rounded bg-teal-700 px-3 text-white"
          onClick={() => {
            mark([...new Set([...completed, step])]);
            if (step === 11) summary(true);
            else navigate(step + 1);
          }}
        >
          {step === 11 ? "Build my report" : "Checked · next"}
        </button>
      </div>
      <p className="mt-2 text-xs">
        One-line read · rate and rhythm → axis → intervals → key changes and leads → impression and closest
        mimic. State anything you cannot measure.
      </p>
    </details>
  );
}
