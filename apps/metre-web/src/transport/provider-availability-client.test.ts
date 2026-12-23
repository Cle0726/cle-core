import { describe, expect, it, vi } from "vitest";

import {
  ProviderAvailabilityClient,
  ProviderAvailabilityRequestError,
  formatProviderGuidanceZh,
  getProviderStatusLabelZh,
  parseProviderAvailabilityReport,
  parseProviderCatalogItem,
  type ProviderAvailabilityRpc,
} from "./provider-availability-client.js";

function makeReportPayload(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    provider: "claude",
    displayName: "Claude Code",
    binaryName: "claude",
    installed: true,
    loggedIn: true,
    status: "ready",
    version: "1.2.3",
    subscriptionBadgeZh: "用你自己的订阅",
    loginGuidanceZh: null,
    installGuidanceZh: null,
    checkedAt: 1000,
    ...overrides,
  };
}

function makeCatalogItemPayload(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: "external:codex",
    provider: "codex",
    displayName: "Codex",
    available: true,
    status: "ready",
    subscriptionBadgeZh: "用你自己的订阅",
    guidanceZh: null,
    ...overrides,
  };
}

interface ClockController {
  now(): number;
  set(value: number): void;
  advance(deltaMs: number): void;
}

function makeClock(initial = 0): ClockController {
  let current = initial;
  return {
    now: () => current,
    set: (value: number) => {
      current = value;
    },
    advance: (deltaMs: number) => {
      current += deltaMs;
    },
  };
}

function makeClient(options?: {
  request?: ProviderAvailabilityRpc["request"];
  ttlMs?: number;
  clock?: ClockController;
}): {
  client: ProviderAvailabilityClient;
  request: ReturnType<typeof vi.fn>;
  clock: ClockController;
} {
  const clock = options?.clock ?? makeClock();
  const request = options?.request ? vi.fn(options.request) : vi.fn();
  const client = new ProviderAvailabilityClient(
    { rpc: { request }, now: clock.now },
    { ttlMs: options?.ttlMs },
  );
  return { client, request, clock };
}

describe("getProviderStatusLabelZh", () => {
  it("maps all four backend-aligned states to Chinese labels", () => {
    expect(getProviderStatusLabelZh("ready")).toBe("可用");
    expect(getProviderStatusLabelZh("not_logged_in")).toBe("未登录");
    expect(getProviderStatusLabelZh("not_installed")).toBe("未安装");
    expect(getProviderStatusLabelZh("unknown")).toBe("不可用");
  });
});

describe("formatProviderGuidanceZh", () => {
  it("prefers backend-supplied guidance text when present", () => {
    expect(formatProviderGuidanceZh("claude", "not_logged_in", "后端指引")).toBe("后端指引");
  });

  it("falls back to a client-local login hint when the backend sent none", () => {
    expect(formatProviderGuidanceZh("codex", "not_logged_in", null)).toContain("登录");
  });

  it("falls back to a client-local install hint when the backend sent none", () => {
    expect(formatProviderGuidanceZh("antigravity", "not_installed", null)).toContain("安装");
  });

  it("returns null for the ready state with no backend guidance", () => {
    expect(formatProviderGuidanceZh("claude", "ready", null)).toBeNull();
  });

  it("returns a generic hint for the unknown state with no backend guidance", () => {
    expect(formatProviderGuidanceZh("claude", "unknown", null)).not.toBeNull();
  });
});

