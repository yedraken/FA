import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ATRIAL_CELLS,
  AV_NODE,
  buildConductionScene,
  CONDUCTION_ECG_IDS,
  hasConductionView,
  INJURIES,
  phaseAt,
  recipeFor,
  VENTRICULAR_CELLS,
  type ConductionEcgId,
} from "../src/lib/media/cardiacActivation";
import { CONDUCTION_GUIDE, describeMoment } from "../src/lib/media/conductionText";
import {
  beatPotential,
  buildNamedCascadeModel,
  CASCADE_ECG_CATALOG,
  CASCADE_ECG_MAP,
  heartVectorFn,
  leadAxis,
  LEADS,
  leadSignalFn,
  frontalAxis,
  measureDrawnLead,
  measureLead,
  rhythmTrackFor,
  traceIntervals,
  type LeadName,
} from "../src/lib/media/cascadeEcg";

const sceneOf = (id: ConductionEcgId) => buildConductionScene(id, buildNamedCascadeModel(id, CASCADE_ECG_MAP[id].defaultHr));

/** Mean activation time of the muscle within 14 units of a point on the heart plate */
function firesAt(id: ConductionEcgId, x: number, y: number): number {
  const { plan } = sceneOf(id);
  const near = VENTRICULAR_CELLS.flatMap((c, i) => (Math.hypot(c.x - x, c.y - y) < 14 ? [plan.ventricular[i]] : []));
  assert.ok(near.length, `there is muscle at ${x},${y}`);
  return near.reduce((a, b) => a + b, 0) / near.length;
}
const SEPTUM_LEFT_SIDE = [574, 500] as const;
const SEPTUM_RIGHT_SIDE = [536, 506] as const;
const LV_WALL = [726, 490] as const;
const LV_BASE = [722, 408] as const;
const RV_WALL = [420, 548] as const;
const RIGHT_AV_GROOVE = [354, 482] as const;

test("the heart's arrow reproduces every lead of every ECG the viewer supports", () => {
  for (const id of CONDUCTION_ECG_IDS) {
    const m = buildNamedCascadeModel(id);
    const track = rhythmTrackFor(m, 10500);
    const vector = heartVectorFn(m, track)!;
    for (const lead of Object.keys(LEADS) as LeadName[]) {
      const signal = leadSignalFn(m, lead, track);
      const L = leadAxis(m, lead);
      for (let t = 300; t < 5000; t += 7) {
        const v = vector(t);
        assert.ok(Math.abs(signal(t) - (v[0] * L[0] + v[1] * L[1] + v[2] * L[2])) < 1e-9, `${id} ${lead} at ${t}`);
      }
    }
  }
});

test("each wave reaches all the muscle and lasts exactly as long as the wave on the trace", () => {
  for (const id of CONDUCTION_ECG_IDS) {
    const { plan, model } = sceneOf(id);
    assert.equal(plan.atrial.length, ATRIAL_CELLS.length);
    for (const times of [plan.atrial, plan.ventricular, plan.recovery]) assert.ok(times.every(Number.isFinite), `${id} leaves no muscle out`);
    assert.ok(Math.abs(Math.min(...plan.ventricular)) < 1 && Math.abs(Math.max(...plan.ventricular) - model.qrsd) < 1e-6, `${id} QRS length`);
    assert.ok(plan.recovery.every((r, i) => r > plan.ventricular[i] + 40), `${id} recovers after it fires`);
  }
});

test("normal activation: septum from the left, then the free walls, with the base last", () => {
  assert.ok(firesAt("normal_sinus", ...SEPTUM_LEFT_SIDE) < firesAt("normal_sinus", ...SEPTUM_RIGHT_SIDE));
  assert.ok(firesAt("normal_sinus", ...SEPTUM_LEFT_SIDE) < firesAt("normal_sinus", ...LV_WALL));
  assert.ok(firesAt("normal_sinus", ...LV_WALL) < firesAt("normal_sinus", ...LV_BASE));
});

