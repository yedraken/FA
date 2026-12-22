// Cross-tab persistent background runners for Ward Cases.
// Keeps compiling cases, patient turns, Registrar Huddle nudges, and debrief grading alive in module scope
// so navigating to another tab (Create, Media, PDFs, Review, etc.) NEVER aborts or discards the AI response.

import {
  getWardRuntime,
  getWardSession,
  updateWardSession,
  upsertBackgroundJob,
} from "../jobs/jobStore";
import { uid } from "../util/id";
import { advanceClock, applyTreatmentPhysiology, firedClockSummary, startEncounter, type StartOptions } from "./engine";
import {attachReport,isPendingRepeatOrder,missingReport} from "./reports";
import { requestWardReport,gradeWardEncounter, requestRegistrarHuddle, resolveWardTurn } from "./service";
import { informantFor, informantLabel } from "./presentation";
import { getEncounter, putEncounter } from "./store";
import type { WardCommit, WardEncounter, WardTurn } from "./types";

import {checkpoint,guardNudge} from "./continuity"
export const WARD_ENCOUNTER_UPDATED_EVENT = "fa-qbank:ward-encounter-updated";

function emitWardUpdate(encounterId: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(WARD_ENCOUNTER_UPDATED_EVENT, { detail: { encounterId } }));
  }
}

function setEncounterBusy(encId: string, label: string | null): void {
  updateWardSession((prev) => ({
    ...prev,
    busyByEncounter: { ...prev.busyByEncounter, [encId]: label },
  }));
}

function setEncounterError(encId: string, err: string | null): void {
  updateWardSession((prev) => ({
    ...prev,
    errorByEncounter: { ...prev.errorByEncounter, [encId]: err },
  }));
}

/** Cancels a running Ward turn/huddle/grade request only when the user explicitly clicks Stop. */
export function abortWardEncounterRequest(encId: string): void {
  const rt = getWardRuntime();
  rt.turnAbortByEncounter.get(encId)?.abort();
  rt.turnAbortByEncounter.delete(encId);
  setEncounterBusy(encId, null);
}

/** Cancels a running Ward compilation only when the user explicitly clicks Stop. */
export function abortWardStart(): void {
  const rt = getWardRuntime();
  rt.startAbortCtrl?.abort();
  rt.startAbortCtrl = null;
  updateWardSession({ starting: null });
}

/** Compiles a new Ward case in the background; survives route/tab changes and registers in the AppShell job bar. */
export async function startEncounterInBackground(
  o: StartOptions & { displayLabel?: string },
): Promise<WardEncounter | null> {
  const rt = getWardRuntime();
  rt.startAbortCtrl?.abort();
  const ctrl = new AbortController();
  rt.startAbortCtrl = ctrl;

  const blinded = !!o.blindedTopic;
  const safeLabel = blinded ? o.displayLabel || "Blinded admission" : o.displayLabel || o.topic || "Ward case";
  const jobId = "ward:compile";

  updateWardSession({
    starting: { label: safeLabel, blinded, startedAt: Date.now() },
    startError: null,
  });
  upsertBackgroundJob({
    id: jobId,
    kind: "ward",
    title: blinded ? "Compiling blinded Ward case" : `Compiling Ward · ${safeLabel.slice(0, 28)}`,
    detail: "Preparing hidden truth sheet, vitals & clock…",
    status: "running",
    href: "/ward/",
  });

  try {
    const enc = await startEncounter({ ...o, signal: ctrl.signal });
    updateWardSession({
      activeEncounterId: enc.id,
      starting: null,
      startError: null,
    });
    const readyTitle = enc.blindedTopic
      ? `Blinded case ready · ${enc.truth?.chiefComplaint || "Ward admission"}`
      : `Ward ready · ${enc.truth?.title || enc.topic}`;
    upsertBackgroundJob({
      id: jobId,
      kind: "ward",
      title: readyTitle.slice(0, 48),
      detail: "Click to open bedside handover",
      status: "done",
      href: `/ward/?id=${encodeURIComponent(enc.id)}`,
    });
    emitWardUpdate(enc.id);
    return enc;
  } catch (e) {
    if (ctrl.signal.aborted) {
      upsertBackgroundJob({
        id: jobId,
        kind: "ward",
        title: "Ward compile stopped",
        detail: "Cancelled by user",
        status: "done",
        href: "/ward/",
      });
      return null;
    }
    const msg = (e as Error).message || "Could not compile case.";
    updateWardSession({ starting: null, startError: msg });
    upsertBackgroundJob({
      id: jobId,
      kind: "ward",
      title: "Ward compile failed",
      detail: msg,
      status: "error",
      href: "/ward/",
    });
    return null;
  } finally {
    if (rt.startAbortCtrl === ctrl) rt.startAbortCtrl = null;
  }
}

