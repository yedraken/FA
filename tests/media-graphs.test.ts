import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { GRAPH_KINDS, normalizeGraphSpec, renderGraphSvg, svgToDataUrl } from "../src/lib/media/graphEngine";
import { GRAPH_PRESETS } from "../src/lib/media/graphPresets";
import { matchReservoirMedia } from "../src/lib/media/reservoir";
import { parseOpenIResponse, parseWikimediaResponse, rankOnlineHits, suggestOnlineImageQuery, type OnlineImageHit } from "../src/lib/media/onlineSearch";
import type { MediaItem } from "../src/lib/types";

const require = createRequire(import.meta.url);
const { resolveAppFile } = require("../electron/resolveAppFile.cjs") as {
  resolveAppFile: (outDir: string, urlPath: string) => { filePath: string | null; status: number; mime: string };
};

test("GRAPH_PRESETS cover all 22 graph kinds and render clean, NaN-free SVG", () => {
  const kinds = new Set(GRAPH_PRESETS.map((p) => p.spec.kind));
  assert.equal(GRAPH_KINDS.length, 22);
  assert.equal(kinds.size, 22);
  for (const gk of GRAPH_KINDS) {
    assert.ok(kinds.has(gk), `Missing preset for graph kind ${gk}`);
  }

  for (const preset of GRAPH_PRESETS) {
    const svg = renderGraphSvg(preset.spec);
    assert.ok(svg.startsWith("<svg"), `${preset.id} should start with <svg`);
    assert.ok(svg.trimEnd().endsWith("</svg>"), `${preset.id} should end with </svg>`);
    assert.ok(!svg.includes("NaN"), `${preset.id} SVG contains NaN`);
    assert.ok(!svg.includes("undefined"), `${preset.id} SVG contains undefined`);

    const normalized = normalizeGraphSpec(preset.spec);
    assert.ok(normalized, `${preset.id} should pass normalizeGraphSpec`);
    assert.equal(normalized.kind, preset.spec.kind);

    if ("xLabel" in preset.spec && preset.spec.xLabel) {
      assert.ok(svg.includes(preset.spec.xLabel.slice(0, 8)), `${preset.id} missing xLabel`);
    }
    if (preset.spec.kind === "ecg" && preset.spec.leadLabel) {
      assert.ok(svg.includes(preset.spec.leadLabel), `${preset.id} missing ECG leadLabel`);
    }
  }
});

