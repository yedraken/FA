/**
 * State and actions for one Ward encounter. The encounter is saved after every action (with a checkpoint for
 * undo); AI turns, reports, the registrar huddle and grading run in the background runner so they survive leaving
 * the page. Unsent typing is kept in the ward session. Four concerns keep their own state in hooks next to this
 * one (triage warm-up, SBAR, home-med reconciliation, debrief cards & notes); everything is returned as one object
 * that the workspace sections read from.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { hasKey } from "@/lib/ai/client";
import { updateWardSession, useWardSession } from "@/lib/jobs/jobStore";
import { useLabUnits } from "@/lib/units";
import { uid } from "@/lib/util/id";
import { reportReady } from "@/lib/ward/interpretation";
import { checkpoint } from "@/lib/ward/continuity";
import { gradeEncounterInBackground, runRegistrarHuddleInBackground, runReportInBackground, runWardTurnInBackground } from "@/lib/ward/backgroundRunner";
import { matchTopicToDdx } from "@/lib/ward/ddxCatalog";
import {
  advanceClock,
  annotateTurnSignals,
  auditHistoryAndExamCoverage,
  buildIllnessScript,
  commitPreTestDdx,
  examineLocally,
  getVitalsLog,
  minutesToNextEvent,
  placeOrder,
  preTestGateStatus,
  saveOrderStudentRead,
  speedDrillQuota,
} from "@/lib/ward/engine";
import { ORDER_CATALOG, type OrderCategory } from "@/lib/ward/orderCatalog";
import { bedsideState, cannotSpeak, informantFor } from "@/lib/ward/presentation";
import { computeMews, computeNews2 } from "@/lib/ward/scoring";
import { loadCatalog, putEncounter } from "@/lib/ward/store";
import type { SyndromeDdxSchema, WardCommit, WardEncounter, WardHxStyle, WardOrder, WardTurn } from "@/lib/ward/types";
import { useBedsideVoice } from "../useBedsideVoice";
import { ROS_SYSTEMS, type Tab } from "./constants";
import { useDebriefCards } from "./useDebriefCards";
import { useMedRec } from "./useMedRec";
import { useSbar } from "./useSbar";
import { useTriageWarmup } from "./useTriageWarmup";

export function useEncounterWorkspace({ encounter, onChange }: { encounter: WardEncounter; onChange: (e: WardEncounter) => void }) {
  const units = useLabUnits();
  const wardSession = useWardSession();
  const [enc, setEnc] = useState(encounter);
  // Latest encounter for async handlers. Every setEnc below writes it too, so it is not re-synced during
  // render (which could roll it back to a stale `enc` between a background save and the parent's update).
  const encRef = useRef(enc);
  const savedDraft = wardSession.draftByEncounter[encounter.id];

  const [tab, setTab] = useState<Tab>("ask");
  const [text, setText] = useState(savedDraft?.text ?? "");
  const [orderQ, setOrderQ] = useState("");
  const [orderHypothesis, setOrderHypothesis] = useState("");
  const [commit, setCommit] = useState<WardCommit>(
    encounter.commit ??
      (savedDraft?.commit
        ? {
            problemRepresentation: savedDraft.commit.problemRepresentation,
            likely: savedDraft.commit.likelyText.split(/\n|;/).map((s) => s.trim()).filter(Boolean),
            mustNotMiss: savedDraft.commit.mnmText.split(/\n|;/).map((s) => s.trim()).filter(Boolean),
            mimics: savedDraft.commit.mimicsText.split(/\n|;/).map((s) => s.trim()).filter(Boolean),
            plan: savedDraft.commit.plan,
            safetyNetting: savedDraft.commit.safetyNetting,
          }
        : { problemRepresentation: "", likely: [], mustNotMiss: [], mimics: [], plan: "", safetyNetting: "" }),
  );
  const [likelyText, setLikelyText] = useState(() => savedDraft?.commit?.likelyText ?? (encounter.commit?.likely ?? []).join("\n"));
  const [mnmText, setMnmText] = useState(() => savedDraft?.commit?.mnmText ?? (encounter.commit?.mustNotMiss ?? []).join("\n"));
  const [mimicsText, setMimicsText] = useState(() => savedDraft?.commit?.mimicsText ?? (encounter.commit?.mimics ?? []).join("\n"));

  // Feature #3: Pre-Test DDx Gate drafts
  const [preLeading, setPreLeading] = useState(encounter.preTestDdx?.leading ?? "");
  const [preMnm, setPreMnm] = useState(encounter.preTestDdx?.mustNotMiss ?? "");
  const [preMimic, setPreMimic] = useState(encounter.preTestDdx?.mimic ?? "");

  // Feature #6: Optional mid-case Key Hx Domains hint (no answers revealed)
  const [hxHintOpen, setHxHintOpen] = useState(false);
  // Feature #9: Interactive What-If reveal state per pivot card
  const [revealedPivots, setRevealedPivots] = useState<Record<number, boolean>>({});

  const [atlas, setAtlas] = useState<SyndromeDdxSchema | undefined>();
  const [showAtlas, setShowAtlas] = useState(false);
  const [labsOpen, setLabsOpen] = useState(false);
  const [inspectEcgOrderId, setInspectEcgOrderId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [readDrafts, setReadDrafts] = useState<Record<string, string>>({});
  const [activeRosGroup, setActiveRosGroup] = useState<string>("general");
  const [scratchpadOpen, setScratchpadOpen] = useState<boolean>(false);
  const logRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const truth = enc.truth!;
  const voiceAskRef = useRef<((q: string) => void) | null>(null);
  const patient = useBedsideVoice(enc, {
    onVoiceQuestion: (q) => voiceAskRef.current?.(q),
  });
  const informant = useMemo(() => informantFor(truth), [truth]);
  // Who the history questions go to. A patient who can't speak at all starts with the relative.
  const [speaker, setSpeaker] = useState<"patient" | "collateral">(() => {
    const lastAsked = encounter.turns.filter((t) => t.kind === "ask").at(-1);
    return lastAsked ? (lastAsked.source ?? "patient") : cannotSpeak(bedsideState(truth, encounter.revealedVitals).mind) ? "collateral" : "patient";
  });
  /** The latest answer from the patient was no use, and nobody else has been asked yet */
  const suggestCollateral =
    speaker === "patient" &&
    !enc.turns.some((t) => t.source === "collateral") &&
    enc.turns.filter((t) => t.kind === "ask").at(-1)?.answered === "none";
  const done = enc.status === "done";

  const busy = wardSession.busyByEncounter[enc.id] ?? null;
  const err = wardSession.errorByEncounter[enc.id] ?? null;

  const speedQuota = useMemo(() => speedDrillQuota(enc), [enc]);
  const gate = useMemo(() => preTestGateStatus(enc), [enc]);
  const illnessScript = useMemo(() => buildIllnessScript(enc), [enc]);
  const coverageAudit = useMemo(() => (done ? auditHistoryAndExamCoverage(truth, enc.turns) : null), [done, truth, enc.turns]);
  const turnSignals = useMemo(() => (done ? annotateTurnSignals(enc) : {}), [done, enc]);

  // Persist unsent drafts to module-level jobStore so switching tabs preserves in-progress typing
  useEffect(() => {
    if (done) return;
    updateWardSession((prev) => ({
      ...prev,
      draftByEncounter: {
        ...prev.draftByEncounter,
        [enc.id]: {
          text,
          commit: {
            problemRepresentation: commit.problemRepresentation,
            likelyText,
            mnmText,
            mimicsText,
            plan: commit.plan,
            safetyNetting: commit.safetyNetting ?? "",
          },
        },
      },
    }));
  }, [enc.id, done, text, commit.problemRepresentation, likelyText, mnmText, mimicsText, commit.plan, commit.safetyNetting]);

  const jumpToTab = (next: Tab) => {
    if (speedQuota.active && (next === "order" || next === "treat" || next === "clock")) return;
    setTab(next);
    setText("");
    actionBarRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const askCount = useMemo(() => enc.turns.filter((t) => t.kind === "ask").length, [enc.turns]);
  const examCount = useMemo(() => enc.turns.filter((t) => t.kind === "examine").length, [enc.turns]);
  const treatCount = useMemo(
    () => enc.turns.filter((t) => t.kind === "treat" || t.kind === "escalate" || t.kind === "medrec").length + (enc.medRec?.length ?? 0),
    [enc.turns, enc.medRec],
  );

  const liveVitals = enc.revealedVitals ?? truth.vitals;
  const liveNews2 = useMemo(() => (liveVitals ? computeNews2(liveVitals) : null), [liveVitals]);
  const liveMews = useMemo(() => (liveVitals ? computeMews(liveVitals) : null), [liveVitals]);
  const vitalsLog = useMemo(() => getVitalsLog(enc), [enc]);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  };

  const save = async (next: WardEncounter) => {
    next=checkpoint(encRef.current,next)
    encRef.current = next;
    setEnc(next);
    try{
      const saved = await putEncounter(next)
      if(encRef.current===next){encRef.current=saved;onChange(saved)}
    }catch{
      if(encRef.current===next){encRef.current=encounter;setEnc(encounter)}
      flashToast("Save failed. Reopen this encounter before continuing.")
    }
  };

  const aiTurn = async (kind: "ask" | "treat" | "examine" | "escalate", inputText: string) => {
    const t = inputText.trim();
    if (!t || busy) return;
    if (speedQuota.active && kind === "ask" && speedQuota.askLeft <= 0) {
      flashToast("Speed Drill history quota reached (5/5) — examine or commit your 3-tier DDx.");
      return;
    }
    if (speedQuota.active && kind === "examine" && speedQuota.examLeft <= 0) {
      flashToast("Speed Drill exam quota reached (2/2) — commit your 3-tier DDx.");
      return;
    }
    if (!hasKey()) return openSettings();
    setText("");
    const saved = await runWardTurnInBackground(encRef.current.id, kind, t, kind === "ask" && speaker === "collateral" ? "collateral" : undefined);
    if (saved) {
      encRef.current = saved;
      setEnc(saved);
      onChange(saved);
    }
  };

  useEffect(() => {
    voiceAskRef.current = (spokenQuestion: string) => {
      void aiTurn("ask", spokenQuestion);
    };
  });

  const requestHuddle = async () => {
    if (busy || done) return;
    if (!hasKey()) return openSettings();
    const saved = await runRegistrarHuddleInBackground(encRef.current.id);
    if (saved) {
      encRef.current = saved;
      setEnc(saved);
      onChange(saved);
      flashToast("Registrar Huddle nudge added to transcript");
    }
  };

  const examine = async (system: string) => {
    if (busy) return;
    if (speedQuota.active && speedQuota.examLeft <= 0) {
      flashToast("Speed Drill exam quota reached (2/2) — commit your 3-tier DDx.");
      return;
    }
    const cur = encRef.current;
    const finding = examineLocally(truth, system);
    const turn: WardTurn = { id: uid("t"), atMin: cur.clockMin, kind: "examine", input: system, reply: finding, ...(/unremarkable/i.test(finding) ? {} : { revealed: [`${system}: ${finding}`] }) };
    await save(advanceClock({ ...cur, turns: [...cur.turns, turn] }, 2, true));
  };

  const handleLockPreTest = async () => {
    const next = commitPreTestDdx(encRef.current, { leading: preLeading, mustNotMiss: preMnm, mimic: preMimic });
    if (next === encRef.current) return;
    await save(next);
    // Auto-seed final commit form with pre-test hypotheses if empty
    if (!likelyText.trim() && preLeading.trim()) {
      setLikelyText(preLeading.trim());
      setCommit((c) => ({ ...c, likely: [preLeading.trim()] }));
    }
    if (!mnmText.trim() && preMnm.trim()) {
      setMnmText(preMnm.trim());
      setCommit((c) => ({ ...c, mustNotMiss: [preMnm.trim()] }));
    }
    if (!mimicsText.trim() && preMimic.trim()) {
      setMimicsText(preMimic.trim());
      setCommit((c) => ({ ...c, mimics: [preMimic.trim()] }));
    }
    flashToast("Pre-Test DDx locked — diagnostic orders unlocked!");
  };

  const toggleReasoningGate = async () => {
    const cur = encRef.current;
    const nextEnabled = cur.reasoningGateEnabled === false;
    await save({ ...cur, reasoningGateEnabled: nextEnabled });
    flashToast(nextEnabled ? "Reasoning Mode ON (Pre-Test DDx required before labs)" : "Reasoning Mode OFF (free ordering)");
  };

  async function fillReport(o:WardOrder){
    if(busy||done)return
    if(!hasKey())return openSettings()
    const saved=await runReportInBackground(enc.id,o.id)
    if(saved && encRef.current.id===saved.id){
      encRef.current=saved;setEnc(saved);onChange(saved)
    }
  }
  const order = async (label: string) => {
    if (!label.trim() || busy || speedQuota.active) return;
    await save(placeOrder(encRef.current, label.trim(), orderHypothesis.trim() || undefined));
    setOrderQ("");
  };

  const saveRead = async (orderId: string) => {
    const draft = (readDrafts[orderId] ?? "").trim();
    if (!draft) return;
    await save(saveOrderStudentRead(encRef.current, orderId, draft));
    flashToast("Bedside read recorded (formal report will grade against it)");
  };

  const cacheExhibitImage = async (orderId: string, dataUrl: string) => {
    const cur = encRef.current;
    const orders = (cur.orders ?? []).map((o) => (o.id === orderId ? { ...o, exhibitDataUrl: dataUrl } : o));
    await save({ ...cur, orders });
  };

  const hxStyle: WardHxStyle = enc.hxStyle ?? "guided";
  const noisyPatient = !!enc.noisyPatient;

  const setEncounterHxStyle = async (next: WardHxStyle) => {
    try {
      window.localStorage.setItem("fa-qbank:ward-hx-style", next);
    } catch {
      /* ignore storage errors */
    }
    await save({ ...encRef.current, hxStyle: next });
  };

  const setEncounterNoisyPatient = async (next: boolean) => {
    try {
      window.localStorage.setItem("fa-qbank:ward-noisy-patient", next ? "1" : "0");
    } catch {
      /* ignore storage errors */
    }
    await save({ ...encRef.current, noisyPatient: next });
  };

  const wait = async (min: number) => {
    if (busy) return;
    await save(advanceClock(encRef.current, min));
  };

  const finish = async () => {
    if (!hasKey()) return openSettings();
    const finalCommit: WardCommit = {
      ...commit,
      likely: toList(likelyText),
      mustNotMiss: toList(mnmText),
      mimics: toList(mimicsText),
      ...(commit.safetyNetting?.trim() ? { safetyNetting: commit.safetyNetting.trim() } : {}),
    };
    const saved = await gradeEncounterInBackground(encRef.current.id, finalCommit);
    if (saved) {
      encRef.current = saved;
      setEnc(saved);
      onChange(saved);
    }
  };

  const { askedRosQ, coveredSystems } = useMemo(() => {
    const qSet = new Set<string>();
    const sysSet = new Set<string>();
    const lowerTurns = enc.turns.filter((t) => t.kind === "ask" && t.answered !== "none").map((t) => t.input.toLowerCase());
    for (const sys of ROS_SYSTEMS) {
      const quickHit = lowerTurns.some((t) => t.includes(sys.quickPrompt.slice(0, 26).toLowerCase()));
      if (quickHit) sysSet.add(sys.id);
      for (const q of sys.questions) {
        const needle = q.prompt.slice(0, 26).toLowerCase();
        if (quickHit || lowerTurns.some((t) => t.includes(needle))) {
          qSet.add(q.id);
          sysSet.add(sys.id);
        }
      }
    }
    return { askedRosQ: qSet, coveredSystems: sysSet };
  }, [enc.turns]);
  const nextEvent = minutesToNextEvent(enc);
  const allOrders = enc.orders ?? [];
  const unreadExhibits = allOrders.filter(
    (o) => o.exhibitReadyAtMin != null && o.formalReadyAtMin != null && o.exhibitReadyAtMin <= enc.clockMin && o.formalReadyAtMin > enc.clockMin,
  );
  const results = allOrders.filter((o) => reportReady(o,enc.clockMin,false));
  const pending = allOrders.filter((o) => !reportReady(o,enc.clockMin,false) && !unreadExhibits.some((u) => u.id === o.id));
  const diagnosticOrders = useMemo(() => ORDER_CATALOG.filter((o) => o.category !== "Treatment" && o.category !== "Escalation"), []);
  const cats = useMemo(() => [...new Set(diagnosticOrders.map((o) => o.category))] as OrderCategory[], [diagnosticOrders]);
  const filteredOrders = orderQ.trim() ? diagnosticOrders.filter((o) => `${o.label} ${(o.aka ?? []).join(" ")}`.toLowerCase().includes(orderQ.toLowerCase())) : diagnosticOrders;
  const toList = (s: string) =>
    s
      .split(/\n|;/)
      .map((x) => x.trim())
      .filter(Boolean);

  // Hypothesis chips for Feature #7 (pulled from pre-test DDx + working differential)
  const hypothesisChips = useMemo(() => {
    const raw = [
      enc.preTestDdx?.leading,
      enc.preTestDdx?.mustNotMiss,
      enc.preTestDdx?.mimic,
      ...toList(likelyText),
      ...toList(mnmText),
    ]
      .map((x) => x?.trim() ?? "")
      .filter(Boolean);
    return [...new Set(raw)].slice(0, 6);
  }, [enc.preTestDdx, likelyText, mnmText]);

  const safeCaseLabel = enc.blindedTopic && !done ? truth.chiefComplaint || "Blinded Ward Case" : truth.title;

  // Concerns with their own state: triage warm-up, SBAR, home-med reconciliation, debrief cards & notes.
  const warmup = useTriageWarmup({ enc, encRef, save, flashToast, done, askCount, examCount });
  const sbar = useSbar({ truth, liveVitals, liveNews2, busy, aiTurn });
  const medRec = useMedRec({ enc, encRef, save, busy, flashToast });
  const debrief = useDebriefCards({ enc, done, safeCaseLabel, flashToast });
  const { resetWarmup } = warmup;
  const { resetSbar } = sbar;
  const { resetMedRec } = medRec;
  const { resetDebriefCards } = debrief;

  useEffect(() => {
    setEnc(encounter);
    encRef.current = encounter;
  }, [encounter]);

  useEffect(() => {
    const d = wardSession.draftByEncounter[encounter.id];
    const c = encounter.commit ?? { problemRepresentation: "", likely: [], mustNotMiss: [], mimics: [], plan: "", safetyNetting: "" };
    setCommit(
      d?.commit && !encounter.commit
        ? {
            problemRepresentation: d.commit.problemRepresentation,
            likely: d.commit.likelyText.split(/\n|;/).map((s) => s.trim()).filter(Boolean),
            mustNotMiss: d.commit.mnmText.split(/\n|;/).map((s) => s.trim()).filter(Boolean),
            mimics: d.commit.mimicsText.split(/\n|;/).map((s) => s.trim()).filter(Boolean),
            plan: d.commit.plan,
            safetyNetting: d.commit.safetyNetting,
          }
        : c,
    );
    setLikelyText(d?.commit?.likelyText ?? c.likely.join("\n"));
    setMnmText(d?.commit?.mnmText ?? c.mustNotMiss.join("\n"));
    setMimicsText(d?.commit?.mimicsText ?? c.mimics.join("\n"));
    setPreLeading(encounter.preTestDdx?.leading ?? "");
    setPreMnm(encounter.preTestDdx?.mustNotMiss ?? "");
    setPreMimic(encounter.preTestDdx?.mimic ?? "");
    setTab("ask");
    setText(d?.text ?? "");
    setOrderQ("");
    setOrderHypothesis("");
    setToast(null);
    setShowAtlas(false);
    setHxHintOpen(false);
    setRevealedPivots({});
    resetWarmup();
      resetDebriefCards();
      setReadDrafts({});
      resetMedRec();
      resetSbar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encounter.id]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [enc.turns.length]);

  useEffect(() => {
    void loadCatalog().then((cat) => setAtlas(cat.find((s) => s.id === truth.seededDdxId) ?? matchTopicToDdx(truth.chiefComplaint, cat, 3).find((m) => m.kind === "complaint")?.schema));
  }, [truth.seededDdxId, truth.chiefComplaint]);

  return {
    enc,
    setEnc,
    tab,
    setTab,
    text,
    setText,
    orderQ,
    setOrderQ,
    orderHypothesis,
    setOrderHypothesis,
    commit,
    setCommit,
    likelyText,
    setLikelyText,
    mnmText,
    setMnmText,
    mimicsText,
    setMimicsText,
    preLeading,
    setPreLeading,
    preMnm,
    setPreMnm,
    preMimic,
    setPreMimic,
    hxHintOpen,
    setHxHintOpen,
    revealedPivots,
    setRevealedPivots,
    atlas,
    setAtlas,
    showAtlas,
    setShowAtlas,
    labsOpen,
    setLabsOpen,
    inspectEcgOrderId,
    setInspectEcgOrderId,
    toast,
    setToast,
    readDrafts,
    setReadDrafts,
    activeRosGroup,
    setActiveRosGroup,
    scratchpadOpen,
    setScratchpadOpen,
    askedRosQ,
    coveredSystems,
    units,
    wardSession,
    encRef,
    logRef,
    actionBarRef,
    truth,
    patient,
    informant,
    speaker,
    setSpeaker,
    suggestCollateral,
    done,
    busy,
    err,
    speedQuota,
    gate,
    illnessScript,
    coverageAudit,
    turnSignals,
    jumpToTab,
    askCount,
    examCount,
    treatCount,
    liveVitals,
    liveNews2,
    liveMews,
    vitalsLog,
    flashToast,
    save,
    aiTurn,
    requestHuddle,
    examine,
    handleLockPreTest,
    toggleReasoningGate,
    fillReport,
    order,
    saveRead,
    cacheExhibitImage,
    hxStyle,
    noisyPatient,
    setEncounterHxStyle,
    setEncounterNoisyPatient,
    wait,
    finish,
    nextEvent,
    allOrders,
    unreadExhibits,
    results,
    pending,
    diagnosticOrders,
    cats,
    filteredOrders,
    toList,
    hypothesisChips,
    safeCaseLabel,
    ...warmup,
    ...sbar,
    ...medRec,
    ...debrief,
  };
}

export type EncounterWorkspaceState = ReturnType<typeof useEncounterWorkspace>;
