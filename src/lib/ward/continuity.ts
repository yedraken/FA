import type { WardEncounter as Case, WardTruthSheet, WardTurn } from "./types";
import { uid } from "../util/id";

export const skills = [
  "History",
  "Examination",
  "Red flags",
  "ECG",
  "Radiology",
  "Investigations",
  "Differential",
  "Management",
  "Medication reconciliation",
  "Escalation",
  "Deterioration",
  "SBAR",
  "Communication",
  "Avoiding premature closure",
];
export const levels = ["Foundation", "FY1", "FY2", "Registrar"];
export const teaching = [
  "Realistic NHS",
  "Supportive",
  "Socratic",
  "Strict examiner",
  "Hands-off",
];
export const help = [
  "Summarise established facts",
  "Name one outstanding domain",
  "Offer a subtle hint",
  "Explain the unresolved decision",
  "Demonstrate the next action",
  "Lead the review and request my handover",
];
export type Coaching = {
  role: string;
  message: string;
  style: string;
  help?: number;
  delegate?: boolean;
};
export type Review = {
  index: number;
  why: string;
  alternative: string;
  impact: string;
};
export function record(e: Case) {
  return {
    handoff: e.truth?.handoff,
    minute: e.clockMin,
    observations: e.vitalsLog,
    current: e.revealedVitals,
    ddx: e.preTestDdx,
    medications: e.medRec,
    orders: e.orders.map((o) => ({
      test: o.label,
      reason: o.hypothesis,
      ordered: o.orderedAtMin,
      read: o.studentRead,
      status:
        o.readyAtMin <= e.clockMin
          ? "released"
          : (o.exhibitReadyAtMin ?? Infinity) <= e.clockMin
            ? "image available"
            : "pending",
      result: o.readyAtMin <= e.clockMin ? o.result : undefined,
    })),
    timeline: e.turns.map(
      ({ atMin, kind, input, reply, coach, safety }, index) => ({
        index,
        atMin,
        kind,
        input,
        reply,
        coach,
        safety,
      }),
    ),
    hints: e.huddleHints,
  };
}
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(
        /\b(please|could|you|any|have|the|do|are|there|is|what|about|a|i|can|me|your)\b/g,
        " ",
      )
      .match(/[a-z0-9]+/g),
  );
