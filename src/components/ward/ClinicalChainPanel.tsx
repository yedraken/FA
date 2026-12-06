"use client";
// 🔗 Clinical links & DDx for any topic: mechanistic dominoes (what it causes / what sets it off on the wards),
// where it sits on your DDx lists, ward pearls, and one-click domino flashcards or a ward simulation.

import { useEffect, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { hasKey } from "@/lib/ai/client";
import { addFlashcards, createNote } from "@/lib/notes";
import { FLASHCARD_DECKS, type Exam, type FlashcardDeck, type OrganSystem } from "@/lib/types";
import { curatedLinksFor, slug, type DdxMatch } from "@/lib/ward/ddxCatalog";
import { getBridge } from "@/lib/ward/store";
import { wardHref } from "@/lib/ward/links";
import { buildTopicClinicalBridge, ddxMatchesFor } from "@/lib/ward/service";
import type { CausalLink, TopicClinicalBridge } from "@/lib/ward/types";
import { CausalChainCard } from "./CausalChainCard";
import { DdxSchemaView } from "./DdxSchemaView";
import { wardTheme, type WardTheme } from "./theme";

export function ClinicalChainPanel({
  topic,
  context,
  system,
  exam,
  questionId,
  theme = "app",
}: {
  topic: string;
  context?: string;
  system: OrganSystem;
  exam: Exam;
  questionId?: string;
  theme?: WardTheme;
}) {
  const T = wardTheme(theme);
  const [matches, setMatches] = useState<DdxMatch[] | null>(null);
  const [bridge, setBridge] = useState<TopicClinicalBridge | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [deck, setDeck] = useState<FlashcardDeck>("ward_dominoes");
  const [toast, setToast] = useState<string | null>(null);
  const curated = curatedLinksFor(topic);

  const load = async (refresh = false) => {
    setErr(null);
    if (!hasKey()) {
      setMatches(await ddxMatchesFor(topic, context));
      return;
    }
    setBusy(true);
    try {
      const r = await buildTopicClinicalBridge({ topic, context, exam, system, refresh });
      setMatches(r.matches);
      setBridge(r.bridge);
    } catch (e) {
      setErr((e as Error).message);
      setMatches((m) => m ?? []);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    setBridge(null);
    setMatches(null);
    setOpen(null);
    setErr(null);
    void ddxMatchesFor(topic, context)
      .then((m) => {
        if (alive) setMatches(m);
      })
      .catch((e: Error) => {
        if (alive) {
          setMatches([]);
          setErr(`Couldn't load DDx atlas: ${e.message}`);
        }
      });
    // cached bridges show instantly; new ones are only built when asked (they cost an AI call)
    void getBridge(`chain_${slug(topic)}`)
      .then((b) => {
        if (alive && b) setBridge(b);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [topic, context]);

  const chains: CausalLink[] = bridge ? bridge.downstreamChains : curated;
  const launch = (p: { linkId?: string; ddx?: string; mode?: "disclosure" | "trajectory_48h" }) => {
    window.location.href = wardHref({ topic, q: questionId, ddx: p.ddx, link: p.linkId, chain: bridge?.id, mode: p.mode ?? "disclosure", modifier: p.linkId ? "causal_domino" : "realistic" });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  };

  const makeCards = async () => {
    const links = [...(bridge?.downstreamChains ?? curated), ...(bridge?.upstreamTriggers ?? [])];
    if (!links.length) return;
    const made = await addFlashcards(
      links.map((l) => ({
        tier: "causal_chain" as const,
        deck,
        front: `Why can ${l.fromTopic} lead to ${l.toCondition}, and when do you suspect it at the bedside?`,
        back: `${l.mechanismHop}.${l.labOrExamTrap ? ` Trap: ${l.labOrExamTrap}` : ""} Trigger: ${l.wardActionTrigger}`,
        context: `Causal domino · ${topic}`,
      })),
      { topic, system, questionId, deck },
    );
    const deckMeta = FLASHCARD_DECKS.find((d) => d.id === deck);
    showToast(`Added ${made.length} domino card(s) to ${deckMeta?.label ?? "Review"}`);
  };

  const savePearlsToNotes = async () => {
    const lines = [
      ...chains.map((l) => `- **${l.fromTopic} → ${l.toCondition}:** ${l.mechanismHop}. *Trigger:* ${l.wardActionTrigger}`),
      ...(bridge?.wardPearls ?? []).map((p) => `- ${p}`),
    ];
    if (!lines.length) return;
    await createNote({
      title: `Ward dominoes: ${topic}`,
      text: lines.join("\n"),
      source: "ward",
      system,
      topic,
      questionId,
      starred: true,
    });
    showToast("Saved clinical dominoes & pearls to Notes");
  };

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">🔗 Clinical links &amp; DDx</span>
        <span className={`${T.chip} max-w-[260px] truncate`} title={topic}>
          {topic}
        </span>
        <span className="flex-1" />
        {!bridge && (
          <button type="button" className={T.accentBtn} disabled={busy} onClick={() => (hasKey() ? void load() : openSettings())}>
            {busy ? "Mapping the dominoes…" : "Map causal dominoes (AI)"}
          </button>
        )}
        {bridge && (
          <button type="button" className={T.btn} disabled={busy} onClick={() => void load(true)} title="Ask the AI again">
            {busy ? "Refreshing…" : "↻ Refresh"}
          </button>
        )}
      </div>
      {err && <p className="text-xs text-red-600">{err}</p>}

      {chains.length > 0 && (
        <section className="space-y-1.5">
          <div className={`text-[11px] font-bold uppercase tracking-wide ${T.muted}`}>What it causes on the wards (dominoes)</div>
          {chains.map((l) => (
            <CausalChainCard key={l.id} link={l} theme={theme} onSimulate={() => launch({ linkId: l.id })} />
          ))}
        </section>
      )}
      {bridge && bridge.upstreamTriggers.length > 0 && (
        <section className="space-y-1.5">
          <div className={`text-[11px] font-bold uppercase tracking-wide ${T.muted}`}>What sets it off or hides it</div>
          {bridge.upstreamTriggers.map((l) => (
            <CausalChainCard key={l.id} link={l} theme={theme} />
          ))}
        </section>
      )}
      {bridge && bridge.wardPearls.length > 0 && (
        <ul className={`list-disc space-y-0.5 rounded-md border ${T.border} ${T.panel} py-2 pl-7 pr-3`}>
          {bridge.wardPearls.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <section className="space-y-1.5">
        <div className={`text-[11px] font-bold uppercase tracking-wide ${T.muted}`}>
          Appears on these DDx lists {matches ? `(${matches.length})` : ""}
        </div>
        {matches === null ? (
          <p className={T.muted}>Looking through your DDx atlas…</p>
        ) : matches.length === 0 ? (
          <p className={T.muted}>Not on any of your DDx lists yet — add it on the Ward page (DDx explorer).</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {matches.map((m) => (
              <button
                key={m.schema.id}
                type="button"
                onClick={() => setOpen(open === m.schema.id ? null : m.schema.id)}
                className={`rounded-md border px-2 py-1 text-left text-xs ${open === m.schema.id ? "border-sky-500 bg-sky-500/10" : T.border}`}
              >
                <span className="font-semibold">{m.schema.presentingProblem}</span>
                {m.entry && (
                  <span className={T.muted}>
                    {" "}
                    · {m.entry.mustNotMiss && <span className="text-red-600">⚑ </span>}
                    {m.entry.diagnosis}
                  </span>
                )}
                {m.kind === "complaint" && <span className={T.muted}> · presenting problem</span>}
              </button>
            ))}
          </div>
        )}
        {open && matches?.find((m) => m.schema.id === open) && (
          <div className={`rounded-md border ${T.border} p-2.5`}>
            <DdxSchemaView
              schema={matches.find((m) => m.schema.id === open)!.schema}
              highlight={matches.find((m) => m.schema.id === open)!.entry?.diagnosis ?? topic}
              theme={theme}
              onLaunch={({ schema, linkId }) => launch({ ddx: schema.id, linkId })}
            />
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Flashcard deck"
          value={deck}
          onChange={(e) => setDeck(e.target.value as FlashcardDeck)}
          className={`rounded border ${T.border} bg-transparent px-2 py-1 text-xs font-medium`}
        >
          {FLASHCARD_DECKS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.icon} {d.label}
            </option>
          ))}
        </select>
        <button type="button" className={T.btn} disabled={!chains.length} onClick={() => void makeCards()}>
          Make domino flashcards
        </button>
        {(chains.length > 0 || (bridge?.wardPearls.length ?? 0) > 0) && (
          <button type="button" className={T.btn} onClick={() => void savePearlsToNotes()}>
            ☆ Save to Notes
          </button>
        )}
        <button type="button" className={T.btn} onClick={() => launch({})}>
          🏥 Simulate on the ward
        </button>
        <button type="button" className={T.btn} onClick={() => launch({ mode: "trajectory_48h" })}>
          ⏱ 48h call shift
        </button>
        {toast && <span className="text-xs font-medium text-emerald-600">✓ {toast}</span>}
      </div>
    </div>
  );
}
