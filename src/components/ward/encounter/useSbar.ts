/** Structured SBAR escalation: the four boxes, auto-filling current obs, and sending it as an escalation turn. */
import { useCallback, useState } from "react";
import type { computeNews2 } from "@/lib/ward/scoring";
import type { WardEncounter } from "@/lib/ward/types";

type Vitals = NonNullable<WardEncounter["revealedVitals"]>;

export function useSbar({
  truth,
  liveVitals,
  liveNews2,
  busy,
  aiTurn,
}: {
  truth: NonNullable<WardEncounter["truth"]>;
  liveVitals: Vitals | undefined;
  liveNews2: ReturnType<typeof computeNews2> | null;
  busy: string | null;
  aiTurn: (kind: "escalate", inputText: string) => Promise<void>;
}) {
  const [sbarOpen, setSbarOpen] = useState(false);
  const [sbarS, setSbarS] = useState("");
  const [sbarB, setSbarB] = useState("");
  const [sbarA, setSbarA] = useState("");
  const [sbarR, setSbarR] = useState("");

  const submitSbar = async () => {
    if (busy) return;
    const parts = [
      sbarS.trim() ? `S (Situation): ${sbarS.trim()}` : "",
      sbarB.trim() ? `B (Background): ${sbarB.trim()}` : "",
      sbarA.trim() ? `A (Assessment): ${sbarA.trim()}` : "",
      sbarR.trim() ? `R (Recommendation/Ask): ${sbarR.trim()}` : "",
    ].filter(Boolean);
    if (!parts.length) return;
    setSbarOpen(false);
    setSbarS("");
    setSbarB("");
    setSbarA("");
    setSbarR("");
    await aiTurn("escalate", `SBAR Escalation — ${parts.join(" | ")}`);
  };

  const autofillSbarVitals = () => {
    if (!liveVitals) return;
    const vitalsStr = `HR ${liveVitals.hr}, BP ${liveVitals.bp}, RR ${liveVitals.rr}, SpO₂ ${liveVitals.spo2}%${liveVitals.o2 ? " on O₂" : " on RA"}, T ${liveVitals.temp}°C${liveNews2 ? ` (NEWS2 ${liveNews2.score})` : ""}`;
    setSbarS((prev) => prev.trim() || `${truth.age}${truth.sex} in ${truth.setting} with ${truth.chiefComplaint}.`);
    setSbarA((prev) => (prev.trim() ? `${prev.trim()} | Obs: ${vitalsStr}` : `Current obs: ${vitalsStr}.`));
  };

  const resetSbar = useCallback(() => {
    setSbarOpen(false);
    setSbarS("");
    setSbarB("");
    setSbarA("");
    setSbarR("");
  }, []);

  return { sbarOpen, setSbarOpen, sbarS, setSbarS, sbarB, setSbarB, sbarA, setSbarA, sbarR, setSbarR, submitSbar, autofillSbarVitals, resetSbar };
}
