// Encounter engine: starting a case, and the turns that don't need the AI (examination by system, orders,
// the clock, timed pages). Pure functions over a WardEncounter, so they're testable.

import { getOne } from "../db/qbankDb";
import { examOf, type Exam, type OrganSystem } from "../types";
import { uid } from "../util/id";
import { curatedLinksFor, CURATED_LINKS } from "./ddxCatalog";
import { ORDER_CATALOG, findResult, orderDef } from "./orderCatalog";
import { rollModifier } from "./scoring";
import { compileWardEncounter, questionTopic } from "./service";
import { getBridge, loadCatalog, putEncounter } from "./store";
import type { CausalLink, WardEncounter, WardModifier, WardTruthSheet, WardTurn } from "./types";

export interface StartOptions {
  topic?: string;
  questionId?: string;
  ddxId?: string;
  linkId?: string;
  chainId?: string;
  mode: "disclosure" | "trajectory_48h";
  modifier: WardModifier | "realistic";
  exam?: Exam;
  signal?: AbortSignal;
}

async function findLink(linkId?: string, chainId?: string, ddxSchemaLinks: CausalLink[] = []): Promise<CausalLink | undefined> {
  if (!linkId) return undefined;
  const cur = CURATED_LINKS.find((l) => l.id === linkId);
  if (cur) {
    const { schemaIds: _s, ...l } = cur;
    return l;
  }
  const fromSchema = ddxSchemaLinks.find((l) => l.id === linkId);
  if (fromSchema) return fromSchema;
  if (chainId) {
    const b = await getBridge(chainId);
    return [...(b?.downstreamChains ?? []), ...(b?.upstreamTriggers ?? [])].find((l) => l.id === linkId);
  }
  return undefined;
}

/** Compiles the hidden truth sheet and saves a new active encounter. */
export async function startEncounter(o: StartOptions): Promise<WardEncounter> {
  const q = o.questionId ? await getOne("questions", o.questionId) : undefined;
  const catalog = await loadCatalog();
  const schema = o.ddxId ? catalog.find((s) => s.id === o.ddxId) : undefined;
  const link = await findLink(o.linkId, o.chainId, schema?.causalLinks);
  const blind = o.modifier === "realistic" && !link;
  const modifier: WardModifier = link ? "causal_domino" : o.modifier === "realistic" ? rollModifier() : o.modifier;
  const qt = q ? questionTopic(q) : undefined;
  const topic = o.topic || qt?.topic || schema?.presentingProblem || link?.fromTopic || "an acute medical admission";
  const domino = modifier === "causal_domino" && !link ? curatedLinksFor(topic)[0] : link;
  const exam = o.exam ?? (q ? examOf(q) : "step1");
  const truth = await compileWardEncounter({
    mode: o.mode,
    modifier,
    topic,
    context: [qt?.context, schema ? `Presenting problem: ${schema.presentingProblem}` : ""].filter(Boolean).join("\n") || undefined,
    exam,
    schema,
    link: domino,
    signal: o.signal,
  });
  const now = Date.now();
  const enc: WardEncounter = {
    id: uid("ward"),
    mode: o.mode,
    ...(q ? { questionId: q.id } : {}),
    topic,
    system: (q?.system ?? schema?.system ?? "Multisystem") as OrganSystem,
    exam,
    modifier,
    blindModifier: blind,
    status: "active",
    truth,
    clockMin: 0,
    turns: [{ id: uid("t"), atMin: 0, kind: "system", input: "Page", reply: `📟 ${truth.handoff}` }],
    orders: [],
    revealedVitals: truth.vitals,
    createdAt: now,
    updatedAt: now,
  };
  return putEncounter(enc);
}

// ---------------------------------------------------------------------------------------------
// Local turns

export const EXAM_SYSTEMS = ["General appearance", "Cardiovascular", "Respiratory", "Abdomen", "Neurological", "Skin", "Extremities / legs", "Head & neck"];

const n = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();
const SYSTEM_ALIASES: Record<string, string[]> = {
  "General appearance": ["general", "appearance", "overall", "inspection"],
  Cardiovascular: ["cardio", "cvs", "heart", "cardiac"],
  Respiratory: ["resp", "chest", "lung", "pulmonary"],
  Abdomen: ["abdo", "abdomen", "gi", "gastro"],
  Neurological: ["neuro", "cns", "mental"],
  Skin: ["skin", "derm", "integument"],
  "Extremities / legs": ["extrem", "leg", "limb", "peripher", "musculo"],
  "Head & neck": ["head", "neck", "heent", "eyes", "ent", "thyroid"],
};

/** Examination by system straight from the truth sheet (normal if the sheet has nothing there). */
export function examineLocally(truth: WardTruthSheet, system: string): string {
  const keys = [n(system), ...(SYSTEM_ALIASES[system] ?? [])].filter(Boolean);
  const hits = truth.exam.filter((e) => {
    const es = n(e.system);
    return es.length > 0 && keys.some((k) => es.includes(k) || k.includes(es));
  });
  if (hits.length) return hits.map((h) => h.finding).join(" ");
  return system === "General appearance" ? "Appears as described at handover; no additional findings." : "Unremarkable.";
}

