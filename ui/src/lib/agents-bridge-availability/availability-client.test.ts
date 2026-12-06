import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  AGENTS_BRIDGE_AVAILABILITY_METHODS,
  AvailabilityClientError,
  EXTERNAL_AGENT_PROVIDERS,
  EXTERNAL_SUBSCRIPTION_BADGE_ZH,
  createAgentsBridgeAvailabilityClient,
  describeProviderActionZh,
  formatProviderStatusZh,
  parseAvailabilityResponse,
  parseCatalogResponse,
  type AvailabilityRpcTransport,
  type ExternalAgentProvider,
  type ExternalAgentStatus,
} from "./availability-client.ts";

const PROVIDERS: readonly ExternalAgentProvider[] = ["claude", "codex", "antigravity"];
const STATUSES: readonly ExternalAgentStatus[] = [
  "ready",
  "not_installed",
  "not_logged_in",
  "unknown",
];

interface RpcCall {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly timeoutMs: number;
}

function makeRpc(handler: (call: RpcCall) => unknown | Promise<unknown>): {
  rpc: AvailabilityRpcTransport;
  calls: RpcCall[];
} {
  const calls: RpcCall[] = [];
  const rpc: AvailabilityRpcTransport = {
    async request(method, params, timeoutMs) {
      calls.push({ method, params, timeoutMs });
      return await handler({ method, params, timeoutMs });
    },
  };
  return { rpc, calls };
}

function availabilityPayload(provider: ExternalAgentProvider, status: ExternalAgentStatus) {
  return {
    provider,
    displayName: `${provider}-display`,
    binaryName: `${provider}-bin`,
    installed: status !== "not_installed",
    loggedIn: status === "ready" ? true : status === "not_logged_in" ? false : null,
    status,
    version: status === "not_installed" ? null : "1.2.3",
    subscriptionBadgeZh: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
    loginGuidanceZh: status === "not_logged_in" ? "请登录" : null,
    installGuidanceZh: status === "not_installed" ? "请安装" : null,
    checkedAt: 1_000,
  };
}

function catalogPayload(provider: ExternalAgentProvider, status: ExternalAgentStatus) {
  return {
    id: `${provider}-default`,
    provider,
    displayName: `${provider}-display`,
    available: status === "ready",
    status,
    subscriptionBadgeZh: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
    guidanceZh: status === "unknown" ? "稍后重试" : null,
  };
}

function allAvailabilityPayload() {
  return { providers: PROVIDERS.map((provider) => availabilityPayload(provider, "ready")) };
}

function allCatalogPayload() {
  return { items: PROVIDERS.map((provider) => catalogPayload(provider, "ready")) };
}

function makeClock() {
  let current = 0;
  return {
    now: () => current,
    advance: (delta: number) => {
      current += delta;
    },
  };
}

