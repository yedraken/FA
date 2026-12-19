import { test } from "node:test";
import assert from "node:assert/strict";
import { CONCEPTS, compareConcepts, expandConcepts } from "../src/lib/media/semantic";

const has = (text: string, id: string) => expandConcepts(text).has(id);
const conflict = (target: string, figure: string) => compareConcepts(expandConcepts(target), expandConcepts(figure)).conflict;

test("the lexicon is large, unique and every family has siblings", () => {
  assert.ok(CONCEPTS.length >= 300, `${CONCEPTS.length} concepts`);
  const ids = new Set(CONCEPTS.map((c) => c.id));
  assert.equal(ids.size, CONCEPTS.length, "ids are unique");
  const families = new Map<string, number>();
  for (const c of CONCEPTS) if (c.family) families.set(c.family, (families.get(c.family) ?? 0) + 1);
  for (const [fam, n] of families) assert.ok(n >= 2, `${fam} has at least two members`);
  const terms = CONCEPTS.flatMap((c) => c.terms.map((t) => t.toLowerCase()));
  assert.equal(new Set(terms).size, terms.length, "no term belongs to two concepts");
});

test("synonyms and abbreviations map to one concept", () => {
  assert.ok(has("HOCM with systolic anterior motion", "hypertrophic_cardiomyopathy"));
  assert.ok(has("Hypertrophic cardiomyopathy", "hypertrophic_cardiomyopathy"));
  assert.ok(has("CT: lens-shaped extradural haematoma", "epidural_hematoma"));
  assert.ok(has("Thick and thin smear with Maltese cross forms", "babesiosis"));
  assert.ok(has("Reed-Sternberg cells", "hodgkin"));
  assert.ok(has("Kimmelstiel-Wilson nodules", "diabetic_nephropathy"));
  assert.ok(has("β-oxidation of fatty acids", "beta_oxidation"));
  assert.ok(has("H. pylori gastritis", "peptic_ulcer"));
  assert.ok(has("Crohn's disease with skip lesions", "crohn"));
  assert.ok(has("47,XXY karyotype", "klinefelter"));
});

test("short capitalised abbreviations only match as written", () => {
  assert.ok(has("CML with BCR-ABL", "cml"));
  assert.ok(!has("the cml value", "cml"));
  assert.ok(has("SAH on non-contrast CT", "subarachnoid_hemorrhage"));
  assert.ok(!has("sah", "subarachnoid_hemorrhage"));
  assert.ok(!has("Men 1 in 5 smoke", "men1"), "ordinary prose doesn't trigger MEN1");
});

test("siblings conflict; free-standing concepts and overview figures don't", () => {
  assert.ok(conflict("Epidural hematoma", "Subdural hematoma, crescent-shaped"));
  assert.ok(conflict("Malaria (Plasmodium falciparum)", "Babesia: Maltese cross"));
  assert.ok(conflict("Ulcerative colitis", "Crohn disease: terminal ileitis"));
  assert.ok(conflict("Graves disease", "Hashimoto thyroiditis"));
  assert.ok(conflict("Gout", "Pseudogout: positively birefringent crystals"));
  assert.ok(conflict("Dilated cardiomyopathy", "Hypertrophic cardiomyopathy septum"));
  assert.ok(conflict("Seminoma", "Yolk sac tumor with Schiller-Duval bodies"));
  assert.ok(!conflict("Hemochromatosis", "Cirrhosis with regenerative nodules"), "cirrhosis is a consequence, not a sibling");
  assert.ok(!conflict("Epidural hematoma", "Epidural hematoma vs subdural hematoma on CT"), "a comparison figure shows the target too");
  assert.ok(!conflict("Acute cholecystitis", "Gallstones in the gallbladder"));
  assert.deepEqual(compareConcepts(expandConcepts("Small cell lung cancer"), expandConcepts("SCLC histology")).shared, ["small_cell_lung"]);
});
