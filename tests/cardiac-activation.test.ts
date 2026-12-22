import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AV_NODE,
  buildConductionScene,
  CONDUCTION_ECG_IDS,
  hasConductionView,
  INJURIES,
  phaseAt,
  recipeFor,
  tissueFor,
  type ConductionEcgId,
  type ConductionScene,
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

const { atrial: ATRIAL_CELLS, ventricular: VENTRICULAR_CELLS } = tissueFor();
const scenes = new Map<ConductionEcgId, ConductionScene>();
const sceneOf = (id: ConductionEcgId): ConductionScene => scenes.get(id) ?? scenes.set(id, buildConductionScene(id, buildNamedCascadeModel(id, CASCADE_ECG_MAP[id].defaultHr))).get(id)!;
/** ECGs with an ordinary P-QRS-T in every loop */
const HAS_P = (id: ConductionEcgId) => !/^(afib|aflutter|preexcited|svt|junctional|aivr|torsades|paced|vfib|asystole)/.test(id);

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
      // Only the recording can differ from the heart: artefact, a loose wire, baseline wander, a pacing spike.
      const signal = leadSignalFn({ ...m, artefact: undefined }, lead, track && { ...track, blank: undefined, wander: undefined, base: track.base === "asys" ? null : track.base });
      const spikes = track?.V.filter((q) => q.k === "paced").map((q) => q.t) ?? [];
      const L = leadAxis(m, lead);
      for (let t = 300; t < 5000; t += 7) {
        const v = vector(t);
        if (spikes.some((s) => Math.abs(s - 6 - t) < 12)) continue;
        assert.ok(Math.abs(signal(t) - (v[0] * L[0] + v[1] * L[1] + v[2] * L[2])) < 1e-9, `${id} ${lead} at ${t}`);
      }
    }
  }
});

