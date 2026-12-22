"use client";
import {Practice} from "./WardLearning"
import {levels,teaching,profile,checkpoint} from "@/lib/ward/continuity"
import {advanceClock} from "@/lib/ward/engine"
import {putEncounter} from "@/lib/ward/store"
import {uid} from "@/lib/util/id"
import {Suggestion} from "@/components/Plan";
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
import { updateWardSession, useWardSession } from "@/lib/jobs/jobStore";
import { setLabUnits, useLabUnits } from "@/lib/units";
import { buildAttempts, summarize } from "@/lib/stats";
import { abortWardStart, startEncounterInBackground, WARD_ENCOUNTER_UPDATED_EVENT } from "@/lib/ward/backgroundRunner";
import { CURATED_LINKS, markdownToSchema, normTerm, parseCustomDdxList, schemaToMarkdown } from "@/lib/ward/ddxCatalog";
import { computeComplaintMastery, resolveWardHubTarget, type StartOptions } from "@/lib/ward/engine";
import { summarizeWardStats } from "@/lib/ward/scoring";
import { structureDdxWithAi } from "@/lib/ward/service";
import { WARD_CHANGED_EVENT, allBridges, allEncounters, deleteEncounter, getEncounter, hideSchema, loadCatalog, loadSeedCatalog, resetSchema, saveSchema, saveSchemas } from "@/lib/ward/store";
import { MODIFIER_LABEL, type SyndromeDdxSchema, type TopicClinicalBridge, type WardEncounter, type WardHxStyle, type WardModifier } from "@/lib/ward/types";
import { BlindSpotPanel } from "./BlindSpotPanel";
import { CausalChainCard } from "./CausalChainCard";
import { ClinicalChainPanel } from "./ClinicalChainPanel";
import { DdxSchemaView } from "./DdxSchemaView";
import { BayesDrill, SctDrill } from "./Drills";
import { EcgPretendersDrill } from "./EcgPretendersDrill";
import { EncounterWorkspace } from "./EncounterWorkspace";
import { withoutKey } from "@/lib/util/withoutKey";

type HubTab = "encounters" | "mastery" | "explorer" | "drills";

const BLINDED_SHIFTS = [
  { label: "Acute Chest Pain", query: "chest pain" },
  { label: "Acute Dyspnoea", query: "dyspnoea" },
  { label: "Abdominal Pain", query: "abdominal pain" },
  { label: "Altered Mental Status", query: "confusion" },
  { label: "Headache", query: "headache" },
  { label: "Syncope", query: "syncope" },
  { label: "Fever & Rash", query: "fever" },
  { label: "GI Bleed", query: "gastrointestinal bleeding" },
];

