import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { UPSTREAM, resolveBuildIdentity } from "../../scripts/lib/cle-build-identity.mjs";

const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const json = (file) => JSON.parse(read(file));

test("package and lock versions match the published baseline", () => {
  for (const file of [
    "package.json",
    "npm-shrinkwrap.json",
    "packages/ai/package.json",
    "packages/ai/npm-shrinkwrap.json",
  ]) {
    assert.equal(json(file).version, UPSTREAM.version, file);
  }
  const lock = json("npm-shrinkwrap.json").packages;
  assert.equal(lock["node_modules/@openclaw/ai"].version, UPSTREAM.version);
});

test("untouched source builds with the upstream identity", () => {
  const id = resolveBuildIdentity({
    version: UPSTREAM.version,
    head: "a".repeat(40),
    productSourceChanged: false,
  });
  assert.equal(id.GIT_COMMIT, UPSTREAM.commit);
  assert.equal(id.OPENCLAW_CONTROL_UI_BUILD_ID, "2026.7.1-2-0790d9f593ad");
});

test("changed source gets a cache-busting identity", () => {
  const id = resolveBuildIdentity({
    version: UPSTREAM.version,
    head: "a".repeat(40),
    productSourceChanged: true,
  });
  assert.equal(id.GIT_COMMIT, "a".repeat(40));
  assert.equal(id.OPENCLAW_CONTROL_UI_BUILD_ID, "2026.7.1-2-aaaaaaaaaaaa");
});

test("a version drift fails the build", () => {
  assert.throws(
    () => resolveBuildIdentity({ version: "2026.7.1", head: "", productSourceChanged: false }),
    /must be 2026\.7\.1-2/,
  );
});

test("packing cannot rebuild and releases cannot be overwritten", () => {
  assert.match(read("scripts/pack-cle-core.mjs"), /--config\.ignore-scripts=true/);
  assert.ok(json("package.json").files.includes("cle-vendor/"));
  const ci = read(".github/workflows/ci.yml");
  assert.match(ci, /node scripts\/build-cle-core\.mjs/);
  assert.doesNotMatch(ci, /--clobber/);
});
