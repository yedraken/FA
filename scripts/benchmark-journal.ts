// Synthetic transfer benchmark. No user database, network or API keys.
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { exchange } from "../src/lib/sync/journal";
import { putOne } from "../src/lib/db/qbankDb";

async function main() {
  Object.assign(globalThis, {
    window: { localStorage: { getItem: () => "dev_benchmark" } },
  });
  const target = {
    id: "bench",
    names: new Set<string>(),
    read: async () => {
      throw Error("Unexpected download");
    },
    write: async () => {},
  };
  let n = 0;
  for (const mb of [100, 500, 1024]) {
    while (n < mb) {
      const id = String(n++).padStart(6, "0");
      await putOne("assets", {
        id,
        dataUrl: id + "x".repeat(1048576 - id.length),
        width: 500,
        height: 500,
        createdAt: 1,
      });
    }
    const seed = await exchange(target, true);
    const idle = await exchange(target, true);
    assert.equal(idle.bytes, 0);
    await putOne("sessions", {
      blockId: "section",
      mode: "tutor",
      status: "in_progress",
      startedAt: 1,
      currentIndex: 0,
      items: {
        q: {
          selected: "B",
          answeredAt: mb,
          submitted: true,
          struck: [],
          highlights: {},
          flagged: false,
          timeSpentMs: 500,
        },
      },
    });
    const answer = await exchange(target, true);
    assert.equal(answer.sent, 1);
    assert(answer.bytes < 2048);
    console.log({ mb, seed, idle, answer });
  }
}
void main();
