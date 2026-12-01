// Guards the pinkie-patches.json manifest that C.le. core ships in its tarball.
// C7 (Super Pinkie Reverse Test) reads <openclawRoot>/pinkie-patches.json to skip
// patches already migrated into cle-core source. If the manifest is missing from
// the packed tarball, every patch runs again and fails on changed structures.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MANIFEST = "pinkie-patches.json";

type PinkiePatchEntry = {
  name: string;
  file: string;
  sha256: string;
};

type PinkiePatchesManifest = {
  schema: number;
  patches: PinkiePatchEntry[];
};

function readJson<T>(relativePath: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8")) as T;
}

describe("pinkie-patches.json manifest", () => {
  it("is listed in package.json files so pnpm pack keeps it", () => {
    const pkg = readJson<{ files: string[] }>("package.json");
    expect(pkg.files).toContain(MANIFEST);
  });

  it("is actually included in the packed tarball file list", () => {
    const stdout = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const [result] = JSON.parse(stdout) as [{ files: { path: string }[] }];
    expect(result.files.map((file) => file.path)).toContain(MANIFEST);
  });

  it("records schema 1 with name/file/sha256 aligned and unique", () => {
    const manifest = readJson<PinkiePatchesManifest>(MANIFEST);
    expect(manifest.schema).toBe(1);
    expect(manifest.patches.length).toBeGreaterThan(0);
    for (const entry of manifest.patches) {
      expect(entry.name).toMatch(/^apply-[a-z0-9-]+$/);
      expect(entry.file).toBe(`patch/${entry.name}.mjs`);
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    const names = manifest.patches.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
