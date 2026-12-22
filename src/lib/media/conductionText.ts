// Plain-language captions for the ECG conduction view: what the heart is doing now, and why the trace looks that way.

import { phaseAt, type ConductionEcgId, type ConductionScene, type Phase } from "./cardiacActivation";
import type { LeadName } from "./cascadeEcg";

export const PHASE_LABEL: Record<Phase, string> = {
  P: "P wave",
  Retro: "P wave, backwards",
  PR: "PR segment",
  Blocked: "Blocked P",
  Delta: "Delta wave",
  QRS: "QRS",
  J: "J point",
  ST: "ST segment",
  T: "T wave",
  U: "U wave",
  Rest: "Resting",
  Circuit: "Going round again",
  Fib: "Atria fibrillating",
  Flutter: "Flutter waves",
  VFib: "Ventricles fibrillating",
  Flat: "No activity",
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
  // Sinus rhythm and harmless variants
  sinus_tachy: {
    watch: "Every beat takes the normal route. Only the resting gap between beats has shrunk, so P waves crowd up behind the T waves.",
    lead: "II",
  },
  sinus_brady: {
    watch: "Every beat takes the normal route at a normal speed. The SA node just waits longer before it fires again.",
    lead: "II",
  },
  sinus_arrhythmia: {
    watch: "Watch the gaps between beats stretch and shrink with breathing. The SA node starts every beat and each one takes the normal route.",
    lead: "II",
  },
  athlete_bradycardia: {
    watch: "A slow SA node, a slightly longer wait in the AV node, and a big healthy left ventricle that makes a tall QRS. All normal in a trained heart.",
    lead: "V5",
  },
  early_repol: {
    watch: "Conduction is normal. Watch the very end of the QRS: the outer layer starts recovering early, which leaves a notch and a slightly raised ST segment.",
    lead: "V5",
  },
  male_ste: {
    watch: "Conduction is normal. After the QRS a small arrow points forwards at V2 and V3. That is common in healthy young men, and no other lead shows the opposite.",
    lead: "V2",
  },
  incomplete_rbbb: {
    watch: "The right ventricle finishes just after the left, by a few milliseconds. That draws a small second R in V1 without a wide QRS.",
    lead: "V1",
  },
  benign_pac: {
    watch: "Three beats start in the SA node. One comes early from a spot low in the left atrium, so its P wave is upside down in lead II.",
    lead: "II",
  },
  benign_pvc: {
    watch: "One beat starts early in the wall of the right ventricle. It has to spread through muscle, so it is wide and has no P wave in front of it.",
    lead: "II",
  },
  septal_q: {
    watch: "Conduction is normal. The septum fires first and for a moment the arrow points up, away from lead III. That is the narrow Q wave.",
    lead: "III",
  },
  short_pr_normal: {
    watch: "The AV node lets the impulse through quickly, but it still uses the normal route. There is no delta wave, so there is no extra pathway to see.",
    lead: "II",
  },
  ta_wave_tachycardia: {
    watch: "The atria recover too, and that makes a wave of its own. At a fast rate it runs on under the QRS and drags the start of the ST segment down.",
    lead: "II",
  },
  digoxin_effect: {
    watch: "Conduction is normal. Digoxin makes the ventricles start to recover early, so the ST segment sags like a scoop instead of sitting flat.",
    lead: "V5",
  },
  junctional_escape: {
    watch: "The SA node has gone quiet, so a back-up pacemaker at the AV junction takes over. It uses both bundle branches, so the QRS stays narrow.",
    lead: "II",
  },
  // Fast atrial rhythms
  afib: {
    watch: "The atria are full of small broken waves instead of one clean one. The AV node is hit hundreds of times a minute and lets one through at uneven intervals.",
    lead: "V1",
  },
  afib_rvr: {
    watch: "The same broken waves as any AF, but the AV node is letting far too many through. The ventricles hardly have time to fill.",
    lead: "II",
  },
  afib_slow_hyperk: {
    watch: "The atria are fibrillating, the AV node lets very few through, and each QRS spreads slowly because potassium is high.",
    lead: "V3",
  },
  preexcited_afib: {
    watch: "The atria are fibrillating and there is an extra pathway with no AV node to protect the ventricles. Most beats come straight down it: fast, wide and irregular.",
    lead: "I",
  },
  aflutter_2_1: {
    watch: "One wave circles the right atrium five times a second. The AV node lets every second lap through, which gives a ventricular rate of about 150.",
    lead: "II",
  },
  aflutter_4_1: {
    watch: "One wave circles the right atrium five times a second. Only one lap in four gets through the AV node, so the sawtooth is easy to see between beats.",
    lead: "II",
  },
  aflutter_var: {
    watch: "The circuit in the right atrium is perfectly regular. The number of laps the AV node lets through changes, so the pulse is irregular.",
    lead: "II",
  },
  svt_avnrt: {
    watch: "Look at the AV node. The impulse goes down one route and straight back up the other, round and round. Each lap fires the ventricles and, almost together, the atria.",
    lead: "V1",
  },
  svt_avrt: {
    watch: "This is one big circuit: down the AV node, through the ventricles, then back up to the atria along an extra pathway on the patient's left.",
    lead: "II",
  },
  atach: {
    watch: "A spot low in the left atrium is firing instead of the SA node. The atrial wave runs the wrong way, but from the AV node down everything is normal.",
    lead: "II",
  },
  mat: {
    watch: "Three different spots in the atria take turns to fire. That gives three P wave shapes, three PR intervals and an irregular rhythm.",
    lead: "II",
  },
  // Beats that start in the ventricles
  bigeminy: {
    watch: "Every normal beat is followed by an early one from the wall of the right ventricle. The normal beat is narrow and the extra beat is wide.",
    lead: "II",
  },
  vtach: {
    watch: "A focus low in the left ventricle drives every beat, so each wave crawls through muscle. The SA node carries on by itself and has no effect.",
    lead: "II",
  },
  aivr: {
    watch: "A focus in the left ventricle fires a little faster than the normal pacemaker and takes over. It looks like slow VT, and usually stops by itself.",
    lead: "II",
  },
  torsades: {
    watch: "Each beat starts from a slightly different place, so the arrow turns round and round. The QRS points up, shrinks, then points down: twisting about the baseline.",
    lead: "II",
  },
  paced_vvi: {
    watch: "The tip of a pacing lead at the bottom of the right ventricle starts every beat. The wave then spreads to the left through muscle, as in LBBB.",
    lead: "II",
  },
  vfib: {
    watch: "Broken waves chase each other through the ventricles. No part of the muscle works together, so there is no QRS and no pulse.",
    lead: "II",
  },
  asystole: {
    watch: "Nothing is firing, so there is no arrow. The slight drift on the trace is electrical noise from the skin and wires.",
    lead: "II",
  },
  // Ischaemia
  de_winter: {
    watch: "The artery to the front wall is blocked. At first the arrow points backwards, so ST starts low in the chest leads. Then it swings hard forwards into a tall T wave.",
    lead: "V3",
  },
  wellens_a: {
    watch: "The front wall is recovering after its artery briefly blocked and reopened. The T wave arrow starts forwards, then flips backwards, so T goes up then down.",
    lead: "V2",
  },
  wellens_b: {
    watch: "The front wall is recovering after its artery briefly blocked and reopened. The T wave arrow points straight backwards, away from the chest leads.",
    lead: "V2",
  },
  lateral_ischemia: {
    watch: "The inner layer of the left ventricle is short of blood. In the ST segment the arrow points away from it, up and to the right, so the lateral leads go down.",
    lead: "V5",
  },
  old_inferior_mi: {
    watch: "The inferior wall is now scar and never fires. With nothing pulling downwards, the first part of the QRS points up: a wide Q in II, III and aVF.",
    lead: "aVF",
  },
  // Other heart muscle and pericardial disease
  pericarditis: {
    watch: "The whole outer surface is inflamed, so the ST arrow points at the apex, not at one wall. ST goes up nearly everywhere, and the PR segment dips.",
    lead: "II",
  },
  takotsubo: {
    watch: "Conduction is normal. The lower half of the left ventricle is stunned and recovers very late, so the T wave arrow points away from it.",
    lead: "V4",
  },
  brugada_1: {
    watch: "Watch the end of the QRS. The outflow tract of the right ventricle behaves abnormally, so the arrow stays pointing at V1 and V2, then plunges the other way.",
    lead: "V1",
  },
  brugada_2: {
    watch: "Watch the end of the QRS. The arrow stays pointing at V1 and V2, eases off, then rises again into an upright T wave: the saddle shape.",
    lead: "V2",
  },
  tamponade_alternans: {
    watch: "The heart hangs in fluid and swings from beat to beat, so the QRS is tall, short, tall, short. The fluid also muffles the signal, so every wave is small.",
    lead: "V4",
  },
  pe_rv_strain: {
    watch: "A clot in the lungs has overloaded the right ventricle. Its wall recovers abnormally, so the T wave arrow points away from it: T is inverted in V1–V3 and in III.",
    lead: "V1",
  },
  lvh_strain: {
    watch: "The left ventricle is thick, so its arrow is far bigger than normal and takes longer to finish. The thick wall also recovers in the wrong order.",
    lead: "V5",
  },
  rvh: {
    watch: "The right ventricle is thick enough to win the tug of war. The main arrow points right and forwards, at V1, instead of to the left.",
    lead: "V1",
  },
  rvh_copd: {
    watch: "Overinflated lungs push the heart upright and muffle the signal. The arrow is small and points straight down, and the strained right atrium makes a tall P.",
    lead: "II",
  },
  rae: {
    watch: "The right atrium is large and fires first, so the opening half of the P wave is tall and pointed. The ventricles are normal.",
    lead: "II",
  },
  lae: {
    watch: "The wave takes longer to cross the large left atrium. The two atria now show as two humps in lead II, and the late one points away from V1.",
    lead: "II",
  },
  // Salts, drugs and temperature
  hyperkalemia: {
    watch: "Potassium is high. The atria are already struggling, so P is small. The ventricles all recover quickly and nearly together, so T is tall, narrow and pointed.",
    lead: "V3",
  },
  hyperkalemia_severe: {
    watch: "Potassium is dangerously high. The atria hardly fire, and the wave crawls through the ventricles. Compare the speed with a normal ECG.",
    lead: "V3",
  },
  hypokalemia: {
    watch: "Conduction is normal, but recovery is slow and drawn out. The T wave shrinks and a second bump, the U wave, follows it.",
    lead: "V3",
  },
  hypocalcemia_long_qt: {
    watch: "The ventricles fire normally, then stay depolarised for too long. The ST segment is long and flat, and a normal T wave arrives late.",
    lead: "II",
  },
  hypercalcemia_short_qt: {
    watch: "The ventricles fire normally, then recover almost at once. There is hardly any ST segment.",
    lead: "II",
  },
  drug_long_qt: {
    watch: "The ventricles fire normally but recover slowly, so T is broad and late. An extra beat landing on it can start torsades.",
    lead: "II",
  },
  tca_toxicity: {
    watch: "The drug blocks sodium channels, so the wave crawls everywhere. The right side of the heart is hit hardest and fires last, so the arrow ends up pointing at aVR.",
    lead: "aVR",
  },
  hypothermia_osborn: {
    watch: "Everything is slow in a cold heart. Look right at the end of the QRS: a second hump, the J wave.",
    lead: "II",
  },
  // Recording faults
  lead_swap_v1_v3: {
    watch: "The heart is normal. The V1 and V3 stickers have been swapped, so each records what the other should. Find them on the small view from below.",
    lead: "V1",
  },
  right_sided_chest: {
    watch: "The heart is normal. The chest leads have been placed across the right side, so V6 looks from the wrong side and the QRS there points down.",
    lead: "V6",
  },
  tremor_artefact: {
    watch: "The heart and its arrow are normal. Shivering muscles near the arm electrodes add the wobble, so it shows in some leads and not in lead II.",
    lead: "V1",
  },
  movement_vt_artefact: {
    watch: "The trace looks like VT, but the heart beats on normally underneath. Match each narrow QRS to the heart as it fires.",
    lead: "II",
  },
  signal_loss_pause: {
    watch: "The trace goes dead straight for over two seconds, and the heart keeps beating. A wire has come loose.",
    lead: "II",
  },
};