describe("availability-client constants and parsers", () => {
  it("exposes frozen method names", () => {
    expect(AGENTS_BRIDGE_AVAILABILITY_METHODS).toEqual({
      availability: "agents.bridge.availability",
      catalog: "agents.bridge.catalog",
    });
    expect(Object.isFrozen(AGENTS_BRIDGE_AVAILABILITY_METHODS)).toBe(true);
  });

  it("exposes the three provider engine ids and subscription badge", () => {
    expect(EXTERNAL_AGENT_PROVIDERS).toEqual(["claude", "codex", "antigravity"]);
    expect(Object.isFrozen(EXTERNAL_AGENT_PROVIDERS)).toBe(true);
    expect(EXTERNAL_SUBSCRIPTION_BADGE_ZH).toBe("用你自己的订阅");
  });

  it("parses a full availability payload into frozen views", () => {
    const parsed = parseAvailabilityResponse(allAvailabilityPayload());
    expect(parsed).not.toBeNull();
    expect(parsed?.providers).toHaveLength(3);
    expect(parsed?.provider).toBeUndefined();
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed?.providers)).toBe(true);
    expect(Object.isFrozen(parsed?.providers[0])).toBe(true);
    expect(parsed?.providers[0]).toMatchObject({
      provider: "claude",
      status: "ready",
      loggedIn: true,
      version: "1.2.3",
      checkedAt: 1_000,
    });
  });

  it("parses the single-provider availability payload including provider field", () => {
    const single = availabilityPayload("codex", "ready");
    const parsed = parseAvailabilityResponse({ provider: single, providers: [single] });
    expect(parsed?.provider?.provider).toBe("codex");
    expect(parsed?.providers).toHaveLength(1);
  });

  it("strips unknown sensitive fields from availability objects", () => {
    const injected = {
      ...availabilityPayload("claude", "ready"),
      token: "secret-token",
      apiKey: "secret-key",
      rawStdout: "login --token=leak",
      cookie: "session=leak",
      secret: "leak",
    };
    const parsed = parseAvailabilityResponse({ providers: [injected] });
    const view = parsed?.providers[0] as unknown as Record<string, unknown>;
    expect(Object.keys(view).includes("token")).toBe(false);
    expect(JSON.stringify(view)).not.toContain("secret");
    expect(JSON.stringify(view)).not.toContain("apiKey");
    expect(JSON.stringify(view)).not.toContain("rawStdout");
    expect(JSON.stringify(view)).not.toContain("cookie");
  });

  it("ignores malformed availability entries and keeps valid ones", () => {
    const parsed = parseAvailabilityResponse({
      providers: [
        null,
        "bad",
        { ...availabilityPayload("claude", "ready"), status: "unknown-status" },
        availabilityPayload("codex", "ready"),
      ],
    });
    expect(parsed?.providers).toHaveLength(1);
    expect(parsed?.providers[0]?.provider).toBe("codex");
  });

  it("returns null for non-object availability payloads", () => {
    expect(parseAvailabilityResponse(null)).toBeNull();
    expect(parseAvailabilityResponse([])).toBeNull();
    expect(parseAvailabilityResponse({ providers: {} })).toBeNull();
  });

  it("parses a full catalog payload into frozen views", () => {
    const parsed = parseCatalogResponse(allCatalogPayload());
    expect(parsed?.items).toHaveLength(3);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed?.items)).toBe(true);
    expect(Object.isFrozen(parsed?.items[0])).toBe(true);
    expect(parsed?.items[0]).toMatchObject({
      id: "claude-default",
      provider: "claude",
      available: true,
      status: "ready",
    });
  });

  it("strips unknown sensitive fields from catalog objects", () => {
    const injected = {
      ...catalogPayload("codex", "ready"),
      token: "secret-token",
      apiKey: "secret-key",
      rawStdout: "leaked-output",
    };
    const parsed = parseCatalogResponse({ items: [injected] });
    const view = parsed?.items[0] as unknown as Record<string, unknown>;
    expect(Object.keys(view).includes("token")).toBe(false);
    expect(JSON.stringify(view)).not.toContain("secret");
    expect(JSON.stringify(view)).not.toContain("apiKey");
    expect(JSON.stringify(view)).not.toContain("rawStdout");
  });

  it("ignores malformed catalog entries and returns null for non-object payloads", () => {
    const parsed = parseCatalogResponse({
      items: [
        null,
        "bad",
        { ...catalogPayload("claude", "ready"), provider: "other" },
        catalogPayload("antigravity", "not_installed"),
      ],
    });
    expect(parsed?.items).toHaveLength(1);
    expect(parsed?.items[0]?.provider).toBe("antigravity");
    expect(parseCatalogResponse(undefined)).toBeNull();
    expect(parseCatalogResponse({ items: null })).toBeNull();
  });

  it("falls back to the subscription badge when the wire value is invalid", () => {
    const availability = parseAvailabilityResponse({
      providers: [{ ...availabilityPayload("claude", "ready"), subscriptionBadgeZh: 123 }],
    });
    const catalog = parseCatalogResponse({
      items: [{ ...catalogPayload("claude", "ready"), subscriptionBadgeZh: "" }],
    });
    expect(availability?.providers[0]?.subscriptionBadgeZh).toBe(EXTERNAL_SUBSCRIPTION_BADGE_ZH);
    expect(catalog?.items[0]?.subscriptionBadgeZh).toBe(EXTERNAL_SUBSCRIPTION_BADGE_ZH);
  });
});

