import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildNamedCascadeModel,
  CASCADE_ECG_CATALOG,
  CASCADE_ECG_MAP,
  ECG_PRETENDER_CHALLENGES,
  frontalAxis,
  makeRhythm,
  measureLead,
  renderCascade12LeadSvg,
  renderCascadeRhythmStripSvg,
  leadSignalFn,
  type CascadeRhythmId,
} from "../src/lib/media/cascadeEcg";
import { normalizeGraphSpec, renderGraphSvg } from "../src/lib/media/graphEngine";
import type { EcgPresetId, EcgSpec } from "../src/lib/media/graphTypes";
import {
  buildBedsideGraphSpec,
  detectBedsideExhibitKind,
  inferCascadeEcg,
  pickRoutineBenignEcgVariant,
} from "../src/lib/ward/bedsideExhibits";
import { placeOrder } from "../src/lib/ward/engine";
import type { WardEncounter } from "../src/lib/ward/types";

const ALL_32_RHYTHMS: CascadeRhythmId[] = [
  "nsr", "brady", "tachy", "sarr", "pac", "pvc", "bigem", "af",
  "flutter2", "flutter4", "fluttervar", "at", "mat", "jesc", "jacc",
  "avnrt", "avrt", "wpw", "vesc", "aivr", "vt", "tdp", "vflutter",
  "vf", "asys", "avb1", "wenck", "mobitz2", "avb21", "chb", "chbw", "paced",
];

const ALL_14_LEGACY_PRESETS: EcgPresetId[] = [
  "normal_sinus", "afib", "aflutter", "svt", "vtach", "torsades",
  "av_block_1", "av_block_2_mobitz1", "av_block_2_mobitz2", "av_block_3",
  "stemi", "hyperkalemia", "wpw", "long_qt",
];

