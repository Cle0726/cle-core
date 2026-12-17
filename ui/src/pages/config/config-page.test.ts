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

describe("settings view tabs", () => {
  it("moves focus and selection together in the active copy without intercepting other keys", () => {
    const page = new ConfigPage() as unknown as { renderSettingsModeToggle(): TemplateResult };
    const hosts = [document.createElement("div"), document.createElement("div")];
    document.body.append(...hosts);
    const draw = () => hosts.forEach((host) => render(page.renderSettingsModeToggle(), host));
    try {
      draw();
      const [quick, advanced] = hosts[1].querySelectorAll<HTMLButtonElement>('[role="tab"]');
      const press = (key: string, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        document.activeElement!.dispatchEvent(event);
        draw();
        return event.defaultPrevented;
      };
      const expectActive = (button: HTMLButtonElement) => {
        expect(document.activeElement).toBe(button);
        for (const host of hosts) {
          const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
          expect(tabs.map((tab) => tab.tabIndex)).toEqual(button === quick ? [0, -1] : [-1, 0]);
          expect(tabs.filter((tab) => tab.getAttribute("aria-selected") === "true")).toEqual([
            tabs[button === quick ? 0 : 1],
          ]);
        }
      };
      quick.focus();
      const changed = vi.fn();
      hosts[1].addEventListener("click", changed);
      expect(press("ArrowRight")).toBe(true);
      expectActive(advanced);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(press("ArrowRight")).toBe(true);
      expectActive(quick);
      expect(press("ArrowLeft")).toBe(true);
      expectActive(advanced);
      expect(press("Home")).toBe(true);
      expectActive(quick);
      expect(press("End")).toBe(true);
      expectActive(advanced);
      for (const key of ["Tab", "Enter", " ", "Escape", "ArrowDown", "ArrowUp"]) {
        expect(press(key)).toBe(false);
      }
      for (const init of [
        { isComposing: true },
        { keyCode: 229 },
        { shiftKey: true },
        { ctrlKey: true },
        { altKey: true },
        { metaKey: true },
      ]) {
        expect(press("ArrowLeft", init)).toBe(false);
      }
      advanced.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
      press("Home");
      expectActive(advanced);
      expect(changed).toHaveBeenCalledTimes(5);
    } finally {
      hosts.forEach((host) => host.remove());
    }
  });

  it("restores a hidden selected tab in its visible mirror without stealing focus", () => {
    const page = new ConfigPage();
    const view = page as unknown as { renderSettingsModeToggle(): TemplateResult };
    const header = document.createElement("div");
    const mobile = document.createElement("div");
    page.append(header, mobile);
    render(view.renderSettingsModeToggle(), header);
    render(view.renderSettingsModeToggle(), mobile);
    const tab = header.querySelector<HTMLButtonElement>('[aria-selected="true"]')!;
    const mirror = mobile.querySelector<HTMLButtonElement>('[aria-selected="true"]')!;
    const focus = vi.spyOn(mirror, "focus");
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const visible = [new DOMRect(0, 0, 60, 28)] as unknown as DOMRectList;
    vi.spyOn(mirror, "getClientRects").mockReturnValue(visible);
    const input = document.createElement("input");
    document.body.append(input);
    try {
      tab.dispatchEvent(new FocusEvent("blur"));
      expect(focus).toHaveBeenCalledOnce();
      input.focus();
      tab.dispatchEvent(new FocusEvent("blur"));
      input.blur();
      tab.dispatchEvent(new FocusEvent("blur", { relatedTarget: input }));
      hasFocus.mockReturnValue(false);
      tab.dispatchEvent(new FocusEvent("blur"));
      hasFocus.mockReturnValue(true);
      vi.spyOn(tab, "getClientRects").mockReturnValue(visible);
      tab.dispatchEvent(new FocusEvent("blur"));
      expect(focus).toHaveBeenCalledOnce();
    } finally {
      input.remove();
      hasFocus.mockRestore();
    }
  });
});
