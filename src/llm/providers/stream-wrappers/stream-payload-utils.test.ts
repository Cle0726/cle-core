// Stream payload utils tests cover payload patching and original onPayload chaining.
import { describe, expect, it, vi } from "vitest";
import { streamWithPayloadPatch } from "./stream-payload-utils.js";

const model = { id: "m" } as never;
const context = { messages: [] } as never;

describe("streamWithPayloadPatch", () => {
  it("patches object payloads before the original onPayload sees them", () => {
    const original = vi.fn(() => "orig");
    let seen: Record<string, unknown> | undefined;
    const underlying = vi.fn((_m, _c, opts) => {
      seen = {};
      const result = opts?.onPayload?.(seen, _m);
      return result as never;
    });
    const result = streamWithPayloadPatch(
      underlying as never,
      model,
      context,
      { onPayload: original } as never,
      (p) => {
        p.patched = true;
      },
    );
    expect(seen).toEqual({ patched: true });
    expect(original).toHaveBeenCalledWith({ patched: true }, model);
    expect(result).toBe("orig");
  });

  it("skips patching for non-object payloads but still forwards", () => {
    const patch = vi.fn();
    const original = vi.fn();
    const underlying = vi.fn((_m, _c, opts) => {
      opts?.onPayload?.(null, _m);
      opts?.onPayload?.("str", _m);
      return undefined as never;
    });
    streamWithPayloadPatch(
      underlying as never,
      model,
      context,
      { onPayload: original } as never,
      patch,
    );
    expect(patch).not.toHaveBeenCalled();
    expect(original).toHaveBeenCalledTimes(2);
  });

  it("works without options", () => {
    const underlying = vi.fn((_m, _c, opts) => opts?.onPayload?.({}, _m) as never);
    expect(() =>
      streamWithPayloadPatch(underlying as never, model, context, undefined, () => {}),
    ).not.toThrow();
  });
});
