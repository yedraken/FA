// Run with npx tsx scripts/ward-ecg-gallery.ts and open the resulting local file.
import { writeFileSync } from "node:fs";
import {
  CASCADE_ECG_CATALOG,
  renderCascade12LeadSvg,
  renderCascadeRhythmStripSvg,
} from "../src/lib/media/cascadeEcg";
const html = CASCADE_ECG_CATALOG.map(
  (e) =>
    `<details><summary>${e.id}</summary>${renderCascade12LeadSvg(e.id)}${renderCascadeRhythmStripSvg(e.id, { leads: ["II", "V1"] })}</details>`,
);
writeFileSync(
  "ward-gallery.html",
  "<meta charset=utf-8><title>Ward ECG review</title><style>body{font:16px system-ui;margin:auto;max-width:980px}details{padding:12px;border-bottom:1px solid #ccc}summary{cursor:pointer}details>svg{width:100%;height:auto}</style><h1>Ward ECG review</h1>" +
    html.join(""),
);
