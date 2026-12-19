import test from "node:test";
import assert from "node:assert/strict";
import { contrastRatio, estimateTextWidth, reviewAndRepairSvg } from "../src/lib/media/svgReview";
import { parseDiagram2d, renderDiagram2dSvg, splitLongToken } from "../src/lib/util/diagram2d";
import { IMAGE_PRESETS, applyImagePreset, detectImagePreset, effectiveImageSettings } from "../src/lib/media/imagePresets";
import { normalCounterparts } from "../src/lib/media/compare";
import { checkpointWriter, loadScanCheckpoint, pageCacheFor, remainingPages, scanProgressLabel, discardScanCheckpoint } from "../src/lib/media/scanCheckpoint";
import type { MediaItem } from "../src/lib/types";

test("svg review: label wider than its box is condensed, never truncated, and the result is stable", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100" width="300" height="100"><rect x="10" y="10" width="80" height="30" fill="#ffffff"/><text x="50" y="30" text-anchor="middle" font-size="14">Glucocerebrosidase deficiency</text></svg>`;
  const r = reviewAndRepairSvg(svg);
  assert.ok(r.issues.some((i) => i.kind === "text_overflow" && i.repaired));
  assert.match(r.svg, /textLength="74\.0"/);
  assert.match(r.svg, /Glucocerebrosidase deficiency/);
  const again = reviewAndRepairSvg(r.svg);
  assert.equal(again.changed, false, "idempotent");
});