test("renderGraphSvg escapes XML/script payloads safely and svgToDataUrl round-trips", () => {
  const svg = renderGraphSvg({
    kind: "xy_curves",
    title: '<script>alert(1)</script> & Title',
    xLabel: "Po2 <mm Hg>",
    yLabel: "Saturation (%)",
    xRange: [0, 100],
    yRange: [0, 100],
    series: [{ label: '<img onerror="x">', points: [[0, 10], [50, 75], [100, 98]] }],
  });
  assert.ok(!svg.includes("<script>"));
  assert.ok(!svg.includes("<img "));
  assert.ok(svg.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; Title"));
  assert.ok(svg.includes("Po2 &lt;mm Hg&gt;"));

  const extraSvg = renderGraphSvg({
    kind: "action_potential",
    title: '<b>AP & Phase 0</b>',
    cellType: "ventricular",
    overlay: "class_ia",
  });
  assert.ok(!extraSvg.includes("<b>"));
  assert.ok(extraSvg.includes("&lt;b&gt;AP &amp; Phase 0&lt;/b&gt;"));

  const url = svgToDataUrl(svg);
  assert.ok(url.startsWith("data:image/svg+xml;charset=utf-8,"));
  assert.equal(decodeURIComponent(url.replace("data:image/svg+xml;charset=utf-8,", "")), svg);
});

test("normalizeGraphSpec validates valid inputs and rejects malformed specs", () => {
  assert.equal(normalizeGraphSpec(null), null);
  assert.equal(normalizeGraphSpec([]), null);
  assert.equal(normalizeGraphSpec({ kind: "unknown_kind" }), null);
  assert.equal(normalizeGraphSpec({ kind: "xy_curves", series: [] }), null);
  assert.equal(normalizeGraphSpec({ kind: "acid_base", points: [] }), null);
  assert.equal(
    normalizeGraphSpec({
      kind: "xy_curves",
      xRange: [100, 10],
      yRange: [0, 100],
      series: [{ label: "A", points: [[10, 20]] }],
    }),
    null,
  );

  const km = normalizeGraphSpec({
    kind: "kaplan_meier",
    title: "Trial Survival",
    xLabel: "Months",
    xMax: 48,
    groups: [
      { label: "Drug X", steps: [[0, 100], [24, 80], [48, 65]], censoredAt: [18] },
      { label: "Placebo", dashed: true, steps: [[0, 100], [24, 55], [48, 35]] },
    ],
  });
  assert.ok(km && km.kind === "kaplan_meier");
  assert.equal(km.groups.length, 2);

  const pv = normalizeGraphSpec({
    kind: "pv_loop",
    showEspvr: true,
    labelValveEvents: true,
    loops: [{ label: "Afterload", preset: "increased_afterload" }],
  });
  assert.ok(pv && pv.kind === "pv_loop");
  assert.equal(pv.loops[0].preset, "increased_afterload");

  const ap = normalizeGraphSpec({ kind: "action_potential", cellType: "pacemaker", overlay: "class_4", labelPhases: true });
  assert.ok(ap && ap.kind === "action_potential");
  assert.equal(ap.cellType, "pacemaker");
  assert.equal(ap.overlay, "class_iv");

  const jvp = normalizeGraphSpec({ kind: "jvp_waveform", pattern: "tricuspid_regurg", showNormalRef: true });
  assert.ok(jvp && jvp.kind === "jvp_waveform");
  assert.equal(jvp.pattern, "tricuspid_regurg");

  const auto = normalizeGraphSpec({ kind: "autonomic_tracing", drug: "epinephrine_alpha_block" });
  assert.ok(auto && auto.kind === "autonomic_tracing");
  assert.equal(auto.drug, "epinephrine_alpha_block");

  const pk = normalizeGraphSpec({ kind: "pk_curve", pattern: "loading_vs_maintenance" });
  assert.ok(pk && pk.kind === "pk_curve");
  assert.equal(pk.pattern, "loading_vs_maintenance");
});

test("suggestOnlineImageQuery and rankOnlineHits select visual queries and penalize labeled diagrams", () => {
  assert.equal(
    suggestOnlineImageQuery({
      title: "Informed consent in minors",
      fact: "Medical ethics capacity decision making",
      system: "Psychiatry",
    }),
    null,
  );

  const histo = suggestOnlineImageQuery({
    title: "Hodgkin Lymphoma",
    fact: "Reed-Sternberg cells on lymph node biopsy H&E stain",
    hiddenDiagnosis: "Hodgkin lymphoma",
    system: "Hematology/Oncology",
  });
  assert.ok(histo);
  assert.equal(histo.category, "histology");

  const explicit = suggestOnlineImageQuery({
    imageQuery: "Auer rods peripheral blood smear",
    title: "AML",
    fact: "MPO positive",
  });
  assert.deepEqual(explicit, { query: "Auer rods peripheral blood smear", category: "microbiology" });

  const hits: OnlineImageHit[] = [
    {
      id: "diagram",
      source: "wikimedia",
      title: "Hodgkin lymphoma labeled diagram pathway summary",
      thumbUrl: "https://x/d.png",
      fullUrl: "https://x/d.png",
      pageUrl: "https://commons.wikimedia.org/wiki/File:Diagram",
      description: "Textbook schematic diagram of Hodgkin lymphoma",
      attribution: "A",
      license: "CC",
      suggestedKind: "diagram",
      suggestedCaption: "Schematic diagram",
      width: 800,
      height: 600,
    },
    {
      id: "histo",
      source: "wikimedia",
      title: "Hodgkin lymphoma Reed Sternberg cell biopsy",
      thumbUrl: "https://x/h.jpg",
      fullUrl: "https://x/h.jpg",
      pageUrl: "https://commons.wikimedia.org/wiki/File:Histo",
      description: "H&E histopathology showing binucleated cell",
      attribution: "B",
      license: "CC",
      suggestedKind: "histology",
      suggestedCaption: "Histopathologic section",
      width: 800,
      height: 600,
    },
  ];
  const ranked = rankOnlineHits(hits, "Hodgkin lymphoma biopsy", new Set());
  assert.equal(ranked[0]?.id, "histo");
  // Used pageUrl is filtered out
  const rankedUsed = rankOnlineHits(hits, "Hodgkin lymphoma biopsy", new Set(["https://commons.wikimedia.org/wiki/File:Histo"]));
  assert.ok(!rankedUsed.some((h) => h.id === "histo"));
});

test("matchReservoirMedia ranks exact tags, applies organ system bonus, deduplicates usedIds, and rejects unrelated items", () => {
  const pool: MediaItem[] = [
    {
      id: "med_rs",
      title: "Reed Sternberg Cell",
      caption: "Histopathologic section",
      description: "Large binucleated cell in Hodgkin lymphoma lymph node biopsy",
      kind: "histology",
      system: "Hematology/Oncology",
      tags: ["reed-sternberg", "hodgkin lymphoma", "owl eye"],
      origin: "wikimedia",
      dataUrl: "data:image/png;base64,AAA=",
      width: 600,
      height: 400,
      createdAt: 1,
    },
    {
      id: "med_auer",
      title: "Auer Rods Smear",
      caption: "Microscopic smear",
      description: "Acute myeloid leukemia peripheral blood smear",
      kind: "microbiology",
      system: "Hematology/Oncology",
      tags: ["auer rods", "acute myeloid leukemia"],
      origin: "upload",
      dataUrl: "data:image/png;base64,BBB=",
      width: 600,
      height: 400,
      createdAt: 2,
    },
    {
      id: "med_tie_renal",
      title: "Hemodynamic Loop",
      caption: "Physiologic graph",
      description: "Pressure curve tracing",
      kind: "graph",
      system: "Renal",
      tags: ["hemodynamic curve"],
      origin: "generated_graph",
      dataUrl: "data:image/svg+xml;charset=utf-8,%3Csvg/%3E",
      width: 640,
      height: 420,
      createdAt: 3,
    },
    {
      id: "med_tie_cardio",
      title: "Hemodynamic Loop",
      caption: "Physiologic graph",
      description: "Pressure curve tracing",
      kind: "graph",
      system: "Cardiovascular",
      tags: ["hemodynamic curve"],
      origin: "generated_graph",
      dataUrl: "data:image/svg+xml;charset=utf-8,%3Csvg/%3E",
      width: 640,
      height: 420,
      createdAt: 4,
    },
  ];

  const used = new Set<string>();
  const hit = matchReservoirMedia(
    {
      title: "Hodgkin Lymphoma Biopsy",
      fact: "Reed-Sternberg cells express CD15 and CD30",
      hiddenDiagnosis: "Classic Hodgkin lymphoma",
      testedConcept: "Reed-Sternberg histology",
      system: "Hematology/Oncology",
    },
    pool,
    used,
  );
  assert.equal(hit?.id, "med_rs");

  // Deduplication skips already-used item
  used.add("med_rs");
  const second = matchReservoirMedia(
    { title: "Hodgkin Lymphoma", fact: "CD15 and CD30", system: "Hematology/Oncology" },
    pool,
    used,
  );
  assert.equal(second, null);

  // Organ system tie-breaker
  const tie = matchReservoirMedia(
    { title: "Hemodynamic Curve", fact: "Pressure loop analysis", system: "Cardiovascular" },
    pool,
    new Set(),
  );
  assert.equal(tie?.id, "med_tie_cardio");

  // Unrelated concept stays below threshold
  const none = matchReservoirMedia(
    { title: "Cystic Fibrosis", fact: "CFTR chloride channel defect", system: "Respiratory" },
    pool,
    new Set(),
  );
  assert.equal(none, null);
});

test("parseWikimediaResponse & parseOpenIResponse sanitize HTML, filter icons/thumbnails, and keep blinded captions", () => {
  const wm = parseWikimediaResponse(
    {
      query: {
        pages: {
          101: {
            pageid: 101,
            title: "File:Hodgkin_Reed_Sternberg_cell.jpg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/commons/rs.jpg",
                thumburl: "https://upload.wikimedia.org/commons/thumb_rs.jpg",
                descriptionurl: "https://commons.wikimedia.org/wiki/File:Hodgkin_Reed_Sternberg_cell.jpg",
                width: 800,
                height: 600,
                mime: "image/jpeg",
                extmetadata: {
                  ImageDescription: { value: "<p>Binucleated <b>histopathology</b> section</p>" },
                  LicenseShortName: { value: "CC BY 4.0" },
                  Artist: { value: '<a href="https://example.com">Dr. Smith</a>' },
                },
              },
            ],
          },
          102: {
            pageid: 102,
            title: "File:Commons-logo-icon.png",
            imageinfo: [{ url: "https://x/icon.png", width: 256, height: 256, mime: "image/png" }],
          },
          103: {
            pageid: 103,
            title: "File:Tiny_thumb.png",
            imageinfo: [{ url: "https://x/tiny.png", width: 100, height: 90, mime: "image/png" }],
          },
        },
      },
    },
    "histology",
  );

  assert.equal(wm.length, 1);
  assert.equal(wm[0].title, "Hodgkin Reed Sternberg cell");
  assert.equal(wm[0].description, "Binucleated histopathology section");
  assert.equal(wm[0].attribution, "Dr. Smith (CC BY 4.0, Wikimedia Commons)");
  assert.equal(wm[0].suggestedKind, "histology");
  assert.equal(wm[0].suggestedCaption, "Histopathologic section");

  const oi = parseOpenIResponse(
    {
      list: [
        {
          uid: "oi_1",
          pmcid: "PMC999888",
          title: "<i>Chest radiograph</i> showing left pneumothorax",
          imgThumb: "/imgs/128/PMC999888_f1.png",
          imgLarge: "/imgs/512/PMC999888_f1.png",
          image: { caption: "Supine AP <b>radiograph</b>" },
        },
      ],
    },
    "all",
  );
  assert.equal(oi.length, 1);
  assert.equal(oi[0].fullUrl, "https://openi.nlm.nih.gov/imgs/512/PMC999888_f1.png");
  // The picture shown is the one saved, and Open-i's thumbnails are too small to read.
  assert.equal(oi[0].thumbUrl, "https://openi.nlm.nih.gov/imgs/512/PMC999888_f1.png");
  assert.equal(oi[0].pageUrl, "https://pmc.ncbi.nlm.nih.gov/articles/PMC999888/");
  assert.equal(oi[0].title, "Chest radiograph showing left pneumothorax");
  assert.equal(oi[0].suggestedKind, "radiology");
  assert.equal(oi[0].suggestedCaption, "Diagnostic imaging study");
});