describe("parseProviderAvailabilityReport", () => {
  it("parses a well-formed report into a sanitized snapshot", () => {
    const snapshot = parseProviderAvailabilityReport(makeReportPayload(), 999);
    expect(snapshot).toEqual({
      provider: "claude",
      displayName: "Claude Code",
      status: "ready",
      available: true,
      version: "1.2.3",
      subscriptionBadgeZh: "用你自己的订阅",
      statusLabelZh: "可用",
      guidanceZh: null,
      checkedAt: 1000,
      models: [],
      capabilities: null,
    });
  });

  it("always reports no models and no capabilities -- a single-provider probe never carries them", () => {
    const snapshot = parseProviderAvailabilityReport(
      makeReportPayload({
        models: ["claude-3-opus"],
        capabilities: {
          supportsEffort: true,
          supportsInterject: true,
          supportsModelSelection: true,
          supportsApproval: true,
        },
      }),
      0,
    );
    expect(snapshot?.models).toEqual([]);
    expect(snapshot?.capabilities).toBeNull();
  });

  it("rejects a non-object payload", () => {
    expect(parseProviderAvailabilityReport(null, 0)).toBeNull();
    expect(parseProviderAvailabilityReport("nope", 0)).toBeNull();
  });

  it("rejects an unknown provider name", () => {
    expect(parseProviderAvailabilityReport(makeReportPayload({ provider: "gpt-mystery" }), 0)).toBeNull();
  });

  it("drops every undeclared field -- no token/key/env/secret or binaryPath ever surfaces", () => {
    const snapshot = parseProviderAvailabilityReport(
      makeReportPayload({
        binaryPath: "C:\\Users\\victim\\.secrets\\claude.exe",
        token: "sk-leak-me",
        apiKey: "leaked-api-key",
        env: { SECRET_TOKEN: "leak" },
        cookie: "session=leak",
      }),
      999,
    );
    expect(snapshot).not.toBeNull();
    expect(Object.keys(snapshot as object).toSorted()).toEqual(
      [
        "available",
        "capabilities",
        "checkedAt",
        "displayName",
        "guidanceZh",
        "models",
        "provider",
        "statusLabelZh",
        "status",
        "subscriptionBadgeZh",
        "version",
      ].toSorted(),
    );
    expect(JSON.stringify(snapshot)).not.toContain("leak");
    expect(JSON.stringify(snapshot)).not.toContain("victim");
  });

  it("discards a version string that is not a clean semver, even if the backend already should have", () => {
    const snapshot = parseProviderAvailabilityReport(
      makeReportPayload({ version: "1.2.3; rm -rf /" }),
      0,
    );
    expect(snapshot?.version).toBeNull();
  });

  it("accepts a clean semver version string", () => {
    const snapshot = parseProviderAvailabilityReport(makeReportPayload({ version: "2.10.4-beta.1" }), 0);
    expect(snapshot?.version).toBe("2.10.4-beta.1");
  });

  it("defaults an unrecognized status string to unknown", () => {
    const snapshot = parseProviderAvailabilityReport(makeReportPayload({ status: "mystery" }), 0);
    expect(snapshot?.status).toBe("unknown");
    expect(snapshot?.available).toBe(false);
  });

  it("prefers loginGuidanceZh over installGuidanceZh when both are present", () => {
    const snapshot = parseProviderAvailabilityReport(
      makeReportPayload({ status: "not_logged_in", loginGuidanceZh: "请登录", installGuidanceZh: "请安装" }),
      0,
    );
    expect(snapshot?.guidanceZh).toBe("请登录");
  });

  it("falls back to the checkedAt argument when the payload's checkedAt is not a finite number", () => {
    const snapshot = parseProviderAvailabilityReport(makeReportPayload({ checkedAt: "not-a-number" }), 777);
    expect(snapshot?.checkedAt).toBe(777);
  });
});

