// Import log: a step-by-step record of what each import did — which engine read which page, what the parser found,
// why a page was sent to the AI, every AI call (model, size, time, errors) and how figures were placed.
// The last few runs are kept on this device so a failed import can be copied and sent for debugging.

import { useSyncExternalStore } from "react";
import { addCallObserver, type CallRecord } from "../ai/providers";

export type LogLevel = "step" | "info" | "decision" | "ai" | "warn" | "error";

export interface LogEntry {
  /** ms since the run started */
  t: number;
  level: LogLevel;
  msg: string;
  detail?: string;
}

export type LogKind = "import" | "generate" | "extract";

export interface LogRun {
  id: string;
  /** Which log this run belongs to (older runs without it are imports) */
  kind?: LogKind;
  title: string;
  startedAt: number;
  endedAt?: number;
  outcome?: "done" | "error" | "cancelled";
  summary?: string;
  entries: LogEntry[];
  aiCalls: number;
  aiMs: number;
  aiChars: number;
}

const KEY = "fa-qbank:import-logs";
const EVENT = "fa-qbank:import-logs-changed";
const MAX_RUNS = 6;
const MAX_ENTRIES = 3000;
const MAX_DETAIL = 4000;

let runs: LogRun[] | null = null;

function load(): LogRun[] {
  if (runs) return runs;
  try {
    runs = typeof window === "undefined" ? [] : ((JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as LogRun[]) ?? []);
  } catch {
    runs = [];
  }
  return runs;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persist(now = false) {
  const write = () => {
    saveTimer = null;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(load()));
    } catch {
      // storage full: keep fewer runs
      try {
        runs = load().slice(0, 2);
        window.localStorage.setItem(KEY, JSON.stringify(runs));
      } catch {
        /* give up quietly — the in-memory log still works */
      }
    }
  };
  if (typeof window === "undefined") return;
  if (now) {
    if (saveTimer) clearTimeout(saveTimer);
    write();
  } else if (!saveTimer) saveTimer = setTimeout(write, 800);
}

let version = 0;
function changed() {
  version++;
  snapshot = null;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

let snapshot: LogRun[] | null = null;
export function getImportLogs(): LogRun[] {
  if (!snapshot) snapshot = load().map((r) => ({ ...r, entries: r.entries.slice() }));
  return snapshot;
}

const EMPTY_LOGS: LogRun[] = [];

export function useImportLogs(): LogRun[] {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    getImportLogs,
    () => EMPTY_LOGS,
  );
}

export function clearImportLogs(kind?: LogKind) {
  runs = kind ? load().filter((r) => (r.kind ?? "import") !== kind) : [];
  persist(true);
  changed();
}

export interface RunLogger {
  readonly run: LogRun;
  step(msg: string, detail?: unknown): void;
  info(msg: string, detail?: unknown): void;
  decision(msg: string, detail?: unknown): void;
  warn(msg: string, detail?: unknown): void;
  error(msg: string, detail?: unknown): void;
  end(outcome: "done" | "error" | "cancelled", summary?: string): void;
}

function toDetail(d: unknown): string | undefined {
  if (d == null) return undefined;
  const s = typeof d === "string" ? d : JSON.stringify(d, null, 1);
  return s.length > MAX_DETAIL ? `${s.slice(0, MAX_DETAIL)}… (${s.length - MAX_DETAIL} more chars)` : s;
}

function describeCall(r: CallRecord): string {
  const kb = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  return `${r.label} → ${r.provider}/${r.model}${r.routed ? " (image reader)" : ""} · ${r.images ? `${r.images} image(s) + ` : ""}${kb(r.promptChars)} chars in → ${kb(r.outputChars)} out · ${(r.ms / 1000).toFixed(1)}s${r.literal ? " · literal" : ""}${r.ok ? "" : ` · FAILED: ${r.error}`}`;
}

const active = new Map<LogKind, RunLogger>();
/** AI calls are attributed to a run by their label prefix. */
const LABEL_PREFIX: Record<LogKind, string> = { import: "import:", generate: "gen:", extract: "facts:" };

