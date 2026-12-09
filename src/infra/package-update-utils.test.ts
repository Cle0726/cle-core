// Covers installed package manifest inspection helpers used by update/install verification.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  expectedIntegrityForUpdate,
  installedPackageNeedsOpenClawPeerLinkRepair,
  readInstalledPackagePeerDependencies,
  readInstalledPackageVersion,
} from "./package-update-utils.js";

describe("expectedIntegrityForUpdate", () => {
  it("returns integrity for concrete semver specs", () => {
    expect(expectedIntegrityForUpdate("pkg@1.2.3", "sha512-x")).toBe("sha512-x");
    expect(expectedIntegrityForUpdate("@scope/pkg@v1.2.3-beta.1", "sha512-x")).toBe("sha512-x");
  });

  it("returns undefined for tags, ranges, bare names, or missing inputs", () => {
    expect(expectedIntegrityForUpdate("pkg@latest", "sha512-x")).toBeUndefined();
    expect(expectedIntegrityForUpdate("pkg@^1.2.3", "sha512-x")).toBeUndefined();
    expect(expectedIntegrityForUpdate("pkg", "sha512-x")).toBeUndefined();
    expect(expectedIntegrityForUpdate("@scope", "sha512-x")).toBeUndefined();
    expect(expectedIntegrityForUpdate("pkg@", "sha512-x")).toBeUndefined();
    expect(expectedIntegrityForUpdate("  ", "sha512-x")).toBeUndefined();
    expect(expectedIntegrityForUpdate(undefined, "sha512-x")).toBeUndefined();
    expect(expectedIntegrityForUpdate("pkg@1.2.3", undefined)).toBeUndefined();
  });
});

describe("installed package readers", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkg-update-utils-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function writeManifest(value: unknown) {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(value));
  }

  it("reads the installed version", async () => {
    writeManifest({ version: "1.2.3" });
    await expect(readInstalledPackageVersion(dir)).resolves.toBe("1.2.3");
  });

  it("returns undefined version for missing or non-string version", async () => {
    await expect(readInstalledPackageVersion(dir)).resolves.toBeUndefined();
    writeManifest({ version: 5 });
    await expect(readInstalledPackageVersion(dir)).resolves.toBeUndefined();
  });

  it("keeps only string peer dependencies", () => {
    writeManifest({ peerDependencies: { openclaw: ">=1", bad: 2, other: "^3" } });
    expect(readInstalledPackagePeerDependencies(dir)).toEqual({ openclaw: ">=1", other: "^3" });
  });

  it("returns empty peer dependencies when absent or manifest missing", () => {
    expect(readInstalledPackagePeerDependencies(dir)).toEqual({});
    writeManifest({ name: "x" });
    expect(readInstalledPackagePeerDependencies(dir)).toEqual({});
  });

  it("needs peer link repair only when openclaw peer is declared and link is missing", () => {
    expect(installedPackageNeedsOpenClawPeerLinkRepair(dir)).toBe(false);
    writeManifest({ peerDependencies: { openclaw: "*" } });
    expect(installedPackageNeedsOpenClawPeerLinkRepair(dir)).toBe(true);
    fs.mkdirSync(path.join(dir, "node_modules", "openclaw"), { recursive: true });
    expect(installedPackageNeedsOpenClawPeerLinkRepair(dir)).toBe(false);
  });
});
