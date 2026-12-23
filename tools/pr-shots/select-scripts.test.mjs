import assert from "node:assert/strict";
import { test } from "node:test";
import { isScenario, matrixEntry } from "./select-scripts.mjs";

test("selects only screenshot scenarios under the permitted directory", () => {
  assert.equal(isScenario("tools/pr-shots/chat-basics.mjs"), true);
  for (const file of [
    "tools/pr-shots/lib.mjs",
    "tools/pr-shots/select-scripts.mjs",
    "tools/pr-shots/select-scripts.test.mjs",
    // apps/metre-web's own §5.3 scenario/gallery capture tool: it follows a
    // different --dist contract than captureShots/lib.mjs and must never be
    // picked up as a PR-shots scenario (see select-scripts.mjs's comment).
    "tools/pr-shots/metre-web-suite.mjs",
    "tools/pr-shots/../../x.mjs",
    "other/x.mjs",
    "tools/pr-shots/a.js",
  ]) {
    assert.equal(isScenario(file), false, file);
  }
  assert.match(
    matrixEntry("tools/pr-shots/chat-basics.mjs").artifact,
    /^pr-shots-chat-basics-[0-9a-f]{8}$/,
  );
  assert.throws(() => matrixEntry("tools/pr-shots/../../x.mjs"));
});

test("keeps the non-screenshot K8 cross-layer E2E out of the matrix", () => {
  const file = "tools/pr-shots/k8-real-page-crosslayer-e2e.mjs";
  assert.equal(isScenario(file), false);
  assert.throws(() => matrixEntry(file), /Invalid screenshot script/);
});
