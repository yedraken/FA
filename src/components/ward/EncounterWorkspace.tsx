"use client";
// Full-screen ward encounter: progressive disclosure (#1) and the 48-hour call shift (#3).
// Features: dynamic vitals + NEWS2/MEWS flowsheet, branched physiology clock, serial repeat-lab trends,
// two-stage unread bedside visual exhibits + 1-line read, Home Med Reconciliation Kardex,
// structured SBAR escalation, discharge red-flag safety-netting, and US/UK guideline fact-checking.

import { useEffect, useMemo, useRef, useState } from "react";
import { openSettings } from "@/components/AppShell";
import { LabValuesDrawer } from "@/components/simulator/LabValuesDrawer";
import { GuidelineCheckBadge, GuidelineStyleToggle } from "@/components/ui/GuidelineCheckBadge";
import { Markdown } from "@/components/ui/Markdown";
import { btn, card, input, inputBase } from "@/components/ui/buttons";
import { hasKey } from "@/lib/ai/client";
import { updateWardSession, useWardSession } from "@/lib/jobs/jobStore";
import { renderGraphSvg, svgToDataUrl } from "@/lib/media/graphEngine";
import type { EcgSpec } from "@/lib/media/graphTypes";
import { addFlashcards, createNote } from "@/lib/notes";
import {usePatient,CourseReview} from './WardTeaching'
import { ImagingGuide } from "./ImagingGuide"
import {reportReady} from "@/lib/ward/interpretation"
import {Team,Dictate} from "./Team"
import {checkpoint,looping} from "@/lib/ward/continuity"
import {DecisionReview} from "./WardLearning"
import {StudyViewer} from "./StudyViewer"
import { EcgViewerModal } from "./EcgViewerModal";
import { FLASHCARD_DECKS, type FlashcardDeck } from "@/lib/types";
import { setLabUnits, useLabUnits } from "@/lib/units";
import { uid } from "@/lib/util/id";
import {
  abortWardEncounterRequest,
  gradeEncounterInBackground,
  runRegistrarHuddleInBackground,
  runWardTurnInBackground, runReportInBackground,
} from "@/lib/ward/backgroundRunner";
import { resolveBedsideImageExhibit } from "@/lib/ward/bedsideExhibits";
import { matchTopicToDdx } from "@/lib/ward/ddxCatalog";
import {
  EXAM_SYSTEMS,
  advanceClock,
  annotateTurnSignals,
  auditHistoryAndExamCoverage,
  buildGapFlashcards,
  buildIllnessScript,
  clearMedRecDecision,
  commitPreTestDdx,
  examineLocally,
  fmtClock,
  fmtDuration,
  getVitalsLog,
  isSerializableOrder,
  minutesToNextEvent,
  normalizeMedList,
  placeOrder,
  preTestGateStatus,
  saveOrderStudentRead,
  setMedRecDecision,
  speedDrillQuota,
  submitTriageWarmup,
  updateMedRecNote,
} from "@/lib/ward/engine";
import {reportKind,missingReport} from "@/lib/ward/reports"
import { ORDER_CATALOG, type OrderCategory } from "@/lib/ward/orderCatalog";
import { computeMews, computeNews2 } from "@/lib/ward/scoring";
import { loadCatalog, putEncounter } from "@/lib/ward/store";
import {
  MODIFIER_LABEL,
  type MedRecDecision,
  type SyndromeDdxSchema,
  type WardCommit,
  type WardEncounter,
  type WardHxStyle,
  type WardOrder,
  type WardTurn,
  type WardTurnSignal,
} from "@/lib/ward/types";
import { DdxSchemaView } from "./DdxSchemaView";
import { withoutKey } from "@/lib/util/withoutKey";

type Tab = "team" | "ask" | "examine" | "order" | "treat" | "clock" | "commit";

