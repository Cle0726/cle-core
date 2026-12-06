// Guards that dist/metre-web is actually built and strongly verified before
// C.le. Core is packed — without this, a published tarball could silently
// ship a gateway (src/gateway/metre-web.ts) with no dist/metre-web to serve.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

test("build-cle-core builds apps/metre-web after build-all succeeds", () => {
  const source = read("scripts/build-cle-core.mjs");
  assert.match(source, /\["scripts\/build-all\.mjs"\]/);
  assert.match(
    source,
    /if \(build\.status !== 0\) \{\s*\n\s*process\.exit\(build\.status \?\? 1\);/,
  );
  assert.match(source, /\["--filter", "metre-web", "build"\]/);
});

test("build-cle-core resolves pnpm cross-platform for the metre-web build", () => {
  const source = read("scripts/build-cle-core.mjs");
  assert.match(source, /process\.platform === "win32"/);
  assert.match(source, /windows \? "pnpm\.cmd" : "pnpm"/);
  assert.match(source, /shell: windows/);
});

test("build-cle-core propagates the metre-web build's own failure exit code", () => {
  const source = read("scripts/build-cle-core.mjs");
  assert.match(source, /process\.exit\(metreWeb\.status \?\? 1\);/);
});

test("build-cle-core passes stdio and env through to the metre-web build", () => {
  const source = read("scripts/build-cle-core.mjs");
  const metreWebCallMatch = source.match(/const metreWeb = spawnSync\([^;]*?\);/s);
  assert.ok(metreWebCallMatch, "expected a spawnSync call building metre-web");
  assert.match(metreWebCallMatch[0], /stdio: "inherit"/);
  assert.match(metreWebCallMatch[0], /\.\.\.process\.env/);
});

test("pack-cle-core refuses to pack without a built dist/metre-web/index.html", () => {
  const source = read("scripts/pack-cle-core.mjs");
  assert.match(source, /dist\/metre-web\/index\.html/);
  const verifyFnMatch = source.match(/function verifyBuiltArtifacts\([^)]*\)\s*\{[\s\S]*?\n\}/);
  assert.ok(verifyFnMatch, "expected a verifyBuiltArtifacts function");
  assert.match(verifyFnMatch[0], /existsSync\(path\.join\(rootDir, metreWebIndex\)\)/);
  assert.match(verifyFnMatch[0], /errors\.push/);
});

test("pack-cle-core still runs the existing collectPreparedPrepackErrors checks", () => {
  const source = read("scripts/pack-cle-core.mjs");
  assert.match(source, /collectPreparedPrepackErrors\(presentFiles, assets\)/);
});
