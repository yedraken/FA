"use client";
// /ward/ — encounters (start, resume, weakest-topic roulette), the DDx & causal explorer (browse, edit, import your
// DDx lists, launch cases from any complaint or causal link) and quick drills on any topic.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { openSettings } from "@/components/AppShell";
import { GuidelineStyleToggle } from "@/components/ui/GuidelineCheckBadge";
import { btn, card, input } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { hasKey } from "@/lib/ai/client";
import { getAll } from "@/lib/db/qbankDb";
import { useExam } from "@/lib/exam";
import { setLabUnits, useLabUnits } from "@/lib/units";
import { buildAttempts, summarize } from "@/lib/stats";
import { CURATED_LINKS, markdownToSchema, normTerm, parseCustomDdxList, schemaToMarkdown } from "@/lib/ward/ddxCatalog";
import { startEncounter, type StartOptions } from "@/lib/ward/engine";
import { summarizeWardStats } from "@/lib/ward/scoring";
import { structureDdxWithAi } from "@/lib/ward/service";
import { WARD_CHANGED_EVENT, allBridges, allEncounters, deleteEncounter, getEncounter, hideSchema, loadCatalog, loadSeedCatalog, resetSchema, saveSchema, saveSchemas } from "@/lib/ward/store";
import { MODIFIER_LABEL, type SyndromeDdxSchema, type TopicClinicalBridge, type WardEncounter, type WardModifier } from "@/lib/ward/types";
import { BlindSpotPanel } from "./BlindSpotPanel";
import { CausalChainCard } from "./CausalChainCard";
import { ClinicalChainPanel } from "./ClinicalChainPanel";
import { DdxSchemaView } from "./DdxSchemaView";
import { BayesDrill, SctDrill } from "./Drills";
import { EncounterWorkspace } from "./EncounterWorkspace";

type HubTab = "encounters" | "explorer" | "drills";

