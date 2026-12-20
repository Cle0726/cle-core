import { describe, expect, it, vi } from "vitest";
import {
  ProviderAvailabilityController,
  ProviderAvailabilityUnsupportedError,
  canLaunchProviderNow,
  describeProviderBadge,
  describeProviderHintZh,
  toProviderMenuEntries,
  toProviderMenuEntry,
  type ExternalProviderName,
  type ProviderAvailabilityPort,
  type ProviderAvailabilitySnapshot,
  type ProviderAvailabilityState,
  type ProviderBackendStatus,
  type ProviderCatalogSnapshot,
} from "./provider-availability-controller.ts";

function snapshot(
  provider: ExternalProviderName,
  status: ProviderBackendStatus,
): ProviderAvailabilitySnapshot {
  return { provider, status };
}

function fakePort(overrides?: Partial<ProviderAvailabilityPort>): ProviderAvailabilityPort {
  return {
    listProviders: vi.fn(async () => []),
    getProviderStatus: vi.fn(async (provider: ExternalProviderName) => snapshot(provider, "available")),
    ...overrides,
  };
}

/** A controlled promise plus its resolve/reject, for ordering async responses deterministically in tests. */
function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("pure badge/hint/launch projections", () => {
  it("maps each backend status to its own badge 1:1", () => {
    expect(describeProviderBadge("available")).toBe("available");
    expect(describeProviderBadge("needs-login")).toBe("needs-login");
    expect(describeProviderBadge("not-installed")).toBe("not-installed");
    expect(describeProviderBadge("unavailable")).toBe("unavailable");
  });

  it("gives every status a non-empty Chinese hint naming only the abstract state", () => {
    const statuses: readonly ProviderBackendStatus[] = [
      "available",
      "needs-login",
      "not-installed",
      "unavailable",
    ];
    for (const status of statuses) {
      const hint = describeProviderHintZh(status);
      expect(hint.length).toBeGreaterThan(0);
      for (const brand of ["Claude", "Codex", "Antigravity", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
        expect(hint).not.toContain(brand);
      }
    }
  });

  it("only reports launchable now for the available status", () => {
    expect(canLaunchProviderNow("available")).toBe(true);
    expect(canLaunchProviderNow("needs-login")).toBe(false);
    expect(canLaunchProviderNow("not-installed")).toBe(false);
    expect(canLaunchProviderNow("unavailable")).toBe(false);
  });

  it("projects one snapshot into a full menu entry", () => {
    const entry = toProviderMenuEntry(snapshot("codex", "needs-login"));
    expect(entry).toEqual({
      provider: "codex",
      badge: "needs-login",
      hintZh: describeProviderHintZh("needs-login"),
      canLaunchNow: false,
      models: [],
      capabilities: null,
    });
  });

  it("carries a snapshot's real models and capabilities through to the menu entry unchanged", () => {
    const entry = toProviderMenuEntry({
      provider: "claude",
      status: "available",
      models: ["claude-opus-5-5", "claude-sonnet-5-5"],
      capabilities: {
        supportsEffort: false,
        supportsInterject: true,
        supportsModelSelection: true,
        supportsApproval: true,
      },
    });
    expect(entry.models).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    expect(entry.capabilities).toEqual({
      supportsEffort: false,
      supportsInterject: true,
      supportsModelSelection: true,
      supportsApproval: true,
    });
  });

  it("projects a full catalog preserving order", () => {
    const catalog: ProviderCatalogSnapshot = [
      snapshot("claude", "available"),
      snapshot("codex", "not-installed"),
      snapshot("antigravity", "unavailable"),
    ];
    const entries = toProviderMenuEntries(catalog);
    expect(entries.map((entry) => entry.provider)).toEqual(["claude", "codex", "antigravity"]);
    expect(entries[0]?.canLaunchNow).toBe(true);
    expect(entries[1]?.canLaunchNow).toBe(false);
    expect(entries[2]?.canLaunchNow).toBe(false);
  });
});

describe("ProviderAvailabilityController initial state", () => {
  it("starts idle with an empty catalog and no error", () => {
    const controller = new ProviderAvailabilityController({ port: fakePort() });
    expect(controller.getState()).toEqual({
      loadState: "idle",
      catalog: [],
      errorMessage: null,
    });
    expect(controller.getMenuEntries()).toEqual([]);
  });
});

describe("ProviderAvailabilityController first load", () => {
  it("hostConnected transitions idle -> loading -> ready with the fetched catalog", async () => {
    const catalog: ProviderCatalogSnapshot = [snapshot("claude", "available")];
    const seen: ProviderAvailabilityState[] = [];
    const controller = new ProviderAvailabilityController({
      port: fakePort({ listProviders: vi.fn(async () => catalog) }),
    });
    controller.onStateChange((state) => seen.push(state));

    controller.hostConnected();
    expect(controller.getState().loadState).toBe("loading");

    await vi.waitFor(() => expect(controller.getState().loadState).toBe("ready"));
    expect(controller.getState().catalog).toEqual(catalog);
    expect(controller.getState().errorMessage).toBeNull();
    expect(controller.getMenuEntries()).toEqual(toProviderMenuEntries(catalog));
    expect(seen.map((state) => state.loadState)).toEqual(["loading", "ready"]);
  });

  it("a failed first load with no prior snapshot goes to error, not stale", async () => {
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(async () => {
          throw new Error("网络错误");
        }),
      }),
    });

    await controller.refresh();
    expect(controller.getState().loadState).toBe("error");
    expect(controller.getState().catalog).toEqual([]);
    expect(controller.getState().errorMessage).toBe("网络错误");
  });
});

