import { expect, it } from "vitest";
import { LiveShellFacade, type LiveShellConnectionState } from "./live-shell-facade.js";

it("refreshes the external catalog on reconnect even while the previous catalog is still within TTL", async () => {
  let now = 1000;
  let connection: LiveShellConnectionState = "connected";
  let remote: "ready" | "not_logged_in" = "ready";
  let catalogReads = 0;
  const listeners = new Set<(state: LiveShellConnectionState) => void>();
  const facade = new LiveShellFacade({
    now: () => now,
    connection: {
      getState: () => connection,
      onState: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    rpc: {
      async request(method) {
        if (method === "agents.bridge.catalog") {
          catalogReads += 1;
          return { items: [{ provider: "codex", status: remote, models: [] }] };
        }
        if (method === "metre.board.snapshot") {
          return { generatedAt: now, voices: [], rawCount: 0, lastSequence: 0 };
        }
        throw new Error(`Unexpected fixture method ${method}`);
      },
    },
    boardScheduler: { setInterval: () => 1, clearInterval: () => {} },
  });
  const setConnection = (next: LiveShellConnectionState) => {
    connection = next;
    for (const listener of listeners) {
      listener(next);
    }
  };

  function waitForAvailable(available: boolean): Promise<void> {
    return new Promise((resolve) => {
      const off = facade.onProviderStateChange((state) => {
        if (
          state.loadState === "ready" &&
          facade.getProviderMenuEntries()[0]?.canLaunchNow === available
        ) {
          off();
          resolve();
        }
      });
    });
  }

  try {
    const first = waitForAvailable(true);
    facade.hostConnected();
    await first;
    expect(catalogReads).toBe(1);

    remote = "not_logged_in";
    setConnection("reconnecting");
    expect(catalogReads).toBe(1);
    now += 2000;
    setConnection("connected");
    // Refresh coalesces with the reconnect's active request; stock would reuse a warm cache.
    await facade.refreshProviders();
    expect(catalogReads).toBe(2);
    expect(facade.getProviderMenuEntries()[0]).toMatchObject({
      canLaunchNow: false,
      hintZh: "请先登录外部引擎",
    });
    await facade.refreshProviders();
    expect(catalogReads).toBe(2);

    remote = "ready";
    setConnection("disconnected");
    now += 2000;
    setConnection("connected");
    await facade.refreshProviders();
    expect(catalogReads).toBe(3);
    expect(facade.getProviderMenuEntries()[0]?.canLaunchNow).toBe(true);
  } finally {
    facade.dispose();
  }
});