test("a blocked bundle makes its own ventricle fire last", () => {
  // LBBB: septum reversed, left ventricular base at the very end
  assert.ok(firesAt("lbbb", ...SEPTUM_RIGHT_SIDE) < firesAt("lbbb", ...SEPTUM_LEFT_SIDE));
  assert.ok(firesAt("lbbb", ...RV_WALL) < firesAt("lbbb", ...LV_WALL) - 50);
  assert.ok(firesAt("lbbb", ...LV_BASE) > 110);
  // RBBB: normal septum, right ventricle at the end, once the left has finished
  assert.ok(firesAt("rbbb", ...SEPTUM_LEFT_SIDE) < firesAt("rbbb", ...SEPTUM_RIGHT_SIDE));
  assert.ok(firesAt("rbbb", ...RV_WALL) > firesAt("rbbb", ...LV_WALL) + 40);
  // The arrow agrees: late forces go left in LBBB, and right and forwards in RBBB
  const late = (id: ConductionEcgId) => {
    const s = sceneOf(id);
    return s.vector(s.ventricular[1].t + 102);
  };
  assert.ok(late("lbbb")[0] > 0.4);
  assert.ok(late("rbbb")[0] < -0.3 && late("rbbb")[2] > 0.3);
});

test("WPW: the extra pathway goes first, the PR is short and the delta wave slurs into the R wave", () => {
  assert.ok(firesAt("wpw", ...RIGHT_AV_GROOVE) < 15);
  assert.ok(firesAt("wpw", ...LV_WALL) > 56);
  const m = buildNamedCascadeModel("wpw");
  assert.deepEqual(traceIntervals(m), { qrs: "134 ms", pr: "104 ms", axis: traceIntervals(m).axis });
  for (const lead of ["I", "II", "V6"] as const) {
    const at = (t: number) => beatPotential(m, LEADS[lead], t);
    for (let t = 6; t < 80; t += 2) assert.ok(at(t + 2) >= at(t) - 0.005, `${lead} keeps rising at ${t} ms`);
    // A P wave of its own, back near the baseline before the delta wave
    assert.ok(at(-60) > at(-4) + 0.03, `${lead} P wave is separate`);
  }
});

test("Wenckebach drops one beat in four and heart block conducts none", () => {
  const w = sceneOf("mobitz_1");
  const shown = w.atrial.filter((a) => a.t >= w.start && a.t < w.end);
  assert.deepEqual(shown.map((a) => (a.qrs == null ? null : Math.round(a.qrs - a.t))), [180, 260, 340, null]);
  const b = sceneOf("complete_heart_block");
  assert.ok(b.atrial.every((a) => a.qrs == null) && b.ventricular.every((v) => v.from === "escape"));
});

test("the inferior infarct's ST arrow points at the injured wall and nothing else is marked as injured", () => {
  const s = sceneOf("inferior_rca");
  const st = s.vector(s.ventricular[1].t + s.model.qrsd + 50);
  assert.ok(st[1] > 0.2 && Math.abs(st[0]) < st[1]);
  assert.ok(s.plan.injured.some(Boolean));
  s.plan.injured.forEach((hurt, i) => hurt && assert.ok(VENTRICULAR_CELLS[i].y > 530));
  for (const id of CONDUCTION_ECG_IDS) {
    const injury = recipeFor(id).injury;
    const marked = sceneOf(id).plan.injured.some(Boolean);
    assert.equal(marked, !!injury && injury !== "posterior", `${id} marks injured muscle only where this slice cuts it`);
  }
});

test("swapped arm leads leave the heart untouched", () => {
  const m = buildNamedCascadeModel("lead_swap_la_ra", 72);
  const n = buildNamedCascadeModel("normal_sinus", 72);
  for (let t = 0; t < 2000; t += 13) assert.deepEqual(heartVectorFn(m)!(t), heartVectorFn(n)!(t));
  assert.deepEqual(leadAxis(m, "I").map((x) => x + 0), LEADS.I.map((x) => -x + 0));
});

test("every key moment is captioned and shows the phase it is named after", () => {
  for (const id of CONDUCTION_ECG_IDS) {
    const s = sceneOf(id);
    assert.ok(CONDUCTION_GUIDE[id].watch.length > 40);
    const phases = new Set(s.moments.map((k) => k.phase));
    for (const p of ["P", "QRS", "ST", "T"] as const) assert.ok(phases.has(p), `${id} has ${p}`);
    assert.equal(phases.has("Delta"), id === "wpw");
    assert.equal(phases.has("Blocked"), !!recipeFor(id).stopsAt);
    for (const k of s.moments) assert.equal(phaseAt(s, k.t).phase, k.phase);
    for (let t = s.start; t < s.end; t += 11) assert.ok(describeMoment(s, t).text.length > 30, `${id} caption at ${t}`);
  }
  assert.ok(!hasConductionView("vfib"));
  assert.ok(ATRIAL_CELLS.some((c) => Math.hypot(c.x - AV_NODE[0], c.y - AV_NODE[1]) < 8), "the atrial wave can reach the AV node");
});

