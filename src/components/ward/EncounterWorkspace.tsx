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
import { renderGraphSvg, svgToDataUrl } from "@/lib/media/graphEngine";
import { addFlashcards, createNote } from "@/lib/notes";
import { FLASHCARD_DECKS, type FlashcardDeck } from "@/lib/types";
import { setLabUnits, useLabUnits } from "@/lib/units";
import { uid } from "@/lib/util/id";
import { resolveBedsideImageExhibit } from "@/lib/ward/bedsideExhibits";
import { matchTopicToDdx } from "@/lib/ward/ddxCatalog";
import {
  EXAM_SYSTEMS,
  advanceClock,
  applyTreatmentPhysiology,
  examineLocally,
  fmtClock,
  fmtDuration,
  getVitalsLog,
  isSerializableOrder,
  minutesToNextEvent,
  placeOrder,
  revealedFacts,
  saveOrderStudentRead,
  setMedRecDecision,
} from "@/lib/ward/engine";
import { ORDER_CATALOG, type OrderCategory } from "@/lib/ward/orderCatalog";
import { computeMews, computeNews2 } from "@/lib/ward/scoring";
import { gradeWardEncounter, resolveWardTurn } from "@/lib/ward/service";
import { loadCatalog, putEncounter } from "@/lib/ward/store";
import {
  MODIFIER_LABEL,
  type MedRecDecision,
  type SyndromeDdxSchema,
  type WardCommit,
  type WardEncounter,
  type WardOrder,
  type WardTurn,
} from "@/lib/ward/types";
import { DdxSchemaView } from "./DdxSchemaView";

type Tab = "ask" | "examine" | "order" | "treat" | "clock" | "commit";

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
  onImageLoaded,
}: {
  order: WardOrder;
  truth: NonNullable<WardEncounter["truth"]>;
  onImageLoaded?: (orderId: string, dataUrl: string) => void;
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
        {/* eslint-disable-next-line @next/next/no-img-element */}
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
      🖼 Raw {order.label} exhibit available at bedside (offline/no matched stock image — inspect clinical picture &amp; enter your 1-line read below).
    </div>
  );
}

