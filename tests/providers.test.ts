import { test } from "node:test";
import assert from "node:assert/strict";
import { parseJsonLoose } from "../src/lib/ai/providers";

test("parseJsonLoose handles fences and prose", () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('Sure! Here it is: {"a":"}{","b":[1,2]} hope that helps'), { a: "}{", b: [1, 2] });
  assert.throws(() => parseJsonLoose('{"a": 1'));
});
