// Session-scoped toolsAllow: validation, merge with runtime toolsAllow, and the
// effective tool surface once the embedded runner applies the merged list.
import { describe, expect, it } from "vitest";
import { applyEmbeddedAttemptToolsAllow } from "../agents/embedded-agent-runner/run/attempt-tool-construction-plan.js";
import {
  mergeSessionToolsAllow,
  parseSessionToolsAllow,
  readSessionToolsAllow,
  SESSION_TOOLS_ALLOW_ENTRY_MAX_LENGTH,
  SESSION_TOOLS_ALLOW_MAX_ITEMS,
} from "./session-tools-allow.js";

// Super Pinkie's read-only reviewer set (services/mode-architecture/reasoning.mjs).
const REVIEW_TOOLS = ["read", "image", "pdf", "web_fetch", "web_search"];
const FULL_TOOLS = [
  "read",
  "write",
  "edit",
  "apply_patch",
  "exec",
  "process",
  "image",
  "pdf",
  "web_fetch",
  "web_search",
  "browser",
  "message",
].map((name) => ({ name }));

function effectiveToolNames(toolsAllow: string[] | undefined): string[] {
  return applyEmbeddedAttemptToolsAllow(FULL_TOOLS, toolsAllow).map((tool) => tool.name);
}

describe("parseSessionToolsAllow", () => {
  it("normalizes and de-duplicates tool names in first-seen order", () => {
    expect(parseSessionToolsAllow([" Read ", "web_search", "READ", "web_search"])).toEqual({
      ok: true,
      toolsAllow: ["read", "web_search"],
    });
  });

  it("keeps an empty list as an explicit no-tools restriction", () => {
    expect(parseSessionToolsAllow([])).toEqual({ ok: true, toolsAllow: [] });
  });

  it.each([
    ["a string", "read"],
    ["an object", { allow: ["read"] }],
    ["null", null],
    ["a non-string entry", ["read", 42]],
    ["an empty entry", ["read", ""]],
    ["a whitespace entry", ["   "]],
    ["an over-long entry", ["x".repeat(SESSION_TOOLS_ALLOW_ENTRY_MAX_LENGTH + 1)]],
    [
      "too many entries",
      Array.from({ length: SESSION_TOOLS_ALLOW_MAX_ITEMS + 1 }, (_, i) => `tool_${i}`),
    ],
  ])("rejects %s", (_label, raw) => {
    const parsed = parseSessionToolsAllow(raw);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toMatch(/^invalid toolsAllow/);
    }
  });

  it("accepts lists at the documented limits", () => {
    const maxItems = Array.from({ length: SESSION_TOOLS_ALLOW_MAX_ITEMS }, (_, i) => `tool_${i}`);
    expect(parseSessionToolsAllow(maxItems).ok).toBe(true);
    expect(parseSessionToolsAllow(["x".repeat(SESSION_TOOLS_ALLOW_ENTRY_MAX_LENGTH)]).ok).toBe(
      true,
    );
  });
});

describe("readSessionToolsAllow", () => {
  it("returns undefined when the session has no restriction", () => {
    expect(readSessionToolsAllow(undefined)).toBeUndefined();
    expect(readSessionToolsAllow({})).toBeUndefined();
  });

  it("fails closed on a corrupt stored value", () => {
    expect(readSessionToolsAllow({ toolsAllow: "read" })).toEqual([]);
  });
});

describe("mergeSessionToolsAllow", () => {
  it("keeps the runtime list unchanged when the session has no restriction", () => {
    expect(mergeSessionToolsAllow(undefined, undefined)).toBeUndefined();
    expect(mergeSessionToolsAllow(["exec"], undefined)).toEqual(["exec"]);
  });

  it("applies the session list when no runtime list is given", () => {
    expect(mergeSessionToolsAllow(undefined, REVIEW_TOOLS)).toEqual(REVIEW_TOOLS);
    expect(mergeSessionToolsAllow(["*"], REVIEW_TOOLS)).toEqual(REVIEW_TOOLS);
  });

  it("intersects so a runtime list can never widen the session list", () => {
    expect(mergeSessionToolsAllow(["read", "exec", "write"], REVIEW_TOOLS)).toEqual(["read"]);
    expect(mergeSessionToolsAllow([], REVIEW_TOOLS)).toEqual([]);
  });
});

describe("session toolsAllow effective tool surface", () => {
  it("removes write-class tools from a REVIEW_TOOLS session", () => {
    const names = effectiveToolNames(mergeSessionToolsAllow(undefined, REVIEW_TOOLS));
    expect(names).toEqual(["read", "image", "pdf", "web_fetch", "web_search"]);
    for (const writeTool of ["write", "edit", "apply_patch", "exec", "process", "browser"]) {
      expect(names).not.toContain(writeTool);
    }
  });

  it("keeps every tool available without a session restriction", () => {
    expect(effectiveToolNames(mergeSessionToolsAllow(undefined, undefined))).toEqual(
      FULL_TOOLS.map((tool) => tool.name),
    );
  });
});
