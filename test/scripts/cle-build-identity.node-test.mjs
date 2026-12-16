import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  CLE_CORE_VERSION,
  UPSTREAM,
  resolveBuildIdentity,
} from "../../scripts/lib/cle-build-identity.mjs";
import { extractCurrentPackageChangelog } from "../../scripts/package-changelog.mjs";

const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const json = (file) => JSON.parse(read(file));

test("package and lock versions match the C.le. Core release version", () => {
  for (const file of [
    "package.json",
    "npm-shrinkwrap.json",
    "packages/ai/package.json",
    "packages/ai/npm-shrinkwrap.json",
  ]) {
    assert.equal(json(file).version, CLE_CORE_VERSION, file);
  }
  const lock = json("npm-shrinkwrap.json").packages;
  assert.equal(lock[""].version, CLE_CORE_VERSION);
  assert.equal(lock[""].dependencies["@openclaw/ai"], CLE_CORE_VERSION);
  assert.equal(lock["node_modules/@openclaw/ai"].version, CLE_CORE_VERSION);
});

test("CHANGELOG.md contains a packable release section for the C.le. Core version", () => {
  const packaged = extractCurrentPackageChangelog(read("CHANGELOG.md"), CLE_CORE_VERSION, {
    allowUnreleased: true,
  });
  assert.match(packaged, new RegExp(`^## ${CLE_CORE_VERSION.replaceAll(".", "\\.")}$`, "m"));
});

test("untouched source builds with the upstream commit and C.le. Core version", () => {
  const id = resolveBuildIdentity({
    version: CLE_CORE_VERSION,
    head: "a".repeat(40),
    productSourceChanged: false,
  });
  assert.equal(id.GIT_COMMIT, UPSTREAM.commit);
  assert.equal(id.OPENCLAW_CONTROL_UI_BUILD_ID, `${CLE_CORE_VERSION}-0790d9f593ad`);
});

test("changed source gets a cache-busting identity", () => {
  const id = resolveBuildIdentity({
    version: CLE_CORE_VERSION,
    head: "a".repeat(40),
    productSourceChanged: true,
  });
  assert.equal(id.GIT_COMMIT, "a".repeat(40));
  assert.equal(id.OPENCLAW_CONTROL_UI_BUILD_ID, `${CLE_CORE_VERSION}-aaaaaaaaaaaa`);
});

test("a version drift fails the build", () => {
  const version = "2026.7.1-2";
  assert.throws(
    () => resolveBuildIdentity({ version, head: "", productSourceChanged: false }),
    { message: `package.json version must be ${CLE_CORE_VERSION}, got ${version}` },
  );
});

test("packing cannot rebuild and releases cannot be overwritten", () => {
  assert.match(read("scripts/pack-cle-core.mjs"), /--config\.ignore-scripts=true/);
  assert.ok(json("package.json").files.includes("cle-vendor/"));
  const ci = read(".github/workflows/ci.yml");
  assert.match(ci, /node scripts\/build-cle-core\.mjs/);
  assert.doesNotMatch(ci, /--clobber/);
});
