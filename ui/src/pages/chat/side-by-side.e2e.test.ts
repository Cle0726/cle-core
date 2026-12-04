import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import {
  installMockGateway,
  resolvePlaywrightChromiumExecutablePath,
  startControlUiE2eServer,
} from "../../test-helpers/control-ui-e2e.ts";

it("sends a comparison from the real composer, streams and adopts only on request", async () => {
  const output = path.resolve(".artifacts/control-ui-e2e/side-by-side");
  await mkdir(output, { recursive: true });
  const server = await startControlUiE2eServer();
  const browser = await chromium.launch({
    executablePath: resolvePlaywrightChromiumExecutablePath(chromium.executablePath()),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const sideKey =
    "agent:main:internal-session-effects:pinkie-side-11111111-1111-1111-1111-111111111111-left";
  const gateway = await installMockGateway(page, {
    models: [
      { provider: "p", id: "a", name: "Model A" },
      { provider: "p", id: "b", name: "Model B" },
    ],
    methodResponses: {
      "pinkie.chat.sideBySide.status": null,
      "pinkie.chat.sideBySide": {
        phase: "choosing",
        sides: {
          left: { key: sideKey, model: "p/a", status: "final" },
          right: { model: "p/b", status: "final" },
        },
      },
      "pinkie.chat.sideBySide.adopt": { modelSaved: true },
    },
  });
  try {
    await page.goto(`${server.baseUrl}chat`);
    const toggle = page.locator(".pinkie-sbs-toggle");
    await toggle.waitFor({ timeout: 30_000 });
    await page.screenshot({ path: path.join(output, "initial.png") });
    await toggle.click();
    await page.locator('select[aria-label="左边的模型"]').selectOption("p/a");
    await page.locator('select[aria-label="右边的模型"]').selectOption("p/b");
    const textarea = page.locator(".agent-chat__composer-combobox textarea");
    await textarea.fill("question");
    await page.screenshot({ path: path.join(output, "armed.png") });
    await textarea.press("Enter");
    const request = await gateway.waitForRequest("pinkie.chat.sideBySide");
    expect(request.params).toMatchObject({ key: "main", models: ["p/a", "p/b"], text: "question" });
    await page.locator('.pinkie-sbs[data-phase="choosing"]').waitFor();
    expect(await textarea.inputValue()).toBe("");
    expect(await gateway.getRequests("chat.send")).toHaveLength(0);
    await page.evaluate(() => {
      const button = document.createElement("button");
      button.setAttribute("aria-label", "重新回答");
      button.addEventListener("click", () => {
        button.dataset.executed = "1";
      });
      document.querySelector(".chat-thread-inner")?.append(button);
    });
    await page.getByRole("button", { name: "重新回答" }).click();
    expect(
      await page.getByRole("button", { name: "重新回答" }).getAttribute("data-executed"),
    ).toBeNull();
    await gateway.emitGatewayEvent("chat", {
      sessionKey: sideKey,
      state: "delta",
      message: { text: "first answer" },
    });
    await page.getByText("first answer", { exact: true }).waitFor();
    await page.screenshot({ path: path.join(output, "comparison.png") });
    expect(await gateway.getRequests("pinkie.chat.sideBySide.adopt")).toHaveLength(0);
    await textarea.fill("next question");
    await textarea.press("Enter");
    expect(await textarea.inputValue()).toBe("next question");
    expect(await gateway.getRequests("chat.send")).toHaveLength(0);
    await page.locator('.pinkie-sbs__col[data-side="left"] .pinkie-sbs__adopt').click();
    const adopted = await gateway.waitForRequest("pinkie.chat.sideBySide.adopt");
    expect(adopted.params).toMatchObject({ key: "main", side: "left" });
    await page.locator(".pinkie-sbs").waitFor({ state: "detached" });
    await page.screenshot({ path: path.join(output, "adopted.png") });
  } finally {
    await context.close();
    await browser.close();
    await server.close();
  }
}, 120_000);

it("starts an answer comparison from the original message and allows cancelling the picker", async () => {
  const server = await startControlUiE2eServer();
  const browser = await chromium.launch({
    executablePath: resolvePlaywrightChromiumExecutablePath(chromium.executablePath()),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const gateway = await installMockGateway(page, {
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "old question" }],
        timestamp: 100,
        __openclaw: { id: "u1" },
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "old answer" }],
        timestamp: 200,
        __openclaw: { id: "a1" },
      },
    ],
    models: [
      { provider: "p", id: "a", name: "Model A" },
      { provider: "p", id: "b", name: "Model B" },
    ],
    methodResponses: {
      "pinkie.chat.sideBySide.status": null,
      "pinkie.chat.sideBySide": {
        phase: "choosing",
        sides: {
          left: { model: "p/a", status: "final" },
          right: { model: "p/b", status: "final" },
        },
      },
      "pinkie.chat.sideBySide.discard": { ok: true },
    },
  });
  try {
    await page.goto(`${server.baseUrl}chat`);
    await page.getByText("old answer", { exact: true }).waitFor({ timeout: 30_000 });
    await page.locator(".chat-group.assistant").hover();
    await page.getByRole("button", { name: "并排再答" }).click();
    await page.locator('.pinkie-sbs[data-phase="pick"]').waitFor();
    expect(
      await page.locator('.chat-group.assistant + .pinkie-sbs[data-phase="pick"]').count(),
    ).toBe(1);
    expect(await gateway.getRequests("pinkie.chat.sideBySide")).toHaveLength(0);
    await page.locator(".pinkie-sbs button").filter({ hasText: "取消" }).click();
    await page.locator(".pinkie-sbs").waitFor({ state: "detached" });
    await page.locator(".chat-group.assistant").hover();
    await page.getByRole("button", { name: "并排再答" }).click();
    await page.locator('.pinkie-sbs select[aria-label="左边的模型"]').selectOption("p/a");
    await page.locator('.pinkie-sbs select[aria-label="右边的模型"]').selectOption("p/b");
    await page.locator(".pinkie-sbs__go").click();
    const request = await gateway.waitForRequest("pinkie.chat.sideBySide");
    expect(request.params).toMatchObject({ key: "main", entryId: "u1", models: ["p/a", "p/b"] });
    await page.locator('.pinkie-sbs[data-phase="choosing"]').waitFor();
    expect(await page.getByText("old answer", { exact: true }).count()).toBe(1);
    await page.locator(".pinkie-sbs__discard").click();
    expect((await gateway.waitForRequest("pinkie.chat.sideBySide.discard")).params).toMatchObject({
      key: "main",
    });
    await page.locator(".pinkie-sbs").waitFor({ state: "detached" });
  } finally {
    await context.close();
    await browser.close();
    await server.close();
  }
}, 120_000);
