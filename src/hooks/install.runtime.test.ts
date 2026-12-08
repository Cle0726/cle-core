// Install runtime facade tests pin the export surface hook install/update paths rely on.
import { describe, expect, it } from "vitest";
import * as runtime from "./install.runtime.js";

describe("hooks install.runtime facade", () => {
  it("exports the install helpers as functions", () => {
    const names = [
      "ensureInstallTargetAvailable",
      "fileExists",
      "installFromValidatedNpmSpecArchive",
      "installPackageDir",
      "installPackageDirWithManifestDeps",
      "isPathInside",
      "isPathInsideWithRealpath",
      "readJsonFile",
      "resolveArchiveKind",
      "resolveArchiveSourcePath",
      "resolveCanonicalInstallTarget",
      "resolveExistingInstallPath",
      "resolveInstallModeOptions",
      "resolveTimedInstallModeOptions",
      "withExtractedArchiveRoot",
    ] as const;
    for (const name of names) {
      expect(typeof runtime[name], name).toBe("function");
    }
  });

  it("does not leak unexpected runtime exports", () => {
    expect(Object.keys(runtime).toSorted()).toEqual(
      [
        "ensureInstallTargetAvailable",
        "fileExists",
        "installFromValidatedNpmSpecArchive",
        "installPackageDir",
        "installPackageDirWithManifestDeps",
        "isPathInside",
        "isPathInsideWithRealpath",
        "readJsonFile",
        "resolveArchiveKind",
        "resolveArchiveSourcePath",
        "resolveCanonicalInstallTarget",
        "resolveExistingInstallPath",
        "resolveInstallModeOptions",
        "resolveTimedInstallModeOptions",
        "withExtractedArchiveRoot",
      ].toSorted(),
    );
  });
});
