/** Feature #14: optional 30-second "first 3 questions" triage warm-up before the first question or exam. */
import { useCallback, useEffect, useState, type MutableRefObject } from "react";
import { submitTriageWarmup } from "@/lib/ward/engine";
import type { WardEncounter } from "@/lib/ward/types";

export function useTriageWarmup({
  enc,
  encRef,
  save,
  flashToast,
  done,
  askCount,
  examCount,
}: {
  enc: WardEncounter;
  encRef: MutableRefObject<WardEncounter>;
  save: (next: WardEncounter) => Promise<void>;
  flashToast: (msg: string) => void;
  done: boolean;
  askCount: number;
  examCount: number;
}) {
  const [warmupQs, setWarmupQs] = useState<[string, string, string]>(["", "", ""]);
  const [warmupSkipped, setWarmupSkipped] = useState(false);
  const [warmupSec, setWarmupSec] = useState(30);
  const [warmupActive, setWarmupActive] = useState(false);

  // Feature #14: 30-second countdown while Triage Warm-Up is active
  const showWarmup = !done && askCount === 0 && examCount === 0 && !enc.triageWarmup && !warmupSkipped;
  useEffect(() => {
    if (!showWarmup || !warmupActive || warmupSec <= 0) return;
    const t = window.setTimeout(() => setWarmupSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [showWarmup, warmupActive, warmupSec]);

  const handleWarmupSubmit = async () => {
    const next = submitTriageWarmup(encRef.current, warmupQs);
    if (next !== encRef.current) {
      await save(next);
      flashToast("Top 3 opening questions locked — compared with attending at debrief!");
    } else {
      setWarmupSkipped(true);
    }
  };

  const resetWarmup = useCallback(() => {
    setWarmupQs(["", "", ""]);
    setWarmupSkipped(false);
    setWarmupSec(30);
    setWarmupActive(false);
  }, []);

  return { warmupQs, setWarmupQs, warmupSkipped, setWarmupSkipped, warmupSec, warmupActive, setWarmupActive, showWarmup, handleWarmupSubmit, resetWarmup };
}