/** Places an order: result is taken from the truth sheet (else within normal limits) and arrives after the turnaround. */
export function placeOrder(enc: WardEncounter, label: string): WardEncounter {
  const truth = enc.truth!;
  const def = orderDef(label) ?? ORDER_CATALOG.find((o) => o.label === label);
  const turnaround = def?.turnaroundMin ?? 60;
  const r = findResult(truth.results, def?.label ?? label, def?.aka ?? []);
  const order = {
    id: uid("o"),
    label: def?.label ?? label,
    orderedAtMin: enc.clockMin,
    readyAtMin: enc.clockMin + turnaround,
    result: r?.result ?? (def?.category === "Imaging" ? "No acute abnormality reported." : "Within normal limits."),
    abnormal: r?.abnormal ?? false,
  };
  const turn: WardTurn = { id: uid("t"), atMin: enc.clockMin, kind: "order", input: order.label, reply: turnaround <= 10 ? "Done." : `Ordered — expected in about ${fmtDuration(turnaround)}.` };
  const next = { ...enc, orders: [...enc.orders, order], turns: [...enc.turns, turn] };
  // instant bedside tests come back straight away
  return turnaround <= 10 ? advanceClock(next, turnaround, true) : next;
}

export function fmtDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function fmtClock(min: number, mode: WardEncounter["mode"]): string {
  if (mode === "trajectory_48h") {
    const start = 18 * 60; // admitted at 18:00 on day 1
    const t = start + min;
    const day = Math.floor(t / 1440) + 1;
    const hh = String(Math.floor((t % 1440) / 60)).padStart(2, "0");
    const mm = String(t % 60).padStart(2, "0");
    return `Day ${day} · ${hh}:${mm}`;
  }
  return `T+${fmtDuration(min)}`;
}

/** Moves the clock: delivers results that are now ready and fires any timed pages (clock nodes) passed. */
export function advanceClock(enc: WardEncounter, minutes: number, silent = false): WardEncounter {
  const truth = enc.truth!;
  const from = enc.clockMin ?? 0;
  const to = from + Math.max(0, minutes);
  const existingTurns = enc.turns ?? [];
  const existingOrders = enc.orders ?? [];
  const turns: WardTurn[] = [];
  const ready = existingOrders.filter((o) => o.readyAtMin <= to && !existingTurns.some((t) => t.kind === "system" && t.input === `result:${o.id}`));
  for (const o of ready.sort((a, b) => a.readyAtMin - b.readyAtMin))
    turns.push({ id: uid("t"), atMin: o.readyAtMin, kind: "system", input: `result:${o.id}`, reply: `🧪 ${o.label}: ${o.result}`, ...(o.abnormal ? { revealed: [`${o.label}: ${o.result}`] } : {}) });
  (truth.clock ?? []).forEach((node, idx) => {
    const key = `clock:${idx}:${node.atMin}`;
    const legacyKey = `clock:${node.atMin}`;
    if (node.atMin > from && node.atMin <= to && !existingTurns.some((t) => t.input === key || t.input === legacyKey)) {
      const findings = node.findings ?? [];
      turns.push({
        id: uid("t"),
        atMin: node.atMin,
        kind: "system",
        input: key,
        reply: `📟 ${node.label ? `${node.label} — ` : ""}${node.event}${findings.length ? `\n${findings.map((f) => `• ${f}`).join("\n")}` : ""}`,
        revealed: findings,
      });
    }
  });
  if (minutes > 0 && !silent) turns.unshift({ id: uid("t"), atMin: from, kind: "advance", input: `Wait ${fmtDuration(minutes)}`, reply: `Time moves on to ${fmtClock(to, enc.mode)}.` });
  turns.sort((a, b) => a.atMin - b.atMin);
  return { ...enc, clockMin: to, turns: [...existingTurns, ...turns] };
}

/** Minutes until the next timed page or pending result (for "skip to next event"). */
export function minutesToNextEvent(enc: WardEncounter): number | null {
  const t = enc.clockMin ?? 0;
  const next = [
    ...(enc.truth?.clock ?? []).map((c) => c.atMin).filter((m) => m > t),
    ...(enc.orders ?? []).map((o) => o.readyAtMin).filter((m) => m > t),
  ].sort((a, b) => a - b)[0];
  return next == null ? null : next - t;
}

/** Facts the student has uncovered so far (for the chart column). */
export function revealedFacts(enc: WardEncounter): string[] {
  const out: string[] = [];
  for (const t of enc.turns ?? []) for (const r of t.revealed ?? []) if (!out.includes(r)) out.push(r);
  return out;
}
