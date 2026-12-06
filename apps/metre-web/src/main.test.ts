// K8-3 core wiring test for main.ts's own new logic.
//
// bootstrap() itself touches fetch/WebSocket/document and is exercised by
// the e2e harness, not here. This file covers the pure, easy-to-get-
// silently-wrong logic main.ts adds:
// - `resolveScenarioThemeOverride`, which decides how a §5.3 scenario query
//   string is merged with the user's persisted theme/contrast/motion
//   settings.
// - `mapScenarioConnectionState` / `mapScenarioSessions`, which translate
//   a loaded scenario snapshot's own `AppConnectionState`/
//   `AppSessionSummary[]` shapes (testing/scenario-app-model.ts) onto the
//   real `GatewayConnectionState`/`SessionRow[]` shapes `metre-app.ts`
//   actually renders, for the scenario-mode bootstrap branch
//   (`bootstrapScenario`).
//
// `parseScenarioQuery` (testing/scenario-loader.ts) always resolves
// `theme`/`reducedMotion`/`highContrast` to a concrete value (e.g.
// "day"/false/false) even when the corresponding query param is entirely
// absent -- those are production defaults, not an "unset" sentinel. The
// risk this file pins down: naively forwarding that result as a
// ScenarioThemeOverride would silently stomp the user's persisted settings
// on every normal, param-less load. Only a param the URL actually names
// must ever reach the override.

import { describe, expect, it } from "vitest";
import {
  mapScenarioConnectionState,
  mapScenarioSessions,
  resolveScenarioThemeOverride,
} from "./main.js";

describe("resolveScenarioThemeOverride", () => {
  it("returns an empty override for a param-less query string -- never stomps persisted settings", () => {
    expect(resolveScenarioThemeOverride("")).toEqual({});
  });

  it("returns an empty override when the query string carries unrelated params only", () => {
    expect(resolveScenarioThemeOverride("?session=abc123")).toEqual({});
  });

  it("forwards only theme when just ?theme= is present", () => {
    expect(resolveScenarioThemeOverride("?theme=night")).toEqual({ theme: "night" });
  });

  it("forwards only reducedMotion when just ?reducedMotion= is present", () => {
    expect(resolveScenarioThemeOverride("?reducedMotion=1")).toEqual({ reducedMotion: true });
  });

  it("forwards only highContrast when just ?highContrast= is present", () => {
    expect(resolveScenarioThemeOverride("?highContrast=1")).toEqual({ highContrast: true });
  });

  it("forwards a falsy-but-present value rather than treating it as absent", () => {
    expect(resolveScenarioThemeOverride("?reducedMotion=0")).toEqual({ reducedMotion: false });
  });

  it("forwards all three together when all three params are present", () => {
    expect(resolveScenarioThemeOverride("?theme=night&reducedMotion=1&highContrast=1")).toEqual({
      theme: "night",
      reducedMotion: true,
      highContrast: true,
    });
  });

  it("returns an empty override when the query string fails to parse (invalid enum value)", () => {
    expect(resolveScenarioThemeOverride("?theme=sunset")).toEqual({});
  });

  it("returns an empty override when an unrelated param is invalid, even if theme is also present", () => {
    // parseScenarioQuery rejects the whole query on the first invalid param
    // (highContrast here), so theme never gets a chance to be forwarded --
    // this pins that documented all-or-nothing parse behavior.
    expect(resolveScenarioThemeOverride("?theme=night&highContrast=maybe")).toEqual({});
  });

  it("accepts a query string without a leading '?', same as parseScenarioQuery", () => {
    expect(resolveScenarioThemeOverride("theme=night")).toEqual({ theme: "night" });
  });
});

describe("mapScenarioConnectionState", () => {
  it("maps 'online' to 'connected'", () => {
    expect(mapScenarioConnectionState("online")).toBe("connected");
  });

  it("maps 'reconnecting' to 'reconnecting'", () => {
    expect(mapScenarioConnectionState("reconnecting")).toBe("reconnecting");
  });

  it("maps 'offline' to 'disconnected' -- mw-offline-recover's own state", () => {
    expect(mapScenarioConnectionState("offline")).toBe("disconnected");
  });
});

describe("mapScenarioSessions", () => {
  it("maps an empty session list to an empty array", () => {
    expect(mapScenarioSessions([])).toEqual([]);
  });

  it("maps key/labelZh onto SessionRow's key/label, dropping statusZh", () => {
    expect(
      mapScenarioSessions([{ key: "session-1", labelZh: "会话一", statusZh: "进行中" }]),
    ).toEqual([{ key: "session-1", label: "会话一" }]);
  });

  it("preserves order and maps multiple sessions independently", () => {
    expect(
      mapScenarioSessions([
        { key: "a", labelZh: "甲", statusZh: "在跑" },
        { key: "b", labelZh: "乙", statusZh: "等你" },
      ]),
    ).toEqual([
      { key: "a", label: "甲" },
      { key: "b", label: "乙" },
    ]);
  });
});
