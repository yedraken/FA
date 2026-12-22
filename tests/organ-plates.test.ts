import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ORGAN_PLATES,
  labelLines,
  matchPlateState,
  parsePlateMediaId,
  plateMediaId,
  plateMediaItem,
  plateRequest,
  renderOrganPlate,
  resolveParts,
  spreadLabels,
} from "../src/lib/media/organPlates";
import { getBuiltInAtlasMedia, isBuiltInAtlasId, listAllMediaWithAtlas } from "../src/lib/media/atlasDiagrams";
import { normalCounterparts, normalReferenceTitle, normalSearchCategory, normalSearchQuery } from "../src/lib/media/compare";
import { isNormalReference } from "../src/lib/media/semantic";
import { svgToDataUrl } from "../src/lib/media/svgPrimitives";
import { catalog } from "../src/lib/media/figureCatalog";

/** Minimal XML well-formedness: balanced tags and quoted attributes. */
function wellFormed(svg: string): boolean {
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    const [, close, name, attrs, selfClose] = m;
    if ((attrs.match(/"/g)?.length ?? 0) % 2) return false;
    if (selfClose) continue;
    if (close) {
      if (stack.pop() !== name) return false;
    } else stack.push(name);
  }
  return stack.length === 0;
}

/** Rough Arial width at 17 px (bold slightly wider). */
const textWidth = (s: string, bold: boolean) => s.length * (bold ? 9.6 : 8.9);

test("every organ plate state renders well-formed SVG with its labelled parts", () => {
  let states = 0;
  for (const plate of ORGAN_PLATES) {
    assert.ok(plate.states[0].kind === "normal", `${plate.id} starts with its normal state`);
    assert.ok(plate.states.filter((s) => s.kind === "disease").length >= 3, `${plate.id} has at least three diseases`);
    for (const state of plate.states) {
      states++;
      const svg = renderOrganPlate(plate.id, state.id);
      assert.ok(wellFormed(svg), `${plate.id}/${state.id} is well-formed`);
      assert.doesNotMatch(svg, /undefined|NaN/, `${plate.id}/${state.id} has no undefined values`);
      assert.match(svg, new RegExp(`data-state="${state.id}"`));
      for (const part of resolveParts(plate, state)) {
        assert.match(svg, new RegExp(`data-part="${part.id}"`), `${plate.id}/${state.id} draws ${part.id}`);
        if (!part.unlabeled) assert.match(svg, new RegExp(`data-label="${part.id}"`), `${plate.id}/${state.id} labels ${part.id}`);
      }
      for (const f of state.findings ?? []) if (f.name && f.anchor) assert.match(svg, new RegExp(`data-label="${f.id}"`));
      // Mechanism steps only point at parts or findings that exist.
      const ids = new Set([...plate.parts.map((p) => p.id), ...(state.findings ?? []).map((f) => f.id)]);
      for (const step of state.steps) for (const id of step.parts ?? []) assert.ok(ids.has(id), `${plate.id}/${state.id} step references ${id}`);
      assert.ok(state.steps.length >= 3 && state.summary.length > 20);
    }
  }
  assert.ok(states >= 47);
  assert.deepEqual(ORGAN_PLATES.map((p) => p.id), ["heart", "lungs", "liver", "gi", "kidney", "brain", "eye", "pancreas", "uterus"]);
});

test("plate labels stay inside the canvas and never overlap", () => {
  for (const plate of ORGAN_PLATES) {
    for (const state of plate.states) {
      const svg = renderOrganPlate(plate.id, state.id);
      const blocks: { side: string; top: number; bottom: number }[] = [];
      for (const m of svg.matchAll(/<text x="(\d+(?:\.\d+)?)" y="([\d.]+)" text-anchor="(start|end)" font-size="17"( font-weight="bold")?[^>]*>(.*?)<\/text>/g)) {
        const [, xs, ys, anchor, bold, inner] = m;
        const x = Number(xs);
        const lines = [...inner.matchAll(/<tspan[^>]*>(.*?)<\/tspan>/g)].map((t) => t[1].replace(/&amp;/g, "&"));
        for (const line of lines) {
          const w = textWidth(line, !!bold);
          const [left, right] = anchor === "end" ? [x - w, x] : [x, x + w];
          assert.ok(left >= 4 && right <= 996, `${plate.id}/${state.id}: “${line}” fits (${left.toFixed(0)}–${right.toFixed(0)})`);
        }
        const top = Number(ys) - 13;
        blocks.push({ side: anchor, top, bottom: top + lines.length * 19 });
      }
      for (const side of ["start", "end"]) {
        const list = blocks.filter((b) => b.side === side).sort((a, b) => a.top - b.top);
        for (let i = 1; i < list.length; i++) assert.ok(list[i].top >= list[i - 1].bottom - 1, `${plate.id}/${state.id}: labels on the ${side} side don't overlap`);
        for (const b of list) assert.ok(b.top >= 80 && b.bottom <= 662, `${plate.id}/${state.id}: label inside the drawing area`);
      }
    }
  }
});

test("label spreading keeps order and gaps, and long names wrap", () => {
  const ys = spreadLabels([100, 102, 104, 600, 601], [19, 38, 19, 19, 19]);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] > ys[i - 1]);
  assert.ok(ys[1] - ys[0] >= (19 + 38) / 2 + 12 - 0.01);
  assert.ok(ys[0] >= 96 && ys[4] <= 640);
  // Too many labels: squeezed evenly inside the band instead of overflowing.
  const many = spreadLabels(Array.from({ length: 30 }, () => 300));
  assert.ok(many[0] >= 96 && many[29] <= 640);
  assert.deepEqual(labelLines("Left atrium"), ["Left atrium"]);
  assert.deepEqual(labelLines("Concentric left ventricular hypertrophy"), ["Concentric left", "ventricular hypertrophy"]);
});

