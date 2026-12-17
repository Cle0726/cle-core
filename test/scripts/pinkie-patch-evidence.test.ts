import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
type Kind = "directory" | "file" | undefined;

function entryKind(relative: string): Kind {
  const stat = lstatSync(join(root, relative), { throwIfNoEntry: false });
  return stat?.isDirectory() ? "directory" : stat?.isFile() ? "file" : undefined;
}

// K3-1: verify the evidence pointers, not test titles, outcomes or migration equivalence.
// Entries use "path", "path > title" or "path (note)", separated by semicolons.
function evidenceProblem(value: unknown, kind = entryKind): string | undefined {
  if (typeof value !== "string") {
    return "missing test reference";
  }
  let hasTitle = false;
  for (const part of value.split(";")) {
    const ref = part.trim();
    // The overflow entry lists a second C.le. title for the same file.
    if (hasTitle && /^C\.le\. [\w -]+$/.test(ref)) {
      continue;
    }
    const file = /^(\S+)(?:\s+>\s+.+|\s+\([^)]+\))?$/.exec(ref)?.[1];
    if (!file || !/^(?:[\w-][\w.-]*\/)+[\w-][\w.-]*\.test\.(?:[jt]sx?|[cm][jt]s)$/.test(file)) {
      return "invalid test reference: " + ref;
    }
    hasTitle = ref.includes(" > ");
    // Check each component with lstat so a symlink cannot redirect a later lookup.
    const parts = file.split("/");
    for (let count = 1; count <= parts.length; count++) {
      const relative = parts.slice(0, count).join("/");
      const expected = count === parts.length ? "file" : "directory";
      if (kind(relative) !== expected) {
        return "expected " + expected + ": " + relative;
      }
    }
  }
  return undefined;
}

describe("pinkie patch test evidence", () => {
  it("resolves every test path in every migration without loading the tests", () => {
    const manifest = JSON.parse(readFileSync(join(root, "pinkie-patches.json"), "utf8")) as {
      patches: { name: string; test?: unknown }[];
    };
    expect(manifest.patches.length).toBeGreaterThan(0);
    for (const patch of manifest.patches) {
      expect(evidenceProblem(patch.test), patch.name).toBeUndefined();
    }
  });

  const entries = new Map<string, Kind>([
    ["src", "directory"],
    ["src/one.test.ts", "file"],
    ["src/two.test.ts", "file"],
    ["src/helper.ts", "file"],
    ["src/two.test.ts.bak", "file"],
    ["src/dir.test.ts", "directory"],
  ]);
  const lookup = (relative: string) => entries.get(relative);

  it("allows multiple titles, notes and paths in one entry", () => {
    const ref = "src/one.test.ts > C.le. one; C.le. two; src/two.test.ts (note)";
    expect(evidenceProblem(ref, lookup)).toBeUndefined();
  });

  it.each(["src/missing.test.ts", "src/dir.test.ts", "src/helper.ts", "src/two.test.ts.bak", ""])(
    "does not let a valid first path hide a bad second reference: %s",
    (second) => {
      expect(evidenceProblem("src/one.test.ts > title; " + second, lookup)).toBeDefined();
    },
  );

  it("stops before descending through a non-directory component", () => {
    const seen: string[] = [];
    const problem = evidenceProblem("src/link/one.test.ts", (relative) => {
      seen.push(relative);
      return lookup(relative);
    });
    expect(problem).toBe("expected directory: src/link");
    expect(seen).toEqual(["src", "src/link"]);
  });

  it.each([
    undefined,
    "",
    "/src/a.test.ts",
    "C:/src/a.test.ts",
    "//host/src/a.test.ts",
    "../a.test.ts",
    "..\\a.test.ts",
    "src/../a.test.ts",
  ])("rejects missing or non-repository paths before any lookup: %s", (value) => {
    expect(
      evidenceProblem(value, () => {
        throw new Error("unexpected lookup");
      }),
    ).toBeDefined();
  });
});
