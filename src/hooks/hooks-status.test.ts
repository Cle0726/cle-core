// Hook status tests cover report building, install labels and blocked reasons.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { buildWorkspaceHookStatus } from "./hooks-status.js";
import type { HookEntry } from "./types.js";

function makeEntry(
  name: string,
  metadata: HookEntry["metadata"],
  source: HookEntry["hook"]["source"] = "openclaw-bundled",
): HookEntry {
  return {
    hook: {
      name,
      description: `${name} description`,
      source,
      filePath: `/tmp/${name}/HOOK.md`,
      baseDir: `/tmp/${name}`,
      handlerPath: `/tmp/${name}/handler.js`,
    },
    frontmatter: { name },
    metadata,
    invocation: { enabled: true },
  };
}

function build(entries: HookEntry[], config?: OpenClawConfig) {
  return buildWorkspaceHookStatus("/tmp/ws", {
    entries,
    config,
    managedHooksDir: "/tmp/managed",
  });
}

describe("buildWorkspaceHookStatus", () => {
  it("reports directories and a loadable bundled hook", () => {
    const report = build([makeEntry("alpha", { events: ["command:new"] })]);
    expect(report.workspaceDir).toBe("/tmp/ws");
    expect(report.managedHooksDir).toBe("/tmp/managed");
    expect(report.hooks).toHaveLength(1);
    const hook = report.hooks[0];
    expect(hook).toMatchObject({
      name: "alpha",
      hookKey: "alpha",
      enabledByConfig: true,
      requirementsSatisfied: true,
      loadable: true,
      managedByPlugin: false,
      always: false,
    });
    expect(hook?.blockedReason).toBeUndefined();
  });

  it("uses metadata.hookKey when provided", () => {
    const report = build([makeEntry("alpha", { events: ["x"], hookKey: "custom-key" })]);
    expect(report.hooks[0]?.hookKey).toBe("custom-key");
  });

  it("blocks workspace hooks that are not enabled", () => {
    const report = build([makeEntry("ws", { events: ["x"] }, "openclaw-workspace")]);
    expect(report.hooks[0]).toMatchObject({ enabledByConfig: false, loadable: false });
    expect(report.hooks[0]?.blockedReason).toBeDefined();
  });

  it("flags plugin-managed hooks", () => {
    const report = build([makeEntry("pl", { events: ["x"] }, "openclaw-plugin")]);
    expect(report.hooks[0]?.managedByPlugin).toBe(true);
  });

  it("marks missing env requirements as blocked", () => {
    const report = build([
      makeEntry("needs-env", { events: ["x"], requires: { env: ["K8C3_MISSING_ENV_VAR"] } }),
    ]);
    const hook = report.hooks[0];
    expect(hook?.requirementsSatisfied).toBe(false);
    expect(hook?.loadable).toBe(false);
    expect(hook?.blockedReason).toBe("missing requirements");
    expect(hook?.missing.env).toContain("K8C3_MISSING_ENV_VAR");
  });

  it("lists events that no core trigger emits as unknownEvents", () => {
    const report = build([makeEntry("typo", { events: ["definitely:not-a-real-event"] })]);
    expect(report.hooks[0]?.unknownEvents).toEqual(["definitely:not-a-real-event"]);
  });

  it("derives install option ids and labels", () => {
    const report = build([
      makeEntry("inst", {
        events: ["x"],
        install: [
          { kind: "bundled" },
          { kind: "npm", package: "pkg" },
          { kind: "git", repository: "https://example.com/r.git" },
          { kind: "git" },
          { id: " custom ", kind: "npm", label: " My label ", bins: ["tool"] },
        ],
      }),
    ]);
    expect(report.hooks[0]?.install).toEqual([
      { id: "bundled-0", kind: "bundled", label: "Bundled with OpenClaw", bins: [] },
      { id: "npm-1", kind: "npm", label: "Install pkg (npm)", bins: [] },
      { id: "git-2", kind: "git", label: "Install from https://example.com/r.git", bins: [] },
      { id: "git-3", kind: "git", label: "Run installer", bins: [] },
      { id: "custom", kind: "npm", label: "My label", bins: ["tool"] },
    ]);
  });

  it("returns no install options when none are declared", () => {
    const report = build([makeEntry("none", { events: ["x"] })]);
    expect(report.hooks[0]?.install).toEqual([]);
  });
});