describe("parseProviderCatalogItem", () => {
  it("parses a well-formed catalog item with a null version", () => {
    const snapshot = parseProviderCatalogItem(makeCatalogItemPayload(), 500);
    expect(snapshot).toEqual({
      provider: "codex",
      displayName: "Codex",
      status: "ready",
      available: true,
      version: null,
      subscriptionBadgeZh: "用你自己的订阅",
      statusLabelZh: "可用",
      guidanceZh: null,
      checkedAt: 500,
      models: [],
      capabilities: null,
    });
  });

  it("parses real models and capabilities off a catalog item", () => {
    const snapshot = parseProviderCatalogItem(
      makeCatalogItemPayload({
        models: ["codex-mini", "codex-large"],
        capabilities: {
          supportsEffort: true,
          supportsInterject: false,
          supportsModelSelection: true,
          supportsApproval: false,
        },
      }),
      0,
    );
    expect(snapshot?.models).toEqual(["codex-mini", "codex-large"]);
    expect(snapshot?.capabilities).toEqual({
      supportsEffort: true,
      supportsInterject: false,
      supportsModelSelection: true,
      supportsApproval: false,
    });
  });

  it("drops a non-string/malformed model id and an unrecognized capabilities shape", () => {
    const snapshot = parseProviderCatalogItem(
      makeCatalogItemPayload({
        models: ["ok-model", 42, "../../etc/passwd", "", "a".repeat(100)],
        capabilities: { supportsEffort: true },
      }),
      0,
    );
    expect(snapshot?.models).toEqual(["ok-model"]);
    expect(snapshot?.capabilities).toBeNull();
  });

  it("rejects a non-object payload and an unknown provider", () => {
    expect(parseProviderCatalogItem(null, 0)).toBeNull();
    expect(parseProviderCatalogItem(makeCatalogItemPayload({ provider: "mystery" }), 0)).toBeNull();
  });

  it("drops an undeclared id/binaryPath-like field", () => {
    const snapshot = parseProviderCatalogItem(
      makeCatalogItemPayload({ id: "external:codex", secretHint: "leak" }),
      0,
    );
    expect(Object.keys(snapshot as object)).not.toContain("id");
    expect(Object.keys(snapshot as object)).not.toContain("secretHint");
  });

  it("derives available from status when the field is missing or not a boolean", () => {
    const snapshot = parseProviderCatalogItem(
      makeCatalogItemPayload({ status: "not_installed", available: "yes" }),
      0,
    );
    expect(snapshot?.available).toBe(false);
  });
});