describe("availability-client formatting", () => {
  it("formats all four statuses in Chinese", () => {
    expect(formatProviderStatusZh("ready")).toBe("已就绪");
    expect(formatProviderStatusZh("not_installed")).toBe("未安装");
    expect(formatProviderStatusZh("not_logged_in")).toBe("未登录");
    expect(formatProviderStatusZh("unknown")).toBe("状态未知");
  });

  it("describes ready availability rows as selectable without a hint", () => {
    const action = describeProviderActionZh(availabilityPayload("claude", "ready"));
    expect(action).toEqual({
      statusLabelZh: "已就绪",
      badgeZh: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
      hintZh: null,
      selectable: true,
    });
  });

  it("describes not-installed availability rows with install guidance", () => {
    const action = describeProviderActionZh(availabilityPayload("codex", "not_installed"));
    expect(action.statusLabelZh).toBe("未安装");
    expect(action.hintZh).toBe("请安装");
    expect(action.selectable).toBe(false);
  });

  it("describes not-logged-in availability rows with login guidance", () => {
    const action = describeProviderActionZh(availabilityPayload("antigravity", "not_logged_in"));
    expect(action.statusLabelZh).toBe("未登录");
    expect(action.hintZh).toBe("请登录");
    expect(action.selectable).toBe(false);
  });

  it("describes unknown availability rows as unselectable", () => {
    const action = describeProviderActionZh(availabilityPayload("claude", "unknown"));
    expect(action.statusLabelZh).toBe("状态未知");
    expect(action.hintZh).toBeNull();
    expect(action.selectable).toBe(false);
  });

  it("falls back to generic install and login guidance when fields are missing", () => {
    const install = describeProviderActionZh({
      ...catalogPayload("claude", "not_installed"),
      guidanceZh: null,
    });
    const login = describeProviderActionZh({
      ...catalogPayload("claude", "not_logged_in"),
      guidanceZh: null,
    });
    expect(install.hintZh).toContain("安装");
    expect(login.hintZh).toContain("登录");
    expect(install.selectable).toBe(false);
    expect(login.selectable).toBe(false);
  });

  it("describes catalog rows for all four statuses", () => {
    for (const status of STATUSES) {
      const action = describeProviderActionZh(catalogPayload("codex", status));
      expect(action.statusLabelZh).toBe(formatProviderStatusZh(status));
      expect(action.badgeZh).toBe(EXTERNAL_SUBSCRIPTION_BADGE_ZH);
      expect(action.selectable).toBe(status === "ready");
    }
    expect(describeProviderActionZh(catalogPayload("codex", "unknown")).hintZh).toBe("稍后重试");
    expect(describeProviderActionZh(catalogPayload("codex", "ready")).hintZh).toBeNull();
  });
});