export function WardHub() {
  const router = useRouter();
  const search = useSearchParams();
  const exam = useExam();
  const units = useLabUnits();
  const [tab, setTab] = useState<HubTab>("encounters");
  const [encs, setEncs] = useState<WardEncounter[]>([]);
  const [active, setActive] = useState<WardEncounter | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<SyndromeDdxSchema[]>([]);

  const reload = useCallback(async () => {
    setEncs(await allEncounters());
    setCatalog(await loadCatalog());
  }, []);
  useEffect(() => {
    void reload();
    window.addEventListener(WARD_CHANGED_EVENT, reload);
    return () => window.removeEventListener(WARD_CHANGED_EVENT, reload);
  }, [reload]);

  const begin = useCallback(
    async (o: StartOptions) => {
      if (!hasKey()) {
        openSettings();
        return;
      }
      setErr(null);
      setStarting(o.topic || "the case");
      try {
        const e = await startEncounter(o);
        setActive(e);
        router.replace(`/ward/?id=${encodeURIComponent(e.id)}`);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setStarting(null);
      }
    },
    [router],
  );

  // deep links: ?id=<encounter> or ?start=1&topic=…&q=…&ddx=…&link=…&chain=…&mode=…&modifier=…
  const id = search.get("id");
  const start = search.get("start");
  const startKey = start ? search.toString() : null;
  const startedRef = useRef<string | null>(null);
  useEffect(() => {
    if (id) void getEncounter(id).then((e) => setActive(e ?? null));
    else setActive(null);
  }, [id]);
  useEffect(() => {
    if (!startKey || startedRef.current === startKey) return;
    startedRef.current = startKey;
    const mode = search.get("mode") === "trajectory_48h" ? "trajectory_48h" : "disclosure";
    void begin({
      topic: search.get("topic") ?? undefined,
      questionId: search.get("q") ?? undefined,
      ddxId: search.get("ddx") ?? undefined,
      linkId: search.get("link") ?? undefined,
      chainId: search.get("chain") ?? undefined,
      mode,
      modifier: (search.get("modifier") as WardModifier | "realistic" | null) ?? "realistic",
      blindSpotFocus: search.get("blindspot") ?? undefined,
      exam,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey]);

  const stats = useMemo(() => summarizeWardStats(encs), [encs]);

  if (starting)
    return (
      <div className={`${card} mx-auto max-w-xl p-8 text-center`} role="status">
        <div className="mb-2 text-3xl">🏥</div>
        <div className="font-semibold">Setting up the ward…</div>
        <p className="mt-1 text-sm text-app-muted">Compiling the patient, their notes, results and how the shift will unfold ({starting}). This takes a few seconds.</p>
      </div>
    );
  if (active?.truth)
    return (
      <EncounterWorkspace
        encounter={active}
        onChange={(e) => setActive(e)}
        onExit={() => {
          setActive(null);
          router.replace("/ward/");
        }}
      />
    );

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">Ward</h1>
          <p className="text-sm text-app-muted">
            Clinical reasoning beyond the five options: realistic encounters that unfold over the clock, causal “dominoes” from Step 1 mechanisms to ward complications, and
            your own DDx atlas ({catalog.length} presenting complaints) behind every case.
          </p>
        </div>
        <div className="flex flex-wrap shrink-0 items-center gap-2 text-xs">
          <GuidelineStyleToggle />
          <div className="flex items-center gap-1.5">
            <span className="text-app-muted">Lab units:</span>
            <div className="inline-flex overflow-hidden rounded border border-app-border" role="radiogroup" aria-label="Ward lab unit system">
              {(["us", "uk"] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  role="radio"
                  aria-checked={units === u}
                  onClick={() => setLabUnits(u)}
                  className={`px-2.5 py-1 font-medium ${units === u ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
                  title={u === "uk" ? "UK / SI reference ranges (mmol/L, g/L, µmol/L, kPa)" : "US / Conventional reference ranges (mg/dL, g/dL, mmHg)"}
                >
                  {u === "uk" ? "UK (SI)" : "US"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>
      {err && <p className="rounded-lg bg-app-bad-soft px-3 py-2 text-sm text-app-bad">{err}</p>}

      <div className="grid gap-2 sm:grid-cols-5">
        {(
          [
            ["Encounters", stats.encounters, ""],
            ["Average score", stats.avgScore ?? "—", stats.avgScore != null ? "/100" : ""],
            ["⚑ Must-not-miss caught", stats.mustNotMissCatch ?? "—", stats.mustNotMissCatch != null ? "%" : ""],
            ["SCT concordance", stats.sctAvg ?? "—", stats.sctAvg != null ? "%" : ""],
            ["Bayes Brier", stats.bayesBrier ?? "—", ""],
          ] as [string, number | string, string][]
        ).map(([l, v, u]) => (
          <div key={l} className={`${card} px-3 py-2`}>
            <div className="text-[11px] text-app-muted">{l}</div>
            <div className="text-lg font-bold tabular-nums">
              {v}
              <span className="text-xs font-normal text-app-muted">{u}</span>
            </div>
          </div>
        ))}
      </div>

      <BlindSpotPanel
        encounters={encs}
        onDrill={({ topic, modifier, blindSpotFocus }) =>
          void begin({ topic, modifier, mode: "disclosure", blindSpotFocus, exam })
        }
      />

      <div className="flex gap-1" role="tablist">
        {(
          [
            ["encounters", "🏥 Encounters"],
            ["explorer", "📚 DDx & causal explorer"],
            ["drills", "⚡ Quick drills"],
          ] as [HubTab, string][]
        ).map(([t, l]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-app-accent text-white" : "text-app-muted hover:bg-app-bg"}`}>
            {l}
          </button>
        ))}
      </div>

      {tab === "encounters" && <EncountersTab encs={encs} catalog={catalog} onStart={begin} onOpen={(e) => router.push(`/ward/?id=${encodeURIComponent(e.id)}`)} />}
      {tab === "explorer" && <ExplorerTab catalog={catalog} onStart={begin} />}
      {tab === "drills" && <DrillsTab />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function EncountersTab({ encs, catalog, onStart, onOpen }: { encs: WardEncounter[]; catalog: SyndromeDdxSchema[]; onStart: (o: StartOptions) => void; onOpen: (e: WardEncounter) => void }) {
  const exam = useExam();
  const [topic, setTopic] = useState("");
  const [ddx, setDdx] = useState("");
  const [mode, setMode] = useState<"disclosure" | "trajectory_48h">("disclosure");
  const [modifier, setModifier] = useState<WardModifier | "realistic">("realistic");
  const [roulette, setRoulette] = useState<string | null>(null);
  const cases = encs.filter((e) => e.mode === "disclosure" || e.mode === "trajectory_48h");

  const spin = async () => {
    const [sessions, questions] = await Promise.all([getAll("sessions"), getAll("questions")]);
    const qmap = new Map(questions.map((q) => [q.id, q]));
    const attempts = buildAttempts(sessions, qmap);
    const weak = summarize(attempts, sessions).weakestTopics.slice(0, 8);
    if (!weak.length) {
      setRoulette("Answer some questions first — the roulette picks from the topics you miss most.");
      return;
    }
    const pick = weak[Math.floor(Math.random() * weak.length)];
    const missed = attempts.filter((a) => a.q.sourceFact.title === pick.key && !a.correct).sort((a, b) => b.at - a.at)[0];
    setRoulette(`🎲 ${pick.key} (${pick.pct}% correct)`);
    onStart({ topic: pick.key, questionId: missed?.questionId, mode, modifier: "realistic", exam });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
      <section className={`${card} space-y-3 p-4`}>
        <h2 className="font-semibold">Start a case</h2>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Topic or diagnosis (optional)</span>
          <input className={input} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. DKA, sickle cell crisis, post-op fever" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">…or a presenting complaint from your DDx atlas</span>
          <select className={input} value={ddx} onChange={(e) => setDdx(e.target.value)}>
            <option value="">— any —</option>
            {catalog.map((s) => (
              <option key={s.id} value={s.id}>
                {s.section ? `${s.section} · ` : ""}
                {s.presentingProblem}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Format</span>
            <select className={input} value={mode} onChange={(e) => setMode(e.target.value as "disclosure" | "trajectory_48h")}>
              <option value="disclosure">🏥 Single encounter (progressive disclosure)</option>
              <option value="trajectory_48h">⏱ 48-hour call shift</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Twist</span>
            <select className={input} value={modifier} onChange={(e) => setModifier(e.target.value as WardModifier | "realistic")}>
              <option value="realistic">🎲 Realistic (random, revealed at debrief)</option>
              {(Object.keys(MODIFIER_LABEL) as WardModifier[]).map((m) => (
                <option key={m} value={m}>
                  {MODIFIER_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btn.primary} disabled={!topic.trim() && !ddx} onClick={() => onStart({ topic: topic.trim() || undefined, ddxId: ddx || undefined, mode, modifier, exam })}>
            Start case
          </button>
          <button className={btn.secondary} onClick={() => void spin()} title="Picks one of your weakest topics">
            🎲 Weakest-topic ward roulette
          </button>
        </div>
        {roulette && <p className="text-sm text-app-muted">{roulette}</p>}
        <p className="text-xs text-app-muted">
          Tip: after answering any question, use <strong>🏥 Take to the ward</strong> under the explanation to turn it into a case.
        </p>
      </section>

      <section className={`${card} p-4`}>
        <h2 className="mb-2 font-semibold">Your encounters ({cases.length})</h2>
        {cases.length === 0 ? (
          <p className="text-sm text-app-muted">No cases yet.</p>
        ) : (
          <ul className="divide-y divide-app-border text-sm">
            {cases.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 py-2">
                <button className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => onOpen(e)}>
                  {e.truth?.title || e.topic}
                </button>
                <span className="text-xs text-app-muted">{e.mode === "trajectory_48h" ? "48h" : "Encounter"}</span>
                {e.status === "done" ? (
                  <span className="rounded bg-app-bg px-2 py-0.5 text-xs font-semibold">{e.evaluation?.score ?? "—"}/100</span>
                ) : (
                  <span className="rounded bg-app-accent-soft px-2 py-0.5 text-xs font-semibold text-app-accent">In progress</span>
                )}
                <span className="text-xs text-app-muted">{e.status === "done" || !e.blindModifier ? MODIFIER_LABEL[e.modifier].split(" (")[0] : "🎲"}</span>
                <button className={btn.ghost} onClick={() => void deleteEncounter(e.id)} aria-label="Delete encounter">
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function ExplorerTab({ catalog, onStart }: { catalog: SyndromeDdxSchema[]; onStart: (o: StartOptions) => void }) {
  const exam = useExam();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<SyndromeDdxSchema | null>(null);
  const [editText, setEditText] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [bridges, setBridges] = useState<TopicClinicalBridge[]>([]);
  const [lookup, setLookup] = useState("");
  const [lookupTopic, setLookupTopic] = useState<string | null>(null);
  const [seedIds, setSeedIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    void allBridges().then(setBridges);
    void loadSeedCatalog().then((s) => setSeedIds(new Set(s.map((x) => x.id))));
  }, [catalog]);

  const nq = normTerm(q);
  const filtered = q.trim()
    ? catalog.filter((s) => normTerm(s.presentingProblem).includes(nq) || s.groups.some((g) => g.entries.some((e) => normTerm(e.diagnosis).includes(nq))))
    : catalog;
  const sections = [...new Set(filtered.map((s) => s.section ?? "Your lists"))];
  const selected = catalog.find((s) => s.id === sel) ?? null;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <section className={`${card} p-3`}>
          <input className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search complaints or diagnoses…" />
          <div className="mt-2 flex gap-2">
            <button className={btn.secondary} onClick={() => setImportOpen(true)}>
              Import DDx list
            </button>
            <button
              className={btn.ghost}
              onClick={() => {
                const blank: SyndromeDdxSchema = { id: `ddx_custom-${Date.now()}`, presentingProblem: "New complaint", aliases: [], system: "Multisystem", groups: [], buckets: { mustNotMiss: [], common: [], metabolicOrSystemicMimics: [] }, causalLinks: [], keyPivotQuestions: [], origin: "user", updatedAt: Date.now() };
                setEditing(blank);
                setEditText("### New complaint\n- **Causes:** ⚑ Dangerous cause · Common cause");
              }}
            >
              + New
            </button>
          </div>
          <div className="thin-scroll mt-2 max-h-[60vh] overflow-y-auto text-sm">
            {sections.map((sec) => (
              <div key={sec} className="mb-2">
                <div className="sticky top-0 bg-app-surface py-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">{sec}</div>
                {filtered
                  .filter((s) => (s.section ?? "Your lists") === sec)
                  .map((s) => (
                    <button key={s.id} onClick={() => setSel(s.id)} className={`block w-full truncate rounded px-2 py-1 text-left ${sel === s.id ? "bg-app-accent-soft font-semibold text-app-accent" : "hover:bg-app-bg"}`}>
                      {s.presentingProblem}
                      {s.origin === "user" && <span className="ml-1 text-[10px] text-violet-600">●</span>}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        </section>
        <section className={`${card} p-4`}>
          {selected ? (
            <>
              <div className="mb-2 flex flex-wrap justify-end gap-1">
                <button
                  className={btn.ghost}
                  onClick={() => {
                    setEditing(selected);
                    setEditText(schemaToMarkdown(selected));
                  }}
                >
                  Edit
                </button>
                {selected.origin === "user" && seedIds.has(selected.id) && (
                  <button className={btn.ghost} onClick={() => void resetSchema(selected.id)}>
                    Reset to built-in
                  </button>
                )}
                <button className={btn.ghost} onClick={() => void hideSchema(selected).then(() => setSel(null))}>
                  {seedIds.has(selected.id) ? "Hide" : "Delete"}
                </button>
              </div>
              <DdxSchemaView
                schema={selected}
                filter={q.trim() && !normTerm(selected.presentingProblem).includes(nq) ? q : undefined}
                onLaunch={({ schema, linkId }) => onStart({ ddxId: schema.id, linkId, mode: "disclosure", modifier: linkId ? "causal_domino" : "realistic", exam })}
              />
            </>
          ) : (
            <p className="text-sm text-app-muted">Pick a presenting complaint to see its differential, ⚑ must-not-miss causes and causal links — and launch a case from it.</p>
          )}
        </section>
      </div>

      <section className={`${card} space-y-3 p-4`}>
        <h2 className="font-semibold">Causal dominoes</h2>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (lookup.trim()) setLookupTopic(lookup.trim());
          }}
        >
          <input className={input} value={lookup} onChange={(e) => setLookup(e.target.value)} placeholder="Look up any topic, e.g. nephrotic syndrome, lead poisoning, SIADH" />
          <button className={btn.primary} disabled={!lookup.trim()}>
            Explore
          </button>
        </form>
        {lookupTopic && (
          <div className="rounded-lg border border-app-border p-3">
            <ClinicalChainPanel key={lookupTopic} topic={lookupTopic} system="Multisystem" exam={exam} />
          </div>
        )}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Curated</div>
          {CURATED_LINKS.map(({ schemaIds: _s, ...l }) => (
            <CausalChainCard key={l.id} link={l} onSimulate={() => onStart({ topic: l.fromTopic, linkId: l.id, mode: "disclosure", modifier: "causal_domino", exam })} />
          ))}
        </div>
        {bridges.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold">Your mapped topics ({bridges.length})</summary>
            <div className="mt-2 space-y-1.5">
              {bridges.flatMap((b) =>
                b.downstreamChains.map((l) => (
                  <CausalChainCard key={`${b.id}-${l.id}`} link={l} onSimulate={() => onStart({ topic: b.topicTitle, linkId: l.id, chainId: b.id, mode: "disclosure", modifier: "causal_domino", exam })} />
                )),
              )}
            </div>
          </details>
        )}
      </section>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit — ${editing?.presentingProblem ?? ""}`} width="max-w-3xl">
        {editing && (
          <div className="space-y-2 text-sm">
            <p className="text-app-muted">
              One group per line: <code>- **Group:** item · ⚑ must-not-miss item · item</code>. Add bedside pivot questions as lines starting with <code>? </code>.
            </p>
            <textarea className={`${input} min-h-[50vh] font-mono text-xs`} value={editText} onChange={(e) => setEditText(e.target.value)} />
            <div className="flex gap-2">
              <button
                className={btn.primary}
                onClick={async () => {
                  const next = markdownToSchema(editText, editing);
                  if (!next) return;
                  await saveSchema(next);
                  setSel(next.id);
                  setEditing(null);
                }}
              >
                Save
              </button>
              <button className={btn.secondary} onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </Modal>
      <DdxImportModal open={importOpen} onClose={() => setImportOpen(false)} existing={catalog} />
    </div>
  );
}

function DdxImportModal({ open, onClose, existing }: { open: boolean; onClose: () => void; existing: SyndromeDdxSchema[] }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<SyndromeDdxSchema[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const parse = (t: string) => {
    setErr(null);
    try {
      const p = parseCustomDdxList(t);
      setPreview(p);
      if (!p.length) setErr("Couldn't find any complaints — use headings or 'Complaint:' lines with bullet causes, CSV (complaint,diagnosis,must_not_miss) or JSON. Or let the AI structure it.");
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const ai = async () => {
    if (!hasKey()) return openSettings();
    setBusy(true);
    setErr(null);
    try {
      setPreview(await structureDdxWithAi(text));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ids = new Set(existing.map((s) => s.id));
  return (
    <Modal open={open} onClose={onClose} title="Import a DDx list" width="max-w-3xl">
      <div className="space-y-2 text-sm">
        <p className="text-app-muted">Paste or upload your differentials: Markdown (headings + bullet causes, ⚑ or ! for must-not-miss), plain “Complaint:” lists, CSV or JSON. Messy notes? Let the AI structure them.</p>
        <input
          type="file"
          accept=".md,.txt,.csv,.json,text/*,application/json"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const t = await f.text();
            setText(t);
            parse(t);
          }}
        />
        <textarea className={`${input} min-h-48 font-mono text-xs`} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Chest pain:\n- ⚑ Aortic dissection\n- ⚑ PE\n- Costochondritis"} />
        <div className="flex flex-wrap gap-2">
          <button className={btn.secondary} disabled={!text.trim()} onClick={() => parse(text)}>
            Read it
          </button>
          <button className={btn.secondary} disabled={!text.trim() || busy} onClick={() => void ai()}>
            {busy ? "Structuring…" : "Structure with AI"}
          </button>
        </div>
        {err && <p className="text-app-bad">{err}</p>}
        {preview && preview.length > 0 && (
          <div className="rounded-lg border border-app-border p-2">
            <p className="mb-1">
              {preview.length} complaint(s), {preview.reduce((n, s) => n + s.groups.reduce((m, g) => m + g.entries.length, 0), 0)} causes, {preview.reduce((n, s) => n + s.buckets.mustNotMiss.length, 0)} ⚑ —{" "}
              {preview.filter((s) => ids.has(s.id)).length} replace existing complaints with the same name.
            </p>
            <ul className="max-h-40 overflow-y-auto text-xs text-app-muted">
              {preview.map((s) => (
                <li key={s.id}>
                  {ids.has(s.id) ? "↺ " : "+ "}
                  {s.presentingProblem} ({s.groups.reduce((m, g) => m + g.entries.length, 0)})
                </li>
              ))}
            </ul>
            <button
              className={`${btn.primary} mt-2`}
              onClick={async () => {
                await saveSchemas(preview);
                setDone(`Saved ${preview.length} complaint(s).`);
                setPreview(null);
                setText("");
              }}
            >
              Save to my DDx atlas
            </button>
          </div>
        )}
        {done && <p className="text-app-good">✓ {done}</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------

function DrillsTab() {
  const exam = useExam();
  const [topic, setTopic] = useState("");
  const [go, setGo] = useState<string | null>(null);
  const subject = useMemo(() => (go ? { topic: go, system: "Multisystem" as const, exam } : null), [go, exam]);
  return (
    <div className="space-y-3">
      <form
        className={`${card} flex gap-2 p-3`}
        onSubmit={(e) => {
          e.preventDefault();
          if (topic.trim()) setGo(topic.trim());
        }}
      >
        <input className={input} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic for the drills, e.g. pulmonary embolism, appendicitis, temporal arteritis" />
        <button className={`${btn.primary} shrink-0 whitespace-nowrap`} disabled={!topic.trim()}>
          Set topic
        </button>
      </form>
      {subject ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className={`${card} p-4`}>
            <h2 className="mb-2 font-semibold">⚖️ Script concordance</h2>
            <SctDrill key={`sct-${go}`} subject={subject} />
          </section>
          <section className={`${card} p-4`}>
            <h2 className="mb-2 font-semibold">📊 Pre/post-test odds</h2>
            <BayesDrill key={`bayes-${go}`} subject={subject} />
          </section>
        </div>
      ) : (
        <p className="text-sm text-app-muted">Blank-page A&amp;P drills run on real vignettes — open them from any answered question (🏥 Ward in the exam top bar, or the pills under the explanation).</p>
      )}
    </div>
  );
}
