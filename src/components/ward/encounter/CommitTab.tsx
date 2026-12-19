/** Commit tab: problem representation, likely / must-not-miss / mimic diagnoses, plan and safety-netting, then submit for grading. */
import { btn, input } from "@/components/ui/buttons";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function CommitTab({ w }: { w: EncounterWorkspaceState }) {
  const {
    busy,
    commit,
    finish,
    likelyText,
    mimicsText,
    mnmText,
    setCommit,
    setLikelyText,
    setMimicsText,
    setMnmText,
    toList,
  } = w;
  return (
    <div className="space-y-2 text-sm">
      <textarea className={`${input} min-h-14`} placeholder="One-line problem representation" value={commit.problemRepresentation} onChange={(e) => setCommit({ ...commit, problemRepresentation: e.target.value })} />
      <div className="grid gap-2 sm:grid-cols-3">
        <textarea
          className={`${input} min-h-20`}
          placeholder="Likely (one per line)"
          value={likelyText}
          onChange={(e) => {
            setLikelyText(e.target.value);
            setCommit((c) => ({ ...c, likely: toList(e.target.value) }));
          }}
        />
        <textarea
          className={`${input} min-h-20`}
          placeholder="⚑ Must not miss"
          value={mnmText}
          onChange={(e) => {
            setMnmText(e.target.value);
            setCommit((c) => ({ ...c, mustNotMiss: toList(e.target.value) }));
          }}
        />
        <textarea
          className={`${input} min-h-20`}
          placeholder="Mimics"
          value={mimicsText}
          onChange={(e) => {
            setMimicsText(e.target.value);
            setCommit((c) => ({ ...c, mimics: toList(e.target.value) }));
          }}
        />
      </div>
      <textarea className={`${input} min-h-16`} placeholder="Assessment & plan" value={commit.plan} onChange={(e) => setCommit({ ...commit, plan: e.target.value })} />
      <textarea
        className={`${input} min-h-14 text-xs`}
        placeholder="Optional — What jargon-free explanation & red-flag safety-netting do you give the patient/family?"
        value={commit.safetyNetting ?? ""}
        onChange={(e) => setCommit({ ...commit, safetyNetting: e.target.value })}
      />
      <button type="button" className={btn.primary} disabled={!!busy || !toList(likelyText).length} onClick={() => void finish()}>
        {busy ? "Your attending is reviewing…" : "Commit & get the debrief"}
      </button>
    </div>
  );
}
