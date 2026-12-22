// Plain-language captions for the ECG conduction view: what the heart is doing now, and why the trace looks that way.

import { phaseAt, type ConductionEcgId, type ConductionScene, type Phase } from "./cardiacActivation";
import type { LeadName } from "./cascadeEcg";

export const PHASE_LABEL: Record<Phase, string> = {
  P: "P wave",
  PR: "PR segment",
  Blocked: "Blocked P",
  Delta: "Delta wave",
  QRS: "QRS",
  ST: "ST segment",
  T: "T wave",
  Rest: "Resting",
};

/** The one thing to look for, and the lead that shows it best. */
export const CONDUCTION_GUIDE: Record<ConductionEcgId, { watch: string; lead: LeadName }> = {
  normal_sinus: {
    watch: "Follow one impulse from the SA node to the ventricles. Each wave on the trace is the net arrow swinging towards or away from the lead.",
    lead: "II",
  },
  lbbb: {
    watch: "The left bundle is blocked. The septum fires backwards, right to left, then the wave crawls through left ventricular muscle. That detour is the wide QRS.",
    lead: "I",
  },
  rbbb: {
    watch: "The start of the QRS is normal. The right ventricle fires last, on its own, and swings the arrow right and forwards: the second R wave in V1.",
    lead: "V1",
  },
  wpw: {
    watch: "Two routes race to the ventricles. The extra pathway has no AV node delay, so it wins: short PR and a slurred delta wave.",
    lead: "I",
  },
  mobitz_1: {
    watch: "Watch the AV node. It holds each impulse a little longer than the last until one doesn't get through.",
    lead: "II",
  },
  complete_heart_block: {
    watch: "Nothing crosses the AV node. The atria and ventricles each keep their own steady rhythm, so the P waves drift through the QRS complexes.",
    lead: "II",
  },
  inferior_rca: {
    watch: "Conduction is normal here. Look at the ST segment: the arrow should vanish, but it points down at the injured inferior wall.",
    lead: "III",
  },
  lead_swap_la_ra: {
    watch: "The heart is normal. Only the wires are wrong: with the arm electrodes swapped, lead I looks from the opposite side and draws everything upside down.",
    lead: "I",
  },
};

type Text = string | ((scene: ConductionScene, ms: number) => string);

const NORMAL: Record<Phase, Text> = {
  P: "The SA node fires and the wave spreads across both atria towards the AV node. The net arrow points down and to the patient's left.",
  PR: "The impulse waits in the AV node, then runs down the His bundle and bundle branches. Too little tissue is active to move the trace, so it stays flat.",
  Blocked: "This P wave reaches the AV node and stops. No QRS follows.",
  Delta: "",
  QRS: (_, ms) =>
    ms < 20
      ? "The septum fires first, from left to right, so the arrow starts small and points to the patient's right. This gives the small Q in lateral leads and the small R in V1."
      : ms < 56
        ? "Both ventricles depolarise from the inside out. The left has far more muscle, so the arrow swings down and to the left."
        : "The base of the ventricles fires last. The arrow is small again and points back up, which can leave a small S wave.",
  ST: "All the ventricular muscle is depolarised. With no difference between one area and another there is no arrow, so the trace sits on the baseline.",
  T: "The ventricles recover. The outer wall recovers before the inner wall, the reverse of how it fired, so the arrow points the same way as the QRS and T is upright.",
  Rest: "The heart muscle is resting. The next impulse is building up in the SA node.",
};

