// Session meta tests cover best-effort inbound metadata recording.
import { beforeEach, describe, expect, it, vi } from "vitest";

const runtime = vi.hoisted(() => ({
  resolveStorePath: vi.fn(() => "/tmp/store.json"),
  recordInboundSessionMeta: vi.fn(async () => {}),
}));

vi.mock("../config/sessions/inbound.runtime.js", () => runtime);

import { recordInboundSessionMetaSafe } from "./session-meta.js";

const ctx = { Body: "hi" } as never;

describe("recordInboundSessionMetaSafe", () => {
  beforeEach(() => {
    runtime.resolveStorePath.mockClear();
    runtime.recordInboundSessionMeta.mockReset();
    runtime.recordInboundSessionMeta.mockResolvedValue(undefined);
  });

  it("resolves the store path and records metadata", async () => {
    await recordInboundSessionMetaSafe({
      cfg: { session: { store: "custom" } } as never,
      agentId: "main",
      sessionKey: "k1",
      ctx,
    });
    expect(runtime.resolveStorePath).toHaveBeenCalledWith("custom", { agentId: "main" });
    expect(runtime.recordInboundSessionMeta).toHaveBeenCalledWith({
      storePath: "/tmp/store.json",
      sessionKey: "k1",
      ctx,
    });
  });

  it("forwards write errors to onError instead of throwing", async () => {
    const err = new Error("disk");
    runtime.recordInboundSessionMeta.mockRejectedValue(err);
    const onError = vi.fn();
    await expect(
      recordInboundSessionMetaSafe({
        cfg: {} as never,
        agentId: "a",
        sessionKey: "k",
        ctx,
        onError,
      }),
    ).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(err);
  });

  it("swallows write errors when no onError is given", async () => {
    runtime.recordInboundSessionMeta.mockRejectedValue(new Error("disk"));
    await expect(
      recordInboundSessionMetaSafe({ cfg: {} as never, agentId: "a", sessionKey: "k", ctx }),
    ).resolves.toBeUndefined();
  });
});
