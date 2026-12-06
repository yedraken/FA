"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { btn } from "@/components/ui/buttons";
import { clearImportLogs, formatImportLog, useImportLogs, type LogKind, type LogLevel } from "@/lib/import/importLog";

const LEVEL_STYLE: Record<LogLevel, string> = {
  step: "text-app-text font-medium",
  info: "text-app-muted",
  decision: "text-app-accent",
  ai: "text-app-good",
  warn: "text-app-amber",
  error: "text-app-bad font-medium",
};
const LEVEL_TAG: Record<LogLevel, string> = { step: "STEP", info: "info", decision: "DECIDE", ai: "AI", warn: "WARN", error: "ERROR" };

/** Collapsible, live view of the import log with copy / download and the last few runs. */
export function ImportLogPanel({ running, kinds = ["import"], title = "Import log" }: { running: boolean; kinds?: LogKind[]; title?: string }) {
  const allRuns = useImportLogs();
  const kindKey = kinds.join(",");
  const runs = useMemo(() => allRuns.filter((r) => kindKey.split(",").includes(r.kind ?? "import")), [allRuns, kindKey]);
  const kind = kinds[0];
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [filter, setFilter] = useState<"all" | "ai" | "problems">("all");
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const endRef = useRef<HTMLDivElement>(null);
  const run = runs[Math.min(sel, Math.max(0, runs.length - 1))];

  useEffect(() => {
    if (running) setSel(0);
  }, [running]);
  useEffect(() => {
    if (open && running && sel === 0) endRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, running, sel, run?.entries.length]);

  const entries = useMemo(() => {
    const all = run?.entries ?? [];
    if (filter === "ai") return all.map((e, i) => ({ e, i })).filter(({ e }) => e.level === "ai" || (e.level === "error" && /→/.test(e.msg)));
    if (filter === "problems") return all.map((e, i) => ({ e, i })).filter(({ e }) => e.level === "warn" || e.level === "error" || e.level === "decision");
    return all.map((e, i) => ({ e, i }));
  }, [run, filter]);

  if (!runs.length) return null;
  const problems = run ? run.entries.filter((e) => e.level === "warn" || e.level === "error").length : 0;

  const download = () => {
    if (!run) return;
    const blob = new Blob([formatImportLog(run)], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${kind}-log-${new Date(run.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <details className="w-full rounded-lg border border-app-border text-sm" open={open} onToggle={(e: { currentTarget: HTMLDetailsElement }) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer select-none px-3 py-2 font-medium">
        {title}
        {run && (
          <span className="ml-2 text-xs font-normal text-app-muted">
            {run.outcome ? run.outcome : "running…"} · {run.entries.length} entries · {run.aiCalls} AI call(s)
            {problems ? <span className="text-app-amber"> · {problems} warning(s)</span> : null}
          </span>
        )}
      </summary>
      {run && (
        <div className="space-y-2 border-t border-app-border px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <select className="rounded-md border border-app-border bg-app-surface px-2 py-1 text-xs" value={sel} onChange={(e) => setSel(Number(e.target.value))} aria-label="Import run">
              {runs.map((r, i) => (
                <option key={r.id} value={i}>
                  {new Date(r.startedAt).toLocaleTimeString()} — {r.title} ({r.outcome ?? "running"})
                </option>
              ))}
            </select>
            <div className="flex overflow-hidden rounded-md border border-app-border text-xs" role="radiogroup" aria-label="Filter log">
              {(["all", "ai", "problems"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={filter === f}
                  className={`px-2 py-1 ${filter === f ? "bg-app-accent text-white" : "text-app-muted"}`}
                  onClick={() => setFilter(f)}
                >
                  {f === "all" ? "Everything" : f === "ai" ? "AI calls" : "Decisions & problems"}
                </button>
              ))}
            </div>
            <span className="ml-auto flex gap-1">
              <button
                type="button"
                className={btn.ghost}
                onClick={() =>
                  void navigator.clipboard?.writeText(formatImportLog(run)).then(
                    () => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    },
                    () => setCopied(false),
                  )
                }
              >
                {copied ? "✓ Copied" : "Copy"}
              </button>
              <button type="button" className={btn.ghost} onClick={download}>
                Download .txt
              </button>
              <button type="button" className={btn.ghost} onClick={() => kinds.forEach((k) => clearImportLogs(k))} disabled={running}>
                Clear
              </button>
            </span>
          </div>
          <p className="text-xs text-app-muted">
            AI time {(run.aiMs / 1000).toFixed(1)}s · {run.aiChars.toLocaleString()} characters returned
            {run.endedAt ? ` · whole run ${((run.endedAt - run.startedAt) / 1000).toFixed(1)}s` : ""}. Click an entry with ▸ to see its details. The log stays on this
            device; question text appears only in OCR previews.
          </p>
          <div className="max-h-96 overflow-auto rounded-md bg-app-bg p-2 font-mono text-[11px] leading-relaxed">
            {entries.map(({ e, i }) => (
              <div key={i} className={LEVEL_STYLE[e.level]}>
                <button
                  type="button"
                  className="w-full text-left"
                  onClick={() =>
                    e.detail &&
                    setExpanded((s) => {
                      const n = new Set(s);
                      if (n.has(i)) n.delete(i);
                      else n.add(i);
                      return n;
                    })
                  }
                >
                  <span className="text-app-muted">+{(e.t / 1000).toFixed(1).padStart(5)}s </span>
                  <span className="inline-block w-12">{LEVEL_TAG[e.level]}</span>
                  {e.detail ? (expanded.has(i) ? "▾ " : "▸ ") : ""}
                  {e.msg}
                </button>
                {e.detail && expanded.has(i) && <pre className="ml-16 whitespace-pre-wrap break-words text-app-muted">{e.detail}</pre>}
              </div>
            ))}
            <div ref={endRef} />
          </div>
        </div>
      )}
    </details>
  );
}