describe("ProviderAvailabilityController disconnect/failure keeps last snapshot as stale", () => {
  it("a refresh failure after a successful load retains the old catalog and marks stale", async () => {
    const goodCatalog: ProviderCatalogSnapshot = [snapshot("claude", "available")];
    let callCount = 0;
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(async () => {
          callCount += 1;
          if (callCount === 1) {
            return goodCatalog;
          }
          throw new Error("连接已断开");
        }),
      }),
      debounceMs: 0,
    });

    await controller.refresh();
    expect(controller.getState().loadState).toBe("ready");

    await controller.refresh();
    expect(controller.getState().loadState).toBe("stale");
    expect(controller.getState().catalog).toEqual(goodCatalog);
    expect(controller.getState().errorMessage).toBe("连接已断开");
  });

  it("wraps a non-Error throw into a stale state's errorMessage via String()", async () => {
    const goodCatalog: ProviderCatalogSnapshot = [snapshot("codex", "available")];
    let callCount = 0;
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(async () => {
          callCount += 1;
          if (callCount === 1) {
            return goodCatalog;
          }
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw "boom";
        }),
      }),
      debounceMs: 0,
    });

    await controller.refresh();
    await controller.refresh();
    expect(controller.getState().loadState).toBe("stale");
    expect(controller.getState().errorMessage).toBe("boom");
  });
});

describe("ProviderAvailabilityController unsupported degrade", () => {
  it("a thrown ProviderAvailabilityUnsupportedError clears the catalog and sets unsupported, even with a prior good snapshot", async () => {
    let callCount = 0;
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(async () => {
          callCount += 1;
          if (callCount === 1) {
            return [snapshot("claude", "available")];
          }
          throw new ProviderAvailabilityUnsupportedError();
        }),
      }),
      debounceMs: 0,
    });

    await controller.refresh();
    expect(controller.getState().loadState).toBe("ready");

    await controller.refresh();
    expect(controller.getState().loadState).toBe("unsupported");
    expect(controller.getState().catalog).toEqual([]);
  });
});

