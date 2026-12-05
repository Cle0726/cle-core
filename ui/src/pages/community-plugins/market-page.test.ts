/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { communityPluginClient } from "./client.ts";
import { installedResult, marketResults, previewResult, sample } from "./fixtures.ts";
import { CommunityMarket } from "./market-page.ts";

async function settled(element: CommunityMarket) {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await element.updateComplete;
}
function button(element: HTMLElement, name: string): HTMLButtonElement {
  const result = [...element.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === name,
  );
  if (!result) {
    throw new Error(`Missing button: ${name}`);
  }
  return result;
}
afterEach(() => document.body.replaceChildren());
describe("community plugin market", () => {
  it("previews permissions, confirms installation and manages installed tools", async () => {
    let current = { ...installedResult };
    const request = vi.fn(async (method: string) => {
      if (method === "communityPlugins.market.search") {
        return { results: marketResults };
      }
      if (method === "communityPlugins.preview") {
        return previewResult;
      }
      if (method === "communityPlugins.list") {
        return { plugins: [current] };
      }
      if (method === "communityPlugins.setEnabled") {
        current = { ...current, enabled: false };
      }
      return {};
    });
    const element = new CommunityMarket();
    element.client = { request } as unknown as GatewayBrowserClient;
    document.body.append(element);
    await settled(element);
    expect(element.textContent).toContain("界面插件不支持");
    const cards = element.querySelectorAll("article");
    expect(cards[0].querySelector(".pill--ok")?.textContent).toBe("兼容");
    expect(cards[1].querySelector(".pill--danger")?.textContent).toBe("不支持");
    expect(cards[1].querySelector("button")?.disabled).toBe(true);
    expect(element.querySelector(".agent-tab.active")?.textContent?.trim()).toBe("市场");
    button(element, "详情").click();
    await settled(element);
    expect(element.textContent).toContain("index.js");
    expect(element.textContent).toContain("network");
    expect(element.querySelector(".community-market__list code")?.textContent).toBe("abc123");
    expect(element.querySelector(".community-market__permissions strong")?.textContent).toBe(
      "network",
    );
    expect(request).not.toHaveBeenCalledWith("communityPlugins.confirm", expect.anything());
    button(element, "确认安装").click();
    await settled(element);
    expect(request).toHaveBeenCalledWith("communityPlugins.confirm", {
      token: "preview-token",
      acceptedPermissions: ["network"],
    });
    expect(element.textContent).toContain("sample.search");
    expect(element.querySelector(".pill--ok")?.textContent).toBe("已启用");
    expect(element.querySelectorAll(".community-market__list li")).toHaveLength(1);
    expect(
      [...element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].every(
        (input) => !input.checked,
      ),
    ).toBe(true);
    const mode = element.querySelector<HTMLInputElement>('input[role="switch"]');
    expect(mode?.classList.contains("skill-toggle")).toBe(true);
    mode?.click();
    await settled(element);
    expect(request).toHaveBeenCalledWith("communityPlugins.setAgentAccess", {
      id: "sample",
      agentId: "unrestricted",
      allowed: true,
    });
    button(element, "停用").click();
    await settled(element);
    expect(request).toHaveBeenCalledWith("communityPlugins.setEnabled", {
      id: "sample",
      enabled: false,
    });
    expect(element.textContent).toContain("已停用");
    button(element, "卸载").click();
    await settled(element);
    expect(request).not.toHaveBeenCalledWith("communityPlugins.remove", expect.anything());
    button(element, "确认卸载").click();
    await settled(element);
    expect(request).toHaveBeenCalledWith("communityPlugins.remove", { id: "sample" });
  });
  it("refuses confirmation when the preview has no tool list", async () => {
    const { tools: _tools, ...withoutTools } = previewResult;
    const request = vi.fn().mockResolvedValue(withoutTools);
    const api = communityPluginClient({ request });
    await expect(api.preview(sample)).rejects.toThrow("Preview tool list unavailable");
    expect(request).toHaveBeenCalledWith("communityPlugins.preview", { sourceSpec: sample.source });
    expect(request).not.toHaveBeenCalledWith("communityPlugins.confirm", expect.anything());
  });
  it("shows a short error without disclosing gateway details", async () => {
    const element = new CommunityMarket();
    element.client = {
      request: vi.fn().mockRejectedValue(new Error("private detail")),
    } as unknown as GatewayBrowserClient;
    document.body.append(element);
    await settled(element);
    expect(element.textContent).toContain("操作失败，请重试");
    expect(element.textContent).not.toContain("private detail");
  });
});
