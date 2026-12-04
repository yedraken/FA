"use client";

import type { Question } from "@/lib/types";

interface Props {
  q: Question;
  selected?: string;
  struck: string[];
  locked: boolean;
  reveal: boolean;
  onSelect: (id: string) => void;
  onToggleStrike: (id: string) => void;
}

function markFor(q: Question, id: string, selected: string | undefined, reveal: boolean) {
  if (!reveal) return null;
  if (id === q.correctChoiceId) return <span className="ml-2 font-bold text-green-600" aria-label="Correct answer">✓</span>;
  if (id === selected) return <span className="ml-2 font-bold text-red-600" aria-label="Your incorrect answer">✗</span>;
  return null;
}

/** Answer choices: radio selects; clicking (or right-clicking) the text crosses it out, like Prometric/UWorld. */
export function OptionList(p: Props) {
  if (p.q.format === "arrow" && p.q.arrowHeaders?.length) return <ArrowTableOptions {...p} />;
  const { q, selected, struck, locked, reveal, onSelect, onToggleStrike } = p;
  return (
    <div role="radiogroup" aria-label="Answer choices" className="inline-block min-w-[60%] rounded-md border border-ex-border p-2">
      {q.choices.map((c) => {
        const isStruck = struck.includes(c.id);
        const correct = reveal && c.id === q.correctChoiceId;
        const wrong = reveal && c.id === selected && c.id !== q.correctChoiceId;
        return (
          <div
            key={c.id}
            className={`flex items-start gap-3 rounded px-2 py-1.5 ${correct ? "bg-green-500/10" : wrong ? "bg-red-500/10" : ""}`}
            onContextMenu={(e) => {
              e.preventDefault();
              if (!locked) onToggleStrike(c.id);
            }}
          >
            <input
              type="radio"
              name={`q-${q.id}`}
              className="mt-1 h-4 w-4 cursor-pointer accent-[var(--ex-nav-active)]"
              checked={selected === c.id}
              disabled={locked}
              onChange={() => onSelect(c.id)}
              aria-label={`Choice ${c.id}`}
            />
            <button
              type="button"
              disabled={locked}
              onClick={() => onToggleStrike(c.id)}
              className={`text-left disabled:cursor-default ${isStruck ? "struck" : ""}`}
              title={locked ? undefined : "Click to cross out"}
            >
              <span className="font-semibold">{c.id}.</span> {c.text}
            </button>
            {markFor(q, c.id, selected, reveal)}
          </div>
        );
      })}
    </div>
  );
}

function ArrowTableOptions({ q, selected, struck, locked, reveal, onSelect, onToggleStrike }: Props) {
  return (
    <div className="inline-block overflow-x-auto rounded-md border border-ex-border">
      <table className="text-center" role="radiogroup" aria-label="Answer choices">
        <thead>
          <tr className="border-b border-ex-border bg-ex-panel text-sm">
            <th className="w-16 px-3 py-2" />
            {q.arrowHeaders!.map((h, i) => (
              <th key={i} className="px-5 py-2 font-semibold">
                {h}
              </th>
            ))}
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {q.choices.map((c) => {
            const isStruck = struck.includes(c.id);
            const correct = reveal && c.id === q.correctChoiceId;
            const wrong = reveal && c.id === selected && c.id !== q.correctChoiceId;
            return (
              <tr
                key={c.id}
                className={`border-b border-ex-border last:border-0 ${correct ? "bg-green-500/10" : wrong ? "bg-red-500/10" : ""}`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!locked) onToggleStrike(c.id);
                }}
              >
                <td className="px-3 py-2 text-left">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`q-${q.id}`}
                      className="h-4 w-4 accent-[var(--ex-nav-active)]"
                      checked={selected === c.id}
                      disabled={locked}
                      onChange={() => onSelect(c.id)}
                      aria-label={`Choice ${c.id}`}
                    />
                    <span className="font-semibold">{c.id}</span>
                  </label>
                </td>
                {(c.cells ?? []).map((cell, i) => (
                  <td
                    key={i}
                    className={`cursor-pointer px-5 py-2 text-xl leading-none ${isStruck ? "struck" : ""}`}
                    onClick={() => !locked && onToggleStrike(c.id)}
                  >
                    {cell}
                  </td>
                ))}
                <td className="pr-3">{markFor(q, c.id, selected, reveal)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
