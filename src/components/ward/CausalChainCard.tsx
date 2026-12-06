"use client";
// One causal domino: topic → mechanism hop → ward complication, with the trap and the bedside trigger.

import type { CausalLink } from "@/lib/ward/types";
import { wardTheme, type WardTheme } from "./theme";

export function CausalChainCard({ link, theme = "app", onSimulate }: { link: CausalLink; theme?: WardTheme; onSimulate?: () => void }) {
  const T = wardTheme(theme);
  return (
    <div className={`rounded-md border ${T.border} px-3 py-2 text-sm`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300">{link.fromTopic}</span>
        <span className={T.muted}>→</span>
        <span className="rounded bg-red-500/15 px-1.5 py-0.5 font-semibold text-red-700 dark:text-red-300">{link.toCondition}</span>
      </div>
      <div className={`mt-1 text-xs ${T.muted}`}>
        <span className="font-semibold">Mechanism:</span> {link.mechanismHop}
      </div>
      {link.bidirectionalNote && <div className={`mt-1 text-xs ${T.muted}`}>↺ {link.bidirectionalNote}</div>}
      {link.labOrExamTrap && (
        <div className="mt-1 text-xs">
          <span className="font-semibold text-amber-600">⚠ Trap:</span> {link.labOrExamTrap}
        </div>
      )}
      {link.wardActionTrigger && (
        <div className="mt-0.5 text-xs">
          <span className="font-semibold text-emerald-600">🛏 Bedside trigger:</span> {link.wardActionTrigger}
        </div>
      )}
      {onSimulate && (
        <button type="button" className={`mt-1.5 ${T.btn} !px-2 !py-1 !text-xs`} onClick={onSimulate}>
          🏥 Simulate this link on the ward
        </button>
      )}
    </div>
  );
}
