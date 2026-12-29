/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommunityPluginsCard,
  openCommunityMarket,
  takeCommunityMarketRequest,
} from "./settings-card.ts";

/** 网关：保存的配置就是下次读到的状态。 */
function gateway({ enabled = false, failApply = false } = {}) {
  let config: Record<string, unknown> = { gateway: { port: 1 }, communityPlugins: { enabled } };
  const request = vi.fn(async (name: string, params?: Record<string, unknown>) => {
    if (name === "config.get") {
      return { config, hash: "h1" };
    }
    if (name === "config.apply") {
      if (failApply) {
        throw new Error("denied");
      }
      config = JSON.parse(String(params?.raw)) as Record<string, unknown>;
      return { ok: true };
    }
    return config.communityPlugins;
  });
  return { request, config: () => config };
}

function mountCard(request: (name: string) => Promise<unknown>, openMarket = vi.fn()) {
  const card = createCommunityPluginsCard({ doc: document, request, openMarket });
  card.mount(document.body);
  const root = document.querySelector("#pinkie-community-plugins")!;
  return { card, root, toggle: root.querySelector<HTMLButtonElement>("[role=switch]")! };
}

describe("compatible plugins settings card", () => {
  afterEach(() => {
    document.body.replaceChildren();
    takeCommunityMarketRequest();
  });

  it("starts off and saves only this switch when the user turns it on", async () => {
    const { request, config } = gateway();
    const { root, toggle } = mountCard(request);
    await vi.waitFor(() => expect(toggle.disabled).toBe(false));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(request).not.toHaveBeenCalledWith("config.apply", expect.anything());
    toggle.click();
    await vi.waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(config()).toEqual({ gateway: { port: 1 }, communityPlugins: { enabled: true } });
    expect(root.textContent).toContain("已启用");
  });

  it("goes back to off when saving fails", async () => {
    const { request } = gateway({ failApply: true });
    const { root, toggle } = mountCard(request);
    await vi.waitFor(() => expect(toggle.disabled).toBe(false));
    toggle.click();
    await vi.waitFor(() => expect(root.textContent).toContain("没有保存成功"));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.disabled).toBe(false);
  });

  it("opens the market section of the skills page once", () => {
    const navigate = vi.fn();
    const settings = Object.assign(document.createElement("div"), { id: "laolao-user-settings" });
    document.body.append(
      settings,
      Object.assign(document.createElement("openclaw-app-shell"), { context: { navigate } }),
    );
    openCommunityMarket(window);
    expect(navigate).toHaveBeenCalledWith("skills");
    expect(settings.hidden).toBe(true);
    expect(takeCommunityMarketRequest()).toBe(true);
    expect(takeCommunityMarketRequest()).toBe(false);
  });
});
