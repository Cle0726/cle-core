// Link-understanding apply tests cover context folding and the no-output short circuit.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MsgContext } from "../auto-reply/templating.js";
import type { OpenClawConfig } from "../config/types.openclaw.js";

const mocks = vi.hoisted(() => ({
  runLinkUnderstanding: vi.fn(),
  finalizeInboundContext: vi.fn(),
}));

vi.mock("./runner.js", () => ({ runLinkUnderstanding: mocks.runLinkUnderstanding }));
vi.mock("../auto-reply/reply/inbound-context.js", () => ({
  finalizeInboundContext: mocks.finalizeInboundContext,
}));

import { applyLinkUnderstanding } from "./apply.js";

const cfg = {} as OpenClawConfig;

describe("applyLinkUnderstanding", () => {
  beforeEach(() => {
    mocks.runLinkUnderstanding.mockReset();
    mocks.finalizeInboundContext.mockReset();
  });

  it("leaves the context untouched when there are no outputs", async () => {
    const result = { outputs: [], urls: ["https://a.test"] };
    mocks.runLinkUnderstanding.mockResolvedValue(result);
    const ctx = { Body: "hi" } as MsgContext;

    await expect(applyLinkUnderstanding({ ctx, cfg })).resolves.toBe(result);
    expect(ctx.Body).toBe("hi");
    expect(ctx.LinkUnderstanding).toBeUndefined();
    expect(mocks.finalizeInboundContext).not.toHaveBeenCalled();
    expect(mocks.runLinkUnderstanding).toHaveBeenCalledWith({ cfg, ctx });
  });

  it("appends outputs to the body and context, then finalizes", async () => {
    const result = { outputs: ["summary"], urls: ["https://a.test"] };
    mocks.runLinkUnderstanding.mockResolvedValue(result);
    const ctx = { Body: "look" } as MsgContext;

    await expect(applyLinkUnderstanding({ ctx, cfg })).resolves.toBe(result);
    expect(ctx.LinkUnderstanding).toEqual(["summary"]);
    expect(ctx.Body).toBe("look\n\nsummary");
    expect(mocks.finalizeInboundContext).toHaveBeenCalledWith(ctx, {
      forceBodyForAgent: true,
      forceBodyForCommands: true,
    });
  });

  it("preserves existing LinkUnderstanding entries", async () => {
    mocks.runLinkUnderstanding.mockResolvedValue({ outputs: ["new"], urls: [] });
    const ctx = { Body: "x", LinkUnderstanding: ["old"] } as MsgContext;

    await applyLinkUnderstanding({ ctx, cfg });
    expect(ctx.LinkUnderstanding).toEqual(["old", "new"]);
  });
});
