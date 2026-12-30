"use client";

import type { QualityRecord } from "@/lib/types";
import { btn } from "@/components/ui/buttons";

function CheckRow({ ok, label }: { ok: boolean | null; label: string }) {
  const icon = ok === true ? "✓" : ok === false ? "✕" : "•";
  const cls =
    ok === true
      ? "text-app-good"
      : ok === false
        ? "text-app-bad"
        : "text-app-muted";
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className={`font-bold ${cls}`} aria-hidden="true">{icon}</span>
      <span className={ok === false ? "font-medium text-app-bad" : "text-app-text"}>{label}</span>
    </div>
  );
}

export function QualityRecordBadge({
  record,
  compact = false,
  onApprove,
  onRetry,
}: {
  record?: QualityRecord;
  compact?: boolean;
  onApprove?: () => void;
  onRetry?: () => void;
}) {
  if (!record) return null;

  const badgeTone =
    record.status === "verified"
      ? "border-app-good/40 bg-app-good-soft text-app-good"
      : record.status === "needs_review"
        ? "border-app-amber/40 bg-app-amber-soft text-app-amber"
        : "border-app-bad/40 bg-app-bad-soft text-app-bad";

  const statusLabel =
    record.status === "verified"
      ? record.approvedByUser
        ? "Approved"
        : "Verified"
      : record.status === "needs_review"
        ? "Needs review"
        : "Quarantined";

  if (compact) {
    return (
      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badgeTone}`}>
        {statusLabel}
      </span>
    );
  }

  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-app-text">Question quality</span>
        <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badgeTone}`}>
          {statusLabel}
        </span>
      </div>
      <div className="mt-2.5 space-y-1.5">
        <CheckRow ok={record.sourcePassageLocated} label="Source passage located" />
        <CheckRow ok={record.answerSupportedBySource} label="Answer supported by source" />
        <CheckRow
          ok={record.independentSolverAgrees}
          label={
            record.independentSolverAgrees === null
              ? "Independent solver skipped"
              : record.independentSolverAgrees
                ? "Independent solver agrees"
                : "Independent solver disagrees"
          }
        />
        <CheckRow ok={record.distractorsChecked} label="Distractors checked" />
        <CheckRow ok={record.noDuplicateDetected} label="No duplicate question detected" />
      </div>
      {record.disagreementNote && (
        <p className="mt-2.5 rounded-lg bg-app-bg px-2.5 py-1.5 text-[11px] text-app-muted">
          {record.disagreementNote}
        </p>
      )}
      {record.status === "quarantined" && !record.approvedByUser && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-app-border pt-2.5">
          <span className="text-[11px] font-medium text-app-bad">
            Excluded from scored exams until repaired or approved.
          </span>
          <div className="flex gap-1.5">
            {onRetry && (
              <button type="button" className={`${btn.secondary} py-1 text-xs`} onClick={onRetry}>
                Repair slot
              </button>
            )}
            {onApprove && (
              <button type="button" className={`${btn.primary} py-1 text-xs`} onClick={onApprove}>
                Approve into block
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
