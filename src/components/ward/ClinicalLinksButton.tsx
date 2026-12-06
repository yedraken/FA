"use client";
// "🔗 Clinical links & DDx" for any topic chip: opens the clinical-chain panel in a modal.

import { useState } from "react";
import { btn } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/Modal";
import { useExam } from "@/lib/exam";
import type { OrganSystem } from "@/lib/types";
import { ClinicalChainPanel } from "./ClinicalChainPanel";

export function ClinicalLinksButton({ topic, context, system, questionId, className, label = "🔗 Clinical links" }: { topic: string; context?: string; system?: OrganSystem; questionId?: string; className?: string; label?: string }) {
  const exam = useExam();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className ?? btn.ghost} onClick={() => setOpen(true)} title="Causal dominoes and the presenting complaints this topic sits on">
        {label}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Clinical links & DDx" width="max-w-3xl">
        {open && <ClinicalChainPanel topic={topic} context={context} system={system ?? "Multisystem"} exam={exam} questionId={questionId} />}
      </Modal>
    </>
  );
}
