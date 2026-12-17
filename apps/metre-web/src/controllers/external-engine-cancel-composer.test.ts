import { describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "../state/workspace-prefs-bridge.js";
import { ComposerLiveWiring } from "./composer-live-wiring.js";
import { createExternalEngineDispatch } from "./external-engine-dispatch.js";

describe("external engine cancellation through the composer", () => {
  it("keeps an unsent message in the queue when startup is stopped", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let session: Record<string, unknown> | null = null;
    const start = vi.fn(async () => {
      await gate;
      session = { threadId: "t1", provider: "claude", status: "open", pendingRequestIds: [] };
      return { session };
    });
    const request = vi.fn(async (method: string) => {
      if (method === "agents.bridge.getSession") { return { session }; }
      if (method === "agents.bridge.start") { return start(); }
      if (method === "agents.bridge.stop") {
        session = { ...session, status: "closed" };
        return { session };
      }
      throw new Error(`unexpected method ${method}`);
    });
    const rpc = createExternalEngineDispatch({
      rpc: { request }, getConnectionState: () => "connected",
      getMenu: () => ({ engines: [], selectedEngineId: "claude", selectedModelId: null }),
      onError: vi.fn(),
    });
    const wiring = new ComposerLiveWiring({
      rpc, storage: createMemoryStorage(), refreshSessions: vi.fn(async () => {}),
      onChange: vi.fn(), onOptimisticUserMessage: vi.fn(), onRestoreDraft: vi.fn(),
    });
    try {
      wiring.syncSessionState({ sessionKey: "t1", streaming: false, locked: false, connected: true });
      const submit = wiring.submit({ sessionKey: "t1", text: "important message", idempotencyKey: "turn-1" });
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      const stop = rpc.request("chat.abort", { sessionKey: "t1" });
      release();
      const [outcome] = await Promise.all([submit, stop]);
      expect(outcome.kind).toBe("queued");
      expect(wiring.getState().queuedItems).toEqual([
        expect.objectContaining({ text: "important message", sendState: "failed" }),
      ]);
      expect(request.mock.calls.some(([method]) => method === "agents.bridge.sendTurn")).toBe(false);
    } finally {
      release();
      wiring.dispose();
    }
  });
});
