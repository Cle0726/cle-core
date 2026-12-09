// Control UI tests cover the agent identity capability cache.
import { describe, expect, it, vi } from "vitest";
import { createAgentIdentityCapability } from "./identity.ts";

type Snap = { client: unknown; connected: boolean };

function makeGateway(initial: Snap) {
  const listeners = new Set<(s: Snap) => void>();
  const gateway = {
    snapshot: initial,
    subscribe(listener: (s: Snap) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const set = (next: Snap) => {
    gateway.snapshot = next;
    for (const l of listeners) {
      l(next);
    }
  };
  return { gateway: gateway as never, set };
}

function makeClient(impl?: (agentId: string) => unknown) {
  return {
    request: vi.fn(async (_method: string, params: { agentId: string }) =>
      impl ? impl(params.agentId) : { agentId: params.agentId, name: `n-${params.agentId}` },
    ),
  };
}

describe("createAgentIdentityCapability", () => {
  it("does nothing while disconnected", async () => {
    const client = makeClient();
    const { gateway } = makeGateway({ client, connected: false });
    const cap = createAgentIdentityCapability(gateway);
    await cap.ensure(["a"]);
    expect(client.request).not.toHaveBeenCalled();
    expect(cap.get("a")).toBeNull();
  });

  it("fetches missing ids once, trimming and de-duplicating", async () => {
    const client = makeClient();
    const { gateway } = makeGateway({ client, connected: true });
    const cap = createAgentIdentityCapability(gateway);
    const listener = vi.fn();
    cap.subscribe(listener);
    await cap.ensure([" a ", "a", "", null, undefined, "b"]);
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(cap.get(" a ")).toMatchObject({ name: "n-a" });
    expect(cap.entries()).toHaveLength(2);
    expect(listener).toHaveBeenCalledTimes(1);
    await cap.ensure(["a", "b"]);
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("returns null for blank ids in get", () => {
    const { gateway } = makeGateway({ client: makeClient(), connected: true });
    const cap = createAgentIdentityCapability(gateway);
    expect(cap.get(null)).toBeNull();
    expect(cap.get("  ")).toBeNull();
  });

  it("swallows request failures and does not cache them", async () => {
    const client = makeClient(() => {
      throw new Error("boom");
    });
    const { gateway } = makeGateway({ client, connected: true });
    const cap = createAgentIdentityCapability(gateway);
    const listener = vi.fn();
    cap.subscribe(listener);
    await cap.ensure(["a"]);
    expect(cap.get("a")).toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it("clears the cache and notifies when the client changes", async () => {
    const first = makeClient();
    const { gateway, set } = makeGateway({ client: first, connected: true });
    const cap = createAgentIdentityCapability(gateway);
    await cap.ensure(["a"]);
    const listener = vi.fn();
    cap.subscribe(listener);
    set({ client: makeClient(), connected: true });
    expect(cap.entries()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("drops results when the client changed mid-flight", async () => {
    const first = makeClient();
    const { gateway, set } = makeGateway({ client: first, connected: true });
    const cap = createAgentIdentityCapability(gateway);
    const pending = cap.ensure(["a"]);
    set({ client: makeClient(), connected: true });
    await pending;
    expect(cap.get("a")).toBeNull();
  });

  it("unsubscribes listeners", async () => {
    const { gateway } = makeGateway({ client: makeClient(), connected: true });
    const cap = createAgentIdentityCapability(gateway);
    const listener = vi.fn();
    const off = cap.subscribe(listener);
    off();
    await cap.ensure(["a"]);
    expect(listener).not.toHaveBeenCalled();
  });
});
