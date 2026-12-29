/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GatewayRequestError, type GatewayBrowserClient } from "../../api/gateway.ts";
import { communityPluginClient } from "./client.ts";
import { installedResult, marketResults, previewResult, sample } from "./fixtures.ts";
import type { CommunityMarket } from "./market-page.ts";
import "./market-page.ts";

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
    const codes = ["network", "exec", "filesystem", "credentials", "future.permission"];
    let current = { ...installedResult };
    const request = vi.fn(async (method: string) => {
      if (method === "communityPlugins.status") {
        return { enabled: true };
      }
      if (method === "communityPlugins.market.search") {
        return { results: marketResults };
      }
      if (method === "communityPlugins.preview") {
        return { ...previewResult, requiredPermissions: codes };
      }
      if (method === "communityPlugins.list") {
        return { plugins: [current] };
      }
      if (method === "communityPlugins.setEnabled") {
        current = { ...current, enabled: false };
      }
      return {};
    });
    const element = document.createElement("openclaw-community-market") as CommunityMarket;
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
    expect(element.querySelector(".community-market__list code")?.textContent).toBe("abc123");
    const permissions = [
      ...element.querySelectorAll<HTMLElement>(".community-market__permissions strong"),
    ];
    expect(permissions.map((item) => item.textContent)).toEqual([
      "联网",
      "执行命令 / 启动其他程序",
      "读写你电脑上的文件",
      "读取或保存凭据（API 密钥、令牌、环境变量）",
      "future.permission",
    ]);
    expect(permissions.map((item) => item.title)).toEqual(codes);
    expect(request).not.toHaveBeenCalledWith("communityPlugins.confirm", expect.anything());
    button(element, "确认安装").click();
    await settled(element);
    expect(request).toHaveBeenCalledWith("communityPlugins.confirm", {
      token: "preview-token",
      acceptedPermissions: codes,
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
    const element = document.createElement("openclaw-community-market") as CommunityMarket;
    element.client = {
      request: vi.fn().mockRejectedValue(new Error("private detail")),
    } as unknown as GatewayBrowserClient;
    document.body.append(element);
    await settled(element);
    expect(element.textContent).toContain("操作失败，请重试");
    expect(element.textContent).not.toContain("private detail");
  });
});

describe("market preview lifecycle and status", () => {
  function setup(request: ReturnType<typeof vi.fn>) {
    const element = document.createElement("openclaw-community-market") as CommunityMarket;
    element.client = { request } as unknown as GatewayBrowserClient;
    document.body.append(element);
    return element;
  }
  function fixture(enabled = true) {
    return vi.fn(async (method: string, _params?: object): Promise<unknown> => {
      switch (method) {
        case "communityPlugins.status":
          return { enabled };
        case "communityPlugins.market.search":
          return { results: marketResults };
        case "communityPlugins.preview":
          return previewResult;
        case "communityPlugins.list":
          return { plugins: [installedResult] };
        default:
          return {};
      }
    });
  }

  it("shows the disabled status while still allowing installed-list access", async () => {
    const request = fixture(false);
    const element = setup(request);
    await settled(element);
    expect(element.textContent).toContain("兼容插件未启用");
    expect(request).toHaveBeenCalledWith("communityPlugins.status", {});
    expect(request).not.toHaveBeenCalledWith("communityPlugins.preview", expect.anything());
    button(element, "已安装").click();
    await settled(element);
    expect(element.textContent).toContain("sample.search");
  });

  it("turns the system on from the market only after the user presses the button", async () => {
    let enabled = false;
    const base = fixture(false);
    const request = vi.fn(async (method: string, params?: object): Promise<unknown> => {
      if (method === "communityPlugins.status") {
        return { enabled };
      }
      if (method === "config.get") {
        return { config: {}, hash: "h1" };
      }
      if (method === "config.apply") {
        enabled = JSON.parse((params as { raw: string }).raw).communityPlugins.enabled;
        return { ok: true };
      }
      return base(method, params);
    });
    const element = setup(request);
    await settled(element);
    expect(request).not.toHaveBeenCalledWith("config.apply", expect.anything());
    button(element, "启用").click();
    await vi.waitFor(() => expect(element.textContent).toContain("Sample Tool"));
    expect(enabled).toBe(true);
    expect(element.textContent).not.toContain("兼容插件未启用");
  });

  it.each(["back", "tab", "client", "detach"])("cancels the token once on %s", async (action) => {
    const request = fixture();
    const element = setup(request);
    await settled(element);
    button(element, "详情").click();
    await settled(element);
    switch (action) {
      case "back":
        button(element, "返回").click();
        break;
      case "tab":
        button(element, "已安装").click();
        break;
      case "client":
        element.client = { request: fixture() } as unknown as GatewayBrowserClient;
        break;
      case "detach":
        element.remove();
        break;
    }
    await settled(element);
    expect(request.mock.calls.filter(([method]) => method === "communityPlugins.cancel")).toEqual([
      ["communityPlugins.cancel", { token: "preview-token" }],
    ]);
  });

  it("cancels late tokens with their original gateway after a client swap", async () => {
    const fallback = fixture();
    let finish!: (value: typeof previewResult) => void;
    const request = vi.fn(async (method: string) =>
      method === "communityPlugins.preview"
        ? new Promise<typeof previewResult>((resolve) => {
            finish = resolve;
          })
        : fallback(method),
    );
    const element = setup(request);
    await settled(element);
    button(element, "详情").click();
    const replacement = fixture();
    element.client = { request: replacement } as unknown as GatewayBrowserClient;
    await settled(element);
    finish(previewResult);
    await settled(element);
    expect(request).toHaveBeenCalledWith("communityPlugins.cancel", { token: "preview-token" });
    expect(replacement).not.toHaveBeenCalledWith("communityPlugins.cancel", expect.anything());
    expect(element.querySelector(".community-market__detail")).toBeNull();
  });

  it("shows actionable gateway validation errors without exposing local internals", async () => {
    const fallback = fixture();
    const request = vi.fn(async (method: string) => {
      if (method === "communityPlugins.preview") {
        throw new GatewayRequestError({
          code: "INVALID_REQUEST",
          message: "安装预览已过期，请重试。",
        });
      }
      return fallback(method);
    });
    const element = setup(request);
    await settled(element);
    button(element, "详情").click();
    await settled(element);
    expect(element.querySelector('[role="alert"]')?.textContent).toBe("安装预览已过期，请重试。");
  });
});
