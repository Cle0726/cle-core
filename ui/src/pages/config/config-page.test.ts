/* @vitest-environment jsdom */

import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";
import type { SystemInfoResult } from "../../../../packages/gateway-protocol/src/index.js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import type { ApplicationGatewaySnapshot } from "../../app/context.ts";
import { install as installSettingsUserBoot } from "../../boot/856-settings-user.ts";
import {
  ConfigPage,
  configSelectionFromSearch,
  legacyUserSettingsLoaded,
  supportsSystemInfo,
} from "./config-page.ts";

describe("configSelectionFromSearch", () => {
  it("opens a valid linked Settings section", () => {
    expect(configSelectionFromSearch("communications", "?section=talk")).toEqual({
      activeSection: "talk",
      activeSubsection: null,
    });
  });

  it("falls back when a linked section does not belong to the page", () => {
    expect(configSelectionFromSearch("communications", "?section=gateway")).toEqual({
      activeSection: "messages",
      activeSubsection: null,
    });
  });
});

describe("supportsSystemInfo", () => {
  it("requires the Gateway to advertise system.info", () => {
    const hello = {
      features: { methods: ["health", "system.info"] },
    } as ApplicationGatewaySnapshot["hello"];
    const unsupportedHello = {
      features: { methods: ["health"] },
    } as ApplicationGatewaySnapshot["hello"];

    expect(supportsSystemInfo(hello)).toBe(true);
    expect(supportsSystemInfo(unsupportedHello)).toBe(false);
    expect(supportsSystemInfo(null)).toBe(false);
  });
});

describe("ConfigPage system info", () => {
  it("clears stale host info when the Gateway disconnects", () => {
    const client = {} as GatewayBrowserClient;
    const snapshot = {
      client,
      connected: false,
      hello: null,
    } as ApplicationGatewaySnapshot;
    const page = new ConfigPage();
    const state = page as unknown as {
      context: { gateway: { snapshot: ApplicationGatewaySnapshot } };
      systemInfo: SystemInfoResult | null;
      systemInfoClient: GatewayBrowserClient | null;
      handleSystemInfoGatewaySnapshot: (snapshot: ApplicationGatewaySnapshot) => void;
    };
    state.context = { gateway: { snapshot } };
    state.systemInfoClient = client;
    state.systemInfo = {} as SystemInfoResult;

    state.handleSystemInfoGatewaySnapshot(snapshot);

    expect(state.systemInfo).toBeNull();
  });
});

describe("legacyUserSettingsLoaded", () => {
  it("reads the legacy settings-user flag without writing it", () => {
    const bare = {};
    expect(legacyUserSettingsLoaded(bare)).toBe(false);
    expect(Object.keys(bare)).toEqual([]);
    expect(legacyUserSettingsLoaded({ __laolaoUserSettingsPageLoaded: true })).toBe(true);
  });
});

describe("settings user boot and config page wiring", () => {
  it("boot re-renders a connected settings page when deferred legacy ownership is known", () => {
    const ready = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const page = new ConfigPage();
    const subscribe = () => () => {};
    const waiter = { subscribe };
    Object.assign(page, {
      context: {
        runtimeConfig: { subscribe, state: { configSnapshot: { hash: "test" }, configSchema: {} } },
        gateway: { subscribe, snapshot: { connected: false, client: null, hello: null } },
        config: waiter,
        overlays: waiter,
        webPush: waiter,
        theme: waiter,
      },
      shouldUpdate: () => false,
    });
    const update = vi.spyOn(page, "requestUpdate");
    try {
      installSettingsUserBoot();
      page.connectedCallback();
      update.mockClear();
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(update).toHaveBeenCalledTimes(1);
    } finally {
      page.disconnectedCallback();
      update.mockRestore();
      ready.mockRestore();
    }
  });

  it("a quick-settings preset click goes through the page to config.get and config.apply", async () => {
    const request = vi.fn(async (method: string, _params: Record<string, unknown>) =>
      method === "config.get" ? { hash: "original", config: {} } : { ok: true },
    );
    const refresh = vi.fn(async () => {});
    const page = new ConfigPage();
    Object.assign(page, {
      context: {
        runtimeConfig: {
          state: {
            connected: true,
            client: { request },
            applySessionKey: "session-a",
            configSnapshot: { hash: "original" },
          },
          refresh,
        },
        gateway: { connection: { gatewayUrl: "ws://localhost" }, snapshot: { hello: null } },
        config: { current: { assistantIdentity: {} } },
      },
    });
    const root = document.createElement("div");
    const view = (
      page as unknown as { renderQuickConfig(value: Record<string, unknown>): TemplateResult }
    ).renderQuickConfig({});
    render(view, root);
    const button = root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="qs-permission-presets"] button',
    )[1];
    expect(button).toBeDefined();
    button!.click();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(request.mock.calls.map(([method]) => method)).toEqual(["config.get", "config.apply"]);
    expect(request.mock.calls[1]?.[1]).toMatchObject({
      baseHash: "original",
      sessionKey: "session-a",
    });
  });
});
