/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { installedResult, marketResults } from "./fixtures.ts";
import type { CommunityMarket } from "./market-page.ts";
import "./market-page.ts";

type TestRequest = (method: string) => Promise<unknown>;

function mount(request: TestRequest) {
  const element = document.createElement("openclaw-community-market") as CommunityMarket;
  element.client = {
    request: (method: string) =>
      method === "communityPlugins.status" ? Promise.resolve({ enabled: true }) : request(method),
  } as unknown as GatewayBrowserClient;
  document.body.append(element);
  return element;
}

function status(element: CommunityMarket) {
  return element.querySelector('.community-market__grid > [role="status"]')?.textContent?.trim();
}

afterEach(() => document.body.replaceChildren());

describe("community market list feedback", () => {
  it("distinguishes a pending search from empty market and installed results", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const request = vi
      .fn<TestRequest>()
      .mockImplementationOnce(async () => {
        await pending;
        return { results: [] };
      })
      .mockResolvedValueOnce({ plugins: [] });
    const element = mount(request);
    await vi.waitFor(() => expect(status(element)).toBe("正在加载插件…"));
    finish();
    await vi.waitFor(() => expect(status(element)).toBe("未找到插件，可尝试其他关键词。"));

    element.querySelectorAll<HTMLButtonElement>(".agent-tab")[1].click();
    await vi.waitFor(() => expect(status(element)).toBe("暂无可显示的插件，可点「已安装」刷新。"));
    expect(request.mock.calls.map(([method]) => method)).toEqual([
      "communityPlugins.market.search",
      "communityPlugins.list",
    ]);
  });

  it.each([false, true])(
    "offers an installed-list refresh after a client change (disconnect: %s)",
    async (disconnect) => {
      const request = vi
        .fn<TestRequest>()
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce({ plugins: [installedResult] });
      const element = mount(request);
      await vi.waitFor(() => expect(status(element)).toBe("未找到插件，可尝试其他关键词。"));
      element.querySelectorAll<HTMLButtonElement>(".agent-tab")[1].click();
      await vi.waitFor(() => expect(element.querySelector("article")).not.toBeNull());
      if (disconnect) {
        element.client = null;
        await element.updateComplete;
      }
      const replacement = vi
        .fn<TestRequest>()
        .mockResolvedValueOnce({ enabled: true })
        .mockResolvedValueOnce({ results: [] });
      element.client = { request: replacement } as unknown as GatewayBrowserClient;
      await vi.waitFor(() =>
        expect(status(element)).toBe("暂无可显示的插件，可点「已安装」刷新。"),
      );
      expect(element.querySelector("article")).toBeNull();
      expect(replacement.mock.calls.map(([method]) => method)).toEqual([
        "communityPlugins.status",
        "communityPlugins.market.search",
      ]);
    },
  );

  it("keeps cards visible while refreshing and replaces them on an empty response", async () => {
    const request = vi
      .fn<TestRequest>()
      .mockResolvedValueOnce({ results: marketResults })
      .mockResolvedValueOnce({ results: [] });
    const element = mount(request);
    await vi.waitFor(() => expect(element.querySelector("article")).not.toBeNull());
    expect(status(element)).toBeUndefined();
    element.querySelector("form")?.requestSubmit();
    await element.updateComplete;
    expect(element.querySelector("article")).not.toBeNull();
    expect(status(element)).toBeUndefined();
    await vi.waitFor(() => expect(status(element)).toBe("未找到插件，可尝试其他关键词。"));
    expect(element.querySelector("article")).toBeNull();
  });

  it("does not present a failure or disconnect as a successful empty search", async () => {
    const request = vi
      .fn<TestRequest>()
      .mockRejectedValueOnce(new Error("synthetic"))
      .mockResolvedValueOnce({ results: [] });
    const element = mount(request);
    await vi.waitFor(() => expect(element.textContent).toContain("操作失败，请重试"));
    expect(status(element)).toBeUndefined();
    element.querySelector("form")?.requestSubmit();
    await vi.waitFor(() => expect(status(element)).toBe("未找到插件，可尝试其他关键词。"));
    element.client = null;
    await element.updateComplete;
    expect(element.textContent).toContain("未连接");
    expect(status(element)).toBeUndefined();
  });
});