test("electron/resolveAppFile resolves routes cleanly, blocks traversal, and 404s missing assets", () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "fa-resolve-"));
  const outDir = path.join(parent, "out");
  try {
    fs.mkdirSync(path.join(outDir, "create"), { recursive: true });
    fs.writeFileSync(path.join(outDir, "index.html"), "<html>home</html>");
    fs.writeFileSync(path.join(outDir, "404.html"), "<html>notfound</html>");
    fs.writeFileSync(path.join(outDir, "app.js"), "console.log(1);");
    fs.writeFileSync(path.join(outDir, "create", "index.html"), "<html>create</html>");
    fs.writeFileSync(path.join(parent, "secret.txt"), "top-secret");

    const root = resolveAppFile(outDir, "/");
    assert.equal(root.status, 200);
    assert.equal(root.filePath, path.join(outDir, "index.html"));

    const trailing = resolveAppFile(outDir, "/create/?weak=1");
    assert.equal(trailing.status, 200);
    assert.equal(trailing.filePath, path.join(outDir, "create", "index.html"));

    const noTrailing = resolveAppFile(outDir, "/create");
    assert.equal(noTrailing.status, 200);
    assert.equal(noTrailing.filePath, path.join(outDir, "create", "index.html"));

    const jsAsset = resolveAppFile(outDir, "/app.js");
    assert.equal(jsAsset.status, 200);
    assert.equal(jsAsset.mime, "application/javascript; charset=utf-8");

    const traversal = resolveAppFile(outDir, "/../secret.txt");
    assert.equal(traversal.status, 403);

    const missingRsc = resolveAppFile(outDir, "/create/index.txt");
    assert.equal(missingRsc.status, 404);
    assert.equal(missingRsc.filePath, null);

    const missingRoute = resolveAppFile(outDir, "/does-not-exist/");
    assert.equal(missingRoute.status, 404);
    assert.equal(missingRoute.filePath, path.join(outDir, "404.html"));
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
