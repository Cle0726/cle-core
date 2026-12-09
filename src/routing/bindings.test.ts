// Routing binding tests cover bound account listing and default-agent account resolution.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import {
  buildChannelAccountBindings,
  listBindings,
  listBoundAccountIds,
  resolveDefaultAgentBoundAccountId,
  resolvePreferredAccountId,
} from "./bindings.js";

function makeConfig(bindings: unknown[], agents?: unknown[]): OpenClawConfig {
  return {
    bindings,
    ...(agents ? { agents: { list: agents } } : {}),
  } as unknown as OpenClawConfig;
}

const route = (agentId: string, channel: string, accountId?: string) => ({
  agentId,
  match: { channel, ...(accountId === undefined ? {} : { accountId }) },
});

describe("listBindings", () => {
  it("returns route bindings and drops ACP bindings", () => {
    const cfg = makeConfig([
      route("main", "chan-a", "one"),
      { type: "acp", agentId: "main", match: { channel: "chan-a" } },
      { type: "route", agentId: "x", match: { channel: "chan-b", accountId: "two" } },
    ]);
    expect(listBindings(cfg)).toHaveLength(2);
  });

  it("returns empty when bindings is missing", () => {
    expect(listBindings({} as OpenClawConfig)).toEqual([]);
  });
});

describe("listBoundAccountIds", () => {
  it("returns sorted unique account ids for the channel", () => {
    const cfg = makeConfig([
      route("a", "chan-a", "zeta"),
      route("b", "chan-a", "alpha"),
      route("c", "chan-a", "zeta"),
      route("d", "chan-b", "other"),
    ]);
    expect(listBoundAccountIds(cfg, "chan-a")).toEqual(["alpha", "zeta"]);
  });

  it("skips wildcard and missing account ids", () => {
    const cfg = makeConfig([route("a", "chan-a", "*"), route("b", "chan-a")]);
    expect(listBoundAccountIds(cfg, "chan-a")).toEqual([]);
  });

  it("returns empty for a blank channel id", () => {
    const cfg = makeConfig([route("a", "chan-a", "one")]);
    expect(listBoundAccountIds(cfg, "  ")).toEqual([]);
  });
});

describe("resolveDefaultAgentBoundAccountId", () => {
  it("returns the first account bound to the default agent", () => {
    const cfg = makeConfig(
      [
        route("other", "chan-a", "x"),
        route("main", "chan-a", "first"),
        route("main", "chan-a", "second"),
      ],
      [{ id: "main", default: true }, { id: "other" }],
    );
    expect(resolveDefaultAgentBoundAccountId(cfg, "chan-a")).toBe("first");
  });

  it("follows the configured default agent", () => {
    const cfg = makeConfig(
      [route("main", "chan-a", "m"), route("other", "chan-a", "o")],
      [{ id: "main" }, { id: "other", default: true }],
    );
    expect(resolveDefaultAgentBoundAccountId(cfg, "chan-a")).toBe("o");
  });

  it("returns null when nothing matches or the channel is blank", () => {
    const cfg = makeConfig([route("other", "chan-a", "x")], [{ id: "main", default: true }]);
    expect(resolveDefaultAgentBoundAccountId(cfg, "chan-a")).toBeNull();
    expect(resolveDefaultAgentBoundAccountId(cfg, "")).toBeNull();
  });
});

describe("buildChannelAccountBindings", () => {
  it("groups accounts by channel then agent without duplicates", () => {
    const cfg = makeConfig([
      route("main", "chan-a", "one"),
      route("main", "chan-a", "two"),
      route("main", "chan-a", "one"),
      route("other", "chan-a", "three"),
      route("main", "chan-b", "four"),
      route("main", "chan-b", "*"),
    ]);
    const map = buildChannelAccountBindings(cfg);
    expect(map.get("chan-a")?.get("main")).toEqual(["one", "two"]);
    expect(map.get("chan-a")?.get("other")).toEqual(["three"]);
    expect(map.get("chan-b")?.get("main")).toEqual(["four"]);
  });

  it("returns an empty map without bindings", () => {
    expect(buildChannelAccountBindings({} as OpenClawConfig).size).toBe(0);
  });
});

describe("resolvePreferredAccountId", () => {
  it("prefers the first bound account", () => {
    expect(
      resolvePreferredAccountId({
        accountIds: ["a", "b"],
        defaultAccountId: "a",
        boundAccounts: ["b", "a"],
      }),
    ).toBe("b");
  });

  it("falls back to the default account", () => {
    expect(
      resolvePreferredAccountId({ accountIds: ["a"], defaultAccountId: "a", boundAccounts: [] }),
    ).toBe("a");
  });
});
