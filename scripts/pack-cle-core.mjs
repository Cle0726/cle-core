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
  let releaseTag = process.env.CLE_CORE_RELEASE_TAG?.trim() || "cle-core-v2026.7.1-2-c.1";
  let outDir = process.cwd();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tag" || arg === "--version") {
      const val = argv[i + 1]?.trim();
      if (!val) throw new Error(`Missing value after ${arg}`);
      releaseTag = val.startsWith("cle-core-") ? val : `cle-core-${val}`;
      i += 1;
    } else if (arg === "--out-dir") {
      const val = argv[i + 1]?.trim();
      if (!val) throw new Error("Missing value after --out-dir");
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
  if (errors.length > 0) {
    throw new Error(`Missing prepared build artifacts:\n- ${errors.join("\n- ")}`);
  }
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
  await preparePackageChangelog(rootDir, { allowUnreleased: true });
  try {
    console.error("[pack-cle-core] packing npm-compatible tarball via pnpm pack (resolving workspace:* deps)...");
    const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
    const pack = spawnSync(
      pnpmCmd,
      ["pack", "--pack-destination", outDir],
      {
        encoding: "utf8",
        cwd: rootDir,
        shell: process.platform === "win32",
        env: { ...process.env, npm_config_ignore_scripts: "true" },
      },
    );
    if (pack.status !== 0) {
      throw new Error(`pnpm pack failed (${pack.status}): ${pack.stderr || pack.stdout}`);
    }
    const lines = (pack.stdout || "")
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const packedName = lines.at(-1);
    if (!packedName) {
      throw new Error("Could not determine packed filename from pnpm pack output");
    }
    const packedPath = path.isAbsolute(packedName) ? packedName : path.join(outDir, packedName);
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
      throw new Error("Packed package.json still contains unresolved workspace: protocol dependencies!");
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
  }
}

await main();
