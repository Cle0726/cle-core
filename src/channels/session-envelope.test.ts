// Session-envelope tests cover store path resolution and previous-timestamp lookup wiring.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveEnvelopeFormatOptions: vi.fn(),
  readSessionUpdatedAt: vi.fn(),
  resolveStorePath: vi.fn(),
}));
vi.mock("../auto-reply/envelope.js", () => ({
  resolveEnvelopeFormatOptions: mocks.resolveEnvelopeFormatOptions,
}));
vi.mock("../config/sessions.js", () => ({
  readSessionUpdatedAt: mocks.readSessionUpdatedAt,
  resolveStorePath: mocks.resolveStorePath,
}));

import { resolveInboundSessionEnvelopeContext } from "./session-envelope.js";

describe("resolveInboundSessionEnvelopeContext", () => {
  beforeEach(() => {
    mocks.resolveEnvelopeFormatOptions.mockReset();
    mocks.readSessionUpdatedAt.mockReset();
    mocks.resolveStorePath.mockReset();
  });

  it("wires store path, envelope options and previous timestamp together", () => {
    const cfg = { session: { store: "/tmp/store" } } as never;
    mocks.resolveStorePath.mockReturnValue("/resolved/store");
    mocks.resolveEnvelopeFormatOptions.mockReturnValue({ timezone: "utc" });
    mocks.readSessionUpdatedAt.mockReturnValue(1234);

    const result = resolveInboundSessionEnvelopeContext({
      cfg,
      agentId: "agent-1",
      sessionKey: "sess-1",
    });

    expect(result).toEqual({
      storePath: "/resolved/store",
      envelopeOptions: { timezone: "utc" },
      previousTimestamp: 1234,
    });
    expect(mocks.resolveStorePath).toHaveBeenCalledWith("/tmp/store", { agentId: "agent-1" });
    expect(mocks.resolveEnvelopeFormatOptions).toHaveBeenCalledWith(cfg);
    expect(mocks.readSessionUpdatedAt).toHaveBeenCalledWith({
      storePath: "/resolved/store",
      sessionKey: "sess-1",
    });
  });

  it("passes undefined store when session config is absent", () => {
    mocks.resolveStorePath.mockReturnValue("/default");
    mocks.readSessionUpdatedAt.mockReturnValue(undefined);
    const result = resolveInboundSessionEnvelopeContext({
      cfg: {} as never,
      agentId: "a",
      sessionKey: "k",
    });
    expect(mocks.resolveStorePath).toHaveBeenCalledWith(undefined, { agentId: "a" });
    expect(result.previousTimestamp).toBeUndefined();
  });
});