test("Lead Inspector never reports normal-beat numbers for a rhythm that has none", () => {
  const read = (id: Parameters<typeof buildNamedCascadeModel>[0]) => traceIntervals(buildNamedCascadeModel(id));
  assert.deepEqual(read("normal_sinus"), { qrs: "85 ms", pr: "160 ms", axis: "39°" });
  assert.equal(read("mobitz_1").pr, "180–340 ms");
  assert.equal(read("mobitz_2").pr, "180 ms");
  for (const id of ["complete_heart_block", "junctional_escape", "svt_avnrt", "afib", "aflutter_2_1", "vtach", "vfib", "asystole", "aivr", "paced_vvi", "torsades"] as const) {
    assert.equal(read(id).pr, "—", `${id} has no PR interval`);
  }
  for (const id of ["vfib", "asystole"] as const) {
    assert.equal(read(id).qrs, "not measurable");
    assert.deepEqual(measureDrawnLead(buildNamedCascadeModel(id), "II"), { r: null, s: null, st: null, t: null });
  }
  assert.equal(read("vtach").qrs, "about 150 ms");
  for (const e of CASCADE_ECG_CATALOG) for (const v of Object.values(read(e.id))) assert.doesNotMatch(v, /NaN|Infinity|undefined/);
});

test("fascicular blocks: the blocked side of the left ventricle fires last and the axis follows", () => {
  const SIDE_WALL = [728, 440] as const;
  const APEX = [650, 620] as const;
  assert.ok(firesAt("lafb", ...SIDE_WALL) > firesAt("lafb", ...APEX) + 20);
  assert.ok(firesAt("lpfb", ...SIDE_WALL) < firesAt("lpfb", ...APEX));
  assert.ok(firesAt("bifascicular", ...RV_WALL) > firesAt("bifascicular", ...LV_WALL) + 15);
  const lafb = buildNamedCascadeModel("lafb");
  const lpfb = buildNamedCascadeModel("lpfb");
  assert.ok(frontalAxis(lafb) <= -45 && frontalAxis(lafb) >= -90, `LAFB axis ${frontalAxis(lafb)}`);
  assert.ok(frontalAxis(lpfb) > 90, `LPFB axis ${frontalAxis(lpfb)}`);
  assert.ok(frontalAxis(buildNamedCascadeModel("bifascicular")) <= -45);
  // The small opening waves the captions describe
  const opening = (m: typeof lafb, lead: LeadName) => beatPotential(m, LEADS[lead], 9);
  assert.ok(opening(lafb, "aVF") > 0.05 && opening(lafb, "I") < 0 && opening(lafb, "aVL") < 0);
  assert.ok(opening(lpfb, "aVF") < 0 && opening(lpfb, "aVL") > 0.05);
  for (const id of ["lafb", "lpfb"] as const) assert.ok(buildNamedCascadeModel(id).qrsd < 120);
});

test("AV blocks: PR intervals and dropped beats match their names", () => {
  const prs = (id: ConductionEcgId) => {
    const s = sceneOf(id);
    return s.atrial.filter((a) => a.t >= s.start && a.t < s.end).map((a) => (a.qrs == null ? null : Math.round(a.qrs - a.t)));
  };
  assert.deepEqual(prs("av_block_1"), [280, 280, 280, 280]);
  assert.deepEqual(prs("mobitz_2"), [180, 180, 180, null]);
  assert.deepEqual(prs("av_block_2_1"), [180, null, 180, null]);
  assert.deepEqual(prs("vagal_av_block"), [170, 170, null, 170, 170]);
  assert.equal(recipeFor("mobitz_2").stopsAt, "bundles");
  // P waves stay evenly spaced in Mobitz II and stretch into the dropped beat when the cause is vagal.
  const gaps = (id: ConductionEcgId) => sceneOf(id).atrial.slice(1).map((a, i) => Math.round(a.t - sceneOf(id).atrial[i].t));
  assert.equal(new Set(gaps("mobitz_2")).size, 1);
  assert.ok(gaps("vagal_av_block")[4] > gaps("vagal_av_block")[2] + 150);
});