const OWN: Partial<Record<ConductionEcgId, Partial<Record<Phase, Text>>>> = {
  lbbb: {
    PR: "The AV node delay is normal. After the His bundle, only the right bundle branch carries the impulse on.",
    QRS: (_, ms) =>
      ms < 40
        ? "The right ventricle and septum fire first. The septum now depolarises from right to left, so the normal small Q in I and V6 is lost."
        : "The wave crosses the left ventricle through muscle instead of fast Purkinje fibres. The arrow points left and backwards for a long time: a broad R in I and V6, a deep S in V1.",
    ST: "A small ST shift, opposite to the main QRS direction, is expected in LBBB. An ST shift in the same direction as the QRS is not, and should worry you.",
    T: "Recovery follows the same abnormal route as the QRS, so the T wave points the opposite way to the QRS.",
  },
  rbbb: {
    PR: "The AV node delay is normal. After the His bundle, only the left bundle branch carries the impulse on.",
    QRS: (_, ms) =>
      ms < 20
        ? "The left bundle works, so the septum fires normally from left to right: the first small R in V1."
        : ms < 72
          ? "The left ventricle depolarises normally and pulls the arrow to the left, away from V1."
          : "The left ventricle has finished. The right ventricle is still firing, slowly, through muscle. Unopposed, the arrow swings right and forwards: the second R in V1 and the wide S in I and V6.",
    T: "The right ventricle recovers late, along the same abnormal route, so T is inverted in V1.",
  },
  wpw: {
    P: "The SA node fires and the wave spreads across the atria. It reaches the AV node and also the extra pathway, which crosses the insulating ring.",
    Delta: "The extra pathway has let the impulse through early while the AV node is still holding it. The wave spreads slowly through muscle, which draws the slurred delta wave.",
    QRS: (_, ms) =>
      ms < 68
        ? "The first wave is still spreading from the extra pathway. The normal route is only now reaching the ventricles."
        : "The impulse arrives through the bundle branches and the two waves merge. The QRS is a blend of both, so it starts early and is wide.",
    T: "Part of the ventricle fired by an abnormal route and recovers by it too, so the T wave can be flat or inverted.",
  },
  mobitz_1: {
    PR: (scene, t) => {
      const beat = phaseAt(scene, t).atrial;
      return `The AV node holds the impulse, then lets it through. The PR interval for this beat is ${beat?.qrs == null ? "—" : Math.round(beat.qrs - beat.t)} ms. Each beat leaves the node more tired, so the next PR is longer.`;
    },
    Blocked: "The AV node hasn't recovered, so this impulse dies inside it and a QRS is missed. The rest lets the node recover, and the next PR is short again.",
  },
  complete_heart_block: {
    P: "The SA node fires on time and the atria respond as normal.",
    Blocked: "The impulse reaches the AV node and stops, as every one does here. Any QRS nearby is a coincidence.",
    QRS: (_, ms) =>
      ms < 20
        ? "A back-up pacemaker just below the block fires by itself. It still uses both bundle branches, so the QRS is narrow."
        : "The ventricles depolarise normally from there. An escape rhythm from lower down would be slower and wide.",
    Rest: "The ventricles are waiting for the slow back-up pacemaker. This long gap is why complete heart block can cause collapse.",
  },
  inferior_rca: {
    ST: "Injured muscle can't hold a normal charge, so current flows between it and healthy muscle. On the ECG the arrow points to the injured inferior wall: ST up in II, III and aVF, and down in aVL on the opposite side.",
    T: "The arrow still points towards the inferior wall as the ventricles recover, so ST and T merge into one dome in the inferior leads.",
  },
};

/** What is happening at time t (ms on the tracing). */
export function describeMoment(scene: ConductionScene, t: number): { phase: Phase; text: string } {
  const { phase, ventricular } = phaseAt(scene, t);
  const entry = OWN[scene.id]?.[phase] ?? NORMAL[phase];
  const ms = phase === "QRS" && ventricular ? t - ventricular.t : t;
  return { phase, text: typeof entry === "string" ? entry : entry(scene, ms) };
}

/** How the arrow explains the trace in one lead. `mv` is the voltage that lead records now. */
export function describeLead(lead: LeadName, mv: number): string {
  if (Math.abs(mv) < 0.04) return `Lead ${lead}: almost nothing points along this lead, so the trace is near the baseline.`;
  return mv > 0 ? `Lead ${lead}: the arrow points towards it, so the trace goes up.` : `Lead ${lead}: the arrow points away from it, so the trace goes down.`;
}

