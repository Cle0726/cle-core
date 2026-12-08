// Hook config tests cover default config paths and runtime eligibility.
import { describe, expect, it } from "vitest";
import { isConfigPathTruthy, shouldIncludeHook } from "./config.js";
import type { HookEntry } from "./types.js";

function makeEntry(
  metadata?: HookEntry["metadata"],
  source: HookEntry["hook"]["source"] = "openclaw-bundled",
): HookEntry {
  return {
    hook: {
      name: "demo",
      description: "demo",
      source,
      filePath: "/tmp/demo/HOOK.md",
      baseDir: "/tmp/demo",
      handlerPath: "/tmp/demo/handler.js",
    },
    frontmatter: { name: "demo" },
    metadata,
    invocation: { enabled: true },
  };
}

describe("isConfigPathTruthy", () => {
  it("uses hook defaults for legacy paths when unset", () => {
    expect(isConfigPathTruthy(undefined, "browser.enabled")).toBe(true);
    expect(isConfigPathTruthy(undefined, "workspace.dir")).toBe(true);
  });

  it("is false for unknown unset paths", () => {
    expect(isConfigPathTruthy(undefined, "some.unknown.path")).toBe(false);
  });
});

describe("shouldIncludeHook", () => {
  it("includes an enabled bundled hook without requirements", () => {
    expect(shouldIncludeHook({ entry: makeEntry({ events: ["command:new"] }) })).toBe(true);
  });

  it("excludes workspace hooks that are not enabled", () => {
    const entry = makeEntry({ events: ["command:new"] }, "openclaw-workspace");
    expect(shouldIncludeHook({ entry })).toBe(false);
  });

  it("excludes hooks whose required env is missing", () => {
    const entry = makeEntry({ events: ["x"], requires: { env: ["K8C3_MISSING_ENV_VAR"] } });
    expect(shouldIncludeHook({ entry })).toBe(false);
  });

  it("excludes hooks restricted to another os", () => {
    const entry = makeEntry({ events: ["x"], os: ["no-such-os"] });
    expect(shouldIncludeHook({ entry })).toBe(false);
  });
});
