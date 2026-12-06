"use client";

import { useState } from "react";
import { btn, input } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { ClinicalChainPanel } from "@/components/ward/ClinicalChainPanel";
import {
  DISCIPLINES,
  FACT_KIND_META,
  ORGAN_SYSTEMS,
  STEP1_KINDS,
  STEP2_KINDS,
  STEP2_SYSTEMS,
  YIELD_TAGS,
  type Discipline,
  type Exam,
  type ExtractedFact,
  type FactKind,
  type OrganSystem,
  type YieldTag,
} from "@/lib/types";
import { uid } from "@/lib/util/id";

const TONES = {
  blue: { chip: "border-app-accent/40 bg-app-accent-soft text-app-accent", dot: "bg-app-accent" },
  amber: { chip: "border-app-amber/40 bg-app-amber-soft text-app-amber", dot: "bg-app-amber" },
  green: { chip: "border-app-good/40 bg-app-good-soft text-app-good", dot: "bg-app-good" },
  violet: { chip: "border-violet-400/50 bg-violet-50 text-violet-700", dot: "bg-violet-500" },
};
const CHIP_OFF = "border-app-border bg-app-surface text-app-muted line-through decoration-1";

export function FactSelector({ facts, onChange, exam = "step1" }: { facts: ExtractedFact[]; onChange: (f: ExtractedFact[]) => void; exam?: Exam }) {
  const kinds = exam === "step2ck" ? STEP2_KINDS : STEP1_KINDS;
  const systems: readonly OrganSystem[] = exam === "step2ck" ? STEP2_SYSTEMS : ORGAN_SYSTEMS;
  const [openId, setOpenId] = useState<string | null>(null);
  const [linksFor, setLinksFor] = useState<ExtractedFact | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<{ kind: FactKind; title: string; fact: string; yieldTag: YieldTag; system: OrganSystem; discipline?: Discipline }>({
    kind: exam === "step2ck" ? "management" : "niche_pearl",
    title: "",
    fact: "",
    yieldTag: "Pathophys",
    system: "Multisystem",
  });

  const patch = (id: string, p: Partial<ExtractedFact>) => onChange(facts.map((f) => (f.id === id ? { ...f, ...p } : f)));
  const setAll = (kind: FactKind, selected: boolean) => onChange(facts.map((f) => (f.kind === kind ? { ...f, selected } : f)));
  const open = facts.find((f) => f.id === openId);

  return (
    <div className="space-y-5">
      {kinds.map((kind) => {
        const meta = FACT_KIND_META[kind];
        const tone = TONES[meta.tone];
        const g = { kind, title: meta.label, hint: meta.hint, chip: tone.chip, chipOff: CHIP_OFF, dot: tone.dot };
        const list = facts.filter((f) => f.kind === g.kind);
        const sel = list.filter((f) => f.selected).length;
        return (
          <section key={g.kind}>
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <span className={`h-2.5 w-2.5 rounded-full ${g.dot}`} />
                {g.title}
                <span className="font-normal text-app-muted">
                  {sel}/{list.length} selected
                </span>
              </h3>
              <span className="text-xs text-app-muted">{g.hint}</span>
              <span className="ml-auto flex gap-1">
                <button className={btn.ghost} onClick={() => setAll(g.kind, true)}>
                  All
                </button>
                <button className={btn.ghost} onClick={() => setAll(g.kind, false)}>
                  None
                </button>
              </span>
            </div>
            {list.length === 0 ? (
              <p className="text-sm text-app-muted">None extracted.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {list.map((f) => (
                  <span
                    key={f.id}
                    className={`group inline-flex max-w-full items-center gap-1 rounded-full border py-1 pl-1.5 pr-3 text-sm ${f.selected ? g.chip : g.chipOff}`}
                  >
                    <button
                      onClick={() => patch(f.id, { starred: !f.starred, selected: f.starred ? f.selected : true })}
                      className={`rounded-full px-1 text-base leading-none ${f.starred ? "text-amber-500" : "text-current opacity-40 hover:opacity-90"}`}
                      title={f.starred ? "Must-test (starred)" : "Star as must-test"}
                      aria-label="Star"
                    >
                      ★
                    </button>
                    <button onClick={() => patch(f.id, { selected: !f.selected })} className="truncate text-left" title={f.fact}>
                      {f.title}
                    </button>
                    <button onClick={() => setOpenId(openId === f.id ? null : f.id)} className="ml-0.5 text-xs opacity-50 hover:opacity-100" aria-label="Details">
                      ⓘ
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>
        );
      })}

      {open && (
        <div className="rounded-lg border border-app-border bg-app-bg/60 p-3 text-sm">
          <div className="mb-1 flex items-center gap-2">
            <strong>{open.title}</strong>
            <span className="rounded bg-app-surface px-1.5 py-0.5 text-xs text-app-muted">{exam === "step2ck" ? open.discipline ?? "Any discipline" : open.yieldTag}</span>
            {open.sourceLabel && <span className="rounded bg-app-surface px-1.5 py-0.5 text-xs text-app-muted">{open.sourceLabel}</span>}
            <span className="rounded bg-app-surface px-1.5 py-0.5 text-xs text-app-muted">{open.system}</span>
            <select
              className="ml-auto rounded border border-app-border bg-app-surface px-1.5 py-1 text-xs"
              value={open.kind}
              onChange={(e) => patch(open.id, { kind: e.target.value as FactKind })}
              aria-label="Category"
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {FACT_KIND_META[k].label}
                </option>
              ))}
            </select>
            <button className={btn.ghost} onClick={() => setLinksFor(open)} title="What this causes on the wards, and which presenting complaints it sits on">
              🔗 Clinical links &amp; DDx
            </button>
            <button className={btn.ghost} onClick={() => { onChange(facts.filter((f) => f.id !== open.id)); setOpenId(null); }}>
              Delete
            </button>
          </div>
          <textarea className={`${input} min-h-20`} value={open.fact} onChange={(e) => patch(open.id, { fact: e.target.value })} />
        </div>
      )}

      {adding ? (
        <div className="space-y-2 rounded-lg border border-app-border p-3">
          <div className="grid gap-2 sm:grid-cols-4">
            <select className={input} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as FactKind })}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {FACT_KIND_META[k].label}
                </option>
              ))}
            </select>
            {exam === "step2ck" ? (
              <select className={input} value={draft.discipline ?? ""} onChange={(e) => setDraft({ ...draft, discipline: (e.target.value || undefined) as Discipline | undefined })}>
                <option value="">Any discipline</option>
                {DISCIPLINES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            ) : (
              <select className={input} value={draft.yieldTag} onChange={(e) => setDraft({ ...draft, yieldTag: e.target.value as YieldTag })}>
                {YIELD_TAGS.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            )}
            <select className={input} value={draft.system} onChange={(e) => setDraft({ ...draft, system: e.target.value as OrganSystem })}>
              {systems.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <input className={input} placeholder="Short title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </div>
          <textarea
            className={`${input} min-h-16`}
            placeholder={exam === "step2ck" ? "The decision rule or weak point, e.g. 'Stable PE + pregnancy → LMWH, not DOAC or warfarin'" : "The fact or weak point to test, e.g. 'Voriconazole: visual disturbances, hepatotoxicity, QT prolongation'"}
            value={draft.fact}
            onChange={(e) => setDraft({ ...draft, fact: e.target.value })}
          />
          <div className="flex gap-2">
            <button
              className={btn.primary}
              disabled={!draft.title.trim() || !draft.fact.trim()}
              onClick={() => {
                onChange([...facts, { ...draft, id: uid("fact"), title: draft.title.trim(), fact: draft.fact.trim(), selected: true, starred: true, custom: true }]);
                setDraft({ ...draft, title: "", fact: "" });
                setAdding(false);
              }}
            >
              Add & star
            </button>
            <button className={btn.secondary} onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button className={btn.secondary} onClick={() => setAdding(true)}>
          + Add a custom weak point
        </button>
      )}
      <Modal open={!!linksFor} onClose={() => setLinksFor(null)} title="Clinical links & DDx" width="max-w-3xl">
        {linksFor && <ClinicalChainPanel topic={linksFor.title} context={linksFor.fact} system={linksFor.system} exam={exam} />}
      </Modal>
    </div>
  );
}
