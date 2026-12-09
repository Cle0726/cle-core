// Tests CompatToolsService registration checks and unsupported host features.
import { beforeEach, describe, expect, it } from "vitest";
import {
  CompatToolsService,
  UnsupportedHostFeatureError,
  type DshToolDefinition,
} from "./services.js";
import { Context } from "./vendor/cordis/index.js";

const okSchema = { type: "object", additionalProperties: false, properties: {} };

function tool(over: Record<string, unknown> = {}): DshToolDefinition {
  return {
    name: "echo",
    output: { schema: okSchema, render: () => [] },
    execute: async () => ({}),
    ...over,
  } as unknown as DshToolDefinition;
}

let tools: CompatToolsService;

beforeEach(async () => {
  const root = new Context();
  await root.plugin(CompatToolsService);
  tools = (root as unknown as { tools: CompatToolsService }).tools;
});

describe("CompatToolsService.register", () => {
  it("registers a valid tool and exposes it via get()", () => {
    const def = tool();
    tools.register(def);
    expect(tools.get("echo")).toBe(def);
    expect(tools.registered.size).toBe(1);
  });

  it("returns a disposer that unregisters the tool", () => {
    const dispose = tools.register(tool());
    dispose();
    expect(tools.get("echo")).toBeUndefined();
  });

  it.each([
    ["missing name", { name: undefined }, "must have a name"],
    ["blank name", { name: "   " }, "must have a name"],
    ["missing output", { output: undefined }, "must declare output"],
    ["non-function render", { output: { schema: okSchema, render: 1 } }, "must declare output"],
    [
      "non-function presentationMeta",
      { output: { schema: okSchema, render: () => [], presentationMeta: 1 } },
      "must declare output",
    ],
    ["zero timeout", { timeoutMs: 0 }, "positive finite number"],
    ["negative timeout", { timeoutMs: -5 }, "positive finite number"],
    ["infinite timeout", { timeoutMs: Infinity }, "positive finite number"],
    ["missing execute", { execute: undefined }, "must have an execute function"],
  ])("rejects %s", (_label, over, message) => {
    expect(() => tools.register(tool(over))).toThrow(new RegExp(message));
    expect(tools.registered.size).toBe(0);
  });

  it("accepts a positive finite timeout", () => {
    expect(() => tools.register(tool({ timeoutMs: 1000 }))).not.toThrow();
  });

  it("rejects the reserved run_code name", () => {
    expect(() => tools.register(tool({ name: "run_code" }))).toThrow("reserved");
  });

  it("rejects duplicate names", () => {
    tools.register(tool());
    expect(() => tools.register(tool())).toThrow('tool "echo" is already registered');
  });

  it("rejects output schemas outside the supported JSON-schema subset", () => {
    expect(() => tools.register(tool({ output: { schema: 42, render: () => [] } }))).toThrow();
  });
});

describe("CompatToolsService unsupported host features", () => {
  it.each(["restrict", "guard", "setExecutor", "execute"] as const)("%s() throws", (method) => {
    expect(() => tools[method]()).toThrow(UnsupportedHostFeatureError);
  });

  it("carries the compat error code and a Chinese message", () => {
    const err = new UnsupportedHostFeatureError("x()");
    expect(err.message).toBe("兼容层不支持 x()：只支持工具类插件。");
    expect((err as unknown as { code?: string }).code).toBe("CLE_DSH_COMPAT_UNSUPPORTED");
  });
});