describe("ProviderAvailabilityController concurrent out-of-order responses", () => {
  it("discards a slow first response that resolves after a second refresh already started", async () => {
    const first = deferred<ProviderCatalogSnapshot>();
    const second = deferred<ProviderCatalogSnapshot>();
    let callCount = 0;
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(() => {
          callCount += 1;
          return callCount === 1 ? first.promise : second.promise;
        }),
      }),
      now: (() => {
        let t = 0;
        return () => {
          t += 1000;
          return t;
        };
      })(),
    });

    const firstCall = controller.refresh();
    const secondCall = controller.refresh();
    expect(callCount).toBe(2);

    const freshCatalog: ProviderCatalogSnapshot = [snapshot("codex", "available")];
    second.resolve(freshCatalog);
    await secondCall;
    expect(controller.getState().catalog).toEqual(freshCatalog);

    const staleCatalog: ProviderCatalogSnapshot = [snapshot("claude", "unavailable")];
    first.resolve(staleCatalog);
    await firstCall;

    // The late first response must never overwrite the fresher second one.
    expect(controller.getState().catalog).toEqual(freshCatalog);
    expect(controller.getState().loadState).toBe("ready");
  });

  it("discards a slow refreshProvider response superseded by a later refresh()", async () => {
    const slow = deferred<ProviderAvailabilitySnapshot>();
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(async () => [snapshot("claude", "needs-login")]),
        getProviderStatus: vi.fn(() => slow.promise),
      }),
      debounceMs: 0,
    });

    await controller.refresh();
    expect(controller.getState().catalog).toEqual([snapshot("claude", "needs-login")]);

    const providerCall = controller.refreshProvider("claude");
    const refreshCall = controller.refresh();
    await refreshCall;

    slow.resolve(snapshot("claude", "available"));
    await providerCall;

    // refreshProvider's stale resolution must not clobber the later full refresh.
    expect(controller.getState().catalog).toEqual([snapshot("claude", "needs-login")]);
  });
});

describe("ProviderAvailabilityController refreshProvider merge", () => {
  it("replaces an existing provider's entry in place, preserving catalog order", async () => {
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(async () => [
          snapshot("claude", "available"),
          snapshot("codex", "not-installed"),
        ]),
        getProviderStatus: vi.fn(async () => snapshot("codex", "available")),
      }),
    });

    await controller.refresh();
    await controller.refreshProvider("codex");

    expect(controller.getState().catalog).toEqual([
      snapshot("claude", "available"),
      snapshot("codex", "available"),
    ]);
  });

  it("appends a provider not already present in the catalog", async () => {
    const controller = new ProviderAvailabilityController({
      port: fakePort({
        listProviders: vi.fn(async () => [snapshot("claude", "available")]),
        getProviderStatus: vi.fn(async () => snapshot("antigravity", "not-installed")),
      }),
    });

    await controller.refresh();
    await controller.refreshProvider("antigravity");

    expect(controller.getState().catalog).toEqual([
      snapshot("claude", "available"),
      snapshot("antigravity", "not-installed"),
    ]);
  });
});

describe("ProviderAvailabilityController force-refresh debounce", () => {
  it("collapses a second refresh() within debounceMs onto the first in-flight call, issuing only one port request", async () => {
    const slow = deferred<ProviderCatalogSnapshot>();
    const listProviders = vi.fn(() => slow.promise);
    let fakeNow = 0;
    const controller = new ProviderAvailabilityController({
      port: fakePort({ listProviders }),
      now: () => fakeNow,
      debounceMs: 500,
    });

    const firstCall = controller.refresh();
    fakeNow += 100; // well within the 500ms debounce window
    const secondCall = controller.refresh();

    expect(listProviders).toHaveBeenCalledTimes(1);

    const catalog: ProviderCatalogSnapshot = [snapshot("claude", "available")];
    slow.resolve(catalog);
    await Promise.all([firstCall, secondCall]);

    expect(controller.getState().catalog).toEqual(catalog);
  });

  it("does not reuse a catalog request superseded by a provider check", async () => {
    const old = deferred<ProviderCatalogSnapshot>();
    const latest = [snapshot("claude", "available"), snapshot("codex", "available")];
    const listProviders = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue(latest);
    const controller = new ProviderAvailabilityController({
      port: fakePort({ listProviders }),
      now: () => 0,
    });
    const first = controller.refresh();
    await controller.refreshProvider("codex");
    const last = controller.refresh();
    old.resolve([snapshot("codex", "unavailable")]);
    await Promise.all([first, last]);
    expect(listProviders).toHaveBeenCalledTimes(2);
    expect(controller.getState().catalog).toEqual(latest);
  });

  it("issues a second port request once debounceMs has elapsed", async () => {
    const listProviders = vi
      .fn()
      .mockResolvedValueOnce([snapshot("claude", "available")])
      .mockResolvedValueOnce([snapshot("claude", "needs-login")]);
    let fakeNow = 0;
    const controller = new ProviderAvailabilityController({
      port: fakePort({ listProviders }),
      now: () => fakeNow,
      debounceMs: 500,
    });

    await controller.refresh();
    fakeNow += 1000; // past the debounce window
    await controller.refresh();

    expect(listProviders).toHaveBeenCalledTimes(2);
    expect(controller.getState().catalog).toEqual([snapshot("claude", "needs-login")]);
  });
});

