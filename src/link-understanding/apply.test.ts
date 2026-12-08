// Link-understanding apply tests cover no-output passthrough and context folding.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runLinkUnderstanding: vi.fn(),
  finalizeInboundContext: vi.fn(),
}));

vi.mock("./runner.js", () => ({ runLinkUnderstanding: mocks.runLinkUnderstanding }));
vi.mock("../auto-reply/reply/inbound-context.js", () => ({
  finalizeInboundContext: mocks.finalizeInboundContext,
}));

import { applyLinkUnderstanding } from "./apply.js";

describe("applyLinkUnderstanding", () => {
  beforeEach(() => {
    mocks.runLinkUnderstanding.mockReset();
    mocks.finalizeInboundContext.mockReset();
  });

  it("leaves the context untouched when there are no outputs", async () => {
    mocks.runLinkUnderstanding.mockResolvedValue({ outputs: [], urls: ["https://a.example"] });
    const ctx: Record<string, unknown> = { Body: "hi" };
    const result = await applyLinkUnderstanding({ ctx: ctx as never, cfg: {} as never });
    expect(result).toEqual({ outputs: [], urls: ["https://a.example"] });
    expect(ctx).toEqual({ Body: "hi" });
    expect(mocks.finalizeInboundContext).not.toHaveBeenCalled();
  });

  it("appends outputs to the body and LinkUnderstanding, then finalizes", async () => {
    mocks.runLinkUnderstanding.mockResolvedValue({
      outputs: ["summary"],
      urls: ["https://a.example"],
    });
    const ctx: Record<string, unknown> = { Body: "hi", LinkUnderstanding: ["old"] };
    const result = await applyLinkUnderstanding({ ctx: ctx as never, cfg: {} as never });
    expect(result.outputs).toEqual(["summary"]);
    expect(ctx.LinkUnderstanding).toEqual(["old", "summary"]);
    expect(ctx.Body).toBe("hi\n\nsummary");
    expect(mocks.finalizeInboundContext).toHaveBeenCalledWith(ctx, {
      forceBodyForAgent: true,
      forceBodyForCommands: true,
    });
  });
});