export function EncounterWorkspace({ encounter, onChange, onExit }: { encounter: WardEncounter; onChange: (e: WardEncounter) => void; onExit: () => void }) {
  const units = useLabUnits();
  const [enc, setEnc] = useState(encounter);
  const encRef = useRef(enc);
  encRef.current = enc;
  const [tab, setTab] = useState<Tab>("ask");
  const [text, setText] = useState("");
  const [orderQ, setOrderQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [commit, setCommit] = useState<WardCommit>(encounter.commit ?? { problemRepresentation: "", likely: [], mustNotMiss: [], mimics: [], plan: "", safetyNetting: "" });
  const [likelyText, setLikelyText] = useState(() => (encounter.commit?.likely ?? []).join("\n"));
  const [mnmText, setMnmText] = useState(() => (encounter.commit?.mustNotMiss ?? []).join("\n"));
  const [mimicsText, setMimicsText] = useState(() => (encounter.commit?.mimics ?? []).join("\n"));
  const [atlas, setAtlas] = useState<SyndromeDdxSchema | undefined>();
  const [showAtlas, setShowAtlas] = useState(false);
  const [labsOpen, setLabsOpen] = useState(false);
  const [deck, setDeck] = useState<FlashcardDeck>("clinical_pearls");
  const [insightOpen, setInsightOpen] = useState(false);
  const [insightFront, setInsightFront] = useState("");
  const [insightBack, setInsightBack] = useState("");
  const [insightDeck, setInsightDeck] = useState<FlashcardDeck>("my_insights");
  const [savedTurns, setSavedTurns] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);
  // Feature 2: 1-line bedside read draft per order
  const [readDrafts, setReadDrafts] = useState<Record<string, string>>({});
  // Feature 3: Med Rec optional note per med
  const [medNotes, setMedNotes] = useState<Record<string, string>>({});
  const [kardexOpen, setKardexOpen] = useState(true);
  // Feature 6: Structured SBAR escalation composer
  const [sbarOpen, setSbarOpen] = useState(false);
  const [sbarS, setSbarS] = useState("");
  const [sbarB, setSbarB] = useState("");
  const [sbarA, setSbarA] = useState("");
  const [sbarR, setSbarR] = useState("");
  // Granular bedside ROS system drawer + optional scratchpad toggle
  const [activeRosGroup, setActiveRosGroup] = useState<string>("general");
  const [scratchpadOpen, setScratchpadOpen] = useState<boolean>(false);
  const logRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const truth = enc.truth!;
  const done = enc.status === "done";

  const jumpToTab = (next: Tab) => {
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

  useEffect(() => {
    setEnc(encounter);
    encRef.current = encounter;
  }, [encounter]);
  useEffect(() => {
    const c = encounter.commit ?? { problemRepresentation: "", likely: [], mustNotMiss: [], mimics: [], plan: "", safetyNetting: "" };
    setCommit(c);
    setLikelyText(c.likely.join("\n"));
    setMnmText(c.mustNotMiss.join("\n"));
    setMimicsText(c.mimics.join("\n"));
    setTab("ask");
    setText("");
    setOrderQ("");
    setErr(null);
    setToast(null);
    setShowAtlas(false);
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
    encRef.current = next;
    setEnc(next);
    const saved = await putEncounter(next);
    encRef.current = saved;
    onChange(saved);
  };

  const aiTurn = async (kind: "ask" | "treat" | "examine" | "escalate", inputText: string) => {
    const t = inputText.trim();
    if (!t || busy) return;
    if (!hasKey()) return openSettings();
    setBusy(kind);
    setErr(null);
    try {
      const snap = encRef.current;
      const r = await resolveWardTurn(truth, snap.turns, { kind, input: t }, snap.clockMin);
      let cur = encRef.current;
      const turn: WardTurn = { id: uid("t"), atMin: cur.clockMin, kind, input: t, reply: r.reply, revealed: r.revealed, ...(r.safety ? { safety: r.safety } : {}) };
      cur = { ...cur, turns: [...cur.turns, turn] };
      if (kind === "treat") {
        cur = applyTreatmentPhysiology(cur, t, { safety: r.safety, vitalsDelta: r.vitalsDelta });
      }
      // each action takes a little time on the ward
      await save(advanceClock(cur, kind === "treat" ? 10 : kind === "escalate" ? 5 : 2, true));
      setText("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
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
    await aiTurn("escalate", `SBAR Escalation — ${parts.join(" | ")}`);
    setSbarOpen(false);
    setSbarS("");
    setSbarB("");
    setSbarA("");
    setSbarR("");
  };

  const autofillSbarVitals = () => {
    if (!liveVitals) return;
    const vitalsStr = `HR ${liveVitals.hr}, BP ${liveVitals.bp}, RR ${liveVitals.rr}, SpO₂ ${liveVitals.spo2}%${liveVitals.o2 ? " on O₂" : " on RA"}, T ${liveVitals.temp}°C${liveNews2 ? ` (NEWS2 ${liveNews2.score})` : ""}`;
    setSbarS((prev) => prev.trim() || `${truth.age}${truth.sex} in ${truth.setting} with ${truth.chiefComplaint}.`);
    setSbarA((prev) => (prev.trim() ? `${prev.trim()} | Obs: ${vitalsStr}` : `Current obs: ${vitalsStr}.`));
  };

  const examine = async (system: string) => {
    if (busy) return;
    const cur = encRef.current;
    const finding = examineLocally(truth, system);
    const turn: WardTurn = { id: uid("t"), atMin: cur.clockMin, kind: "examine", input: system, reply: finding, ...(/unremarkable/i.test(finding) ? {} : { revealed: [`${system}: ${finding}`] }) };
    await save(advanceClock({ ...cur, turns: [...cur.turns, turn] }, 2, true));
  };

  const order = async (label: string) => {
    if (!label.trim() || busy) return;
    await save(placeOrder(encRef.current, label.trim()));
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
    const note = medNotes[med]?.trim();
    await save(setMedRecDecision(encRef.current, med, decision, note));
  };

  const wait = async (min: number) => {
    if (busy) return;
    await save(advanceClock(encRef.current, min));
  };

  const finish = async () => {
    if (!hasKey()) return openSettings();
    setBusy("commit");
    setErr(null);
    try {
      const cur = encRef.current;
      const finalCommit: WardCommit = {
        ...commit,
        likely: toList(likelyText),
        mustNotMiss: toList(mnmText),
        mimics: toList(mimicsText),
        ...(commit.safetyNetting?.trim() ? { safetyNetting: commit.safetyNetting.trim() } : {}),
      };
      const evaluation = await gradeWardEncounter(truth, cur.turns, cur.orders, finalCommit, cur.medRec);
      await save({ ...cur, commit: finalCommit, evaluation, status: "done" });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const facts = useMemo(() => revealedFacts(enc), [enc]);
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
  const results = allOrders.filter((o) => o.readyAtMin <= enc.clockMin);
  const pending = allOrders.filter((o) => o.readyAtMin > enc.clockMin && !unreadExhibits.some((u) => u.id === o.id));
  const diagnosticOrders = useMemo(() => ORDER_CATALOG.filter((o) => o.category !== "Treatment" && o.category !== "Escalation"), []);
  const cats = useMemo(() => [...new Set(diagnosticOrders.map((o) => o.category))] as OrderCategory[], [diagnosticOrders]);
  const filteredOrders = orderQ.trim() ? diagnosticOrders.filter((o) => `${o.label} ${(o.aka ?? []).join(" ")}`.toLowerCase().includes(orderQ.toLowerCase())) : diagnosticOrders;
  const toList = (s: string) =>
    s
      .split(/\n|;/)
      .map((x) => x.trim())
      .filter(Boolean);

  const medRecMap = useMemo(() => {
    const m = new Map<string, { decision: MedRecDecision; note?: string }>();
    for (const entry of enc.medRec ?? []) m.set(entry.med.toLowerCase(), { decision: entry.decision, note: entry.note });
    return m;
  }, [enc.medRec]);

  const saveTurnAsNote = async (t: WardTurn) => {
    await createNote({
      title: `Ward (${truth.title}): ${t.input.slice(0, 60)}`,
      text: `**${t.kind.toUpperCase()} (${fmtClock(t.atMin, enc.mode)}):** ${t.input}\n\n${t.reply}${t.safety ? `\n\n> ⚠ Safety note: ${t.safety}` : ""}`,
      source: "ward",
      system: enc.system,
      topic: enc.topic,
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
    const link = truth.seededCausalLink;
    const cards = [
      ...(link ? [{ tier: "causal_chain" as const, deck, front: `Why can ${link.fromTopic} lead to ${link.toCondition}, and when do you suspect it at the bedside?`, back: `${link.mechanismHop}. Trigger: ${link.wardActionTrigger}`, context: `Ward case · ${truth.title}` }] : []),
      ...(truth.teachingPoints ?? []).slice(0, 4).map((t) => ({ tier: "key_fact" as const, deck, front: `Ward pearl (${truth.title}): ${t.split(/[—:–]/)[0].trim()}?`, back: t, context: "Ward case" })),
    ];
    if (!cards.length) {
      flashToast("No teaching pearls to extract — use “+ Add my insight / pearl” below");
      return;
    }
    const made = await addFlashcards(cards, { topic: enc.topic, system: enc.system, questionId: enc.questionId, deck });
    const deckMeta = FLASHCARD_DECKS.find((d) => d.id === deck);
    flashToast(`Added ${made.length} card(s) to ${deckMeta?.label ?? "Review"}`);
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
          <div className="text-xs text-app-muted">{truth.setting}</div>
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
          ⚗ Labs
        </button>
        <span className="rounded bg-app-accent-soft px-2 py-1 text-xs font-semibold text-app-accent">{enc.mode === "trajectory_48h" ? "⏱ 48h call shift" : "🏥 Encounter"}</span>
        <span className="rounded bg-app-bg px-2 py-1 text-xs">{enc.blindModifier && !done ? "🎲 Realistic (twist hidden)" : MODIFIER_LABEL[enc.modifier]}</span>
        <button type="button" className={btn.ghost} onClick={onExit}>
          ← All encounters
        </button>
      </div>

      {/* Interactive Clinical Workflow Strip: makes History, Exam, Ordering Tests, Treating, and Commit immediately obvious */}
      {!done && (
        <nav className={`${card} flex flex-wrap items-center gap-1.5 px-3 py-2 text-xs`} aria-label="Encounter workflow steps">
          <span className="mr-1 font-semibold uppercase tracking-wide text-app-muted">Workup:</span>
          {(
            [
              { id: "ask" as Tab, label: "1. 💬 History", count: askCount },
              { id: "examine" as Tab, label: "2. 🩺 Examine", count: examCount },
              { id: "order" as Tab, label: "3. 🧪 Order Tests", count: enc.orders.length, alert: pending.length + unreadExhibits.length },
              { id: "treat" as Tab, label: "4. 💉 Treat & Meds", count: treatCount },
              { id: "commit" as Tab, label: "5. ✅ Commit & Debrief", count: 0 },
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
                {step.count > 0 && (
                  <span className={`rounded-full px-1.5 text-[10px] font-bold ${activeStep ? "bg-white/20 text-white" : "bg-app-surface text-app-good"}`}>
                    {step.count}
                  </span>
                )}
                {step.alert ? (
                  <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white" title="Pending tests or unread bedside exhibits">
                    {step.alert}
                  </span>
                ) : null}
              </button>
            );
          })}
          {pending.length > 0 && nextEvent != null && (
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

          {/* Live Vitals + NEWS2 / MEWS Trend Flowsheet (Feature 1) */}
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

          <div>
            <div className="mb-1 text-xs font-bold uppercase tracking-wide text-app-muted">What you know ({facts.length})</div>
            {facts.length ? (
              <ul className="list-disc space-y-0.5 pl-5">
                {facts.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            ) : (
              <p className="text-app-muted">Take a history and examine the patient.</p>
            )}
          </div>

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
                    🧪 Order labs / ECG / imaging →
                  </button>
                )}
              </div>
            )}
            <ul className="space-y-2">
              {/* Unread bedside exhibits awaiting formal report (Feature 2) */}
              {unreadExhibits.map((o) => (
                <li key={o.id} className="rounded-lg border border-sky-500/40 bg-sky-500/[0.06] p-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-bold">🖼 {o.label} — Raw Bedside Exhibit</span>
                    <span className="text-[10px] text-app-muted">Formal report due {fmtClock(o.formalReadyAtMin!, enc.mode)}</span>
                  </div>
                  {o.exhibitCaption && <p className="mt-0.5 text-[11px] text-app-muted">{o.exhibitCaption}</p>}
                  <BedsideExhibitVisual order={o} truth={truth} onImageLoaded={(oid, url) => void cacheExhibitImage(oid, url)} />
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

              {/* Ready formal results (with serial Repeat button & exhibit preview) */}
              {results.map((o) => (
                <li key={o.id} className={`rounded px-2 py-1.5 text-xs ${o.abnormal ? "bg-red-500/10" : "bg-app-bg"}`}>
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold">
                        {o.label}
                        {o.repeatNumber && o.repeatNumber > 1 ? ` (#${o.repeatNumber})` : ""}:
                      </span>{" "}
                      {o.result}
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
                  {(o.exhibitGraphSpec || o.exhibitDataUrl) && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[10px] font-semibold text-app-accent">View bedside exhibit</summary>
                      <BedsideExhibitVisual order={o} truth={truth} onImageLoaded={(oid, url) => void cacheExhibitImage(oid, url)} />
                    </details>
                  )}
                </li>
              ))}

              {pending.map((o) => (
                <li key={o.id} className="rounded bg-app-bg px-2 py-1 text-xs text-app-muted">
                  ⏳ {o.label} — due {fmtClock(o.exhibitReadyAtMin ?? o.readyAtMin, enc.mode)}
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
        </section>

        {/* Transcript + actions */}
        <section className={`${card} flex min-h-[520px] flex-col`} aria-label="Encounter">
          <div ref={logRef} className="thin-scroll max-h-[55vh] flex-1 space-y-2 overflow-y-auto p-4 text-sm">
            {enc.turns.length === 0 && !done && (
              <div className="rounded-lg border border-app-accent/30 bg-app-accent-soft/40 p-3 text-xs space-y-2">
                <div className="font-semibold text-app-text">🩺 You&apos;re the on-call doctor — work up this patient step by step</div>
                <p className="text-app-muted">
                  Use the tabs below (or the Workup bar above) to <strong>Ask</strong> focused history, <strong>Examine</strong> systems, <strong>Order</strong> labs/ECG/imaging, <strong>Treat &amp; reconcile home meds</strong>, advance the <strong>Clock</strong> for results, and <strong>Commit &amp; debrief</strong> when ready.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => void aiTurn("ask", ASK_CHIPS[0])}>
                    💬 Ask what brought them in
                  </button>
                  <button type="button" className={btn.secondary} onClick={() => jumpToTab("examine")}>
                    🩺 Examine patient
                  </button>
                  <button type="button" className={btn.primary} onClick={() => jumpToTab("order")}>
                    🧪 Order labs / ECG / CXR
                  </button>
                </div>
              </div>
            )}
            {enc.turns.map((t) => (
              <div key={t.id} className={t.kind === "system" ? "rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2" : "group"}>
                {t.kind !== "system" && (
                  <div className="flex items-center gap-2 text-xs text-app-muted">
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
                                ? "📞 SBAR Escalation"
                                : t.kind === "medrec"
                                  ? "📋 Kardex Med Rec"
                                  : t.kind === "advance"
                                    ? "⏱"
                                    : t.kind}
                      : <span className="font-medium text-app-text">{t.input}</span>
                    </span>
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
                <div className="whitespace-pre-line">{t.reply}</div>
                {t.safety && <div className="mt-1 rounded bg-amber-500/15 px-2 py-1 text-xs text-amber-700">⚠ {t.safety}</div>}
              </div>
            ))}
            {busy && busy !== "commit" && <div className="animate-pulse text-app-muted">…</div>}
          </div>

          {!done && (
            <div ref={actionBarRef} className="border-t border-app-border p-3">
              <div className="mb-2 flex flex-wrap gap-1" role="tablist">
                {(
                  [
                    ["ask", "💬 Ask"],
                    ["examine", "🩺 Examine"],
                    ["order", "🧪 Order"],
                    ["treat", "💉 Treat / do"],
                    ["clock", "⏱ Clock"],
                    ["commit", "✅ Commit & debrief"],
                  ] as [Tab, string][]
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
              </div>
              {(tab === "ask" || tab === "treat") && (
                <div className="space-y-2">
                  {tab === "ask" && (
                    <div className="rounded-lg border border-app-border/70 bg-app-bg/50 p-2 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold uppercase tracking-wide text-app-muted">
                        <span>Systems review (focused bedside questions)</span>
                        <span>
                          {coveredSystems.size}/{ROS_SYSTEMS.length} systems touched
                        </span>
                      </div>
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
                                  disabled={!!busy}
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
                              disabled={!!busy}
                              onClick={() => void aiTurn("ask", sys.quickPrompt)}
                              title={sys.quickPrompt}
                              className="ml-auto text-[11px] font-medium text-app-muted underline hover:text-app-accent disabled:opacity-50"
                            >
                              Quick screen
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* Feature 3: Home Medication Reconciliation Kardex inside Treat tab */}
                  {tab === "treat" && (
                    <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" className="font-semibold text-app-text hover:text-app-accent" onClick={() => setKardexOpen((v) => !v)}>
                          📋 Home Med Reconciliation (Kardex) — {(truth.meds ?? []).length} regular med{(truth.meds ?? []).length === 1 ? "" : "s"} {kardexOpen ? "▴" : "▾"}
                        </button>
                        <span className="text-[10px] text-app-muted">Sick-day holds &amp; never-hold traps</span>
                      </div>
                      {kardexOpen && (
                        <div className="mt-1.5 space-y-1.5">
                          {(truth.meds ?? []).length === 0 ? (
                            <p className="text-[11px] text-app-muted">No regular home medications listed on admission.</p>
                          ) : (
                            (truth.meds ?? []).map((med) => {
                              const curDec = medRecMap.get(med.toLowerCase())?.decision;
                              return (
                                <div key={med} className="flex flex-wrap items-center gap-1.5 rounded border border-app-border/70 bg-app-surface px-2 py-1">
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
                                        onClick={() => void handleMedRec(med, d)}
                                        className={`px-2 py-0.5 font-medium transition ${curDec === d ? activeCls : "bg-app-surface text-app-muted hover:text-app-text"}`}
                                      >
                                        {label}
                                      </button>
                                    ))}
                                  </div>
                                  <input
                                    className="w-full sm:w-36 rounded border border-app-border bg-app-bg/50 px-1.5 py-0.5 text-[11px]"
                                    placeholder="Optional note (e.g. AKI / stress dose)"
                                    value={medNotes[med] ?? medRecMap.get(med.toLowerCase())?.note ?? ""}
                                    onChange={(e) => setMedNotes((prev) => ({ ...prev, [med]: e.target.value }))}
                                  />
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1">
                    {(tab === "ask" ? ASK_CHIPS : TREAT_CHIPS).map((c) => (
                      <button key={c} type="button" className="rounded-full border border-app-border px-2 py-0.5 text-xs hover:bg-app-bg disabled:opacity-50" disabled={!!busy} onClick={() => void aiTurn(tab, c)}>
                        {c}
                      </button>
                    ))}
                    {/* Feature 6: Structured SBAR Escalation trigger */}
                    {tab === "treat" && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => setSbarOpen((v) => !v)}
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                          sbarOpen ? "border-red-600 bg-red-600 text-white" : "border-red-500/50 bg-red-500/10 text-red-700 hover:bg-red-500/20"
                        }`}
                      >
                        📞 Escalate (SBAR)
                      </button>
                    )}
                  </div>

                  {/* Feature 6: Structured 4-line SBAR Escalation Composer */}
                  {tab === "treat" && sbarOpen && (
                    <div className="rounded-lg border border-red-500/40 bg-red-500/[0.04] p-2.5 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-red-700">📞 Call Senior Registrar / ICU Fellow (SBAR)</span>
                        <button type="button" className="text-[11px] font-semibold text-app-accent hover:underline" onClick={autofillSbarVitals}>
                          ⚡ Fill live vitals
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
                          {busy === "escalate" ? "Paging registrar…" : "Send SBAR call"}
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
                    <input className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={tab === "ask" ? "Ask the patient anything…" : "What do you give or do? (drug, dose, route; procedure)"} />
                    <button type="submit" className={btn.primary} disabled={!!busy || !text.trim()}>
                      {busy === tab ? "…" : tab === "ask" ? "Ask" : "Do it"}
                    </button>
                  </form>
                </div>
              )}
              {tab === "examine" && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1">
                    {EXAM_SYSTEMS.map((s) => (
                      <button key={s} type="button" className={btn.secondary} disabled={!!busy} onClick={() => void examine(s)}>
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
                    <input className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="A specific sign (e.g. Murphy's sign, asterixis, fundoscopy)…" />
                    <button type="submit" className={btn.secondary} disabled={!!busy || !text.trim()}>
                      Check
                    </button>
                  </form>
                </div>
              )}
              {tab === "order" && (
                <div className="space-y-2">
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
                              <button key={o.id} type="button" disabled={!!busy} className="rounded border border-app-border px-2 py-0.5 text-xs hover:bg-app-bg disabled:opacity-50" onClick={() => void order(o.label)} title={`~${fmtDuration(o.turnaroundMin)}`}>
                                {o.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {tab === "clock" && (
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
                  {/* Feature 6: Discharge red-flag safety-netting & bedside communication */}
                  <textarea
                    className={`${input} min-h-14 text-xs`}
                    placeholder="Optional — What jargon-free explanation & red-flag safety-netting do you give the patient/family?"
                    value={commit.safetyNetting ?? ""}
                    onChange={(e) => setCommit({ ...commit, safetyNetting: e.target.value })}
                  />
                  <button type="button" className={btn.primary} disabled={!!busy || !toList(likelyText).length} onClick={() => void finish()}>
                    {busy === "commit" ? "Your attending is reviewing…" : "Commit & get the debrief"}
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
              {enc.evaluation.biasNotes && <p className="text-xs">🧠 {enc.evaluation.biasNotes}</p>}
              <Markdown text={enc.evaluation.debrief} />

              {/* Feature 0: Guideline Fact-Checker for Ward debrief pearls */}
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
              <div className="space-y-2 rounded-lg border border-app-border bg-app-bg/40 p-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-app-muted">Save &amp; turn into flashcards</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select aria-label="Flashcard deck" value={deck} onChange={(e) => setDeck(e.target.value as FlashcardDeck)} className={`${inputBase} w-auto py-1 text-xs font-medium`}>
                    {FLASHCARD_DECKS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.icon} {d.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className={btn.primary} onClick={() => void makeCards()}>
                    Make flashcards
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
                  Work up the patient in the center panel — order tests, examine systems, and treat before committing your diagnosis.
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("examine")}>
                    🩺 Examine ({examCount})
                  </button>
                  <button type="button" className={`${btn.primary} justify-center text-xs`} onClick={() => jumpToTab("order")}>
                    🧪 Order Tests ({enc.orders.length})
                  </button>
                  <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("treat")}>
                    💉 Treat / Meds ({treatCount})
                  </button>
                  <button type="button" className={`${btn.secondary} justify-center text-xs`} onClick={() => jumpToTab("commit")}>
                    ✅ Commit &amp; Debrief
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-app-border/80 bg-app-bg/40 p-2.5 space-y-2">
                <button
                  type="button"
                  onClick={() => setScratchpadOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-app-text hover:text-app-accent"
                >
                  <span>📝 Optional working scratchpad</span>
                  <span className="text-[11px] font-normal text-app-muted">{scratchpadOpen ? "Hide ▴" : "Open ▾"}</span>
                </button>
                <p className="text-[11px] text-app-muted">
                  Not required before testing — jot rough ideas anytime and they auto-fill your final <strong>Commit &amp; Debrief</strong>.
                </p>
                {scratchpadOpen && (
                  <div className="space-y-2 pt-1">
                    <div>
                      <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Problem representation (optional)</div>
                      <textarea className={`${input} min-h-16 text-xs`} value={commit.problemRepresentation} onChange={(e) => setCommit({ ...commit, problemRepresentation: e.target.value })} placeholder="1-line summary (age/sex + tempo + key syndrome)…" />
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">Working differential (optional)</div>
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
    </div>
  );
}
