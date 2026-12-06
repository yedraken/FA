import { test } from "node:test";
import assert from "node:assert/strict";
import { _resetImportLogsForTests, formatImportLog, getImportLogs, startImportLog } from "../src/lib/import/importLog";

test("import log records steps, decisions and ends with a summary", () => {
  _resetImportLogsForTests();
  const log = startImportLog("UWorld — PDF pages 1–3");
  log.info("Xberg: text for 3 page(s)");
  log.decision("Sending page 2 to the line-pointer AI");
  log.warn("Q2 still odd", "Only 1 answer option(s).");
  log.end("done", "3 question(s)");
  const run = getImportLogs()[0];
  assert.equal(run.outcome, "done");
  assert.equal(run.entries.length, 5);
  const text = formatImportLog(run);
  assert.match(text, /DECISION Sending page 2/);
  assert.match(text, /WARN\s+Q2 still odd\n\s+Only 1 answer option/);
  log.info("after end is ignored");
  assert.equal(getImportLogs()[0].entries.length, 5);
});

test("starting a new run cancels the previous one", () => {
  _resetImportLogsForTests();
  startImportLog("first");
  startImportLog("second");
  const runs = getImportLogs();
  assert.equal(runs[0].title, "second");
  assert.equal(runs[1].outcome, "cancelled");
});
