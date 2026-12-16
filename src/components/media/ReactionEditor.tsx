"use client";
import { useState } from "react";
import type { MetabolicCycleSpec } from "@/lib/media/graphTypes";
import { isCycle } from "@/lib/media/reactionMap";
import { btn, input } from "../ui/buttons";

export function ReactionEditor({
  spec,
  change,
}: {
  spec: MetabolicCycleSpec;
  change: (s: MetabolicCycleSpec) => void;
}) {
  const [restore, keep] = useState<MetabolicCycleSpec>();
  const steps = spec.steps;
  return (
    <details className="rounded-lg border border-app-border p-3 text-sm [overflow-wrap:anywhere]">
      <summary className="cursor-pointer font-semibold">
        Edit reactions &amp; practise enzymes
      </summary>
      <div className="mt-3 space-y-3">
        <label className="block">
          Pathway title
          <input
            className={input}
            value={spec.title ?? ""}
            onChange={(e) => change({ ...spec, title: e.target.value })}
          />
        </label>
        <label className="block">
          What does this pathway accomplish?
          <textarea
            className={input}
            value={spec.summary ?? ""}
            onChange={(e) => change({ ...spec, summary: e.target.value })}
          />
        </label>
        <label className="block">
          Reaction sequence
          <select
            className={input}
            value={isCycle(spec) ? "cycle" : "linear"}
            onChange={(e) =>
              change({
                ...spec,
                topology: e.target.value === "cycle" ? "cycle" : "linear",
              })
            }
          >
            <option value="linear">Linear · end at products</option>
            <option value="cycle">Cycle · regenerate first substrate</option>
          </select>
        </label>
        <button
          className={btn.secondary}
          type="button"
          onClick={() => {
            if (restore) {
              change(restore);
              keep(undefined);
              return;
            }
            keep(spec);
            change({
              kind: "metabolic_cycle",
              topology: isCycle(spec) ? "cycle" : "linear",
              title: "Reaction sequence",
              steps: steps.map((s, i) => ({
                metabolite: s.metabolite,
                enzyme: s.enzyme ? String.fromCharCode(65 + i) : undefined,
                blindedLabel: s.blindedLabel,
              })),
            });
          }}
        >
          {restore
            ? "Restore labelled version"
            : "Replace enzymes with letters and remove hints"}
        </button>
        <p>
          Each enzyme acts on the substrate above its arrow. For a linear
          pathway, finish with the products.
        </p>
        {steps.map((s, i) => (
          <details key={i}>
            <summary className="cursor-pointer py-1">
              {i + 1} · {s.metabolite}
            </summary>
            {(
              [
                "metabolite",
                "enzyme",
                "entry",
                "exit",
                "defect",
                "reason",
              ] as const
            ).map((k) => (
              <label key={k} className="block capitalize">
                {k}
                <input
                  className={input}
                  value={s[k] ?? ""}
                  onChange={(e) =>
                    change({
                      ...spec,
                      steps: steps.map((old, j) =>
                        i === j ? { ...old, [k]: e.target.value } : old,
                      ),
                    })
                  }
                />
              </label>
            ))}
            <div className="flex flex-wrap gap-2 py-2">
              <button
                type="button"
                className={btn.secondary}
                disabled={steps.length >= 24}
                onClick={() =>
                  change({
                    ...spec,
                    steps: [
                      ...steps.slice(0, i + 1),
                      { metabolite: "New substrate" },
                      ...steps.slice(i + 1),
                    ],
                  })
                }
              >
                Insert after
              </button>
              <button
                type="button"
                className={btn.ghost}
                disabled={steps.length <= 2}
                onClick={() =>
                  change({ ...spec, steps: steps.filter((_, j) => j !== i) })
                }
              >
                Remove step
              </button>
            </div>
          </details>
        ))}
      </div>
    </details>
  );
}
