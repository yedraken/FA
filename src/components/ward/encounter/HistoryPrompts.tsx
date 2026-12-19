/** Ask tab helpers: guided/free history style, the ROS checklist with what you have covered, and the key-history hint. */
import { ROS_SYSTEMS } from "./constants";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function HistoryPrompts({ w }: { w: EncounterWorkspaceState }) {
  const {
    activeRosGroup,
    aiTurn,
    askedRosQ,
    busy,
    coveredSystems,
    hxHintOpen,
    hxStyle,
    noisyPatient,
    setActiveRosGroup,
    setEncounterHxStyle,
    setEncounterNoisyPatient,
    setHxHintOpen,
    speedQuota,
    truth,
  } = w;
  return (
    <div className="rounded-lg border border-app-border/70 bg-app-bg/50 p-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-semibold text-app-muted">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="uppercase tracking-wide">
            {hxStyle === "free_recall" ? "History interview (Free recall)" : "Systems review (Guided)"}
          </span>
          <div className="inline-flex overflow-hidden rounded border border-app-border text-[10px] font-medium" role="group" aria-label="History mode">
            <button
              type="button"
              onClick={() => void setEncounterHxStyle("free_recall")}
              className={`px-1.5 py-0.5 ${hxStyle === "free_recall" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
              title="Hide pre-written ROS and question buttons so you formulate questions yourself"
            >
              Think for yourself
            </button>
            <button
              type="button"
              onClick={() => void setEncounterHxStyle("guided")}
              className={`px-1.5 py-0.5 ${hxStyle === "guided" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
              title="Show clickable Systems Review & quick history prompts"
            >
              Guided ROS
            </button>
          </div>
          <button
            type="button"
            onClick={() => void setEncounterNoisyPatient(!noisyPatient)}
            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition ${
              noisyPatient
                ? "border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
            }`}
            title="When ON, the patient weaves in realistic irrelevant tangents, vague descriptions, and erroneous lay theories you must filter out"
          >
            {noisyPatient ? "✓ Noisy patient (tangents ON)" : "Noisy patient: Off"}
          </button>
        </div>
        <div className="flex items-center gap-2">
          {/* Feature #6: Optional Key Hx Domains teaching hint (zero spoilers) */}
          {(truth.hxFramework?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => setHxHintOpen((v) => !v)}
              className="rounded border border-app-accent/40 bg-app-accent-soft/60 px-1.5 py-0.5 text-[10px] font-semibold normal-case text-app-accent hover:bg-app-accent hover:text-white"
            >
              {hxHintOpen ? "Hide Key Hx Domains" : "Key Hx Domains"}
            </button>
          )}
          {hxStyle === "guided" && (
            <span className="uppercase tracking-wide">
              {coveredSystems.size}/{ROS_SYSTEMS.length} systems touched
            </span>
          )}
        </div>
      </div>
      {hxHintOpen && (truth.hxFramework?.length ?? 0) > 0 && (
        <div className="rounded border border-app-accent/30 bg-app-surface px-2.5 py-1.5 text-[11px] space-y-1">
          <div className="font-semibold text-app-accent">High-yield domains to explore for {truth.chiefComplaint || "this complaint"} (no answers spoiled):</div>
          <div className="flex flex-wrap gap-1">
            {truth.hxFramework!.map((d) => (
              <span key={d.domain} className="rounded-full border border-app-border bg-app-bg px-2 py-0.5 font-medium text-app-text">
                {d.domain}
              </span>
            ))}
          </div>
        </div>
      )}
      {hxStyle === "free_recall" ? (
        <p className="text-[11px] text-app-muted">
          Pre-written ROS &amp; question chips are hidden — recall your own opening question, SOCRATES/tempo, red flags, systems review, PMH, regular meds, allergies &amp; social history.
          {noisyPatient ? " Noisy patient is ON: expect irrelevant tangents and wrong home theories mixed in." : ""}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1">
            {ROS_SYSTEMS.map((sys) => {
              const selected = activeRosGroup === sys.id;
              const touchedCount = sys.questions.filter((q) => askedRosQ.has(q.id)).length;
              const allDone = touchedCount === sys.questions.length;
              return (
                <button
                  key={sys.id}
                  type="button"
                  onClick={() => setActiveRosGroup(sys.id)}
                  className={`rounded-full border px-2 py-0.5 text-xs font-medium transition ${
                    selected
                      ? "border-app-accent bg-app-accent text-white"
                      : allDone
                        ? "border-app-good/50 bg-app-good-soft text-app-good"
                        : touchedCount > 0
                          ? "border-app-accent/40 bg-app-accent-soft/50 text-app-accent"
                          : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                  }`}
                >
                  {allDone ? "✓ " : ""}
                  {sys.label}
                  {touchedCount > 0 && !allDone ? ` (${touchedCount}/${sys.questions.length})` : ""}
                </button>
              );
            })}
          </div>
          {(() => {
            const sys = ROS_SYSTEMS.find((s) => s.id === activeRosGroup) ?? ROS_SYSTEMS[0];
            return (
              <div className="flex flex-wrap items-center gap-1 border-t border-app-border/60 pt-1.5">
                {sys.questions.map((q) => {
                  const asked = askedRosQ.has(q.id);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      disabled={!!busy || (speedQuota.active && speedQuota.askLeft <= 0)}
                      onClick={() => void aiTurn("ask", q.prompt)}
                      title={q.prompt}
                      className={`rounded-md border px-2 py-0.5 text-xs transition disabled:opacity-50 ${
                        asked
                          ? "border-app-good/50 bg-app-good-soft text-app-good"
                          : "border-app-border bg-app-surface text-app-text hover:border-app-accent hover:text-app-accent"
                      }`}
                    >
                      {asked ? "✓ " : ""}
                      {q.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  disabled={!!busy || (speedQuota.active && speedQuota.askLeft <= 0)}
                  onClick={() => void aiTurn("ask", sys.quickPrompt)}
                  title={sys.quickPrompt}
                  className="ml-auto text-[11px] font-medium text-app-muted underline hover:text-app-accent disabled:opacity-50"
                >
                  Quick screen
                </button>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}