test("highlighting outlines the requested parts only", () => {
  const plain = renderOrganPlate("heart", "dcm");
  const lit = renderOrganPlate("heart", "dcm", { highlight: ["left_ventricle", "functional_mr"] });
  assert.equal((plain.match(/#f59e0b/g) ?? []).length, 0);
  assert.ok((lit.match(/#f59e0b/g) ?? []).length >= 2);
  const bare = renderOrganPlate("lungs", "normal", { labels: false });
  assert.doesNotMatch(bare, /data-label=/);
});

test("questions and prompts find the right plate state", () => {
  const hit = (input: Parameters<typeof matchPlateState>[0]) => {
    const m = matchPlateState(input);
    return m ? `${m.plate.id}/${m.state.id}` : null;
  };
  assert.equal(hit({ hiddenDiagnosis: "Dilated cardiomyopathy", testedConcept: "eccentric hypertrophy after doxorubicin" }), "heart/dcm");
  assert.equal(hit({ title: "Hypertrophic cardiomyopathy", stem: "A 17-year-old athlete collapses…" }), "heart/hcm");
  assert.equal(hit({ title: "Calcific aortic stenosis" }), "heart/aortic_stenosis");
  assert.equal(hit({ testedConcept: "Lobar pneumonia caused by Streptococcus pneumoniae" }), "lungs/lobar_pneumonia");
  assert.equal(hit({ hiddenDiagnosis: "Tension pneumothorax" }), "lungs/tension_pneumothorax");
  assert.equal(hit({ title: "Cirrhosis with portal hypertension" }), "liver/cirrhosis");
  assert.equal(hit({ title: "Acute cholecystitis" }), "liver/cholecystitis");
  assert.equal(hit({ title: "Crohn disease" }), "gi/crohn");
  assert.equal(hit({ title: "Ulcerative colitis" }), "gi/ulcerative_colitis");
  assert.equal(hit({ title: "Duodenal ulcer from H. pylori" }), "gi/duodenal_ulcer");
  assert.equal(hit({ hiddenDiagnosis: "Autosomal dominant polycystic kidney disease" }), "kidney/adpkd");
  assert.equal(hit({ hiddenDiagnosis: "Autosomal recessive polycystic kidney disease" }), null, "a different disease with a similar name");
  assert.equal(hit({ title: "Renal cell carcinoma with a varicocele" }), "kidney/rcc");
  assert.equal(hit({ hiddenDiagnosis: "Subdural hematoma" }), "brain/subdural");
  assert.equal(hit({ hiddenDiagnosis: "Ischemic stroke of the posterior cerebral artery" }), null, "not the middle cerebral artery");
  assert.equal(hit({ title: "Acute angle-closure glaucoma" }), "eye/angle_closure");
  assert.equal(hit({ title: "Chronic pancreatitis" }), "pancreas/chronic_pancreatitis");
  assert.equal(hit({ title: "Ectopic pregnancy" }), "uterus/ectopic");
  assert.equal(hit({ title: "Glycogen storage disease type I" }), null);
  assert.equal(hit({ title: "Lung anatomy" }), null, "anatomy phrases alone don't open a disease plate");
  // A weak mention in the stem doesn't outrank the tested concept.
  assert.equal(hit({ title: "Ulcerative colitis", stem: "History of appendicitis as a child" }), "gi/ulcerative_colitis");

  assert.deepEqual(plateRequest("Draw the heart"), { plateId: "heart", stateId: "normal" });
  assert.deepEqual(plateRequest("normal lung anatomy"), { plateId: "lungs", stateId: "normal" });
  assert.deepEqual(plateRequest("labelled liver and gallbladder"), { plateId: "liver", stateId: "normal" });
  assert.deepEqual(plateRequest("GI tract"), { plateId: "gi", stateId: "normal" });
  assert.deepEqual(plateRequest("dilated cardiomyopathy heart"), { plateId: "heart", stateId: "dcm" });
  assert.equal(plateRequest("heart failure pathway"), null);
  assert.equal(plateRequest("liver lobule histology"), null);
  assert.equal(plateRequest("cardiac action potential"), null);
  assert.deepEqual(plateRequest("kidney"), { plateId: "kidney", stateId: "normal" });
  assert.deepEqual(plateRequest("coronal section of the brain"), { plateId: "brain", stateId: "normal" });
  assert.deepEqual(plateRequest("labelled diagram of the eye"), { plateId: "eye", stateId: "normal" });
  assert.deepEqual(plateRequest("Draw the pancreas and duodenum"), { plateId: "pancreas", stateId: "normal" });
  assert.deepEqual(plateRequest("uterus and ovaries"), { plateId: "uterus", stateId: "normal" });
  assert.deepEqual(plateRequest("epidural hematoma"), { plateId: "brain", stateId: "epidural" });
  assert.equal(plateRequest("renal blood flow"), null);
  assert.equal(plateRequest("open angle glaucoma drugs"), null);
});

test("plates are built-in Reservoir items and the normals are found as references", async () => {
  assert.equal(plateMediaId("heart", "dcm"), "atlas_plate_heart_dcm");
  assert.deepEqual(parsePlateMediaId("atlas_plate_lungs_tension_pneumothorax"), { plateId: "lungs", stateId: "tension_pneumothorax" });
  assert.equal(parsePlateMediaId("atlas_plate_heart_unknown"), null);
  assert.equal(parsePlateMediaId("atlas_urea_cycle"), null);

  const normal = plateMediaItem("heart", "normal", svgToDataUrl)!;
  const dcm = plateMediaItem("heart", "dcm", svgToDataUrl)!;
  assert.ok(isNormalReference(normal));
  assert.ok(!isNormalReference(dcm));
  assert.match(normal.dataUrl, /^data:image\/svg\+xml;base64,/);
  assert.match(normal.description, /Left ventricle/);
  assert.equal(getBuiltInAtlasMedia("atlas_plate_heart_dcm")?.title, dcm.title);
  assert.ok(isBuiltInAtlasId("atlas_plate_gi_crohn"));
  assert.ok(!isBuiltInAtlasId("atlas_plate_gi_nothing"));

  const pool = await listAllMediaWithAtlas(true);
  assert.ok(pool.some((m) => m.id === "atlas_plate_liver_normal"));
  const picks = normalCounterparts({ title: dcm.title, kind: dcm.kind, system: dcm.system, tags: dcm.tags, mediaId: dcm.id }, pool);
  assert.equal(picks[0]?.id, "atlas_plate_heart_normal", "the disease plate compares against its own normal plate");
});

test("listing built-in figures draws none of them until one is looked at", async () => {
  const waiting = (m: object) => !!Object.getOwnPropertyDescriptor(m, "dataUrl")?.get;
  const pool = await listAllMediaWithAtlas(true);
  const [plate, page] = ["atlas_plate_eye_cataract", "atlas_coagulation"].map((id) => pool.find((m) => m.id === id)!);
  assert.ok(waiting(plate) && waiting(page));
  assert.match(plate.dataUrl, /^data:image\/svg\+xml;base64,/);
  assert.deepEqual([plate.width, plate.height], [1000, 720]);
  assert.ok(!waiting(plate), "kept once drawn");
  // A copy (as when saving to the Reservoir) carries the picture and its real size
  const copy = { ...page };
  assert.match(copy.dataUrl, /^data:image/);
  assert.match(Buffer.from(copy.dataUrl.split(",")[1], "base64").toString("utf8"), new RegExp(`width="${copy.width}" height="${copy.height}"`));
});

test("online normal search words follow the figure's organ and modality", () => {
  assert.equal(normalSearchQuery({ title: "Dilated cardiomyopathy chest radiograph", kind: "radiology" }), "normal chest radiograph");
  assert.equal(normalSearchQuery({ title: "Crescentic glomerulonephritis kidney biopsy", kind: "histology" }), "normal kidney histology");
  assert.equal(normalSearchQuery({ title: "Atrial fibrillation", kind: "ecg" }), "normal ECG sinus rhythm");
  assert.equal(normalSearchQuery({ title: "Cirrhotic liver CT", kind: "radiology" }), "normal liver CT");
  assert.equal(normalSearchQuery({ title: "Pneumonia", kind: "diagram", system: "Respiratory" }), "normal lung anatomy");
  assert.equal(normalSearchCategory("histology"), "histology");
  assert.equal(normalSearchCategory(undefined), "all");
  assert.equal(normalReferenceTitle("Normal chest X-ray PA view"), "Normal chest X-ray PA view");
  assert.equal(normalReferenceTitle("Chest X-ray PA view"), "Normal reference: Chest X-ray PA view");
  assert.equal(normalReferenceTitle("Abnormal liver"), "Normal reference: Abnormal liver");
});

test("the figure catalog offers each organ plate with named states", () => {
  const plates = catalog.filter((t) => t.group === "Organ plates");
  assert.equal(plates.length, ORGAN_PLATES.length);
  for (const t of plates) {
    assert.ok(t.variantNames && t.variants && t.variants[0] === "Normal");
    const last = t.build(t.variants!.length - 1);
    assert.match(last.svg, /data-plate=/);
  }
});
