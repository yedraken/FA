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
  av_block_1: {
    watch: "Every impulse gets through, but the AV node holds each one for too long. The PR interval is long and never changes.",
    lead: "II",
  },
  mobitz_2: {
    watch: "The AV node works. The trouble is below it: the left bundle is already blocked, and now and then the right one fails too, so a QRS goes missing without warning.",
    lead: "II",
  },
  av_block_2_1: {
    watch: "Every second impulse stops in the AV node, so there are two P waves for each QRS.",
    lead: "II",
  },
  vagal_av_block: {
    watch: "A burst of vagal tone slows the SA node and the AV node together. The P waves spread out, one fails to get through, then everything recovers.",
    lead: "II",
  },
  lafb: {
    watch: "The left anterior fascicle, the front branch of the left bundle, is blocked. The lower wall fires first and the wave climbs to the upper side wall last, so the arrow swings up and to the left.",
    lead: "aVF",
  },
  lpfb: {
    watch: "The left posterior fascicle, the back branch of the left bundle, is blocked. The upper side wall fires first and the wave travels down last, so the arrow swings down and to the right.",
    lead: "I",
  },
  bifascicular: {
    watch: "Two of the three routes are blocked. Only the left posterior fascicle still works, so the arrow swings up and left, then finishes to the right.",
    lead: "V1",
  },
  anterior_prox: {
    watch: "Conduction is normal. In the ST segment the arrow points forwards, out of the picture, at the injured front wall. The small view from below shows it best.",
    lead: "V3",
  },
  anterior_wrap: {
    watch: "This artery wraps round the apex, so the front and inferior walls are injured together. In the ST segment the arrow points forwards and down at once.",
    lead: "V3",
  },
  hyperacute_t: {
    watch: "This is minutes after the artery blocks. The ST segment has barely moved, but look at the T wave: the arrow swings forwards and is far bigger than normal.",
    lead: "V3",
  },
  inferior_lcx: {
    watch: "Conduction is normal. In the ST segment the arrow points down, to the left and slightly backwards, at a wall the circumflex artery supplies.",
    lead: "II",
  },
  lateral_stemi: {
    watch: "Conduction is normal. In the ST segment the arrow points to the patient's left, at the injured side wall.",
    lead: "V5",
  },
  high_lateral_stemi: {
    watch: "Conduction is normal. In the ST segment the arrow points up and forwards, away from the inferior leads. Their ST depression is often easier to spot than the rise in aVL.",
    lead: "aVL",
  },
  posterior_stemi: {
    watch: "The injured wall is at the back, so the ST arrow points away from the chest leads. V1–V3 show a STEMI upside down. Pick V8, on the patient's back, to see it the right way up.",
    lead: "V2",
  },
  left_main: {
    watch: "The inner layer of the left ventricle is short of blood nearly all the way round. The ST arrow points away from the left ventricle, towards aVR.",
    lead: "aVR",
  },
  lbbb_sgarbossa: {
    watch: "The left bundle is blocked and the side wall is injured. In plain LBBB the ST arrow opposes the QRS. Here both point the same way, and that is the warning sign.",
    lead: "V6",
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

/** PR interval of the beat in progress */
const prOf = (scene: ConductionScene, t: number) => {
  const beat = phaseAt(scene, t).atrial;
  return beat?.qrs == null ? "—" : `${Math.round(beat.qrs - beat.t)} ms`;
};

const LBBB: Partial<Record<Phase, Text>> = {
  PR: "The AV node delay is normal. After the His bundle, only the right bundle branch carries the impulse on.",
  QRS: (_, ms) =>
    ms < 40
      ? "The right ventricle and septum fire first. The septum now depolarises from right to left, so the normal small Q in I and V6 is lost."
      : "The wave crosses the left ventricle through muscle instead of fast Purkinje fibres. The arrow points left and backwards for a long time: a broad R in I and V6, a deep S in V1.",
  ST: "A small ST shift, opposite to the main QRS direction, is expected in LBBB. An ST shift in the same direction as the QRS is not, and should worry you.",
  T: "Recovery follows the same abnormal route as the QRS, so the T wave points the opposite way to the QRS.",
};

const OWN: Partial<Record<ConductionEcgId, Partial<Record<Phase, Text>>>> = {
  av_block_1: {
    PR: (scene, t) => `The impulse waits in the AV node for longer than it should. The PR interval is ${prOf(scene, t)}, and more than 200 ms is too long. It always gets through in the end.`,
  },
  mobitz_2: {
    ...LBBB,
    PR: (scene, t) => `The AV node passes the impulse on as usual. The PR interval is ${prOf(scene, t)} on every conducted beat, with no warning that one is about to drop. Only the right bundle carries it further.`,
    Blocked: "This impulse got through the AV node as usual, then stopped below it because the last working bundle failed. The PR is the same before and after the gap, unlike Mobitz I. This can turn into complete heart block, so it needs pacing.",
  },
  av_block_2_1: {
    PR: (scene, t) => `This impulse gets through, with a PR interval of ${prOf(scene, t)}. The next one won't.`,
    Blocked: "This impulse stops. From 2:1 block alone you can't tell Mobitz I from Mobitz II, because there are never two PR intervals in a row to compare. The narrow QRS makes the AV node the more likely site.",
  },
  vagal_av_block: {
    P: (scene, t) => {
      const i = scene.atrial.findIndex((a) => a === phaseAt(scene, t).atrial);
      const gap = i > 0 ? Math.round(scene.atrial[i].t - scene.atrial[i - 1].t) : 0;
      return `The SA node fires and the wave spreads across both atria. The gap since the last P wave is ${gap} ms. Watch it stretch as vagal tone rises.`;
    },
    Blocked: "Vagal tone has slowed the AV node so much that this impulse dies in it. The P waves were already spreading out, which points to a harmless vagal cause. In Mobitz II they stay evenly spaced.",
  },
  lafb: {
    PR: "The AV node delay is normal. The impulse then runs down the right bundle and only the left posterior fascicle.",
    QRS: (_, ms) =>
      ms < 20
        ? "The septum and lower wall fire first, so the arrow starts downwards. That gives a small R in II, III and aVF and a small Q in I and aVL."
        : ms < 70
          ? "The wave climbs through muscle to the upper side wall, with nothing left below to balance it. The arrow swings up and to the left: a deep S in II, III and aVF, and a tall R in I and aVL."
          : "The top of the left ventricle fires last. The detour is short, so the QRS is only slightly wide.",
  },
  lpfb: {
    PR: "The AV node delay is normal. The impulse then runs down the right bundle and only the left anterior fascicle.",
    QRS: (_, ms) =>
      ms < 20
        ? "The septum and upper side wall fire first, so the arrow starts upwards. That gives a small R in I and aVL and a small Q in III and aVF."
        : ms < 70
          ? "The wave travels down to the apex and inferior wall, with nothing left above to balance it. The arrow swings down and to the right: a deep S in I and aVL, and a tall R in III and aVF."
          : "The last muscle fires. The detour is short, so the QRS is only slightly wide.",
  },
  bifascicular: {
    PR: "The AV node delay is normal. After the His bundle, only the left posterior fascicle still carries the impulse. If it fails too, no impulse reaches the ventricles.",
    QRS: (_, ms) =>
      ms < 20
        ? "The septum and lower wall fire first, from the one route that still works."
        : ms < 72
          ? "The wave climbs to the upper side wall and the arrow swings up and to the left: left axis deviation, with a deep S in II, III and aVF."
          : "The left ventricle has nearly finished. The right ventricle fires last, through muscle, and pulls the arrow right and forwards: the second R in V1.",
    T: "The right ventricle recovers late, along the same abnormal route, so T is inverted in V1.",
  },
  anterior_prox: {
    ST: "The front wall, septum and apex are injured, so the arrow points forwards at them: ST up in V1–V5. It also tilts slightly up and to the left, so aVL rises and III and aVF go down.",
    T: "The arrow still points forwards as the ventricles recover, so ST and T merge into one dome in the chest leads.",
  },
  anterior_wrap: {
    ST: "The arrow points forwards and down: ST up across the chest leads and in II, III and aVF. With no inferior ST depression to warn you, this can be mistaken for pericarditis.",
    T: "The arrow still points forwards and down as the ventricles recover, so ST and T merge into one dome.",
  },
  hyperacute_t: {
    ST: "The ST segment has only just begun to rise. At this stage it is easy to call the ECG normal.",
    T: "The starved front wall is recovering abnormally. The arrow swings forwards and grows, giving broad, tall T waves in V2–V4 that look too big for their QRS. ST elevation can follow within minutes, so repeat the ECG.",
  },
  inferior_lcx: {
    ST: "The arrow points down and to the left: ST up in II, III and aVF, at least as high in II as in III, and up in lead I too. It also points slightly backwards, so V1–V3 go down.",
    T: "The arrow still points at the injured wall as the ventricles recover, so ST and T merge in the inferior leads.",
  },
  lateral_stemi: {
    ST: "The arrow points to the patient's left and slightly forwards: ST up in I, aVL and V4–V6, and down in III on the opposite side.",
    T: "The arrow still points at the side wall as the ventricles recover, so ST and T merge into one dome in the lateral leads.",
  },
  high_lateral_stemi: {
    ST: "The arrow points up and forwards: ST up in aVL and V2, and clearly down in III and aVF. When you see inferior ST depression, always look at aVL.",
    T: "The arrow still points up and forwards as the ventricles recover, so T stays inverted in III and aVF.",
  },
  posterior_stemi: {
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, from left to right, as normal."
        : ms < 56
          ? "The injured back wall pulls the arrow backwards less than usual. The front wall wins, so R waves in V1–V3 are taller than normal."
          : "The base of the ventricles fires last. The arrow is small again.",
    ST: "The arrow points backwards at the injured wall, away from the chest leads: flat ST depression in V1–V3. A lead on the back, such as V8, sees it as ST elevation.",
    T: "The arrow swings forwards, so T is upright in V1–V3. ST down with T up in these leads should make you record V7–V9.",
  },
  left_main: {
    ST: "The inner layer is injured, so the arrow points away from the left ventricle, up and to the right. ST goes down in most leads and up in aVR. Severe disease in several arteries, shock or severe anaemia can look the same.",
    T: "Recovery is disturbed all round the left ventricle, so T waves are inverted in many leads.",
  },
  lbbb_sgarbossa: {
    ...LBBB,
    ST: "The arrow points left and forwards at the injured wall. The QRS is also upright in I, V5 and V6, so ST and QRS go the same way there. Even 1 mm of this matters: it is the strongest Sgarbossa sign.",
    T: "Both the block and the injury disturb recovery, so the direction of the T wave varies from lead to lead.",
  },
  lbbb: LBBB,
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
    PR: (scene, t) => `The AV node holds the impulse, then lets it through. The PR interval for this beat is ${prOf(scene, t)}. Each beat leaves the node more tired, so the next PR is longer.`,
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