/** Runs a patient ask / exam / treatment / SBAR escalation turn in the background and persists directly to IndexedDB. */
export async function runWardTurnInBackground(
  encId: string,
  kind: "ask" | "treat" | "examine" | "escalate",
  inputText: string,
  source?: WardTurn["source"],
): Promise<WardEncounter | null> {
  const clean = inputText.trim();
  if (!clean) return null;
  const cur = await getEncounter(encId);
  if (!cur?.truth || cur.status === "done") return null;

  const rt = getWardRuntime();
  rt.turnAbortByEncounter.get(encId)?.abort();
  const ctrl = new AbortController();
  rt.turnAbortByEncounter.set(encId, ctrl);

  const from = kind === "ask" ? source : undefined;
  const label =
    kind === "ask"
      ? from ? `${informantLabel(informantFor(cur.truth)).split(" · ")[0]} replying…` : "Patient replying…"
      : kind === "examine"
        ? "Checking bedside sign…"
        : kind === "escalate"
          ? "Calling on-call Registrar…"
          : "Resolving treatment…";
  const jobId = `ward:turn:${encId}`;
  const jobTitle = cur.blindedTopic
    ? `Ward · ${cur.truth.chiefComplaint || "Blinded case"}`
    : `Ward · ${(cur.truth.title || cur.topic).slice(0, 28)}`;

  setEncounterBusy(encId, label);
  setEncounterError(encId, null);
  upsertBackgroundJob({
    id: jobId,
    kind: "ward",
    title: jobTitle,
    detail: label,
    status: "running",
    href: `/ward/?id=${encodeURIComponent(encId)}`,
  });

  try {
    const fired = firedClockSummary(cur);
    const res = await resolveWardTurn(cur.truth, cur.turns.filter(t=>!t.coach), { kind, input: clean, ...(from ? { source: from } : {}) }, cur.clockMin, ctrl.signal, {
      personality:cur.personality,noisyPatient: !!cur.noisyPatient, currentVitals: cur.revealedVitals ?? cur.truth.vitals, medRec: cur.medRec, clockEvents: fired.events,
    });
    const latest = (await getEncounter(encId)) ?? cur;
    const turn: WardTurn = {
      id: uid("t"),
      atMin: latest.clockMin,
      kind,
      input: clean,
      reply: res.reply,
      revealed: res.revealed,
      ...(from ? { source: from } : {}),
      ...(res.answered ? { answered: res.answered } : {}),
      ...(res.delivery ? { delivery: res.delivery } : {}),
      ...(res.safety ? { safety: res.safety } : {}),
      ...(typeof res.stabilized === "boolean" ? { stabilized: res.stabilized } : {}),
    };
    let updated: WardEncounter = { ...latest, turns: [...latest.turns, turn] };
    if (kind === "treat") {
      updated = applyTreatmentPhysiology(updated, clean, { safety: res.safety, vitalsDelta: res.vitalsDelta });
    }
    // Finding or phoning the relative takes a few minutes the first time.
    const firstCall = !!from && !latest.turns.some((t) => t.source === "collateral");
    updated = advanceClock(updated, kind === "treat" ? 10 : kind === "escalate" || firstCall ? 5 : 2, true);
    const saved = await putEncounter(checkpoint(latest,updated));
    upsertBackgroundJob({
      id: jobId,
      kind: "ward",
      title: jobTitle,
      detail: kind === "ask" ? (from ? "Collateral history ready" : "Patient replied") : kind === "examine" ? "Exam sign ready" : kind === "escalate" ? "Registrar replied" : "Treatment resolved",
      status: "done",
      href: `/ward/?id=${encodeURIComponent(encId)}`,
    });
    emitWardUpdate(encId);
    return saved;
  } catch (e) {
    if (!ctrl.signal.aborted) {
      const msg = (e as Error).message || "Turn failed.";
      setEncounterError(encId, msg);
      upsertBackgroundJob({
        id: jobId,
        kind: "ward",
        title: jobTitle,
        detail: msg,
        status: "error",
        href: `/ward/?id=${encodeURIComponent(encId)}`,
      });
    }
    return null;
  } finally {
    if (rt.turnAbortByEncounter.get(encId) === ctrl) rt.turnAbortByEncounter.delete(encId);
    setEncounterBusy(encId, null);
  }
}

