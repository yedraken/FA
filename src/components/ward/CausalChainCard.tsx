"use client";
// One mechanistic → ward "domino" card: Step 1 mechanism → secondary pathology → trap → bedside trigger,
// with optional "↳ Chain next hop" for multi-organ Step 1 → Ward → ICU cascades.

import type { CausalLink } from "@/lib/ward/types";
import { wardTheme, type WardTheme } from "./theme";

export function CausalChainCard({
  link,
  theme = "app",
  onSimulate,
  onChainNext,
  chaining = false,
  hopDepth,
}: {
  link: CausalLink;
  theme?: WardTheme;
  onSimulate?: () => void;
  onChainNext?: () => void;
  chaining?: boolean;
  hopDepth?: number;
}) {
  const T = wardTheme(theme);
  return (
    <div className={`rounded-md border ${T.border} ${T.panel} p-2.5 text-xs leading-relaxed`}>
      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
        {hopDepth != null && (
          <span className="rounded bg-app-accent-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-app-accent">
            Hop {hopDepth}
          </span>
        )}
        <span>{link.fromTopic}</span>
        <span className={T.muted}>→</span>
        <span className="text-sky-600">{link.toCondition}</span>
        <span className="flex-1" />
        {onChainNext && (
          <button
            type="button"
            disabled={chaining}
            className={T.btn}
            onClick={onChainNext}
            title={`Follow what ${link.toCondition} triggers next (multi-hop cascade)`}
          >
            {chaining ? "Chaining…" : "↳ Chain next hop"}
          </button>
        )}
        {onSimulate && (
          <button type="button" className={T.btn} onClick={onSimulate} title="Run a ward encounter where this complication fires">
            🏥 Simulate
          </button>
        )}
      </div>
      <p className="mt-1">
        <span className={`font-semibold ${T.muted}`}>Mechanism: </span>
        {link.mechanismHop}
      </p>
      {link.labOrExamTrap && (
        <p className="mt-0.5">
          <span className="font-semibold text-amber-600">Trap: </span>
          {link.labOrExamTrap}
        </p>
      )}
      {link.wardActionTrigger && (
        <p className="mt-0.5">
          <span className="font-semibold text-emerald-600">Ward trigger: </span>
          {link.wardActionTrigger}
        </p>
      )}
      {link.bidirectionalNote && <p className={`mt-0.5 italic ${T.muted}`}>{link.bidirectionalNote}</p>}
    </div>
  );
}
