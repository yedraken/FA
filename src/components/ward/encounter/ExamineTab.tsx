/** Examine tab: examine one system at a time (findings come from the case, no AI). */
import { btn, input } from "@/components/ui/buttons";
import { EXAM_SYSTEMS } from "@/lib/ward/engine";
import type { EncounterWorkspaceState } from "./useEncounterWorkspace";

export function ExamineTab({ w }: { w: EncounterWorkspaceState }) {
  const {
    aiTurn,
    busy,
    examine,
    setText,
    speedQuota,
    text,
  } = w;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {EXAM_SYSTEMS.map((s) => (
          <button
            key={s}
            type="button"
            className={btn.secondary}
            disabled={!!busy || (speedQuota.active && speedQuota.examLeft <= 0)}
            onClick={() => void examine(s)}
          >
            {s}
          </button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void aiTurn("examine", text);
        }}
      >
        <input
          className={input}
          value={text}
          disabled={speedQuota.active && speedQuota.examLeft <= 0}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            speedQuota.active && speedQuota.examLeft <= 0
              ? "Exam quota complete (2/2) — commit your 3-tier DDx"
              : "A specific sign (e.g. Murphy's sign, asterixis, fundoscopy)…"
          }
        />
        <button type="submit" className={btn.secondary} disabled={!!busy || !text.trim() || (speedQuota.active && speedQuota.examLeft <= 0)}>
          Check
        </button>
      </form>
    </div>
  );
}