const SIGNAL_BADGE: Record<WardTurnSignal, { label: string; cls: string }> = {
  pivot: { label: "★ Pivot clue", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  rule_out: { label: "✓ Useful rule-out", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  low_yield: { label: "· Low yield", cls: "bg-app-bg text-app-muted" },
  anchoring: { label: "⚠ Anchoring / Risk", cls: "bg-amber-500/20 text-amber-700 dark:text-amber-300" },
};

const ASK_CHIPS = [
  "Tell me what brought you in today — start from the beginning.",
  "Describe the main symptom (onset, character, radiation, severity).",
  "What makes it better or worse?",
  "Have you had anything like this before?",
  "What are you most worried might be going on?",
];

interface RosQuestion {
  id: string;
  label: string;
  prompt: string;
}

interface RosSystemGroup {
  id: string;
  label: string;
  quickPrompt: string;
  questions: RosQuestion[];
}

const ROS_SYSTEMS: RosSystemGroup[] = [
  {
    id: "general",
    label: "General",
    quickPrompt: "Brief general screen: have you had fevers, chills, night sweats, or weight loss?",
    questions: [
      { id: "gen_fever", label: "Fevers / chills / rigors?", prompt: "Have you had any fevers, chills, or shaking rigors?" },
      { id: "gen_weight", label: "Weight loss / appetite?", prompt: "Have you noticed any unintended weight loss or change in appetite?" },
      { id: "gen_fatigue", label: "Night sweats / fatigue?", prompt: "Any drenching night sweats or unusual fatigue lately?" },
    ],
  },
  {
    id: "cardioresp",
    label: "Cardioresp",
    quickPrompt: "Brief cardiorespiratory screen: any chest pain, breathlessness, cough, or palpitations?",
    questions: [
      { id: "cr_cp", label: "Chest pain / tightness?", prompt: "Have you had any chest pain, pressure, or tightness?" },
      { id: "cr_sob", label: "Breathlessness / orthopnoea?", prompt: "Any shortness of breath, trouble lying flat, or waking up gasping at night?" },
      { id: "cr_cough", label: "Cough / sputum / haemoptysis?", prompt: "Have you had a cough, phlegm, or coughed up any blood?" },
      { id: "cr_palp", label: "Palpitations / ankle swelling?", prompt: "Any racing/pounding heartbeat or swelling in your ankles or legs?" },
    ],
  },
  {
    id: "gi",
    label: "GI",
    quickPrompt: "Brief GI screen: any nausea/vomiting, abdominal pain, or bowel changes?",
    questions: [
      { id: "gi_nv", label: "Nausea / vomiting?", prompt: "Have you felt nauseated or been vomiting — what does it look like?" },
      { id: "gi_pain", label: "Abdominal pain?", prompt: "Any tummy or abdominal pain — where is it and does it radiate anywhere?" },
      { id: "gi_bowel", label: "Bowels / blood / melaena?", prompt: "Any diarrhoea, constipation, dark tarry stools, or blood when you go?" },
      { id: "gi_jaundice", label: "Jaundice / dark urine?", prompt: "Have you noticed any yellowing of your eyes or skin, or very dark urine?" },
    ],
  },
  {
    id: "neuro",
    label: "Neuro",
    quickPrompt: "Brief neuro screen: any headache, visual changes, weakness, numbness, or blackouts?",
    questions: [
      { id: "neu_ha", label: "Headache / neck stiffness?", prompt: "Have you had any headache, neck stiffness, or sensitivity to light?" },
      { id: "neu_vis", label: "Vision / speech trouble?", prompt: "Any blurred or double vision, vision loss, or trouble speaking?" },
      { id: "neu_weak", label: "Weakness / numbness?", prompt: "Any weakness, heaviness, or pins-and-needles in your face, arms, or legs?" },
      { id: "neu_sync", label: "Dizziness / confusion / faints?", prompt: "Have you felt dizzy, confused, or had any blackouts or fits?" },
    ],
  },
  {
    id: "gu",
    label: "GU / Renal",
    quickPrompt: "Brief urinary/renal screen: any dysuria, haematuria, flank pain, or pregnancy possibility?",
    questions: [
      { id: "gu_dys", label: "Burning / frequency?", prompt: "Any stinging/burning when you pass urine or going much more often?" },
      { id: "gu_blood", label: "Blood in urine / flank pain?", prompt: "Have you noticed blood in your urine, reduced urine output, or pain in your back/flank?" },
      { id: "gu_lmp", label: "Periods / pregnancy?", prompt: "Could there be any chance of pregnancy, or any recent changes in your periods?" },
    ],
  },
  {
    id: "msk",
    label: "MSK / Skin",
    quickPrompt: "Brief MSK & skin screen: any rashes, bruising, joint swelling, or calf pain?",
    questions: [
      { id: "msk_rash", label: "Rashes / bruising?", prompt: "Have you noticed any new rashes, spots, easy bruising, or bleeding?" },
      { id: "msk_joint", label: "Joint pain / swelling?", prompt: "Any hot, swollen, or painful joints?" },
      { id: "msk_calf", label: "Calf pain / leg swelling?", prompt: "Any pain, warmth, or swelling in one calf or thigh?" },
    ],
  },
  {
    id: "bg",
    label: "Background",
    quickPrompt: "Quick background: what are your main medical conditions, regular meds, and allergies?",
    questions: [
      { id: "bg_pmh", label: "Past medical history?", prompt: "What medical conditions or past surgeries do you have?" },
      { id: "bg_meds", label: "Regular meds & missed doses?", prompt: "What regular medications or OTCs do you take, and have you missed any doses lately?" },
      { id: "bg_allergy", label: "Drug allergies?", prompt: "Do you have any allergies to medications, and what happens if you take them?" },
      { id: "bg_soc", label: "Smoking / alcohol / travel / FH?", prompt: "Do you smoke, drink alcohol, use recreational drugs, or have any recent travel or relevant family history?" },
    ],
  },
];

const TREAT_CHIPS = [
  "IV crystalloid bolus 500 mL",
  "Oxygen to target 94–98%",
  "IV morphine 2 mg",
  "IV ondansetron 4 mg",
  "Start insulin infusion per protocol",
  "IV KCl replacement per protocol",
  "Broad-spectrum IV antibiotics (sepsis protocol)",
];

function news2BadgeClass(risk: "low" | "low-medium" | "medium" | "high"): string {
  if (risk === "high") return "bg-red-600 text-white";
  if (risk === "medium") return "bg-amber-500/20 text-amber-800 dark:text-amber-300";
  if (risk === "low-medium") return "bg-amber-500/15 text-amber-700";
  return "bg-emerald-500/15 text-emerald-700";
}

function BedsideExhibitVisual({
  order,
  truth,
  submitRead, onImageLoaded,
  onOpenEcg,
}: {
  order: WardOrder;
  truth: NonNullable<WardEncounter["truth"]>;
  submitRead?:(s:string)=>void; onImageLoaded?: (orderId: string, dataUrl: string) => void;
  onOpenEcg?: (orderId: string) => void;
}) {
  const [imgUrl, setImgUrl] = useState<string | null>(order.exhibitDataUrl ?? null);
  const [attr, setAttr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const svgUrl = useMemo(() => {
    if (!order.exhibitGraphSpec) return null;
    try {
      return svgToDataUrl(renderGraphSvg(order.exhibitGraphSpec));
    } catch {
      return null;
    }
  }, [order.exhibitGraphSpec]);

  useEffect(() => {
    if (svgUrl || imgUrl || !order.exhibitKind || order.exhibitKind === "ecg" || order.exhibitKind === "abg") return;
    let alive = true;
    setLoading(true);
    void resolveBedsideImageExhibit(order, truth)
      .then((res) => {
        if (!alive) return;
        if (res?.dataUrl) {
          setImgUrl(res.dataUrl);
          setAttr(res.attribution ?? null);
          onImageLoaded?.(order.id, res.dataUrl);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, order.exhibitKind, svgUrl]);

  if (svgUrl) {
    const isEcg = order.exhibitGraphSpec?.kind === "ecg";
    if (isEcg && onOpenEcg) {
      return (
        <div className="mt-1.5 space-y-1">
          <button
            type="button"
            onClick={() => onOpenEcg(order.id)}
            className="group block w-full overflow-hidden rounded border border-rose-300/80 bg-white p-1 text-left transition hover:border-app-accent focus:outline-none focus:ring-2 focus:ring-app-accent"
            title="Click to inspect full-screen 12-lead ECG with speed, gain, V4R/V8 and lead measurements"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={svgUrl} alt={`${order.label} unlabelled bedside trace`} className="w-full h-auto" />
            <div className="mt-1 flex items-center justify-between px-1 text-[10px] font-semibold text-app-accent group-hover:underline">
              <span>Inspect full-screen 12-lead ECG (calipers, speed/gain, V4R/V8) →</span>
              <span className="text-app-muted">25 mm/s</span>
            </div>
          </button>
        </div>
      );
    }
    return (
      <div className="mt-1.5 overflow-hidden rounded border border-app-border bg-white p-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={svgUrl} alt={`${order.label} unlabelled bedside trace`} className="w-full h-auto" />
      </div>
    );
  }
  if (imgUrl) {
    return (
      <div className="mt-1.5 overflow-hidden rounded border border-app-border bg-black/5">
        <StudyViewer src={imgUrl} label={order.label} source="Illustrative study · origin unverified" read={order.studentRead} submit={submitRead}/>
        <img src={imgUrl} alt={`${order.label} unlabelled bedside exhibit`} className="max-h-48 w-full object-contain bg-black" />
        {attr && <div className="px-2 py-0.5 text-[10px] text-app-muted truncate">{attr}</div>}
      </div>
    );
  }
  if (loading) {
    return <div className="mt-1.5 rounded bg-app-bg px-2 py-1.5 text-[11px] text-app-muted animate-pulse">Loading raw bedside exhibit…</div>;
  }
  return (
    <div className="mt-1.5 rounded border border-dashed border-app-border bg-app-bg/60 px-2 py-1.5 text-[11px] text-app-muted">
      Raw {order.label} exhibit available at bedside (offline/no matched stock image — inspect clinical picture &amp; enter your 1-line read below).
    </div>
  );
}

export function EncounterWorkspace({ encounter, onChange, onExit }: { encounter: WardEncounter; onChange: (e: WardEncounter) => void; onExit: () => void }) {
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

  // Feature #14: Optional 30s "First 3 Questions" Triage Warm-Up
  const [warmupQs, setWarmupQs] = useState<[string, string, string]>(["", "", ""]);
  const [warmupSkipped, setWarmupSkipped] = useState(false);
  const [warmupSec, setWarmupSec] = useState(30);
  const [warmupActive, setWarmupActive] = useState(false);

  // Feature #6: Optional mid-case Key Hx Domains hint (no answers revealed)
  const [hxHintOpen, setHxHintOpen] = useState(false);
  // Feature #9: Interactive What-If reveal state per pivot card
  const [revealedPivots, setRevealedPivots] = useState<Record<number, boolean>>({});

  const [atlas, setAtlas] = useState<SyndromeDdxSchema | undefined>();
  const [showAtlas, setShowAtlas] = useState(false);
  const [labsOpen, setLabsOpen] = useState(false);
  const [inspectEcgOrderId, setInspectEcgOrderId] = useState<string | null>(null);
  const [deck, setDeck] = useState<FlashcardDeck>("clinical_pearls");
  const [insightOpen, setInsightOpen] = useState(false);
  const [insightFront, setInsightFront] = useState("");
  const [insightBack, setInsightBack] = useState("");
  const [insightDeck, setInsightDeck] = useState<FlashcardDeck>("my_insights");
  const [savedTurns, setSavedTurns] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [readDrafts, setReadDrafts] = useState<Record<string, string>>({});
  const [medNotes, setMedNotes] = useState<Record<string, string>>({});
  const [medAdjustOrders, setMedAdjustOrders] = useState<Record<string, string>>({});
  const [adjustingMed, setAdjustingMed] = useState<string | null>(null);
  const [kardexOpen, setKardexOpen] = useState(true);
  const [sbarOpen, setSbarOpen] = useState(false);
  const [sbarS, setSbarS] = useState("");
  const [sbarB, setSbarB] = useState("");
  const [sbarA, setSbarA] = useState("");
  const [sbarR, setSbarR] = useState("");
  const [activeRosGroup, setActiveRosGroup] = useState<string>("general");
  const [scratchpadOpen, setScratchpadOpen] = useState<boolean>(false);
  const logRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const truth = enc.truth!;
  const patient=usePatient(enc)
  const done = enc.status === "done";

  const busy = wardSession.busyByEncounter[enc.id] ?? null;
  const err = wardSession.errorByEncounter[enc.id] ?? null;

  const speedQuota = useMemo(() => speedDrillQuota(enc), [enc]);
  const gate = useMemo(() => preTestGateStatus(enc), [enc]);
  const illnessScript = useMemo(() => buildIllnessScript(enc), [enc]);
  const coverageAudit = useMemo(() => (done ? auditHistoryAndExamCoverage(truth, enc.turns) : null), [done, truth, enc.turns]);
  const turnSignals = useMemo(() => (done ? annotateTurnSignals(enc) : {}), [done, enc]);
  const [drafts,setDrafts]=useState<{id:string;cards:import("@/lib/ward/takeaways").Takeaway[]}|null>(null);
  const [drafting,setDrafting]=useState(false);
  const [excluded,exclude]=useState<string[]>([]);
  const gapCardsPreview = useMemo(() => done ? buildGapFlashcards(
    drafts?.id===enc.id && enc.evaluation ? {...enc,evaluation:{...enc.evaluation,takeaways:drafts.cards}} : enc,deck
  ) : [],[done,enc,deck,drafts]);
  const selectedCards=gapCardsPreview.filter(c=>!excluded.includes(c.front));
  const draftCards=async()=>{
    setDrafting(true);
    try {
      const cards=await (await import("@/lib/ward/service")).draftWardTakeaways(enc);
      if(!cards.length) return flashToast("No supported cards passed review. Existing drafts kept.");
      setDrafts({id:enc.id,cards});exclude([]);
    }catch{flashToast("Could not draft cards. Check your AI settings and try again.")}
    finally{setDrafting(false)}
  };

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

  // Feature #14: 30-second countdown while Triage Warm-Up is active
  const showWarmup = !done && askCount === 0 && examCount === 0 && !enc.triageWarmup && !warmupSkipped;
  useEffect(() => {
    if (!showWarmup || !warmupActive || warmupSec <= 0) return;
    const t = window.setTimeout(() => setWarmupSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [showWarmup, warmupActive, warmupSec]);

  const liveVitals = enc.revealedVitals ?? truth.vitals;
  const liveNews2 = useMemo(() => (liveVitals ? computeNews2(liveVitals) : null), [liveVitals]);
  const liveMews = useMemo(() => (liveVitals ? computeMews(liveVitals) : null), [liveVitals]);
  const vitalsLog = useMemo(() => getVitalsLog(enc), [enc]);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  };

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
    setWarmupQs(["", "", ""]);
    setWarmupSkipped(false);
    setWarmupSec(30);
    setWarmupActive(false);
    setInsightOpen(false);
    setInsightFront("");
    setInsightBack("");
    setSavedTurns({});
    setReadDrafts({});
    setMedNotes({});
    setSbarOpen(false);
    setSbarS("");
    setSbarB("");
    setSbarA("");
    setSbarR("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [encounter.id]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [enc.turns.length]);

  useEffect(() => {
    void loadCatalog().then((cat) => setAtlas(cat.find((s) => s.id === truth.seededDdxId) ?? matchTopicToDdx(truth.chiefComplaint, cat, 3).find((m) => m.kind === "complaint")?.schema));
  }, [truth.seededDdxId, truth.chiefComplaint]);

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
    const saved = await runWardTurnInBackground(encRef.current.id, kind, t);
    if (saved) {
      encRef.current = saved;
      setEnc(saved);
      onChange(saved);
    }
  };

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

  const submitSbar = async () => {
    if (busy) return;
    const parts = [
      sbarS.trim() ? `S (Situation): ${sbarS.trim()}` : "",
      sbarB.trim() ? `B (Background): ${sbarB.trim()}` : "",
      sbarA.trim() ? `A (Assessment): ${sbarA.trim()}` : "",
      sbarR.trim() ? `R (Recommendation/Ask): ${sbarR.trim()}` : "",
    ].filter(Boolean);
    if (!parts.length) return;
    setSbarOpen(false);
    setSbarS("");
    setSbarB("");
    setSbarA("");
    setSbarR("");
    await aiTurn("escalate", `SBAR Escalation — ${parts.join(" | ")}`);
  };

  const autofillSbarVitals = () => {
    if (!liveVitals) return;
    const vitalsStr = `HR ${liveVitals.hr}, BP ${liveVitals.bp}, RR ${liveVitals.rr}, SpO₂ ${liveVitals.spo2}%${liveVitals.o2 ? " on O₂" : " on RA"}, T ${liveVitals.temp}°C${liveNews2 ? ` (NEWS2 ${liveNews2.score})` : ""}`;
    setSbarS((prev) => prev.trim() || `${truth.age}${truth.sex} in ${truth.setting} with ${truth.chiefComplaint}.`);
    setSbarA((prev) => (prev.trim() ? `${prev.trim()} | Obs: ${vitalsStr}` : `Current obs: ${vitalsStr}.`));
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

  const handleWarmupSubmit = async () => {
    const next = submitTriageWarmup(encRef.current, warmupQs);
    if (next !== encRef.current) {
      await save(next);
      flashToast("Top 3 opening questions locked — compared with attending at debrief!");
    } else {
      setWarmupSkipped(true);
    }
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

  const handleMedRec = async (med: string, decision: MedRecDecision) => {
    if (busy) return;
    if (decision === "adjust") {
      // Open the inline dose/regimen adjustment composer so the user can specify the actual change!
      const existing = medRecMap.get(med.toLowerCase());
      setMedAdjustOrders((prev) => ({
        ...prev,
        [med]: prev[med] ?? existing?.adjustedOrder ?? "",
      }));
      setAdjustingMed((cur) => (cur === med ? null : med));
      return;
    }
    if (adjustingMed === med) setAdjustingMed(null);
    const note = medNotes[med];
    await save(setMedRecDecision(encRef.current, med, decision, note));
  };

  const handleSaveMedAdjust = async (med: string) => {
    if (busy) return;
    const adj = (medAdjustOrders[med] ?? "").trim();
    const note = medNotes[med];
    if (!adj) return;
    await save(setMedRecDecision(encRef.current, med, "adjust", note, adj));
    setAdjustingMed(null);
    flashToast(`Adjusted ${med} → ${adj}`);
  };

  const handleClearMedRec = async (med: string) => {
    if (busy) return;
    if (adjustingMed === med) setAdjustingMed(null);
    await save(clearMedRecDecision(encRef.current, med));
  };

  const handleMedNoteBlur = async (med: string) => {
    const raw = medNotes[med];
    if (raw === undefined) return;
    const updated = updateMedRecNote(encRef.current, med, raw);
    if (updated !== encRef.current) await save(updated);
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
    const lowerTurns = enc.turns.filter((t) => t.kind === "ask").map((t) => t.input.toLowerCase());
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

  const kardexMeds = useMemo(() => normalizeMedList(truth.meds, truth.history), [truth.meds, truth.history]);

  const medRecMap = useMemo(() => {
    const m = new Map<string, { decision: MedRecDecision; adjustedOrder?: string; note?: string }>();
    for (const entry of enc.medRec ?? []) {
      if (/^\[object\s+object\]$/i.test(entry.med)) continue;
      m.set(entry.med.toLowerCase(), {
        decision: entry.decision,
        adjustedOrder: entry.adjustedOrder,
        note: entry.note,
      });
    }
    return m;
  }, [enc.medRec]);

  const safeCaseLabel = enc.blindedTopic && !done ? truth.chiefComplaint || "Blinded Ward Case" : truth.title;

  const saveTurnAsNote = async (t: WardTurn) => {
    await createNote({
      title: `Ward (${safeCaseLabel}): ${t.input.slice(0, 60)}`,
      text: `**${t.kind.toUpperCase()} (${fmtClock(t.atMin, enc.mode)}):** ${t.input}\n\n${t.reply}${t.safety ? `\n\n> ⚠ Safety note: ${t.safety}` : ""}`,
      source: "ward",
      system: enc.system,
      topic: enc.blindedTopic && !done ? truth.chiefComplaint : enc.topic,
      questionId: enc.questionId,
    });
    setSavedTurns((m) => ({ ...m, [t.id]: true }));
    flashToast("Saved turn to Notes");
  };

  const saveDebrief = async () => {
    if (!enc.evaluation) return;
    await createNote({
      title: `Ward: ${truth.title}`,
      text: `**Diagnosis:** ${truth.diagnosis}${truth.secondaryDiagnosis ? ` → **${truth.secondaryDiagnosis}**` : ""}\n\n${enc.evaluation.debrief}\n\n${(truth.teachingPoints ?? []).map((t) => `- ${t}`).join("\n")}`,
      source: "ward",
      system: enc.system,
      topic: enc.topic,
      questionId: enc.questionId,
      starred: true,
    });
    flashToast("Debrief saved to Notes (Ward)");
  };

  const makeCards = async () => {
    const cards = selectedCards;
    if (!cards.length) {
      flashToast("No teaching pearls to extract — use “+ Add my insight / pearl” below");
      return;
    }
    const made = await addFlashcards(
      cards.map((c) => withoutKey(c, "gapKind")),
      { topic: truth.diagnosis || enc.topic, system: enc.system, questionId: enc.questionId, deck, sourceType:"ward",parentSourceId:enc.id },
    );
    const deckMeta = FLASHCARD_DECKS.find((d) => d.id === deck);
    flashToast(`Added ${made.length} gap-targeted card(s) to ${deckMeta?.label ?? "Review"}`);
  };

  const saveCustomInsight = async (alsoNote: boolean) => {
    const front = insightFront.trim();
    const back = insightBack.trim();
    if (!front || !back) return;
    const deckMeta = FLASHCARD_DECKS.find((d) => d.id === insightDeck);
    if (alsoNote) {
      await createNote({
        title: front.slice(0, 75),
        text: `**${front}**\n\n${back}`,
        source: insightDeck === "my_insights" ? "insight" : "ward",
        system: enc.system,
        topic: enc.topic,
        questionId: enc.questionId,
        starred: true,
      });
    }
    await addFlashcards(
      [{ front, back, tier: "key_fact", deck: insightDeck, context: `Ward insight · ${truth.title}` }],
      { topic: enc.topic, system: enc.system, questionId: enc.questionId, deck: insightDeck },
    );
    setInsightFront("");
    setInsightBack("");
    setInsightOpen(false);
    flashToast(`Saved to ${deckMeta?.label ?? "Review"}${alsoNote ? " & Notes" : ""}`);
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className={`${card} flex flex-wrap items-center gap-2.5 px-4 py-3`}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-app-muted">
            <span>{truth.setting}</span>
            {enc.blindedTopic && !done && (
              <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                Blinded case
              </span>
            )}
          </div>
          <div className="text-lg font-bold">
            {truth.age}
            {truth.sex} · {truth.chiefComplaint || "New admission"}
          </div>
        </div>
        <span className="rounded bg-app-bg px-2 py-1 font-mono text-sm tabular-nums">{fmtClock(enc.clockMin, enc.mode)}</span>
        {liveVitals && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded bg-app-bg px-2 py-1 tabular-nums">HR {liveVitals.hr}</span>
            <span className="rounded bg-app-bg px-2 py-1 tabular-nums">BP {liveVitals.bp}</span>
            <span className="rounded bg-app-bg px-2 py-1 tabular-nums">RR {liveVitals.rr}</span>
            <span className="rounded bg-app-bg px-2 py-1 tabular-nums">
              SpO₂ {liveVitals.spo2}%{liveVitals.o2 ? " (O₂)" : ""}
            </span>
            <span className="rounded bg-app-bg px-2 py-1 tabular-nums">T {liveVitals.temp}°C</span>
            {liveVitals.gcs != null && <span className="rounded bg-app-bg px-2 py-1 tabular-nums">GCS {liveVitals.gcs}</span>}
            {liveNews2 && (
              <span className={`rounded px-2 py-1 font-semibold tabular-nums ${news2BadgeClass(liveNews2.risk)}`} title={`UK RCP NEWS2 (${liveNews2.risk} clinical risk) · MEWS ${liveMews}`}>
                NEWS2 {liveNews2.score} · MEWS {liveMews}
              </span>
            )}
          </div>
        )}
        <span className="flex-1" />
        {!done && !speedQuota.active && (
          <button
            type="button"
            onClick={() => void toggleReasoningGate()}
            title="Reasoning Mode pauses before unlocking lab orders until you commit a 3-tier Pre-Test DDx"
            className={`rounded border px-2 py-1 text-xs font-medium transition ${
              enc.reasoningGateEnabled !== false
                ? "border-app-accent/50 bg-app-accent-soft text-app-accent"
                : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
            }`}
          >
            DDx Gate: {enc.reasoningGateEnabled !== false ? "ON" : "OFF"}
          </button>
        )}
        <GuidelineStyleToggle compact />
        <div className="inline-flex overflow-hidden rounded border border-app-border text-xs" role="radiogroup" aria-label="Lab unit system">
          {(["us", "uk"] as const).map((u) => (
            <button
              key={u}
              type="button"
              role="radio"
              aria-checked={units === u}
              onClick={() => setLabUnits(u)}
              className={`px-2 py-1 font-medium ${units === u ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
              title={u === "uk" ? "UK / SI reference ranges (mmol/L, g/L, µmol/L, kPa)" : "US / Conventional reference ranges (mg/dL, g/dL, mmHg)"}
            >
              {u === "uk" ? "UK (SI)" : "US"}
            </button>
          ))}
        </div>
        <button type="button" className={btn.secondary} onClick={() => setLabsOpen(true)} title="Reference ranges & US ↔ UK converter">
          Labs
        </button>
        <span className="rounded bg-app-accent-soft px-2 py-1 text-xs font-semibold text-app-accent">
          {enc.mode === "trajectory_48h" ? "⏱ 48h call shift" : enc.mode === "speed_hx" ? "Speed Hx Drill" : "Encounter"}
        </span>
        <span className="rounded bg-app-bg px-2 py-1 text-xs">{enc.blindModifier && !done ? "Realistic (twist hidden)" : MODIFIER_LABEL[enc.modifier]}</span>
        <button type="button" className={btn.secondary} onClick={onExit} title="Exit back to Ward Hub to view all encounters or start a fresh case">
          ← All encounters
        </button>
      </div>

      {/* Feature #12: 2-Min History-Only Speed Drill HUD */}
      {!done && speedQuota.active && (
        <div className={`${card} flex flex-wrap items-center justify-between gap-2 border-amber-500/40 bg-amber-500/[0.06] px-4 py-2 text-xs`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-amber-800 dark:text-amber-300">2-Min History-Only Speed Drill</span>
            <span className="rounded bg-app-surface px-2 py-0.5 font-semibold tabular-nums">
              Hx left: {speedQuota.askLeft}/{speedQuota.askMax}
            </span>
            <span className="rounded bg-app-surface px-2 py-0.5 font-semibold tabular-nums">
              Exam left: {speedQuota.examLeft}/{speedQuota.examMax}
            </span>
            <span className="text-app-muted">No labs allowed — split the differential at the bedside!</span>
          </div>
          {speedQuota.complete && (
            <button type="button" className={`${btn.primary} py-1 text-xs`} onClick={() => jumpToTab("commit")}>
              Quota done → Commit 3-tier DDx
            </button>
          )}
        </div>
      )}

      {done&&<DecisionReview e={enc} save={save}/>}
      {!done&&!speedQuota.active&&<div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 rounded-xl border border-app-border bg-app-surface p-1 text-xs shadow-sm [&_button]:min-h-11">
      <span className="px-2">+{enc.clockMin} min · {pending.length} pending · {liveNews2?.risk}</span>
      {[5,15,30].map(n=><button type="button" className={btn.ghost} key={n} disabled={!!busy} onClick={()=>void wait(n)}>+{n}m</button>)}
      {nextEvent!=null?<button type="button" className={btn.primary} disabled={!!busy} onClick={()=>void wait(nextEvent)}>Next event · {fmtDuration(nextEvent)}</button>:<button type="button" className={btn.ghost} onClick={()=>jumpToTab("commit")}>No events · conclude</button>}
      <button type="button" className={btn.ghost} onClick={()=>jumpToTab("team")}>I’m stuck / handover</button>
      {looping(enc.turns)&&enc.style!=="Hands-off"&&<span role="status">Revisiting a decision? Review results or discuss your plan with the registrar.</span>}
      </div>}
      {/* Interactive Clinical Workflow Strip */}
      {!done && (
        <nav className={`${card} flex flex-wrap items-center gap-1.5 px-3 py-2 text-xs`} aria-label="Encounter workflow steps">
          <span className="mr-1 font-semibold uppercase tracking-wide text-app-muted">Workup:</span>
          {(speedQuota.active
            ? [
                { id: "ask" as Tab, label: `1. History (${speedQuota.askUsed}/${speedQuota.askMax})`, count: askCount, alert: 0 },
                { id: "examine" as Tab, label: `2. Examine (${speedQuota.examUsed}/${speedQuota.examMax})`, count: examCount, alert: 0 },
                { id: "commit" as Tab, label: "3. Commit & Debrief", count: 0, alert: speedQuota.complete ? 1 : 0 },
              ]
            : [
                { id: "ask" as Tab, label: "1. History", count: askCount, alert: 0 },
                { id: "examine" as Tab, label: "2. Examine", count: examCount, alert: 0 },
                { id: "order" as Tab, label: gate.gated && !gate.unlocked ? "3. Order Tests (Gated)" : "3. Order Tests", count: enc.orders.length, alert: pending.length + unreadExhibits.length },
                { id: "treat" as Tab, label: "4. Treat & Meds", count: treatCount, alert: 0 },
                { id: "commit" as Tab, label: "5. Commit & Debrief", count: 0, alert: 0 },
              ]
          ).map((step) => {
            const activeStep = tab === step.id;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => jumpToTab(step.id)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium transition ${
                  activeStep
                    ? "border-app-accent bg-app-accent text-white"
                    : step.count > 0
                      ? "border-app-good/40 bg-app-good-soft/60 text-app-text hover:border-app-accent"
                      : "border-app-border bg-app-bg text-app-text hover:border-app-accent hover:text-app-accent"
                }`}
              >
                <span>{step.label}</span>
                {step.count > 0 && !speedQuota.active && (
                  <span className={`rounded-full px-1.5 text-[10px] font-bold ${activeStep ? "bg-white/20 text-white" : "bg-app-surface text-app-good"}`}>
                    {step.count}
                  </span>
                )}
                {step.alert ? (
                  <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white" title="Attention needed">
                    {step.alert}
                  </span>
                ) : null}
              </button>
            );
          })}
          {!speedQuota.active && pending.length > 0 && nextEvent != null && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void wait(nextEvent)}
              className="ml-auto rounded-full bg-amber-500 px-2.5 py-1 font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
              title="Advance the ward clock to receive pending lab/imaging results"
            >
              ⏱ Get pending results ({fmtDuration(nextEvent)})
            </button>
          )}
        </nav>
      )}

      <div className="grid gap-3 lg:grid-cols-[1fr_1.4fr_1fr] [&>*]:min-w-0">
        {/* Chart */}
        <section className={`${card} space-y-3 p-4 text-sm`} aria-label="Chart">
          <div>
            <div className="mb-1 text-xs font-bold uppercase tracking-wide text-app-muted">Handover</div>
            <p>{truth.handoff}</p>
          </div>

          {/* Live Vitals + NEWS2 / MEWS Trend Flowsheet */}
          {vitalsLog.length > 0 && (
            <div>
              <div className="mb-1 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-app-muted">
                <span>Vitals &amp; Early Warning Flowsheet</span>
                <span>{vitalsLog.length} obs</span>
              </div>
              <div className="overflow-x-auto rounded border border-app-border">
                <table className="w-full min-w-[280px] border-collapse text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-app-border bg-app-bg text-left text-[10px] uppercase text-app-muted">
                      <th className="px-1.5 py-1">Time</th>
                      <th className="px-1 py-1">HR</th>
                      <th className="px-1 py-1">BP</th>
                      <th className="px-1 py-1">RR</th>
                      <th className="px-1 py-1">SpO₂</th>
                      <th className="px-1 py-1">T</th>
                      <th className="px-1.5 py-1 text-right">N2/M</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-app-border/60">
                    {vitalsLog.slice(-6).map((v, idx) => {
                      const n2 = computeNews2(v);
                      return (
                        <tr key={`${v.atMin}-${idx}`} title={v.note || undefined}>
                          <td className="px-1.5 py-1 font-medium whitespace-nowrap">
                            {fmtClock(v.atMin, enc.mode)}
                            {v.note ? <div className="max-w-[78px] truncate text-[9px] font-normal text-app-muted">{v.note}</div> : null}
                          </td>
                          <td className="px-1 py-1">{v.hr}</td>
                          <td className="px-1 py-1 whitespace-nowrap">{v.bp}</td>
                          <td className="px-1 py-1">{v.rr}</td>
                          <td className="px-1 py-1">
                            {v.spo2}%{v.o2 ? "⁺" : ""}
                          </td>
                          <td className="px-1 py-1">{v.temp}</td>
                          <td className="px-1.5 py-1 text-right whitespace-nowrap">
                            <span className={`rounded px-1 py-0.5 font-bold ${news2BadgeClass(n2.risk)}`}>{v.news2}</span>
                            <span className="ml-0.5 text-app-muted">/{v.mews}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Feature #8: Live Illness Script Builder */}
          <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wide text-app-muted">
              <span>Live Illness Script</span>
              <span className="font-normal normal-case">{illnessScript.qualifiers.length} qualifiers</span>
            </div>
            {illnessScript.qualifiers.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {illnessScript.qualifiers.map((q) => (
                  <span key={q} className="rounded-full bg-app-accent-soft px-2 py-0.5 text-[10px] font-semibold text-app-accent">
                    {q}
                  </span>
                ))}
              </div>
            )}
            {(
              [
                ["Tempo & Onset", illnessScript.tempoAndOnset],
                ["Key Positives", illnessScript.keyPositives],
                ["Pertinent Negatives", illnessScript.pertinentNegatives],
                ["Risks & Background", illnessScript.risksAndBackground],
                ["Exam & Key Results", illnessScript.examAndVitals],
              ] as [string, string[]][]
            ).every(([, list]) => list.length === 0) ? (
              <p className="text-xs text-app-muted">Take a history and examine the patient — facts auto-organize into an illness script here.</p>
            ) : (
              <div className="space-y-1.5 text-xs">
                {(
                  [
                    ["Tempo & Onset", illnessScript.tempoAndOnset],
                    ["Key Positives", illnessScript.keyPositives],
                    ["Pertinent Negatives", illnessScript.pertinentNegatives],
                    ["Risks & Background", illnessScript.risksAndBackground],
                    ["Exam & Key Results", illnessScript.examAndVitals],
                  ] as [string, string[]][]
                )
                  .filter(([, list]) => list.length > 0)
                  .map(([label, list]) => (
                    <div key={label}>
                      <div className="text-[10px] font-bold uppercase tracking-wide text-app-muted">{label}</div>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {list.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {!speedQuota.active && (
          <div>
            <div className="mb-1 flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide text-app-muted">
              <span>Results &amp; Bedside Exhibits</span>
              {!done && (
                <button type="button" onClick={() => jumpToTab("order")} className="text-[11px] font-semibold normal-case text-app-accent hover:underline">
                  + Order test
                </button>
              )}
            </div>
            {results.length === 0 && unreadExhibits.length === 0 && pending.length === 0 && (
              <div className="space-y-1.5">
                <p className="text-xs text-app-muted">Nothing ordered yet.</p>
                {!done && (
                  <button type="button" className={`${btn.secondary} text-xs`} onClick={() => jumpToTab("order")}>
                    Order labs / ECG / imaging →
                  </button>
                )}
              </div>
            )}
            <ul className="space-y-2">
              {/* Unread bedside exhibits awaiting formal report */}
              {unreadExhibits.map((o) => (
                <li key={o.id} className="rounded-lg border border-sky-500/40 bg-sky-500/[0.06] p-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-bold">{o.label} — Raw Bedside Exhibit</span>
                    <span className="text-[10px] text-app-muted">Formal report due {fmtClock(o.formalReadyAtMin!, enc.mode)}</span>
                  </div>
                  {o.hypothesis && <div className="mt-0.5 text-[10px] font-medium text-app-accent">Ruling in/out: {o.hypothesis}</div>}
                  {o.exhibitCaption && <p className="mt-0.5 text-[11px] text-app-muted">{o.exhibitCaption}</p>}
                  <BedsideExhibitVisual
                    order={o}
                    submitRead={o.studentRead?undefined:s=>void save(saveOrderStudentRead(encRef.current,o.id,s))}
                    truth={truth}
                    onImageLoaded={(oid, url) => void cacheExhibitImage(oid, url)}
                    onOpenEcg={setInspectEcgOrderId}
                  />
                  <ImagingGuide order={o} released={false}/>
                  {o.studentRead ? (
                    <div className="mt-1.5 rounded bg-app-surface px-2 py-1 text-[11px]">
                      <strong>Your bedside read:</strong> {o.studentRead}
                    </div>
                  ) : (
                    <form
                      className="mt-1.5 flex gap-1.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveRead(o.id);
                      }}
                    >
                      <input
                        className="min-w-0 flex-1 rounded border border-app-border bg-app-surface px-2 py-1 text-xs"
                        placeholder="Your 1-line bedside read (e.g. Anterior STEMI V2-V4 / RLL consolidation)…"
                        value={readDrafts[o.id] ?? ""}
                        onChange={(e) => setReadDrafts((d) => ({ ...d, [o.id]: e.target.value }))}
                      />
                      <button type="submit" className="shrink-0 rounded bg-app-accent px-2 py-1 text-xs font-medium text-white disabled:opacity-50" disabled={!(readDrafts[o.id] ?? "").trim()}>
                        Save read
                      </button>
                    </form>
                  )}
                </li>
              ))}

              {/* Ready formal results */}
              {results.map((o) => (
                <li key={o.id} className={`rounded px-2 py-1.5 text-xs ${o.abnormal ? "bg-red-500/10" : "bg-app-bg"}`}>
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold">
                        {o.label}
                        {o.repeatNumber && o.repeatNumber > 1 ? ` (#${o.repeatNumber})` : ""}:
                      </span>{" "}
                      {reportKind(o.label)?<div className="mt-1 rounded-lg border border-app-border bg-app-surface p-3 text-sm [overflow-wrap:anywhere]">
                        <b>{reportKind(o.label)} · Simulated report</b>
                        {missingReport(o)?<><p>No detailed report saved.</p>{!done&&<button type="button" disabled={!!busy} className={btn.secondary+" mt-2"} onClick={()=>void fillReport(o)}>Generate baseline report · 1 AI call</button>}</>:
                         <><p className="mt-2 whitespace-pre-line tabular-nums">{o.result?.replace(/;\s*|\s+(?=Impression:)/gi,"\n")}</p>
                         <p className="mt-2 text-xs text-app-muted">{o.exhibitKind==="abg"||/blood gas/i.test(o.label)?"What is the primary disturbance? Is compensation appropriate?":"Which finding changes your differential?"}</p></>}
                       </div>:o.result}
                      {o.hypothesis && <div className="mt-0.5 text-[10px] font-medium text-app-muted">Hypothesis: {o.hypothesis}</div>}
                      {o.trendNote && <div className="mt-0.5 text-[10px] font-semibold text-app-accent">Trend: {o.trendNote}</div>}
                    </div>
                    {!done && isSerializableOrder(o.label) && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => void order(o.label)}
                        className="shrink-0 rounded border border-app-border bg-app-surface px-1.5 py-0.5 text-[10px] font-semibold text-app-accent hover:bg-app-accent hover:text-white disabled:opacity-50"
                        title={`Order serial repeat ${o.label} to track response to treatment`}
                      >
                        ↻ Repeat
                      </button>
                    )}
                  </div>
                  {o.studentRead && (
                    <div className="mt-1 rounded bg-app-surface/70 px-1.5 py-0.5 text-[11px] text-app-muted">
                      <strong>Your bedside read:</strong> {o.studentRead}
                    </div>
                  )}
                  <ImagingGuide order={o} released diagnosis={done?truth.diagnosis:undefined}/>
                  {(o.exhibitGraphSpec || o.exhibitDataUrl) && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[10px] font-semibold text-app-accent">View bedside exhibit</summary>
                      <BedsideExhibitVisual
                        order={o}
                        truth={truth}
                        onImageLoaded={(oid, url) => void cacheExhibitImage(oid, url)}
                        onOpenEcg={setInspectEcgOrderId}
                      />
                    </details>
                  )}
                </li>
              ))}

              {pending.map((o) => (
                <li key={o.id} className="rounded bg-app-bg px-2 py-1 text-xs text-app-muted">
                  ⏳ {o.label}{o.hypothesis ? ` (${o.hypothesis})` : ""} — due {fmtClock(o.exhibitReadyAtMin ?? o.readyAtMin, enc.mode)}
                </li>
              ))}
            </ul>
            {!done && pending.length > 0 && nextEvent != null && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void wait(nextEvent)}
                className="mt-2 w-full rounded-md bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
              >
                ⏱ Fast-forward {fmtDuration(nextEvent)} to receive results
              </button>
            )}
          </div>
          )}
        </section>

        {/* Transcript + actions */}
        <section className={`${card} flex min-h-[520px] flex-col`} aria-label="Encounter">
          <div ref={logRef} className="thin-scroll max-h-[55vh] flex-1 space-y-2 overflow-y-auto p-4 text-sm">
            {/* Feature #14: Optional 30s "First 3 Questions" Triage Warm-Up */}
            {showWarmup && (
              <div className="rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-app-text">⏱ 30-Second Triage Warm-Up (Optional)</span>
                    <span className="ml-1.5 text-app-muted">Before clicking anything, what are your top 3 opening history questions?</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {warmupActive ? (
                      <span className={`rounded px-1.5 py-0.5 font-mono font-bold tabular-nums ${warmupSec <= 10 ? "bg-red-500/20 text-red-700" : "bg-app-surface text-app-accent"}`}>
                        {warmupSec}s
                      </span>
                    ) : (
                      <button type="button" className={`${btn.secondary} py-0.5 text-[11px]`} onClick={() => setWarmupActive(true)}>
                        Start 30s timer
                      </button>
                    )}
                    <button type="button" className="text-[11px] text-app-muted hover:underline" onClick={() => setWarmupSkipped(true)}>
                      Skip
                    </button>
                  </div>
                </div>
                {warmupActive && (
                  <div className="space-y-1.5">
                    {[0, 1, 2].map((i) => (
                      <input
                        key={i}
                        className={`${input} py-1 text-xs`}
                        value={warmupQs[i]}
                        onChange={(e) =>
                          setWarmupQs((prev) => {
                            const next: [string, string, string] = [...prev] as [string, string, string];
                            next[i] = e.target.value;
                            return next;
                          })
                        }
                        placeholder={`Opening question #${i + 1} (e.g. onset/character, red-flag screen, key risk factor)…`}
                      />
                    ))}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={`${btn.primary} py-1 text-xs`}
                        disabled={!warmupQs.some((q) => q.trim())}
                        onClick={() => void handleWarmupSubmit()}
                      >
                        Lock my top 3 (compare at debrief)
                      </button>
                      <button type="button" className={`${btn.ghost} py-1 text-xs`} onClick={() => setWarmupSkipped(true)}>
                        Skip warm-up
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {patient.controls}
            {enc.turns.length === 0 && !done && (
              <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/40 p-3 text-xs space-y-2">
                <div className="font-semibold text-app-text">You&apos;re the on-call doctor — work up this patient step by step</div>
                <p className="text-app-muted">
                  Use the tabs below (or the Workup bar above) to <strong>Ask</strong> focused history, <strong>Examine</strong> systems,{" "}
                  {!speedQuota.active ? (
                    <>
                      <strong>Order</strong> labs/ECG/imaging, <strong>Treat &amp; reconcile home meds</strong>, advance the <strong>Clock</strong> for results, and{" "}
                    </>
                  ) : null}
                  <strong>Commit &amp; debrief</strong> when ready.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void aiTurn("ask", ASK_CHIPS[0])}>
                    Ask what brought them in
                  </button>
                  <button type="button" className={btn.secondary} onClick={() => jumpToTab("examine")}>
                    Examine patient
                  </button>
                  {!speedQuota.active && (
                    <button type="button" className={btn.primary} onClick={() => jumpToTab("order")}>
                      Order labs / ECG / CXR
                    </button>
                  )}
                </div>
              </div>
            )}
            {enc.turns.map((t) => {
              const sig = done ? turnSignals[t.id] : undefined;
              return (
                <div key={t.id} className={t.kind === "system" ? "rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2" : "group"}>
                  {t.kind !== "system" && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-app-muted">
                      <span className="min-w-0 flex-1">
                        {fmtClock(t.atMin, enc.mode)} ·{" "}
                        {t.kind === "ask"
                          ? "You ask"
                          : t.kind === "examine"
                            ? "You examine"
                            : t.kind === "order"
                              ? "You order"
                              : t.kind === "treat"
                                ? "You give / do"
                                : t.kind === "escalate"
                                  ? "SBAR Escalation"
                                  : t.kind === "medrec"
                                    ? "Kardex Med Rec"
                                    : t.kind === "advance"
                                      ? "⏱"
                                      : t.kind}
                        : <span className="font-medium text-app-text">{t.input}</span>
                      </span>
                      {/* Feature #11: Turn-by-Turn Signal-to-Noise Badge in Debrief */}
                      {sig && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${SIGNAL_BADGE[sig.signal].cls}`}
                          title={sig.reason || undefined}
                        >
                          {SIGNAL_BADGE[sig.signal].label}
                        </span>
                      )}
                      {t.kind !== "advance" && (
                        <button
                          type="button"
                          onClick={() => void saveTurnAsNote(t)}
                          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-app-muted opacity-70 hover:bg-app-bg hover:text-app-accent hover:opacity-100"
                          title="Save this clinical clue to Notes"
                        >
                          {savedTurns[t.id] ? "★ Saved" : "☆ Note"}
                        </button>
                      )}
                    </div>
                  )}
                  {t.kind==="ask"?patient.reply(t.reply):<div className="whitespace-pre-line">{t.reply}</div>}
                  {sig?.reason && <div className="mt-0.5 text-[11px] italic text-app-muted">↳ {sig.reason}</div>}
                  {t.safety && <div className="mt-1 rounded bg-amber-500/15 px-2 py-1 text-xs text-amber-700">⚠ {t.safety}</div>}
                </div>
              );
            })}
            {busy && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-app-accent/30 bg-app-accent-soft/50 px-3 py-2 text-xs text-app-accent">
                <span className="animate-pulse font-medium">{busy} (keeps running if you switch tabs)</span>
                <button type="button" className="rounded border border-app-accent/40 px-2 py-0.5 text-[11px] font-semibold hover:bg-app-accent hover:text-white" onClick={() => abortWardEncounterRequest(enc.id)}>
                  Stop
                </button>
              </div>
            )}
          </div>

          {!done && (
            <div ref={actionBarRef} className="border-t border-app-border p-3">
              <div className="mb-2 flex flex-wrap items-center gap-1" role="tablist">
                {(speedQuota.active
                  ? ([
                      ["ask", `Ask (${speedQuota.askLeft} left)`],
                      ["examine", `Examine (${speedQuota.examLeft} left)`],
                      ["commit", "Commit & debrief"],
                    ] as [Tab, string][])
                  : ([
                      ["ask", "Ask"],["team","Registrar"],
                      ["examine", "Examine"],
                      ["order", gate.gated && !gate.unlocked ? "Order (Gated)" : "Order"],
                      ["treat", "Treat / do"],
                      ["clock", "⏱ Clock"],
                      ["commit", "Commit & debrief"],
                    ] as [Tab, string][])
                ).map(([id, l]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    onClick={() => {
                      setTab(id);
                      setText("");
                    }}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${tab === id ? "bg-app-accent text-white" : "bg-app-bg text-app-muted hover:text-app-text"}`}
                  >
                    {l}
                  </button>
                ))}
                {/* Feature #10: Mid-case Registrar Huddle Socratic nudge */}
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void requestHuddle()}
                  title="Ask the senior registrar for one brief Socratic bedside nudge without revealing the diagnosis"
                  className="ml-auto rounded border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-500/20 disabled:opacity-50 dark:text-violet-300"
                >
                  Registrar Huddle{enc.huddleHints?.length ? ` (${enc.huddleHints.length})` : ""}
                </button>
              </div>
              {tab==="team"&&<Team e={enc} save={save} busy={!!busy} escalate={s=>void aiTurn("escalate",s)}/>}
              {tab==="ask"&&<Dictate set={setText}/>}
              {(tab === "ask" || tab === "treat") && (
                <div className="space-y-2">
                  {tab === "ask" && (
                    <div className="rounded-lg border border-app-border/70 bg-app-bg/50 p-2 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-semibold text-app-muted">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="uppercase tracking-wide">
                            {hxStyle === "free_recall" ? "History interview (Free recall)" : "Systems review (Guided)"}
                          </span>
                          <div className="inline-flex overflow-hidden rounded border border-app-border text-[10px] font-medium" role="group" aria-label="History mode">
                            <button
                              type="button"
                              onClick={() => void setEncounterHxStyle("free_recall")}
                              className={`px-1.5 py-0.5 ${hxStyle === "free_recall" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
                              title="Hide pre-written ROS and question buttons so you formulate questions yourself"
                            >
                              Think for yourself
                            </button>
                            <button
                              type="button"
                              onClick={() => void setEncounterHxStyle("guided")}
                              className={`px-1.5 py-0.5 ${hxStyle === "guided" ? "bg-app-accent text-white" : "bg-app-surface text-app-muted hover:text-app-text"}`}
                              title="Show clickable Systems Review & quick history prompts"
                            >
                              Guided ROS
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => void setEncounterNoisyPatient(!noisyPatient)}
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                              noisyPatient
                                ? "border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                            }`}
                            title="When ON, the patient weaves in realistic irrelevant tangents, vague descriptions, and erroneous lay theories you must filter out"
                          >
                            {noisyPatient ? "✓ Noisy patient (tangents ON)" : "Noisy patient: Off"}
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          {/* Feature #6: Optional Key Hx Domains teaching hint (zero spoilers) */}
                          {(truth.hxFramework?.length ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => setHxHintOpen((v) => !v)}
                              className="rounded border border-app-accent/40 bg-app-accent-soft/60 px-1.5 py-0.5 text-[10px] font-semibold normal-case text-app-accent hover:bg-app-accent hover:text-white"
                            >
                              {hxHintOpen ? "Hide Key Hx Domains" : "Key Hx Domains"}
                            </button>
                          )}
                          {hxStyle === "guided" && (
                            <span className="uppercase tracking-wide">
                              {coveredSystems.size}/{ROS_SYSTEMS.length} systems touched
                            </span>
                          )}
                        </div>
                      </div>
                      {hxHintOpen && (truth.hxFramework?.length ?? 0) > 0 && (
                        <div className="rounded border border-app-accent/30 bg-app-surface px-2.5 py-1.5 text-[11px] space-y-1">
                          <div className="font-semibold text-app-accent">High-yield domains to explore for {truth.chiefComplaint || "this complaint"} (no answers spoiled):</div>
                          <div className="flex flex-wrap gap-1">
                            {truth.hxFramework!.map((d) => (
                              <span key={d.domain} className="rounded-full border border-app-border bg-app-bg px-2 py-0.5 font-medium text-app-text">
                                {d.domain}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {hxStyle === "free_recall" ? (
                        <p className="text-[11px] text-app-muted">
                          Pre-written ROS &amp; question chips are hidden — recall your own opening question, SOCRATES/tempo, red flags, systems review, PMH, regular meds, allergies &amp; social history.
                          {noisyPatient ? " Noisy patient is ON: expect irrelevant tangents and wrong home theories mixed in." : ""}
                        </p>
                      ) : (
                        <>
                          <div className="flex flex-wrap gap-1">
                            {ROS_SYSTEMS.map((sys) => {
                              const selected = activeRosGroup === sys.id;
                              const touchedCount = sys.questions.filter((q) => askedRosQ.has(q.id)).length;
                              const allDone = touchedCount === sys.questions.length;
                              return (
                                <button
                                  key={sys.id}
                                  type="button"
                                  onClick={() => setActiveRosGroup(sys.id)}
                                  className={`rounded-full border px-2 py-0.5 text-xs font-medium transition ${
                                    selected
                                      ? "border-app-accent bg-app-accent text-white"
                                      : allDone
                                        ? "border-app-good/50 bg-app-good-soft text-app-good"
                                        : touchedCount > 0
                                          ? "border-app-accent/40 bg-app-accent-soft/50 text-app-accent"
                                          : "border-app-border bg-app-surface text-app-muted hover:text-app-text"
                                  }`}
                                >
                                  {allDone ? "✓ " : ""}
                                  {sys.label}
                                  {touchedCount > 0 && !allDone ? ` (${touchedCount}/${sys.questions.length})` : ""}
                                </button>
                              );
                            })}
                          </div>
                          {(() => {
                            const sys = ROS_SYSTEMS.find((s) => s.id === activeRosGroup) ?? ROS_SYSTEMS[0];
                            return (
                              <div className="flex flex-wrap items-center gap-1 border-t border-app-border/60 pt-1.5">
                                {sys.questions.map((q) => {
                                  const asked = askedRosQ.has(q.id);
                                  return (
                                    <button
                                      key={q.id}
                                      type="button"
                                      disabled={!!busy || (speedQuota.active && speedQuota.askLeft <= 0)}
                                      onClick={() => void aiTurn("ask", q.prompt)}
                                      title={q.prompt}
                                      className={`rounded-md border px-2 py-0.5 text-xs transition disabled:opacity-50 ${
                                        asked
                                          ? "border-app-good/50 bg-app-good-soft text-app-good"
                                          : "border-app-border bg-app-surface text-app-text hover:border-app-accent hover:text-app-accent"
                                      }`}
                                    >
                                      {asked ? "✓ " : ""}
                                      {q.label}
                                    </button>
                                  );
                                })}
                                <button
                                  type="button"
                                  disabled={!!busy || (speedQuota.active && speedQuota.askLeft <= 0)}
                                  onClick={() => void aiTurn("ask", sys.quickPrompt)}
                                  title={sys.quickPrompt}
                                  className="ml-auto text-[11px] font-medium text-app-muted underline hover:text-app-accent disabled:opacity-50"
                                >
                                  Quick screen
                                </button>
                              </div>
                            );
                          })()}
                        </>
                      )}
                    </div>
                  )}

                  {/* Home Medication Reconciliation Kardex inside Treat tab */}
                  {tab === "treat" && (
                    <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" className="font-semibold text-app-text hover:text-app-accent" onClick={() => setKardexOpen((v) => !v)}>
                          Home Med Reconciliation (Kardex) — {kardexMeds.length} regular med{kardexMeds.length === 1 ? "" : "s"}
                          {kardexMeds.length > 0 ? ` (${kardexMeds.filter((m) => medRecMap.has(m.toLowerCase())).length}/${kardexMeds.length} done)` : ""} {kardexOpen ? "▴" : "▾"}
                        </button>
                        <span className="text-[10px] text-app-muted">Continue · Hold · Adjust dose/route</span>
                      </div>
                      {kardexOpen && (
                        <div className="mt-1.5 space-y-1.5">
                          {kardexMeds.length === 0 ? (
                            <p className="text-[11px] text-app-muted">No regular home medications listed on admission.</p>
                          ) : (
                            kardexMeds.map((med, idx) => {
                              const savedRec = medRecMap.get(med.toLowerCase());
                              const curDec = savedRec?.decision;
                              const isAdjustOpen = adjustingMed === med;
                              const adjDraft = medAdjustOrders[med] ?? savedRec?.adjustedOrder ?? "";
                              return (
                                <div key={`${med}::${idx}`} className="rounded border border-app-border/70 bg-app-surface px-2 py-1.5 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="min-w-0 flex-1 font-medium">{med}</span>
                                    <div className="inline-flex overflow-hidden rounded border border-app-border text-[11px]" role="group" aria-label={`Reconcile ${med}`}>
                                      {(
                                        [
                                          ["continue", "Continue", "bg-emerald-600 text-white"],
                                          ["hold", "Hold", "bg-red-600 text-white"],
                                          ["adjust", "Adjust", "bg-amber-600 text-white"],
                                        ] as [MedRecDecision, string, string][]
                                      ).map(([d, label, activeCls]) => (
                                        <button
                                          key={d}
                                          type="button"
                                          disabled={!!busy}
                                          aria-pressed={curDec === d || (d === "adjust" && isAdjustOpen)}
                                          onClick={() => void handleMedRec(med, d)}
                                          className={`px-2 py-0.5 font-medium transition ${
                                            curDec === d || (d === "adjust" && isAdjustOpen)
                                              ? activeCls
                                              : "bg-app-surface text-app-muted hover:text-app-text"
                                          }`}
                                          title={d === "adjust" ? "Modify dose, route, or frequency (e.g. stress-dose steroid, halve for AKI, PO → IV)" : undefined}
                                        >
                                          {label}
                                        </button>
                                      ))}
                                    </div>
                                    {!isAdjustOpen && (
                                      <input
                                        className="w-full sm:w-40 rounded border border-app-border bg-app-bg/50 px-1.5 py-0.5 text-[11px]"
                                        placeholder="Optional note (e.g. AKI / NBM)"
                                        value={medNotes[med] ?? savedRec?.note ?? ""}
                                        onChange={(e) => setMedNotes((prev) => ({ ...prev, [med]: e.target.value }))}
                                        onBlur={() => void handleMedNoteBlur(med)}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            void handleMedNoteBlur(med);
                                          }
                                        }}
                                      />
                                    )}
                                    {savedRec && (
                                      <button
                                        type="button"
                                        disabled={!!busy}
                                        onClick={() => void handleClearMedRec(med)}
                                        className="rounded px-1.5 py-0.5 text-[11px] text-app-muted hover:bg-app-bg hover:text-app-bad"
                                        title={`Clear decision for ${med}`}
                                        aria-label={`Clear decision for ${med}`}
                                      >
                                        ×
                                      </button>
                                    )}
                                  </div>

                                  {curDec === "adjust" && savedRec?.adjustedOrder && !isAdjustOpen && (
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/35 bg-amber-500/[0.08] px-2 py-1 text-[11px]">
                                      <span>
                                        <strong className="text-amber-800 dark:text-amber-300">Adjusted order:</strong>{" "}
                                        <span className="font-medium text-app-text">{savedRec.adjustedOrder}</span>
                                        {savedRec.note ? <span className="text-app-muted"> — {savedRec.note}</span> : null}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => void handleMedRec(med, "adjust")}
                                        className="text-[11px] font-semibold text-app-accent hover:underline"
                                      >
                                        Edit
                                      </button>
                                    </div>
                                  )}

                                  {isAdjustOpen && (
                                    <div className="space-y-1.5 rounded border border-amber-500/45 bg-amber-500/[0.06] p-2 text-[11px]">
                                      <div className="flex flex-wrap items-center justify-between gap-1">
                                        <span className="font-semibold text-amber-800 dark:text-amber-300">
                                          Specify adjusted dose, route, or frequency for {med}:
                                        </span>
                                      </div>
                                      <div className="flex flex-wrap gap-1">
                                        {[
                                          "Double / stress dose (sick-day steroid)",
                                          "Halve dose (50% reduction)",
                                          "Switch PO → IV equivalent",
                                          "Renal dose-adjust (eGFR)",
                                          "Reduce basal by 20% / VRIII",
                                        ].map((preset) => (
                                          <button
                                            key={preset}
                                            type="button"
                                            onClick={() => setMedAdjustOrders((prev) => ({ ...prev, [med]: preset }))}
                                            className="rounded-full border border-amber-500/40 bg-app-surface px-2 py-0.5 text-[10px] font-medium text-app-text hover:border-amber-600 hover:bg-amber-500/15"
                                          >
                                            {preset}
                                          </button>
                                        ))}
                                      </div>
                                      <div className="grid gap-1.5 sm:grid-cols-2">
                                        <input
                                          className="rounded border border-app-border bg-app-surface px-2 py-1 text-xs"
                                          placeholder="New order (e.g. Hydrocortisone 100 mg IV q6h, or halve to 2.5 mg OD)"
                                          value={adjDraft}
                                          onChange={(e) => setMedAdjustOrders((prev) => ({ ...prev, [med]: e.target.value }))}
                                          onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                              e.preventDefault();
                                              void handleSaveMedAdjust(med);
                                            }
                                          }}
                                        />
                                        <input
                                          className="rounded border border-app-border bg-app-surface px-2 py-1 text-xs"
                                          placeholder="Clinical reason (e.g. adrenal crisis risk, NBM, AKI)"
                                          value={medNotes[med] ?? savedRec?.note ?? ""}
                                          onChange={(e) => setMedNotes((prev) => ({ ...prev, [med]: e.target.value }))}
                                          onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                              e.preventDefault();
                                              void handleSaveMedAdjust(med);
                                            }
                                          }}
                                        />
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={!!busy || !adjDraft.trim()}
                                          onClick={() => void handleSaveMedAdjust(med)}
                                          className="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                                        >
                                          Apply adjustment
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setAdjustingMed(null)}
                                          className="rounded border border-app-border bg-app-surface px-2 py-1 text-xs text-app-muted hover:text-app-text"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {(tab === "treat" || (tab === "ask" && hxStyle === "guided")) && (
                    <div className="flex flex-wrap gap-1">
                      {(tab === "ask" ? ASK_CHIPS : TREAT_CHIPS).map((c) => (
                        <button
                          key={c}
                          type="button"
                          className="rounded-full border border-app-border px-2 py-0.5 text-xs hover:bg-app-bg disabled:opacity-50"
                          disabled={!!busy || (tab === "ask" && speedQuota.active && speedQuota.askLeft <= 0)}
                          onClick={() => void aiTurn(tab, c)}
                        >
                          {c}
                        </button>
                      ))}
                      {tab === "treat" && (
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => setSbarOpen((v) => !v)}
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                            sbarOpen ? "border-red-600 bg-red-600 text-white" : "border-red-500/50 bg-red-500/10 text-red-700 hover:bg-red-500/20"
                          }`}
                        >
                          Escalate (SBAR)
                        </button>
                      )}
                    </div>
                  )}

                  {tab === "treat" && sbarOpen && (
                    <div className="rounded-lg border border-red-500/40 bg-red-500/[0.04] p-2.5 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-red-700">Call Senior Registrar / ICU Fellow (SBAR)</span>
                        <button type="button" className="text-[11px] font-semibold text-app-accent hover:underline" onClick={autofillSbarVitals}>
                          Fill live vitals
                        </button>
                      </div>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        <input className={input} placeholder="S — Situation: who & why you're calling now" value={sbarS} onChange={(e) => setSbarS(e.target.value)} />
                        <input className={input} placeholder="B — Background: relevant PMH, meds, working dx" value={sbarB} onChange={(e) => setSbarB(e.target.value)} />
                        <input className={input} placeholder="A — Assessment: current obs, ECG/VBG, acuity" value={sbarA} onChange={(e) => setSbarA(e.target.value)} />
                        <input className={input} placeholder="R — Recommendation / Ask: ICU review? urgent scan?" value={sbarR} onChange={(e) => setSbarR(e.target.value)} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className={btn.primary}
                          disabled={!!busy || (!sbarS.trim() && !sbarA.trim() && !sbarR.trim())}
                          onClick={() => void submitSbar()}
                        >
                          {busy ? "Working…" : "Send SBAR call"}
                        </button>
                        <button type="button" className={btn.ghost} onClick={() => setSbarOpen(false)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void aiTurn(tab, text);
                    }}
                  >
                    <input
                      className={input}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      disabled={tab === "ask" && speedQuota.active && speedQuota.askLeft <= 0}
                      placeholder={
                        tab === "ask"
                          ? speedQuota.active && speedQuota.askLeft <= 0
                            ? "History quota complete (5/5) — examine or commit your DDx"
                            : hxStyle === "free_recall"
                              ? "Type your own history question (SOCRATES, red flags, ROS, PMH, meds, social)…"
                              : "Ask the patient anything…"
                          : "What do you give or do? (drug, dose, route; procedure)"
                      }
                    />
                    <button type="submit" className={btn.primary} disabled={!!busy || !text.trim() || (tab === "ask" && speedQuota.active && speedQuota.askLeft <= 0)}>
                      {busy ? "…" : tab === "ask" ? "Ask" : "Do it"}
                    </button>
                  </form>
                </div>
              )}
              {tab === "examine" && (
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
              )}
              {tab === "order" && !speedQuota.active && (
                <div className="space-y-2">
                  {/* Feature #3: Pre-Test DDx Gate before unlocking diagnostic orders */}
                  {gate.gated && !gate.unlocked ? (
                    <div className="rounded-xl border border-app-accent/40 bg-app-accent-soft/40 p-3 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-app-text">Pre-Test DDx Gate (Reasoning Mode)</div>
                        <button type="button" className="text-[11px] text-app-muted underline hover:text-app-text" onClick={() => void toggleReasoningGate()}>
                          Turn off gate for this case
                        </button>
                      </div>
                      <p className="text-app-muted">
                        Before ordering labs or imaging, commit your pre-test differential from the bedside story so we can measure how your thinking shifts after results.
                      </p>
                      <div className="grid gap-1.5 sm:grid-cols-3">
                        <input className={`${input} text-xs`} placeholder="#1 Leading diagnosis" value={preLeading} onChange={(e) => setPreLeading(e.target.value)} />
                        <input className={`${input} text-xs`} placeholder="⚑ Top must-not-miss" value={preMnm} onChange={(e) => setPreMnm(e.target.value)} />
                        <input className={`${input} text-xs`} placeholder="Closest mimic" value={preMimic} onChange={(e) => setPreMimic(e.target.value)} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className={btn.primary}
                          disabled={!preLeading.trim() && !preMnm.trim()}
                          onClick={() => void handleLockPreTest()}
                        >
                          Lock Pre-Test DDx &amp; Unlock Orders
                        </button>
                        {gate.turnsCompleted < gate.minTurnsBeforePrompt && (
                          <span className="text-[11px] text-app-muted">Tip: take at least 2 Hx/Exam turns first if you want a sharper pre-test guess.</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Feature #7: Hypothesis-Linked Ordering */}
                      <div className="rounded-lg border border-app-border/70 bg-app-bg/50 p-2 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold text-app-muted">Optional — Ruling in / out hypothesis:</span>
                          {orderHypothesis && (
                            <button type="button" className="text-[11px] text-app-muted hover:underline" onClick={() => setOrderHypothesis("")}>
                              Clear tag
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {hypothesisChips.map((h) => (
                            <button
                              key={h}
                              type="button"
                              onClick={() => setOrderHypothesis((cur) => (cur === h ? "" : h))}
                              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                                orderHypothesis === h
                                  ? "border-app-accent bg-app-accent text-white"
                                  : "border-app-border bg-app-surface text-app-text hover:border-app-accent"
                              }`}
                            >
                              {h}
                            </button>
                          ))}
                          <input
                            className="min-w-[140px] flex-1 rounded border border-app-border bg-app-surface px-2 py-0.5 text-[11px]"
                            placeholder="Or type hypothesis (e.g. PE, ACS, sepsis)…"
                            value={orderHypothesis}
                            onChange={(e) => setOrderHypothesis(e.target.value)}
                          />
                        </div>
                      </div>
                      <form
                        className="flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void order(filteredOrders.length === 1 ? filteredOrders[0].label : orderQ);
                        }}
                      >
                        <input className={input} value={orderQ} onChange={(e) => setOrderQ(e.target.value)} placeholder="Search orders, or type any test and press Enter" />
                        <button type="submit" className={btn.primary} disabled={!!busy || !orderQ.trim()}>
                          Order
                        </button>
                      </form>
                      <div className="thin-scroll max-h-48 space-y-1.5 overflow-y-auto">
                        {cats.map((c) => {
                          const list = filteredOrders.filter((o) => o.category === c);
                          if (!list.length) return null;
                          return (
                            <div key={c}>
                              <div className="text-[11px] font-bold uppercase text-app-muted">{c}</div>
                              <div className="flex flex-wrap gap-1">
                                {list.map((o) => (
                                  <button key={o.id} type="button" disabled={!!busy} className="rounded border border-app-border px-2 py-2 text-xs hover:bg-app-bg disabled:opacity-50" onClick={() => void order(o.label)} title={`~${fmtDuration(o.turnaroundMin)}`}>
                                    {o.id==="abg"?"ABG · Arterial blood gas":o.label} · {o.turnaroundMin}m
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
              {tab === "clock" && !speedQuota.active && (
                <div className="flex flex-wrap items-center gap-2">
                  {[15, 30, 60, 240].map((m) => (
                    <button key={m} type="button" className={btn.secondary} disabled={!!busy} onClick={() => void wait(m)}>
                      Wait {fmtDuration(m)}
                    </button>
                  ))}
                  {nextEvent != null && (
                    <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void wait(nextEvent)}>
                      Skip to next event ({fmtDuration(nextEvent)})
                    </button>
                  )}
                  {enc.mode === "trajectory_48h" && <span className="text-xs text-app-muted">Overnight pages and the next-day review arrive as the clock moves.</span>}
                </div>
              )}
              {tab === "commit" && (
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
              )}
              {err && <p className="mt-2 text-xs text-app-bad">{err}</p>}
            </div>
          )}
        </section>

        {/* Working / debrief */}
        <section className={`${card} space-y-3 p-4 text-sm`} aria-label={done ? "Debrief" : "Your working"}>
          {done && enc.evaluation ? (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold">{enc.evaluation.score}</span>
                <span className="text-app-muted">/ 100</span>
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                <span className={`rounded px-2 py-0.5 ${enc.evaluation.diagnosisCorrect ? "bg-app-good-soft text-app-good" : "bg-app-bad-soft text-app-bad"}`}>{enc.evaluation.diagnosisCorrect ? "✓ Diagnosis" : "✗ Diagnosis"}</span>
                {enc.evaluation.caughtSecondary != null && (
                  <span className={`rounded px-2 py-0.5 ${enc.evaluation.caughtSecondary ? "bg-app-good-soft text-app-good" : "bg-app-bad-soft text-app-bad"}`}>{enc.evaluation.caughtSecondary ? "✓ Caught the domino" : "✗ Missed the domino"}</span>
                )}
                <span className="rounded bg-app-bg px-2 py-0.5">Efficiency {enc.evaluation.efficiency}%</span>
                {coverageAudit && coverageAudit.highYieldTotal > 0 && (
                  <span className="rounded bg-app-accent-soft px-2 py-0.5 font-semibold text-app-accent">
                    Key Hx/Exam {coverageAudit.highYieldAsked}/{coverageAudit.highYieldTotal} ({coverageAudit.highYieldHitRate}%)
                  </span>
                )}
                {(enc.huddleHints?.length ?? 0) > 0 && (
                  <span className="rounded bg-violet-500/15 px-2 py-0.5 text-violet-700 dark:text-violet-300">
                    {enc.huddleHints!.length} huddle{enc.huddleHints!.length === 1 ? "" : "s"}
                  </span>
                )}
              </div>
              <div className="rounded-md border border-app-border bg-app-bg/60 px-3 py-2">
                <div className="text-xs font-bold uppercase text-app-muted">The case</div>
                <div>
                  <strong>{truth.diagnosis}</strong>
                  {truth.secondaryDiagnosis ? (
                    <>
                      {" "}
                      → <strong className="text-red-600">{truth.secondaryDiagnosis}</strong>
                    </>
                  ) : null}
                </div>
                <div className="mt-1 text-xs">
                  <strong>Twist:</strong> {MODIFIER_LABEL[enc.modifier]}
                  {truth.modifierDetail ? ` — ${truth.modifierDetail}` : ""}
                </div>
              </div>
              {enc.evaluation.missedMustNotMiss.length > 0 && <p className="text-xs text-app-bad">⚑ Not considered: {enc.evaluation.missedMustNotMiss.join(", ")}</p>}
              {enc.evaluation.safetyIssues.length > 0 && <p className="text-xs text-amber-700">⚠ Safety: {enc.evaluation.safetyIssues.join("; ")}</p>}
              {enc.evaluation.biasNotes && <p className="text-xs">{enc.evaluation.biasNotes}</p>}
              {enc.evaluation.orderJustificationNote && (
                <p className="rounded bg-app-bg px-2.5 py-1.5 text-xs">
                  <strong>Order justification:</strong> {enc.evaluation.orderJustificationNote}
                </p>
              )}

              {/* Feature #3: Pre-Test vs Final DDx Shift */}
              {enc.preTestDdx && enc.commit && (
                <div className="rounded-lg border border-app-border bg-app-bg/50 p-2.5 text-xs space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Reasoning Shift (Pre-Test → Final DDx)</div>
                  <div>
                    <span className="text-app-muted">Before labs (T+{enc.preTestDdx.lockedAtMin}m):</span>{" "}
                    <strong>{enc.preTestDdx.leading || "—"}</strong>
                    {enc.preTestDdx.mustNotMiss ? ` · ⚑ ${enc.preTestDdx.mustNotMiss}` : ""}
                  </div>
                  <div>
                    <span className="text-app-muted">Final commit:</span>{" "}
                    <strong>{enc.commit.likely[0] || "—"}</strong>
                    {enc.commit.mustNotMiss.length ? ` · ⚑ ${enc.commit.mustNotMiss.slice(0, 2).join(", ")}` : ""}
                  </div>
                </div>
              )}

              {/* Feature #14: Triage Top-3 Opening Questions Comparison */}
              {(enc.triageWarmup?.questions.length || truth.topThreeQuestions?.length) ? (
                <details className="rounded-lg border border-app-border bg-app-bg/40 p-2.5 text-xs" open={!!enc.triageWarmup?.questions.length}>
                  <summary className="cursor-pointer font-semibold text-app-text">
                    ⏱ First 3 Opening Questions {enc.triageWarmup?.questions.length ? "(Yours vs Attending)" : "(Attending's Top 3)"}
                  </summary>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {enc.triageWarmup?.questions.length ? (
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase text-app-muted">Your 30s Triage Top 3</div>
                        <ol className="list-decimal space-y-0.5 pl-4">
                          {enc.triageWarmup.questions.map((q, i) => (
                            <li key={i}>{q}</li>
                          ))}
                        </ol>
                      </div>
                    ) : null}
                    {truth.topThreeQuestions?.length ? (
                      <div>
                        <div className="mb-1 text-[10px] font-bold uppercase text-app-accent">Attending&apos;s Top 3</div>
                        <ol className="list-decimal space-y-0.5 pl-4">
                          {truth.topThreeQuestions.map((q, i) => (
                            <li key={i}>{q}</li>
                          ))}
                        </ol>
                      </div>
                    ) : null}
                  </div>
                </details>
              ) : null}

              {/* Feature #1: Post-Case Missed Key History & Exam Audit */}
              {coverageAudit && (
                <div className="rounded-lg border border-app-border bg-app-bg/40 p-2.5 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Key History &amp; Exam Audit</span>
                    <span className="font-semibold text-app-accent">
                      {coverageAudit.highYieldAsked}/{coverageAudit.highYieldTotal} key clues caught
                    </span>
                  </div>
                  {(() => {
                    const missedHx =
                      enc.evaluation.missedHistory && enc.evaluation.missedHistory.length > 0
                        ? enc.evaluation.missedHistory
                        : coverageAudit.history.missed
                            .filter((h) => h.highYield)
                            .slice(0, 4)
                            .map((h) => ({ topic: h.topic, answer: h.answer, why: h.discriminates || "" }));
                    const missedEx =
                      enc.evaluation.missedExam && enc.evaluation.missedExam.length > 0
                        ? enc.evaluation.missedExam
                        : coverageAudit.exam.missed
                            .filter((e) => e.highYield)
                            .slice(0, 3)
                            .map((e) => ({ system: e.system, finding: e.finding, why: e.discriminates || "" }));
                    return (
                      <div className="space-y-1.5">
                        {missedHx.length > 0 ? (
                          <div>
                            <div className="font-semibold text-app-bad">✗ Key History Missed ({missedHx.length})</div>
                            <ul className="mt-1 space-y-1">
                              {missedHx.map((m, i) => (
                                <li key={`${m.topic}-${i}`} className="rounded border border-red-500/20 bg-red-500/[0.04] px-2 py-1">
                                  <div className="font-semibold text-app-text">{m.topic}</div>
                                  <div className="text-app-muted">Patient would have said: &ldquo;{m.answer}&rdquo;</div>
                                  {m.why && <div className="text-[11px] text-app-accent">Splits DDx: {m.why}</div>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <div className="text-app-good font-medium">✓ You uncovered every high-yield history pivot!</div>
                        )}
                        {missedEx.length > 0 && (
                          <div>
                            <div className="font-semibold text-amber-700 dark:text-amber-300">✗ Key Exam Missed ({missedEx.length})</div>
                            <ul className="mt-1 space-y-1">
                              {missedEx.map((m, i) => (
                                <li key={`${m.system}-${i}`} className="rounded border border-amber-500/25 bg-amber-500/[0.05] px-2 py-1">
                                  <div className="font-semibold text-app-text">{m.system}: {m.finding}</div>
                                  {m.why && <div className="text-[11px] text-app-accent">Splits DDx: {m.why}</div>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {(coverageAudit.history.asked.length > 0 || coverageAudit.exam.done.length > 0) && (
                          <details>
                            <summary className="cursor-pointer font-medium text-app-good">
                              ✓ Caught ({coverageAudit.history.asked.length} Hx · {coverageAudit.exam.done.length} Exam)
                            </summary>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-app-muted">
                              {coverageAudit.history.asked.slice(0, 8).map((h) => (
                                <li key={h.topic}>
                                  <strong className="text-app-text">{h.topic}:</strong> {h.answer}
                                </li>
                              ))}
                              {coverageAudit.exam.done.map((e) => (
                                <li key={e.system}>
                                  <strong className="text-app-text">{e.system}:</strong> {e.finding}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Feature #2: Built-in Debrief Mimic Showdown Discriminator Matrix */}
              {(truth.mimicMatrix?.length ?? 0) > 0 && (
                <div className="rounded-lg border border-app-border bg-app-bg/40 p-2.5 text-xs space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Mimic Showdown — Discriminator Matrix</div>
                  <div className="overflow-x-auto rounded border border-app-border bg-app-surface">
                    <table className="w-full min-w-[420px] border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b border-app-border bg-app-bg text-left text-[10px] uppercase text-app-muted">
                          <th className="px-2 py-1">Diagnosis</th>
                          <th className="px-2 py-1">Key Hx Pivot</th>
                          <th className="px-2 py-1">Bedside Exam</th>
                          <th className="px-2 py-1">First Test</th>
                          <th className="px-2 py-1">Classic Trap</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-app-border/60">
                        {truth.mimicMatrix!.map((row, idx) => {
                          const isTrue = row.diagnosis.toLowerCase().includes(truth.diagnosis.toLowerCase().slice(0, 12)) || truth.diagnosis.toLowerCase().includes(row.diagnosis.toLowerCase().slice(0, 12));
                          return (
                            <tr key={`${row.diagnosis}-${idx}`} className={isTrue ? "bg-app-good-soft/40" : ""}>
                              <td className="px-2 py-1.5 font-semibold align-top">
                                {isTrue ? "★ " : ""}
                                {row.diagnosis}
                              </td>
                              <td className="px-2 py-1.5 align-top">{row.historyPivot || "—"}</td>
                              <td className="px-2 py-1.5 align-top">{row.bedsideExam || "—"}</td>
                              <td className="px-2 py-1.5 align-top">{row.firstTest || "—"}</td>
                              <td className="px-2 py-1.5 align-top text-amber-800 dark:text-amber-300">{row.wardTrap || "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <CourseReview enc={enc}/><Markdown text={enc.evaluation.debrief} />

              {/* Feature #6: Reusable Complaint-Specific Must-Ask History Checklist */}
              {(truth.hxFramework?.length ?? 0) > 0 && (
                <details className="rounded-lg border border-app-border bg-app-bg/40 p-2.5 text-xs">
                  <summary className="cursor-pointer font-semibold">
                    Reusable Must-Ask History Checklist for {truth.chiefComplaint || "this complaint"} ({truth.hxFramework!.length} domains)
                  </summary>
                  <ul className="mt-2 space-y-1.5">
                    {truth.hxFramework!.map((d) => (
                      <li key={d.domain} className="rounded border border-app-border/70 bg-app-surface px-2 py-1.5">
                        <div className="font-semibold text-app-text">{d.domain}</div>
                        <div>Ask: {d.mustAsk}</div>
                        {d.whyItMatters && <div className="text-[11px] text-app-muted">Why: {d.whyItMatters}</div>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {/* Feature #9: Interactive "What If?" Sensitivity Pivot Mini-Drill */}
              {(truth.whatIfPivots?.length ?? 0) > 0 && (
                <div className="rounded-lg border border-violet-500/30 bg-violet-500/[0.04] p-2.5 text-xs space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                    &ldquo;What If?&rdquo; Sensitivity Pivot Drill (click to test yourself)
                  </div>
                  <div className="space-y-1.5">
                    {truth.whatIfPivots!.map((p, idx) => {
                      const open = !!revealedPivots[idx];
                      return (
                        <div key={idx} className="rounded-md border border-app-border bg-app-surface p-2">
                          <div className="font-medium text-app-text">
                            Twist {idx + 1}: {p.twist}
                          </div>
                          {open ? (
                            <div className="mt-1.5 space-y-0.5 border-t border-app-border/60 pt-1.5">
                              <div>
                                <strong className="text-app-good">New #1 Dx:</strong> {p.newLeading}
                              </div>
                              {p.firstAction && (
                                <div>
                                  <strong>First action:</strong> {p.firstAction}
                                </div>
                              )}
                              {p.why && <div className="text-app-muted">{p.why}</div>}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setRevealedPivots((prev) => ({ ...prev, [idx]: true }))}
                              className="mt-1 text-[11px] font-semibold text-app-accent hover:underline"
                            >
                              Think first → Reveal new #1 Dx &amp; action
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Guideline Fact-Checker for Ward debrief pearls */}
              <div className="rounded-lg border border-app-border bg-app-bg/40 p-2.5 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Verify debrief pearls against US / UK guidelines</div>
                <GuidelineCheckBadge
                  text={[enc.evaluation.debrief, ...(truth.teachingPoints ?? [])].join("\n")}
                  title={truth.title}
                  topic={truth.diagnosis}
                  onApplyCorrection={async (corrected) => {
                    await addFlashcards(
                      [{ front: `Guideline-verified pearl (${truth.diagnosis})`, back: corrected, tier: "key_fact", deck: "clinical_pearls", context: `Ward verified · ${truth.title}` }],
                      { topic: enc.topic, system: enc.system, questionId: enc.questionId, deck: "clinical_pearls" },
                    );
                    flashToast("Saved guideline-verified pearl to Clinical Pearls deck");
                  }}
                />
              </div>

              {truth.keyActions.length > 0 && (
                <details className="text-xs">
                  <summary className="cursor-pointer font-semibold">Key actions a strong intern takes</summary>
                  <ul className="mt-1 list-disc pl-5">
                    {truth.keyActions.map((k) => (
                      <li key={k}>{k}</li>
                    ))}
                  </ul>
                </details>
              )}

              {/* Feature #5: High-Yield Case takeaways */}
              <div className="space-y-2 rounded-lg border border-app-border bg-app-bg/40 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Gap-Targeted Flashcards ({gapCardsPreview.length} ready)</span>
                </div>
                <button type="button" className={btn.secondary} disabled={drafting} onClick={()=>void draftCards()}>
                  {drafting?"Drafting…":"Draft fresh takeaways with AI"}
                </button>
                <p className="text-xs text-app-muted">Uses your configured AI provider and this case’s feedback. Check each draft against the case before saving.</p>
                {gapCardsPreview.map(card=><div key={card.front} className="rounded-lg border border-app-border p-3 text-sm">
                  <label className="flex items-start gap-2 font-semibold"><input type="checkbox" checked={!excluded.includes(card.front)} onChange={ev=>exclude(ev.target.checked?excluded.filter(f=>f!==card.front):[...excluded,card.front])}/>{card.front}</label>
                  <p className="my-1 font-bold text-app-accent">{card.back}</p>
                  <p>{card.context}</p>
                  {card.evidence&&<details className="mt-2 text-xs text-app-muted"><summary>Case evidence</summary>{card.evidence}</details>}
                </div>)}
                <div className="flex flex-wrap items-center gap-1.5">
                  <select aria-label="Flashcard deck" value={deck} onChange={(e) => setDeck(e.target.value as FlashcardDeck)} className={`${inputBase} w-auto py-1 text-xs font-medium`}>
                    {FLASHCARD_DECKS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.icon} {d.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className={btn.primary} disabled={drafting||!selectedCards.length} onClick={() => void makeCards()}>
                    Save {selectedCards.length} card{selectedCards.length === 1 ? "" : "s"}
                  </button>
                  <button type="button" className={btn.secondary} onClick={() => void saveDebrief()}>
                    ☆ Save debrief
                  </button>
                </div>
                <button
                  type="button"
                  className="text-xs font-semibold text-app-accent hover:underline"
                  onClick={() => {
                    setInsightOpen((v) => !v);
                    if (!insightFront) setInsightFront(`Bedside takeaway (${truth.diagnosis}): `);
                  }}
                >
                  {insightOpen ? "Hide custom insight card" : "+ Add my own insight / clinical pearl"}
                </button>
                {insightOpen && (
                  <div className="space-y-2 border-t border-app-border pt-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-app-muted">Deck:</span>
                      <select aria-label="Custom insight deck" value={insightDeck} onChange={(e) => setInsightDeck(e.target.value as FlashcardDeck)} className={`${inputBase} w-auto py-1 text-xs font-medium`}>
                        {FLASHCARD_DECKS.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.icon} {d.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea className={`${input} min-h-14 text-xs`} placeholder="Front — question, red flag, or clinical cue…" value={insightFront} onChange={(e) => setInsightFront(e.target.value)} />
                    <textarea className={`${input} min-h-16 text-xs`} placeholder="Back — your own insight, pearl, or next step…" value={insightBack} onChange={(e) => setInsightBack(e.target.value)} />
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className={btn.primary} disabled={!insightFront.trim() || !insightBack.trim()} onClick={() => void saveCustomInsight(true)}>
                        Save card + Note
                      </button>
                      <button type="button" className={btn.secondary} disabled={!insightFront.trim() || !insightBack.trim()} onClick={() => void saveCustomInsight(false)}>
                        Card only
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {toast && <p className="text-xs text-app-good">✓ {toast}</p>}
            </>
          ) : (
            <>
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wide text-app-muted">Quick clinical actions</div>
                <p className="text-xs text-app-muted">
                  {speedQuota.active
                    ? "History-Only Speed Drill: use your 5 questions and 2 exams wisely, then commit your 3-tier DDx."
                    : "Work up the patient in the center panel — lock a Pre-Test DDx, order hypothesis-linked tests, examine systems, and treat before committing."}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("examine")}>
                    Examine ({examCount}{speedQuota.active ? `/${speedQuota.examMax}` : ""})
                  </button>
                  {!speedQuota.active && (
                    <button type="button" className={`${btn.primary} justify-center text-xs`} onClick={() => jumpToTab("order")}>
                      Order Tests ({enc.orders.length})
                    </button>
                  )}
                  {!speedQuota.active && (
                    <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("treat")}>
                      Treat / Meds ({treatCount})
                    </button>
                  )}
                  <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("commit")}>
                    Commit &amp; Debrief
                  </button>
                </div>
              </div>

              {enc.preTestDdx && (
                <div className="rounded-lg border border-app-good/40 bg-app-good-soft/40 p-2.5 text-xs space-y-0.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-app-good">✓ Pre-Test DDx Locked (T+{enc.preTestDdx.lockedAtMin}m)</div>
                  <div><strong>#1:</strong> {enc.preTestDdx.leading || "—"}</div>
                  {enc.preTestDdx.mustNotMiss && <div><strong>⚑ Must-not-miss:</strong> {enc.preTestDdx.mustNotMiss}</div>}
                  {enc.preTestDdx.mimic && <div><strong>Mimic:</strong> {enc.preTestDdx.mimic}</div>}
                </div>
              )}

              <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2.5 space-y-2">
                <button
                  type="button"
                  onClick={() => setScratchpadOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-app-text hover:text-app-accent"
                >
                  <span>Working DDx scratchpad</span>
                  <span className="text-[11px] font-normal text-app-muted">{scratchpadOpen ? "Hide ▴" : "Open ▾"}</span>
                </button>
                <p className="text-[11px] text-app-muted">
                  Jot rough ideas anytime — they survive tab switches and auto-fill your final <strong>Commit &amp; Debrief</strong>.
                </p>
                {scratchpadOpen && (
                  <div className="space-y-2 pt-1">
                    <div>
                      <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Problem representation</div>
                      <textarea className={`${input} min-h-16 text-xs`} value={commit.problemRepresentation} onChange={(e) => setCommit({ ...commit, problemRepresentation: e.target.value })} placeholder="1-line summary (age/sex + tempo + key syndrome)…" />
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Working differential</div>
                      <textarea
                        className={`${input} min-h-20 text-xs`}
                        value={likelyText}
                        onChange={(e) => {
                          setLikelyText(e.target.value);
                          setCommit((c) => ({ ...c, likely: toList(e.target.value) }));
                        }}
                        placeholder="One per line — most likely first"
                      />
                    </div>
                  </div>
                )}
              </div>

              {atlas && (
                <div>
                  <button type="button" className="text-xs font-semibold text-app-accent underline" onClick={() => setShowAtlas((v) => !v)}>
                    {showAtlas ? "Hide" : "Open"} your DDx reference for “{atlas.presentingProblem}”
                  </button>
                  {showAtlas && (
                    <div className="mt-2 max-h-[50vh] overflow-y-auto rounded-md border border-app-border p-2">
                      <DdxSchemaView schema={atlas} />
                    </div>
                  )}
                </div>
              )}
              {toast && <p className="text-xs text-app-good">✓ {toast}</p>}
            </>
          )}
        </section>
      </div>

      {labsOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/35" onClick={() => setLabsOpen(false)}>
          <div className="h-full" onClick={(e) => e.stopPropagation()}>
            <LabValuesDrawer open={labsOpen} onClose={() => setLabsOpen(false)} />
          </div>
        </div>
      )}

      {(() => {
        const inspectOrder = inspectEcgOrderId
          ? (enc.orders ?? []).find((o) => o.id === inspectEcgOrderId)
          : undefined;
        const ecgSpec = inspectOrder?.exhibitGraphSpec?.kind === "ecg" ? (inspectOrder.exhibitGraphSpec as EcgSpec) : null;
        if (!inspectOrder || !ecgSpec) return null;
        const formalReady = reportReady(inspectOrder,enc.clockMin,done);
        return (
          <EcgViewerModal key={inspectOrder.id}
            open
            onClose={() => setInspectEcgOrderId(null)}
            spec={ecgSpec}
            orderLabel={inspectOrder.label}
            formalReady={formalReady}
            formalResult={inspectOrder.result}
            studentRead={inspectOrder.studentRead}
            onSubmitRead={
              !formalReady && !inspectOrder.studentRead
                ? (read) => {
                    void save(saveOrderStudentRead(encRef.current, inspectOrder.id, read)).then(() => {
                      flashToast("Bedside read recorded (formal report will grade against it)");
                    });
                  }
                : undefined
            }
          />
        );
      })()}
    </div>
  );
}
