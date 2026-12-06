import { test } from "node:test";
import assert from "node:assert/strict";
import { rankReservoirMedia } from "../src/lib/media/reservoir";
import type { MediaItem } from "../src/lib/types";

const item = (over: Partial<MediaItem>): MediaItem => ({
  id: Math.random().toString(36).slice(2),
  title: "",
  caption: "Clinical exhibit",
  description: "",
  kind: "other",
  system: "Multisystem",
  tags: [],
  origin: "fa_pdf",
  dataUrl: "data:image/png;base64,AAAA",
  width: 10,
  height: 10,
  createdAt: 0,
  ...over,
});

const iCell = { title: "I-cell disease", fact: "Defective N-acetylglucosamine-1-phosphotransferase; lysosomal enzymes secreted into plasma", hiddenDiagnosis: "I-cell disease (mucolipidosis II)", testedConcept: "mannose-6-phosphate tagging of lysosomal enzymes", system: "Multisystem" as const };

test("the fructose-pathway screenshot no longer matches an I-cell question on generic words", () => {
  const fructose = item({
    title: "Fructose metabolism pathway",
    description: "Hereditary fructose intolerance: aldolase B deficiency blocks fructose-1-phosphate metabolism; lysosomal storage not involved",
    tags: ["uworld", "metabolism", "deficiency", "enzyme", "genetic"],
    system: "Multisystem",
  });
  assert.deepEqual(rankReservoirMedia(iCell, [fructose], new Set()), []);
});

test("a correctly labelled matching exhibit still ranks", () => {
  const photo = item({ title: "I-cell disease coarse facies and gingival hyperplasia", tags: ["i-cell disease", "mucolipidosis", "dermatology"], kind: "dermatology" });
  assert.equal(rankReservoirMedia(iCell, [photo], new Set())[0]?.id, photo.id);
});

test("teaching figures and unlabelled items are never offered as exhibits", () => {
  const teach = item({ title: "I-cell disease mannose-6-phosphate pathway", tags: ["i-cell disease"], usage: "teaching" });
  const unl = item({ title: "I-cell disease", tags: ["i-cell disease"], needsLabel: true });
  assert.deepEqual(rankReservoirMedia(iCell, [teach, unl], new Set()), []);
});
