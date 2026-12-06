// Builds src/lib/data/ddxAtlas.json (the built-in DDx catalog) from src/lib/data/ddx-atlas.md.
// Run: npx tsx scripts/build-ddx-atlas.ts
import fs from "node:fs";
import path from "node:path";
import { CURATED_LINKS, parseDdxMarkdown } from "../src/lib/ward/ddxCatalog";

const root = path.join(__dirname, "..");
const md = fs.readFileSync(path.join(root, "src/lib/data/ddx-atlas.md"), "utf8");
const schemas = parseDdxMarkdown(md, "seed");
const ids = new Set(schemas.map((s) => s.id));
const missing = CURATED_LINKS.flatMap((l) => l.schemaIds.filter((id) => !ids.has(id)).map((id) => `${l.id} → ${id}`));
if (missing.length) {
  console.error("Curated links point at unknown complaints:\n" + missing.join("\n"));
  process.exit(1);
}
// compact: buckets, keyPivotQuestions, origin and dates are rebuilt when the app loads it (see loadSeedCatalog)
const compact = schemas.map((s) => ({ id: s.id, p: s.presentingProblem, sec: s.section, sys: s.system, a: s.aliases, g: s.groups.map((g) => [g.label, g.entries.map((e) => (e.mustNotMiss ? `!${e.diagnosis}` : e.diagnosis))]), ...(s.causalLinks.length ? { l: s.causalLinks } : {}) }));
fs.writeFileSync(path.join(root, "src/lib/data/ddxAtlas.json"), JSON.stringify(compact));
const entries = schemas.reduce((n, s) => n + s.groups.reduce((m, g) => m + g.entries.length, 0), 0);
console.log(`${schemas.length} complaints, ${entries} entries, ${schemas.reduce((n, s) => n + s.buckets.mustNotMiss.length, 0)} must-not-miss`);
