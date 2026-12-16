// K6-18 settings family: pure security / config rules ported from the 1636-line
// laolao-settings-user.js settings page.
import { describe, expect, it } from "vitest";
import {
  authMode,
  configFromSnapshot,
  configuredModelValue,
  fastModeChanges,
  fastModeValue,
  guardPresentation,
  guardTime,
  hasExternalAddress,
  hasScopedToolOverrides,
  hostIsOutsideThisComputer,
  matchingPreset,
  permissionValues,
  presetChanges,
  remoteAccessEnabled,
  resultNeedsRestart,
  thinkingChanges,
  thinkingValue,
  tokenCount,
} from "./user-settings-rules.ts";

describe("snapshot and permission values", () => {
  it("picks the first object-shaped config source", () => {
    expect(configFromSnapshot({ sourceConfig: { tools: {} }, resolved: {} })).toEqual({
      tools: {},
    });
    expect(configFromSnapshot({ resolved: { browser: {} } })).toEqual({ browser: {} });
    expect(configFromSnapshot(null)).toBeNull();
  });

  it("defaults profile / exec security / browser from the config", () => {
    expect(permissionValues({})).toEqual({
      profile: "full",
      execSecurity: "allowlist",
      browserEnabled: true,
    });
    expect(
      permissionValues({
        tools: { profile: " minimal ", exec: { security: "deny" } },
        browser: { enabled: false },
      }),
    ).toEqual({ profile: "minimal", execSecurity: "deny", browserEnabled: false });
  });
});

describe("preset matching", () => {
  it("matches an exact preset and returns null for scoped overrides", () => {
    expect(
      matchingPreset({
        tools: { profile: "full", exec: { security: "full" } },
        browser: { enabled: true },
      }),
    ).toBe("open");
    expect(
      matchingPreset({
        tools: { profile: "full", exec: { security: "full" }, allow: ["x"] },
        browser: { enabled: true },
      }),
    ).toBeNull();
    expect(
      matchingPreset({
        tools: { profile: "full", exec: { security: "full" } },
        agents: { defaults: { tools: { alsoAllow: ["custom"] } } },
      }),
    ).toBeNull();
  });

  it("does not count the child-session allowlist at the base profile as an override", () => {
    expect(
      hasScopedToolOverrides({
        tools: { profile: "minimal", alsoAllow: ["pinkie_session_start"] },
      }),
    ).toBe(false);
    expect(
      hasScopedToolOverrides({ tools: { profile: "minimal", alsoAllow: ["other_tool"] } }),
    ).toBe(true);
  });

  it("builds patch entries and merges the preset allowlist without duplicates", () => {
    const changes = presetChanges("chat", { tools: { alsoAllow: ["pinkie_session_start"] } });
    expect(changes[0]).toEqual([["tools", "profile"], "minimal"]);
    const also = changes.find(([path]) => path.join(".") === "tools.alsoAllow");
    // The chat preset adds all child-session tools; the existing one is already
    // present, so Set() keeps six unique entries, not seven.
    const allow = also?.[1] as string[];
    expect(allow).toHaveLength(6);
    expect(allow[0]).toBe("pinkie_session_start");
    // An explicit `allow` list suppresses alsoAllow entirely.
    expect(
      presetChanges("chat", { tools: { allow: ["x"] } }).some(
        ([p]) => p.join(".") === "tools.alsoAllow",
      ),
    ).toBe(false);
  });
});

describe("thinking and fast mode", () => {
  it("reads and patches the legacy + current keys", () => {
    expect(thinkingValue({ agents: { defaults: { thinkingLevel: "high" } } })).toBe("high");
    expect(thinkingValue({})).toBe("off");
    expect(thinkingChanges("low", { agents: { defaults: { thinkingLevel: "high" } } })).toEqual([
      [["agents", "defaults", "thinkingDefault"], "low"],
      [["agents", "defaults", "thinkingLevel"], undefined],
    ]);
    expect(fastModeValue({ agents: { defaults: { params: { fastMode: true } } } })).toBe("true");
    expect(fastModeValue({})).toBe("false");
    expect(fastModeChanges("auto", { agents: { defaults: { fastMode: false } } })).toHaveLength(2);
  });
});

