#!/usr/bin/env -S node --import tsx
// Packs already-built C.le. core artifacts into an npm-compatible tarball with SHA-256.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writePackageDistInventory } from "../src/infra/package-dist-inventory.ts";
import { collectPreparedPrepackErrors } from "./openclaw-prepack.ts";
import { preparePackageChangelog, restorePackageChangelog } from "./package-changelog.mjs";

function parseArgs(argv) {
  let releaseTag = process.env.CLE_CORE_RELEASE_TAG?.trim() || "cle-core-v2027.1.15-c.0-ci";
  let outDir = process.cwd();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tag" || arg === "--version") {
      const val = argv[i + 1]?.trim();
      if (!val) {
        throw new Error(`Missing value after ${arg}`);
      }
      releaseTag = val.startsWith("cle-core-") ? val : `cle-core-${val}`;
      i += 1;
    } else if (arg === "--out-dir") {
      const val = argv[i + 1]?.trim();
      if (!val) {
        throw new Error("Missing value after --out-dir");
      }
      outDir = path.resolve(val);
      i += 1;
    }
  }
  return { releaseTag, outDir };
}

function verifyBuiltArtifacts(rootDir) {
  const presentFiles = ["dist/index.js", "dist/index.mjs", "dist/control-ui/index.html"].filter(
    (rel) => fs.existsSync(path.join(rootDir, rel)),
  );
  const assetsDir = path.join(rootDir, "dist/control-ui/assets");
  const assets = fs.existsSync(assetsDir)
    ? fs
        .readdirSync(assetsDir, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => `dist/control-ui/assets/${e.name}`)
    : [];
  const errors = collectPreparedPrepackErrors(presentFiles, assets);
  // The gateway (src/gateway/metre-web.ts) serves dist/metre-web alongside the
  // Control UI; without it the published tarball silently ships a broken
  // metre-web route, so fail the pack instead of shipping blind.
  const metreWebIndex = "dist/metre-web/index.html";
  if (!fs.existsSync(path.join(rootDir, metreWebIndex))) {
    errors.push(`missing required prepared artifact: ${metreWebIndex}`);
  }
  if (errors.length > 0) {
    throw new Error(`Missing prepared build artifacts:\n- ${errors.join("\n- ")}`);
  }
}

function pnpmPack(cwd, destination) {
  const windows = process.platform === "win32";
  const pack = spawnSync(
    windows ? "pnpm.cmd" : "pnpm",
    // Must be a CLI flag: pnpm 11 ignores npm_config_ignore_scripts, runs prepack
    // and silently rebuilds dist without the C.le. build identity.
    [
      "--config.ignore-scripts=true",
      "pack",
      "--pack-destination",
      windows ? `"${destination}"` : destination,
    ],
    { encoding: "utf8", cwd, shell: windows },
  );
  if (pack.status !== 0) {
    throw new Error(`pnpm pack failed (${pack.status}): ${pack.stderr || pack.stdout}`);
  }
  const packedName = (pack.stdout || "").trim().split(/\r?\n/).at(-1)?.trim();
  if (!packedName) {
    throw new Error("Could not determine packed filename from pnpm pack output");
  }
  return path.isAbsolute(packedName) ? packedName : path.join(destination, packedName);
}

async function main() {
  const { releaseTag, outDir } = parseArgs(process.argv.slice(2));
  const rootDir = process.cwd();
  verifyBuiltArtifacts(rootDir);

  console.error("[pack-cle-core] writing dist/postinstall-inventory.json...");
  const inventory = await writePackageDistInventory(rootDir);
  console.error(`[pack-cle-core] postinstall-inventory entries: ${inventory.length}`);

  console.error("[pack-cle-core] running built bundled channel entry smoke test...");
  const smoke = spawnSync(
    process.execPath,
    ["scripts/test-built-bundled-channel-entry-smoke.mjs"],
    { stdio: "inherit", cwd: rootDir },
  );
  if (smoke.status !== 0) {
    throw new Error(`Built smoke test failed with status ${smoke.status}`);
  }

  fs.mkdirSync(outDir, { recursive: true });
  // The installer uses this tarball in place of the registry @openclaw/ai, so
  // the whole core comes from this repository.
  const vendorDir = path.join(rootDir, "cle-vendor");
  fs.rmSync(vendorDir, { recursive: true, force: true });
  fs.mkdirSync(vendorDir);
  const aiPack = pnpmPack(path.join(rootDir, "packages/ai"), vendorDir);
  fs.renameSync(aiPack, path.join(vendorDir, "openclaw-ai.tgz"));
  await preparePackageChangelog(rootDir, { allowUnreleased: true });
  try {
    console.error(
      "[pack-cle-core] packing npm-compatible tarball via pnpm pack (resolving workspace:* deps)...",
    );
    const packedPath = pnpmPack(rootDir, outDir);
    const targetName = `${releaseTag}.tgz`;
    const targetPath = path.join(outDir, targetName);
    if (packedPath !== targetPath) {
      fs.renameSync(packedPath, targetPath);
    }
    const checkPkg = spawnSync("tar", ["-xOf", targetName, "package/package.json"], {
      cwd: outDir,
      encoding: "utf8",
    });
    if (checkPkg.status !== 0) {
      throw new Error(`Failed to inspect packed package.json: ${checkPkg.stderr}`);
    }
    if (checkPkg.stdout.includes('"workspace:')) {
      throw new Error(
        "Packed package.json still contains unresolved workspace: protocol dependencies!",
      );
    }
    // C7 (Super Pinkie Reverse Test) only skips already-migrated patches when
    // the tarball ships pinkie-patches.json; without it every patch re-applies
    // and fails on changed structures. Fail the pack instead of shipping blind.
    const checkManifest = spawnSync("tar", ["-tzf", targetName], {
      cwd: outDir,
      encoding: "utf8",
    });
    if (checkManifest.status !== 0) {
      throw new Error(`Failed to list packed files: ${checkManifest.stderr}`);
    }
    const packedFiles = new Set(checkManifest.stdout.split(/\r?\n/).filter(Boolean));
    if (!packedFiles.has("package/pinkie-patches.json")) {
      throw new Error(
        "Packed tarball is missing package/pinkie-patches.json; add it to package.json files so C7 can skip migrated patches.",
      );
    }
    const sha256 = createHash("sha256").update(fs.readFileSync(targetPath)).digest("hex");
    const shaPath = `${targetPath}.sha256`;
    fs.writeFileSync(shaPath, `${sha256}  ${targetName}\n`, "utf8");
    const sizeBytes = fs.statSync(targetPath).size;
    console.log(
      JSON.stringify(
        {
          releaseTag,
          tarball: targetPath,
          sha256File: shaPath,
          sha256,
          sizeBytes,
          inventoryCount: inventory.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await restorePackageChangelog(rootDir);
    fs.rmSync(vendorDir, { recursive: true, force: true });
  }
}

await main();