describe("Cascade 3-D 12-Lead ECG Engine & Paper Renderers", () => {
  it("renders every single catalog model cleanly as 12-lead (standard + V4R/V8 + 50 mm/s) and rhythm strip with zero NaN/Infinity", () => {
    assert.ok(CASCADE_ECG_CATALOG.length >= 60, `Expected >=60 models, got ${CASCADE_ECG_CATALOG.length}`);
    for (const entry of CASCADE_ECG_CATALOG) {
      const m = buildNamedCascadeModel(entry.id);
      const svg12 = renderCascade12LeadSvg(m, { speedMmPerSec: 25, gainMmPerMv: 10 });
      assert.ok(svg12.startsWith("<svg") && svg12.endsWith("</svg>"), `${entry.id} 12-lead invalid SVG`);
      assert.ok(!svg12.includes("NaN") && !svg12.includes("Infinity") && !svg12.includes("undefined"), `${entry.id} 12-lead has invalid numeric output`);
      assert.ok(svg12.includes("V1") && svg12.includes("V6") && svg12.includes("aVR"), `${entry.id} missing standard lead labels`);

      const svgRight = renderCascade12LeadSvg(m, { speedMmPerSec: 50, gainMmPerMv: 20, rightAndPosterior: true, highlightSt: true });
      assert.ok(svgRight.includes("V4R") && svgRight.includes("V8"), `${entry.id} V4R/V8 missing right/posterior labels`);
      assert.ok(!svgRight.includes("NaN") && !svgRight.includes("Infinity"), `${entry.id} 50mm/s V4R/V8 has NaN/Infinity`);

      const svgStrip = renderCascadeRhythmStripSvg(m, { leads: ["II", "V1"], seconds: 6, revealQrsMarkers: true });
      assert.ok(svgStrip.startsWith("<svg") && svgStrip.endsWith("</svg>"), `${entry.id} strip invalid SVG`);
      assert.ok(!svgStrip.includes("NaN") && !svgStrip.includes("Infinity"), `${entry.id} strip has NaN/Infinity`);
    }
  });

  it("evaluates all 32 Cascade rhythm tracks with finite voltages that obey Einthoven's law", () => {
    for (const rhythmId of ALL_32_RHYTHMS) {
      const m = { ...buildNamedCascadeModel("normal_sinus"), rhythmId };
      const track = makeRhythm(rhythmId, 8000, 11);
      const [i, ii, iii, v1] = (["I", "II", "III", "V1"] as const).map((lead) => leadSignalFn(m, lead, track));
      for (let t = 0; t <= 7500; t += 15) {
        for (const f of [i, ii, iii, v1]) assert.ok(Math.abs(f(t)) < 5, `${rhythmId} voltage at t=${t}: ${f(t)}`);
        // Baseline drift in asystole is electrode noise, not heart, so it is the same in every lead.
        if (rhythmId !== "asys") assert.ok(Math.abs(i(t) + iii(t) - ii(t)) < 1e-9, `${rhythmId}: I + III = II at t=${t}`);
      }
    }
  });

  it("produces physiologically coherent 3-D reciprocal ST vectors, axis, and lead-swap geometry", () => {
    // 1. Anterior proximal LAD STEMI: ST↑ in V2–V3 + reciprocal ST↓ in III & aVF
    const ant = buildNamedCascadeModel("anterior_prox");
    assert.ok(measureLead(ant, "V2").st > 0.15, "Anterior STEMI should elevate ST in V2");
    assert.ok(measureLead(ant, "V3").st > 0.15, "Anterior STEMI should elevate ST in V3");
    assert.ok(measureLead(ant, "III").st < -0.05, "Anterior STEMI should show reciprocal ST depression in III");

    // 2. Inferior RCA STEMI: ST↑ in II, III, aVF with III > II + reciprocal ST↓ in aVL & I
    const infRca = buildNamedCascadeModel("inferior_rca");
    assert.ok(measureLead(infRca, "III").st > measureLead(infRca, "II").st, "Inferior RCA should have ST↑ III > II");
    assert.ok(measureLead(infRca, "aVF").st > 0.15, "Inferior RCA should elevate ST in aVF");
    assert.ok(measureLead(infRca, "aVL").st < -0.1, "Inferior RCA should show reciprocal ST↓ in aVL");

    // 3. Posterior OMI: horizontal ST↓ in V2–V3, ST↑ in posterior lead V8
    const post = buildNamedCascadeModel("posterior_stemi");
    assert.ok(measureLead(post, "V2").st < -0.15, "Posterior OMI should depress ST in V2");
    assert.ok(measureLead(post, "V8").st > 0.15, "Posterior OMI should elevate ST in V8");

    // 4. High lateral ("South African flag"): ST↑ in aVL & V2, reciprocal ST↓ in III
    const hiLat = buildNamedCascadeModel("high_lateral_stemi");
    assert.ok(measureLead(hiLat, "aVL").st > 0.08, "High lateral OMI should elevate aVL");
    assert.ok(measureLead(hiLat, "V2").st > 0.08, "High lateral OMI should elevate V2");
    assert.ok(measureLead(hiLat, "III").st < -0.1, "High lateral OMI should depress III");

    // 5. Benign normal male pattern STE & early repol: V2–V3 ST↑ WITHOUT reciprocal III/aVF depression
    const male = buildNamedCascadeModel("male_ste");
    assert.ok(measureLead(male, "V2").st > 0.08, "Male STE should have mild concave ST↑ in V2");
    assert.ok(measureLead(male, "III").st >= -0.02, "Male STE must NOT have reciprocal inferior ST depression");

    const repol = buildNamedCascadeModel("early_repol");
    assert.ok(measureLead(repol, "V4").st > 0.05, "Early repol should have mild ST↑ in V4");
    assert.ok(measureLead(repol, "III").st >= 0, "Early repol must NOT have reciprocal inferior ST depression");

    // 6. Pericarditis: diffuse ST↑ in II & V5 with reciprocal ST↓ in aVR
    const peri = buildNamedCascadeModel("pericarditis");
    assert.ok(measureLead(peri, "II").st > 0.08 && measureLead(peri, "V5").st > 0.08);
    assert.ok(measureLead(peri, "aVR").st < -0.08, "Pericarditis should show reciprocal ST↓ in aVR");

    // 7. LA/RA Arm Lead Swap: inverted Lead I, positive aVR, NORMAL upright V6!
    const swap = buildNamedCascadeModel("lead_swap_la_ra");
    assert.ok(measureLead(swap, "I").net < -0.2, "LA/RA swap must invert Lead I");
    assert.ok(measureLead(swap, "aVR").net > 0.1, "LA/RA swap must make aVR positive");
    assert.ok(measureLead(swap, "V6").net > 0.2, "LA/RA swap must keep V6 upright (distinguishing from dextrocardia)");

    // 8. Normal frontal axis vs LAFB left axis deviation
    const normAxis = frontalAxis(buildNamedCascadeModel("normal_sinus"));
    const lafbAxis = frontalAxis(buildNamedCascadeModel("lafb"));
    assert.ok(normAxis >= -30 && normAxis <= 90, `Normal axis out of range: ${normAxis}`);
    assert.ok(lafbAxis < -30, `LAFB should produce left axis deviation (got ${lafbAxis})`);
  });

  it("keeps all 14 legacy EcgPresetId specs backwards-compatible in renderGraphSvg & normalizeGraphSpec", () => {
    for (const preset of ALL_14_LEGACY_PRESETS) {
      const legacy: EcgSpec = { kind: "ecg", preset, leadLabel: "Lead II", seconds: 5 };
      const norm = normalizeGraphSpec(legacy);
      assert.ok(norm && norm.kind === "ecg", `Failed to normalize legacy preset ${preset}`);
      const svg = renderGraphSvg(norm);
      assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
      assert.ok(svg.includes("Lead II"), `Legacy preset ${preset} lost Lead II label`);
      assert.ok(!svg.includes("NaN"));
    }

    // Round-trip new Cascade 12-lead spec through normalizeGraphSpec
    const modern: EcgSpec = {
      kind: "ecg",
      preset: "normal_sinus",
      cascadeId: "early_repol",
      layout: "12_lead",
      speedMmPerSec: 50,
      gainMmPerMv: 20,
      rightAndPosterior: true,
    };
    const normModern = normalizeGraphSpec(modern) as EcgSpec;
    assert.equal(normModern.cascadeId, "early_repol");
    assert.equal(normModern.layout, "12_lead");
    assert.equal(normModern.speedMmPerSec, 50);
    assert.equal(normModern.gainMmPerMv, 20);
    assert.equal(normModern.rightAndPosterior, true);
  });
});