test("svg review: off-canvas content grows the viewBox in proportion; missing viewBox is added", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="200" height="200"><rect x="60" y="10" width="80" height="20" fill="#eee"/></svg>`;
  const r = reviewAndRepairSvg(svg);
  assert.ok(r.issues.some((i) => i.kind === "offcanvas"));
  const vb = r.svg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
  assert.ok(vb[2] >= 146);
  assert.match(r.svg, /width="(29\d|30\d)"/);
  const noVb = reviewAndRepairSvg(`<svg width="120" height="80"><text x="10" y="20" font-size="12">Hi</text></svg>`);
  assert.match(noVb.svg, /viewBox="0 0 120 80"/);
});

test("svg review: overlapping free labels are moved apart; low-contrast ink is fixed; tiny text is reported", () => {
  const svg = `<svg viewBox="0 0 300 120" width="300" height="120"><text x="20" y="40" font-size="12">Afferent arteriole</text><text x="30" y="42" font-size="12">Efferent arteriole</text><rect x="150" y="60" width="140" height="40" fill="#1e3a8a"/><text x="220" y="85" text-anchor="middle" font-size="12" fill="#1e40af">Low contrast</text><text x="10" y="110" font-size="6">tiny</text></svg>`;
  const r = reviewAndRepairSvg(svg);
  assert.ok(r.issues.some((i) => i.kind === "text_overlap" && i.repaired));
  assert.match(r.svg, /<text x="30" y="5\d\.\d"/);
  assert.ok(r.issues.some((i) => i.kind === "low_contrast" && i.repaired));
  assert.match(r.svg, /fill="#ffffff">Low contrast/);
  assert.ok(r.issues.some((i) => i.kind === "tiny_text" && !i.repaired));
  assert.ok(r.score < 100);
});

test("svg review: multi-line tspans are measured per line and labels inside transformed groups are skipped", () => {
  const svg = `<svg viewBox="0 0 200 100" width="200" height="100"><rect x="10" y="10" width="120" height="60" fill="#fff"/><text x="70" y="30" text-anchor="middle" font-size="12"><tspan x="70" y="30">Proximal</tspan><tspan x="70" y="46">tubule</tspan></text><g transform="rotate(30)"><text x="0" y="0" font-size="12">Rotated label that is very long indeed</text></g></svg>`;
  const r = reviewAndRepairSvg(svg);
  assert.equal(r.issues.filter((i) => i.kind === "text_overflow").length, 0);
  assert.equal(r.changed, false);
  assert.ok((contrastRatio("#000000", "#ffffff") ?? 0) > 20);
  assert.ok(estimateTextWidth("WWW", 10) > estimateTextWidth("iii", 10));
});

test("diagram routing: rank-skipping edges detour around the nodes between; labels never sit on nodes", () => {
  const raw = `Direction: LR\n@compartment Liver\nAlanine -->|ALT (Vit B6)| Pyruvate\nGlutamate -->|Urea cycle| Urea\nUrea --> Pyruvate\nDrug -| Glutamate [Inhibits]\n@end`;
  const svg = renderDiagram2dSvg(raw);
  const pills = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="(\d+)" height="(\d+)" rx="8\.5"/g)].map((m) => m.slice(1).map(Number));
  const nodes = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="8" /g)].map((m) => m.slice(1).map(Number));
  assert.ok(pills.length >= 2 && nodes.length >= 4);
  for (const [px, py, pw, ph] of pills)
    for (const [nx, ny, nw, nh] of nodes) assert.ok(px + pw <= nx || px >= nx + nw || py + ph <= ny || py >= ny + nh, "pill overlaps a node");
  // "Glutamate [Inhibits]" must not rename the Glutamate node
  assert.ok(parseDiagram2d(raw).nodes.some((n) => n.label === "Glutamate"));
  assert.equal(reviewAndRepairSvg(svg).issues.filter((i) => !i.repaired).length, 0);
});

test("long tokens break after hyphens before falling back to length", () => {
  assert.deepEqual(splitLongToken("Glucose-6-phosphate", 14), ["Glucose-6-", "phosphate"]);
  assert.deepEqual(splitLongToken("Short", 14), ["Short"]);
  assert.deepEqual(splitLongToken("W".repeat(30), 14), ["W".repeat(14), "W".repeat(14), "WW"]);
});

test("image presets set every switch and are detected back; custom mixes read as null", () => {
  for (const p of IMAGE_PRESETS) assert.equal(detectImagePreset(applyImagePreset({}, p.id)), p.id);
  assert.equal(detectImagePreset({}), "verified_explanations", "app defaults match the recommended preset");
  const custom = { ...applyImagePreset({}, "text_only"), generateGraphs: true, faExplanationFigures: true };
  assert.equal(detectImagePreset(custom), null);
  assert.equal(effectiveImageSettings({ useReservoirImages: undefined }).useReservoirImages, true);
});

const media = (over: Partial<MediaItem>): MediaItem => ({
  id: Math.random().toString(36).slice(2),
  title: "",
  description: "",
  kind: "radiology",
  system: "Respiratory",
  tags: [],
  origin: "upload",
  dataUrl: "",
  width: 1,
  height: 1,
  createdAt: 0,
  ...over,
});

test("normal counterparts: same modality and organ first; other modalities and non-normals excluded", () => {
  const pool = [
    media({ title: "Normal chest radiograph (PA)" }),
    media({ title: "Normal CT chest, lung window" }),
    media({ title: "Lobar pneumonia chest radiograph" }),
    media({ title: "Normal kidney histology", kind: "histology", system: "Renal" }),
  ];
  const out = normalCounterparts({ title: "Right lower lobe pneumonia, chest radiograph", kind: "radiology", system: "Respiratory" }, pool);
  assert.equal(out[0].title, "Normal chest radiograph (PA)");
  assert.ok(out.every((m) => !/pneumonia/i.test(m.title)));
  assert.ok(!out.some((m) => m.title.includes("kidney")));
  assert.deepEqual(normalCounterparts({ title: "x" }, pool, { query: "kidney" }).map((m) => m.title), ["Normal kidney histology"]);
});

test("scan checkpoints: progress, remaining pages, throttled writes, page cache round trip and discard", async () => {
  const cp = { docId: "doc1", docName: "FA", pages: [1, 2, 3, 4, 5], done: [], includeVectors: true, aiOn: true, startedAt: 0, updatedAt: Date.now(), finished: false };
  const w = checkpointWriter(cp, 60_000);
  await w.flush(false);
  w.pageDone(1);
  w.pageDone(2);
  assert.equal(w.doneCount, 2);
  await w.flush(false);
  const saved = await loadScanCheckpoint("doc1");
  assert.deepEqual(remainingPages(saved!), [3, 4, 5]);
  assert.match(scanProgressLabel(saved!), /^2 of 5 pages done/);
  const cache = pageCacheFor("doc1", true);
  await cache.put(3, { rasters: [], vectors: [], aiDone: true });
  assert.deepEqual(await cache.get(3), { rasters: [], vectors: [], aiDone: true });
  assert.equal(await pageCacheFor("doc1", false).get(3), undefined, "vector setting is part of the key");
  await discardScanCheckpoint("doc1", { pages: true });
  assert.equal(await loadScanCheckpoint("doc1"), undefined);
  assert.equal(await cache.get(3), undefined);
});