/** Generates a missing baseline or case-grounded serial repeat report in the background. */
export async function runReportInBackground(encId:string,orderId:string){
  const cur=await getEncounter(encId)
  const order=cur?.orders.find(o=>o.id===orderId)
  const active=getWardRuntime().turnAbortByEncounter
  if(!cur?.truth || cur.status==="done" || !order || !missingReport(order) || order.readyAtMin>cur.clockMin || active.has(encId))return null
  const ctrl=new AbortController()
  active.set(encId,ctrl)
  const isRepeat = isPendingRepeatOrder(order);
  const job={id:"ward:turn:"+encId,kind:"ward" as const,title:"Ward · "+order.label+(isRepeat ? ` (#${order.repeatNumber})` : ""),href:"/ward/?id="+encodeURIComponent(encId)}
  setEncounterBusy(encId,isRepeat ? "Simulating repeat lab trend…" : "Preparing report…")
  setEncounterError(encId,null)
  upsertBackgroundJob({...job,detail:isRepeat ? "Computing case-grounded repeat result…" : "Preparing simulated report…",status:"running"})
  try{
    const priorOrder = isRepeat
      ? [...cur.orders].reverse().find((o) => o.id !== order.id && o.label.toLowerCase() === order.label.toLowerCase() && o.result && !missingReport(o))
      : undefined;
    const treatments = cur.turns
      .filter((t) => t.kind === "treat" || t.kind === "medrec")
      .map((t) => `T+${t.atMin}m: ${t.input}${t.safety ? ` [SAFETY: ${t.safety}]` : ""}`);
    const fired = firedClockSummary(cur);
    const report=await requestWardReport(
      cur.truth,
      order.label,
      ctrl.signal,
      {
        ...(isRepeat ? { repeatNumber: order.repeatNumber ?? 2, priorResult: priorOrder?.result } : {}),
        treatments,
        clockMin: cur.clockMin,
        liveVitals: cur.revealedVitals ?? cur.truth.vitals,
        clockEvents: fired.events,
        labEffects: fired.labEffects,
      },
    )
    const latest=await getEncounter(encId)
    ctrl.signal.throwIfAborted()
    if(!latest || latest.status==="done")throw Error("Encounter is no longer active.")
    const saved=await putEncounter(attachReport(latest,orderId,report))
    upsertBackgroundJob({...job,detail:"Report ready",status:"done"})
    emitWardUpdate(encId)
    return saved
  }catch(e){
    if(!ctrl.signal.aborted){
      const detail=(e as Error).message || "Could not generate report"
      setEncounterError(encId,detail)
      upsertBackgroundJob({...job,detail,status:"error"})
    }
    return null
  }finally{
    if(active.get(encId)===ctrl){active.delete(encId);setEncounterBusy(encId,null)}
  }
}

export async function runRegistrarHuddleInBackground(encId: string): Promise<WardEncounter | null> {
  const cur = await getEncounter(encId);
  if (!cur?.truth || cur.status === "done") return null;

  const rt = getWardRuntime();
  rt.turnAbortByEncounter.get(encId)?.abort();
  const ctrl = new AbortController();
  rt.turnAbortByEncounter.set(encId, ctrl);

  const jobId = `ward:turn:${encId}`;
  const jobTitle = cur.blindedTopic
    ? `Ward · ${cur.truth.chiefComplaint || "Blinded case"}`
    : `Ward · ${(cur.truth.title || cur.topic).slice(0, 28)}`;

  setEncounterBusy(encId, "Consulting Registrar for a Socratic nudge…");
  setEncounterError(encId, null);
  upsertBackgroundJob({
    id: jobId,
    kind: "ward",
    title: jobTitle,
    detail: "Registrar Huddle in progress…",
    status: "running",
    href: `/ward/?id=${encodeURIComponent(encId)}`,
  });

  try {
    const proposed = await requestRegistrarHuddle(cur.truth, cur.turns.filter(t=>!t.coach), cur.orders, cur.clockMin, ctrl.signal);
    const latest = (await getEncounter(encId)) ?? cur;
    const nudge=guardNudge(latest,proposed)
    const hint = { atMin: latest.clockMin, nudge };
    const turn: WardTurn = {
      id: uid("t"),
      atMin: latest.clockMin,
      kind: "note",
      input: "Registrar Huddle (Socratic nudge)",
      reply: `Registrar: "${nudge}"`,
    };
    const saved = await putEncounter(checkpoint(latest,{
      ...latest,
      huddleHints: [...(latest.huddleHints ?? []), hint],
      turns: [...latest.turns, turn],
    }));
    upsertBackgroundJob({
      id: jobId,
      kind: "ward",
      title: jobTitle,
      detail: "Registrar nudge ready",
      status: "done",
      href: `/ward/?id=${encodeURIComponent(encId)}`,
    });
    emitWardUpdate(encId);
    return saved;
  } catch (e) {
    if (!ctrl.signal.aborted) {
      const msg = (e as Error).message || "Registrar Huddle failed.";
      setEncounterError(encId, msg);
      upsertBackgroundJob({
        id: jobId,
        kind: "ward",
        title: jobTitle,
        detail: msg,
        status: "error",
        href: `/ward/?id=${encodeURIComponent(encId)}`,
      });
    }
    return null;
  } finally {
    if (rt.turnAbortByEncounter.get(encId) === ctrl) rt.turnAbortByEncounter.delete(encId);
    setEncounterBusy(encId, null);
  }
}