describe("Ward 12-Lead ECG Integration & Benign Variant / Technical Trap Inference", () => {
  it("correctly infers pathologies, benign variants, and technical traps without false STEMI triggers", () => {
    const cases: [string, string, string][] = [
      ["Concave ST elevation with J-point fish-hook notch, benign early repolarisation", "Costochondritis", "early_repol"],
      ["Normal male-pattern ST elevation 2 mm in V2-V3, no reciprocal changes", "Gastroenteritis", "male_ste"],
      ["LA/RA arm lead reversal — inverted Lead I, positive aVR, normal V1-V6", "Biliary colic", "lead_swap_la_ra"],
      ["Respiratory sinus arrhythmia at 68/min, normal P waves", "Vasovagal syncope", "sinus_arrhythmia"],
      ["Sinus tachycardia with Ta wave bowing PR-ST segment", "Pyelonephritis", "ta_wave_tachycardia"],
      ["ST elevation in II, III, aVF (III > II) with reciprocal depression in aVL", "Inferior STEMI", "inferior_rca"],
      ["Horizontal ST depression in V1-V3 with upright T waves, V8 ST elevation", "Posterior MI", "posterior_stemi"],
      ["Upsloping J-point depression with tall symmetrical T waves in V2-V5", "de Winter LAD occlusion", "de_winter"],
      ["Biphasic T waves in V2-V3 after resolved chest pain", "Wellens type A", "wellens_a"],
      ["Deep symmetrical T-wave inversions V2-V4 after chest pain resolved", "Wellens syndrome", "wellens_b"],
      ["Coved ST elevation 3 mm in V1-V2 with inverted T waves", "Brugada syndrome", "brugada_1"],
      ["Diffuse concave ST elevation with PR depression and ST depression in aVR", "Acute pericarditis", "pericarditis"],
      ["S1Q3T3 pattern with sinus tachycardia and T-wave inversion V1-V3", "Pulmonary embolism", "pe_rv_strain"],
      ["Sinus tachycardia, QRS 142 ms, terminal R wave in aVR 4 mm", "Tricyclic antidepressant overdose", "tca_toxicity"],
      ["Peaked T waves with widened QRS and flattened P waves", "Severe hyperkalemia", "hyperkalemia_severe"],
      ["Flat T waves with prominent U waves in V2-V3", "Hypokalemia", "hypokalemia"],
      ["Concordant ST elevation in V5-V6 with underlying LBBB (Sgarbossa positive)", "Acute MI with LBBB", "lbbb_sgarbossa"],
      ["Scooped sagging ST segments with shortened QT (digoxin effect)", "Wrist fracture", "digoxin_effect"],
      ["Parkinson tremor artefact mimicking flutter in V1, normal P in II", "UTI", "tremor_artefact"],
    ];

    for (const [resText, dx, expected] of cases) {
      const got = inferCascadeEcg(resText, { diagnosis: dx, vitals: { hr: 82, bp: "120/78", rr: 16, spo2: 98, temp: 37 } });
      assert.equal(got.cascadeId, expected, `Expected "${expected}" for "${resText}" (${dx}), got "${got.cascadeId}"`);
    }
  });

  it("assigns realistic benign variants & matching formal reports on routine non-cardiac admissions", () => {
    const seen = new Set<string>();
    const diagnoses = [
      "Acute appendicitis", "Community-acquired pneumonia", "Biliary colic", "Renal colic",
      "Viral gastroenteritis", "Migraine", "Cellulitis", "Pyelonephritis", "Asthma exacerbation",
      "Musculoskeletal chest pain", "Panic attack", "Diverticulitis", "Ureteric stone",
      "Pleurisy", "GERD", "Cholecystitis", "Ovarian cyst", "Lumbar strain", "Sinusitis", "Gastritis",
    ];
    for (const dx of diagnoses) {
      for (const sex of ["M", "F"] as const) {
        const pick = pickRoutineBenignEcgVariant({ diagnosis: dx, age: 28, sex, hr: 68 });
        seen.add(pick.cascadeId);
        assert.ok(CASCADE_ECG_MAP[pick.cascadeId].benign, `Routine normal fallback picked non-benign ${pick.cascadeId}`);
        assert.ok(pick.formalReport.length > 20, "Formal report fallback must describe the tracing");
      }
    }
    // Should include at least normal_sinus + multiple benign look-alikes across varied non-cardiac cases
    assert.ok(seen.has("normal_sinus"), "Should still produce clean normal sinus ECGs");
    assert.ok(seen.has("male_ste") || seen.has("early_repol"), "Young routine ECGs should include male_ste / early_repol variants");
    assert.ok(seen.size >= 4, `Expected realistic variety of benign variants, saw only: ${Array.from(seen).join(", ")}`);
  });

  it("places 12-lead ECG as full unlabelled 12-lead and Telemetry as 2-lead rhythm strip without leaking diagnosis", () => {
    assert.equal(detectBedsideExhibitKind("Telemetry / Rhythm strip"), "ecg");

    const enc: WardEncounter = {
      id: "ward_ecg_test",
      mode: "disclosure",
      topic: "Acute cholecystitis",
      system: "Gastrointestinal",
      exam: "step2ck",
      modifier: "clean",
      status: "active",
      clockMin: 0,
      turns: [],
      orders: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      truth: {
        title: "RUQ Pain Admission",
        setting: "ED",
        handoff: "29M with RUQ pain after fatty meal.",
        chiefComplaint: "RUQ abdominal pain",
        age: 29,
        sex: "M",
        vitals: { hr: 68, bp: "122/76", rr: 16, spo2: 99, temp: 37.8 },
        history: [],
        pmh: [],
        meds: [],
        allergies: [],
        social: "",
        exam: [],
        results: [], // Unlisted ECG -> triggers routine benign variant + matching formal report!
        diagnosis: "Acute cholecystitis",
        ddx: { likely: ["Acute cholecystitis"], mustNotMiss: ["Ascending cholangitis"], mimics: ["Inferior MI"] },
        keyActions: ["RUQ ultrasound"],
        dangerousActions: [],
        clock: [],
        modifier: "clean",
        teachingPoints: [],
      },
    };

    const after12 = placeOrder(enc, "12-lead ECG");
    const ecg12 = after12.orders[0];
    assert.equal(ecg12.exhibitGraphSpec?.kind, "ecg");
    assert.equal((ecg12.exhibitGraphSpec as EcgSpec).layout, "12_lead");
    assert.ok(!ecg12.exhibitGraphSpec!.title?.toLowerCase().includes("cholecystitis"));
    assert.ok(!ecg12.exhibitCaption?.toLowerCase().includes("male") && !ecg12.exhibitCaption?.toLowerCase().includes("early repol"));
    // Unlisted routine ECG should receive a rich formal report matching its assigned Cascade variant
    assert.ok(ecg12.result && ecg12.result !== "Within normal limits.");

    const afterStrip = placeOrder(after12, "Telemetry / Rhythm strip");
    const stripOrder = afterStrip.orders[1];
    assert.equal((stripOrder.exhibitGraphSpec as EcgSpec).layout, "rhythm_strip");
    assert.deepEqual((stripOrder.exhibitGraphSpec as EcgSpec).leads, ["II", "V1"]);
  });

  it("validates every offline ECG Pretenders Challenge in the quiz bank", () => {
    assert.ok(ECG_PRETENDER_CHALLENGES.length >= 12);
    const tiers = new Set(ECG_PRETENDER_CHALLENGES.map((c) => c.answerTier));
    assert.ok(tiers.has("benign_variant") && tiers.has("technical_trap") && tiers.has("emergency"));

    for (const ch of ECG_PRETENDER_CHALLENGES) {
      assert.ok(ch.ecgId in CASCADE_ECG_MAP, `Unknown ecgId ${ch.ecgId}`);
      assert.ok(ch.options.includes(ch.correctOption), `Challenge ${ch.id} correctOption not in options`);
      assert.equal(ch.options.length, 4, `Challenge ${ch.id} should have 4 options`);
      const spec: EcgSpec = {
        kind: "ecg",
        preset: "normal_sinus",
        cascadeId: ch.ecgId,
        layout: ch.layout,
        ...(ch.leads ? { leads: ch.leads } : {}),
        ...(ch.hr ? { heartRate: ch.hr } : {}),
      };
      const svg = renderGraphSvg(spec);
      assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>") && !svg.includes("NaN"));
    }

    // Also verify buildBedsideGraphSpec handles blood gas unchanged
    const abg = buildBedsideGraphSpec("abg", { vitals: { hr: 90, bp: "120/80", rr: 18, spo2: 98, temp: 37 }, diagnosis: "DKA" }, "pH 7.15, HCO3 10");
    assert.equal(abg?.spec.kind, "acid_base");
  });
});
