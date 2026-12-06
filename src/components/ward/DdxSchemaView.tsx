"use client";
// One presenting complaint's differential: groups, ⚑ must-not-miss, the matched item highlighted, and its dominoes.

import { normTerm } from "@/lib/ward/ddxCatalog";
import type { SyndromeDdxSchema } from "@/lib/ward/types";
import { CausalChainCard } from "./CausalChainCard";
import { wardTheme, type WardTheme } from "./theme";

export function DdxSchemaView({
  schema,
  highlight,
  theme = "app",
  onLaunch,
  filter,
}: {
  schema: SyndromeDdxSchema;
  /** diagnosis to highlight (the topic you came from) */
  highlight?: string;
  theme?: WardTheme;
  onLaunch?: (opts: { schema: SyndromeDdxSchema; linkId?: string }) => void;
  /** only show entries containing this text */
  filter?: string;
}) {
  const T = wardTheme(theme);
  const hl = highlight ? normTerm(highlight.replace(/\([^)]*\)/g, " ")) : "";
  const f = filter ? normTerm(filter) : "";
  const isHl = (d: string) => !!hl && (normTerm(d).includes(hl) || hl.includes(normTerm(d.replace(/\([^)]*\)/g, " "))));
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{schema.presentingProblem}</span>
        {schema.section && <span className={`${T.chip} ${T.muted}`}>{schema.section}</span>}
        <span className={`text-xs ${T.muted}`}>
          {schema.buckets.mustNotMiss.length} ⚑ must-not-miss · {schema.groups.reduce((n, g) => n + g.entries.length, 0)} causes
        </span>
        {schema.origin === "user" && <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[11px] text-violet-600">edited</span>}
        {onLaunch && (
          <button type="button" className={`ml-auto ${T.btn}`} onClick={() => onLaunch({ schema })}>
            🏥 Simulate a case
          </button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {schema.groups.map((g) => {
          const entries = f ? g.entries.filter((e) => normTerm(e.diagnosis).includes(f)) : g.entries;
          if (!entries.length) return null;
          return (
            <div key={g.label} className={`rounded-md border ${T.border} px-2.5 py-2`}>
              <div className={`mb-1 text-[11px] font-bold uppercase tracking-wide ${T.muted}`}>{g.label}</div>
              <ul className="space-y-0.5">
                {entries.map((e) => (
                  <li key={e.diagnosis} className={`leading-snug ${isHl(e.diagnosis) ? "rounded bg-amber-300/40 px-1 font-semibold" : ""}`}>
                    {e.mustNotMiss && (
                      <span className="mr-1 font-bold text-red-600" title="Must not miss">
                        ⚑
                      </span>
                    )}
                    {e.diagnosis}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {schema.causalLinks.length > 0 && (
        <div className="space-y-1.5">
          <div className={`text-[11px] font-bold uppercase tracking-wide ${T.muted}`}>Causal links on this list</div>
          {schema.causalLinks.map((l) => (
            <CausalChainCard key={l.id} link={l} theme={theme} onSimulate={onLaunch ? () => onLaunch({ schema, linkId: l.id }) : undefined} />
          ))}
        </div>
      )}
      {schema.keyPivotQuestions.length > 0 && (
        <ul className={`list-disc pl-5 text-xs ${T.muted}`}>
          {schema.keyPivotQuestions.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
