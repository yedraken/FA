"use client";

import { useState } from "react";
import { btn, input } from "@/components/ui/buttons";
import { ORGAN_SYSTEMS, YIELD_TAGS, type ExtractedFact, type FactKind, type OrganSystem, type YieldTag } from "@/lib/types";
import { uid } from "@/lib/util/id";

const GROUPS: { kind: FactKind; title: string; hint: string; chip: string; chipOff: string; dot: string }[] = [
  {
    kind: "big_concept",
    title: "Big Concepts",
    hint: "Mechanisms tested through perturbations, compensation and arrow tables",
    chip: "border-app-accent/40 bg-app-accent-soft text-app-accent",
    chipOff: "border-app-border bg-app-surface text-app-muted line-through decoration-1",
    dot: "bg-app-accent",
  },
  {
    kind: "niche_pearl",
    title: "Niche Step 1 Pearls",
    hint: "Small First Aid details wrapped in a vignette; the lead-in zooms in on them",
    chip: "border-app-amber/40 bg-app-amber-soft text-app-amber",
    chipOff: "border-app-border bg-app-surface text-app-muted line-through decoration-1",
    dot: "bg-app-amber",
  },
];

export function FactSelector({ facts, onChange }: { facts: ExtractedFact[]; onChange: (f: ExtractedFact[]) => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<{ kind: FactKind; title: string; fact: string; yieldTag: YieldTag; system: OrganSystem }>({
    kind: "niche_pearl",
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
      {GROUPS.map((g) => {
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
            <span className="rounded bg-app-surface px-1.5 py-0.5 text-xs text-app-muted">{open.yieldTag}</span>
            <span className="rounded bg-app-surface px-1.5 py-0.5 text-xs text-app-muted">{open.system}</span>
            <button className={`${btn.ghost} ml-auto`} onClick={() => patch(open.id, { kind: open.kind === "big_concept" ? "niche_pearl" : "big_concept" })}>
              Move to {open.kind === "big_concept" ? "Niche Pearls" : "Big Concepts"}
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
              <option value="niche_pearl">Niche pearl</option>
              <option value="big_concept">Big concept</option>
            </select>
            <select className={input} value={draft.yieldTag} onChange={(e) => setDraft({ ...draft, yieldTag: e.target.value as YieldTag })}>
              {YIELD_TAGS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select className={input} value={draft.system} onChange={(e) => setDraft({ ...draft, system: e.target.value as OrganSystem })}>
              {ORGAN_SYSTEMS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <input className={input} placeholder="Short title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </div>
          <textarea
            className={`${input} min-h-16`}
            placeholder="The fact or weak point to test, e.g. 'Voriconazole: visual disturbances, hepatotoxicity, QT prolongation'"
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
    </div>
  );
}