/**
 * Start logging a new run (an import, or a question-generation run). Every AI call made while it is active, whose
 * label belongs to that kind, is logged too. A new run replaces a running one of the same kind only.
 */
export function startImportLog(title: string, kind: LogKind = "import"): RunLogger {
  active.get(kind)?.end("cancelled", "Replaced by a new run");
  const t0 = Date.now();
  const run: LogRun = { id: `log_${t0.toString(36)}_${kind}`, kind, title, startedAt: t0, entries: [], aiCalls: 0, aiMs: 0, aiChars: 0 };
  const list = load();
  list.unshift(run);
  // keep the newest MAX_RUNS of each kind
  const counts: Record<string, number> = {};
  for (let i = 0; i < list.length; i++) {
    const k = list[i].kind ?? "import";
    counts[k] = (counts[k] ?? 0) + 1;
    if (counts[k] > MAX_RUNS) list.splice(i--, 1);
  }
  let ended = false;
  const add = (level: LogLevel, msg: string, detail?: unknown) => {
    if (ended) return;
    if (run.entries.length >= MAX_ENTRIES) {
      if (run.entries.length === MAX_ENTRIES) run.entries.push({ t: Date.now() - t0, level: "warn", msg: "Log full — later entries dropped." });
      return;
    }
    run.entries.push({ t: Date.now() - t0, level, msg, detail: toDetail(detail) });
    persist();
    changed();
  };
  const unsubscribe = addCallObserver((r) => {
    if (!r.label.startsWith(LABEL_PREFIX[kind])) return;
    run.aiCalls++;
    run.aiMs += r.ms;
    run.aiChars += r.outputChars;
    add(r.ok ? "ai" : "error", describeCall(r));
  });
  const logger: RunLogger = {
    run,
    step: (m, d) => add("step", m, d),
    info: (m, d) => add("info", m, d),
    decision: (m, d) => add("decision", m, d),
    warn: (m, d) => add("warn", m, d),
    error: (m, d) => add("error", m, d),
    end: (outcome, summary) => {
      if (ended) return;
      add(outcome === "error" ? "error" : "step", `Finished: ${outcome}${summary ? ` — ${summary}` : ""}`);
      ended = true;
      unsubscribe();
      run.endedAt = Date.now();
      run.outcome = outcome;
      run.summary = summary;
      if (active.get(kind) === logger) active.delete(kind);
      persist(true);
      changed();
    },
  };
  active.set(kind, logger);
  add("step", `Started: ${title}`);
  return logger;
}

/** Plain-text version of a run, for Copy / Download. */
export function formatImportLog(run: LogRun): string {
  const ts = (ms: number) => `+${(ms / 1000).toFixed(1).padStart(6)}s`;
  const head = [
    `Medical Question Bank (MQB) — ${run.kind === "generate" ? "question generation" : run.kind === "extract" ? "fact extraction" : "import"} log`,
    `${run.title}`,
    `Started ${new Date(run.startedAt).toLocaleString()}${run.endedAt ? ` · took ${((run.endedAt - run.startedAt) / 1000).toFixed(1)}s` : " · still running"}${run.outcome ? ` · ${run.outcome}` : ""}`,
    `AI calls: ${run.aiCalls} · ${(run.aiMs / 1000).toFixed(1)}s of AI time · ${run.aiChars} chars returned`,
    run.summary ? `Result: ${run.summary}` : "",
    "",
  ].filter((l, i) => l || i === 5);
  const body = run.entries.map((e) => `${ts(e.t)} ${e.level.toUpperCase().padEnd(8)} ${e.msg}${e.detail ? `\n${e.detail.replace(/^/gm, "              ")}` : ""}`);
  return [...head, ...body].join("\n");
}

/** Test hook: forget the in-memory copy. */
export function _resetImportLogsForTests() {
  runs = [];
  snapshot = null;
  version = 0;
}
