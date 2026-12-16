import { describe, expect, it, vi } from "vitest";
import { deleteSubagentSessionForCleanup } from "./subagent-session-cleanup.js";

describe("deleteSubagentSessionForCleanup", () => {
  it("deletes the child session with transcript removal and a 10s timeout", async () => {
    const callGateway = vi.fn().mockResolvedValue({});
    await deleteSubagentSessionForCleanup({
      callGateway: callGateway as never,
      childSessionKey: "agent:a:sub:1",
    });
    expect(callGateway).toHaveBeenCalledTimes(1);
    expect(callGateway).toHaveBeenCalledWith({
      method: "sessions.delete",
      params: {
        key: "agent:a:sub:1",
        deleteTranscript: true,
        emitLifecycleHooks: false,
      },
      timeoutMs: 10_000,
    });
  });

  it("emits lifecycle hooks only for session-mode spawns", async () => {
    const callGateway = vi.fn().mockResolvedValue({});
    await deleteSubagentSessionForCleanup({
      callGateway: callGateway as never,
      childSessionKey: "k",
      spawnMode: "session",
    });
    expect(callGateway.mock.calls[0]?.[0].params.emitLifecycleHooks).toBe(true);

    callGateway.mockClear();
    await deleteSubagentSessionForCleanup({
      callGateway: callGateway as never,
      childSessionKey: "k",
      spawnMode: "run",
    });
    expect(callGateway.mock.calls[0]?.[0].params.emitLifecycleHooks).toBe(false);
  });

  it("reports gateway errors via onError instead of throwing", async () => {
    const boom = new Error("gateway down");
    const callGateway = vi.fn().mockRejectedValue(boom);
    const onError = vi.fn();
    await expect(
      deleteSubagentSessionForCleanup({
        callGateway: callGateway as never,
        childSessionKey: "k",
        onError,
      }),
    ).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it("swallows gateway errors when no onError is given", async () => {
    const callGateway = vi.fn().mockRejectedValue(new Error("x"));
    await expect(
      deleteSubagentSessionForCleanup({ callGateway: callGateway as never, childSessionKey: "k" }),
    ).resolves.toBeUndefined();
  });
});
