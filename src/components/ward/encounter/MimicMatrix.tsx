/** Feature #2: the mimic showdown — which findings separate the diagnosis from its look-alikes. */
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function MimicMatrix({ w }: { w: EncounterWorkspaceState }) {
  const {
    truth,
  } = w;
  return (
    <div className="rounded-lg border border-app-border bg-app-bg/40 p-2.5 text-xs space-y-1.5">
      <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Mimic Showdown — Discriminator Matrix</div>
      <div className="overflow-x-auto rounded border border-app-border bg-app-surface">
        <table className="w-full min-w-[420px] border-collapse text-[11px]">
          <thead>
            <tr className="border-b border-app-border bg-app-bg text-left text-[10px] uppercase text-app-muted">
              <th className="px-2 py-1">Diagnosis</th>
              <th className="px-2 py-1">Key Hx Pivot</th>
              <th className="px-2 py-1">Bedside Exam</th>
              <th className="px-2 py-1">First Test</th>
              <th className="px-2 py-1">Classic Trap</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-app-border/60">
            {truth.mimicMatrix!.map((row, idx) => {
              const isTrue = row.diagnosis.toLowerCase().includes(truth.diagnosis.toLowerCase().slice(0, 12)) || truth.diagnosis.toLowerCase().includes(row.diagnosis.toLowerCase().slice(0, 12));
              return (
                <tr key={`${row.diagnosis}-${idx}`} className={isTrue ? "bg-app-good-soft/40" : ""}>
                  <td className="px-2 py-1.5 font-semibold align-top">
                    {isTrue ? "★ " : ""}
                    {row.diagnosis}
                  </td>
                  <td className="px-2 py-1.5 align-top">{row.historyPivot || "—"}</td>
                  <td className="px-2 py-1.5 align-top">{row.bedsideExam || "—"}</td>
                  <td className="px-2 py-1.5 align-top">{row.firstTest || "—"}</td>
                  <td className="px-2 py-1.5 align-top text-amber-800 dark:text-amber-300">{row.wardTrap || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
