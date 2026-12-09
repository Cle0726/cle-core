// Link-understanding apply tests cover context folding, accumulation, and the no-output passthrough.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MsgContext } from "../auto-reply/templating.js";
import type { OpenClawConfig } from "../config/types.openclaw.js";

const mocks = vi.hoisted(() => ({
  runLinkUnderstanding: vi.fn(),
}));

vi.mock("./runner.js", () => ({
  runLinkUnderstanding: mocks.runLinkUnderstanding,
}));

import { applyLinkUnderstanding } from "./apply.js";
import { applyLinkUnderstanding as applyViaRuntime } from "./apply.runtime.js";

const cfg = {} as OpenClawConfig;

describe("applyLinkUnderstanding", () => {
  beforeEach(() => {
    mocks.runLinkUnderstanding.mockReset();
  });

  it("leaves the context untouched when there are no outputs", async () => {
    mocks.runLinkUnderstanding.mockResolvedValueOnce({ urls: ["https://a.example"], outputs: [] });
    const ctx = { Body: "see https://a.example" } as MsgContext;

    const result = await applyLinkUnderstanding({ ctx, cfg });

    expect(result).toEqual({ urls: ["https://a.example"], outputs: [] });
    expect(ctx.Body).toBe("see https://a.example");
    expect(ctx.LinkUnderstanding).toBeUndefined();
  });

  it("records outputs and appends them to the body", async () => {
    mocks.runLinkUnderstanding.mockResolvedValueOnce({
      urls: ["https://a.example"],
      outputs: ["summary A"],
    });
    const ctx = { Body: "see https://a.example" } as MsgContext;

    const result = await applyLinkUnderstanding({ ctx, cfg });

    expect(result.outputs).toEqual(["summary A"]);
    expect(ctx.LinkUnderstanding).toEqual(["summary A"]);
    expect(ctx.Body).toContain("see https://a.example");
    expect(ctx.Body).toContain("summary A");
  });

  it("accumulates onto existing LinkUnderstanding entries", async () => {
    mocks.runLinkUnderstanding.mockResolvedValueOnce({
      urls: ["https://b.example"],
      outputs: ["summary B"],
    });
    const ctx = { Body: "x", LinkUnderstanding: ["old"] } as MsgContext;

    await applyLinkUnderstanding({ ctx, cfg });

    expect(ctx.LinkUnderstanding).toEqual(["old", "summary B"]);
  });

  it("passes cfg and ctx through to the runner", async () => {
    mocks.runLinkUnderstanding.mockResolvedValueOnce({ urls: [], outputs: [] });
    const ctx = { Body: "x" } as MsgContext;

    await applyLinkUnderstanding({ ctx, cfg });

    expect(mocks.runLinkUnderstanding).toHaveBeenCalledWith({ cfg, ctx });
  });

  it("re-exports the same function from apply.runtime", () => {
    expect(applyViaRuntime).toBe(applyLinkUnderstanding);
  });
});