export function WardHub() {
  const router = useRouter();
  const search = useSearchParams();
  const exam = useExam();
  const units = useLabUnits();
  const wardSession = useWardSession();
  const [level,L]=useState("FY1"),[style,S]=useState(teaching[0]),[moving,M]=useState(false),[problem,P]=useState("")
  const [tab, setTab] = useState<HubTab>("encounters");
  const [encs, setEncs] = useState<WardEncounter[]>([]);
  const [active, setActive] = useState<WardEncounter | null>(null);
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

  const exitingIdRef = useRef<string | null>(null);
  const prevUrlIdRef = useRef<string | null>(null);
  const hasMountedRef = useRef(false);

  const exitToHub = useCallback(() => {
    const curId = active?.id ?? search.get("id");
    exitingIdRef.current = curId;
    setActive(null);
    updateWardSession({ activeEncounterId: null });
    router.replace("/ward/");
  }, [active?.id, router, search]);

  const begin = useCallback(
    async (o: StartOptions & { displayLabel?: string }) => {
      if (!hasKey()) {
        openSettings();
        return;
      }
      exitingIdRef.current = null;
      const e = await startEncounterInBackground({level,style,...o});
      if (e) {
        setActive(e);
        router.replace(`/ward/?id=${encodeURIComponent(e.id)}`);
      }
    },
    [router,level,style],
  );

  // Deep links: ?id=<encounter>, ?start=1&topic=…, or ?topic=…&mode=speed_hx (from Notes / Recall / PDF drawer)
  // Uses resolveWardHubTarget so exiting ("← All encounters", sidebar "Ward", or Back) NEVER snaps back!
  const id = search.get("id");
  const start = search.get("start");
  const topicParam = search.get("topic");
  const modeParam = search.get("mode");
  const shouldAutoStart = !!start || (!!topicParam && !!modeParam);
  const startKey = shouldAutoStart ? search.toString() : null;
  const startedRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    const isInitialMount = !hasMountedRef.current;
    hasMountedRef.current = true;

    const decision = resolveWardHubTarget({
      urlId: id,
      prevUrlId: prevUrlIdRef.current,
      hasStartParam: shouldAutoStart,
      exitingId: exitingIdRef.current,
      persistedActiveId: wardSession.activeEncounterId,
      isInitialMount,
    });
    prevUrlIdRef.current = id;

    // Clear exiting guard once URL has actually dropped the exited id
    if (!id || id !== exitingIdRef.current) {
      exitingIdRef.current = null;
    }

    if (decision.action === "exit_to_hub") {
      setActive(null);
      if (wardSession.activeEncounterId !== null) updateWardSession({ activeEncounterId: null });
      return () => {
        alive = false;
      };
    }

    if (decision.action === "stay_hub") {
      setActive(null);
      return () => {
        alive = false;
      };
    }

    void getEncounter(decision.encounterId).then((e) => {
      if (!alive) return;
      if (e?.truth) {
        const isBusy = !!wardSession.busyByEncounter[e.id];
        // On auto-resume from another tab, only reopen active/in-flight encounters — never trap in a finished debrief!
        if (decision.action === "resume_if_active" && e.status === "done" && !isBusy) {
          setActive(null);
          updateWardSession({ activeEncounterId: null });
          return;
        }
        setActive(e);
        if (wardSession.activeEncounterId !== e.id) updateWardSession({ activeEncounterId: e.id });
        if (!id) router.replace(`/ward/?id=${encodeURIComponent(e.id)}`);
      } else {
        setActive(null);
        if (wardSession.activeEncounterId === decision.encounterId) updateWardSession({ activeEncounterId: null });
      }
    });

    return () => {
      alive = false;
    };
    // Intentionally keyed on URL params (`id`, `shouldAutoStart`) — NEVER on `wardSession.activeEncounterId` so exiting never re-triggers!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, shouldAutoStart, router]);

  // Reload active encounter live whenever a background turn, huddle, compile, or grade finishes
  useEffect(() => {
    const onUpdated = (ev: Event) => {
      const encId = (ev as CustomEvent<{ encounterId?: string }>).detail?.encounterId;
      void reload();
      if (!encId || exitingIdRef.current === encId) return;
      // Only auto-open if we are ALREADY viewing this encounter, OR a fresh compile just finished (wardSession.activeEncounterId === encId while on hub after compile)
      if (active?.id === encId || (!active && wardSession.activeEncounterId === encId && id === encId)) {
        void getEncounter(encId).then((fresh) => {
          if (fresh?.truth) setActive(fresh);
        });
      }
    };
    window.addEventListener(WARD_ENCOUNTER_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(WARD_ENCOUNTER_UPDATED_EVENT, onUpdated);
  }, [active, id, reload, wardSession.activeEncounterId]);

  useEffect(() => {
    if (!startKey || startedRef.current === startKey) return;
    startedRef.current = startKey;
    const rawMode = search.get("mode");
    const mode = rawMode === "trajectory_48h" ? "trajectory_48h" : rawMode === "speed_hx" ? "speed_hx" : "disclosure";
    void begin({
      topic: search.get("topic") ?? undefined,
      questionId: search.get("q") ?? undefined,
      ddxId: search.get("ddx") ?? undefined,
      linkId: search.get("link") ?? undefined,
      chainId: search.get("chain") ?? undefined,
      mode,
      modifier: (search.get("modifier") as WardModifier | "realistic" | null) ?? "realistic",
      blindSpotFocus: search.get("blindspot") ?? undefined,
      blindedTopic: search.get("blinded") === "1",
      exam,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey]);

  const stats = useMemo(() => summarizeWardStats(encs.filter(e=>!e.practice)), [encs]);
  const masteryRows = useMemo(() => computeComplaintMastery(encs, catalog), [encs, catalog]);

  const weak=profile(encs)[0]?.skill
  const shift=active?.shiftId||encs.find(e=>e.shiftId&&e.status==="active")?.shiftId
  const patients=shift?encs.filter(e=>e.shiftId===shift&&e.status==="active").sort((a,b)=>a.createdAt-b.createdAt):[]
  const previous=active?.previousId&&encs.find(e=>e.id===active.previousId)
  async function round(){
    M(true);P("")
    try{
      const fresh=await getEncounter(patients.find(e=>e.id===active?.id)?.id||patients[0].id)
      if(fresh?.status==="active"){
        const next=await putEncounter(checkpoint(fresh,advanceClock(fresh,5)))
        if(active?.id===next.id)setActive(next)
      }
    }catch{P("Could not advance this shift. Reopen the patient and retry.")}finally{M(false)}
  }
  const board=<fieldset disabled={moving||patients.some(e=>wardSession.busyByEncounter[e.id])} className={card+" flex flex-wrap items-center gap-2 p-3 text-sm [&_button]:min-h-11"}>
  <strong>On call</strong>
  {patients.length>0&&<small>Time spent with one patient advances every active bed.</small>}
  {patients.map((e,i)=><button className={active?.id===e.id?btn.primary:btn.ghost} key={e.id} onClick={()=>router.replace("/ward/?id="+e.id)}>Bed {i+1} · {e.truth?.chiefComplaint} · +{e.clockMin}m · NEWS2 {e.vitalsLog?.at(-1)?.news2} · {e.orders.filter(o=>o.readyAtMin>e.clockMin).length} pending {e.turns.at(-1)?.kind==="system"&&e.clockMin>0?" · Update":""}</button>)}
  {!!patients.length&&<button className={btn.ghost} onClick={()=>void round()}>Advance all +5 min</button>}
  <button className={btn.ghost} onClick={()=>void begin({shiftId:shift||uid("shift"),mode:"disclosure",modifier:"realistic",blindedTopic:true,topic:"Unselected acute admission"})}>{patients.length?"Admit another patient":"Start shift"}</button>
  {problem&&<p role="alert">{problem}</p>}</fieldset>
  if (wardSession.starting)
    return (
      <div className={`${card} mx-auto max-w-xl space-y-3 p-8 text-center`} role="status">
        <div className="font-semibold">
          {wardSession.starting.blinded ? "Setting up blinded ward admission…" : "Setting up the ward…"}
        </div>
        <p className="text-sm text-app-muted">
          {wardSession.starting.blinded
            ? `Compiling an undifferentiated patient (${wardSession.starting.label}) — diagnosis & twist stay hidden until debrief. You can switch tabs safely; this keeps running in the background.`
            : `Compiling the patient, their notes, results and how the shift will unfold (${wardSession.starting.label}). You can switch tabs safely; this keeps running in the background.`}
        </p>
        <div className="pt-1">
          <button type="button" className={btn.ghost} onClick={() => abortWardStart()}>
            Stop compiling
          </button>
        </div>
      </div>
    );
  if (active?.truth)
    return (
      <div className="min-w-0 space-y-2">{active.shiftId&&board}
      {previous&&<details className={card+" p-3"}><summary>Previous encounter · {previous.truth?.diagnosis}</summary>
      <p>{previous.truth?.handoff}</p>{previous.orders.map(o=><p key={o.id}>{o.label} · {o.result}</p>)}
      <p>{previous.commit?.plan}</p>{previous.turns.filter(t=>t.kind==="treat").map(t=><p key={t.id}>{t.input} · {t.reply}</p>)}</details>}
      <EncounterWorkspace key={active.id}
        encounter={active}
        onChange={(e) => setActive(e)}
        onExit={exitToHub}
      /></div>
    );

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">Ward</h1>
          <p className="hidden text-sm text-app-muted sm:block">
            Clinical reasoning beyond the five options: blinded chief-complaint admissions, Pre-Test DDx gating, 2-minute History-Only speed drills, and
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
      <Practice all={encs} reload={reload}/>
      <div className={card+" grid grid-cols-2 gap-2 p-3 text-sm [&_select]:min-h-11 sm:grid-cols-3"}>
      <label>Difficulty<select className={input} value={level} onChange={e=>L(e.target.value)}>{levels.map(x=><option key={x}>{x}</option>)}</select></label>
      <label>Teaching<select className={input} value={style} onChange={e=>S(e.target.value)}>{teaching.map(x=><option key={x}>{x}</option>)}</select></label>
      {weak&&<button className={btn.primary} onClick={()=>void begin({mode:"disclosure",modifier:"realistic",blindedTopic:true,blindSpotFocus:weak,topic:"Unfamiliar acute presentation"})}>Target weakest skill · {weak}</button>}</div>
      {board}
      <Suggestion place="ward"/>
      {wardSession.startError && <p className="rounded-lg bg-app-bad-soft px-3 py-2 text-sm text-app-bad">{wardSession.startError}</p>}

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
          void begin({ topic, modifier, mode: "disclosure", blindSpotFocus, blindedTopic: true, displayLabel: "Blind-spot drill", exam })
        }
      />

      <div className="flex flex-wrap gap-1" role="tablist">
        {(
          [
            ["encounters", "Encounters"],
            ["mastery", `Mastery tracker (${masteryRows.filter((r) => r.nailedCount > 0).length})`],
            ["explorer", "DDx & causal explorer"],
            ["drills", "Quick drills"],
          ] as [HubTab, string][]
        ).map(([t, l]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-app-accent text-white" : "text-app-muted hover:bg-app-bg"}`}>
            {l}
          </button>
        ))}
      </div>

      {tab === "encounters" && (
        <EncountersTab
          encs={encs}
          catalog={catalog}
          masteryRows={masteryRows}
          onStart={begin}
          onOpen={(e) => {
            updateWardSession({ activeEncounterId: e.id });
            router.push(`/ward/?id=${encodeURIComponent(e.id)}`);
          }}
        />
      )}
      {tab === "mastery" && <MasteryTab rows={masteryRows} onStart={begin} />}
      {tab === "explorer" && <ExplorerTab catalog={catalog} onStart={begin} />}
      {tab === "drills" && <DrillsTab />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function EncountersTab({
  encs,
  catalog,
  masteryRows,
  onStart,
  onOpen,
}: {
  encs: WardEncounter[];
  catalog: SyndromeDdxSchema[];
  masteryRows: ReturnType<typeof computeComplaintMastery>;
  onStart: (o: StartOptions & { displayLabel?: string }) => void;
  onOpen: (e: WardEncounter) => void;
}) {
  const exam = useExam();
  const [topic, setTopic] = useState("");
  const [ddx, setDdx] = useState("");
  const [mode, setMode] = useState<"disclosure" | "trajectory_48h" | "speed_hx">("disclosure");
  const [modifier, setModifier] = useState<WardModifier | "realistic">("realistic");
  const [blindedManual, setBlindedManual] = useState(false);
  const [hxStyle, setHxStyle] = useState<WardHxStyle>(() => {
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem("fa-qbank:ward-hx-style") : null;
      return raw === "free_recall" ? "free_recall" : "guided";
    } catch {
      return "guided";
    }
  });
  const [noisyPatient, setNoisyPatient] = useState<boolean>(() => {
    try {
      return typeof window !== "undefined" && window.localStorage.getItem("fa-qbank:ward-noisy-patient") === "1";
    } catch {
      return false;
    }
  });
  const [roulette, setRoulette] = useState<string | null>(null);
  const cases = encs.filter((e) => e.mode === "disclosure" || e.mode === "trajectory_48h" || e.mode === "speed_hx");

  const updateHxStyle = (next: WardHxStyle) => {
    setHxStyle(next);
    try {
      window.localStorage.setItem("fa-qbank:ward-hx-style", next);
    } catch {
      /* ignore storage errors */
    }
  };

  const updateNoisyPatient = (next: boolean) => {
    setNoisyPatient(next);
    try {
      window.localStorage.setItem("fa-qbank:ward-noisy-patient", next ? "1" : "0");
    } catch {
      /* ignore storage errors */
    }
  };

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
    setRoulette("Blinded case launched from one of your weakest topics (diagnosis hidden until debrief).");
    onStart({
      topic: pick.key,
      questionId: missed?.questionId,
      mode,
      modifier: "realistic",
      blindedTopic: true,
      hxStyle,
      noisyPatient,
      displayLabel: "Weakest-topic roulette",
      exam,
    });
  };

  const launchBlindedComplaint = (label: string, query: string) => {
    const qNorm = normTerm(query);
    const matchedRow = masteryRows.find((r) => normTerm(r.presentingProblem).includes(qNorm));
    const matchedSchema =
      catalog.find((s) => s.id === matchedRow?.schemaId) ??
      catalog.find((s) => normTerm(s.presentingProblem).includes(qNorm) || s.aliases.some((a) => normTerm(a).includes(qNorm)));
    const targetEtiology =
      matchedRow?.nextUnseenEtiology ??
      matchedSchema?.buckets.mustNotMiss[Math.floor(Math.random() * Math.max(1, matchedSchema.buckets.mustNotMiss.length))]?.diagnosis ??
      undefined;
    onStart({
      topic: targetEtiology,
      ddxId: matchedSchema?.id,
      mode,
      modifier: "realistic",
      blindedTopic: true,
      hxStyle,
      noisyPatient,
      displayLabel: label,
      exam,
    });
  };

  return (
    <div className="space-y-4">
      {/* Feature #4: Blinded Chief-Complaint Shift quick-launch strip */}
      <section className={`${card} space-y-2 p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Blinded Chief-Complaint Shift (no diagnosis spoilers)</h2>
            <p className="text-xs text-app-muted">
              Picks an unseen core or ⚑ must-not-miss etiology behind the complaint and hides the diagnosis until debrief. Uses your selected format &amp; history realism settings below ({mode === "speed_hx" ? "2-min Speed Hx" : mode === "trajectory_48h" ? "⏱ 48h shift" : "Single encounter"} · {hxStyle === "free_recall" ? "Free-recall Hx" : "Guided ROS"}{noisyPatient ? " · Noisy patient" : ""}).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {BLINDED_SHIFTS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => launchBlindedComplaint(s.label, s.query)}
              className="rounded-full border border-app-border bg-app-bg px-3 py-1 text-xs font-medium text-app-text transition hover:border-app-accent hover:bg-app-accent-soft hover:text-app-accent"
            >
              + {s.label}
            </button>
          ))}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <section className={`${card} space-y-3 p-4`}>
          <h2 className="font-semibold">Start a custom case</h2>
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
              <select className={input} value={mode} onChange={(e) => setMode(e.target.value as "disclosure" | "trajectory_48h" | "speed_hx")}>
                <option value="disclosure">Single encounter (progressive disclosure)</option>
                <option value="speed_hx">3-min Bleep Consult (5 Hx + 2 Exam, no labs)</option>
                <option value="trajectory_48h">⏱ 48-hour call shift</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Twist</span>
              <select className={input} value={modifier} onChange={(e) => setModifier(e.target.value as WardModifier | "realistic")}>
                <option value="realistic">Realistic (random, revealed at debrief)</option>
                {(Object.keys(MODIFIER_LABEL) as WardModifier[]).map((m) => (
                  <option key={m} value={m}>
                    {MODIFIER_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="space-y-2 rounded-lg border border-app-border/80 bg-app-bg/50 p-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-app-text">History-taking realism</span>
              <div className="inline-flex overflow-hidden rounded border border-app-border" role="group" aria-label="History question prompt mode">
                <button
                  type="button"
                  onClick={() => updateHxStyle("guided")}
                  className={`px-2 py-0.5 font-medium ${hxStyle === "guided" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
                >
                  Guided ROS chips
                </button>
                <button
                  type="button"
                  onClick={() => updateHxStyle("free_recall")}
                  className={`px-2 py-0.5 font-medium ${hxStyle === "free_recall" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
                  title="Hides pre-written ROS and question buttons so you formulate history questions from memory"
                >
                  Think for yourself (Free recall)
                </button>
              </div>
            </div>
            <label className="flex items-start gap-2 text-app-muted">
              <input type="checkbox" className="mt-0.5" checked={noisyPatient} onChange={(e) => updateNoisyPatient(e.target.checked)} />
              <span>
                <strong className="text-app-text">Noisy patient (tangents &amp; red herrings):</strong> patient adds realistic irrelevant details, vague descriptions, and erroneous lay theories you have to filter out
              </span>
            </label>
            <label className="flex items-center gap-2 text-app-muted">
              <input type="checkbox" checked={blindedManual || (!topic.trim() && !!ddx)} onChange={(e) => setBlindedManual(e.target.checked)} />
              Blind diagnosis header until debrief (recommended when starting from a complaint)
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className={btn.primary}
              disabled={!topic.trim() && !ddx}
              onClick={() => {
                const chosenSchema = catalog.find((s) => s.id === ddx);
                const blind = blindedManual || (!topic.trim() && !!ddx);
                onStart({
                  topic: topic.trim() || undefined,
                  ddxId: ddx || undefined,
                  mode,
                  modifier,
                  blindedTopic: blind,
                  hxStyle,
                  noisyPatient,
                  displayLabel: chosenSchema?.presentingProblem || topic.trim() || "Admission",
                  exam,
                });
              }}
            >
              Start case
            </button>
            <button className={btn.secondary} onClick={() => void spin()} title="Spins a blinded case from your weakest topics">
              Weakest-topic roulette (blinded)
            </button>
          </div>
          {roulette && <p className="text-xs text-app-muted">{roulette}</p>}
          <p className="text-xs text-app-muted">
            Tip: after answering any question, use <strong>Take to the ward</strong> under the explanation to turn it into a case.
          </p>
        </section>

        <section className={`${card} p-4`}>
          <h2 className="mb-2 font-semibold">Your encounters ({cases.length})</h2>
          {cases.length === 0 ? (
            <p className="text-sm text-app-muted">No cases yet.</p>
          ) : (
            <ul className="divide-y divide-app-border text-sm">
              {cases.map((e) => {
                const displayTitle =
                  e.blindedTopic && e.status !== "done"
                    ? `Blinded Case · ${e.truth?.chiefComplaint || "Acute admission"}`
                    : e.truth?.title || e.topic;
                return (
                  <li key={e.id} className="flex flex-wrap items-center gap-2 py-2">
                    <button className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => onOpen(e)}>
                      {displayTitle}
                    </button>
                    <span className="text-xs text-app-muted">
                      {e.mode === "trajectory_48h" ? "48h" : e.mode === "speed_hx" ? "Speed Hx" : "Encounter"}
                    </span>
                    {e.status === "done" ? (
                      <span className="rounded bg-app-bg px-2 py-0.5 text-xs font-semibold">{e.evaluation?.score ?? "—"}/100</span>
                    ) : (
                      <span className="rounded bg-app-accent-soft px-2 py-0.5 text-xs font-semibold text-app-accent">In progress</span>
                    )}
                    <span className="text-xs text-app-muted">{e.status === "done" || !e.blindModifier ? MODIFIER_LABEL[e.modifier]?.split(" (")[0] : ""}</span>
                    <button className={btn.ghost} onClick={() => void deleteEncounter(e.id)} aria-label="Delete encounter">
                      ✕
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Feature #13: Longitudinal Chief-Complaint Mastery Tracker

function MasteryTab({
  rows,
  onStart,
}: {
  rows: ReturnType<typeof computeComplaintMastery>;
  onStart: (o: StartOptions & { displayLabel?: string }) => void;
}) {
  const exam = useExam();
  const [q, setQ] = useState("");
  const [onlyStarted, setOnlyStarted] = useState(false);

  const filtered = useMemo(() => {
    const needle = normTerm(q);
    return rows.filter((r) => {
      if (onlyStarted && r.seenCount === 0) return false;
      if (!needle) return true;
      return normTerm(r.presentingProblem).includes(needle) || normTerm(r.system).includes(needle);
    });
  }, [rows, q, onlyStarted]);

  const totalNailed = rows.reduce((s, r) => s + r.nailedCount, 0);
  const totalMnmNailed = rows.reduce((s, r) => s + r.mustNotMissNailed, 0);

  return (
    <section className={`${card} space-y-3 p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Chief-Complaint Mastery Tracker</h2>
          <p className="text-xs text-app-muted">
            Tracks which core &amp; ⚑ must-not-miss diagnoses you&apos;ve nailed across your {rows.length}-complaint DDx atlas ({totalNailed} diagnoses nailed · {totalMnmNailed} ⚑ must-not-miss caught). Launch the next unseen etiology blinded so you practice real diagnostic uncertainty.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${input} w-52 text-xs`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter complaint or system…" />
          <label className="flex items-center gap-1.5 text-xs text-app-muted">
            <input type="checkbox" checked={onlyStarted} onChange={(e) => setOnlyStarted(e.target.checked)} />
            Started only
          </label>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-app-muted">No complaints matched your filter.</p>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.slice(0, 36).map((r) => (
            <article key={r.schemaId} className="flex flex-col justify-between gap-2 rounded-xl border border-app-border bg-app-bg/40 p-3 text-xs">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-app-text">{r.presentingProblem}</div>
                    <div className="text-[11px] text-app-muted">{r.system}</div>
                  </div>
                  <span className="shrink-0 rounded bg-app-surface px-1.5 py-0.5 font-semibold tabular-nums">
                    {r.nailedCount}/{r.totalCore}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-app-border/60">
                  <div className="h-full rounded-full bg-app-good transition-all" style={{ width: `${r.pct}%` }} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-app-muted">
                  <span>
                    ⚑ Killers: <strong>{r.mustNotMissNailed}/{r.mustNotMissTotal}</strong>
                  </span>
                  <span>{r.seenCount} seen</span>
                </div>
                {r.nailedDiagnoses.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {r.nailedDiagnoses.slice(0, 3).map((d) => (
                      <span key={d} className="rounded bg-app-good-soft px-1.5 py-0.5 text-[10px] font-medium text-app-good">
                        ✓ {d}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={!r.nextUnseenEtiology}
                  onClick={() =>
                    onStart({
                      topic: r.nextUnseenEtiology ?? undefined,
                      ddxId: r.schemaId,
                      mode: "disclosure",
                      modifier: "realistic",
                      blindedTopic: true,
                      displayLabel: r.presentingProblem,
                      exam,
                    })
                  }
                  className={`${btn.primary} flex-1 justify-center py-1 text-[11px]`}
                  title="Launches an unseen diagnosis from this complaint with the diagnosis hidden until debrief"
                >
                  {r.nextUnseenEtiology ? "Launch next unseen (blinded)" : "✓ Core mastered"}
                </button>
                {r.nextUnseenEtiology && (
                  <button
                    type="button"
                    onClick={() =>
                      onStart({
                        topic: r.nextUnseenEtiology ?? undefined,
                        ddxId: r.schemaId,
                        mode: "speed_hx",
                        modifier: "clean",
                        blindedTopic: true,
                        displayLabel: `${r.presentingProblem} (Speed Hx)`,
                        exam,
                      })
                    }
                    className={`${btn.secondary} py-1 text-[11px]`}
                    title="2-min History-Only Speed Drill (5 Hx + 2 Exam, no labs)"
                  >
                    Speed Hx
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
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
          {CURATED_LINKS.map((link) => withoutKey(link, "schemaIds")).map((l) => (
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
    <div className="space-y-4">
      <EcgPretendersDrill />
      <form
        className={`${card} flex gap-2 p-3`}
        onSubmit={(e) => {
          e.preventDefault();
          if (topic.trim()) setGo(topic.trim());
        }}
      >
        <input className={input} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic for AI clinical reasoning drills (SCT & Bayes), e.g. pulmonary embolism, temporal arteritis" />
        <button className={`${btn.primary} shrink-0 whitespace-nowrap`} disabled={!topic.trim()}>
          Set topic
        </button>
      </form>
      {subject ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className={`${card} p-4`}>
            <h2 className="mb-2 font-semibold">Script concordance</h2>
            <SctDrill key={`sct-${go}`} subject={subject} />
          </section>
          <section className={`${card} p-4`}>
            <h2 className="mb-2 font-semibold">Pre/post-test odds</h2>
            <BayesDrill key={`bayes-${go}`} subject={subject} />
          </section>
        </div>
      ) : (
        <p className="text-sm text-app-muted">Blank-page A&amp;P drills run on real vignettes — open them from any answered question (Ward in the exam top bar, or the pills under the explanation).</p>
      )}
    </div>
  );
}
