"use client";

// ECG basics for someone who has never read one: what the waves are, what the paper means, and how to count the rate.

import { useMemo, useState, type ReactNode } from "react";
import { btn, inputBase } from "@/components/ui/buttons";
import { buildNamedCascadeModel, leadSignalFn, rhythmTrackFor, type CascadeEcgModel } from "@/lib/media/cascadeEcg";
import { checkRate, irregularStrip, practiceStrip, regularStrip, rPeaks, STRIP_MS, type PaperSpeed, type RateStrip } from "@/lib/ward/ecgBasics";
import { paper } from "@/lib/ward/interpretation";

const LESSONS = ["The waves", "The paper", "Rate: even beats", "Rate: uneven beats", "Practise"] as const;
/** One row of paper, in small boxes (mm) */
const ROW = 75;
const PX = 10;

/** ECG paper with a lead II trace. One row holds 75 mm, so 50 mm/s shows half as much time per row. */
function Strip({ model, start = 0, ms, speed, gain = 10, tall = 26, label, marks }: { model: CascadeEcgModel; start?: number; ms: number; speed: PaperSpeed; gain?: number; tall?: number; label: string; marks?: (at: (t: number) => number, row: number, rowMs: number) => ReactNode }) {
  const rowMs = (ROW * 1000) / speed;
  const rows = Math.max(1, Math.ceil(ms / rowMs - 0.001));
  const base = tall * 0.68;
  const paths = useMemo(() => {
    const signal = leadSignalFn(model, "II", rhythmTrackFor(model, 11500));
    return Array.from({ length: rows }, (_, r) => {
      const until = Math.min(rowMs, ms - r * rowMs);
      const pts: string[] = [];
      for (let t = 0; t <= until; t += 4) pts.push(`${((t * speed) / 1000).toFixed(2)} ${(base - signal(start + r * rowMs + t) * gain).toFixed(2)}`);
      return "M" + pts.join("L");
    });
  }, [model, start, ms, speed, gain, rows, rowMs, base]);
  const id = `eb-${speed}-${tall}`;
  return (
    <div className="space-y-1">
      {paths.map((d, r) => (
        <svg key={r} viewBox={`0 0 ${ROW} ${tall}`} className="block w-full rounded border border-rose-300/70 bg-[#fff8f8]" role="img" aria-label={rows > 1 ? `${label}, row ${r + 1} of ${rows}` : label}>
          <defs>
            <pattern id={`${id}-${r}`} width="5" height="5" patternUnits="userSpaceOnUse">
              <path d="M1 0V5M2 0V5M3 0V5M4 0V5M0 1H5M0 2H5M0 3H5M0 4H5" stroke="#f7c8ce" strokeWidth="0.06" />
              <path d="M0 0V5M0 0H5" stroke="#e88a96" strokeWidth="0.16" />
            </pattern>
          </defs>
          <rect width={ROW} height={tall} fill={`url(#${id}-${r})`} />
          <path d={d} fill="none" stroke="#111827" strokeWidth={2.2 / PX} strokeLinejoin="round" />
          {marks?.((t) => ((t - r * rowMs) * speed) / 1000, r, rowMs)}
        </svg>
      ))}
    </div>
  );
}

const Label = ({ x, y, children, colour = "#1d4ed8", size = 2.6, anchor = "middle" }: { x: number; y: number; children: ReactNode; colour?: string; size?: number; anchor?: "start" | "middle" }) => (
  <text x={x} y={y} fontSize={size} fontWeight="700" textAnchor={anchor} fill={colour} stroke="#fff8f8" strokeWidth="0.7" paintOrder="stroke" fontFamily="system-ui, sans-serif">
    {children}
  </text>
);
/** Line with end ticks, to show a length along the top of a strip */
const Span = ({ x1, x2, y, colour = "#1d4ed8" }: { x1: number; x2: number; y: number; colour?: string }) => (
  <path d={`M${x1} ${y - 1}V${y + 1}M${x1} ${y}H${x2}M${x2} ${y - 1}V${y + 1}`} fill="none" stroke={colour} strokeWidth="0.35" />
);