test("each wave reaches all the muscle and lasts exactly as long as the wave on the trace", () => {
  for (const id of CONDUCTION_ECG_IDS) {
    const { plan, tissue, atrial, ventricular, model } = sceneOf(id);
    assert.ok(Math.abs(Math.max(...plan.ventricular) - model.qrsd) < 1e-6, `${id} QRS length`);
    for (const p of new Set([plan, ...ventricular.map((v) => v.plan)])) {
      assert.equal(p.ventricular.length, tissue.ventricular.length);
      for (const times of [p.ventricular, p.recovery]) assert.ok(times.every(Number.isFinite), `${id} leaves no ventricular muscle out`);
      assert.ok(Math.abs(Math.min(...p.ventricular)) < 1 && Math.abs(Math.max(...p.ventricular) - p.qrsEnd) < 1e-6, `${id} QRS length`);
      assert.ok(p.recovery.every((r, i) => r > p.ventricular[i] + 40), `${id} recovers after it fires`);
    }
    for (const p of new Set(atrial.map((a) => a.plan))) {
      assert.equal(p.atrial.length, tissue.atrial.length);
      assert.ok(p.atrial.every(Number.isFinite) && Math.abs(Math.max(...p.atrial) - p.length) < 1e-6, `${id} P wave length`);
    }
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
    assert.equal(marked, !!injury && injury !== "posterior" && injury !== "outflow", `${id} marks injured muscle only where this slice cuts it`);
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
    if (HAS_P(id)) for (const p of ["P", "QRS", "ST", "T"] as const) assert.ok(phases.has(p) || (id === "vtach" && p === "ST"), `${id} has ${p}`);
    assert.equal(phases.has("Delta"), ["wpw", "preexcited_afib"].includes(id));
    assert.equal(phases.has("Blocked"), !!recipeFor(id).stopsAt);
    assert.equal(phases.has("Retro"), ["svt_avnrt", "svt_avrt"].includes(id));
    assert.equal(phases.has("U"), id === "hypokalemia");
    assert.equal(phases.has("J"), ["early_repol", "hypothermia_osborn"].includes(id));
    const { idle } = recipeFor(id);
    if (idle) assert.ok(phases.has(idle), `${id} shows ${idle}`);
    assert.ok(s.end > s.start + 500 && s.end < 10000, `${id} loop`);
    for (const k of s.moments) assert.equal(phaseAt(s, k.t).phase, k.phase);
    for (let t = s.start; t < s.end; t += 11) {
      const { text, phase } = describeMoment(s, t);
      assert.ok(text.length > 30, `${id} caption at ${t} (${phase})`);
      assert.doesNotMatch(text, /NaN|undefined|Infinity/);
    }
  }
  for (const e of CASCADE_ECG_CATALOG) assert.ok(hasConductionView(e.id), `${e.id} has a heart view`);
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
  assert.equal(read("vtach").qrs, "150 ms");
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
    // Only injury current points at the wall. Stunned, scarred or strained muscle works differently.
    if (!injury || injury === "innerLayer" || injury === "outerLayer" || recipeFor(id).wallIs) continue;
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

test("beats from a focus start there, and the arrow points away from it", () => {
  const first = (id: ConductionEcgId, from: string) => {
    const s = sceneOf(id);
    const v = s.ventricular.find((b) => b.from === from)!;
    return { v, early: s.vector(v.t + 45), s };
  };
  for (const id of ["vtach", "aivr"] as const) {
    const { v, early } = first(id, "focus");
    assert.ok(v.plan.focus![0] > 660 && v.plan.focus![1] > 560, `${id} starts low in the left ventricle`);
    assert.ok(early[0] < -0.2 && early[1] < -0.5, `${id}: arrow up and to the right`);
  }
  const paced = first("paced_vvi", "paced");
  assert.ok(paced.early[0] > 0.2 && paced.early[1] < -0.3 && paced.s.vector(paced.v.t + 100)[2] < -0.3, "RV pacing: arrow up, left and back");
  assert.ok(first("benign_pvc", "focus").early[0] > 0.1, "RV beat: arrow to the left");
  // P waves in VT ignore the ventricles
  const vt = sceneOf("vtach");
  assert.ok(vt.atrial.length > 5 && vt.atrial.every((a) => a.qrs == null));
  const gaps = new Set(vt.atrial.map((a) => Math.round(Math.min(...vt.ventricular.map((v) => Math.abs(v.t - a.t))) / 20)));
  assert.ok(gaps.size > 4, "P waves fall anywhere in the VT cycle");
});

test("torsades: the starting point moves round the heart with the arrow", () => {
  const s = sceneOf("torsades");
  const shown = s.ventricular.filter((v) => v.t >= s.start && v.t < s.end);
  assert.ok(new Set(shown.map((v) => String(v.plan.focus))).size >= 6);
  const ii = shown.map((v) => s.vector(v.t + 62)[1]);
  assert.ok(Math.max(...ii) > 0.6 && Math.min(...ii) < -0.6, "QRS points up, then down");
});

test("re-entry: the atria fire backwards after the QRS, sooner in AVNRT than in AVRT", () => {
  const rp = (id: ConductionEcgId) => {
    const s = sceneOf(id);
    const v = s.ventricular[2];
    const a = s.atrial.find((x) => x.t > v.t)!;
    // Lead II sees the wave going away from it
    const mid = s.vector(a.t + a.plan.length / 2);
    const without = heartVectorFn(s.model, { ...rhythmTrackFor(s.model, 10500)!, V: rhythmTrackFor(s.model, 10500)!.V.map((q) => ({ ...q, rp: null })) })(a.t + a.plan.length / 2);
    assert.ok((mid[0] - without[0]) * LEADS.II[0] + (mid[1] - without[1]) * LEADS.II[1] < -0.08, `${id}: retrograde P is inverted in II`);
    return { delay: a.t - v.t, s, a, v };
  };
  const nrt = rp("svt_avnrt");
  const vrt = rp("svt_avrt");
  assert.ok(nrt.delay < 70 && vrt.delay > 70);
  assert.ok(vrt.a.t >= vrt.v.t + vrt.s.model.qrsd, "AVRT: P is clear of the QRS");
  // The lap closes: the atrial wave is back at the AV node before the next beat leaves it
  assert.ok(vrt.a.t + vrt.a.plan.avArrival < vrt.s.ventricular[3].t - 35);
});

test("flutter: the arrow climbs with the wave up the septum and falls with it down the side wall", () => {
  const s = sceneOf("aflutter_4_1");
  const { phase, lap } = s.atrialSwirl!;
  const firing = (x: number, y: number) => {
    for (let t = 0; t < lap; t++) if ((t / lap + phase(x, y)) % 1 < 1 / lap) return t;
    return NaN;
  };
  const at = { septumLow: firing(452, 408), septumHigh: firing(466, 320), roof: firing(400, 285), sideWall: firing(318, 360) };
  assert.ok(at.septumLow < at.septumHigh && at.septumHigh < at.roof && at.roof < at.sideWall, JSON.stringify(at));
  // Away from any QRS or T, with the ventricles quiet
  const quiet = s.ventricular[1].t + 420;
  const y = (t: number) => s.vector(Math.ceil(quiet / lap) * lap + t)[1];
  assert.ok(y(60) < -0.05, "septum: arrow up");
  assert.ok(y(120) > y(60) + 0.08, "side wall: arrow swings down");
  const through = (id: ConductionEcgId) => sceneOf(id).arrivals.slice(0, 40).filter((a) => a.qrs != null).length / 40;
  assert.ok(Math.abs(through("aflutter_2_1") - 0.5) < 0.06 && Math.abs(through("aflutter_4_1") - 0.25) < 0.06);
});

test("fibrillation: AF is irregular with no P waves, VF never makes a beat, asystole has no arrow", () => {
  const af = sceneOf("afib");
  assert.equal(af.atrial.length, 0);
  const rr = af.ventricular.slice(1).map((v, i) => v.t - af.ventricular[i].t);
  assert.ok(Math.max(...rr) > 1.5 * Math.min(...rr));
  assert.ok(af.arrivals.filter((a) => a.qrs != null).length < af.arrivals.length / 3, "the AV node blocks most waves");
  const vf = sceneOf("vfib");
  assert.ok(vf.ventricularSwirl && !vf.ventricular.length);
  assert.ok(Math.max(...Array.from({ length: 300 }, (_, i) => Math.hypot(...vf.vector(i * 10)))) > 0.4);
  assert.deepEqual(sceneOf("asystole").vector(1234), [0, 0, 0]);
});

test("what the new captions claim is there on the trace", () => {
  const m = (id: ConductionEcgId) => buildNamedCascadeModel(id, CASCADE_ECG_MAP[id].defaultHr);
  const at = (id: ConductionEcgId, lead: LeadName, t: number) => beatPotential(m(id), LEADS[lead], t);
  const st = (id: ConductionEcgId, lead: LeadName) => measureLead(m(id), lead).st;
  const t = (id: ConductionEcgId, lead: LeadName) => at(id, lead, m(id).t.t);
  // Q waves: wide after an inferior infarct, narrow in the normal variant
  const q = (id: ConductionEcgId, lead: LeadName) => Array.from({ length: 80 }, (_, i) => at(id, lead, i)).findIndex((v, i) => i > 6 && v > 0);
  for (const lead of ["II", "III", "aVF"] as const) assert.ok(q("old_inferior_mi", lead) === -1 || q("old_inferior_mi", lead) >= 38, `old MI Q in ${lead}: ${q("old_inferior_mi", lead)} ms`);
  assert.ok(q("septal_q", "III") > 0 && q("septal_q", "III") < 30);
  // Pericarditis: ST up nearly everywhere, down in aVR, PR the other way round
  for (const lead of ["I", "II", "aVF", "V2", "V3", "V4", "V5", "V6"] as const) assert.ok(st("pericarditis", lead) >= 0.1, `pericarditis ${lead}`);
  assert.ok(st("pericarditis", "aVR") < -0.1 && at("pericarditis", "II", -30) < 0 && at("pericarditis", "aVR", -30) > 0);
  // de Winter: ST low then T tall. Wellens: flat ST, T up then down, or deeply inverted.
  for (const lead of ["V1", "V2", "V3", "V4"] as const) {
    assert.ok(st("de_winter", lead) <= -0.095 && t("de_winter", lead) > 0.5, `de Winter ${lead}`);
    assert.ok(Math.abs(st("wellens_a", lead)) < 0.05 && at("wellens_a", lead, 335) < -0.15, `Wellens A ${lead}`);
    assert.ok(t("wellens_b", lead) < -0.3, `Wellens B ${lead}`);
  }
  assert.ok(at("wellens_a", "V2", 250) > 0.15);
  for (const lead of ["I", "aVL", "V4", "V5", "V6"] as const) assert.ok(st("lateral_ischemia", lead) <= -0.1, `lateral ischaemia ${lead}`);
  assert.ok(st("lateral_ischemia", "aVR") > 0.05);
  // Right heart strain: S1Q3T3 and T inversion V1–V3
  assert.ok(at("pe_rv_strain", "I", 66) < -0.1 && at("pe_rv_strain", "III", 8) < -0.1 && t("pe_rv_strain", "III") < -0.1);
  for (const lead of ["V1", "V2", "V3"] as const) assert.ok(t("pe_rv_strain", lead) < -0.1);
  // Hypertrophy and atrial enlargement
  assert.ok(measureLead(m("lvh_strain"), "V1").s + measureLead(m("lvh_strain"), "V5").r !== 0 && Math.abs(measureLead(m("lvh_strain"), "V1").s) + measureLead(m("lvh_strain"), "V6").r >= 3.5);
  for (const lead of ["I", "aVL", "V5", "V6"] as const) assert.ok(st("lvh_strain", lead) < 0 && t("lvh_strain", lead) < 0, `LVH strain ${lead}`);
  assert.ok(measureLead(m("rvh"), "V1").net > 0.5 && frontalAxis(m("rvh")) > 90 && frontalAxis(m("rvh_copd")) > 90);
  for (const id of ["rae", "rvh_copd", "rvh"] as const) assert.ok(measureLead(m(id), "II").p >= 0.245, `${id} P in II ${measureLead(m(id), "II").p}`);
  assert.ok(sceneOf("lae").plan.length >= 120, "P mitrale is wide");
  assert.ok(measureLead(m("lae"), "V1").p <= -0.1);
  // Low voltage and alternans in tamponade
  for (const lead of ["I", "II", "III", "aVF"] as const) assert.ok(measureLead(m("tamponade_alternans"), lead).r - measureLead(m("tamponade_alternans"), lead).s <= 0.55, `tamponade ${lead}`);
  // Electrolytes and drugs
  const end = (id: ConductionEcgId) => sceneOf(id).plan.tEnd;
  assert.ok(end("hypercalcemia_short_qt") < 260 && end("hypocalcemia_long_qt") > 460 && end("drug_long_qt") > 500 && end("digoxin_effect") < end("normal_sinus"));
  assert.ok(at("hypokalemia", "V3", 420) > Math.abs(measureLead(m("hypokalemia"), "V3").t), "U is bigger than T");
  assert.ok(measureLead(m("tca_toxicity"), "aVR").r > 0.3 && at("tca_toxicity", "I", 104) < -0.1);
  assert.ok(at("hypothermia_osborn", "II", 84) > 0.2);
  for (const lead of ["V1", "V2"] as const) assert.ok(st("brugada_1", lead) >= 0.2 && t("brugada_1", lead) < 0 && t("brugada_2", lead) > 0, `Brugada ${lead}`);
  assert.ok(at("tca_toxicity", "II", 0) < 1);
  // Low atrial focus: P inverted in II
  const s = sceneOf("atach");
  assert.ok(s.vector(s.atrial[1].t + 45)[1] < -0.03);
});
