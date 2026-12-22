import test from "node:test";
import assert from "node:assert/strict";
import { type PathwayLens, renderBiochemPathwaySync, renderBiochemPathwayElk } from "../src/lib/media/biochemPathway";
import { CANONICAL_PATHWAYS } from "../src/lib/media/canonicalPathways";

function geometry(svg: string) {
  // Highlight outlines are decorative and extend beyond the card itself.
  const content = svg.replace(/<rect [^>]*fill="none"[^>]*\/>/g, "");
  const groups = content.matchAll(/<g data-(\w+)="([^"]+)"[^>]*>(.*?)<\/g>/g);
  return Array.from(groups, ([, kind, id, body]) => {
    const rect = body.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
    assert.ok(rect, id);
    const [, x, y, w, h] = rect.map(Number);
    return { id, kind, x, y, right: x + w, bottom: y + h };
  });
}

for (const { id, spec } of CANONICAL_PATHWAYS) {
  test(`${id} preview keeps cards, compartments and connectors separate`, () => {
    for (const lens of [
      {}, { blind: "all" }, { blind: "enzymes" }, { blind: "metabolites" },
      { showCofactors: false }, { showRegulators: false, showDeficiencies: false },
      { focusTerms: ["ATP", "DH", "ase", "ine"] },
    ] as PathwayLens[]) {
      const { svg } = renderBiochemPathwaySync(spec, lens);
      const boxes = geometry(svg);
      const cards = boxes.filter(b => b.kind !== "compartment");
      const compartments = boxes.filter(b => b.kind === "compartment");
      assert.equal(cards.filter(b => b.kind === "reaction").length, spec.reactions.length);
      assert.equal(cards.filter(b => b.kind === "metabolite").length, spec.metabolites.length);
      for (const group of [cards, compartments]) {
        group.forEach((a, i) => {
          for (const b of group.slice(i + 1)) {
            assert.ok(a.right <= b.x || a.x >= b.right || a.bottom <= b.y || a.y >= b.bottom,
              `${a.id} overlaps ${b.id}`);
          }
        });
      }
      for (const node of [...spec.metabolites, ...spec.reactions]) {
        if (!node.compartment) continue;
        const box = cards.find(b => b.id === node.id)!;
        const region = compartments.find(b => b.id === node.compartment)!;
        assert.ok(box.x >= region.x && box.right <= region.right &&
          box.y >= region.y && box.bottom <= region.bottom, node.id);
      }
      const paths = [...svg.matchAll(/<path d="(M[^"]+)" fill="none"[^>]*marker-end=/g)];
      assert.ok(paths.length >= spec.reactions.reduce((n, r) => n + r.from.length + r.to.length, 0));
      for (const [, path] of paths) {
        const points = [...path.matchAll(/[ML]([\d.-]+),([\d.-]+)/g)].map(([, x, y]) => [+x, +y]);
        assert.ok(points.length >= 2);
        for (let i = 1; i < points.length; i++) {
          const [x, y] = points[i - 1];
          const [u, v] = points[i];
          for (const box of cards) {
            // Clip the segment against the open interior on both axes.
            let lo = 0, hi = 1;
            for (const [p, delta, min, max] of [[x, u - x, box.x, box.right], [y, v - y, box.y, box.bottom]]) {
              if (delta === 0) {
                if (p <= min || p >= max) hi = -1;
              } else {
                const a = (min - p) / delta;
                const b = (max - p) / delta;
                lo = Math.max(lo, Math.min(a, b));
                hi = Math.min(hi, Math.max(a, b));
              }
            }
            assert.ok(lo >= hi, `${path} crosses ${box.id}`);
          }
        }
      }
    }
  });

  if (spec.layout !== "layered") {
    test(`${id} uses the same cycle geometry for previews and exports`, async () => {
      assert.deepEqual(await renderBiochemPathwayElk(spec), renderBiochemPathwaySync(spec));
    });
  }
}