function alike(a: string, b: string) {
  const x = words(a),
    y = words(b);
  return (
    x.size > 0 &&
    [...x].filter((w) => y.has(w)).length >= 0.75 * Math.max(x.size, y.size)
  );
}
export function looping(turns: WardTurn[]) {
  const t = turns.at(-1);
  if (!t || t.kind === "system") return false;
  return (
    turns
      .slice(-6, -1)
      .some(
        (p) =>
          p.kind === t.kind &&
          (t.kind === "advance"
            ? p === turns.at(-2)
            : alike(p.input, t.input) ||
              (!!t.coach && alike(p.reply, t.reply))),
      ) || /cannot resolve|unable to perform|not supported/i.test(t.reply)
  );
}
export function signature(t: WardTruthSheet) {
  return [
    t.diagnosis,
    t.chiefComplaint,
    t.setting,
    t.results
      .filter((r) => r.abnormal)
      .map((r) => r.result)
      .join(" "),
    t.keyActions.join(" "),
    t.clock.map((c) => c.event).join(" "),
    t.teachingPoints.join(" "),
  ].map((s) => s.replace(/\d+/g, "").slice(0, 180));
}
export function duplicate(a: WardTruthSheet, b: WardTruthSheet) {
  const x = signature(a),
    y = signature(b);
  return (
    alike(x[0], y[0]) &&
    alike(x[1], y[1]) &&
    x.slice(2).filter((s, i) => (!s && !y[i + 2]) || alike(s, y[i + 2]))
      .length >= 3
  );
}
export function profile(all: Case[]) {
  return skills
    .map((skill) => {
      const rows = all
        .filter((e) => e.evaluation?.skills?.[skill] != null)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 20);
      let sum = 0,
        total = 0;
      const scores = rows.map((e, i) => {
        const n = e.evaluation!.skills![skill];
        const weight =
          Math.pow(0.91, i) *
          (1 + 0.1 * levels.indexOf(e.level || "FY1")) *
          (e.turns.some((t) => t.coach?.help) ? 0.75 : 1);
        sum += n * weight;
        total += weight;
        return n;
      });
      return {
        skill,
        n: rows.length,
        contexts: new Set(rows.map((e) => e.truth?.diagnosis || e.topic)).size,
        score: Math.round(sum / (total || 1)),
        trend: scores.length > 1 ? scores[0] - scores[1] : 0,
        misses: scores.filter((x) => x < 60).length,
      };
    })
    .filter((x) => x.n)
    .sort((a, b) => a.score - b.score || b.misses - a.misses);
}
// Snapshot only mutable state. Never copy image payloads into checkpoints.
export function checkpoint(before: Case, after: Case): Case {
  if (after.turns.length <= before.turns.length || after.status === "done")
    return after;
  const {
    orders,
    medRec,
    preTestDdx,
    triageWarmup,
    huddleHints,
    clockMin,
    revealedVitals,
    vitalsLog,
    tasks,
  } = before;
  const cp = {
    medRec,
    preTestDdx,
    triageWarmup,
    huddleHints,
    clockMin,
    revealedVitals,
    vitalsLog,
    tasks,
    orders: orders.map((o) => ({
      id: o.id,
      studentRead: o.studentRead,
      result: o.result,
      abnormal: o.abnormal,
    })),
  };
  return {
    ...after,
    checkpoints: { ...before.checkpoints, [before.turns.length]: cp },
  };
}
export function replay(e: Case, index = 0): Case {
  const cp = e.checkpoints?.[index];
  if (!e.truth || (index && !cp)) throw Error("No saved decision point");
  const now = Date.now();
  return {
    ...e,
    id: uid("ward"),
    createdAt: now,
    updatedAt: now,
    commit: undefined,
    evaluation: undefined,
    status: "active",
    shiftId:undefined, checkpoints: {},
    tasks: cp?.tasks,
    medRec: cp?.medRec || [],
    triageWarmup: cp?.triageWarmup,
    preTestDdx: cp?.preTestDdx,
    huddleHints: cp?.huddleHints,
    clockMin: cp?.clockMin || 0,
    revealedVitals: cp?.revealedVitals || e.truth.vitals,
    vitalsLog: cp?.vitalsLog || e.vitalsLog?.slice(0, 1),
    turns: e.turns.slice(0, index || 1),
    orders:
      cp?.orders.map((o) => ({
        ...e.orders.find((x) => x.id === o.id)!,
        ...o,
        studentRead: o.studentRead,
        result: o.result,
        abnormal: o.abnormal,
      })) || [],
  };
}

// Validate legacy AI nudges locally against completed work.
export function guardNudge(e:Case, proposed:string){
 const asked=(q:string)=>e.huddleHints?.some(h=>alike(q,h.nudge))||e.turns.some(t=>t.coach&&alike(q,t.reply))
 const existing=e.orders.find(o=>proposed.toLowerCase().includes(o.label.toLowerCase())||
 (o.exhibitKind==="ecg"&&/ecg|ekg/i.test(proposed))||(o.exhibitKind==="cxr"&&/cxr|chest x.ray/i.test(proposed)))
 if(!asked(proposed)&&!(existing&&(/order|request|arrange|obtain|perform/i.test(proposed)||existing.studentRead)))return proposed
 const study=record(e).orders.find(o=>o.test===existing?.label)
 return [study?.read&&"You recorded “"+study.read+"”. How does that change your working diagnosis?",
 study?.status==="pending"&&study.test+" is pending. What cannot wait?",
 "Which change in the observation trend matters most?",
 "What information would change your escalation plan?",
 "What should the next clinician check first at handover?"].find(q=>q&&!asked(q))||"Review your decisions in the timeline, then commit or hand over."
}
