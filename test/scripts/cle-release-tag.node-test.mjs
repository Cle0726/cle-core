import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { alreadyPublished, releaseTagProblem } from "../../scripts/check-release-tag.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { version } = JSON.parse(fs.readFileSync(`${root}package.json`, "utf8"));
const run = (tag) =>
  spawnSync(process.execPath, ["scripts/check-release-tag.mjs", tag], {
    cwd: root,
    encoding: "utf8",
  });

test("the 2027.1.16 release that still contained 2027.1.15 is refused", () => {
  assert.match(releaseTagProblem("cle-core-v2027.1.16", "2027.1.15"), /2027\.1\.16.*2027\.1\.15/);
});

test("matching versions pass, also with the older -c.<n> suffix", () => {
  assert.equal(releaseTagProblem("cle-core-v2027.1.17", "2027.1.17"), null);
  assert.equal(releaseTagProblem("cle-core-v2026.7.1-2-c.5", "2026.7.1-2"), null);
});

test("near misses and malformed tags are refused", () => {
  for (const tag of [
    "cle-core-v2027.1.1",
    "cle-core-v2027.1.170",
    "cle-core-v2027.1.17-c.",
    "cle-core-v2027.1.17-c.0-ci",
    "cle-core-v2027.1.17-beta",
    "v2027.1.17",
    "cle-core-2027.1.17",
    "",
    undefined,
  ]) {
    assert.ok(releaseTagProblem(tag, "2027.1.17"), String(tag));
  }
});

test("the command reads this checkout's own version", () => {
  assert.equal(run(`cle-core-v${version}`).status, 0);
  const wrong = run("cle-core-v1999.1.1");
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout, /^::error::/);
});

test("an existing release is found; other answers are not read as free", async () => {
  const answer = (status) => ({ fetchImpl: async () => ({ status }) });
  assert.equal(await alreadyPublished("cle-core-v1", "o/r", answer(200)), true);
  assert.equal(await alreadyPublished("cle-core-v1", "o/r", answer(404)), false);
  await assert.rejects(alreadyPublished("cle-core-v1", "o/r", answer(500)), /500/);
});

test("the release workflow checks the tag before anything that takes time", () => {
  const ci = fs.readFileSync(`${root}.github/workflows/ci.yml`, "utf8").replaceAll("\r\n", "\n");
  const job = (name) => ci.split(`\n  ${name}:\n`)[1].split(/\n {2}[\w-]+:\n/)[0];
  assert.match(
    job("scope"),
    /node scripts\/check-release-tag\.mjs "\$RELEASE_TAG" --repo "\$GITHUB_REPOSITORY"/,
  );
  assert.match(job("build-and-test"), /^ {4}needs: scope$/m);
  assert.match(job("patch-tests"), /^ {4}needs: scope$/m);
  assert.match(job("pinkie-reverse-test"), /^ {4}needs: build-and-test$/m);
});