/** Grades the final Ward commitment in the background, saves debrief directly to IndexedDB, and notifies the job bar. */
export async function gradeEncounterInBackground(
  encId: string,
  finalCommit: WardCommit,
): Promise<WardEncounter | null> {
  const cur = await getEncounter(encId);
  if (!cur?.truth) return null;

  const rt = getWardRuntime();
  rt.turnAbortByEncounter.get(encId)?.abort();
  const ctrl = new AbortController();
  rt.turnAbortByEncounter.set(encId, ctrl);

  const jobId = `ward:grade:${encId}`;
  const jobTitle = cur.blindedTopic
    ? `Debrief · ${cur.truth.chiefComplaint || "Blinded case"}`
    : `Debrief · ${(cur.truth.title || cur.topic).slice(0, 28)}`;

  setEncounterBusy(encId, "Attending is grading your reasoning & building debrief…");
  setEncounterError(encId, null);
  upsertBackgroundJob({
    id: jobId,
    kind: "ward",
    title: jobTitle,
    detail: "Grading case & auditing Hx/Exam coverage…",
    status: "running",
    href: `/ward/?id=${encodeURIComponent(encId)}`,
  });

  try {
    const evaluation = await gradeWardEncounter(cur.truth, cur.turns.filter(t=>!t.coach), cur.orders, finalCommit, {
      medRec: cur.medRec,
      preTestDdx: cur.preTestDdx,
      triageWarmup: cur.triageWarmup,
      huddleHints: cur.huddleHints,
      signal: ctrl.signal,
    });
    const latest = (await getEncounter(encId)) ?? cur;
    const indices=cur.turns.flatMap((t,i)=>t.coach?[]:[i])
    for(const d of evaluation.decisions||[])d.index=indices[d.index]??-1
    for(const d of evaluation.turnSignals||[])d.turnIndex=indices[d.turnIndex]??-1
    const saved = await putEncounter({
      ...latest,
      commit: finalCommit,
      evaluation,
      status: "done",
    });
    try {
      const {wardCards}=await import("../conceptStore");
      const cards=wardCards(saved);
      if(cards.length) {
        const {addFlashcards}=await import("../notes");
        await addFlashcards(cards,{questionId:saved.questionId,topic:saved.topic,system:saved.system,sourceType:"ward",parentSourceId:saved.id,deck:"ward_dominoes"});
      }
    } catch(error){console.warn("Could not save Ward review cards",error)}
    // Clear saved commit draft for this encounter once completed
    const drafts = { ...getWardSession().draftByEncounter };
    delete drafts[encId];
    updateWardSession({ draftByEncounter: drafts });

    upsertBackgroundJob({
      id: jobId,
      kind: "ward",
      title: `Debrief ready (${evaluation.score}/100)`,
      detail: `${saved.truth?.diagnosis || saved.topic} — click to review`,
      status: "done",
      href: `/ward/?id=${encodeURIComponent(encId)}`,
    });
    emitWardUpdate(encId);
    return saved;
  } catch (e) {
    if (!ctrl.signal.aborted) {
      const msg = (e as Error).message || "Grading failed.";
      setEncounterError(encId, msg);
      upsertBackgroundJob({
        id: jobId,
        kind: "ward",
        title: jobTitle,
        detail: msg,
        status: "error",
        href: `/ward/?id=${encodeURIComponent(encId)}`,
      });
    }
    return null;
  } finally {
    if (rt.turnAbortByEncounter.get(encId) === ctrl) rt.turnAbortByEncounter.delete(encId);
    setEncounterBusy(encId, null);
  }
}