describe("ProviderAvailabilityController host lifecycle cleanup", () => {
  it("hostDisconnected clears listeners and silently discards any still-in-flight response", async () => {
    const slow = deferred<ProviderCatalogSnapshot>();
    const controller = new ProviderAvailabilityController({
      port: fakePort({ listProviders: vi.fn(() => slow.promise) }),
    });
    const listener = vi.fn();
    controller.onStateChange(listener);

    const refreshCall = controller.refresh();
    // The loading transition fires once, legitimately, before disconnect.
    expect(listener).toHaveBeenCalledTimes(1);
    controller.hostDisconnected();

    slow.resolve([snapshot("claude", "available")]);
    await refreshCall;

    // State is left exactly as it was at disconnect time -- no post-dispose mutation,
    // and no further notification after hostDisconnected.
    expect(controller.getState().loadState).toBe("loading");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("refresh() and refreshProvider() are no-ops after hostDisconnected", async () => {
    const listProviders = vi.fn(async () => [snapshot("claude", "available")]);
    const getProviderStatus = vi.fn(async () => snapshot("claude", "available"));
    const controller = new ProviderAvailabilityController({
      port: fakePort({ listProviders, getProviderStatus }),
    });

    controller.hostDisconnected();
    await controller.refresh();
    await controller.refreshProvider("claude");

    expect(listProviders).not.toHaveBeenCalled();
    expect(getProviderStatus).not.toHaveBeenCalled();
    expect(controller.getState().loadState).toBe("idle");
  });

  it("dispose() is equivalent to hostDisconnected()", () => {
    const controller = new ProviderAvailabilityController({ port: fakePort() });
    const listener = vi.fn();
    controller.onStateChange(listener);

    controller.dispose();

    // onStateChange's own unsubscribe function still works harmlessly after clear().
    expect(() => controller.onStateChange(listener)).not.toThrow();
  });

  it("onStateChange's returned unsubscribe function stops further notifications", async () => {
    const listener = vi.fn();
    const controller = new ProviderAvailabilityController({
      port: fakePort({ listProviders: vi.fn(async () => [snapshot("claude", "available")]) }),
    });
    const unsubscribe = controller.onStateChange(listener);
    unsubscribe();

    await controller.refresh();
    expect(listener).not.toHaveBeenCalled();
  });
});

it("shares a catalog request with a loading listener inside the debounce window", async () => {
  const listProviders = vi.fn(async () => [snapshot("claude", "available")]);
  const controller = new ProviderAvailabilityController({
    port: fakePort({ listProviders }), now: () => 0, debounceMs: 500,
  });
  let nested: Promise<void> | undefined;
  const unsubscribe = controller.onStateChange(() => {
    unsubscribe();
    nested = controller.refresh();
  });
  const outer = controller.refresh();
  expect(nested).toBeDefined();
  await Promise.all([outer, nested]);
  expect(listProviders).toHaveBeenCalledOnce();
  expect(controller.getState().loadState).toBe("ready");
});

it("skips catalog dispatch if the loading listener disconnects the host", async () => {
  const listProviders = vi.fn(async () => []);
  const controller = new ProviderAvailabilityController({ port: fakePort({ listProviders }) });
  controller.onStateChange(() => controller.hostDisconnected());
  await controller.refresh();
  expect(listProviders).not.toHaveBeenCalled();
});