test("every ST change a caption claims is there on the trace", () => {
  const claims: Partial<Record<ConductionEcgId, { up: LeadName[]; down: LeadName[] }>> = {
    inferior_rca: { up: ["II", "III", "aVF"], down: ["aVL"] },
    inferior_lcx: { up: ["II", "III", "aVF", "I"], down: ["V1", "V2", "V3"] },
    anterior_prox: { up: ["V1", "V2", "V3", "V4", "V5", "aVL"], down: ["III", "aVF"] },
    anterior_wrap: { up: ["V1", "V2", "V3", "V4", "V5", "V6", "II", "III", "aVF"], down: [] },
    lateral_stemi: { up: ["I", "aVL", "V4", "V5", "V6"], down: ["III"] },
    high_lateral_stemi: { up: ["aVL", "V2"], down: ["III", "aVF"] },
    posterior_stemi: { up: ["V8"], down: ["V1", "V2", "V3"] },
    left_main: { up: ["aVR"], down: ["I", "II", "V4", "V5", "V6"] },
    lbbb_sgarbossa: { up: ["I", "V5", "V6"], down: [] },
  };
  for (const [id, { up, down }] of Object.entries(claims) as [ConductionEcgId, { up: LeadName[]; down: LeadName[] }][]) {
    const m = buildNamedCascadeModel(id);
    for (const lead of up) assert.ok(measureLead(m, lead).st >= 0.1, `${id}: ST up in ${lead} (${measureLead(m, lead).st.toFixed(2)})`);
    for (const lead of down) assert.ok(measureLead(m, lead).st <= -0.05, `${id}: ST down in ${lead} (${measureLead(m, lead).st.toFixed(2)})`);
  }
  const st = (id: ConductionEcgId, lead: LeadName) => measureLead(buildNamedCascadeModel(id), lead).st;
  assert.ok(st("inferior_rca", "III") > st("inferior_rca", "II") && st("inferior_lcx", "II") >= st("inferior_lcx", "III"));
  // Sgarbossa: ST and QRS point the same way. Plain LBBB: opposite ways.
  for (const lead of ["I", "V6"] as const) {
    assert.ok(measureLead(buildNamedCascadeModel("lbbb_sgarbossa"), lead).net > 0 && st("lbbb_sgarbossa", lead) > 0);
    assert.ok(measureLead(buildNamedCascadeModel("lbbb"), lead).net > 0 && st("lbbb", lead) < 0);
  }
  const posterior = buildNamedCascadeModel("posterior_stemi");
  const normal = buildNamedCascadeModel("normal_sinus");
  for (const lead of ["V1", "V2", "V3"] as const) {
    assert.ok(beatPotential(posterior, LEADS[lead], posterior.t.t) > 0.1, `posterior: upright T in ${lead}`);
    assert.ok(measureLead(posterior, lead).r > measureLead(normal, lead).r, `posterior: taller R in ${lead}`);
  }
  assert.ok(measureLead(buildNamedCascadeModel("hyperacute_t"), "V3").t > 2 * measureLead(normal, "V3").t);
});

test("each injured wall lies the way its ST arrow points", () => {
  for (const id of CONDUCTION_ECG_IDS) {
    const { injury } = recipeFor(id);
    if (!injury || injury === "innerLayer") continue;
    const s = sceneOf(id);
    const v = s.vector(s.ventricular[1].t + s.model.qrsd + 60);
    const face = INJURIES[injury].face;
    if (face) assert.ok(face.side === "front" ? v[2] > 0 : v[2] < 0, `${id}: ${face.side} wall`);
    const hurt = VENTRICULAR_CELLS.filter((_, i) => s.plan.injured[i]);
    if (injury === "lateral") assert.ok(v[0] > Math.abs(v[1]) && hurt.every((c) => c.x > 670));
    if (injury === "highLateral") assert.ok(v[1] < 0 && hurt.every((c) => c.y < 490));
    if (injury === "inferolateral" || injury === "wraparound") assert.ok(v[1] > 0);
  }
});