describe("createAgentsBridgeAvailabilityClient - availability", () => {
  it("fetches and parses the full availability response using method and default timeout", async () => {
    const { rpc, calls } = makeRpc(() => allAvailabilityPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const result = await client.getAvailability();
    expect(result.providers).toHaveLength(3);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      method: "agents.bridge.availability",
      params: {},
      timeoutMs: 10_000,
    });
  });

  it("passes provider and per-request timeout overrides to the transport", async () => {
    const { rpc, calls } = makeRpc(() => ({
      provider: availabilityPayload("codex", "ready"),
      providers: [availabilityPayload("codex", "ready")],
    }));
    const client = createAgentsBridgeAvailabilityClient({ rpc, timeoutMs: 4_000 });
    const result = await client.getAvailability({ provider: "codex", timeoutMs: 2_000 });
    expect(result.provider?.provider).toBe("codex");
    expect(result.providers).toHaveLength(1);
    expect(calls[0]?.params).toEqual({ provider: "codex", timeoutMs: 2_000 });
    expect(calls[0]?.timeoutMs).toBe(2_000);
  });

  it("strips sensitive fields from a live availability response", async () => {
    const { rpc } = makeRpc(() => ({
      providers: [
        {
          ...availabilityPayload("claude", "ready"),
          token: "leak-token",
          apiKey: "leak-key",
          rawStdout: "leak-raw",
        },
      ],
    }));
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const result = await client.getAvailability();
    expect(JSON.stringify(result)).not.toContain("leak-token");
    expect(JSON.stringify(result)).not.toContain("leak-key");
    expect(JSON.stringify(result)).not.toContain("leak-raw");
  });

  it("serves repeated full availability calls from the TTL cache", async () => {
    const { rpc, calls } = makeRpc(() => allAvailabilityPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const first = await client.getAvailability();
    const second = await client.getAvailability();
    expect(second).toBe(first);
    expect(calls).toHaveLength(1);
  });

  it("refetches availability after the TTL expires", async () => {
    const clock = makeClock();
    let counter = 0;
    const { rpc, calls } = makeRpc(() => {
      counter += 1;
      return { providers: [{ ...availabilityPayload("claude", "ready"), checkedAt: counter }] };
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc, now: clock.now, cacheTtlMs: 1_000 });
    const first = await client.getAvailability();
    clock.advance(1_001);
    const second = await client.getAvailability();
    expect(calls).toHaveLength(2);
    expect(second.providers[0]?.checkedAt).not.toBe(first.providers[0]?.checkedAt);
  });

  it("bypasses the cache with forceRefresh", async () => {
    const { rpc, calls } = makeRpc(() => allAvailabilityPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await client.getAvailability();
    await client.getAvailability({ forceRefresh: true });
    expect(calls).toHaveLength(2);
  });

  it("does not cache when cacheTtlMs is zero", async () => {
    const { rpc, calls } = makeRpc(() => allAvailabilityPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc, cacheTtlMs: 0 });
    await client.getAvailability();
    await client.getAvailability();
    expect(calls).toHaveLength(2);
  });

  it("clears availability cache on invalidate", async () => {
    const { rpc, calls } = makeRpc(() => allAvailabilityPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await client.getAvailability();
    client.invalidate();
    await client.getAvailability();
    expect(calls).toHaveLength(2);
  });

  it("reuses a fresh full availability cache for a single provider query", async () => {
    const { rpc, calls } = makeRpc(() => allAvailabilityPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await client.getAvailability();
    const single = await client.getAvailability({ provider: "antigravity" });
    expect(calls).toHaveLength(1);
    expect(single.provider?.provider).toBe("antigravity");
    expect(single.providers).toHaveLength(1);
  });

  it("does not reuse a stale full cache for a single provider query", async () => {
    const clock = makeClock();
    const { rpc, calls } = makeRpc(() => allAvailabilityPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc, now: clock.now, cacheTtlMs: 10 });
    await client.getAvailability();
    clock.advance(11);
    await client.getAvailability({ provider: "claude" });
    expect(calls).toHaveLength(2);
  });

  it("coalesces concurrent identical availability requests into one RPC", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { rpc, calls } = makeRpc(async () => {
      await gate;
      return allAvailabilityPayload();
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const first = client.getAvailability();
    const second = client.getAvailability();
    expect(calls).toHaveLength(1);
    release?.();
    const results = await Promise.all([first, second]);
    expect(results[0]).toBe(results[1]);
  });

  it("clears in-flight state and does not cache failures", async () => {
    let attempts = 0;
    const { rpc, calls } = makeRpc(() => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("boom");
      }
      return allAvailabilityPayload();
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await expect(client.getAvailability()).rejects.toBeInstanceOf(AvailabilityClientError);
    const result = await client.getAvailability();
    expect(result.providers).toHaveLength(3);
    expect(calls).toHaveLength(2);
  });

  it("returns a friendly error for an invalid availability payload", async () => {
    const { rpc } = makeRpc(() => ({ nope: true }));
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await expect(client.getAvailability()).rejects.toMatchObject({
      reason: "invalid_payload",
      messageZh: "外部引擎状态数据格式异常，请稍后重试",
    });
  });
});

describe("createAgentsBridgeAvailabilityClient - catalog", () => {
  it("fetches and parses the full catalog response", async () => {
    const { rpc, calls } = makeRpc(() => allCatalogPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const result = await client.getCatalog();
    expect(result.items).toHaveLength(3);
    expect(calls[0]?.method).toBe("agents.bridge.catalog");
    expect(calls[0]?.params).toEqual({});
  });

  it("fetches a single provider catalog with timeout override", async () => {
    const { rpc, calls } = makeRpc(() => ({ items: [catalogPayload("claude", "ready")] }));
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const result = await client.getCatalog({ provider: "claude", timeoutMs: 777 });
    expect(result.items).toHaveLength(1);
    expect(calls[0]?.params).toEqual({ provider: "claude", timeoutMs: 777 });
    expect(calls[0]?.timeoutMs).toBe(777);
  });

  it("strips sensitive fields from a live catalog response", async () => {
    const { rpc } = makeRpc(() => ({
      items: [{ ...catalogPayload("codex", "ready"), token: "leak", rawStdout: "leak-raw" }],
    }));
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const result = await client.getCatalog();
    expect(JSON.stringify(result)).not.toContain("leak");
  });

  it("serves repeated catalog calls from the TTL cache", async () => {
    const { rpc, calls } = makeRpc(() => allCatalogPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const first = await client.getCatalog();
    const second = await client.getCatalog();
    expect(second).toBe(first);
    expect(calls).toHaveLength(1);
  });

  it("refetches catalog after TTL expiry", async () => {
    const clock = makeClock();
    let counter = 0;
    const { rpc, calls } = makeRpc(() => {
      counter += 1;
      return { items: [{ ...catalogPayload("claude", "ready"), id: `item-${counter}` }] };
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc, now: clock.now, cacheTtlMs: 50 });
    const first = await client.getCatalog();
    clock.advance(51);
    const second = await client.getCatalog();
    expect(calls).toHaveLength(2);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
  });

  it("bypasses the catalog cache with forceRefresh", async () => {
    const { rpc, calls } = makeRpc(() => allCatalogPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await client.getCatalog();
    await client.getCatalog({ forceRefresh: true });
    expect(calls).toHaveLength(2);
  });

  it("does not cache the catalog when cacheTtlMs is zero", async () => {
    const { rpc, calls } = makeRpc(() => allCatalogPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc, cacheTtlMs: 0 });
    await client.getCatalog();
    await client.getCatalog();
    expect(calls).toHaveLength(2);
  });

  it("clears catalog cache on invalidate", async () => {
    const { rpc, calls } = makeRpc(() => allCatalogPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await client.getCatalog();
    client.invalidate();
    await client.getCatalog();
    expect(calls).toHaveLength(2);
  });

  it("reuses a fresh full catalog cache for a single provider query", async () => {
    const { rpc, calls } = makeRpc(() => allCatalogPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await client.getCatalog();
    const single = await client.getCatalog({ provider: "codex" });
    expect(calls).toHaveLength(1);
    expect(single.items).toHaveLength(1);
    expect(single.items[0]?.provider).toBe("codex");
  });

  it("does not reuse a stale full catalog cache for a single provider query", async () => {
    const clock = makeClock();
    const { rpc, calls } = makeRpc(() => allCatalogPayload());
    const client = createAgentsBridgeAvailabilityClient({ rpc, now: clock.now, cacheTtlMs: 10 });
    await client.getCatalog();
    clock.advance(11);
    await client.getCatalog({ provider: "claude" });
    expect(calls).toHaveLength(2);
  });

  it("coalesces concurrent identical catalog requests into one RPC", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { rpc, calls } = makeRpc(async () => {
      await gate;
      return allCatalogPayload();
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    const first = client.getCatalog();
    const second = client.getCatalog();
    expect(calls).toHaveLength(1);
    release?.();
    const results = await Promise.all([first, second]);
    expect(results[0]).toBe(results[1]);
  });

  it("clears catalog in-flight state and does not cache failures", async () => {
    let attempts = 0;
    const { rpc, calls } = makeRpc(() => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("boom");
      }
      return allCatalogPayload();
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await expect(client.getCatalog()).rejects.toBeInstanceOf(AvailabilityClientError);
    const result = await client.getCatalog();
    expect(result.items).toHaveLength(3);
    expect(calls).toHaveLength(2);
  });

  it("returns a friendly error for an invalid catalog payload", async () => {
    const { rpc } = makeRpc(() => ({ items: "wrong" }));
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await expect(client.getCatalog()).rejects.toMatchObject({
      reason: "invalid_payload",
      messageZh: "外部引擎状态数据格式异常，请稍后重试",
    });
  });
});

describe("createAgentsBridgeAvailabilityClient - error classification", () => {
  it.each([
    new Error("Unknown method: agents.bridge.availability"),
    new Error("Method not found"),
    new Error("not implemented"),
    new Error("unsupported by this kernel"),
    { code: "METHOD_NOT_FOUND", message: "no such method" },
  ])("classifies %s as unsupported with a Chinese-only message", async (error) => {
    const { rpc } = makeRpc(() => {
      throw error;
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    try {
      await client.getAvailability();
      throw new Error("expected rejection");
    } catch (caught) {
      expect(caught).toBeInstanceOf(AvailabilityClientError);
      const failure = caught as AvailabilityClientError;
      expect(failure.reason).toBe("unsupported");
      expect(failure.messageZh).toBe("当前内核版本暂不支持外部引擎探测接口");
      expect(failure.messageZh).not.toMatch(/[A-Za-z]/);
    }
  });

  it("classifies generic transport errors as error with a Chinese-only message", async () => {
    const { rpc } = makeRpc(() => {
      throw new Error("ECONNRESET: socket hang up");
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    try {
      await client.getCatalog();
      throw new Error("expected rejection");
    } catch (caught) {
      const failure = caught as AvailabilityClientError;
      expect(failure.reason).toBe("error");
      expect(failure.messageZh).toBe("暂时无法检查外部引擎状态，请稍后重试");
      expect(failure.messageZh).not.toMatch(/[A-Za-z]/);
    }
  });

  it("classifies a failing payload as invalid_payload with a Chinese-only message", async () => {
    const { rpc } = makeRpc(() => 42);
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    try {
      await client.getCatalog();
      throw new Error("expected rejection");
    } catch (caught) {
      const failure = caught as AvailabilityClientError;
      expect(failure.reason).toBe("invalid_payload");
      expect(failure.messageZh).not.toMatch(/[A-Za-z]/);
    }
  });

  it("does not cache an unsupported-method failure", async () => {
    let attempts = 0;
    const { rpc, calls } = makeRpc(() => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("Unknown method");
      }
      return allAvailabilityPayload();
    });
    const client = createAgentsBridgeAvailabilityClient({ rpc });
    await expect(client.getAvailability()).rejects.toMatchObject({ reason: "unsupported" });
    const recovered = await client.getAvailability();
    expect(recovered.providers).toHaveLength(3);
    expect(calls).toHaveLength(2);
  });
});

describe("availability-client source red lines", () => {
  it("has no browser globals, node imports, brand names, or credential fields", async () => {
    const source = await readFile(
      "src/lib/agents-bridge-availability/availability-client.ts",
      "utf8",
    );
    expect(source).not.toMatch(/\bwindow\b/);
    expect(source).not.toMatch(/\bdocument\b/);
    expect(source).not.toMatch(/\bglobalThis\b/);
    expect(source).not.toMatch(/from\s+["']node:/);
    expect(source.toLowerCase()).not.toMatch(/openclaw|pinkie|laolao|t3code/);
    expect(source).not.toMatch(/\btoken\s*[:=]/);
    expect(source).not.toMatch(/\bapiKey\s*[:=]/);
    expect(source).not.toMatch(/\bcookie\s*[:=]/);
    expect(source).not.toMatch(/\bsecret\s*[:=]/);
  });

  it("only whitelists the three required engine ids", () => {
    const source = EXTERNAL_AGENT_PROVIDERS.join(",");
    expect(source).toBe("claude,codex,antigravity");
  });
});