describe("ProviderAvailabilityClient.getProviderAvailability", () => {
  it("fetches once, then serves a cache hit while fresh", async () => {
    const { client, request, clock } = makeClient({
      request: async () => ({ provider: makeReportPayload() }),
      ttlMs: 30_000,
    });
    const first = await client.getProviderAvailability("claude");
    clock.advance(10_000);
    const second = await client.getProviderAvailability("claude");
    expect(request).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it("refetches once the cache entry has expired", async () => {
    const { client, request, clock } = makeClient({
      request: async () => ({ provider: makeReportPayload({ checkedAt: clock.now() }) }),
      ttlMs: 1_000,
    });
    await client.getProviderAvailability("claude");
    clock.advance(1_000);
    await client.getProviderAvailability("claude");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("reuses a fresh full-catalog cache instead of issuing a new per-provider probe", async () => {
    const { client, request } = makeClient({
      request: async (method: string) => {
        if (method === "agents.bridge.catalog") {
          return { items: [makeCatalogItemPayload({ provider: "codex", status: "ready" })] };
        }
        throw new Error(`unexpected method: ${method}`);
      },
    });
    await client.getCatalog();
    const snapshot = await client.getProviderAvailability("codex");
    expect(request).toHaveBeenCalledTimes(1);
    expect(snapshot.provider).toBe("codex");
    expect(snapshot.status).toBe("ready");
  });

  it("deduplicates concurrent calls for the same provider into a single request", async () => {
    let resolveRequest: ((value: unknown) => void) | undefined;
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const { client } = makeClient({ request: request as unknown as ProviderAvailabilityRpc["request"] });

    const first = client.getProviderAvailability("claude");
    const second = client.getProviderAvailability("claude");
    expect(request).toHaveBeenCalledTimes(1);

    resolveRequest?.({ provider: makeReportPayload() });
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toEqual(secondResult);
  });

  it("degrades to a clear unknown snapshot when the gateway reports an unknown method, without throwing", async () => {
    const { client } = makeClient({
      request: async () => {
        throw new Error("unknown method: agents.bridge.availability");
      },
    });
    const snapshot = await client.getProviderAvailability("antigravity");
    expect(snapshot.status).toBe("unknown");
    expect(snapshot.available).toBe(false);
    expect(snapshot.statusLabelZh).toBe("不可用");
    expect(snapshot.guidanceZh).not.toBeNull();
  });

  it("wraps and rethrows any other transport failure", async () => {
    const { client } = makeClient({
      request: async () => {
        throw new Error("socket closed");
      },
    });
    await expect(client.getProviderAvailability("claude")).rejects.toBeInstanceOf(
      ProviderAvailabilityRequestError,
    );
  });

  it("rejects an unsupported provider name without touching the transport", async () => {
    const { client, request } = makeClient();
    await expect(
      client.getProviderAvailability("not-a-real-provider" as never),
    ).rejects.toBeInstanceOf(RangeError);
    expect(request).not.toHaveBeenCalled();
  });

  it("forceRefresh bypasses a fresh cache entry", async () => {
    const { client, request } = makeClient({
      request: async () => ({ provider: makeReportPayload() }),
    });
    await client.getProviderAvailability("claude");
    await client.getProviderAvailability("claude", { forceRefresh: true });
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("ProviderAvailabilityClient.getCatalog", () => {
  it("fetches once, then serves a cache hit while fresh", async () => {
    const { client, request, clock } = makeClient({
      request: async () => ({ items: [makeCatalogItemPayload()] }),
      ttlMs: 30_000,
    });
    const first = await client.getCatalog();
    clock.advance(5_000);
    const second = await client.getCatalog();
    expect(request).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it("refetches once the catalog cache has expired", async () => {
    const { client, request, clock } = makeClient({
      request: async () => ({ items: [makeCatalogItemPayload()] }),
      ttlMs: 1_000,
    });
    await client.getCatalog();
    clock.advance(1_000);
    await client.getCatalog();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("deduplicates concurrent getCatalog calls into a single request", async () => {
    let resolveRequest: ((value: unknown) => void) | undefined;
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const { client } = makeClient({ request: request as unknown as ProviderAvailabilityRpc["request"] });

    const first = client.getCatalog();
    const second = client.getCatalog();
    expect(request).toHaveBeenCalledTimes(1);

    resolveRequest?.({ items: [makeCatalogItemPayload()] });
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toEqual(secondResult);
  });

  it("degrades to three clear unknown snapshots when the gateway reports an unknown method", async () => {
    const { client } = makeClient({
      request: async () => {
        throw new Error("Method not found: agents.bridge.catalog");
      },
    });
    const snapshots = await client.getCatalog();
    expect(snapshots).toHaveLength(3);
    for (const snapshot of snapshots) {
      expect(snapshot.status).toBe("unknown");
      expect(snapshot.available).toBe(false);
    }
    expect(new Set(snapshots.map((s) => s.provider))).toEqual(new Set(["claude", "codex", "antigravity"]));
  });

  it("ignores a malformed catalog item instead of throwing", async () => {
    const { client } = makeClient({
      request: async () => ({ items: [makeCatalogItemPayload(), { provider: "not-real" }, null] }),
    });
    const snapshots = await client.getCatalog();
    expect(snapshots).toHaveLength(1);
  });
});

describe("ProviderAvailabilityClient.invalidate", () => {
  it.each([undefined, "claude"] as const)(
    "detaches pending probes when invalidating %s",
    async (provider) => {
      const resolve: Array<(value: unknown) => void> = [];
      const { client, request } = makeClient({
        request: () => new Promise((done) => {
          resolve.push(done);
        }),
      });
      const previous = client.getProviderAvailability("claude");
      client.invalidate(provider);
      const current = client.getProviderAvailability("claude");
      expect(request).toHaveBeenCalledTimes(2);
      resolve[1]?.({ provider: makeReportPayload({ version: "2.0.0" }) });
      await current;
      resolve[0]?.({ provider: makeReportPayload() });
      expect((await previous).version).toBe("1.2.3");
      expect((await client.getProviderAvailability("claude")).version).toBe("2.0.0");
    },
  );

  it("keeps a forced refresh shareable after an earlier probe fails", async () => {
    const { client, request } = makeClient();
    let finish!: (value: unknown) => void;
    request.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const previous = client.getProviderAvailability("claude");
    const current = client.getProviderAvailability("claude", { forceRefresh: true });
    await expect(previous).rejects.toThrow();
    const shared = client.getProviderAvailability("claude");
    finish({ provider: makeReportPayload() });
    expect(await shared).toBe(await current);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not let a late degraded probe replace a forced refresh", async () => {
    const { client, request } = makeClient();
    let rejectOld!: (reason: Error) => void;
    request.mockReturnValueOnce(new Promise((_, reject) => {
      rejectOld = reject;
    })).mockResolvedValueOnce({ provider: makeReportPayload() });
    const previous = client.getProviderAvailability("claude");
    const current = await client.getProviderAvailability("claude", { forceRefresh: true });
    rejectOld(new Error("unknown method"));
    expect((await previous).status).toBe("unknown");
    expect(await client.getProviderAvailability("claude")).toBe(current);
  });

  it.each([undefined, "codex"] as const)(
    "starts a new catalog request after invalidating %s and ignores a late old cache write",
    async (provider) => {
      const resolve: Array<(value: unknown) => void> = [];
      const { client, request } = makeClient({
        request: () => new Promise((done) => {
          resolve.push(done);
        }),
      });

      const previous = client.getCatalog();
      client.invalidate(provider);
      const current = client.getCatalog();
      expect(request).toHaveBeenCalledTimes(2);

      resolve[1]?.({ items: [makeCatalogItemPayload({ status: "not_logged_in", available: false })] });
      expect((await current)[0]?.status).toBe("not_logged_in");
      resolve[0]?.({ items: [makeCatalogItemPayload()] });
      expect((await previous)[0]?.status).toBe("ready");

      expect((await client.getCatalog())[0]?.status).toBe("not_logged_in");
      expect(request).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps the new request shared when the old catalog settles first", async () => {
    const resolve: Array<(value: unknown) => void> = [];
    const { client, request } = makeClient({
      request: () => new Promise((done) => {
        resolve.push(done);
      }),
    });
    const previous = client.getCatalog();
    client.invalidate();
    const current = client.getCatalog();
    expect(request).toHaveBeenCalledTimes(2);

    resolve[0]?.({ items: [makeCatalogItemPayload()] });
    await previous;
    const shared = client.getCatalog();
    expect(request).toHaveBeenCalledTimes(2);

    resolve[1]?.({ items: [makeCatalogItemPayload({ status: "not_logged_in", available: false })] });
    expect((await current)[0]?.status).toBe("not_logged_in");
    expect((await shared)[0]?.status).toBe("not_logged_in");
  });

  it("invalidate() with no argument forces both caches to refetch", async () => {
    const { client, request } = makeClient({
      request: async (method: string) =>
        method === "agents.bridge.catalog"
          ? { items: [makeCatalogItemPayload()] }
          : { provider: makeReportPayload() },
    });
    await client.getCatalog();
    await client.getProviderAvailability("claude");
    expect(request).toHaveBeenCalledTimes(2);

    client.invalidate();
    await client.getCatalog();
    await client.getProviderAvailability("claude");
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("invalidate(provider) clears only that provider, leaving the rest of a fresh catalog cache reusable", async () => {
    const { client, request } = makeClient({
      request: async () => ({
        items: [
          makeCatalogItemPayload({ provider: "codex" }),
          makeCatalogItemPayload({ provider: "claude", id: "external:claude" }),
        ],
      }),
    });
    await client.getCatalog();
    expect(request).toHaveBeenCalledTimes(1);

    client.invalidate("codex");

    // claude is untouched -- still served from the catalog cache, no new request.
    await client.getProviderAvailability("claude");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
