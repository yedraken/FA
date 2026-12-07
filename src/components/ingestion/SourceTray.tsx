"use client";

import { inputBase } from "@/components/ui/buttons";
import type { Exam } from "@/lib/types";

export interface SourceSnippet {
  id: string;
  kind: string;
  label: string;
  text: string;
}

export const SOURCE_KINDS: Record<Exam, string[]> = {
  step1: ["First Aid", "Pathoma", "Sketchy", "Boards & Beyond", "UWorld notes / incorrects", "My notes", "Other"],
  step2ck: [
    "Inner Circle",
    "White Coat Companion",
    "AMBOSS algorithm / flowchart",
    "UWorld table / incorrects",
    "Mehlman PDF",
    "Divine Intervention transcript",
    "Guideline (USPSTF / ACOG / AHA…)",
    "My notes",
    "Other",
  ],
  msra_cps: [
    "NICE CKS / NICE Guideline",
    "BNF / MHRA",
    "FSRH UKMEC",
    "Passmedicine / Quesmed notes",
    "Oxford Handbook of Clinical Medicine",
    "My notes",
    "Other",
  ],
};

export function newSnippet(exam: Exam): SourceSnippet {
  return { id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, kind: SOURCE_KINDS[exam][0], label: "", text: "" };
}

/** Text from all snippets, each labelled with where it came from, for the extractor. */
export function combineSnippets(snippets: SourceSnippet[]): string {
  return snippets
    .filter((s) => s.text.trim())
    .map((s) => `[Source: ${s.kind}${s.label.trim() ? ` — ${s.label.trim()}` : ""}]\n${s.text.trim()}`)
    .join("\n\n");
}

/** Multi-source synthesis tray: several pasted notes from different resources in one workspace. */
export function SourceTray({ exam, snippets, onChange }: { exam: Exam; snippets: SourceSnippet[]; onChange: (s: SourceSnippet[]) => void }) {
  const patch = (id: string, p: Partial<SourceSnippet>) => onChange(snippets.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const kinds = SOURCE_KINDS[exam];
  return (
    <div className="space-y-3">
      {snippets.map((s, i) => (
        <div key={s.id} className="rounded-lg border border-app-border">
          <div className="flex flex-wrap items-center gap-2 border-b border-app-border bg-app-bg/60 px-3 py-2">
            <span className="text-xs font-semibold text-app-muted">Source {i + 1}</span>
            <select className={`${inputBase} w-auto py-1 text-xs`} value={kinds.includes(s.kind) ? s.kind : "Other"} onChange={(e) => patch(s.id, { kind: e.target.value })} aria-label="Source type">
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <input
              className={`${inputBase} min-w-40 flex-1 py-1 text-xs`}
              placeholder={exam === "step2ck" ? "Label, e.g. 'GI bleed' or 'Surgery shelf incorrects'" : "Label, e.g. 'Renal physiology p. 590–596'"}
              value={s.label}
              onChange={(e) => patch(s.id, { label: e.target.value })}
            />
            {s.text.trim() && <span className="text-xs text-app-muted">{s.text.trim().split(/\s+/).length.toLocaleString()} words</span>}
            {snippets.length > 1 && (
              <button className="text-xs text-app-muted hover:text-app-bad" onClick={() => onChange(snippets.filter((x) => x.id !== s.id))}>
                Remove
              </button>
            )}
          </div>
          <textarea
            className="min-h-40 w-full resize-y rounded-b-lg bg-app-surface px-3 py-2 font-mono text-[13px] leading-relaxed text-app-text focus:outline-none"
            placeholder={
              exam === "step2ck"
                ? "Paste notes in any format — an Inner Circle table, Mehlman bullets, an AMBOSS algorithm written out, your UWorld incorrects…"
                : "Paste First Aid sections, bullet lists or your weak-area notes…"
            }
            value={s.text}
            onChange={(e) => patch(s.id, { text: e.target.value })}
          />
        </div>
      ))}
      <button className="text-sm font-medium text-app-accent hover:underline" onClick={() => onChange([...snippets, newSnippet(exam)])}>
        + Add another source
      </button>
    </div>
  );
}