/** `ms` is time since the QRS began during a QRS. `t` is always the time on the tracing. */
type Text = string | ((scene: ConductionScene, ms: number, t: number) => string);

const sinceQrs = (scene: ConductionScene, t: number) => t - (phaseAt(scene, t).ventricular?.t ?? t);
const sinceP = (scene: ConductionScene, t: number) => t - (phaseAt(scene, t).atrial?.t ?? t);
const fromFocus = (scene: ConductionScene, t: number) => phaseAt(scene, t).ventricular?.from === "focus";
const say = (text: Text, scene: ConductionScene, ms: number, t: number) => (typeof text === "string" ? text : text(scene, ms, t));

const NORMAL: Record<Phase, Text> = {
  Retro: "The impulse returns to the atria from below, so the wave spreads upwards. P is upside down in II, III and aVF.",
  J: "",
  U: "",
  Circuit: "",
  Fib: "Small broken waves keep turning through the atria. Their arrows nearly cancel out, so there is no P wave, just a restless baseline.",
  Flutter: "",
  VFib: "Broken waves turn through the ventricles, and every part fires at a different time. The arrow lurches about at random. This is a cardiac arrest: start CPR and defibrillate.",
  Flat: "",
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

/** End of the T wave of the ordinary beat, ms from the start of the QRS */
const qt = (scene: ConductionScene) => Math.round(scene.plan.tEnd / 10) * 10;

/** Beats that start in ventricular muscle */
const FOCAL: Partial<Record<Phase, Text>> = {
  QRS: (_, ms) =>
    ms < 40
      ? "This beat starts in ventricular muscle, not in the conduction system. There is no P wave before it."
      : "The wave spreads from cell to cell, which is about four times slower than the Purkinje fibres. That is why the QRS is wide and an odd shape.",
  ST: "The last muscle has only just fired and the first is already recovering, so the ST segment slopes.",
  T: "Recovery follows the same abnormal route as the QRS, so the T wave points the opposite way to the QRS.",
};
const FLUTTER_WAVE: Text = (scene, t) => {
  const lap = (((t % 200) + 200) % 200) / 200;
  return lap < 0.42
    ? "The wave climbs the septum and crosses the roof of the right atrium. The arrow points up, so lead II dips."
    : "The wave runs down the side wall of the right atrium. The arrow points down, so lead II climbs steeply. Then it crosses the floor and starts again. It never stops, so the baseline is never flat.";
};
const TWITCHING_NODE = "The AV node lets this one through.";

const OWN: Partial<Record<ConductionEcgId, Partial<Record<Phase, Text>>>> = {
  // Sinus rhythm and harmless variants
  sinus_tachy: {
    Rest: "Only a short rest before the SA node fires again. Look for the cause: pain, fever, blood loss, infection, a clot in the lung or an overactive thyroid.",
  },
  sinus_brady: {
    Rest: "A long rest. The SA node is slow to fire again. This is normal in sleep and in fit people, and common with beta-blockers.",
  },
  sinus_arrhythmia: {
    P: (scene, t) => {
      const i = scene.atrial.findIndex((a) => a === phaseAt(scene, t).atrial);
      if (i < 1) return "The SA node fires and the wave spreads across both atria as normal.";
      return `The SA node fires as normal. The gap since the last P wave is ${Math.round(scene.atrial[i].t - scene.atrial[i - 1].t)} ms. It shortens as you breathe in and lengthens as you breathe out.`;
    },
  },
  athlete_bradycardia: {
    PR: (scene, t) => `The AV node holds the impulse a little longer than average, because vagal tone is high. The PR interval is ${prOf(scene, t)}, which is still within normal limits.`,
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, from left to right, as normal."
        : ms < 56
          ? "The left ventricle has a little more muscle than average, so the arrow is longer and the QRS taller. ST and T are normal, unlike the strain pattern of LVH."
          : "The base of the ventricles fires last. The arrow is small again.",
    Rest: "A long rest between strong beats. The rate rises normally with exercise.",
  },
  early_repol: {
    J: "The outer layer of the ventricle has started to recover while the QRS is finishing. The small extra arrow makes a notch at the J point, clearest in V4–V6.",
    ST: "The outer layer is slightly ahead of the inner layer, so a small arrow remains. ST is raised by a millimetre or so with a smiling shape, and no lead shows the opposite.",
    T: "Recovery is strong and in the normal order, so T is tall and upright.",
  },
  male_ste: {
    ST: "A small arrow points forwards, so V1–V4 are raised by a millimetre or so with a smiling shape. Nothing goes down in III or aVF, and it looks the same on every ECG.",
  },
  incomplete_rbbb: {
    PR: "The AV node delay is normal, and both bundle branches work.",
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, from left to right: the first small R in V1."
        : ms < 66
          ? "The left ventricle dominates and pulls the arrow to the left, away from V1."
          : "The right ventricle finishes just after the left, so the arrow ends pointing right and forwards: a small second R in V1. The whole QRS is still under 120 ms.",
  },
  benign_pac: {
    P: (scene, t) =>
      phaseAt(scene, t).atrial?.wave === "low"
        ? "This beat is early. It starts low in the left atrium, so the wave spreads upwards and the P wave is upside down in lead II."
        : "The SA node fires and the wave spreads across both atria as normal.",
    Rest: "The heart is resting. The early beat also reached the SA node and reset its clock, so the gap after it is only a little longer than usual.",
  },
  benign_pvc: {
    ...FOCAL,
    P: "The SA node fires on time. If an extra ventricular beat got there first, this P wave finds the ventricles still recovering and no QRS follows.",
    QRS: (scene, ms, t) => say((fromFocus(scene, t) ? FOCAL : NORMAL).QRS!, scene, ms, t),
    T: (scene, t) => say((fromFocus(scene, t) ? FOCAL : NORMAL).T!, scene, t, t),
    ST: (scene, t) => say((fromFocus(scene, t) ? FOCAL : NORMAL).ST!, scene, t, t),
    Rest: "The heart is resting. After an extra beat there is a full pause, because the SA node kept its own time and the next normal beat arrives exactly when it was due.",
  },
  septal_q: {
    QRS: (_, ms) =>
      ms < 18
        ? "The septum fires first. Here the arrow starts by pointing up, away from lead III, so III begins with a small narrow Q."
        : ms < 56
          ? "The rest of the ventricles fire and the arrow swings down as usual. The Q lasted under 30 ms. A Q from an old infarct is wider and appears in II and aVF too."
          : "The base of the ventricles fires last. The arrow is small again.",
  },
  short_pr_normal: {
    PR: (scene, t) => `The AV node lets the impulse through quickly. The PR interval is ${prOf(scene, t)}, but it still goes down the normal route.`,
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, as normal, so the QRS starts sharply. A slurred start would mean an extra pathway."
        : "Both ventricles fire together through the bundle branches, so the QRS is narrow.",
  },
  ta_wave_tachycardia: {
    PR: "The atria are already recovering. That makes a small arrow pointing up, so the PR segment slopes down.",
    ST: "The atrial recovery wave is still running underneath. It pulls the J point down, and the ST segment curves up out of it. Ischaemia makes a flat or downward step instead.",
  },
  digoxin_effect: {
    ST: "Recovery has already begun while the ST segment is being drawn. The arrow points up and to the right, so the segment sags below the baseline in most leads. V1 barely moves.",
    T: (scene) => `T is small and arrives early, so the QT is short at about ${qt(scene)} ms. This shows the drug is being taken. It doesn't mean the dose is toxic.`,
  },
  junctional_escape: {
    QRS: (_, ms) =>
      ms < 20
        ? "The back-up pacemaker at the AV junction fires. Any atrial wave it sends upwards is hidden in the QRS, so you see no P wave."
        : "Both bundle branches carry the impulse, so the ventricles fire normally and the QRS is narrow.",
    Rest: "The SA node should have fired by now. The junction waits at its own slow rate, 40–60 a minute.",
  },
  // Fast atrial rhythms
  afib: {
    QRS: (_, ms) => (ms < 20 ? `${TWITCHING_NODE} From here on it takes the normal route.` : "Both bundle branches work, so the QRS is narrow and normal."),
    ST: "The ventricles are depolarised, but the atria never stop. The small waves run on through the ST segment.",
    T: "The ventricles recover as normal while the atria fibrillate.",
    Fib: "Small broken waves keep turning through the atria, 350 or more a minute. Their arrows nearly cancel out, so there is no P wave. The AV node blocks most of them, and nobody can predict which one gets through next.",
  },
  afib_rvr: {
    QRS: (_, ms) => (ms < 20 ? `${TWITCHING_NODE} There have been too many of these.` : "Both bundle branches work, so the QRS is narrow."),
    ST: "At this rate the inner layer of the left ventricle can run short of blood, so ST may dip. It often settles when the rate does.",
    T: "The ventricles recover. The next beat may arrive before they have filled properly.",
    Fib: "The atria are fibrillating and the AV node is letting through more than 120 a minute. Look for what is driving it, such as infection, bleeding, a clot in the lung or an overactive thyroid.",
  },
  afib_slow_hyperk: {
    QRS: (_, ms) => (ms < 30 ? `${TWITCHING_NODE} Very few are.` : "High potassium slows the wave as it spreads through the muscle, so the QRS is wide even though no bundle is blocked."),
    ST: "The ventricles are depolarised. Little of the ST segment is left, because recovery comes early.",
    T: "High potassium makes the muscle recover quickly and all together: a tall, narrow, pointed T wave.",
    Fib: "The atria are fibrillating, but the AV node lets few through. Slow AF with a wide QRS and pointed T waves means check the potassium now.",
  },
  preexcited_afib: {
    Delta: "A fibrillation wave has come straight down the extra pathway. There is no AV node there to slow it, so the ventricles start firing at one edge.",
    QRS: "The wave spreads from the pathway through muscle, so the QRS is wide. Its width changes from beat to beat with how much, if any, arrives through the AV node.",
    ST: "The ventricles have hardly finished firing before recovery starts.",
    T: "Recovery follows the same abnormal route. If the next beat lands here, it can set off ventricular fibrillation.",
    Fib: "Fibrillation waves arrive at both the AV node and the extra pathway. Drugs that block the AV node can send even more down the pathway, so never give them here.",
  },
  aflutter_2_1: {
    QRS: "The AV node lets every second lap through, and it takes the normal route from there. The QRS is narrow.",
    ST: "The ventricles are depolarised, but the flutter wave is still circling. One of its waves is hidden near the QRS or T, which is why 2:1 flutter is easy to miss.",
    T: "The ventricles recover. The T wave and a flutter wave overlap here.",
    Flutter: FLUTTER_WAVE,
  },
  aflutter_4_1: {
    QRS: "One lap in four gets through the AV node, and it takes the normal route from there. The QRS is narrow.",
    ST: "The ventricles are depolarised, but the flutter wave is still circling, so this is not flat.",
    T: "The ventricles recover. The flutter waves run on underneath.",
    Flutter: FLUTTER_WAVE,
  },
  aflutter_var: {
    QRS: "This lap got through the AV node and takes the normal route from there. The QRS is narrow.",
    ST: "The ventricles are depolarised, but the flutter wave is still circling, so this is not flat.",
    T: "The ventricles recover. The flutter waves run on underneath.",
    Flutter: FLUTTER_WAVE,
  },
  svt_avnrt: {
    QRS: (_, ms) =>
      ms < 40
        ? "The impulse leaves the bottom of the circuit and runs down both bundle branches, so the QRS is narrow. At the same moment it turns back up the fast route."
        : "The ventricles are still firing when the impulse gets back to the atria. The two waves overlap.",
    Retro: "The atria fire backwards, from the AV node up. This lands right at the end of the QRS, where it can pass for a small second R in V1 or an S in II.",
    ST: "The impulse is already on its way down the slow route again.",
    T: "The ventricles recover while the next lap is under way.",
    Circuit: "The impulse is creeping down the slow route beside the AV node. When it reaches the bottom it starts the next beat. Vagal manoeuvres or adenosine block the node for a moment and break the loop.",
  },
  svt_avrt: {
    QRS: (_, ms) =>
      ms < 40
        ? "The impulse has come down the AV node and both bundle branches, so the QRS is narrow and there is no delta wave."
        : "The wave reaches the side of the left ventricle, where the extra pathway begins.",
    ST: "The impulse crosses back to the atria along the extra pathway.",
    Retro: "The atria fire backwards, starting at the pathway on the left. That pulls the arrow up and to the right, against leads I and II. The ventricles are recovering at the same time, so what you see is a dent after the QRS. In AVNRT it is hidden in the QRS itself.",
    T: "The ventricles recover. The impulse is already heading for the AV node again.",
    Circuit: "The impulse is back in the AV node. When it gets through, the next lap starts. Blocking the node for a moment breaks the loop.",
  },
  atach: {
    P: "The spot low in the left atrium fires. The wave spreads up and to the right, so P is upside down in II, III and aVF.",
    PR: "The AV node holds the impulse as usual. The rest of the beat is normal.",
    T: "The ventricles recover. At this rate the next P wave lands on the end of the T wave.",
    Rest: "A very short rest before the same spot fires again.",
  },
  mat: {
    P: (scene, t) => {
      const wave = phaseAt(scene, t).atrial?.wave;
      return wave === "low"
        ? "This beat starts low in the left atrium, so the wave spreads upwards and P is upside down in lead II."
        : wave === "high"
          ? "This beat starts high in the left atrium, so the wave spreads down and to the right. P is upright but small in lead II, and upside down in lead I."
          : "This beat starts in the SA node, so P is upright in lead II.";
    },
    PR: (scene, t) => `Each starting point is a different distance from the AV node, so the PR interval changes. This one is ${prOf(scene, t)}.`,
    Rest: "Which spot fires next, and when, is unpredictable. This usually means bad lung disease or low oxygen, potassium or magnesium. Treat those first.",
  },
  // Beats that start in the ventricles
  bigeminy: {
    ...FOCAL,
    QRS: (scene, ms, t) => say((fromFocus(scene, t) ? FOCAL : NORMAL).QRS!, scene, ms, t),
    T: (scene, t) => (fromFocus(scene, t) ? say(FOCAL.T!, scene, t, t) : "The ventricles recover. The extra beat is about to arrive."),
    ST: (scene, t) => say((fromFocus(scene, t) ? FOCAL : NORMAL).ST!, scene, t, t),
    Rest: "A pause after the extra beat. The extra beat pumps so little blood that the pulse at the wrist can feel half as fast as the ECG rate.",
  },
  vtach: {
    ...FOCAL,
    P: "The SA node fires and the atria respond, but the ventricles take no notice. P waves that march through at their own rate prove the rhythm is ventricular.",
    QRS: (_, ms) =>
      ms < 40
        ? "The focus low in the left ventricle fires. The arrow points up and to the right, the opposite of normal, so I and II go down and aVR goes up."
        : "The wave crawls through muscle, up the left ventricle and across to the right. That takes about 150 ms, so the QRS is wide.",
    Rest: "Hardly any rest. The ventricles have little time to fill, so blood pressure can collapse.",
  },
  aivr: {
    ...FOCAL,
    QRS: (_, ms) =>
      ms < 40
        ? "The focus low in the left ventricle fires. The arrow points up and to the right, so I and II go down and aVR goes up, just as in VT."
        : "The wave crawls through muscle, so the QRS is wide.",
    Rest: "A normal-length rest. At 60–100 a minute the ventricles fill well. This is common when a blocked artery reopens, and usually needs no treatment.",
  },
  torsades: {
    QRS: "The wave starts from a new place each time and crosses the ventricles slowly. Watch the small yellow ring move round the heart, and the arrow turn with it.",
    ST: "There is no real ST segment. The next beat is nearly here.",
    T: "The muscle is slow and uneven to recover, which is how this rhythm began: a long QT, then an extra beat landing on the T wave. Give magnesium.",
    Rest: "Almost no rest before the next beat.",
  },
  paced_vvi: {
    ...FOCAL,
    QRS: (_, ms) =>
      ms < 40
        ? "The pacemaker has fired: that is the thin spike. The tip of the lead sets off the bottom of the right ventricle."
        : "The wave spreads up and to the left through muscle, so the QRS is wide, upright in I and deep in V1, much like LBBB.",
    Rest: "The pacemaker is waiting. If no natural beat comes in time, it fires again.",
  },
  asystole: {
    Flat: "No pacemaker is firing and no muscle is active. Check the patient, the leads and the gain. If it is real, give CPR and adrenaline. A shock doesn't help, because there is nothing to reset.",
  },
  // Ischaemia
  de_winter: {
    ST: "The inner layer of the front wall is starved, so the arrow starts by pointing backwards. ST begins 1 mm or more low in V1–V4 and slopes upwards. aVR is slightly raised.",
    T: "The arrow swings hard forwards: tall, symmetrical T waves across the chest leads. This is as urgent as a STEMI, even without ST elevation.",
  },
  wellens_a: {
    ST: "The ST segment is flat. The pain has gone and there is no injury current now.",
    T: (scene, t) => (sinceQrs(scene, t) < 290 ? "The first half of T is upright." : "Now the front wall, which recovers late, pulls the arrow backwards. The second half of T dips below the baseline in V1–V4. The artery is open but could block again at any time."),
  },
  wellens_b: {
    ST: "The ST segment is nearly flat. The pain has gone and there is no injury current now.",
    T: "The front wall recovers late, so the arrow points backwards: deep, symmetrical T waves in V1–V4. The artery is open but very narrow, and could block again at any time. Don't do an exercise test.",
  },
  lateral_ischemia: {
    ST: "The inner layer is short of blood, so the arrow points away from it. ST steps down flat in I, aVL and V4–V6, and aVR goes up. ST depression doesn't tell you which artery is narrow.",
    T: "Recovery is disturbed as well, so T is flat or inverted in the lateral leads.",
  },
  old_inferior_mi: {
    QRS: (_, ms) =>
      ms < 40
        ? "The inferior wall is scar and stays silent. The living muscle opposite pulls the arrow up, so II, III and aVF start with a wide Q."
        : ms < 60
          ? "The side wall fires and pulls the arrow to the left. What is left of the lower wall adds only a small R in II and aVF."
          : "The base of the ventricles fires last. The arrow is small again.",
    ST: "The ST segment is flat. Scar carries no injury current, so this infarct is old.",
  },
  // Other heart muscle and pericardial disease
  pericarditis: {
    PR: "The outer surface of the atria is inflamed too. That makes a small arrow pointing up and to the right, so the PR segment dips in II and V4–V6 and rises in aVR.",
    ST: "The outer surface of both ventricles is inflamed all the way round. The effects add up to one arrow pointing at the apex: ST up nearly everywhere with a smiling shape, down only in aVR.",
    T: "The ventricles recover and T is still upright. It may invert days later, after ST has settled.",
  },
  takotsubo: {
    ST: "The ST segment is close to flat. There can be ST elevation in the first hours, and then it looks just like an anterior STEMI.",
    T: (scene) => `The stunned apex recovers last, so the arrow points away from it: deep, wide T waves in most leads. The QT is about ${qt(scene)} ms, which is long and can lead to torsades.`,
  },
  brugada_1: {
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, as normal."
        : ms < 66
          ? "The left ventricle dominates and pulls the arrow to the left, away from V1."
          : "The arrow swings right and forwards, at V1. It looks like RBBB, but the outflow tract is already behaving abnormally.",
    ST: "The arrow is still pointing at the outflow tract, so V1 and V2 start at least 2 mm high and slope down.",
    T: "The arrow swings backwards, so the slope runs straight into an upside-down T wave in V1 and V2. This pattern carries a risk of sudden ventricular fibrillation.",
  },
  brugada_2: {
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, as normal."
        : ms < 66
          ? "The left ventricle dominates and pulls the arrow to the left, away from V1."
          : "The arrow swings right and forwards, at V1: a second R wave.",
    ST: "The arrow still points forwards, but gently. V1 and V2 sag into the seat of the saddle without reaching the baseline.",
    T: "The arrow points forwards again, so T is upright. This shape doesn't make the diagnosis on its own. Repeat the ECG with V1 and V2 one or two spaces higher.",
  },
  tamponade_alternans: {
    QRS: (scene, ms, t) => {
      if (ms < 20) return "The septum fires first, as normal. Conduction is fine.";
      const i = scene.ventricular.findIndex((v) => v === phaseAt(scene, t).ventricular);
      return i % 2 ? "The heart has swung away from the chest leads on this beat, so the QRS is short." : "The heart has swung towards the chest leads on this beat, so the QRS is taller. Even so, it is smaller than normal.";
    },
    Rest: "The heart can't fill properly because the fluid is squeezing it. It beats faster to make up for that. The fluid needs draining urgently.",
  },
  pe_rv_strain: {
    QRS: (_, ms) =>
      ms < 20
        ? "The arrow starts by pointing up, away from lead III: a small Q in III."
        : ms < 54
          ? "Both ventricles depolarise and the arrow swings down and to the left."
          : "The stretched right ventricle finishes late, so the arrow ends pointing to the right: an S wave in lead I.",
    T: "The strained right ventricle recovers abnormally. The arrow points away from it, so T is inverted in V1–V3 and in III. With S in I and Q in III, that is S1Q3T3. Most people with a clot don't show it.",
    Rest: "A short rest. A fast heart rate is the most common ECG finding in pulmonary embolism.",
  },
  lvh_strain: {
    QRS: (scene, ms) =>
      ms < 20
        ? "The septum fires first, as normal."
        : ms < 62
          ? "The thick left ventricle makes a huge arrow to the left and backwards: tall R in V5 and V6, deep S in V1 and V2."
          : `The wave is still working through the thick wall, so the QRS is a little longer than normal at ${Math.round(scene.plan.qrsEnd)} ms.`,
    ST: "The inner layer of the thick wall starts to recover before the outer layer. The arrow points away from the left ventricle: ST slopes down in I, aVL, V5 and V6, and up in V1–V3.",
    T: "The thick wall recovers in the wrong order, so T is upside down where the R wave is tall. That is the strain pattern.",
  },
  rvh: {
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, as normal."
        : ms < 62
          ? "The thick right ventricle outweighs the left. The arrow points right, down and forwards: a tall R in V1 and a deep S in V6."
          : "The last muscle fires. The arrow is small again.",
    ST: "The strained right ventricle has begun to recover early, so ST dips in V1–V3.",
    T: "The thick wall recovers in the wrong order, so T is upside down in V1–V3, where the R wave is tall.",
  },
  rvh_copd: {
    P: "The strained right atrium makes a tall, pointed P wave in II, III and aVF.",
    QRS: (_, ms) =>
      ms < 20
        ? "The septum fires first, as normal."
        : ms < 62
          ? "The heart hangs upright, so the arrow points down and slightly right. Air in the lungs conducts badly, so every lead is small, and R never grows across the chest leads."
          : "The last muscle fires. The arrow is small again.",
  },
  rae: {
    P: (scene, t) =>
      sinceP(scene, t) < 55
        ? "The large right atrium fires first and makes a bigger arrow than usual, pointing down. P is over 2.5 mm tall in II, III and aVF."
        : "The left atrium fires second and is normal. The P wave is tall, but no wider than usual.",
  },
  lae: {
    P: (scene, t) =>
      sinceP(scene, t) < 55
        ? "The right atrium fires first, as normal: the first hump in lead II."
        : "The wave is still crossing the large left atrium. That gives a second hump in lead II and, because the left atrium lies at the back, a deep dip in V1.",
  },
  // Salts, drugs and temperature
  hyperkalemia: {
    P: "The atria are the most sensitive to potassium. They already respond weakly, so P is small.",
    QRS: (_, ms) => (ms < 20 ? "The septum fires first, as normal." : "The ventricles still conduct well at this stage. If potassium rises further, the QRS widens."),
    T: "High potassium makes the muscle recover quickly and nearly all together: a tall, narrow, pointed T wave.",
  },
  hyperkalemia_severe: {
    P: "The atria hardly respond, so the P wave is almost gone.",
    PR: "The impulse still gets through the AV node, but slowly and unreliably at higher levels.",
    QRS: (scene, ms) => (ms < 25 ? "The septum fires first, but slowly." : `Both bundle branches still work. The muscle itself conducts slowly, so the QRS stretches to ${Math.round(scene.plan.qrsEnd)} ms. If it keeps widening, it merges with T into a sine wave and the heart stops.`),
    T: "The muscle recovers quickly and nearly all together: a tall, narrow, pointed T wave. Give IV calcium now to protect the heart.",
  },
  hypokalemia: {
    ST: "Recovery is uneven, so ST sags slightly in most leads.",
    T: "The muscle recovers slowly and out of step, so the T wave is flat.",
    U: "A late wave of recovery makes a U wave that is now bigger than T. It is easy to count the two as one long T and think the QT is long. Give potassium, and magnesium with it.",
  },
  hypocalcemia_long_qt: {
    ST: "The muscle is held depolarised for too long. Every part of it is waiting together, so there is no arrow and the ST segment is long and flat.",
    T: (scene) => `When recovery comes it is normal, so T has a normal shape. It is just late: the QT is about ${qt(scene)} ms.`,
  },
  hypercalcemia_short_qt: {
    ST: "High calcium ends the plateau early, so recovery starts straight after the QRS. The ST segment has almost gone.",
    T: (scene) => `T follows straight on from the QRS. The QT is only about ${qt(scene)} ms.`,
  },
  drug_long_qt: {
    ST: "The ventricles are depolarised, and slower than usual to start recovering.",
    T: (scene) => `The drug slows recovery, so T is broad and late. The QT is about ${qt(scene)} ms, more than half the gap between beats. The T wave is the danger zone: an extra beat landing here can start torsades.`,
  },
  tca_toxicity: {
    QRS: (scene, ms) =>
      ms < 25
        ? "The septum fires first, but slowly."
        : ms < 88
          ? "Both bundle branches still work, but the wave moves slowly through muscle whose sodium channels are blocked."
          : `The right side fires last, so the arrow ends pointing up and to the right: a tall final R in aVR and an S in I. The QRS lasts ${Math.round(scene.plan.qrsEnd)} ms. Give sodium bicarbonate.`,
    Rest: "Hardly any rest. A fast rate with a wide QRS in an overdose means seizures or a dangerous rhythm could follow.",
  },
  hypothermia_osborn: {
    J: "The outer layer of a cold ventricle starts to recover before the QRS has finished. That small extra arrow draws a hump on the end of the QRS: the Osborn, or J, wave.",
    T: (scene) => `Recovery is slow in the cold, so T comes late. The QT is about ${qt(scene)} ms.`,
    Rest: "A long rest, because a cold SA node is slow. The fine wobble on the baseline is shivering. Rewarm and handle gently: rough movement can set off ventricular fibrillation.",
  },
  // Recording faults
  signal_loss_pause: {
    Rest: "The heart is resting between beats. It carries on like this right through the flat part of the trace.",
  },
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
  return { phase, text: typeof entry === "string" ? entry : entry(scene, ms, t) };
}

/** How the arrow explains the trace in one lead: `mv` is what the heart puts into it now, `drawn` what the trace shows. */
export function describeLead(scene: ConductionScene, lead: LeadName, mv: number, drawn: number): string {
  if (Math.abs(drawn - mv) > 0.07) {
    if (scene.id === "paced_vvi") return `Lead ${lead}: this spike comes from the pacemaker, not from the heart.`;
    if (scene.id === "signal_loss_pause") return `Lead ${lead}: the heart is making a signal, but it isn't reaching the machine.`;
    return `Lead ${lead}: the trace is moving more than the heart's arrow can explain. The rest is interference.`;
  }
  if (Math.abs(mv) < 0.04) return `Lead ${lead}: almost nothing points along this lead, so the trace is near the baseline.`;
  return mv > 0 ? `Lead ${lead}: the arrow points towards it, so the trace goes up.` : `Lead ${lead}: the arrow points away from it, so the trace goes down.`;
}

