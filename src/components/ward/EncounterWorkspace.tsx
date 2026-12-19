"use client";
// Full-screen ward encounter: progressive disclosure (#1) and the 48-hour call shift (#3).
// Features: dynamic vitals + NEWS2/MEWS flowsheet, branched physiology clock, serial repeat-lab trends,
// two-stage unread bedside visual exhibits + 1-line read, Home Med Reconciliation Kardex,
// structured SBAR escalation, discharge red-flag safety-netting, and US/UK guideline fact-checking.
//
// State and actions live in encounter/useEncounterWorkspace (with sub-hooks for the triage warm-up, SBAR,
// home-med reconciliation and debrief cards). This file lays out the columns: chart, transcript + actions, and
// your working / the debrief.

import { CaseClockBar } from "./encounter/CaseClockBar";
import { ChartColumn } from "./encounter/ChartColumn";
import { DebriefColumn } from "./encounter/DebriefColumn";
import { EncounterHeader } from "./encounter/EncounterHeader";
import { SpeedDrillHud } from "./encounter/SpeedDrillHud";
import { TranscriptColumn } from "./encounter/TranscriptColumn";
import { useEncounterWorkspace } from "./encounter/useEncounterWorkspace";
import { WorkflowStrip } from "./encounter/WorkflowStrip";
import { LabValuesDrawer } from "@/components/simulator/LabValuesDrawer";
import { type EcgSpec } from "@/lib/media/graphTypes";
import { saveOrderStudentRead } from "@/lib/ward/engine";
import { reportReady } from "@/lib/ward/interpretation";
import { EcgViewerModal } from "./EcgViewerModal";
import { DecisionReview } from "./WardLearning";
import type { WardEncounter } from "@/lib/ward/types";

export function EncounterWorkspace({ encounter, onChange, onExit }: { encounter: WardEncounter; onChange: (e: WardEncounter) => void; onExit: () => void }) {
  const w = useEncounterWorkspace({ encounter, onChange });
  const {
    done,
    enc,
    encRef,
    flashToast,
    inspectEcgOrderId,
    labsOpen,
    save,
    setInspectEcgOrderId,
    setLabsOpen,
    speedQuota,
  } = w;
  return (
    <div className="space-y-3">
      {/* Header */}
      <EncounterHeader w={w} onExit={onExit} />

      {/* Feature #12: 2-Min History-Only Speed Drill HUD */}
      {!done && speedQuota.active && <SpeedDrillHud w={w} />}

      {done&&<DecisionReview e={enc} save={save}/>}
      {!done && !speedQuota.active && <CaseClockBar w={w} />}
      {/* Interactive Clinical Workflow Strip */}
      {!done && <WorkflowStrip w={w} />}

      <div className="grid gap-3 lg:grid-cols-[1fr_1.4fr_1fr] [&>*]:min-w-0">
        {/* Chart */}
        <ChartColumn w={w} />

        {/* Transcript + actions */}
        <TranscriptColumn w={w} />

        {/* Working / debrief */}
        <DebriefColumn w={w} />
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