describe("remote exposure", () => {
  it("treats loopback / .localhost as local", () => {
    expect(hostIsOutsideThisComputer("127.0.0.1")).toBe(false);
    expect(hostIsOutsideThisComputer("[::1]")).toBe(false);
    expect(hostIsOutsideThisComputer("api.example.com")).toBe(true);
    expect(hasExternalAddress("http://localhost:8080")).toBe(false);
    expect(hasExternalAddress("https://example.com")).toBe(true);
  });

  it("detects funnel / lan / custom host / remote url / page host", () => {
    expect(remoteAccessEnabled({ gateway: { tailscale: { mode: "funnel" } } })).toBe(true);
    expect(remoteAccessEnabled({ gateway: { bind: "lan" } })).toBe(true);
    expect(remoteAccessEnabled({ gateway: { bind: "custom", customBindHost: "0.0.0.0" } })).toBe(
      true,
    );
    expect(remoteAccessEnabled({ gateway: { remote: { url: "https://example.com" } } })).toBe(true);
    expect(remoteAccessEnabled({}, "example.com")).toBe(true);
    expect(remoteAccessEnabled({ gateway: { bind: "loopback" } }, "localhost")).toBe(false);
  });

  it("derives the auth mode without ever returning a secret", () => {
    expect(authMode({ gateway: { auth: { mode: " Trusted-Proxy " } } })).toBe("trusted-proxy");
    expect(authMode({ gateway: { auth: { password: "x" } } })).toBe("password");
    expect(authMode({ gateway: { auth: { token: "x" } } })).toBe("token");
    expect(authMode({})).toBe("none");
  });
});

describe("guard presentation", () => {
  it("formats times and the main guard states", () => {
    expect(guardTime("bad")).toBe("");
    expect(guardTime(new Date(2026, 0, 2, 3, 4).getTime())).toBe("1月2日 03:04");
    expect(guardPresentation(null).label).toBe("暂不可用");
    expect(guardPresentation({ enabled: false }).tone).toBe("dev");
    expect(guardPresentation({ enabled: true, nonOfficial: true }).tone).toBe("warn");
    expect(guardPresentation({ enabled: true }).label).toBe("官方正式版 · 设定受保护");
    expect(guardPresentation({ enabled: true, modified: true }).label).toBe(
      "官方正式版 · 设定已被改动",
    );
    expect(
      guardPresentation({ enabled: true, modified: true, strikesIn24h: 1, strikeLimit: 3 }).detail,
    ).toContain("1/3");
  });
});

describe("misc formatting", () => {
  it("extracts model values and restart flags", () => {
    expect(configuredModelValue({ agents: { defaults: { model: "gpt-x" } } })).toBe("gpt-x");
    expect(configuredModelValue({ agents: { defaults: { model: { primary: "p1" } } } })).toBe("p1");
    expect(configuredModelValue({})).toBe("");
    expect(resultNeedsRestart({ restart: { pending: true } })).toBe(true);
    expect(resultNeedsRestart({})).toBe(false);
    expect(tokenCount(1_500_000)).toBe("1.5M");
    expect(tokenCount(1000)).toBe("1K");
    expect(tokenCount("nope")).toBe("—");
  });
});

describe("preset round trip (17a Quick settings row)", () => {
  it("turns a custom config into the chosen preset", () => {
    const config = {
      tools: { profile: "full", exec: { security: "allowlist" } },
      browser: { enabled: false },
    };
    expect(matchingPreset(config)).toBeNull();
    for (const id of ["chat", "work", "open"] as const) {
      const next = structuredClone(config) as Record<string, unknown>;
      for (const [path, value] of presetChanges(id, config)) {
        let node = next;
        for (const key of path.slice(0, -1)) {
          node[key] ??= {};
          node = node[key] as Record<string, unknown>;
        }
        node[path.at(-1) as string] = value;
      }
      expect(matchingPreset(next)).toBe(id);
    }
  });
});
