// Z.ai stream wrapper tests cover tool_stream payload injection.
import { describe, expect, it, vi } from "vitest";
import { createToolStreamWrapper, createZaiToolStreamWrapper } from "./zai.js";

const model = { id: "glm" } as never;
const context = { messages: [] } as never;

function run(enabled: boolean) {
  const payload: Record<string, unknown> = {};
  const base = vi.fn((_m, _c, opts) => {
    opts?.onPayload?.(payload, _m);
    return undefined as never;
  });
  createToolStreamWrapper(base as never, enabled)(model, context, {});
  return { payload, base };
}

describe("createToolStreamWrapper", () => {
  it("sets tool_stream=true when enabled", () => {
    expect(run(true).payload).toEqual({ tool_stream: true });
  });

  it("passes through untouched when disabled", () => {
    const { payload, base } = run(false);
    expect(payload).toEqual({});
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("exposes the Zai alias", () => {
    expect(createZaiToolStreamWrapper).toBe(createToolStreamWrapper);
  });
});
