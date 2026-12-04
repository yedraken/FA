import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY_MS, FSRS6, newCard, review } from "../src/lib/srs/fsrs";

test("FSRS-6: interval equals stability at 90% retention", () => {
  assert.ok(Math.abs(FSRS6.intervalDays(10, 0.9) - 10) < 1e-9);
  assert.ok(Math.abs(FSRS6.retrievability(10, 10) - 0.9) < 1e-9);
});

test("new card: Again 1m, Good 10m, Easy graduates", () => {
  const now = Date.UTC(2026, 0, 1);
  const c = newCard("q1", "incorrect", now);
  assert.equal(review(c, 1, now).card.due - now, 60_000);
  assert.equal(review(c, 3, now).card.due - now, 10 * 60_000);
  const easy = review(c, 4, now).card;
  assert.equal(easy.state, "review");
  assert.ok(easy.due - now >= 8 * DAY_MS); // S0(Easy)=8.2956
});

test("successful reviews grow intervals; lapse goes to relearning", () => {
  let now = Date.UTC(2026, 0, 1);
  let c = newCard("q1", "incorrect", now);
  c = review(c, 3, now).card; // learning step 1
  now += 10 * 60_000;
  c = review(c, 3, now).card; // graduates
  assert.equal(c.state, "review");
  const first = c.due - now;
  now = c.due;
  c = review(c, 3, now).card;
  const second = c.due - now;
  assert.ok(second > first, `${second} > ${first}`);
  now = c.due;
  const lapsed = review(c, 1, now).card;
  assert.equal(lapsed.state, "relearning");
  assert.equal(lapsed.lapses, 1);
  assert.ok(lapsed.stability < c.stability);
  assert.ok(lapsed.difficulty > c.difficulty);
});
