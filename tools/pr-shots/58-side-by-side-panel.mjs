import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import {
  installMockGateway,
  startControlUiE2eServer,
} from "../../ui/src/test-helpers/control-ui-e2e.ts";

const outIndex = process.argv.indexOf("--out");
const output = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
await mkdir(output, { recursive: true });
const server = await startControlUiE2eServer();
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PINKIE_SHOTS_BROWSER || undefined,
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  serviceWorkers: "block",
});
const page = await context.newPage();
const leftKey =
  "agent:main:internal-session-effects:pinkie-side-11111111-1111-1111-1111-111111111111-left";
const rightKey =
  "agent:main:internal-session-effects:pinkie-side-11111111-1111-1111-1111-111111111111-right";
const gateway = await installMockGateway(page, {
  assistantName: "Assistant",
  models: [
    { provider: "p", id: "a", name: "Model A" },
    { provider: "p", id: "b", name: "Model B" },
  ],
  methodResponses: {
    "pinkie.chat.sideBySide.status": null,
    "pinkie.chat.sideBySide": {
      phase: "choosing",
      sides: {
        left: { key: leftKey, model: "p/a", status: "final" },
        right: { key: rightKey, model: "p/b", status: "final" },
      },
    },
    "pinkie.chat.sideBySide.discard": { ok: true },
  },
});
const shots = [];
async function capture(name) {
  const file = `58-side-by-side-${name}.png`;
  await page.screenshot({ path: resolve(output, file) });
  shots.push({ file, name });
}
try {
  await page.goto(`${server.baseUrl}chat`);
  await page.locator(".pinkie-sbs-toggle").waitFor({ timeout: 30_000 });
  await capture("initial");
  await page.locator(".pinkie-sbs-toggle").click();
  await page.locator('select[aria-label="\u5de6\u8fb9\u7684\u6a21\u578b"]').selectOption("p/a");
  await page.locator('select[aria-label="\u53f3\u8fb9\u7684\u6a21\u578b"]').selectOption("p/b");
  const input = page.locator(".agent-chat__composer-combobox textarea");
  await input.fill("A question");
  await capture("armed");
  await input.press("Enter");
  const started = await gateway.waitForRequest("pinkie.chat.sideBySide");
  if (started.params?.text !== "A question") {
    throw new Error("Unexpected comparison request");
  }
  await page.locator('.pinkie-sbs[data-phase="choosing"]').waitFor();
  await gateway.emitGatewayEvent("chat", {
    sessionKey: leftKey,
    state: "delta",
    message: { text: "First answer" },
  });
  await gateway.emitGatewayEvent("chat", {
    sessionKey: rightKey,
    state: "delta",
    message: { text: "Second answer" },
  });
  await page.getByText("First answer", { exact: true }).waitFor();
  await page.getByText("Second answer", { exact: true }).waitFor();
  await capture("comparison");
  await page.setViewportSize({ width: 820, height: 900 });
  const columns = page.locator(".pinkie-sbs__col");
  const left = await columns.nth(0).boundingBox();
  const right = await columns.nth(1).boundingBox();
  if (!left || !right || right.y < left.y + left.height - 1) {
    throw new Error("Narrow columns did not stack");
  }
  await capture("comparison-narrow");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".pinkie-sbs__discard").click();
  await gateway.waitForRequest("pinkie.chat.sideBySide.discard");
  await page.locator(".pinkie-sbs").waitFor({ state: "detached" });
  await capture("discarded");
  await writeFile(
    resolve(output, "shots.jsonl"),
    shots.map((shot) => JSON.stringify(shot)).join("\n") + "\n",
  );
} finally {
  await context.close();
  await browser.close();
  await server.close();
}
