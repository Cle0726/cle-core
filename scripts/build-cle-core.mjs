#!/usr/bin/env node
// The only supported way to build a C.le. Core that will be packed.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import {
  PRODUCT_SOURCE_PATHSPEC,
  UPSTREAM,
  resolveBuildIdentity,
} from "./lib/cle-build-identity.mjs";

const git = (...args) => spawnSync("git", args, { encoding: "utf8" });

const head = git("rev-parse", "HEAD");
if (head.status !== 0) {
  throw new Error(`git rev-parse failed: ${head.stderr}`);
}
const diff = git("diff", "--quiet", UPSTREAM.importCommit, "--", ...PRODUCT_SOURCE_PATHSPEC);
if (diff.status !== 0 && diff.status !== 1) {
  throw new Error(`cannot compare with upstream import (full history needed): ${diff.stderr}`);
}
const identity = resolveBuildIdentity({
  version: JSON.parse(fs.readFileSync("package.json", "utf8")).version,
  head: head.stdout.trim(),
  productSourceChanged: diff.status === 1,
});
console.error(`[build-cle-core] ${JSON.stringify(identity)}`);

const build = spawnSync(process.execPath, ["scripts/build-all.mjs"], {
  stdio: "inherit",
  env: { ...process.env, ...identity },
});
if (build.status !== 0) {
  process.exit(build.status ?? 1);
}

// apps/metre-web is a standalone frontend (dist/metre-web) that the gateway
// serves alongside the Control UI (src/gateway/metre-web.ts); pack-cle-core.mjs
// refuses to pack without it, so build it right here, cross-platform.
console.error("[build-cle-core] building apps/metre-web (dist/metre-web)...");
const windows = process.platform === "win32";
const metreWeb = spawnSync(windows ? "pnpm.cmd" : "pnpm", ["--filter", "metre-web", "build"], {
  stdio: "inherit",
  env: { ...process.env, ...identity },
  shell: windows,
});
process.exit(metreWeb.status ?? 1);
