/** Home medication reconciliation (Kardex): continue / hold / stop / adjust each home med, with notes and a new dose. */
import { useCallback, useMemo, useState, type MutableRefObject } from "react";
import { clearMedRecDecision, normalizeMedList, setMedRecDecision, updateMedRecNote } from "@/lib/ward/engine";
import type { MedRecDecision, WardEncounter } from "@/lib/ward/types";

export function useMedRec({
  enc,
  encRef,
  save,
  busy,
  flashToast,
}: {
  enc: WardEncounter;
  encRef: MutableRefObject<WardEncounter>;
  save: (next: WardEncounter) => Promise<void>;
  busy: string | null;
  flashToast: (msg: string) => void;
}) {
  const truth = enc.truth!;
  const [medNotes, setMedNotes] = useState<Record<string, string>>({});
  const [medAdjustOrders, setMedAdjustOrders] = useState<Record<string, string>>({});
  const [adjustingMed, setAdjustingMed] = useState<string | null>(null);
  const [kardexOpen, setKardexOpen] = useState(true);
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

  /** A new encounter starts with no unsaved med notes. */
  const resetMedRec = useCallback(() => setMedNotes({}), []);

  return { medNotes, setMedNotes, medAdjustOrders, setMedAdjustOrders, adjustingMed, setAdjustingMed, kardexOpen, setKardexOpen, kardexMeds, medRecMap, handleMedRec, handleSaveMedAdjust, handleClearMedRec, handleMedNoteBlur, resetMedRec };
}