const chip = (on: boolean) => `min-h-11 rounded-md border px-3 text-sm font-medium ${on ? "border-app-accent bg-app-accent text-white" : "border-app-border bg-app-surface text-app-text hover:border-app-accent"}`;

function Choice<T extends string | number>({ name, value, options, onChange }: { name: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={name}>
      <span className="mr-1 text-sm">{name}</span>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} className={chip(o.value === value)} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Waves() {
  const model = useMemo(() => buildNamedCascadeModel("normal_sinus", 60), []);
  const r = rPeaks(model, 3000)[1];
  const start = r - 500;
  return (
    <>
      <p>An ECG is a graph of the heart&apos;s electricity. Left to right is time. Up and down is how strong the signal is.</p>
      <Strip
        model={model}
        start={start}
        ms={1500}
        speed={50}
        tall={30}
        label="One heartbeat with the P wave, QRS and T wave labelled"
        marks={(at) => (
          <>
            <Label x={at(500 - 158)} y={16}>P</Label>
            <Label x={at(500) + 6} y={9}>QRS</Label>
            <Label x={at(500 - 44 + 315)} y={14.5}>T</Label>
            <circle cx={at(500)} cy={30 * 0.68 - 12} r="0.9" fill="none" stroke="#be123c" strokeWidth="0.35" />
            <Label x={at(500) - 1.6} y={6.4} colour="#be123c" size={2.2}>R peak</Label>
          </>
        )}
      />
      <dl className="grid gap-2 sm:grid-cols-3">
        {[
          ["P wave", "The top chambers (atria) fire and squeeze blood down."],
          ["QRS", "The bottom chambers (ventricles) fire. This is the beat you feel as a pulse. Its tall point is the R peak."],
          ["T wave", "The ventricles recharge, ready for the next beat."],
        ].map(([t, d]) => (
          <div key={t} className="rounded-lg border border-app-border bg-app-surface p-2">
            <dt className="font-semibold">{t}</dt>
            <dd>{d}</dd>
          </div>
        ))}
      </dl>
      <p>
        One P, one QRS and one T make <strong>one heartbeat</strong>. To count the heart rate you count QRS complexes, because they are the easiest to see.
      </p>
    </>
  );
}

function PaperLesson() {
  const [speed, setSpeed] = useState<PaperSpeed>(25);
  const [gain, setGain] = useState(10);
  const model = useMemo(() => buildNamedCascadeModel("normal_sinus", 75), []);
  const start = rPeaks(model, 3000)[1] - 400;
  const p = paper(speed, gain);
  return (
    <>
      <p>
        ECG paper is graph paper. A <strong>small box</strong> is 1 mm wide. A <strong>large box</strong> is 5 small boxes. How much time a box is worth depends on how fast the paper moves.
      </p>
      <Choice name="Paper speed" value={speed} onChange={setSpeed} options={[{ value: 25, label: "25 mm/s" }, { value: 50, label: "50 mm/s" }]} />
      <Strip
        model={model}
        start={start}
        ms={(ROW * 1000) / speed}
        speed={speed}
        gain={gain}
        tall={36}
        label={`The same heart at ${speed} millimetres per second`}
        marks={() => (
          <>
            <rect x="5" y="30" width="5" height="5" fill="#1d4ed8" fillOpacity="0.22" stroke="#1d4ed8" strokeWidth="0.3" />
            <Label x={11} y={33.6} size={2.3} anchor="start">{`Large box = ${p.largeMs} ms (${p.largeMs / 1000} s)`}</Label>
          </>
        )}
      />
      <p>
        <strong>{speed} mm/s</strong> means {speed} mm of paper goes past every second.{" "}
        {speed === 25
          ? "This is the usual speed. Five large boxes are one second."
          : "The paper moves twice as fast, so the same heartbeat is stretched to twice the width. Ten large boxes are one second. The heart hasn't changed at all."}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-72 text-left">
          <thead>
            <tr className="border-b border-app-border">
              <th className="py-1 pr-3 font-medium" scope="col">Paper speed</th>
              <th className="py-1 pr-3 font-medium" scope="col">Small box</th>
              <th className="py-1 pr-3 font-medium" scope="col">Large box</th>
              <th className="py-1 font-medium" scope="col">1 second</th>
            </tr>
          </thead>
          <tbody>
            {([25, 50] as const).map((s) => (
              <tr key={s} className={s === speed ? "font-semibold" : "text-app-muted"}>
                <th className="py-1 pr-3 font-[inherit]" scope="row">{s} mm/s</th>
                <td className="py-1 pr-3">{paper(s, 10).smallMs} ms</td>
                <td className="py-1 pr-3">{paper(s, 10).largeMs} ms</td>
                <td className="py-1">{1000 / paper(s, 10).largeMs} large boxes</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rounded-lg border border-app-border bg-app-surface p-3">
        <strong>Read the speed first, every time.</strong> It is printed along the edge of the ECG. If you treat a 50 mm/s tracing as 25, the rate looks half what it is and a normal QRS looks wide.
      </p>
      <Choice name="Height setting" value={gain} onChange={setGain} options={[5, 10, 20].map((g) => ({ value: g, label: `${g} mm/mV` }))} />
      <p>
        <strong>{gain} mm/mV</strong> means a signal of 1 millivolt is drawn {gain} small boxes tall. {gain === 10 ? "This is the usual setting." : gain === 5 ? "Everything is half its usual height, often done so that very tall waves fit on the page." : "Everything is twice its usual height, which helps you see tiny waves."} It changes height only, never time.
      </p>
    </>
  );
}

function EvenLesson() {
  const [boxes, setBoxes] = useState(4);
  const [speed, setSpeed] = useState<PaperSpeed>(25);
  const p = paper(speed, 10);
  const strip = useMemo(() => regularStrip(boxes * p.largeMs, speed), [boxes, p.largeMs, speed]);
  return (
    <>
      <p>First ask: are the gaps between the tall R peaks all the same? If they are, the rhythm is regular and one gap tells you the rate.</p>
      <ol className="ml-5 list-decimal space-y-1">
        <li>Find an R peak that sits on a thick line.</li>
        <li>Count the large boxes to the next R peak.</li>
        <li>
          Divide <strong>{p.rateFactor}</strong> by that number.
        </li>
      </ol>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <Choice name="Large boxes between beats" value={boxes} onChange={setBoxes} options={(speed === 25 ? [2, 3, 4, 5, 6] : [4, 5, 6, 8, 10]).map((b) => ({ value: b, label: String(b) }))} />
        <Choice name="Paper speed" value={speed} onChange={(s) => (setSpeed(s), setBoxes(s === 25 ? 4 : 8))} options={[{ value: 25, label: "25 mm/s" }, { value: 50, label: "50 mm/s" }]} />
      </div>
      <Strip
        model={strip.model}
        start={strip.start}
        ms={(ROW * 1000) / speed}
        speed={speed}
        label={`Regular rhythm with ${boxes} large boxes between beats`}
        marks={(at) => {
          const [a, b] = strip.peaks;
          return (
            <>
              <Span x1={at(a)} x2={at(b)} y={3.2} />
              {Array.from({ length: boxes }, (_, i) => (
                <Label key={i} x={at(a) + i * 5 + 2.5} y={2.4} size={2}>{i + 1}</Label>
              ))}
            </>
          );
        }}
      />
      <p className="text-base">
        {p.rateFactor} ÷ {boxes} = <strong>{Math.round(p.rateFactor / boxes)} beats per minute</strong>
        {60 <= p.rateFactor / boxes && p.rateFactor / boxes <= 100 ? " (normal at rest is 60 to 100)" : p.rateFactor / boxes > 100 ? " (fast: over 100 is a tachycardia)" : " (slow: under 60 is a bradycardia)"}
      </p>
      <p>
        <strong>Why {p.rateFactor}?</strong> At {speed} mm/s there are {p.rateFactor} large boxes in a minute. For a finer answer, use {p.rateFactor * 5} ÷ small boxes.
      </p>
      {speed === 25 && (
        <p>
          <strong>Shortcut.</strong> Learn the numbers for 1, 2, 3, 4, 5 and 6 large boxes: 300, 150, 100, 75, 60, 50.
        </p>
      )}
    </>
  );
}

function UnevenLesson() {
  const [speed, setSpeed] = useState<PaperSpeed>(25);
  const [numbers, setNumbers] = useState(false);
  const strip = useMemo(() => irregularStrip(95, speed, 5), [speed]);
  const boxes = STRIP_MS / paper(speed, 10).largeMs;
  const gaps = strip.peaks.slice(1).map((t, i) => t - strip.peaks[i]);
  const quick = (gap: number) => Math.round(60000 / gap);
  return (
    <>
      <p>
        If the gaps are different sizes, measuring one gap doesn&apos;t work. In the strip below, the shortest gap would give {quick(Math.min(...gaps))} and the longest {quick(Math.max(...gaps))}. Count the beats over a set time instead.
      </p>
      <ol className="ml-5 list-decimal space-y-1">
        <li>
          Mark off <strong>6 seconds</strong>: {boxes} large boxes at {speed} mm/s.
        </li>
        <li>Count every QRS inside it.</li>
        <li>
          Multiply by <strong>10</strong>, because ten lots of 6 seconds make a minute.
        </li>
      </ol>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <Choice name="Paper speed" value={speed} onChange={setSpeed} options={[{ value: 25, label: "25 mm/s" }, { value: 50, label: "50 mm/s" }]} />
        <button type="button" className={btn.secondary} onClick={() => setNumbers((n) => !n)}>
          {numbers ? "Hide the count" : "Number the beats"}
        </button>
      </div>
      <Strip
        model={strip.model}
        start={strip.start}
        ms={STRIP_MS}
        speed={speed}
        label="Six seconds of an irregular rhythm"
        marks={(at, row, rowMs) => {
          return numbers ? strip.peaks.map((t, i) => (Math.floor(t / rowMs) === row ? <Label key={t} x={at(t)} y={3.4} size={2.8}>{i + 1}</Label> : null)) : null;
        }}
      />
      <p className="text-xs text-app-muted">
        All the rows together are 6 seconds. {speed === 50 ? "At 50 mm/s the same 6 seconds needs twice as much paper." : "Each row is 3 seconds."}
      </p>
      {numbers && (
        <p className="text-base">
          {strip.peaks.length} beats × 10 = <strong>{strip.rate} beats per minute</strong>
        </p>
      )}
      <p>
        <strong>On a full 12-lead ECG</strong> the long strip along the bottom usually lasts 10 seconds. Count every QRS on it and multiply by 6.
      </p>
      <p>
        Uneven gaps with no P waves usually mean atrial fibrillation. This method works for a regular rhythm too, so if you are ever unsure, use it.
      </p>
    </>
  );
}

function PracticeLesson() {
  const [strip, setStrip] = useState<RateStrip>(() => practiceStrip());
  const [answer, setAnswer] = useState("");
  const [checked, setChecked] = useState<number | null>(null);
  const [score, setScore] = useState({ right: 0, tried: 0 });
  const p = paper(strip.speed, 10);
  const problem = checked == null ? null : checkRate(strip, checked);
  const check = () => {
    const n = Number(answer);
    if (!Number.isFinite(n) || n <= 0) return;
    setChecked(n);
    setScore((s) => ({ right: s.right + (checkRate(strip, n) ? 0 : 1), tried: s.tried + 1 }));
  };
  const next = () => {
    setStrip(practiceStrip());
    setAnswer("");
    setChecked(null);
  };
  const first = strip.peaks.findIndex((t, i) => i + 1 < strip.peaks.length && Math.floor((t * strip.speed) / 1000 / ROW) === Math.floor((strip.peaks[i + 1] * strip.speed) / 1000 / ROW));
  return (
    <>
      <p>
        Here are <strong>6 seconds</strong> of an ECG at <strong>{strip.speed} mm/s</strong>. Decide whether the gaps are even, choose your method, and work out the rate.
      </p>
      <Strip
        model={strip.model}
        start={strip.start}
        ms={STRIP_MS}
        speed={strip.speed}
        tall={25}
        label="Practice strip"
        marks={(at, row, rowMs) => {
          if (checked == null) return null;
          if (!strip.regular) return strip.peaks.map((t, i) => (Math.floor(t / rowMs) === row ? <Label key={t} x={at(t)} y={2.8} size={2.4}>{i + 1}</Label> : null));
          const [a, b] = [strip.peaks[first], strip.peaks[first + 1]];
          return Math.floor(a / rowMs) === row ? (
            <>
              <Span x1={at(a)} x2={at(b)} y={3.4} />
              <Label x={(at(a) + at(b)) / 2} y={2.6} size={2}>{`${strip.boxes} boxes`}</Label>
            </>
          ) : null;
        }}
      />
      {checked == null ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            check();
          }}
        >
          <label className="flex items-center gap-2">
            Heart rate
            <input className={`${inputBase} w-24`} type="number" inputMode="numeric" min="1" max="400" value={answer} onChange={(e) => setAnswer(e.target.value)} />
          </label>
          <button type="submit" className={btn.primary} disabled={!(Number(answer) > 0)}>
            Check
          </button>
        </form>
      ) : (
        <div className="space-y-2 rounded-lg border border-app-border bg-app-surface p-3" role="status">
          <p>
            <strong>{problem ? `Not quite. It is about ${strip.rate} beats per minute.` : `Yes, about ${strip.rate} beats per minute.`}</strong> {problem}
          </p>
          <p>
            {strip.regular
              ? `The gaps are even, with ${strip.boxes} large boxes between beats. ${p.rateFactor} ÷ ${strip.boxes} = ${strip.rate}.`
              : `${strip.peaks.length} beats in 6 seconds. ${strip.peaks.length} × 10 = ${strip.rate}.`}
          </p>
          <button type="button" className={btn.primary} onClick={next}>
            Another strip
          </button>
        </div>
      )}
      {score.tried > 0 && (
        <p className="text-xs text-app-muted">
          {score.right} right out of {score.tried}
        </p>
      )}
    </>
  );
}

export function EcgBasics() {
  const [at, setAt] = useState(0);
  const Lesson = [Waves, PaperLesson, EvenLesson, UnevenLesson, PracticeLesson][at];
  return (
    <section aria-label="ECG basics" className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lessons">
        {LESSONS.map((name, i) => (
          <button key={name} type="button" aria-pressed={i === at} className={chip(i === at)} onClick={() => setAt(i)}>
            {i + 1}. {name}
          </button>
        ))}
      </div>
      <Lesson key={at} />
      <div className="flex flex-wrap gap-2">
        {at > 0 && (
          <button type="button" className={btn.secondary} onClick={() => setAt(at - 1)}>
            Back
          </button>
        )}
        {at < LESSONS.length - 1 && (
          <button type="button" className={btn.primary} onClick={() => setAt(at + 1)}>
            Next: {LESSONS[at + 1].toLowerCase()}
          </button>
        )}
      </div>
    </section>
  );
}
