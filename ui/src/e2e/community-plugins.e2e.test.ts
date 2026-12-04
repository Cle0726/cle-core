// Run in CI only: the gateway is mocked and no plugin code is executed.
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  installedResult,
  marketResults,
  previewResult,
  sample,
} from "../pages/community-plugins/fixtures.ts";
import {
  installMockGateway,
  startControlUiE2eServer,
  type ControlUiE2eServer,
} from "../test-helpers/control-ui-e2e.ts";
let browser: Browser;
let server: ControlUiE2eServer;
beforeAll(async () => {
  server = await startControlUiE2eServer();
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});
describe("plugin market flow", () => {
  it("opens from skills, inspects, installs, disables and removes a tool plugin", async () => {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    const gateway = await installMockGateway(page, {
      deferredMethods: ["communityPlugins.list"],
      methodResponses: {
        "communityPlugins.market.search": { results: marketResults },
        "communityPlugins.preview": previewResult,
        "communityPlugins.confirm": { id: sample.id },
        "communityPlugins.setEnabled": {},
        "communityPlugins.remove": {},
      },
    });
    try {
      await page.goto(`${server.baseUrl}skills`);
      await page.getByRole("button", { name: "插件", exact: true }).click();
      await page.getByLabel("搜索插件").fill("sample");
      await page.getByRole("button", { name: "搜索", exact: true }).click();
      await page.getByText("界面插件不支持").waitFor();
      expect(await page.locator("openclaw-skills-page .page-title").count()).toBe(0);
      expect(await page.locator(".community-market__toolbar.agent-tabs").count()).toBe(1);
      expect(await page.locator("article .pill--ok").count()).toBe(1);
      expect(await page.locator("article .pill--danger").count()).toBe(1);
      const cardLayout = await page.locator(".community-market__item").evaluateAll((cards) =>
        cards.map((card) => ({
          card: card.getBoundingClientRect().top,
          heading: card.querySelector("h2")!.getBoundingClientRect().top,
          action: card.querySelector("button")!.getBoundingClientRect().bottom,
        })),
      );
      if (cardLayout[0].card === cardLayout[1].card) {
        expect(Math.abs(cardLayout[0].heading - cardLayout[1].heading)).toBeLessThan(1);
        expect(Math.abs(cardLayout[0].action - cardLayout[1].action)).toBeLessThan(1);
      }
      expect(
        await page
          .locator("article", { hasText: "UI Plugin" })
          .getByRole("button", { name: "详情" })
          .isDisabled(),
      ).toBe(true);
      await page
        .locator("article", { hasText: "Sample Tool" })
        .getByRole("button", { name: "详情" })
        .click();
      await page.getByText("index.js").waitFor();
      expect(await page.locator(".community-market__list code").count()).toBe(1);
      expect(await page.locator(".community-market__permissions strong").count()).toBe(1);
      expect((await gateway.getRequests("communityPlugins.confirm")).length).toBe(0);
      await page.getByRole("button", { name: "确认安装" }).click();
      await gateway.waitForRequest("communityPlugins.list");
      await gateway.resolveDeferred("communityPlugins.list", { plugins: [installedResult] });
      await page.getByText("sample.search").waitFor();
      expect(await page.locator('input.skill-toggle[role="switch"]').count()).toBe(2);
      expect(await page.locator(".community-market__item .pill--ok").count()).toBe(1);
      await gateway.deferNext("communityPlugins.list");
      await page.getByRole("button", { name: "停用" }).click();
      await gateway.waitForRequest("communityPlugins.setEnabled");
      await expect
        .poll(async () => (await gateway.getRequests("communityPlugins.list")).length)
        .toBe(2);
      await gateway.resolveDeferred("communityPlugins.list", {
        plugins: [{ ...installedResult, enabled: false }],
      });
      await page.getByText("已停用").waitFor();
      await gateway.deferNext("communityPlugins.list");
      await page.getByRole("button", { name: "卸载", exact: true }).click();
      await page.getByRole("button", { name: "确认卸载" }).click();
      await gateway.waitForRequest("communityPlugins.remove");
      await expect
        .poll(async () => (await gateway.getRequests("communityPlugins.list")).length)
        .toBe(3);
      await gateway.resolveDeferred("communityPlugins.list", { plugins: [] });
      await page.getByText("Sample Tool").waitFor({ state: "detached" });
    } finally {
      await context.close();
    }
  }, 60_000);
});
