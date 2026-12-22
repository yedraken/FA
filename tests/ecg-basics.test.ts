import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRate, irregularStrip, practiceStrip, regularStrip, STRIP_MS } from "../src/lib/ward/ecgBasics";
import { leadSignalFn, rhythmTrackFor } from "../src/lib/media/cascadeEcg";
import { paper } from "../src/lib/ward/interpretation";

test("paper speed and height settings", () => {
  assert.deepEqual(paper(25, 10), { smallMs: 40, largeMs: 200, smallMv: 0.1, rateFactor: 300 });
  assert.deepEqual(paper(50, 10), { smallMs: 20, largeMs: 100, smallMv: 0.1, rateFactor: 600 });
});

test("the marked R peaks are the tallest points of the drawn trace", () => {
  for (const strip of [regularStrip(800, 25), irregularStrip(95, 25, 500)]) {
    const signal = leadSignalFn(strip.model, "II", rhythmTrackFor(strip.model, 11500));
    for (const t of strip.peaks) {
      const at = signal(strip.start + t);
      assert.ok(at > 1, `R peak at ${t}: ${at}`);
      for (const d of [-14, -8, 8, 14]) assert.ok(at >= signal(strip.start + t + d) - 0.03, `highest at ${t}`);
    }
  }
});

test("regular strips: the box sum gives the true rate, and the first peak sits on a thick line", () => {
  for (const speed of [25, 50] as const) {
    for (const rr of [400, 600, 800, 1000, 1400]) {
      const s = regularStrip(rr, speed);
      const p = paper(speed, 10);
      assert.equal(Math.round(p.rateFactor / s.boxes), s.rate);
      assert.ok(Math.abs(s.peaks[0] - 2 * p.largeMs) < 1e-6 || Math.abs((s.peaks[0] / p.largeMs) % 1) < 1e-6);
      assert.ok(s.peaks.slice(1).every((t, i) => Math.abs(t - s.peaks[i] - rr) < 1e-6));
      assert.equal(checkRate(s, s.rate), null);
      assert.ok(checkRate(s, s.rate * 2));
    }
  }
});

test("irregular strips: beats in 6 seconds times 10, with no beat on the edge", () => {
  for (const hr of [60, 75, 90, 110, 130, 150]) {
    for (let seed = 0; seed < 40; seed++) {
      const s = irregularStrip(hr, 25, seed);
      assert.ok(s.peaks.length >= 4 && s.rate === s.peaks.length * 10);
      assert.ok(s.peaks.every((t) => t > 80 && t < STRIP_MS - 80), `${hr} seed ${seed}`);
      const gaps = s.peaks.slice(1).map((t, i) => t - s.peaks[i]);
      assert.ok(Math.max(...gaps) > 1.45 * Math.min(...gaps), `visibly uneven: ${hr}, ${seed}`);
    }
  }
});

test("wrong answers get the right advice", () => {
  const fifty = regularStrip(800, 50);
  assert.match(checkRate(fifty, fifty.rate / 2)!, /paper speed/);
  const af = irregularStrip(90, 25, 500);
  assert.match(checkRate(af, af.peaks.length)!, /Multiply by 10/);
  assert.match(checkRate(af, af.rate + 40)!, /Count every QRS/);
});

test("practice strips cover both methods and both speeds, and always have an answer", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const seen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const s = practiceStrip(random);
    seen.add(`${s.regular}${s.speed}`);
    assert.ok(s.rate >= 30 && s.rate <= 200 && checkRate(s, s.rate) === null);
    assert.ok(s.peaks.length >= 4);
  }
  assert.equal(seen.size, 4);
});
