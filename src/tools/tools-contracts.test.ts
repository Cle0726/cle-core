// Verifies diagnostics, descriptor helpers, executor formatting, protocol mapping, and planner edge cases.
import { describe, expect, it } from "vitest";
import { defineToolDescriptor, defineToolDescriptors } from "./descriptors.js";
import { ToolPlanContractError } from "./diagnostics.js";
import { formatToolExecutorRef } from "./execution.js";
import { buildToolPlan } from "./planner.js";
import { toToolProtocolDescriptor, toToolProtocolDescriptors } from "./protocol.js";
import type { ToolDescriptor, ToolExecutorRef } from "./types.js";

function makeDescriptor(name: string, overrides: Partial<ToolDescriptor> = {}): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    inputSchema: { type: "object" },
    owner: { kind: "core" },
    executor: { kind: "core", executorId: name },
    ...overrides,
  };
}

describe("ToolPlanContractError", () => {
  it("carries code, tool name, message, and error name", () => {
    const error = new ToolPlanContractError({
      code: "missing-executor",
      toolName: "alpha",
      message: "boom",
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ToolPlanContractError");
    expect(error.code).toBe("missing-executor");
    expect(error.toolName).toBe("alpha");
    expect(error.message).toBe("boom");
  });
});

describe("tool descriptor helpers", () => {
  it("returns the same descriptor reference", () => {
    const d = makeDescriptor("one");
    expect(defineToolDescriptor(d)).toBe(d);
  });

  it("returns the same list reference and preserves order", () => {
    const list = [makeDescriptor("b"), makeDescriptor("a")];
    const out = defineToolDescriptors(list);
    expect(out).toBe(list);
    expect(out.map((d) => d.name)).toEqual(["b", "a"]);
  });
});

describe("formatToolExecutorRef", () => {
  it.each<[ToolExecutorRef, string]>([
    [{ kind: "core", executorId: "exec" }, "core:exec"],
    [{ kind: "plugin", pluginId: "p", toolName: "t" }, "plugin:p:t"],
    [{ kind: "channel", channelId: "c", actionId: "a" }, "channel:c:a"],
    [{ kind: "mcp", serverId: "s", toolName: "t" }, "mcp:s:t"],
  ])("formats %j", (ref, expected) => {
    expect(formatToolExecutorRef(ref)).toBe(expected);
  });
});

describe("tool protocol descriptors", () => {
  const entry = {
    descriptor: makeDescriptor("alpha", {
      title: "Alpha",
      outputSchema: { type: "string" },
      annotations: { readOnly: true },
    }),
    executor: { kind: "mcp", serverId: "s", toolName: "alpha" } as const,
  };

  it("exposes only name, description, and inputSchema", () => {
    expect(toToolProtocolDescriptor(entry)).toEqual({
      name: "alpha",
      description: "alpha description",
      inputSchema: { type: "object" },
    });
  });

  it("maps lists in order and handles empty input", () => {
    const second = { ...entry, descriptor: makeDescriptor("beta") };
    expect(toToolProtocolDescriptors([entry, second]).map((d) => d.name)).toEqual([
      "alpha",
      "beta",
    ]);
    expect(toToolProtocolDescriptors([])).toEqual([]);
  });
});

describe("buildToolPlan edge cases", () => {
  it("returns empty plan for no descriptors", () => {
    expect(buildToolPlan({ descriptors: [] })).toEqual({ visible: [], hidden: [] });
  });

  it("does not mutate the input descriptor array", () => {
    const input = [makeDescriptor("b"), makeDescriptor("a")];
    buildToolPlan({ descriptors: input });
    expect(input.map((d) => d.name)).toEqual(["b", "a"]);
  });

  it("orders by sortKey before name, then by name on ties", () => {
    const plan = buildToolPlan({
      descriptors: [
        makeDescriptor("zeta", { sortKey: "a" }),
        makeDescriptor("alpha", { sortKey: "b" }),
        makeDescriptor("mid", { sortKey: "a" }),
      ],
    });
    expect(plan.visible.map((e) => e.descriptor.name)).toEqual(["mid", "zeta", "alpha"]);
  });

  it("uses the descriptor executor for visible entries", () => {
    const executor: ToolExecutorRef = { kind: "plugin", pluginId: "p", toolName: "x" };
    const plan = buildToolPlan({ descriptors: [makeDescriptor("x", { executor })] });
    expect(plan.visible[0]?.executor).toBe(executor);
  });

  it("reports the duplicate tool name in the contract error", () => {
    let caught: unknown;
    try {
      buildToolPlan({ descriptors: [makeDescriptor("dup"), makeDescriptor("dup")] });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ToolPlanContractError);
    expect((caught as ToolPlanContractError).code).toBe("duplicate-tool-name");
    expect((caught as ToolPlanContractError).toolName).toBe("dup");
  });
});
